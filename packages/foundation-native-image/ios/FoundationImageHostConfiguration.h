#pragma once
#import <Foundation/Foundation.h>
@protocol FoundationResourceSessionAuthorityV3;
NS_ASSUME_NONNULL_BEGIN
// Provider must read and verify existing platform-owned installation material.
// It must never create a replacement secret or receive material from JavaScript.
@protocol FoundationImageVerifiedInstallationProvider <NSObject>
- (nullable NSData *)readExistingInstallationSecret;
@end
typedef NS_ENUM(NSUInteger, FoundationImageTransportPolicy) {
  FoundationImageTransportHTTPSOnly = 0,
  FoundationImageTransportInternalLoopback = 1,
};
@interface FoundationImageHostConfiguration : NSObject
@property(nonatomic, readonly) FoundationImageTransportPolicy transportPolicy;
@property(nonatomic, strong, readonly, nullable) id<FoundationResourceSessionAuthorityV3>
    sessionAuthorityV3;
@property(nonatomic, strong, readonly, nullable) id<FoundationImageVerifiedInstallationProvider>
    installationProvider;
- (instancetype)initWithTransportPolicy:(FoundationImageTransportPolicy)policy
                   installationProvider:
                       (nullable id<FoundationImageVerifiedInstallationProvider>)provider;
- (instancetype)initWithTransportPolicy:(FoundationImageTransportPolicy)policy
                   installationProvider:
                       (nullable id<FoundationImageVerifiedInstallationProvider>)provider
                     sessionAuthorityV3:(nullable id<FoundationResourceSessionAuthorityV3>)authority
    NS_DESIGNATED_INITIALIZER;
- (instancetype)init;
@end
// Native-only, once per process before any module/private state is acquired.
// Reconfiguration is rejected, including after default HTTPS/nil was acquired.
FOUNDATION_EXPORT BOOL
FoundationImageConfigureHost(FoundationImageHostConfiguration *configuration);
FOUNDATION_EXPORT FoundationImageHostConfiguration *FoundationImageAcquireHostConfiguration(void);
FOUNDATION_EXPORT NSData *_Nullable FoundationImageReadExistingInstallationSecret(void);
FOUNDATION_EXPORT BOOL FoundationImageAllowsSchemeHost(NSString *_Nullable scheme,
                                                       NSString *_Nullable host,
                                                       FoundationImageTransportPolicy policy);
NS_ASSUME_NONNULL_END
