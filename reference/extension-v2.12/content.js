// VibeNet AI v2 - Content Script & Mobile Floating DevTools Overlay
// Combines MAIN world payload/response captures with Background Service Worker HTTP/Cookie headers,
// and provides one-click AI Prompt & Code Generators for Vibe Coding.
// v2: sesi capture nyambung antar navigasi/tab (sessionId + hops timeline),
//     skor kepentingan per endpoint, debounce persist ring buffer 500,
//     export v2 + Copy Flow Timeline.

(function () {
  if (window.__VIBENET_CS_LOADED__) return;
  window.__VIBENET_CS_LOADED__ = true;

  var L = globalThis.VibeNetLib;

  // State
  let isRecording = true;
  let requests = []; // Array of captured request objects (terbaru dulu)
  let rawBrowserHeaders = []; // Recent headers from chrome.webRequest
  let selectedReqId = null;
  let selectedIdsForBatch = new Set();
  let filterText = "";
  let filterType = "API"; // "ALL" | "API" | "POST" | "AUTH" | "WS" | "IMPORTANT"
  let sortMode = "time"; // "time" | "score"
  let activeDetailTab = "AI_PROMPT"; // "AI_PROMPT" | "RESPONSE" | "PAYLOAD" | "HEADERS" | "CODE"
  let isPanelOpen = false;
  let hopsCollapsed = false;

  // --- v2: Session ---
  let sessionId = null;
  let myTabId = null;
  let sessionMeta = { startTime: Date.now(), startUrl: "" };
  let hops = []; // [{index, url, from, transitionType, timestamp, durationFromPrev}]
  let saveTimer = null;

  // --- v2.9: posisi panel ngambang (drag) ---
  let fabPos = null; // {left, top} px di viewport, null = default kanan-bawah
  let panelPos = null; // {left, top, width} px, null = default bawah layar
  let suppressClickUntil = 0; // klik diabaikan sesaat sesudah drag
  let savePosTimer = null;

  // --- v2.10: textbox "Buka link di tab baru" (opsional) ---
  let openUrlText = ""; // isi textbox, dipertahankan antar re-render updateUI
  let openUrlError = ""; // pesan validasi inline ("" = tidak ada error)
  let openUrlPending = false; // true saat menunggu balasan OPEN_URL_NEW_TAB

  // --- v2.11: auto-snapshot cerdas (tanpa tombol) ---
  // Interstitial (challenge -> interstitial -> redirect) render
  // in-place lalu pergi sebelum re-capture DOC_HTML 5 dtk — jadi
  // ditangkap otomatis: sedini mungkin + tiap DOM berubah signifikan
  // (MutationObserver, debounce) + kesempatan terakhir di pagehide.
  // State ini per halaman (content script jalan ulang tiap navigasi).
  let autoSnapCount = 0; // snapshot otomatis yang sudah dikirim halaman ini (cap 3)
  let autoSnapLast = null; // {html, text} terakhir yang dikirim (deteksi perubahan)
  let autoSnapTimer = null; // timer debounce
  let autoSnapObserver = null; // MutationObserver halaman ini
  let autoSnapDone = false; // true sesudah pagehide/unload (berhenti total)
  let autoSnapUnloadFired = false; // guard: last-chance cuma sekali per dokumen

  function savePositionsSoon() {
    if (savePosTimer) clearTimeout(savePosTimer);
    savePosTimer = setTimeout(() => {
      savePosTimer = null;
      try {
        chrome.storage.local.set({ vibenet_fab_pos: fabPos, vibenet_panel_pos: panelPos });
      } catch (e) {}
    }, 300);
  }

  function loadPositions() {
    try {
      chrome.storage.local.get(["vibenet_fab_pos", "vibenet_panel_pos"], (res) => {
        if (!res) return;
        if (res.vibenet_fab_pos) fabPos = res.vibenet_fab_pos;
        if (res.vibenet_panel_pos) panelPos = res.vibenet_panel_pos;
        updateUI();
      });
    } catch (e) {}
  }

  const AUTH_KEYWORDS = L.AUTH_KEYWORDS;
  const STATIC_EXT_REGEX = L.STATIC_EXT_REGEX;

  function logsKey(sid, tabId) {
    return "vibenet_logs_" + sid + "_" + tabId;
  }

  // Load persisted recording state + sesi dari background
  try {
    chrome.storage.local.get(["vibenet_recording"], (res) => {
      if (typeof res.vibenet_recording === "boolean") {
        isRecording = res.vibenet_recording;
      }
      updateUI();
    });
  } catch (e) {}

  // Minta sesi ke background (background yang pegang mapping tab -> sesi).
  // Dipanggil sekali saat load, dan tiap kali BG_SESSION / BG_NEW_SESSION datang.
  function bootstrapSession() {
    try {
      chrome.runtime.sendMessage({ action: "GET_SESSION" }, (res) => {
        if (!res || !res.ok) return;
        myTabId = res.tabId;
        sessionId = res.sessionId;
        if (res.session) sessionMeta = res.session;
        if (Array.isArray(res.hops)) hops = res.hops;
        // v2.11: sesi sudah diketahui (startUrl/host awal jelas) —
        // evaluasi ulang auto-snapshot (konten mungkin sudah berubah
        // sebelum bootstrap selesai).
        scheduleAutoSnapshot("session-ready");
        // bgEvents (navigasi/redirect/completed) masuk ke daftar request.
        if (Array.isArray(res.bgEvents)) {
          res.bgEvents.forEach((ev) => {
            // v2.11: jangan dobel baris — entri NAV yang sudah dipotret
            // sebagai SNAPSHOT (auto/manual) tidak perlu masuk lagi
            // sebagai baris WEBREQ terpisah di export.
            var snapTwin = requests.some(
              (r) =>
                r &&
                r.transport === "SNAPSHOT" &&
                r.url === ev.url &&
                (r.method || "GET").toUpperCase() === (ev.method || "GET").toUpperCase() &&
                Math.abs((r.timestamp || 0) - (ev.timestamp || 0)) <= L.MERGE_WINDOW_MS
            );
            if (snapTwin) return;
            if (!requests.some((r) => r.id === ev.id)) {
              // v2.12: bgEvent WEBREQ yang kembarannya (MAIN) sudah
              // ada di requests — gabung, jangan tambah baris dobel
              // (kasus restart / bootstrap ulang).
              scoreEntry(ev);
              if (!mergeIntoTwin(ev)) requests.push(ev);
            }
          });
          requests.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
          if (requests.length > L.MAX_ENTRIES_PER_TAB) {
            requests.length = L.MAX_ENTRIES_PER_TAB;
          }
        }
        loadPersistedLogs();
        updateUI();
      });
    } catch (e) {}
  }

  function loadPersistedLogs() {
    if (!sessionId || myTabId == null) return;
    try {
      const key = logsKey(sessionId, myTabId);
      chrome.storage.local.get([key, "vibenet_PersistedLogs"], (res) => {
        let stored = res[key];
        // Migrasi sekali dari kunci v1 kalau kunci v2 masih kosong.
        if (!Array.isArray(stored) || stored.length === 0) {
          if (Array.isArray(res.vibenet_PersistedLogs) && res.vibenet_PersistedLogs.length > 0) {
            stored = res.vibenet_PersistedLogs;
            chrome.storage.local.remove(["vibenet_PersistedLogs"]);
          }
        }
        if (Array.isArray(stored) && stored.length > 0) {
          const seen = new Set(requests.map((r) => r.id));
          stored.forEach((r) => {
            if (!seen.has(r.id)) {
              scoreEntry(r);
              // v2.12: entri tersimpan yang kembarannya sudah ada
              // (WEBREQ di storage vs MAIN di memori, atau sebaliknya)
              // digabung, bukan didobel.
              if (!mergeIntoTwin(r)) requests.push(r);
            }
          });
          requests.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
          if (requests.length > L.MAX_ENTRIES_PER_TAB) {
            requests.length = L.MAX_ENTRIES_PER_TAB;
          }
        }
        updateUI();
      });
    } catch (e) {}
  }

  // v2: debounce 500ms + append-only ring buffer max 500 entri per sesi+tab.
  // (v1 menulis ulang 120 entri di SETIAP request — rawan hilang pas navigasi.)
  function saveLogsToStorage() {
    if (!sessionId || myTabId == null) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        const trimmed = requests.slice(0, L.MAX_ENTRIES_PER_TAB);
        chrome.storage.local.set({ [logsKey(sessionId, myTabId)]: trimmed });
      } catch (e) {}
    }, L.SAVE_DEBOUNCE_MS);
  }

  // v2.11: tulis storage SEKETIKA (tanpa debounce) — dipakai jalur
  // last-chance pagehide: halaman mau pergi, debounce 500ms tidak
  // akan sempat jalan. Best-effort: panggilannya sinkron, tulisannya
  // async, tapi Chrome umumnya menyelesaikan tulis yang sudah dimulai
  // saat pagehide.
  function saveLogsNow() {
    if (!sessionId || myTabId == null) return;
    try {
      const trimmed = requests.slice(0, L.MAX_ENTRIES_PER_TAB);
      chrome.storage.local.set({ [logsKey(sessionId, myTabId)]: trimmed });
    } catch (e) {}
  }

  function scoreEntry(req) {
    if (typeof req.score !== "number") {
      req.score = L.scoreImportance(req);
    }
    req.isImportant = req.score >= L.IMPORTANT_SCORE;
    req.hasAuth = req.hasAuth != null ? req.hasAuth : detectAuth(req);
    req.isJson = req.isJson != null ? req.isJson : detectJson(req);
    // v2.9: requestBody selalu string di export ("" kalau tidak ada
    // body, mis. GET) — jangan biarkan null lolos dari entri WEBREQ.
    if (req.requestBody == null) req.requestBody = "";
    if (sessionId) req.sessionId = sessionId;
    if (myTabId != null) req.tabId = myTabId;
    return req;
  }

  // Merge browser-level headers (Cookie, User-Agent, Authorization) with MAIN-world captured request
  function tryMergeBrowserHeaders(reqItem) {
    const bh = L.findHeaderMatch(rawBrowserHeaders, reqItem, L.MERGE_WINDOW_MS);
    if (bh) {
      reqItem.requestHeaders = Object.assign({}, bh.requestHeaders || {}, reqItem.requestHeaders || {});
      if (bh.responseHeaders && Object.keys(bh.responseHeaders).length > 0) {
        reqItem.responseHeaders = Object.assign({}, bh.responseHeaders, reqItem.responseHeaders || {});
      }
      // v2.9: body yang ditangkap webRequest.onBeforeRequest (background)
      // mengisi kekosongan kalau hook MAIN world tidak melihat body-nya
      // (mis. request dari worker / konteks lain).
      if (!reqItem.requestBody && bh.requestBody) reqItem.requestBody = bh.requestBody;
    }
    // v2.9: response headers bisa datang di record terpisah (race:
    // onHeadersReceived jalan SEBELUM body response selesai dibaca,
    // sementara emit MAIN world baru terjadi sesudah body terbaca) —
    // cari record terbaru yang punya responseHeaders dan gabungkan.
    for (let i = rawBrowserHeaders.length - 1; i >= 0; i--) {
      const r = rawBrowserHeaders[i];
      if (
        r &&
        r.responseHeaders &&
        Object.keys(r.responseHeaders).length > 0 &&
        L.findHeaderMatch([r], reqItem, L.MERGE_WINDOW_MS)
      ) {
        reqItem.responseHeaders = Object.assign({}, r.responseHeaders, reqItem.responseHeaders || {});
        break;
      }
    }
    scoreEntry(reqItem);
  }

  function detectAuth(req) {
    const allHeaderKeys = Object.keys(req.requestHeaders || {}).map((k) => k.toLowerCase());
    for (const key of allHeaderKeys) {
      if (AUTH_KEYWORDS.some((kw) => key.includes(kw))) return true;
    }
    const urlLower = (req.url || "").toLowerCase();
    if (urlLower.includes("token=") || urlLower.includes("auth") || urlLower.includes("login") || urlLower.includes("session")) {
      return true;
    }
    return false;
  }

  function detectJson(req) {
    const ct = (req.contentType || "").toLowerCase();
    if (ct.includes("json")) return true;
    const body = (req.responseBody || "").trim();
    return (body.startsWith("{") && body.endsWith("}")) || (body.startsWith("[") && body.endsWith("]"));
  }

  // v2.12: gabung satu entri MAIN-world ke kembaran WEBREQ-nya (atau
  // sebaliknya) — dipakai ingest(), bootstrapSession() dan
  // loadPersistedLogs(). Mengembalikan true kalau entri sudah digabung
  // (tidak perlu baris baru), false kalau tidak ada kembar.
  // Aturan merge: MAIN menang untuk body (requestBody/responseBody/
  // contentType/transport), WEBREQ menang untuk status/header kalau
  // MAIN kosong. Id WEBREQ dipertahankan supaya update background
  // by-id (DOC_HTML dsb.) tetap nyambung.
  function mergeIntoTwin(entry) {
    if (!entry || !entry.url || entry.transport === "SNAPSHOT") return false;
    const twin = L.findTwin ? L.findTwin(requests, entry, L.MERGE_WINDOW_MS) : null;
    if (!twin) return false;
    if (entry.transport !== "WEBREQ" && twin.transport === "WEBREQ") {
      // MAIN datang belakangan (kasus umum: onCompleted lebih cepat
      // dari emit MAIN yang nunggu body response terbaca) — upgrade
      // baris WEBREQ di tempat, jangan bikin baris kedua.
      const keepId = twin.id;
      if (entry.status) twin.status = entry.status;
      if (entry.statusText) twin.statusText = entry.statusText;
      if (entry.kind) twin.kind = entry.kind;
      twin.transport = entry.transport;
      twin.mergedFromWebreq = true;
      if (entry.requestBody) twin.requestBody = entry.requestBody;
      if (entry.responseBody) twin.responseBody = entry.responseBody;
      if (entry.contentType) twin.contentType = entry.contentType;
      if (entry.pageUrl) twin.pageUrl = entry.pageUrl;
      twin.requestHeaders = Object.assign({}, twin.requestHeaders || {}, entry.requestHeaders || {});
      twin.responseHeaders = Object.assign({}, twin.responseHeaders || {}, entry.responseHeaders || {});
      twin.id = keepId;
      scoreEntry(twin);
      return true;
    }
    if (entry.transport === "WEBREQ" && twin.transport !== "WEBREQ") {
      // WEBREQ datang belakangan — tempel status/header/body-nya ke
      // baris MAIN yang sudah ada, jangan bikin baris kedua.
      if (entry.status) twin.status = entry.status;
      if (entry.statusText) twin.statusText = entry.statusText;
      if (!twin.requestBody && entry.requestBody) twin.requestBody = entry.requestBody;
      twin.responseHeaders = Object.assign({}, entry.responseHeaders || {}, twin.responseHeaders || {});
      scoreEntry(twin);
      return true;
    }
    return false;
  }

  // Satu pintu masuk semua entri baru (MAIN world + background).
  function ingest(payload) {
    if (!payload || !payload.url) return;
    tryMergeBrowserHeaders(payload);
    // v2.12: WEBREQ sering tiba DULUAN (onCompleted cepat, emit MAIN
    // nunggu body terbaca) — ini jalur yang selama ini bikin dobel
    // di export. Gabung ke kembaran WEBREQ kalau ada.
    if (mergeIntoTwin(payload)) {
      saveLogsToStorage();
      updateUI();
      return;
    }
    requests.unshift(payload);
    if (requests.length > L.MAX_ENTRIES_PER_TAB) requests.pop();
    saveLogsToStorage();
    updateUI();
  }

  // =========================================================
  // v2.8: Tangkap body HTML dokumen (navigasi main-frame)
  // Masalah: entri navigasi (kind NAV) direkam background via
  // webRequest, dan webRequest di MV3 TIDAK BISA baca response
  // body — jadi responseBody-nya selalu "". Satu-satunya yang
  // bisa baca HTML dokumen adalah content script ini (dia jalan
  // di halaman itu sendiri): document.documentElement.outerHTML.
  // HTML ditempel ke entri NAV yang cocok (tabId + URL) sebagai
  // responseBody, dan dikirim juga ke background supaya salinan
  // bgEvent di session store ikut berisi body.
  // =========================================================
  var DOC_HTML_RECAPTURE_MS = 5000; // re-capture 5 dtk setelah load (konten JS-rendered)
  var DOC_HTML_MATCH_WINDOW_MS = 120000; // fallback: NAV terbaru dalam 120 dtk

  // Cari entri navigasi dokumen untuk halaman ini.
  function findDocEntry() {
    var here = window.location.href;
    var i, r;
    for (i = 0; i < requests.length; i++) {
      r = requests[i];
      if (r && r.kind === "NAV" && r.url === here) return r;
    }
    // Fallback: entri NAV terbaru di tab ini (mis. URL berubah sedikit
    // karena redirect sesudah onCompleted).
    var now = Date.now();
    for (i = 0; i < requests.length; i++) {
      r = requests[i];
      if (r && r.kind === "NAV" && Math.abs(now - (r.timestamp || 0)) <= DOC_HTML_MATCH_WINDOW_MS) return r;
    }
    return null;
  }

  // Tempel HTML ke entri yang cocok. Selalu simpan yang TERBARU
  // (docHtmlAt): HTML lama tidak pernah menimpa yang lebih baru.
  // opts.auto (v2.11): tandai entri ini hasil auto-snapshot, supaya
  // di export kelihatan bedanya dari DOC_HTML terjadwal / manual.
  function attachDocHtml(html, timestamp, opts) {
    if (!html) return false;
    var entry = findDocEntry();
    if (!entry) return false;
    var at = timestamp || Date.now();
    if (entry.docHtmlAt != null && at < entry.docHtmlAt) return false;
    entry.responseBody = html;
    entry.docHtmlAt = at;
    if (opts && opts.auto) {
      entry.autoSnapshot = true;
      entry.autoSnapshotAt = at;
    }
    if (!entry.contentType) entry.contentType = "text/html";
    scoreEntry(entry);
    saveLogsToStorage();
    updateUI();
    return true;
  }

  // Baca HTML dokumen saat ini, tempel ke entri NAV, kirim ke background.
  function captureDocumentHtml(reason) {
    try {
      var de = document.documentElement;
      if (!de || de.tagName !== "HTML") return false; // bukan dokumen HTML (PDF/XML/dll.)
      var html = de.outerHTML || "";
      if (!html) return false;
      var clipped = L.truncateBody(html, L.MAX_BODY_HTML);
      var at = Date.now();
      attachDocHtml(clipped, at);
      // Kirim ke background: salinan bgEvent di session store ikut
      // berisi body (dipakai bootstrap tab lain / setelah restart).
      try {
        chrome.runtime.sendMessage({
          action: "DOC_HTML",
          tabId: myTabId,
          url: window.location.href,
          html: clipped,
          timestamp: at
        });
      } catch (e) {}
      return true;
    } catch (e) {
      return false;
    }
  }

  // Jadwal capture: saat DOM siap, saat load selesai, + re-capture
  // beberapa detik sesudah load (konten yang dirender JS belakangan,
  // mis. link "continue" yang baru muncul setelah timer).
  function scheduleDocCapture() {
    var runLoad = function () {
      captureDocumentHtml("load");
      setTimeout(function () {
        captureDocumentHtml("recapture");
      }, DOC_HTML_RECAPTURE_MS);
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () {
        captureDocumentHtml("domcontentloaded");
      });
      window.addEventListener("load", runLoad);
    } else {
      captureDocumentHtml("immediate");
      if (document.readyState !== "complete") {
        window.addEventListener("load", runLoad);
      } else {
        setTimeout(function () {
          captureDocumentHtml("recapture");
        }, DOC_HTML_RECAPTURE_MS);
      }
    }
  }

  // =========================================================
  // v2.9: Snapshot halaman on-demand (tombol 📸 di panel)
  // Potret document.documentElement.outerHTML halaman AKTIF saat itu
  // juga. Kalau halaman ini sudah punya entri NAV, HTML ditempel ke
  // entri itu (mesin DOC_HTML v2.8). Kalau TIDAK punya — kasus
  // interstitial move2link yang selama ini 0 entri di capture —
  // dibuat entri dokumen sintetis (transport SNAPSHOT) supaya halaman
  // itu tetap masuk sesi + export. Jalan meski recording dijeda
  // (aksi manual eksplisit dari Levin).
  // =========================================================
  function snapshotCurrentPage() {
    var html = "";
    try {
      var de = document.documentElement;
      if (!de || de.tagName !== "HTML") {
        showToast("⚠️ Halaman ini bukan dokumen HTML");
        return;
      }
      html = L.truncateBody(de.outerHTML || "", L.MAX_BODY_HTML);
    } catch (e) {
      showToast("⚠️ Gagal membaca halaman");
      return;
    }
    if (!html) {
      showToast("⚠️ Halaman kosong");
      return;
    }
    var at = Date.now();
    if (findDocEntry()) {
      attachDocHtml(html, at);
      try {
        chrome.runtime.sendMessage({
          action: "DOC_HTML",
          tabId: myTabId,
          url: window.location.href,
          html: html,
          timestamp: at
        });
      } catch (e) {}
      showToast(`📸 Snapshot ditempel ke entri NAV (${Math.round(html.length / 1024)} KB)`);
      return;
    }
    var entry = L.makeSnapshotEntry({
      url: window.location.href,
      html: html,
      tabId: myTabId,
      sessionId: sessionId,
      timestamp: at
    });
    ingest(entry);
    try {
      chrome.runtime.sendMessage({ action: "SNAPSHOT", entry: entry });
    } catch (e) {}
    showToast(`📸 Snapshot disimpan (${Math.round(html.length / 1024)} KB)`);
  }

  // =========================================================
  // v2.11: Auto-snapshot CERDAS (tanpa tombol)
  // Masalah: interstitial shortlink (challenge lolos -> halaman
  // berubah in-place jadi interstitial -> redirect pergi) tidak
  // pernah masuk capture otomatis — DOC_HTML cuma motret saat load
  // (masih HTML challenge) + re-capture +5 dtk (halaman sudah pergi).
  // Tombol 📸 manual ada sejak v2.9, tapi Levin bingung kapan harus
  // menekannya. Jadi sekarang ditangkap OTOMATIS:
  //   (a) sedini mungkin (content script jalan di document_start),
  //   (b) tiap DOM berubah signifikan (MutationObserver + debounce
  //       ~400ms) — ini yang menangkap interstitial yang render
  //       in-place sesudah "Verifikasi berhasil",
  //   (c) kesempatan terakhir di pagehide/beforeunload — state akhir
  //       halaman disimpan tepat sebelum redirect pergi.
  // GENERIK (tidak ada domain/host/slug yang di-hardcode):
  // auto-snapshot dikirim kalau host halaman ini == host URL awal
  // sesi (host shortlink — tempat challenge + interstitial tinggal),
  // ATAU di pagehide kalau halaman ini TIDAK PUNYA entri NAV sama
  // sekali (kasus interstitial secara umum, di host mana pun).
  // Dedup: hanya kirim kalau HTML berubah signifikan sejak snapshot
  // otomatis terakhir (panjang berubah >2% atau teks terlihat berubah
  // — lihat L.autoSnapShouldSend), max 3x per halaman, cap body
  // 500 KB yang sama. Halaman yang sudah punya entri NAV tidak
  // menambah baris baru — body NAV-nya di-refresh (sama seperti
  // DOC_HTML); baris sintetis SNAPSHOT baru hanya dibuat kalau
  // memang tidak ada entri NAV. Tombol 📸 manual tetap ada (backup).
  // Jalan meski recording dijeda (sama seperti DOC_HTML + snapshot
  // manual) — interstitial adalah bagian flow yang sedang direkam.
  // =========================================================
  var AUTO_SNAP_DEBOUNCE_MS = 400; // jeda tenang sesudah mutasi terakhir sebelum motret

  // Baca HTML + sampel teks terlihat halaman saat ini.
  function readPageHtml() {
    try {
      var de = document.documentElement;
      if (!de || de.tagName !== "HTML") return null;
      var html = L.truncateBody(de.outerHTML || "", L.MAX_BODY_HTML);
      if (!html) return null;
      return { html: html, text: L.textSampleFromHtml ? L.textSampleFromHtml(html) : "" };
    } catch (e) {
      return null;
    }
  }

  // Halaman "berisi" (layak dipotret) atau cuma shell kosong?
  // Shell awal (belum ada konten) tidak menghabiskan slot cap.
  function autoSnapMeaningful(cur) {
    if (!cur) return false;
    if ((cur.text || "").length >= L.AUTO_SNAP_MIN_TEXT_LEN) return true;
    return cur.html.length >= L.AUTO_SNAP_MIN_HTML_LEN;
  }

  // Satu percobaan auto-snapshot. reason: "early" | "dom-change" |
  // "session-ready" | "pagehide" | "beforeunload". Kembalikan true
  // kalau snapshot terkirim. Tidak pernah throw.
  function autoSnapshot(reason) {
    try {
      if (autoSnapDone) return false;
      if (L.autoSnapCapReached(autoSnapCount)) {
        stopAutoSnapshot();
        return false;
      }
      var cur = readPageHtml();
      if (!autoSnapMeaningful(cur)) return false;
      if (!L.autoSnapShouldSend(autoSnapLast, cur)) return false;
      var isPagehide = reason === "pagehide" || reason === "beforeunload";
      var isStartHost = L.autoSnapIsStartHost(sessionMeta.startUrl || "", window.location.href);
      var entry = findDocEntry();
      // Di luar host awal sesi, cuma pagehide tanpa entri NAV yang
      // boleh mengirim (kasus interstitial umum). Alasannya: di awal
      // hidup halaman, entri NAV-nya memang belum tiba — menilai
      // "tidak ada NAV" sebelum pagehide akan salah potret halaman
      // normal sebagai snapshot sintetis.
      if (!isStartHost && !(isPagehide && !entry)) return false;
      var at = Date.now();
      if (entry) {
        // Sudah ada entri NAV: refresh body-nya + tandai auto.
        if (!attachDocHtml(cur.html, at, { auto: true })) return false;
        try {
          chrome.runtime.sendMessage({
            action: "DOC_HTML",
            tabId: myTabId,
            url: window.location.href,
            html: cur.html,
            timestamp: at,
            autoSnapshot: true,
            autoSnapshotAt: at
          });
        } catch (e) {}
        if (isPagehide) saveLogsNow(); // debounce tidak sempat jalan
      } else {
        // Tidak ada entri NAV: buat baris sintetis (jalur v2.9),
        // ditandai auto supaya di export kelihatan bedanya.
        var snap = L.makeSnapshotEntry({
          url: window.location.href,
          html: cur.html,
          tabId: myTabId,
          sessionId: sessionId,
          timestamp: at
        });
        snap.auto = true;
        snap.source = "AUTO_SNAPSHOT";
        if (isPagehide) {
          // Halaman mau pergi: masukkan langsung tanpa updateUI
          // (panel ikut hilang) + simpan storage seketika.
          scoreEntry(snap);
          requests.unshift(snap);
          if (requests.length > L.MAX_ENTRIES_PER_TAB) requests.pop();
          saveLogsNow();
        } else {
          ingest(snap);
        }
        try {
          chrome.runtime.sendMessage({ action: "SNAPSHOT", entry: snap });
        } catch (e) {}
      }
      autoSnapLast = cur;
      autoSnapCount++;
      if (!isPagehide) updateUI(); // refresh penghitung "📸 Auto: N" di panel
      if (L.autoSnapCapReached(autoSnapCount)) stopAutoSnapshot();
      return true;
    } catch (e) {
      return false;
    }
  }

  // Debounce: tunggu halaman tenang ~400ms sesudah mutasi terakhir.
  function scheduleAutoSnapshot(reason) {
    if (autoSnapDone) return;
    if (autoSnapTimer) clearTimeout(autoSnapTimer);
    autoSnapTimer = setTimeout(function () {
      autoSnapTimer = null;
      autoSnapshot(reason);
    }, AUTO_SNAP_DEBOUNCE_MS);
  }

  // Nyalakan observer + tangkapan awal. Main frame saja (content
  // script ini memang cuma di-inject ke top frame, tapi dicek lagi
  // supaya sub-frame tidak pernah memicu auto-snapshot).
  function startAutoSnapshot() {
    if (autoSnapObserver || autoSnapDone) return;
    if (window.top !== window.self) return;
    var target = document.documentElement;
    if (!target) {
      document.addEventListener("DOMContentLoaded", function onDCL() {
        document.removeEventListener("DOMContentLoaded", onDCL);
        startAutoSnapshot();
      });
      return;
    }
    try {
      autoSnapObserver = new MutationObserver(function () {
        if (autoSnapDone) return;
        scheduleAutoSnapshot("dom-change");
      });
      autoSnapObserver.observe(target, { childList: true, subtree: true, characterData: true });
    } catch (e) {
      autoSnapObserver = null;
    }
    // Tangkap secepat mungkin — jangan tunggu DOMContentLoaded / load.
    scheduleAutoSnapshot("early");
  }

  function stopAutoSnapshot() {
    autoSnapDone = true;
    if (autoSnapTimer) {
      clearTimeout(autoSnapTimer);
      autoSnapTimer = null;
    }
    if (autoSnapObserver) {
      try {
        autoSnapObserver.disconnect();
      } catch (e) {}
      autoSnapObserver = null;
    }
  }

  // Kesempatan terakhir sebelum redirect pergi + jaga-jaga bfcache
  // (halaman yang kembali dari bfcache tidak menjalankan ulang
  // content script — observer dinyalakan lagi di pageshow).
  function wireAutoSnapshotUnload() {
    var lastChance = function (reason) {
      if (autoSnapUnloadFired) return;
      autoSnapUnloadFired = true;
      try {
        autoSnapshot(reason);
      } catch (e) {}
      stopAutoSnapshot();
    };
    window.addEventListener("pagehide", function () {
      lastChance("pagehide");
    });
    window.addEventListener("beforeunload", function () {
      lastChance("beforeunload");
    });
    window.addEventListener("pageshow", function (e) {
      if (e && e.persisted && autoSnapDone) {
        autoSnapDone = false;
        autoSnapUnloadFired = false;
        startAutoSnapshot();
      }
    });
  }

  // v2.9: info JWT live dari URL saat ini (?token=) — dipakai panel
  // buat nunjukin state funnel (step X/Y, pid, slug). null kalau
  // tidak ada token / bukan JWT valid. Generik: field apa pun yang
  // ada di payload ditampilkan apa adanya.
  function currentJwtInfo() {
    try {
      var u = new URL(window.location.href);
      var tok = u.searchParams.get("token");
      if (!tok) return null;
      return L.decodeJwtPayload(tok);
    } catch (e) {
      return null;
    }
  }

  // =========================================================
  // v2.10: Buka link di tab baru + sesi baru (fitur OPSIONAL)
  // Textbox di panel -> validasi (L.normalizeOpenUrl) -> pesan ke
  // background (OPEN_URL_NEW_TAB) -> tab baru aktif + sesi baru yang
  // startUrl-nya = link tersebut. Kalau user tidak memakai fitur ini,
  // tidak ada yang berubah: recording/sesi di tab ini jalan seperti
  // biasa. Membuka tab juga menyalakan recording (niat eksplisit
  // "Buka & Rekam" — kalau recording sedang pause, tab baru tidak
  // akan merekam apa-apa dan user bingung).
  // =========================================================
  function openUrlInNewTab() {
    if (openUrlPending) return;
    var normalized = L.normalizeOpenUrl ? L.normalizeOpenUrl(openUrlText) : null;
    if (!normalized) {
      openUrlError = "Masukkan link yang valid — contoh: move2link.co/8ca083f";
      updateUI();
      var inp = shadowRoot ? shadowRoot.querySelector("#vn-open-url-input") : null;
      if (inp) {
        try {
          inp.focus();
        } catch (e) {}
      }
      return;
    }
    openUrlError = "";
    openUrlPending = true;
    // Niat eksplisit merekam link baru — nyalakan recording kalau pause.
    if (!isRecording) {
      isRecording = true;
      try {
        chrome.storage.local.set({ vibenet_recording: true });
      } catch (e) {}
    }
    updateUI();
    try {
      chrome.runtime.sendMessage({ action: "OPEN_URL_NEW_TAB", url: openUrlText }, function (res) {
        openUrlPending = false;
        if (res && res.ok) {
          openUrlText = "";
          openUrlError = "";
          showToast("🚀 Tab baru dibuka — sesi baru dimulai");
        } else {
          openUrlError = (res && res.error) || "Gagal membuka tab";
        }
        updateUI();
      });
    } catch (e) {
      openUrlPending = false;
      openUrlError = "Gagal membuka tab";
      updateUI();
    }
  }

  // Listen to MAIN world messages
  window.addEventListener("message", (event) => {
    if (!isRecording) return;
    if (!event.data || event.data.source !== "VIBENET_MAIN") return;
    ingest(event.data.payload);
  });

  // Listen to Background Service Worker messages
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.source !== "VIBENET_BG") return;

    if (msg.type === "TOGGLE_PANEL") {
      isPanelOpen = !isPanelOpen;
      updateUI();
      return;
    }

    if (msg.type === "BG_SESSION") {
      // Tab ini mewarisi / mendapat sesi (mis. dibuka dari tab sesi).
      if (msg.payload && msg.payload.sessionId) {
        sessionId = msg.payload.sessionId;
        if (msg.payload.tabId != null) myTabId = msg.payload.tabId;
        loadPersistedLogs();
        // v2.11: sesi (dan startUrl-nya) bisa berubah — evaluasi ulang
        // auto-snapshot dengan host awal yang baru.
        scheduleAutoSnapshot("session-ready");
        updateUI();
      }
      return;
    }

    if (msg.type === "BG_NEW_SESSION") {
      if (msg.payload && msg.payload.sessionId) {
        const oldKey = sessionId && myTabId != null ? logsKey(sessionId, myTabId) : null;
        if (oldKey) {
          try {
            chrome.storage.local.remove([oldKey]);
          } catch (e) {}
        }
        sessionId = msg.payload.sessionId;
        sessionMeta = { startTime: Date.now(), startUrl: window.location.href };
        hops = [];
        requests = [];
        selectedReqId = null;
        selectedIdsForBatch.clear();
        showToast("🆕 Sesi baru dimulai");
        // v2.11: sesi baru = halaman ini jadi host awal — evaluasi
        // ulang auto-snapshot.
        scheduleAutoSnapshot("session-ready");
        updateUI();
      }
      return;
    }

    if (msg.type === "BG_HOP") {
      if (msg.payload && msg.payload.hop) {
        const hop = msg.payload.hop;
        if (msg.payload.sessionId) sessionId = msg.payload.sessionId;
        const last = hops[hops.length - 1];
        if (!last || last.url !== hop.url || Math.abs((hop.timestamp || 0) - (last.timestamp || 0)) >= 2000) {
          hops.push(hop);
          if (hops.length > L.MAX_HOPS_PER_SESSION) {
            hops.splice(0, hops.length - L.MAX_HOPS_PER_SESSION);
          }
        }
        updateUI();
      }
      return;
    }

    if (msg.type === "BG_EVENT") {
      if (!isRecording) return;
      const ev = msg.payload;
      if (!ev || !ev.url) return;
      // v2.8: update dari background untuk entri yang SUDAH ada
      // (mis. DOC_HTML yang ditempel ke bgEvent lalu didorong balik)
      // — gabung berdasarkan id, jangan dobel baris. Body HTML baru
      // hanya menimpa kalau lebih baru (docHtmlAt); body kosong tidak
      // pernah menghapus body yang sudah ada.
      for (const r of requests) {
        if (r.id === ev.id) {
          if (ev.status) r.status = ev.status;
          if (ev.statusText) r.statusText = ev.statusText;
          r.responseHeaders = Object.assign({}, ev.responseHeaders || {}, r.responseHeaders || {});
          // v2.9: body dari background ikut ditempel kalau lokal kosong.
          if (!r.requestBody && ev.requestBody) r.requestBody = ev.requestBody;
          if (ev.responseBody) {
            const evAt = ev.docHtmlAt || 0;
            if (r.docHtmlAt == null || evAt >= r.docHtmlAt) {
              r.responseBody = ev.responseBody;
              if (ev.docHtmlAt != null) r.docHtmlAt = ev.docHtmlAt;
            }
          }
          // v2.11: penanda auto-snapshot dari background ikut disalin.
          if (ev.autoSnapshot) {
            r.autoSnapshot = true;
            if (ev.autoSnapshotAt != null) r.autoSnapshotAt = ev.autoSnapshotAt;
          }
          scoreEntry(r);
          saveLogsToStorage();
          updateUI();
          return;
        }
      }
      // v2.12: dedup dua arah via mergeIntoTwin (satu helper untuk
      // WEBREQ->MAIN dan MAIN->WEBREQ). Dulu di sini merge-nya tidak
      // memanggil saveLogsToStorage(), jadi hasil merge hilang pas
      // tab di-reload — sekarang disimpan.
      if (mergeIntoTwin(ev)) {
        saveLogsToStorage();
        updateUI();
        return;
      }
      ingest(ev);
      // v2.8: entri NAV untuk halaman ini baru datang — tempel HTML
      // dokumen saat ini (re-capture terjadwal tetap jalan sesudahnya).
      if (ev.kind === "NAV" && ev.url === window.location.href) {
        captureDocumentHtml("bg-nav");
      }
      return;
    }

    if (!isRecording) return;

    if (msg.type === "WEBREQUEST_HEADERS") {
      const bh = msg.payload;
      rawBrowserHeaders.push(bh);
      if (rawBrowserHeaders.length > 200) rawBrowserHeaders.shift();

      // Also check if a request already arrived from MAIN world and needs its headers enriched
      for (const r of requests) {
        if (L.findHeaderMatch([bh], r, L.MERGE_WINDOW_MS)) {
          r.requestHeaders = Object.assign({}, bh.requestHeaders, r.requestHeaders || {});
          scoreEntry(r);
          updateUI();
          break;
        }
      }
    } else if (msg.type === "WEBREQUEST_RESPONSE_HEADERS") {
      const rh = msg.payload;
      // v2.9: simpan juga sebagai record mentah — entri MAIN world baru
      // di-emit sesudah body response terbaca (lebih lambat dari
      // onHeadersReceived), jadi tanpa record ini responseHeaders-nya
      // hilang (race). tryMergeBrowserHeaders mengambilnya dari sini.
      rawBrowserHeaders.push({
        requestId: rh.requestId,
        url: rh.url,
        method: rh.method,
        timestamp: rh.timestamp || Date.now(),
        tabId: rh.tabId,
        responseHeaders: rh.responseHeaders || {}
      });
      if (rawBrowserHeaders.length > 200) rawBrowserHeaders.shift();
      for (const r of requests) {
        if (L.findHeaderMatch([rh], r, L.MERGE_WINDOW_MS)) {
          r.responseHeaders = Object.assign({}, rh.responseHeaders, r.responseHeaders || {});
          scoreEntry(r);
          updateUI();
          break;
        }
      }
    }
  });

  // =========================================================
  // AI VIBE CODING PROMPT & CODE GENERATORS
  // =========================================================

  function parseUrlInfo(rawUrl) {
    return L.parseUrlInfo(rawUrl);
  }

  // Generate Smart JSON Schema / Structure Preview so AI doesn't get overwhelmed by huge arrays
  function summarizeJsonForAI(rawText) {
    if (!rawText) return "Empty Response Body";
    try {
      const parsed = JSON.parse(rawText);
      const shrunk = shrinkJsonSample(parsed, 0);
      return JSON.stringify(shrunk, null, 2);
    } catch (e) {
      return rawText.length > 3500 ? rawText.slice(0, 3500) + "\n... [Truncated]" : rawText;
    }
  }

  function shrinkJsonSample(val, depth) {
    if (depth > 5) return typeof val;
    if (Array.isArray(val)) {
      if (val.length === 0) return [];
      const sample = [shrinkJsonSample(val[0], depth + 1)];
      if (val.length > 1) {
        sample.push(`... (${val.length - 1} more items with identical structure)`);
      }
      return sample;
    }
    if (val && typeof val === "object") {
      const out = {};
      const keys = Object.keys(val);
      for (const k of keys.slice(0, 40)) {
        out[k] = shrinkJsonSample(val[k], depth + 1);
      }
      if (keys.length > 40) {
        out["__more_keys__"] = `${keys.length - 40} additional keys omitted`;
      }
      return out;
    }
    if (typeof val === "string" && val.length > 300) {
      return val.slice(0, 300) + "... (truncated string)";
    }
    return val;
  }

  // v2: rantai hop navigasi — supaya AI paham alur redirect shortlink.
  function formatHopsForAI() {
    if (!hops || hops.length === 0) return "No navigation hops recorded.";
    return hops
      .map((h, i) => {
        const u = L.parseUrlInfo(h.url);
        const extra = h.from ? ` (redirect dari ${L.parseUrlInfo(h.from).host})` : "";
        return `${i + 1}. [${L.formatTime(h.timestamp)}] ${u.host}${u.pathname} — ${h.transitionType || ""}${extra}`;
      })
      .join("\n");
  }

  function generateSingleEndpointAIPrompt(req) {
    const uInfo = parseUrlInfo(req.url);
    const importantHeaders = {};
    const authHeadersFound = [];

    for (const [k, v] of Object.entries(req.requestHeaders || {})) {
      const kl = k.toLowerCase();
      if (AUTH_KEYWORDS.some((kw) => kl.includes(kw))) {
        authHeadersFound.push(k);
      }
      // Skip noisy HTTP/2 pseudo or redundant browser headers unless useful
      if (!["sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform", "upgrade-insecure-requests"].includes(kl)) {
        importantHeaders[k] = v;
      }
    }

    let formattedPayload = req.requestBody || "None";
    if (req.requestBody) {
      try {
        formattedPayload = JSON.stringify(JSON.parse(req.requestBody), null, 2);
      } catch (e) {}
    }

    const formattedResponse = summarizeJsonForAI(req.responseBody);

    return `### 🤖 AI VIBE-CODING CONTEXT (CAPTURED BY VIBENET AI v2)
I want you to build/update an automation script or API client for the following captured endpoint.

#### 0. Session & Navigation Hop Chain (v2)
- **Session ID**: \`${sessionId || "-"}\`
- **Session Start**: \`${sessionMeta.startUrl || window.location.href}\`
- **Hops**:
\`\`\`
${formatHopsForAI()}
\`\`\`

#### 1. Endpoint Overview
- **Page Context URL**: \`${req.pageUrl || window.location.href}\`
- **Request URL**: \`${req.url}\`
- **Base Origin**: \`${uInfo.origin}\`
- **Endpoint Path**: \`${uInfo.pathname}\`
- **HTTP Method**: \`${req.method}\`
- **Transport**: \`${req.transport}\`
- **HTTP Status**: \`${req.status} ${req.statusText || ""}\`
- **Response Content-Type**: \`${req.contentType || "unknown"}\`
- **Importance Score**: \`${typeof req.score === "number" ? req.score : L.scoreImportance(req)}/100\`
- **Detected Auth / Security Headers**: ${authHeadersFound.length ? authHeadersFound.map((h) => `\`${h}\``).join(", ") : "None explicitly detected"}

#### 2. Query Parameters
\`\`\`json
${JSON.stringify(uInfo.queryParams, null, 2)}
\`\`\`

#### 3. Request Headers
\`\`\`json
${JSON.stringify(importantHeaders, null, 2)}
\`\`\`

#### 4. Request Payload / Body
\`\`\`json
${formattedPayload}
\`\`\`

#### 5. Response Headers (Set-Cookie / Rate-Limits / etc.)
\`\`\`json
${JSON.stringify(req.responseHeaders || {}, null, 2)}
\`\`\`

#### 6. Response Body Sample & Structure
\`\`\`json
${formattedResponse}
\`\`\`

#### 7. Instructions for AI Agent
1. Write clean, modular, production-ready code to call this endpoint and parse the response accurately based on the exact response structure above.
2. Preserve all required headers (especially \`${authHeadersFound.join("`, `") || "Cookie / Authorization / User-Agent / Referer"}\`).
3. Add proper error handling, status code checks, and make authentication tokens/cookies configurable.`;
  }

  function generateBatchFlowAIPrompt(reqList) {
    const chronological = [...reqList].sort((a, b) => a.timestamp - b.timestamp);
    let md = `### 🤖 AI VIBE-CODING MULTI-STEP WORKFLOW BLUEPRINT (${chronological.length} ENDPOINTS)
Below is a chronological sequence of network requests captured from \`${window.location.hostname}\`.

### 🔀 Navigation Hop Chain (v2)
\`\`\`
${formatHopsForAI()}
\`\`\`
Please analyze how tokens, cookies, or dynamic IDs flow from earlier responses into subsequent requests, and build a complete end-to-end automation script.

`;
    chronological.forEach((req, idx) => {
      const uInfo = parseUrlInfo(req.url);
      md += `---
### STEP ${idx + 1}: \`${req.method}\` \`${uInfo.pathname}\` (Status: ${req.status}, Score: ${typeof req.score === "number" ? req.score : L.scoreImportance(req)}/100)
- **Full URL**: \`${req.url}\`
- **Query Params**: \`${JSON.stringify(uInfo.queryParams)}\`
- **Request Headers**:
\`\`\`json
${JSON.stringify(req.requestHeaders || {}, null, 2)}
\`\`\`
- **Request Payload**:
\`\`\`json
${req.requestBody || "None"}
\`\`\`
- **Response Sample**:
\`\`\`json
${summarizeJsonForAI(req.responseBody)}
\`\`\`
`;
    });

    md += `
---
### 🎯 Task for AI Agent:
1. Trace any dynamic parameters (e.g. CSRF tokens, session cookies, bearer tokens, challenge IDs) between Steps 1 to ${chronological.length}.
2. Create a stateful class/script (using a persistent session) that executes this entire workflow reliably.`;
    return md;
  }

  // v2: timeline markdown — hop 1→2→3 + endpoint penting berurutan.
  function generateFlowTimelineMarkdown(reqList) {
    const chronological = [...reqList].sort((a, b) => a.timestamp - b.timestamp);
    const important = chronological.filter((r) => (typeof r.score === "number" ? r.score : L.scoreImportance(r)) >= L.IMPORTANT_SCORE);
    let md = `# 🧭 VibeNet Flow Timeline (v2)\n\n`;
    md += `- **Session**: \`${sessionId || "-"}\`\n`;
    md += `- **Start**: ${sessionMeta.startUrl || window.location.href}\n`;
    md += `- **Exported**: ${new Date().toISOString()}\n\n`;
    md += `## 🔀 Hop Chain (${hops.length})\n\n`;
    if (hops.length === 0) {
      md += "_No hops recorded._\n\n";
    } else {
      hops.forEach((h, i) => {
        const u = L.parseUrlInfo(h.url);
        md += `${i + 1}. \`[${L.formatTime(h.timestamp)}]\` ${u.host}${u.pathname} — ${h.transitionType || ""}${h.from ? ` (dari ${L.parseUrlInfo(h.from).host})` : ""}\n`;
      });
      md += `\n`;
    }
    md += `## ⭐ Endpoint Penting (${important.length})\n\n`;
    if (important.length === 0) {
      md += "_Tidak ada endpoint dengan skor >= 60._\n";
    } else {
      important.forEach((r, i) => {
        const u = L.parseUrlInfo(r.url);
        md += `${i + 1}. \`[${L.formatTime(r.timestamp)}]\` **${r.method}** ${u.host}${u.pathname} — status ${r.status || "?"} — skor ${typeof r.score === "number" ? r.score : L.scoreImportance(r)}\n`;
      });
    }
    md += `\n## 📋 Semua Request (${chronological.length})\n\n`;
    chronological.forEach((r, i) => {
      const u = L.parseUrlInfo(r.url);
      md += `${i + 1}. \`[${L.formatTime(r.timestamp)}]\` ${r.method} ${u.host}${u.pathname} — ${r.status || "?"}\n`;
    });
    return md;
  }

  function generateCurl(req) {
    let cmd = `curl -X ${req.method} '${req.url}'`;
    for (const [k, v] of Object.entries(req.requestHeaders || {})) {
      const safeVal = String(v).replace(/'/g, "'\\''");
      cmd += ` \\\n  -H '${k}: ${safeVal}'`;
    }
    if (req.requestBody) {
      const safeBody = String(req.requestBody).replace(/'/g, "'\\''");
      cmd += ` \\\n  --data-raw '${safeBody}'`;
    }
    return cmd;
  }

  function generatePythonRequests(req) {
    const uInfo = parseUrlInfo(req.url);
    const baseUrl = uInfo.origin + uInfo.pathname;
    const hasQuery = Object.keys(uInfo.queryParams).length > 0;
    let bodySnippet = "";

    if (req.requestBody) {
      try {
        const parsed = JSON.parse(req.requestBody);
        bodySnippet = `payload = ${JSON.stringify(parsed, null, 4)
          .replace(/\btrue\b/g, "True")
          .replace(/\bfalse\b/g, "False")
          .replace(/\bnull\b/g, "None")}\n`;
      } catch (e) {
        bodySnippet = `payload = ${JSON.stringify(req.requestBody)}\n`;
      }
    }

    return `import requests

session = requests.Session()

url = ${JSON.stringify( hasQuery ? baseUrl : req.url )}
${hasQuery ? `params = ${JSON.stringify(uInfo.queryParams, null, 4)}\n` : ""}headers = ${JSON.stringify(req.requestHeaders || {}, null, 4)}
${bodySnippet}
response = session.request(
    method=${JSON.stringify(req.method)},
    url=url,
    ${hasQuery ? "params=params,\n    " : ""}headers=headers,${req.requestBody ? (req.requestBody.trim().startsWith("{") ? "\n    json=payload" : "\n    data=payload") : ""}
    timeout=30
)

print("Status Code:", response.status_code)
try:
    print("JSON Response:", response.json())
except Exception:
    print("Text Response:", response.text[:1000])
`;
  }

  function generateNodeFetch(req) {
    return `// Node.js 18+ / Browser Fetch Automation
async function runRequest() {
  const url = ${JSON.stringify(req.url)};
  const headers = ${JSON.stringify(req.requestHeaders || {}, null, 4)};

  const options = {
    method: ${JSON.stringify(req.method)},
    headers,
    ${req.requestBody ? `body: ${JSON.stringify(req.requestBody)},` : ""}
  };

  const response = await fetch(url, options);
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("json") ? await response.json() : await response.text();

  console.log("Status:", response.status);
  console.log("Response:", data);
  return data;
}

runRequest().catch(console.error);
`;
  }

  // =========================================================
  // SHADOW DOM FLOATING UI FOR KIWI BROWSER ANDROID
  // =========================================================
  let shadowRoot = null;
  let rootContainer = null;

  function initFloatingUI() {
    if (shadowRoot || !document.documentElement) return;

    const host = document.createElement("div");
    host.id = "vibenet-ai-host";
    host.style.cssText = "all: initial; position: fixed; z-index: 2147483647; top: 0; left: 0; width: 0; height: 0;";
    shadowRoot = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace; }
      .vn-fab {
        position: fixed;
        right: 14px;
        bottom: 80px;
        background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 100%);
        color: #38bdf8;
        border: 2px solid #38bdf8;
        border-radius: 999px;
        padding: 12px 16px;
        min-height: 44px;
        font-size: 13px;
        font-weight: 700;
        box-shadow: 0 8px 25px rgba(0,0,0,0.6);
        display: flex;
        align-items: center;
        gap: 8px;
        cursor: pointer;
        user-select: none;
        touch-action: none;
        z-index: 2147483647;
      }
      .vn-dot {
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: #22c55e;
        box-shadow: 0 0 8px #22c55e;
      }
      .vn-dot.paused {
        background: #ef4444;
        box-shadow: none;
      }
      .vn-panel {
        position: fixed;
        left: 2vw;
        right: 2vw;
        bottom: 10px;
        height: 78vh;
        max-height: 720px;
        max-width: calc(100vw - 16px);
        background: #0b0f19;
        color: #e2e8f0;
        border: 1px solid #334155;
        border-radius: 14px;
        box-shadow: 0 20px 50px rgba(0,0,0,0.85);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        z-index: 2147483647;
      }
      .vn-panel.hidden { display: none; }
      /* v2.10: satu kolom scroll — header tetap di atas, semua isi
         (status, buka link, aksi, filter, hop, daftar) scroll bersama
         supaya panel tidak kehabisan ruang buat daftar di HP kecil. */
      .vn-scroll {
        flex: 1;
        overflow-y: auto;
        overflow-x: hidden;
        display: flex;
        flex-direction: column;
      }
      .vn-header {
        background: #111827;
        padding: 6px 8px 6px 12px;
        border-bottom: 1px solid #1e293b;
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
        min-height: 50px;
      }
      .vn-title {
        font-size: 14px;
        font-weight: 800;
        color: #38bdf8;
        display: flex;
        align-items: center;
        gap: 6px;
        flex: 1;
        min-width: 0;
      }
      .vn-ver {
        font-size: 10px;
        font-weight: 700;
        color: #94a3b8;
        background: #1e293b;
        border: 1px solid #334155;
        border-radius: 999px;
        padding: 2px 7px;
      }
      .vn-title .vn-dot { flex-shrink: 0; }
      .vn-btn-icon {
        min-width: 44px;
        padding: 10px 8px;
        background: transparent;
        border-color: transparent;
        color: #94a3b8;
        font-size: 14px;
      }
      /* v2.10: seksi-seksi panel — label kecil huruf kapital + kartu
         berisi, bukan tumpukan tombol default. */
      .vn-sec {
        padding: 10px 12px;
        border-bottom: 1px solid #1e293b;
      }
      .vn-sec-label {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 8px;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 0.09em;
        text-transform: uppercase;
        color: #64748b;
        margin-bottom: 8px;
      }
      .vn-sec-label .vn-sec-hint {
        font-size: 10px;
        font-weight: 600;
        letter-spacing: 0;
        text-transform: none;
        color: #475569;
      }
      /* --- status: baris pill + URL + 4 stat ringkas --- */
      .vn-status-row {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .vn-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 11px;
        font-weight: 800;
        padding: 4px 9px;
        border-radius: 999px;
        white-space: nowrap;
      }
      .vn-pill.rec { background: #052e16; color: #4ade80; border: 1px solid #166534; }
      .vn-pill.paused { background: #450a0a; color: #fca5a5; border: 1px solid #7f1d1d; }
      .vn-meta {
        font-size: 11px;
        color: #94a3b8;
        white-space: nowrap;
      }
      .vn-meta b { color: #38bdf8; }
      .vn-url-line {
        margin-top: 8px;
        background: #111827;
        border: 1px solid #1e293b;
        border-radius: 8px;
        padding: 7px 10px;
        font-size: 11.5px;
        color: #94a3b8;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .vn-stats {
        margin-top: 8px;
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 6px;
      }
      .vn-stat {
        background: #111827;
        border: 1px solid #1e293b;
        border-radius: 9px;
        padding: 6px 2px 5px;
        text-align: center;
      }
      .vn-stat-num {
        display: block;
        font-size: 14px;
        font-weight: 800;
        color: #f8fafc;
        line-height: 1.2;
      }
      .vn-stat-lbl {
        display: block;
        font-size: 8.5px;
        font-weight: 700;
        letter-spacing: 0.07em;
        text-transform: uppercase;
        color: #64748b;
        margin-top: 1px;
      }
      .vn-jwt { color: #fbbf24; font-weight: 700; }
      /* --- buka link: kartu aksen, input + tombol satu grup --- */
      .vn-open {
        background: #0f1c33;
        border-bottom: 1px solid #1e3a8a;
      }
      .vn-open-row {
        display: flex;
        gap: 8px;
      }
      .vn-open-input {
        font-size: 13px;
      }
      .vn-open-btn {
        flex-shrink: 0;
        white-space: nowrap;
      }
      .vn-open-hint {
        margin-top: 6px;
        font-size: 11px;
        line-height: 1.4;
        color: #64748b;
      }
      .vn-open-hint.err { color: #f87171; font-weight: 700; }
      /* --- aksi: grid rapi, bukan barisan tombol acak --- */
      .vn-act-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 8px;
      }
      .vn-act-grid.cols2 { grid-template-columns: repeat(2, 1fr); }
      .vn-act-grid .vn-btn { width: 100%; padding: 10px 6px; }
      .vn-sec-gap { margin-top: 12px; }
      .vn-grip {
        cursor: grab;
        touch-action: none;
        user-select: none;
        padding: 10px 8px;
        min-height: 44px;
        display: flex;
        align-items: center;
        color: #64748b;
        font-size: 16px;
        line-height: 1;
        flex-shrink: 0;
      }
      .vn-grip:active { cursor: grabbing; color: #38bdf8; }
      .vn-btn {
        background: #1e293b;
        color: #f8fafc;
        border: 1px solid #334155;
        border-radius: 9px;
        padding: 10px 12px;
        min-height: 44px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .vn-btn:disabled { opacity: 0.55; cursor: default; }
      .vn-btn:active { transform: scale(0.96); }
      .vn-btn.primary {
        background: #0284c7;
        border-color: #38bdf8;
        color: #fff;
      }
      .vn-btn.ai {
        background: linear-gradient(135deg, #7c3aed 0%, #2563eb 100%);
        border-color: #a78bfa;
        color: #fff;
      }
      .vn-btn.danger {
        background: #7f1d1d;
        border-color: #ef4444;
        color: #fecaca;
      }
      .vn-toolbar {
        background: #0f172a;
        padding: 10px 12px;
        border-bottom: 1px solid #1e293b;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .vn-search-row {
        display: flex;
        gap: 6px;
      }
      .vn-input {
        flex: 1;
        background: #1e293b;
        color: #f8fafc;
        border: 1px solid #334155;
        border-radius: 9px;
        padding: 10px 12px;
        min-height: 44px;
        min-width: 0;
        font-size: 12.5px;
        outline: none;
      }
      .vn-input:focus { border-color: #38bdf8; }
      .vn-select {
        background: #1e293b;
        color: #f8fafc;
        border: 1px solid #334155;
        border-radius: 7px;
        padding: 6px 8px;
        min-height: 44px;
        font-size: 12px;
        font-weight: 600;
        outline: none;
      }
      .vn-filters {
        display: flex;
        gap: 5px;
        overflow-x: auto;
        padding-bottom: 2px;
      }
      .vn-chip {
        background: #1e293b;
        color: #94a3b8;
        border: 1px solid #334155;
        border-radius: 999px;
        padding: 10px 12px;
        min-height: 44px;
        display: inline-flex;
        align-items: center;
        font-size: 12px;
        font-weight: 600;
        white-space: nowrap;
        cursor: pointer;
      }
      .vn-chip.active {
        background: #0369a1;
        color: #fff;
        border-color: #38bdf8;
      }
      .vn-chip.hot.active {
        background: #92400e;
        border-color: #fbbf24;
      }
      .vn-hops {
        background: #111827;
        border-bottom: 1px solid #1e293b;
        font-size: 11px;
        max-height: 132px;
        overflow-y: auto;
      }
      .vn-hops-head {
        padding: 7px 10px;
        font-weight: 800;
        color: #fbbf24;
        cursor: pointer;
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      .vn-hop-row {
        padding: 5px 10px;
        border-top: 1px solid #1e293b;
        display: flex;
        gap: 6px;
        align-items: baseline;
        color: #cbd5e1;
      }
      .vn-hop-num {
        background: #78350f;
        color: #fde68a;
        border-radius: 4px;
        padding: 1px 6px;
        font-size: 10px;
        font-weight: 800;
        flex-shrink: 0;
      }
      .vn-hop-url {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .vn-hop-time { color: #64748b; font-size: 10px; flex-shrink: 0; }
      .vn-hop-type { color: #38bdf8; font-size: 10px; flex-shrink: 0; }
      /* v2.10: daftar ikut scroll bersama panel (.vn-scroll) — bukan
         scroll internal sendiri — supaya kontrol di atas tidak
         menghabiskan ruang daftar di HP kecil. */
      .vn-body {
        display: flex;
        flex-direction: column;
      }
      .vn-list {
        divide-y: 1px solid #1e293b;
      }
      .vn-row {
        padding: 12px 10px;
        min-height: 44px;
        border-bottom: 1px solid #1e293b;
        display: flex;
        align-items: center;
        gap: 8px;
        cursor: pointer;
        font-size: 12px;
      }
      .vn-row:hover, .vn-row.selected {
        background: #1e293b;
      }
      .vn-method {
        font-weight: 800;
        padding: 2px 6px;
        border-radius: 4px;
        font-size: 10px;
        min-width: 44px;
        text-align: center;
      }
      .m-GET { background: #064e3b; color: #34d399; }
      .m-POST { background: #1e3a8a; color: #60a5fa; }
      .m-PUT, .m-PATCH { background: #78350f; color: #fbbf24; }
      .m-DELETE { background: #7f1d1d; color: #f87171; }
      .m-WS { background: #4c1d95; color: #c084fc; }
      .vn-url-wrap {
        flex: 1;
        overflow: hidden;
      }
      .vn-path {
        color: #f1f5f9;
        font-weight: 600;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .vn-sub {
        color: #64748b;
        font-size: 10px;
        display: flex;
        gap: 6px;
        align-items: center;
        margin-top: 2px;
      }
      .vn-badge {
        padding: 1px 5px;
        border-radius: 4px;
        font-size: 9px;
        font-weight: 700;
      }
      .b-auth { background: #7c2d12; color: #fdba74; border: 1px solid #ea580c; }
      .b-json { background: #065f46; color: #6ee7b7; }
      .b-score { background: #1e293b; color: #94a3b8; border: 1px solid #334155; }
      .b-score-hot { background: #78350f; color: #fde68a; border: 1px solid #f59e0b; }
      .b-nav { background: #1e3a8a; color: #93c5fd; border: 1px solid #3b82f6; }
      .b-auto { background: #3b0764; color: #d8b4fe; border: 1px solid #a855f7; }
      .vn-detail {
        height: 360px;
        flex-shrink: 0;
        border-top: 2px solid #38bdf8;
        background: #090d16;
        display: flex;
        flex-direction: column;
      }
      .vn-detail-tabs {
        display: flex;
        background: #111827;
        border-bottom: 1px solid #1e293b;
        overflow-x: auto;
      }
      .vn-tab {
        padding: 12px 11px;
        min-height: 44px;
        display: flex;
        align-items: center;
        font-size: 12px;
        font-weight: 700;
        color: #94a3b8;
        cursor: pointer;
        white-space: nowrap;
        border-bottom: 2px solid transparent;
      }
      .vn-tab.active {
        color: #38bdf8;
        border-bottom-color: #38bdf8;
        background: #1e293b;
      }
      .vn-detail-content {
        flex: 1;
        overflow-y: auto;
        padding: 10px;
        font-size: 12px;
      }
      .vn-pre {
        margin: 0;
        white-space: pre-wrap;
        word-break: break-all;
        background: #111827;
        padding: 10px;
        border-radius: 8px;
        border: 1px solid #1e293b;
        color: #cbd5e1;
        font-size: 12px;
        line-height: 1.45;
      }
      .vn-copy-bar {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
        margin-bottom: 8px;
      }
      .vn-toast {
        position: fixed;
        top: 20px;
        left: 50%;
        transform: translateX(-50%);
        background: #10b981;
        color: #052e16;
        font-weight: 800;
        font-size: 12px;
        padding: 8px 16px;
        border-radius: 999px;
        box-shadow: 0 8px 25px rgba(0,0,0,0.5);
        z-index: 2147483647;
        display: none;
      }
    `;

    rootContainer = document.createElement("div");
    shadowRoot.appendChild(style);
    shadowRoot.appendChild(rootContainer);
    document.documentElement.appendChild(host);
    updateUI();
  }

  function showToast(msg) {
    if (!shadowRoot) return;
    let toast = shadowRoot.querySelector(".vn-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.className = "vn-toast";
      shadowRoot.appendChild(toast);
    }
    toast.textContent = msg;
    toast.style.display = "block";
    setTimeout(() => {
      toast.style.display = "none";
    }, 2200);
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`✅ Copied ${label}!`);
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast(`✅ Copied ${label}!`);
    }
  }

  function downloadFile(filename, content, mime = "application/json") {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
      a.remove();
    }, 1000);
  }

  function getFilteredRequests() {
    let list = requests.filter((r) => {
      if (filterType === "API") {
        if (STATIC_EXT_REGEX.test(r.url)) return false;
      } else if (filterType === "POST") {
        if (!["POST", "PUT", "PATCH", "DELETE"].includes(r.method.toUpperCase())) return false;
      } else if (filterType === "AUTH") {
        if (!r.hasAuth) return false;
      } else if (filterType === "WS") {
        if (r.transport !== "WS") return false;
      } else if (filterType === "IMPORTANT") {
        const s = typeof r.score === "number" ? r.score : L.scoreImportance(r);
        if (s < L.IMPORTANT_SCORE) return false;
      }

      if (filterText.trim() !== "") {
        const q = filterText.toLowerCase();
        const inUrl = (r.url || "").toLowerCase().includes(q);
        const inReq = (r.requestBody || "").toLowerCase().includes(q);
        const inRes = (r.responseBody || "").toLowerCase().includes(q);
        if (!inUrl && !inReq && !inRes) return false;
      }
      return true;
    });

    // v2: sortir Terbaru (default) atau Skor Penting.
    if (sortMode === "score") {
      list = [...list].sort((a, b) => {
        const sa = typeof a.score === "number" ? a.score : L.scoreImportance(a);
        const sb = typeof b.score === "number" ? b.score : L.scoreImportance(b);
        if (sb !== sa) return sb - sa;
        return (b.timestamp || 0) - (a.timestamp || 0);
      });
    }
    return list;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function updateUI() {
    if (!document.documentElement) return;
    if (!shadowRoot) {
      initFloatingUI();
      return;
    }

    const filtered = getFilteredRequests();
    const selectedReq = requests.find((r) => r.id === selectedReqId) || null;
    const importantCount = requests.filter(
      (r) => (typeof r.score === "number" ? r.score : L.scoreImportance(r)) >= L.IMPORTANT_SCORE
    ).length;

    // v2.9: URL tab saat ini + state JWT live (?token=) buat panel.
    const curUrlInfo = L.parseUrlInfo(window.location.href);
    const currentUrlShort = (curUrlInfo.host || "") + (curUrlInfo.pathname || "");
    const jwt = currentJwtInfo();
    const jwtLineHtml = jwt
      ? `<span class="vn-jwt">🎫 step ${jwt.step != null ? escapeHtml(String(jwt.step)) : "?"}${jwt.max_step != null ? "/" + escapeHtml(String(jwt.max_step)) : ""}${jwt.pid != null ? " • pid " + escapeHtml(String(jwt.pid)) : ""}${jwt.shortlink_slug != null ? " • " + escapeHtml(String(jwt.shortlink_slug)) : ""}</span>`
      : "";

    let detailHtml = "";
    if (selectedReq) {
      let tabContent = "";
      if (activeDetailTab === "AI_PROMPT") {
        const promptMd = generateSingleEndpointAIPrompt(selectedReq);
        tabContent = `
          <div class="vn-copy-bar">
            <button class="vn-btn ai" id="vn-copy-ai-single">✨ Copy AI Vibe-Code Prompt</button>
            <button class="vn-btn primary" id="vn-copy-curl">Copy cURL</button>
            <button class="vn-btn" id="vn-copy-py">Copy Python</button>
            <button class="vn-btn" id="vn-copy-node">Copy Node.js</button>
          </div>
          <pre class="vn-pre">${escapeHtml(promptMd)}</pre>
        `;
      } else if (activeDetailTab === "RESPONSE") {
        let prettyRes = selectedReq.responseBody || "[Empty Response]";
        try {
          prettyRes = JSON.stringify(JSON.parse(prettyRes), null, 2);
        } catch (e) {}
        tabContent = `
          <div class="vn-copy-bar">
            <button class="vn-btn primary" id="vn-copy-res">Copy Raw Response Body</button>
          </div>
          <pre class="vn-pre">${escapeHtml(prettyRes)}</pre>
        `;
      } else if (activeDetailTab === "PAYLOAD") {
        let prettyReq = selectedReq.requestBody || "[No Request Body / GET Query]";
        try {
          prettyReq = JSON.stringify(JSON.parse(prettyReq), null, 2);
        } catch (e) {}
        tabContent = `
          <div class="vn-copy-bar">
            <button class="vn-btn primary" id="vn-copy-reqbody">Copy Payload</button>
          </div>
          <pre class="vn-pre">${escapeHtml(prettyReq)}</pre>
        `;
      } else if (activeDetailTab === "HEADERS") {
        const combined = {
          REQUEST_HEADERS: selectedReq.requestHeaders || {},
          RESPONSE_HEADERS: selectedReq.responseHeaders || {}
        };
        tabContent = `
          <div class="vn-copy-bar">
            <button class="vn-btn primary" id="vn-copy-headers">Copy All Headers JSON</button>
          </div>
          <pre class="vn-pre">${escapeHtml(JSON.stringify(combined, null, 2))}</pre>
        `;
      } else if (activeDetailTab === "CODE") {
        const pyCode = generatePythonRequests(selectedReq);
        const nodeCode = generateNodeFetch(selectedReq);
        tabContent = `
          <div class="vn-copy-bar">
            <button class="vn-btn primary" id="vn-copy-py-code">Copy Python (requests)</button>
            <button class="vn-btn" id="vn-copy-node-code">Copy Node.js (fetch)</button>
            <button class="vn-btn" id="vn-copy-curl-code">Copy cURL</button>
          </div>
          <pre class="vn-pre">${escapeHtml("# === PYTHON REQUESTS ===\n" + pyCode + "\n\n// === NODE.JS FETCH ===\n" + nodeCode)}</pre>
        `;
      }

      detailHtml = `
        <div class="vn-detail">
          <div class="vn-detail-tabs">
            <div class="vn-tab ${activeDetailTab === "AI_PROMPT" ? "active" : ""}" data-tab="AI_PROMPT">🤖 AI Vibe Prompt</div>
            <div class="vn-tab ${activeDetailTab === "RESPONSE" ? "active" : ""}" data-tab="RESPONSE">📦 Response</div>
            <div class="vn-tab ${activeDetailTab === "PAYLOAD" ? "active" : ""}" data-tab="PAYLOAD">📤 Payload</div>
            <div class="vn-tab ${activeDetailTab === "HEADERS" ? "active" : ""}" data-tab="HEADERS">🔑 Headers/Cookies</div>
            <div class="vn-tab ${activeDetailTab === "CODE" ? "active" : ""}" data-tab="CODE">💻 Bot Code</div>
            <div class="vn-tab" id="vn-close-detail" style="margin-left:auto;color:#f87171;">✕ Close</div>
          </div>
          <div class="vn-detail-content">${tabContent}</div>
        </div>
      `;
    }

    // v2: timeline hop sesi di atas daftar request
    let hopsHtml = "";
    if (hops.length > 0) {
      const hopRows = hopsCollapsed
        ? ""
        : hops
            .map((h, i) => {
              const u = L.parseUrlInfo(h.url);
              return `
                <div class="vn-hop-row">
                  <span class="vn-hop-num">${i + 1}</span>
                  <span class="vn-hop-url">${escapeHtml(u.host + u.pathname)}</span>
                  <span class="vn-hop-type">${escapeHtml(h.transitionType || "")}</span>
                  <span class="vn-hop-time">${L.formatTime(h.timestamp)}</span>
                </div>
              `;
            })
            .join("");
      hopsHtml = `
        <div class="vn-hops">
          <div class="vn-hops-head" id="vn-hops-toggle">
            <span>🔀 Hop Chain — ${hops.length} hop (sesi nyambung)</span>
            <span>${hopsCollapsed ? "▶" : "▼"}</span>
          </div>
          ${hopRows}
        </div>
      `;
    }

    const rowsHtml =
      filtered.length === 0
        ? `<div style="padding:24px;text-align:center;color:#64748b;font-size:12px;">
             Belum ada traffic yang cocok.<br/>Klik tombol/fitur di web ini untuk mulai merekam endpoint secara otomatis!
           </div>`
        : filtered
            .map((r) => {
              const uInfo = parseUrlInfo(r.url);
              const mClass = r.transport === "WS" ? "m-WS" : `m-${r.method.toUpperCase()}`;
              const isSelected = r.id === selectedReqId;
              const isChecked = selectedIdsForBatch.has(r.id);
              const score = typeof r.score === "number" ? r.score : L.scoreImportance(r);
              const isNav = r.kind === "NAV" || r.kind === "REDIRECT";
              return `
                <div class="vn-row ${isSelected ? "selected" : ""}" data-id="${r.id}">
                  <input type="checkbox" class="vn-batch-check" data-check-id="${r.id}" ${isChecked ? "checked" : ""} />
                  <span class="vn-method ${mClass}">${escapeHtml(r.method)}</span>
                  <div class="vn-url-wrap">
                    <div class="vn-path">${escapeHtml(uInfo.pathname + (uInfo.origin ? "" : r.url))}</div>
                    <div class="vn-sub">
                      <span>${r.status || "..."}</span>
                      <span>• ${escapeHtml(uInfo.host)}</span>
                      <span>• ${r.duration || 0}ms</span>
                      <span class="vn-badge ${score >= L.IMPORTANT_SCORE ? "b-score-hot" : "b-score"}">⭐${score}</span>
                      ${isNav ? `<span class="vn-badge b-nav">${r.kind === "REDIRECT" ? "🔀 REDIRECT" : "🧭 NAV"}</span>` : ""}
                      ${r.auto ? `<span class="vn-badge b-auto">🤖 AUTO</span>` : ""}
                      ${r.hasAuth ? `<span class="vn-badge b-auth">🔒 AUTH/TOKEN</span>` : ""}
                      ${r.isJson ? `<span class="vn-badge b-json">JSON</span>` : ""}
                    </div>
                  </div>
                </div>
              `;
            })
            .join("");

    const navCount = requests.filter((r) => r.kind === "NAV").length;
    const bodyCount = requests.filter(
      (r) => (r.responseBody || "") !== "" || (r.requestBody || "") !== ""
    ).length;
    const openBtnLabel = openUrlPending ? "⏳ Membuka…" : "🚀 Buka & Rekam";

    // v2.10: simpan posisi scroll panel + fokus/kursor input sebelum
    // innerHTML diganti — updateUI jalan tiap ada request baru, dan
    // tanpa ini panel akan lompat ke atas + textbox/search kehilangan
    // fokus di tengah mengetik.
    let prevScrollTop = 0;
    let prevFocus = null;
    try {
      const prevPanel = shadowRoot.querySelector(".vn-scroll");
      if (prevPanel) prevScrollTop = prevPanel.scrollTop || 0;
      const ae = shadowRoot.activeElement;
      if (ae && ae.id && (ae.tagName === "INPUT" || ae.tagName === "SELECT" || ae.tagName === "TEXTAREA")) {
        prevFocus = { id: ae.id, start: ae.selectionStart, end: ae.selectionEnd };
      }
    } catch (e) {}

    rootContainer.innerHTML = `
      <div class="vn-fab" id="vn-fab-btn" title="Open VibeNet AI Inspector"${fabPos ? ` style="left:${fabPos.left}px;top:${fabPos.top}px;right:auto;bottom:auto;"` : ""}>
        <span class="vn-dot ${isRecording ? "" : "paused"}"></span>
        <span>⚡ VibeNet (${filtered.length})</span>
      </div>

      <div class="vn-panel ${isPanelOpen ? "" : "hidden"}"${panelPos ? ` style="left:${panelPos.left}px;top:${panelPos.top}px;right:auto;bottom:auto;width:${panelPos.width}px;"` : ""}>
        <div class="vn-header">
          <span class="vn-grip" id="vn-panel-grip" title="Seret untuk memindah panel">⠿</span>
          <div class="vn-title">
            <span class="vn-dot ${isRecording ? "" : "paused"}"></span>
            <span>⚡ VibeNet</span>
            <span class="vn-ver">v2.11</span>
            <span style="font-size:11px;color:#94a3b8;font-weight:500;">(${filtered.length})</span>
          </div>
          <button class="vn-btn vn-btn-icon" id="vn-minimize-btn" title="Ciutkan panel">＿</button>
        </div>

        <div class="vn-scroll">
        <section class="vn-sec">
          <div class="vn-status-row">
            <span class="vn-pill ${isRecording ? "rec" : "paused"}">${isRecording ? "🟢 Merekam" : "⏸ Berhenti"}</span>
            <span class="vn-meta">🆔 <b>${escapeHtml(sessionId ? L.shortSessionId(sessionId) : "-")}</b></span>
            <span class="vn-meta">🔀 ${hops.length} hop</span>
            <span class="vn-meta">📸 Auto: <b>${autoSnapCount}</b></span>
            ${jwtLineHtml}
          </div>
          <div class="vn-url-line" title="${escapeHtml(window.location.href)}">🌐 ${escapeHtml(currentUrlShort)}</div>
          <div class="vn-stats">
            <div class="vn-stat"><span class="vn-stat-num">${requests.length}</span><span class="vn-stat-lbl">Entri</span></div>
            <div class="vn-stat"><span class="vn-stat-num">${navCount}</span><span class="vn-stat-lbl">NAV</span></div>
            <div class="vn-stat"><span class="vn-stat-num">${bodyCount}</span><span class="vn-stat-lbl">Body</span></div>
            <div class="vn-stat"><span class="vn-stat-num">${importantCount}</span><span class="vn-stat-lbl">⭐ Penting</span></div>
          </div>
        </section>

        <section class="vn-sec vn-open">
          <div class="vn-sec-label"><span>🔗 Buka link di tab baru</span><span class="vn-sec-hint">sesi baru otomatis</span></div>
          <div class="vn-open-row">
            <input type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" class="vn-input vn-open-input" id="vn-open-url-input" placeholder="Tempel link… mis. move2link.co/8ca083f" value="${escapeHtml(openUrlText)}" />
            <button class="vn-btn primary vn-open-btn" id="vn-open-url-btn" ${openUrlPending ? "disabled" : ""}>${openBtnLabel}</button>
          </div>
          ${openUrlError ? `<div class="vn-open-hint err">⚠️ ${escapeHtml(openUrlError)}</div>` : ""}
        </section>

        <section class="vn-sec">
          <div class="vn-sec-label"><span>🎛 Rekam</span></div>
          <div class="vn-act-grid">
            <button class="vn-btn" id="vn-toggle-rec">${isRecording ? "⏸ Pause" : "▶ Rec"}</button>
            <button class="vn-btn primary" id="vn-snapshot-btn">📸 Snapshot</button>
            <button class="vn-btn" id="vn-export-btn">💾 Export</button>
          </div>
          <div class="vn-sec-label vn-sec-gap"><span>📋 Sesi &amp; Salin</span></div>
          <div class="vn-act-grid cols2">
            <button class="vn-btn ai" id="vn-batch-ai-btn">🤖 Copy Flow (${selectedIdsForBatch.size > 0 ? selectedIdsForBatch.size : "All API"})</button>
            <button class="vn-btn" id="vn-timeline-btn">🧭 Timeline</button>
            <button class="vn-btn" id="vn-new-session-btn">🆕 Sesi Baru</button>
            <button class="vn-btn danger" id="vn-clear-btn">🗑 Hapus</button>
          </div>
        </section>

        <div class="vn-toolbar">
          <div class="vn-search-row">
            <input type="text" class="vn-input" id="vn-search-input" placeholder="🔍 Cari URL, key JSON, token, kata kunci di response..." value="${escapeHtml(filterText)}" />
            <select class="vn-select" id="vn-sort-select">
              <option value="time" ${sortMode === "time" ? "selected" : ""}>🕐 Terbaru</option>
              <option value="score" ${sortMode === "score" ? "selected" : ""}>⭐ Skor Penting</option>
            </select>
          </div>
          <div class="vn-filters">
            <span class="vn-chip ${filterType === "API" ? "active" : ""}" data-filter="API">🔥 API / XHR (${requests.filter((r) => !STATIC_EXT_REGEX.test(r.url)).length})</span>
            <span class="vn-chip hot ${filterType === "IMPORTANT" ? "active" : ""}" data-filter="IMPORTANT">⭐ Penting (${importantCount})</span>
            <span class="vn-chip ${filterType === "POST" ? "active" : ""}" data-filter="POST">📤 POST/Mutate</span>
            <span class="vn-chip ${filterType === "AUTH" ? "active" : ""}" data-filter="AUTH">🔑 Ada Auth/Token</span>
            <span class="vn-chip ${filterType === "WS" ? "active" : ""}" data-filter="WS">🔌 WebSocket</span>
            <span class="vn-chip ${filterType === "ALL" ? "active" : ""}" data-filter="ALL">🌐 Semua (${requests.length})</span>
          </div>
        </div>

        ${hopsHtml}

        <div class="vn-body">
          <div class="vn-list">${rowsHtml}</div>
          ${detailHtml}
        </div>
        </div>
      </div>
    `;

    bindEvents(selectedReq, filtered);

    // v2.10: kembalikan posisi scroll + fokus/kursor yang disimpan
    // sebelum innerHTML diganti (lihat atas fungsi ini).
    try {
      const newPanel = shadowRoot.querySelector(".vn-scroll");
      if (newPanel && prevScrollTop) newPanel.scrollTop = prevScrollTop;
      if (prevFocus) {
        const el = shadowRoot.querySelector("#" + prevFocus.id);
        if (el) {
          el.focus();
          if (prevFocus.start != null && el.setSelectionRange) {
            try {
              el.setSelectionRange(prevFocus.start, prevFocus.end);
            } catch (e) {}
          }
        }
      }
    } catch (e) {}
  }

  // v2.9: drag ngambang (pointer events) — handle digeser, elemen
  // yang dipindah mengikuti. Kalau geser < 8px dianggap klik biasa
  // (klik tidak di-suppress); kalau digeser, klik sesudahnya
  // di-suppress 250ms supaya panel tidak kebuka/ketutup tanpa sengaja.
  // Posisi disimpan (chrome.storage.local) supaya tetap di tempatnya
  // habis navigasi / reload.
  function attachDrag(handleEl, moveEl, getPos, setPos) {
    if (!handleEl || !moveEl) return;
    let pid = null;
    let startX = 0, startY = 0, startLeft = 0, startTop = 0;
    let elW = 0, elH = 0;
    let moved = false;
    handleEl.addEventListener("pointerdown", (e) => {
      if (e.button != null && e.button !== 0) return;
      pid = e.pointerId;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = moveEl.getBoundingClientRect();
      startLeft = rect.left;
      startTop = rect.top;
      elW = rect.width;
      elH = rect.height;
      try {
        handleEl.setPointerCapture(pid);
      } catch (err) {}
    });
    handleEl.addEventListener("pointermove", (e) => {
      if (pid == null || e.pointerId !== pid) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 8) return;
      moved = true;
      const vw = window.innerWidth || 360;
      const vh = window.innerHeight || 640;
      const left = Math.min(Math.max(0, startLeft + dx), Math.max(0, vw - Math.min(elW, vw)));
      const top = Math.min(Math.max(0, startTop + dy), Math.max(0, vh - Math.min(elH, vh)));
      setPos({ left: Math.round(left), top: Math.round(top) });
      moveEl.style.left = Math.round(left) + "px";
      moveEl.style.top = Math.round(top) + "px";
      moveEl.style.right = "auto";
      moveEl.style.bottom = "auto";
    });
    const endDrag = (e) => {
      if (pid == null || (e.pointerId !== undefined && e.pointerId !== pid)) return;
      pid = null;
      if (moved) {
        suppressClickUntil = Date.now() + 250;
        savePositionsSoon();
      }
    };
    handleEl.addEventListener("pointerup", endDrag);
    handleEl.addEventListener("pointercancel", endDrag);
  }

  function bindEvents(selectedReq, filtered) {
    const q = (sel) => shadowRoot.querySelector(sel);
    const qa = (sel) => shadowRoot.querySelectorAll(sel);

    const fab = q("#vn-fab-btn");
    if (fab) {
      // v2.9: FAB bisa di-drag ke mana saja di layar.
      attachDrag(fab, fab, () => fabPos, (p) => {
        fabPos = p;
      });
      fab.addEventListener("click", () => {
        if (Date.now() < suppressClickUntil) return;
        isPanelOpen = !isPanelOpen;
        updateUI();
      });
    }

    // v2.9: panel bisa di-drag dari grip ⠿ di header.
    const panelEl = q(".vn-panel");
    const grip = q("#vn-panel-grip");
    if (panelEl && grip) {
      attachDrag(grip, panelEl, () => panelPos, (p) => {
        const w = panelEl.getBoundingClientRect().width;
        panelPos = { left: p.left, top: p.top, width: Math.round(w) };
        panelEl.style.width = Math.round(w) + "px";
      });
    }

    // v2.9: tombol snapshot halaman ini (panggil fungsi asli, bukan pajangan).
    const snapBtn = q("#vn-snapshot-btn");
    if (snapBtn) {
      snapBtn.addEventListener("click", () => {
        snapshotCurrentPage();
      });
    }

    // v2.10: textbox "Buka link di tab baru" — nilai disimpan di
    // openUrlText supaya tidak hilang tiap updateUI re-render; Enter
    // di textbox = tekan tombol buka. Fokus/kursor dipulihkan oleh
    // updateUI (lihat prevFocus di sana).
    const openInput = q("#vn-open-url-input");
    if (openInput) {
      openInput.addEventListener("input", (e) => {
        openUrlText = e.target.value;
        if (openUrlError) openUrlError = "";
        const cursorPos = e.target.selectionStart;
        updateUI();
        const newInput = q("#vn-open-url-input");
        if (newInput) {
          newInput.focus();
          try {
            newInput.setSelectionRange(cursorPos, cursorPos);
          } catch (err) {}
        }
      });
      openInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          openUrlInNewTab();
        }
      });
    }
    const openBtn = q("#vn-open-url-btn");
    if (openBtn) {
      openBtn.addEventListener("click", () => {
        openUrlInNewTab();
      });
    }

    const minBtn = q("#vn-minimize-btn");
    if (minBtn) {
      minBtn.addEventListener("click", () => {
        isPanelOpen = false;
        updateUI();
      });
    }

    const recBtn = q("#vn-toggle-rec");
    if (recBtn) {
      recBtn.addEventListener("click", () => {
        isRecording = !isRecording;
        try {
          chrome.storage.local.set({ vibenet_recording: isRecording });
        } catch (e) {}
        updateUI();
      });
    }

    const clearBtn = q("#vn-clear-btn");
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        requests = [];
        selectedReqId = null;
        selectedIdsForBatch.clear();
        if (sessionId && myTabId != null) {
          try {
            chrome.storage.local.remove([logsKey(sessionId, myTabId)]);
          } catch (e) {}
        }
        updateUI();
      });
    }

    // v2: sesi baru (reset sessionId, panel mulai dari nol)
    const newSessionBtn = q("#vn-new-session-btn");
    if (newSessionBtn) {
      newSessionBtn.addEventListener("click", () => {
        try {
          chrome.runtime.sendMessage(
            { action: "NEW_SESSION", tabId: myTabId, startUrl: window.location.href },
            () => {}
          );
        } catch (e) {}
      });
    }

    const hopsToggle = q("#vn-hops-toggle");
    if (hopsToggle) {
      hopsToggle.addEventListener("click", () => {
        hopsCollapsed = !hopsCollapsed;
        updateUI();
      });
    }

    const batchAiBtn = q("#vn-batch-ai-btn");
    if (batchAiBtn) {
      batchAiBtn.addEventListener("click", () => {
        const listToExport =
          selectedIdsForBatch.size > 0
            ? requests.filter((r) => selectedIdsForBatch.has(r.id))
            : filtered.slice(0, 15);
        if (listToExport.length === 0) {
          showToast("⚠️ Belum ada endpoint untuk di-copy!");
          return;
        }
        const md = generateBatchFlowAIPrompt(listToExport);
        copyText(md, `AI Workflow Prompt (${listToExport.length} endpoints)`);
      });
    }

    // v2: copy timeline markdown (hop chain + endpoint penting)
    const timelineBtn = q("#vn-timeline-btn");
    if (timelineBtn) {
      timelineBtn.addEventListener("click", () => {
        if (requests.length === 0 && hops.length === 0) {
          showToast("⚠️ Belum ada traffic untuk timeline!");
          return;
        }
        copyText(generateFlowTimelineMarkdown(requests), "Flow Timeline");
      });
    }

    // v2: export JSON {session, hops, entries} — gabung entri tab lain
    // dalam sesi yang sama (kalau ada).
    const exportBtn = q("#vn-export-btn");
    if (exportBtn) {
      exportBtn.addEventListener("click", () => {
        // v2.8: refresh body HTML dokumen tab ini dulu, supaya export
        // memegang DOM paling segar (mis. link yang baru muncul).
        captureDocumentHtml("export");
        const buildAndDownload = (otherEntries) => {
          const seen = new Set();
          const all = [];
          [...requests, ...(otherEntries || [])].forEach((r) => {
            if (!r || !r.id || seen.has(r.id)) return;
            seen.add(r.id);
            all.push(r);
          });
          // v2.12: jaring pengaman terakhir — kalau ada kembar
          // WEBREQ+MAIN yang lolos dari live dedup (race, restart
          // service worker, bootstrap), export tetap bersih.
          const deduped = L.dedupeEntries ? L.dedupeEntries(all) : all;
          const payload = {
            version: 2,
            exportedAt: new Date().toISOString(),
            session: {
              id: sessionId,
              startTime: sessionMeta.startTime,
              startUrl: sessionMeta.startUrl
            },
            hops: hops,
            entries: deduped
          };
          const host = (window.location.hostname || "vibenet").replace(/[^a-z0-9.-]/gi, "_");
          downloadFile(
            `vibenet-v2-${host}-${sessionId ? L.shortSessionId(sessionId).replace("…", "-") : "nosession"}-${Date.now()}.json`,
            JSON.stringify(payload, null, 2)
          );
          showToast(`💾 Exported v2 JSON (${deduped.length} entries, ${hops.length} hops)!`);
        };
        try {
          chrome.runtime.sendMessage({ action: "EXPORT_SESSION" }, (res) => {
            buildAndDownload(res && res.ok ? res.otherTabEntries : []);
          });
        } catch (e) {
          buildAndDownload([]);
        }
      });
    }

    const searchInput = q("#vn-search-input");
    if (searchInput) {
      searchInput.addEventListener("input", (e) => {
        filterText = e.target.value;
        const cursorPos = e.target.selectionStart;
        updateUI();
        const newInput = q("#vn-search-input");
        if (newInput) {
          newInput.focus();
          newInput.setSelectionRange(cursorPos, cursorPos);
        }
      });
    }

    const sortSelect = q("#vn-sort-select");
    if (sortSelect) {
      sortSelect.addEventListener("change", (e) => {
        sortMode = e.target.value;
        updateUI();
      });
    }

    qa(".vn-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        filterType = chip.getAttribute("data-filter");
        updateUI();
      });
    });

    qa(".vn-batch-check").forEach((chk) => {
      chk.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = chk.getAttribute("data-check-id");
        if (chk.checked) {
          selectedIdsForBatch.add(id);
        } else {
          selectedIdsForBatch.delete(id);
        }
        updateUI();
      });
    });

    qa(".vn-row").forEach((row) => {
      row.addEventListener("click", () => {
        selectedReqId = row.getAttribute("data-id");
        updateUI();
      });
    });

    qa(".vn-tab[data-tab]").forEach((tab) => {
      tab.addEventListener("click", () => {
        activeDetailTab = tab.getAttribute("data-tab");
        updateUI();
      });
    });

    const closeDetail = q("#vn-close-detail");
    if (closeDetail) {
      closeDetail.addEventListener("click", () => {
        selectedReqId = null;
        updateUI();
      });
    }

    if (selectedReq) {
      const bindCopy = (selector, generatorFn, label) => {
        const el = q(selector);
        if (el) el.addEventListener("click", () => copyText(generatorFn(), label));
      };

      bindCopy("#vn-copy-ai-single", () => generateSingleEndpointAIPrompt(selectedReq), "AI Vibe Prompt");
      bindCopy("#vn-copy-curl", () => generateCurl(selectedReq), "cURL");
      bindCopy("#vn-copy-py", () => generatePythonRequests(selectedReq), "Python Requests Code");
      bindCopy("#vn-copy-node", () => generateNodeFetch(selectedReq), "Node.js Fetch Code");
      bindCopy("#vn-copy-res", () => selectedReq.responseBody || "", "Response Body");
      bindCopy("#vn-copy-reqbody", () => selectedReq.requestBody || "", "Request Payload");
      bindCopy(
        "#vn-copy-headers",
        () =>
          JSON.stringify(
            { requestHeaders: selectedReq.requestHeaders, responseHeaders: selectedReq.responseHeaders },
            null,
            2
          ),
        "Headers JSON"
      );
      bindCopy("#vn-copy-py-code", () => generatePythonRequests(selectedReq), "Python Code");
      bindCopy("#vn-copy-node-code", () => generateNodeFetch(selectedReq), "Node.js Code");
      bindCopy("#vn-copy-curl-code", () => generateCurl(selectedReq), "cURL Command");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      initFloatingUI();
      bootstrapSession();
      loadPositions();
      scheduleDocCapture();
      startAutoSnapshot();
      wireAutoSnapshotUnload();
    });
  } else {
    initFloatingUI();
    bootstrapSession();
    loadPositions();
    scheduleDocCapture();
    startAutoSnapshot();
    wireAutoSnapshotUnload();
  }
})();
