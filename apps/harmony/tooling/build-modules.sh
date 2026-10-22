#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p harmony/entry/src/main/resources/rawfile/modules .module-build
cp modules/host-config.json harmony/entry/src/main/resources/rawfile/harmony-host-config.json
cp release/release-control-config.json harmony/entry/src/main/resources/rawfile/harmony-release-control-config.json
cp release/release-host-config.json harmony/entry/src/main/resources/rawfile/harmony-release-config.json
node tooling/build-module-assets.cjs
node tooling/verify-modules.cjs
node tooling/build-release-modules.cjs
