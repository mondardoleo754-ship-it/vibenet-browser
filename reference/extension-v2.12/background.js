// VibeNet AI v2 — Background Service Worker
// v2: sesi capture yang nyambung antar navigasi/tab, rantai redirect &
// navigasi direkam, semua event penting dipersist ke chrome.storage
// (bukan cuma Map in-memory — service worker bisa restart kapan saja).

importScripts("lib.js");
var L = globalThis.VibeNetLib;

// -----------------------------------------------------------------
// State (in-memory = cache; sumber kebenaran = chrome.storage.local)
// -----------------------------------------------------------------
var tabHeadersCache = new Map(); // tabId -> Array<entry> (transient, 60 dtk)
var headerByRequestId = new Map(); // requestId -> entry (transient)
var requestBodyByRequestId = new Map(); // requestId -> {body: string, at: ms} (transient, v2.9)
var store = null; // { tabSessions: {tabId: sessionId}, sessions: {id: session} }
var storeLoaded = false;
var storeSaveTimer = null;

var SESSIONS_KEY = L.SESSIONS_KEY;

// -----------------------------------------------------------------
// Store: load / save (debounced)
// -----------------------------------------------------------------
function ensureStore() {
  if (storeLoaded) return Promise.resolve(store);
  return chrome.storage.local
    .get([SESSIONS_KEY])
    .then(function (res) {
      store = res[SESSIONS_KEY] || { tabSessions: {}, sessions: {} };
      if (!store.tabSessions) store.tabSessions = {};
      if (!store.sessions) store.sessions = {};
      storeLoaded = true;
      return store;
    })
    .catch(function () {
      store = { tabSessions: {}, sessions: {} };
      storeLoaded = true;
      return store;
    });
}

function saveStoreSoon() {
  if (storeSaveTimer) clearTimeout(storeSaveTimer);
  storeSaveTimer = setTimeout(function () {
    storeSaveTimer = null;
    if (!store) return;
    chrome.storage.local.set({ [SESSIONS_KEY]: store }).catch(function () {});
  }, 400);
}

function flushStore() {
  if (storeSaveTimer) {
    clearTimeout(storeSaveTimer);
    storeSaveTimer = null;
  }
  if (!store) return;
  chrome.storage.local.set({ [SESSIONS_KEY]: store }).catch(function () {});
}

// -----------------------------------------------------------------
// Session helpers
// -----------------------------------------------------------------
function getSessionForTab(tabId) {
  if (!store) return null;
  var sid = store.tabSessions[String(tabId)];
  return sid ? store.sessions[sid] || null : null;
}

function createSessionForTab(tabId, startUrl) {
  var s = L.newSession(startUrl || "");
  store.sessions[s.id] = s;
  store.tabSessions[String(tabId)] = s.id;
  saveStoreSoon();
  return s;
}

function recordHop(session, hop) {
  if (!session) return;
  var hops = session.hops || (session.hops = []);
  var last = hops[hops.length - 1];
  // Dedup: hop yang sama persis < 2 dtk sesudah hop terakhir
  if (
    last &&
    last.url === hop.url &&
    Math.abs((hop.timestamp || 0) - (last.timestamp || 0)) < 2000
  ) {
    return;
  }
  hop.index = hops.length + 1;
  hop.durationFromPrev =
    hops.length > 0 ? (hop.timestamp || 0) - (hops[hops.length - 1].timestamp || 0) : 0;
  hops.push(hop);
  if (hops.length > L.MAX_HOPS_PER_SESSION) hops.splice(0, hops.length - L.MAX_HOPS_PER_SESSION);
  saveStoreSoon();
}

function addBgEvent(session, event) {
  if (!session) return;
  var list = session.bgEvents || (session.bgEvents = []);
  list.push(event);
  if (list.length > L.MAX_BG_EVENTS_PER_SESSION) {
    list.splice(0, list.length - L.MAX_BG_EVENTS_PER_SESSION);
  }
  session.bgEventCount = (session.bgEventCount || 0) + 1;
  saveStoreSoon();
}

// -----------------------------------------------------------------
// Kirim pesan ke content script di satu tab (aman kalau belum ada)
// -----------------------------------------------------------------
function sendToTab(tabId, msg) {
  if (tabId == null || tabId < 0) return;
  try {
    var p = chrome.tabs.sendMessage(tabId, msg);
    if (p && p.catch) p.catch(function () {});
  } catch (e) {}
}

function cleanOldRecords(tabId) {
  var list = tabHeadersCache.get(tabId);
  if (!list) return;
  var now = Date.now();
  while (list.length > 0 && (now - list[0].timestamp > 60000 || list.length > 300)) {
    list.shift();
  }
}

// -----------------------------------------------------------------
// v2.9: Decode request body dari webRequest.onBeforeRequest.
// Kenapa perlu: hook fetch/XHR di MAIN world (injected.js) TIDAK
// melihat semua request — panggilan dari konteks lain (mis. worker /
// service worker / frame yang menyimpan referensi fetch asli) lolos
// dari hook, tapi TETAP terlihat oleh webRequest. Satu-satunya cara
// merekam body mereka adalah details.requestBody di onBeforeRequest:
//  - raw: [{bytes: ArrayBuffer}] — body mentah (JSON/string/dll.)
//  - formData: {k: [v, ...]} — form POST (urlencoded/multipart)
//  - raw[].file: upload file (cuma nama file yang disimpan)
// Body dipotong ke MAX_BODY_REQUEST (50 KB) dengan marker yang sama.
// Mengembalikan string ("" kalau tidak ada body), tidak pernah throw.
// -----------------------------------------------------------------
function decodeWebRequestBody(rb) {
  if (!rb) return "";
  try {
    if (rb.raw && rb.raw.length > 0) {
      var parts = [];
      var totalBytes = 0;
      for (var i = 0; i < rb.raw.length; i++) {
        var chunk = rb.raw[i];
        if (chunk && chunk.bytes) {
          totalBytes += chunk.bytes.byteLength || 0;
          try {
            parts.push(new TextDecoder("utf-8", { fatal: false }).decode(chunk.bytes));
          } catch (e) {
            parts.push("[Binary chunk: " + (chunk.bytes.byteLength || 0) + " bytes]");
          }
        } else if (chunk && chunk.file) {
          parts.push("[File upload: " + chunk.file + "]");
        }
      }
      if (parts.length === 0) return "";
      var joined = parts.join("");
      // Kalau decode gagal total (bukan UTF-8), jangan simpan sampah.
      if (!joined) return "[Binary request body: " + totalBytes + " bytes]";
      return L.truncateBody(joined, L.MAX_BODY_REQUEST);
    }
    if (rb.formData) {
      var pairs = [];
      Object.keys(rb.formData).forEach(function (k) {
        var vals = rb.formData[k] || [];
        vals.forEach(function (v) {
          pairs.push(encodeURIComponent(k) + "=" + encodeURIComponent(v));
        });
      });
      return L.truncateBody(pairs.join("&"), L.MAX_BODY_REQUEST);
    }
  } catch (e) {}
  return "";
}

function takeRequestBody(requestId) {
  if (requestId == null) return null;
  var rec = requestBodyByRequestId.get(requestId);
  if (!rec) return null;
  requestBodyByRequestId.delete(requestId);
  return typeof rec.body === "string" ? rec.body : null;
}

function peekRequestBody(requestId) {
  if (requestId == null) return null;
  var rec = requestBodyByRequestId.get(requestId);
  return rec && typeof rec.body === "string" ? rec.body : null;
}

// webRequest: body request (onBeforeRequest = satu-satunya channel
// yang melihat body SEMUA request, apa pun konteks pemanggilnya).
chrome.webRequest.onBeforeRequest.addListener(
  function (details) {
    if (details.tabId < 0) return;
    if (!details.requestBody) return;
    var body = decodeWebRequestBody(details.requestBody);
    if (!body) return;
    requestBodyByRequestId.set(details.requestId, { body: body, at: Date.now() });
    // Sapu entri tua supaya Map tidak bocor (request yang tidak
    // pernah sampai onCompleted/onError, mis. dibatalkan).
    if (requestBodyByRequestId.size > 300) {
      var oldest = null;
      var oldestAt = Infinity;
      requestBodyByRequestId.forEach(function (v, k) {
        if (v.at < oldestAt) {
          oldestAt = v.at;
          oldest = k;
        }
      });
      if (oldest != null) requestBodyByRequestId.delete(oldest);
    }
  },
  { urls: ["<all_urls>"] },
  ["requestBody"]
);

// -----------------------------------------------------------------
// webRequest: header keluar (Cookie, Authorization, dsb.)
// -----------------------------------------------------------------
chrome.webRequest.onBeforeSendHeaders.addListener(
  function (details) {
    if (details.tabId < 0) return;
    if (!tabHeadersCache.has(details.tabId)) {
      tabHeadersCache.set(details.tabId, []);
    }
    var headersObj = {};
    if (details.requestHeaders) {
      for (var i = 0; i < details.requestHeaders.length; i++) {
        var h = details.requestHeaders[i];
        headersObj[h.name] = h.value;
      }
    }
    var entry = {
      requestId: details.requestId,
      url: details.url,
      method: details.method,
      type: details.type,
      tabId: details.tabId,
      requestHeaders: headersObj,
      responseHeaders: {},
      statusCode: null,
      timestamp: Date.now(),
      // v2.9: body sudah ditangkap onBeforeRequest (lebih awal) — tempel
      // di sini supaya ikut terkirim ke tab lewat WEBREQUEST_HEADERS.
      requestBody: peekRequestBody(details.requestId)
    };
    headerByRequestId.set(details.requestId, entry);
    var list = tabHeadersCache.get(details.tabId);
    list.push(entry);
    cleanOldRecords(details.tabId);

    sendToTab(details.tabId, {
      source: "VIBENET_BG",
      type: "WEBREQUEST_HEADERS",
      payload: entry
    });
  },
  { urls: ["<all_urls>"] },
  ["requestHeaders", "extraHeaders"]
);

// -----------------------------------------------------------------
// webRequest: header respons (Set-Cookie, Content-Type, dsb.)
// -----------------------------------------------------------------
chrome.webRequest.onHeadersReceived.addListener(
  function (details) {
    if (details.tabId < 0) return;
    var responseHeadersObj = {};
    if (details.responseHeaders) {
      for (var i = 0; i < details.responseHeaders.length; i++) {
        var h = details.responseHeaders[i];
        if (responseHeadersObj[h.name]) {
          responseHeadersObj[h.name] += "; " + h.value;
        } else {
          responseHeadersObj[h.name] = h.value;
        }
      }
    }
    var cached = headerByRequestId.get(details.requestId);
    if (cached) {
      cached.responseHeaders = responseHeadersObj;
      cached.statusCode = details.statusCode;
    }

    sendToTab(details.tabId, {
      source: "VIBENET_BG",
      type: "WEBREQUEST_RESPONSE_HEADERS",
      payload: {
        requestId: details.requestId,
        url: details.url,
        method: details.method,
        tabId: details.tabId,
        statusCode: details.statusCode,
        responseHeaders: responseHeadersObj,
        timestamp: Date.now()
      }
    });
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders", "extraHeaders"]
);

// -----------------------------------------------------------------
// webRequest: redirect — rantai from -> Location
// -----------------------------------------------------------------
chrome.webRequest.onBeforeRedirect.addListener(
  function (details) {
    if (details.tabId < 0) return;
    var to = details.redirectUrl || "";
    var from = details.url || "";
    var ts = Date.now();
    ensureStore().then(function () {
      var session = getSessionForTab(details.tabId);
      if (!session) session = createSessionForTab(details.tabId, from);
      recordHop(session, {
        url: to,
        from: from,
        transitionType: "redirect",
        tabId: details.tabId,
        timestamp: ts
      });
      var ev = {
        id: "redir_" + ts + "_" + Math.random().toString(36).slice(2, 7),
        kind: "REDIRECT",
        transport: "WEBREQ",
        url: from,
        redirectUrl: to,
        method: details.method || "GET",
        status: details.statusCode || 0,
        statusText: "Redirect",
        timestamp: ts,
        tabId: details.tabId,
        sessionId: session.id,
        requestHeaders: {},
        // v2.9: header respons 3xx (termasuk Location) sudah ditangkap
        // onHeadersReceived lebih dulu — tempel di sini.
        responseHeaders: (headerByRequestId.get(details.requestId) || {}).responseHeaders || {},
        requestBody: takeRequestBody(details.requestId),
        responseBody: "",
        contentType: "",
        pageUrl: from
      };
      ev.score = L.scoreImportance(ev);
      ev.isImportant = ev.score >= L.IMPORTANT_SCORE;
      addBgEvent(session, ev);
      sendToTab(details.tabId, { source: "VIBENET_BG", type: "BG_EVENT", payload: ev });
      sendToTab(details.tabId, {
        source: "VIBENET_BG",
        type: "BG_HOP",
        payload: { sessionId: session.id, hop: session.hops[session.hops.length - 1] }
      });
    });
  },
  { urls: ["<all_urls>"] }
);

// -----------------------------------------------------------------
// webRequest: selesai / error — nangkap request yang TIDAK kelihatan
// dari hook fetch/XHR (navigasi, form POST, beacon, prefetch, dsb.)
// -----------------------------------------------------------------
var COMPLETED_SKIP_TYPES = {
  stylesheet: true,
  script: true,
  image: true,
  font: true,
  media: true,
  object: true,
  video: true,
  audio: true
};

chrome.webRequest.onCompleted.addListener(
  function (details) {
    if (details.tabId < 0) return;
    // Aset statis dilewati kecuali error — biar buffer tidak banjir.
    if (COMPLETED_SKIP_TYPES[details.type] && details.statusCode < 400) return;
    var cached = headerByRequestId.get(details.requestId);
    var ts = Date.now();
    var entry = {
      id: "wr_" + ts + "_" + Math.random().toString(36).slice(2, 7),
      kind: details.type === "main_frame" ? "NAV" : "COMPLETED",
      transport: "WEBREQ",
      url: details.url,
      method: details.method || "GET",
      status: details.statusCode || 0,
      statusText: details.statusCode ? "HTTP " + details.statusCode : "",
      timestamp: ts,
      tabId: details.tabId,
      type: details.type,
      requestHeaders: cached ? cached.requestHeaders || {} : {},
      responseHeaders: cached ? cached.responseHeaders || {} : {},
      requestBody: takeRequestBody(details.requestId),
      responseBody: "",
      contentType: "",
      pageUrl: details.url
    };
    if (cached && cached.responseHeaders) {
      var ct = cached.responseHeaders["content-type"] || cached.responseHeaders["Content-Type"] || "";
      entry.contentType = String(ct).toLowerCase();
    }
    entry.score = L.scoreImportance(entry);
    entry.isImportant = entry.score >= L.IMPORTANT_SCORE;

    ensureStore().then(function () {
      var session = getSessionForTab(details.tabId);
      if (!session) session = createSessionForTab(details.tabId, details.url);
      entry.sessionId = session.id;
      // Navigasi main_frame selalu disimpan sbg bgEvent (bukti hop).
      // Request lain disimpan juga, tapi content.js akan dedup lawan
      // kembaran MAIN-world-nya (fetch/XHR) sebelum ditampilkan.
      addBgEvent(session, entry);
      sendToTab(details.tabId, { source: "VIBENET_BG", type: "BG_EVENT", payload: entry });
    });
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders"]
);

chrome.webRequest.onErrorOccurred.addListener(
  function (details) {
    if (details.tabId < 0) return;
    var ts = Date.now();
    var cached = headerByRequestId.get(details.requestId);
    var entry = {
      id: "err_" + ts + "_" + Math.random().toString(36).slice(2, 7),
      kind: "ERROR",
      transport: "WEBREQ",
      url: details.url,
      method: details.method || "GET",
      status: 0,
      statusText: details.error || "NETWORK_ERROR",
      timestamp: ts,
      tabId: details.tabId,
      type: details.type,
      requestHeaders: cached ? cached.requestHeaders || {} : {},
      responseHeaders: {},
      requestBody: takeRequestBody(details.requestId),
      responseBody: "[Request Error: " + (details.error || "unknown") + "]",
      contentType: "",
      pageUrl: details.url
    };
    entry.score = L.scoreImportance(entry);
    entry.isImportant = entry.score >= L.IMPORTANT_SCORE;
    ensureStore().then(function () {
      var session = getSessionForTab(details.tabId);
      if (!session) session = createSessionForTab(details.tabId, details.url);
      entry.sessionId = session.id;
      addBgEvent(session, entry);
      sendToTab(details.tabId, { source: "VIBENET_BG", type: "BG_EVENT", payload: entry });
    });
  },
  { urls: ["<all_urls>"] }
);

// -----------------------------------------------------------------
// webNavigation: hop antar halaman (termasuk SPA history + redirect)
// -----------------------------------------------------------------
function handleNavigation(details, phase) {
  if (details.tabId < 0) return;
  if (details.frameId !== 0) return; // cuma main frame
  var ts = Date.now();
  ensureStore().then(function () {
    var session = getSessionForTab(details.tabId);
    if (!session) {
      session = createSessionForTab(details.tabId, details.url);
      sendToTab(details.tabId, {
        source: "VIBENET_BG",
        type: "BG_SESSION",
        payload: { sessionId: session.id, tabId: details.tabId }
      });
    }
    var hop = {
      url: details.url,
      transitionType: details.transitionType || phase || "link",
      tabId: details.tabId,
      timestamp: ts
    };
    var before = (session.hops || []).length;
    recordHop(session, hop);
    if ((session.hops || []).length !== before) {
      sendToTab(details.tabId, {
        source: "VIBENET_BG",
        type: "BG_HOP",
        payload: { sessionId: session.id, hop: session.hops[session.hops.length - 1] }
      });
    }
  });
}

chrome.webNavigation.onCommitted.addListener(function (details) {
  handleNavigation(details, "committed");
});

chrome.webNavigation.onBeforeNavigate.addListener(function (details) {
  // Catat hop awal supaya sesi sudah ada SEBELUM halaman sempat redirect.
  handleNavigation(details, "beforeNavigate");
});

// -----------------------------------------------------------------
// Tab baru dari tab sesi -> warisi sessionId (openerTabId)
// -----------------------------------------------------------------
chrome.tabs.onCreated.addListener(function (tab) {
  if (tab.openerTabId == null) return;
  ensureStore().then(function () {
    var parentSession = getSessionForTab(tab.openerTabId);
    if (!parentSession) return;
    store.tabSessions[String(tab.id)] = parentSession.id;
    saveStoreSoon();
    sendToTab(tab.id, {
      source: "VIBENET_BG",
      type: "BG_SESSION",
      payload: { sessionId: parentSession.id, tabId: tab.id, inherited: true }
    });
  });
});

chrome.tabs.onRemoved.addListener(function (tabId) {
  tabHeadersCache.delete(tabId);
  // Session + hops tetap tersimpan di storage (bisa dibuka lagi lewat export).
  // Mapping tab -> sesi dihapus supaya tidak bocor.
  ensureStore().then(function () {
    if (store.tabSessions) delete store.tabSessions[String(tabId)];
    saveStoreSoon();
  });
});

// Flush saat service worker mau dimatikan
if (chrome.runtime && chrome.runtime.onSuspend) {
  chrome.runtime.onSuspend.addListener(function () {
    flushStore();
  });
}

// -----------------------------------------------------------------
// Pesan dari popup / content script
// -----------------------------------------------------------------
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg) return;

  if (msg.action === "TOGGLE_PANEL_FROM_POPUP") {
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      if (tabs[0]) {
        sendToTab(tabs[0].id, { source: "VIBENET_BG", type: "TOGGLE_PANEL" });
      }
    });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === "GET_SESSION") {
    var tabId = sender.tab ? sender.tab.id : msg.tabId;
    ensureStore().then(function () {
      var session = tabId != null ? getSessionForTab(tabId) : null;
      if (!session && tabId != null) {
        session = createSessionForTab(tabId, sender.tab ? sender.tab.url : "");
      }
      if (!session) {
        sendResponse({ ok: false, error: "no tab/session" });
        return;
      }
      var tabIds = [];
      Object.keys(store.tabSessions || {}).forEach(function (tid) {
        if (store.tabSessions[tid] === session.id) tabIds.push(Number(tid));
      });
      sendResponse({
        ok: true,
        tabId: tabId,
        sessionId: session.id,
        session: {
          id: session.id,
          startTime: session.startTime,
          startUrl: session.startUrl
        },
        hops: session.hops || [],
        bgEvents: session.bgEvents || [],
        tabIds: tabIds
      });
    });
    return true;
  }

  if (msg.action === "GET_SESSION_INFO") {
    var infoTabId = msg.tabId;
    ensureStore().then(function () {
      var s = infoTabId != null ? getSessionForTab(infoTabId) : null;
      sendResponse({
        ok: true,
        sessionId: s ? s.id : null,
        shortId: s ? L.shortSessionId(s.id) : "-",
        hopCount: s ? (s.hops || []).length : 0,
        bgEventCount: s ? s.bgEventCount || 0 : 0,
        startUrl: s ? s.startUrl : ""
      });
    });
    return true;
  }

  // v2.8: DOC_HTML — content script mengirim body HTML dokumen
  // (webRequest di MV3 tidak bisa baca response body, jadi HTML
  // dokumen hanya bisa dibaca dari halaman itu sendiri).
  // Tempel ke bgEvent NAV yang cocok (tabId + URL, main-frame saja),
  // lalu dorong balik event itu ke tab supaya salinan export di
  // content script ikut berisi body. Selalu simpan yang TERBARU.
  if (msg.action === "DOC_HTML") {
    var docTabId = msg.tabId != null ? msg.tabId : sender.tab ? sender.tab.id : null;
    var docUrl = msg.url || "";
    var docHtml = typeof msg.html === "string" ? msg.html : "";
    var docAt = msg.timestamp || Date.now();
    if (!docHtml || docTabId == null || !docUrl) {
      sendResponse({ ok: false, error: "bad DOC_HTML" });
      return true;
    }
    ensureStore().then(function () {
      var session = getSessionForTab(docTabId);
      if (!session || !session.bgEvents) {
        sendResponse({ ok: false, error: "no session" });
        return;
      }
      var target = null;
      var k, ev;
      for (k = session.bgEvents.length - 1; k >= 0; k--) {
        ev = session.bgEvents[k];
        if (ev && ev.kind === "NAV" && ev.url === docUrl && ev.tabId === docTabId) {
          target = ev;
          break;
        }
      }
      if (!target) {
        // Fallback: entri NAV terbaru di tab ini (mis. URL berubah
        // sedikit karena redirect sesudah onCompleted).
        for (k = session.bgEvents.length - 1; k >= 0; k--) {
          ev = session.bgEvents[k];
          if (
            ev &&
            ev.kind === "NAV" &&
            ev.tabId === docTabId &&
            Math.abs(docAt - (ev.timestamp || 0)) <= 120000
          ) {
            target = ev;
            break;
          }
        }
      }
      if (!target) {
        sendResponse({ ok: false, error: "no NAV entry" });
        return;
      }
      if (target.docHtmlAt == null || docAt >= target.docHtmlAt) {
        target.responseBody = docHtml;
        target.docHtmlAt = docAt;
        // v2.11: penanda auto-snapshot ikut disimpan di salinan bgEvent,
        // supaya export dari tab lain / setelah restart tetap tahu
        // body ini hasil tangkapan otomatis (bukan DOC_HTML terjadwal).
        if (msg.autoSnapshot) {
          target.autoSnapshot = true;
          target.autoSnapshotAt = msg.autoSnapshotAt || docAt;
        }
        if (!target.contentType) target.contentType = "text/html";
        saveStoreSoon();
        // Dorong balik ke tab: content script gabung berdasarkan id.
        sendToTab(docTabId, { source: "VIBENET_BG", type: "BG_EVENT", payload: target });
      }
      sendResponse({ ok: true, attached: true });
    });
    return true;
  }

  // v2.9: SNAPSHOT — content script mengirim entri dokumen sintetis
  // (snapshot on-demand halaman yang tidak punya entri NAV, mis.
  // interstitial). Simpan ke bgEvents supaya snapshot bertahan di
  // session store dan muncul di bootstrap tab lain / setelah restart.
  if (msg.action === "SNAPSHOT") {
    var snap = msg.entry || null;
    var snapTabId = snap && snap.tabId != null ? snap.tabId : sender.tab ? sender.tab.id : null;
    if (!snap || !snap.id || !snap.url || !snap.responseBody) {
      sendResponse({ ok: false, error: "bad SNAPSHOT" });
      return true;
    }
    ensureStore().then(function () {
      var session = snapTabId != null ? getSessionForTab(snapTabId) : null;
      if (!session) session = createSessionForTab(snapTabId, snap.url);
      snap.sessionId = session.id;
      snap.score = L.scoreImportance(snap);
      snap.isImportant = snap.score >= L.IMPORTANT_SCORE;
      addBgEvent(session, snap);
      sendResponse({ ok: true, stored: true });
    });
    return true;
  }

  // v2.10: OPEN_URL_NEW_TAB — panel (content.js) mengirim link yang
  // ditempel user di textbox "Buka link". Background yang membuka tab
  // baru (content script tidak bisa chrome.tabs.create) dan memastikan
  // tab itu dapat SESI BARU yang startUrl-nya = link tersebut, supaya
  // export dari tab baru hanya berisi capture flow link itu.
  // Urutan dijamin: mapping tab -> sesi dibuat SEBELUM navigasi pertama
  // sempat direkam sebagai sesi lain. Ada balapan kecil: handler
  // webNavigation / GET_SESSION bisa lebih dulu membuat sesi untuk tab
  // baru ini (startUrl = URL navigasi pertama). Kalau itu terjadi, JANGAN
  // bikin sesi kedua (hop/bgEvent pertama akan hilang dari sesi baru) —
  // pakai sesi yang sudah ada, dan perbaiki startUrl-nya jadi link yang
  // ditempel kalau sesi itu masih berumur < 10 detik (jelas sesi baru
  // dari tab ini, bukan sesi lama). Tab baru TIDAK mewarisi sesi tab
  // lama: chrome.tabs.create tidak memberi openerTabId, jadi handler
  // chrome.tabs.onCreated di atas tidak ikut campur.
  if (msg.action === "OPEN_URL_NEW_TAB") {
    var rawOpenUrl = typeof msg.url === "string" ? msg.url : "";
    var normalizedOpenUrl = L.normalizeOpenUrl ? L.normalizeOpenUrl(rawOpenUrl) : null;
    if (!normalizedOpenUrl) {
      sendResponse({ ok: false, error: "URL tidak valid" });
      return true;
    }
    try {
      chrome.tabs.create({ url: normalizedOpenUrl, active: true }, function (tab) {
        if (!tab || tab.id == null) {
          sendResponse({ ok: false, error: "Gagal membuka tab" });
          return;
        }
        ensureStore().then(function () {
          var existing = getSessionForTab(tab.id);
          var s = null;
          if (existing) {
            s = existing;
            // Sesi auto-created oleh navigasi pertama tab baru — perbaiki
            // startUrl jadi link yang ditempel (hop/bgEvent tetap utuh).
            if (s.startUrl !== normalizedOpenUrl && Date.now() - (s.startTime || 0) < 10000) {
              s.startUrl = normalizedOpenUrl;
              saveStoreSoon();
            }
          } else {
            s = createSessionForTab(tab.id, normalizedOpenUrl);
          }
          // TIDAK kirim BG_NEW_SESSION ke tab baru: content script-nya
          // baru mulai (requests/hops kosong) dan bootstrap GET_SESSION
          // akan mengambil sesi segar ini — reset dari BG_NEW_SESSION
          // justru bisa menghapus bgEvent pertama yang sudah masuk.
          sendResponse({ ok: true, tabId: tab.id, sessionId: s.id, url: normalizedOpenUrl });
        });
      });
    } catch (e) {
      sendResponse({ ok: false, error: "Gagal membuka tab" });
    }
    return true;
  }

  if (msg.action === "NEW_SESSION") {
    var newTabId = msg.tabId != null ? msg.tabId : sender.tab ? sender.tab.id : null;
    ensureStore().then(function () {
      var s = null;
      if (newTabId != null) {
        s = createSessionForTab(newTabId, msg.startUrl || "");
      } else {
        s = L.newSession(msg.startUrl || "");
        store.sessions[s.id] = s;
        saveStoreSoon();
      }
      sendResponse({ ok: true, sessionId: s.id });
      if (newTabId != null) {
        sendToTab(newTabId, {
          source: "VIBENET_BG",
          type: "BG_NEW_SESSION",
          payload: { sessionId: s.id, tabId: newTabId }
        });
      }
    });
    return true;
  }

  if (msg.action === "EXPORT_SESSION") {
    // Kumpulkan entri dari tab-tab lain dalam sesi yang sama
    // (content script pengirim sudah punya entrinya sendiri di memori).
    var exTabId = sender.tab ? sender.tab.id : msg.tabId;
    ensureStore().then(function () {
      var s = exTabId != null ? getSessionForTab(exTabId) : null;
      if (!s) {
        sendResponse({ ok: false, error: "no session" });
        return;
      }
      var keys = [];
      Object.keys(store.tabSessions || {}).forEach(function (tid) {
        if (store.tabSessions[tid] === s.id && Number(tid) !== exTabId) {
          keys.push("vibenet_logs_" + s.id + "_" + tid);
        }
      });
      chrome.storage.local.get(keys).then(function (res) {
        var otherEntries = [];
        keys.forEach(function (k) {
          var arr = res[k];
          if (Array.isArray(arr)) otherEntries = otherEntries.concat(arr);
        });
        sendResponse({
          ok: true,
          session: { id: s.id, startTime: s.startTime, startUrl: s.startUrl },
          hops: s.hops || [],
          bgEvents: s.bgEvents || [],
          otherTabEntries: otherEntries
        });
      });
    });
    return true;
  }
});
