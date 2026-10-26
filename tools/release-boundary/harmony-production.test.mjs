import test from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertProductionInputs,
  productionDependencies,
  readManifest,
  applyProductionProject,
  applyModuleBoundary,
} from "../../apps/harmony/harmony/production/boundary.mjs";
const project = fileURLToPath(
  new URL("../../apps/harmony/harmony/", import.meta.url),
);
const read = (p) => fs.readFileSync(path.join(project, p), "utf8");
const valid = {
  mode: "release",
  env: {},
  argv: [],
  internalSource: read("entry/src/main/ets/foundation/InternalBuild.ets"),
  faultSource: read("entry/src/main/ets/foundation/BootTestFlags.ets"),
};
test("production refuses debug modes, environment flags, CLI overrides and modified source switches", () => {
  assert.doesNotThrow(() => assertProductionInputs(valid));
  for (const change of [
    { mode: "debug" },
    { env: { FOUNDATION_INTERNAL_DEBUG: "1" } },
    { env: { FOUNDATION_INTERNAL_HOST: "true" } },
    { argv: ["foundationInternal=true"] },
    { buildFields: { DEBUG: true } },
    { buildFields: { FOUNDATION_INTERNAL_HOST: "true" } },
    { internalSource: valid.internalSource.replace("false", "true") },
    { faultSource: valid.faultSource.replace("false", "true") },
  ])
    assert.throws(() => assertProductionInputs({ ...valid, ...change }));
});
test("production context excludes ZXing and uses independent manifest without mutating installed package files", () => {
  let deps, dev, manifest;
  const before = read("oh-package.json5");
  applyProductionProject(
    {
      getCurrentProduct: () => ({ getProductName: () => "production" }),
      getBuildMode: () => "release",
      setDependenciesOpt: (v) => (deps = v),
      setDevDependenciesOpt: (v) => (dev = v),
    },
    project,
  );
  assert.deepEqual(deps, productionDependencies(project));
  assert.deepEqual(dev, {});
  assert.equal(Object.hasOwn(deps, "@ohos/zxing"), false);
  assert.equal(
    deps["@foundation/native-permissions"],
    "file:../../../packages/foundation-native-permissions/harmony",
  );
  assert.equal(
    deps["@foundation/native-lifecycle"],
    "file:../../../packages/foundation-native-lifecycle/harmony",
  );
  assert.equal(read("oh-package.json5"), before);
  applyModuleBoundary(
    {
      getBuildMode: () => "release",
      setDependenciesOpt: () => {},
      setDevDependenciesOpt: () => {},
      setModuleJsonOpt: (v) => (manifest = v),
    },
    project,
    true,
  );
  assert.equal(
    manifest.module.requestPermissions.some(
      (p) => p.name === "ohos.permission.CAMERA",
    ),
    false,
  );
  assert.deepEqual(
    manifest.module.abilities.map((a) => a.name),
    ["EntryAbility"],
  );
});
test("production target excludes internal source roots and all legacy rawfile roots", () => {
  const profile = JSON.parse(read("entry/build-profile.json5"));
  const production = profile.targets.find((x) => x.name === "production");
  const internal = profile.targets.find((x) => x.name === "default");
  assert.deepEqual(production.source.sourceRoots, ["./src/production"]);
  assert.deepEqual(production.resource.directories, [
    "./src/production/resources",
  ]);
  assert(internal.source.sourceRoots.includes("./src/internal"));
  assert.deepEqual(
    JSON.parse(
      read("entry/src/production/resources/base/profile/main_pages.json"),
    ).src,
    ["pages/ProductionIndex"],
  );
  assert.equal(
    fs.existsSync(path.join(project, "entry/src/main/ets/pages/Scanner.ets")),
    false,
  );
  assert.equal(
    fs.existsSync(path.join(project, "entry/src/main/ets/pages/Modules.ets")),
    false,
  );
  assert.equal(
    readManifest(project, false).module.requestPermissions.some(
      (p) => p.name === "ohos.permission.CAMERA",
    ),
    true,
  );
});
test("production public bridge names survive while scanners and local execution remain internal", () => {
  const debug = read("entry/src/main/ets/foundation/FoundationDebug.ets"),
    runtime = read("entry/src/main/ets/foundation/FoundationBundleRuntime.ets");
  assert(!debug.includes("@ohos/zxing"));
  assert(!debug.includes("@ohos.multimedia.camera"));
  assert(!runtime.includes("FileJSBundleProvider"));
  for (const name of [
    "getCapabilities",
    "scan",
    "cancel",
    "cancelScope",
    "reload",
  ])
    assert(debug.includes("async " + name + "("));
  for (const name of [
    "getResourceCapabilities",
    "resolveResource",
    "openModules",
    "prepare",
    "getStatus",
    "exit",
  ])
    assert(runtime.includes("async " + name + "("));
  assert(
    fs
      .readFileSync(
        path.resolve(
          project,
          "../../../packages/foundation-native-files/harmony/src/main/ets/FoundationFiles.ets",
        ),
        "utf8",
      )
      .includes("async clearDebugNamespace("),
  );
  assert(
    read("entry/src/internal/ets/foundation/FoundationDebug.ets").includes(
      "@ohos/zxing",
    ),
  );
  assert(
    read(
      "entry/src/internal/ets/foundation/FoundationBundleRuntime.ets",
    ).includes("FileJSBundleProvider"),
  );
});

test("Stage router paths and manifest entries resolve from the real main root", () => {
  for (const product of ["internal", "production"]) {
    const manifest = readManifest(project, product === "production");
    for (const ability of manifest.module.abilities)
      assert(
        fs.existsSync(
          path.resolve(project, "entry/src/main", ability.srcEntry),
        ),
        ability.srcEntry,
      );
    const resources =
      product === "production"
        ? "entry/src/production/resources"
        : "entry/src/main/resources";
    for (const page of JSON.parse(
      read(resources + "/base/profile/main_pages.json"),
    ).src)
      assert(
        fs.existsSync(
          path.resolve(project, "entry/src/main/ets", page + ".ets"),
        ),
        page,
      );
  }
});

test("production command rejects target/mode/internal overrides before tool or build side effects", () => {
  const script = path.resolve(project, "../build-production.sh");
  for (const [args, override, message] of [
    [["--product", "default"], {}, "no target or mode overrides"],
    [
      [],
      { FOUNDATION_BUILD_MODE: "debug" },
      "requires FOUNDATION_BUILD_MODE=release",
    ],
    [
      [],
      { FOUNDATION_INTERNAL_DEBUG: "1" },
      "refuses FOUNDATION_INTERNAL_DEBUG",
    ],
    [
      [],
      { FOUNDATION_INTERNAL_HOST: "true" },
      "refuses FOUNDATION_INTERNAL_HOST",
    ],
    [
      [],
      { FOUNDATION_PRE_JS_BOOT_FAULT: "1" },
      "refuses FOUNDATION_PRE_JS_BOOT_FAULT",
    ],
  ]) {
    const result = spawnSync("sh", [script, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        FOUNDATION_BUILD_MODE: "release",
        FOUNDATION_INTERNAL_DEBUG: "0",
        FOUNDATION_INTERNAL_HOST: "0",
        FOUNDATION_PRE_JS_BOOT_FAULT: "0",
        DEVECO_CONTENTS: "/no-toolchain-needed-for-rejection",
        ...override,
      },
    });
    assert.equal(result.status, 2);
    assert(result.stderr.includes(message), result.stderr);
  }
});
