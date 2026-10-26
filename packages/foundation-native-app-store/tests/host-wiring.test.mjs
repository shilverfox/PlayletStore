import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const root = path.resolve(import.meta.dirname, "../../.."),
  pkg = path.join(root, "packages/foundation-native-app-store"),
  host = path.join(root, "apps/mobile");
let work;
function temp() {
  return (work ??= fs.mkdtempSync(
    path.join(os.tmpdir(), "appstore-host-contract-"),
  ));
}
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
function run(cmd, args, env = process.env) {
  const x = spawnSync(cmd, args, {
    encoding: "utf8",
    env,
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(x.status, 0, x.stdout + x.stderr + String(x.error ?? ""));
  return x.stdout;
}
function jar(dir) {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, d.name);
    if (d.isFile() && f.endsWith(".jar")) return f;
    if (d.isDirectory()) {
      const r = jar(f);
      if (r) return r;
    }
  }
}
for (const variant of ["internal", "production"])
  test(
    "actual Android host adapter injects " +
      variant +
      " generated native catalog into single library",
    { skip: process.env.FOUNDATION_APP_STORE_ANDROID_TESTS !== "1" },
    () => {
      const t = temp(),
        cache = path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1"),
        jars = [
          "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
          "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
          "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
          "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
          "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
          "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
          "org.jetbrains/annotations/13.0",
        ].map((x) => jar(path.join(cache, x))),
        java = path.join(
          process.env.JAVA_HOME ??
            "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
          "bin/java",
        );
      assert.ok(jars.every(Boolean));
      const runner = path.join(t, "HostContract.kt");
      fs.writeFileSync(
        runner,
        `package org.foundation.appstore
import com.boilerplate.FoundationAppStoreHostAdapter
import com.facebook.react.bridge.*
fun main(){FoundationAppStoreHostAdapter.configure();FoundationAppStoreHostAdapter.configure();val snapshot=FoundationAppStoreConfiguration.snapshot();val ctx=ReactApplicationContext();ctx.packageName="com.boilerplate";ctx.currentActivity!!.packageName=ctx.packageName;val m=FoundationAppStorePackage().createNativeModules(ctx).single() as FoundationAppStoreModule;val p=TestPromise();if(snapshot.targets.isEmpty()){check("${variant}"=="production");m.openAppStore(ReadableMap(emptyMap()),p);check(p.code=="E_UNAVAILABLE");check(android.content.NativeOs.attempts==0)}else{check("${variant}"=="internal");val target=snapshot.targets.single();m.openAppStore(ReadableMap(target.filterKeys{it!="distribution"}+mapOf("protocolVersion" to 1)),p);check(p.code==null && p.calls==1);check(android.content.NativeOs.attempts==1);check(android.content.NativeOs.last!!.data.text==target["uri"])};println("PASS host ${variant}")}`,
      );
      const source = path.join(
          pkg,
          "android/src/main/java/org/foundation/appstore",
        ),
        ports = path.join(pkg, "tests/android-ports"),
        classes = path.join(t, "classes-" + variant);
      run(java, [
        "-cp",
        jars.join(":"),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        [jars[1], jars.at(-1)].join(":"),
        "-d",
        classes,
        ...fs
          .readdirSync(source)
          .filter((x) => x.endsWith(".kt"))
          .map((x) => path.join(source, x)),
        ...fs
          .readdirSync(ports)
          .filter((x) => x.endsWith(".kt") && x !== "Contract.kt")
          .map((x) => path.join(ports, x)),
        path.join(
          host,
          "android/app/src/main/java/com/boilerplate/FoundationAppStoreHostAdapter.kt",
        ),
        path.join(
          host,
          `android/app/src/${variant}/java/com/boilerplate/FoundationAppStoreTargets.kt`,
        ),
        runner,
      ]);
      assert.match(
        run(java, [
          "-cp",
          [classes, jars[1], jars.at(-1)].join(":"),
          "org.foundation.appstore.HostContractKt",
        ]),
        /PASS host/,
      );
    },
  );
for (const production of [false, true])
  test(
    "actual iOS host adapter selects " +
      (production ? "Production empty" : "internal approved") +
      " catalog",
    { skip: process.platform !== "darwin" },
    () => {
      const t = temp(),
        dir = path.join(t, production ? "ios-production" : "ios-internal");
      fs.mkdirSync(path.join(dir, "include"), { recursive: true });
      fs.symlinkSync(
        path.join(pkg, "ios"),
        path.join(dir, "include/FoundationNativeAppStore"),
      );
      const app = path.join(dir, "Contract.app/Contents"),
        exe = path.join(app, "MacOS/runner");
      fs.mkdirSync(path.dirname(exe), { recursive: true });
      fs.writeFileSync(
        path.join(app, "Info.plist"),
        '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.reactjs.native.example.Boilerplate</string><key>CFBundleExecutable</key><string>runner</string></dict></plist>',
      );
      const runner = path.join(dir, "Contract.mm");
      fs.writeFileSync(
        runner,
        `#import "FoundationAppStoreHostAdapter.h"
#import "FoundationAppStore.h"
#import "FoundationAppStoreHostConfiguration.h"
#import <UIKit/UIKit.h>
@interface FoundationAppStore(Port)
-(void)openAppStore:(NSDictionary*)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
@end
int main(){@autoreleasepool{[FoundationAppStoreHostAdapter configure];[FoundationAppStoreHostAdapter configure];FoundationAppStoreHostConfiguration *config=FoundationAppStoreConfigurationSnapshot();FoundationAppStore *module=[FoundationAppStore new];NSMutableDictionary *input=[@{@"protocolVersion":@1,@"appId":@"none",@"binaryAppId":@"org.reactjs.native.example.Boilerplate",@"environment":@"none",@"platform":@"ios",@"channel":@"none",@"targetId":@"none",@"uri":@"https://none.test/"} mutableCopy];if(config.targets.count){[input addEntriesFromDictionary:config.targets[0]];[input removeObjectForKey:@"distribution"];}__block id result;__block NSString *error;[module openAppStore:input resolver:^(id v){result=v;} rejecter:^(NSString*c,NSString*m,NSError*e){error=c;}];if(${production ? "YES" : "NO"}){NSCAssert(config.targets.count==0&&[error isEqual:@"E_UNSUPPORTED"]&&TestOpenCalls==0,@"Production disabled");}else{NSCAssert(config.targets.count==1&&TestOpenCalls==1,@"internal catalog");TestFinish(YES);NSCAssert(!error&&[result[@"opened"]boolValue],@"native acceptance");}puts("PASS ios host");}}`,
      );
      run("xcrun", [
        "clang++",
        "-std=c++20",
        "-fobjc-arc",
        "-fblocks",
        "-DFOUNDATION_PRODUCTION=" + (production ? "1" : "0"),
        "-I",
        path.join(pkg, "tests/ios-ports"),
        "-I",
        path.join(pkg, "ios"),
        "-I",
        path.join(dir, "include"),
        "-I",
        path.join(host, "ios/Boilerplate"),
        path.join(pkg, "ios/FoundationAppStore.mm"),
        path.join(pkg, "ios/FoundationAppStoreHostConfiguration.mm"),
        path.join(host, "ios/Boilerplate/FoundationAppStoreHostAdapter.mm"),
        path.join(pkg, "tests/ios-ports/Platform.mm"),
        runner,
        "-framework",
        "Foundation",
        "-o",
        exe,
      ]);
      assert.match(run(exe, []), /PASS ios host/);
    },
  );
test("main wiring has one package and early trusted initialization; old implementation is absent", () => {
  const a = fs.readFileSync(
      path.join(
        host,
        "android/app/src/main/java/com/boilerplate/MainApplication.kt",
      ),
      "utf8",
    ),
    s = fs.readFileSync(
      path.join(host, "ios/Boilerplate/AppDelegade.swift"),
      "utf8",
    );
  assert.equal(
    (a.match(/add\(FoundationAppStorePackage\(\)\)/g) ?? []).length,
    1,
  );
  assert.match(
    a,
    /import org\.foundation\.appstore\.FoundationAppStorePackage/,
  );
  assert.ok(
    a.indexOf("FoundationAppStoreHostAdapter.configure()") <
      a.indexOf("FoundationBootLedger.beginHostBoot"),
  );
  assert.ok(
    s.indexOf("FoundationAppStoreHostAdapter.configure()") <
      s.indexOf("FoundationBootLedger.beginHostBoot"),
  );
  for (const f of [
    "android/app/src/main/java/com/boilerplate/FoundationAppStorePackage.kt",
    "android/app/src/main/java/com/boilerplate/FoundationAppStorePolicy.kt",
    "ios/Boilerplate/FoundationAppStore.mm",
    "ios/Boilerplate/FoundationAppStore.h",
    "ios/Boilerplate/FoundationAppStorePolicy.h",
  ])
    assert.equal(fs.existsSync(path.join(host, f)), false, f);
  assert.match(
    fs.readFileSync(path.join(host, "ios/Podfile"), "utf8"),
    /pod 'FoundationNativeAppStore'/,
  );
});
test(
  "actual PBX project compiles adapter once and no legacy bridge/policy files",
  { skip: process.platform !== "darwin" },
  () => {
    const files = JSON.parse(
      run(
        "ruby",
        [
          "-r",
          "xcodeproj",
          "-r",
          "json",
          "-e",
          `p=Xcodeproj::Project.open(${JSON.stringify(path.join(host, "ios/Boilerplate.xcodeproj"))});t=p.targets.find{|x|x.name=='Boilerplate'};puts JSON.generate({sources:t.source_build_phase.files_references.map(&:path),all:p.files.map(&:path)})`,
        ],
        {
          ...process.env,
          GEM_HOME:
            process.env.GEM_HOME ??
            "/opt/homebrew/Cellar/cocoapods/1.17.0/libexec",
        },
      ),
    );
    assert.equal(
      files.sources.filter((x) =>
        x.endsWith("/FoundationAppStoreHostAdapter.mm"),
      ).length,
      1,
    );
    assert.equal(
      files.all.some((x) =>
        /\/FoundationAppStore(?:\.mm|\.h|Policy\.h)$/.test(x),
      ),
      false,
    );
  },
);
