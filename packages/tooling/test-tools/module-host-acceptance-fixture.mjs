import assert from "node:assert/strict";
import * as fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createModule } from "../create-module.mjs";
import { copyExpandedRuntimeInputs } from "../runtime-fixture-inputs.mjs";
import {
  moduleBuildReceiptPath,
  verifyModuleBuildReceipt,
  captureModuleBuildInputs,
} from "../module-build-receipt.mjs";
const source = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const tools = [
  "host-acceptance",
  "compile-host-acceptance",
  "host-module-declarations",
  "module-definitions",
  "module-build-receipt",
  "build-modules",
  "generate-module-manifests",
  "check-module-manifests",
  "runtime-baseline",
  "runtime-fixture-inputs",
];
const contracts = ["artifact-manifest", "validate-artifacts"];
const appFiles = [
  "host-modules.json",
  "module-host-acceptance.json",
  "index.module-acceptance.js",
  "src/foundation/host-acceptance.ts",
  "src/foundation/ModuleAcceptanceRoot.tsx",
  "src/foundation/BootHost.tsx",
  "src/foundation/ReleaseHost.tsx",
  "src/foundation/host-control-services.ts",
  "src/foundation/host-configuration.ts",
  "src/foundation/HostContext.tsx",
  "package.json",
  "yarn.lock",
  "rspack.config.mjs",
  "babel.config.js",
  "android/gradle.properties",
  "android/build.gradle",
  "android/app/build.gradle",
  "android/settings.gradle",
  "android/gradle/wrapper/gradle-wrapper.properties",
  "android/app/src/main/AndroidManifest.xml",
  "android/app/src/main/java/com/boilerplate/MainActivity.kt",
  "ios/Podfile",
  "ios/Podfile.lock",
  "ios/Boilerplate.xcodeproj/project.pbxproj",
  "ios/Boilerplate/Info.plist",
  "ios/Boilerplate/FoundationBoot.h",
];
export function buildFixture(t) {
  const root = fs.mkdtempSync(
    path.join(fs.realpathSync(os.tmpdir()), "foundation-receipt-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const copy = (rel) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.copyFileSync(path.join(source, rel), path.join(root, rel));
  };
  for (const tool of tools) copy("packages/tooling/" + tool + ".mjs");
  for (const contract of contracts)
    copy("packages/module-contracts/" + contract + ".mjs");
  for (const file of appFiles) copy("apps/mobile/" + file);
  for (const name of ["foundation-sdk", "foundation-core"]) {
    const file = fs
      .readdirSync(path.join(source, "packages", name, "src"))
      .find((n) => /\.ts$/.test(n));
    copy(`packages/${name}/src/${file}`);
  }
  copy("packages/foundation-module-runtime/src/host-acceptance.ts");
  copy("packages/foundation-config/src/schema.ts");
  copyExpandedRuntimeInputs(root, source);
  copy("packages/foundation-module-runtime/src/host-declarations.ts");
  copy("packages/foundation-ui/assets/foundation-sample.png");
  fs.mkdirSync(path.join(root, "modules"));
  for (const name of ["demo-a", "demo-b"])
    fs.cpSync(
      path.join(source, "modules", name),
      path.join(root, "modules", name),
      { recursive: true },
    );
  createModule({ root, moduleId: "receipt_probe" });
  const pkg = JSON.parse(
    fs.readFileSync(path.join(source, "apps/mobile/package.json")),
  );
  for (const name of new Set([
    ...Object.keys(pkg.dependencies),
    "@react-native-community/cli",
    "@callstack/repack",
    "@callstack/repack-plugin-reanimated",
    "@rspack/core",
    "@babel/core",
  ]))
    copy(`apps/mobile/node_modules/${name}/package.json`);
  copy(
    "apps/mobile/node_modules/react-native/sdks/hermes-engine/version.properties",
  );
  // Real generated source bytes, reduced fixture inventory; never a substitute fingerprint in production.
  for (const rel of [
    "android/app/build/generated/autolinking",
    "ios/build/generated/ios",
  ]) {
    const original = path.join(source, "apps/mobile", rel);
    const walk = (dir) =>
      fs
        .readdirSync(dir, { withFileTypes: true })
        .flatMap((e) =>
          e.isDirectory()
            ? walk(path.join(dir, e.name))
            : e.isFile() && /\.(h|m|mm|cpp|java)$/.test(e.name)
              ? [path.join(dir, e.name)]
              : [],
        );
    const first = walk(original)[0];
    assert.ok(first);
    copy(path.relative(source, first));
  }
  // Explicit synthetic child CLI tests the actual parent process/FS/receipt flow, not Re.Pack compilation.
  const cli = path.join(
    root,
    "apps/mobile/node_modules/@react-native-community/cli/build/bin.js",
  );
  fs.mkdirSync(path.dirname(cli), { recursive: true });
  fs.writeFileSync(
    cli,
    `const fs=require('node:fs'),p=require('node:path');
const args=process.argv.slice(2),out=p.dirname(args[args.indexOf('--bundle-output')+1]),root=p.resolve(process.cwd(),'../..'),id=process.env.FOUNDATION_MODULE;
let mode='success';try{mode=fs.readFileSync(p.join(root,'child-mode'),'utf8')}catch{}
fs.writeFileSync(p.join(root,'child-started'),String(process.pid));
if(mode==='failure')process.exit(7);
if(mode==='signal')process.kill(process.pid,'SIGTERM');
if(mode==='sleep'){setInterval(()=>{},1000);}else{
fs.writeFileSync(p.join(out,id+'.container.bundle'),'synthetic child output '+id);
fs.writeFileSync(p.join(out,'mf-manifest.json'),JSON.stringify({name:id,metaData:{remoteEntry:{name:id+'.container.bundle'}}}));
if(mode==='source-change')fs.appendFileSync(p.join(root,'modules',id,'index.tsx'),'\\n// changed during child');
if(mode==='descriptor-change'){const file=p.join(root,'modules',id,'foundation-module.json'),d=JSON.parse(fs.readFileSync(file));d.moduleVersion='0.3.0';fs.writeFileSync(file,JSON.stringify(d));}
if(mode==='config-change')fs.appendFileSync(p.join(root,'apps/mobile/babel.config.js'),'\\n// changed during child');
if(mode==='missing-output')fs.unlinkSync(p.join(out,id+'.container.bundle'));
}
`,
  );
  return root;
}
export function runBuildTool(root, tool, extra = []) {
  return spawnSync(
    process.execPath,
    [
      path.join(root, "packages/tooling", tool + ".mjs"),
      "--module",
      "receipt_probe",
      "--platform",
      "android",
      ...extra,
    ],
    { encoding: "utf8" },
  );
}
export function successfulBuildTool(root, tool) {
  const r = runBuildTool(root, tool);
  assert.equal(r.status, 0, r.stderr + "\n" + r.stdout);
  return r;
}
function output(root) {
  return path.join(root, "artifacts/modules/android/receipt_probe");
}
function receipt(root) {
  return moduleBuildReceiptPath(root, "receipt_probe", "android");
}
function changeDescriptor(root, patch) {
  const f = path.join(root, "modules/receipt_probe/foundation-module.json"),
    d = JSON.parse(fs.readFileSync(f));
  Object.assign(d, patch);
  fs.writeFileSync(f, JSON.stringify(d));
}

export { source };
