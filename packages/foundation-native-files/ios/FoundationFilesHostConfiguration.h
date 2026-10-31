#pragma once
#import <Foundation/Foundation.h>
#if __has_include(<FoundationNativeStorage/FoundationStorageLifecycleOwnerV3.h>)
#import <FoundationNativeStorage/FoundationStorageLifecycleOwnerV3.h>
#else
#import "FoundationStorageLifecycleOwnerV3.h"
#endif

NS_ASSUME_NONNULL_BEGIN
@interface FoundationFilesHostConfiguration : NSObject
@property(nonatomic, readonly) BOOL allowsDebugNamespaceCleanup;
@property(nonatomic, strong, readonly, nullable) FoundationStorageLifecycleOwnerV3 *storageV3;
- (instancetype)initWithAllowsDebugNamespaceCleanup:(BOOL)allowsDebugNamespaceCleanup;
- (instancetype)initWithAllowsDebugNamespaceCleanup:(BOOL)allowsDebugNamespaceCleanup
                                          storageV3:(nullable FoundationStorageLifecycleOwnerV3 *)
                                                        storageV3;
- (instancetype)init;
@end

// Native-only, configure once before any Files instance/acquisition. Default NO.
FOUNDATION_EXPORT BOOL
FoundationFilesConfigureHost(FoundationFilesHostConfiguration *configuration);
FOUNDATION_EXPORT FoundationFilesHostConfiguration *FoundationFilesAcquireHostConfiguration(void);
NS_ASSUME_NONNULL_END
