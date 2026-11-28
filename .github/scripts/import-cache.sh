#!/bin/bash
# VibeNet Browser — import build cache (pola Helium import-cache.sh).
# Extract artifact build-cache-arm64.tar.zst ke workspace, lalu hapus tarball.
set -euxo pipefail

_base_dir="${GITHUB_WORKSPACE:-$(pwd)}"
_cache_tar="$_base_dir/.github/cache/build-cache-arm64.tar.zst"

[ -f "${_cache_tar}" ] || { echo "FATAL: ${_cache_tar} tidak ada"; exit 1; }

zstd -d -c "${_cache_tar}" | tar -xf - -C "${_base_dir}"

# Tarball tidak diperlukan lagi setelah extract — hapus supaya disk lega.
rm "${_cache_tar}"

echo "--- setelah import ---"
df -h
du -sh "${_base_dir}/chromium"
