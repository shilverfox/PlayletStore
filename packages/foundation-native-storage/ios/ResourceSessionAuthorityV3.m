#import "ResourceSessionAuthorityV3.h"
#import "FoundationResourceJsonV3.h"
static const uint64_t ResourceMax = 9007199254740991ULL;
static void Require(BOOL value, NSString *code) {
  if (!value)
    @throw [NSException exceptionWithName:@"FoundationResourceV3" reason:code userInfo:nil];
}
static void Identifier(NSString *value, BOOL module) {
  NSString *pattern =
      module ? @"^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$" : @"^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$";
  Require([value isKindOfClass:NSString.class] && value.length <= 256 &&
              [value rangeOfString:pattern options:NSRegularExpressionSearch].location !=
                  NSNotFound,
          @"E_RESOURCE_ID");
}
static BOOL Environment(NSString *value) {
  return [@[ @"development", @"staging", @"production" ] containsObject:value];
}
static NSSet *Domains(void) {
  return [NSSet setWithArray:@[ @"debug", @"image", @"storage", @"network" ]];
}
@implementation FoundationResourceIdentityV3
- (instancetype)initWithInstallation:(NSString *)installation
                               appId:(NSString *)appId
                         environment:(NSString *)environment
                           accountId:(NSString *)accountId
                          generation:(uint64_t)generation {
  Identifier(installation, NO);
  Identifier(appId, NO);
  if (accountId)
    Identifier(accountId, NO);
  Require(Environment(environment) && generation <= ResourceMax, @"E_RESOURCE_IDENTITY");
  if ((self = [super init])) {
    _installation = [installation copy];
    _appId = [appId copy];
    _environment = [environment copy];
    _accountId = [accountId copy];
    _generation = generation;
  }
  return self;
}
- (id)copyWithZone:(NSZone *)zone {
  return self;
}
- (BOOL)isEqual:(id)value {
  if (![value isMemberOfClass:self.class])
    return NO;
  FoundationResourceIdentityV3 *other = value;
  return [_installation isEqual:other.installation] && [_appId isEqual:other.appId] &&
         [_environment isEqual:other.environment] &&
         ((_accountId == nil && other.accountId == nil) || [_accountId isEqual:other.accountId]) &&
         _generation == other.generation;
}
- (NSUInteger)hash {
  return _installation.hash ^ _appId.hash ^ _environment.hash ^ _accountId.hash ^
         (NSUInteger)_generation;
}
@end
@implementation FoundationResourceFenceV3
- (instancetype)initWithInstallation:(NSString *)installation
                              bootId:(NSString *)bootId
                             realmId:(NSString *)realmId
                         environment:(NSString *)environment
                          generation:(uint64_t)generation
                            revision:(uint64_t)revision {
  Identifier(installation, NO);
  Identifier(bootId, NO);
  Identifier(realmId, NO);
  Require(Environment(environment) && generation <= ResourceMax && revision <= ResourceMax,
          @"E_RESOURCE_FENCE");
  if ((self = [super init])) {
    _installation = [installation copy];
    _bootId = [bootId copy];
    _realmId = [realmId copy];
    _environment = [environment copy];
    _generation = generation;
    _revision = revision;
  }
  return self;
}
- (id)copyWithZone:(NSZone *)zone {
  return self;
}
- (BOOL)isEqual:(id)value {
  if (![value isMemberOfClass:self.class])
    return NO;
  FoundationResourceFenceV3 *other = value;
  return [_installation isEqual:other.installation] && [_bootId isEqual:other.bootId] &&
         [_realmId isEqual:other.realmId] && [_environment isEqual:other.environment] &&
         _generation == other.generation && _revision == other.revision;
}
- (NSUInteger)hash {
  return _installation.hash ^ _bootId.hash ^ _realmId.hash ^ _environment.hash ^
         (NSUInteger)_generation ^ (NSUInteger)_revision;
}
@end
@implementation FoundationResourceEnrollmentV3
- (instancetype)initWithCoverageId:(NSString *)coverageId
                       environment:(NSString *)environment
                   startGeneration:(uint64_t)startGeneration {
  Identifier(coverageId, NO);
  Require(Environment(environment) && startGeneration <= ResourceMax, @"E_RESOURCE_ENROLLMENT");
  if ((self = [super init])) {
    _coverageId = [coverageId copy];
    _environment = [environment copy];
    _startGeneration = startGeneration;
  }
  return self;
}
@end
@implementation FoundationResourceNativeConfirmationV3
- (instancetype)initWithCoverageId:(NSString *)coverageId
                      headRevision:(uint64_t)headRevision
                             basis:(NSString *)basis {
  Identifier(coverageId, NO);
  Require(headRevision <= ResourceMax &&
              [@[ @"physical", @"covered-empty", @"retired-range" ] containsObject:basis],
          @"E_RESOURCE_CONFIRMATION");
  if ((self = [super init])) {
    _coverageId = [coverageId copy];
    _headRevision = headRevision;
    _basis = [basis copy];
  }
  return self;
}
@end
@interface FoundationStorageLeaseBindingV3 ()
- (instancetype)initWithIdentity:(FoundationResourceIdentityV3 *)identity
                        moduleId:(NSString *)moduleId
                    accountEpoch:(NSString *)accountEpoch
                           fence:(FoundationResourceFenceV3 *)fence;
@end
@implementation FoundationStorageLeaseBindingV3
- (instancetype)initWithIdentity:(FoundationResourceIdentityV3 *)identity
                        moduleId:(NSString *)moduleId
                    accountEpoch:(NSString *)accountEpoch
                           fence:(FoundationResourceFenceV3 *)fence {
  Identifier(moduleId, YES);
  Identifier(accountEpoch, NO);
  if ((self = [super init])) {
    _identity = identity;
    _moduleId = [moduleId copy];
    _accountEpoch = [accountEpoch copy];
    _bootId = [fence.bootId copy];
    _realmId = [fence.realmId copy];
  }
  return self;
}
- (NSInteger)formatVersion {
  return 1;
}
- (NSString *)purpose {
  return @"storage-lease-v3";
}
@end
@interface FoundationResourceSessionScopeV3 ()
- (instancetype)initWithKind:(FoundationResourceAuthorizationKindV3)kind
                    identity:(FoundationResourceIdentityV3 *)identity
                       fence:(FoundationResourceFenceV3 *)fence
                      ticket:(NSString *)ticket
                      closed:(int64_t)closed
                 enrollments:(NSDictionary *)enrollments
                  authorizer:(FoundationResourceModuleAuthorizerV3)authorizer
                      minter:(FoundationStorageLeaseMinterV3)minter;
@end
@implementation FoundationResourceSessionScopeV3 {
  NSThread *_thread;
  BOOL _active, _recordedEnrollment;
  FoundationResourceEnrollmentRecorderV3 _recorder;
  id<FoundationResourceSessionPublicationV3> _publication;
  BOOL _recordedAdmission, _recordedCleanup;
  NSArray<FoundationResourceIdentityV3 *> *_pinSnapshot;
  NSDictionary *_enrollments;
  FoundationResourceModuleAuthorizerV3 _authorizer;
  FoundationStorageLeaseMinterV3 _minter;
}
- (instancetype)initWithKind:(FoundationResourceAuthorizationKindV3)kind
                    identity:(FoundationResourceIdentityV3 *)identity
                       fence:(FoundationResourceFenceV3 *)fence
                      ticket:(NSString *)ticket
                      closed:(int64_t)closed
                 enrollments:(NSDictionary *)enrollments
                  authorizer:(FoundationResourceModuleAuthorizerV3)authorizer
                      minter:(FoundationStorageLeaseMinterV3)minter {
  Require(kind >= FoundationResourceAuthorizationEnrollmentV3 &&
              kind <= FoundationResourceAuthorizationObservationV3,
          @"E_RESOURCE_KIND");
  Require([identity isMemberOfClass:FoundationResourceIdentityV3.class] &&
              [fence isMemberOfClass:FoundationResourceFenceV3.class] &&
              [identity.installation isEqual:fence.installation] &&
              [identity.environment isEqual:fence.environment],
          @"E_RESOURCE_SCOPE");
  Require([enrollments isKindOfClass:NSDictionary.class] && closed >= -1 &&
              closed <= (int64_t)ResourceMax && authorizer && minter,
          @"E_RESOURCE_SCOPE");
  Require(kind == FoundationResourceAuthorizationCleanupV3
              ? identity.generation < fence.generation
              : identity.generation == fence.generation,
          @"E_RESOURCE_GENERATION");
  if (kind == FoundationResourceAuthorizationCandidateV3 ||
      kind == FoundationResourceAuthorizationCleanupV3)
    Identifier(ticket, NO);
  else
    Require(ticket == nil, @"E_RESOURCE_TICKET");
  for (NSString *key in enrollments) {
    id entry = enrollments[key];
    Require([Domains() containsObject:key] &&
                [entry isMemberOfClass:FoundationResourceEnrollmentV3.class] &&
                [[entry environment] isEqual:identity.environment],
            @"E_RESOURCE_ENROLLMENT");
  }
  if ((self = [super init])) {
    _kind = kind;
    _identity = identity;
    _fence = fence;
    _ticket = [ticket copy];
    _producerClosedThrough = closed;
    _enrollments = [enrollments copy];
    _authorizer = [authorizer copy];
    _minter = [minter copy];
    _thread = NSThread.currentThread;
    _active = YES;
  }
  return self;
}
- (NSArray<FoundationResourceIdentityV3 *> *)retainedPins {
  [self assertActive];
  Require(_pinSnapshot != nil, @"E_RESOURCE_PINS_UNAVAILABLE");
  return _pinSnapshot;
}
- (void)assertActive {
  Require(_active && NSThread.currentThread == _thread, @"E_RESOURCE_AUTHORITY_EXPIRED");
}
- (FoundationResourceEnrollmentV3 *)enrollmentForDomain:(NSString *)domain {
  [self assertActive];
  Require([Domains() containsObject:domain], @"E_RESOURCE_DOMAIN");
  return _enrollments[domain];
}
- (void)requireCurrentProducerForDomain:(NSString *)domain moduleId:(NSString *)moduleId {
  [self assertActive];
  Require(_kind == FoundationResourceAuthorizationCurrentV3, @"E_RESOURCE_NOT_CURRENT");
  Require([[NSSet setWithArray:_enrollments.allKeys] isEqual:Domains()], @"E_LIFECYCLE_NOT_READY");
  FoundationResourceEnrollmentV3 *entry = [self enrollmentForDomain:domain];
  Require(entry && _identity.generation >= entry.startGeneration &&
              (int64_t)_identity.generation > _producerClosedThrough,
          @"E_RESOURCE_RETIRED");
  Identifier(moduleId, YES);
  _authorizer(moduleId);
  [self assertActive];
}
- (void)recordEnrollmentForDomain:(NSString *)domain durableHeadJSON:(NSString *)json {
  [self assertActive];
  Require(_kind == FoundationResourceAuthorizationEnrollmentV3 && !_recordedEnrollment &&
              (_recorder || _publication) && [Domains() containsObject:domain],
          @"E_RESOURCE_ENROLLMENT_CALLBACK");
  NSData *data = [json dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
  Require(data && data.length > 0 && data.length <= 1048576, @"E_RESOURCE_JSON_BUDGET");
  id head = FoundationResourceParseJsonV3(data, 1048576);
  Require([head isKindOfClass:NSDictionary.class] && [head[@"domain"] isEqual:domain] &&
              [head[@"appId"] isEqual:_identity.appId] &&
              [head[@"installation"] isEqual:_identity.installation],
          @"E_RESOURCE_ENROLLMENT_HEAD");
  _recordedEnrollment = YES;
  if (_publication)
    [_publication recordEnrollmentForDomain:domain durableHeadJSON:json];
  else
    _recorder(domain, json);
  [self assertActive];
}
- (void)validatePublicationDomain:(NSString *)domain head:(NSString *)json {
  [self assertActive];
  Require([Domains() containsObject:domain] && _publication, @"E_RESOURCE_PUBLICATION_UNAVAILABLE");
  NSData *data = [json dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
  Require(data && data.length > 0 && data.length <= 1048576, @"E_RESOURCE_JSON_BUDGET");
  id head = FoundationResourceParseJsonV3(data, 1048576);
  Require([head isKindOfClass:NSDictionary.class] && [head[@"domain"] isEqual:domain] &&
              [head[@"appId"] isEqual:_identity.appId] &&
              [head[@"installation"] isEqual:_identity.installation],
          @"E_RESOURCE_PUBLICATION_HEAD");
}
- (void)recordAdmissionForDomain:(NSString *)domain durableHeadJSON:(NSString *)head {
  [self validatePublicationDomain:domain head:head];
  Require(_kind == FoundationResourceAuthorizationCandidateV3 && !_recordedAdmission,
          @"E_RESOURCE_ADMISSION_CALLBACK");
  _recordedAdmission = YES;
  [_publication recordAdmissionForDomain:domain durableHeadJSON:head];
  [self assertActive];
}
- (void)recordCleanupConfirmationForDomain:(NSString *)domain
                           durableHeadJSON:(NSString *)head
                                     basis:(NSString *)basis {
  [self validatePublicationDomain:domain head:head];
  Require(_kind == FoundationResourceAuthorizationCleanupV3 && !_recordedCleanup &&
              [@[ @"physical", @"covered-empty", @"retired-range" ] containsObject:basis],
          @"E_RESOURCE_CLEANUP_CALLBACK");
  _recordedCleanup = YES;
  [_publication recordCleanupConfirmationForDomain:domain durableHeadJSON:head basis:basis];
  [self assertActive];
}
- (FoundationResourceNativeConfirmationV3 *)cachedCleanupConfirmationForDomain:(NSString *)domain {
  [self assertActive];
  Require(_kind == FoundationResourceAuthorizationCleanupV3 && _publication &&
              [Domains() containsObject:domain],
          @"E_RESOURCE_CLEANUP_CALLBACK");
  FoundationResourceNativeConfirmationV3 *result =
      [_publication cachedCleanupConfirmationForDomain:domain];
  Require(!result || [result isMemberOfClass:FoundationResourceNativeConfirmationV3.class],
          @"E_RESOURCE_CONFIRMATION");
  [self assertActive];
  return result;
}
- (NSString *)readEmbeddedDomainHeadForDomain:(NSString *)domain {
  [self assertActive];
  Require([@[ @"debug", @"network" ] containsObject:domain] &&
              [_publication respondsToSelector:@selector(readEmbeddedDomainHeadForDomain:)],
          @"E_RESOURCE_EMBEDDED_UNAVAILABLE");
  NSString *head = [_publication readEmbeddedDomainHeadForDomain:domain];
  [self validatePublicationDomain:domain head:head];
  return head;
}
- (NSString *)applyEmbeddedDomainCommandForDomain:(NSString *)domain
                                      commandJSON:(NSString *)command {
  [self assertActive];
  Require([@[ @"debug", @"network" ] containsObject:domain] &&
              [_publication respondsToSelector:@selector(applyEmbeddedDomainCommandForDomain:
                                                                                 commandJSON:)],
          @"E_RESOURCE_EMBEDDED_UNAVAILABLE");
  NSData *data = [command dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
  Require(data != nil, @"E_RESOURCE_JSON_BUDGET");
  id parsed = FoundationResourceParseJsonV3(data, 1048576);
  Require([parsed isKindOfClass:NSDictionary.class] &&
              [parsed[@"kind"] isKindOfClass:NSString.class],
          @"E_RESOURCE_EMBEDDED_COMMAND");
  NSString *head = [_publication applyEmbeddedDomainCommandForDomain:domain commandJSON:command];
  [self validatePublicationDomain:domain head:head];
  return head;
}
- (NSString *)mintStorageLeaseForModule:(NSString *)moduleId accountEpoch:(NSString *)accountEpoch {
  [self requireCurrentProducerForDomain:@"storage" moduleId:moduleId];
  NSString *value = _minter([[FoundationStorageLeaseBindingV3 alloc] initWithIdentity:_identity
                                                                             moduleId:moduleId
                                                                         accountEpoch:accountEpoch
                                                                                fence:_fence]);
  Identifier(value, NO);
  [self assertActive];
  return value;
}
+ (id)runAuthorizedWithKind:(FoundationResourceAuthorizationKindV3)kind
                   identity:(FoundationResourceIdentityV3 *)identity
                      fence:(FoundationResourceFenceV3 *)fence
                     ticket:(NSString *)ticket
      producerClosedThrough:(int64_t)closed
                enrollments:
                    (NSDictionary<NSString *, FoundationResourceEnrollmentV3 *> *)enrollments
           moduleAuthorizer:(FoundationResourceModuleAuthorizerV3)authorizeModule
                leaseMinter:(FoundationStorageLeaseMinterV3)leaseMinter
                       work:(FoundationResourceWorkV3)work {
  return [self runAuthorizedWithKind:kind
                            identity:identity
                               fence:fence
                              ticket:ticket
               producerClosedThrough:closed
                         enrollments:enrollments
                    moduleAuthorizer:authorizeModule
                         leaseMinter:leaseMinter
                  enrollmentRecorder:nil
                                work:work];
}
+ (id)runAuthorizedWithKind:(FoundationResourceAuthorizationKindV3)kind
                   identity:(FoundationResourceIdentityV3 *)identity
                      fence:(FoundationResourceFenceV3 *)fence
                     ticket:(NSString *)ticket
      producerClosedThrough:(int64_t)closed
                enrollments:
                    (NSDictionary<NSString *, FoundationResourceEnrollmentV3 *> *)enrollments
           moduleAuthorizer:(FoundationResourceModuleAuthorizerV3)authorizeModule
                leaseMinter:(FoundationStorageLeaseMinterV3)leaseMinter
         enrollmentRecorder:(FoundationResourceEnrollmentRecorderV3)recorder
                       work:(FoundationResourceWorkV3)work {
  Require(work != nil, @"E_RESOURCE_CALLBACK");
  FoundationResourceSessionScopeV3 *scope = [[self alloc] initWithKind:kind
                                                              identity:identity
                                                                 fence:fence
                                                                ticket:ticket
                                                                closed:closed
                                                           enrollments:enrollments
                                                            authorizer:authorizeModule
                                                                minter:leaseMinter];
  scope->_recorder = [recorder copy];
  @try {
    return work(scope);
  } @finally {
    scope->_active = NO;
  }
}
+ (id)runAuthorizedWithKind:(FoundationResourceAuthorizationKindV3)kind
                   identity:(FoundationResourceIdentityV3 *)identity
                      fence:(FoundationResourceFenceV3 *)fence
                     ticket:(NSString *)ticket
      producerClosedThrough:(int64_t)closed
                enrollments:
                    (NSDictionary<NSString *, FoundationResourceEnrollmentV3 *> *)enrollments
           moduleAuthorizer:(FoundationResourceModuleAuthorizerV3)authorizeModule
                leaseMinter:(FoundationStorageLeaseMinterV3)leaseMinter
                publication:(id<FoundationResourceSessionPublicationV3>)publication
                       work:(FoundationResourceWorkV3)work {
  Require(work && publication, @"E_RESOURCE_CALLBACK");
  FoundationResourceSessionScopeV3 *scope = [[self alloc] initWithKind:kind
                                                              identity:identity
                                                                 fence:fence
                                                                ticket:ticket
                                                                closed:closed
                                                           enrollments:enrollments
                                                            authorizer:authorizeModule
                                                                minter:leaseMinter];
  scope->_publication = publication;
  @try {
    return work(scope);
  } @finally {
    scope->_active = NO;
  }
}

+ (id)runAuthorizedWithKind:(FoundationResourceAuthorizationKindV3)kind
                   identity:(FoundationResourceIdentityV3 *)identity
                      fence:(FoundationResourceFenceV3 *)fence
                     ticket:(NSString *)ticket
      producerClosedThrough:(int64_t)closed
                enrollments:
                    (NSDictionary<NSString *, FoundationResourceEnrollmentV3 *> *)enrollments
           moduleAuthorizer:(FoundationResourceModuleAuthorizerV3)authorizeModule
                leaseMinter:(FoundationStorageLeaseMinterV3)leaseMinter
                publication:(id<FoundationResourceSessionPublicationV3>)publication
               retainedPins:(NSArray<FoundationResourceIdentityV3 *> *)retainedPins
                       work:(FoundationResourceWorkV3)work {
  Require(work && publication && [retainedPins isKindOfClass:NSArray.class] &&
              retainedPins.count <= 512 &&
              [NSSet setWithArray:retainedPins].count == retainedPins.count &&
              [retainedPins containsObject:identity],
          @"E_RESOURCE_PINS");
  for (id item in retainedPins)
    Require([item isMemberOfClass:FoundationResourceIdentityV3.class] &&
                [[item appId] isEqual:identity.appId] &&
                [[item installation] isEqual:identity.installation],
            @"E_RESOURCE_PINS");
  FoundationResourceSessionScopeV3 *scope = [[self alloc] initWithKind:kind
                                                              identity:identity
                                                                 fence:fence
                                                                ticket:ticket
                                                                closed:closed
                                                           enrollments:enrollments
                                                            authorizer:authorizeModule
                                                                minter:leaseMinter];
  scope->_publication = publication;
  scope->_pinSnapshot = [retainedPins copy];
  @try {
    return work(scope);
  } @finally {
    scope->_active = NO;
  }
}

@end
