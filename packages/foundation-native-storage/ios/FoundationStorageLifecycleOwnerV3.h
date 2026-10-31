#pragma once
#import <Foundation/Foundation.h>
#import "ResourceSessionAuthorityV3.h"
NS_ASSUME_NONNULL_BEGIN
/// Native-only managed Storage owner. All operations own the resource flock
/// before entering the injected synchronous NativeSession authority.
@interface FoundationStorageLifecycleOwnerV3 : NSObject <FoundationResourceDomainOwnerV3>
- (instancetype)initWithAuthority:(id<FoundationResourceSessionAuthorityV3>)authority
    NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
- (NSDictionary *)admitCurrentIdentity:(FoundationResourceIdentityV3 *)identity
                                 fence:(FoundationResourceFenceV3 *)fence;
- (NSDictionary *)admitCandidateReplyForIdentity:(FoundationResourceIdentityV3 *)identity
                                           fence:(FoundationResourceFenceV3 *)fence
                                          ticket:(NSString *)ticket;
- (NSDictionary *)openStorageLeaseForIdentity:(FoundationResourceIdentityV3 *)identity
                                        fence:(FoundationResourceFenceV3 *)fence
                                     moduleId:(NSString *)moduleId;
- (NSDictionary *)readStorageForIdentity:(FoundationResourceIdentityV3 *)identity
                                   fence:(FoundationResourceFenceV3 *)fence
                                 leaseId:(NSString *)lease;
- (NSDictionary *)writeStorageForIdentity:(FoundationResourceIdentityV3 *)identity
                                    fence:(FoundationResourceFenceV3 *)fence
                                  leaseId:(NSString *)lease
                              operationId:(NSString *)operation
                         expectedRevision:(uint64_t)revision
                                     data:(NSString *)data;
- (NSDictionary *)inspectStorageWriteForIdentity:(FoundationResourceIdentityV3 *)identity
                                           fence:(FoundationResourceFenceV3 *)fence
                                         leaseId:(NSString *)lease
                                     operationId:(NSString *)operation;
- (NSDictionary *)beginCleanupForIdentity:(FoundationResourceIdentityV3 *)identity
                                    fence:(FoundationResourceFenceV3 *)fence
                                   ticket:(NSString *)ticket;
- (NSDictionary *)completeCleanupForIdentity:(FoundationResourceIdentityV3 *)identity
                                       fence:(FoundationResourceFenceV3 *)fence
                                      ticket:(NSString *)ticket;
- (NSDictionary *)inspectRetiredWithFence:(FoundationResourceFenceV3 *)fence
                               generation:(uint64_t)generation;
- (NSDictionary *)compactWithFence:(FoundationResourceFenceV3 *)fence;
@end
NS_ASSUME_NONNULL_END
