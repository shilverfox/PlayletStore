import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { generateProject, parseArguments } from "./create-project.mjs";
async function seedSwiftUI(root) {
  const rn = path.join(root, "apps/mobile/node_modules/react-native");
  await fs.mkdir(rn, { recursive: true });
  await fs.writeFile(path.join(rn, "package.json"), '{"version":"0.84.0"}');
  for (const relative of ["scripts/replace-rncore-version.js", "third-party-podspecs/replace_dependencies_version.js"]) {
    const target = path.join(rn, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(new URL("./fixtures/rn084-prebuilt-cache/" + path.basename(relative), import.meta.url), target);
  }
  for (const name of ["RCTSwiftUI", "RCTSwiftUIWrapper"]) {
    const directory = path.join(rn, "ReactApple", name);
    await fs.mkdir(directory, { recursive: true });
    await fs.copyFile(new URL(`./fixtures/rn084-swiftui/${name}.podspec`, import.meta.url), path.join(directory, name + ".podspec"));
  }
}
async function fixture(t) {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(tmpdir(), "generator-")),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  await fs.mkdir(source);
  const put = async (p, s) => {
    await fs.mkdir(path.dirname(path.join(source, p)), { recursive: true });
    await fs.writeFile(path.join(source, p), s);
  };
  for (const file of ["patch-react-native-swiftui.mjs", "react-native-084-swiftui.patch.json", "patch-react-native-prebuilt-cache.mjs", "react-native-084-prebuilt-cache.patch.json"])
    await put("packages/tooling/" + file, await fs.readFile(new URL("./" + file, import.meta.url), "utf8"));
  for (const [p, s] of Object.entries({
    "package.json": '{"name":"old"}',
    "apps/mobile/package.json":
      '{"name":"old","dependencies":{"react":"19.2.3"}}',
    "apps/mobile/yarn.lock": "# lock",
    "apps/mobile/android/app/build.gradle": 'namespace "com.boilerplate"',
    "apps/mobile/android/app/src/main/java/com/boilerplate/MainActivity.kt":
      "package com.boilerplate",
    "apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj":
      'PRODUCT_BUNDLE_IDENTIFIER = "old";\nDEVELOPMENT_TEAM = SECRET;\nFOUNDATION_INTERNAL_HOST = YES;',
    "apps/harmony/package-lock.json": "{}",
    "apps/harmony/harmony/AppScope/app.json5":
      '{"bundleName":"com.playlet.foundation.harmony"}',
    "apps/mobile/src/foundation/configFixture.json": JSON.stringify({
      enabled: true,
      publicKey: "old-key",
      publicKeys: { test: "old-key" },
      runtimeIds: { android: "android:sha256:" + "a".repeat(64) },
      environment: "development",
    }),
    "apps/mobile/UPSTREAM-LICENSE": "upstream license",
    "apps/mobile/node_modules/private.txt": "SECRET",
    "artifacts/private.key": "SECRET",
  }))
    await put(p, s);
  const options = {
    source,
    target: path.join(root, "output"),
    name: "sample-app",
    androidId: "com.example.android",
    iosId: "com.example.ios",
    harmonyId: "com.example.harmony",
    environment: "production",
  };
  return { root, put, options };
}
test("three native identities, disabled trust, licenses, locks and canonical source version", async (t) => {
  const f = await fixture(t);
  const result = await generateProject(f.options);
  assert.match(result.templateVersion, /^sha256:[a-f0-9]{64}$/);
  assert.equal(
    await fs.readFile(
      path.join(
        result.directory,
        "apps/mobile/android/app/src/main/java/com/example/android/MainActivity.kt",
      ),
      "utf8",
    ),
    "package com.example.android",
  );
  const pbx = await fs.readFile(
    path.join(
      result.directory,
      "apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj",
    ),
    "utf8",
  );
  assert.match(pbx, /com.example.ios/);
  assert.doesNotMatch(pbx, /SECRET|= YES/);
  const config = JSON.parse(
    await fs.readFile(
      path.join(
        result.directory,
        "apps/mobile/src/foundation/configFixture.json",
      ),
    ),
  );
  assert.equal(config.enabled, false);
  assert.equal(config.publicKey, "");
  assert.deepEqual(config.publicKeys, {});
  assert.equal(config.runtimeIds.android, "");
  assert.equal(
    await fs.readFile(
      path.join(result.directory, "apps/mobile/UPSTREAM-LICENSE"),
      "utf8",
    ),
    "upstream license",
  );
  await assert.rejects(fs.stat(path.join(result.directory, "artifacts")));
  await assert.rejects(
    fs.stat(path.join(result.directory, "apps/mobile/node_modules")),
  );
});
test("strict arguments and existing destination are never overwritten", async (t) => {
  const f = await fixture(t);
  assert.throws(() => parseArguments(["--name", "a", "--unknown", "x"]));
  await fs.mkdir(f.options.target);
  await fs.writeFile(path.join(f.options.target, "owned-by-user"), "keep");
  await assert.rejects(generateProject(f.options), /destination-exists/);
  assert.equal(
    await fs.readFile(path.join(f.options.target, "owned-by-user"), "utf8"),
    "keep",
  );
  await assert.rejects(
    generateProject({
      ...f.options,
      target: path.join(f.options.source, "nested"),
    }),
    /overlapping/,
  );
});
test("symlink template and parent reject; source change cleans only owned temporary", async (t) => {
  const f = await fixture(t);
  await fs.symlink(f.root, path.join(f.options.source, "apps/mobile/link"));
  await assert.rejects(generateProject(f.options), /template-symlink/);
  await fs.unlink(path.join(f.options.source, "apps/mobile/link"));
  await assert.rejects(
    generateProject(f.options, {
      afterSnapshot: () =>
        f.put("apps/mobile/package.json", '{"changed":true}'),
    }),
    /source-changed/,
  );
  assert.deepEqual((await fs.readdir(f.root)).sort(), ["source"]);
  const linked = path.join(f.root, "linked");
  await fs.symlink(f.root, linked);
  await assert.rejects(
    generateProject({ ...f.options, target: path.join(linked, "out") }),
    /symlink-path/,
  );
});
test("unknown embedded trust is rejected rather than silently inherited", async (t) => {
  const f = await fixture(t);
  await f.put("apps/mobile/credential.txt", "-----BEGIN PRIVATE KEY-----");
  await assert.rejects(generateProject(f.options), /embedded-trust-material/);
  assert.deepEqual(await fs.readdir(f.root), ["source"]);
});

test("direct dependency ranges pin to exact locked versions with matching yarn selectors", async (t) => {
  const f = await fixture(t);
  await f.put(
    "apps/mobile/package.json",
    JSON.stringify({ dependencies: { react: "^19.2.0" } }),
  );
  await f.put(
    "apps/mobile/yarn.lock",
    'react@^19.2.0:\n  version "19.2.3"\n  resolved "https://registry.example/react.tgz"\n',
  );
  const out = await generateProject(f.options);
  const manifest = JSON.parse(
    await fs.readFile(path.join(out.directory, "apps/mobile/package.json")),
  );
  assert.equal(manifest.dependencies.react, "19.2.3");
  assert.match(
    await fs.readFile(
      path.join(out.directory, "apps/mobile/yarn.lock"),
      "utf8",
    ),
    /react@19.2.3/,
  );
});

test("starter avoids diagnostics and locked native dependency patch is explicit/idempotent", async (t) => {
  const f = await fixture(t);
  await f.put("apps/mobile/index.js", "import App from './src/App';");
  await f.put(
    "packages/tooling/create-project-prepare.mjs",
    await fs.readFile(
      new URL("./create-project-prepare.mjs", import.meta.url),
      "utf8",
    ),
  );
  const result = await generateProject(f.options);
  await seedSwiftUI(result.directory);
  assert.match(
    await fs.readFile(
      path.join(result.directory, "apps/mobile/index.js"),
      "utf8",
    ),
    /GeneratedStarter/,
  );
  const starter = await fs.readFile(
    path.join(result.directory, "apps/mobile/src/GeneratedStarter.tsx"),
    "utf8",
  );
  assert.doesNotMatch(starter, /ModuleLab|Diagnostics|loadRemote/);
  assert.match(starter, /markHostReady/);
  const mod = path.join(
    result.directory,
    "apps/mobile/node_modules/react-native-reanimated",
  );
  await fs.mkdir(path.join(mod, "android"), { recursive: true });
  await fs.writeFile(path.join(mod, "package.json"), '{"version":"4.2.2"}');
  await fs.writeFile(
    path.join(mod, "android/CMakeLists.txt"),
    "${REACT_NATIVE_WORKLETS_DIR}/android/build/intermediates/cmake/${BUILD_TYPE}/obj/${ANDROID_ABI}/libworklets.so",
  );
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const run = promisify(execFile);
  const script = path.join(
    result.directory,
    "packages/tooling/create-project-prepare.mjs",
  );
  const generatedPackage = JSON.parse(await fs.readFile(path.join(result.directory, "apps/mobile/package.json"), "utf8"));
  const rootPackage = JSON.parse(await fs.readFile(new URL("../../apps/mobile/package.json", import.meta.url), "utf8"));
  assert.equal(generatedPackage.scripts.postinstall, rootPackage.scripts.postinstall);
  const [executable, ...args] = generatedPackage.scripts.postinstall.split(" ");
  assert.equal(executable, "node");
  await run(process.execPath, args, { cwd: path.join(result.directory, "apps/mobile") });
  await run(process.execPath, args, { cwd: path.join(result.directory, "apps/mobile") });
  assert.match(
    await fs.readFile(path.join(mod, "android/CMakeLists.txt"), "utf8"),
    /prefab_package/,
  );
  await fs.writeFile(path.join(mod, "package.json"), '{"version":"9.0.0"}');
  await assert.rejects(run(process.execPath, [script]), /Unreviewed/);
  await fs.writeFile(path.join(mod, "package.json"), '{"version":"4.2.2"}');
  await fs.writeFile(path.join(mod, "android/CMakeLists.txt"), "unreviewed CMake input");
  await assert.rejects(run(process.execPath, [script]), /Unexpected Reanimated CMake input/);
  assert.equal(await fs.readFile(path.join(mod, "android/CMakeLists.txt"), "utf8"), "unreviewed CMake input");
});

test("Pod audit permits reviewed relocation/SwiftUI checksums and restores lock on dependency drift", async (t) => {
  const f = await fixture(t);
  await f.put(
    "packages/tooling/create-project-pods.mjs",
    await fs.readFile(
      new URL("./create-project-pods.mjs", import.meta.url),
      "utf8",
    ),
  );
  const out = await generateProject(f.options);
  await seedSwiftUI(out.directory);
  const ios = path.join(out.directory, "apps/mobile/ios");
  const before =
    "PODS:\n  - React (0.84.0)\nSPEC CHECKSUMS:\n  hermes-engine: " +
    "a".repeat(40) +
    "\n  RCTSwiftUI: 96986e49a4fdc2c2103929dee2641e1b57edf33d\n  RCTSwiftUIWrapper: 55e482219b78c2c652123fea845a6b1716fa97e7\n";
  await fs.writeFile(path.join(ios, "Podfile.lock"), before);
  const bin = path.join(f.root, "bin");
  await fs.mkdir(bin);
  const command = path.join(bin, "pod");
  const script = path.join(
    out.directory,
    "packages/tooling/create-project-pods.mjs",
  );
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const run = promisify(execFile);
  const env = {
    ...process.env,
    PATH:
      path.dirname(process.execPath) +
      path.delimiter +
      bin +
      path.delimiter +
      process.env.PATH,
  };
  await fs.writeFile(
    command,
    "#!" +
      process.execPath +
      '\nrequire("fs").writeFileSync("Podfile.lock",' +
      JSON.stringify(before.replace("a".repeat(40), "b".repeat(40)).replace("96986e49a4fdc2c2103929dee2641e1b57edf33d", "79526ed910962bd236c9c467c3c6cedebd42b730").replace("55e482219b78c2c652123fea845a6b1716fa97e7", "5b57495215d138eabef32a08eb70282221f1e3db")) +
      ");",
    { mode: 0o700 },
  );
  await run(process.execPath, [script], { env });
  const normalized = await fs.readFile(path.join(ios, "Podfile.lock"), "utf8");
  for (const drift of [
    normalized.replace("79526ed910962bd236c9c467c3c6cedebd42b730", "f".repeat(40)),
    normalized.replace(/  RCTSwiftUIWrapper:.*\n/, ""),
  ]) {
    await fs.writeFile(command, "#!" + process.execPath +
      '\nrequire("fs").writeFileSync("Podfile.lock",' + JSON.stringify(drift) + ");", { mode: 0o700 });
    await assert.rejects(run(process.execPath, [script], { env }), /SwiftUI podspec checksum/);
    assert.equal(await fs.readFile(path.join(ios, "Podfile.lock"), "utf8"), normalized);
  }

  await fs.writeFile(
    command,
    "#!" +
      process.execPath +
      '\nrequire("fs").writeFileSync("Podfile.lock",' +
      JSON.stringify(normalized.replace("0.84.0", "9.0.0")) +
      ");",
    { mode: 0o700 },
  );
  await assert.rejects(
    run(process.execPath, [script], { env }),
    /Unexpected Podfile.lock/,
  );
  assert.equal(
    await fs.readFile(path.join(ios, "Podfile.lock"), "utf8"),
    normalized,
  );
});

test("independent Storage JNI symbols remain stable across host identities", async (t) => {
  const f = await fixture(t);
  const source = await fs.readFile(
    new URL(
      "../../packages/foundation-native-storage/android/src/main/cpp/FoundationFileTransactions.cpp",
      import.meta.url,
    ),
    "utf8",
  );
  await f.put(
    "packages/foundation-native-storage/android/src/main/cpp/FoundationFileTransactions.cpp",
    source,
  );
  const out = await generateProject({
    ...f.options,
    androidId: "com.example_app.native_probe",
  });
  const cpp = await fs.readFile(
    path.join(
      out.directory,
      "packages/foundation-native-storage/android/src/main/cpp/FoundationFileTransactions.cpp",
    ),
    "utf8",
  );
  assert.match(
    cpp,
    /Java_org_foundation_storage_FoundationFileTransactions_moveNoReplace\(/,
  );
  assert.doesNotMatch(cpp, /Java_com_boilerplate_/);
  assert.equal(
    await fs.readFile(
      path.join(
        out.directory,
        "apps/mobile/android/app/src/main/java/com/example_app/native_probe/MainActivity.kt",
      ),
      "utf8",
    ),
    "package com.example_app.native_probe",
  );
});

test("manifest tooling dependency closure is copied without internal signing scripts", async (t) => {
  const f = await fixture(t);
  for (const name of [
    "generate-module-manifests.mjs",
    "runtime-baseline.mjs",
    "check-module-manifests.mjs",
    "module-definitions.mjs",
    "host-module-declarations.mjs",
    "host-acceptance.mjs",
    "compile-host-acceptance.mjs",
    "module-build-receipt.mjs",
    "create-module.mjs",
    "sign-ios-simulator.mjs",
  ])
    await f.put("packages/tooling/" + name, "export {};");
  const out = await generateProject(f.options);
  for (const name of [
    "generate-module-manifests.mjs",
    "runtime-baseline.mjs",
    "check-module-manifests.mjs",
    "module-definitions.mjs",
    "host-module-declarations.mjs",
    "host-acceptance.mjs",
    "compile-host-acceptance.mjs",
    "module-build-receipt.mjs",
    "create-module.mjs",
  ])
    assert.equal(
      await fs.readFile(
        path.join(out.directory, "packages/tooling", name),
        "utf8",
      ),
      "export {};",
    );
  await assert.rejects(
    fs.stat(
      path.join(out.directory, "packages/tooling/sign-ios-simulator.mjs"),
    ),
  );
  const manifest = JSON.parse(
    await fs.readFile(path.join(out.directory, "package.json"), "utf8"),
  );
  assert.equal(
    manifest.scripts["modules:manifest"],
    "node packages/tooling/generate-module-manifests.mjs",
  );
  assert.equal(manifest.scripts['modules:create'],'node packages/tooling/create-module.mjs');
});

test('authored Harmony fonts and license copy; generated bundle/images do not; font symlinks reject',async t=>{
  const f=await fixture(t),base='apps/harmony/harmony/entry/src/main/resources/rawfile/';
  await f.put(base+'fonts/sample.ttf',Buffer.from([0,1,0,0]));await f.put(base+'fonts/OFL.txt','license');
  await f.put(base+'modules/a.bundle.js','generated');await f.put(base+'assets/image.png','generated');
  const out=await generateProject(f.options);
  assert.deepEqual(await fs.readFile(path.join(out.directory,base+'fonts/sample.ttf')),Buffer.from([0,1,0,0]));
  assert.equal(await fs.readFile(path.join(out.directory,base+'fonts/OFL.txt'),'utf8'),'license');
  await assert.rejects(fs.stat(path.join(out.directory,base+'modules/a.bundle.js')));await assert.rejects(fs.stat(path.join(out.directory,base+'assets/image.png')));
  await fs.unlink(path.join(f.options.source,base+'fonts/OFL.txt'));await fs.symlink(f.root,path.join(f.options.source,base+'fonts/OFL.txt'));
  await assert.rejects(generateProject({...f.options,target:path.join(f.root,'second')}),/template-symlink/);
});

test("unknown or duplicate initial SwiftUI lock checksums cause zero pod execution and zero dependency mutation", async (t) => {
  const f = await fixture(t);
  await f.put("packages/tooling/create-project-pods.mjs", await fs.readFile(new URL("./create-project-pods.mjs", import.meta.url), "utf8"));
  const out = await generateProject(f.options);
  await seedSwiftUI(out.directory);
  const ios = path.join(out.directory, "apps/mobile/ios"), lock = path.join(ios, "Podfile.lock");
  const names = ["RCTSwiftUI", "RCTSwiftUIWrapper"];
  const specFiles = names.map((name) => path.join(out.directory, "apps/mobile/node_modules/react-native/ReactApple", name, name + ".podspec"));
  const specsBefore = await Promise.all(specFiles.map((file) => fs.readFile(file)));
  const bin = path.join(f.root, "bin"), marker = path.join(f.root, "pod-called");
  await fs.mkdir(bin);
  await fs.writeFile(path.join(bin, "pod"), "#!" + process.execPath + '\nrequire("fs").writeFileSync(' + JSON.stringify(marker) + ',"called");', { mode: 0o700 });
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const run = promisify(execFile);
  const known = "SPEC CHECKSUMS:\n  RCTSwiftUI: 96986e49a4fdc2c2103929dee2641e1b57edf33d\n  RCTSwiftUIWrapper: 55e482219b78c2c652123fea845a6b1716fa97e7\n";
  for (const before of [
    known.replace("96986e49a4fdc2c2103929dee2641e1b57edf33d", "f".repeat(40)),
    known + "  RCTSwiftUI: 96986e49a4fdc2c2103929dee2641e1b57edf33d\n",
  ]) {
    await fs.writeFile(lock, before);
    await assert.rejects(run(process.execPath, [path.join(out.directory, "packages/tooling/create-project-pods.mjs")], {
      env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH },
    }), /SwiftUI podspec checksum/);
    await assert.rejects(fs.stat(marker), { code: "ENOENT" });
    assert.equal(await fs.readFile(lock, "utf8"), before);
    assert.deepEqual(await Promise.all(specFiles.map((file) => fs.readFile(file))), specsBefore);
  }
});

test("native-debug development vectors and runners stay out of generated runtime", async (t) => {
  const f = await fixture(t);
  const dev = "packages/foundation-native-debug/test-tools";
  const oversized = Buffer.alloc(16 * 1024 * 1024 + 1, "x");
  const runtime = "export const nativeDebugRuntime = true;\n";
  await f.put(`${dev}/nested/development-vectors.json`, oversized);
  await f.put(`${dev}/NativeOnlyRunner.kt`, "// host-only native test runner\n");
  await f.put("packages/foundation-native-debug/src/index.ts", runtime);
  await f.put("packages/foundation-native-debug/test-tools-runtime/runtime.ts", runtime);
  await f.put("packages/another-package/test-tools/runtime.ts", runtime);
  const result = await generateProject(f.options);
  await assert.rejects(fs.stat(path.join(result.directory, dev)), { code: "ENOENT" });
  for (const relative of [
    "packages/foundation-native-debug/src/index.ts",
    "packages/foundation-native-debug/test-tools-runtime/runtime.ts",
    "packages/another-package/test-tools/runtime.ts",
  ])
    assert.equal(await fs.readFile(path.join(result.directory, relative), "utf8"), runtime);
  const receipt = JSON.parse(await fs.readFile(path.join(result.directory, "GENERATION.json"), "utf8"));
  for (const entries of [receipt.input, receipt.output]) {
    assert.equal(entries.some(([relative]) => relative === dev || relative.startsWith(dev + "/")), false);
    assert.equal(entries.some(([relative]) => relative === "packages/foundation-native-debug/src/index.ts"), true);
  }
  assert.equal((await fs.stat(path.join(f.options.source, dev, "nested/development-vectors.json"))).size, oversized.length);
});

test("oversized runtime input still rejects at the original 16MiB limit", async (t) => {
  const f = await fixture(t);
  await f.put("packages/foundation-native-debug/src/oversized-runtime.ts", Buffer.alloc(16 * 1024 * 1024 + 1, "x"));
  await assert.rejects(generateProject(f.options), /template-file-too-large/);
  await assert.rejects(fs.stat(f.options.target), { code: "ENOENT" });
  assert.deepEqual(await fs.readdir(f.root), ["source"]);
});
