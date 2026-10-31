#import "FoundationSessionHostAdapter.h"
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
@end
