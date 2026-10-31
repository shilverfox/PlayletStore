#import "FoundationImageHostConfiguration.h"
@implementation FoundationImageHostConfiguration
- (instancetype)init {
  return [self initWithTransportPolicy:FoundationImageTransportHTTPSOnly installationProvider:nil];
}
- (instancetype)initWithTransportPolicy:(FoundationImageTransportPolicy)policy
                   installationProvider:(id<FoundationImageVerifiedInstallationProvider>)provider {
  return [self initWithTransportPolicy:policy installationProvider:provider sessionAuthorityV3:nil];
}
- (instancetype)initWithTransportPolicy:(FoundationImageTransportPolicy)policy
                   installationProvider:(id<FoundationImageVerifiedInstallationProvider>)provider
                     sessionAuthorityV3:(id<FoundationResourceSessionAuthorityV3>)authority {
  if (policy != FoundationImageTransportHTTPSOnly &&
      policy != FoundationImageTransportInternalLoopback)
    @throw [NSException exceptionWithName:NSInvalidArgumentException
                                   reason:@"Invalid image transport policy"
                                 userInfo:nil];
  if (provider && ![provider respondsToSelector:@selector(readExistingInstallationSecret)])
    @throw [NSException exceptionWithName:NSInvalidArgumentException
                                   reason:@"Invalid image installation provider"
                                 userInfo:nil];
  if ((self = [super init])) {
    _transportPolicy = policy;
    _installationProvider = provider;
    _sessionAuthorityV3 = authority;
  }
  return self;
}
@end
static FoundationImageHostConfiguration *FoundationImageConfiguration;
BOOL FoundationImageConfigureHost(FoundationImageHostConfiguration *configuration) {
  if (![configuration isMemberOfClass:FoundationImageHostConfiguration.class])
    return NO;
  @synchronized(FoundationImageHostConfiguration.class) {
    if (FoundationImageConfiguration)
      return NO;
    FoundationImageConfiguration = configuration;
    return YES;
  }
}
FoundationImageHostConfiguration *FoundationImageAcquireHostConfiguration(void) {
  @synchronized(FoundationImageHostConfiguration.class) {
    if (!FoundationImageConfiguration)
      FoundationImageConfiguration = [FoundationImageHostConfiguration new];
    return FoundationImageConfiguration;
  }
}
NSData *FoundationImageReadExistingInstallationSecret(void) {
  id<FoundationImageVerifiedInstallationProvider> provider =
      FoundationImageAcquireHostConfiguration().installationProvider;
  if (!provider)
    return nil;
  @try {
    NSData *material = [provider readExistingInstallationSecret];
    return [material isKindOfClass:NSData.class] && material.length == 32 ? [material copy] : nil;
  } @catch (NSException *exception) {
    return nil;
  }
}
BOOL FoundationImageAllowsSchemeHost(NSString *scheme, NSString *host,
                                     FoundationImageTransportPolicy policy) {
  if ([scheme isEqualToString:@"https"])
    return YES;
  return policy == FoundationImageTransportInternalLoopback && [scheme isEqualToString:@"http"] &&
         ([host isEqualToString:@"localhost"] || [host isEqualToString:@"127.0.0.1"]);
}
