#pragma once
#import "FoundationSessionReleaseV3.h"
#import <FoundationNativeStorage/FoundationResourceJsonV3.h>
#import <FoundationNativeHttp/FoundationNetworkReleaseProviderV3.h>
NS_ASSUME_NONNULL_BEGIN
FOUNDATION_EXPORT void FSR3Require(BOOL ok, NSString *code);
@interface FoundationReleaseCurrentV3 : NSObject
@property FoundationResourceIdentityV3 *identity;
@property FoundationResourceFenceV3 *fence;
+ (instancetype)parse:(NSDictionary *)input;
@end
@interface FoundationReleaseWorkV3 : NSObject <FoundationNetworkReleaseWorkV3>
@property(nonatomic, copy, readonly) NSString *sessionId;
- (void)checkpoint;
- (void)cancelWithKey:(id<NSCopying>)key work:(dispatch_block_t)cancel;
- (nullable id)withLivePublication:(id _Nullable (^)(void))commit;
- (void)consumeExecutionLaunch:(NSString *)launch
                        module:(NSString *)module
                      artifact:(NSString *)artifact
                          path:(NSString *)path
                 inventorySize:(NSUInteger)size;
- (void)close;
@end
@interface FoundationReleaseRuntimeV3 : NSObject
- (instancetype)initWithCaller:(id)caller
                   checkCaller:(void (^)(FoundationResourceFenceV3 *))checkCaller;
- (NSDictionary *)open:(NSDictionary *)input;
- (void)close:(NSDictionary *)input completion:(void (^)(NSException *_Nullable error))completion;
- (FoundationReleaseWorkV3 *)enter:(NSString *)token current:(FoundationReleaseCurrentV3 *)current;
- (NSString *)tokenForSession:(NSString *)session current:(FoundationReleaseCurrentV3 *)current;
- (void)checkToken:(NSString *)token;
- (void)invalidate;
@end
@interface FoundationReleaseRuntimeV3 (Files)
- (NSDictionary *)file:(NSDictionary *)input;
- (NSDictionary *)receive:(NSDictionary *)input;
@end
@interface FoundationReleaseRuntimeV3 (Script)
- (BOOL)evaluate:(NSDictionary *)input;
@end
FOUNDATION_EXPORT FoundationInstalledModulePolicyV3 *FoundationSessionReleaseRequiredPolicyV3(void);
FOUNDATION_EXPORT FoundationReleaseRuntimeV3 *FoundationReleaseRuntimeForCallerV3(id caller);
NS_ASSUME_NONNULL_END
