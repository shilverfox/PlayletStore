import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const enabled = process.env.FOUNDATION_NATIVE_SESSION_PORTS === "1";
const library = path.resolve(import.meta.dirname, "..");
let work, iosBinary, kotlin;
function dir() {
  return (work ??= fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-session-host-ports-"),
  ));
}
function run(command, args) {
  const r = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 8e6,
  });
  assert.equal(r.status, 0, r.stdout + r.stderr + String(r.error ?? ""));
  return r.stdout;
}
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
function prepareIOS() {
  if (iosBinary) return iosBinary;
  const file = path.join(dir(), "host.mm");
  fs.writeFileSync(
    file,
    String.raw`
#import <Foundation/Foundation.h>
#import "FoundationSessionHostInternal.h"
#include <sys/file.h>
#include <fcntl.h>
#include <unistd.h>
static void Must(BOOL value){if(!value)abort();}
static BOOL Throws(void(^work)(void)){@try{work();return NO;}@catch(NSException *e){return [e.name isEqual:@"FoundationSession"];}}
@interface NativePort:NSObject<FoundationSessionModuleStoragePort>
@property NSString *mode;@property(copy) id(^late)(void);@property NSUInteger validations;@property BOOL held;
@end
@implementation NativePort
- (id)withExclusiveLock:(id(^)(void))work {
 if([self.mode isEqual:@"none"])return @"fake";
 if([self.mode isEqual:@"late"]){self.late=work;return nil;}
 if([self.mode isEqual:@"thread"]){__block id result;dispatch_semaphore_t done=dispatch_semaphore_create(0);NSThread *thread=[[NSThread alloc]initWithBlock:^{result=work();dispatch_semaphore_signal(done);}];[thread start];dispatch_semaphore_wait(done,DISPATCH_TIME_FOREVER);return result;}
 if([self.mode isEqual:@"swallow"]){@try{return work();}@catch(NSException*){return @"swallowed";}}
 self.held=YES;@try {id value=work();if([self.mode isEqual:@"double"])work();if([self.mode isEqual:@"substitute"])return @"forged";return value;}@finally{self.held=NO;}
}
- (void)validateDebugInventory:(id)registry {self.validations++;Must([registry isEqual:@"actual registry"]);}
@end
int main(int argc,char **argv){@autoreleasepool{
 NSString *mode=@(argv[1]);NativePort *port=[NativePort new];port.mode=mode;
 FoundationSessionHostConfiguration *config=[[FoundationSessionHostConfiguration alloc]initWithModuleStorage:port];
 if([mode isEqual:@"missing"]){Must(Throws(^{FoundationSessionRequiredHostConfiguration();}));Must(!FoundationSessionConfigureHost(config));puts("PASS missing frozen");return 0;}
 Must(FoundationSessionConfigureHost(config));Must(FoundationSessionConfigureHost(config));Must(!FoundationSessionConfigureHost([[FoundationSessionHostConfiguration alloc]initWithModuleStorage:port]));
 __block NSUInteger calls=0;id(^work)(void)=^id{calls++;Must(port.held);return @"actual";};
 if([mode isEqual:@"none"]||[mode isEqual:@"double"]||[mode isEqual:@"thread"]||[mode isEqual:@"late"]){Must(Throws(^{FoundationSessionWithModuleStorageLock(work);}));Must(calls==([mode isEqual:@"double"]?1:0));if(port.late){port.late();Must(calls==0);}}
 else if([mode isEqual:@"swallow"]){Must(Throws(^{FoundationSessionWithModuleStorageLock(^id{calls++;@throw [NSException exceptionWithName:@"work" reason:nil userInfo:nil];});}));Must(calls==1);}
 else if([mode isEqual:@"null"]){Must(FoundationSessionWithModuleStorageLock(^id{Must(port.held);calls++;return nil;})==nil&&calls==1);}
 else {Must([FoundationSessionWithModuleStorageLock(work)isEqual:@"actual"]&&calls==1);FoundationSessionValidateModuleInventory(@"actual registry");Must(port.validations==1);}
 puts("PASS actual Foundation host port");return 0;
}}
`,
  );
  iosBinary = path.join(dir(), "host");
  run("xcrun", [
    "clang++",
    "-std=c++20",
    "-fobjc-arc",
    "-fblocks",
    "-framework",
    "Foundation",
    "-I",
    path.join(library, "ios"),
    "-x",
    "objective-c++",
    path.join(library, "ios/FoundationSessionHostConfiguration.m"),
    file,
    "-o",
    iosBinary,
  ]);
  return iosBinary;
}
for (const scenario of [
  "missing",
  "normal",
  "substitute",
  "none",
  "double",
  "thread",
  "late",
  "swallow",
  "null",
])
  test(
    "actual Foundation Session native IO callback contract: " + scenario,
    { skip: !enabled || process.platform !== "darwin" },
    () => assert.match(run(prepareIOS(), [scenario]), /^PASS /),
  );
function jar(base) {
  for (const f of fs.readdirSync(base, { withFileTypes: true })) {
    const p = path.join(base, f.name);
    if (f.isFile() && f.name.endsWith(".jar")) return p;
    if (f.isDirectory()) {
      const got = jar(p);
      if (got) return got;
    }
  }
}
function prepareKotlin() {
  if (kotlin) return kotlin;
  const base = path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1"),
    jars = [
      "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
      "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
      "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
      "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
      "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
      "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
      "org.jetbrains/annotations/13.0",
    ].map((p) => jar(path.join(base, p)));
  assert.ok(jars.every(Boolean));
  const context = path.join(dir(), "Context.kt");
  fs.writeFileSync(context, "package android.content\nopen class Context\n");
  const code = path.join(dir(), "Contract.kt");
  fs.writeFileSync(
    code,
    String.raw`package org.foundation.session
import android.content.Context
object FoundationCandidateEnrollmentGateV1 {var received:Context?=null;fun preBootCheck(context:Context){check(FoundationSessionHost.configuration().applicationId=="owned.test");received=context}}
class Port:SessionModuleStoragePort {var enters=0;var inventory=0;override fun <T> withExclusiveLock(context:Context,work:()->T):T{enters++;return work()};override fun validateEmptyLegacyInventory(context:Context){inventory++}}
fun main(args:Array<String>){val ctx=Context();val port=Port();val config=SessionHostConfiguration("owned.test",false,false,"",port)
 if(args[0]=="missing"){check(runCatching{FoundationSessionHost.configuration()}.isFailure);check(FoundationCandidateEnrollmentGateV1.received==null)}else{
 FoundationSessionHost.configure(config);FoundationSessionHost.configure(config);check(FoundationSessionHost.configuration()===config)
 check(runCatching{FoundationSessionHost.configure(SessionHostConfiguration("different",true,true,"bad",port))}.isFailure)
 check(!FoundationSessionHost.configuration().internalHost&&!FoundationSessionHost.configuration().candidateKeyProviderEnabled&&FoundationSessionHost.configuration().candidateKeySigningPolicyHash=="")
 FoundationSessionHost.preBootCheck(ctx);check(FoundationCandidateEnrollmentGateV1.received===ctx)
 check(FoundationSessionHost.configuration().moduleStorage.withExclusiveLock(ctx){"real result"}=="real result");FoundationSessionHost.configuration().moduleStorage.validateEmptyLegacyInventory(ctx);check(port.enters==1&&port.inventory==1)
 };println("PASS native configuration "+args[0])}
`,
  );
  const java = path.join(
      process.env.FOUNDATION_NATIVE_TEST_JDK ??
        "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
      "bin/java",
    ),
    classes = path.join(dir(), "classes"),
    cp = [classes, jars[1], jars.at(-1)].join(path.delimiter);
  run(java, [
    "-cp",
    jars.join(path.delimiter),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    [jars[1], jars.at(-1)].join(path.delimiter),
    "-d",
    classes,
    path.join(
      library,
      "android/src/main/java/org/foundation/session/SessionHostConfiguration.kt",
    ),
    context,
    code,
  ]);
  return (kotlin = { java, cp });
}
for (const scenario of ["missing", "configured"])
  test(
    "actual Kotlin Session immutable native configuration: " + scenario,
    { skip: !enabled },
    () => {
      const { java, cp } = prepareKotlin();
      assert.match(
        run(java, ["-cp", cp, "org.foundation.session.ContractKt", scenario]),
        /^PASS /,
      );
    },
  );
