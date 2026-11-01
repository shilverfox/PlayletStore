#import "FoundationNetworkOwnerSnapshot.h"
#import "FoundationNetwork.h"
#import "FoundationNetworkReleaseProviderV3.h"
#import "FoundationNetworkHostConfiguration.h"
#import "FoundationNetworkFenceGuard.h"
#import "FoundationNetworkLifecycleOwnerV3Internal.h"
#import <UIKit/UIKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <math.h>
#import <CommonCrypto/CommonDigest.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#include <sys/stat.h>

static const NSUInteger FoundationNetworkMaxBytes = 8 * 1024 * 1024;
static const NSUInteger FoundationNetworkMaxActive = 64;
static const NSUInteger FoundationNetworkHistorySize = 10000;

@interface FoundationNetworkTask : NSObject {
@public
  CC_SHA256_CTX digest;
}
@property(nonatomic, copy) NSString *requestId;
@property(nonatomic, copy) NSString *moduleId;
@property(nonatomic, copy) NSString *sessionId;
@property(nonatomic, strong) NSURLSessionDataTask *task;
@property(nonatomic, strong) NSMutableData *data;
@property(nonatomic, strong) NSHTTPURLResponse *response;
@property(nonatomic, copy) RCTPromiseResolveBlock resolve;
@property(nonatomic, copy) RCTPromiseRejectBlock reject;
@property(nonatomic) NSUInteger maxBytes;
@property(nonatomic) BOOL terminal;
@property(nonatomic, copy) NSDictionary *fencedIdentity;
@property(nonatomic, copy) NSDictionary *fencedSession;
@property(nonatomic, copy) NSString *authentication;
@property(nonatomic, copy) NSString *destination;
@property(nonatomic, copy) NSString *partial;
@property(nonatomic, copy) NSString *handle;
@property(nonatomic) int fileDescriptor;
@property(nonatomic) uint64_t downloaded;
@property(nonatomic) uint64_t expectedSize;
@property(nonatomic, copy) NSString *uploadFile;
@property(nonatomic, copy) NSString *uploadHash;
@property(nonatomic) uint64_t uploadSize;
@property(nonatomic) NSTimeInterval lastProgress;
@property FoundationResourceIdentityV3 *managedIdentity;
@property FoundationResourceFenceV3 *managedFence;
@property FNN3Flight *flightV3;
@property FNN3Job *transferV3;
@property BOOL callbackPending;
@property BOOL workerPending;
@property BOOL settled;
@property(nonatomic, strong) NSException *releaseDrainFailure;
@property(nonatomic, strong) id<FoundationNetworkReleaseWorkV3> releaseWork;
@property(nonatomic, copy) NSString *releaseExpectedHash;
@property(nonatomic, strong) FNN3TransferRetirement *releaseTransferRetirement;
@property(nonatomic, strong) NSMutableArray *releaseSettlementWaiters;
@end
@implementation FoundationNetworkTask
@end

@interface FoundationNetwork () <FoundationNetworkRuntimeV3, UIDocumentPickerDelegate>
- (NSArray *)capturedNativeTasks:(NSArray *)owners;
@end
static NSHashTable<FoundationNetwork *> *FNN3Modules;
static NSLock *FNN3ModulesLock;
static void FNN3InitializeModules(void) {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    FNN3Modules = [NSHashTable weakObjectsHashTable];
    FNN3ModulesLock = [NSLock new];
  });
}
dispatch_block_t FoundationNetworkCaptureDebugOwnersNative(NSArray<NSDictionary *> *owners) {
  FNN3InitializeModules();
  [FNN3ModulesLock lock];
  NSArray *modules = FNN3Modules.allObjects;
  [FNN3ModulesLock unlock];
  NSMutableArray *captured = [NSMutableArray new];
  for (FoundationNetwork *module in modules) {
    NSArray *tasks = [module capturedNativeTasks:owners];
    if (tasks.count)
      [captured addObject:@{@"module" : module, @"tasks" : tasks}];
  }
  return ^{
    for (NSDictionary *entry in captured)
      [entry[@"module"] cancelCapturedDebugOwnerTasks:entry[@"tasks"]];
  };
}
@implementation FoundationNetwork {
  NSURLSession *_session;
  FoundationNetworkHostConfiguration *_hostConfiguration;
  NSMutableDictionary<NSString *, FoundationNetworkTask *> *_tasks;
  NSMutableSet<NSString *> *_retired;
  NSMutableArray<NSString *> *_history;
  dispatch_queue_t _methodQueue;
  BOOL _closed;
  BOOL _observing;
  FoundationNetworkLifecycleOwnerV3 *_ownerV3;
  NSMutableDictionary<NSNumber *, FoundationNetworkTask *> *_callbacks;
  NSLock *_captureLock;
  NSArray<FoundationNetworkTask *> *_captureSnapshot;
  UIDocumentPickerViewController *_pickerV3;
  FoundationNetworkTask *_pickerTaskV3;
  dispatch_queue_t _uploadQueue;
  NSMutableSet<NSString *> *_destinations;
  NSMutableDictionary<NSString *, FoundationNetworkTask *> *_releaseTasks;
  NSMutableSet<NSString *> *_releaseNoWork;
}
RCT_EXPORT_MODULE(FoundationNetwork)
+ (BOOL)requiresMainQueueSetup {
  return NO;
}
- (instancetype)init {
  if ((self = [super init])) {
    _hostConfiguration = FoundationNetworkAcquireHostConfiguration();
    _ownerV3 = [FoundationNetworkLifecycleOwnerV3 ownerWithConfiguration:_hostConfiguration];
    _callbacks = [NSMutableDictionary new];
    _captureLock = [NSLock new];
    _captureSnapshot = @[];
    _uploadQueue = dispatch_queue_create("foundation.network.uploads", DISPATCH_QUEUE_SERIAL);
    _destinations = [NSMutableSet new];
    _releaseTasks = [NSMutableDictionary new];
    _releaseNoWork = [NSMutableSet new];
    _tasks = [NSMutableDictionary new];
    _retired = [NSMutableSet new];
    _history = [NSMutableArray new];
    _methodQueue = dispatch_queue_create("foundation.network.methods", DISPATCH_QUEUE_SERIAL);
    NSURLSessionConfiguration *configuration =
        [NSURLSessionConfiguration ephemeralSessionConfiguration];
    configuration.HTTPCookieStorage = nil;
    configuration.HTTPShouldSetCookies = NO;
    configuration.URLCache = nil;
    configuration.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    configuration.URLCredentialStorage = nil;
    configuration.waitsForConnectivity = NO;
    configuration.timeoutIntervalForRequest = 60;
    configuration.timeoutIntervalForResource = 60;
    NSOperationQueue *delegateQueue = [NSOperationQueue new];
    delegateQueue.maxConcurrentOperationCount = 1;
    _session = [NSURLSession sessionWithConfiguration:configuration
                                             delegate:self
                                        delegateQueue:delegateQueue];
    [_ownerV3 registerRuntime:self];
    FNN3InitializeModules();
    [FNN3ModulesLock lock];
    [FNN3Modules addObject:self];
    [FNN3ModulesLock unlock];
  }
  return self;
}
- (dispatch_queue_t)methodQueue {
  return _methodQueue;
}
- (BOOL)identity:(id)value {
  return [value isKindOfClass:NSString.class] && [value length] > 0 && [value length] <= 256 &&
         [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound;
}
- (BOOL)finishRaw:(FoundationNetworkTask *)item code:(NSString *)code value:(id)value {
  @synchronized(_ownerV3) {
    if (item.terminal)
      return NO;
    item.terminal = YES;
    BOOL current = _tasks[item.requestId] == item;
    if (item.destination && item.fileDescriptor >= 0) {
      close(item.fileDescriptor);
      item.fileDescriptor = -1;
    }
    if (current) {
      if (item.uploadFile)
        unlink(item.uploadFile.fileSystemRepresentation);
      if (item.destination) {
        if (code)
          unlink(item.partial.fileSystemRepresentation);
        [_destinations removeObject:item.destination];
      }
      FDRemoveExactObject(_tasks, item.requestId, item);
      [self updateCaptureSnapshot];
      [_retired addObject:item.requestId];
      [_history addObject:item.requestId];
      if (_history.count > FoundationNetworkHistorySize) {
        [_retired removeObject:_history.firstObject];
        [_history removeObjectAtIndex:0];
      }
    }
  }
  if (code && item == _pickerTaskV3)
    [self cancelPickerTaskV3:item];
  [self settleNativeTask:item];
  if (code)
    item.reject(code, @"Native network request failed", nil);
  else
    item.resolve(value);
  return YES;
}
- (BOOL)finish:(FoundationNetworkTask *)item code:(NSString *)code value:(id)value {
  @synchronized(_ownerV3) {
    if (item.terminal)
      return NO;
  }
  if (item.managedIdentity) {
    @try {
      return [[_ownerV3 withNetworkIdentity:item.managedIdentity
                                      fence:item.managedFence
                                   moduleId:item.moduleId
                             authentication:item.authentication
                                       work:^id(NSString *a) {
                                         return @([self finishRaw:item code:code value:value]);
                                       }] boolValue];
    } @catch (NSException *e) {
      return [self finishRaw:item code:FNN3Error(e) value:nil];
    }
  }
  if (!item.fencedIdentity)
    return [self finishRaw:item code:code value:value];
  @try {
    return [FoundationNetworkWithSessionFence(_hostConfiguration, item.fencedIdentity,
                                              item.fencedSession, item.authentication,
                                              ^id(NSString *authorization) {
                                                return @([self finishRaw:item
                                                                    code:code
                                                                   value:value]);
                                              }) boolValue];
  } @catch (NSException *exception) {
    NSString *error = [exception.name isEqual:@"FoundationNetworkFence"] ? exception.reason
                                                                         : @"E_SESSION_UNAVAILABLE";
    return [self finishRaw:item code:error value:nil];
  }
}
- (void)updateCaptureSnapshot {
  NSMutableSet *items = [NSMutableSet setWithArray:_tasks.allValues];
  [items addObjectsFromArray:_callbacks.allValues];
  if (_pickerTaskV3)
    [items addObject:_pickerTaskV3];
  [_captureLock lock];
  _captureSnapshot = items.allObjects;
  [_captureLock unlock];
}
- (NSArray *)capturedNativeTasks:(NSArray *)owners {
  [_captureLock lock];
  NSArray *snapshot = _captureSnapshot;
  [_captureLock unlock];
  return FDCaptureOwnerObjects(snapshot, owners, ^NSDictionary *(FoundationNetworkTask *item) {
    return @{@"moduleId" : item.moduleId, @"sessionId" : item.sessionId};
  });
}
- (void)settleNativeTask:(FoundationNetworkTask *)item {
  @synchronized(_ownerV3) {
    if (!item.terminal || item.workerPending || item.callbackPending || item.settled)
      return;
    item.settled = YES;
    @try {
      if (item.transferV3)
        [_ownerV3 discardTransfer:item.transferV3];
    } @catch (NSException *e) { /* Real retiring cleanup retries the owned namespace. */
    } @
    try {
      [item.flightV3 close];
    } @catch (NSException *e) {
      item.releaseDrainFailure = e;
      [item.releaseWork recordDrainFailure:e];
    } @
    try {
      [item.releaseWork close];
    } @catch (NSException *e) {
      if (!item.releaseDrainFailure)
        item.releaseDrainFailure = e;
    }
    item.flightV3 = nil;
    item.releaseWork = nil;
    NSArray *waiters = [item.releaseSettlementWaiters copy];
    [item.releaseSettlementWaiters removeAllObjects];
    for (void (^cb)(NSException *) in waiters)
      cb(item.releaseDrainFailure);
  }
}
- (void)enterManagedNetworkV3 {
  NSArray *items;
  @synchronized(_ownerV3) {
    items = _tasks.allValues.copy;
  }
  for (FoundationNetworkTask *item in items)
    if (!item.managedIdentity) {
      [self finishRaw:item code:@"E_NETWORK_V3_REQUIRED" value:nil];
      [item.task cancel];
    }
}
- (void)retireNetworkIdentityV3:(FoundationResourceIdentityV3 *)identity {
  NSArray *items;
  @synchronized(_ownerV3) {
    items = _tasks.allValues.copy;
  }
  for (FoundationNetworkTask *item in items)
    if ([item.managedIdentity isEqual:identity]) {
      [self finishRaw:item code:@"E_IDENTITY_RETIRED" value:nil];
      [item.task cancel];
    }
}
- (NSDictionary *)captureV3:(NSDictionary *)raw keys:(NSArray *)keys optional:(NSArray *)optional {
  NSMutableArray *allowed = [keys mutableCopy];
  for (NSString *key in optional)
    if (raw[key])
      [allowed addObject:key];
  FoundationResourceExactV3(raw, allowed);
  NSMutableDictionary *metadata = [raw mutableCopy];
  NSString *textBody = nil;
  if (raw[@"body"] && !raw[@"sourceHandle"]) {
    FNN3Require([raw[@"body"] isKindOfClass:NSString.class], @"E_INVALID_REQUEST");
    textBody = [raw[@"body"] copy];
    NSData *bytes = [textBody dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
    FNN3Require(bytes && bytes.length <= FoundationNetworkMaxBytes, @"E_INVALID_REQUEST");
    [metadata removeObjectForKey:@"body"];
  }
  NSMutableDictionary *value =
      FoundationResourceParseJsonV3(FoundationResourceJsonBytesV3(metadata, 1048576), 1048576);
  if (textBody)
    value[@"body"] = textBody;
  FNN3Require(FoundationResourceUIntV3(value[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
  NSDictionary *current = value[@"current"];
  FoundationResourceExactV3(current, @[ @"protocolVersion", @"identity", @"fence" ]);
  FNN3Require(FoundationResourceUIntV3(current[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
  FoundationResourceIdentityFromJsonV3(current[@"identity"]);
  FoundationResourceFenceFromJsonV3(current[@"fence"]);
  FNN3Require(FNN3Matches(value[@"moduleId"], @"^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$"),
              @"E_INVALID_REQUEST");
  for (NSString *key in @[ @"requestId", @"taskId", @"sessionId" ])
    if (value[key])
      FNN3Require([self identity:value[key]], @"E_INVALID_REQUEST");
  if (value[@"authentication"])
    FNN3Require(
        [@[ @"native-session", @"none", @"host-control" ] containsObject:value[@"authentication"]],
        @"E_INVALID_REQUEST");
  for (NSString *key in @[ @"maxResponseBytes", @"expectedSize", @"maxBytes" ])
    if (value[key])
      FoundationResourceUIntV3(value[key], 0);
  if (value[@"expectedSha256"])
    FNN3Require(FNN3Matches(value[@"expectedSha256"], @"^[a-f0-9]{64}$"), @"E_INVALID_REQUEST");
  if (value[@"headers"]) {
    FNN3Require([value[@"headers"] isKindOfClass:NSDictionary.class], @"E_INVALID_REQUEST");
    BOOL external = [value[@"authentication"] isEqual:@"host-control"];
    NSUInteger authorizationCount = 0;
    NSMutableSet *headerNames = [NSMutableSet new];
    for (NSString *name in value[@"headers"]) {
      FNN3Require([name isKindOfClass:NSString.class] &&
                      [value[@"headers"][name] isKindOfClass:NSString.class],
                  @"E_INVALID_REQUEST");
      NSString *lower = name.lowercaseString;
      FNN3Require(![headerNames containsObject:lower], @"E_INVALID_REQUEST");
      [headerNames addObject:lower];
      FNN3Require(![@[ @"cookie", @"proxy-authorization" ] containsObject:lower],
                  @"E_INVALID_REQUEST");
      if ([lower isEqual:@"authorization"])
        authorizationCount++;
    }
    FNN3Require(external ? authorizationCount <= 1 : authorizationCount == 0, @"E_INVALID_REQUEST");
  }
  return value;
}
- (void)lifecycleV3:(NSString *)operation
              input:(NSDictionary *)input
            resolve:(RCTPromiseResolveBlock)resolve
             reject:(RCTPromiseRejectBlock)reject {
  @try {
    NSDictionary *snapshot =
        FoundationResourceParseJsonV3(FoundationResourceJsonBytesV3(input, 1048576), 1048576);
    resolve([_ownerV3 lifecycle:operation input:snapshot]);
  } @catch (NSException *e) {
    reject(FNN3Error(e), @"Network V3 lifecycle unavailable", nil);
  }
}
RCT_EXPORT_METHOD(getLifecycleCapabilitiesV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self lifecycleV3:@"capabilities" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(admitIdentityV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self lifecycleV3:@"admit" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(beginIdentityCleanupV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self lifecycleV3:@"begin" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(completeIdentityCleanupV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self lifecycleV3:@"complete" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(inspectRetiredIdentityV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self lifecycleV3:@"inspect" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(compactIdentityMetadataV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self lifecycleV3:@"compact" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(requestV3 : (NSDictionary *)raw resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSDictionary *input =
        [self captureV3:raw
                   keys:@[
                     @"protocolVersion", @"current", @"authentication", @"requestId", @"taskId",
                     @"moduleId", @"sessionId", @"url", @"method", @"headers", @"maxResponseBytes"
                   ]
               optional:@[ @"body" ]];
    [self performRequest:input
                identity:input[@"current"][@"identity"]
                   fence:input[@"current"][@"fence"]
          authentication:input[@"authentication"]
                 managed:YES
                resolver:resolve
                rejecter:reject];
  } @catch (NSException *e) {
    reject(FNN3Error(e), @"Network V3 request rejected", nil);
  }
}
RCT_EXPORT_METHOD(downloadV3 : (NSDictionary *)raw resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSDictionary *input =
        [self captureV3:raw
                   keys:@[
                     @"protocolVersion", @"current", @"authentication", @"requestId", @"taskId",
                     @"moduleId", @"sessionId", @"url", @"headers", @"expectedSize", @"maxBytes"
                   ]
               optional:@[]];
    FNN3Require([@[ @"native-session", @"none" ] containsObject:input[@"authentication"]],
                @"E_INVALID_REQUEST");
    [self performDownload:input
                 identity:FoundationResourceIdentityFromJsonV3(input[@"current"][@"identity"])
                    fence:FoundationResourceFenceFromJsonV3(input[@"current"][@"fence"])
           authentication:input[@"authentication"]
                 resolver:resolve
                 rejecter:reject];
  } @catch (NSException *e) {
    reject(FNN3Error(e), @"Network V3 download rejected", nil);
  }
}
RCT_EXPORT_METHOD(releaseTransferV3 : (NSDictionary *)raw resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSDictionary *input =
        [self captureV3:raw
                   keys:@[ @"protocolVersion", @"current", @"moduleId", @"sessionId", @"handle" ]
               optional:@[]];
    FNN3Require(FNN3Matches(input[@"handle"], @"^net3:[a-f0-9-]{36}$"), @"E_INVALID_REQUEST");
    [_ownerV3
        releaseTransferForIdentity:FoundationResourceIdentityFromJsonV3(
                                       input[@"current"][@"identity"])
                             fence:FoundationResourceFenceFromJsonV3(input[@"current"][@"fence"])
                            module:input[@"moduleId"]
                            handle:input[@"handle"]];
    resolve(nil);
  } @catch (NSException *e) {
    reject(FNN3Error(e), @"Network transfer release rejected", nil);
  }
}
- (void)cancelPickerTaskV3:(FoundationNetworkTask *)item {
  dispatch_async(dispatch_get_main_queue(), ^{
    UIDocumentPickerViewController *picker;
    @synchronized(self->_ownerV3) {
      if (self->_pickerTaskV3 != item)
        return;
      picker = self->_pickerV3;
      self->_pickerV3 = nil;
      self->_pickerTaskV3 = nil;
    }
    void (^done)(void) = ^{
      dispatch_async(self->_uploadQueue, ^{
        @synchronized(self->_ownerV3) {
          item.workerPending = NO;
          [self updateCaptureSnapshot];
        }
        [self settleNativeTask:item];
      });
    };
    if (picker.presentingViewController)
      [picker dismissViewControllerAnimated:YES completion:done];
    else
      done();
  });
}
RCT_EXPORT_METHOD(pickUploadV3 : (NSDictionary *)raw resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSDictionary *input = [self captureV3:raw
                                     keys:@[
                                       @"protocolVersion", @"current", @"moduleId", @"sessionId",
                                       @"requestId", @"taskId", @"maxBytes", @"mimeTypes"
                                     ]
                                 optional:@[]];
    FNN3Require(![input[@"moduleId"] isEqual:@"host-release"], @"E_RELEASE_ROLE");
    uint64_t maximum = FoundationResourceUIntV3(input[@"maxBytes"], 0);
    FNN3Require(maximum > 0 && maximum <= 536870912ULL, @"E_INVALID_REQUEST");
    NSArray *mimes = input[@"mimeTypes"];
    FNN3Require([mimes isKindOfClass:NSArray.class] && mimes.count > 0 && mimes.count <= 16,
                @"E_INVALID_REQUEST");
    NSMutableArray<UTType *> *types = [NSMutableArray new];
    for (NSString *mime in mimes) {
      FNN3Require(FNN3Matches(mime, @"^[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+$"),
                  @"E_INVALID_REQUEST");
      UTType *type = [UTType typeWithMIMEType:mime];
      FNN3Require(type != nil && !type.dynamic, @"E_INVALID_REQUEST");
      [types addObject:type];
    }
    FoundationResourceIdentityV3 *identity =
        FoundationResourceIdentityFromJsonV3(input[@"current"][@"identity"]);
    FoundationResourceFenceV3 *fence =
        FoundationResourceFenceFromJsonV3(input[@"current"][@"fence"]);
    FNN3Job *job = [_ownerV3 newTransferForIdentity:identity
                                              fence:fence
                                             module:input[@"moduleId"]
                                            session:input[@"sessionId"]
                                       expectedSize:maximum
                                             upload:NO];
    FoundationNetworkTask *item = [FoundationNetworkTask new];
    item.requestId = input[@"requestId"];
    item.moduleId = input[@"moduleId"];
    item.sessionId = input[@"sessionId"];
    item.managedIdentity = identity;
    item.managedFence = fence;
    item.authentication = @"none";
    item.resolve = resolve;
    item.reject = reject;
    item.maxBytes = (NSUInteger)maximum;
    item.transferV3 = job;
    item.flightV3 = job.flight;
    item.fileDescriptor = -1;
    @synchronized(_ownerV3) {
      if (_closed || _tasks[item.requestId] || [_retired containsObject:item.requestId] ||
          _pickerTaskV3 || _tasks.count >= FoundationNetworkMaxActive) {
        [self finishRaw:item code:@"E_BUSY" value:nil];
        return;
      }
      _tasks[item.requestId] = item;
      item.workerPending = YES;
      _pickerTaskV3 = item;
      [self updateCaptureSnapshot];
    }
    dispatch_async(dispatch_get_main_queue(), ^{
      @try {
        @synchronized(self->_ownerV3) {
          if (item.terminal) {
            item.workerPending = NO;
            if (self->_pickerTaskV3 == item)
              self->_pickerTaskV3 = nil;
            [self updateCaptureSnapshot];
            [self settleNativeTask:item];
            return;
          }
        }
        UIWindow *window = nil;
        for (UIScene *scene in UIApplication.sharedApplication.connectedScenes)
          if ([scene isKindOfClass:UIWindowScene.class] &&
              scene.activationState == UISceneActivationStateForegroundActive)
            for (UIWindow *w in [(UIWindowScene *)scene windows])
              if (w.isKeyWindow)
                window = w;
        if (!window &&
            [UIApplication.sharedApplication.delegate respondsToSelector:@selector(window)])
          window = [(id)UIApplication.sharedApplication.delegate window];
        UIViewController *presenter = window.rootViewController;
        while (presenter.presentedViewController)
          presenter = presenter.presentedViewController;
        FNN3Require(presenter != nil, @"E_PICKER_UNAVAILABLE");
        UIDocumentPickerViewController *picker =
            [[UIDocumentPickerViewController alloc] initForOpeningContentTypes:types asCopy:YES];
        picker.allowsMultipleSelection = NO;
        picker.delegate = self;
        @synchronized(self->_ownerV3) {
          self->_pickerV3 = picker;
        }
        [presenter presentViewController:picker animated:YES completion:nil];
      } @catch (NSException *e) {
        [self finishRaw:item code:FNN3Error(e) value:nil];
        [self cancelPickerTaskV3:item];
      }
    });
  } @catch (NSException *e) {
    reject(FNN3Error(e), @"Native file selection rejected", nil);
  }
}
- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller {
  FoundationNetworkTask *item;
  @synchronized(_ownerV3) {
    if (controller != _pickerV3)
      return;
    item = _pickerTaskV3;
  }
  [self finishRaw:item code:@"E_CANCELLED" value:nil];
  [self cancelPickerTaskV3:item];
}
- (void)documentPicker:(UIDocumentPickerViewController *)controller
    didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
  FoundationNetworkTask *item;
  @synchronized(_ownerV3) {
    if (controller != _pickerV3)
      return;
    item = _pickerTaskV3;
    _pickerV3 = nil;
    _pickerTaskV3 = nil;
    [self updateCaptureSnapshot];
  }
  if (urls.count != 1 || !urls.firstObject.isFileURL) {
    [self finishRaw:item code:@"E_PICKER_UNAVAILABLE" value:nil];
    @synchronized(_ownerV3) {
      item.workerPending = NO;
    }
    [self settleNativeTask:item];
    return;
  }
  NSURL *url = urls.firstObject;
  dispatch_async(_uploadQueue, ^{
    BOOL access = [url startAccessingSecurityScopedResource];
    int source = -1, output = -1;
    @try {
      [self->_ownerV3 withNetworkIdentity:item.managedIdentity
                                    fence:item.managedFence
                                 moduleId:item.moduleId
                           authentication:@"none"
                                     work:^id(NSString *a) {
                                       FNN3Require(!item.terminal, @"E_CANCELLED");
                                       return nil;
                                     }];
      source = open(url.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
      struct stat before, after, named;
      FNN3Require(source >= 0 && fstat(source, &before) == 0 &&
                      lstat(url.fileSystemRepresentation, &named) == 0 && S_ISREG(before.st_mode) &&
                      before.st_nlink == 1 && before.st_uid == geteuid() &&
                      before.st_dev == named.st_dev && before.st_ino == named.st_ino &&
                      before.st_size >= 0 && (uint64_t)before.st_size <= item.maxBytes,
                  @"E_PICKER_SOURCE");
      output = open(item.transferV3.partial.fileSystemRepresentation,
                    O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW | O_CLOEXEC, 0600);
      FNN3Require(output >= 0, @"E_NETWORK_V3_IO");
      uint8_t bytes[65536];
      uint64_t size = 0;
      CC_SHA256_CTX digest;
      CC_SHA256_Init(&digest);
      while (YES) {
        @synchronized(self->_ownerV3) {
          FNN3Require(!item.terminal, @"E_CANCELLED");
        }
        ssize_t n = read(source, bytes, sizeof(bytes));
        if (n < 0 && errno == EINTR)
          continue;
        FNN3Require(n >= 0, @"E_PICKER_SOURCE");
        if (n == 0)
          break;
        size += (uint64_t)n;
        FNN3Require(size <= item.maxBytes && size <= (uint64_t)before.st_size, @"E_SIZE");
        FNN3Require([self uploadWrite:output
                                 data:[NSData dataWithBytesNoCopy:bytes
                                                           length:(NSUInteger)n
                                                     freeWhenDone:NO]],
                    @"E_NETWORK_V3_IO");
        CC_SHA256_Update(&digest, bytes, (CC_LONG)n);
      }
      FNN3Require(size == (uint64_t)before.st_size && fstat(source, &after) == 0 &&
                      before.st_size == after.st_size &&
                      before.st_mtimespec.tv_sec == after.st_mtimespec.tv_sec &&
                      before.st_mtimespec.tv_nsec == after.st_mtimespec.tv_nsec &&
                      before.st_ctimespec.tv_sec == after.st_ctimespec.tv_sec &&
                      before.st_ctimespec.tv_nsec == after.st_ctimespec.tv_nsec &&
                      lstat(url.fileSystemRepresentation, &named) == 0 &&
                      named.st_dev == before.st_dev && named.st_ino == before.st_ino &&
                      fsync(output) == 0,
                  @"E_PICKER_SOURCE_CHANGED");
      close(output);
      output = -1;
      close(source);
      source = -1;
      uint8_t out[32];
      CC_SHA256_Final(out, &digest);
      NSMutableString *hash = [NSMutableString new];
      for (int i = 0; i < 32; i++)
        [hash appendFormat:@"%02x", out[i]];
      [self->_ownerV3
          withNetworkIdentity:item.managedIdentity
                        fence:item.managedFence
                     moduleId:item.moduleId
               authentication:@"none"
                         work:^id(NSString *a) {
                           FNN3Require(!item.terminal, @"E_CANCELLED");
                           FNN3Require(
                               link(item.transferV3.partial.fileSystemRepresentation,
                                    item.transferV3.destination.fileSystemRepresentation) == 0 &&
                                   unlink(item.transferV3.partial.fileSystemRepresentation) == 0,
                               @"E_NETWORK_V3_IO");
                           FoundationNetworkTransferV3 *transfer =
                               [self->_ownerV3 publishTransfer:item.transferV3
                                                          size:size
                                                        sha256:hash];
                           [self finishRaw:item
                                      code:nil
                                     value:@{
                                       @"requestId" : item.requestId,
                                       @"handle" : transfer.handle,
                                       @"size" : @(transfer.size),
                                       @"sha256" : transfer.sha256
                                     }];
                           return nil;
                         }];
    } @catch (NSException *e) {
      [self finishRaw:item code:FNN3Error(e) value:nil];
    } @finally {
      if (output >= 0)
        close(output);
      if (source >= 0)
        close(source);
      if (access)
        [url stopAccessingSecurityScopedResource];
      @synchronized(self->_ownerV3) {
        item.workerPending = NO;
        [self updateCaptureSnapshot];
      }
      [self settleNativeTask:item];
    }
  });
}
RCT_EXPORT_METHOD(getCapabilities : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    [_ownerV3 legacyTransaction:^id {
      return nil;
    }];
    FNExact(input, @[ @"protocolVersion" ]);
    FNCheck(FNInteger(input[@"protocolVersion"]) && [input[@"protocolVersion"] isEqual:@2],
            @"E_INVALID_REQUEST");
    FNCheck(_hostConfiguration.sessionFenceProvider != nil, @"E_SESSION_UNAVAILABLE");
    resolve(@{
      @"protocolVersion" : @2,
      @"nativeRequestFence" : @YES,
      @"durableIdentityRetirement" : @YES,
      @"credentialInjection" : @"native"
    });
  } @catch (NSException *exception) {
    reject([exception.name isEqual:@"FoundationNetworkFence"] ? exception.reason
                                                              : @"E_SESSION_UNAVAILABLE",
           @"Network capabilities unavailable", nil);
  }
}
RCT_EXPORT_METHOD(requestFenced : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSMutableArray *keys = [@[
      @"protocolVersion", @"requestId", @"taskId", @"moduleId", @"sessionId", @"url", @"method",
      @"headers", @"maxResponseBytes", @"identity", @"fence", @"authentication"
    ] mutableCopy];
    if (input[@"body"])
      [keys addObject:@"body"];
    FNExact(input, keys);
    FNCheck(FNInteger(input[@"protocolVersion"]) && [input[@"protocolVersion"] isEqual:@2] &&
                [@[ @"native-session", @"none" ] containsObject:input[@"authentication"]] &&
                FNInteger(input[@"maxResponseBytes"]) &&
                [input[@"headers"] isKindOfClass:NSDictionary.class],
            @"E_INVALID_REQUEST");
    NSDictionary *identity = FNIdentity(input[@"identity"]), *fence = FNFence(input[@"fence"]);
    FNJSHeaders(input[@"headers"]);
    if (input[@"body"])
      FNCheck([input[@"body"] isKindOfClass:NSString.class], @"E_INVALID_REQUEST");
    [self performRequest:input
                identity:identity
                   fence:fence
          authentication:input[@"authentication"]
                 managed:NO
                resolver:resolve
                rejecter:reject];
  } @catch (NSException *exception) {
    reject([exception.name isEqual:@"FoundationNetworkFence"] ? exception.reason
                                                              : @"E_SESSION_UNAVAILABLE",
           @"Fenced network request rejected", nil);
  }
}
RCT_EXPORT_METHOD(retireIdentity : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    [_ownerV3 legacyTransaction:^id {
      return nil;
    }];
    FNExact(input, @[ @"protocolVersion", @"identity" ]);
    FNCheck(FNInteger(input[@"protocolVersion"]) && [input[@"protocolVersion"] isEqual:@2],
            @"E_INVALID_REQUEST");
    NSDictionary *identity = FNIdentity(input[@"identity"]);
    NSString *key = FNIdentityKey(identity);
    id receipt = FoundationNetworkRetireSessionIdentity(_hostConfiguration, identity, ^id {
      NSArray *owned;
      @synchronized(_ownerV3) {
        NSPredicate *same = [NSPredicate
            predicateWithBlock:^BOOL(FoundationNetworkTask *item, NSDictionary *bindings) {
              return item.fencedIdentity && [FNIdentityKey(item.fencedIdentity) isEqual:key];
            }];
        owned = [self->_tasks.allValues filteredArrayUsingPredicate:same];
      }
      for (FoundationNetworkTask *item in owned) {
        [self finishRaw:item code:@"E_IDENTITY_RETIRED" value:nil];
        [item.task cancel];
      }
      return @{@"protocolVersion" : @2, @"identity" : identity, @"status" : @"retired"};
    });
    resolve(receipt);
  } @catch (NSException *exception) {
    reject([exception.name isEqual:@"FoundationNetworkFence"] ? exception.reason
                                                              : @"E_SESSION_UNAVAILABLE",
           @"Network identity retirement rejected", nil);
  }
}
- (BOOL)cancelTask:(FoundationNetworkTask *)item {
  BOOL won = [self finish:item code:@"E_CANCELLED" value:nil];
  if (won)
    [item.task cancel];
  return won;
}
RCT_EXPORT_METHOD(request : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self performRequest:input
              identity:nil
                 fence:nil
        authentication:nil
               managed:NO
              resolver:resolve
              rejecter:reject];
}
- (void)performRequest:(NSDictionary *)input
              identity:(NSDictionary *)identity
                 fence:(NSDictionary *)fence
        authentication:(NSString *)authentication
               managed:(BOOL)managed
              resolver:(RCTPromiseResolveBlock)resolve
              rejecter:(RCTPromiseRejectBlock)reject {
  if (!managed) {
    @try {
      [_ownerV3 legacyTransaction:^id {
        return nil;
      }];
    } @catch (NSException *e) {
      reject(FNN3Error(e), @"Managed network requires V3", nil);
      return;
    }
  }
  if (!identity) {
    @try {
      FoundationNetworkValidateLegacyInput(input);
    } @catch (NSException *exception) {
      reject(@"E_INVALID_REQUEST", @"Reserved native session fields on legacy request", nil);
      return;
    }
  }
  NSString *requestId = input[@"requestId"], *moduleId = input[@"moduleId"],
           *sessionId = input[@"sessionId"];
  if (managed && [moduleId isEqual:@"host-release"] && ![authentication isEqual:@"host-control"]) {
    reject(@"E_RELEASE_ROLE", @"Release role requires controlled external audience", nil);
    return;
  }
  id protocol = input[@"protocolVersion"];
  id urlValue = input[@"url"];
  id methodValue = input[@"method"] ?: @"GET";
  id headersValue = input[@"headers"];
  id limitValue = input[@"maxResponseBytes"] ?: @(1024 * 1024);
  if (![protocol isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)protocol) == CFBooleanGetTypeID() ||
      [protocol doubleValue] != (managed    ? 3
                                 : identity ? 2
                                            : 1) ||
      ![self identity:requestId] || ![self identity:moduleId] || ![self identity:sessionId] ||
      ![self identity:input[@"taskId"]] || ![urlValue isKindOfClass:NSString.class] ||
      [urlValue length] > 4096 || ![methodValue isKindOfClass:NSString.class] ||
      ![headersValue isKindOfClass:NSDictionary.class] ||
      ![limitValue isKindOfClass:NSNumber.class]) {
    reject(@"E_INVALID_REQUEST", @"Invalid native network request", nil);
    return;
  }
  double limit = [limitValue doubleValue];
  if (!isfinite(limit) || limit < 1 || limit > FoundationNetworkMaxBytes || floor(limit) != limit) {
    reject(@"E_INVALID_REQUEST", @"Invalid response limit", nil);
    return;
  }
  NSURLComponents *components = [NSURLComponents componentsWithString:urlValue];
  NSString *scheme = components.scheme.lowercaseString, *host = components.host.lowercaseString;
  BOOL allowed =
      FoundationNetworkAllowsSchemeHost(scheme, host, _hostConfiguration.transportPolicy);
  NSString *method = [methodValue uppercaseString];
  if (!components.URL || !host.length || !allowed || components.user.length ||
      components.password.length || components.fragment ||
      ![@[ @"GET", @"HEAD", @"OPTIONS", @"POST", @"PUT", @"PATCH", @"DELETE" ]
          containsObject:method] ||
      [headersValue count] > 100) {
    reject(@"E_INVALID_REQUEST", @"Invalid native URL or method", nil);
    return;
  }
  NSMutableURLRequest *request =
      [NSMutableURLRequest requestWithURL:components.URL
                              cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                          timeoutInterval:60];
  request.HTTPMethod = method;
  request.HTTPShouldHandleCookies = NO;
  NSCharacterSet *invalidHeader = NSCharacterSet.controlCharacterSet;
  NSCharacterSet *headerToken = [NSCharacterSet
      characterSetWithCharactersInString:
          @"!#$%&'*+-.^_`|~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"];
  for (id key in headersValue) {
    id value = headersValue[key];
    if (![key isKindOfClass:NSString.class] || ![value isKindOfClass:NSString.class] ||
        ![key length] || [key length] > 256 || [value length] > 8192 ||
        [key rangeOfCharacterFromSet:headerToken.invertedSet].location != NSNotFound ||
        [value rangeOfCharacterFromSet:invalidHeader].location != NSNotFound) {
      reject(@"E_INVALID_REQUEST", @"Invalid native header", nil);
      return;
    }
    [request setValue:value forHTTPHeaderField:key];
  }
  id body = input[@"body"];
  if (body && body != NSNull.null) {
    if (![body isKindOfClass:NSString.class] || [method isEqualToString:@"GET"] ||
        [method isEqualToString:@"HEAD"]) {
      reject(@"E_INVALID_REQUEST", @"Invalid request body", nil);
      return;
    }
    request.HTTPBody = [body dataUsingEncoding:NSUTF8StringEncoding];
    if (!request.HTTPBody || request.HTTPBody.length > FoundationNetworkMaxBytes) {
      reject(@"E_INVALID_REQUEST", @"Request body too large", nil);
      return;
    }
  }
  FoundationNetworkTask *item = [FoundationNetworkTask new];
  item.requestId = requestId;
  item.moduleId = moduleId;
  item.sessionId = sessionId;
  item.resolve = resolve;
  item.reject = reject;
  item.data = [NSMutableData new];
  item.maxBytes = (NSUInteger)limit;
  item.fencedIdentity = identity;
  item.fencedSession = fence;
  item.authentication = [authentication isEqual:@"host-control"] ? @"none" : authentication;
  if (managed) {
    item.managedIdentity = FoundationResourceIdentityFromJsonV3(identity);
    item.managedFence = FoundationResourceFenceFromJsonV3(fence);
    item.fencedIdentity = nil;
    item.fencedSession = nil;
  }
  @try {
    if (managed && [moduleId isEqual:@"host-release"]) {
      id<FoundationNetworkReleaseProviderV3> provider = (id)_hostConfiguration.sessionProviderV3;
      FNN3Require([provider conformsToProtocol:@protocol(FoundationNetworkReleaseProviderV3)],
                  @"E_RELEASE_HOST_UNAVAILABLE");
      item.releaseWork = [provider
          acquireReleaseControlForCaller:[self.moduleRegistry moduleForName:"FoundationSession"]
                                identity:item.managedIdentity
                                   fence:item.managedFence
                               sessionId:sessionId];
      __weak FoundationNetwork *weak = self;
      [item.releaseWork cancelWithKey:item.requestId
                                 work:^{
                                   [item.task cancel];
                                   [weak finishRaw:item code:@"E_CANCELLED" value:nil];
                                 }];
      [item.releaseWork checkpoint];
    }
    item.flightV3 = managed ? [_ownerV3 beginWorkForIdentity:item.managedIdentity
                                                       fence:item.managedFence
                                                      module:moduleId]
                            : [_ownerV3 legacyFlight];
  } @catch (NSException *e) {
    [self finishRaw:item code:FNN3Error(e) value:nil];
    return;
  }
  id (^dispatch)(NSString *) = ^id(NSString *authorization) {
    if ([authentication isEqual:@"host-control"]) {
      id<FoundationNetworkControlAuthorizationPolicy> policy =
          self->_hostConfiguration.controlAuthorizationPolicy;
      BOOL allowed = NO;
      if ([policy respondsToSelector:@selector(allowsModuleId:url:method:body:)])
        allowed = [policy
            allowsModuleId:moduleId
                       url:components.URL
                    method:request.HTTPMethod
                      body:request.HTTPBody ? [[NSString alloc] initWithData:request.HTTPBody
                                                                    encoding:NSUTF8StringEncoding]
                                            : nil];
      else if ([policy respondsToSelector:@selector(allowsModuleId:url:method:)])
        allowed = [policy allowsModuleId:moduleId url:components.URL method:request.HTTPMethod];
      else if (policy)
        allowed = [policy allowsModuleId:moduleId url:components.URL];
      FNN3Require(allowed, @"E_CONTROL_AUTHORIZATION_NOT_ALLOWED");
    }

    if (authorization)
      [request setValue:authorization forHTTPHeaderField:@"Authorization"];
    @synchronized(_ownerV3) {
      if (_closed) {
        [self finishRaw:item code:@"E_DISPOSED" value:nil];
        return NSNull.null;
      }
      if (_tasks[requestId] || [_retired containsObject:requestId]) {
        [self finishRaw:item code:@"E_DUPLICATE" value:nil];
        return NSNull.null;
      }
      if (_tasks.count >= FoundationNetworkMaxActive) {
        [self finishRaw:item code:@"E_BUSY" value:nil];
        return NSNull.null;
      }
      item.task = [_session dataTaskWithRequest:request];
      item.task.taskDescription = requestId;
      _tasks[requestId] = item;
      item.callbackPending = YES;
      _callbacks[@(item.task.taskIdentifier)] = item;
      [self updateCaptureSnapshot];
    }
    [item.task resume];
    return NSNull.null;
  };
  @try {
    if (managed)
      [_ownerV3 withNetworkIdentity:item.managedIdentity
                              fence:item.managedFence
                           moduleId:moduleId
                     authentication:item.authentication
                               work:dispatch];
    else if (identity)
      [_ownerV3 legacyTransaction:^id {
        return FoundationNetworkWithSessionFence(_hostConfiguration, identity, fence,
                                                 authentication, dispatch);
      }];
    else
      [_ownerV3 legacyTransaction:^id {
        return dispatch(nil);
      }];
  } @catch (NSException *exception) {
    NSString *code = [exception.name isEqual:@"FoundationNetworkFence"] ? exception.reason
                                                                        : @"E_SESSION_UNAVAILABLE";
    if ([self finishRaw:item code:code value:nil])
      [item.task cancel];
  }
}
- (NSString *)stagingTarget:(NSString *)handle {
  if (![handle isKindOfClass:NSString.class] || ![handle hasPrefix:@"staging/"] ||
      handle.length > 1024)
    return nil;
  NSString *base = [NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,
                                                        NSUserDomainMask, YES) firstObject];
  NSString *root = [base stringByAppendingPathComponent:@"foundation"];
  NSFileManager *fm = NSFileManager.defaultManager;
  if (![fm createDirectoryAtPath:root withIntermediateDirectories:YES attributes:nil error:nil])
    return nil;
  if ([[fm attributesOfItemAtPath:root error:nil][NSFileType] isEqual:NSFileTypeSymbolicLink])
    return nil;
  [[NSURL fileURLWithPath:root] setResourceValue:@YES
                                          forKey:NSURLIsExcludedFromBackupKey
                                           error:nil];
  NSRegularExpression *rule =
      [NSRegularExpression regularExpressionWithPattern:@"^[A-Za-z0-9_][A-Za-z0-9._-]*$"
                                                options:0
                                                  error:nil];
  NSString *current = root;
  for (NSString *part in [handle componentsSeparatedByString:@"/"]) {
    if ([rule numberOfMatchesInString:part options:0 range:NSMakeRange(0, part.length)] != 1 ||
        [part isEqual:@"."] || [part isEqual:@".."])
      return nil;
    current = [current stringByAppendingPathComponent:part];
    if ([[fm attributesOfItemAtPath:current error:nil][NSFileType] isEqual:NSFileTypeSymbolicLink])
      return nil;
  }
  return current;
}
RCT_EXPORT_METHOD(download : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    [_ownerV3 legacyTransaction:^id {
      return nil;
    }];
    FoundationNetworkValidateLegacyInput(input);
    [self performDownload:input
                 identity:nil
                    fence:nil
           authentication:nil
                 resolver:resolve
                 rejecter:reject];
  } @catch (NSException *e) {
    reject(FNN3Error(e), @"Download rejected", nil);
  }
}
RCT_EXPORT_METHOD(downloadReleaseV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  FoundationNetworkReleaseDownloadV3 *admission = nil;
  @try {
    id<FoundationNetworkReleaseProviderV3> provider = (id)_hostConfiguration.sessionProviderV3;
    FNN3Require([provider conformsToProtocol:@protocol(FoundationNetworkReleaseProviderV3)],
                @"E_RELEASE_HOST_UNAVAILABLE");
    FNN3Require([self identity:input[@"requestId"]] && [self identity:input[@"taskId"]] &&
                    [input[@"runtimeToken"] isKindOfClass:NSString.class],
                @"E_INVALID_REQUEST");
    NSString *key = [NSString stringWithFormat:@"%@\n%@", input[@"runtimeToken"], input[@"taskId"]];
    @synchronized(_ownerV3) {
      if (_releaseTasks.count + _releaseNoWork.count >= 1024) {
        NSUInteger removed = 0;
        for (NSString *k in _releaseTasks.allKeys)
          if (_releaseTasks[k].settled && removed++ < 512)
            [_releaseTasks removeObjectForKey:k];
        NSUInteger n = 0;
        for (NSString *k in _releaseNoWork.allObjects)
          if (n++ < 512)
            [_releaseNoWork removeObject:k];
      }
      FNN3Require(_releaseTasks.count + _releaseNoWork.count < 4096 && !_releaseTasks[key] &&
                      ![_releaseNoWork containsObject:key],
                  @"E_DUPLICATE");
    }
    admission = [provider
        prepareReleaseDownloadForCaller:[self.moduleRegistry moduleForName:"FoundationSession"]
                                  input:input];
    NSDictionary *transformed = @{
      @"protocolVersion" : @3,
      @"requestId" : input[@"requestId"],
      @"taskId" : input[@"taskId"],
      @"moduleId" : @"host-release",
      @"sessionId" : admission.sessionId,
      @"url" : admission.url,
      @"headers" : @{@"Authorization" : admission.authorization},
      @"expectedSize" : @(admission.size),
      @"maxBytes" : @(MAX(1, admission.size))
    };
    [self performDownload:transformed
                 identity:admission.identity
                    fence:admission.fence
           authentication:@"none"
                 resolver:resolve
                 rejecter:reject
                  release:admission
               releaseKey:key];
    @synchronized(_ownerV3) {
      if (!_releaseTasks[key]) {
        [admission.work close];
        [_releaseNoWork addObject:key];
      }
    }
  } @catch (NSException *e) {
    [admission.work close];
    reject(@"E_RELEASE_DOWNLOAD", @"Controlled release download rejected", nil);
  }
}
RCT_EXPORT_METHOD(cancelAndDrainReleaseTaskV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    FoundationResourceExactV3(input, @[ @"protocolVersion", @"runtimeToken", @"taskId" ]);
    FNN3Require(FoundationResourceUIntV3(input[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
    id<FoundationNetworkReleaseProviderV3> provider = (id)_hostConfiguration.sessionProviderV3;
    FNN3Require([provider conformsToProtocol:@protocol(FoundationNetworkReleaseProviderV3)],
                @"E_RELEASE_HOST_UNAVAILABLE");
    [provider checkReleaseRuntimeForCaller:[self.moduleRegistry moduleForName:"FoundationSession"]
                                     token:input[@"runtimeToken"]];
    NSString *key = [NSString stringWithFormat:@"%@\n%@", input[@"runtimeToken"], input[@"taskId"]];
    FoundationNetworkTask *item;
    void (^done)(NSException *) = ^(NSException *error) {
      if (error) {
        reject(@"E_RELEASE_DRAIN", @"Physical release drain failed", nil);
        return;
      }
      resolve(@{@"protocolVersion" : @3, @"taskId" : input[@"taskId"], @"status" : @"settled"});
    };
    @synchronized(_ownerV3) {
      item = _releaseTasks[key];
      if (!item) {
        FNN3Require([_releaseNoWork containsObject:key], @"E_RELEASE_TASK_UNKNOWN");
        done(nil);
        return;
      }
    }
    [item.task cancel];
    [self finishRaw:item code:@"E_CANCELLED" value:nil];
    FNN3TransferRetirement *retirement;
    @synchronized(_ownerV3) {
      retirement = item.releaseTransferRetirement;
    }
    if (retirement)
      retirement.revoke();
    void (^taskSettled)(NSException *) = ^(NSException *error) {
      if (error) {
        done(error);
        return;
      }
      if (retirement)
        [retirement whenSettled:done];
      else
        done(nil);
    };
    @synchronized(_ownerV3) {
      if (item.settled) {
        taskSettled(item.releaseDrainFailure);
        return;
      }
      if (!item.releaseSettlementWaiters)
        item.releaseSettlementWaiters = [NSMutableArray new];
      [item.releaseSettlementWaiters addObject:[taskSettled copy]];
    }
  } @catch (NSException *e) {
    reject(@"E_RELEASE_DRAIN", @"Physical release drain unavailable", nil);
  }
}
- (void)performDownload:(NSDictionary *)input
               identity:(FoundationResourceIdentityV3 *)identity
                  fence:(FoundationResourceFenceV3 *)fence
         authentication:(NSString *)authentication
               resolver:(RCTPromiseResolveBlock)resolve
               rejecter:(RCTPromiseRejectBlock)reject {
  [self performDownload:input
               identity:identity
                  fence:fence
         authentication:authentication
               resolver:resolve
               rejecter:reject
                release:nil
             releaseKey:nil];
}
- (void)performDownload:(NSDictionary *)input
               identity:(FoundationResourceIdentityV3 *)identity
                  fence:(FoundationResourceFenceV3 *)fence
         authentication:(NSString *)authentication
               resolver:(RCTPromiseResolveBlock)resolve
               rejecter:(RCTPromiseRejectBlock)reject
                release:(FoundationNetworkReleaseDownloadV3 *)release
             releaseKey:(NSString *)releaseKey {
  BOOL managed = identity != nil;
  NSString *requestId = input[@"requestId"], *moduleId = input[@"moduleId"],
           *sessionId = input[@"sessionId"], *handle = input[@"destinationHandle"];
  if (managed && [moduleId isEqual:@"host-release"] && !release) {
    reject(@"E_RELEASE_ROLE", @"Release download requires signed native admission", nil);
    return;
  }
  id protocol = input[@"protocolVersion"], expectedValue = input[@"expectedSize"],
     maximumValue = input[@"maxBytes"], urlValue = input[@"url"];
  if (![protocol isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)protocol) == CFBooleanGetTypeID() ||
      [protocol doubleValue] != (managed ? 3 : 1) || ![self identity:requestId] ||
      ![self identity:input[@"taskId"]] || ![self identity:moduleId] ||
      ![self identity:sessionId] || ![expectedValue isKindOfClass:NSNumber.class] ||
      ![maximumValue isKindOfClass:NSNumber.class] || ![urlValue isKindOfClass:NSString.class] ||
      [urlValue length] > 4096) {
    reject(@"E_INVALID_REQUEST", @"Invalid download", nil);
    return;
  }
  double expected = [expectedValue doubleValue], maximum = [maximumValue doubleValue];
  NSString *destination = managed ? @"managed" : [self stagingTarget:handle];
  NSURLComponents *components = [NSURLComponents componentsWithString:urlValue];
  NSString *scheme = components.scheme.lowercaseString, *host = components.host.lowercaseString;
  BOOL allowed =
      FoundationNetworkAllowsSchemeHost(scheme, host, _hostConfiguration.transportPolicy);
  if (!destination || !isfinite(expected) || !isfinite(maximum) || expected < 0 ||
      floor(expected) != expected || maximum < 1 || maximum > 512.0 * 1024 * 1024 ||
      floor(maximum) != maximum || expected > maximum || !components.URL || !host.length ||
      !allowed || components.user.length || components.password.length || components.fragment) {
    reject(@"E_INVALID_REQUEST", @"Invalid download bounds or URL", nil);
    return;
  }
  NSMutableURLRequest *request =
      [NSMutableURLRequest requestWithURL:components.URL
                              cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                          timeoutInterval:60];
  request.HTTPMethod = @"GET";
  request.HTTPShouldHandleCookies = NO;
  id headers = input[@"headers"] ?: @{};
  if (![headers isKindOfClass:NSDictionary.class] || [headers count] > 100) {
    reject(@"E_INVALID_REQUEST", @"Invalid download headers", nil);
    return;
  }
  NSCharacterSet *token = [NSCharacterSet
      characterSetWithCharactersInString:
          @"!#$%&'*+-.^_`|~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"];
  for (id key in headers) {
    id value = headers[key];
    if (![key isKindOfClass:NSString.class] || ![value isKindOfClass:NSString.class] ||
        ![key length] || [key length] > 256 || [value length] > 8192 ||
        [key rangeOfCharacterFromSet:token.invertedSet].location != NSNotFound ||
        [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound) {
      reject(@"E_INVALID_REQUEST", @"Invalid download header", nil);
      return;
    }
    [request setValue:value forHTTPHeaderField:key];
  }
  FNN3Job *job = managed ? [_ownerV3 newTransferForIdentity:identity
                                                      fence:fence
                                                     module:moduleId
                                                    session:sessionId
                                               expectedSize:(uint64_t)expected
                                                     upload:NO]
                         : nil;
  if (job)
    destination = job.destination;
  unsigned char idDigest[CC_SHA256_DIGEST_LENGTH];
  NSData *idData = [requestId dataUsingEncoding:NSUTF8StringEncoding];
  CC_SHA256(idData.bytes, (CC_LONG)idData.length, idDigest);
  NSMutableString *suffix = [NSMutableString new];
  for (NSUInteger i = 0; i < 16; i++)
    [suffix appendFormat:@"%02x", idDigest[i]];
  NSString *partial =
      job ? job.partial : [destination stringByAppendingFormat:@".%@.partial", suffix];
  FoundationNetworkTask *item = [FoundationNetworkTask new];
  item.fileDescriptor = -1;
  item.requestId = requestId;
  item.moduleId = moduleId;
  item.sessionId = sessionId;
  item.resolve = resolve;
  item.reject = reject;
  item.destination = destination;
  item.partial = partial;
  item.handle = handle;
  item.managedIdentity = identity;
  item.managedFence = fence;
  item.authentication = authentication;
  item.transferV3 = job;
  item.flightV3 = job ? job.flight : [_ownerV3 legacyFlight];
  item.expectedSize = (uint64_t)expected;
  item.maxBytes = (NSUInteger)maximum;
  CC_SHA256_Init(&item->digest);
  item.releaseWork = release.work;
  item.releaseExpectedHash = release.sha256;
  if (releaseKey)
    @synchronized(_ownerV3) {
      _releaseTasks[releaseKey] = item;
    }
  if (release) {
    __weak FoundationNetwork *weak = self;
    [release.work cancelWithKey:item.requestId
                           work:^{
                             [item.task cancel];
                             [weak finishRaw:item code:@"E_CANCELLED" value:nil];
                           }];
    [release.work checkpoint];
  }
  id (^dispatch)(NSString *) = ^id(NSString *authorization) {
    if (authorization)
      [request setValue:authorization forHTTPHeaderField:@"Authorization"];
    @synchronized(self->_ownerV3) {
      if (self->_closed) {
        [self finishRaw:item code:@"E_DISPOSED" value:nil];
        return nil;
      }
      if (_tasks[requestId] || [_retired containsObject:requestId]) {
        [self finishRaw:item code:@"E_DUPLICATE" value:nil];
        return nil;
      }
      if (_tasks.count >= FoundationNetworkMaxActive) {
        [self finishRaw:item code:@"E_BUSY" value:nil];
        return nil;
      }
      NSFileManager *fm = NSFileManager.defaultManager;
      if ([_destinations containsObject:destination] || [fm fileExistsAtPath:destination] ||
          ![fm createDirectoryAtPath:destination.stringByDeletingLastPathComponent
              withIntermediateDirectories:YES
                               attributes:nil
                                    error:nil] ||
          (!managed && ![self stagingTarget:handle])) {
        [self finishRaw:item code:@"E_FILE" value:nil];
        return nil;
      }
      item.fileDescriptor =
          open(partial.fileSystemRepresentation, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0600);
      if (item.fileDescriptor < 0) {
        [self finishRaw:item code:@"E_FILE" value:nil];
        return nil;
      }
      item.task = [_session dataTaskWithRequest:request];
      item.task.taskDescription = requestId;
      _tasks[requestId] = item;
      [_destinations addObject:destination];
      item.callbackPending = YES;
      _callbacks[@(item.task.taskIdentifier)] = item;
      [self updateCaptureSnapshot];
    }
    [item.task resume];
    return nil;
  };
  @try {
    if (managed)
      [_ownerV3 withNetworkIdentity:identity
                              fence:fence
                           moduleId:moduleId
                     authentication:authentication
                               work:dispatch];
    else
      [_ownerV3 legacyTransaction:^id {
        return dispatch(nil);
      }];
  } @catch (NSException *e) {
    [self finishRaw:item code:FNN3Error(e) value:nil];
    [item.task cancel];
  }
}

- (NSArray<NSString *> *)supportedEvents {
  return @[ @"FoundationNetworkProgress" ];
}
- (void)startObserving {
  @synchronized(_ownerV3) {
    _observing = YES;
  }
}
- (void)stopObserving {
  @synchronized(_ownerV3) {
    _observing = NO;
  }
}
- (void)progress:(FoundationNetworkTask *)item
       direction:(NSString *)direction
     transferred:(uint64_t)transferred
           total:(uint64_t)total {
  // No event is delivered here. Admission is still fresh for every actual
  // emission below and for the independent transfer publication/receipt.
  @synchronized(_ownerV3) {
    if (item.terminal || !_observing)
      return;
    if (transferred != total && NSProcessInfo.processInfo.systemUptime - item.lastProgress < 0.1)
      return;
  }
  id (^emit)(void) = ^id {
    @synchronized(self->_ownerV3) {
      if (item.terminal || !_observing)
        return nil;
      NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
      if (transferred != total && now - item.lastProgress < 0.1)
        return nil;
      item.lastProgress = now;
      [self sendEventWithName:@"FoundationNetworkProgress"
                         body:@{
                           @"requestId" : item.requestId,
                           @"moduleId" : item.moduleId,
                           @"sessionId" : item.sessionId,
                           @"direction" : direction,
                           @"transferredBytes" : @(transferred),
                           @"totalBytes" : @(total)
                         }];
    }
    return nil;
  };
  @try {
    if (item.managedIdentity)
      [_ownerV3 withNetworkIdentity:item.managedIdentity
                              fence:item.managedFence
                           moduleId:item.moduleId
                     authentication:item.authentication
                               work:^id(NSString *a) {
                                 return emit();
                               }];
    else
      [_ownerV3 legacyTransaction:emit];
  } @catch (NSException *e) {
    [self finishRaw:item code:FNN3Error(e) value:nil];
    [item.task cancel];
  }
}
- (void)URLSession:(NSURLSession *)session
                        task:(NSURLSessionTask *)task
             didSendBodyData:(int64_t)bytesSent
              totalBytesSent:(int64_t)totalBytesSent
    totalBytesExpectedToSend:(int64_t)totalBytesExpectedToSend {
  FoundationNetworkTask *item = [self activeTask:task];
  if (item.uploadFile && totalBytesSent >= 0 && totalBytesExpectedToSend >= totalBytesSent)
    [self progress:item
          direction:@"upload"
        transferred:(uint64_t)totalBytesSent
              total:(uint64_t)totalBytesExpectedToSend];
}
- (BOOL)uploadWrite:(int)fd data:(NSData *)data {
  const uint8_t *bytes = (const uint8_t *)data.bytes;
  NSUInteger offset = 0;
  while (offset < data.length) {
    ssize_t n = write(fd, bytes + offset, data.length - offset);
    if (n < 0 && errno == EINTR)
      continue;
    if (n <= 0)
      return NO;
    offset += (NSUInteger)n;
  }
  return YES;
}
RCT_EXPORT_METHOD(upload : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    [_ownerV3 legacyTransaction:^id {
      return nil;
    }];
    FoundationNetworkValidateLegacyInput(input);
    [self performUpload:input
               identity:nil
                  fence:nil
         authentication:nil
               resolver:resolve
               rejecter:reject];
  } @catch (NSException *e) {
    reject(FNN3Error(e), @"Upload rejected", nil);
  }
}
RCT_EXPORT_METHOD(uploadV3 : (NSDictionary *)raw resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSDictionary *input =
        [self captureV3:raw
                   keys:@[
                     @"protocolVersion", @"current", @"authentication", @"requestId", @"taskId",
                     @"moduleId", @"sessionId", @"url", @"method", @"headers", @"sourceHandle",
                     @"expectedSize", @"expectedSha256", @"body", @"maxBytes", @"maxResponseBytes"
                   ]
               optional:@[]];
    FNN3Require([@[ @"native-session", @"none" ] containsObject:input[@"authentication"]],
                @"E_INVALID_REQUEST");
    [self performUpload:input
               identity:FoundationResourceIdentityFromJsonV3(input[@"current"][@"identity"])
                  fence:FoundationResourceFenceFromJsonV3(input[@"current"][@"fence"])
         authentication:input[@"authentication"]
               resolver:resolve
               rejecter:reject];
  } @catch (NSException *e) {
    reject(FNN3Error(e), @"Network V3 upload rejected", nil);
  }
}
- (void)performUpload:(NSDictionary *)input
             identity:(FoundationResourceIdentityV3 *)identity
                fence:(FoundationResourceFenceV3 *)fence
       authentication:(NSString *)authentication
             resolver:(RCTPromiseResolveBlock)resolve
             rejecter:(RCTPromiseRejectBlock)reject {
  BOOL managed = identity != nil;
  NSString *requestId = input[@"requestId"], *moduleId = input[@"moduleId"],
           *sessionId = input[@"sessionId"], *urlText = input[@"url"],
           *handle = input[@"sourceHandle"], *hash = input[@"expectedSha256"];
  if (managed && [moduleId isEqual:@"host-release"]) {
    reject(@"E_RELEASE_ROLE", @"Release upload is not admitted", nil);
    return;
  }
  id expectedValue = input[@"expectedSize"], maximumValue = input[@"maxBytes"],
     limitValue = input[@"maxResponseBytes"];
  if (![input[@"protocolVersion"] isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)input[@"protocolVersion"]) == CFBooleanGetTypeID() ||
      [input[@"protocolVersion"] doubleValue] != (managed ? 3 : 1) || ![self identity:requestId] ||
      ![self identity:moduleId] || ![self identity:sessionId] ||
      ![self identity:input[@"taskId"]] || ![urlText isKindOfClass:NSString.class] ||
      urlText.length > 4096 || ![expectedValue isKindOfClass:NSNumber.class] ||
      ![maximumValue isKindOfClass:NSNumber.class] || ![limitValue isKindOfClass:NSNumber.class] ||
      ![hash isKindOfClass:NSString.class]) {
    reject(@"E_INVALID_REQUEST", @"Invalid upload", nil);
    return;
  }
  double expected = [expectedValue doubleValue], maximum = [maximumValue doubleValue],
         limit = [limitValue doubleValue];
  NSString *source = managed ? (FNN3Matches(handle, @"^net3:[a-f0-9-]{36}$") ? @"opaque" : nil)
                             : [self stagingTarget:handle];
  NSRegularExpression *hashRule =
      [NSRegularExpression regularExpressionWithPattern:@"^[a-f0-9]{64}$" options:0 error:nil];
  NSURLComponents *url = [NSURLComponents componentsWithString:urlText];
  NSString *scheme = url.scheme.lowercaseString, *host = url.host.lowercaseString;
  NSString *method = input[@"method"] ?: @"POST";
  if (!source || !isfinite(expected) || expected < 0 || floor(expected) != expected ||
      !isfinite(maximum) || maximum < 1 || maximum > 512.0 * 1024 * 1024 ||
      floor(maximum) != maximum || expected > maximum || !isfinite(limit) || limit < 1 ||
      limit > FoundationNetworkMaxBytes || floor(limit) != limit ||
      [hashRule numberOfMatchesInString:hash options:0 range:NSMakeRange(0, hash.length)] != 1 ||
      !url.URL || !host.length || url.user.length || url.password.length || url.fragment ||
      !FoundationNetworkAllowsSchemeHost(scheme, host, _hostConfiguration.transportPolicy) ||
      ![@[ @"POST", @"PUT", @"PATCH" ] containsObject:method]) {
    reject(@"E_INVALID_REQUEST", @"Invalid upload bounds", nil);
    return;
  }
  NSDictionary *description = input[@"body"], *headers = input[@"headers"];
  if (![description isKindOfClass:NSDictionary.class] ||
      ![headers isKindOfClass:NSDictionary.class] || headers.count > 100) {
    reject(@"E_INVALID_REQUEST", @"Invalid upload body", nil);
    return;
  }
  NSString *kind = description[@"kind"], *contentType = description[@"contentType"];
  if (managed)
    FoundationResourceExactV3(description, [kind isEqual:@"raw"] ? @[ @"kind", @"contentType" ] : @[
      @"kind", @"contentType", @"fieldName", @"fileName", @"fields"
    ]);
  if (managed) {
    FNN3Require(FNN3Matches(contentType, @"^[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+$"),
                @"E_INVALID_REQUEST");
    if ([kind isEqual:@"multipart"]) {
      FNN3Require(FNN3Matches(description[@"fieldName"], @"^[A-Za-z0-9_.-]{1,128}$") &&
                      FNN3Matches(description[@"fileName"], @"^[A-Za-z0-9_.-]{1,128}$"),
                  @"E_INVALID_REQUEST");
      for (NSString *key in description[@"fields"])
        FNN3Require(FNN3Matches(key, @"^[A-Za-z0-9_.-]{1,128}$"), @"E_INVALID_REQUEST");
    }
  }
  NSRegularExpression *mime = [NSRegularExpression
      regularExpressionWithPattern:@"^[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+$"
                           options:0
                             error:nil];
  if (![@[ @"raw", @"multipart" ] containsObject:kind] ||
      ![contentType isKindOfClass:NSString.class] || contentType.length > 128 ||
      [mime numberOfMatchesInString:contentType
                            options:0
                              range:NSMakeRange(0, contentType.length)] != 1) {
    reject(@"E_INVALID_REQUEST", @"Invalid content type", nil);
    return;
  }
  NSString *boundary = [@"foundation-" stringByAppendingString:NSUUID.UUID.UUIDString];
  NSData *prefix = [NSData data], *suffix = [NSData data];
  if ([kind isEqual:@"multipart"]) {
    NSRegularExpression *rule =
        [NSRegularExpression regularExpressionWithPattern:@"^[A-Za-z0-9_.-]{1,128}$"
                                                  options:0
                                                    error:nil];
    BOOL (^validName)(id) = ^BOOL(id v) {
      return [v isKindOfClass:NSString.class] &&
             [rule numberOfMatchesInString:v options:0 range:NSMakeRange(0, [v length])] == 1;
    };
    NSString *field = description[@"fieldName"], *name = description[@"fileName"];
    NSDictionary *fields = description[@"fields"];
    if (!validName(field) || !validName(name) || ![fields isKindOfClass:NSDictionary.class] ||
        fields.count > 32) {
      reject(@"E_INVALID_REQUEST", @"Invalid multipart fields", nil);
      return;
    }
    NSMutableString *body = [NSMutableString new];
    NSUInteger size = 0;
    for (id key in fields) {
      id value = fields[key];
      if (!validName(key) || ![value isKindOfClass:NSString.class]) {
        reject(@"E_INVALID_REQUEST", @"Invalid multipart field", nil);
        return;
      }
      NSData *bytes = [value dataUsingEncoding:NSUTF8StringEncoding];
      size += bytes.length;
      if (!bytes || size > 65536 || [value rangeOfString:boundary].location != NSNotFound) {
        reject(@"E_INVALID_REQUEST", @"Multipart fields too large", nil);
        return;
      }
      [body appendFormat:@"--%@\r\nContent-Disposition: form-data; name=\"%@\"\r\n\r\n%@\r\n",
                         boundary, key, value];
    }
    [body
        appendFormat:
            @"--%@\r\nContent-Disposition: form-data; name=\"%@\"; filename=\"%@\"\r\nContent-Type: %@\r\n\r\n",
            boundary, field, name, contentType];
    prefix = [body dataUsingEncoding:NSUTF8StringEncoding];
    suffix = [[NSString stringWithFormat:@"\r\n--%@--\r\n", boundary]
        dataUsingEncoding:NSUTF8StringEncoding];
  }
  NSMutableURLRequest *request =
      [NSMutableURLRequest requestWithURL:url.URL
                              cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                          timeoutInterval:60];
  request.HTTPMethod = method;
  request.HTTPShouldHandleCookies = NO;
  NSCharacterSet *token = [NSCharacterSet
      characterSetWithCharactersInString:
          @"!#$%&'*+-.^_`|~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"];
  for (id key in headers) {
    id value = headers[key];
    if (![key isKindOfClass:NSString.class] || ![value isKindOfClass:NSString.class] ||
        ![key length] || [key length] > 256 || [value length] > 8192 ||
        [key rangeOfCharacterFromSet:token.invertedSet].location != NSNotFound ||
        [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound ||
        [@[ @"content-type", @"content-length", @"transfer-encoding" ]
            containsObject:[key lowercaseString]]) {
      reject(@"E_INVALID_REQUEST", @"Invalid upload header", nil);
      return;
    }
    [request setValue:value forHTTPHeaderField:key];
  }
  [request setValue:[kind isEqual:@"multipart"]
                        ? [NSString stringWithFormat:@"multipart/form-data; boundary=%@", boundary]
                        : contentType
      forHTTPHeaderField:@"Content-Type"];
  FNN3Job *job = managed ? [_ownerV3 newTransferForIdentity:identity
                                                      fence:fence
                                                     module:moduleId
                                                    session:sessionId
                                               expectedSize:(uint64_t)expected
                                                     upload:YES]
                         : nil;
  FoundationNetworkTask *item = [FoundationNetworkTask new];
  item.requestId = requestId;
  item.moduleId = moduleId;
  item.sessionId = sessionId;
  item.resolve = resolve;
  item.reject = reject;
  item.data = [NSMutableData new];
  item.maxBytes = (NSUInteger)limit;
  item.managedIdentity = identity;
  item.managedFence = fence;
  item.authentication = authentication;
  item.transferV3 = job;
  item.flightV3 = job ? job.flight : [_ownerV3 legacyFlight];
  @synchronized(_ownerV3) {
    if (_closed) {
      [self finishRaw:item code:@"E_DISPOSED" value:nil];
      return;
    }
    if (_tasks[requestId] || [_retired containsObject:requestId]) {
      [self finishRaw:item code:@"E_DUPLICATE" value:nil];
      return;
    }
    if (_tasks.count >= FoundationNetworkMaxActive) {
      [self finishRaw:item code:@"E_BUSY" value:nil];
      return;
    }
    _tasks[requestId] = item;
    item.workerPending = YES;
    [self updateCaptureSnapshot];
  }
  dispatch_async(_uploadQueue, ^{
    @autoreleasepool {
      NSString *snapshot =
          job ? [job.directory
                    stringByAppendingPathComponent:[NSString stringWithFormat:@"upload-%@.body",
                                                                              job.identifier]]
              : [NSTemporaryDirectory() stringByAppendingPathComponent:
                                            [NSString stringWithFormat:@"foundation-upload-%@.body",
                                                                       NSUUID.UUID.UUIDString]];
      __block int sourceFD = -1, output = -1;
      __block NSString *failure = nil;
      @try {
        @synchronized(_ownerV3) {
          if (item.terminal)
            return;
          item.uploadFile = snapshot;
        }
        id (^copyInput)(NSInputStream *) = ^id(NSInputStream *nativeSource) {
          if (!nativeSource)
            sourceFD = open(source.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW);
          struct stat info;
          output = open(snapshot.fileSystemRepresentation, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW,
                        0600);
          if ((!nativeSource &&
               (sourceFD < 0 || fstat(sourceFD, &info) != 0 || !S_ISREG(info.st_mode))) ||
              output < 0)
            failure = @"E_FILE";
          CC_SHA256_CTX digest;
          CC_SHA256_Init(&digest);
          uint64_t size = 0;
          if (!failure && ![self uploadWrite:output data:prefix])
            failure = @"E_FILE";
          uint8_t buffer[65536];
          while (!failure) {
            @synchronized(_ownerV3) {
              if (item.terminal) {
                failure = @"E_CANCELLED";
                break;
              }
            }
            ssize_t n = nativeSource ? [nativeSource read:buffer maxLength:sizeof(buffer)]
                                     : read(sourceFD, buffer, sizeof(buffer));
            if (n < 0 && errno == EINTR)
              continue;
            if (n < 0) {
              failure = @"E_FILE";
              break;
            }
            if (n == 0)
              break;
            size += (uint64_t)n;
            if (size > (uint64_t)expected) {
              failure = @"E_SIZE";
              break;
            }
            CC_SHA256_Update(&digest, buffer, (CC_LONG)n);
            if (![self uploadWrite:output
                              data:[NSData dataWithBytesNoCopy:buffer
                                                        length:(NSUInteger)n
                                                  freeWhenDone:NO]])
              failure = @"E_FILE";
          }
          unsigned char hashBytes[CC_SHA256_DIGEST_LENGTH];
          CC_SHA256_Final(hashBytes, &digest);
          NSMutableString *actual = [NSMutableString new];
          for (NSUInteger i = 0; i < CC_SHA256_DIGEST_LENGTH; i++)
            [actual appendFormat:@"%02x", hashBytes[i]];
          if (!failure && (size != (uint64_t)expected || ![actual isEqual:hash]))
            failure = @"E_SIZE";
          if (!failure && (![self uploadWrite:output data:suffix] || fsync(output) != 0))
            failure = @"E_FILE";
          if (sourceFD >= 0) {
            close(sourceFD);
            sourceFD = -1;
          }
          if (output >= 0) {
            close(output);
            output = -1;
          }
          if (!failure) {
            item.uploadSize = size;
            item.uploadHash = actual;
          }
          return nil;
        };
        if (managed)
          [self->_ownerV3 withTransferReadForIdentity:identity
                                                fence:fence
                                             moduleId:moduleId
                                               handle:handle
                                                 work:^id(NSInputStream *input,
                                                          FoundationNetworkTransferInfoV3 *info) {
                                                   FNN3Require(info.size == (uint64_t)expected &&
                                                                   [info.sha256 isEqual:hash],
                                                               @"E_SIZE");
                                                   return copyInput(input);
                                                 }];
        else
          copyInput(nil);
        if (failure) {
          [self finish:item code:failure value:nil];
          return;
        }
        id (^enqueue)(NSString *) = ^id(NSString *authorization) {
          if (authorization)
            [request setValue:authorization forHTTPHeaderField:@"Authorization"];
          @synchronized(self->_ownerV3) {
            if (item.terminal)
              return nil;
            item.task = [self->_session uploadTaskWithRequest:request
                                                     fromFile:[NSURL fileURLWithPath:snapshot]];
            item.task.taskDescription = requestId;
            item.callbackPending = YES;
            self->_callbacks[@(item.task.taskIdentifier)] = item;
            [self updateCaptureSnapshot];
            [item.task resume];
          }
          return nil;
        };
        if (managed)
          [self->_ownerV3 withNetworkIdentity:identity
                                        fence:fence
                                     moduleId:moduleId
                               authentication:authentication
                                         work:enqueue];
        else
          [self->_ownerV3 legacyTransaction:^id {
            return enqueue(nil);
          }];
      } @catch (NSException *exception) {
        [self finish:item code:FNN3Error(exception) value:nil];
      } @finally {
        if (sourceFD >= 0)
          close(sourceFD);
        if (output >= 0)
          close(output);
        @synchronized(self->_ownerV3) {
          item.workerPending = NO;
          if (item.terminal)
            unlink(snapshot.fileSystemRepresentation);
          [self updateCaptureSnapshot];
        }
        [self settleNativeTask:item];
      }
    }
  });
}

// Snapshot only task references under the caller's Session retirement transaction.
// No Network finish/Session gate re-entry and no file/module-lock waits here.
- (NSArray *)captureDebugOwnerCancellation:(NSArray<NSDictionary *> *)owners {
  return [self capturedNativeTasks:owners];
}
- (void)cancelCapturedDebugOwnerTasks:(NSArray *)captured {
  for (FoundationNetworkTask *item in captured) {
    // Captured objects, not a late owner/requestId map lookup; never settle a replacement object.
    if (![item isKindOfClass:FoundationNetworkTask.class])
      continue;
    if ([self finishRaw:item code:@"E_CANCELLED" value:nil])
      [item.task cancel];
  }
}
RCT_EXPORT_METHOD(cancel : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (![self identity:input[@"requestId"]] || ![self identity:input[@"moduleId"]] ||
      ![self identity:input[@"sessionId"]]) {
    reject(@"E_INVALID_REQUEST", @"Invalid cancellation", nil);
    return;
  }
  FoundationNetworkTask *item;
  @synchronized(_ownerV3) {
    item = _tasks[input[@"requestId"]];
  }
  if (item && (![item.moduleId isEqualToString:input[@"moduleId"]] ||
               ![item.sessionId isEqualToString:input[@"sessionId"]])) {
    reject(@"E_OWNER", @"Task ownership mismatch", nil);
    return;
  }
  resolve(@(item ? [self cancelTask:item] : NO));
}
RCT_EXPORT_METHOD(cancelScope : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (![self identity:input[@"moduleId"]] || ![self identity:input[@"sessionId"]]) {
    reject(@"E_INVALID_REQUEST", @"Invalid scope cancellation", nil);
    return;
  }
  NSArray *items;
  @synchronized(_ownerV3) {
    items = _tasks.allValues.copy;
  }
  NSUInteger count = 0;
  for (FoundationNetworkTask *item in items)
    if ([item.moduleId isEqualToString:input[@"moduleId"]] &&
        [item.sessionId isEqualToString:input[@"sessionId"]] && [self cancelTask:item])
      count++;
  resolve(@(count));
}
- (FoundationNetworkTask *)activeTask:(NSURLSessionTask *)task {
  if (!task.taskDescription)
    return nil;
  @synchronized(_ownerV3) {
    FoundationNetworkTask *item = _tasks[task.taskDescription];
    return item.task == task ? item : nil;
  }
}
- (void)URLSession:(NSURLSession *)session
                          task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response
                    newRequest:(NSURLRequest *)request
             completionHandler:(void (^)(NSURLRequest *))completionHandler {
  completionHandler(nil); // Never forward authorization to a redirected origin.
}
- (void)URLSession:(NSURLSession *)session
              dataTask:(NSURLSessionDataTask *)task
    didReceiveResponse:(NSURLResponse *)response
     completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
  FoundationNetworkTask *item = [self activeTask:task];
  if (!item) {
    completionHandler(NSURLSessionResponseCancel);
    return;
  }
  if (![response isKindOfClass:NSHTTPURLResponse.class]) {
    [self finish:item code:@"E_CONNECTION" value:nil];
    completionHandler(NSURLSessionResponseCancel);
    return;
  }
  if (response.expectedContentLength > (int64_t)item.maxBytes) {
    [self finish:item code:@"E_RESPONSE_TOO_LARGE" value:nil];
    completionHandler(NSURLSessionResponseCancel);
    return;
  }
  item.response = (NSHTTPURLResponse *)response;
  if (item.destination && (item.response.statusCode < 200 || item.response.statusCode >= 300)) {
    [self finish:item code:@"E_HTTP" value:nil];
    completionHandler(NSURLSessionResponseCancel);
    return;
  }
  completionHandler(NSURLSessionResponseAllow);
}
- (void)URLSession:(NSURLSession *)session
          dataTask:(NSURLSessionDataTask *)task
    didReceiveData:(NSData *)data {
  FoundationNetworkTask *item = [self activeTask:task];
  if (!item)
    return;
  if (!item.destination &&
      (data.length > item.maxBytes || item.data.length > item.maxBytes - data.length)) {
    [self finish:item code:@"E_RESPONSE_TOO_LARGE" value:nil];
    [task cancel];
    return;
  }
  if (item.destination) {
    @synchronized(_ownerV3) {
      if (item.terminal)
        return;
      if (data.length > item.maxBytes || item.downloaded > item.maxBytes - data.length ||
          data.length > item.expectedSize || item.downloaded > item.expectedSize - data.length) {
        [self finish:item code:@"E_RESPONSE_TOO_LARGE" value:nil];
        [task cancel];
        return;
      }
      const uint8_t *bytes = (const uint8_t *)data.bytes;
      NSUInteger offset = 0;
      while (offset < data.length) {
        ssize_t written = write(item.fileDescriptor, bytes + offset, data.length - offset);
        if (written < 0 && errno == EINTR)
          continue;
        if (written <= 0) {
          [self finish:item code:@"E_FILE" value:nil];
          [task cancel];
          return;
        }
        offset += (NSUInteger)written;
      }
      CC_SHA256_Update(&item->digest, data.bytes, (CC_LONG)data.length);
      item.downloaded += data.length;
      [self progress:item
            direction:@"download"
          transferred:item.downloaded
                total:item.expectedSize];
    }
  } else
    [item.data appendData:data];
}
- (void)URLSession:(NSURLSession *)session
                    task:(NSURLSessionTask *)task
    didCompleteWithError:(NSError *)error {
  FoundationNetworkTask *item;
  @synchronized(_ownerV3) {
    item = _callbacks[@(task.taskIdentifier)];
    if (item.task != task)
      item = nil;
  }
  if (!item)
    return;
  @try {
    if (item.terminal)
      return;
    if (error) {
      BOOL tls = [error.domain isEqual:NSURLErrorDomain] &&
                 error.code >= NSURLErrorClientCertificateRequired &&
                 error.code <= NSURLErrorSecureConnectionFailed;
      NSString *code = tls                                 ? @"E_TLS"
                       : error.code == NSURLErrorCancelled ? @"E_CANCELLED"
                       : error.code == NSURLErrorTimedOut  ? @"E_TIMEOUT"
                                                           : @"E_CONNECTION";
      [self finish:item code:code value:nil];
      return;
    }
    if (item.destination) {
      @synchronized(_ownerV3) {
        if (item.terminal)
          return;
        if (item.downloaded != item.expectedSize) {
          [self finish:item code:@"E_SIZE" value:nil];
          return;
        }
        if (fsync(item.fileDescriptor) != 0) {
          [self finish:item code:@"E_FILE" value:nil];
          return;
        }
        close(item.fileDescriptor);
        item.fileDescriptor = -1;
        unsigned char digestBytes[CC_SHA256_DIGEST_LENGTH];
        CC_SHA256_Final(digestBytes, &item->digest);
        NSMutableString *hash = [NSMutableString new];
        for (NSUInteger i = 0; i < CC_SHA256_DIGEST_LENGTH; i++)
          [hash appendFormat:@"%02x", digestBytes[i]];
        if (item.releaseExpectedHash) {
          FNN3Require([item.releaseExpectedHash isEqual:hash], @"E_RELEASE_INVENTORY");
          [item.releaseWork checkpoint];
        }
        if ((!item.transferV3 && ![self stagingTarget:item.handle]) ||
            link(item.partial.fileSystemRepresentation,
                 item.destination.fileSystemRepresentation) != 0) {
          [self finish:item code:@"E_FILE" value:nil];
          return;
        }
        unlink(item.partial.fileSystemRepresentation);
        [self progress:item
              direction:@"download"
            transferred:item.downloaded
                  total:item.expectedSize];
        if (item.transferV3) {
          @try {
            [_ownerV3
                withNetworkIdentity:item.managedIdentity
                              fence:item.managedFence
                           moduleId:item.moduleId
                     authentication:item.authentication
                               work:^id(NSString *a) {
                                 FoundationNetworkTransferV3 *transfer =
                                     [self->_ownerV3 publishTransfer:item.transferV3
                                                                size:item.downloaded
                                                              sha256:hash];
                                 if (item.releaseWork) {
                                   FNN3TransferRetirement *retirement = [self->_ownerV3
                                       captureTransferRetirementForIdentity:item.managedIdentity
                                                                      fence:item.managedFence
                                                                     module:item.moduleId
                                                                     handle:transfer.handle];
                                   item.releaseTransferRetirement = retirement;
                                   [item.releaseWork retainTransfer:transfer.handle
                                                             revoke:retirement.revoke];
                                   [item.releaseWork checkpoint];
                                 }
                                 [self finishRaw:item
                                            code:nil
                                           value:@{
                                             @"requestId" : item.requestId,
                                             @"handle" : transfer.handle,
                                             @"size" : @(transfer.size),
                                             @"sha256" : transfer.sha256
                                           }];
                                 return nil;
                               }];
          } @catch (NSException *e) {
            [self finishRaw:item code:FNN3Error(e) value:nil];
          }
        } else
          [self finish:item
                  code:nil
                 value:@{
                   @"requestId" : item.requestId,
                   @"handle" : item.handle,
                   @"size" : @(item.downloaded),
                   @"sha256" : hash
                 }];
      }
      return;
    }
    NSString *text = [[NSString alloc] initWithData:item.data encoding:NSUTF8StringEncoding];
    if (!text) {
      [self finish:item code:@"E_DECODE" value:nil];
      return;
    }
    if (!item.response) {
      [self finish:item code:@"E_CONNECTION" value:nil];
      return;
    }
    NSMutableDictionary *headers = [NSMutableDictionary new];
    for (id key in item.response.allHeaderFields)
      headers[[[key description] lowercaseString]] =
          [item.response.allHeaderFields[key] description];
    NSMutableDictionary *result = [@{
      @"requestId" : item.requestId,
      @"status" : @(item.response.statusCode),
      @"headers" : headers,
      @"bodyText" : text
    } mutableCopy];
    if (item.uploadHash) {
      result[@"size"] = @(item.uploadSize);
      result[@"sha256"] = item.uploadHash;
    }
    [self finish:item code:nil value:result];
  } @finally {
    @synchronized(_ownerV3) {
      item.callbackPending = NO;
      [_callbacks removeObjectForKey:@(task.taskIdentifier)];
      [self updateCaptureSnapshot];
    }
    [self settleNativeTask:item];
  }
}
- (void)invalidate {
  NSArray *items;
  @synchronized(_ownerV3) {
    _closed = YES;
    items = _tasks.allValues.copy;
  }
  for (FoundationNetworkTask *item in items)
    [self cancelTask:item];
  [_session invalidateAndCancel];
  [super invalidate];
}
@end
