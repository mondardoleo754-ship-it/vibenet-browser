#!/bin/bash
# VibeNet Browser — bebaskan disk di runner hosted.
# Diadaptasi dari Helium .github/scripts/cleanup.sh (2026-11-28):
#   Helium menghapus: /usr/local/lib/android, /usr/local/.ghcup,
#   /usr/lib/jvm, /usr/lib/google-cloud-sdk, /usr/lib/dotnet, /usr/share/swift
#
# PERBEDAAN UNTUK ANDROID (sengaja, jangan "diperbaiki" diam-diam):
#   - /usr/local/lib/android TETAP DIHAPUS seperti Helium. Alasan: build
#     Chromium TIDAK memakai SDK preinstalled runner; SDK/NDK di-download
#     oleh `gclient runhooks` (CIPD) ke src/third_party/android_sdk.
#     Kalau runhooks gagal download SDK, fallback-nya: JANGAN hapus
#     direktori ini dan set gn arg `android_sdk_root` ke sana
#     (TODO: belum terverifikasi — lihat BUILD_SPLIT_PLAN.md §5).
#   - /usr/lib/jvm TETAP DIPERTAHANKAN (Helium menghapusnya). Alasan:
#     build Android butuh JDK untuk kompilasi Java; sekalipun runhooks
#     membawa JDK sendiri via CIPD, JDK sistem adalah jaring pengaman
#     murah (~1-2 GB) kalau CIPD JDK bermasalah.
# Tambahan vs Helium: /opt/hostedtoolcache, /opt/acttoolcache,
# docker prune, apt clean — ini penyumbang besar di ubuntu-24.04.
set -euxo pipefail

df -h || true

sudo rm -rf /usr/local/lib/android \
            /usr/local/.ghcup \
            /usr/lib/google-cloud-sdk \
            /usr/lib/dotnet \
            /usr/share/dotnet \
            /usr/share/swift \
            /opt/hostedtoolcache \
            /opt/acttoolcache \
            /usr/local/share/powershell \
            /usr/share/miniconda 2>/dev/null || true

sudo apt-get clean || true
docker system prune -af --volumes 2>/dev/null || true

echo "--- setelah cleanup ---"
df -h
