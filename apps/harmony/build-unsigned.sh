#!/bin/sh
# Local H02 verification only. No signing material or global tool changes.
set -eu
cd "$(dirname "$0")"
DEVECO_CONTENTS=${DEVECO_CONTENTS:-/Applications/DevEco-Studio.app/Contents}
export DEVECO_SDK_HOME="$DEVECO_CONTENTS/sdk"
export JAVA_HOME="$DEVECO_CONTENTS/jbr/Contents/Home"
export NODE_HOME="$DEVECO_CONTENTS/tools/node"
export PATH="$JAVA_HOME/bin:$NODE_HOME/bin:$DEVECO_CONTENTS/tools/ohpm/bin:$PATH"
export RNOH_C_API_ARCH=1
FOUNDATION_BUILD_MODE=${FOUNDATION_BUILD_MODE:-debug}
case "$FOUNDATION_BUILD_MODE" in debug|release) ;; *) exit 2 ;; esac
internal_source="$(pwd)/harmony/entry/src/main/ets/foundation/InternalBuild.ets"
reset_internal() { printf '%s\n' 'export const FOUNDATION_INTERNAL_HOST: boolean = false;' > "$internal_source"; }
trap reset_internal EXIT
reset_internal
internal_enabled=false
if [ "$FOUNDATION_BUILD_MODE" = debug ] && [ "${FOUNDATION_INTERNAL_DEBUG:-0}" = 1 ]; then
 internal_enabled=true
 printf '%s\n' 'export const FOUNDATION_INTERNAL_HOST: boolean = true;' > "$internal_source"
fi
printf 'Foundation build mode=%s internal=%s\n' "$FOUNDATION_BUILD_MODE" "$internal_enabled"
cd harmony
ohpm install
"$NODE_HOME/bin/node" "$DEVECO_CONTENTS/tools/hvigor/bin/hvigorw.js" --mode module -p product=default -p module=entry@default -p buildMode="$FOUNDATION_BUILD_MODE" assembleHap --no-daemon
