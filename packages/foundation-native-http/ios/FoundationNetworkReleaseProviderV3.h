#pragma once
#import "FoundationNetworkSessionProviderV3.h"
NS_ASSUME_NONNULL_BEGIN
@protocol FoundationNetworkReleaseWorkV3 <NSObject>
@property(nonatomic, copy, readonly) NSString *sessionId;
- (void)recordDrainFailure:(NSException *)error;
- (void)checkpoint;
- (void)cancelWithKey:(id<NSCopying>)key work:(dispatch_block_t)cancel;
- (void)retainTransfer:(NSString *)handle revoke:(dispatch_block_t)revoke;
- (void)close;
@end
@interface FoundationNetworkReleaseDownloadV3 : NSObject
@property(nonatomic, strong) FoundationResourceIdentityV3 *identity;
@property(nonatomic, strong) FoundationResourceFenceV3 *fence;
@property(nonatomic, copy) NSString *sessionId;
@property(nonatomic, copy) NSString *url;
@property(nonatomic, copy) NSString *authorization;
@property(nonatomic) uint64_t size;
@property(nonatomic, copy) NSString *sha256;
@property(nonatomic, strong) id<FoundationNetworkReleaseWorkV3> work;
@end
@protocol FoundationNetworkReleaseProviderV3 <NSObject>
- (FoundationNetworkReleaseDownloadV3 *)prepareReleaseDownloadForCaller:(id)caller
                                                                  input:(NSDictionary *)input;
- (id<FoundationNetworkReleaseWorkV3>)
    acquireReleaseControlForCaller:(id)caller
                          identity:(FoundationResourceIdentityV3 *)identity
                             fence:(FoundationResourceFenceV3 *)fence
                         sessionId:(NSString *)sessionId;
- (void)checkReleaseRuntimeForCaller:(id)caller token:(NSString *)token;
@end
NS_ASSUME_NONNULL_END
