#!/bin/bash
# VibeNet Browser — fase compile (pola Helium build.sh).
# gn gen + ninja. Dijalankan di job compile (runner baru, setelah import
# cache artifact dari job prepare).
set -euxo pipefail

_base_dir="${GITHUB_WORKSPACE:-$(pwd)}"
_out_dir="${GITHUB_WORKSPACE:-$(pwd)}"

cd "$_base_dir/chromium"

# gn gen — args.gn sudah ditulis write-args-gn.sh di job ini.
./out/../depot_tools/gn gen out/Default

# ninja — target utama.
# (Target Kiwi: vibenetBrowser — lihat BUILD.gn overlay; fallback ke
# chrome_public_apk jika target VibeNet belum ada.)
if [ -f out/Default/build.ninja ]; then
  ./depot_tools/ninja -C out/Default chrome_public_apk -k 0
else
  echo "FATAL: build.ninja tidak ada — gn gen gagal"; exit 1
fi

# Verifikasi: APK dummy / target ada.
ls -lh out/Default/*.apk 2>/dev/null || echo "Peringatan: belum ada APK di out/Default (wajar sebelum fase Android)"

# Cek disk setelah compile.
df -h
du -sh out/Default 2>/dev/null || true
