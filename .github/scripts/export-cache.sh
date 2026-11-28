#!/bin/bash
# VibeNet Browser — export build cache (pola Helium export-cache.sh).
# Seluruh pohon `chromium/` (checkout src + out/android_arm64) di-tar +
# zstd jadi SATU artifact build-cache-arm64.tar.zst.
# TODO (risiko terbesar, lihat BUILD_SPLIT_PLAN.md §5): ukuran tar ini
# belum diketahui — estimasi 15-40 GB terkompresi. Kalau disk runner
# tidak muat untuk src + out + tar sekaligus, pecah jadi dua artifact
# (chromium-src + build-out) atau buang `out/.../obj` dan andalkan sccache.
set -euxo pipefail

_base_dir="${GITHUB_WORKSPACE:-$(pwd)}"
_cache_tar="${_base_dir}/.github/cache/build-cache-arm64.tar.zst"

cd "$_base_dir"

[ -d "chromium" ] || { echo "FATAL: direktori chromium tidak ada"; exit 1; }

mkdir -p "$(dirname "$_cache_tar")"

echo "--- ukuran sebelum export ---"
df -h
du -sh chromium
du -sh chromium/src/out/android_arm64 2>/dev/null || true

tar -cf - "chromium" | zstd -f -T0 -3 -o "${_cache_tar}"

echo "--- ukuran artifact ---"
ls -lh "${_cache_tar}"
df -h
