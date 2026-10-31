#pragma once
#import "FoundationNetworkLifecycleOwnerV3.h"
#import <FoundationNativeStorage/FoundationResourceJsonV3.h>
#import <CommonCrypto/CommonDigest.h>
NS_ASSUME_NONNULL_BEGIN
FOUNDATION_EXPORT void FNN3Require(BOOL ok, NSString *code);
FOUNDATION_EXPORT NSString *FNN3Error(NSException *exception);
FOUNDATION_EXPORT void FNN3Sync(NSString *path);
FOUNDATION_EXPORT BOOL FNN3Matches(id value, NSString *pattern);
@interface FNN3Flight : NSObject
- (void)close;
@end
@interface FNN3Job : NSObject
@property FoundationResourceIdentityV3 *identity;
@property FoundationResourceFenceV3 *fence;
@property NSString *module;
@property NSString *session;
@property NSString *identifier;
@property NSString *directory;
@property NSString *destination;
@property NSString *partial;
@property FNN3Flight *flight;
@property BOOL published;
@end
@protocol FoundationNetworkRuntimeV3 <NSObject>
- (void)enterManagedNetworkV3;
- (void)retireNetworkIdentityV3:(FoundationResourceIdentityV3 *)identity;
@end
@interface FNN3TransferRetirement : NSObject
@property(nonatomic, copy) dispatch_block_t revoke;
- (void)whenSettled:(void (^)(NSException *_Nullable error))completed;
@end
@interface FoundationNetworkLifecycleOwnerV3 (Transport)
- (void)registerRuntime:(id<FoundationNetworkRuntimeV3>)runtime;
- (BOOL)managed;
- (FNN3Flight *)legacyFlight;
- (nullable id)legacyTransaction:(id _Nullable (^)(void))work;
- (nullable id)withNetworkIdentity:(FoundationResourceIdentityV3 *)identity
                             fence:(FoundationResourceFenceV3 *)fence
                          moduleId:(NSString *)module
                    authentication:(NSString *)authentication
                              work:(id _Nullable (^)(NSString *_Nullable))work;
- (FNN3Flight *)beginWorkForIdentity:(FoundationResourceIdentityV3 *)identity
                               fence:(FoundationResourceFenceV3 *)fence
                              module:(NSString *)module;
- (FNN3Job *)newTransferForIdentity:(FoundationResourceIdentityV3 *)identity
                              fence:(FoundationResourceFenceV3 *)fence
                             module:(NSString *)module
                            session:(NSString *)session
                       expectedSize:(uint64_t)size
                             upload:(BOOL)upload;
- (FoundationNetworkTransferV3 *)publishTransfer:(FNN3Job *)job
                                            size:(uint64_t)size
                                          sha256:(NSString *)hash;
- (void)discardTransfer:(FNN3Job *)job;
- (FNN3TransferRetirement *)captureTransferRetirementForIdentity:
                                (FoundationResourceIdentityV3 *)identity
                                                           fence:(FoundationResourceFenceV3 *)fence
                                                          module:(NSString *)module
                                                          handle:(NSString *)handle;
- (void)releaseTransferForIdentity:(FoundationResourceIdentityV3 *)identity
                             fence:(FoundationResourceFenceV3 *)fence
                            module:(NSString *)module
                            handle:(NSString *)handle;
- (NSDictionary *)lifecycle:(NSString *)operation input:(NSDictionary *)input;
@end
NS_ASSUME_NONNULL_END
