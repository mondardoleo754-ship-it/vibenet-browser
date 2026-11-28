# VibeNet Browser — Kiwi src.next + Native Scrape
Status: AUDIT SELESAI 2026-11-28, gas Johan untuk proses source Kiwi (flag execution-risk sudah di-gas ulang 21:30)
Base: kiwibrowser/src.next, branch `kiwi`, commit 7be7edd1532148f22103cb4c5a1964d96297836f
Chromium: 105.0.5195.24 (CHROMIUM_VERSION) / Kiwi 105.0.5195.33
README upstream: archived, tidak di-maintain setelah Jan 2025. Last push 2025-06-12.

## 1. Apa itu src.next sebenarnya
- Branch `kiwi` = OVERLAY Kiwi saja (clone --depth 1 = 137 MB incl .git).
  Direktori yang ada di overlay: base/, chrome/, components/, content/,
  extensions/, net/, remoting/, services/, third_party/, toolbox/, ui/
- Branch `chromium` = full Chromium base. Branch `kiwi` di-rebase di atasnya
  (lihat workflow rebase_kiwi_on_top_of_chromium.yml).
  Jadi build penuh = checkout `chromium` + rebase/merge `kiwi` di atasnya,
  lalu gclient sync / depot_tools, gn, ninja.
- Repo lama kiwibrowser/src (master, Chromium 77) = full tree 2.84 GB di API,
  archived. JANGAN dipakai — terlalu tua.

## 2. Cara build resmi Kiwi — TIDAK bisa ditiru langsung
- `.github/workflows/build_apk.yml`:
  BUKAN build di runner. Dia curl ke `longbuild.find.kiwi/build_apk.php`
  dengan secret BUILD_KEY, lalu wget APK dari `build.find.kiwi/apks/<run_id>/out.apk`.
  Server build privat Kiwi, kita tidak punya BUILD_KEY.
- `.github/workflows/build_and_sign_release_apk.yml`:
  Juga orkestrasi saja. args.gn di-upload via rclone SFTP ke
  `cache:kiwibrowser-next-builds-<platform>/` (secrets STORAGE_HOST /
  STORAGE_KEY), lalu "binary objects cache" di-download balik.
  Build beneran jalan di build farm eksternal mereka, bukan di Actions.
  Release/sign juga via RELEASE_HOST + DEPLOY_KEY eksternal.
- Kesimpulan: fork kita BUTUH builder sendiri. Tidak ada jalan pintas
  pakai workflow mereka apa adanya.

## 3. Builder yang realistis
- VM ini TIDAK BISA: 4 CPU, RAM 7.7 GB (bebas ~600 MB), disk 131 GB bebas.
  Chromium Android butuh ~16 GB+ RAM, 8+ CPU ideal, 100 GB+ disk,
  build pertama 6-12 jam.
- Jalur yang masuk akal:
  A. GitHub Actions self-hosted / large runner — butuh mesin sendiri.
  B. GitHub Actions free runner + depot_tools + ccache + disk cleanup
     (maksimalisasi /mnt, hapus .NET/Android SDK tak perlu) — RISIKO TINGGI
     kehabisan disk/RAM, tapi satu-satunya jalur gratis yang bisa dicoba.
     Target: arm64 saja dulu, is_debug=false, symbol_level=0,
     enable_nacl=false, enable_widevine=false (sesuai args.gn referensi
     di .build/production_build_reference/args.gn).
  C. VPS/cloud build sekali jalan — butuh dana, Johan bilang tidak ada
     dana 2026-11-24, jadi JANGAN tawarkan ini sebagai default.
- Urutan kerja yang benar: (1) build BASELINE Kiwi tanpa perubahan dulu,
  sampai APK keluar. (2) Baru tambah modul scrape. Kalau baseline saja
  tidak bisa build, modul scrape tidak ada gunanya.

## 4. VibeNet v2.11 (extension) — apa yang sudah bisa, apa yang mentok
Sumber: vibenet-ai-kiwi-extension-v2_11_6_j0ds.zip, v2.11.0, MV3.
- Bisa: hook fetch/XHR/WebSocket/beacon di MAIN world (injected.js),
  request body via webRequest.onBeforeRequest, header req/res via
  webRequest, navigasi/redirect via webNavigation+webRequest, DOC_HTML
  + auto-snapshot (MutationObserver + pagehide), skor kepentingan
  (lib.js scoreImportance 0-100), sesi nyambung antar tab/redirect,
  export JSON {version:2, session, hops, entries}, Copy AI Prompt /
  cURL / Python / Node, panel ngambang mobile-first.
- MENTOK (by design MV3, bukan bug):
  * webRequest TIDAK bisa baca response body.
  * Request dari worker / service worker / frame yang menyimpan
    referensi fetch asli TIDAK ke-hook — terbukti: PUT track + POST
    finalize move2link hanya muncul sebagai WEBREQ tanpa body.
  * Tidak bisa baca body navigasi/dokumen kecuali lewat DOC_HTML,
    tidak bisa baca WebSocket binary penuh, tidak bisa baca cookie
    HttpOnly dari JS, tidak bisa intersepsi TLS, tidak bisa ubah
    request di network layer.
  * Service worker restart, storage ring buffer 500/tab, 200 bg events,
    cap body req 50 KB / res 500 KB, duplikat WEBREQ+FETCH.

## 5. Titik hook NATIVE (di Chromium/Kiwi, bukan extension)
Target: "scrape anything" untuk RE = semua yang lewat network + DOM +
storage, dalam satu sesi, dengan export yang sama dengan VibeNet v2.

Lapisan yang dipetakan (dari overlay src.next):
- `net/url_request/` — URLRequest, URLRequestJob, URLRequestInterceptor,
  RedirectInfo. Ini tempat request/response hidup di network stack.
  Interceptor di sini melihat SEMUA konteks (page, worker, service worker).
- `net/http/` — HttpNetworkTransaction, HttpResponseHeaders,
  HttpRequestHeaders, HttpCache. Header + status + cache di sini.
- `content/browser/` — BrowserContext, StoragePartition, NetworkService,
  URLLoaderFactory, Navigation. Sesi/tab/navigasi + binding ke
  Network Service (Mojo). DevTools Protocol Network domain juga hidup
  di sekitar sini — CDP adalah jalur paling bersih untuk dapat
  request/response body + WebSocket frame + cookie tanpa patch
  net/ yang dalam.
- `chrome/android/` + `chrome/browser/` — UI Android, tempat panel
  VibeNet native dipasang (pengganti panel ngambang extension),
  tombol Record / Export / Sesi Baru, dan penyimpanan sesi.
- `extensions/` — kode extension Kiwi (MV2). VibeNet v2.11 tetap bisa
  jalan berdampingan sebagai extension, tapi modul native TIDAK
  boleh bergantung ke extension — native adalah sumber kebenaran.

Desain v1 (diusulkan, belum diimplementasi):
- Satu `VibeNetNetworkObserver` di Network Service / CDP Network domain:
  onRequestWillBeSent, onResponseReceived (+ getResponseBody),
  onWebSocketCreated/FrameSent/FrameReceived, onLoadingFinished/Failed.
- Satu `VibeNetDomSnapshot`: HTML dokumen + localStorage/sessionStorage/
  cookies (termasuk HttpOnly via network layer, bukan document.cookie)
  per navigasi + auto-snapshot saat DOM berubah signifikan.
- Satu `VibeNetSessionStore` (C++ -> Java via JNI, atau file JSON di
  profile): sesi + hops + entries, ring buffer besar (bukan 500/tab),
  export JSON v2 (kompatibel VibeNet) + HAR 1.2.
- Scoring: port `scoreImportance` dari lib.js ke C++/Java, skor sama
  (>=60 = Penting), supaya hasil native bisa dibandingkan 1:1 dengan
  capture extension lama.
- Privasi: capture hanya saat recording ON, tombol jelas di UI,
  tidak ada exfiltrasi — export hanya lewat tombol Export / share
  file lokal, sama seperti extension.

## 6. Keputusan yang masih butuh Johan
- Nama + package browser baru (tetap com.kiwibrowser.browser atau
  package baru biar bisa install berdampingan dengan Kiwi asli?).
- Akun GitHub fork: pakai akun Google mondardoleo754@gmail.com
  (sesuai perintah 2026-11-28) atau akun riset dennytanoastrid?
- Target pertama: arm64 saja (HP Johan POCO) — ya/tidak.
