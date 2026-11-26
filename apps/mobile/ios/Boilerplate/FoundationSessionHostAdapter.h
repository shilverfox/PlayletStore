#pragma once
#import <Foundation/Foundation.h>
#import <FoundationNativeSession/FoundationSessionAuthentication.h>
#import <FoundationNativeSession/FoundationSessionLiteHost.h>
@interface FoundationSessionHostAdapter : NSObject
+ (void)configure;
/// Native-only entry before Boot/RN. nil chooses explicit anonymous-only mode;
/// a real provider must verify its business backend and cannot be replaced later.
+ (void)configureWithAuthenticationProvider:
    (nullable id<FoundationSessionAuthenticationProvider>)provider;
/// Native-only Protocol 4 Session Lite host installation before Boot/RN.
/// nil provider chooses explicit anonymous-only mode; business hosts supply their real backend provider.
+ (void)configureLiteWithAuthenticationProvider:
            (nullable id<FSLAuthenticationProvider>)provider
                                  networkOrigin:(nullable NSString *)networkOrigin;
/// Installs Protocol 4 Session Lite using whatever provider and networkOrigin were
/// declaratively registered in FoundationSessionLiteHostRegistry (or anonymous-only if none).
+ (void)configureLiteFromRegistry;
@end
