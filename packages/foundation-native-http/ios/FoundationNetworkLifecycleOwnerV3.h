#pragma once
#import "FoundationNetworkHostConfiguration.h"
#import "FoundationNetworkSessionProviderV3.h"
NS_ASSUME_NONNULL_BEGIN
FOUNDATION_EXPORT dispatch_block_t
FoundationNetworkCaptureDebugOwnersNative(NSArray<NSDictionary *> *owners);
@interface FoundationNetworkTransferV3 : NSObject
@property(nonatomic, copy, readonly) NSString *handle;
@property(nonatomic, readonly) uint64_t size;
@property(nonatomic, copy, readonly) NSString *sha256;
@end
@interface FoundationNetworkTransferInfoV3 : NSObject
/// Same-thread captured borrow liveness; no resource/Session lock is acquired.
- (void)checkpoint;
- (nullable id)withLivePublication:(id _Nullable (^)(void))work;
@property(nonatomic, readonly) uint64_t size;
@property(nonatomic, copy, readonly) NSString *sha256;
@end
/// Native trusted sources validate their actual owner before invoking work.
/// This API never accepts or exports a JS filesystem path.
@protocol FoundationNetworkTransferSourceV3 <NSObject>
@property(nonatomic, strong, readonly) FoundationResourceIdentityV3 *identity;
@property(nonatomic, copy, readonly) NSString *moduleId;
@property(nonatomic, readonly) uint64_t size;
@property(nonatomic, copy, readonly) NSString *sha256;
- (nullable id)withVerifiedInput:(id _Nullable (^)(NSInputStream *input))work;
@end
@interface FoundationNetworkLifecycleOwnerV3 : NSObject <FoundationResourceDomainOwnerV3>
+ (instancetype)ownerWithConfiguration:(FoundationNetworkHostConfiguration *)configuration;
/// Returned idempotent closure releases the real OS flight; invoke after physical work finishes.
- (dispatch_block_t)beginNativeWorkForIdentity:(FoundationResourceIdentityV3 *)identity
                                         fence:(FoundationResourceFenceV3 *)fence
                                      moduleId:(NSString *)module;
- (FoundationNetworkTransferV3 *)importTransferForIdentity:(FoundationResourceIdentityV3 *)identity
                                                     fence:(FoundationResourceFenceV3 *)fence
                                                  moduleId:(NSString *)module
                                                    source:(id<FoundationNetworkTransferSourceV3>)
                                                               source;
/// Real input FD and OS flight stay pinned until this block returns. The block
/// runs outside Session and resource locks. Retirement revokes subsequent reads.
- (nullable id)withTransferReadForIdentity:(FoundationResourceIdentityV3 *)identity
                                     fence:(FoundationResourceFenceV3 *)fence
                                  moduleId:(NSString *)module
                                    handle:(NSString *)handle
                                      work:(id _Nullable (^)(NSInputStream *input,
                                                             FoundationNetworkTransferInfoV3 *info))
                                               work;
@end
NS_ASSUME_NONNULL_END
