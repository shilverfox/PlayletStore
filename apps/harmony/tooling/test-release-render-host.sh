#!/bin/sh
set -eu
# Local C++17 host contract only. Never builds SDK/APK/HAP or operates devices.
if [ "$#" -ne 1 ]; then echo 'usage: test-release-render-host.sh ABSENT_ABSOLUTE_OUTPUT_DIR' >&2; exit 2; fi
case "$1" in /*) ;; *) echo 'absolute output required' >&2; exit 2;; esac
if [ -e "$1" ] || [ -L "$1" ]; then echo 'output already exists' >&2; exit 2; fi
umask 077
mkdir "$1"
output=$(cd "$1" && pwd -P)
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
cxx=/usr/bin/clang++
"$cxx" --version > "$output/compiler.txt" 2>&1
printf '%s\n' '-std=c++17 -Wall -Wextra -Werror -pedantic -pthread' > "$output/flags.txt"
"$cxx" -std=c++17 -Wall -Wextra -Werror -pedantic -pthread \
  "$here/../harmony/entry/src/main/cpp/FoundationReleaseRender.cpp" \
  "$here/release-render-host.cpp" -o "$output/release-render-host" > "$output/build.log" 2>&1
"$output/release-render-host" > "$output/tests.tap" 2>&1
cat "$output/tests.tap"

# Actual adapter body, with only explicit bottom ports in the same owned host file.
# No SDK executable/headers or native admission gate are substituted into a HAP.
"$cxx" -std=c++17 -Wall -Wextra -Werror -pedantic -pthread \
  -DFOUNDATION_RELEASE_RNOH_ADAPTER=1 -DFOUNDATION_RELEASE_RNOH_HOST_PORTS=1 \
  "$here/release-render-host.cpp" -o "$output/release-render-native-host" > "$output/native-build.log" 2>&1
"$output/release-render-native-host" > "$output/native-tests.tap" 2>&1
cat "$output/native-tests.tap"
