/** Actual native methods with explicit authenticated-state, clock and lock ports.
 * This validates ledger policy/defaults; it does not claim OS-key/file durability. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const enabled = process.env.FOUNDATION_NATIVE_BOOT_PORTS === "1";
const root = path.resolve(import.meta.dirname, "../../..");
let work;
const owned = () =>
  (work ??= fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-boot-failure-ports-"),
  ));
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
function run(bin, args) {
  const r = spawnSync(bin, args, {
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 5e6,
  });
  assert.equal(r.status, 0, r.stdout + r.stderr + String(r.error ?? ""));
  return r.stdout;
}
function span(source, from, to) {
  const a = source.indexOf(from),
    b = source.indexOf(to, a + from.length);
  assert(a >= 0 && b > a, "Actual native source boundary changed: " + from);
  return source.slice(a, b);
}
function jar(relative) {
  const base = path.join(
    os.homedir(),
    ".gradle/caches/modules-2/files-2.1",
    relative,
  );
  for (const h of fs.readdirSync(base)) {
    const found = fs
      .readdirSync(path.join(base, h))
      .find((n) => n.endsWith(".jar"));
    if (found) return path.join(base, h, found);
  }
  throw Error("Installed native compiler missing: " + relative);
}
const release = "r-" + "a".repeat(64),
  scope = "b".repeat(64);
const state = {
  schemaVersion: 1,
  revision: 0,
  binaryId: "binary",
  bootId: "boot",
  hostPending: false,
  hostFailures: 0,
  releasePending: {
    scopeKey: scope,
    releaseId: release,
    launchId: "launch",
    generation: 1,
    deadlineElapsedMs: 50000,
    deadlineUptime: 50000,
  },
  releaseFailures: {},
  startedAt: 1,
  healthCommit: null,
  policyCancellation: null,
};

test(
  "actual Kotlin failure journal preserves disabled legacy state and validates enabled prepare/read/ACK/reuse policy",
  { skip: !enabled },
  () => {
    const directory = owned(),
      current = fs.readFileSync(
        path.join(
          root,
          "packages/foundation-native-boot/android/src/main/java/org/foundation/boot/FoundationBootLedger.kt",
        ),
        "utf8",
      );
    const original = JSON.parse(
      fs.readFileSync(
        path.join(import.meta.dirname, "fixtures/mobile-original.json"),
        "utf8",
      ),
    ).files.find((r) => r.path.endsWith("/FoundationBootLedger.kt")).utf8Source;
    const validators = (source) =>
      span(source, "private fun valid(", "private fun read(") +
      span(source, "private fun failRelease(", "private fun snapshotValue(");
    const source = `package org.foundation.boot
import org.json.JSONObject
import android.content.Context
object OldBoot {
 ${validators(original)}
 fun validate(v:JSONObject)=valid(v)
 fun fail(v:JSONObject)=failRelease(v,v.getJSONObject("releasePending"))
}
object NewBoot {
 private var failureJournalConfigured=false
 private var failureJournalEnabled=false
 private const val THRESHOLD=3
 var state=JSONObject();var writes=0
 private fun <T> locked(context:Context,work:()->T):T=work()
 private fun current(context:Context,bootId:String):JSONObject {check(bootId=="boot");return state}
 private fun write(context:Context,v:JSONObject):JSONObject {valid(v);writes++;state=v;return v}
 private fun snapshotValue(v:JSONObject)=JSONObject(v.toString())
 ${span(current, "fun configureReleaseFailureJournal(", "  private fun root(")}
 ${validators(current)}
 ${span(current, "fun beginRelease(", "  @Synchronized\n  fun getPolicyCancellation(")}
 ${span(current, "fun prepareReleaseFailure(", "  @Synchronized\n  fun ackReleaseHealth(")}
 fun validate(v:JSONObject)=valid(v)
 fun fail(v:JSONObject)=failRelease(v,v.getJSONObject("releasePending"))
}
private fun rejects(work:()->Unit){var rejected=false;try{work()}catch(_:Exception){rejected=true};check(rejected)}
fun main(args:Array<String>){
 val ctx=Context();fun fresh()=JSONObject(java.io.File(args[0]).readText())
 val old=fresh();val modern=fresh();OldBoot.validate(old);NewBoot.validate(modern)
 OldBoot.fail(old);NewBoot.fail(modern);check(!modern.has("failureCommit"));check(old.getJSONObject("releaseFailures").getJSONObject("${release}").getInt("count")==modern.getJSONObject("releaseFailures").getJSONObject("${release}").getInt("count"))
 NewBoot.state=fresh();val pristine=NewBoot.state.toString();rejects{NewBoot.prepareReleaseFailure(ctx,"boot","${release}","launch",1,"${scope}")};check(NewBoot.state.toString()==pristine && NewBoot.writes==0)
 NewBoot.configureReleaseFailureJournal(true);NewBoot.configureReleaseFailureJournal(true);rejects{NewBoot.configureReleaseFailureJournal(false)}
 NewBoot.prepareReleaseFailure(ctx,"boot","${release}","launch",1,"${scope}");check(NewBoot.writes==1);NewBoot.validate(NewBoot.state)
 val journal=NewBoot.getReleaseFailure(ctx,"boot","${scope}") as JSONObject;check(journal.getString("kind")=="failed");journal.put("status","tampered");check((NewBoot.getReleaseFailure(ctx,"boot","${scope}") as JSONObject).getString("status")=="pending")
 NewBoot.prepareReleaseFailure(ctx,"boot","${release}","launch",1,"${scope}");check(NewBoot.writes==1)
 val before=NewBoot.state.toString();rejects{NewBoot.ackReleaseFailure(ctx,"boot","c".repeat(64),"${release}","launch",1,"boot")};check(NewBoot.state.toString()==before)
 rejects{NewBoot.beginReleaseScoped(ctx,"boot","${release}","next",2,"${scope}")};check(NewBoot.state.toString()==before)
 NewBoot.ackReleaseFailure(ctx,"boot","${scope}","${release}","launch",1,"boot");check(NewBoot.writes==2);NewBoot.ackReleaseFailure(ctx,"boot","${scope}","${release}","launch",1,"boot");check(NewBoot.writes==2)
 NewBoot.beginReleaseScoped(ctx,"boot","${release}","next",2,"${scope}");check(!NewBoot.state.has("failureCommit") && NewBoot.writes==3)
 val invalid=fresh();NewBoot.fail(invalid);invalid.getJSONObject("failureCommit").put("generation",0);rejects{NewBoot.validate(invalid)}
 println("PASS actual Kotlin default + typed native failure lifecycle")
}`;
    const file = path.join(directory, "Failure.kt");
    fs.writeFileSync(file, source);
    fs.writeFileSync(
      path.join(directory, "Context.kt"),
      "package android.content\nclass Context",
    );
    fs.writeFileSync(
      path.join(directory, "Clock.kt"),
      "package android.os\nobject SystemClock {fun elapsedRealtime():Long=1000}",
    );
    const compiler = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map(jar),
      json = jar("org.json/json/20180813"),
      classes = path.join(directory, "classes");
    const java = path.join(
        process.env.FOUNDATION_NATIVE_TEST_JDK ??
          "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
        "bin/java",
      ),
      cp = [compiler[1], compiler.at(-1), json].join(path.delimiter);
    run(java, [
      "-cp",
      compiler.join(path.delimiter),
      "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
      "-no-stdlib",
      "-no-reflect",
      "-classpath",
      cp,
      "-d",
      classes,
      file,
      path.join(directory, "Context.kt"),
      path.join(directory, "Clock.kt"),
    ]);
    const input = path.join(directory, "state.json");
    fs.writeFileSync(input, JSON.stringify(state));
    assert.match(
      run(java, [
        "-cp",
        classes + path.delimiter + cp,
        "org.foundation.boot.FailureKt",
        input,
      ]),
      /^PASS actual Kotlin/,
    );
  },
);

test(
  "actual Foundation failure journal preserves disabled legacy state and validates enabled prepare/read/ACK/reuse policy",
  { skip: !enabled || process.platform !== "darwin" },
  () => {
    const current = fs.readFileSync(
      path.join(root, "packages/foundation-native-boot/ios/FoundationBoot.mm"),
      "utf8",
    );
    const original = JSON.parse(
      fs.readFileSync(
        path.join(import.meta.dirname, "fixtures/mobile-original.json"),
        "utf8",
      ),
    ).files.find((r) => r.path.endsWith("/FoundationBoot.mm")).utf8Source;
    const old =
      span(
        original,
        "static void BootValidate(",
        "static NSMutableDictionary *BootRead(",
      ).replaceAll("BootValidate", "OldValidate") +
      span(
        original,
        "static void BootFailRelease(",
        "static NSDictionary *BootSnapshot(",
      ).replaceAll("BootFailRelease", "OldFail");
    const source = `#import <Foundation/Foundation.h>
#import <math.h>
typedef void (^RCTPromiseResolveBlock)(id);
typedef void (^RCTPromiseRejectBlock)(NSString *,NSString *,NSError *);
#define RCT_EXPORT_METHOD(method) -(void)method
static BOOL BootFailureJournalConfigured, BootFailureJournalEnabled;
static const NSUInteger BootThreshold=3;
static NSMutableDictionary *Fixture;
static int Writes;
static void BootRequire(BOOL value){if(!value)@throw [NSException exceptionWithName:@"FoundationBoot" reason:@"fixture rejected" userInfo:nil];}
static unsigned long long BootNow(void){return 1000;}
${span(current, "static BOOL BootReleaseId(", "static void BootValidate(")}
${old}
${span(current, "static void BootValidate(", "static NSMutableDictionary *BootRead(")}
${span(current, "static void BootFailRelease(", "static NSDictionary *BootSnapshot(")}
static NSMutableDictionary *BootCurrent(NSString *boot){BootRequire([boot isEqual:@"boot"]);return Fixture;}
static id BootLocked(id(^work)(void)){return work();}
static NSMutableDictionary *BootWrite(NSMutableDictionary *value){BootValidate(value);Writes++;return value;}
static NSDictionary *BootSnapshot(NSDictionary *value){return value;}
@interface FoundationBootLedger:NSObject
@end
@implementation FoundationBootLedger
${span(current, "+ (void)configureReleaseFailureJournal:", "+ (id)withSessionGate:")}
@end
@interface FoundationBoot:NSObject
@end
@implementation FoundationBoot
-(void)result:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject work:(id(^)(void))work {@try{resolve(work());}@catch(NSException *){reject(@"E_BOOT",@"native failure",nil);}}
${span(current, "RCT_EXPORT_METHOD(beginRelease :", "RCT_EXPORT_METHOD(getPolicyCancellation :")}
${span(current, "RCT_EXPORT_METHOD(prepareReleaseFailure :", "RCT_EXPORT_METHOD(getReleaseHealth :")}
@end
static NSMutableDictionary *Copy(id value){return [NSJSONSerialization JSONObjectWithData:[NSJSONSerialization dataWithJSONObject:value options:0 error:nil] options:NSJSONReadingMutableContainers error:nil];}
static BOOL Call(void(^work)(RCTPromiseResolveBlock,RCTPromiseRejectBlock)){__block BOOL rejected=NO;work(^(id){},^(NSString *,NSString *,NSError *){rejected=YES;});return !rejected;}
int main(int argc,char **argv){@autoreleasepool{
 NSDictionary *initial=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:@(argv[1])] options:NSJSONReadingMutableContainers error:nil];
 NSMutableDictionary *a=Copy(initial),*b=Copy(initial);OldValidate(a);BootValidate(b);OldFail(a,a[@"releasePending"]);BootFailRelease(b,b[@"releasePending"]);BootRequire(!b[@"failureCommit"] && [a[@"releaseFailures"] isEqual:b[@"releaseFailures"]]);
 FoundationBoot *bridge=[FoundationBoot new];Fixture=Copy(initial);BootRequire(!Call(^(RCTPromiseResolveBlock yes,RCTPromiseRejectBlock no){[bridge prepareReleaseFailure:@"boot" releaseId:@"${release}" launchId:@"launch" generation:@1 scopeKey:@"${scope}" resolver:yes rejecter:no];}));BootRequire(Writes==0 && [Fixture isEqual:initial]);
 [FoundationBootLedger configureReleaseFailureJournal:YES];[FoundationBootLedger configureReleaseFailureJournal:YES];BOOL refused=NO;@try{[FoundationBootLedger configureReleaseFailureJournal:NO];}@catch(NSException *){refused=YES;}BootRequire(refused);
 BootRequire(Call(^(RCTPromiseResolveBlock yes,RCTPromiseRejectBlock no){[bridge prepareReleaseFailure:@"boot" releaseId:@"${release}" launchId:@"launch" generation:@1 scopeKey:@"${scope}" resolver:yes rejecter:no];}));BootRequire(Writes==1);BootValidate(Fixture);
 __block NSDictionary *result=nil;[bridge getReleaseFailure:@"boot" scopeKey:@"${scope}" resolver:^(id v){result=v;} rejecter:^(NSString *,NSString *,NSError *){abort();}];BootRequire([result[@"kind"] isEqual:@"failed"]);
 NSDictionary *before=Copy(Fixture);BootRequire(!Call(^(RCTPromiseResolveBlock yes,RCTPromiseRejectBlock no){[bridge beginReleaseScoped:@"boot" releaseId:@"${release}" launchId:@"next" generation:@2 scopeKey:@"${scope}" resolver:yes rejecter:no];}));BootRequire([before isEqual:Fixture]);
 BootRequire(!Call(^(RCTPromiseResolveBlock yes,RCTPromiseRejectBlock no){[bridge ackReleaseFailure:@"boot" scopeKey:@"${"c".repeat(64)}" releaseId:@"${release}" launchId:@"launch" generation:@1 originBootId:@"boot" resolver:yes rejecter:no];}));BootRequire([before isEqual:Fixture]);
 for(int n=0;n<2;n++)BootRequire(Call(^(RCTPromiseResolveBlock yes,RCTPromiseRejectBlock no){[bridge ackReleaseFailure:@"boot" scopeKey:@"${scope}" releaseId:@"${release}" launchId:@"launch" generation:@1 originBootId:@"boot" resolver:yes rejecter:no];}));BootRequire(Writes==2);
 BootRequire(Call(^(RCTPromiseResolveBlock yes,RCTPromiseRejectBlock no){[bridge beginReleaseScoped:@"boot" releaseId:@"${release}" launchId:@"next" generation:@2 scopeKey:@"${scope}" resolver:yes rejecter:no];}));BootRequire(!Fixture[@"failureCommit"] && Writes==3);
 puts("PASS actual Foundation default + typed native failure lifecycle");return 0;}}
`;
    const directory = owned(),
      file = path.join(directory, "failure.mm"),
      binary = path.join(directory, "failure"),
      input = path.join(directory, "ios-state.json");
    fs.writeFileSync(file, source);
    fs.writeFileSync(input, JSON.stringify(state));
    run("xcrun", [
      "clang++",
      "-std=c++20",
      "-fobjc-arc",
      "-framework",
      "Foundation",
      file,
      "-o",
      binary,
    ]);
    assert.match(run(binary, [input]), /^PASS actual Foundation/);
  },
);
