#import "FoundationStorageLifecycleOwnerV3.h"
#import "FoundationStorageLegacyBarrierV3.h"
#import "FoundationStorageScopeV3.h"
#import "FoundationStorageLegacyManifestV3.h"

static BOOL (^FSTV3LegacySourceGuard)(void);
BOOL FoundationStorageConfigureLegacySourceGuardV3(BOOL (^guard)(void)) {
  if (!guard)
    return NO;
  @synchronized(FoundationStorageLifecycleOwnerV3.class) {
    if (FSTV3LegacySourceGuard)
      return FSTV3LegacySourceGuard == guard;
    FSTV3LegacySourceGuard = [guard copy];
    return YES;
  }
}

void FoundationStorageWithLegacyTransactionV3(dispatch_block_t work) {
  FSTV3Require(work != nil);
  FSTV3Locked(^id(NSString *) {
    work();
    return NSNull.null;
  });
}
void FoundationStorageLegacyCheckAccessV3(NSString *path) {
  FSTV3Require([path isKindOfClass:NSString.class], @"E_STORAGE_INPUT");
  BOOL protectedPath = NO;
  NSString *reservedPath = path.lowercaseString;
  for (NSString *prefix in @[ @"pointers/storage", @"pointers/storage-accounts" ])
    if ([reservedPath isEqual:prefix] ||
        [reservedPath hasPrefix:[prefix stringByAppendingString:@"/"]])
      protectedPath = YES;
  if (!protectedPath)
    return;
  NSString *base = NSThread.currentThread.threadDictionary[@"foundation.storage.v3.lock"];
  FSTV3Require(base != nil, @"E_STORAGE_LEGACY_LOCK_REQUIRED");
  BOOL (^guard)(void);
  @synchronized(FoundationStorageLifecycleOwnerV3.class) {
    guard = FSTV3LegacySourceGuard;
  }
  if (guard) {
    BOOL managed = YES;
    @try {
      managed = guard();
    } @catch (NSException *) {
      managed = YES;
    }
    FSTV3Require(!managed, @"E_STORAGE_V3_REQUIRED");
  }
  FSTV3Require(!FSTV3Present(base), @"E_STORAGE_V3_REQUIRED");
}
static BOOL FSTV3EqualIdentity(FoundationResourceIdentityV3 *a, FoundationResourceIdentityV3 *b) {
  return [FoundationResourceIdentityJsonV3(a) isEqual:FoundationResourceIdentityJsonV3(b)];
}
static BOOL FSTV3EqualFence(FoundationResourceFenceV3 *a, FoundationResourceFenceV3 *b) {
  return [a.installation isEqual:b.installation] && [a.bootId isEqual:b.bootId] &&
         [a.realmId isEqual:b.realmId] && [a.environment isEqual:b.environment] &&
         a.generation == b.generation && a.revision == b.revision;
}
static NSDictionary *FSTV3Coverage(NSDictionary *head, FoundationResourceSessionScopeV3 *scope) {
  NSDictionary *coverage = head[@"environments"][scope.identity.environment];
  FoundationResourceEnrollmentV3 *actual = [scope enrollmentForDomain:@"storage"];
  FSTV3Require(coverage != nil && actual != nil &&
                   [coverage[@"coverageId"] isEqual:actual.coverageId] &&
                   [coverage[@"startGeneration"] unsignedLongLongValue] == actual.startGeneration,
               @"E_STORAGE_COVERAGE");
  return coverage;
}
static BOOL FSTV3LegacyIdentity(NSDictionary *head, FoundationResourceIdentityV3 *identity) {
  for (NSDictionary *row in head[@"legacy"])
    if ([row[@"identity"] isEqual:FoundationResourceIdentityJsonV3(identity)])
      return YES;
  return NO;
}
static NSMutableDictionary *FSTV3PreparedRow(NSDictionary *head,
                                             FoundationResourceIdentityV3 *identity) {
  FSTV3Require(!FSTV3LegacyIdentity(head, identity), @"E_STORAGE_LEGACY_CLEANUP_REQUIRED");
  NSMutableDictionary *row = FSTV3Row(head, identity);
  FSTV3Require(row != nil && [row[@"status"] isEqual:@"prepared"], @"E_STORAGE_RETIRED");
  return row;
}
static NSString *FSTV3Lease(FoundationResourceSessionScopeV3 *scope, NSString *module,
                            NSString *epoch) {
  NSString *mac = [scope mintStorageLeaseForModule:module accountEpoch:epoch];
  FSTV3Require(FMCHex(mac), @"E_STORAGE_LEASE");
  return [NSString stringWithFormat:@"s3.%@.%@", FMCHash(FSTV3Text(module)), mac];
}
static BOOL FSTV3ConstantString(NSString *a, NSString *b) {
  NSData *left = FSTV3Text(a), *right = FSTV3Text(b);
  if (left.length != right.length)
    return NO;
  const uint8_t *x = (const uint8_t *)left.bytes, *y = (const uint8_t *)right.bytes;
  uint8_t difference = 0;
  for (NSUInteger i = 0; i < left.length; i++)
    difference |= x[i] ^ y[i];
  return difference == 0;
}
static BOOL FSTV3CompactCompleted(NSMutableDictionary *head,
                                  FoundationResourceSessionScopeV3 *scope) {
  NSMutableDictionary *coverage = (id)FSTV3Coverage(head, scope);
  NSArray *pins = scope.retainedPins;
  int64_t through =
      MAX(FoundationResourceUIntV3(coverage[@"retiredThrough"], -1), scope.producerClosedThrough);
  BOOL (^pinned)(FoundationResourceIdentityV3 *) = ^BOOL(FoundationResourceIdentityV3 *identity) {
    for (FoundationResourceIdentityV3 *pin in pins)
      if (FSTV3EqualIdentity(pin, identity))
        return YES;
    return NO;
  };
  for (NSString *kind in @[ @"live", @"legacy" ])
    for (NSDictionary *row in head[kind]) {
      FoundationResourceIdentityV3 *identity =
          FoundationResourceIdentityFromJsonV3(row[@"identity"]);
      if ([identity.environment isEqual:scope.fence.environment] &&
          (![row[@"status"] isEqual:@"completed"] || pinned(identity)))
        through = MIN(through, (int64_t)identity.generation - 1);
    }
  through = MAX(FoundationResourceUIntV3(coverage[@"retiredThrough"], -1), through);
  BOOL changed = through != FoundationResourceUIntV3(coverage[@"retiredThrough"], -1);
  coverage[@"retiredThrough"] = @(through);
  for (NSString *kind in @[ @"live", @"legacy" ]) {
    NSMutableArray *retained = [NSMutableArray new];
    for (NSDictionary *row in head[kind]) {
      FoundationResourceIdentityV3 *identity =
          FoundationResourceIdentityFromJsonV3(row[@"identity"]);
      if ([identity.environment isEqual:scope.fence.environment] &&
          [row[@"status"] isEqual:@"completed"] && !pinned(identity) &&
          (int64_t)identity.generation <= through)
        changed = YES;
      else
        [retained addObject:row];
    }
    head[kind] = retained;
  }
  return changed;
}
@interface FoundationStorageLifecycleOwnerV3 ()
@property(nonatomic, strong) id<FoundationResourceSessionAuthorityV3> authority;
@end
@implementation FoundationStorageLifecycleOwnerV3
- (instancetype)initWithAuthority:(id<FoundationResourceSessionAuthorityV3>)authority {
  FSTV3Require(authority != nil &&
                   [authority conformsToProtocol:@protocol(FoundationResourceSessionAuthorityV3)],
               @"E_STORAGE_AUTHORITY");
  if ((self = [super init]))
    _authority = authority;
  return self;
}
- (NSString *)domain {
  return @"storage";
}
- (id)authorized:(FoundationResourceAuthorizationKindV3)kind
        identity:(FoundationResourceIdentityV3 *)identity
           fence:(FoundationResourceFenceV3 *)fence
          ticket:(NSString *)ticket
            work:(FoundationResourceWorkV3)work {
  NSThread *thread = NSThread.currentThread;
  __block BOOL active = YES, called = NO, completed = NO;
  __block id result = nil;
  FoundationResourceWorkV3 scoped = ^id(FoundationResourceSessionScopeV3 *scope) {
    FSTV3Require(active && !called && NSThread.currentThread == thread,
                 @"E_STORAGE_AUTHORITY_CALLBACK");
    called = YES;
    [scope assertActive];
    FSTV3Require(scope.kind == kind && FSTV3EqualFence(scope.fence, fence) &&
                     (identity == nil || FSTV3EqualIdentity(scope.identity, identity)) &&
                     ((ticket == nil && scope.ticket == nil) || [scope.ticket isEqual:ticket]) &&
                     [scope.identity.appId isEqual:NSBundle.mainBundle.bundleIdentifier],
                 @"E_STORAGE_AUTHORITY");
    result = work(scope);
    completed = YES;
    return result;
  };
  @try {
    switch (kind) {
    case FoundationResourceAuthorizationEnrollmentV3:
      [_authority withEnrollmentIdentity:identity fence:fence work:scoped];
      break;
    case FoundationResourceAuthorizationCurrentV3:
      [_authority withCurrentIdentity:identity fence:fence work:scoped];
      break;
    case FoundationResourceAuthorizationCandidateV3:
      [_authority withCandidateIdentity:identity
                           currentFence:fence
                       transitionTicket:ticket
                                   work:scoped];
      break;
    case FoundationResourceAuthorizationCleanupV3:
      [_authority withCleanupIdentity:identity currentFence:fence cleanupTicket:ticket work:scoped];
      break;
    case FoundationResourceAuthorizationObservationV3:
      [_authority withObservationFence:fence work:scoped];
      break;
    default:
      FSTV3Require(NO, @"E_STORAGE_AUTHORITY_KIND");
    }
  } @finally {
    active = NO;
  }
  FSTV3Require(called && completed, @"E_STORAGE_AUTHORITY_CALLBACK");
  return result;
}
- (NSString *)inspectHeadForInstallation:(NSString *)installation {
  FSTV3Require(FSTV3Id(installation), @"E_STORAGE_INSTALLATION");
  return FSTV3Locked(^id(NSString *base) {
    NSDictionary *head = FSTL3ManagedReadHead(base, installation, NO);
    return head ? FSTV3JSON(head) : nil;
  });
}
- (void)enrollCurrentIdentity:(FoundationResourceIdentityV3 *)identity
                        fence:(FoundationResourceFenceV3 *)fence {
  FSTV3Locked(^id(NSString *base) {
    return [self
        authorized:FoundationResourceAuthorizationEnrollmentV3
          identity:identity
             fence:fence
            ticket:nil
              work:^id(FoundationResourceSessionScopeV3 *scope) {
                NSMutableDictionary *head = FSTL3ManagedReadHead(base, identity.installation, YES);
                if (!head) {
                  FSTV3Require([scope enrollmentForDomain:@"storage"] == nil,
                               @"E_STORAGE_LOST_HEAD");
                  head = FSTL3CreateHead(base, scope);
                  head = FSTV3SaveHead(base, identity.installation, head);
                }
                NSMutableDictionary *environments = head[@"environments"];
                NSDictionary *existing = environments[identity.environment];
                if (!existing) {
                  FSTV3Require([scope enrollmentForDomain:@"storage"] == nil,
                               @"E_STORAGE_LOST_COVERAGE");
                  environments[identity.environment] = @{
                    @"coverageId" : NSUUID.UUID.UUIDString,
                    @"startGeneration" : @(identity.generation),
                    @"retiredThrough" : @((int64_t)identity.generation - 1)
                  };
                  head = FSTV3SaveHead(base, identity.installation, head);
                } else {
                  FoundationResourceEnrollmentV3 *enrollment =
                      [scope enrollmentForDomain:@"storage"];
                  if (enrollment)
                    FSTV3Require([enrollment.coverageId isEqual:existing[@"coverageId"]] &&
                                     enrollment.startGeneration ==
                                         [existing[@"startGeneration"] unsignedLongLongValue],
                                 @"E_STORAGE_COVERAGE");
                }
                FSTL3Collect(base, scope, head);
                [scope recordEnrollmentForDomain:@"storage" durableHeadJSON:FSTV3JSON(head)];
                return NSNull.null;
              }];
  });
}
- (NSDictionary *)admitCandidateReplyForIdentity:(FoundationResourceIdentityV3 *)identity
                                           fence:(FoundationResourceFenceV3 *)fence
                                          ticket:(NSString *)ticket {
  return FSTV3Locked(^id(NSString *base) {
    return [self
        authorized:FoundationResourceAuthorizationCandidateV3
          identity:identity
             fence:fence
            ticket:ticket
              work:^id(FoundationResourceSessionScopeV3 *scope) {
                NSDictionary *head = FSTL3ManagedReadHead(base, identity.installation, YES);
                FSTV3Require(head != nil, @"E_STORAGE_LOST_HEAD");
                NSDictionary *coverage = FSTV3Coverage(head, scope);
                FSTV3Require(identity.generation >= (uint64_t)FoundationResourceUIntV3(
                                                        coverage[@"startGeneration"], 0) &&
                                 (int64_t)identity.generation >
                                     FoundationResourceUIntV3(coverage[@"retiredThrough"], -1) &&
                                 (int64_t)identity.generation > scope.producerClosedThrough &&
                                 ![FSTV3Row(head, identity)[@"status"] isEqual:@"completed"],
                             @"E_STORAGE_RETIRED");
                [scope recordAdmissionForDomain:@"storage" durableHeadJSON:FSTV3JSON(head)];
                return @{
                  @"status" : @"admitted",
                  @"coverageId" : coverage[@"coverageId"],
                  @"headRevision" : head[@"revision"]
                };
              }];
  });
}
- (void)admitCandidateIdentity:(FoundationResourceIdentityV3 *)identity
                  currentFence:(FoundationResourceFenceV3 *)fence
              transitionTicket:(NSString *)ticket {
  [self admitCandidateReplyForIdentity:identity fence:fence ticket:ticket];
}
- (id)currentIdentity:(FoundationResourceIdentityV3 *)identity
                fence:(FoundationResourceFenceV3 *)fence
                 work:(id (^)(NSString *, FoundationResourceSessionScopeV3 *,
                              NSMutableDictionary *))work {
  return FSTV3Locked(^id(NSString *base) {
    return [self authorized:FoundationResourceAuthorizationCurrentV3
                   identity:identity
                      fence:fence
                     ticket:nil
                       work:^id(FoundationResourceSessionScopeV3 *scope) {
                         NSMutableDictionary *head =
                             FSTL3ManagedReadHead(base, identity.installation, YES);
                         FSTV3Require(head != nil, @"E_STORAGE_LOST_HEAD");
                         NSDictionary *coverage = FSTV3Coverage(head, scope);
                         FSTV3Require((int64_t)identity.generation >
                                          FoundationResourceUIntV3(coverage[@"retiredThrough"], -1),
                                      @"E_STORAGE_RETIRED");
                         return work(base, scope, head);
                       }];
  });
}
- (NSDictionary *)admitCurrentIdentity:(FoundationResourceIdentityV3 *)identity
                                 fence:(FoundationResourceFenceV3 *)fence {
  return [self
      currentIdentity:identity
                fence:fence
                 work:^id(NSString *, FoundationResourceSessionScopeV3 *scope,
                          NSMutableDictionary *head) {
                   FSTV3Require((int64_t)identity.generation > scope.producerClosedThrough &&
                                    ![FSTV3Row(head, identity)[@"status"] isEqual:@"completed"],
                                @"E_STORAGE_RETIRED");
                   return @{
                     @"status" : @"admitted",
                     @"coverageId" : FSTV3Coverage(head, scope)[@"coverageId"],
                     @"headRevision" : head[@"revision"]
                   };
                 }];
}
- (NSDictionary *)openStorageLeaseForIdentity:(FoundationResourceIdentityV3 *)identity
                                        fence:(FoundationResourceFenceV3 *)fence
                                     moduleId:(NSString *)module {
  FSTV3Module(module);
  return [self
      currentIdentity:identity
                fence:fence
                 work:^id(NSString *base, FoundationResourceSessionScopeV3 *scope,
                          NSMutableDictionary *original) {
                   [scope requireCurrentProducerForDomain:@"storage" moduleId:module];
                   NSMutableDictionary *head = original;
                   if ([head[@"live"] count] >= 224 && FSTV3CompactCompleted(head, scope))
                     head = FSTV3SaveHead(base, identity.installation, head);
                   FSTV3Require(!FSTV3LegacyIdentity(head, identity),
                                @"E_STORAGE_LEGACY_CLEANUP_REQUIRED");
                   FSTL3Collect(base, scope, head);
                   NSMutableDictionary *row = FSTV3Row(head, identity);
                   if (!row) {
                     row = FSTV3Copy(@{
                       @"identity" : FoundationResourceIdentityJsonV3(identity),
                       @"status" : @"prepared",
                       @"payload" : @{
                         @"accountEpoch" : NSUUID.UUID.UUIDString,
                         @"scopes" : @[],
                         @"writes" : @[]
                       }
                     });
                     [head[@"live"] addObject:row];
                   }
                   FSTV3Require([row[@"status"] isEqual:@"prepared"], @"E_STORAGE_RETIRED");
                   NSMutableDictionary *payload = row[@"payload"];
                   NSMutableArray *scopes = payload[@"scopes"];
                   BOOL present = NO;
                   for (NSDictionary *item in scopes)
                     if ([item[@"moduleId"] isEqual:module])
                       present = YES;
                   if (!present) {
                     [scopes addObject:@{
                       @"moduleId" : module,
                       @"path" : FSTV3ScopePath(identity, payload[@"accountEpoch"], module)
                     }];
                     head = FSTV3SaveHead(base, identity.installation, head);
                   }
                   NSString *epoch = FSTV3PreparedRow(head, identity)[@"payload"][@"accountEpoch"];
                   return @{
                     @"leaseId" : FSTV3Lease(scope, module, epoch),
                     @"accountEpoch" : epoch,
                     @"moduleId" : module,
                     @"coverageId" : FSTV3Coverage(head, scope)[@"coverageId"],
                     @"headRevision" : head[@"revision"]
                   };
                 }];
}
- (id)withLeaseForIdentity:(FoundationResourceIdentityV3 *)identity
                     fence:(FoundationResourceFenceV3 *)fence
                   leaseId:(NSString *)lease
                      work:(id (^)(NSString *, FoundationResourceSessionScopeV3 *,
                                   NSMutableDictionary *, NSString *, FSTV3Scope *))work {
  return [self
      currentIdentity:identity
                fence:fence
                 work:^id(NSString *base, FoundationResourceSessionScopeV3 *scope,
                          NSMutableDictionary *head) {
                   FSTV3Require([lease isKindOfClass:NSString.class] &&
                                    [lease rangeOfString:@"^s3\\.[a-f0-9]{64}\\.[a-f0-9]{64}$"
                                                 options:NSRegularExpressionSearch]
                                            .location != NSNotFound,
                                @"E_STORAGE_LEASE");
                   NSMutableDictionary *payload = FSTV3PreparedRow(head, identity)[@"payload"];
                   NSString *module = nil;
                   for (NSDictionary *item in payload[@"scopes"])
                     if ([FMCHash(FSTV3Text(item[@"moduleId"]))
                             isEqual:[lease substringWithRange:NSMakeRange(3, 64)]]) {
                       FSTV3Require(module == nil, @"E_STORAGE_LEASE");
                       module = item[@"moduleId"];
                     }
                   FSTV3Require(module != nil &&
                                    FSTV3ConstantString(
                                        FSTV3Lease(scope, module, payload[@"accountEpoch"]), lease),
                                @"E_STORAGE_LEASE");
                   FSTV3Scope data(base, scope, module, payload[@"accountEpoch"]);
                   data.read();
                   NSMutableArray *retained = [NSMutableArray new];
                   for (NSDictionary *write in payload[@"writes"])
                     if (![write[@"moduleId"] isEqual:module])
                       [retained addObject:write];
                   if (retained.count != [payload[@"writes"] count]) {
                     payload[@"writes"] = retained;
                     head = FSTV3SaveHead(base, identity.installation, head);
                   }
                   return work(base, scope, head, module, &data);
                 }];
}
- (NSDictionary *)readStorageForIdentity:(FoundationResourceIdentityV3 *)identity
                                   fence:(FoundationResourceFenceV3 *)fence
                                 leaseId:(NSString *)lease {
  return [self withLeaseForIdentity:identity
                              fence:fence
                            leaseId:lease
                               work:^id(NSString *, FoundationResourceSessionScopeV3 *,
                                        NSMutableDictionary *, NSString *, FSTV3Scope *scope) {
                                 return scope->read();
                               }];
}
- (NSDictionary *)inspectStorageWriteForIdentity:(FoundationResourceIdentityV3 *)identity
                                           fence:(FoundationResourceFenceV3 *)fence
                                         leaseId:(NSString *)lease
                                     operationId:(NSString *)operation {
  return [self withLeaseForIdentity:identity
                              fence:fence
                            leaseId:lease
                               work:^id(NSString *, FoundationResourceSessionScopeV3 *,
                                        NSMutableDictionary *, NSString *, FSTV3Scope *scope) {
                                 return scope->inspect(operation);
                               }];
}
- (NSDictionary *)writeStorageForIdentity:(FoundationResourceIdentityV3 *)identity
                                    fence:(FoundationResourceFenceV3 *)fence
                                  leaseId:(NSString *)lease
                              operationId:(NSString *)operation
                         expectedRevision:(uint64_t)revision
                                     data:(NSString *)value {
  FSTV3Require(FSTV3Id(operation) && revision <= FSTV3Max, @"E_STORAGE_OPERATION");
  FoundationResourceParseJsonV3(FSTV3Text(value), FSTV3Limit);
  return [self
      withLeaseForIdentity:identity
                     fence:fence
                   leaseId:lease
                      work:^id(NSString *base, FoundationResourceSessionScopeV3 *,
                               NSMutableDictionary *original, NSString *module, FSTV3Scope *data) {
                        __block NSMutableDictionary *head = original;
                        return data->write(
                            operation, revision, value,
                            ^{
                              NSMutableDictionary *payload =
                                  FSTV3PreparedRow(head, identity)[@"payload"];
                              NSString *epoch = payload[@"accountEpoch"];
                              [payload[@"writes"] addObject:@{
                                @"id" : operation,
                                @"moduleId" : module,
                                @"temp" : FSTV3PendingPath(identity, epoch, module),
                                @"target" : FSTV3ScopePath(identity, epoch, module),
                                @"backup" : NSNull.null
                              }];
                              head = FSTV3SaveHead(base, identity.installation, head);
                            },
                            ^{
                              NSMutableDictionary *payload =
                                  FSTV3PreparedRow(head, identity)[@"payload"];
                              NSMutableArray *remaining = [NSMutableArray new];
                              for (NSDictionary *write in payload[@"writes"])
                                if (![write[@"id"] isEqual:operation])
                                  [remaining addObject:write];
                              if (remaining.count != [payload[@"writes"] count]) {
                                payload[@"writes"] = remaining;
                                head = FSTV3SaveHead(base, identity.installation, head);
                              }
                            });
                      }];
}
- (NSDictionary *)cleanupIdentity:(FoundationResourceIdentityV3 *)identity
                            fence:(FoundationResourceFenceV3 *)fence
                           ticket:(NSString *)ticket
                           finish:(BOOL)finish {
  return FSTV3Locked(^id(NSString *base) {
    return [self
        authorized:FoundationResourceAuthorizationCleanupV3
          identity:identity
             fence:fence
            ticket:ticket
              work:^id(FoundationResourceSessionScopeV3 *scope) {
                FoundationResourceNativeConfirmationV3 *cached =
                    [scope cachedCleanupConfirmationForDomain:@"storage"];
                if (cached)
                  return @{
                    @"status" : @"completed",
                    @"coverageId" : cached.coverageId,
                    @"headRevision" : @(cached.headRevision),
                    @"basis" : cached.basis
                  };
                FSTV3Require(scope.producerClosedThrough >= (int64_t)identity.generation,
                             @"E_STORAGE_PRODUCER_OPEN");
                NSMutableDictionary *head = FSTL3ManagedReadHead(base, identity.installation, YES);
                FSTV3Require(head != nil, @"E_STORAGE_LOST_HEAD");
                NSDictionary *coverage = FSTV3Coverage(head, scope);
                NSMutableDictionary *row = FSTV3Row(head, identity);
                NSString *basis = @"covered-empty";
                if (!row) {
                  FSTV3Require(identity.generation >= (uint64_t)FoundationResourceUIntV3(
                                                          coverage[@"startGeneration"], 0),
                               @"E_HISTORY_PRUNED");
                  if ((int64_t)identity.generation <=
                      FoundationResourceUIntV3(coverage[@"retiredThrough"], -1))
                    basis = @"retired-range";
                } else {
                  basis = @"physical";
                  if (![row[@"status"] isEqual:@"completed"]) {
                    if (![row[@"status"] isEqual:@"retiring"]) {
                      row[@"status"] = @"retiring";
                      head = FSTV3SaveHead(base, identity.installation, head);
                    }
                    if (!finish)
                      return @{
                        @"status" : @"pending",
                        @"basis" : NSNull.null,
                        @"coverageId" : coverage[@"coverageId"],
                        @"headRevision" : head[@"revision"]
                      };
                    NSMutableDictionary *actual = FSTV3Row(head, identity),
                                        *payload = actual[@"payload"];
                    if (actual[@"sourceVersion"])
                      FSTL3EraseRow(base, scope, actual);
                    else
                      for (NSDictionary *item in payload[@"scopes"])
                        FSTV3Scope(base, scope, item[@"moduleId"], payload[@"accountEpoch"])
                            .erase();
                    payload[@"scopes"] = [NSMutableArray new];
                    payload[@"writes"] = [NSMutableArray new];
                    actual[@"status"] = @"completed";
                    head = FSTV3SaveHead(base, identity.installation, head);
                  }
                }
                [scope recordCleanupConfirmationForDomain:@"storage"
                                          durableHeadJSON:FSTV3JSON(head)
                                                    basis:basis];
                return @{
                  @"status" : @"completed",
                  @"basis" : basis,
                  @"coverageId" : coverage[@"coverageId"],
                  @"headRevision" : head[@"revision"]
                };
              }];
  });
}
- (NSDictionary *)beginCleanupForIdentity:(FoundationResourceIdentityV3 *)identity
                                    fence:(FoundationResourceFenceV3 *)fence
                                   ticket:(NSString *)ticket {
  return [self cleanupIdentity:identity fence:fence ticket:ticket finish:NO];
}
- (NSDictionary *)completeCleanupForIdentity:(FoundationResourceIdentityV3 *)identity
                                       fence:(FoundationResourceFenceV3 *)fence
                                      ticket:(NSString *)ticket {
  return [self cleanupIdentity:identity fence:fence ticket:ticket finish:YES];
}
- (void)closeAndConfirmIdentity:(FoundationResourceIdentityV3 *)identity
                   currentFence:(FoundationResourceFenceV3 *)fence
                  cleanupTicket:(NSString *)ticket {
  [self completeCleanupForIdentity:identity fence:fence ticket:ticket];
}
- (id)observeFence:(FoundationResourceFenceV3 *)fence
              work:(id (^)(NSString *, FoundationResourceSessionScopeV3 *,
                           NSMutableDictionary *))work {
  return FSTV3Locked(^id(NSString *base) {
    return [self authorized:FoundationResourceAuthorizationObservationV3
                   identity:nil
                      fence:fence
                     ticket:nil
                       work:^id(FoundationResourceSessionScopeV3 *scope) {
                         NSMutableDictionary *head =
                             FSTL3ManagedReadHead(base, fence.installation, NO);
                         FSTV3Require(head != nil, @"E_STORAGE_LOST_HEAD");
                         return work(base, scope, head);
                       }];
  });
}
- (NSDictionary *)inspectRetiredWithFence:(FoundationResourceFenceV3 *)fence
                               generation:(uint64_t)generation {
  FSTV3Require(generation <= FSTV3Max, @"E_STORAGE_GENERATION");
  return [self
      observeFence:fence
              work:^id(NSString *, FoundationResourceSessionScopeV3 *scope,
                       NSMutableDictionary *head) {
                NSDictionary *coverage = FSTV3Coverage(head, scope);
                FSTV3Require(generation >= (uint64_t)FoundationResourceUIntV3(
                                               coverage[@"startGeneration"], 0) &&
                                 (int64_t)generation <=
                                     FoundationResourceUIntV3(coverage[@"retiredThrough"], -1),
                             @"E_STORAGE_NOT_RETIRED");
                return @{
                  @"status" : @"retired-covered",
                  @"coverageId" : coverage[@"coverageId"],
                  @"startGeneration" : coverage[@"startGeneration"],
                  @"retiredThrough" : coverage[@"retiredThrough"]
                };
              }];
}
- (NSDictionary *)compactWithFence:(FoundationResourceFenceV3 *)fence {
  return [self observeFence:fence
                       work:^id(NSString *base, FoundationResourceSessionScopeV3 *scope,
                                NSMutableDictionary *head) {
                         if (FSTV3CompactCompleted(head, scope))
                           head = FSTV3SaveHead(base, fence.installation, head);
                         FSTL3Collect(base, scope, head);
                         NSDictionary *coverage = FSTV3Coverage(head, scope);
                         return @{
                           @"status" : @"completed",
                           @"coverageId" : coverage[@"coverageId"],
                           @"retiredThrough" : coverage[@"retiredThrough"],
                           @"liveRecords" : @([head[@"live"] count]),
                           @"legacyRecords" : @([head[@"legacy"] count]),
                           @"headRevision" : head[@"revision"]
                         };
                       }];
}
@end
