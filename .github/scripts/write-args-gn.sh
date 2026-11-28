#!/bin/bash
# VibeNet Browser — tulis args.gn baseline arm64.
# Sumber: kiwibrowser/src.next branch kiwi,
#   .build/production_build_reference/args.gn (dibaca 2026-11-28).
# Penyimpangan dari args.gn produksi Kiwi (sengaja, hemat build pertama):
#   symbol_level 1 -> 0 ............. hemat disk + waktu link
#   enable_widevine true -> false ... hemat waktu; DRM tidak jalan di baseline
#   google_api_key / client_secret .. DIHILANGKAN (upstream isinya <redacted>);
#                                     layanan Google tidak jalan di baseline
#   cc_wrapper "ccache" -> "sccache"  pola Helium (sccache-action, backend GHA)
#   android_keystore_* .............. keystore DEV dari prep.sh (bukan release)
set -euxo pipefail

WORKSPACE="${GITHUB_WORKSPACE:-$(pwd)}"
OUT_DIR="${WORKSPACE}/chromium/src/out/android_arm64"
mkdir -p "${OUT_DIR}"

cat > "${OUT_DIR}/args.gn" <<'EOF'
# VibeNet Browser — baseline arm64 (Chromium 105 + overlay Kiwi).
# Dihasilkan oleh .github/scripts/write-args-gn.sh. Jangan edit manual di runner.
target_os = "android"
target_cpu = "arm64"
is_debug = false
is_java_debug = false

android_channel = "dev"
is_official_build = true
is_component_build = false
is_chrome_branded = false
is_clang = true
symbol_level = 0
exclude_unwind_tables = false
use_unofficial_version_number = false
android_default_version_code = "1"
android_keystore_name = "dev"
android_keystore_password = "public_password"
android_keystore_path = "../../keystore.jks"
android_default_version_name = "Git"

fieldtrial_testing_like_official_build = true
icu_use_data_file = false
enable_iterator_debugging = false
use_official_google_api_keys = false

ffmpeg_branding = "Chrome"
proprietary_codecs = true
enable_nacl = false
enable_widevine = false
enable_mse_mpeg2ts_stream_parser = true
enable_remoting = false
rtc_use_h264 = false
v8_use_external_startup_data = true
update_android_aar_prebuilts = true

enable_extensions = true
enable_pdf = false
enable_plugins = false

disable_android_lint = true
treat_warnings_as_errors = false

cc_wrapper = "sccache"
EOF

cat "${OUT_DIR}/args.gn"
