#pragma once
#import <Foundation/Foundation.h>
#import <FoundationNativeStorage/ResourceSessionAuthorityV3.h>
NS_ASSUME_NONNULL_BEGIN
@protocol FoundationNetworkSessionProviderV3 <FoundationResourceSessionAuthorityV3>
/// Synchronous native-only authorization; never wait for network IO in work.
- (nullable id)withCurrentNetworkIdentity:(FoundationResourceIdentityV3 *)identity
                                    fence:(FoundationResourceFenceV3 *)fence
                                 moduleId:(NSString *)moduleId
                           authentication:(NSString *)authentication
                                     work:(id _Nullable (^)(FoundationResourceSessionScopeV3 *scope,
                                                            NSString *_Nullable authorization))work;
/// Authenticated full head read. Does not authorize a producer or mint an empty head.
- (nullable NSString *)inspectNetworkHeadForInstallation:(NSString *)installation;
@end
NS_ASSUME_NONNULL_END
