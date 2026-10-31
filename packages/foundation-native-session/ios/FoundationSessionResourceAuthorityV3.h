#pragma once
#if __has_include(<FoundationNativeStorage/ResourceSessionAuthorityV3.h>)
#import <FoundationNativeStorage/ResourceSessionAuthorityV3.h>
#else
#import "ResourceSessionAuthorityV3.h"
#endif
#if __has_include(<FoundationNativeHttp/FoundationNetworkSessionProviderV3.h>)
#import <FoundationNativeHttp/FoundationNetworkSessionProviderV3.h>
#import <FoundationNativeHttp/FoundationNetworkReleaseProviderV3.h>
#else
#import "FoundationNetworkSessionProviderV3.h"
#endif
NS_ASSUME_NONNULL_BEGIN
/// Real native Session authority. Resource owners acquire their own lock first;
/// callbacks execute synchronously inside actual Boot -> Session authority.
@interface FoundationSessionResourceAuthorityV3
    : NSObject <FoundationResourceSessionAuthorityV3, FoundationNetworkSessionProviderV3,
                FoundationNetworkReleaseProviderV3>
- (nullable id)withCurrentReleaseIdentity:(FoundationResourceIdentityV3 *)identity
                                    fence:(FoundationResourceFenceV3 *)fence
                                   launch:(NSDictionary *)launch
                                     work:(FoundationResourceWorkV3)work;
- (nullable id)withDebugCleanupIdentity:(FoundationResourceIdentityV3 *)identity
                                   work:(FoundationResourceWorkV3)work;
/// Checks a unique current live Debug owner and its native realm before enqueue.
/// Does not grant root execution; that requires the loader's one-time consume.
- (nullable id)withCurrentDebugHostModule:(NSString *)moduleId work:(FoundationResourceWorkV3)work;
- (nullable id)withCurrentDebugOwnerModule:(NSString *)moduleId
                                 sessionId:(NSString *)sessionId
                                      work:(FoundationResourceWorkV3)work;
- (nullable NSString *)inspectDebugHeadForInstallation:(NSString *)installation;
- (nullable NSString *)inspectNetworkHeadForInstallation:(NSString *)installation;
/// Synchronous native HTTP only: actual module admission and legacy-negative
/// check precede using the same source's authorization value. Never wait on IO.
- (nullable id)withCurrentNetworkIdentity:(FoundationResourceIdentityV3 *)identity
                                    fence:(FoundationResourceFenceV3 *)fence
                                 moduleId:(NSString *)moduleId
                           authentication:(NSString *)authentication
                                     work:(id _Nullable (^)(FoundationResourceSessionScopeV3 *scope,
                                                            NSString *_Nullable authorization))work;
@end
NS_ASSUME_NONNULL_END
