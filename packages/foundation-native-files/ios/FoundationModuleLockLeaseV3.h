#pragma once
#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN
/// Native-only lease borrowing. Work executes outside registry/Session locks;
/// checkpoint revokes on JS release, provider invalidation, inode replacement,
/// cross-thread use, or return. The actual OS lock remains pinned until return.
typedef id _Nullable (^FoundationModuleLockBorrowWorkV3)(dispatch_block_t assertHeld);
FOUNDATION_EXPORT
id _Nullable FoundationModuleLockWithLeaseV3(NSString *token,
                                             FoundationModuleLockBorrowWorkV3 work);
NS_ASSUME_NONNULL_END
