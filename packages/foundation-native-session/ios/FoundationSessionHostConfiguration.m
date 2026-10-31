#import "FoundationSessionHostInternal.h"
#import <FoundationNativeFiles/FoundationReleaseModuleFilesGuardV3.h>
#import "FoundationSessionAnonymousPolicyV3.h"
#import <FoundationNativeBoot/FoundationBootConfiguration.h>

static FoundationSessionHostConfiguration *SessionConfiguration;
static BOOL SessionConfigurationUsed;
static void SessionConfigurationRequire(BOOL ok) {
  if (!ok)
    @throw [NSException exceptionWithName:@"FoundationSession"
                                   reason:@"Session unavailable"
                                 userInfo:nil];
}
@implementation FoundationSessionHostConfiguration
- (instancetype)initWithModuleStorage:(id<FoundationSessionModuleStoragePort>)moduleStorage {
  return [self initWithModuleStorage:moduleStorage authenticationProvider:nil];
}
- (instancetype)initWithModuleStorage:(id<FoundationSessionModuleStoragePort>)moduleStorage
               authenticationProvider:
                   (id<FoundationSessionAuthenticationProvider>)authenticationProvider {
  return [self initWithModuleStorage:moduleStorage
              authenticationProvider:authenticationProvider
                    moduleAuthorizer:nil];
}
- (instancetype)
     initWithModuleStorage:(id<FoundationSessionModuleStoragePort>)moduleStorage
    authenticationProvider:(id<FoundationSessionAuthenticationProvider>)authenticationProvider
          moduleAuthorizer:(FoundationSessionInstalledModuleAuthorizerV3)moduleAuthorizer {
  return [self initWithModuleStorage:moduleStorage
              authenticationProvider:authenticationProvider
                    moduleAuthorizer:moduleAuthorizer
                        domainOwners:nil];
}
- (instancetype)initWithModuleStorage:(id<FoundationSessionModuleStoragePort>)moduleStorage
               authenticationProvider:
                   (id<FoundationSessionAuthenticationProvider>)authenticationProvider
                     moduleAuthorizer:(FoundationSessionInstalledModuleAuthorizerV3)moduleAuthorizer
                         domainOwners:(FoundationSessionDomainOwnersFactoryV3)domainOwners {
  return [self initWithModuleStorage:moduleStorage
              authenticationProvider:authenticationProvider
                    moduleAuthorizer:moduleAuthorizer
                        domainOwners:domainOwners
                       anonymousOnly:NO];
}
- (instancetype)initWithModuleStorage:(id<FoundationSessionModuleStoragePort>)moduleStorage
               authenticationProvider:
                   (id<FoundationSessionAuthenticationProvider>)authenticationProvider
                     moduleAuthorizer:(FoundationSessionInstalledModuleAuthorizerV3)moduleAuthorizer
                         domainOwners:(FoundationSessionDomainOwnersFactoryV3)domainOwners
                        anonymousOnly:(BOOL)anonymousOnly {
  SessionConfigurationRequire(!anonymousOnly || authenticationProvider == nil);

  SessionConfigurationRequire(
      authenticationProvider == nil ||
      [authenticationProvider respondsToSelector:@selector(authenticateRequest:completion:)]);
  SessionConfigurationRequire(
      moduleStorage != nil && [moduleStorage respondsToSelector:@selector(withExclusiveLock:)] &&
      [moduleStorage respondsToSelector:@selector(validateDebugInventory:)]);
  if ((self = [super init])) {
    _anonymousOnly = anonymousOnly;
    _moduleStorage = moduleStorage;
    _authenticationProvider = authenticationProvider;
    _moduleAuthorizer = [moduleAuthorizer copy];
    _domainOwners = [domainOwners copy];
    NSMutableDictionary *fields = [NSMutableDictionary new];
    NSDictionary *info = NSBundle.mainBundle.infoDictionary;
    for (NSString *key in @[
           @"FoundationCandidateKeyProviderEnabled", @"FoundationCandidateKeyAccessGroup",
           @"FoundationCandidateKeyAppIdentifierPrefix", @"FoundationCandidateKeySigningPolicyHash"
         ])
      if (info[key])
        fields[key] = [info[key] copy];
    _candidateBuildConfiguration = [fields copy];
  }
  return self;
}
@end

BOOL FoundationSessionConfigureHost(FoundationSessionHostConfiguration *configuration) {
  if (![configuration isKindOfClass:FoundationSessionHostConfiguration.class])
    return NO;
  @synchronized(FoundationSessionHostConfiguration.class) {
    if (SessionConfiguration == configuration)
      return YES;
    if (SessionConfiguration != nil || SessionConfigurationUsed)
      return NO;
    id enabled =
        configuration.candidateBuildConfiguration[@"FoundationCandidateKeyProviderEnabled"];
    BOOL compiled3 = enabled && CFGetTypeID((__bridge CFTypeRef)enabled) == CFBooleanGetTypeID() &&
                     [enabled boolValue];
    FoundationConfigureReleaseFailureJournal(compiled3);
    FoundationReleaseModuleFilesConfigureV3(NSBundle.mainBundle.bundleIdentifier, ^BOOL {
      return compiled3;
    });
    SessionConfiguration = configuration;
    return YES;
  }
}
FoundationSessionHostConfiguration *FoundationSessionRequiredHostConfiguration(void) {
  @synchronized(FoundationSessionHostConfiguration.class) {
    SessionConfigurationUsed = YES;
    SessionConfigurationRequire(SessionConfiguration != nil);
    return SessionConfiguration;
  }
}
id FoundationSessionWithModuleStorageLock(id (^work)(void)) {
  id<FoundationSessionModuleStoragePort> port =
      FoundationSessionRequiredHostConfiguration().moduleStorage;
  NSObject *scope = [NSObject new];
  NSThread *thread = NSThread.currentThread;
  __block BOOL active = YES, called = NO, completed = NO, violation = NO;
  __block id actual = nil;
  @try {
    [port withExclusiveLock:^id {
      @synchronized(scope) {
        if (!active || called || NSThread.currentThread != thread) {
          violation = YES;
          return nil;
        }
        called = YES;
      }
      id value = work();
      @synchronized(scope) {
        actual = value;
        completed = YES;
      }
      return value;
    }];
  } @finally {
    @synchronized(scope) {
      active = NO;
    }
  } @
  synchronized(scope) {
    SessionConfigurationRequire(called && completed && !violation);
    return actual;
  }
}
void FoundationSessionValidateModuleInventory(id registry) {
  [FoundationSessionRequiredHostConfiguration().moduleStorage validateDebugInventory:registry];
}

NSArray<id<FoundationResourceDomainOwnerV3>> *FoundationSessionRequiredDomainOwnersV3(void) {
  static NSArray<id<FoundationResourceDomainOwnerV3>> *owners;
  static BOOL constructing = NO;
  @synchronized(FoundationSessionHostConfiguration.class) {
    if (owners)
      return owners;
    SessionConfigurationRequire(!constructing);
    FoundationSessionDomainOwnersFactoryV3 factory =
        FoundationSessionRequiredHostConfiguration().domainOwners;
    SessionConfigurationRequire(factory != nil);
    constructing = YES;
    @try {
      NSArray *values = [factory([FoundationSessionResourceAuthorityV3 new]) copy];
      SessionConfigurationRequire([values isKindOfClass:NSArray.class] && values.count == 4);
      NSMutableSet *domains = [NSMutableSet new];
      for (id<FoundationResourceDomainOwnerV3> value in values) {
        SessionConfigurationRequire(
            [value conformsToProtocol:@protocol(FoundationResourceDomainOwnerV3)] &&
            value.domain != nil && ![domains containsObject:value.domain]);
        [domains addObject:value.domain];
      }
      SessionConfigurationRequire(
          [domains isEqual:[NSSet setWithArray:@[ @"debug", @"image", @"storage", @"network" ]]]);
      owners = values;
      return owners;
    } @finally {
      constructing = NO;
    }
  }
}
id<FoundationResourceDomainOwnerV3> FoundationSessionRequiredDomainOwnerV3(NSString *domain) {
  for (id<FoundationResourceDomainOwnerV3> owner in FoundationSessionRequiredDomainOwnersV3())
    if ([owner.domain isEqual:domain])
      return owner;
  SessionConfigurationRequire(NO);
  return nil;
}

NSArray<id<FoundationResourceDomainOwnerV3>> *FoundationSessionInitializeResourceOwnersV3(void) {
  return FoundationSessionRequiredDomainOwnersV3();
}
void FoundationSessionAssertAnonymousSourceV3(NSDictionary *value) {
  if (!FoundationSessionRequiredHostConfiguration().anonymousOnly)
    return;
  FoundationSessionRequireAnonymousSourceV3(value);
}
