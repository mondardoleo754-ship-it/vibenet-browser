# VibeNet Browser — BUILD PLAN (riset, 2026-11-28)
> **KOREKSI 2026-11-28 21:47 — vonis §0 di bawah ini DIREVISI.**
> Helium Browser TERBUKTI build Chromium penuh di GitHub Actions runner
> gratis via split 10 job × 5 jam + artifact build-cache (bukti di
> `builder/reference/helium/`, rencana di
> `builder/workflows-split/BUILD_SPLIT_PLAN.md`). Jalur utama sekarang
> adalah **split-build GitHub, repo PUBLIC** — bukan Oracle.
> Isi file ini di bawah garis ini adalah riset AWAL (sebelum koreksi);
> angka-angka mentahnya (disk/RAM/waktu Chromium) tetap benar, tapi
> kesimpulan "GitHub Actions tidak bisa" sudah tidak berlaku.
> Oracle tetap dicatat sebagai cadangan kalau kartu tersedia.

Status: DRAFT. Belum ada build yang dijalankan. Jangan janji APK ready cepat.
Base: kiwibrowser/src.next, branch `kiwi` 7be7edd, branch `chromium` c4ac1ae.
Sumber angka: Chromium docs (100 GB disk, 8 GB RAM min / 16 GB+ direkomendasikan),
GitHub Docs (runner standar 14 GB SSD, job maks 6 jam, cache 10 GB/repo),
Cromite/Kiwi (keduanya pakai build farm / runner sendiri, BUKAN runner standar).

## 0. Verdict singkat — baca ini dulu
- **GitHub Actions runner standar (gratis) TIDAK BISA build Chromium.**
  Disk 14 GB vs butuh ~100 GB. Job maks 6 jam vs build pertama 8–12 jam.
  Cache 10 GB/repo vs ccache Chromium puluhan GB. Tiga-tiganya gagal,
  bukan satu. Probabilitas sukses build penuh di runner standar: <10%.
  Membersihkan tool preinstalled (dotnet/Android SDK/GHC) hanya membebaskan
  ~10–50 GB di dunia nyata — tetap di bawah 100 GB, dan angka 14 GB di
  dokumentasi GitHub adalah angka yang harus dipegang, bukan angka
  "setelah dibersihkan".
- **Satu-satunya jalur gratis yang memenuhi spek: Oracle Cloud Always Free
  Ampere A1 Flex — 4 OCPU ARM, 24 GB RAM, 200 GB block storage, $0 selamanya
  — dipakai sebagai GitHub self-hosted runner.**
  Runner self-hosted: job maks 5 hari (bukan 6 jam), disk/RAM/ccache
  menetap antar run, ninja incremental jalan. Ini arsitektur yang sama
  dengan yang dipakai Cromite (custom github-runner + volume /storage
  persisten + goma) dan Kiwi (build farm privat) — bedanya servernya
  punya kita, gratis.
- **Estimasi jujur APK pertama (baseline, tanpa modul scrape): 2–4 hari
  wall-clock** sejak akun Oracle dapat kapasitas, termasuk setup,
  checkout, dan 1–2 kali gagal lalu retry. Build ninja dinginnya
  sendiri 8–12 jam di 4 OCPU/24 GB. BUKAN menit/jam.
- **Urutan kerja: baseline dulu, modul scrape sesudahnya.** Kalau baseline
  Kiwi saja tidak keluar APK-nya, tidak ada gunanya menulis modul scrape.

## 1. Angka konkret (yang harus dipegang)
| Kebutuhan | Chromium Android (dokumen resmi) | Runner standar GitHub | Oracle A1 Free |
|---|---|---|---|
| Disk bebas | >= 100 GB (checkout+build; git cache ~30 GB) | 14 GB SSD (dokumen) | 200 GB block |
| RAM | 8 GB min, 16 GB+ direkomendasikan (+swap 16–32 GB) | 4 vCPU/16 GB (repo publik), 2 vCPU/8 GB (repo privat) | 4 OCPU / 24 GB |
| CPU | 4 core min, 8 core/16 thread ideal | 4 vCPU (publik) / 2 vCPU (privat) | 4 OCPU ARM |
| Waktu build pertama | 8–10 jam (4c/16 GB, referensi GeekyAnts); ~3 jam hanya untuk target WebView di i5/16 GB tanpa cache | Job maks 6 jam, lalu di-kill | Job self-hosted maks 5 hari |
| Persistensi antar run | — (butuh ccache + out/ menetap) | Tidak ada; cache repo maks 10 GB, dihapus setelah 7 hari tak dipakai | Disk runner menetap |
| Biaya | — | Gratis di repo publik, tapi spek di atas | $0 Always Free |

Catatan repo publik vs privat: label `ubuntu-latest` yang sama memberi
4 vCPU/16 GB di repo PUBLIK dan 2 vCPU/8 GB di repo PRIVAT. Jadi fork
VibeNet HARUS publik kalau mau coba runner standar — dan tetap gagal
di disk/waktu. Jangan jadikan repo privat dengan harapan spek sama.

## 2. Temuan koreksi: versi Chromium TIDAK 105 saja
- Branch `kiwi`: file CHROMIUM_VERSION = 105.0.5195.24, Kiwi 105.0.5195.33.
- Branch `chromium` (c4ac1ae): commit "Update version 107.0.5304.17 to
  132.0.6834.83", dan CHROMIUM_VERSION di branch itu = 132.0.6834.83.
- Rilis terakhir upstream: 2025-04-07 (tag 14310011181). Push terakhir
  2025-06-12.
- Artinya: **ada selisih versi antara overlay `kiwi` (105) dan base
  `chromium` (132)**. Langkah verifikasi pertama di fork adalah:
  `git log kiwi`, `git merge-base kiwi chromium`, dan coba
  `git rebase chromium` di atas checkout `chromium` — apakah overlay
  Kiwi menempel bersih di 132, atau ada konflik / file usang.
  JANGAN asumsi "checkout kiwi lalu build" — branch `kiwi` sendiri
  HANYA overlay (137 MB), bukan tree buildable.
- Kemungkinan hasil: (a) rebase bersih → target jadi Chromium 132;
  (b) konflik → putuskan: pakai base 105 yang cocok dengan overlay
  (checkout tag 105.0.5195.24 dari chromium.googlesource.com) ATAU
  perbaiki konflik ke 132. Keputusan ini baru bisa dibuat setelah
  percobaan rebase, bukan sekarang.

## 3. Jalur yang dievaluasi (dan kenapa ditolak/diterima)
### A. GitHub-hosted standar — DITOLAK untuk build penuh
Alasan: lihat tabel §1. Tiga batas keras (disk, 6 jam, tanpa persistensi).
Boleh dipakai HANYA untuk smoke test ringan (lihat §5, workflow A):
clone overlay, cek rebase, lint — tanpa checkout Chromium, tanpa ninja.

### B. Oracle Always Free A1 + self-hosted runner — DIREKOMENDASIKAN
- Spek: 4 OCPU Ampere ARM, 24 GB RAM, 200 GB block, 10 TB egress/bulan.
- Host ARM64 tidak masalah: target build adalah Android arm64, dan
  toolchain Chromium (clang, depot_tools, Python 3.11) jalan di
  Linux ARM64. Ubuntu 22.04 (Jammy) — versi yang dipakai infra
  build Chromium.
- Risiko nyata (jujur):
  * Kapasitas sering habis ("Out of capacity for shape VM.Standard.A1.Flex").
    Bisa butuh berhari-hari refresh / coba region lain. Ini penunda
    terbesar, di luar kendali kita.
  * Pendaftaran ditolak fraud detection (kartu ditolak, apalagi dari
    VPN / negara tertentu). Oracle MINTA KARTU untuk verifikasi
    (bukan tagihan — Always Free $0 — tapi kartunya harus lolos).
    Johan sebelumnya mentok di langkah kartu di liveterminal.ai
    (28 Nov 2026) — langkah ini kemungkinan butuh dia langsung.
  * Instance idle bisa di-reclaim Oracle (CPU <10–15% selama 7 hari).
    Selama build tidak idle; sesudah build perlu keepalive ringan
    atau terima risiko instance hilang dan harus setup ulang runner.
  * ARM host: beberapa tool pihak ketiga / prebuilt x86 tidak jalan;
    untuk build Chromium Android ini bukan blocker yang diketahui,
    tapi harus dibuktikan di smoke build pertama.
- Alternatif kalau Oracle gagal total: GitHub Larger Runner
  (8 vCPU/32 GB/300 GB) — BERBAYAR per menit, bukan gratis, bahkan
  di repo publik. Hanya dengan persetujuan Johan + dana. Bukan default.

### C. Jalur lain yang dicek — DITOLAK
- Railway free tier: CPU kecil, disk/RAM kecil, bukan untuk build Chromium.
- liveterminal.ai VPS (4c/8 GB/10 GB): disk 10 GB — lebih kecil dari
  runner standar. Tidak mungkin.
- GitHub Codespaces free: disk/menit terbatas, spek di bawah Chromium.
- Google Cloud $300 trial: trial berbayar, butuh kartu, habis 90 hari.
- VM utama (Muse): 4 CPU, RAM 7.7 GB, disk bebas 131 GB — RAM tidak
  cukup, dan build 8–12 jam akan membunuh VM. TIDAK BOLEH build di sini.
- Cromite sebagai base pengganti: Cromite JUGA Chromium fork dan JUGA
  butuh infra yang sama (self-hosted runner + /storage). Mengganti
  base tidak menyelesaikan masalah builder; Kiwi tetap pilihan
  karena extension support + SPEC yang sudah ditulis.

## 4. Arsitektur builder yang direkomendasikan
```
Akun GitHub (fork publik)
  └─ repo vibenet-browser (fork src.next, branch kiwi + chromium)
       ├─ .github/workflows/smoke-check.yml   (hosted, ringan, tanpa build)
       └─ .github/workflows/build-arm64.yml   (self-hosted, build penuh)
Oracle A1 (Ubuntu 22.04, 4 OCPU/24 GB, 200 GB)
  ├─ /home/ubuntu/chromium/        (checkout: src/ + .gclient, ~50-80 GB)
  ├─ /home/ubuntu/.git-cache       (GIT_CACHE_PATH, ~30 GB, shared)
  ├─ /home/ubuntu/ccache           (ccache, cap 30 GB, CCACHE_DIR)
  ├─ /home/ubuntu/actions-runner/  (self-hosted runner, label: vibenet-arm64)
  └─ keystore dev (keystore.jks, BUKAN keystore release Levin — beda)
Alur: push/PR → smoke-check (hosted) → manual dispatch build-arm64
  → runner Oracle: gclient sync → gn gen → ninja → sign dev → upload
  artifact APK ke GitHub Release (draft) → Johan download & tes di POCO.
```
- Satu target dulu: **arm64 saja** (HP Johan). arm/x86/x64 belakangan.
- Satu out dir: `out/android_arm64`, args.gn dari
  `.build/production_build_reference/args.gn` dengan perubahan hemat:
  `symbol_level=0` (bukan 1 — hemat disk/waktu build pertama),
  `blink_symbol_level=0`, `cc_wrapper="ccache"`,
  `enable_nacl=false`, `enable_widevine=false` (hemat waktu;
  widevine bisa dinyalakan lagi kalau dibutuhkan),
  `is_debug=false`, `is_component_build=false`,
  `treat_warnings_as_errors=false`, `disable_android_lint=true`.
  Target ninja: `chrome_public_apk`.
- Signing: keystore DEV baru yang digenerate di runner
  (`keytool -genkey ... -storepass public_password`, pola Kiwi).
  APK dev ini TIDAK BOLEH menimpa Kiwi Play Store (package beda —
  lihat §7, butuh keputusan Johan).
- Ccache: WAJIB. Tanpa ccache, setiap retry = build ulang 8–12 jam.
  Dengan ccache hangat, rebuild setelah patch kecil: 1–3 jam.
- Resume: ninja incremental — job yang ke-kill di tengah (misal
  runner restart) bisa dilanjutkan, bukan dari nol. Ini alasan
  self-hosted menang atas hosted.

## 5. Langkah-demi-langkah (rencana eksekusi)
### Fase 0 — Keputusan Johan (blocker, tidak bisa jalan tanpa ini)
0.1 Akun GitHub fork: **mondardoleo754@gmail.com** (perintah 28 Nov:
    semua akun baru lewat Google ini) ATAU akun riset
    `dennytanoastrid` (jawaa.id, sudah ada, sudah ter-link Railway)?
    Rekomendasi: mondardoleo754, karena ini project publik jangka
    panjang dan repo HARUS publik demi spek runner + transparansi.
    Tapi pembuatan akun + verifikasi harus Johan yang lakukan
    (atau dia beri akses) — kita tidak boleh buat akun atas nama dia
    tanpa dia di depan layar.
0.2 Nama repo + package Android: misal repo `vibenet-browser`,
    package `com.vibenet.browser` (install berdampingan dengan Kiwi
    asli) vs `com.kiwibrowser.browser` (menimpa Kiwi). Rekomendasi:
    package BARU, supaya Kiwi asli Johan tetap bisa dipakai.
0.3 Oracle: Johan daftar Oracle Cloud (kartu verifikasi) ATAU
    beri tahu kalau dia tidak mau — maka project ini BERHENTI di
    smoke test, tidak ada APK. Jujur: tanpa Oracle (atau dana
    untuk larger runner), tidak ada jalur gratis lain yang lolos spek.

### Fase 1 — Fork + verifikasi rebase (hosted, ringan, 1–2 jam kerja)
1.1 Fork `kiwibrowser/src.next` ke akun pilihan (fork mencakup
    SEMUA branch: kiwi, chromium, chromium_132...).
1.2 Clone fork (shallow, branch kiwi) di VM — SUDAH terbukti bisa
    (137 MB). JANGAN clone full Chromium di VM.
1.3 Verifikasi rebase: `git fetch origin chromium`, lalu di branch
    kerja coba `git rebase origin/chromium` / `git merge-tree`.
    Catat konflik. Putuskan target 105 vs 132 (§2).
1.4 Tambahkan ke fork: `builder/` (file di repo ini), workflow
    smoke-check, dan SPEC.md. Push. Smoke-check hijau = fork sehat.

### Fase 2 — Oracle + self-hosted runner (1–7 hari, tergantung kapasitas)
2.1 Daftar Oracle, pilih region dengan kapasitas A1 (coba beberapa
    region), buat instance VM.Standard.A1.Flex 4 OCPU/24 GB,
    boot volume 200 GB, Ubuntu 22.04.
2.2 Setup instance: swap 16 GB, install depot_tools prasyarat
    (git, python3, openjdk-8-jdk-headless, ccache, ninja — lewat
    `build/install-build-deps.sh --no-chromeos-fonts` nanti),
    buat user build, pasang GitHub self-hosted runner
    (label `vibenet-arm64`, token dari repo Settings → Actions →
    Runners — token sekali pakai, Johan yang generate atau kita
    minta dia tempel di chat sekali, lalu hapus dari chat).
2.3 Tes runner: workflow `ping-runner.yml` (nproc, free, df) —
    buktikan 4 CPU / 24 GB / 200 GB dari dalam Actions.

### Fase 3 — Checkout + gn gen (3–8 jam, sekali jalan)
3.1 Di runner: `fetch --nohooks chromium` ATAU clone fork
    branch chromium + `gclient sync --with_branch_heads`
    (butuh .gclient yang benar — file .gclient Kiwi ada di repo
    `kiwibrowser/dependencies`, lihat README src lama).
    Set `GIT_CACHE_PATH` ke disk persisten.
3.2 Checkout base yang diputuskan (105 atau 132), lalu terapkan
    overlay `kiwi` (rebase hasil Fase 1) di atas `src/`.
3.3 `gclient runhooks`, `build/install-build-deps.sh`,
    `gn gen out/android_arm64` dengan args.gn §4. Sukses = file
    .ninja ter-generate, tanpa error.

### Fase 4 — Build baseline (8–12 jam dingin, 1–3 jam hangat)
4.1 `autoninja -C out/android_arm64 chrome_public_apk`
    (autoninja = ninja + -j otomatis sesuai CPU/RAM).
4.2 Kalau gagal: baca log, perbaiki SATU masalah, lanjutkan
    (ninja incremental — jangan `rm -rf out/`).
4.3 Sukses: APK di `out/android_arm64/apks/ChromePublic.apk` →
    sign dev → upload sebagai Release draft → Johan install di POCO,
    tes buka Kiwi baseline (tanpa scrape dulu).

### Fase 5 — Modul scrape native v1 (setelah baseline hijau)
5.1 Baru di sini tulis kode VibeNet native (lihat SPEC.md §5:
    Network observer via CDP Network domain, DOM snapshot,
    session store, scoring port lib.js, export JSON v2 + HAR).
5.2 Patch kecil → build incremental → APK test → Johan tes live
    di shortlink (sfl/move2link) → bandingkan capture native vs
    capture extension v2.11 (track/finalize harus ada body-nya).
5.3 Kalau native terbukti menangkap yang extension tidak bisa,
    baru klaim "scrape anything" untuk kasus itu.

## 6. Risiko + mitigasi
| Risiko | Dampak | Mitigasi |
|---|---|---|
| Oracle kehabisan kapasitas / signup ditolak | Project berhenti sebelum build | Coba region lain + refresh berkala; fallback: larger runner berbayar (butuh gas+dana Johan) |
| Rebase kiwi→chromium 132 konflik besar | Harus turun ke 105 atau perbaiki puluhan file | Putuskan di Fase 1; 105 adalah fallback yang diketahui cocok dengan overlay |
| Build gagal di tengah (OOM/disk) | 8–12 jam hangus | ccache + ninja incremental; swap 16 GB; monitor df/free tiap jam via log; JANGAN rm out/ |
| Job hosted 6 jam / disk 14 GB (kalau nekat) | Gagal pasti | Jangan pakai hosted untuk build penuh — hanya smoke test |
| Instance Oracle di-reclaim saat idle | Runner hilang, setup ulang | Keepalive ringan; semua state penting ada di git + ccache bisa di-rebuild (lama tapi bisa) |
| Chromium 105/132 sudah tua (2022/2025) | Security + site modern bisa bermasalah | Diterima sebagai batas project; ini harga pakai base Kiwi yang di-archive |
| Akun GitHub baru kena limit / verifikasi | Fork tertunda | Johan buat akun sendiri di HP-nya (paling aman), kita hanya fork setelah akun ada |

## 7. Yang masih butuh dari Johan (tiga pertanyaan, jawab sekali)
1. Akun GitHub fork: **mondardoleo754@gmail.com** atau dennytanoastrid?
2. Nama repo + package: `vibenet-browser` / `com.vibenet.browser` (OK?) atau lain?
3. Oracle Cloud: mau daftar sendiri (kartu verifikasi) — ya/tidak?
   Kalau tidak, project berhenti di smoke test, dan itu harus
   dikatakan jujur, bukan dipaksa jalan.

## 8. File di folder ini
- `BUILD_PLAN.md` — file ini.
- `workflows/smoke-check.yml` — draft workflow hosted (ringan, tanpa build).
- `workflows/build-arm64-selfhosted.yml` — draft workflow self-hosted
  (JANGAN di-dispatch sebelum Fase 0–2 selesai; butuh runner
  `vibenet-arm64` yang sudah online).
- Keduanya DRAFT — belum diuji. Workflow self-hosted baru diuji
  setelah runner Oracle online.
