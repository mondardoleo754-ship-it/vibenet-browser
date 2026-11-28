// VibeNet AI v2 — lib.js (SHARED, PURE — no chrome.* here!)
// Dipakai bareng oleh background.js (via importScripts) dan content.js
// (via manifest content_scripts: ["lib.js", "content.js"]).
// Juga bisa di-load langsung di Node buat unit test: require("./lib.js").
// Semua util diekspos lewat globalThis.VibeNetLib supaya aman di semua
// konteks (service worker, isolated world, Node).

(function () {
  "use strict";

  // ---------------------------------------------------------------
  // Konstanta
  // ---------------------------------------------------------------
  var SESSIONS_KEY = "vibenet_sessions_v2"; // chrome.storage.local
  var MAX_ENTRIES_PER_TAB = 500; // ring buffer per sesi+tab
  var MAX_BG_EVENTS_PER_SESSION = 200;
  var MAX_HOPS_PER_SESSION = 100;
  var MERGE_WINDOW_MS = 15000; // window cocok header background <-> entry
  var SAVE_DEBOUNCE_MS = 500;
  var IMPORTANT_SCORE = 60; // >= ini = "⭐ Penting"
  var MAX_BODY_HTML = 500000; // 500 KB cap buat body HTML dokumen (v2.8 — sama kayak cap JSON/text di injected.js)
  var MAX_BODY_REQUEST = 50000; // 50 KB cap buat REQUEST body (v2.9 — cukup buat JSON API seperti track/finalize; body lebih besar dipotong dengan marker yang sama)

  // v2.11: auto-snapshot cerdas (tanpa tombol) — interstitial yang
  // render in-place lalu redirect pergi sebelum re-capture 5 dtk.
  var MAX_AUTO_SNAPSHOTS_PER_PAGE = 3; // max snapshot otomatis per halaman (tombol manual tidak kena cap)
  var AUTO_SNAP_MIN_TEXT_LEN = 20; // halaman dianggap "berisi" kalau teks terlihat >= 20 karakter
  var AUTO_SNAP_MIN_HTML_LEN = 5000; // ...atau HTML-nya >= 5 KB (halaman minim teks tapi substansial)
  var AUTO_SNAP_CHANGE_RATIO = 0.02; // kirim ulang kalau panjang HTML berubah > 2%

  var AUTH_KEYWORDS = [
    "authorization",
    "token",
    "csrf",
    "xsrf",
    "api-key",
    "apikey",
    "x-api",
    "signature",
    "sign",
    "nonce",
    "bearer",
    "session",
    "cookie"
  ];

  // Domain iklan / tracker / analytics — noise, skor dikurangi.
  // Gampang ditambah: tinggal append string ke array ini.
  var AD_DOMAINS = [
    "doubleclick.net",
    "googletagservices.com",
    "googlesyndication.com",
    "google-analytics.com",
    "googletagmanager.com",
    "mgid.com",
    "c.mgid.com",
    "adtrafficquality.google",
    "dtscout.com",
    "t.dtscout.com",
    "fedoq.com",
    "mrktmtrcs.net",
    "a.mrktmtrcs.net",
    "facebook.net",
    "connect.facebook.net",
    "hotjar.com",
    "clarity.ms",
    "criteo.com",
    "taboola.com",
    "outbrain.com",
    "adsystem.com",
    "adnxs.com",
    "moatads.com",
    "scorecardresearch.com",
    "quantserve.com",
    "adsrvr.org",
    "rlcdn.com",
    "demdex.net",
    "mathtag.com",
    "crwdcntrl.net",
    "everesttech.net",
    "omtrdc.net",
    "2o7.net",
    "tiqcdn.com",
    "tealiumiq.com",
    "segment.io",
    "amplitude.com",
    "mixpanel.com",
    "fullstory.com",
    "intercom.io",
    "drift.com",
    "hubspot.com",
    "hs-analytics.net",
    "ads-twitter.com",
    "analytics.twitter.com",
    "linkedin.com",
    "licdn.com",
    "pinterest.com",
    "pinimg.com",
    "snapchat.com",
    "tiktok.com",
    "byteoversea.com"
  ];

  var STATIC_EXT_REGEX =
    /\.(png|jpg|jpeg|gif|svg|webp|ico|woff|woff2|ttf|eot|css|mp4|mp3|webm|avif|bmp|otf|map)(\?.*)?$/i;

  var JS_CSS_EXT_REGEX = /\.(js|mjs|css)(\?.*)?$/i;

  // ---------------------------------------------------------------
  // URL helpers (pure)
  // ---------------------------------------------------------------
  function parseUrlInfo(rawUrl) {
    try {
      var u = new URL(rawUrl);
      var params = {};
      u.searchParams.forEach(function (v, k) {
        params[k] = v;
      });
      return {
        origin: u.origin,
        pathname: u.pathname,
        host: u.host,
        hostname: u.hostname,
        queryParams: params
      };
    } catch (e) {
      return { origin: "", pathname: rawUrl, host: "", hostname: "", queryParams: {} };
    }
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch (e) {
      return "";
    }
  }

  function isAdDomain(url) {
    var host = hostOf(url);
    if (!host) return false;
    for (var i = 0; i < AD_DOMAINS.length; i++) {
      var d = AD_DOMAINS[i].toLowerCase();
      if (host === d || host.endsWith("." + d)) return true;
    }
    return false;
  }

  function isStaticUrl(url) {
    return STATIC_EXT_REGEX.test(url || "");
  }

  // ---------------------------------------------------------------
  // normalizeOpenUrl(raw) -> string | null (pure, v2.10).
  // Normalisasi link yang ditempel user di textbox "Buka link" panel:
  // trim, buang sepasang tanda kutip pembungkus (hasil copy dari chat),
  // tambah "https://" kalau tidak ada skema, tolak sampah (kosong,
  // mengandung spasi, skema bukan http/https, host tanpa titik kecuali
  // localhost / IP). Dipakai content.js (validasi inline) dan
  // background.js (validasi ulang sebelum chrome.tabs.create).
  // ---------------------------------------------------------------
  function normalizeOpenUrl(raw) {
    if (typeof raw !== "string") return null;
    var s = raw.trim();
    if (!s) return null;
    // Buang sepasang tanda kutip pembungkus: "https://..." / 'https://...'
    if (s.length >= 2) {
      var first = s.charAt(0);
      var last = s.charAt(s.length - 1);
      if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
        s = s.slice(1, -1).trim();
      }
    }
    if (!s || /\s/.test(s)) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
      s = "https://" + s;
    }
    try {
      var u = new URL(s);
      if (u.protocol !== "http:" && u.protocol !== "https:") return null;
      var host = u.hostname || "";
      if (!host) return null;
      if (host !== "localhost" && host.indexOf(".") === -1) return null;
      return u.href;
    } catch (e) {
      return null;
    }
  }

  function isJsCssUrl(url) {
    return JS_CSS_EXT_REGEX.test(url || "");
  }

  // ---------------------------------------------------------------
  // truncateBody(str, limit) — potong string body ke limit (pure).
  // Marker sama kayak safeTruncate di injected.js, supaya export
  // jelas kalau body dipotong. Dipakai v2.8 buat body HTML dokumen.
  // ---------------------------------------------------------------
  function truncateBody(str, limit) {
    if (typeof str !== "string") return "";
    var max = typeof limit === "number" ? limit : MAX_BODY_HTML;
    if (str.length > max) {
      return str.slice(0, max) + "\n... [TRUNCATED BY VIBENET: Total " + str.length + " chars]";
    }
    return str;
  }

  // ---------------------------------------------------------------
  // v2.11: Auto-snapshot — deteksi perubahan halaman (pure).
  // textSampleFromHtml: teks terlihat halaman (script/style dibuang,
  // tag dibuang, whitespace diratakan) — dipakai buat membandingkan
  // apakah isi halaman benar-benar berubah. Sengaja teks LENGKAP
  // (bukan sampel 500 karakter pertama): perubahan teks yang posisinya
  // dalam di halaman tetap terdeteksi. Input dibatasi 100 KB pertama
  // supaya regex strip tidak mahal di halaman raksasa; perubahan di
  // luar itu tetap tertangkap lewat rasio panjang HTML.
  // autoSnapShouldSend(prev, next): true kalau snapshot otomatis
  // layak dikirim — pertama kali selalu kirim; sesudahnya hanya kalau
  // HTML berubah > 2% panjangnya ATAU sampel teks terlihatnya berubah.
  // Perubahan kecil (atribut/timer/class) tidak memicu kirim ulang.
  // autoSnapCapReached(count): true kalau cap per halaman tercapai.
  // autoSnapIsStartHost(sessionStartUrl, pageUrl): true kalau host
  // halaman ini sama dengan host URL awal sesi (host shortlink —
  // tempat challenge + interstitial tinggal). Generik: tidak ada
  // domain/host yang di-hardcode.
  // prev/next: {html, text} | null.
  // ---------------------------------------------------------------
  function textSampleFromHtml(html) {
    if (typeof html !== "string" || !html) return "";
    var s = html.slice(0, 100000);
    s = s.replace(/<script[\s\S]*?<\/script>/gi, " ");
    s = s.replace(/<style[\s\S]*?<\/style>/gi, " ");
    s = s.replace(/<[^>]+>/g, " ");
    s = s.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
    s = s.replace(/\s+/g, " ").trim();
    return s;
  }

  function autoSnapShouldSend(prev, next) {
    if (!next || !next.html) return false;
    if (!prev || !prev.html) return true; // snapshot otomatis pertama selalu kirim
    if (prev.html === next.html) return false;
    var prevLen = prev.html.length;
    var nextLen = next.html.length;
    var diff = Math.abs(nextLen - prevLen) / Math.max(prevLen, 1);
    if (diff > AUTO_SNAP_CHANGE_RATIO) return true;
    if ((prev.text || "") !== (next.text || "")) return true;
    return false;
  }

  function autoSnapCapReached(count) {
    return (count | 0) >= MAX_AUTO_SNAPSHOTS_PER_PAGE;
  }

  function autoSnapIsStartHost(sessionStartUrl, pageUrl) {
    var a = hostOf(sessionStartUrl || "");
    var b = hostOf(pageUrl || "");
    return !!a && a === b;
  }

  // ---------------------------------------------------------------
  // decodeJwtPayload(token) -> object | null (pure).
  // Decode payload JWT TANPA verifikasi signature (cuma buat baca
  // state: step/max_step/pid/slug — dipakai panel v2.9 buat nunjukin
  // state funnel secara live). null kalau token bukan JWT valid.
  // ---------------------------------------------------------------
  function decodeJwtPayload(token) {
    try {
      if (typeof token !== "string") return null;
      var parts = token.split(".");
      if (parts.length !== 3 || !parts[1]) return null;
      var b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var obj = JSON.parse(new TextDecoder("utf-8").decode(bytes));
      return obj && typeof obj === "object" ? obj : null;
    } catch (e) {
      return null;
    }
  }

  // ---------------------------------------------------------------
  // makeSnapshotEntry(opts) -> entry (pure).
  // Entri dokumen sintetis buat snapshot on-demand (v2.9): halaman
  // yang tidak punya entri NAV (mis. interstitial yang tidak pernah
  // terekam webRequest) tetap bisa dipotret — body HTML-nya disimpan
  // sebagai responseBody entri ini.
  // ---------------------------------------------------------------
  function makeSnapshotEntry(opts) {
    opts = opts || {};
    var ts = opts.timestamp || Date.now();
    return {
      id: "snap_" + ts + "_" + Math.random().toString(36).slice(2, 7),
      kind: "NAV",
      transport: "SNAPSHOT",
      url: opts.url || "",
      method: "GET",
      status: 200,
      statusText: "Snapshot",
      timestamp: ts,
      tabId: opts.tabId != null ? opts.tabId : null,
      sessionId: opts.sessionId || null,
      requestHeaders: {},
      responseHeaders: {},
      requestBody: "",
      responseBody: opts.html || "",
      contentType: "text/html",
      pageUrl: opts.url || "",
      isSnapshot: true
    };
  }

  // ---------------------------------------------------------------
  // scoreImportance(entry) -> 0..100
  // Semakin tinggi = semakin penting buat scrape / otomasi.
  // ---------------------------------------------------------------
  function scoreImportance(entry) {
    if (!entry || !entry.url) return 0;
    var score = 0;
    var url = entry.url || "";
    var urlLower = url.toLowerCase();
    var method = (entry.method || "GET").toUpperCase();
    var ct = ((entry.contentType || "") + "").toLowerCase();
    var status = entry.status || 0;
    var transport = entry.transport || "";

    // Sinyal positif
    if (ct.indexOf("json") !== -1) score += 30;
    else if (ct.indexOf("text/") !== -1 || ct.indexOf("javascript") !== -1) score += 5;

    var path = urlLower.split("?")[0];
    if (path.indexOf("/api/") !== -1 || path.indexOf("graphql") !== -1 || path.indexOf("/v1/") !== -1 || path.indexOf("/v2/") !== -1) score += 20;

    if (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") score += 15;

    // Header auth / token / cookie
    var reqH = entry.requestHeaders || {};
    var hasAuthHeader = false;
    Object.keys(reqH).forEach(function (k) {
      var kl = k.toLowerCase();
      if (AUTH_KEYWORDS.some(function (kw) { return kl.indexOf(kw) !== -1; })) hasAuthHeader = true;
    });
    if (hasAuthHeader) score += 20;

    // Set-Cookie di respons
    var resH = entry.responseHeaders || {};
    var hasSetCookie = Object.keys(resH).some(function (k) {
      return k.toLowerCase() === "set-cookie";
    });
    if (hasSetCookie) score += 15;

    // Redirect / error = penting buat trace rantai
    if (status >= 300 && status < 400) score += 15;
    else if (status >= 400) score += 10;

    // Token di URL atau body
    var body = (entry.requestBody || "") + " " + (entry.responseBody || "");
    if (
      urlLower.indexOf("token=") !== -1 ||
      urlLower.indexOf("auth") !== -1 ||
      urlLower.indexOf("session") !== -1 ||
      /"[^"]*(token|jwt|csrf|session|api[_-]?key)[^"]*"\s*:/i.test(body)
    ) {
      score += 15;
    }

    if (transport === "WS") score += 10;
    if (transport === "BEACON") score += 5;

    // Navigasi / redirect yang direkam background selalu relevan
    if (entry.kind === "NAV" || entry.kind === "REDIRECT") score += 15;
    if (entry.kind === "ERROR") score += 10;

    // Sinyal negatif (noise)
    if (isAdDomain(url)) score -= 40;
    if (isStaticUrl(url)) score -= 30;

    if (score < 0) score = 0;
    if (score > 100) score = 100;
    return score;
  }

  function isImportant(entry) {
    return scoreImportance(entry) >= IMPORTANT_SCORE;
  }

  // ---------------------------------------------------------------
  // Ring buffer (pure, immutable-ish: kembalikan array baru)
  // ---------------------------------------------------------------
  function ringPush(arr, item, max) {
    var out = (arr || []).slice();
    out.push(item);
    if (out.length > max) out.splice(0, out.length - max);
    return out;
  }

  // Cocokkan record header background dengan entry MAIN world.
  // Syarat: url + method sama, selisih waktu <= windowMs, dan (kalau
  // dua-duanya punya tabId) tabId sama.
  function findHeaderMatch(list, req, windowMs) {
    if (!list || !req) return null;
    var win = typeof windowMs === "number" ? windowMs : MERGE_WINDOW_MS;
    for (var i = list.length - 1; i >= 0; i--) {
      var bh = list[i];
      if (!bh || bh.url !== req.url) continue;
      if ((bh.method || "").toUpperCase() !== (req.method || "").toUpperCase()) continue;
      if (Math.abs((bh.timestamp || 0) - (req.timestamp || 0)) > win) continue;
      if (bh.tabId != null && req.tabId != null && bh.tabId !== req.tabId) continue;
      return bh;
    }
    return null;
  }

  // Dedup entri background vs entri MAIN world (dipakai content.js):
  // true kalau sudah ada entri sejenis di list.
  function hasTwin(list, entry, windowMs) {
    if (!list || !entry) return false;
    var win = typeof windowMs === "number" ? windowMs : MERGE_WINDOW_MS;
    for (var i = list.length - 1; i >= 0; i--) {
      var r = list[i];
      if (!r || r.url !== entry.url) continue;
      if ((r.method || "").toUpperCase() !== (entry.method || "").toUpperCase()) continue;
      if (Math.abs((r.timestamp || 0) - (entry.timestamp || 0)) > win) continue;
      if (r.transport === "WEBREQ" && entry.transport === "WEBREQ") continue; // dua event background = event berbeda, bukan kembaran
      return true;
    }
    return false;
  }

  // v2.12: findTwin(list, entry, windowMs) -> entri kembar TERDEKAT | null.
  // Sama syaratnya dengan hasTwin, tapi mengembalikan entrinya (bukan
  // boolean) dan memilih yang selisih waktunya paling kecil — supaya
  // merge tidak salah sasaran kalau ada beberapa request identik
  // berurutan. Kembar = satu WEBREQ + satu MAIN-world (FETCH/XHR/WS/
  // BEACON/dll). Dua WEBREQ bukan kembar, dua MAIN-world bukan kembar.
  // SNAPSHOT tidak pernah jadi kembar (itu dokumen, bukan request).
  function findTwin(list, entry, windowMs) {
    if (!list || !entry) return null;
    if (entry.transport === "SNAPSHOT") return null;
    var win = typeof windowMs === "number" ? windowMs : MERGE_WINDOW_MS;
    var best = null;
    var bestDt = Infinity;
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!r || r.url !== entry.url) continue;
      if (r.transport === "SNAPSHOT") continue;
      if ((r.method || "").toUpperCase() !== (entry.method || "").toUpperCase()) continue;
      var dt = Math.abs((r.timestamp || 0) - (entry.timestamp || 0));
      if (dt > win || dt >= bestDt) continue;
      var rIsWebreq = r.transport === "WEBREQ";
      var eIsWebreq = entry.transport === "WEBREQ";
      if (rIsWebreq === eIsWebreq) continue; // harus satu WEBREQ + satu MAIN
      if (r.tabId != null && entry.tabId != null && r.tabId !== entry.tabId) continue;
      best = r;
      bestDt = dt;
    }
    return best;
  }

  // v2.12: dedupeEntries(entries) -> array baru, tanpa kembar WEBREQ+MAIN.
  // Jaring pengaman terakhir di export: kalau live dedup kelewat satu
  // (race, restart service worker, bootstrap), export tetap bersih.
  // Aturan: untuk tiap pasangan kembar, simpan SATU entri — yang MAIN
  // (punya responseBody) menang atas WEBREQ; kalau dua-duanya MAIN /
  // dua-duanya WEBREQ, simpan yang pertama. Urutan asli dipertahankan.
  // Pure, tidak mengubah input.
  function dedupeEntries(entries) {
    if (!Array.isArray(entries)) return [];
    var out = [];
    var dropped = 0;
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (!e || !e.url) continue;
      var twin = findTwin(out, e, MERGE_WINDOW_MS);
      if (!twin) {
        out.push(e);
        continue;
      }
      dropped++;
      // e adalah MAIN, twin adalah WEBREQ -> ganti twin dengan e,
      // tapi pertahankan id WEBREQ supaya update background by-id
      // (DOC_HTML dsb.) tetap nyambung ke baris ini.
      if (e.transport !== "WEBREQ" && twin.transport === "WEBREQ") {
        var idx = out.indexOf(twin);
        var merged = {};
        Object.keys(twin).forEach(function (k) { merged[k] = twin[k]; });
        Object.keys(e).forEach(function (k) {
          if (k === "id") return;
          if (k === "requestBody" && !e.requestBody && twin.requestBody) return;
          if (k === "responseBody" && !e.responseBody && twin.responseBody) return;
          merged[k] = e[k];
        });
        merged.mergedFromWebreq = true;
        out[idx] = merged;
      }
      // e adalah WEBREQ, twin adalah MAIN -> buang e, MAIN sudah lengkap.
    }
    return out;
  }

  // ---------------------------------------------------------------
  // Session helpers (pure)
  // ---------------------------------------------------------------
  function makeSessionId() {
    return (
      "sess_" +
      Date.now().toString(36) +
      "_" +
      Math.random().toString(36).slice(2, 8)
    );
  }

  function shortSessionId(id) {
    if (!id) return "-";
    var parts = String(id).split("_");
    return parts.length >= 3 ? parts[1] + "…" + parts[2] : String(id).slice(0, 12);
  }

  function newSession(startUrl) {
    return {
      id: makeSessionId(),
      startTime: Date.now(),
      startUrl: startUrl || "",
      hops: [],
      bgEventCount: 0
    };
  }

  function formatTime(ts) {
    try {
      var d = new Date(ts);
      return (
        String(d.getHours()).padStart(2, "0") +
        ":" +
        String(d.getMinutes()).padStart(2, "0") +
        ":" +
        String(d.getSeconds()).padStart(2, "0")
      );
    } catch (e) {
      return "";
    }
  }

  // ---------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------
  globalThis.VibeNetLib = {
    SESSIONS_KEY: SESSIONS_KEY,
    MAX_ENTRIES_PER_TAB: MAX_ENTRIES_PER_TAB,
    MAX_BG_EVENTS_PER_SESSION: MAX_BG_EVENTS_PER_SESSION,
    MAX_HOPS_PER_SESSION: MAX_HOPS_PER_SESSION,
    MERGE_WINDOW_MS: MERGE_WINDOW_MS,
    SAVE_DEBOUNCE_MS: SAVE_DEBOUNCE_MS,
    IMPORTANT_SCORE: IMPORTANT_SCORE,
    MAX_BODY_HTML: MAX_BODY_HTML,
    MAX_BODY_REQUEST: MAX_BODY_REQUEST,
    MAX_AUTO_SNAPSHOTS_PER_PAGE: MAX_AUTO_SNAPSHOTS_PER_PAGE,
    AUTO_SNAP_MIN_TEXT_LEN: AUTO_SNAP_MIN_TEXT_LEN,
    AUTO_SNAP_MIN_HTML_LEN: AUTO_SNAP_MIN_HTML_LEN,
    AUTO_SNAP_CHANGE_RATIO: AUTO_SNAP_CHANGE_RATIO,
    textSampleFromHtml: textSampleFromHtml,
    autoSnapShouldSend: autoSnapShouldSend,
    autoSnapCapReached: autoSnapCapReached,
    autoSnapIsStartHost: autoSnapIsStartHost,
    decodeJwtPayload: decodeJwtPayload,
    makeSnapshotEntry: makeSnapshotEntry,
    truncateBody: truncateBody,
    AUTH_KEYWORDS: AUTH_KEYWORDS,
    AD_DOMAINS: AD_DOMAINS,
    STATIC_EXT_REGEX: STATIC_EXT_REGEX,
    JS_CSS_EXT_REGEX: JS_CSS_EXT_REGEX,
    parseUrlInfo: parseUrlInfo,
    hostOf: hostOf,
    normalizeOpenUrl: normalizeOpenUrl,
    isAdDomain: isAdDomain,
    isStaticUrl: isStaticUrl,
    isJsCssUrl: isJsCssUrl,
    scoreImportance: scoreImportance,
    isImportant: isImportant,
    ringPush: ringPush,
    findHeaderMatch: findHeaderMatch,
    hasTwin: hasTwin,
    findTwin: findTwin,
    dedupeEntries: dedupeEntries,
    makeSessionId: makeSessionId,
    shortSessionId: shortSessionId,
    newSession: newSession,
    formatTime: formatTime
  };
})();
