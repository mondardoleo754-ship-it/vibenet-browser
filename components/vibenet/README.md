# VibeNet native — modul scrape di network layer (v1)

Status: **CODE-FIRST, belum di-build.** Modul ini ditulis supaya siap
di-push ke fork dan siap di-build begitu builder (Oracle A1) online.
Jangan klaim APK dari modul ini sebelum baseline Kiwi hijau.

## Kenapa CDP, bukan patch `net/` langsung?

| | CDP Network domain (dipakai v1) | Patch `net/url_request/` |
|---|---|---|
| Lihat worker / service worker | Ya — semua lewat Network Service | Ya |
| Lihat response body | Ya — `Network.getResponseBody` | Ya, tapi harus pegang `URLRequestJob` dari dalam |
| Risiko pecah tiap rebase | Rendah — protokol CDP stabil antar versi | Tinggi — `net/` berubah tiap rilis Chromium |
| Kode yang ditulis | Observer + agent (di sini) | Interceptor + job factory + wiring `URLRequestContext` |
| Yang tidak terlihat | Cert pinning, native code, body dari cache yang sudah dibersihkan | Sama + risiko merusak request kalau interceptor salah |

Fallback yang didokumentasikan (bukan diimplementasi v1):
`net/url_request/url_request_interceptor.h` — `URLRequestInterceptor`
dipasang di `URLRequestContextBuilder` / `NetworkContext`. Dipakai
HANYA kalau di build terbukti CDP tidak cukup (mis. body dari service
worker yang `getResponseBody`-nya error terus). Kalau fallback ini
diaktifkan, tambah `"//net"` di `BUILD.gn` + `DEPS` dan tulis
`vibenet_url_request_interceptor.{h,cc}` — jangan campur ke observer.

## File

| File | Isi | Bisa dites di VM? |
|---|---|---|
| `vibenet_types.{h,cc}` | Struct entri/hop/sesi, cap body, `TruncateBody` | Ya — std-only |
| `vibenet_scoring.{h,cc}` | Port 1:1 `scoreImportance` lib.js (0–100, >=60 Penting) | Ya — std-only |
| `vibenet_session.{h,cc}` | Sesi + ring buffer 2000 + dedup dua arah (port v2.12) + `AttachDocumentHtml` (port DOC_HTML v2.8) | Ya — std-only |
| `vibenet_export.{h,cc}` | Export JSON v2 (kompatibel extension) + HAR 1.2 | Ya — std-only |
| `vibenet_network_observer.{h,cc}` | Penerjemah event CDP Network.* -> `VibeNetEntry` | **Tidak** — butuh header Chromium |
| `vibenet_devtools_agent.{h,cc}` | `DevToolsAgentHostClient`, attach + `Network.enable` + `getResponseBody` | **Tidak** — butuh header Chromium |
| `*_unittest.cc` | Test gtest (scoring, sesi, export) | Di host build (`vibenet_unittests`) |
| `BUILD.gn`, `DEPS` | Wiring GN | Di `gn gen` pertama |

## Data yang ditangkap (per entri)

Sama seperti export v2 extension, ditambah `requestId` CDP:
URL, method, status, header request/response (termasuk Cookie dan
Set-Cookie), request body (cap 50 KB), response body (cap 500 KB —
diambil lewat `getResponseBody` setelah `loadingFinished`),
content-type, hop navigasi, WebSocket frame (text utuh, binary hanya
panjangnya), error network (`loadingFailed`), dan HTML dokumen
(`AttachDocumentHtml`, port DOC_HTML — diambil Java bridge lewat
`evaluateJavascript`, bukan dari CDP).

## Yang JUJUR tidak ditangkap (batasan v1)

- **Certificate pinning / TLS MITM di dalam Chromium:** traffic
  tetap terlihat di CDP karena CDP jalan DI ATAS TLS (sudah
  ter-decrypt di Network Service) — ini kelebihan native dibanding
  proxy luar. Tapi kalau site memakai **native code / Cronet
  langsung / QUIC dengan key sendiri**, request itu tidak lewat
  Network Service tab dan tidak terlihat.
- **Body dari cache yang sudah dibersihkan:** `getResponseBody`
  bisa error "No resource with given identifier" — entri tetap
  disimpan, `responseBody` kosong, `status_text` mencatatnya.
- **Body streaming besar:** di-cap 500 KB (sama seperti extension).
  Download file besar tidak disimpan utuh — sengaja, supaya HP
  tidak kehabisan memori.
- **DOM snapshot otomatis (MutationObserver ala v2.11):** v1 hanya
  snapshot saat navigasi + saat Export ditekan. Auto-snapshot
  tiap DOM berubah adalah v1.1 (butuh `Page.enable` + JS injection
  di renderer — ditulis terpisah supaya v1 tetap kecil).
- **Isi `localStorage` / `IndexedDB`:** tidak diambil v1 (butuh
  `Runtime.evaluate` / Storage domain). Cookies HttpOnly DIDAPAT
  — lewat header `Cookie`/`Set-Cookie` di network layer, bukan
  `document.cookie`.

## Cara kerja (alurnya)

```
Tab dibuka / navigasi
  -> VibeNetDevToolsAgent::Start()
  -> AttachClient(observer) + Network.enable
  -> requestWillBeSent  -> session.AddEntry() [dedup WEBREQ<->MAIN]
  -> responseReceived   -> status + header + content-type
  -> loadingFinished    -> agent: Network.getResponseBody
                        -> observer.OnResponseBodyReceived()
  -> loadingFailed      -> kind ERROR
  -> WebSocket frame    -> ditempel ke entri WS
Panel (Java) : Record / Pause / Sesi Baru / Export JSON / Export HAR
  -> VibeNetBridge (JNI) -> agent.ExportJson() / ExportHar()
```

## Integrasi ke tree Kiwi (TODO — dikerjakan di mesin build, bukan di sini)

1. `components/BUILD.gn`: tambah `"//components/vibenet"` ke deps
   yang sesuai (atau buat `components/vibenet` sebagai komponen
   mandiri — lihat `BUILD.gn` di sini).
2. `chrome/browser/`: buat `VibeNetTabHelper` (atau pasang di
   `ChromeTabbedActivity`) yang membuat satu `VibeNetDevToolsAgent`
   per `WebContents` aktif dan meneruskannya ke `VibeNetBridge`.
   Di overlay Kiwi, titik pasang Java yang paling dekat adalah
   `chrome/android/java/src/org/chromium/chrome/browser/
   ChromeTabbedActivity.java` + `DevToolsServer.java` (sudah ada
   di overlay — baca dulu sebelum wiring).
3. `chrome/android/BUILD.gn` + JNI: daftarkan `VibeNetBridge.java`
   (pakai `@CalledByNative` / `JniStatic` seperti `DevToolsServer`).
   File JNI header (`vibenet_jni.h`) di-generate saat build — JANGAN
   tulis tangan.
4. `chrome/android/java/res/...`: tambah menu / tombol panel di
   toolbar (v1: satu tombol di menu utama yang membuka panel;
   panel ngambang penuh seperti extension adalah v1.1).
5. `gn gen out/android_arm64` — kalau ada error include / signature
   CDP (105 vs 132), perbaiki HANYA `vibenet_devtools_agent.*`
   (tempat yang ditandai TODO(build) di file itu). Jangan ubah
   scoring/sesi/export karena error CDP.

## Verifikasi yang sudah dilakukan (di VM ini, 2026-11-28)

- Inti std-only (`vibenet_types`, `vibenet_scoring`, `vibenet_session`,
  `vibenet_export`): `g++ -std=c++17 -Wall -Wextra -fsyntax-only`
  **lolos tanpa warning**, dan driver test standalone (port kasus
  extension v2.12 + ekspektasi gtest): **35/35 lolos**
  (scoring track=100 / image=0 / ad=10 / redirect=30, dedup dua
  arah, hop, export JSON v2 + HAR 1.2, ISO 8601, truncate).
- Java (`VibeNetBridge`, `VibeNetPanel`): `javac -encoding UTF-8`
  (JDK 17 + `android.jar` api 34) **lolos**, dengan stub untuk
  anotasi Chromium (`CalledByNative`/`JNINamespace`/`NativeMethods`)
  dan untuk kelas JNI generated (`VibeNetBridgeJni`) — jadi yang
  terverifikasi adalah sintaks + pemakaian API Android; integrasi
  anotasi/JNI Chromium tetap verifikasi build-time.
- Test gtest (`*_unittest.cc`): **belum dijalankan** — butuh
  `//testing/gtest` dari checkout Chromium (tidak ada di VM).
  File test ditulis mengikuti kasus extension v2.12 yang SUDAH
  lolos 15/15 di Node, jadi ekspektasi angkanya sama.
- `vibenet_network_observer.*` dan `vibenet_devtools_agent.*`:
  **belum terverifikasi compile** — butuh header Chromium penuh.
  Ini ditulis jelas di header masing-masing file, bukan disembunyikan.

## Keputusan yang belum dibuat (TODO)

- [ ] **105 vs 132:** modul ini ditulis untuk Chromium 105
  (overlay `kiwi` yang ada). Branch `chromium` upstream sudah
  132.0.6834.83. JANGAN rebase dulu — coba build baseline 105
  dulu, baru putuskan. Kalau target jadi 132, yang berubah hanya
  wiring CDP (signature `DispatchProtocolMessage` dan
  `DevToolsAgentHost::GetOrCreateFor`), bukan sesi/export/scoring.
- [ ] Package: `com.vibenet.browser` (gas Johan 28 Nov) — ganti
  `channel_constants.xml` + `AndroidManifest.xml` saat wiring.
- [ ] DOM auto-snapshot (v1.1) dan Storage domain (v1.1).
