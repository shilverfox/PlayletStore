#import "FoundationNetworkHostAdapter.h"
#import "FoundationNetworkFenceGuard.h"
#import <FoundationNativeHttp/FoundationNetworkHostConfiguration.h>

@interface FoundationExistingNetworkSessionFence : NSObject <FoundationNetworkSessionFenceProvider>
@end
@implementation FoundationExistingNetworkSessionFence
- (id)withNetworkFence:(NSDictionary *)identity
                 fence:(NSDictionary *)fence
        authentication:(NSString *)authentication
                  work:(id (^)(NSString *authorization))work {
  return FoundationSessionWithNetworkFence(identity, fence, authentication, work);
}
- (id)retireNetworkIdentity:(NSDictionary *)identity work:(id (^)(void))work {
  return FoundationSessionRetireNetworkIdentity(identity, work);
}
@end

static BOOL FoundationNetworkHostConfigured;
static id<FoundationNetworkSessionProviderV3> FoundationNetworkActualAuthority;
static FoundationNetworkLifecycleOwnerV3 *FoundationNetworkActualOwner;
@implementation FoundationNetworkHostAdapter
+ (void)configure {
  [self configureWithAuthority:nil controlPolicy:nil];
}
+ (FoundationNetworkLifecycleOwnerV3 *)
    configureWithAuthority:(id<FoundationNetworkSessionProviderV3>)authority
             controlPolicy:(id<FoundationNetworkControlAuthorizationPolicy>)controlPolicy {
  @synchronized(self) {
    if (FoundationNetworkHostConfigured) {
      if (authority && authority != FoundationNetworkActualAuthority)
        @throw [NSException exceptionWithName:@"FoundationNetworkConfiguration"
                                       reason:@"E_NETWORK_HOST_ALREADY_CONFIGURED"
                                     userInfo:nil];
      return FoundationNetworkActualOwner;
    }

#if defined(FOUNDATION_PRODUCTION)
    FoundationNetworkTransportPolicy policy = FoundationNetworkTransportHTTPSOnly;
#else
    BOOL internalHost =
        [NSBundle.mainBundle.infoDictionary[@"FoundationInternalHost"] isEqual:@"YES"];
    FoundationNetworkTransportPolicy policy = internalHost
                                                  ? FoundationNetworkTransportInternalLoopback
                                                  : FoundationNetworkTransportHTTPSOnly;
#endif
    FoundationNetworkHostConfiguration *configuration = [[FoundationNetworkHostConfiguration alloc]
           initWithTransportPolicy:policy
              sessionFenceProvider:[FoundationExistingNetworkSessionFence new]
                 sessionProviderV3:authority
        controlAuthorizationPolicy:controlPolicy];
    if (!FoundationNetworkConfigureHost(configuration))
      @throw [NSException exceptionWithName:@"FoundationNetworkConfiguration"
                                     reason:@"HTTP native configuration already acquired"
                                   userInfo:nil];
    FoundationNetworkActualAuthority = authority;
    FoundationNetworkActualOwner =
        [FoundationNetworkLifecycleOwnerV3 ownerWithConfiguration:configuration];
    FoundationNetworkHostConfigured = YES;
    return FoundationNetworkActualOwner;
  }
}
@end
