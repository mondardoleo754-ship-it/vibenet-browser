#!/bin/bash
# VibeNet Browser — tulis args.gn untuk build Android arm64.
# Pola: Helium + Kiwi (is_official_build=false + target Chromium 105).
# File ini selalu ditulis ulang di tiap run agar tidak ada args lama yang
# tertinggal dari cache artifact (mis. is_debug berubah).
set -euxo pipefail

_base_dir="${GITHUB_WORKSPACE:-$(pwd)}"
_out_dir="${GITHUB_WORKSPACE:-$(pwd)}"

# Tulis args.gn baru (overwrite).
cat > "${_out_dir}/out/Default/args.gn" <<'EOF'
# args.gn — VibeNet Browser 0.1.0 baseline (Kiwi Android arm64, Chromium 105)
target_os = "android"
target_cpu = "arm64"
is_official_build = false
is_debug = false
is_component_build = false
use_goma = false
is_clang = true
treat_warnings_as_errors = false
symbol_level = 0
dcheck_always_on = false
use_allocator_shim = true
android_channel = "dev"
EOF

# Direktori out/ harus sudah ada agar `gn gen` jalan.
mkdir -p "${_out_dir}/out/Default"
cat > "${_out_dir}/out/Default/args.gn" <<'EOF'
# args.gn — VibeNet Browser 0.1.0 baseline (Kiwi Android arm64, Chromium 105)
target_os = "android"
target_cpu = "arm64"
is_official_build = false
is_debug = false
is_component_build = false
use_goma = false
is_clang = true
treat_warnings_as_errors = false
symbol_level = 0
dcheck_always_on = false
use_allocator_shim = true
android_channel = "dev"
EOF

# Tampilkan args.gn untuk log.
cat "${_out_dir}/out/Default/args.gn"

# Verifikasi dasar: target_os + target_cpu benar.
grep -q '^target_os = "android"$' "${_out_dir}/out/Default/args.gn"
grep -q '^target_cpu = "arm64"$' "${_out_dir}/out/Default/args.gn"

echo "args.gn OK"
