#pragma once
#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN
/// Native-only lease borrowing. Work executes outside registry/Session locks;
/// checkpoint revokes on JS release, provider invalidation, inode replacement,
/// cross-thread use, or return. The actual OS lock remains pinned until return.
typedef id _Nullable (^FoundationModuleLockBorrowWorkV3)(dispatch_block_t assertHeld);
// clang-format off
FOUNDATION_EXPORT
id _Nullable FoundationModuleLockWithLeaseV3(NSString *token,
                                             FoundationModuleLockBorrowWorkV3 work);
FOUNDATION_EXPORT
id _Nullable FoundationModuleLockWithNamedLeaseV3(NSString *token, NSString *expectedName, FoundationModuleLockBorrowWorkV3 work);
// clang-format on
NS_ASSUME_NONNULL_END
