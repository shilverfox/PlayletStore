#!/bin/sh
set -eu
if [ -f "$SRCROOT/.xcode.env" ]; then . "$SRCROOT/.xcode.env"; fi
if [ -f "$SRCROOT/.xcode.env.local" ]; then . "$SRCROOT/.xcode.env.local"; fi
exec "${NODE_BINARY:-node}" "$SRCROOT/../scripts/foundation-runtime-ios.mjs"
