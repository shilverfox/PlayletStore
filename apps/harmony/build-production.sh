#!/bin/sh
# Build the production candidate only. No signing, device or license operations.
set -eu
if [ "$#" -ne 0 ]; then
  echo 'Usage: ./apps/harmony/build-production.sh (no target or mode overrides)' >&2
  exit 2
fi
case "${FOUNDATION_BUILD_MODE:-release}" in
  release) ;;
  *) echo 'Production requires FOUNDATION_BUILD_MODE=release' >&2; exit 2 ;;
esac
for foundation_flag in FOUNDATION_INTERNAL_DEBUG FOUNDATION_INTERNAL_HOST FOUNDATION_PRE_JS_BOOT_FAULT; do
  case "$foundation_flag" in
    FOUNDATION_INTERNAL_DEBUG) foundation_value=${FOUNDATION_INTERNAL_DEBUG:-0} ;;
    FOUNDATION_INTERNAL_HOST) foundation_value=${FOUNDATION_INTERNAL_HOST:-0} ;;
    FOUNDATION_PRE_JS_BOOT_FAULT) foundation_value=${FOUNDATION_PRE_JS_BOOT_FAULT:-0} ;;
  esac
  case "$foundation_value" in
    0|false) ;;
    *) echo "Production refuses $foundation_flag" >&2; exit 2 ;;
  esac
done
cd "$(dirname "$0")"
foundation_app_dir=$(pwd -P)
foundation_repo_dir=$(cd ../.. && pwd -P)
DEVECO_CONTENTS=${DEVECO_CONTENTS:-/Applications/DevEco-Studio.app/Contents}
foundation_node=${FOUNDATION_NODE_BINARY:-$(command -v node || true)}
if [ -z "$foundation_node" ] || [ ! -x "$foundation_node" ]; then
  echo 'Install Node 24, or set FOUNDATION_NODE_BINARY to its absolute executable path.' >&2
  exit 2
fi
foundation_node_major=$("$foundation_node" -p 'process.versions.node.split(".")[0]')
if [ "$foundation_node_major" != 24 ]; then
  echo 'This build is validated with Node 24. Select Node 24 on PATH or set FOUNDATION_NODE_BINARY.' >&2
  exit 2
fi
foundation_node=$("$foundation_node" -p 'process.execPath')
export DEVECO_SDK_HOME="$DEVECO_CONTENTS/sdk"
export JAVA_HOME="$DEVECO_CONTENTS/jbr/Contents/Home"
export NODE_HOME="$DEVECO_CONTENTS/tools/node"
for foundation_tool in "$JAVA_HOME/bin/java" "$NODE_HOME/bin/node" "$DEVECO_CONTENTS/tools/ohpm/bin/ohpm"; do
  if [ ! -x "$foundation_tool" ]; then echo "Missing DevEco tool: $foundation_tool" >&2; exit 2; fi
done
if [ ! -f "$DEVECO_CONTENTS/tools/hvigor/bin/hvigorw.js" ] || [ ! -d "$DEVECO_SDK_HOME" ]; then
  echo 'Install the project-compatible Harmony SDK and hvigor in DevEco Studio first.' >&2
  exit 2
fi
if [ ! -f node_modules/react-native/cli.js ]; then
  echo 'Run npm ci in apps/harmony with Node 24 before building.' >&2
  exit 2
fi
# Validate checked-in compile switches as well as the shell environment.
"$foundation_node" --input-type=module <<'JS'
import fs from 'node:fs';
import {assertProductionInputs} from './harmony/production/boundary.mjs';
assertProductionInputs({mode:'release',argv:[],internalSource:fs.readFileSync('harmony/entry/src/main/ets/foundation/InternalBuild.ets','utf8'),faultSource:fs.readFileSync('harmony/entry/src/main/ets/foundation/BootTestFlags.ets','utf8')});
JS
foundation_output_dir="$foundation_repo_dir/artifacts/harmony-production/$(date -u +%Y%m%dT%H%M%SZ)-$$"
mkdir -p "$foundation_output_dir" harmony/entry/src/production/resources/rawfile/release
printf 'Production evidence directory: %s\n' "$foundation_output_dir"
"$foundation_node" tooling/build-production-release-inputs.cjs > "$foundation_output_dir/native-release-inputs.json"
# Deltas stay in rebuildable staging; only the production base is packaged.
"$foundation_node" tooling/build-release-modules.cjs > "$foundation_output_dir/release-modules.log" 2>&1 || { cat "$foundation_output_dir/release-modules.log" >&2; exit 1; }
# Metro uses the caller's Node 24; hvigor uses its own bundled Node/JBR below.
export PATH="$(dirname "$foundation_node"):$PATH"
"$foundation_node" node_modules/react-native/cli.js bundle-harmony \
  --config harmony/production/metro.config.cjs \
  --entry-file index.production.js --dev false \
  --bundle-output harmony/entry/src/production/resources/rawfile/release/base.bundle.js \
  --sourcemap-output "$foundation_output_dir/production.bundle.map" \
  --assets-dest harmony/entry/src/production/resources/rawfile/assets \
  > "$foundation_output_dir/metro.log" 2>&1 || { cat "$foundation_output_dir/metro.log" >&2; exit 1; }
"$foundation_node" "$foundation_repo_dir/tools/release-boundary/verify-js-graph.mjs" harmony \
  "$foundation_output_dir/production.bundle.map" \
  harmony/entry/src/production/resources/rawfile/release/base.bundle.js \
  > "$foundation_output_dir/js-graph.json"
"$foundation_node" tooling/verify-production-release-graph.cjs > "$foundation_output_dir/release-graph.json"
export PATH="$JAVA_HOME/bin:$NODE_HOME/bin:$DEVECO_CONTENTS/tools/ohpm/bin:$PATH"
export RNOH_C_API_ARCH=1
cd harmony
"$DEVECO_CONTENTS/tools/ohpm/bin/ohpm" install \
  > "$foundation_output_dir/ohpm.log" 2>&1 || { cat "$foundation_output_dir/ohpm.log" >&2; exit 1; }
"$NODE_HOME/bin/node" "$DEVECO_CONTENTS/tools/hvigor/bin/hvigorw.js" \
  --mode module -p product=production -p module=entry@production \
  -p buildMode=release assembleHap --no-daemon \
  > "$foundation_output_dir/hvigor.log" 2>&1 || { cat "$foundation_output_dir/hvigor.log" >&2; exit 1; }
"$foundation_node" "$foundation_app_dir/tooling/verify-health-native-linkage.cjs" \
  entry/build/production/intermediates/cmake/production/obj/arm64-v8a/libfoundation_release_health.so \
  > "$foundation_output_dir/native-health-linkage.json"
cp entry/build/production/outputs/production/entry-production-unsigned.hap "$foundation_output_dir/entry-production-unsigned.hap"
"$foundation_node" --input-type=module - "$foundation_output_dir" "$foundation_app_dir" <<'JS'
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const [output,app] = process.argv.slice(2);
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const products = ['entry-production-unsigned.hap','production.bundle.map'].map(file => ({file,size:fs.statSync(path.join(output,file)).size,sha256:sha256(path.join(output,file))}));
const bundle=path.join(app,'harmony/entry/src/production/resources/rawfile/release/base.bundle.js');
const readModel = file => JSON.parse(fs.readFileSync(path.join(app,'harmony/.hvigor/dependencyMap',file),'utf8'));
const dependencies={root:readModel('oh-package.json5').dependencies,entry:readModel('entry/oh-package.json5').dependencies};
if (Object.keys(dependencies.root ?? {}).includes('@ohos/zxing') || Object.keys(dependencies.entry ?? {}).includes('@ohos/zxing'))
  throw Error('Internal scanner dependency in actual production dependency model');
const report={status:'UNSIGNED_PRODUCTION_HAP_BUILT',dependencies,product:'production',target:'entry@production',mode:'release',entry:'apps/harmony/index.production.js',node:process.version,products,generatedBundle:{path:bundle,sha256:sha256(bundle),gitIgnored:true},devicesOperated:false,signedReleaseVerified:false};
fs.writeFileSync(path.join(output,'build.json'),JSON.stringify(report,null,2)+'\n');
JS
printf 'Unsigned production HAP: %s\nSource map: %s\n' "$foundation_output_dir/entry-production-unsigned.hap" "$foundation_output_dir/production.bundle.map"
