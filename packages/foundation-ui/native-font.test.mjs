import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { diagnosticFont } from "./src/native-font.ts";
const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../..",
  ),
  iosRoot = path.join(root, "apps/mobile/ios"),
  androidAssets = path.join(
    root,
    "apps/mobile/android/app/src/main/assets/fonts",
  ),
  iosResources = path.join(iosRoot, "Boilerplate/Resources");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const parse = (file) => {
  const result = spawnSync(
    "/usr/bin/plutil",
    ["-convert", "json", "-o", "-", file],
    { encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024 },
  );
  assert.equal(result.status, 0, result.stderr || String(result.error));
  return JSON.parse(result.stdout);
};
const runtimeGate =
  '/bin/sh "$SRCROOT/scripts/native-runtime-compatibility.sh"';
function fontSubphase(phase) {
  // This unit exercises only the actual font subphase. Require the real runtime
  // guard first; a separate negative case executes the complete original phase.
  const prefix = "set -eu\n" + runtimeGate + "\n";
  assert.ok(
    phase.shellScript.startsWith(prefix),
    "Runtime gate must precede font copies",
  );
  assert.equal(
    phase.shellScript.split(runtimeGate).length - 1,
    1,
    "Unique runtime gate required",
  );
  return "set -eu\n" + phase.shellScript.slice(prefix.length);
}
function fontEnvironment(configuration, bundle) {
  return {
    // Preserve the real toolchain home without inheriting signing/build inputs.
    HOME: process.env.HOME ?? os.homedir(),
    ...(process.env.FOUNDATION_NODE24_HOME
      ? { FOUNDATION_NODE24_HOME: process.env.FOUNDATION_NODE24_HOME }
      : {}),
    CONFIGURATION: configuration,
    SRCROOT: iosRoot,
    TARGET_BUILD_DIR: path.dirname(bundle),
    UNLOCALIZED_RESOURCES_FOLDER_PATH: path.basename(bundle),
    PATH: "/usr/bin:/bin",
  };
}
function registrationGraph(project, infoByPath) {
  const objects = project.objects,
    projectObject = objects[project.rootObject],
    apps = projectObject.targets
      .map((id) => objects[id])
      .filter(
        (value) =>
          value.isa === "PBXNativeTarget" &&
          value.name === "Boilerplate" &&
          value.productType === "com.apple.product-type.application",
      );
  assert.equal(apps.length, 1, "Unique main App target required");
  const target = apps[0];
  const connected = target.buildPhases.map((id) => objects[id]);
  const phases = connected.filter(
    (value) => value.isa === "PBXResourcesBuildPhase",
  );
  assert.equal(phases.length, 1, "Main App resource phase required");
  assert.equal(Number(phases[0].buildActionMask), 2147483647);
  assert.equal(Number(phases[0].runOnlyForDeploymentPostprocessing), 0);
  const files = new Map();
  function walk(id, parent = iosRoot) {
    const object = objects[id];
    if (!object) return;
    if (object.sourceTree && object.sourceTree !== "<group>") return;
    if (object.isa === "PBXGroup") {
      const directory = path.resolve(parent, object.path ?? "");
      for (const child of object.children ?? []) walk(child, directory);
    } else if (object.isa === "PBXFileReference" && object.path)
      files.set(id, path.resolve(parent, object.path));
  }
  walk(projectObject.mainGroup);
  const resources = phases[0].files.map((id) => {
    assert.equal(objects[id]?.isa, "PBXBuildFile");
    return files.get(objects[id].fileRef);
  });
  const expected = [diagnosticFont.filename, diagnosticFont.licenseFilename];
  // PBXResourcesBuildPhase applies to every configuration. Diagnostic assets
  // must therefore be owned by the conditional phase rather than leak into Production.
  for (const file of expected)
    assert.equal(
      resources.filter((resource) => resource === path.join(iosResources, file))
        .length,
      0,
      "Diagnostic resources must not be copied unconditionally: " + file,
    );
  const fontPhases = connected.filter(
    (value) =>
      value.isa === "PBXShellScriptBuildPhase" &&
      value.name === "Internal diagnostic fonts",
  );
  assert.equal(
    fontPhases.length,
    1,
    "Unique attached conditional font phase required",
  );
  const fontPhase = fontPhases[0];
  assert.equal(Number(fontPhase.buildActionMask), 2147483647);
  assert.equal(Number(fontPhase.runOnlyForDeploymentPostprocessing), 0);
  assert.equal(Number(fontPhase.alwaysOutOfDate), 1);
  assert.equal(fontPhase.shellPath, "/bin/sh");
  for (const file of expected)
    assert.equal(
      fontPhase.shellScript.split(file).length - 1,
      1,
      "Conditional phase must copy exact font/license once: " + file,
    );
  const configurations = objects[
    target.buildConfigurationList
  ].buildConfigurations.map((id) => objects[id]);
  assert.deepEqual(configurations.map((value) => value.name).sort(), [
    "Debug",
    "Production",
    "Release",
  ]);
  const copyScript = fontSubphase(fontPhase);
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation font graph "),
  );
  try {
    for (const configuration of configurations) {
      const production = configuration.name === "Production";
      const infoPath = production
        ? "Boilerplate/Info.Production.plist"
        : "Boilerplate/Info.plist";
      assert.equal(
        configuration.buildSettings.INFOPLIST_FILE,
        infoPath,
        "Configuration must select its actual font-registration plist",
      );
      const info = infoByPath[infoPath];
      assert.ok(info, "Actual configuration plist required: " + infoPath);
      if (production)
        assert.equal(
          Object.hasOwn(info, "UIAppFonts"),
          false,
          "Production must not register diagnostic fonts",
        );
      else {
        assert.ok(
          Array.isArray(info.UIAppFonts),
          "Internal UIAppFonts array required",
        );
        assert.equal(
          info.UIAppFonts.filter((font) => font === diagnosticFont.filename)
            .length,
          1,
          "Font registration must match copied bundle name",
        );
      }
      const bundle = path.join(
        directory,
        configuration.name,
        "Boilerplate.app",
      );
      fs.mkdirSync(bundle, { recursive: true });
      const copied = spawnSync(fontPhase.shellPath, ["-c", copyScript], {
        encoding: "utf8",
        timeout: 10000,
        env: fontEnvironment(configuration.name, bundle),
      });
      assert.equal(copied.status, 0, copied.stderr || String(copied.error));
      assert.deepEqual(
        fs.readdirSync(bundle).sort(),
        production ? [] : expected.slice().sort(),
        production
          ? "Production must exclude diagnostic font/license"
          : "Internal configuration must copy exact font/license once",
      );
      if (!production)
        for (const file of expected) {
          assert.equal(
            fs.lstatSync(path.join(bundle, file)).isSymbolicLink(),
            false,
          );
          assert.deepEqual(
            fs.readFileSync(path.join(bundle, file)),
            fs.readFileSync(path.join(iosResources, file)),
            "Copied font/license bytes must remain exact",
          );
        }
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
  return {
    resources,
    phases: phases[0],
    fontPhase,
    objects,
    target,
    configurations,
  };
}
function actualInfo() {
  return Object.fromEntries(
    ["Boilerplate/Info.plist", "Boilerplate/Info.Production.plist"].map(
      (file) => [file, parse(path.join(iosRoot, file))],
    ),
  );
}

test("Android and iOS native font and OFL resources preserve the reviewed original bytes", () => {
  const originals = [
    [diagnosticFont.filename, "StintUltraCondensed-Regular.ttf"],
    [diagnosticFont.licenseFilename, "OFL.txt"],
  ];
  const source = JSON.parse(
    fs.readFileSync(
      path.join(root, "packages/foundation-ui/assets/sources.json"),
      "utf8",
    ),
  );
  for (const [name, original] of originals) {
    const bytes = fs.readFileSync(
      path.join(root, "packages/foundation-ui/assets", original),
    );
    assert.equal(sha(bytes), source.files[original].sha256);
    for (const folder of [androidAssets, iosResources]) {
      const file = path.join(folder, name),
        stat = fs.lstatSync(file);
      assert.ok(stat.isFile() && !stat.isSymbolicLink());
      assert.deepEqual(fs.readFileSync(file), bytes);
      assert.equal(stat.size, source.files[original].size);
    }
  }
});
test("static family names match actual font metadata and Android native asset naming", () => {
  const metadata = fs.readFileSync(
      path.join(root, "packages/foundation-ui/assets/METADATA.pb"),
      "utf8",
    ),
    postScriptName = /post_script_name: "([^"]+)"/.exec(metadata)?.[1];
  assert.equal(diagnosticFont.ios.family, postScriptName);
  assert.equal(diagnosticFont.android.family + ".ttf", diagnosticFont.filename);
  assert.equal(diagnosticFont.ios.bundleResource, diagnosticFont.filename);
  assert.equal(
    diagnosticFont.android.assetDirectory,
    path.basename(androidAssets),
  );
  assert.equal(diagnosticFont.scriptScope, "latin-diagnostic-only");
  assert.equal(Object.hasOwn(diagnosticFont, "runtimeVerified"), false);
});
test(
  "actual main App font subphase copies exact font/license for Debug/Release and excludes both from Production",
  { skip: process.platform !== "darwin" },
  () => {
    registrationGraph(
      parse(path.join(iosRoot, "Boilerplate.xcodeproj/project.pbxproj")),
      actualInfo(),
    );
  },
);
test(
  "configuration checker rejects detached conditional copies, missing license, duplicates and Production leaks",
  { skip: process.platform !== "darwin" },
  () => {
    const original = parse(
        path.join(iosRoot, "Boilerplate.xcodeproj/project.pbxproj"),
      ),
      info = actualInfo();
    for (const filename of [
      diagnosticFont.filename,
      diagnosticFont.licenseFilename,
    ]) {
      const project = structuredClone(original),
        graph = registrationGraph(project, info);
      graph.fontPhase.shellScript = graph.fontPhase.shellScript
        .split("\n")
        .filter((line) => !line.includes(filename))
        .join("\n");
      assert.throws(
        () => registrationGraph(project, info),
        /copy exact font\/license/,
      );
    }
    const wrongInfo = structuredClone(info);
    wrongInfo["Boilerplate/Info.plist"].UIAppFonts = ["wrong-font.ttf"];
    assert.throws(() => registrationGraph(original, wrongInfo), /must match/);
    const productionInfo = structuredClone(info);
    productionInfo["Boilerplate/Info.Production.plist"].UIAppFonts = [
      diagnosticFont.filename,
    ];
    assert.throws(
      () => registrationGraph(original, productionInfo),
      /Production must not register/,
    );
    const disconnected = structuredClone(original),
      graph = registrationGraph(disconnected, info);
    graph.target.buildPhases = graph.target.buildPhases.filter(
      (id) => graph.objects[id].isa !== "PBXResourcesBuildPhase",
    );
    assert.throws(
      () => registrationGraph(disconnected, info),
      /resource phase/,
    );
    const detachedPhase = structuredClone(original),
      detachedGraph = registrationGraph(detachedPhase, info);
    detachedGraph.target.buildPhases = detachedGraph.target.buildPhases.filter(
      (id) => detachedGraph.objects[id] !== detachedGraph.fontPhase,
    );
    assert.throws(
      () => registrationGraph(detachedPhase, info),
      /attached conditional font phase/,
    );
    const duplicatePhase = structuredClone(original),
      duplicateGraph = registrationGraph(duplicatePhase, info);
    duplicateGraph.target.buildPhases.push(
      duplicateGraph.target.buildPhases.find(
        (id) => duplicateGraph.objects[id] === duplicateGraph.fontPhase,
      ),
    );
    assert.throws(
      () => registrationGraph(duplicatePhase, info),
      /conditional font phase/,
    );
    const unguarded = structuredClone(original),
      unguardedGraph = registrationGraph(unguarded, info);
    unguardedGraph.fontPhase.shellScript =
      unguardedGraph.fontPhase.shellScript.replace(
        'if [ "$CONFIGURATION" != "Production" ]; then',
        "if true; then",
      );
    assert.throws(
      () => registrationGraph(unguarded, info),
      /Production must exclude/,
    );
    const unconditional = structuredClone(original),
      unconditionalGraph = registrationGraph(unconditional, info);
    const fontID = Object.keys(unconditionalGraph.objects).find(
      (id) =>
        unconditionalGraph.objects[id].isa === "PBXFileReference" &&
        unconditionalGraph.objects[id].path ===
          "Boilerplate/Resources/" + diagnosticFont.filename,
    );
    assert.ok(fontID);
    unconditionalGraph.objects.FOUNDATION_TEST_DUPLICATE = {
      isa: "PBXBuildFile",
      fileRef: fontID,
    };
    unconditionalGraph.phases.files.push("FOUNDATION_TEST_DUPLICATE");
    assert.throws(
      () => registrationGraph(unconditional, info),
      /must not be copied unconditionally/,
    );
    const detached = structuredClone(original);
    detached.objects[detached.rootObject].targets = detached.objects[
      detached.rootObject
    ].targets.filter((id) => detached.objects[id].name !== "Boilerplate");
    assert.throws(
      () => registrationGraph(detached, info),
      /Unique main App target/,
    );
  },
);

test(
  "complete actual font phase fails closed at the runtime gate without actual Xcode inputs",
  { skip: process.platform !== "darwin" },
  () => {
    const project = parse(
      path.join(iosRoot, "Boilerplate.xcodeproj/project.pbxproj"),
    );
    const graph = registrationGraph(project, actualInfo());
    const directory = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation font runtime gate "),
    );
    const bundle = path.join(directory, "Boilerplate.app");
    fs.mkdirSync(bundle);
    try {
      const result = spawnSync(
        graph.fontPhase.shellPath,
        ["-c", graph.fontPhase.shellScript],
        {
          encoding: "utf8",
          timeout: 10000,
          env: fontEnvironment("Debug", bundle),
        },
      );
      assert.notEqual(
        result.status,
        0,
        "Missing build inputs must not bypass runtime qualification",
      );
      assert.match(
        result.stderr,
        /Missing actual Xcode build setting PRODUCT_BUNDLE_IDENTIFIER/,
      );
      assert.deepEqual(
        fs.readdirSync(bundle),
        [],
        "Runtime guard failure must precede any font copy",
      );
      for (const mutation of [
        graph.fontPhase.shellScript.replace(runtimeGate + "\n", ""),
        graph.fontPhase.shellScript.replace(runtimeGate + "\n", "") +
          runtimeGate +
          "\n",
        graph.fontPhase.shellScript + runtimeGate + "\n",
      ])
        assert.throws(
          () => fontSubphase({ ...graph.fontPhase, shellScript: mutation }),
          /Runtime gate|Unique runtime gate/,
        );
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  },
);
