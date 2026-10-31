#import "FoundationSessionHostInternal.h"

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
  SessionConfigurationRequire(
      authenticationProvider == nil ||
      [authenticationProvider respondsToSelector:@selector(authenticateRequest:completion:)]);
  SessionConfigurationRequire(
      moduleStorage != nil && [moduleStorage respondsToSelector:@selector(withExclusiveLock:)] &&
      [moduleStorage respondsToSelector:@selector(validateDebugInventory:)]);
  if ((self = [super init])) {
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
