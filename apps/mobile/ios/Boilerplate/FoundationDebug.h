#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTInvalidating.h>
@interface FoundationDebug : NSObject <RCTBridgeModule, RCTInvalidating>
@end

#import <FoundationNativeSession/FoundationSessionDebugDomainV3.h>
#import <FoundationNativeHttp/FoundationNetworkLifecycleOwnerV3.h>
FOUNDATION_EXPORT void FoundationDebugConfigureModuleFilesGuardV3(void);
FOUNDATION_EXPORT FoundationSessionDebugDomainV3 *
FoundationDebugCreateDomainOwnerV3(FoundationSessionResourceAuthorityV3 *authority,
                                   FoundationNetworkLifecycleOwnerV3 *networkOwner);
