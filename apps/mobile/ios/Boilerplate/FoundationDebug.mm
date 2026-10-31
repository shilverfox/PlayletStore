#import "FoundationDebug.h"
#include "FoundationDebugRuntimeV3.inc"
#import "FoundationBoot.h"
#import "FoundationDebugIdentityRegistry.h"
#import "FoundationNetwork.h"
#import "FoundationScannerViewController.h"
#import <React/RCTUtils.h>
#import <React/RCTReloadCommand.h>
#import <AVFoundation/AVFoundation.h>

@interface FoundationDebugScanTask : NSObject
@property(nonatomic, copy) NSString *requestId;
@property(nonatomic, copy) NSString *moduleId;
@property(nonatomic, copy) NSString *sessionId;
@property(nonatomic, copy) RCTPromiseResolveBlock resolve;
@property(nonatomic, copy) RCTPromiseRejectBlock reject;
@property(nonatomic, strong) FoundationSessionDebugTaskV3 *nativeTask;
@end
@implementation FoundationDebugScanTask
@end
@implementation FoundationDebug {
  FoundationDebugScanTask *_scan;
  FoundationScannerViewController *_scanner;
  NSMutableDictionary<NSString *, NSDictionary *> *_reloads;
  NSMutableSet<NSString *> *_retired;
  NSMutableArray<NSString *> *_history;
  BOOL _closed;
  BOOL _identityClosed;
  dispatch_queue_t _identityQueue;
}
@synthesize moduleRegistry = _moduleRegistry;
RCT_EXPORT_MODULE(FoundationDebug)
+ (BOOL)requiresMainQueueSetup {
  return YES;
}
- (dispatch_queue_t)methodQueue {
  return dispatch_get_main_queue();
}
- (instancetype)init {
  if ((self = [super init])) {
    _identityQueue = dispatch_queue_create("foundation.debug.identity.v2", DISPATCH_QUEUE_SERIAL);
    _reloads = [NSMutableDictionary new];
    _retired = [NSMutableSet new];
    _history = [NSMutableArray new];
  }
  return self;
}
- (BOOL)internalHost {
  id flag = NSBundle.mainBundle.infoDictionary[@"FoundationInternalHost"];
  BOOL enabled = ([flag isKindOfClass:NSNumber.class] && [flag boolValue]) ||
                 ([flag isKindOfClass:NSString.class] && [flag isEqualToString:@"YES"]);
  return enabled && !_closed;
}
- (BOOL)identity:(id)value {
  return [value isKindOfClass:NSString.class] && [value length] > 0 && [value length] <= 256 &&
         [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound;
}
- (BOOL)input:(NSDictionary *)input {
  return [input isKindOfClass:NSDictionary.class] && [self identity:input[@"requestId"]] &&
         [self identity:input[@"moduleId"]] && [self identity:input[@"sessionId"]];
}
- (void)remember:(NSString *)requestId {
  [_retired addObject:requestId];
  [_history addObject:requestId];
  if (_history.count > 1000) {
    [_retired removeObject:_history.firstObject];
    [_history removeObjectAtIndex:0];
  }
}
- (void)finishScan:(FoundationDebugScanTask *)task value:(NSString *)value code:(NSString *)code {
  if (_scan != task)
    return;
  _scan = nil;
  [self remember:task.requestId];
  FoundationScannerViewController *scanner = _scanner;
  _scanner = nil;
  [scanner dismissViewControllerAnimated:YES completion:nil];
  FoundationSessionDebugTaskV3 *native = task.nativeTask;
  task.nativeTask = nil;
  @try {
    if (code) {
      [native cancel];
      task.reject(code, @"Native debug scan terminated", nil);
    } else if (native)
      [native publish:^{
        task.resolve(value);
      }];
    else
      task.resolve(value);
  } @catch (NSException *error) {
    [native cancel];
    task.reject([error.reason hasPrefix:@"E_"] ? error.reason : @"E_DEBUG_IDENTITY_UNAVAILABLE",
                @"Stale native debug scan", nil);
  }
}
RCT_REMAP_METHOD(getCapabilities, getCapabilitiesWithResolver : (RCTPromiseResolveBlock)
                                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  BOOL internal = [self internalHost];
  AVAuthorizationStatus status = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo];
  NSString *permission = status == AVAuthorizationStatusAuthorized   ? @"granted"
                         : status == AVAuthorizationStatusDenied     ? @"denied"
                         : status == AVAuthorizationStatusRestricted ? @"restricted"
                                                                     : @"not-determined";
  resolve(@{
    @"internalHost" : @(internal),
    @"scan" : @(internal && [AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo] != nil),
    @"reload" : @(internal),
    @"cameraPermission" : permission
  });
}
RCT_EXPORT_METHOD(scan : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (![self internalHost]) {
    reject(@"E_NOT_INTERNAL", @"Internal host required", nil);
    return;
  }
  if (![self input:input]) {
    reject(@"E_INVALID_REQUEST", @"Invalid debug scan", nil);
    return;
  }
  NSString *requestId = input[@"requestId"];
  if ([_scan.requestId isEqual:requestId] || _reloads[requestId] ||
      [_retired containsObject:requestId]) {
    reject(@"E_DUPLICATE", @"Duplicate debug request", nil);
    return;
  }
  if (_scan || _reloads.count) {
    reject(@"E_BUSY", @"Debug action already active", nil);
    return;
  }
  if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
    reject(@"E_BACKGROUND", @"Foreground host required", nil);
    return;
  }
  if (![AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo]) {
    reject(@"E_NO_CAMERA", @"Camera unavailable", nil);
    return;
  }
  id usage = NSBundle.mainBundle.infoDictionary[@"NSCameraUsageDescription"];
  if (![usage isKindOfClass:NSString.class] || ![usage length]) {
    reject(@"E_UNAVAILABLE", @"Camera usage configuration missing", nil);
    return;
  }
  UIViewController *presenter = RCTPresentedViewController();
  if (!presenter || presenter.isBeingDismissed || presenter.isBeingPresented) {
    reject(@"E_UNAVAILABLE", @"Foreground presenter unavailable", nil);
    return;
  }
  FoundationDebugScanTask *task = [FoundationDebugScanTask new];
  task.requestId = requestId;
  task.moduleId = input[@"moduleId"];
  task.sessionId = input[@"sessionId"];
  task.resolve = resolve;
  task.reject = reject;
  _scan = task;
  __weak FoundationDebug *weakSelf = self;
  @try {
    task.nativeTask = FoundationSessionDebugAdmitHostTaskV3(task.moduleId, task.sessionId, ^{
      void (^cancel)(void) = ^{
        FoundationDebug *strong = weakSelf;
        if (strong && strong->_scan == task)
          [strong->_scanner cancelAndDrainWithCode:@"E_CANCELLED"];
      };
      if (NSThread.isMainThread)
        cancel();
      else
        dispatch_sync(dispatch_get_main_queue(), cancel);
    });
    if (task.nativeTask)
      FoundationSessionDebugCheckCallerRealm(
          [self.moduleRegistry moduleForName:"FoundationSession"], task.nativeTask.fence.bootId,
          task.nativeTask.fence.realmId);
  } @catch (NSException *error) {
    FoundationSessionDebugTaskV3 *native = task.nativeTask;
    task.nativeTask = nil;
    _scan = nil;
    [native cancel];
    reject([error.reason hasPrefix:@"E_"] ? error.reason : @"E_DEBUG_IDENTITY_UNAVAILABLE",
           @"Native debug admission unavailable", nil);
    return;
  }
  _scanner = [[FoundationScannerViewController alloc]
      initWithCompletion:^(NSString *value, NSString *code) {
        [weakSelf finishScan:task value:value code:code];
      }];
  @try {
    if (task.nativeTask)
      [task.nativeTask start:^{
        [presenter presentViewController:self->_scanner animated:YES completion:nil];
      }];
    else
      [presenter presentViewController:_scanner animated:YES completion:nil];
  } @catch (NSException *error) {
    [self
        finishScan:task
             value:nil
              code:[error.reason hasPrefix:@"E_"] ? error.reason : @"E_DEBUG_IDENTITY_UNAVAILABLE"];
  }
}
RCT_EXPORT_METHOD(cancel : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (![self input:input]) {
    reject(@"E_INVALID_REQUEST", @"Invalid debug cancel", nil);
    return;
  }
  NSString *requestId = input[@"requestId"];
  FoundationDebugScanTask *scan = [_scan.requestId isEqual:requestId] ? _scan : nil;
  NSDictionary *reload = _reloads[requestId];
  if ((scan && (![scan.moduleId isEqual:input[@"moduleId"]] ||
                ![scan.sessionId isEqual:input[@"sessionId"]])) ||
      (reload && (![reload[@"moduleId"] isEqual:input[@"moduleId"]] ||
                  ![reload[@"sessionId"] isEqual:input[@"sessionId"]]))) {
    reject(@"E_OWNER", @"Debug ownership mismatch", nil);
    return;
  }
  if (scan) {
    [_scanner cancelWithCode:@"E_CANCELLED"];
    resolve(@YES);
    return;
  }
  if (reload) {
    [(FoundationSessionDebugTaskV3 *)reload[@"nativeTask"] cancel];
    [_reloads removeObjectForKey:requestId];
    [self remember:requestId];
    resolve(@YES);
    return;
  }
  resolve(@NO);
}
RCT_EXPORT_METHOD(cancelScope : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (![input isKindOfClass:NSDictionary.class] || ![self identity:input[@"moduleId"]] ||
      ![self identity:input[@"sessionId"]]) {
    reject(@"E_INVALID_REQUEST", @"Invalid debug scope", nil);
    return;
  }
  NSUInteger count = 0;
  if ([_scan.moduleId isEqual:input[@"moduleId"]] &&
      [_scan.sessionId isEqual:input[@"sessionId"]]) {
    [_scanner cancelWithCode:@"E_CANCELLED"];
    count++;
  }
  for (NSString *requestId in _reloads.allKeys.copy) {
    NSDictionary *job = _reloads[requestId];
    if ([job[@"moduleId"] isEqual:input[@"moduleId"]] &&
        [job[@"sessionId"] isEqual:input[@"sessionId"]]) {
      [(FoundationSessionDebugTaskV3 *)job[@"nativeTask"] cancel];
      [_reloads removeObjectForKey:requestId];
      [self remember:requestId];
      count++;
    }
  }
  resolve(@(count));
}
RCT_EXPORT_METHOD(reload : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (![self internalHost]) {
    reject(@"E_NOT_INTERNAL", @"Internal host required", nil);
    return;
  }
  if (![self input:input]) {
    reject(@"E_INVALID_REQUEST", @"Invalid reload request", nil);
    return;
  }
  NSString *requestId = input[@"requestId"];
  if ([_scan.requestId isEqual:requestId] || _reloads[requestId] ||
      [_retired containsObject:requestId]) {
    reject(@"E_DUPLICATE", @"Duplicate debug request", nil);
    return;
  }
  if (_scan || _reloads.count) {
    reject(@"E_BUSY", @"Debug action already active", nil);
    return;
  }
  if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
    reject(@"E_BACKGROUND", @"Foreground host required", nil);
    return;
  }
  NSMutableDictionary *job =
      [@{@"moduleId" : input[@"moduleId"], @"sessionId" : input[@"sessionId"]} mutableCopy];
  __weak FoundationDebug *weakSelf = self;
  @try {
    FoundationSessionDebugTaskV3 *native =
        FoundationSessionDebugAdmitHostTaskV3(input[@"moduleId"], input[@"sessionId"], ^{
          void (^cancel)(void) = ^{
            FoundationDebug *strong = weakSelf;
            if (strong && strong->_reloads[requestId] == job) {
              [strong->_reloads removeObjectForKey:requestId];
              [strong remember:requestId];
            }
            [job removeObjectForKey:@"nativeTask"];
          };
          if (NSThread.isMainThread)
            cancel();
          else
            dispatch_sync(dispatch_get_main_queue(), cancel);
        });
    if (native) {
      job[@"nativeTask"] = native;
      FoundationSessionDebugCheckCallerRealm(
          [self.moduleRegistry moduleForName:"FoundationSession"], native.fence.bootId,
          native.fence.realmId);
    }
  } @catch (NSException *error) {
    FoundationSessionDebugTaskV3 *native = job[@"nativeTask"];
    [job removeObjectForKey:@"nativeTask"];
    [native cancel];
    reject([error.reason hasPrefix:@"E_"] ? error.reason : @"E_DEBUG_IDENTITY_UNAVAILABLE",
           @"Native reload admission unavailable", nil);
    return;
  }
  _reloads[requestId] = job;
  resolve(@{@"accepted" : @YES});
  dispatch_after(
      dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.1 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        if (self->_closed || self->_reloads[requestId] != job) {
          [(FoundationSessionDebugTaskV3 *)job[@"nativeTask"] cancel];
          [job removeObjectForKey:@"nativeTask"];
          return;
        }
        [self->_reloads removeObjectForKey:requestId];
        [self remember:requestId];
        FoundationSessionDebugTaskV3 *native = job[@"nativeTask"];
        [job removeObjectForKey:@"nativeTask"];
        @try {
          [native start:^{
          }];
          [native publish:^{
          }];
        } @catch (NSException *error) {
          [native cancel];
          return;
        }
        if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
          NSLog(@"FoundationDebug RN reload skipped: background");
          return;
        }
        NSDictionary *snapshot;
        @try {
          snapshot = [FoundationBootLedger prepareReload];
        } @catch (NSException *exception) {
          snapshot = @{
            @"schemaVersion" : @1,
            @"revision" : @0,
            @"bootId" : @"unavailable",
            @"hostFailures" : @3,
            @"hostPending" : @NO,
            @"recoveryRequired" : @YES,
            @"blockedReleaseIds" : @[],
            @"reason" : @"storage-unavailable"
          };
        }
        [NSNotificationCenter.defaultCenter postNotificationName:@"FoundationBootPreparedReload"
                                                          object:nil
                                                        userInfo:snapshot];
        if (![snapshot[@"recoveryRequired"] boolValue])
          RCTTriggerReloadCommandListeners(@"foundation-debug");
      });
}
#include "FoundationDebugIdentityMethods.inc"
- (void)invalidate {
  @synchronized(self) {
    _identityClosed = YES;
  }
  dispatch_async(dispatch_get_main_queue(), ^{
    self->_closed = YES;
    [self->_scanner cancelWithCode:@"E_CANCELLED"];
    for (NSDictionary *job in self->_reloads.allValues)
      [(FoundationSessionDebugTaskV3 *)job[@"nativeTask"] cancel];
    [self->_reloads removeAllObjects];
  });
}
@end
