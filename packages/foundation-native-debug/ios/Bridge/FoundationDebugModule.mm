#import "FoundationDebugModule.h"
#import "FoundationDebugHostInternal.h"
#import "FoundationNativeScannerViewController.h"
#import <FoundationNativeSession/FoundationSessionDebugDomainV3.h>
#import <FoundationNativeSession/FoundationSessionNativeServices.h>
#import <FoundationNativeFiles/FoundationDebugModuleStoreV3.h>
#import <FoundationNativeStorage/FoundationResourceJsonV3.h>
#import <FoundationNativeBoot/FoundationBoot.h>
#import <React/RCTUtils.h>
#import <React/RCTReloadCommand.h>
#import <ReactCodegen/RNScriptManagerSpec/RNScriptManagerSpec.h>
#import <CommonCrypto/CommonDigest.h>
#include <atomic>
@interface FoundationDevtoolsScan : NSObject
@property(nonatomic, copy) NSDictionary *owner;
@property(nonatomic, copy) RCTPromiseResolveBlock resolve;
@property(nonatomic, copy) RCTPromiseRejectBlock reject;
@property(nonatomic, strong) FoundationSessionDebugTaskV3 *grant;
@property(nonatomic, strong) FoundationNativeScannerViewController *scanner;
@end
@implementation FoundationDevtoolsScan
@end
@implementation FoundationDebugModule {
  std::atomic<bool> _closed;
  FoundationDevtoolsScan *_scan;
  NSMutableOrderedSet<NSString *> *_retired;
  dispatch_queue_t _worker;
  NSMutableDictionary<NSString *, NSDictionary *> *_reloads;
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
    _closed.store(false);
    _retired = [NSMutableOrderedSet new];
    _reloads = [NSMutableDictionary new];
    _worker = dispatch_queue_create("foundation.devtools", DISPATCH_QUEUE_SERIAL);
  }
  return self;
}
- (void)checked {
  FoundationDebugRequireHost();
  if (_closed.load())
    @throw [NSException exceptionWithName:@"FoundationDevtools" reason:@"E_CANCELLED" userInfo:nil];
}
- (void)checkInput:(NSDictionary *)input {
  for (NSString *key in @[ @"requestId", @"moduleId", @"sessionId" ]) {
    id value = input[key];
    if (![value isKindOfClass:NSString.class] || ![value length] || [value length] > 256 ||
        [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound)
      @throw [NSException exceptionWithName:@"FoundationDevtools"
                                     reason:@"E_INVALID_REQUEST"
                                   userInfo:nil];
  }
}
- (void)reject:(RCTPromiseRejectBlock)reject error:(NSException *)error {
  NSString *code = [error.reason hasPrefix:@"E_"] ? error.reason : @"E_DEBUG_UNAVAILABLE";
  reject(code, @"Native DevTools operation rejected", nil);
}
- (void)remember:(NSString *)requestId {
  [_retired addObject:requestId];
  if (_retired.count > 1000)
    [_retired removeObjectAtIndex:0];
}
- (void)finish:(FoundationDevtoolsScan *)scan value:(NSString *)value code:(NSString *)code {
  if (_scan != scan)
    return;
  _scan = nil;
  [self remember:scan.owner[@"requestId"]];
  FoundationSessionDebugTaskV3 *grant = scan.grant;
  scan.grant = nil;
  FoundationNativeScannerViewController *scanner = scan.scanner;
  scan.scanner = nil;
  @try {
    [scanner dismissViewControllerAnimated:YES completion:nil];
    if (code) {
      [grant cancel];
      scan.reject(code, @"Scanner terminated", nil);
    } else
      [grant publish:^{
        scan.resolve(value);
      }];
  } @catch (NSException *error) {
    @try {
      [grant cancel];
    } @catch (NSException *ignored) {
    }
    [self reject:scan.reject error:error];
  }
}
RCT_EXPORT_METHOD(getDevtoolsConfiguration : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    [self checked];
    resolve(FoundationDebugConfiguration());
  } @catch (NSException *error) {
    [self reject:reject error:error];
  }
}
RCT_EXPORT_METHOD(getCapabilities : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  BOOL enabled = FoundationDebugHostAvailable() && !_closed.load();
  resolve(@{
    @"internalHost" : @(enabled),
    @"scan" : @(enabled && [AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo] != nil),
    @"reload" : @(enabled),
    @"cameraPermission" : [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo] ==
            AVAuthorizationStatusAuthorized
        ? @"granted"
        : @"not-granted"
  });
}
RCT_EXPORT_METHOD(scan : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  __block FoundationDevtoolsScan *task = nil;
  @try {
    [self checked];
    [self checkInput:input];
    if (_scan || _reloads.count || [_retired containsObject:input[@"requestId"]])
      @throw [NSException exceptionWithName:@"FoundationDevtools" reason:@"E_BUSY" userInfo:nil];
    if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive)
      @throw [NSException exceptionWithName:@"FoundationDevtools"
                                     reason:@"E_BACKGROUND"
                                   userInfo:nil];
    UIViewController *presenter = RCTPresentedViewController();
    if (!presenter || presenter.isBeingDismissed || presenter.isBeingPresented ||
        ![NSBundle.mainBundle.infoDictionary[@"NSCameraUsageDescription"] length])
      @throw [NSException exceptionWithName:@"FoundationDevtools"
                                     reason:@"E_UNAVAILABLE"
                                   userInfo:nil];
    task = [FoundationDevtoolsScan new];
    task.owner = [input copy];
    task.resolve = resolve;
    task.reject = reject;
    __weak FoundationDebugModule *weakSelf = self;
    __weak FoundationDevtoolsScan *weakTask = task;
    task.scanner = [[FoundationNativeScannerViewController alloc]
        initWithCompletion:^(NSString *value, NSString *code) {
          [weakSelf finish:weakTask value:value code:code];
        }];
    FoundationNativeScannerViewController *scanner = task.scanner;
    task.grant = FoundationSessionDebugAdmitHostTaskV3(input[@"moduleId"], input[@"sessionId"], ^{
      dispatch_block_t cancel = ^{
        [scanner cancelAndDrainWithCode:@"E_CANCELLED"];
      };
      if (NSThread.isMainThread)
        cancel();
      else
        dispatch_sync(dispatch_get_main_queue(), cancel);
    });
    if (!task.grant)
      @throw [NSException exceptionWithName:@"FoundationDevtools"
                                     reason:@"E_DEBUG_V3_REQUIRED"
                                   userInfo:nil];
    FoundationSessionDebugCheckCallerRealm([self.moduleRegistry moduleForName:"FoundationSession"],
                                           task.grant.fence.bootId, task.grant.fence.realmId);
    _scan = task;
    @try {
      [task.grant start:^{
        [presenter presentViewController:task.scanner animated:YES completion:nil];
      }];
    } @catch (NSException *error) {
      [self finish:task value:nil code:@"E_CANCELLED"];
      @throw error;
    }
  } @catch (NSException *error) {
    if (task && _scan != task) {
      FoundationSessionDebugTaskV3 *grant = task.grant;
      task.grant = nil;
      task.scanner = nil;
      @try {
        [grant cancel];
      } @catch (NSException *ignored) {
      }
    }
    [self reject:reject error:error];
  }
}
RCT_EXPORT_METHOD(cancel : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    [self checkInput:input];
    FoundationDevtoolsScan *task = _scan;
    if (task && [task.owner[@"requestId"] isEqual:input[@"requestId"]]) {
      if (![task.owner[@"moduleId"] isEqual:input[@"moduleId"]] ||
          ![task.owner[@"sessionId"] isEqual:input[@"sessionId"]])
        @throw [NSException exceptionWithName:@"FoundationDevtools" reason:@"E_OWNER" userInfo:nil];
      [self finish:task value:nil code:@"E_CANCELLED"];
      resolve(@YES);
    } else {
      NSDictionary *reload = _reloads[input[@"requestId"]];
      if (reload) {
        NSDictionary *owner = reload[@"owner"];
        if (![owner[@"moduleId"] isEqual:input[@"moduleId"]] ||
            ![owner[@"sessionId"] isEqual:input[@"sessionId"]])
          @throw [NSException exceptionWithName:@"FoundationDevtools"
                                         reason:@"E_OWNER"
                                       userInfo:nil];
        [reload[@"grant"] cancel];
        [_reloads removeObjectForKey:input[@"requestId"]];
        resolve(@YES);
      } else
        resolve(@NO);
    }
  } @catch (NSException *error) {
    [self reject:reject error:error];
  }
}
RCT_EXPORT_METHOD(cancelScope : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSInteger count = 0;
    FoundationDevtoolsScan *task = _scan;
    if (task && [task.owner[@"moduleId"] isEqual:input[@"moduleId"]] &&
        [task.owner[@"sessionId"] isEqual:input[@"sessionId"]]) {
      [self finish:task value:nil code:@"E_CANCELLED"];
      count++;
    }
    for (NSString *key in _reloads.allKeys) {
      NSDictionary *reload = _reloads[key];
      NSDictionary *owner = reload[@"owner"];
      if ([owner[@"moduleId"] isEqual:input[@"moduleId"]] &&
          [owner[@"sessionId"] isEqual:input[@"sessionId"]]) {
        [reload[@"grant"] cancel];
        [_reloads removeObjectForKey:key];
        count++;
      }
    }
    resolve(@(count));
  } @catch (NSException *error) {
    [self reject:reject error:error];
  }
}
RCT_EXPORT_METHOD(reload : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    [self checked];
    [self checkInput:input];
    if ([_retired containsObject:input[@"requestId"]] || _scan || _reloads.count)
      @throw [NSException exceptionWithName:@"FoundationDevtools" reason:@"E_BUSY" userInfo:nil];
    if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive)
      @throw [NSException exceptionWithName:@"FoundationDevtools"
                                     reason:@"E_BACKGROUND"
                                   userInfo:nil];
    UIWindow *window = RCTPresentedViewController().view.window;
    UIViewController *prior = window.rootViewController;
    if (!window || !prior)
      @throw [NSException exceptionWithName:@"FoundationDevtools"
                                     reason:@"E_UNAVAILABLE"
                                   userInfo:nil];
    [self remember:input[@"requestId"]];
    FoundationSessionDebugTaskV3 *grant =
        FoundationSessionDebugAdmitHostTaskV3(input[@"moduleId"], input[@"sessionId"],
                                              ^{
                                              });
    if (!grant)
      @throw [NSException exceptionWithName:@"FoundationDevtools"
                                     reason:@"E_DEBUG_V3_REQUIRED"
                                   userInfo:nil];
    FoundationSessionDebugCheckCallerRealm([self.moduleRegistry moduleForName:"FoundationSession"],
                                           grant.fence.bootId, grant.fence.realmId);
    NSDictionary *reload = @{@"owner" : [input copy], @"grant" : grant};
    _reloads[input[@"requestId"]] = reload;
    resolve(@{@"accepted" : @YES});
    dispatch_async(dispatch_get_main_queue(), ^{
      @try {
        [self checked];
        if (self->_reloads[input[@"requestId"]] != reload) {
          [grant cancel];
          return;
        }
        [self->_reloads removeObjectForKey:input[@"requestId"]];
        if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive ||
            window.rootViewController != prior) {
          [grant cancel];
          return;
        }
        [grant start:^{
        }];
        [grant publish:^{
        }];
        NSDictionary *snapshot = [FoundationBootLedger prepareReload];
        FoundationDebugSnapshotChanged(snapshot);
        if ([snapshot[@"recoveryRequired"] boolValue]) {
          // Hide the old RN surface. Native Boot alone decides whether retry may
          // establish a fresh realm; no JS callback grants recovery readiness.
          __weak UIWindow *weakWindow = window;
          UIViewController *recovery = [FoundationBootLedger
              recoveryControllerWithSnapshot:snapshot
                                       retry:^{
                                         NSError *error = nil;
                                         NSDictionary *next =
                                             [FoundationBootLedger retryHostBoot:snapshot[@"bootId"]
                                                                           error:&error];
                                         UIWindow *active = weakWindow;
                                         if (!next || [next[@"recoveryRequired"] boolValue] ||
                                             !active)
                                           return;
                                         FoundationDebugSnapshotChanged(next);
                                         active.rootViewController = prior;
                                         RCTTriggerReloadCommandListeners(
                                             @"foundation-devtools-native-recovery");
                                       }];
          window.rootViewController = recovery;
          [window makeKeyAndVisible];
        } else
          RCTTriggerReloadCommandListeners(@"foundation-devtools");
      } @catch (NSException *error) {
        [grant cancel];
      }
    });
  } @catch (NSException *error) {
    [self reject:reject error:error];
  }
}
- (void)native:(NSString *)operation
         input:(NSDictionary *)input
       resolve:(RCTPromiseResolveBlock)resolve
        reject:(RCTPromiseRejectBlock)reject {
  @try {
    NSDictionary *captured =
        FoundationResourceParseJsonV3(FoundationResourceJsonBytesV3(input, 1048576), 1048576);
    id caller = [self.moduleRegistry moduleForName:"FoundationSession"];
    dispatch_async(_worker, ^{
      @try {
        [self checked];
        id result;
        if ([operation isEqual:@"moduleFile"])
          result = FoundationSessionDebugModuleFileV3(caller, captured);
        else if ([operation isEqual:@"receiveTransfer"])
          result = FoundationSessionDebugReceiveTransferV3(caller, captured);
        else
          result = FoundationSessionDebugLifecycleV3(operation, captured);
        [self checked];
        resolve(result);
      } @catch (NSException *error) {
        [self reject:reject error:error];
      }
    });
  } @catch (NSException *error) {
    [self reject:reject error:error];
  }
}
RCT_EXPORT_METHOD(commandV3 : (NSString *)operation input : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    [self checked];
    if (!FoundationSessionDebugUsesV3() ||
        ![@[ @"prepare", @"register", @"stage", @"repair", @"executing" ]
            containsObject:operation] ||
        FoundationResourceUIntV3(input[@"protocolVersion"], 3) != 3)
      @throw [NSException exceptionWithName:@"FoundationDevtools"
                                     reason:@"E_DEBUG_V3_REQUIRED"
                                   userInfo:nil];
    NSMutableDictionary *request =
        [FoundationResourceParseJsonV3(FoundationResourceJsonBytesV3(input, 1048576), 1048576)
            mutableCopy];
    request[@"protocolVersion"] = @2; // metadata grammar only; real Session domain is strictly v3.
    dispatch_async(_worker, ^{
      @try {
        [self checked];
        if (!FoundationSessionDebugUsesV3())
          @throw [NSException exceptionWithName:@"FoundationDevtools"
                                         reason:@"E_DEBUG_V3_REQUIRED"
                                       userInfo:nil];
        NSDictionary *result = FoundationSessionDebugCommand(operation, request, YES, nil);
        [self checked];
        // Public native service also returns a private cancellation envelope;
        // commandV3 exposes only the durable metadata receipt, like Android.
        FoundationResourceExactV3(result, @[ @"receipt", @"owners", @"captured" ]);
        resolve(result[@"receipt"]);
      } @catch (NSException *error) {
        [self reject:reject error:error];
      }
    });
  } @catch (NSException *error) {
    [self reject:reject error:error];
  }
}
RCT_EXPORT_METHOD(getLifecycleCapabilitiesV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self native:@"capabilities" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(admitIdentityV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self native:@"admit" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(beginIdentityCleanupV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self native:@"begin" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(completeIdentityCleanupV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self native:@"complete" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(inspectRetiredIdentityV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self native:@"inspect" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(compactIdentityMetadataV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self native:@"compact" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(moduleFileV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self native:@"moduleFile" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(receiveTransferV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self native:@"receiveTransfer" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(evaluateScriptV3 : (NSDictionary *)request) {
  [self checked];
  id caller = [self.moduleRegistry moduleForName:"FoundationSession"];
  id<NativeScriptManagerSpec> loader = [self.moduleRegistry moduleForName:"ScriptManager"];
  if (!loader)
    @throw [NSException exceptionWithName:@"FoundationDevtools"
                                   reason:@"E_DEBUG_CALLER_REALM"
                                 userInfo:nil];
  return FoundationSessionDebugExecuteScriptV3(
      caller, request, ^FoundationDebugScriptEvaluationV3(NSString *path, dispatch_block_t held) {
        held();
        NSData *bytes = [[FoundationDebugModuleStoreV3 new] readScriptBytes:path];
        unsigned char digest[CC_SHA256_DIGEST_LENGTH];
        CC_SHA256(bytes.bytes, (CC_LONG)bytes.length, digest);
        NSMutableString *hash = [NSMutableString new];
        for (int i = 0; i < CC_SHA256_DIGEST_LENGTH; i++)
          [hash appendFormat:@"%02x", digest[i]];
        NSDictionary *manifest =
            [FoundationDebugInstalledPolicy() assertArtifactFileInNamespace:request[@"namespace"]
                                                                   moduleId:request[@"moduleId"]
                                                                 artifactId:request[@"artifactId"]
                                                               relativePath:request[@"relativePath"]
                                                                 actualSize:bytes.length
                                                               actualSha256:hash];
        NSString *text = [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];
        if (![manifest[@"bundleFormat"] isEqual:@"repack-federation-js"] || !text ||
            ![[text dataUsingEncoding:NSUTF8StringEncoding] isEqual:bytes] ||
            [text rangeOfString:[NSString stringWithFormat:@"%C", (unichar)0]].location !=
                NSNotFound)
          @throw [NSException exceptionWithName:@"FoundationDevtools"
                                         reason:@"E_DEBUG_SCRIPT_FORMAT"
                                       userInfo:nil];
        held();
        return ^id {
          [self checked];
          if ([self.moduleRegistry moduleForName:"ScriptManager"] != loader ||
              [self.moduleRegistry moduleForName:"FoundationSession"] != caller)
            @throw [NSException exceptionWithName:@"FoundationDevtools"
                                           reason:@"E_DEBUG_CALLER_REALM"
                                         userInfo:nil];
          return [loader
              unstable_evaluateScript:text
                      scriptSourceUrl:[@"foundation-debug3://"
                                          stringByAppendingString:request[@"relativePath"]]];
        };
      });
}
- (void)invalidate {
  _closed.store(true);
  dispatch_async(dispatch_get_main_queue(), ^{
    if (self->_scan)
      [self finish:self->_scan value:nil code:@"E_CANCELLED"];
    for (NSDictionary *reload in self->_reloads.allValues)
      @try {
        [reload[@"grant"] cancel];
      } @catch (NSException *ignored) {
      }
    [self->_reloads removeAllObjects];
  });
}
@end
