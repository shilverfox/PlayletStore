#!/bin/sh
# Host-only source regression, not Harmony-device validation. Temporary output is removed.
set -eu
cd "$(dirname "$0")/.."
NODE_HEADERS=${NODE_HEADERS:-/Applications/DevEco-Studio.app/Contents/tools/node/include/node}
HTTP_HOST_TEST_DIR=$(mktemp -d "${TMPDIR:-/tmp}/foundation-http-host.XXXXXX")
trap 'rm -rf "$HTTP_HOST_TEST_DIR"' EXIT HUP INT TERM
mkdir -p "$HTTP_HOST_TEST_DIR/include/napi"
printf '#include <node_api.h>\n' > "$HTTP_HOST_TEST_DIR/include/napi/native_api.h"
python3 - "$HTTP_HOST_TEST_DIR" <<'PYTHON'
from pathlib import Path
import sys
root=Path(sys.argv[1]);ca=Path('../../packages/foundation-native-http/vendor/cacert.pem').read_text()
(root/'include/UploadCA.h').write_text('#pragma once\nstatic const char FOUNDATION_CA[] = R"CA('+ca+')CA";\n')
PYTHON
clang++ -std=c++17 -shared -fPIC -undefined dynamic_lookup -I "$NODE_HEADERS" -I "$HTTP_HOST_TEST_DIR/include" ../../packages/foundation-native-http/harmony/src/main/cpp/Upload.cpp -lcurl -o "$HTTP_HOST_TEST_DIR/foundation_upload.node"
NATIVE_UPLOAD_HOST_MODULE="$HTTP_HOST_TEST_DIR/foundation_upload.node" node harmony/entry/src/test/harmony-transfer.test.cjs
