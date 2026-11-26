#pragma once

#import <Foundation/Foundation.h>
#import <FoundationNativeSession/FoundationSessionLiteTypes.h>

NS_ASSUME_NONNULL_BEGIN

/// Lazy factory block returning a native Session Lite authentication provider.
typedef id<FSLAuthenticationProvider> _Nullable (^FSLAuthenticationProviderFactory)(void);

/// Declarative native registry for Protocol 4 Session Lite host wiring.
/// Business modules (e.g. PlayletAuthProvider) register their authentication provider
/// or lazy factory and optional HTTPS network origin before AppDelegate configures
/// FoundationSessionHostAdapter, avoiding hardcoded provider references in AppDelegate.swift.
@interface FoundationSessionLiteHostRegistry : NSObject

/// Registers a concrete authentication provider instance and optional network origin.
/// Replaces any previous registration until resetForTesting is called.
+ (void)registerAuthenticationProvider:(nullable id<FSLAuthenticationProvider>)provider
                         networkOrigin:(nullable NSString *)networkOrigin;

/// Registers a lazy authentication provider factory and optional network origin.
/// The factory is invoked once when resolveAuthenticationProvider is called.
+ (void)registerAuthenticationProviderFactory:(nullable FSLAuthenticationProviderFactory)factory
                                networkOrigin:(nullable NSString *)networkOrigin;

/// Resolves the registered authentication provider (invoking and caching the factory if needed).
/// Returns nil if no provider was registered (anonymous-only mode).
+ (nullable id<FSLAuthenticationProvider>)resolveAuthenticationProvider;

/// Returns the registered network origin, or nil if none was registered.
+ (nullable NSString *)registeredNetworkOrigin;

/// Returns YES if a provider, factory, or networkOrigin has been registered.
+ (BOOL)hasRegistration;

/// Clears all registered provider/factory/origin state. Intended for unit tests only.
+ (void)resetForTesting;

@end

NS_ASSUME_NONNULL_END
