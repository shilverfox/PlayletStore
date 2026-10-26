#import "FoundationLifecycle.h"
#import <UIKit/UIKit.h>
#include <atomic>
@implementation FoundationLifecycle {
  NSString *_realmId;
  NSString *_appState;
  NSUInteger _sequence;
  std::atomic_bool _closed;
  BOOL _observing;
  NSMutableArray *_tokens;
}
RCT_EXPORT_MODULE(FoundationLifecycle)
+ (BOOL)requiresMainQueueSetup {
  return YES;
}
- (dispatch_queue_t)methodQueue {
  return dispatch_get_main_queue();
}
- (instancetype)init {
  if ((self = [super init])) {
    _realmId = NSUUID.UUID.UUIDString;
    UIApplicationState state = UIApplication.sharedApplication.applicationState;
    _appState = state == UIApplicationStateActive       ? @"foreground"
                : state == UIApplicationStateBackground ? @"background"
                                                        : @"inactive";
    _tokens = [NSMutableArray new];
    for (NSArray *pair in @[
           @[ UIApplicationDidBecomeActiveNotification, @"foreground" ],
           @[ UIApplicationWillResignActiveNotification, @"inactive" ],
           @[ UIApplicationDidEnterBackgroundNotification, @"background" ],
           @[ UIApplicationDidReceiveMemoryWarningNotification, @"lowMemory" ]
         ]) {
      __weak FoundationLifecycle *weakSelf = self;
      [_tokens addObject:[NSNotificationCenter.defaultCenter
                             addObserverForName:pair[0]
                                         object:nil
                                          queue:NSOperationQueue.mainQueue
                                     usingBlock:^(NSNotification *note) {
                                       [weakSelf event:pair[1]];
                                     }]];
    }
  }
  return self;
}
- (NSArray<NSString *> *)supportedEvents {
  return @[ @"FoundationLifecycle" ];
}
- (void)startObserving {
  if (!_closed.load())
    _observing = YES;
}
- (void)stopObserving {
  _observing = NO;
}
- (NSDictionary *)snapshot:(NSString *)event {
  static NSString *processId;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    processId = NSUUID.UUID.UUIDString;
  });
  return @{
    @"schemaVersion" : @1,
    @"processId" : processId,
    @"realmId" : _realmId,
    @"sequence" : @(_sequence),
    @"appState" : _appState,
    @"event" : event,
    @"timestamp" : @((unsigned long long)(NSDate.date.timeIntervalSince1970 * 1000))
  };
}
- (void)event:(NSString *)event {
  if (_closed)
    return;
  if ([@[ @"foreground", @"background", @"inactive" ] containsObject:event]) {
    if ([_appState isEqual:event])
      return;
    _appState = event;
  }
  _sequence++;
  if (_observing)
    [self sendEventWithName:@"FoundationLifecycle" body:[self snapshot:event]];
}
RCT_EXPORT_METHOD(getSnapshot : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (_closed) {
    reject(@"E_DISPOSED", @"Lifecycle disposed", nil);
    return;
  }
  if (input.count != 1 || ![input[@"protocolVersion"] isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)input[@"protocolVersion"]) == CFBooleanGetTypeID() ||
      ![input[@"protocolVersion"] isEqual:@1]) {
    reject(@"E_UNSUPPORTED", @"Lifecycle protocol unsupported", nil);
    return;
  }
  resolve([self snapshot:@"snapshot"]);
}
- (void)finishInvalidation {
  for (id token in _tokens)
    [NSNotificationCenter.defaultCenter removeObserver:token];
  [_tokens removeAllObjects];
  _observing = NO;
}
- (void)invalidate {
  // Fence synchronously before queued notification/snapshot work can execute.
  if (_closed.exchange(true))
    return;
  if (NSThread.isMainThread) {
    [self finishInvalidation];
    [super invalidate];
  } else
    dispatch_async(dispatch_get_main_queue(), ^{
      [self finishInvalidation];
      [super invalidate];
    });
}
- (void)dealloc {
  for (id token in _tokens)
    [NSNotificationCenter.defaultCenter removeObserver:token];
}
@end
