import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

// Compile the actual observer/progress methods. Session authority, event delivery
// and task cancellation are explicit ports; this is not an iOS HTTP/device test.
test(
  "actual iOS progress skips undelivered events and freshly authorizes delivery",
  {
    skip:
      process.platform !== "darwin" ||
      process.env.FOUNDATION_HTTP_IOS_PROGRESS_TESTS !== "1",
  },
  () => {
    const source = fs.readFileSync(
      new URL("../ios/FoundationNetwork.mm", import.meta.url),
      "utf8",
    );
    const start = source.indexOf("- (void)startObserving {");
    const end = source.indexOf("- (void)URLSession:", start);
    assert.ok(
      start >= 0 && end > start,
      "actual production methods must exist",
    );
    const methods = source.slice(start, end);
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-ios-progress-"),
    );
    try {
      const file = path.join(work, "Progress.mm");
      fs.writeFileSync(
        file,
        String.raw`
#import <Foundation/Foundation.h>
#include <stdio.h>
@interface TaskPort : NSObject
@property NSUInteger cancelled;
- (void)cancel;
@end
@implementation TaskPort
- (void)cancel { _cancelled++; }
@end
@interface FoundationNetworkTask : NSObject
@property BOOL terminal;
@property NSTimeInterval lastProgress;
@property NSString *requestId;
@property NSString *moduleId;
@property NSString *sessionId;
@property NSString *authentication;
@property id managedIdentity;
@property id managedFence;
@property TaskPort *task;
@end
@implementation FoundationNetworkTask
@end
@interface OwnerPort : NSObject
@property NSUInteger calls;
@property BOOL reject;
@property BOOL inside;
@property(copy) void (^beforeWork)(void);
- (id)withNetworkIdentity:(id)identity fence:(id)fence moduleId:(NSString *)module
          authentication:(NSString *)authentication work:(id (^)(NSString *))work;
- (id)legacyTransaction:(id (^)(void))work;
@end
@implementation OwnerPort
- (id)withNetworkIdentity:(id)i fence:(id)f moduleId:(NSString *)m
          authentication:(NSString *)a work:(id (^)(NSString *))work {
  _calls++;
  if (_reject) @throw [NSException exceptionWithName:@"FixtureCurrentRejected" reason:nil userInfo:nil];
  _inside = YES;
  @try { if (_beforeWork) _beforeWork(); return work(nil); }
  @finally { _inside = NO; }
}
- (id)legacyTransaction:(id (^)(void))work { return work(); }
@end
static NSString *FNN3Error(NSException *error) { return @"E_FIXTURE_CURRENT"; }
@interface FoundationNetwork : NSObject
@property(readonly) OwnerPort *owner;
@property NSMutableArray *events;
@property NSString *failure;
- (void)startObserving;
- (void)stopObserving;
- (void)progress:(FoundationNetworkTask *)item direction:(NSString *)direction
    transferred:(uint64_t)transferred total:(uint64_t)total;
- (void)sendEventWithName:(NSString *)name body:(id)body;
- (void)finishRaw:(FoundationNetworkTask *)item code:(NSString *)code value:(id)value;
@end
@implementation FoundationNetwork {
  OwnerPort *_ownerV3;
  BOOL _observing;
}
- (instancetype)init {
  if ((self = [super init])) { _ownerV3 = [OwnerPort new]; _events = [NSMutableArray new]; }
  return self;
}
- (OwnerPort *)owner { return _ownerV3; }
- (void)sendEventWithName:(NSString *)name body:(id)body {
  NSCAssert(_ownerV3.inside, @"emission must remain inside fresh authorization");
  [_events addObject:body];
}
- (void)finishRaw:(FoundationNetworkTask *)item code:(NSString *)code value:(id)value {
  item.terminal = YES; _failure = code;
}
` +
          methods +
          String.raw`
@end
static FoundationNetworkTask *Task(void) {
  FoundationNetworkTask *task = [FoundationNetworkTask new];
  task.requestId = @"fixture-request"; task.moduleId = @"fixture-module";
  task.sessionId = @"fixture-session"; task.authentication = @"none";
  task.managedIdentity = @1; task.managedFence = @1; task.task = [TaskPort new];
  return task;
}
#define CHECK(x) do { if (!(x)) { fprintf(stderr, "check failed line %d\n", __LINE__); return 1; } } while (0)
int main(void) { @autoreleasepool {
  FoundationNetwork *network = [FoundationNetwork new];
  FoundationNetworkTask *task = Task();
  network.owner.reject = YES;
  [network progress:task direction:@"download" transferred:1 total:100];
  CHECK(network.owner.calls == 0 && network.events.count == 0 && !task.terminal);
  network.owner.reject = NO;
  [network startObserving];
  [network progress:task direction:@"download" transferred:1 total:100];
  CHECK(network.owner.calls == 1 && network.events.count == 1);
  [network progress:task direction:@"download" transferred:2 total:100];
  CHECK(network.owner.calls == 1 && network.events.count == 1);
  [network stopObserving];
  network.owner.reject = YES;
  [network progress:task direction:@"download" transferred:100 total:100];
  CHECK(network.owner.calls == 1 && !task.terminal && network.events.count == 1);
  [network startObserving];
  [network progress:task direction:@"download" transferred:100 total:100];
  CHECK(network.owner.calls == 2 && task.terminal && task.task.cancelled == 1);
  CHECK([network.failure isEqual:@"E_FIXTURE_CURRENT"] && network.events.count == 1);
  [network progress:task direction:@"download" transferred:100 total:100];
  CHECK(network.owner.calls == 2 && task.task.cancelled == 1);
  task = Task(); network.owner.reject = NO;
  __weak FoundationNetwork *weakNetwork = network;
  network.owner.beforeWork = ^{ [weakNetwork stopObserving]; };
  [network progress:task direction:@"download" transferred:100 total:100];
  CHECK(network.owner.calls == 3 && network.events.count == 1);
  network.owner.beforeWork = nil;
  [network startObserving];
  [network progress:task direction:@"download" transferred:100 total:100];
  CHECK(network.owner.calls == 4 && network.events.count == 2);
  [network progress:task direction:@"download" transferred:100 total:100];
  CHECK(network.owner.calls == 5 && network.events.count == 3);
  puts("PASS actual iOS progress observer, throttle, fresh admission, cancellation and removal race");
  return 0;
} }
`,
      );
      const binary = path.join(work, "progress");
      const compile = spawnSync(
        "xcrun",
        [
          "--sdk",
          "macosx",
          "clang++",
          "-O2",
          "-fobjc-arc",
          "-fblocks",
          "-framework",
          "Foundation",
          file,
          "-o",
          binary,
        ],
        { encoding: "utf8" },
      );
      assert.equal(compile.status, 0, compile.stdout + compile.stderr);
      const run = spawnSync(binary, [], { encoding: "utf8", timeout: 10000 });
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.match(run.stdout, /PASS actual iOS progress/);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
