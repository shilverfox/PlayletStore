#pragma once
#import <Foundation/Foundation.h>
#import <FoundationNativeSession/FoundationSessionAuthentication.h>
@interface FoundationSessionHostAdapter : NSObject
+ (void)configure;
/// Native-only entry before Boot/RN. nil chooses explicit anonymous-only mode;
/// a real provider must verify its business backend and cannot be replaced later.
+ (void)configureWithAuthenticationProvider:
    (nullable id<FoundationSessionAuthenticationProvider>)provider;
@end
