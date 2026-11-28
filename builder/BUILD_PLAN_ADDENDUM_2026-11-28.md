# Builder — ADDENDUM 2026-11-28 (revisi vonis GitHub)
# File ini melengkapi builder/BUILD_PLAN.md (bukan menggantikannya).
# BUILD_PLAN.md masih benar soal angka (disk/RAM/waktu Chromium),
# tapi KESIMPULAN jalurnya direvisi pada 21:43-21:45.

## Yang berubah

- Vonis lama: runner gratis GitHub TIDAK BISA build Chromium sama
  sekali; satu-satunya jalur gratis adalah Oracle A1 self-hosted.
- Vonis baru: Helium Browser (fork Chromium) TERBUKTI build Chromium
  penuh di GitHub Actions gratis lewat SPLIT-BUILD: build dipecah
  jadi ~10 job x 5 jam + artifact build-cache antar job.
- Konsekuensi:
  1. Jalur utama sekarang = split-build di repo GitHub PUBLIK.
  2. Estimasi APK pertama direvisi: 1-2 minggu (bukan 2-4 hari).
  3. Repo HARUS publik — di repo privat, kuota free (2.000
     menit/bulan + 500 MB storage) mati di tengah split-build.
  4. Oracle A1 turun jadi FALLBACK (bukan jalur utama) — dan
     tetap butuh kartu verifikasi, yang Johan keberatan
     ("waduh sialan pake kartu", 28 Nov 21:38).

## Yang belum terverifikasi (jujur)

- Detail split-build Helium (pembagian target ninja per job,
  ukuran artifact cache, cara resume job yang gagal) BELUM
  dibaca/ditiru di fork ini. Workflow di builder/workflows/
  masih draft lama (smoke-check + self-hosted Oracle).
- TODO sebelum build pertama: baca workflow Helium, tiru pola
  split + cache-nya ke .github/workflows/build-split.yml di
  fork ini, lalu uji dengan SATU job dulu (bukan langsung 10 job).
- Buatsimpel.id DO (bukan jalur utama): 2vCPU/4GB TIDAK bisa;
  4vCPU/8GB/160GB Rp15rb/bulan mepet-mungkin (RAM setengah dari
  ideal, durasi/harga belum terverifikasi) — dicatat saja,
  jangan dijadikan rencana utama.
