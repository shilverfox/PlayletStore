import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { iosFiles } from "../../../tools/native-consumer/native-templates.mjs";

function parsedPlist(file) {
  const result = spawnSync(
    "plutil",
    ["-convert", "json", "-o", "-", "--", file],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return JSON.parse(result.stdout);
}

test(
  "generated single-scene plist and actual PBX Sources wire the SceneDelegate for both identities",
  { skip: process.platform !== "darwin" },
  () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "native-consumer-scene-wiring-"),
    );
    try {
      for (const name of ["SceneConsumerA", "SceneConsumerB"]) {
        const files = iosFiles(name, "org.example." + name.toLowerCase());
        const directory = path.join(root, name);
        for (const [relative, text] of files) {
          const target = path.join(directory, relative);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, text);
        }
        const plist = parsedPlist(
          path.join(directory, "ios", name, "Info.plist"),
        );
        const manifest = plist.UIApplicationSceneManifest;
        assert.equal(manifest.UIApplicationSupportsMultipleScenes, false);
        const configurations = manifest.UISceneConfigurations;
        assert.deepEqual(Object.keys(configurations), [
          "UIWindowSceneSessionRoleApplication",
        ]);
        assert.deepEqual(configurations.UIWindowSceneSessionRoleApplication, [
          {
            UISceneConfigurationName: "FoundationMainScene",
            UISceneDelegateClassName: "$(PRODUCT_MODULE_NAME).SceneDelegate",
          },
        ]);
        assert.equal(plist.UIMainStoryboardFile, undefined);
        assert.equal(plist.CFBundleURLTypes, undefined);
        assert.equal(plist.NSCameraUsageDescription, undefined);
        assert.deepEqual(plist.NSAppTransportSecurity, {
          NSAllowsLocalNetworking: true,
        });
        const project = parsedPlist(
          path.join(directory, "ios", name + ".xcodeproj/project.pbxproj"),
        );
        const objects = project.objects;
        const target = Object.values(objects).find(
          (x) => x.isa === "PBXNativeTarget",
        );
        const sources = target.buildPhases
          .map((key) => objects[key])
          .filter((x) => x.isa === "PBXSourcesBuildPhase");
        assert.equal(sources.length, 1);
        const sourceReferences = sources[0].files.map(
          (key) => objects[objects[key].fileRef],
        );
        assert.deepEqual(sourceReferences.map((x) => x.path).sort(), [
          "AppDelegate.swift",
          "SceneDelegate.swift",
        ]);
        for (const reference of sourceReferences) {
          const id = Object.keys(objects).find(
            (key) => objects[key] === reference,
          );
          assert.ok(
            Object.values(objects).some(
              (x) =>
                x.isa === "PBXGroup" &&
                x.path === name &&
                x.children.includes(id),
            ),
          );
          assert.ok(
            fs.existsSync(path.join(directory, "ios", name, reference.path)),
          );
        }
        const bundlePhase = target.buildPhases
          .map((key) => objects[key])
          .find((x) => x.isa === "PBXShellScriptBuildPhase");
        assert.match(bundlePhase.shellScript, /react-native-xcode\.sh/);
        assert.ok(bundlePhase.shellScript.includes("\n"));
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
