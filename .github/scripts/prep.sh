#!/bin/bash
# VibeNet Browser — fase prepare (pola Helium prep.sh).
# Checkout depot_tools + fetch Chromium + overlay Kiwi + tulis args.gn.
# Dijalankan di job prepare (runner baru). Cache hasil fase ini diekspor
# ke artifact build-cache-arm64 di akhir job (export-cache.sh).
set -euxo pipefail

# === 0. Env, checkout & versions ========================================
_base_dir="${GITHUB_WORKSPACE:-$(pwd)}"
_version_dir="${GITHUB_WORKSPACE:-$(pwd)}"

cd "$_base_dir"
[ -f CHROMIUM_VERSION ] || { echo "FATAL: CHROMIUM_VERSION tidak ada"; exit 1; }
[ -f KIWI_VERSION ] || { echo "FATAL: KIWI_VERSION tidak ada"; exit 1; }

mkdir -p chromium depot_tools

# === 1. depot_tools ======================================================
if [ ! -d depot_tools/.git ]; then
  git clone --depth 1 --single-branch \
    https://chromium.googlesource.com/chromium/tools/depot_tools.git depot_tools
fi

# === 2. Fetch Chromium (gclient sync, tanpa hooks) =======================
cd depot_tools
export DEPOT_TOOLS_UPDATE=0
if [ ! -f ../chromium/.gclient ]; then
  cp ../.gclient_template ../chromium/.gclient 2>/dev/null || true
  printf '%s\n' \
    "solutions = [ { 'name': 'chromium', 'url': 'https://chromium.googlesource.com/chromium/src.git', 'deps_file': 'DEPS', 'managed': False, 'custom_deps': {}, 'custom_vars': {}, } ]" \
    > ../chromium/.gclient
fi
cd ..

# === 3. Checkout Chromium =================================================
cd chromium

VERSION=$(cat ../CHROMIUM_VERSION)
KIWI_VERSION=$(cat ../KIWI_VERSION)

# Jika chromium/ kosong, clone. Jika sudah ada dari cache artifact,
# fetch ulang dan checkout versi target.
if [ ! -d .git ]; then
  git init .
  git remote add origin https://chromium.googlesource.com/chromium/src.git 2>/dev/null || true
fi

git fetch --no-tags --depth 1 origin "$VERSION"
git checkout -f FETCH_HEAD

# === 4. gclient sync ======================================================
cd ..
./depot_tools/gclient sync --nohooks --no-history -D \
  --revision "src@$VERSION" \
  --jobs 4

# === 5. Overlay Kiwi ======================================================
cd chromium
rm -rf src_tmp

# Overlay Kiwi dari repo VibeNet (path lokal, BUKAN upstream kiwi).
git clone --depth 1 --single-branch --branch "kiwi-$KIWI_VERSION" \
  https://github.com/mondardoleo754-ship-it/kiwi-browser.git kiwi_src || true

if [ -d kiwi_src ]; then
  rsync -a --delete --exclude=.git kiwi_src/ ./
  rm -rf kiwi_src
fi

# === 6. Verifikasi ========================================================
echo "--- verifikasi file penting ---"
test -f chrome/android/java/src/org/chromium/chrome/browser/ChromeTabbedActivity.java || echo "Peringatan: ChromeTabbedActivity.java tidak ada (cek overlay)"
ls -lh
