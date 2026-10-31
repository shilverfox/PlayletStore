#pragma once
#import <Foundation/Foundation.h>
#import <FoundationNativeHttp/FoundationNetworkHostConfiguration.h>
NS_ASSUME_NONNULL_BEGIN
/// Native immutable build configuration only. Reads trusted resources from the
/// signed application bundle and exact ModuleStorage signed-artifact envelopes.
@interface FoundationInstalledModulePolicyV3
    : NSObject <FoundationNetworkControlAuthorizationPolicy>
+ (instancetype)policyWithInternalHost:(BOOL)internalHost production:(BOOL)production;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
- (NSDictionary *)releaseConfigurationForEnvironment:(NSString *)environment;
- (NSDictionary *)authorizeReleaseDownload:(NSDictionary *)signedArtifact
                                  filePath:(NSString *)filePath
                                       url:(NSURL *)url
                               environment:(NSString *)environment;
- (NSDictionary *)verifySignedArtifact:(NSDictionary *)signedArtifact;
- (void)authorizeInstalledModule:(NSString *)moduleId;
/// Only a native ModuleStorage reader supplies measured file size/SHA.
- (NSDictionary *)assertArtifactFileInNamespace:(NSString *)namespacePath
                                       moduleId:(NSString *)moduleId
                                     artifactId:(NSString *)artifactId
                                   relativePath:(NSString *)relativePath
                                     actualSize:(uint64_t)actualSize
                                   actualSha256:(NSString *)actualSha256;
@end
NS_ASSUME_NONNULL_END
