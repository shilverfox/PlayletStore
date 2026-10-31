#pragma once
#import "FoundationModuleLockLeaseV3.h"
NS_ASSUME_NONNULL_BEGIN
FOUNDATION_EXPORT void FoundationModuleLockRegisterV3(NSString *token, NSString *name,
                                                      NSString *path, int fd);
FOUNDATION_EXPORT void
FoundationModuleLockRevokeV3(NSString *token, void (^_Nullable completed)(NSException *_Nullable));

NS_ASSUME_NONNULL_END
