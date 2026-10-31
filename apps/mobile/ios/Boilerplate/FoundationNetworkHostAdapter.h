#pragma once
#import <Foundation/Foundation.h>
#import <FoundationNativeHttp/FoundationNetworkLifecycleOwnerV3.h>
@interface FoundationNetworkHostAdapter : NSObject
+ (void)configure;
+ (FoundationNetworkLifecycleOwnerV3 *)
    configureWithAuthority:(id<FoundationNetworkSessionProviderV3>)authority
             controlPolicy:(id<FoundationNetworkControlAuthorizationPolicy>)policy;
@end
