import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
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
function registrationGraph(project, info) {
  const objects = project.objects,
    projectObject = objects[project.rootObject],
    app = projectObject.targets
      .map((id) => objects[id])
      .filter(
        (v) =>
          v.isa === "PBXNativeTarget" &&
          v.name === "Boilerplate" &&
          v.productType === "com.apple.product-type.application",
      );
  assert.equal(app.length, 1, "Unique main App target required");
  const target = app[0],
    phases = target.buildPhases
      .map((id) => objects[id])
      .filter((v) => v.isa === "PBXResourcesBuildPhase");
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
  for (const file of [diagnosticFont.filename, diagnosticFont.licenseFilename])
    assert.equal(
      resources.filter((p) => p === path.join(iosResources, file)).length,
      1,
      "Main target must copy exact font/license once: " + file,
    );
  const configurations = objects[
    target.buildConfigurationList
  ].buildConfigurations.map((id) => objects[id]);
  assert.ok(configurations.length > 0);
  for (const configuration of configurations)
    assert.equal(
      configuration.buildSettings.INFOPLIST_FILE,
      "Boilerplate/Info.plist",
    );
  assert.ok(Array.isArray(info.UIAppFonts), "UIAppFonts array required");
  assert.equal(
    info.UIAppFonts.filter((font) => font === diagnosticFont.filename).length,
    1,
    "Font registration must match copied bundle name",
  );
  return { resources, phases: phases[0], objects, target };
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
  "actual plutil-parsed main App resource graph and UIAppFonts register exact native font/license",
  { skip: process.platform !== "darwin" },
  () => {
    registrationGraph(
      parse(path.join(iosRoot, "Boilerplate.xcodeproj/project.pbxproj")),
      parse(path.join(iosRoot, "Boilerplate/Info.plist")),
    );
  },
);
test(
  "configuration checker rejects disconnected Resources entries, missing license and mismatched font registration",
  { skip: process.platform !== "darwin" },
  () => {
    const original = parse(
        path.join(iosRoot, "Boilerplate.xcodeproj/project.pbxproj"),
      ),
      info = parse(path.join(iosRoot, "Boilerplate/Info.plist"));
    for (const filename of [
      diagnosticFont.filename,
      diagnosticFont.licenseFilename,
    ]) {
      const project = structuredClone(original),
        graph = registrationGraph(project, info),
        buildID = graph.phases.files.find((id) =>
          graph.objects[graph.objects[id]?.fileRef]?.path?.endsWith(
            "/" + filename,
          ),
        );
      graph.phases.files = graph.phases.files.filter((id) => id !== buildID);
      assert.throws(
        () => registrationGraph(project, info),
        /copy exact font\/license/,
      );
    }
    const wrongInfo = structuredClone(info);
    wrongInfo.UIAppFonts = ["wrong-font.ttf"];
    assert.throws(() => registrationGraph(original, wrongInfo), /must match/);
    const disconnected = structuredClone(original),
      graph = registrationGraph(disconnected, info);
    graph.target.buildPhases = graph.target.buildPhases.filter(
      (id) => graph.objects[id].isa !== "PBXResourcesBuildPhase",
    );
    assert.throws(
      () => registrationGraph(disconnected, info),
      /resource phase/,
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
