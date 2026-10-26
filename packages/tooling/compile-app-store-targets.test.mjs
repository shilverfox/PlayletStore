import { copyExpandedRuntimeInputs } from "./runtime-fixture-inputs.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  realpathSync,
  symlinkSync,
  readdirSync,
  cpSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  compileTargets,
  renderTargets,
  parseArguments,
  writeTargets,
} from "./compile-app-store-targets.mjs";
import { describeRuntime } from "./runtime-baseline.mjs";
const ROOT = process.cwd();
const makeCatalog = () => ({
  targets: ["android", "ios", "harmony"].flatMap((platform) =>
    ["internal", "beta"].map((channel) => ({
      id: `${platform}-${channel}`,
      appId: "app",
      binaryAppId: "com.boilerplate",
      environment: "development",
      platform,
      channel,
      distribution: "internal",
      label: "内部安装",
      uri: `https://releases.example.invalid/${platform}/${channel}`,
    })),
  ),
  reasons: { compatibility: "需新宿主" },
});
const scope = (platform) => ({
  appId: "app",
  binaryAppId: "com.boilerplate",
  environment: "development",
  platform,
  channel: "internal",
});
function temporary(t) {
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), "app-store-targets-")),
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
test("generator selects only exact full compiled tuple; cross app/binary/environment/channel refuses instead of silently empty", () => {
  const compiled = compileTargets(makeCatalog(), scope("android"));
  assert.equal(compiled.targets.length, 1);
  assert.equal(compiled.targets[0].targetId, "android-internal");
  for (const change of [
    { appId: "other" },
    { binaryAppId: "other.package" },
    { environment: "production" },
    { channel: "missing" },
  ])
    assert.throws(() =>
      compileTargets(makeCatalog(), { ...scope("android"), ...change }),
    );
  assert.throws(() =>
    compileTargets(makeCatalog(), {
      ...scope("android"),
      remoteUrl: "https://evil.invalid",
    }),
  );
  assert.throws(() => renderTargets("ios", compiled));
  assert.throws(() =>
    renderTargets("android", JSON.parse(JSON.stringify(compiled))),
  );
});
test("remote URI injection/public wrong package and credential URLs refuse; Kotlin dollar is escaped as literal", () => {
  const raw = makeCatalog();
  raw.targets[0].uri = "https://releases.example.invalid/$secret";
  const result = renderTargets(
    "android",
    compileTargets(raw, scope("android")),
  );
  assert.ok(result.includes("\\$secret"));
  assert.ok(!result.includes('invalid/$secret"'));
  for (const uri of [
    "javascript:evil()",
    "https://user:secret@example.org/x",
    "https://example.org/x?token=secret",
  ]) {
    const value = makeCatalog();
    value.targets[0].uri = uri;
    assert.throws(() => compileTargets(value, scope("android")));
  }
  const wrong = makeCatalog();
  wrong.targets[0].distribution = "public";
  wrong.targets[0].uri =
    "https://play.google.com/store/apps/details?id=com.other";
  assert.throws(
    () => compileTargets(wrong, scope("android")),
    /binary-identity/,
  );
});
test("explicit clear has no authority; CLI ambiguous/missing flags/wrong output reject", () => {
  for (const platform of ["android", "ios", "harmony"]) {
    const rendered = renderTargets(platform);
    assert.ok(rendered.includes("empty"));
    assert.ok(!rendered.includes("https:"));
  }
  assert.equal(
    parseArguments([
      "--clear",
      "--platform",
      "android",
      "--output",
      "FoundationAppStoreTargets.kt",
    ]).clear,
    true,
  );
  for (const args of [
    ["--platform", "android", "--output", "evil.kt", "--clear"],
    [
      "--platform",
      "android",
      "--platform",
      "ios",
      "--output",
      "FoundationAppStoreTargets.h",
      "--clear",
    ],
    [
      "--platform",
      "ios",
      "--output",
      "FoundationAppStoreTargets.h",
      "--clear",
      "--catalog",
      "x",
    ],
    ["--platform", "ios", "--output", "FoundationAppStoreTargets.h"],
  ])
    assert.throws(() => parseArguments(args));
});
test("atomic source generation preserves previous reviewed file on rejected symlink and CLI malformed input", (t) => {
  const root = temporary(t),
    output = path.join(root, "FoundationAppStoreTargets.kt");
  writeTargets(output, renderTargets("android"));
  const before = readFileSync(output, "utf8");
  const alias = path.join(root, "alias");
  symlinkSync(root, alias);
  assert.throws(() =>
    writeTargets(path.join(alias, "FoundationAppStoreTargets.kt"), "bad"),
  );
  assert.equal(readFileSync(output, "utf8"), before);
  const file = path.join(root, "catalog.json");
  writeFileSync(
    file,
    JSON.stringify({ ...makeCatalog(), bootstrapToken: "SHOULD_NOT_PRINT" }),
  );
  const result = spawnSync(
    process.execPath,
    [
      "packages/tooling/compile-app-store-targets.mjs",
      "--platform",
      "android",
      "--catalog",
      file,
      "--app-id",
      "app",
      "--binary-app-id",
      "com.boilerplate",
      "--environment",
      "development",
      "--channel",
      "internal",
      "--output",
      output,
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.ok(!result.stderr.includes("SHOULD_NOT_PRINT"));
  assert.equal(readFileSync(output, "utf8"), before);
});
function runtimeRoot(t, platform) {
  const root = temporary(t),
    app = path.join(root, "apps/mobile"),
    put = (file, text) => {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    };
  put(
    path.join(app, "package.json"),
    JSON.stringify({
      dependencies: { react: "19.1.0", "react-native": "0.81.0" },
    }),
  );
  for (const name of ["react", "react-native"])
    put(
      path.join(app, "node_modules", name, "package.json"),
      JSON.stringify({ version: name === "react" ? "19.1.0" : "0.81.0" }),
    );
  put(
    path.join(
      app,
      "node_modules/react-native/sdks/hermes-engine/version.properties",
    ),
    "version=synthetic\ncommit=synthetic",
  );
  for (const file of [
    "yarn.lock",
    "rspack.config.mjs",
    "babel.config.js",
    ...(platform === "android"
      ? [
          "android/gradle.properties",
          "android/build.gradle",
          "android/app/build.gradle",
          "android/settings.gradle",
          "android/gradle/wrapper/gradle-wrapper.properties",
          "android/app/src/main/AndroidManifest.xml",
        ]
      : [
          "ios/Podfile",
          "ios/Podfile.lock",
          "ios/Boilerplate.xcodeproj/project.pbxproj",
          "ios/Boilerplate/Info.plist",
        ]),
  ])
    put(path.join(app, file), "synthetic native fixture\n");
  put(
    path.join(
      app,
      platform === "android"
        ? "android/app/build/generated/autolinking/Autolink.java"
        : "ios/build/generated/ios/Codegen.h",
    ),
    "synthetic fixture\n",
  );
  for (const pkg of ["foundation-sdk", "foundation-core"])
    put(
      path.join(root, `packages/${pkg}/src/index.ts`),
      "export const synthetic=1;\n",
    );
  put(
    path.join(root, "packages/tooling/module-definitions.mjs"),
    readFileSync(path.join(ROOT, "packages/tooling/module-definitions.mjs")),
  );
  // The new baseline validates real compiled declarations against real descriptor inputs.
  for (const relative of [
    "apps/mobile/host-modules.json",
    "apps/mobile/module-host-acceptance.json",
    "apps/mobile/index.module-acceptance.js",
    "apps/mobile/src/foundation/host-acceptance.ts",
    "apps/mobile/src/foundation/ModuleAcceptanceRoot.tsx",
    "apps/mobile/src/foundation/BootHost.tsx",
    "apps/mobile/src/foundation/ReleaseHost.tsx",
    "apps/mobile/src/foundation/host-control-services.ts",
    "apps/mobile/src/foundation/host-configuration.ts",
    "apps/mobile/src/foundation/HostContext.tsx",

    "packages/tooling/host-acceptance.mjs",
    "packages/tooling/compile-host-acceptance.mjs",
    "packages/foundation-module-runtime/src/host-acceptance.ts",
    "packages/foundation-config/src/schema.ts",
    "packages/tooling/host-module-declarations.mjs",
    "packages/foundation-module-runtime/src/host-declarations.ts",
  ])
    put(path.join(root, relative), readFileSync(path.join(ROOT, relative)));
  for (const name of ["demo-a", "demo-b"])
    cpSync(path.join(ROOT, "modules", name), path.join(root, "modules", name), {
      recursive: true,
    });
  const source = path.join(
    app,
    platform === "android"
      ? "android/app/src/internal/java/com/boilerplate/FoundationAppStoreTargets.kt"
      : "ios/Boilerplate/FoundationAppStoreTargets.h",
  );
  copyExpandedRuntimeInputs(root, ROOT);
  put(source, renderTargets(platform));
  return { root, source };
}
for (const platform of ["android", "ios"])
  test(`${platform}: target generation changes actual runtime sourceInventory and native fingerprint without touching runtime tool`, (t) => {
    const f = runtimeRoot(t, platform),
      baseline = describeRuntime(platform, f.root),
      compiled = compileTargets(makeCatalog(), scope(platform));
    writeTargets(f.source, renderTargets(platform, compiled));
    const installed = describeRuntime(platform, f.root);
    assert.notEqual(installed.runtimeId, baseline.runtimeId);
    assert.notEqual(
      installed.components.nativeDependencies,
      baseline.components.nativeDependencies,
    );
    const key = path.relative(f.root, f.source).split(path.sep).join("/");
    assert.ok(installed.inputs.nativeSources[key]);
    const changed = makeCatalog();
    changed.targets.find((t) => t.id === `${platform}-internal`).uri += "/new";
    writeTargets(
      f.source,
      renderTargets(platform, compileTargets(changed, scope(platform))),
    );
    assert.notEqual(
      describeRuntime(platform, f.root).runtimeId,
      installed.runtimeId,
    );
  });
test("real generator CLI emits reviewed per-platform source hashes without printing URI or guessing store ID", (t) => {
  const root = temporary(t),
    input = path.join(root, "catalog.json");
  writeFileSync(input, JSON.stringify(makeCatalog()));
  for (const platform of ["android", "ios", "harmony"]) {
    const output = path.join(
        root,
        `FoundationAppStoreTargets.${platform === "android" ? "kt" : platform === "ios" ? "h" : "ets"}`,
      ),
      r = spawnSync(
        process.execPath,
        [
          "packages/tooling/compile-app-store-targets.mjs",
          "--platform",
          platform,
          "--catalog",
          input,
          "--app-id",
          "app",
          "--binary-app-id",
          "com.boilerplate",
          "--environment",
          "development",
          "--channel",
          "internal",
          "--output",
          output,
        ],
        { encoding: "utf8" },
      );
    assert.equal(r.status, 0, r.stderr);
    const report = JSON.parse(r.stdout);
    assert.equal(report.targets, 1);
    assert.match(report.sourceSha256, /^[a-f0-9]{64}$/);
    assert.ok(!r.stdout.includes("https:"));
    assert.ok(readFileSync(output, "utf8").includes(platform + "-internal"));
  }
});
const nativeOptIn = process.env.FOUNDATION_APP_STORE_NATIVE_TESTS === "1";
function firstJar(directory) {
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, item.name);
    if (item.isFile() && item.name.endsWith(".jar")) return file;
    if (item.isDirectory()) {
      const found = firstJar(file);
      if (found) return found;
    }
  }
  return undefined;
}
test(
  "actual Kotlin guard compiled with generated trusted constants rejects cross-scope, wrong URI/types/extra fields and empty/default; no Android OS call",
  { skip: !nativeOptIn },
  (t) => {
    const root = temporary(t),
      base = "/Users/lee/.gradle/caches/modules-2/files-2.1",
      java =
        "/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java";
    const jars = [
      "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
      "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
      "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
      "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
      "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
      "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
      "org.jetbrains/annotations/13.0",
    ].map((item) => firstJar(path.join(base, item)));
    assert.ok(jars.every(Boolean));
    const targets = path.join(root, "FoundationAppStoreTargets.kt");
    writeTargets(
      targets,
      renderTargets("android", compileTargets(makeCatalog(), scope("android"))),
    );
    const runner = path.join(root, "Runner.kt");
    writeFileSync(
      runner,
      `package com.boilerplate
import org.foundation.appstore.FoundationAppStorePolicy
import org.foundation.appstore.AppStorePolicyException
fun main() {
 val target=FoundationAppStoreTargets.targets.single()
 val input:Map<String,Any?> = target.filterKeys { it!="distribution" } + ("protocolVersion" to 1.0)
 check(FoundationAppStorePolicy.authorize(input,"com.boilerplate",FoundationAppStoreTargets.scope,FoundationAppStoreTargets.targets)==target)
 fun bad(value:Map<String,Any?>,actual:String="com.boilerplate",targets:List<Map<String,String>> = FoundationAppStoreTargets.targets,code:String="E_TARGET_REJECTED") { try { FoundationAppStorePolicy.authorize(value,actual,FoundationAppStoreTargets.scope,targets); error("false accept") } catch(e:AppStorePolicyException) {check(e.code==code)} }
 for(key in listOf("appId","binaryAppId","environment","platform","channel","targetId","uri")) bad(input+(key to "wrong"))
 bad(input,actual="other.app")
 bad(input+("unknown" to "value"),code="E_INVALID_ARGUMENT")
 bad(input+("protocolVersion" to true),code="E_INVALID_ARGUMENT")
 bad(input+("uri" to 7),code="E_INVALID_ARGUMENT")
 bad(input+("uri" to "line\\nbreak"),code="E_INVALID_ARGUMENT")
 bad(input,targets=emptyList(),code="E_UNSUPPORTED")
 bad(input,targets=listOf(target,target))
 val public=target+("uri" to "https://play.google.com/store/apps/details?id=com.boilerplate")+("distribution" to "public")
 check(FoundationAppStorePolicy.authorize(input+("uri" to public.getValue("uri")),"com.boilerplate",FoundationAppStoreTargets.scope,listOf(public))==public)
 for(uri in listOf("http://releases.example.invalid/x","https://user:secret@example.org/x","https://example.org/x?token=secret","https://example.org/x#fragment")) bad(input+("uri" to uri),targets=listOf(target+("uri" to uri)))
 bad(input,targets=listOf(target+("distribution" to "public")))
 println("Kotlin actual guard accepted own target and rejected 19 invalid authorities")
}`,
    );
    const compiled = spawnSync(
      java,
      [
        "-cp",
        jars.join(":"),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        jars[1] + ":" + jars.at(-1),
        "-d",
        path.join(root, "classes"),
        path.join(
          ROOT,
          "packages/foundation-native-app-store/android/src/main/java/org/foundation/appstore/FoundationAppStorePolicy.kt",
        ),
        targets,
        runner,
      ],
      { encoding: "utf8", timeout: 60000 },
    );
    assert.equal(compiled.status, 0, compiled.stderr);
    const ran = spawnSync(
      java,
      [
        "-cp",
        path.join(root, "classes") + ":" + jars[1],
        "com.boilerplate.RunnerKt",
      ],
      { encoding: "utf8", timeout: 10000 },
    );
    assert.equal(ran.status, 0, ran.stderr);
    assert.match(ran.stdout, /actual guard accepted/);
  },
);
test(
  "actual Objective-C Foundation guard runs with generated constants: strict schema, wrong tuple/app/URL/duplicate/default, no UIApplication",
  { skip: !nativeOptIn || process.platform !== "darwin" },
  (t) => {
    const root = temporary(t),
      header = path.join(root, "FoundationAppStoreTargets.h");
    writeTargets(
      header,
      renderTargets("ios", compileTargets(makeCatalog(), scope("ios"))),
    );
    const runner = path.join(root, "Runner.mm");
    writeFileSync(
      runner,
      `#import "FoundationAppStoreTargets.h"
#import "${ROOT}/packages/foundation-native-app-store/ios/FoundationAppStorePolicy.h"
int main(){@autoreleasepool{
 NSDictionary *target=FoundationAppStoreCompiledTargets().firstObject;NSMutableDictionary *input=[target mutableCopy];[input removeObjectForKey:@"distribution"];input[@"protocolVersion"]=@1;
 NSString *code=nil;NSCAssert(FoundationAppStoreAuthorize(input,@"com.boilerplate",FoundationAppStoreCompiledScope(),FoundationAppStoreCompiledTargets(),&code)!=nil,@"own target");
 for(NSString *key in @[@"appId",@"binaryAppId",@"environment",@"platform",@"channel",@"targetId",@"uri"]){NSMutableDictionary *bad=[input mutableCopy];bad[key]=@"wrong";NSCAssert(!FoundationAppStoreAuthorize(bad,@"com.boilerplate",FoundationAppStoreCompiledScope(),FoundationAppStoreCompiledTargets(),&code),@"scope rejection");NSCAssert([code isEqual:@"E_TARGET_REJECTED"],@"stable rejection");}
 for(NSDictionary *change in @[@{@"protocolVersion":@YES},@{@"unknown":@1},@{@"uri":@1},@{@"uri":@"line\\nbreak"}]){NSMutableDictionary *bad=[input mutableCopy];[bad addEntriesFromDictionary:change];NSCAssert(!FoundationAppStoreAuthorize(bad,@"com.boilerplate",FoundationAppStoreCompiledScope(),FoundationAppStoreCompiledTargets(),&code),@"shape rejection");NSCAssert([code isEqual:@"E_INVALID_ARGUMENT"],@"stable shape rejection");}
 NSCAssert(!FoundationAppStoreAuthorize(input,@"other.app",FoundationAppStoreCompiledScope(),FoundationAppStoreCompiledTargets(),&code),@"actual app rejection");
 NSCAssert(!FoundationAppStoreAuthorize(input,@"com.boilerplate",FoundationAppStoreCompiledScope(),@[target,target],&code),@"duplicate rejection");
 NSCAssert(!FoundationAppStoreAuthorize(input,@"com.boilerplate",@{},@[],&code)&&[code isEqual:@"E_UNSUPPORTED"],@"default unsupported");
 for(NSString *uri in @[@"http://releases.example.invalid/x",@"https://user:secret@example.org/x",@"https://example.org/x?token=secret",@"https://example.org/x#fragment"]){NSMutableDictionary *bad=[input mutableCopy];bad[@"uri"]=uri;NSMutableDictionary *invalidTarget=[target mutableCopy];invalidTarget[@"uri"]=uri;NSCAssert(!FoundationAppStoreAuthorize(bad,@"com.boilerplate",FoundationAppStoreCompiledScope(),@[invalidTarget],&code),@"native URI validation");}
 NSMutableDictionary *invalidPublic=[target mutableCopy];invalidPublic[@"distribution"]=@"public";NSCAssert(!FoundationAppStoreAuthorize(input,@"com.boilerplate",FoundationAppStoreCompiledScope(),@[invalidPublic],&code),@"wrong public channel URI");
 puts("Objective-C actual guard accepted own target and rejected 19 invalid authorities");}}
`,
    );
    const output = path.join(root, "guard");
    const build = spawnSync(
      "xcrun",
      [
        "--sdk",
        "macosx",
        "clang++",
        "-fobjc-arc",
        "-framework",
        "Foundation",
        runner,
        "-o",
        output,
      ],
      { encoding: "utf8", timeout: 60000 },
    );
    assert.equal(build.status, 0, build.stderr);
    const ran = spawnSync(output, [], { encoding: "utf8", timeout: 10000 });
    assert.equal(ran.status, 0, ran.stderr);
    assert.match(ran.stdout, /actual guard accepted/);
  },
);
