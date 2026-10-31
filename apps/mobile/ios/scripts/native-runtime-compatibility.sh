#!/bin/sh
set -eu
# Runs inside Xcode after CocoaPods codegen and before the signed product is
# finalized. No diagnostics fixture or handwritten runtimeId is a baseline.
ROOT=$(cd "$SRCROOT/../../.." && pwd)
export FOUNDATION_RUNTIME_ROOT="$ROOT"
exec "$ROOT/tools/with-node24.sh" node "$ROOT/packages/tooling/native-runtime-xcode.mjs"
