/** Executes the production bridge-lifetime registry with explicit native ports.
 * These ports model admission/flight completion; this is not OS, key or Boot qualification. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const root = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_RELEASE_RUNTIME_TESTS === "1";
function jar(base) {
  for (const e of fs.readdirSync(base, { withFileTypes: true })) {
    const p = path.join(base, e.name);
    if (e.isFile() && p.endsWith(".jar")) return p;
    if (e.isDirectory()) {
      const found = jar(p);
      if (found) return found;
    }
  }
}
function run(cmd, args) {
  const r = spawnSync(cmd, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 120000,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout || String(r.error));
  return r.stdout.trim();
}
test(
  "actual native runtime closes only after work release, preserves per-realm execution and rejects failed drain",
  { skip: !enabled },
  () => {
    const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), "release-runtime-native-model-"),
    );
    try {
      const files = [];
      const write = (name, text) => {
        const p = path.join(dir, name);
        fs.writeFileSync(p, text);
        files.push(p);
      };
      write(
        "Context.kt",
        `package android.content\nopen class Context {val applicationContext get()=this;val packageName="fixture.app"}\n`,
      );
      write(
        "React.kt",
        `package com.facebook.react.bridge\nclass ReactApplicationContext:android.content.Context()\n`,
      );
      write(
        "Files.kt",
        `package org.foundation.files\nclass FoundationDebugModuleStoreV3\n`,
      );
      write(
        "Ports.kt",
        `package org.foundation.http
 interface NativeReleaseWorkV3:AutoCloseable {val sessionId:String;fun checkpoint();fun recordDrainFailure(error:Exception);fun cancelWith(key:Any,cancel:()->Unit);fun retainTransfer(handle:String,revoke:()->Unit)}
 class FoundationNetworkLifecycleOwnerV3 {var pins=0;var failClose=false
 fun beginNativeWork(i:org.foundation.storage.ResourceIdentityV3,f:org.foundation.storage.ResourceFenceV3,m:String):AutoCloseable{check(m=="host-release");pins++;var closed=false;return AutoCloseable{if(!closed){closed=true;pins--;if(failClose){failClose=false;error("fixture-close-failure")}}}}
 }
`,
      );
      write(
        "Host.kt",
        `package org.foundation.session
 class FoundationSessionResourceAuthorityV3 {fun<T> withCurrent(i:org.foundation.storage.ResourceIdentityV3,f:org.foundation.storage.ResourceFenceV3,work:(org.foundation.storage.ResourceSessionScopeV3)->T):T=org.foundation.storage.ResourceSessionScopeV3.runAuthorized(org.foundation.storage.ResourceAuthorizationKindV3.CURRENT,i,f,null,0,org.foundation.storage.RESOURCE_DOMAINS_V3.associateWith {org.foundation.storage.ResourceEnrollmentV3("fixture-"+it,i.environment,1)},authorizeModule={check(it=="host-release")},leaseMinter={error("unexercised fixture lease")},work=work)}
 class FoundationInstalledModulePolicyV3 {fun releaseConfiguration(environment:String)=org.json.JSONObject().put("fixtureOnly",true)}
`,
      );
      write(
        "Runner.kt",
        `package org.foundation.session
 import org.foundation.storage.*
 fun rejected(work:()->Unit){var denied=false;try{work()}catch(e:IllegalStateException){denied=true};check(denied)}
 fun main(){
  val context=android.content.Context();val network=org.foundation.http.FoundationNetworkLifecycleOwnerV3()
  FoundationSessionReleaseHostV3.configure(context,FoundationSessionResourceAuthorityV3(),network,FoundationInstalledModulePolicyV3())
  var realm="realm";val current=ReleaseCurrentV3(ResourceIdentityV3("installation","fixture.app","production",null,1),ResourceFenceV3("installation","boot","realm","production",1,1))
  val registry=FoundationSessionReleaseRuntimeV3 {check(it.realmId==realm)}
  fun token()=registry.open(current).getString("runtimeToken")
  val first=token();val unrelated=token();val work=registry.enter(first,current);var cancelled=false;var complete=false
  work.cancelWith("actual-task"){cancelled=true}
  work.consumeExecution("native-launch-1","module","artifact","entry.js",4096)
  registry.close(first){error->check(error==null);complete=true}
  check(cancelled&&!complete&&network.pins==1);rejected{registry.enter(first,current)};rejected{work.checkpoint()}
  work.close();check(complete&&network.pins==0)
  val next=token();val second=registry.enter(next,current)
  rejected{second.consumeExecution("native-launch-1","module","artifact","lazy.js",4096)}
  rejected{second.consumeExecution("native-launch-2","module","artifact","entry.js",4096)}
  rejected{second.consumeExecution("native-launch-2","module","changed","new.js",4096)}
  second.consumeExecution("native-launch-2","module","artifact","lazy.js",4096)
  registry.close(unrelated){check(it==null)} // An unbound factory cannot close another actual launch.
  for(n in 0 until 3000){second.consumeExecution("native-launch-2","moduleA","artifactA","chunk-$n.js",4096);second.consumeExecution("native-launch-2","moduleB","artifactB","chunk-$n.js",4096)}
  rejected{second.consumeExecution("native-launch-3","moduleA","artifactA","chunk-0.js",4096)}
  second.close();registry.close(next){check(it==null)}
  val failed=token();val failedWork=registry.enter(failed,current);network.failClose=true;rejected{failedWork.close()};var failedDrain=false
  registry.close(failed){error->failedDrain=error!=null};check(failedDrain&&network.pins==0)
  rejected{registry.close("rel3:missing"){}}
  val before=network.pins;realm="new-realm";rejected{registry.enter(token(),current)};check(network.pins==before)
  println("runtime-lifetime-and-6000-path-retention-passed")
 }
`,
      );
      const cache = path.join(
        os.homedir(),
        ".gradle/caches/modules-2/files-2.1",
      );
      const jars = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map((p) => jar(path.join(cache, p)));
      const json = jar(path.join(cache, "org.json/json/20180813"));
      const java =
        "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
      const output = path.join(dir, "classes");
      run(java, [
        "-cp",
        jars.join(path.delimiter),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        [jars[1], json].join(path.delimiter),
        "-d",
        output,
        ...files,
        path.join(
          root,
          "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/ResourceSessionAuthorityV3.kt",
        ),
        path.join(
          root,
          "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationResourceJsonV3.kt",
        ),
        path.join(
          root,
          "packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionReleaseRuntimeV3.kt",
        ),
      ]);
      assert.equal(
        run(java, [
          "-cp",
          [output, jars[1], json].join(path.delimiter),
          "org.foundation.session.RunnerKt",
        ]),
        "runtime-lifetime-and-6000-path-retention-passed",
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
