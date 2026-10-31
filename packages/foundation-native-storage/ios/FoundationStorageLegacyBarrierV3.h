#pragma once
#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN
/// Generic legacy IO and its protected-path check share the real Storage flock.
FOUNDATION_EXPORT void FoundationStorageWithLegacyTransactionV3(dispatch_block_t work);
FOUNDATION_EXPORT void FoundationStorageLegacyCheckAccessV3(NSString *path);
NS_ASSUME_NONNULL_END
