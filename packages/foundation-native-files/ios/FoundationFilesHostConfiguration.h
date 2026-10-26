#pragma once
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
@interface FoundationFilesHostConfiguration : NSObject
@property(nonatomic,readonly) BOOL allowsDebugNamespaceCleanup;
- (instancetype)initWithAllowsDebugNamespaceCleanup:(BOOL)allowsDebugNamespaceCleanup;
- (instancetype)init;
@end

// Native-only, configure once before any Files instance/acquisition. Default NO.
FOUNDATION_EXPORT BOOL FoundationFilesConfigureHost(FoundationFilesHostConfiguration *configuration);
FOUNDATION_EXPORT FoundationFilesHostConfiguration *FoundationFilesAcquireHostConfiguration(void);
NS_ASSUME_NONNULL_END
