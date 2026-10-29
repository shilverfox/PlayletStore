import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  deepLinkAndroidNames,
  deepLinkIosNames,
  deepLinkAndroidRoot,
  deepLinkIosRoot,
  deepLinkAndroidRelativeSource,
  deepLinkIosRelativeSource,
  deepLinkAndroidSource,
  deepLinkIosSource,
  deepLinkKotlinClass,
  deepLinkKotlinPackage,
} from "./deeplink-native-sources.mjs";

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const family = /^Foundation(?:DeepLink|SessionDeepLink)/u;
const inventory = (root) =>
  fs
    .readdirSync(root)
    .filter((name) => family.test(name))
    .sort();

test("DeepLink exact source map resolves all 72 core files without duplicate ownership", () => {
  assert.equal(deepLinkAndroidNames.length, 25);
  assert.equal(deepLinkIosNames.length, 47);
  for (const [names, locate, relative] of [
    [
      deepLinkAndroidNames,
      deepLinkAndroidSource,
      deepLinkAndroidRelativeSource,
    ],
    [deepLinkIosNames, deepLinkIosSource, deepLinkIosRelativeSource],
  ]) {
    assert.equal(new Set(names).size, names.length);
    for (const name of names) {
      assert.ok(fs.statSync(locate(name)).isFile());
      assert.equal(path.join(repository, relative(name)), locate(name));
    }
  }
});

test("DeepLink Android owner inventory has no unmapped family source", () => {
  assert.deepEqual(
    [...deepLinkAndroidNames].sort(),
    inventory(deepLinkAndroidRoot),
  );
});

test("DeepLink iOS owner inventory has no unmapped family source", () => {
  assert.deepEqual([...deepLinkIosNames].sort(), inventory(deepLinkIosRoot));
});

test("DeepLink unmapped names fail with the expected path rather than falling back", () => {
  for (const [root, locate] of [
    [deepLinkAndroidRoot, deepLinkAndroidSource],
    [deepLinkIosRoot, deepLinkIosSource],
  ]) {
    // An existing file is still forbidden if it is outside the exact family map.
    for (const name of [
      "missing-source.kt",
      "MainActivity.kt",
      "../outside.kt",
    ]) {
      assert.throws(
        () => locate(name),
        (error) => {
          assert.equal(
            error.message,
            `Unmapped DeepLink source: ${path.join(root, name)}`,
          );
          return true;
        },
      );
    }
  }
});

test("DeepLink missing mapped files fail with the exact expected location", (t) => {
  const expected = path.join(deepLinkAndroidRoot, deepLinkAndroidNames[0]);
  const exists = fs.existsSync;
  t.mock.method(fs, "existsSync", (file) =>
    file === expected ? false : exists(file),
  );
  assert.throws(
    () => deepLinkAndroidSource(deepLinkAndroidNames[0]),
    (error) => {
      assert.equal(error.message, `Missing DeepLink source: ${expected}`);
      return true;
    },
  );
});

test("DeepLink runner and negative-probe package is centralized without a P0 rename", () => {
  assert.equal(deepLinkKotlinPackage, "com.boilerplate");
  assert.equal(
    deepLinkKotlinClass("DeepLinkInboxStoreJournalRunnerKt"),
    `${deepLinkKotlinPackage}.DeepLinkInboxStoreJournalRunnerKt`,
  );
});

// Match direct paths and paths split into adjacent string arguments. JSON vectors
// are historical data, not executable locators, and are deliberately not scanned.
function hasHostFamilyPath(source) {
  const joined = source.replace(/['"`]\s*,\s*['"`]/gu, "/");
  return (
    /(?:com[/\\]boilerplate|ios[/\\]Boilerplate)/u.test(joined) &&
    /Foundation(?:DeepLink|SessionDeepLink)/u.test(joined)
  );
}
function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.(?:[cm]?js|tsx?|py|sh|kt|mm|h|swift)$/u.test(entry.name)
      ? [file]
      : [];
  });
}

test("DeepLink path guard detects direct and split host paths", () => {
  const root = deepLinkAndroidRelativeSource(deepLinkAndroidNames[0]);
  assert.equal(hasHostFamilyPath(`read('${root}')`), true);
  assert.equal(
    hasHostFamilyPath(
      `join('${path.dirname(root)}', '${path.basename(root)}')`,
    ),
    true,
  );
  assert.equal(
    hasHostFamilyPath(
      "deepLinkAndroidSource('FoundationDeepLinkInboxCodecV1.kt')",
    ),
    false,
  );
});

test("DeepLink executable consumers contain no hardcoded host family paths", () => {
  const files = ["tests", "packages/tooling/tests", "apps/mobile/scripts"]
    .flatMap((directory) => sourceFiles(path.join(repository, directory)))
    .filter(
      (file) =>
        file !==
        fileURLToPath(
          new URL("./deeplink-native-sources.mjs", import.meta.url),
        ),
    );
  const violations = files
    .filter((file) => hasHostFamilyPath(fs.readFileSync(file, "utf8")))
    .map((file) => path.relative(repository, file));
  assert.deepEqual(
    violations,
    [],
    `Host paths must use the exact DeepLink source map: ${violations.join(", ")}`,
  );
  console.log(
    JSON.stringify({
      deepLinkGuard: {
        scannedFiles: files.length,
        violations: violations.length,
      },
    }),
  );
});
