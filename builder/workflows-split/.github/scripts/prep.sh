#!/bin/bash
# VibeNet Browser — prep job (sekali jalan, di job `prep`).
# Tugas: siapkan pohon build Chromium 105 + overlay Kiwi, lalu `gn gen`.
# Dijalankan lewat composite action dengan prepare-only=true.
# Asumsi: working dir = checkout fork (branch kiwi), runner ubuntu-24.04.
#
# Keputusan versi (lihat BUILD_SPLIT_PLAN.md §1):
#   Baseline = Chromium 105.0.5195.24 (tag), sesuai CHROMIUM_VERSION
#   overlay Kiwi. BUKAN 132 — overlay Kiwi ditulis untuk 105.
set -euxo pipefail

CHROMIUM_TAG="${CHROMIUM_TAG:-105.0.5195.24}"
WORKSPACE="${GITHUB_WORKSPACE:-$(pwd)}"
CHROMIUM_DIR="${WORKSPACE}/chromium"
DEPOT_TOOLS_DIR="${HOME}/depot_tools"

# 0. Diagnosis versi — dicatat di log, tidak menggagalkan job.
echo "--- fork branches ---"
git branch -a | head -n 20 || true
echo "--- CHROMIUM_VERSION (overlay kiwi) ---"
cat CHROMIUM_VERSION || true
echo "--- merge-base kiwi vs chromium (diagnosis saja) ---"
git merge-base HEAD origin/chromium 2>/dev/null || echo "NO MERGE BASE"
git log --oneline -3 origin/chromium 2>/dev/null || true

# 1. depot_tools (sudah di-clone oleh composite action; pastikan di PATH).
export PATH="${DEPOT_TOOLS_DIR}:${PATH}"
which fetch gclient gn || true

# 2. Fetch Chromium base (tanpa history — hemat waktu + disk).
#    `fetch chromium` membuat $CHROMIUM_DIR/src di main terbaru;
#    lalu checkout tag 105 dan sync deps ke revisi tag tersebut.
mkdir -p "${CHROMIUM_DIR}"
cd "${CHROMIUM_DIR}"
if [ ! -d src ]; then
  fetch --nohooks --no-history chromium
fi
cd src
git fetch --depth 1 origin "tag" "${CHROMIUM_TAG}" || git fetch origin "tag" "${CHROMIUM_TAG}"
git checkout "${CHROMIUM_TAG}"
# Sync semua deps (third_party, Android SDK/NDK via CIPD, dsb.)
# ke revisi yang dipin DEPS pada tag ini.
gclient sync --nohooks --with_branch_heads --with_tags -j8 || gclient sync --nohooks -j4

# 3. Terapkan overlay Kiwi (branch kiwi di fork) di atas src.
#    Overlay MENANG kalau ada file yang sama (cp -a, tanpa --delete:
#    file Chromium yang tidak ada di overlay tetap dipertahankan).
#    TODO (verifikasi di run pertama): hitung file yang tertimpa vs
#    file baru, dan pastikan tidak ada file overlay yang seharusnya
#    MENGHAPUS file Chromium (cp tidak bisa menyatakan penghapusan).
echo "--- applying kiwi overlay ---"
for d in base chrome components content extensions net remoting services third_party toolbox ui; do
  if [ -d "${WORKSPACE}/${d}" ]; then
    cp -a "${WORKSPACE}/${d}/." "${CHROMIUM_DIR}/src/${d}/" 2>/dev/null || (mkdir -p "${CHROMIUM_DIR}/src/${d}" && cp -a "${WORKSPACE}/${d}/." "${CHROMIUM_DIR}/src/${d}/")
  fi
done
# File di root overlay (mis. CHROMIUM_VERSION) — salin kalau ada.
cp -a "${WORKSPACE}/CHROMIUM_VERSION" "${CHROMIUM_DIR}/src/" 2>/dev/null || true
echo "overlay applied; src size:"
du -sh "${CHROMIUM_DIR}/src"

# 4. Dependensi host + Android.
#    TODO: verifikasi nama script di tree 105 — install-build-deps-android.sh
#    ada di Chromium modern; kalau di 105 tidak ada, lewati (runhooks yang urus SDK).
sudo "${CHROMIUM_DIR}/src/build/install-build-deps.sh" --no-chromeos-fonts || echo "WARN: install-build-deps.sh gagal — lanjut, mungkin sudah terpasang"
if [ -x "${CHROMIUM_DIR}/src/build/install-build-deps-android.sh" ]; then
  sudo "${CHROMIUM_DIR}/src/build/install-build-deps-android.sh" || echo "WARN: install-build-deps-android.sh gagal — lanjut"
fi

# 5. runhooks — download Android SDK/NDK + JDK (CIPD) + hooks lain.
cd "${CHROMIUM_DIR}/src"
gclient runhooks || echo "WARN: runhooks gagal — cek log, mungkin SDK tidak ter-download"

# 6. Keystore DEV (pola Kiwi: android_keystore_path="../../keystore.jks"
#    relatif terhadap out/android_arm64, nama "dev", password publik).
#    APK baseline ini HANYA untuk tes — bukan keystore release.
if [ ! -f "${CHROMIUM_DIR}/keystore.jks" ]; then
  keytool -genkeypair -v -keystore "${CHROMIUM_DIR}/keystore.jks" \
    -alias dev -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass public_password -keypass public_password \
    -dname "CN=VibeNet Dev, OU=VibeNet, O=VibeNet, L=Dev, ST=Dev, C=ID" \
    || echo "WARN: keytool gagal — signing mungkin gagal di akhir, lihat plan §5"
fi

# 7. gn gen dengan args.gn baseline.
bash "${WORKSPACE}/.github/scripts/write-args-gn.sh"
gn gen out/android_arm64
test -f out/android_arm64/build.ninja || { echo "FATAL: build.ninja tidak ter-generate"; exit 1; }

echo "--- prep selesai ---"
df -h
du -sh "${CHROMIUM_DIR}"
