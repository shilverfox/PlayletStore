#import <FoundationNativeSession/FoundationInstalledModulePolicyV3.h>
#import <FoundationNativeSession/FoundationSessionDebugDomainV3.h>
#import <FoundationNativeSession/FoundationSessionResourceAuthorityV3.h>
#import <FoundationNativeStorage/FoundationStorageLifecycleOwnerV3.h>
#import <FoundationNativeStorage/FoundationStorageLegacyBarrierV3.h>
#import <FoundationNativeImage/FoundationImageHostConfiguration.h>
#import <FoundationNativeImage/FoundationImageExistingSessionInstallationProvider.h>
#import <FoundationNativeImage/FoundationImageLifecycleOwnerV3.h>
#import <FoundationNativeFiles/FoundationFilesHostConfiguration.h>
#import <FoundationNativeStorage/FoundationResourceJsonV3.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTInvalidating.h>
// Compiled thin host wiring; reusable physical ModuleStorage lives in NativeFiles.
#import <FoundationNativeFiles/FoundationDebugModuleStoreV3.h>
#import <FoundationNativeFiles/FoundationDebugModuleFilesGuardV3.h>
#import <FoundationNativeSession/FoundationSessionNativeServices.h>
#import <FoundationNativeHttp/FoundationNetworkLifecycleOwnerV3.h>
@interface FoundationBaseDebugPhysicalRuntime : NSObject <FoundationSessionDebugPhysicalRuntimeV3>
@property(nonatomic, strong) FoundationDebugModuleStoreV3 *files;
@property(nonatomic, strong) FoundationNetworkLifecycleOwnerV3 *network;
@end
@implementation FoundationBaseDebugPhysicalRuntime
- (id)withModuleLock:(id (^)(void))work {
  return [self.files withModuleAccess:nil
                                 work:^id(dispatch_block_t held) {
                                   held();
                                   id result = work();
                                   held();
                                   return result;
                                 }];
}
- (void)validateInventory:(NSDictionary *)registry {
  [self.files validateInventory:registry];
}
- (void)cleanupAndVerifyRegistry:(NSDictionary *)registry record:(NSDictionary *)record {
  [self.files cleanupAndVerifyRegistry:registry record:record];
}
- (dispatch_block_t)captureCancellationForRecord:(NSDictionary *)record {
  NSMutableArray *owners = [NSMutableArray new];
  for (NSDictionary *session in record[@"sessions"])
    if (![owners containsObject:session[@"owner"]])
      [owners addObject:session[@"owner"]];
  return FoundationNetworkCaptureDebugOwnersNative(owners);
}
- (id)withModuleAccess:(NSString *)token work:(id (^)(dispatch_block_t))work {
  return [self.files withModuleAccess:token work:work];
}
- (id)fileOperation:(NSString *)operation input:(NSDictionary *)input {
  return [self.files fileOperation:operation input:input];
}
- (id)withTransferReadIdentity:(FoundationResourceIdentityV3 *)identity
                         fence:(FoundationResourceFenceV3 *)fence
                      moduleId:(NSString *)moduleId
                        handle:(NSString *)handle
                          work:(id (^)(NSInputStream *, uint64_t, NSString *))work {
  return [self.network
      withTransferReadForIdentity:identity
                            fence:fence
                         moduleId:moduleId
                           handle:handle
                             work:^id(NSInputStream *input, FoundationNetworkTransferInfoV3 *info) {
                               return work(input, info.size, info.sha256);
                             }];
}
- (id)copyIntoStage:(NSString *)stage
       relativePath:(NSString *)relative
              input:(NSInputStream *)input
               size:(uint64_t)size
             sha256:(NSString *)sha256
         assertHeld:(dispatch_block_t)held
            publish:(id (^)(dispatch_block_t))publish {
  return [self.files copyIntoStage:stage
                      relativePath:relative
                             input:input
                              size:size
                            sha256:sha256
                        assertHeld:held
                           publish:publish];
}
@end
void BaseConfigureDebugFilesGuard(void) {
  FoundationDebugModuleFilesConfigureV3(NSBundle.mainBundle.bundleIdentifier, ^BOOL {
    return FoundationSessionDebugUsesV3();
  });
}
FoundationSessionDebugDomainV3 *
BaseCreateDebugOwner(FoundationSessionResourceAuthorityV3 *authority,
                     FoundationNetworkLifecycleOwnerV3 *networkOwner) {
  BaseConfigureDebugFilesGuard();
  FoundationBaseDebugPhysicalRuntime *runtime = [FoundationBaseDebugPhysicalRuntime new];
  runtime.files = [FoundationDebugModuleStoreV3 new];
  runtime.network = networkOwner;
  return [[FoundationSessionDebugDomainV3 alloc] initWithAuthority:authority runtime:runtime];
}

static void BaseConfigureResourceHost(id<FoundationSessionModuleStoragePort> storage,
                                      id<FoundationSessionAuthenticationProvider> provider) {
  BOOL enabled =
      [NSBundle.mainBundle.infoDictionary[@"FoundationCandidateKeyProviderEnabled"] boolValue];
#if DEBUG
  BOOL production = NO;
#else
  BOOL production = YES;
#endif
  FoundationInstalledModulePolicyV3 *policy =
      enabled ? [FoundationInstalledModulePolicyV3 policyWithInternalHost:NO production:production]
              : nil;
  FoundationSessionInstalledModuleAuthorizerV3 authorizer = nil;
  if (enabled)
    authorizer = ^(NSString *module) {
      [policy authorizeInstalledModule:module];
    };
  BaseRequire(FoundationSessionConfigureHost([[FoundationSessionHostConfiguration alloc]
       initWithModuleStorage:storage
      authenticationProvider:provider
            moduleAuthorizer:authorizer
                domainOwners:^NSArray<id<FoundationResourceDomainOwnerV3>> *(
                    id<FoundationResourceSessionAuthorityV3> supplied) {
                  BaseRequire([supplied isKindOfClass:FoundationSessionResourceAuthorityV3.class]);
                  FoundationSessionResourceAuthorityV3 *authority =
                      (FoundationSessionResourceAuthorityV3 *)supplied;
                  FoundationStorageLifecycleOwnerV3 *storageOwner =
                      [[FoundationStorageLifecycleOwnerV3 alloc] initWithAuthority:authority];
                  BaseRequire(FoundationFilesConfigureHost([[FoundationFilesHostConfiguration alloc]
                      initWithAllowsDebugNamespaceCleanup:NO
                                                storageV3:storageOwner]));
                  BaseRequire(FoundationImageConfigureHost([[FoundationImageHostConfiguration alloc]
                      initWithTransportPolicy:FoundationImageTransportHTTPSOnly
                         installationProvider:[FoundationImageExistingSessionInstallationProvider
                                                  new]
                           sessionAuthorityV3:authority]));
                  FoundationNetworkHostConfiguration *networkConfiguration =
                      [[FoundationNetworkHostConfiguration alloc]
                             initWithTransportPolicy:FoundationNetworkTransportHTTPSOnly
                                sessionFenceProvider:[FoundationBaseSessionFence new]
                                   sessionProviderV3:authority
                          controlAuthorizationPolicy:policy];
                  BaseRequire(FoundationNetworkConfigureHost(networkConfiguration));
                  FoundationNetworkLifecycleOwnerV3 *network = [FoundationNetworkLifecycleOwnerV3
                      ownerWithConfiguration:networkConfiguration];
                  return @[
                    BaseCreateDebugOwner(authority, network),
                    FoundationImageLifecycleOwnerV3.shared, network, storageOwner
                  ];
                }
               anonymousOnly:provider == nil]));
  BaseRequire(FoundationStorageConfigureLegacySourceGuardV3(^BOOL {
    return FoundationSessionDebugUsesV3();
  }));
  BaseConfigureDebugFilesGuard();
  if (enabled) {
    FoundationSessionInitializeResourceOwnersV3();
  } else {
    // V2 neither acquires a managed Network owner nor supplies a V3 authority.
    BaseRequire(FoundationNetworkConfigureHost([[FoundationNetworkHostConfiguration alloc]
        initWithTransportPolicy:FoundationNetworkTransportHTTPSOnly
           sessionFenceProvider:[FoundationBaseSessionFence new]]));
    BaseRequire(FoundationFilesConfigureHost(
        [[FoundationFilesHostConfiguration alloc] initWithAllowsDebugNamespaceCleanup:NO]));
    BaseRequire(FoundationImageConfigureHost([[FoundationImageHostConfiguration alloc]
        initWithTransportPolicy:FoundationImageTransportHTTPSOnly
           installationProvider:[FoundationImageExistingSessionInstallationProvider new]]));
  }
}

// Native lifecycle only. This shell intentionally has no scanner or script loader.
@interface FoundationBaseDebugLifecycle : NSObject <RCTBridgeModule, RCTInvalidating>
@property(atomic) BOOL closed;
@property(nonatomic) dispatch_queue_t queue;
@end
@implementation FoundationBaseDebugLifecycle
RCT_EXPORT_MODULE(FoundationDebug)
+ (BOOL)requiresMainQueueSetup {
  return NO;
}
- (instancetype)init {
  if ((self = [super init]))
    self.queue = dispatch_queue_create("foundation.base.debug.lifecycle", DISPATCH_QUEUE_SERIAL);
  return self;
}
- (dispatch_queue_t)methodQueue {
  return self.queue;
}
- (void)invalidate {
  self.closed = YES;
}
- (void)operation:(NSString *)operation
            input:(NSDictionary *)input
          resolve:(RCTPromiseResolveBlock)resolve
           reject:(RCTPromiseRejectBlock)reject {
  @try {
    if (self.closed)
      @throw [NSException exceptionWithName:@"FoundationDebug"
                                     reason:@"E_DEBUG_IDENTITY_UNAVAILABLE"
                                   userInfo:nil];
    NSDictionary *captured =
        FoundationResourceParseJsonV3(FoundationResourceJsonBytesV3(input, 1048576), 1048576);
    NSDictionary *result = FoundationSessionDebugLifecycleV3(operation, captured);
    if (self.closed)
      @throw [NSException exceptionWithName:@"FoundationDebug"
                                     reason:@"E_DEBUG_IDENTITY_UNAVAILABLE"
                                   userInfo:nil];
    resolve(result);
  } @catch (NSException *exception) {
    NSString *code =
        [exception.reason hasPrefix:@"E_"] ? exception.reason : @"E_DEBUG_IDENTITY_UNAVAILABLE";
    reject(code, @"Native Debug lifecycle unavailable", nil);
  }
}
RCT_EXPORT_METHOD(getLifecycleCapabilitiesV3 : (NSDictionary *)input resolve : (
    RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  [self operation:@"capabilities" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(admitIdentityV3 : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  [self operation:@"admit" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(beginIdentityCleanupV3 : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  [self operation:@"begin" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(completeIdentityCleanupV3 : (NSDictionary *)input resolve : (
    RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  [self operation:@"complete" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(inspectRetiredIdentityV3 : (NSDictionary *)input resolve : (
    RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  [self operation:@"inspect" input:input resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(compactIdentityMetadataV3 : (NSDictionary *)input resolve : (
    RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  [self operation:@"compact" input:input resolve:resolve reject:reject];
}
@end
