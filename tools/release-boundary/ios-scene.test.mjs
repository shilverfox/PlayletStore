import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { iosFiles } from "../native-consumer/native-templates.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = path.join(root, "tools/release-boundary/fixtures/ios-scene");
function sourcePort(source) {
  // Compile actual authored control flow. Only SDK imports and executable entry
  // annotation change; UIKit/RN/Boot behavior is provided by explicit test ports.
  // FoundationNativeDeepLink is an import-only dependency of this scene host;
  // scene tests exercise no inbox API and make no DeepLink runtime claim.
  return (
    "import Foundation\nimport CoreGraphics\nimport Darwin\n" +
    source
      .replace(
        /^import (UIKit|React|React_RCTAppDelegate|ReactAppDependencyProvider|Darwin|FoundationNativeDeepLink)\s*$/gm,
        "",
      )
      .replace(/^@main\s*$/gm, "")
  );
}
function run(command, args, options = {}) {
  const value = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
    ...options,
  });
  assert.equal(
    value.status,
    0,
    [command, ...args].join(" ") + "\n" + value.stdout + "\n" + value.stderr,
  );
  return value.stdout;
}
function compileAndRun(files, harness) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-scene-contract-"),
  );
  try {
    const inputs = [path.join(fixtures, "UIKitReactPorts.swift")];
    for (const [name, content] of files) {
      const file = path.join(directory, name);
      fs.writeFileSync(file, sourcePort(content));
      inputs.push(file);
    }
    const main = path.join(directory, "main.swift");
    fs.copyFileSync(path.join(fixtures, harness), main);
    inputs.push(main);
    const executable = path.join(directory, "contract");
    run("/usr/bin/xcrun", [
      "--sdk",
      "macosx",
      "swiftc",
      "-swift-version",
      "5",
      "-module-name",
      "SceneContract",
      ...inputs,
      "-o",
      executable,
    ]);
    return run(executable, []);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test(
  "actual generated Swift thin shell preserves one scene owner and one RN root under reconnect/discard",
  { skip: process.platform !== "darwin" },
  () => {
    const generated = iosFiles("SceneConsumer", "org.example.sceneconsumer");
    const app = generated.get("ios/SceneConsumer/AppDelegate.swift");
    const scene = generated.get("ios/SceneConsumer/SceneDelegate.swift");
    assert.equal(typeof app, "string");
    assert.equal(
      typeof scene,
      "string",
      "generator must include the actual scene delegate",
    );
    const output = compileAndRun(
      [
        ["AppDelegate.swift", app],
        ["SceneDelegate.swift", scene],
      ],
      "TemplateHarness.swift",
    );
    assert.match(output, /PASS template:/);
  },
);

test(
  "actual main Swift host preserves Boot admission, recovery epochs, window ownership and developer URL boundaries",
  { skip: process.platform !== "darwin" },
  () => {
    const files = [
      "AppDelegate.swift",
      "FoundationSceneDelegate.swift",
      "FoundationSceneHostState.swift",
    ].map((name) => [
      name,
      fs.readFileSync(
        path.join(root, "apps/mobile/ios/Boilerplate", name),
        "utf8",
      ),
    ]);
    assert.match(compileAndRun(files, "MainHarness.swift"), /PASS main:/);
  },
);

function readPlist(file) {
  return JSON.parse(
    run("/usr/bin/plutil", ["-convert", "json", "-o", "-", file]),
  );
}
function assertScenePlist(plist, className) {
  assert.equal(
    plist.UIApplicationSceneManifest.UIApplicationSupportsMultipleScenes,
    false,
  );
  const scenes =
    plist.UIApplicationSceneManifest.UISceneConfigurations
      .UIWindowSceneSessionRoleApplication;
  assert.equal(scenes.length, 1);
  if (scenes[0].UISceneClassName !== undefined)
    assert.equal(scenes[0].UISceneClassName, "UIWindowScene");
  assert.equal(
    scenes[0].UISceneDelegateClassName,
    `$(PRODUCT_MODULE_NAME).${className}`,
  );
}
function assertTargetSources(project, targetName, expected) {
  const objects = project.objects;
  const target = Object.values(objects).find(
    (value) => value.isa === "PBXNativeTarget" && value.name === targetName,
  );
  assert.ok(target, `actual PBX target ${targetName}`);
  const filePaths = new Map();
  function visit(id, parent) {
    const object = objects[id];
    const resolved = path.posix.join(
      object.sourceTree === "SOURCE_ROOT" ? "" : parent,
      object.path ?? "",
    );
    if (object.isa === "PBXFileReference") filePaths.set(id, resolved);
    for (const child of object.children ?? []) visit(child, resolved);
  }
  visit(objects[project.rootObject].mainGroup, "");
  const paths = target.buildPhases
    .map((id) => objects[id])
    .filter((phase) => phase.isa === "PBXSourcesBuildPhase")
    .flatMap((phase) => phase.files)
    .map((id) => filePaths.get(objects[id].fileRef));
  for (const expectedFile of expected) {
    assert.equal(
      paths.filter((file) => file === expectedFile).length,
      1,
      `actual Sources membership: ${expectedFile}`,
    );
  }
  return target;
}

test(
  "parsed main and generated PBX/plists include actual scene sources and retain Production permission boundaries",
  { skip: process.platform !== "darwin" },
  () => {
    const project = readPlist(
      path.join(root, "apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj"),
    );
    const target = assertTargetSources(project, "Boilerplate", [
      "Boilerplate/AppDelegate.swift",
      "Boilerplate/FoundationSceneDelegate.swift",
      "Boilerplate/FoundationSceneHostState.swift",
    ]);
    const productionConfig =
      project.objects[
        project.objects[target.buildConfigurationList].buildConfigurations.find(
          (id) => project.objects[id].name === "Production",
        )
      ];
    assert.equal(
      productionConfig.buildSettings.INFOPLIST_FILE,
      "Boilerplate/Info.Production.plist",
    );
    const production = readPlist(
      path.join(root, "apps/mobile/ios/Boilerplate/Info.Production.plist"),
    );
    assertScenePlist(production, "FoundationSceneDelegate");
    assert.equal(production.FoundationInternalHost, "NO");
    assert.equal(
      production.NSAppTransportSecurity.NSAllowsArbitraryLoads,
      false,
    );
    assert.equal(
      production.NSAppTransportSecurity.NSAllowsLocalNetworking,
      undefined,
    );
    for (const key of [
      "CFBundleURLTypes",
      "NSCameraUsageDescription",
      "UIAppFonts",
    ])
      assert.equal(production[key], undefined, key);
    const internal = readPlist(
      path.join(root, "apps/mobile/ios/Boilerplate/Info.plist"),
    );
    assertScenePlist(internal, "FoundationSceneDelegate");
    assert.ok(internal.NSCameraUsageDescription);
    assert.ok(
      internal.CFBundleURLTypes.some((value) =>
        value.CFBundleURLSchemes.includes("foundation-debug"),
      ),
    );
    const directory = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-scene-config-"),
    );
    try {
      const generated = iosFiles("SceneConsumer", "org.example.sceneconsumer");
      for (const [name, content] of generated) {
        const file = path.join(directory, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
      }
      const generatedProject = readPlist(
        path.join(directory, "ios/SceneConsumer.xcodeproj/project.pbxproj"),
      );
      assertTargetSources(generatedProject, "SceneConsumer", [
        "SceneConsumer/AppDelegate.swift",
        "SceneConsumer/SceneDelegate.swift",
      ]);
      assertScenePlist(
        readPlist(path.join(directory, "ios/SceneConsumer/Info.plist")),
        "SceneDelegate",
      );
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  },
);
