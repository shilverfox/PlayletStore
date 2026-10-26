#!/bin/sh
set -eu
task_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
task_version=$(cat "$task_root/.node-version")
task_runtime=${FOUNDATION_NODE24_HOME:-"$HOME/.local/share/foundation/toolchains/node-v$task_version"}
if [ ! -x "$task_runtime/bin/node" ]; then
  echo 'Persistent Node runtime missing; see CONTRIBUTING.md toolchain setup.' >&2
  exit 1
fi
if [ "$("$task_runtime/bin/node" --version)" != "v$task_version" ]; then
  echo 'Node version does not match .node-version' >&2
  exit 1
fi
PATH="$task_runtime/bin:$PATH"
export PATH
exec "$@"
