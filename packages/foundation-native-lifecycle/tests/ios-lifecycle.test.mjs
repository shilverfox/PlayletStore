import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { tmpdir } from "node:os";

// Compile the unmodified .mm against real Foundation/NSNotification/dispatch and
// explicit UIKit/RN ports. This is not iOS process-notification/device evidence.
test(
  "actual iOS Lifecycle source: identity, protocol, notification dedup and synchronous invalidation fence",
  { skip: process.platform !== "darwin" },
  () => {
    const work = mkdtempSync(path.join(tmpdir(), "foundation-lifecycle-ios-"));
    try {
      const native = path.resolve(import.meta.dirname, "../ios");
      mkdirSync(path.join(work, "React"));
      mkdirSync(path.join(work, "UIKit"));
      writeFileSync(
        path.join(work, "React/RCTEventEmitter.h"),
        String.raw`
#pragma once
#import <Foundation/Foundation.h>
typedef void(^RCTPromiseResolveBlock)(id);
typedef void(^RCTPromiseRejectBlock)(NSString*,NSString*,NSError*);
#define RCT_EXPORT_MODULE(name)
#define RCT_EXPORT_METHOD(method) - (void)method
@interface RCTEventEmitter:NSObject
@property NSMutableArray *events;
@property NSUInteger superclassInvalidations;
- (void)sendEventWithName:(NSString*)name body:(id)value;
- (void)invalidate;
- (void)startObserving;
- (void)stopObserving;
@end
`,
      );
      writeFileSync(
        path.join(work, "UIKit/UIKit.h"),
        String.raw`
#pragma once
#import <Foundation/Foundation.h>
typedef NS_ENUM(NSInteger,UIApplicationState){UIApplicationStateActive,UIApplicationStateInactive,UIApplicationStateBackground};
@interface UIApplication:NSObject
+ (instancetype)sharedApplication;
@property UIApplicationState applicationState;
@end
#define UIApplicationDidBecomeActiveNotification @"UIApplicationDidBecomeActiveNotification"
#define UIApplicationWillResignActiveNotification @"UIApplicationWillResignActiveNotification"
#define UIApplicationDidEnterBackgroundNotification @"UIApplicationDidEnterBackgroundNotification"
#define UIApplicationDidReceiveMemoryWarningNotification @"UIApplicationDidReceiveMemoryWarningNotification"
`,
      );
      const runner = path.join(work, "Runner.mm"),
        binary = path.join(work, "runner");
      writeFileSync(
        runner,
        String.raw`
#import "FoundationLifecycle.h"
#import <UIKit/UIKit.h>
#include <stdio.h>
@interface FoundationLifecycle(TestDeclarations)
+ (BOOL)requiresMainQueueSetup;
- (dispatch_queue_t)methodQueue;
- (NSArray*)supportedEvents;
- (void)event:(NSString*)event;
- (void)getSnapshot:(NSDictionary*)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
@end
@implementation UIApplication
+ (instancetype)sharedApplication{static UIApplication *app;static dispatch_once_t once;dispatch_once(&once,^{app=[self new];app.applicationState=UIApplicationStateBackground;});return app;}
@end
@implementation RCTEventEmitter
- (instancetype)init{if((self=[super init]))_events=[NSMutableArray new];return self;}
- (void)sendEventWithName:(NSString*)name body:(id)value{NSCAssert(NSThread.isMainThread,@"RN event main thread");[_events addObject:@{@"name":name,@"value":value}];}
- (void)startObserving{}
- (void)stopObserving{}
- (void)invalidate{NSCAssert(NSThread.isMainThread,@"super invalidate main thread");_superclassInvalidations++;}
@end
static NSDictionary *Get(FoundationLifecycle *module,NSDictionary *input){
 __block NSUInteger count=0;__block id value=nil;__block NSString *code=nil,*message=nil;
 [module getSnapshot:input resolver:^(id result){count++;value=result;}rejecter:^(NSString *c,NSString *m,NSError *e){count++;code=c;message=m;}];
 NSCAssert(count==1,@"Single settlement");return @{@"value":value?:NSNull.null,@"code":code?:NSNull.null,@"message":message?:NSNull.null};
}
static NSDictionary *Snapshot(FoundationLifecycle *module){NSDictionary *result=Get(module,@{@"protocolVersion":@1});NSCAssert(result[@"code"]==NSNull.null,@"Snapshot success");return result[@"value"];}
static void Post(NSString *name){[NSNotificationCenter.defaultCenter postNotificationName:name object:nil];}
int main(){@autoreleasepool{
 NSCAssert(NSThread.isMainThread,@"Main driver");FoundationLifecycle *module=[FoundationLifecycle new];
 NSCAssert([FoundationLifecycle requiresMainQueueSetup]&&[module methodQueue]==dispatch_get_main_queue(),@"Main queue contract");
 NSCAssert([[module supportedEvents]isEqual:@[@"FoundationLifecycle"]],@"Event registration");
 NSDictionary *first=Snapshot(module),*second=Snapshot(module),*other=Snapshot([FoundationLifecycle new]);
 NSSet *keys=[NSSet setWithArray:@[@"schemaVersion",@"processId",@"realmId",@"sequence",@"appState",@"event",@"timestamp"]];
 NSCAssert([[NSSet setWithArray:first.allKeys]isEqual:keys],@"Snapshot keys");
 NSCAssert([first[@"schemaVersion"]isEqual:@1]&&[first[@"sequence"]isEqual:@0]&&[first[@"appState"]isEqual:@"background"]&&[first[@"event"]isEqual:@"snapshot"],@"Initial state");
 NSCAssert([first[@"processId"]isEqual:second[@"processId"]]&&[first[@"realmId"]isEqual:second[@"realmId"]],@"Snapshot stable");
 NSCAssert([first[@"processId"]isEqual:other[@"processId"]]&&![first[@"realmId"]isEqual:other[@"realmId"]],@"Process stable realm distinct");
 for(NSDictionary *input in @[@{},@{@"protocolVersion":@YES},@{@"protocolVersion":@2},@{@"protocolVersion":@"1"},@{@"protocolVersion":@1,@"extra":@1}]){
  NSDictionary *result=Get(module,input);NSCAssert([result[@"code"]isEqual:@"E_UNSUPPORTED"]&&[result[@"message"]isEqual:@"Lifecycle protocol unsupported"],@"Protocol fail closed");
 }
 [module startObserving];Post(UIApplicationDidBecomeActiveNotification);Post(UIApplicationDidBecomeActiveNotification);Post(UIApplicationWillResignActiveNotification);Post(UIApplicationDidEnterBackgroundNotification);Post(UIApplicationDidReceiveMemoryWarningNotification);
 NSArray *expected=@[@"foreground",@"inactive",@"background",@"lowMemory"];
 NSCAssert(module.events.count==expected.count,@"No duplicate state notification");
 for(NSUInteger i=0;i<expected.count;i++){NSDictionary *event=module.events[i];NSCAssert([event[@"name"]isEqual:@"FoundationLifecycle"]&&[event[@"value"][@"event"]isEqual:expected[i]]&&[event[@"value"][@"sequence"]isEqual:@(i+1)],@"Ordered events");}
 [module stopObserving];Post(UIApplicationDidReceiveMemoryWarningNotification);NSCAssert(module.events.count==4&&[Snapshot(module)[@"sequence"]isEqual:@5],@"Unobserved sequence retained");[module startObserving];
 // Queue a real notification before worker invalidation, then hold main until
 // exchange(true) has happened. This exercises the real source atomic fence.
 dispatch_async(dispatch_get_main_queue(),^{Post(UIApplicationDidBecomeActiveNotification);});
 dispatch_semaphore_t done=dispatch_semaphore_create(0);
 dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT,0),^{[module invalidate];[module invalidate];dispatch_semaphore_signal(done);});
 NSCAssert(dispatch_semaphore_wait(done,dispatch_time(DISPATCH_TIME_NOW,2*NSEC_PER_SEC))==0,@"Worker invalidate returns without main cleanup");
 NSCAssert(module.superclassInvalidations==0,@"Cleanup pending");
 NSDictionary *closed=Get(module,@{});NSCAssert([closed[@"code"]isEqual:@"E_DISPOSED"]&&[closed[@"message"]isEqual:@"Lifecycle disposed"],@"Snapshot fenced before queued cleanup");
 [module startObserving];[module event:@"reload"];Post(UIApplicationDidReceiveMemoryWarningNotification);NSCAssert(module.events.count==4,@"No events or synthetic reload after close");
 NSDate *deadline=[NSDate dateWithTimeIntervalSinceNow:2];while(module.superclassInvalidations==0&&deadline.timeIntervalSinceNow>0){CFRunLoopRunInMode(kCFRunLoopDefaultMode,.01,true);}
 NSCAssert(module.superclassInvalidations==1,@"One main cleanup");NSCAssert([[module valueForKey:@"tokens"]count]==0,@"All notification tokens removed");
 [module invalidate];NSCAssert(module.superclassInvalidations==1&&module.events.count==4,@"Repeated invalidate inert");
 NSData *output=[NSJSONSerialization dataWithJSONObject:@{@"passed":@YES,@"observedEvents":expected,@"firstSnapshot":first,@"nativeSource":@"actual FoundationLifecycle.mm",@"scope":@"Real Foundation notification/queue; UIKit and RN are explicit ports"} options:NSJSONWritingSortedKeys error:nil];puts([[NSString alloc]initWithData:output encoding:NSUTF8StringEncoding].UTF8String);return 0;
}}
`,
      );
      const compiled = spawnSync(
        "xcrun",
        [
          "--sdk",
          "macosx",
          "clang++",
          "-O2",
          "-std=c++20",
          "-fobjc-arc",
          "-fblocks",
          "-Wno-incompatible-pointer-types",
          "-I",
          work,
          "-I",
          native,
          runner,
          path.join(native, "FoundationLifecycle.mm"),
          "-framework",
          "Foundation",
          "-o",
          binary,
        ],
        { encoding: "utf8", timeout: 120000 },
      );
      assert.equal(compiled.status, 0, compiled.stderr);
      const result = spawnSync(binary, [], {
        encoding: "utf8",
        timeout: 10000,
      });
      assert.equal(result.status, 0, result.stderr + result.stdout);
      const value = JSON.parse(result.stdout);
      assert.equal(value.passed, true);
      assert.deepEqual(value.observedEvents, [
        "foreground",
        "inactive",
        "background",
        "lowMemory",
      ]);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  },
);
