# VibeNet Browser — SPLIT-BUILD PLAN (GitHub Actions gratis, repo PUBLIC)
Status: SIAP DIPAKAI begitu Johan gas repo public. Belum ada build yang
dijalankan, belum ada repo yang dibuat/dipush. Semua angka waktu/ukuran
di bawah ini adalah ESTIMASI — yang terverifikasi ditandai, sisanya TODO.
Ditulis: 2026-11-28. Pola: Helium Browser (`imputnet/helium-linux`).

## 0. Ringkas — kenapa jalur ini, dan apa harganya

Vonis lama di `BUILD_PLAN.md` ("GitHub Actions TIDAK BISA build Chromium")
**direvisi**: Helium TERBUKTI membangun Chromium penuh di runner gratis
dengan cara memecah build jadi 10 job berurutan (tiap job ninja ≤5 jam),
state dilempar antar job sebagai artifact `build-cache-<arch>.tar.zst`.
File workflow Helium yang diverifikasi ada di `builder/reference/helium/`
(dengan sha256 + nomor baris kunci).

Harga yang harus dibayar untuk jalur gratis ini:

1. **Repo HARUS PUBLIC.** Runner standar gratis tanpa batas menit HANYA
   untuk repo publik (4 vCPU / 16 GB). Repo private Free: ~2.000 menit/
   bulan + artifact 500 MB — rantai 10 part × ~5 jam = ~3.000 menit,
   artifact build-cache puluhan GB: mati di menit + storage.
   **Konsekuensi: kode VibeNet (termasuk modul scrape native, kalau
   satu repo) ikut PUBLIC.** Kalau Johan mau modul scrape tetap
   tertutup, modul itu harus hidup di repo terpisah (private) dan
   ditempel saat build — itu pekerjaan tambahan yang BELUM dirancang.
   Keputusan ini milik Johan, jangan ditebak.
2. **APK pertama: estimasi jujur 1–2 minggu** (2–4 hari adaptasi +
   2–4 kali percobaan build; satu percobaan penuh bisa ~50 jam
   wall-clock: prep 3–4 jam + 10 part × ~5 jam, sebagian part selesai
   lebih cepat). Rebuild berikutnya (ninja incremental + cache hangat):
   hitungan jam.
3. **Baseline dulu, modul scrape sesudahnya.** Build pertama ini TIDAK
   berisi modul scrape native (itu di `fork/components/vibenet/`,
   dikerjakan subagent lain). Kalau baseline Kiwi saja tidak keluar
   APK-nya, modul scrape tidak ada gunanya.

## 1. Keputusan versi — 105 (bukan 132)

- Overlay Kiwi (branch `kiwi`, commit `7be7edd…`) menyatakan
  `CHROMIUM_VERSION = 105.0.5195.24`. Branch `chromium` di fork
  adalah base 132.0.6834.83 — overlay 105 di atas base 132 adalah
  mismatch yang belum teruji.
- **Keputusan: baseline di Chromium 105, tag `105.0.5195.24`.**
  Alasan: overlay ditulis untuk 105; ini yang paling mungkin build.
- `prep.sh` menerapkan overlay dengan `cp -a` (overlay menang),
  BUKAN git rebase — karena branch `kiwi` hanya berisi file overlay,
  bukan tree Chromium utuh. Konsekuensi jujur: kalau ada API Chromium
  yang berubah antara revisi 105 yang dipakai Kiwi dulu dan tag
  105.0.5195.24, kegagalannya muncul sebagai ERROR BUILD, bukan
  konflik merge. Itu risiko yang diterima untuk baseline.
- `prep.sh` mencatat `merge-base kiwi vs chromium` di log sebagai
  diagnosis. Kalau baseline 105 gagal total dan log menunjukkan base
  yang benar adalah commit lain, barulah putuskan ulang (turun ke
  commit merge-base, atau naik ke 132 dengan perbaikan konflik).
- **Target 132 TIDAK dikerjakan di rencana ini.**

## 2. Arsitektur rantai build

```
Repo PUBLIC mondardoleo754/vibenet-browser (branch kiwi + chromium)
  .github/workflows/build.yml          <- entry, workflow_dispatch
  .github/workflows/build-split.yml   <- reusable: prep + 10 part + package
  .github/actions/vibenet-build/       <- composite action (1 part)
  .github/scripts/*.sh                 <- prep/build/cleanup/export/import/args
  chromium/  (DIBUAT di runner, BUKAN di-commit ke repo)
    src/            <- Chromium 105 + overlay Kiwi + out/android_arm64
    keystore.jks    <- keystore DEV (digenerate prep.sh)
```

Satu workflow run:

| Job | Isi | Batas |
|---|---|---|
| `prep` | cleanup disk → clone depot_tools → `fetch --no-history chromium` → checkout tag 105 → `gclient sync` → overlay Kiwi → `install-build-deps` → `gclient runhooks` (SDK/NDK/JDK via CIPD) → keystore dev → `gn gen` → export `build-cache-arm64` | 350 mnt |
| `build_part_01..09` | download cache → import → sccache → ninja ≤4j50m → export cache (overwrite) → status `running`/`completed` | 350 mnt/job |
| `build_part_10` | sama, `final: true` — habis waktu di sini = GAGAL | 350 mnt |
| `package` | download cache → import → ambil `ChromePublic.apk` → upload artifact `vibenet-browser-apk` (30 hari) | 120 mnt |

Mekanisme resume (pola Helium, diverifikasi dari
`reference/helium/scripts/build.sh` L46-84):
`timeout -k 5m -s INT 17400s autoninja … chrome_public_apk`.
`rc==124` (timeout) + bukan final → `status=running` di
`$GITHUB_OUTPUT`, exit 0 → part berikut lanjut. `rc==0` + APK ada →
`status=completed` → part sisanya di-skip (`if: … == 'running'`).
Job gagal (error compile, OOM, disk penuh) → rantai berhenti.

Resume manual: **Re-run failed jobs** di tab Actions. Job part yang
di-re-run men-download artifact `build-cache-arm64` versi TERBARU
(state setelah part terakhir yang sukses) — jadi lanjut dari situ,
bukan dari nol. Catatan: artifact ini di-overwrite tiap part
(`overwrite: true`, retention 14 hari); kalau sudah >14 hari sejak
part terakhir, cache kedaluwarsa → harus run baru dari `prep`.

`concurrency: group vibenet-build, cancel-in-progress: false` di
`build.yml` mencegah dua run berebut artifact yang sama namanya.

## 3. Langkah demi langkah — dari repo kosong sampai APK pertama

### Fase 0 — Repo public (butuh Johan / akun mondardoleo754)
0.1 Buat akun GitHub (kalau belum ada) lewat Google
    `mondardoleo754@gmail.com` — Johan yang buat di HP-nya
    (kita tidak boleh buat akun atas nama dia tanpa dia di depan layar).
0.2 Buat repo **PUBLIC** `vibenet-browser` (kosong, tanpa README
    bawaan — isi repo datang dari fork lokal).
0.3 Push isi fork lokal (`~/workspace/vibenet-browser/fork/`) ke repo:
    branch `kiwi` (overlay + SPEC + builder + modul scrape) dan
    branch `chromium` (base). **JANGAN push** file kredensial/keystore
    (tidak ada di fork — pastikan lagi sebelum push).
0.4 Salin `.github/` dari `builder/workflows-split/.github/` ke root
    repo (lihat `builder/workflows-split/README.md`), commit + push.
    Workflow TIDAK jalan otomatis — hanya `workflow_dispatch`.

### Fase 1 — Smoke check dulu (gratis, hitungan menit)
1.1 Jalankan workflow `VibeNet Smoke Check` yang sudah ada
    (`builder/workflows/smoke-check.yml`) — pastikan branch + rebase
    kering sehat. (Sudah ditulis sebelum rencana ini; salin ke repo
    bersama file split-build.)
1.2 Catat dari log smoke: `CHROMIUM_VERSION` di kedua branch +
    merge-base. Bandingkan dengan §1 di atas.

### Fase 2 — Trigger build pertama
2.1 Tab Actions → `Build VibeNet Browser (Android arm64)` →
    Run workflow → runner `ubuntu-latest`, `do-release: false` dulu.
2.2 Pantau job `prep` — yang dicek di log (lihat §4).
2.3 Setelah `prep` hijau, part 01..10 jalan berurutan otomatis.
    JANGAN cancel di tengah kecuali ada error jelas — cancel
    membuang cache part terakhir (tidak: cache sudah ter-upload
    tiap part; cancel hanya menghentikan rantai — resume via
    re-run failed jobs, lihat §2).

### Fase 3 — Ambil APK
3.1 Job `package` hijau → artifact `vibenet-browser-apk` →
    download `VibeNetBrowser-arm64.apk` + `BUILD_INFO.txt`
    (berisi sha256 + run id).
3.2 Install di HP Johan (POCO), tes buka + browsing biasa.
    Ini BASELINE Kiwi — belum ada panel/fitur VibeNet.
3.3 Kalau mau rilis GitHub: run ulang dengan `do-release: true`
    (membuat release `vibenet-0.1.0-baseline-<tanggal>-run<N>`).
    **TODO: belum terverifikasi** — `gh release create` di job
    release memakai `GITHUB_TOKEN` bawaan; pastikan permission
    `contents: write` cukup (sudah diset di build.yml).

## 4. Cara monitor tiap part (yang dicek di log)

Di SETIAP job, script sudah mencetak:
- `df -h` sebelum/sesudah cleanup, sebelum/sesudah export/import
  (disk adalah risiko #1 — lihat §5).
- `du -sh chromium` dan ukuran `build-cache-arm64.tar.zst`
  (catat angka nyatanya — ini data untuk mengoreksi estimasi).
- Di `prep`: `CHROMIUM_VERSION`, merge-base, ukuran `src/`,
  keberhasilan `gn gen` (`build.ninja` ada).
- Di part build: `timeout` ninja, `rc`, dan status
  (`running`/`completed`).
- Di `package`: `ls -lh` APK + sha256 di `BUILD_INFO.txt`.

Tanda sehat: `prep` selesai <350 menit; tiap part menyelesaikan
sejumlah target ninja lalu `status=running` (normal!) sampai satu
part mencapai `status=completed`; `package` menemukan APK.
`status=running` BUKAN error — itu artinya "belum selesai, lanjut".

## 5. Risiko Android spesifik + mitigasi (jujur)

| # | Risiko | Dampak | Mitigasi / status |
|---|---|---|---|
| 1 | **Ukuran artifact build-cache** (TODO, belum terverifikasi). Estimasi tar.zst 15–40 GB; src+out+tar sekaligus di disk runner bisa >kapasitas. | Part gagal di export/upload; atau disk penuh di tengah ninja. | Cleanup agresif (§6); log `df`/`du` tiap step; kalau gagal, pecah artifact jadi dua (`chromium-src` sekali di prep + `build-out` per part) atau buang `out/*/obj` dan andalkan sccache. Rencana cadangan ini BELUM ditulis — ditulis setelah angka nyata dari run pertama. |
| 2 | **OOM saat linking `libchrome.so`** di 16 GB RAM. | Ninja mati di akhir build (setelah jam-an compile). | `symbol_level=0` (sudah di args.gn); kalau masih OOM, tambah swap di runner (`fallocate` + `mkswap`, TODO — belum ditulis di script karena swap di runner hosted belum terverifikasi) atau turunkan paralelisme ninja (`-j2`, via `autoninja` env `NINJA_JOBS`? TODO verifikasi). |
| 3 | **`cleanup.sh` Helium menghapus `/usr/local/lib/android`** — untuk Android justru SDK itu dibutuhkan. | SDK hilang → runhooks harus download ulang (lambat) atau build gagal. | Cleanup adaptasi (`cleanup-android.sh`) TETAP menghapusnya seperti Helium, karena SDK Chromium datang dari CIPD via runhooks ke `src/third_party/android_sdk`, bukan dari SDK preinstalled. Fallback (belum terverifikasi): jangan hapus + set gn arg `android_sdk_root`. |
| 4 | **`/usr/lib/jvm` dihapus Helium** — build Android butuh JDK. | Java compile gagal. | Cleanup adaptasi MEMPERTAHANKAN `/usr/lib/jvm` (beda dari Helium, sengaja + dikomentari di script). |
| 5 | **Waktu `fetch` + `gclient sync` Chromium 105** (TODO). Checkout + deps ~30 GB; di runner 4 vCPU bisa 1–3 jam; total `prep` bisa mepet 350 menit. | `prep` timeout → ulang dari nol (tidak ada cache parsial). | `fetch --no-history` (hemat); kalau `prep` timeout, pecah `prep` jadi dua job (fetch+sync, lalu overlay+gn) — belum ditulis, diputuskan dari log run pertama. |
| 6 | **sccache GHA backend max 10 GB/repo.** Cache objek Chromium jauh lebih besar → hit-rate rendah, sccache lebih banyak jadi formalitas. | Build lebih lambat dari harapan; BUKAN gagal. | Persistensi utama tetap artifact build-cache (out/ utuh). sccache dipertahankan karena pola Helium + gratis. |
| 7 | **Artifact storage repo public berbayar atau tidak** (TODO). Klaim umum: storage gratis untuk repo public; tapi harus dicek di Settings → Billing setelah run pertama. | Kalau ternyata ditagih $0.25/GB-bulan, cache 30 GB × retensi 14 hari = biaya kecil tapi nyata. | Retention build-cache 14 hari, APK 30 hari; cek billing setelah part pertama; kalau ditagih, turunkan retention ke 1–2 hari. |
| 8 | **Overlay `cp -a` tidak bisa menyatakan penghapusan file.** Kalau overlay Kiwi seharusnya menghapus file Chromium, file itu tetap ada. | Error build yang membingungkan. | Kalau build gagal di file yang "seharusnya tidak ada", bandingkan daftar file overlay vs tree Chromium 105; perbaiki manual di fork. |
| 9 | **CIPD deps Chromium 105 sudah tua / tidak tersedia.** | `gclient sync`/`runhooks` gagal download SDK/NDK. | Fallback: mirror `kiwibrowser/dependencies` (`.gclient` + `.gclient_entries` CIPD, repo publik, diverifikasi ada 2026-11-28) — cara pakainya di README repo itu; integrasi ke `prep.sh` BELUM ditulis. |
| 10 | **Signing.** `chrome_public_apk` butuh keystore; Kiwi memakai `keystore.jks` + `android_keystore_*` di args.gn. | APK tidak ter-sign → tidak bisa install. | `prep.sh` generate keystore DEV (`public_password`) di `chromium/keystore.jks`. **TODO: belum terverifikasi** apakah target `chrome_public_apk` di 105 memakai keystore ini atau keystore debug bawaan build. Kalau APK keluar unsigned, perbaiki di sini dulu. |

## 6. Disk — angka yang dipegang (dan yang belum)

- Dokumentasi GitHub: runner standar ~14 GB SSD bebas; job max 6 jam.
- Cleanup (Helium + tambahan hostedtoolcache/dll): estimasi +20–30 GB
  (angka dari riset sebelumnya, BELUM terverifikasi untuk Android —
  `df -h` di log run pertama adalah ground truth).
- Kebutuhan Chromium Android: checkout src ~25–35 GB + out/
  (symbol_level=0) estimasi 15–30 GB + tar cache 15–40 GB.
  **Jumlah ini kemungkinan MELEBIHI disk runner** — risiko #1 di §5
  adalah alasan utama run pertama bisa gagal, dan itu normal:
  run pertama TUGASNYA mengukur angka nyata, bukan langsung dapat APK.
- Yang TIDAK dilakukan: build di VM ini (RAM 7.7 GB — dilarang),
  build di runner private (spek 2 vCPU/8 GB, menit terbatas).

## 7. File di folder ini

- `BUILD_SPLIT_PLAN.md` — file ini.
- `README.md` — cara memasang `.github/` ke repo.
- `.github/workflows/build.yml` — entry (dispatch manual + release opsional).
- `.github/workflows/build-split.yml` — reusable: prep + 10 part + package.
- `.github/actions/vibenet-build/action.yml` — composite action 1 part.
- `.github/scripts/prep.sh` — fetch Chromium 105 + overlay + gn gen.
- `.github/scripts/write-args-gn.sh` — args.gn baseline (dari args.gn
  produksi Kiwi, dengan penyimpangan yang didokumentasikan di file itu).
- `.github/scripts/build.sh` — ninja 4j50m + status running/completed.
- `.github/scripts/cleanup-android.sh` — cleanup adaptasi Android.
- `.github/scripts/export-cache.sh` / `import-cache.sh` — artifact cache.

## 8. Verifikasi yang sudah dilakukan (2026-11-28)

- `python3 -c yaml.safe_load` pada ketiga file YAML: **lolos**
  (build.yml: jobs build+release; build-split.yml: 13 jobs
  prep + part_01..10 + package; action.yml: inputs/outputs terbaca).
- `bash -n` pada keenam script `.sh`: **lolos semua**.
- `actionlint` **TIDAK tersedia** di VM ini — validasi semantik
  workflow GitHub (mis. `if:` pada job, `uses: ./.github/...` dari
  reusable workflow, `concurrency` di caller) BELUM terverifikasi.
  Validasi nyata = run pertama di repo (workflow yang salah akan
  gagal cepat di parse, tanpa biaya build).
- **TIDAK ADA build yang dijalankan, repo yang dibuat, atau apa pun
  yang dipush.** Semua file di sini adalah rencana + draft.
