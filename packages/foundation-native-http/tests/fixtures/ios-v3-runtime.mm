#import <UIKit/UIKit.h>
#import "FoundationNetwork.h"
#import "FoundationNetworkLifecycleOwnerV3Internal.h"
#import "FoundationSessionEmbeddedDomainReducerV3.h"
// Only the RN bridge base/macro is supplied by the isolated runner. NSURLSession,
// Keychain, filesystem, locks, digest, producer and fixed reducer are production.
@interface FoundationNetwork (Probe)
- (void)requestV3:(NSDictionary *)input
         resolver:(RCTPromiseResolveBlock)resolve
         rejecter:(RCTPromiseRejectBlock)reject;
- (void)downloadV3:(NSDictionary *)input
          resolver:(RCTPromiseResolveBlock)resolve
          rejecter:(RCTPromiseRejectBlock)reject;
- (void)uploadV3:(NSDictionary *)input
        resolver:(RCTPromiseResolveBlock)resolve
        rejecter:(RCTPromiseRejectBlock)reject;
- (void)pickUploadV3:(NSDictionary *)input
            resolver:(RCTPromiseResolveBlock)resolve
            rejecter:(RCTPromiseRejectBlock)reject;
- (void)releaseTransferV3:(NSDictionary *)input
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject;
- (void)request:(NSDictionary *)input
       resolver:(RCTPromiseResolveBlock)resolve
       rejecter:(RCTPromiseRejectBlock)reject;
- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller;
- (void)documentPicker:(UIDocumentPickerViewController *)controller
    didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls;
@end
static NSDictionary *ProbeFence(FoundationResourceFenceV3 *f) {
  return @{
    @"installation" : f.installation,
    @"bootId" : f.bootId,
    @"realmId" : f.realmId,
    @"environment" : f.environment,
    @"generation" : @(f.generation),
    @"revision" : @(f.revision)
  };
}
@interface ControlPolicy : NSObject <FoundationNetworkControlAuthorizationPolicy>
@end
@implementation ControlPolicy
- (BOOL)allowsModuleId:(NSString *)module url:(NSURL *)url {
  return [module isEqual:@"probe"] && [url.host isEqual:@"127.0.0.1"] &&
         ([url.path isEqual:@"/control"] || [url.path isEqual:@"/provision"]);
}
@end
@interface NetworkAuthority
    : NSObject <FoundationNetworkSessionProviderV3, FoundationResourceSessionPublicationV3>
@property FoundationResourceIdentityV3 *current;
@property FoundationResourceIdentityV3 *previous;
@property FoundationResourceFenceV3 *fence;
@property NSMutableDictionary *head;
@property NSMutableDictionary *enrollments;
@property FoundationResourceSessionScopeV3 *activeScope;
@property NSArray *pins;
@property int64_t closed;
@property NSUInteger confirmations;
@property NSUInteger nativeCredentialReads;
@end
@implementation NetworkAuthority
- (id)run:(FoundationResourceAuthorizationKindV3)kind
    identity:(FoundationResourceIdentityV3 *)identity
       fence:(FoundationResourceFenceV3 *)fence
      ticket:(NSString *)ticket
        work:(FoundationResourceWorkV3)work {
  @synchronized(self) {
    NSCAssert([fence isEqual:_fence], @"fixture rejects stale complete fence");
    NSCAssert(kind == FoundationResourceAuthorizationCleanupV3
                  ? [identity isEqual:_previous] && [ticket isEqual:@"cleanup-ticket"] &&
                        (int64_t)identity.generation <= _closed
                  : [identity isEqual:_current],
              @"fixture native identity");
    return [FoundationResourceSessionScopeV3 runAuthorizedWithKind:kind
        identity:identity
        fence:fence
        ticket:ticket
        producerClosedThrough:_closed
        enrollments:_enrollments
        moduleAuthorizer:^(NSString *module) {
          FNN3Require([module isEqual:@"probe"], @"E_MODULE_NOT_AUTHORIZED");
        }
        leaseMinter:^NSString *(FoundationStorageLeaseBindingV3 *binding) {
          abort();
        }
        publication:self
        retainedPins:_pins
        work:^id(FoundationResourceSessionScopeV3 *scope) {
          self.activeScope = scope;
          @try {
            return work(scope);
          } @finally {
            self.activeScope = nil;
          }
        }];
  }
}
- (id)withObservationFence:(FoundationResourceFenceV3 *)f work:(FoundationResourceWorkV3)w {
  return [self run:FoundationResourceAuthorizationObservationV3
          identity:_current
             fence:f
            ticket:nil
              work:w];
}
- (id)withEnrollmentIdentity:(FoundationResourceIdentityV3 *)i
                       fence:(FoundationResourceFenceV3 *)f
                        work:(FoundationResourceWorkV3)w {
  return [self run:FoundationResourceAuthorizationEnrollmentV3
          identity:i
             fence:f
            ticket:nil
              work:w];
}
- (id)withCurrentIdentity:(FoundationResourceIdentityV3 *)i
                    fence:(FoundationResourceFenceV3 *)f
                     work:(FoundationResourceWorkV3)w {
  return [self run:FoundationResourceAuthorizationCurrentV3 identity:i fence:f ticket:nil work:w];
}
- (id)withCandidateIdentity:(FoundationResourceIdentityV3 *)i
               currentFence:(FoundationResourceFenceV3 *)f
           transitionTicket:(NSString *)t
                       work:(FoundationResourceWorkV3)w {
  return [self run:FoundationResourceAuthorizationCandidateV3 identity:i fence:f ticket:t work:w];
}
- (id)withCleanupIdentity:(FoundationResourceIdentityV3 *)i
             currentFence:(FoundationResourceFenceV3 *)f
            cleanupTicket:(NSString *)t
                     work:(FoundationResourceWorkV3)w {
  return [self run:FoundationResourceAuthorizationCleanupV3 identity:i fence:f ticket:t work:w];
}
- (id)withCurrentNetworkIdentity:(FoundationResourceIdentityV3 *)i
                           fence:(FoundationResourceFenceV3 *)f
                        moduleId:(NSString *)m
                  authentication:(NSString *)auth
                            work:(id (^)(FoundationResourceSessionScopeV3 *, NSString *))w {
  return [self withCurrentIdentity:i
                             fence:f
                              work:^id(FoundationResourceSessionScopeV3 *s) {
                                [s requireCurrentProducerForDomain:@"network" moduleId:m];
                                if ([auth isEqual:@"native-session"])
                                  self.nativeCredentialReads++;
                                return w(s, [auth isEqual:@"native-session"]
                                                ? @"Bearer isolated-fixture-secret"
                                                : nil);
                              }];
}
- (NSString *)inspectNetworkHeadForInstallation:(NSString *)installation {
  @synchronized(self) {
    NSCAssert([installation isEqual:_current.installation], @"fixture installation");
    return [[NSString alloc] initWithData:FoundationResourceJsonBytesV3(_head, 1048576)
                                 encoding:NSUTF8StringEncoding];
  }
}
- (NSString *)readEmbeddedDomainHeadForDomain:(NSString *)domain {
  NSCAssert([domain isEqual:@"network"], @"fixture domain");
  return [[NSString alloc] initWithData:FoundationResourceJsonBytesV3(_head, 1048576)
                               encoding:NSUTF8StringEncoding];
}
- (NSString *)applyEmbeddedDomainCommandForDomain:(NSString *)domain commandJSON:(NSString *)raw {
  FoundationResourceSessionScopeV3 *s = _activeScope;
  [s assertActive];
  FoundationResourceEnrollmentV3 *e = [s enrollmentForDomain:@"network"];
  NSArray *names = @[ @"enrollment", @"current", @"candidate", @"cleanup", @"observation" ];
  NSMutableArray *pins = [NSMutableArray new];
  for (FoundationResourceIdentityV3 *pin in s.retainedPins)
    [pins addObject:FoundationResourceIdentityJsonV3(pin)];
  NSDictionary *context = @{
    @"kind" : names[s.kind],
    @"identity" : FoundationResourceIdentityJsonV3(s.identity),
    @"fence" : ProbeFence(s.fence),
    @"ticket" : s.ticket ?: NSNull.null,
    @"producerClosedThrough" : @(s.producerClosedThrough),
    @"enrollment" : e ? @{
      @"coverageId" : e.coverageId,
      @"environment" : e.environment,
      @"startGeneration" : @(e.startGeneration)
    }
                      : NSNull.null,
    @"retainedPins" : pins
  };
  _head = [FSERV3Apply(
      _head, FoundationResourceParseJsonV3([raw dataUsingEncoding:NSUTF8StringEncoding], 1048576),
      context) mutableCopy];
  return [self readEmbeddedDomainHeadForDomain:domain];
}
- (void)recordEnrollmentForDomain:(NSString *)domain durableHeadJSON:(NSString *)json {
  NSDictionary *slot = _head[@"environments"][_activeScope.identity.environment];
  _enrollments[domain] = [[FoundationResourceEnrollmentV3 alloc]
      initWithCoverageId:slot[@"coverageId"]
             environment:_activeScope.identity.environment
         startGeneration:[slot[@"startGeneration"] unsignedLongLongValue]];
}
- (void)recordAdmissionForDomain:(NSString *)domain durableHeadJSON:(NSString *)json {
  NSCAssert([_head[@"live"] count] == 0, @"candidate admission does not create a producer");
}
- (void)recordCleanupConfirmationForDomain:(NSString *)domain
                           durableHeadJSON:(NSString *)json
                                     basis:(NSString *)basis {
  NSCAssert(([@[ @"physical", @"covered-empty", @"retired-range" ] containsObject:basis]),
            @"native confirmation basis");
  _confirmations++;
}
- (FoundationResourceNativeConfirmationV3 *)cachedCleanupConfirmationForDomain:(NSString *)domain {
  return nil;
}
@end
static NSString *Argument(NSString *name) {
  NSArray *args = NSProcessInfo.processInfo.arguments;
  NSUInteger at = [args indexOfObject:name];
  return at != NSNotFound && at + 1 < args.count ? args[at + 1] : nil;
}
static NSString *Hash(NSData *bytes) {
  uint8_t hash[32];
  CC_SHA256(bytes.bytes, (CC_LONG)bytes.length, hash);
  NSMutableString *s = [NSMutableString new];
  for (int i = 0; i < 32; i++)
    [s appendFormat:@"%02x", hash[i]];
  return s;
}
static id Await(void (^start)(RCTPromiseResolveBlock, RCTPromiseRejectBlock)) {
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  __block id result;
  __block NSString *failure;
  start(
      ^(id value) {
        result = value ?: NSNull.null;
        dispatch_semaphore_signal(done);
      },
      ^(NSString *code, NSString *message, NSError *error) {
        failure = code;
        dispatch_semaphore_signal(done);
      });
  NSCAssert(dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 15 * NSEC_PER_SEC)) == 0,
            @"real transport callback timeout");
  if (failure)
    @throw [NSException exceptionWithName:@"ProbeFailure" reason:failure userInfo:nil];
  return result;
}
static UIDocumentPickerViewController *WaitPicker(FoundationNetwork *network) {
  __block UIDocumentPickerViewController *picker;
  for (int i = 0; i < 100; i++) {
    dispatch_sync(dispatch_get_main_queue(), ^{
      UIDocumentPickerViewController *candidate = [network valueForKey:@"pickerV3"];
      if (candidate.presentingViewController && !candidate.beingPresented)
        picker = candidate;
    });
    if (picker)
      return picker;
    usleep(50000);
  }
  NSCAssert(NO, @"actual native picker presentation");
  return nil;
}
static NSMutableDictionary *Current(NetworkAuthority *a) {
  return [@{
    @"protocolVersion" : @3,
    @"identity" : FoundationResourceIdentityJsonV3(a.current),
    @"fence" : ProbeFence(a.fence)
  } mutableCopy];
}
static NSMutableDictionary *Base(NetworkAuthority *a, NSString *url) {
  NSString *id = NSUUID.UUID.UUIDString.lowercaseString;
  return [@{
    @"protocolVersion" : @3,
    @"current" : Current(a),
    @"authentication" : @"native-session",
    @"requestId" : id,
    @"taskId" : id,
    @"moduleId" : @"probe",
    @"sessionId" : @"session",
    @"url" : url,
    @"headers" : @{}
  } mutableCopy];
}
static void Report(NSDictionary *input) {
  NSMutableDictionary *value = [input mutableCopy];
  value[@"runId"] = Argument(@"--probe-run-id");
  NSString *file =
      [NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES).firstObject
          stringByAppendingPathComponent:@"network-v3-result.json"];
  [[NSJSONSerialization dataWithJSONObject:value options:NSJSONWritingPrettyPrinted
                                     error:nil] writeToFile:file atomically:YES];
}
@interface NetworkProbeApp : NSObject <UIApplicationDelegate>
@property UIWindow *window;
@end
@implementation NetworkProbeApp
- (BOOL)application:(UIApplication *)application
    didFinishLaunchingWithOptions:(NSDictionary *)options {
  _window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
  UIViewController *view = [UIViewController new];
  view.view.backgroundColor = UIColor.whiteColor;
  _window.rootViewController = view;
  [_window makeKeyAndVisible];
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    [self probe];
  });
  return YES;
}
- (void)probe {
  NSString *phase = @"configure";
  @try {
    NetworkAuthority *a = [NetworkAuthority new];
    a.current = [[FoundationResourceIdentityV3 alloc]
        initWithInstallation:@"network-probe-installation"
                       appId:NSBundle.mainBundle.bundleIdentifier
                 environment:@"production"
                   accountId:@"probe-account"
                  generation:1];
    a.fence = [[FoundationResourceFenceV3 alloc] initWithInstallation:a.current.installation
                                                               bootId:@"probe-boot"
                                                              realmId:@"probe-realm"
                                                          environment:@"production"
                                                           generation:1
                                                             revision:1];
    a.pins = @[ a.current ];
    a.closed = 0;
    a.enrollments = [NSMutableDictionary new];
    a.head = [@{
      @"formatVersion" : @3,
      @"domain" : @"network",
      @"appId" : NSBundle.mainBundle.bundleIdentifier,
      @"installation" : a.current.installation,
      @"revision" : @0,
      @"environments" : @{},
      @"live" : @[],
      @"legacy" : @[],
      @"references" : @{}
    } mutableCopy];
    for (NSString *domain in @[ @"debug", @"image", @"storage" ])
      a.enrollments[domain] =
          [[FoundationResourceEnrollmentV3 alloc] initWithCoverageId:domain
                                                         environment:@"production"
                                                     startGeneration:1];
    FoundationNetworkHostConfiguration *configuration = [[FoundationNetworkHostConfiguration alloc]
           initWithTransportPolicy:FoundationNetworkTransportInternalLoopback
              sessionFenceProvider:nil
                 sessionProviderV3:a
        controlAuthorizationPolicy:[ControlPolicy new]];
    NSCAssert(FoundationNetworkConfigureHost(configuration), @"fresh isolated configuration");
    FoundationNetworkLifecycleOwnerV3 *owner =
        [FoundationNetworkLifecycleOwnerV3 ownerWithConfiguration:configuration];
    phase = @"enroll";
    [owner enrollCurrentIdentity:a.current fence:a.fence];
    phase = @"admit";
    [owner admitCandidateIdentity:a.current
                     currentFence:a.fence
                 transitionTicket:@"candidate-ticket"];
    phase = @"request";
    FoundationNetwork *network = [FoundationNetwork new];
    NSString *base = Argument(@"--server");
    NSMutableDictionary *request = Base(a, [base stringByAppendingString:@"/plain"]);
    request[@"method"] = @"GET";
    request[@"maxResponseBytes"] = @4096;
    NSDictionary *response = Await(^(RCTPromiseResolveBlock r, RCTPromiseRejectBlock e) {
      [network requestV3:request resolver:r rejecter:e];
    });
    NSCAssert([response[@"bodyText"] isEqual:@"authorized"] && [response[@"status"] isEqual:@200],
              @"actual network injected native auth");
    phase = @"large-request";
    NSMutableDictionary *large = Base(a, [base stringByAppendingString:@"/echo"]);
    large[@"method"] = @"POST";
    large[@"maxResponseBytes"] = @4096;
    large[@"body"] = [@"" stringByPaddingToLength:2 * 1024 * 1024
                                       withString:@"\0"
                                  startingAtIndex:0];
    NSDictionary *largeReply = Await(^(RCTPromiseResolveBlock r, RCTPromiseRejectBlock e) {
      [network requestV3:large resolver:r rejecter:e];
    });
    NSDictionary *largeEcho = [NSJSONSerialization
        JSONObjectWithData:[largeReply[@"bodyText"] dataUsingEncoding:NSUTF8StringEncoding]
                   options:0
                     error:nil];
    NSCAssert(
        [largeEcho[@"size"] unsignedLongLongValue] == 2 * 1024 * 1024,
        @"text request keeps existing 8MiB byte contract without serializing escaped body into metadata budget");
    NSMutableDictionary *booleanLimit = [request mutableCopy];
    booleanLimit[@"requestId"] = NSUUID.UUID.UUIDString.lowercaseString;
    booleanLimit[@"taskId"] = booleanLimit[@"requestId"];
    booleanLimit[@"maxResponseBytes"] = @YES;
    BOOL invalidBoolean = NO;
    @try {
      Await(^(RCTPromiseResolveBlock r, RCTPromiseRejectBlock e) {
        [network requestV3:booleanLimit resolver:r rejecter:e];
      });
    } @catch (NSException *e) {
      invalidBoolean = YES;
    }
    NSCAssert(invalidBoolean, @"boolean is never numeric limit");
    phase = @"control-text";
    NSUInteger credentialReads = a.nativeCredentialReads;
    NSMutableDictionary *control = Base(a, [base stringByAppendingString:@"/control"]);
    control[@"method"] = @"GET";
    control[@"maxResponseBytes"] = @4096;
    control[@"authentication"] = @"host-control";
    control[@"headers"] = @{@"Authorization" : @"Bearer isolated-provisioning-fixture"};
    NSDictionary *controlReply = Await(^(RCTPromiseResolveBlock r, RCTPromiseRejectBlock e) {
      [network requestV3:control resolver:r rejecter:e];
    });
    NSCAssert(
        [controlReply[@"bodyText"] isEqual:@"authorized"] &&
            a.nativeCredentialReads == credentialReads,
        @"compiled control audience forwards external credential without reading native Session token");
    NSMutableDictionary *provision=[control mutableCopy];provision[@"requestId"]=NSUUID.UUID.UUIDString.lowercaseString;provision[@"taskId"]=provision[@"requestId"];provision[@"url"]=[base stringByAppendingString:@"/provision"];provision[@"headers"]=@{};
  NSDictionary *provisioned=Await(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock e){[network requestV3:provision resolver:r rejecter:e];});
  NSCAssert([provisioned[@"bodyText"] isEqual:@"authorized"] && a.nativeCredentialReads==credentialReads,@"compiled provisioning path permits no external token without reading Session credentials");
  NSMutableDictionary *denied = [control mutableCopy];
    denied[@"requestId"] = NSUUID.UUID.UUIDString.lowercaseString;
    denied[@"taskId"] = denied[@"requestId"];
    denied[@"url"] = [base stringByAppendingString:@"/plain"];
    BOOL deniedControl = NO;
    @try {
      Await(^(RCTPromiseResolveBlock r, RCTPromiseRejectBlock e) {
        [network requestV3:denied resolver:r rejecter:e];
      });
    } @catch (NSException *e) {
      deniedControl = YES;
    }
    NSCAssert(deniedControl, @"control compiled origin/path policy denies unrelated URL");
    NSMutableDictionary *cookie = [control mutableCopy];
    cookie[@"headers"] =
        @{@"Authorization" : @"Bearer isolated-provisioning-fixture", @"Cookie" : @"forbidden"};
    BOOL deniedCookie = NO;
    @try {
      Await(^(RCTPromiseResolveBlock r, RCTPromiseRejectBlock e) {
        [network requestV3:cookie resolver:r rejecter:e];
      });
    } @catch (NSException *e) {
      deniedCookie = YES;
    }
    NSCAssert(deniedCookie, @"native forbids Cookie in control mode");
    BOOL legacyRejected = NO;
    @try {
      Await(^(RCTPromiseResolveBlock r, RCTPromiseRejectBlock e) {
        [network request:@{@"protocolVersion" : @1} resolver:r rejecter:e];
      });
    } @catch (NSException *e) {
      legacyRejected = YES;
    }
    NSCAssert(legacyRejected, @"sticky legacy guard");
    phase = @"download";
    NSMutableDictionary *download = Base(a, [base stringByAppendingString:@"/binary"]);
    download[@"expectedSize"] = @262144;
    download[@"maxBytes"] = @262144;
    NSDictionary *transfer = Await(^(RCTPromiseResolveBlock r, RCTPromiseRejectBlock e) {
      [network downloadV3:download resolver:r rejecter:e];
    });
    NSCAssert([transfer[@"handle"] hasPrefix:@"net3:"] && [transfer[@"size"] isEqual:@262144],
              @"opaque actual downloaded transfer");
    phase = @"borrow-read";
    __block NSUInteger readBytes = 0;
    [owner withTransferReadForIdentity:a.current
                                 fence:a.fence
                              moduleId:@"probe"
                                handle:transfer[@"handle"]
                                  work:^id(NSInputStream *input,
                                           FoundationNetworkTransferInfoV3 *info) {
                                    NSMutableData *bytes = [NSMutableData new];
      dispatch_semaphore_t held=dispatch_semaphore_create(0),readDone=dispatch_semaphore_create(0),released=dispatch_semaphore_create(0);__block BOOL readWasLockFree=NO;
      dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY,0),^{@synchronized(owner){dispatch_semaphore_signal(held);readWasLockFree=dispatch_semaphore_wait(readDone,dispatch_time(DISPATCH_TIME_NOW,2*NSEC_PER_SEC))==0;}dispatch_semaphore_signal(released);});
      NSCAssert(dispatch_semaphore_wait(held,dispatch_time(DISPATCH_TIME_NOW,2*NSEC_PER_SEC))==0,@"resource monitor held by independent thread");
      uint8_t first;NSCAssert([input read:&first maxLength:1]==1,@"borrowed read succeeds while resource monitor is held");[bytes appendBytes:&first length:1];dispatch_semaphore_signal(readDone);
      NSCAssert(dispatch_semaphore_wait(released,dispatch_time(DISPATCH_TIME_NOW,3*NSEC_PER_SEC))==0 && readWasLockFree,@"per-read revoke check never acquires Network resource monitor");

                                    uint8_t b[8192];
                                    NSInteger n;
                                    while ((n = [input read:b maxLength:sizeof(b)]) > 0)
                                      [bytes appendBytes:b length:(NSUInteger)n];
                                    NSCAssert(n == 0 && bytes.length == info.size &&
                                                  [Hash(bytes) isEqual:info.sha256],
                                              @"borrowed actual FD bytes");
                                    readBytes = bytes.length;
                                    return nil;
                                  }];
    phase = @"upload";
    NSMutableDictionary *upload = Base(a, [base stringByAppendingString:@"/echo"]);
    upload[@"method"] = @"POST";
    upload[@"sourceHandle"] = transfer[@"handle"];
    upload[@"expectedSize"] = transfer[@"size"];
    upload[@"expectedSha256"] = transfer[@"sha256"];
    upload[@"maxBytes"] = @262144;
    upload[@"maxResponseBytes"] = @4096;
    upload[@"body"] = @{@"kind" : @"raw", @"contentType" : @"application/octet-stream"};
    NSDictionary *uploaded = Await(^(RCTPromiseResolveBlock r, RCTPromiseRejectBlock e) {
      [network uploadV3:upload resolver:r rejecter:e];
    });
    NSCAssert([uploaded[@"status"] isEqual:@200] &&
                  [uploaded[@"sha256"] isEqual:transfer[@"sha256"]],
              @"real existing URLSession upload uses opaque verified input");
    NSDictionary *echo = [NSJSONSerialization
        JSONObjectWithData:[uploaded[@"bodyText"] dataUsingEncoding:NSUTF8StringEncoding]
                   options:0
                     error:nil];
    NSCAssert([echo[@"size"] isEqual:transfer[@"size"]] &&
                  [echo[@"sha256"] isEqual:transfer[@"sha256"]],
              @"server observed exact actual upload bytes");
    // Exercise the default real UIDocumentPicker and production result/copy path.
    // Selection itself is injected by this fixture; it is not human interaction.
    phase = @"picker-copy";
    NSMutableDictionary *pick = Base(a, base);
    for (NSString *key in @[ @"url", @"headers", @"authentication" ])
      [pick removeObjectForKey:key];
    pick[@"maxBytes"] = @4096;
    pick[@"mimeTypes"] = @[ @"text/plain" ];
    NSString *pickedPath =
        [NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES).firstObject
            stringByAppendingPathComponent:@"fixture-selected.txt"];
    NSData *pickedBytes = [@"native user selection fixture" dataUsingEncoding:NSUTF8StringEncoding];
    [pickedBytes writeToFile:pickedPath atomically:YES];
    NSDictionary *picked = Await(^(RCTPromiseResolveBlock r, RCTPromiseRejectBlock e) {
      [network pickUploadV3:pick resolver:r rejecter:e];
      dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        UIDocumentPickerViewController *picker = WaitPicker(network);
        dispatch_async(dispatch_get_main_queue(), ^{
          [picker
              dismissViewControllerAnimated:NO
                                 completion:^{
                                   [network documentPicker:picker
                                       didPickDocumentsAtURLs:@[ [NSURL
                                                                  fileURLWithPath:pickedPath] ]];
                                 }];
        });
      });
    });
    NSCAssert([picked[@"sha256"] isEqual:Hash(pickedBytes)] &&
                  [picked[@"size"] unsignedLongLongValue] == pickedBytes.length &&
                  [picked[@"handle"] hasPrefix:@"net3:"],
              @"actual picker callback copies/fsyncs owned bytes");
    NSMutableDictionary *pickedUpload = Base(a, [base stringByAppendingString:@"/echo"]);
    pickedUpload[@"method"] = @"POST";
    pickedUpload[@"sourceHandle"] = picked[@"handle"];
    pickedUpload[@"expectedSize"] = picked[@"size"];
    pickedUpload[@"expectedSha256"] = picked[@"sha256"];
    pickedUpload[@"maxBytes"] = @4096;
    pickedUpload[@"maxResponseBytes"] = @4096;
    pickedUpload[@"body"] = @{@"kind" : @"raw", @"contentType" : @"text/plain"};
    NSDictionary *pickedReply = Await(^(RCTPromiseResolveBlock r, RCTPromiseRejectBlock e) {
      [network uploadV3:pickedUpload resolver:r rejecter:e];
    });
    NSCAssert([pickedReply[@"status"] isEqual:@200],
              @"local selected bytes reach real HTTP upload");
    phase = @"picker-cancel";
    NSMutableDictionary *cancelled = [pick mutableCopy];
    cancelled[@"requestId"] = NSUUID.UUID.UUIDString.lowercaseString;
    cancelled[@"taskId"] = cancelled[@"requestId"];
    __block NSUInteger cancellationReplies = 0;
    __block UIDocumentPickerViewController *cancelledPicker;
    BOOL pickerCancelled = NO;
    @try {
      Await(^(RCTPromiseResolveBlock r, RCTPromiseRejectBlock e) {
        [network pickUploadV3:cancelled
            resolver:^(id v) {
              cancellationReplies++;
              r(v);
            }
            rejecter:^(NSString *code, NSString *message, NSError *error) {
              cancellationReplies++;
              e(code, message, error);
            }];
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
          cancelledPicker = WaitPicker(network);
          dispatch_async(dispatch_get_main_queue(), ^{
            [network documentPickerWasCancelled:cancelledPicker];
          });
        });
      });
    } @catch (NSException *e) {
      pickerCancelled = [e.reason isEqual:@"E_CANCELLED"];
    }
    NSCAssert(pickerCancelled && cancellationReplies == 1,
              @"actual picker cancellation settles once");
    dispatch_sync(dispatch_get_main_queue(), ^{
      [network documentPicker:cancelledPicker
          didPickDocumentsAtURLs:@[ [NSURL fileURLWithPath:pickedPath] ]];
    });
    usleep(500000);
    NSCAssert(cancellationReplies == 1, @"late old picker cannot mint or settle again");
    phase = @"retirement-with-borrow";
    // An actual borrowed FD outlives Promise completion and blocks physical cleanup.
    dispatch_semaphore_t borrowed = dispatch_semaphore_create(0),
                         release = dispatch_semaphore_create(0),
                         closed = dispatch_semaphore_create(0);
    FoundationResourceIdentityV3 *old = a.current;
    FoundationResourceFenceV3 *oldFence = a.fence;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
      [owner withTransferReadForIdentity:old
                                   fence:oldFence
                                moduleId:@"probe"
                                  handle:transfer[@"handle"]
                                    work:^id(NSInputStream *input,
                                             FoundationNetworkTransferInfoV3 *info) {
                                      dispatch_semaphore_signal(borrowed);
                                      dispatch_semaphore_wait(release, DISPATCH_TIME_FOREVER);
                                      uint8_t b;
                                      NSCAssert([input read:&b maxLength:1] < 0,
                                                @"retirement revokes outstanding reads");
                                      return nil;
                                    }];
      dispatch_semaphore_signal(closed);
    });
    NSCAssert(
        dispatch_semaphore_wait(borrowed, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
        @"actual borrowed FD opened");
    @synchronized(a) {
      a.previous = old;
      a.current = [[FoundationResourceIdentityV3 alloc] initWithInstallation:old.installation
                                                                       appId:old.appId
                                                                 environment:old.environment
                                                                   accountId:nil
                                                                  generation:2];
      a.fence = [[FoundationResourceFenceV3 alloc] initWithInstallation:old.installation
                                                                 bootId:@"probe-boot"
                                                                realmId:@"probe-realm"
                                                            environment:old.environment
                                                             generation:2
                                                               revision:2];
      a.closed = 1;
      a.pins = @[ old, a.current ];
    }
    [owner closeAndConfirmIdentity:old currentFence:a.fence cleanupTicket:@"cleanup-ticket"];
    NSCAssert(a.confirmations == 0, @"real borrowed flight blocks confirmation");
    dispatch_semaphore_signal(release);
    NSCAssert(dispatch_semaphore_wait(closed, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) ==
                  0,
              @"actual FD closed");
    [owner closeAndConfirmIdentity:old currentFence:a.fence cleanupTicket:@"cleanup-ticket"];
    NSCAssert(a.confirmations == 1, @"native physical cleanup confirmation only after close");
    NSCAssert([a.head[@"live"][0][@"status"] isEqual:@"completed"],
              @"actual production reducer completed");
    [network invalidate];
    Report(@{
      @"passed" : @YES,
      @"actualNSURLSession" : @YES,
      @"typedReducer" : @YES,
      @"nativeSecretReturned" : @NO,
      @"borrowedBytes" : @(readBytes),
      @"confirmations" : @(a.confirmations),
      @"fixtureAuthority" : @YES,
      @"bridgeStub" : @YES,
      @"pickerHumanInteractionVerified" : @NO,
      @"hostControlAudienceChecked" : @YES,
      @"borrowedReadResourceLockFree" : @YES,
      @"unauthenticatedControlProvisioning" : @YES,
      @"actualPickerCallbackCopyAndUpload" : @YES,
      @"pickerCancellationLateReplyRejected" : @YES
    });
  } @catch (NSException *e) {
    Report(@{@"passed" : @NO, @"failure" : FNN3Error(e), @"phase" : phase, @"frames" : [e.callStackSymbols subarrayWithRange:NSMakeRange(0, MIN((NSUInteger)16, e.callStackSymbols.count))]});
  }
}
@end
int main(int argc, char **argv) {
  @autoreleasepool {
    return UIApplicationMain(argc, argv, nil, NSStringFromClass(NetworkProbeApp.class));
  }
}
