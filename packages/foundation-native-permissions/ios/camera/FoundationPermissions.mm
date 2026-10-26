#if !defined(FOUNDATION_PERMISSIONS_CAMERA_VARIANT) ||                                             \
    defined(FOUNDATION_PERMISSIONS_PRODUCTION_VARIANT)
#error "Wrong or conflicting FoundationNativePermissions source variant"
#endif
#import "FoundationPermissions.h"
#import <AVFoundation/AVFoundation.h>
#import <UIKit/UIKit.h>
#include <atomic>
static std::atomic_bool FoundationPermissionPromptBusy(false);
void FoundationRequestCameraPermission(void (^completion)(NSString *)) {
  if (!NSThread.isMainThread ||
      UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
    completion(@"E_BACKGROUND");
    return;
  }
  if (FoundationPermissionPromptBusy.exchange(true)) {
    completion(@"E_BUSY");
    return;
  }
  AVAuthorizationStatus status = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo];
  if (status != AVAuthorizationStatusNotDetermined) {
    FoundationPermissionPromptBusy.store(false);
    completion(status == AVAuthorizationStatusAuthorized ? nil : @"E_PERMISSION_DENIED");
    return;
  }
  if (![NSBundle.mainBundle.infoDictionary[@"NSCameraUsageDescription"]
          isKindOfClass:NSString.class]) {
    FoundationPermissionPromptBusy.store(false);
    completion(@"E_UNAVAILABLE");
    return;
  }
  [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo
                           completionHandler:^(BOOL granted) {
                             dispatch_async(dispatch_get_main_queue(), ^{
                               FoundationPermissionPromptBusy.store(false);
                               completion(granted ? nil : @"E_PERMISSION_DENIED");
                             });
                           }];
}
@implementation FoundationPermissions {
  std::atomic_bool _closed;
  NSDictionary *_owner;
  RCTPromiseResolveBlock _resolve;
  RCTPromiseRejectBlock _reject;
  BOOL _busy;
  NSMutableSet *_recent;
}
RCT_EXPORT_MODULE(FoundationPermissions)
+ (BOOL)requiresMainQueueSetup {
  return YES;
}
- (dispatch_queue_t)methodQueue {
  return dispatch_get_main_queue();
}
- (instancetype)init {
  if ((self = [super init]))
    _recent = [NSMutableSet new];
  return self;
}
- (BOOL)ownerValid:(NSDictionary *)x {
  for (NSString *key in @[ @"requestId", @"moduleId", @"sessionId" ]) {
    id value = x[key];
    if (![value isKindOfClass:NSString.class] ||
        [value rangeOfString:@"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"
                     options:NSRegularExpressionSearch]
                .location == NSNotFound)
      return NO;
  }
  return YES;
}
- (BOOL)valid:(NSDictionary *)x {
  return [x[@"protocolVersion"] isKindOfClass:NSNumber.class] &&
         CFGetTypeID((__bridge CFTypeRef)x[@"protocolVersion"]) != CFBooleanGetTypeID() &&
         [x[@"protocolVersion"] isEqual:@1] && [x[@"permission"] isEqual:@"camera"];
}
- (BOOL)foreground {
  if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive)
    return NO;
  for (UIScene *s in UIApplication.sharedApplication.connectedScenes)
    if (s.activationState == UISceneActivationStateForegroundActive &&
        [s isKindOfClass:UIWindowScene.class])
      for (UIWindow *w in ((UIWindowScene *)s).windows)
        if (w.isKeyWindow && w.rootViewController && w.rootViewController.view.window)
          return YES;
  return NO;
}
- (NSDictionary *)state {
  NSString *status;
  switch ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo]) {
  case AVAuthorizationStatusAuthorized:
    status = @"granted";
    break;
  case AVAuthorizationStatusNotDetermined:
    status = @"not-determined";
    break;
  case AVAuthorizationStatusDenied:
    status = @"blocked";
    break;
  default:
    status = @"restricted";
  }
  if (![AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo])
    status = @"unavailable";
  return @{
    @"permission" : @"camera",
    @"status" : status,
    @"canRequest" : @([status isEqual:@"not-determined"])
  };
}
- (BOOL)guard:(RCTPromiseRejectBlock)reject {
  if (_closed.load()) {
    reject(@"E_DISPOSED", @"Permissions disposed", nil);
    return NO;
  }
  return YES;
}
RCT_EXPORT_METHOD(getStatus : (NSDictionary *)x resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (![self guard:reject])
    return;
  if (![self valid:x]) {
    reject(@"E_INVALID_REQUEST", @"Invalid permission", nil);
    return;
  }
  resolve([self state]);
}
RCT_EXPORT_METHOD(request : (NSDictionary *)x resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (![self guard:reject])
    return;
  if (![self valid:x] || ![self ownerValid:x] || ![x[@"scene"] isEqual:@"qr-scan"]) {
    reject(@"E_INVALID_REQUEST", @"Invalid request", nil);
    return;
  }
  if (FoundationPermissionPromptBusy.load()) {
    reject(@"E_BUSY", @"System permission UI active", nil);
    return;
  }
  if (![self foreground]) {
    reject(@"E_BACKGROUND", @"Foreground view required", nil);
    return;
  }
  if ([_recent containsObject:x[@"requestId"]]) {
    reject(@"E_DUPLICATE", @"Request reused", nil);
    return;
  }
  if (_recent.count >= 1024)
    [_recent removeAllObjects];
  [_recent addObject:x[@"requestId"]];
  NSDictionary *state = [self state];
  if (![state[@"canRequest"] boolValue]) {
    resolve(state);
    return;
  }
  if (![NSBundle.mainBundle.infoDictionary[@"NSCameraUsageDescription"]
          isKindOfClass:NSString.class]) {
    reject(@"E_UNAVAILABLE", @"Camera usage declaration required", nil);
    return;
  }
  _busy = YES;
  _owner = [x copy];
  _resolve = [resolve copy];
  _reject = [reject copy];
  __weak FoundationPermissions *weak = self;
  FoundationRequestCameraPermission(^(NSString *error) {
    FoundationPermissions *self = weak;
    if (!self)
      return;
    self->_busy = NO;
    RCTPromiseResolveBlock reply = self->_resolve;
    RCTPromiseRejectBlock fail = self->_reject;
    self->_resolve = nil;
    self->_reject = nil;
    self->_owner = nil;
    if (!self->_closed.load()) {
      if (error && ![error isEqual:@"E_PERMISSION_DENIED"]) {
        if (fail)
          fail(error, @"Permission unavailable", nil);
      } else if (reply)
        reply([self state]);
    }
  });
}
RCT_EXPORT_METHOD(cancel : (NSDictionary *)x resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (![self guard:reject])
    return;
  if (![self ownerValid:x]) {
    reject(@"E_INVALID_REQUEST", @"Invalid owner", nil);
    return;
  }
  if (!_reject || ![_owner[@"requestId"] isEqual:x[@"requestId"]]) {
    resolve(@NO);
    return;
  }
  if (![_owner[@"moduleId"] isEqual:x[@"moduleId"]] ||
      ![_owner[@"sessionId"] isEqual:x[@"sessionId"]]) {
    reject(@"E_OWNER", @"Owner mismatch", nil);
    return;
  }
  _reject(@"E_CANCELLED", @"Cancelled", nil);
  _reject = nil;
  _resolve = nil;
  resolve(@YES);
}
RCT_EXPORT_METHOD(openSettings : (NSDictionary *)x resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (![self guard:reject])
    return;
  if (![self ownerValid:x]) {
    reject(@"E_INVALID_REQUEST", @"Invalid owner", nil);
    return;
  }
  if (![self foreground]) {
    reject(@"E_BACKGROUND", @"Foreground view required", nil);
    return;
  }
  if (FoundationPermissionPromptBusy.exchange(true)) {
    reject(@"E_BUSY", @"System UI active", nil);
    return;
  }
  _owner = [x copy];
  _resolve = [resolve copy];
  _reject = [reject copy];
  [UIApplication.sharedApplication openURL:[NSURL URLWithString:UIApplicationOpenSettingsURLString]
      options:@{}
      completionHandler:^(BOOL opened) {
        FoundationPermissionPromptBusy.store(false);
        RCTPromiseResolveBlock reply = self->_resolve;
        RCTPromiseRejectBlock fail = self->_reject;
        self->_resolve = nil;
        self->_reject = nil;
        self->_owner = nil;
        if (self->_closed.load())
          return;
        if (opened) {
          if (reply)
            reply(@{@"opened" : @YES});
        } else if (fail)
          fail(@"E_UNAVAILABLE", @"Settings unavailable", nil);
      }];
}

- (void)invalidate {
  if (_closed.exchange(true))
    return;
  void (^cleanup)(void) = ^{
    if (self->_reject)
      self->_reject(@"E_DISPOSED", @"Disposed", nil);
    self->_reject = nil;
    self->_resolve = nil;
    self->_owner = nil;
  };
  if (NSThread.isMainThread)
    cleanup();
  else
    dispatch_async(dispatch_get_main_queue(), cleanup);
}
@end
