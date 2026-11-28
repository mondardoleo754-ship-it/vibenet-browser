# VibeNet Browser

Browser Android berbasis **Kiwi Browser (src.next, branch `kiwi`)** +
modul scrape native **VibeNet** — untuk reverse engineering: semua
traffic (request + response body, header, cookie, WebSocket, worker)
ditangkap di network layer, bukan lewat extension.

- Base: Kiwi `src.next`, branch `kiwi`, commit
  `7be7edd1532148f22103cb4c5a1964d96297836f`
- Chromium: **105.0.5195.24** (Kiwi 105.0.5195.33) — lihat
  `CHROMIUM_VERSION` / `KIWI_VERSION`
- Package Android: **`com.vibenet.browser`** (gas Johan 28 Nov 2026)
- Repo: **`vibenet-browser`**, akun GitHub **mondardoleo754**
  (Continue with Google), **PUBLIK** — lihat "Kenapa publik?" di bawah
- Status: **CODE-FIRST. Belum ada APK.** Baseline Kiwi belum di-build.
  Jangan janji APK ready sebelum baseline hijau.

## Isi repo ini

| Path | Isi |
|---|---|
| `base/`, `chrome/`, `components/`, `content/`, `extensions/`, `net/`, `remoting/`, `services/`, `third_party/`, `toolbox/`, `ui/` | Overlay Kiwi branch `kiwi` (bukan full Chromium — lihat § "Apa itu overlay") |
| `components/vibenet/` | **Modul scrape native v1** (C++ + README modul) |
| `chrome/android/java/src/org/chromium/chrome/browser/vibenet/` | Panel + JNI bridge Java (`VibeNetPanel`, `VibeNetBridge`) |
| `SPEC.md` | Spek audit + desain native (baca dulu) |
| `builder/` | Rencana builder + workflow draft |
| `reference/extension-v2.12/` | Extension VibeNet v2.12 — referensi format export + scoring (BUKAN tree build) |
| `README_KIWI_UPSTREAM.md` | README asli Kiwi (di-archive Jan 2025) |
| `.github/workflows/` | Workflow Kiwi upstream — **jangan dipakai apa adanya** (lihat § Builder) |

## Apa itu overlay (penting!)

Branch `kiwi` HANYA berisi file yang diubah Kiwi dari Chromium
(113 MB di repo ini). Dia **bukan tree yang bisa di-build langsung**.
Build penuh = checkout branch `chromium` (full Chromium base) +
rebase/merge `kiwi` di atasnya, lalu `gclient sync`, `gn gen`, `ninja`.
Branch `chromium` upstream sudah **132.0.6834.83**, sementara overlay
ini 105 — selisih versi itu adalah risiko Fase 1 (lihat
`builder/BUILD_PLAN.md` §2). **JANGAN rebase ke 132 dulu** — modul
VibeNet v1 ditulis untuk 105, dan keputusan 105 vs 132 baru dibuat
setelah percobaan rebase + build baseline 105.

## Kenapa publik? (Johan: "kalo private bisa ga?")

Bisa dibuat private secara teknis — tapi **jalur build utama mati
di private**. Alasannya, GitHub Free:
- Repo **publik**: Actions menit **tidak terbatas**, cache 10 GB.
- Repo **privat**: Actions cuma **2.000 menit/bulan**, storage
  **500 MB** gratis.

Jalur build utama sekarang adalah **split-build GitHub Actions
publik** (lihat § Builder): build Chromium dipecah jadi banyak job
(~10 job x 5 jam) + build-cache antar job via artifact. Itu butuh
menit dan storage jauh di atas kuota privat. Di repo privat,
build akan mati kehabisan menit/storage di tengah jalan.
Jadi: **repo HARUS publik** untuk jalur ini. Kalau Johan tetap mau
private, satu-satunya jalan adalah builder sendiri (Oracle A1 /
PC) — lihat `builder/` sebagai fallback.

## Builder — jalur utama (revisi 28 Nov 2026, 21:45)

**Vonis lama (sudah direvisi):** runner gratis GitHub tidak bisa
build Chromium (disk 14 GB, job max 6 jam) dan satu-satunya jalan
adalah Oracle A1. **Vonis baru:** Helium Browser (fork Chromium)
TERBUKTI build Chromium penuh di GitHub Actions gratis lewat
**split-build**: ~10 job x 5 jam + artifact build-cache. Jalur
utama sekarang = split-build di repo publik ini. Estimasi jujur
APK pertama: **1–2 minggu** (bukan jam, bukan 2–4 hari).

Urutan kerja yang benar — jangan dibalik:
1. **Push repo ini** (lihat § Push ke GitHub di bawah).
2. **Smoke-check** (workflow ringan, tanpa build) hijau.
3. **Build BASELINE Kiwi tanpa modul VibeNet** sampai APK keluar.
   Kalau baseline saja tidak bisa build, modul scrape tidak ada
   gunanya. Modul VibeNet di `components/vibenet/` sengaja
   **belum di-wiring** ke `components/BUILD.gn` / `chrome/browser/`
   sampai baseline hijau (lihat `components/vibenet/README.md`
   § Integrasi — TODO di sana dikerjakan setelah baseline).
4. Baru **aktifkan modul VibeNet** (wiring + build incremental),
   lalu tes live di shortlink (sfl/move2link) dan bandingkan
   capture native vs extension v2.12.

Fallback kalau split-build gagal total: Oracle Cloud Always Free
Ampere A1 (4 OCPU ARM, 24 GB RAM, 200 GB, $0) sebagai self-hosted
runner — lihat `builder/BUILD_PLAN.md` §4. Fallback ini butuh
**kartu untuk verifikasi** pendaftaran Oracle (Johan: "waduh sialan
pake kartu" — dicatat, tidak dipaksa).

## Push ke GitHub (repo baru, publik)

Jalankan dari HP/PC Johan (akun `mondardoleo754`, Continue with
Google) ATAU dari mesin yang sudah login GitHub akun itu. Jangan
tempel token/password di chat.

```bash
# 1. Buat repo BARU di github.com (nama: vibenet-browser,
#    visibility: Public, JANGAN centang "Add a README" —
#    repo ini sudah punya README.md). Lalu:
cd vibenet-browser-fork-v1   # hasil unzip zip ini
git init
git add -A
git commit -m "VibeNet Browser v1: Kiwi 105 overlay + modul scrape native (code-first, belum di-build)"
git branch -M main
git remote add origin https://github.com/mondardoleo754/vibenet-browser.git
git push -u origin main
```

Ganti `mondardoleo754` di atas kalau nama user GitHub-nya berbeda
(nama user GitHub belum tentu sama dengan nama akun Google).
Setelah push, cek di github.com: branch `main` harus berisi
`components/vibenet/` + `README.md` ini.

**Yang TIDAK BOLEH masuk repo / zip:**
- `keystore.jks` / `*.keystore` / password keystore (lihat
  `.gitignore` — keystore release Levin JANGAN PERNAH dipakai
  di sini; browser ini pakai keystore DEV baru yang digenerate
  di runner saat build, pola Kiwi).
- **`.build/production_build_reference/args.gn` asli upstream —
  SUDAH DIHAPUS dari fork ini** karena berisi password keystore +
  `google_api_key` + `client_secret` asli Kiwi (nilai asli, bukan
  placeholder). Penggantinya: `args.gn.example` (template, nilai
  `ISI-DI-RUNNER-DARI-SECRETS`). Jangan restore file aslinya
  dari clone upstream ke repo ini.
- Folder `out/` (hasil build, puluhan GB), `.cipd`, `.gclient`,
  file `*.apk` (APK didistribusikan lewat GitHub Release, bukan
  di-commit ke repo).

## Build baseline (ringkas — detail di `builder/BUILD_PLAN.md`)

```bash
# Di mesin build (BUKAN VM ini — RAM/disk tidak cukup):
# 1. Checkout branch chromium + rebase kiwi di atasnya
#    (atau pakai base 105 dari chromium.googlesource.com kalau
#    rebase ke 132 konflik — putuskan di Fase 1).
# 2. gclient sync, build/install-build-deps.sh, gn gen
#    out/android_arm64 (args.gn hemat: symbol_level=0, ccache,
#    enable_widevine=false, target arm64 saja).
# 3. autoninja -C out/android_arm64 chrome_public_apk
#    -> out/android_arm64/apks/ChromePublic.apk
```

## Modul VibeNet v1 (ringkas)

- **CDP Network domain** (`Network.requestWillBeSent`,
  `responseReceived` + `getResponseBody`, `loadingFinished/Failed`,
  `webSocketCreated/FrameSent/FrameReceived`) — lihat
  `components/vibenet/vibenet_network_observer.*` dan
  `vibenet_devtools_agent.*`.
- **Sesi + hops + entries** (`vibenet_session.*`), ring buffer
  2000 entri, dedup dua arah WEBREQ<->MAIN (port v2.12).
- **Scoring** (`vibenet_scoring.*`) — port 1:1 `scoreImportance`
  lib.js (0–100, >=60 Penting).
- **Export** (`vibenet_export.*`) — JSON v2 (kompatibel extension)
  + HAR 1.2.
- **Panel Java** (`VibeNetPanel` + `VibeNetBridge`) — Record/Pause,
  Sesi Baru, Buka Link, Export JSON/HAR.
- Detail + batasan jujur + yang belum terverifikasi compile:
  `components/vibenet/README.md` — **baca sebelum klaim apa pun.**

## Lisensi

Sama seperti Chromium / Kiwi: BSD 3-Clause (lihat `LICENSE`).
Atribusi ke Kiwi Browser wajib dipertahankan — jangan ganti nama
di file upstream menjadi nama kita.
