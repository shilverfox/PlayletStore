#pragma once
#import "FoundationSessionResourceAuthorityV3.h"
NS_ASSUME_NONNULL_BEGIN
/// Native object only. One admission, one actual start and one result publication.
/// No React method exports a constructor, boolean proof or serialized ordinal.
@interface FoundationSessionDebugTaskV3 : NSObject
@property(nonatomic, readonly) FoundationResourceIdentityV3 *identity;
@property(nonatomic, readonly) FoundationResourceFenceV3 *fence;
@property(nonatomic, copy, readonly) NSString *moduleId;
@property(nonatomic, copy, readonly) NSString *sessionId;
- (void)start:(dispatch_block_t)enqueue;
- (void)publish:(dispatch_block_t)deliver;
/// Runs outside Session and returns only after actual native cancel/drain.
- (void)cancel;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end
NS_ASSUME_NONNULL_END
