#!/bin/bash
# VibeNet Browser — free disk space before Android build.
# Runner GitHub cuma punya ~14 GB free — Android SDK + build butuh ruang.
# Hapus tool besar yang tidak dipakai (Android SDK akan di-install ulang
# oleh gradlew jika perlu — lihat action.yml: Prepare environment).
set -euxo pipefail

echo "--- sebelum cleanup ---"
df -h

# Hapus Android SDK bawaan runner (besar, tidak dipakai langsung).
# Catatan: gradle akan mengunduh ulang SDK yang dibutuhkan.
sudo rm -rf /usr/local/lib/android 2>/dev/null || true
sudo rm -rf /opt/hostedtoolcache 2>/dev/null || true
sudo rm -rf /usr/share/dotnet 2>/dev/null || true
sudo rm -rf /opt/az 2>/dev/null || true

# Bersihkan apt cache.
sudo apt-get clean -y || true
sudo rm -rf /var/lib/apt/lists/* || true

echo "--- setelah cleanup ---"
df -h
