#!/usr/bin/env node
// Narrow compatibility patch for the exact locked Reanimated 4.2.2 CMake input.
import * as fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applySwiftUIPatch } from "./patch-react-native-swiftui.mjs";
import { applyPrebuiltCachePatch } from "./patch-react-native-prebuilt-cache.mjs";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
console.log("SwiftUI podspec backport:", applySwiftUIPatch(root));
console.log("Prebuilt cache guard:", applyPrebuiltCachePatch(root));
const moduleRoot = path.join(
  root,
  "apps/mobile/node_modules/react-native-reanimated",
);
const manifest = JSON.parse(
  await fs.readFile(path.join(moduleRoot, "package.json"), "utf8"),
);
if (manifest.version !== "4.2.2")
  throw Error("Unreviewed Reanimated version; compatibility patch refused");
const file = path.join(moduleRoot, "android/CMakeLists.txt");
const old =
  "${REACT_NATIVE_WORKLETS_DIR}/android/build/intermediates/cmake/${BUILD_TYPE}/obj/${ANDROID_ABI}/libworklets.so";
const replacement =
  "${REACT_NATIVE_WORKLETS_DIR}/android/build/intermediates/prefab_package/${BUILD_TYPE}/prefab/modules/worklets/libs/android.${ANDROID_ABI}/libworklets.so";
const source = await fs.readFile(file, "utf8");
if (source.includes(replacement) && !source.includes(old)) {
  console.log("Compatibility patch already applied");
} else {
  if (source.split(old).length !== 2)
    throw Error("Unexpected Reanimated CMake input");
  await fs.writeFile(file, source.replace(old, replacement));
  console.log(
    "Applied locked Reanimated/Worklets prefab-path compatibility patch",
  );
}
