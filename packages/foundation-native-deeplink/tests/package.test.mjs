import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const base = fileURLToPath(new URL("../", import.meta.url));
const root = fileURLToPath(new URL("../../../", import.meta.url));
const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const manifest = json(path.join(base, "package.json"));
const catalog = json(path.join(root, "foundation.packages.json")).packages.find(
  (item) => item.name === manifest.name,
);

test("DeepLink library exposes only native Android and iOS package metadata", () => {
  assert.equal(manifest.name, "@foundation/native-deeplink");
  assert.equal(manifest.version, catalog.version);
  assert.match(manifest.version, /^0\.1\.0-next\.(?:0|[1-9][0-9]*)$/);
  assert.equal(manifest.nativeOnly, true);
  assert.equal(catalog.nativeOnly, true);
  assert.deepEqual(manifest.platforms, ["android", "ios"]);
  assert.deepEqual(catalog.platforms, manifest.platforms);
  assert.deepEqual(manifest.exports, { "./package.json": "./package.json" });
  for (const field of ["main", "types", "bin", "codegenConfig"])
    assert.equal(manifest[field], undefined, field);
  assert.equal(fs.existsSync(path.join(base, "harmony")), false);
});

test("DeepLink publication whitelist is exact and excludes development inputs", () => {
  assert.equal(new Set(manifest.files).size, manifest.files.length);
  assert.deepEqual(
    [...manifest.files].sort(),
    [...catalog.nativeFiles, "README.md", "CHANGELOG.md"].sort(),
  );
  for (const file of manifest.files) {
    assert.doesNotMatch(
      file,
      /(?:tests|fixtures|artifacts|node_modules|\*|\.test\.)/,
    );
    assert.ok(fs.statSync(path.join(base, file)).isFile(), file);
  }
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), [
    "@foundation/native-session",
    "@foundation/native-storage",
  ]);
  const all = json(path.join(root, "foundation.packages.json")).packages;
  for (const [name, version] of Object.entries(manifest.dependencies)) {
    const dependency = all.find((item) => item.name === name);
    assert.ok(dependency, name);
    assert.equal(version, dependency.version, name + " catalog pin");
    assert.equal(
      version,
      json(path.join(root, dependency.directory, "package.json")).version,
      name + " actual published dependency",
    );
  }
});

test("DeepLink public native surface contains only facade declarations", () => {
  assert.deepEqual(catalog.nativeApiFiles, [
    "android/src/main/java/org/foundation/deeplink/NativeInbox.kt",
    "ios/FoundationNativeDeepLink.h",
  ]);
  const pod = fs.readFileSync(
    path.join(base, "FoundationNativeDeepLink.podspec"),
    "utf8",
  );
  assert.match(
    pod,
    /s\.public_header_files\s*=\s*'ios\/FoundationNativeDeepLink\.h'\s*\n/,
  );
  const privateLine = pod
    .split("s.private_header_files")[1]
    .split("s.frameworks")[0];
  const coreHeaders = catalog.nativeFiles.filter(
    (file) =>
      file.startsWith("ios/") &&
      file.endsWith(".h") &&
      file !== "ios/FoundationNativeDeepLink.h",
  );
  assert.equal(coreHeaders.length, 24);
  for (const file of coreHeaders)
    assert.ok(privateLine.includes(`'${file}'`), file);
  const header = fs.readFileSync(
    path.join(base, "ios/FoundationNativeDeepLink.h"),
    "utf8",
  );
  assert.doesNotMatch(
    header,
    /#(?:import|include)\s*["<]FoundationDeepLinkInbox/,
  );
});

test("live App links the sole DeepLink owner explicitly without Android autolinking", () => {
  const config = createRequire(import.meta.url)(
    path.join(base, "react-native.config.cjs"),
  );
  assert.equal(config.dependency.platforms.android, null);
  assert.match(
    fs.readFileSync(
      path.join(root, "apps/mobile/android/settings.gradle"),
      "utf8",
    ),
    /include\s+['"]:foundation-native-deeplink['"]/,
  );
  assert.match(
    fs.readFileSync(
      path.join(root, "apps/mobile/android/app/build.gradle"),
      "utf8",
    ),
    /implementation\s+project\(\s*['"]:foundation-native-deeplink['"]\s*\)/,
  );
  assert.match(
    fs.readFileSync(path.join(root, "apps/mobile/ios/Podfile"), "utf8"),
    /pod 'FoundationNativeDeepLink'/,
  );
  assert.doesNotMatch(
    fs.readFileSync(
      path.join(root, "apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj"),
      "utf8",
    ),
    /Foundation(?:DeepLinkInbox|SessionDeepLink)[^\n]* in Sources/,
  );
});
