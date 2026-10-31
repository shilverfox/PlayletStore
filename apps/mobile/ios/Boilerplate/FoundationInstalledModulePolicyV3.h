#pragma once
#import <Foundation/Foundation.h>
#import <FoundationNativeHttp/FoundationNetworkHostConfiguration.h>
NS_ASSUME_NONNULL_BEGIN
FOUNDATION_EXPORT void FoundationHostAuthorizeInstalledModuleV3(NSString *moduleId);
FOUNDATION_EXPORT id<FoundationNetworkControlAuthorizationPolicy>
FoundationHostControlAuthorizationPolicyV3(void);
/// Only the native reader supplies actual size/SHA while holding ModuleStorage's lease.
FOUNDATION_EXPORT NSDictionary *
FoundationHostAssertArtifactFileV3(NSString *namespacePath, NSString *moduleId,
                                   NSString *artifactId, NSString *relativePath,
                                   uint64_t actualSize, NSString *actualSha256);
NS_ASSUME_NONNULL_END
