#!/bin/sh
# Host-only native source regression, NOT Harmony-device validation.
set -eu
cd "$(dirname "$0")/.."
NODE_HEADERS=${NODE_HEADERS:-/Applications/DevEco-Studio.app/Contents/tools/node/include/node}
mkdir -p .upload-host-test/include/napi
printf '#include <node_api.h>\n' > .upload-host-test/include/napi/native_api.h
python3 - <<'PY'
from pathlib import Path
Path('.upload-host-test/include/UploadCA.h').write_text('#pragma once\nstatic const char FOUNDATION_CA[] = R"CA('+Path('native-deps/cacert.pem').read_text()+')CA";\n')
PY
clang++ -std=c++17 -shared -fPIC -undefined dynamic_lookup -I "$NODE_HEADERS" -I .upload-host-test/include harmony/entry/src/main/cpp/upload/Upload.cpp -lcurl -o .upload-host-test/foundation_upload.node
node harmony/entry/src/test/harmony-transfer.test.cjs
