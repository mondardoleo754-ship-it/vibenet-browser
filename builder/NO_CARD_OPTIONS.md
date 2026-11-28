# Build APK VibeNet Browser TANPA Kartu & TANPA PC — Opsi (riset 2026-11-28)

> **Status:** riset saja. Tidak ada build yang dijalankan, tidak ada akun yang didaftarkan,
> tidak ada kartu/kredensial yang dimasukkan.
> **Batasan Johan:** tidak ada PC/laptop, tidak mau/tidak bisa pakai kartu, tidak ada dana.
> Yang ada: akun Google `mondardoleo754@gmail.com`, akun GitHub riset `dennytanoastrid`,
> HP Android POCO, Telegram.
> Target: Chromium 105/132 Android arm64 dari `kiwibrowser/src.next` + modul scrape native.

---

## 0. Koreksi vonis lama — PENTING

Vonis sebelumnya ("GitHub Actions TIDAK BISA build Chromium") **salah sebagian dan harus
direvisi**. Bukti baru, diverifikasi langsung dari file workflow aslinya:

**Helium Browser (`imputnet/helium-linux`, Chromium fork, 1.134 stars, 120 release) build
Chromium penuh DI GitHub Actions runner gratis** — dan caranya sudah terbukti jalan di
produksi, bukan teori:

- Workflow `.github/workflows/build-steps.yml`: **10 job berurutan `build_part_01` …
  `build_part_10`**, masing-masing jalanin ninja sampai **5 jam** (`18000 detik`), lalu
  export state dan lanjut di job berikut. Job yang selesai set `status=completed`,
  job sisanya di-skip, langsung ke `package`.
- State antar-job dilewatkan sebagai **GitHub artifact** `build-cache-<arch>.tar.zst`
  (seluruh direktori `build/`, di-`tar | zstd`, `download_cache` dibuang dulu) —
  `.github/actions/build/action.yml` L66–L132, `.github/scripts/export-cache.sh`.
- Lapisan cache lain: **sccache** via `mozilla-actions/sccache-action` (backend GitHub
  Actions cache), Docker image builder di-cache (`type=gha`) + di-pass sebagai artifact
  `chromium-builder.tar` (retention 1 hari).
- **Runner default-nya `ubuntu-latest`** — `.github/workflows/build.yml` L14:
  `default: "ubuntu-latest"`, dan `runs-on: ${{ inputs.runner }}`. Bukan self-hosted
  secara default. (README memang berterima kasih ke Depot yang mensponsori runner —
  jadi di praktik mereka mungkin kadang pakai runner Depot; tapi workflow-nya
  dirancang dan ber-default untuk runner hosted gratis, termasuk `cleanup.sh`
  yang hanya jalan kalau `runner.environment == 'github-hosted'`.)
- Build lokal Helium: **2–4 jam di hardware modern, ~50 GB disk** (DeepWiki, dari repo
  yang sama). Artinya total waktu kompilasi Chromium desktop ≈ 10 job × ≤5 jam
  worst-case, biasanya selesai jauh sebelum part ke-10.

**Yang BELUM terbukti:** Helium itu Chromium **Linux desktop** (x86_64/arm64), bukan
**Android**. Adaptasi ke Kiwi Android punya 3 risiko nyata (lihat §2). Jadi vonis baru:
*split-build di GH Actions adalah jalur paling realistis tanpa kartu — tapi APK Android
pertamanya belum terbukti sampai dicoba.*

---

## 1. Tabel perbandingan (angka = syarat lolos)

Syarat minimal build Chromium Android: **RAM ≥16 GB (ideal), disk ≥100 GB (resmi;
Helium desktop ~50 GB), waktu job tidak terputus / bisa dilanjutkan, tanpa kartu.**

| Kandidat | CPU | RAM | Disk | Batas waktu | Kartu? | Verifikasi | Gratis sampai | Vonis |
|---|---|---|---|---|---|---|---|---|
| **A. GitHub Actions PUBLIC repo, split-build ala Helium** | 4 vCPU (public) | **16 GB** | ~14 GB free, +cleanup hapus SDK/.NET/JVM (±20–30 GB bebas) | **6 jam/job**, tapi 10 job berurutan × 5 jam | **Tidak** | Akun GitHub saja | **Selamanya** (public repo = runner gratis tanpa batas menit) | ✅ **REKOMENDASI UTAMA** |
| **B. Kamatera trial** | 4 vCPU (pilih sendiri) | **16 GB** (pilih sendiri) | **200 GB NVMe** (pilih sendiri) | **30 hari**, lalu server dihapus | **Tidak** (klaim; email saja) | Email (+mungkin $10 deposit — belum terverifikasi, lihat risiko) | 30 hari / kredit $100 | ✅ **CADANGAN** |
| **C. Oracle Always Free A1** | 4 OCPU ARM | **24 GB** | 200 GB | Selamanya | **YA — kartu wajib** | Kartu + identitas | Selamanya | ❌ Diblokir Johan ("waduh sialan pake kartu") |
| **D. Google Colab gratis** | ~2 vCPU | ~12–13 GB | ~78 GB ephemeral (ada laporan ~100 GB) | 12 jam/session, idle ~90 mnt | Tidak | Akun Google saja | Selama akun hidup | ❌ Disk <100 GB, RAM <16 GB, tanpa persistensi (Drive 15 GB ≪ ccache) |
| **E. Kaggle Notebooks** | 4 CPU | ~29–30 GB | **20 GB saved** (`/kaggle/working`) | 12 jam CPU, 9 jam TPU | Tidak disebut | Akun Kaggle | Mingguan (kuota GPU ~30 jam/mgg; CPU tak terbatas klaim) | ❌ Disk 20 GB = mati di tempat |
| **F. GitHub Codespaces** | 2 core (free) | 4 GB | 15 GB | 12 jam, idle 30 mnt | Tidak | Akun GitHub | 120 core-hours/bulan (= 60 jam @2-core) | ❌ Jauh di bawah spek |
| **G. Gitpod / Ona** | — | 4 GB | 50 GB | — | — | — | 50 jam/bulan (2025); 2026: free tier diduga dihapus, rebrand ke Ona | ❌ Spek kecil + status free tier tidak pasti |
| **H. GitLab CI shared runner gratis** | 2 vCPU | 8 GB | 30 GB | — | **YA ($1 otorisasi)** | Kartu | 400 compute-min/bulan, storage 10 GiB | ❌ Kartu + spek + menit |
| **I. Cirrus CI gratis** | s.d. 8 CPU | s.d. **24 GB** | — (cache 90 hari) | **2 jam/task (hard limit, free)** | Tidak disebut | — | 50 credits/bulan = 10.000 CPU-menit Linux | ⚠️ Spek muat, waktu tidak; repo **publik saja** (private $10/bln/seat). Split-build mungkin, tapi lebih lemah dari A |
| **J. Lightning AI free** | 4 CPU | 16 GB | **50 GB** persistent | **Restart wajib tiap 4 jam** | Tidak (5 kredit signup; +25 dgn kartu) | **No. HP asli wajib** | 5 kredit awal | ❌ Disk 50 GB + restart 4 jam memutus build 8–10 jam (kecuali resume ninja — belum terbukti) |
| **K. Paperspace Gradient Free** | 2–8 vCPU | 4–8 GB | **5 GB** | 6 jam (ada yg bilang 12 jam) | **Konflik sumber** (ada yg bilang kartu wajib) | — | — | ❌ Disk 5 GB |
| **L. VPS gratis kecil (Vyce, Woiden, Openworld, Altare, ASCS, FreeVPS.org)** | 0,5–1 vCPU | 0,5–2 GB | 4–16 GB | Renew harian/mingguan | Umumnya tidak | GitHub 30+ hari / Telegram / Discord | Selama renew | ❌ Spek 10–30× di bawah kebutuhan |
| **M. Cronet prebuilt AAR + System WebView (tanpa build Chromium)** | — (build Gradle biasa) | — | — | Hitungan menit di GH runner gratis | Tidak | — | Selamanya | ⚠️ **APK jadi dalam hitungan hari, TAPI bukan scrape-anything** (lihat §4) |
| **N. Patch APK Kiwi rilis (apktool + inject proxy)** | — | — | — | — | Tidak | — | — | ⚠️ Belum dievaluasi serius; risiko signature/native/CF (lihat §4) |

Angka GitHub Actions (verifikasi 2026-11-28, docs GitHub + ringkasan 12 Nov 2026):
- **Public repo: runner standar GRATIS, tanpa batas menit.** Private repo Free: $12/bulan
  (≈2.000 menit Linux) + artifact storage 500 MB + cache 10 GB/repo — **build-cache
  artifact Chromium (puluhan GB) tidak muat di private Free** dan menitnya habis
  (10 part × 5 jam = 3.000 menit > 2.000). **Jadi jalur A praktisnya WAJIB repo PUBLIC.**
  Ini jawaban atas pertanyaan Johan "kalo private bisa ga?": bisa secara teknis,
  tapi menit + storage-nya membunuh; public adalah jalannya.
- Runner public: **4 vCPU / 16 GB**; private: 2 vCPU / 8 GB. Job max **6 jam**.
- Storage overage (kalau kena): $0,25/GB-bulan artifact, $0,07/GB-bulan cache di atas 10 GB.

---

## 2. REKOMENDASI UTAMA — A. Split-build GitHub Actions (pola Helium), repo PUBLIC

**Kenapa ini #1:** satu-satunya jalur yang (a) tanpa kartu, (b) tanpa PC, (c) tanpa batas
waktu kalender (tidak ada trial 30 hari), (d) polanya **sudah terbukti membangun Chromium
penuh di runner gratis yang sama** — bukan teori. Akun GitHub riset sudah ada.

**Yang harus diadaptasi dari Helium (Linux desktop) ke Kiwi Android — ini pekerjaan
utamanya, dan belum ada yang membuktikan:**

1. **Disk adalah risiko #1.** `cleanup.sh` Helium membebaskan ruang dengan menghapus
   `/usr/local/lib/android` — alias **Android SDK**. Build Android justru BUTUH SDK +
   NDK (±10–20 GB). Jadi cleanup harus ditulis ulang: hapus .NET/JVM/Swift/GHcup/
   Cloud SDK, **tapi instal (atau pertahankan) Android SDK+NDK minimal** (cmdline-tools +
   platform android-34/35 + NDK r27). Chromium Android `out/` arm64 bisa 30–60 GB.
   Mitigasi: satu ABI saja (arm64-v8a), `is_debug=false`, `symbol_level=0`,
   `enable_nacl=false`, target minimal (`chrome_public_apk` saja, bukan semua target).
2. **Artifact build-cache bisa puluhan GB.** Helium mem-pass seluruh `build/` sebagai
   artifact antar-job. Di repo public storage gratis, tapi upload/download artifact
   sebesar itu per part lambat (bisa 30–60 menit per transfer) dan rawan gagal di tengah.
   Mitigasi: `zstd -3` (seperti Helium), buang `download_cache`, dan kalau perlu
   pecah cache jadi 2 artifact (source tree vs `out/`).
3. **RAM 16 GB pas-pasan untuk linking Chromium Android** — linking `libchrome.so`
   bisa makan >16 GB dan OOM-kill. Mitigasi: `use_thin_lto=false`, kurangi paralelisme
   ninja (`-j` kecil di tahap link), atau `enable_incremental_jumbo` / bagi target.
4. **Repo harus PUBLIC.** Konsekuensi: kode overlay Kiwi sudah public (BSD), tapi
   **modul scrape native VibeNet ikut public** kalau ditaruh di repo yang sama.
   Kalau Johan mau modulnya tetap tertutup, pisahkan: repo public untuk build
   (overlay + patch generik) — tapi itu menambah kompleksitas. **Keputusan ini di
   tangan Johan; jangan diputuskan sendiri.**

**Estimasi jujur APK pertama (jalur A):**
- Adaptasi workflow Helium → Kiwi Android: **2–4 hari kerja** (tulis workflow,
  GN args Android, cleanup baru, keystore debug).
- Satu percobaan build penuh: **10 part × s.d. 5 jam = s.d. 50 jam wall-clock**
  (berurutan; part yang selesai lebih cepat mempersingkat), **tapi** iterasi gagal di
  part awal (GN error, SDK hilang, OOM) adalah hal biasa — realistis **2–4 kali
  percobaan** sebelum APK pertama keluar.
- **Total realistis: 1–2 minggu sampai APK pertama** (bukan 2–4 hari), dengan catatan
  tanpa gangguan lain. Setelah cache sccache + build-cache terbentuk, rebuild
  berikutnya (ubah modul saja) jauh lebih cepat: **hitungan jam, 1–3 part**.

**Langkah konkret pertama (bisa dicoba tanpa kartu/PC, dari HP pun lewat web GitHub):**
1. Buat repo **PUBLIC** baru (mis. `vibenet-browser-build`) di akun GitHub riset.
2. Salin pola Helium: `.github/workflows/build-steps.yml` + `.github/actions/build/`
   + `scripts/{cleanup,import-cache,export-cache}.sh` — ganti `prep` (fetch Kiwi
   overlay + Chromium 105/132, `gclient sync` minimal), ganti `cleanup.sh`
   (pertahankan/instal Android SDK+NDK), ganti `build.sh` (GN args Android arm64).
3. Jalankan `workflow_dispatch` dengan 1 part dulu untuk menguji `prep` + `gn gen`
   saja (tanpa ninja penuh) — gagal murah di sini, bukan di jam ke-40.
4. Kalau `prep` lolos, jalankan rantai part penuh dan pantau artifact cache per part.

**Risiko yang bisa membunuh jalur A:** disk `out/` melebihi ruang runner walau sudah
cleanup (paling mungkin); artifact cache > batas praktis GitHub sehingga upload gagal
berulang; OOM saat link; GitHub mengubah limit free tier. Tidak ada yang "pasti bisa"
sampai part 1–2 lolos.

---

## 3. CADANGAN — B. Kamatera trial $100 / 30 hari (tanpa kartu, klaim)

**Kenapa ini cadangan, bukan utama:** satu-satunya VPS yang speknya **benar-benar muat**
Chromium tanpa kartu — tapi jendelanya cuma 30 hari, dan klaim "tanpa kartu"-nya
**belum terverifikasi sampai ke layar signup** (tidak ada akun yang didaftarkan dalam
riset ini, sesuai batasan tugas).

- Konfigurasi yang muat: **4 vCPU / 16 GB RAM / 200 GB NVMe ≈ $80/bulan** (di bawah
  cap $100); alternatif hemat 4 vCPU / 8 GB / 200 GB ≈ $69/bulan — tapi 8 GB RAM
  berisiko OOM saat link (lihat §2 poin 3).
- Perhatian: **$100 itu cap tarif bulanan, bukan uang tunai** — konfigurasi di atas
  $100 menagih selisihnya. Satu review menyebut deposit refundable $10 (konflik
  dengan klaim "tanpa kartu" — **belum terverifikasi**). Server **dihapus setelah
  hari ke-30 + grace period**; VM yang di-stop tetap ditagih.
- **Rencana kalau pakai jalur ini:** hari 1 setup (depot_tools, sync Chromium,
  GN), hari 2–4 build pertama (8–10 jam sekali jalan, bisa ditinggal), sisa waktu
  untuk rebuild + **ekspor APK + ccache + keystore KELUAR sebelum hari ke-30**
  (ke GitHub release / Drive / tempat lain). Setelah hari ke-30, tidak ada mesin lagi
  — rebuild berikutnya balik ke jalur A.

**Estimasi jujur APK pertama (jalur B): 3–5 hari** sejak server aktif (1 hari setup +
1 hari build + cadangan gagal/ulang). **Jauh lebih cepat dari jalur A, tapi mesinnya
mati dalam 30 hari.**

**Langkah konkret pertama:**
1. Buka kamatera.com dari browser HP, pilih trial $100, isi email saja (jangan isi
   kartu apa pun — kalau di langkah mana pun diminta kartu/deposit, **berhenti dan
   lapor**; itu membatalkan premis jalur ini).
2. Kalau lolos tanpa kartu: buat 1 server 4 vCPU / 16 GB / 200 GB NVMe (Ubuntu 22.04/24.04),
   lalu setup depot_tools + sync + build seperti BUILD_PLAN.md.

**Risiko yang bisa membunuh jalur B:** diminta kartu/deposit saat signup (kemungkinan
nyata, belum terverifikasi); kapasitas/stok habis; verifikasi identitas gagal;
lupa ekspor sebelum hari ke-30 → semua hilang.

---

## 4. Jalur TANPA build Chromium penuh — apa yang hilang

### M. Cronet prebuilt AAR + System WebView (jalur Levin Bypass — TERBUKTI)
- **Cara:** aplikasi Android biasa (Gradle) + Cronet embedded AAR dari Maven Central
  (±8 MB/ABI) atau AAR dari `storage.googleapis.com/chromium-cronet/android/<v>/Release/cronet/`
  + WebView sistem. Build APK **hitungan menit di GitHub runner gratis** — sudah
  terbukti berkali-kali di Levin Bypass (APK 5–7 MB, build Gradle in-process).
- **Yang HILANG dibanding full Kiwi fork — ini penentu:**
  - `WebView.shouldInterceptRequest` **TIDAK mengekspos request body** (Android Issue
    #119844519, bertahun-tahun tidak diperbaiki) — **POST/PUT tidak bisa di-proxy
    secara native**. Sama seperti keterbatasan ekstensi VibeNet v2.12 (PUT
    `views/track` + POST `views/finalize` move2link hanya kelihatan sebagai WEBREQ
    tanpa body).
  - Tidak ada intersepsi WebSocket, tidak ada request service worker, tidak ada
    visibilitas redirect subresource.
  - Yang BISA: hook fetch/XHR lewat JS injection + `JavascriptInterface` — **kelas
    keterbatasan yang sama dengan ekstensi**, bukan "scrape anything".
  - **Vonis: jalur M BUKAN pengganti Kiwi fork untuk tujuan "scrape anything".**
    Cocok hanya sebagai **prototipe / APK demo cepat** (UI + panel + export) sambil
    jalur A/B berjalan, atau sebagai fallback kalau Johan menerima batasan itu.
- **Langkah pertama:** repo Gradle baru, tambah `cronet-embedded`, WebView + JS bridge
  + panel VibeNet (port `lib.js` scoring), build di GH Actions gratis → APK dalam
  **1–3 hari**.

### N. Patch APK Kiwi rilis (apktool decode + inject proxy/VPN lokal)
- **Cara:** download APK Kiwi terakhir dari GitHub releases `kiwibrowser/src.next`,
  `apktool d`, suntik smali/DEX (local proxy/VPNService, atau Frida-gadget), rebuild,
  sign ulang dengan keystore sendiri.
- **Realistis? Sebagian — tapi rapuh:** package name + signature berubah (tidak bisa
  update timpa Kiwi asli; Play Protect curiga); kode native Chromium tidak bisa
  di-patch lewat smali (hook network layer butuh native patch — praktis mustahil
  tanpa source); Cloudflare/anti-tamper bisa mendeteksi; setiap rilis Kiwi baru
  harus di-patch ulang manual. **Bukan fondasi produk; paling banter eksperimen
  sekali jalan.** Tidak direkomendasikan sebagai jalur utama. Belum dievaluasi
  mendalam karena jalur A/B lebih menjanjikan.

### Browser open-source lain yang build-nya SUDAH jalan di GitHub Actions gratis
- **Titanium Browser (`jqssun/android-titanium-browser`, 3.311 stars, GPL-2.0,
  Chromium + patch Vanadium, dukung ekstensi):** README mengklaim semua release
  dibangun via GitHub Actions — **TAPI workflow aslinya
  (`.github/workflows/build.yml`) ber-default `runs-on: self-hosted`**
  (`default: 'self-hosted'`, `ubuntu-latest` hanya komentar). **Jadi Titanium TIDAK
  membuktikan build hosted gratis.** Jangan jadikan bukti.
- **Helium Linux (`imputnet/helium-linux`): BUKTI NYATA** — workflow di atas,
  default `ubuntu-latest`, split 10 part. Ini satu-satunya bukti kuat yang ditemukan.
  (Desktop Linux, bukan Android — adaptasi tetap diperlukan.)
- Thorium / Cromite: tidak ditemukan bukti build di runner hosted gratis — Cromite
  pakai infra sendiri + goma (±3 jam 56 mnt di mesin sendiri).

---

## 5. Yang sudah dicoret (dan kenapa)

| Kandidat | Alasan coret |
|---|---|
| Oracle Always Free | Kartu wajib — Johan sudah menolak 2× (Oracle + liveterminal.ai). Mesinnya terbaik (4 OCPU/24 GB/200 GB, selamanya) — **tetap opsi #1 kalau suatu hari kartu tersedia**, tapi bukan sekarang. |
| Colab / Kaggle / Codespaces / Gitpod / Lightning / Paperspace | Disk dan/atau RAM dan/atau batas session tidak muat; tidak ada persistensi cache yang cukup besar. |
| GitLab CI | Kartu wajib ($1 otorisasi) + 400 menit/bulan + runner 2 vCPU/8 GB/30 GB. |
| VPS gratis kecil (Vyce, Woiden, Altare, dll.) | 0,5–2 GB RAM — 10–30× di bawah kebutuhan. |
| AlaVPS (klaim 2 vCPU/8 GB/128 GB gratis, tanpa kartu) | **Tidak terverifikasi, mencurigakan** — jangan dipakai tanpa bukti. |

---

## 6. Keputusan yang butuh Johan (jangan ditebak)

1. **Repo PUBLIC atau tidak?** Jalur A praktisnya butuh public (menit + storage private
   Free tidak muat). Konsekuensi: modul scrape native ikut public kalau satu repo.
   Alternatif: repo public hanya untuk build, modul di repo terpisah — tambah rumit.
2. **Jalur B (Kamatera):** boleh dicoba daftar trial-nya? (Hanya email; kalau diminta
   kartu/deposit → berhenti, lapor.) Ini satu-satunya cara dapat APK tercepat (3–5 hari).
3. **Jalur M (Cronet/WebView) sebagai APK demo sementara?** Jujur: bukan scrape-anything,
   tapi APK bisa di tangan dalam 1–3 hari sambil jalur A berjalan.

---

## 7. Sumber ( diverifikasi 2026-11-28 )

- Helium workflow (dibaca langsung dari repo):
  `github.com/imputnet/helium-linux` — `.github/workflows/build.yml` (default runner
  `ubuntu-latest`), `.github/workflows/build-steps.yml` (10 part × 5 jam),
  `.github/actions/build/action.yml` (artifact `build-cache-<arch>.tar.zst` + sccache),
  `.github/scripts/{cleanup,export-cache,import-cache}.sh`, README (build lokal 2–4 jam, ~50 GB).
- Titanium workflow (dibaca langsung): `github.com/jqssun/android-titanium-browser` —
  `.github/workflows/build.yml` default `self-hosted`.
- GitHub Actions billing (docs GitHub + ringkasan 12 Nov 2026): public repo = runner
  standar gratis tanpa batas menit; Free private = $12/bln (≈2.000 menit Linux) +
  500 MB artifact + 10 GB cache/repo; overage $0,25/GB-bln (artifact), $0,07 (cache).
- Kamatera trial: $100/30 hari, email saja, tanpa kartu (beberapa review 2026, satu
  sumber terverifikasi Mar 2026); 4 vCPU/16 GB/200 GB NVMe ≈ $80/bln; peringatan
  deposit $10 dari satu review — **belum terverifikasi**.
- Colab/Kaggle/Codespaces/Gitpod/GitLab/Cirrus/Lightning/Paperspace/VPS kecil:
  angka dari hasil pencarian web 2026-11-28 (bukan verifikasi live akun).
- Chromium Android resmi: ≥8 GB RAM (16 GB+ disarankan), ≥100 GB disk, build pertama
  8–10 jam (4 core/16 GB).
