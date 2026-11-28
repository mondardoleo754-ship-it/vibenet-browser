#!/bin/bash
# VibeNet Browser — satu part build (pola Helium scripts/build.sh).
# ninja dibatasi waktu supaya masih sempat export cache di step berikut.
#   timeout habis (rc 124) + bukan final -> status=running, exit 0 (lanjut part berikut)
#   rc 0 + APK ada .................... -> status=completed
#   selain itu ........................ -> exit rc (job gagal)
set -euxo pipefail

WORKSPACE="${GITHUB_WORKSPACE:-$(pwd)}"
SRC_DIR="${WORKSPACE}/chromium/src"
OUT_DIR="${SRC_DIR}/out/android_arm64"
APK="${OUT_DIR}/apks/ChromePublic.apk"

# Batas ninja per part: 4 jam 50 menit (17400 dtk). Job limit GitHub 6 jam;
# sisanya (~1 jam) untuk export cache + upload artifact.
# TODO: ukur waktu nyata per part di run pertama — kalau 1 part hanya
# mengerjakan sedikit (mis. 30 menit) karena artifact transfer yang
# dominan, turunkan jumlah part dari 10.
_task_timeout=17400

export PATH="${HOME}/depot_tools:${PATH}"

if [ "${_runner_environment:-}" = "github-hosted" ]; then
  export SCCACHE_GHA_ENABLED=on
  export SCCACHE_GHA_VERSION="arm64"
fi

cd "${SRC_DIR}"
df -h
du -sh "${OUT_DIR}" || true

set +e
timeout -k 5m -s INT "${_task_timeout}"s \
  autoninja -C out/android_arm64 chrome_public_apk
rc=$?
set -e

if [ "${_gha_final:-false}" != "true" ] && [ "$rc" -eq 124 ]; then
  echo "Task timed out after ${_task_timeout}s; continuing in next run."
  echo "status=running" >> "$GITHUB_OUTPUT"
  exit 0
elif [ "$rc" -eq 0 ] && [ -f "${APK}" ]; then
  echo "status=completed" >> "$GITHUB_OUTPUT"
  ls -lh "${APK}"
fi

exit "$rc"
