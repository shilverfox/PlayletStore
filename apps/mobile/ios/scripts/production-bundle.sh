#!/bin/sh
set -eu
[ "${CONFIGURATION:-}" = "Production" ] || exit 1
/bin/sh "$PROJECT_DIR/scripts/production-preflight.sh"
expected_config="$PROJECT_DIR/../rspack.production.mjs"
[ -f "$expected_config" ] || { echo 'error: Production bundler configuration missing' >&2; exit 1; }
[ -z "${BUNDLE_CONFIG:-}" ] || [ "$BUNDLE_CONFIG" = "$expected_config" ] || { echo 'error: Production bundler override rejected' >&2; exit 1; }
[ -z "${EXTRA_PACKAGER_ARGS:-}" ] || { echo 'error: Production packager arguments override rejected' >&2; exit 1; }
expected_cli="$PROJECT_DIR/../node_modules/@react-native-community/cli/build/bin.js"
[ -z "${CLI_PATH:-}" ] || [ "$CLI_PATH" = "$expected_cli" ] || { echo 'error: Production CLI override rejected' >&2; exit 1; }
[ -z "${BUNDLE_COMMAND:-}" ] || [ "$BUNDLE_COMMAND" = bundle ] || { echo 'error: Production bundle command override rejected' >&2; exit 1; }
[ -z "${BUNDLE_NAME:-}" ] || [ "$BUNDLE_NAME" = main ] || { echo 'error: Production bundle name override rejected' >&2; exit 1; }
export BUNDLE_CONFIG="$expected_config"
export ENTRY_FILE=index.production.js
export CLI_PATH="$expected_cli"
export BUNDLE_COMMAND=bundle
export BUNDLE_NAME=main
exec /bin/sh "$PROJECT_DIR/../node_modules/react-native/scripts/react-native-xcode.sh"
