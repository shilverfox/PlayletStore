#import "FoundationNetworkHostConfiguration.h"
#import "FoundationNetworkFenceGuard.h"

@implementation FoundationNetworkHostConfiguration
- (instancetype)init {
  return [self initWithTransportPolicy:FoundationNetworkTransportHTTPSOnly
                  sessionFenceProvider:nil];
}
- (instancetype)initWithTransportPolicy:(FoundationNetworkTransportPolicy)policy
                   sessionFenceProvider:(id<FoundationNetworkSessionFenceProvider>)provider {
  return [self initWithTransportPolicy:policy sessionFenceProvider:provider sessionProviderV3:nil];
}
- (instancetype)initWithTransportPolicy:(FoundationNetworkTransportPolicy)policy
                   sessionFenceProvider:(id<FoundationNetworkSessionFenceProvider>)provider
                      sessionProviderV3:(id<FoundationNetworkSessionProviderV3>)providerV3 {
  return [self initWithTransportPolicy:policy
                  sessionFenceProvider:provider
                     sessionProviderV3:providerV3
            controlAuthorizationPolicy:nil];
}
- (instancetype)initWithTransportPolicy:(FoundationNetworkTransportPolicy)policy
                   sessionFenceProvider:(id<FoundationNetworkSessionFenceProvider>)provider
                      sessionProviderV3:(id<FoundationNetworkSessionProviderV3>)providerV3
             controlAuthorizationPolicy:
                 (id<FoundationNetworkControlAuthorizationPolicy>)controlPolicy {

  if (policy != FoundationNetworkTransportHTTPSOnly &&
      policy != FoundationNetworkTransportInternalLoopback)
    @throw [NSException exceptionWithName:NSInvalidArgumentException
                                   reason:@"Invalid HTTP transport policy"
                                 userInfo:nil];
  if (provider &&
      (![provider respondsToSelector:@selector(withNetworkFence:fence:authentication:work:)] ||
       ![provider respondsToSelector:@selector(retireNetworkIdentity:work:)]))
    @throw [NSException exceptionWithName:NSInvalidArgumentException
                                   reason:@"Invalid HTTP Session provider"
                                 userInfo:nil];
  if (controlPolicy && ![controlPolicy respondsToSelector:@selector(allowsModuleId:url:)])
    @throw [NSException exceptionWithName:NSInvalidArgumentException
                                   reason:@"Invalid control authorization policy"
                                 userInfo:nil];
  if ((self = [super init])) {
    _controlAuthorizationPolicy = controlPolicy;
    _transportPolicy = policy;
    _sessionFenceProvider = provider;
    _sessionProviderV3 = providerV3;
  }
  return self;
}
@end

static FoundationNetworkHostConfiguration *FoundationNetworkConfiguration;
BOOL FoundationNetworkConfigureHost(FoundationNetworkHostConfiguration *configuration) {
  if (![configuration isMemberOfClass:FoundationNetworkHostConfiguration.class])
    return NO;
  @synchronized(FoundationNetworkHostConfiguration.class) {
    if (FoundationNetworkConfiguration)
      return NO;
    FoundationNetworkConfiguration = configuration;
    return YES;
  }
}
FoundationNetworkHostConfiguration *FoundationNetworkAcquireHostConfiguration(void) {
  @synchronized(FoundationNetworkHostConfiguration.class) {
    if (!FoundationNetworkConfiguration)
      FoundationNetworkConfiguration = [FoundationNetworkHostConfiguration new];
    return FoundationNetworkConfiguration;
  }
}
BOOL FoundationNetworkAllowsSchemeHost(NSString *scheme, NSString *host,
                                       FoundationNetworkTransportPolicy policy) {
  if ([scheme isEqualToString:@"https"])
    return YES;
  return policy == FoundationNetworkTransportInternalLoopback && [scheme isEqualToString:@"http"] &&
         ([host isEqualToString:@"localhost"] || [host isEqualToString:@"127.0.0.1"]);
}
void FoundationNetworkValidateLegacyInput(id input) {
  FNCheck([input isKindOfClass:NSDictionary.class], @"E_INVALID_REQUEST");
  for (NSString *key in @[ @"nativeSession", @"identity", @"fence", @"authentication" ])
    FNCheck(![input objectForKey:key], @"E_INVALID_REQUEST");
}
// This enforces callback scope/thread/count, not the provider's real Session lock.
// Keep a scope-bounded copy of work in state and clear it before returning: even
// a broken provider retaining the callback cannot later dispatch with that work.
@interface FoundationNetworkSynchronousCallback : NSObject
@property(nonatomic, strong) NSThread *thread;
@property(nonatomic, copy) id (^work)(NSString *authorization);
@property(nonatomic, strong) id result;
@property(nonatomic) BOOL open, called, completed, violation;
@end
@implementation FoundationNetworkSynchronousCallback
@end
static id
FoundationNetworkRunSynchronousProvider(id (^invoke)(id (^callback)(NSString *authorization)),
                                        id (^work)(NSString *authorization)) {
  FoundationNetworkSynchronousCallback *scope = [FoundationNetworkSynchronousCallback new];
  scope.thread = NSThread.currentThread;
  scope.open = YES;
  scope.work = work;
  @try {
    id (^callback)(NSString *) = [^id(NSString *authorization) {
      @synchronized(scope) {
        if (!scope.open || scope.called || scope.thread != NSThread.currentThread) {
          scope.violation = YES;
          return NSNull.null;
        }
        scope.called = YES;
        scope.result = scope.work(authorization);
        scope.completed = YES;
        return scope.result;
      }
    } copy];
    invoke(callback);
    @synchronized(scope) {
      FNCheck(scope.called && scope.completed && !scope.violation, @"E_SESSION_UNAVAILABLE");
      scope.open = NO;
      scope.work = nil;
      return scope.result;
    }
  } @finally {
    @synchronized(scope) {
      scope.open = NO;
      scope.work = nil;
    }
  }
}
id FoundationNetworkWithSessionFence(FoundationNetworkHostConfiguration *configuration,
                                     NSDictionary *identity, NSDictionary *fence,
                                     NSString *authentication,
                                     id (^work)(NSString *authorization)) {
  id<FoundationNetworkSessionFenceProvider> provider = configuration.sessionFenceProvider;
  FNCheck(provider != nil, @"E_SESSION_UNAVAILABLE");
  return FoundationNetworkRunSynchronousProvider(
      ^id(id (^callback)(NSString *authorization)) {
        return [provider withNetworkFence:identity
                                    fence:fence
                           authentication:authentication
                                     work:callback];
      },
      work);
}
id FoundationNetworkRetireSessionIdentity(FoundationNetworkHostConfiguration *configuration,
                                          NSDictionary *identity, id (^work)(void)) {
  id<FoundationNetworkSessionFenceProvider> provider = configuration.sessionFenceProvider;
  FNCheck(provider != nil, @"E_SESSION_UNAVAILABLE");
  return FoundationNetworkRunSynchronousProvider(
      ^id(id (^callback)(NSString *authorization)) {
        return [provider retireNetworkIdentity:identity
                                          work:^id {
                                            return callback(nil);
                                          }];
      },
      ^id(NSString *authorization) {
        return work();
      });
}
