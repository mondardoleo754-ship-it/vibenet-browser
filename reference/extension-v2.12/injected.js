// VibeNet AI v2 - MAIN World Network Interceptor
// Hooks window.fetch, XMLHttpRequest, and WebSocket to capture full payloads & response bodies
// v2: body Request object ikut diserialisasi, cap JSON/text naik ke 500KB,
//     body JS/CSS bundle di-skip (noise), WebSocket + sendBeacon tetap.
// v2.9: request body ditangkap lengkap & generik — Blob dibaca async
//     (.text()), ArrayBuffer/typed array di-decode sync, ReadableStream
//     ditandai (tidak bisa dibaca tanpa mengonsumsi request). Cap
//     request body 50 KB (MAX_BODY_REQUEST). CATATAN: hook ini TIDAK
//     melihat request dari worker/service worker — body mereka ditangkap
//     background via webRequest.onBeforeRequest (lihat background.js).

(function () {
  if (window.__VIBENET_HOOKED__) return;
  window.__VIBENET_HOOKED__ = true;

  const MAX_BODY_LENGTH = 150000; // 150 KB default
  const MAX_BODY_JSON = 500000; // 500 KB buat JSON/text (endpoint penting)
  const MAX_BODY_REQUEST = 50000; // 50 KB cap REQUEST body (v2.9 — JSON API seperti track/finalize cuma ratusan byte; lebih besar dipotong dengan marker yang sama)
  const JS_CSS_EXT_REGEX = /\.(js|mjs|css)(\?.*)?$/i;

  function safeTruncate(str, limit) {
    if (typeof str !== "string") return "";
    const max = typeof limit === "number" ? limit : MAX_BODY_LENGTH;
    if (str.length > max) {
      return str.slice(0, max) + `\n... [TRUNCATED BY VIBENET: Total ${str.length} chars]`;
    }
    return str;
  }

  // Body respons yang tidak perlu disimpan isinya: JS/CSS bundle = noise.
  // Kembalikan placeholder + ukuran, supaya panel tetap tahu request itu ada.
  function skipBundleBody(contentType, url, length) {
    const ct = (contentType || "").toLowerCase();
    const isJsCssCt = ct.includes("javascript") || ct.includes("text/css");
    const isJsCssUrl = JS_CSS_EXT_REGEX.test(url || "");
    if (isJsCssCt || isJsCssUrl) {
      return `[JS/CSS bundle skipped, ${length} chars]`;
    }
    return null;
  }

  function bodyLimitFor(contentType) {
    const ct = (contentType || "").toLowerCase();
    if (ct.includes("json") || ct.includes("text/") || ct.includes("xml")) {
      return MAX_BODY_JSON;
    }
    return MAX_BODY_LENGTH;
  }

  function resolveFullUrl(inputUrl) {
    try {
      return new URL(inputUrl, window.location.href).href;
    } catch (e) {
      return String(inputUrl || "");
    }
  }

  function emitToContentScript(data) {
    try {
      window.postMessage(
        {
          source: "VIBENET_MAIN",
          payload: data
        },
        "*"
      );
    } catch (e) {}
  }

  // v2.9: serialisasi body request, generik untuk semua tipe body
  // fetch/XHR (string, URLSearchParams, FormData, Blob, ArrayBuffer,
  // typed array, ReadableStream, objek). Selalu kembalikan string
  // (atau null kalau tidak ada body). Blob TIDAK bisa dibaca sync —
  // fungsi ini kembalikan marker informatif; pemanggil (fetch/XHR)
  // membaca isi Blob secara async lewat bodyTextPromise() dan
  // menimpa marker sebelum emit. ReadableStream tidak bisa dibaca
  // tanpa mengonsumsi request — ditandai saja. Cap 50 KB.
  function serializeBody(body) {
    if (body == null) return null;
    if (typeof body === "string") return safeTruncate(body, MAX_BODY_REQUEST);
    if (body instanceof URLSearchParams) return safeTruncate(body.toString(), MAX_BODY_REQUEST);
    if (body instanceof FormData) {
      const obj = {};
      try {
        for (const [k, v] of body.entries()) {
          obj[k] = typeof v === "object" && v !== null && v.name ? `[File: ${v.name}]` : v;
        }
        return safeTruncate(JSON.stringify(obj), MAX_BODY_REQUEST);
      } catch (e) {
        return "[FormData]";
      }
    }
    if (typeof Blob !== "undefined" && body instanceof Blob) {
      return `[Blob request body: ${body.type || "unknown"}, ${body.size} bytes]`;
    }
    if (typeof ReadableStream !== "undefined" && body instanceof ReadableStream) {
      return "[ReadableStream request body]";
    }
    if (typeof ArrayBuffer !== "undefined" && (body instanceof ArrayBuffer || (typeof ArrayBuffer.isView === "function" && ArrayBuffer.isView(body)))) {
      try {
        const bytes = body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array(body.buffer, body.byteOffset || 0, body.byteLength || 0);
        return safeTruncate(new TextDecoder("utf-8", { fatal: false }).decode(bytes), MAX_BODY_REQUEST);
      } catch (e) {
        return `[Binary request body: ${body.byteLength || 0} bytes]`;
      }
    }
    if (typeof body === "object") {
      try {
        return safeTruncate(JSON.stringify(body), MAX_BODY_REQUEST);
      } catch (e) {
        return "[Binary/Object Body]";
      }
    }
    return safeTruncate(String(body), MAX_BODY_REQUEST);
  }

  // v2.9: baca isi body secara async (khusus Blob — .text() tidak
  // mengonsumsi Blob, jadi request asli tidak terganggu). Kembalikan
  // Promise<string|null>: null kalau body bukan Blob / gagal dibaca.
  function bodyTextPromise(body) {
    if (typeof Blob !== "undefined" && body instanceof Blob) {
      try {
        return body
          .text()
          .then((t) => (t ? safeTruncate(t, MAX_BODY_REQUEST) : null))
          .catch(() => null);
      } catch (e) {
        return Promise.resolve(null);
      }
    }
    return Promise.resolve(null);
  }

  // ==========================================
  // 1. HOOK window.fetch
  // ==========================================
  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = async function (...args) {
      const startTime = Date.now();
      const id = "req_" + startTime + "_" + Math.random().toString(36).slice(2, 8);

      let url = "";
      let method = "GET";
      let reqHeaders = {};
      let reqBody = null;
      // v2: body yang dibawa objek Request (fetch(new Request(u, {body})))
      // dibaca lewat clone() — paralel, tanpa menunda request asli.
      let reqBodyPromise = null;

      try {
        const [resource, config] = args;
        let resourceBodyPromise = null;
        if (resource instanceof Request) {
          url = resource.url;
          method = (resource.method || "GET").toUpperCase();
          resource.headers.forEach((v, k) => {
            reqHeaders[k] = v;
          });
          // Body Request: clone dulu (body cuma bisa dibaca sekali).
          // GET/HEAD tidak punya body — text() balikin "".
          // v2.9: cap request body 50 KB (dulu 500 KB).
          try {
            resourceBodyPromise = resource
              .clone()
              .text()
              .then((t) => (t ? safeTruncate(t, MAX_BODY_REQUEST) : null))
              .catch(() => null);
          } catch (e) {
            resourceBodyPromise = null;
          }
        } else {
          url = String(resource);
        }

        if (config) {
          if (config.method) method = String(config.method).toUpperCase();
          if (config.headers) {
            if (config.headers instanceof Headers) {
              config.headers.forEach((v, k) => {
                reqHeaders[k] = v;
              });
            } else if (Array.isArray(config.headers)) {
              for (const [k, v] of config.headers) reqHeaders[k] = v;
            } else if (typeof config.headers === "object") {
              Object.assign(reqHeaders, config.headers);
            }
          }
          if (config.body !== undefined) {
            // config.body menang atas body objek Request.
            if (typeof Blob !== "undefined" && config.body instanceof Blob) {
              // Blob: marker sync dulu, isi asli dibaca async.
              reqBody = serializeBody(config.body);
              reqBodyPromise = bodyTextPromise(config.body);
            } else {
              reqBody = serializeBody(config.body);
              reqBodyPromise = null;
            }
          } else if (resourceBodyPromise) {
            reqBodyPromise = resourceBodyPromise;
          }
        } else if (resourceBodyPromise) {
          reqBodyPromise = resourceBodyPromise;
        }
      } catch (err) {}

      const fullUrl = resolveFullUrl(url);

      try {
        const response = await originalFetch.apply(this, args);
        const duration = Date.now() - startTime;

        const resHeaders = {};
        try {
          response.headers.forEach((v, k) => {
            resHeaders[k] = v;
          });
        } catch (e) {}

        const contentType = (resHeaders["content-type"] || "").toLowerCase();
        const cloned = response.clone();

        // Read response asynchronously without blocking the page
        (async () => {
          let responseBody = "";
          try {
            if (
              contentType.includes("image/") ||
              contentType.includes("video/") ||
              contentType.includes("audio/") ||
              contentType.includes("font/") ||
              contentType.includes("application/octet-stream")
            ) {
              responseBody = `[Binary Resource: ${contentType}]`;
            } else {
              const text = await cloned.text();
              // v2: JS/CSS bundle di-skip isinya (noise); JSON/text cap 500KB.
              responseBody =
                skipBundleBody(contentType, fullUrl, text.length) ||
                safeTruncate(text, bodyLimitFor(contentType));
            }
          } catch (err) {
            responseBody = `[Unable to read response body: ${err.message}]`;
          }

          // v2.9: body async (Blob / objek Request) ditunggu di sini —
          // kalau berhasil dibaca, timpa marker/null dengan isi asli.
          if (reqBodyPromise) {
            try {
              const asyncBody = await reqBodyPromise;
              if (asyncBody != null) reqBody = asyncBody;
            } catch (e) {}
          }

          emitToContentScript({
            id,
            transport: "FETCH",
            url: fullUrl,
            method,
            status: response.status,
            statusText: response.statusText,
            duration,
            timestamp: startTime,
            requestHeaders: reqHeaders,
            requestBody: reqBody,
            responseHeaders: resHeaders,
            responseBody,
            contentType,
            pageUrl: window.location.href
          });
        })();

        return response;
      } catch (networkErr) {
        emitToContentScript({
          id,
          transport: "FETCH",
          url: fullUrl,
          method,
          status: 0,
          statusText: "NETWORK_ERROR",
          duration: Date.now() - startTime,
          timestamp: startTime,
          requestHeaders: reqHeaders,
          requestBody: reqBody,
          responseHeaders: {},
          responseBody: `[Fetch Error: ${networkErr.message}]`,
          contentType: "",
          pageUrl: window.location.href
        });
        throw networkErr;
      }
    };
  }

  // ==========================================
  // 2. HOOK XMLHttpRequest
  // ==========================================
  const XHR = XMLHttpRequest.prototype;
  const originalOpen = XHR.open;
  const originalSend = XHR.send;
  const originalSetRequestHeader = XHR.setRequestHeader;

  XHR.open = function (method, url, ...rest) {
    this.__vibenet = {
      id: "xhr_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8),
      method: (method || "GET").toUpperCase(),
      url: resolveFullUrl(url),
      reqHeaders: {},
      startTime: Date.now()
    };
    return originalOpen.call(this, method, url, ...rest);
  };

  XHR.setRequestHeader = function (header, value) {
    if (this.__vibenet) {
      this.__vibenet.reqHeaders[header] = value;
    }
    return originalSetRequestHeader.call(this, header, value);
  };

  XHR.send = function (body) {
    if (this.__vibenet) {
      this.__vibenet.startTime = Date.now();
      this.__vibenet.reqBody = serializeBody(body);
      // v2.9: Blob dibaca async (.text() tidak mengonsumsi Blob).
      this.__vibenet.reqBodyPromise =
        typeof Blob !== "undefined" && body instanceof Blob ? bodyTextPromise(body) : null;

      this.addEventListener("loadend", async function () {
        try {
          const meta = this.__vibenet;
          // v2.9: timpa marker Blob dengan isi asli kalau berhasil dibaca.
          if (meta.reqBodyPromise) {
            try {
              const asyncBody = await meta.reqBodyPromise;
              if (asyncBody != null) meta.reqBody = asyncBody;
            } catch (e) {}
          }
          const duration = Date.now() - meta.startTime;
          const rawHeaders = this.getAllResponseHeaders() || "";
          const resHeaders = {};
          rawHeaders.split(/\r?\n/).forEach((line) => {
            const idx = line.indexOf(":");
            if (idx > 0) {
              const k = line.slice(0, idx).trim().toLowerCase();
              const v = line.slice(idx + 1).trim();
              resHeaders[k] = v;
            }
          });

          let responseBody = "";
          try {
            const ct = (resHeaders["content-type"] || "").toLowerCase();
            if (!this.responseType || this.responseType === "text") {
              const txt = this.responseText || "";
              // v2: JS/CSS bundle di-skip; JSON/text cap 500KB.
              responseBody =
                skipBundleBody(ct, meta.url, txt.length) ||
                safeTruncate(txt, bodyLimitFor(ct));
            } else if (this.responseType === "json") {
              responseBody = safeTruncate(JSON.stringify(this.response), MAX_BODY_JSON);
            } else {
              responseBody = `[XHR responseType: ${this.responseType}]`;
            }
          } catch (e) {
            responseBody = `[Cannot read XHR response: ${e.message}]`;
          }

          emitToContentScript({
            id: meta.id,
            transport: "XHR",
            url: meta.url,
            method: meta.method,
            status: this.status,
            statusText: this.statusText || "",
            duration,
            timestamp: meta.startTime,
            requestHeaders: meta.reqHeaders,
            requestBody: meta.reqBody,
            responseHeaders: resHeaders,
            responseBody,
            contentType: (resHeaders["content-type"] || "").toLowerCase(),
            pageUrl: window.location.href
          });
        } catch (e) {}
      });
    }
    return originalSend.call(this, body);
  };

  // ==========================================
  // 3. HOOK WebSocket
  // ==========================================
  const OriginalWebSocket = window.WebSocket;
  if (typeof OriginalWebSocket === "function") {
    window.WebSocket = function (url, protocols) {
      const ws = protocols ? new OriginalWebSocket(url, protocols) : new OriginalWebSocket(url);
      const wsId = "ws_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
      const fullUrl = resolveFullUrl(url);

      const origSend = ws.send;
      ws.send = function (data) {
        emitToContentScript({
          id: wsId + "_out_" + Date.now(),
          transport: "WS",
          url: fullUrl,
          method: "WS_SEND",
          status: 101,
          statusText: "WebSocket Outgoing",
          duration: 0,
          timestamp: Date.now(),
          requestHeaders: {},
          requestBody: serializeBody(data),
          responseHeaders: {},
          responseBody: "[WebSocket Frame Sent]",
          contentType: "websocket",
          pageUrl: window.location.href
        });
        return origSend.call(this, data);
      };

      ws.addEventListener("message", function (event) {
        let msgStr = "";
        if (typeof event.data === "string") {
          msgStr = safeTruncate(event.data);
        } else {
          msgStr = "[Binary WebSocket Frame]";
        }
        emitToContentScript({
          id: wsId + "_in_" + Date.now(),
          transport: "WS",
          url: fullUrl,
          method: "WS_RECV",
          status: 101,
          statusText: "WebSocket Incoming",
          duration: 0,
          timestamp: Date.now(),
          requestHeaders: {},
          requestBody: null,
          responseHeaders: {},
          responseBody: msgStr,
          contentType: "websocket",
          pageUrl: window.location.href
        });
      });

      return ws;
    };
    window.WebSocket.prototype = OriginalWebSocket.prototype;
    Object.assign(window.WebSocket, OriginalWebSocket);
  }

  // ==========================================
  // 4. HOOK navigator.sendBeacon
  // ==========================================
  if (navigator.sendBeacon) {
    const origBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (url, data) {
      emitToContentScript({
        id: "beacon_" + Date.now(),
        transport: "BEACON",
        url: resolveFullUrl(url),
        method: "POST",
        status: 200,
        statusText: "Beacon",
        duration: 0,
        timestamp: Date.now(),
        requestHeaders: {},
        requestBody: serializeBody(data),
        responseHeaders: {},
        responseBody: "[Beacon Dispatched]",
        contentType: "beacon",
        pageUrl: window.location.href
      });
      return origBeacon(url, data);
    };
  }
})();
