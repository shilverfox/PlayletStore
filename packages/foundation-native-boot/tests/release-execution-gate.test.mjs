import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const enabled = process.env.FOUNDATION_NATIVE_BOOT_PORTS === "1";
const sourceFile = path.resolve(
  import.meta.dirname,
  "../ios/FoundationBoot.mm",
);
function section(source, from, to) {
  const start = source.indexOf(from),
    end = source.indexOf(to, start);
  assert(start >= 0 && end > start, "Actual Boot source boundary changed");
  return source.slice(start, end);
}
test(
  "actual native Boot gate admits current healthy lazy chunks and rejects expired, historical or superseded launches",
  { skip: !enabled || process.platform !== "darwin" },
  () => {
    // Execute the actual method, not a second implementation. BootCurrent/lock
    // are explicit authenticated-state ports: this is not a HMAC/OS-lock test.
    const native = fs.readFileSync(sourceFile, "utf8");
    const requireCode = section(
      native,
      "static void BootRequire(BOOL condition)",
      "// Native host configuration only;",
    );
    const integerCode = section(
      native,
      "static BOOL BootInteger(",
      "static void BootValidate(",
    );
    const method = section(
      native,
      "+ (id)withReleaseLaunchGate:",
      "+ (NSDictionary *)beginHostBoot",
    );
    const work = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "boot-release-execution-")),
    );
    try {
      const file = path.join(work, "gate.mm"),
        binary = path.join(work, "gate");
      fs.writeFileSync(
        file,
        String.raw`
#import <Foundation/Foundation.h>
#import <math.h>
static const NSUInteger BootThreshold=3;
static NSMutableDictionary *Fixture;
` +
          requireCode +
          integerCode +
          String.raw`
static id BootLocked(id (^work)(void)) { return work(); }
static NSMutableDictionary *BootCurrent(NSString *boot) { BootRequire([Fixture[@"bootId"] isEqual:boot]);return Fixture; }
@interface FoundationBootLedger:NSObject
+ (id)withReleaseLaunchGate:(NSString *)boot scopeKey:(NSString *)scope releaseId:(NSString *)release launchId:(NSString *)launch generation:(NSNumber *)generation work:(id (^)(void))work;
@end
@implementation FoundationBootLedger
` +
          method +
          String.raw`
@end
static NSString *Scope, *Release;
static NSDictionary *Pending(BOOL expired) { return @{@"scopeKey":Scope,@"releaseId":Release,@"launchId":@"launch",@"generation":@1,@"deadlineUptime":@(NSProcessInfo.processInfo.systemUptime+(expired?-1:30))}; }
static NSDictionary *Health(NSString *boot,NSString *status) { return @{@"kind":@"healthy",@"scopeKey":Scope,@"releaseId":Release,@"id":@"launch",@"generation":@1,@"bootId":boot,@"status":status}; }
static void Reset(void) { Fixture=[@{@"bootId":@"current-boot",@"hostFailures":@0,@"releasePending":NSNull.null,@"healthCommit":NSNull.null,@"policyCancellation":NSNull.null} mutableCopy]; }
static BOOL Admit(NSString *launch) { __block BOOL called=NO; @try {[FoundationBootLedger withReleaseLaunchGate:@"current-boot" scopeKey:Scope releaseId:Release launchId:launch generation:@1 work:^id {called=YES;return @YES;}];return called;} @catch(NSException *error) {if(called)abort();return NO;} }
static void Expect(BOOL value) {if(!value)abort();}
int main(void) {@autoreleasepool {
 Scope=[@"" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0];Release=[@"r-" stringByAppendingString:[@"" stringByPaddingToLength:64 withString:@"b" startingAtIndex:0]];
 Reset();Fixture[@"releasePending"]=Pending(NO);Expect(Admit(@"launch"));
 Reset();Fixture[@"releasePending"]=Pending(YES);Expect(!Admit(@"launch"));
 Reset();Fixture[@"healthCommit"]=Health(@"current-boot",@"acknowledged");Expect(Admit(@"launch"));
 Reset();Fixture[@"healthCommit"]=Health(@"current-boot",@"pending");Expect(Admit(@"launch"));
 Reset();Fixture[@"healthCommit"]=Health(@"old-boot",@"acknowledged");Expect(!Admit(@"launch"));
 Reset();Fixture[@"healthCommit"]=Health(@"current-boot",@"acknowledged");Expect(!Admit(@"other-launch"));
 Reset();Fixture[@"releasePending"]=[Pending(NO) mutableCopy];[(NSMutableDictionary *)Fixture[@"releasePending"] setObject:@"new-launch" forKey:@"launchId"];Expect(!Admit(@"launch"));Expect(Admit(@"new-launch"));
 Reset();Fixture[@"policyCancellation"]=@{@"kind":@"policy"};Expect(!Admit(@"launch"));
 Reset();Fixture[@"failureCommit"]=@{@"kind":@"failed"};Expect(!Admit(@"launch"));
 Reset();Fixture[@"healthCommit"]=Health(@"current-boot",@"acknowledged");Fixture[@"hostFailures"]=@3;Expect(!Admit(@"launch"));
 puts("PASS 11 actual native gate scenarios; authenticated-state/lock are explicit ports");return 0;
}}
`,
      );
      const compile = spawnSync(
        "xcrun",
        [
          "clang++",
          "-std=c++20",
          "-fobjc-arc",
          "-fblocks",
          "-framework",
          "Foundation",
          file,
          "-o",
          binary,
        ],
        { encoding: "utf8", timeout: 120000 },
      );
      assert.equal(compile.status, 0, compile.stdout + compile.stderr);
      const run = spawnSync(binary, [], { encoding: "utf8", timeout: 30000 });
      assert.equal(
        run.status,
        0,
        run.stdout + run.stderr + String(run.error ?? ""),
      );
      assert.match(run.stdout, /^PASS 11 actual native gate scenarios/);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
