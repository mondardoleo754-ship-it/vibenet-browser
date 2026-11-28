# VibeNet AI — CHANGELOG

## v2.12.0 (2026-11-28) — "Dedup Dua Arah (WEBREQ + FETCH)"

### Masalah
- Export masih berisi dobel baris untuk request yang sama (WEBREQ + FETCH) — ditulis sebagai batasan sejak v2.9, v2.10, v2.11 belum diperbaiki.
- Akar: dedup lama cuma satu arah. `BG_EVENT` (WEBREQ) yang tiba SETELAH emit MAIN (FETCH/XHR) digabung, tapi `ingest()` (MAIN) yang tiba SETELAH WEBREQ tidak dicek sama sekali — langsung `unshift` jadi baris kedua. Urutan ini justru yang umum: `onCompleted` cepat, emit MAIN nunggu body response terbaca.
- Bug turunan: merge di `BG_EVENT` tidak memanggil `saveLogsToStorage()`, jadi hasil merge hilang pas tab di-reload.

### Perbaikan
- `lib.js` — helper murni baru `findTwin(list, entry)` (kembar TERDEKAT: satu WEBREQ + satu MAIN, url+method sama, selisih <= 15 dtk, tab sama; dua WEBREQ / dua MAIN / SNAPSHOT bukan kembar) dan `dedupeEntries(entries)` (jaring pengaman export: pasangan kembar jadi satu baris, MAIN menang untuk body, id WEBREQ dipertahankan supaya update background by-id tetap nyambung).
- `content.js` — helper baru `mergeIntoTwin(entry)`, dipakai di semua jalur masuk: `ingest()` (MAIN datang belakangan -> upgrade baris WEBREQ di tempat, id dipertahankan), `BG_EVENT` (WEBREQ datang belakangan -> tempel ke MAIN, sekarang + `saveLogsToStorage()`), `bootstrapSession()` dan `loadPersistedLogs()` (restart/bootstrap ulang tidak dobel lagi).
- Export: `buildAndDownload()` menjalankan `dedupeEntries()` sebagai jaring pengaman terakhir sebelum download, jadi export bersih meski live dedup kelewat satu karena race / restart service worker.
- Tes: 15/15 lolos di Node (`lib.js` murni — findTwin dua arah, di luar window, WEBREQ+WEBREQ, SNAPSHOT, dedupe WEBREQ-dulu / FETCH-dulu, request berbeda tetap utuh, `hasTwin` lama tidak berubah). Semua file JS lolos `node --check`, manifest JSON valid.
- Batasan yang masih ada (sama seperti v2.11, bukan baru): request identik yang diulang dalam 15 dtk bisa ikut ter-merge — itu perilaku dedup yang sudah ada sejak dulu, bukan tambahan v2.12. Response body dari worker/service worker tetap tidak bisa ditangkap extension MV3 — itu yang hanya bisa diselesaikan browser native (lihat `~/workspace/vibenet-browser/SPEC.md`).

## v2.11.0 (2026-11-28) — "Auto-Snapshot Cerdas (Tanpa Tombol)"

### Masalah
- Levin bingung mengoperasikan snapshot: interstitial move2link tidak pernah masuk capture otomatis, dan satu-satunya cara memotretnya adalah tombol 📸 di tengah flow — tidak jelas kapan harus ditekan ("snapshoot itu untuk apasi gua bingung mau ngoperasiin", "serius kgk lu").
- Akar masalahnya (terverifikasi dari capture): interstitial render in-place di halaman shortlink yang sama sesudah challenge lolos ("Verifikasi berhasil"), lalu redirect pergi dengan cepat — DOC_HTML v2.8 cuma motret saat load (masih HTML challenge) + re-capture +5 dtk (halaman sudah pergi). Tombol manual v2.9 tidak pernah dipakai Levin (0 entri SNAPSHOT di semua capture).

### Perbaikan
- Auto-snapshot CERDAS di `content.js` (baru, tanpa tombol apa pun): halaman dipotret otomatis (a) sedini mungkin (content script jalan di `document_start`), (b) tiap DOM berubah signifikan — `MutationObserver` (childList + subtree + characterData) dengan debounce ~400ms, ini yang menangkap interstitial yang render in-place sesudah "Verifikasi berhasil", (c) kesempatan terakhir di `pagehide`/`beforeunload` — state akhir halaman disimpan tepat sebelum redirect pergi (disertai tulis storage seketika, karena debounce 500ms tidak sempat jalan saat halaman pergi). `pageshow` (bfcache) menyalakan lagi observer-nya.
- GENERIK, tidak ada domain/host/slug yang di-hardcode: auto-snapshot dikirim kalau host halaman ini == host URL awal sesi (host shortlink — tempat challenge + interstitial tinggal), ATAU di pagehide kalau halaman itu TIDAK PUNYA entri NAV sama sekali (kasus interstitial secara umum, di host mana pun). "Tidak ada NAV" cuma dinilai di pagehide — di awal hidup halaman entri NAV-nya memang belum tiba, jadi menilai lebih awal akan salah potret halaman normal.
- Dedup + cap (`lib.js`, helper murni baru `textSampleFromHtml`, `autoSnapShouldSend`, `autoSnapCapReached`, `autoSnapIsStartHost`): hanya kirim kalau HTML berubah signifikan sejak auto-snapshot terakhir — panjang berubah >2% ATAU sampel teks terlihat berubah (perubahan kecil seperti atribut/timer/class tidak memicu kirim ulang); max 3x per halaman (tombol manual tidak kena cap); cap body 500 KB yang sama; shell kosong (teks <20 karakter dan HTML <5 KB) tidak menghabiskan slot. Halaman yang sudah punya entri NAV tidak menambah baris baru — body NAV-nya di-refresh (sama seperti DOC_HTML); baris sintetis SNAPSHOT baru hanya dibuat kalau memang tidak ada entri NAV.
- Penanda di export: entri hasil auto-snapshot membawa `auto: true` + `source: "AUTO_SNAPSHOT"` (baris sintetis) atau `autoSnapshot: true` + `autoSnapshotAt` (body NAV yang di-refresh) — penanda diteruskan lewat pesan `DOC_HTML`/`SNAPSHOT` ke background dan kembali lewat merge `BG_EVENT`, jadi salinan di session store ikut bertanda. Di panel, baris itu ber-badge `🤖 AUTO` (class CSS baru `.b-auto`).
- Indikator panel: status bar sekarang menampilkan `📸 Auto: N` (jumlah auto-snapshot halaman ini) di samping hop — Levin bisa MELIHAT fitur ini bekerja tanpa menekan apa pun. Tombol 📸 manual tetap ada persis seperti semula (backup).
- Dedup kecil yang terkait: `bootstrapSession` sekarang melewati bgEvent NAV yang sudah dipotret sebagai SNAPSHOT (auto/manual) — supaya entri yang sama tidak muncul dobel di export (baris snapshot + baris WEBREQ). Jalur live `BG_EVENT` sudah melakukan dedup ini sejak dulu.
- Tidak ada yang berubah di luar itu: recording, Start/Stop, DOC_HTML, request-body capture, Export, Clear, textbox buka-link + sesi baru v2.10, dan desain panel v2.10 jalan persis seperti sebelumnya. Auto-snapshot tidak mencuri fokus, tidak membuka apa pun, tidak jalan di sub-frame (main frame saja), dan jalan meski recording dijeda (sama seperti DOC_HTML + snapshot manual).
- Batasan yang masih ada: export bisa berisi dobel entri (WEBREQ + FETCH) untuk request yang sama — sama seperti v2.9/v2.10, belum diperbaiki di sini. Pesan `chrome.runtime.sendMessage` + tulis storage saat pagehide adalah best-effort (Chrome umumnya menyelesaikan tulis yang sudah dimulai, tapi tidak dijamin 100%) — karena itu tangkapan utama tetap lewat MutationObserver saat halaman masih hidup, pagehide hanya jaring pengaman.

## v2.10.0 (2026-11-28) — "Buka Link + Sesi Baru & Desain Ulang Panel"

### Masalah
- Levin bingung mengoperasikan snapshot: interstitial move2link tidak pernah masuk capture otomatis, dan satu-satunya cara memotretnya adalah tombol snapshot di tengah flow — tidak jelas kapan harus ditekan, dan sesi capture tidak jelas milik link yang mana.
- Panel v2.9 cuma tumpukan elemen default yang diperbesar: semua tombol berjajar di header sampai wrap, status sesi jadi satu baris panjang yang membungkus, tidak ada hierarki visual — kelihatan seperti elemen bawaan yang di-zoom, bukan dirancang.

### Perbaikan
- Textbox "Buka link di tab baru" (baru, opsional): tempel link di panel → tekan "🚀 Buka & Rekam" (atau Enter) → link dibuka di tab baru yang AKTIF + sesi baru otomatis dibuat dengan `startUrl` = link tersebut, jadi export dari tab itu hanya berisi capture flow link itu. Link tanpa skema (`move2link.co/8ca083f`) otomatis jadi `https://...`; domain polos diterima; sampah/kosong ditolak dengan pesan inline di panel (bukan crash, bukan tab kosong). Membuka tab juga menyalakan recording kalau sedang pause (niat eksplisit "Buka & Rekam").
- `lib.js` — helper murni baru `normalizeOpenUrl(raw)` (trim, buang tanda kutip pembungkus, tambah `https://` kalau perlu, tolak spasi/skema non-http(s)/host tanpa titik kecuali localhost/IP) — dipakai content.js (validasi inline) dan background.js (validasi ulang sebelum buka tab).
- `background.js` — handler pesan baru `OPEN_URL_NEW_TAB`: validasi URL, `chrome.tabs.create({ url, active: true })`, lalu pastikan tab itu punya sesi baru. Balapan ditangani: kalau `webNavigation`/`GET_SESSION` lebih dulu membuat sesi untuk tab baru itu (startUrl = URL navigasi pertama), sesi itu dipakai — tidak dibuat duplikat (hop/bgEvent pertama tidak hilang) — dan `startUrl`-nya diperbaiki jadi link yang ditempel kalau sesi masih berumur < 10 detik. Tab baru tidak mewarisi sesi tab lama (`chrome.tabs.create` tidak memberi `openerTabId`). Sengaja TIDAK mengirim `BG_NEW_SESSION` ke tab baru: content script-nya baru mulai dan bootstrap `GET_SESSION` mengambil sesi segar ini — reset dari `BG_NEW_SESSION` justru bisa menghapus bgEvent pertama. Tidak perlu permission baru (`tabs` sudah ada di manifest).
- Desain ulang panel (bukan cuma textbox): hierarki dari atas ke bawah — header ringkas (grip ⠿ + ⚡ VibeNet + tag v2.10 + dot recording + tombol ciutkan), seksi status (pill Merekam/Berhenti + 🆔 sesi + hop + 🎫 step JWT, URL tab saat ini, 4 stat ringkas Entri/NAV/Body/⭐), kartu "🔗 Buka link di tab baru" (label + hint "sesi baru otomatis", textbox + tombol jadi satu grup), aksi dikelompokkan ("🎛 Rekam": Pause/Snapshot/Export; "📋 Sesi & Salin": Copy Flow/Timeline/Sesi Baru/Hapus — grid 3 dan 2 kolom), baru toolbar cari/filter, hop chain, daftar request. Tombol tetap nyaman disentuh (min-height 44px) tapi proporsional — padding/font/spacing skala desain (label seksi 10px uppercase, stat 14px/8.5px), bukan semua elemen diperbesar.
- Panel sekarang satu kolom scroll (`.vn-scroll`, header tetap di atas) supaya kontrol baru tidak menghabiskan ruang daftar di HP kecil; `updateUI` menyimpan dan mengembalikan posisi scroll + fokus/kursor input sebelum `innerHTML` diganti — mengetik di textbox/search tidak kehilangan fokus tiap ada request baru, dan panel tidak lompat ke atas.
- Tidak ada yang berubah kalau fitur baru tidak dipakai: recording, Start/Stop, Snapshot, Export, Clear, dan Sesi Baru di tab yang sama jalan persis seperti v2.9.0. Textbox tidak mencuri fokus, tidak membuka apa pun sendiri, dan tidak aktif saat load halaman.
- Batasan yang masih ada: export bisa berisi dobel entri (WEBREQ + FETCH) untuk request yang sama — sama seperti v2.9, belum diperbaiki di sini.

## v2.9.0 (2026-11-28) — "Request Body + Snapshot + Panel Ngambang"

### Masalah
- Tes live Levin Bypass v1.4.2 (28 Nov 2026 20:21) gagal di move2link: router siendu tidak pernah maju, funnel muter di artikel yang sama. Capture membuktikan router baru maju setelah PUT `m2l-api.siendu.com/api/v1/views/track` dan POST `.../views/finalize` — tapi TIDAK ADA satu pun capture yang merekam BODY kedua request itu (`requestBody` selalu kosong), jadi native code tidak bisa meniru panggilannya.
- Akar masalah (dicek di capture v2.8, 499 entri): `serializeBody` di `injected.js` sebenarnya SUDAH menangkap body — 12/12 entri FETCH/XHR POST/PUT punya `requestBody` non-kosong. Tapi `views/track` dan `views/finalize` HANYA muncul sebagai entri WEBREQ, tanpa kembaran FETCH/XHR sama sekali — padahal `GET /api/v1/alcf` di host yang sama tertangkap hook dengan baik. Artinya kedua panggilan itu TIDAK PERNAH melewati hook fetch/XHR di MAIN world (kemungkinan dari worker / service worker / frame yang menyimpan referensi fetch asli). Memperbaiki `injected.js` saja TIDAK akan mengubah apa pun buat kasus ini.
- Halaman interstitial move2link.co tidak pernah masuk capture (0 entri) — tidak ada cara memotret halaman yang sedang dibuka saat itu juga.
- Panel lama susah dipakai di HP: tombol kecil, tidak bisa di-drag, tidak ada info state funnel.

### Perbaikan
- `background.js` — `chrome.webRequest.onBeforeRequest` dengan `["requestBody"]` (baru): satu-satunya channel yang melihat body SEMUA request, apa pun konteks pemanggilnya (halaman, iframe, worker, service worker). Body di-decode (`raw` bytes → UTF-8, `formData` → `k=v&...`, upload file → nama file saja), dipotong ke 50 KB dengan marker yang sama (`... [TRUNCATED BY VIBENET: Total N chars]`), disimpan per-requestId, lalu ditempel ke entri WEBREQ (`onCompleted` / `onErrorOccurred` / `onBeforeRedirect`) dan dikirim ke tab lewat pesan `WEBREQUEST_HEADERS`. Map dibersihkan setelah dipakai + sapu entri tua (max 300).
- `content.js` — body dari background mengisi kekosongan kalau kembaran MAIN-world-nya tidak punya body (di `tryMergeBrowserHeaders` dan di dua jalur merge `BG_EVENT`); `scoreEntry` menormalisasi `requestBody` jadi `""` kalau tidak ada body, supaya export selalu berisi string.
- `background.js` — entri REDIRECT sekarang membawa `responseHeaders` 3xx (termasuk `Location`); pesan baru `SNAPSHOT` menyimpan entri snapshot ke session store.
- `content.js` — `WEBREQUEST_RESPONSE_HEADERS` sekarang disimpan juga sebagai record mentah (sebelumnya hilang karena race: header respons datang SEBELUM body response selesai dibaca, sementara emit MAIN world baru terjadi sesudahnya) dan digabung saat entri masuk — jadi `responseHeaders` entri fetch/XHR terisi.
- `injected.js` — `serializeBody` diperkeras, generik untuk semua tipe body: string, URLSearchParams, FormData, Blob (marker sync + isi dibaca async lewat `.text()` sebelum emit, di fetch dan XHR), ArrayBuffer/typed array (decode sync), ReadableStream (ditandai, tidak bisa dibaca tanpa mengonsumsi request). Cap request body diseragamkan 50 KB (`MAX_BODY_REQUEST`). Request headers (`init.headers` / `setRequestHeader`) dan response headers sudah ditangkap hook sejak dulu — diverifikasi di capture v2.8 (99/99 entri FETCH punya `requestHeaders`; entri WEBREQ track/finalize membawa header lengkap termasuk Cookie + Content-Type).
- `lib.js` — konstanta baru `MAX_BODY_REQUEST = 50000` (dipakai background via `truncateBody`); helper murni baru `decodeJwtPayload(token)` (decode payload JWT tanpa verifikasi signature) dan `makeSnapshotEntry(opts)` (entri dokumen sintetis).
- Snapshot on-demand (baru): tombol 📸 Snapshot di panel memotret `document.documentElement.outerHTML` halaman AKTIF saat itu juga. Kalau halaman sudah punya entri NAV, HTML ditempel ke entri itu (mesin DOC_HTML v2.8); kalau tidak punya — kasus interstitial move2link — dibuat entri sintetis (`transport: SNAPSHOT`) supaya halaman tetap masuk sesi + export. Jalan meski recording dijeda.
- Panel ngambang mobile-first (baru): FAB + panel bisa di-drag (FAB dari badannya, panel dari grip ⠿ di header; geser <8px tetap dihitung klik), posisi tersimpan dan bertahan habis navigasi, collapse jadi bubble kecil (FAB), status capture + hitungan live (entri / NAV / body / penting), URL tab saat ini, dan decode JWT live dari `?token=` (step X/Y, pid, slug). Target sentuh ≥44px, teks 12px, lebar aman di 360px (max-width, wrap, tanpa overflow horizontal), tema gelap terminal, z-index tertinggi tapi collapse tidak menutupi layar. Popup browser action tetap ada sebagai cadangan, tidak diubah (cuma label versi).
- Tidak ada yang berubah di skema export v2, DOC_HTML v2.8, skor kepentingan, hop, dan dedup. Tidak ada URL/host yang di-hardcode — semua perbaikan generik.
- Privasi: token JWT siendu sudah muncul di URL sejak v2.8, jadi merekam request body tidak menambah kelas secret baru di export; body tetap dipotong 50 KB dan tidak ada exfiltrasi baru.
- Batasan yang masih ada: export bisa berisi dobel entri (WEBREQ + FETCH) untuk request yang sama kalau event WEBREQ tiba sebelum emit MAIN world — datanya lengkap di kedua baris, cuma dobel baris. Belum diperbaiki di v2.9.

## v2.8.0 (2026-11-28) — "Body HTML Dokumen Ikut Terekam"

Catatan versi: `manifest.json` sebelumnya masih `2.0.0` (file zip Levin bernama v2.7) — naik langsung ke `2.8.0` supaya jelas lebih baru dari v2.7.

### Masalah
- Export v2 hampir tidak berisi response body untuk navigasi dokumen: entri NAV (main-frame) direkam background via `webRequest`, dan `webRequest` di MV3 tidak bisa membaca response body — jadi `responseBody` selalu `""`. Akibatnya HTML halaman interstitial move2link.co dan artikel siendu.com tidak pernah masuk capture, dan pemicu link `go.move2link.co` tidak bisa ditemukan. `content.js` tidak pernah mengirim HTML dokumen ke mana pun; `injected.js` hanya mencegat fetch/XHR.

### Perbaikan
- `content.js` sekarang membaca `document.documentElement.outerHTML` (dokumen top-frame saja) dan menempelkannya sebagai `responseBody` entri NAV yang cocok (tabId + URL, fallback NAV terbaru ≤120 dtk).
- Capture dijadwalkan di `DOMContentLoaded`, `load`, re-capture +5 dtk setelah load (konten JS-rendered / link yang muncul belakangan), saat event NAV background datang, dan di-refresh saat tombol Export diklik — selalu simpan HTML TERBARU.
- HTML juga dikirim ke background (`DOC_HTML`): background menempelkannya ke bgEvent NAV di session store lalu mendorong balik event itu ke tab, jadi salinan export ikut berisi body.
- Cap body HTML 500 KB (sama seperti `MAX_BODY_JSON`), marker potong sama: `... [TRUNCATED BY VIBENET: Total N chars]`. Binary / JS-CSS tetap tidak disimpan sebagai body.
- Tidak ada yang berubah di skema export v2, hook fetch/XHR, skor kepentingan, hop, dan dedup — hanya penambahan body dokumen.

## v2.0.0 (2026-11-25) — "Lebih Sangar"

Upgrade dari v1.0.0. Fokus: sesi capture yang **nyambung meski URL pindah-pindah** (kasus utama: scrape shortlink) + **nangkep endpoint penting** tanpa tenggelam di iklan.

### A. Sesi yang nyambung
- Konsep **Session** (`sessionId` + `startTime` + `startUrl`) disimpan di `chrome.storage.local` — bukan cuma di memori.
- Sesi bertahan melewati: redirect/navigasi di tab yang sama, **service worker restart**, dan **tab baru** yang dibuka dari tab sesi (`openerTabId` → tab anak warisi `sessionId`).
- Panel menampilkan **timeline Hop Chain** (daftar hop: URL + jam + tipe transisi) di atas daftar request.
- Popup + panel: tombol **🆕 Sesi Baru** + info sesi (short ID + jumlah hop).

### B. Navigasi & redirect ikut terekam (background)
- Permission baru: `webNavigation` + `tabs`.
- `webNavigation.onBeforeNavigate` / `onCommitted` → hop antar halaman.
- `webRequest.onBeforeRedirect` → rantai redirect (from → Location).
- `webRequest.onCompleted` / `onErrorOccurred` → request yang tidak kelihatan dari hook fetch/XHR (navigasi, form POST, beacon, prefetch). Aset statis di-skip kecuali error.
- Semua event penting **dipersist ke storage** (ring buffer max 200/session); background tidak lagi simpan state penting cuma di Map in-memory.

### C. Lebih pinter nangkep endpoint penting
- `scoreImportance(entry)` 0–100 (di `lib.js`, dipakai background + panel):
  +JSON, +`/api/`/graphql, +POST/PUT/PATCH/DELETE, +header auth/JWT/cookie/token, +Set-Cookie, +redirect/error, +token di URL/body, +navigasi/redirect; −domain iklan/tracker (daftar gampang ditambah), −ekstensi statis.
- Filter chip baru **⭐ Penting** (skor ≥ 60) + badge skor di tiap baris + sortir **Terbaru / Skor Penting**.

### D. Hook fetch/XHR diperbaiki (`injected.js`)
- Body `fetch(new Request(...))` sekarang ikut diserialisasi (v1 cuma baca `config.body`).
- Cap body JSON/text naik 150KB → **500KB**.
- Body JS/CSS bundle di-skip isinya (`[JS/CSS bundle skipped, N chars]`) — noise.
- Hook WebSocket + `sendBeacon` tetap.

### E. Storage anti-hilang
- Simpan per-request (tulis ulang 120 entri tiap request) → **debounce 500ms + ring buffer max 500 entri** per sesi+tab.
- Merge header background: window dicocokkan diperlebar 8 → **15 detik** + cocok berdasarkan `tabId`.
- Migrasi sekali dari kunci log v1 (`vibenet_PersistedLogs`) kalau ada.

### F. Export v2
- Export JSON: `{version: 2, exportedAt, session, hops, entries}` (gabung entri tab lain dalam sesi yang sama).
- Tombol baru **🧭 Timeline**: copy markdown (hop 1→2→3 + endpoint penting berurutan).
- Generator AI prompt (single + batch) sekarang menyertakan **hop chain** + skor kepentingan.

### Catatan
- Tidak pakai API di luar Kiwi/Chromium MV3 (tanpa `declarativeNetRequest`, tanpa `chrome.debugger`).
- Cara kerja panel v1 yang lain tidak diubah.

## v1.0.0
- Rilis awal: hook fetch/XHR/WebSocket/beacon, header via webRequest, panel melayang, generator AI prompt/cURL/Python/Node, export JSON.
