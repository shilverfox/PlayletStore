#import "FoundationSessionHostAdapter.h"
#import "FoundationSessionLiteHostRegistry.h"
#import "FoundationTransportPolicy.h"
#import <FoundationNativeSession/FoundationSessionReleaseV3.h>
#import <ReactCodegen/RNScriptManagerSpec/RNScriptManagerSpec.h>
#import "FoundationDebugIdentityRegistry.h"
#import "FoundationDebug.h"
#import "FoundationCandidateEnrollmentGate.h"
#import "FoundationInstalledModulePolicyV3.inc"
#import "FoundationImageHostAdapter.h"
#import "FoundationNetworkHostAdapter.h"
#import "FoundationFilesHostAdapter.h"
#import <FoundationNativeSession/FoundationSessionHostConfiguration.h>
#import <FoundationNativeImage/FoundationImageLifecycleOwnerV3.h>
#import <FoundationNativeStorage/FoundationStorageLifecycleOwnerV3.h>
#import <FoundationNativeStorage/FoundationStorageLegacyBarrierV3.h>
#import <FoundationNativeSession/FoundationSessionNativeServices.h>
@interface FoundationExistingSessionModuleStorage : NSObject <FoundationSessionModuleStoragePort>
@end
@implementation FoundationExistingSessionModuleStorage
- (id)withExclusiveLock:(id (^)(void))work {
  return FDWithModuleLock(FDModuleRoot(), work);
}
- (void)validateDebugInventory:(id)registry {
  FDInventory(FDModuleRoot(), registry);
}
@end
@implementation FoundationSessionHostAdapter
+ (void)configure {
  [self configureWithAuthenticationProvider:nil];
}
+ (void)configureWithAuthenticationProvider:(id<FoundationSessionAuthenticationProvider>)provider {
  static BOOL configured;
  static id<FoundationSessionAuthenticationProvider> actualProvider;
  @synchronized(self) {
    if (configured) {
      if (provider != actualProvider)
        @throw [NSException exceptionWithName:@"FoundationSession"
                                       reason:@"E_SESSION_HOST_ALREADY_CONFIGURED"
                                     userInfo:nil];
      return;
    }
    FoundationSessionHostConfiguration *configuration = [[FoundationSessionHostConfiguration alloc]
        initWithModuleStorage:[FoundationExistingSessionModuleStorage new]
        authenticationProvider:provider
        moduleAuthorizer:^(NSString *module) {
          FoundationHostAuthorizeInstalledModuleV3(module);
        }
        domainOwners:^NSArray<id<FoundationResourceDomainOwnerV3>> *(
            id<FoundationResourceSessionAuthorityV3> supplied) {
          if (![supplied isKindOfClass:FoundationSessionResourceAuthorityV3.class])
            @throw [NSException exceptionWithName:@"FoundationSession"
                                           reason:@"E_LIFECYCLE_OWNERS_INVALID"
                                         userInfo:nil];
          FoundationSessionResourceAuthorityV3 *authority =
              (FoundationSessionResourceAuthorityV3 *)supplied;
          FoundationStorageLifecycleOwnerV3 *storage =
              [[FoundationStorageLifecycleOwnerV3 alloc] initWithAuthority:authority];
          [FoundationFilesHostAdapter configureWithStorageOwner:storage];
          [FoundationImageHostAdapter configureWithAuthority:authority];
          FoundationNetworkLifecycleOwnerV3 *network = [FoundationNetworkHostAdapter
              configureWithAuthority:authority
                       controlPolicy:FoundationHostControlAuthorizationPolicyV3()];
          FoundationSessionConfigureReleaseV3(authority, network, FoundationHostInstalledPolicyV3(), ^id(id caller,NSData *bytes,NSString *url){
            RCTModuleRegistry *registry=[(id<RCTBridgeModule>)caller moduleRegistry];
            if([registry moduleForName:"FoundationSession"]!=caller) @throw [NSException exceptionWithName:@"FoundationRelease" reason:@"E_RELEASE_CALLER_REALM" userInfo:nil];
            id<NativeScriptManagerSpec> loader=[registry moduleForName:"ScriptManager"];
            if(![loader conformsToProtocol:@protocol(NativeScriptManagerSpec)]) @throw [NSException exceptionWithName:@"FoundationRelease" reason:@"E_RELEASE_EVALUATOR_UNAVAILABLE" userInfo:nil];
            NSString *text=[[NSString alloc]initWithData:bytes encoding:NSUTF8StringEncoding];
            return [loader unstable_evaluateScript:text scriptSourceUrl:url];
          });
          return @[
            FoundationDebugCreateDomainOwnerV3(authority, network),
            FoundationImageLifecycleOwnerV3.shared, network, storage
          ];
        }
        anonymousOnly:provider == nil];
    if (!FoundationSessionConfigureHost(configuration))
      @throw [NSException exceptionWithName:@"FoundationSession"
                                     reason:@"E_SESSION_HOST_ALREADY_CONFIGURED"
                                   userInfo:nil];
    if (!FoundationStorageConfigureLegacySourceGuardV3(^BOOL {
          return FoundationSessionDebugUsesV3();
        }))
      @throw [NSException exceptionWithName:@"FoundationSession"
                                     reason:@"E_STORAGE_GUARD_CONFIGURATION"
                                   userInfo:nil];
    FoundationDebugConfigureModuleFilesGuardV3();
    if (FoundationCandidateEnrollmentGateEnabled())
      FoundationSessionInitializeResourceOwnersV3();
    actualProvider = provider;
    configured = YES;
  }
}
+ (void)configureLiteFromRegistry {
  id<FSLAuthenticationProvider> provider =
      [FoundationSessionLiteHostRegistry resolveAuthenticationProvider];
  NSString *networkOrigin = [FoundationSessionLiteHostRegistry registeredNetworkOrigin];
  [self configureLiteWithAuthenticationProvider:provider networkOrigin:networkOrigin];
}
+ (void)configureLiteWithAuthenticationProvider:
            (nullable id<FSLAuthenticationProvider>)provider
                                  networkOrigin:(nullable NSString *)networkOrigin {
  if ([FSLHost isInstalled]) return;
  NSURL *appSupport = [[NSFileManager defaultManager]
      URLForDirectory:NSApplicationSupportDirectory
             inDomain:NSUserDomainMask
    appropriateForURL:nil
               create:YES
                error:nil];
  NSURL *liteRoot = [appSupport URLByAppendingPathComponent:@"foundation-session-lite"
                                                isDirectory:YES];
  [[NSFileManager defaultManager] createDirectoryAtURL:liteRoot
                           withIntermediateDirectories:YES
                                            attributes:nil
                                                 error:nil];
  [liteRoot setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nil];
  FSLHostConfiguration *config = [[FSLHostConfiguration alloc]
         initWithRootDirectory:liteRoot.path
                        origin:networkOrigin
        authenticationProvider:provider
               networkExecutor:[[FSLURLSessionNetworkExecutor alloc] init]
               transportPolicy:^BOOL(NSURL *url) {
                 return FoundationTransportAllowsSchemeHost(
                     url.scheme.lowercaseString ?: @"", url.host.lowercaseString ?: @"");
               }
      additionalCleanupDomains:nil];
  NSError *error = nil;
  if (![FSLHost installWithConfiguration:config error:&error]) {
    @throw [NSException exceptionWithName:@"FoundationSessionLite"
                                   reason:error.localizedDescription ?: @"E_LITE_INSTALL_FAILED"
                                 userInfo:nil];
  }
}
@end
