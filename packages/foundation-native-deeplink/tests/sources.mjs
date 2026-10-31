import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  deepLinkAndroidNames,
  deepLinkIosNames,
} from "../../tooling/tests/deeplink-native-sources.mjs";

// Candidate-package tests only. P0's live-host source map is deliberately unchanged.
export const packageRoot = fileURLToPath(new URL("../", import.meta.url));
export const androidRoot = path.join(
  packageRoot,
  "android/src/main/java/org/foundation/deeplink",
);
export const iosRoot = path.join(packageRoot, "ios");
export const androidNames = deepLinkAndroidNames;
export const iosNames = deepLinkIosNames;
function source(root, names, name) {
  const expected = path.join(root, name);
  if (!names.includes(name) || !fs.existsSync(expected))
    throw Error("Missing or unmapped candidate DeepLink source: " + expected);
  return expected;
}
export const androidSource = (name) => source(androidRoot, androidNames, name);
export const iosSource = (name) => source(iosRoot, iosNames, name);
