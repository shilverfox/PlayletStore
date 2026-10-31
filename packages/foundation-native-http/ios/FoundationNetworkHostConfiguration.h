#pragma once
#import <Foundation/Foundation.h>

@protocol FoundationNetworkSessionProviderV3;

NS_ASSUME_NONNULL_BEGIN
typedef NS_ENUM(NSInteger, FoundationNetworkTransportPolicy) {
  FoundationNetworkTransportHTTPSOnly = 0,
  FoundationNetworkTransportInternalLoopback = 1,
};

// Native-only trust boundary. Implementations execute work synchronously, once,
// under their original Session authorization/retirement transaction. Block types
// deliberately permit heap retention so runtime misuse guards can safely refuse
// a broken provider's late callback. They must not
// dispatch work elsewhere, retain work, or wait for network IO while holding locks.
@protocol FoundationNetworkSessionFenceProvider <NSObject>
- (id)withNetworkFence:(NSDictionary *)identity
                 fence:(NSDictionary *)fence
        authentication:(NSString *)authentication
                  work:(id (^)(NSString *_Nullable authorization))work;
- (id)retireNetworkIdentity:(NSDictionary *)identity work:(id (^)(void))work;
@end

/// Native compiled allowlist for a separate provisioning/control audience.
/// This never authorizes or returns the native Session credential.
@protocol FoundationNetworkControlAuthorizationPolicy <NSObject>
- (BOOL)allowsModuleId:(NSString *)moduleId url:(NSURL *)url;
@optional
- (BOOL)allowsModuleId:(NSString *)moduleId url:(NSURL *)url method:(NSString *)method;
- (BOOL)allowsModuleId:(NSString *)moduleId
                   url:(NSURL *)url
                method:(NSString *)method
                  body:(nullable NSString *)body;
@end

@interface FoundationNetworkHostConfiguration : NSObject
@property(nonatomic, strong, readonly, nullable) id<FoundationNetworkControlAuthorizationPolicy>
    controlAuthorizationPolicy;
@property(nonatomic, readonly) FoundationNetworkTransportPolicy transportPolicy;
@property(nonatomic, strong, readonly, nullable) id<FoundationNetworkSessionProviderV3>
    sessionProviderV3;
@property(nonatomic, strong, readonly, nullable) id<FoundationNetworkSessionFenceProvider>
    sessionFenceProvider;
- (instancetype)initWithTransportPolicy:(FoundationNetworkTransportPolicy)policy
                   sessionFenceProvider:
                       (nullable id<FoundationNetworkSessionFenceProvider>)provider;
- (instancetype)initWithTransportPolicy:(FoundationNetworkTransportPolicy)policy
                   sessionFenceProvider:(nullable id<FoundationNetworkSessionFenceProvider>)provider
                      sessionProviderV3:(nullable id<FoundationNetworkSessionProviderV3>)providerV3;
- (instancetype)initWithTransportPolicy:(FoundationNetworkTransportPolicy)policy
                   sessionFenceProvider:(nullable id<FoundationNetworkSessionFenceProvider>)provider
                      sessionProviderV3:(nullable id<FoundationNetworkSessionProviderV3>)providerV3
             controlAuthorizationPolicy:
                 (nullable id<FoundationNetworkControlAuthorizationPolicy>)controlPolicy;
- (instancetype)init;
@end

// Configuration is native-only, accepted once before first acquire, then frozen.
FOUNDATION_EXPORT BOOL
FoundationNetworkConfigureHost(FoundationNetworkHostConfiguration *configuration);
FOUNDATION_EXPORT FoundationNetworkHostConfiguration *
FoundationNetworkAcquireHostConfiguration(void);
FOUNDATION_EXPORT BOOL FoundationNetworkAllowsSchemeHost(NSString *_Nullable scheme,
                                                         NSString *_Nullable host,
                                                         FoundationNetworkTransportPolicy policy);
FOUNDATION_EXPORT void FoundationNetworkValidateLegacyInput(id input);
FOUNDATION_EXPORT id FoundationNetworkWithSessionFence(
    FoundationNetworkHostConfiguration *configuration, NSDictionary *identity, NSDictionary *fence,
    NSString *authentication, id (^work)(NSString *_Nullable authorization));
FOUNDATION_EXPORT id FoundationNetworkRetireSessionIdentity(
    FoundationNetworkHostConfiguration *configuration, NSDictionary *identity, id (^work)(void));
NS_ASSUME_NONNULL_END
