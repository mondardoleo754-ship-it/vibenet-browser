#!/bin/bash
# VibeNet Browser — export build cache ke artifact (pola Helium).
# Tar + zstd seluruh workspace (chromium + depot_tools + out/) lalu upload
# sebagai artifact build-cache-arm64. Dipanggil di akhir tiap job
# (prep/compile/android) — step ini `if: always()` di action.yml.
set -euxo pipefail

_base_dir="${GITHUB_WORKSPACE:-$(pwd)}"
_cache_dir="${GITHUB_WORKSPACE:-$(pwd)}"
_cache_tar="${_cache_dir}/build-cache-arm64.tar.zst"

mkdir -p "$_cache_dir"

# Jangan cache .git yang besar — cukup source tree + out/ + depot_tools.
# (Chromium .git di-skip: fetch ulang di job berikutnya via prep.sh.)
cd "$_base_dir"

# Hapus tarball lama jika ada.
rm -f "$_cache_tar"

# Tar seluruh workspace, kecuali .git dan cache itu sendiri.
tar --exclude='./.git' --exclude='./chromium/.git' --exclude='./.github/cache' --exclude='*.tar.zst' -cf - . | zstd -T0 -19 -o "$_cache_tar"

ls -lh "$_cache_tar"
du -sh "$_cache_tar"

echo "--- setelah export ---"
df -h
