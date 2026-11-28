# Split-build GitHub Actions — cara memasang

Isi folder ini adalah `.github/` yang siap disalin ke root repo
`vibenet-browser` (PUBLIC), plus rencana lengkap di `BUILD_SPLIT_PLAN.md`.
Baca rencana itu dulu — file ini hanya langkah pemasangan.

## Pasang (di repo, setelah push fork)

```bash
# dari root repo vibenet-browser (branch kiwi):
cp -r builder/workflows-split/.github ./
git add .github
git commit -m "Split-build GitHub Actions ala Helium (baseline arm64, Chromium 105)"
git push origin kiwi
```

Jangan lupa juga salin `builder/workflows/smoke-check.yml` ke
`.github/workflows/` (smoke check ringan, jalan otomatis di push).

## Trigger build pertama

Actions → `Build VibeNet Browser (Android arm64)` → Run workflow →
runner `ubuntu-latest`, `do-release: false`.

## File

- `BUILD_SPLIT_PLAN.md` — rencana lengkap (baca dulu).
- `.github/workflows/build.yml` — entry point (dispatch manual).
- `.github/workflows/build-split.yml` — reusable: prep + 10 part + package.
- `.github/actions/vibenet-build/action.yml` — composite action 1 part.
- `.github/scripts/prep.sh` — fetch Chromium 105 + overlay + gn gen.
- `.github/scripts/write-args-gn.sh` — args.gn baseline.
- `.github/scripts/build.sh` — ninja 4j50m + status running/completed.
- `.github/scripts/cleanup-android.sh` — cleanup disk adaptasi Android.
- `.github/scripts/export-cache.sh` / `import-cache.sh` — artifact cache.

## Yang belum terverifikasi (lihat BUILD_SPLIT_PLAN.md §5 + §8)

- Ukuran artifact build-cache + muat tidaknya di disk runner.
- `actionlint` tidak tersedia saat penulisan — validasi semantik
  workflow baru terbukti di run pertama.
- Signing APK (`chrome_public_apk` + keystore dev), waktu `fetch`/
  `gclient sync` 105, ketersediaan CIPD deps 105, billing artifact
  repo public.
