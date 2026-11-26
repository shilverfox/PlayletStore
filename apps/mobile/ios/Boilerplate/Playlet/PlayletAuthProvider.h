#pragma once

#import <Foundation/Foundation.h>
#import <FoundationNativeSession/FoundationSessionLiteTypes.h>

NS_ASSUME_NONNULL_BEGIN

/// Native Session Lite authentication provider for PlayletStore.
/// Communicates with the PlayletStore backend (`POST /api/v1/auth/login` and
/// `POST /api/v1/auth/refresh`) over NSURLSession without ever logging plaintext tokens.
@interface PlayletAuthProvider : NSObject <FSLAuthenticationProvider>

/// Base URL of the PlayletStore backend (defaults to http://127.0.0.1:18080).
@property(nonatomic, copy, readonly) NSURL *baseURL;

/// Initializes with the default local mock server URL (`http://127.0.0.1:18080`).
- (instancetype)init;

/// Initializes with a custom backend base URL and an internal ephemeral NSURLSession.
- (instancetype)initWithBaseURL:(NSURL *)baseURL;

/// Designated initializer allowing a custom NSURLSession (e.g., for testing).
- (instancetype)initWithBaseURL:(NSURL *)baseURL
                        session:(nullable NSURLSession *)session NS_DESIGNATED_INITIALIZER;

/// Declaratively registers a lazy PlayletAuthProvider factory and optional HTTPS
/// networkOrigin with FoundationSessionLiteHostRegistry before AppDelegate configures Session Lite.
+ (void)registerWithHostRegistryWithBaseURL:(nullable NSURL *)baseURL
                              networkOrigin:(nullable NSString *)networkOrigin;

@end

NS_ASSUME_NONNULL_END
