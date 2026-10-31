#import "FoundationSessionDebugDomainV3.h"
#import "FoundationSessionDebugTaskV3Internal.h"
#import "FoundationDebugIdentityRegistry.h"
#import "FoundationSessionHostInternal.h"
#import "FoundationSessionNativeServices.h"
#import "FoundationSessionDebugFilesV3.h"

static FoundationResourceIdentityV3 *FSDV3Identity(NSDictionary *v) {
  FDIdentity(v);
  return [[FoundationResourceIdentityV3 alloc]
      initWithInstallation:v[@"installation"]
                     appId:v[@"appId"]
               environment:v[@"environment"]
                 accountId:v[@"accountId"] == NSNull.null ? nil : v[@"accountId"]
                generation:[v[@"generation"] unsignedLongLongValue]];
}
static NSDictionary *FSDV3IdentityJSON(FoundationResourceIdentityV3 *v) {
  return @{
    @"installation" : v.installation,
    @"appId" : v.appId,
    @"environment" : v.environment,
    @"accountId" : v.accountId ?: NSNull.null,
    @"generation" : @(v.generation)
  };
}
static FoundationResourceFenceV3 *FSDV3Fence(NSDictionary *v) {
  FDExact(v,
          @[ @"installation", @"bootId", @"realmId", @"environment", @"generation", @"revision" ]);
  for (NSString *key in @[ @"installation", @"bootId", @"realmId", @"environment" ])
    FDCheck(FDId(v[key]), @"E_INVALID_REQUEST");
  FDCheck(FDInt(v[@"generation"]) && FDInt(v[@"revision"]), @"E_INVALID_REQUEST");
  return [[FoundationResourceFenceV3 alloc]
      initWithInstallation:v[@"installation"]
                    bootId:v[@"bootId"]
                   realmId:v[@"realmId"]
               environment:v[@"environment"]
                generation:[v[@"generation"] unsignedLongLongValue]
                  revision:[v[@"revision"] unsignedLongLongValue]];
}
static NSArray *FSDV3Rows(NSDictionary *h) {
  return [h[@"live"] arrayByAddingObjectsFromArray:h[@"legacy"]];
}
static NSDictionary *FSDV3Row(NSDictionary *h, FoundationResourceIdentityV3 *i) {
  NSDictionary *found = nil;
  for (NSDictionary *r in FSDV3Rows(h))
    if ([r[@"identity"] isEqual:FSDV3IdentityJSON(i)]) {
      FDCheck(!found, @"E_DEBUG_OWNER");
      found = r;
    }
  return found;
}
static NSDictionary *FSDV3Record(NSDictionary *r) {
  return @{
    @"identity" : r[@"identity"],
    @"status" : r[@"status"],
    @"sessions" : r[@"payload"][@"sessions"]
  };
}
static NSDictionary *FSDV3Registry(NSDictionary *h) {
  NSMutableArray *rows = [NSMutableArray new];
  for (NSDictionary *r in FSDV3Rows(h))
    [rows addObject:FSDV3Record(r)];
  return @{
    @"schemaVersion" : @2,
    @"records" : rows,
    @"handoffEscrow" : h[@"references"][@"handoffEscrow"]
  };
}
static NSDictionary *FSDV3Parse(NSString *s) {
  NSData *b = [s dataUsingEncoding:NSUTF8StringEncoding];
  id j = b ? [NSJSONSerialization JSONObjectWithData:b
                                             options:NSJSONReadingMutableContainers
                                               error:nil]
           : nil;
  FDCheck([j isKindOfClass:NSDictionary.class], @"E_DEBUG_IDENTITY_UNAVAILABLE");
  return j;
}
static NSString *FSDV3JSON(NSDictionary *v) {
  return [[NSString alloc] initWithData:FDJSON(v) encoding:NSUTF8StringEncoding];
}
static NSDictionary *FSDV3Head(FoundationResourceSessionScopeV3 *s) {
  return FSDV3Parse([s readEmbeddedDomainHeadForDomain:@"debug"]);
}
static NSDictionary *FSDV3Command(FoundationResourceSessionScopeV3 *s, NSDictionary *c) {
  return FSDV3Parse([s applyEmbeddedDomainCommandForDomain:@"debug" commandJSON:FSDV3JSON(c)]);
}
static NSDictionary *FSDV3Receipt(NSDictionary *r, NSString *status) {
  NSMutableDictionary *result = [@{
    @"protocolVersion" : @2,
    @"identity" : r[@"identity"],
    @"status" : status
  } mutableCopy];
  for (NSString *k in
       @[ @"debugSessionId", @"namespace", @"stage", @"journal", @"target", @"quarantine" ])
    if (r[k])
      result[k] = r[k];
  return result;
}

@implementation FoundationSessionDebugDomainV3 {
  FoundationSessionResourceAuthorityV3 *_authority;
  id<FoundationSessionDebugPhysicalRuntimeV3> _runtime;
  BOOL _internalHost;
  NSLock *_taskLock;
  NSMutableSet<FoundationSessionDebugTaskV3 *> *_tasks;
  NSMutableSet<NSString *> *_executedScripts;
}
- (instancetype)initWithAuthority:(FoundationSessionResourceAuthorityV3 *)authority
                          runtime:(id<FoundationSessionDebugPhysicalRuntimeV3>)runtime {
  NSParameterAssert(authority && runtime);
  if ((self = [super init])) {
    _taskLock = [NSLock new];
    _tasks = [NSMutableSet new];
    _executedScripts = [NSMutableSet new];
    _authority = authority;
    _runtime = runtime;
    id flag = NSBundle.mainBundle.infoDictionary[@"FoundationInternalHost"];
    _internalHost = ([flag isKindOfClass:NSNumber.class] && [flag boolValue]) ||
                    ([flag isKindOfClass:NSString.class] && [flag isEqual:@"YES"]);
  }
  return self;
}
- (FoundationSessionDebugTaskV3 *)admitHostModule:(NSString *)moduleId
                                        sessionId:(NSString *)sessionId
                                   cancelAndDrain:(dispatch_block_t)cancelAndDrain {
  FDCheck(_internalHost && FDId(sessionId), @"E_NOT_INTERNAL");
  return [_authority
      withCurrentDebugHostModule:moduleId
                            work:^id(FoundationResourceSessionScopeV3 *scope) {
                              [self->_taskLock lock];
                              BOOL room = self->_tasks.count < 128;
                              [self->_taskLock unlock];
                              FDCheck(room, @"E_DEBUG_CAPACITY");
                              FoundationResourceIdentityV3 *identity = scope.identity;
                              FoundationResourceFenceV3 *fence = scope.fence;
                              FoundationSessionDebugTaskV3 *task = [[FoundationSessionDebugTaskV3
                                  alloc] initWithIdentity:identity
                                  fence:fence
                                  moduleId:moduleId
                                  sessionId:sessionId
                                  authorize:^(dispatch_block_t work) {
                                    [self->_authority
                                        withCurrentIdentity:identity
                                                      fence:fence
                                                       work:^id(FoundationResourceSessionScopeV3
                                                                    *fresh) {
                                                         [fresh
                                                             requireCurrentProducerForDomain:
                                                                 @"debug"
                                                                                    moduleId:
                                                                                        moduleId];
                                                         work();
                                                         return NSNull.null;
                                                       }];
                                  }
                                  cancelAndDrain:cancelAndDrain
                                  released:^(FoundationSessionDebugTaskV3 *t) {
                                    [self->_taskLock lock];
                                    [self->_tasks removeObject:t];
                                    [self->_taskLock unlock];
                                  }];
                              [self->_taskLock lock];
                              [self->_tasks addObject:task];
                              [self->_taskLock unlock];
                              return task;
                            }];
}
- (dispatch_block_t)ownCancellationForIdentity:(FoundationResourceIdentityV3 *)identity {
  [_taskLock lock];
  NSMutableArray *captured = [NSMutableArray new];
  for (FoundationSessionDebugTaskV3 *t in _tasks)
    if ([FSDV3IdentityJSON(t.identity) isEqual:FSDV3IdentityJSON(identity)])
      [captured addObject:t];
  [_taskLock unlock];
  return [^{
    for (FoundationSessionDebugTaskV3 *t in captured)
      [t cancel];
  } copy];
}
- (NSString *)domain {
  return @"debug";
}
- (NSString *)inspectHeadForInstallation:(NSString *)installation {
  return [_authority inspectDebugHeadForInstallation:installation];
}
- (void)enrollCurrentIdentity:(FoundationResourceIdentityV3 *)identity
                        fence:(FoundationResourceFenceV3 *)fence {
  @synchronized(self) {
    [_runtime withModuleLock:^id {
      return [self->_authority
          withEnrollmentIdentity:identity
                           fence:fence
                            work:^id(FoundationResourceSessionScopeV3 *scope) {
                              NSDictionary *before = FSDV3Head(scope);
                              [self->_runtime validateInventory:FSDV3Registry(before)];
                              NSString *coverage =
                                  before[@"environments"][identity.environment][@"coverageId"]
                                      ?: [@"debug-" stringByAppendingString:NSUUID.UUID.UUIDString];
                              NSString *after =
                                  [scope applyEmbeddedDomainCommandForDomain:@"debug"
                                                                 commandJSON:FSDV3JSON(@{
                                                                   @"kind" : @"enroll",
                                                                   @"coverageId" : coverage
                                                                 })];
                              [scope recordEnrollmentForDomain:@"debug" durableHeadJSON:after];
                              return NSNull.null;
                            }];
    }];
  }
}
- (void)admitCandidateIdentity:(FoundationResourceIdentityV3 *)identity
                  currentFence:(FoundationResourceFenceV3 *)fence
              transitionTicket:(NSString *)ticket {
  @synchronized(self) {
    [_authority withCandidateIdentity:identity
                         currentFence:fence
                     transitionTicket:ticket
                                 work:^id(FoundationResourceSessionScopeV3 *scope) {
                                   NSString *after = [scope
                                       applyEmbeddedDomainCommandForDomain:@"debug"
                                                               commandJSON:@"{\"kind\":\"admit\"}"];
                                   [scope recordAdmissionForDomain:@"debug" durableHeadJSON:after];
                                   return NSNull.null;
                                 }];
  }
}
- (void)closeAndConfirmIdentity:(FoundationResourceIdentityV3 *)identity
                   currentFence:(FoundationResourceFenceV3 *)fence
                  cleanupTicket:(NSString *)ticket {
  @synchronized(self) {
    dispatch_block_t cancel = [_authority
        withCleanupIdentity:identity
               currentFence:fence
              cleanupTicket:ticket
                       work:^id(FoundationResourceSessionScopeV3 *scope) {
                         if ([scope cachedCleanupConfirmationForDomain:@"debug"])
                           return nil;
                         NSDictionary *head = FSDV3Command(scope, @{@"kind" : @"retire"}),
                                      *row = FSDV3Row(head, identity);
                         dispatch_block_t native = [self ownCancellationForIdentity:identity];
                         dispatch_block_t physical =
                             row && ![row[@"status"] isEqual:@"completed"]
                                 ? [self->_runtime captureCancellationForRecord:FSDV3Record(row)]
                                 : ^{
                                   };
                         return [^{
                           native();
                           physical();
                         } copy];
                       }];
    // Cancellation occurs before waiting for the real downloader's module lock.
    if (!cancel)
      return;
    cancel();
    [_runtime withModuleLock:^id {
      return [self->_authority
          withCleanupIdentity:identity
                 currentFence:fence
                cleanupTicket:ticket
                         work:^id(FoundationResourceSessionScopeV3 *scope) {
                           if ([scope cachedCleanupConfirmationForDomain:@"debug"])
                             return NSNull.null;
                           NSDictionary *head = FSDV3Head(scope), *row = FSDV3Row(head, identity);
                           NSString *basis = nil;
                           if (row && ![row[@"status"] isEqual:@"completed"]) {
                             FDCheck([row[@"status"] isEqual:@"retiring"], @"E_CLEANUP_REQUIRED");
                             NSDictionary *record = FSDV3Record(row);
                             for (NSDictionary *s in record[@"sessions"])
                               FDCheck(![s[@"executionRealmId"] isEqual:scope.fence.realmId],
                                       @"E_RESTART_REQUIRED");
                             NSDictionary *all = FSDV3Registry(head);
                             [self->_runtime validateInventory:all];
                             [self->_runtime cleanupAndVerifyRegistry:all record:record];
                             FSDV3Command(scope, @{
                               @"kind" : @"debug-clear-retired",
                               @"expectedRevision" : head[@"revision"]
                             });
                             head = FSDV3Command(scope, @{@"kind" : @"finish"});
                             basis = @"physical";
                           } else {
                             NSDictionary *coverage = head[@"environments"][identity.environment];
                             FDCheck(coverage != nil, @"E_DOMAIN_NOT_ENROLLED");
                             if ((long long)identity.generation <=
                                 [coverage[@"retiredThrough"] longLongValue])
                               basis = @"retired-range";
                             else {
                               FDCheck(identity.generation >=
                                           [coverage[@"startGeneration"] unsignedLongLongValue],
                                       @"E_DOMAIN_NOT_ENROLLED");
                               basis = row ? @"physical" : @"covered-empty";
                             }
                           }
                           [scope recordCleanupConfirmationForDomain:@"debug"
                                                     durableHeadJSON:FSDV3JSON(head)
                                                               basis:basis];
                           return NSNull.null;
                         }];
    }];
  }
}
- (id)withCurrentOwnerModule:(NSString *)moduleId
                   sessionId:(NSString *)sessionId
                        work:(id (^)(void))work {
  FDCheck(_internalHost, @"E_NOT_INTERNAL");
  return [_authority withCurrentDebugOwnerModule:moduleId
                                       sessionId:sessionId
                                            work:^id(FoundationResourceSessionScopeV3 *s) {
                                              return work();
                                            }];
}

- (NSDictionary *)operateMethod:(NSString *)method input:(NSDictionary *)raw {
  @synchronized(self) {
    NSDictionary *names = @{
      @"prepareIdentity" : @"prepare",
      @"registerIdentitySession" : @"register",
      @"registerIdentityStage" : @"stage",
      @"registerIdentityRepair" : @"repair",
      @"markIdentityExecuting" : @"executing",
      @"beginIdentityCleanup" : @"begin",
      @"completeIdentityCleanup" : @"complete",
      @"registerIdentityHandoff" : @"handoff",
      @"clearIdentityHandoff" : @"clear",
      @"consumeIdentityHandoff" : @"consume"
    };
    method = names[method] ?: method;
    NSDictionary *extra = @{
      @"prepare" : @[ @"fence" ],
      @"register" : @[ @"fence", @"debugSessionId", @"moduleId", @"namespace", @"owner" ],
      @"stage" : @[ @"fence", @"debugSessionId", @"moduleId", @"namespace", @"stage" ],
      @"repair" : @[
        @"fence", @"debugSessionId", @"moduleId", @"namespace", @"journal", @"stage", @"target",
        @"quarantine"
      ],
      @"executing" : @[ @"fence", @"debugSessionId", @"moduleId", @"namespace" ],
      @"handoff" : @[
        @"fence", @"debugSessionId", @"moduleId", @"namespace", @"owner", @"link", @"digest",
        @"expiresAt"
      ],
      @"clear" : @[ @"fence", @"debugSessionId", @"moduleId", @"namespace", @"owner", @"digest" ],
      @"consume" : @[ @"fence", @"owner" ],
      @"begin" : @[],
      @"complete" : @[]
    };
    FDCheck(extra[method] != nil, @"E_INVALID_REQUEST");
    FDExact(raw,
            [@[ @"protocolVersion", @"identity" ] arrayByAddingObjectsFromArray:extra[method]]);
    FDCheck(FDInt(raw[@"protocolVersion"]) && [raw[@"protocolVersion"] isEqual:@2],
            @"E_INVALID_REQUEST");
    NSDictionary *request = FDCopy(raw);
    FoundationResourceIdentityV3 *target = FSDV3Identity(request[@"identity"]);
    if ([@[ @"register", @"stage", @"repair", @"executing", @"handoff", @"consume", @"clear" ]
            containsObject:method])
      FDCheck(_internalHost, @"E_NOT_INTERNAL");
    if ([@[ @"begin", @"complete" ] containsObject:method]) {
      NSDictionary *initial = FSDV3Parse([self inspectHeadForInstallation:target.installation]),
                   *old = FSDV3Row(initial, target);
      if ([old[@"status"] isEqual:@"completed"])
        return FSDV3Receipt(request, @"completed");
      if ([method isEqual:@"begin"]) {
        dispatch_block_t cancel = [_authority
            withDebugCleanupIdentity:target
                                work:^id(FoundationResourceSessionScopeV3 *scope) {
                                  NSDictionary *h = FSDV3Command(scope, @{@"kind" : @"retire"}),
                                               *r = FSDV3Row(h, target);
                                  dispatch_block_t native =
                                      [self ownCancellationForIdentity:target];
                                  dispatch_block_t physical =
                                      r && ![r[@"status"] isEqual:@"completed"]
                                          ? [self->_runtime
                                                captureCancellationForRecord:FSDV3Record(r)]
                                          : ^{
                                            };
                                  return [^{
                                    native();
                                    physical();
                                  } copy];
                                }];
        cancel();
        return FSDV3Receipt(request, @"pending");
      }
      NSArray *binding =
          [_authority withDebugCleanupIdentity:target
                                          work:^id(FoundationResourceSessionScopeV3 *scope) {
                                            FDCheck(scope.ticket != nil, @"E_CLEANUP_REQUIRED");
                                            return @[ scope.fence, scope.ticket ];
                                          }];
      @try {
        [self closeAndConfirmIdentity:target currentFence:binding[0] cleanupTicket:binding[1]];
      } @catch (NSException *e) {
        if ([e.reason isEqual:@"E_RESTART_REQUIRED"])
          return FSDV3Receipt(request, @"restart-required");
        @throw;
      }
      return FSDV3Receipt(request, @"completed");
    }
    return [_authority
        withCurrentIdentity:target
                      fence:FSDV3Fence(request[@"fence"])
                       work:^id(FoundationResourceSessionScopeV3 *scope) {
                         NSDictionary *before = FSDV3Head(scope);
                         NSDictionary *r = FSDV3Row(before, target);
                         if ([method isEqual:@"prepare"]) {
                           FoundationResourceEnrollmentV3 *e = [scope enrollmentForDomain:@"debug"];
                           FDCheck(e && target.generation >= e.startGeneration &&
                                       (long long)target.generation > scope.producerClosedThrough &&
                                       (!r || [r[@"status"] isEqual:@"prepared"]),
                                   @"E_RESOURCE_RETIRED");
                           return FSDV3Receipt(request, @"prepared");
                         }
                         if ([method isEqual:@"consume"] &&
                             before[@"references"][@"handoffEscrow"] == NSNull.null) {
                           FDOwner(request[@"owner"]);
                           [scope requireCurrentProducerForDomain:@"debug"
                                                         moduleId:request[@"owner"][@"moduleId"]];
                           NSMutableDictionary *empty =
                               [FSDV3Receipt(request, @"empty") mutableCopy];
                           empty[@"handoff"] = NSNull.null;
                           return empty;
                         }
                         NSDictionary *owner = request[@"owner"];
                         if (!owner) {
                           for (NSDictionary *s in r[@"payload"][@"sessions"])
                             if ([s[@"debugSessionId"] isEqual:request[@"debugSessionId"]] &&
                                 [s[@"moduleId"] isEqual:request[@"moduleId"]] &&
                                 [s[@"namespace"] isEqual:request[@"namespace"]]) {
                               FDCheck(!owner, @"E_DEBUG_OWNER");
                               owner = s[@"owner"];
                             }
                           FDCheck(owner != nil, @"E_DEBUG_OWNER");
                         }
                         FDOwner(owner);
                         [scope requireCurrentProducerForDomain:@"debug"
                                                       moduleId:owner[@"moduleId"]];
                         NSString *operation = @{
                           @"register" : @"debug-session",
                           @"stage" : @"debug-stage",
                           @"repair" : @"debug-repair",
                           @"executing" : @"debug-executing",
                           @"handoff" : @"debug-handoff",
                           @"consume" : @"debug-consume-handoff",
                           @"clear" : @"debug-clear-handoff"
                         }[method];
                         NSMutableDictionary *command = [@{@"kind" : operation} mutableCopy];
                         for (NSString *k in request)
                           if (![@[ @"protocolVersion", @"identity", @"fence" ] containsObject:k])
                             command[k] = request[k];
                         id escrow = before[@"references"][@"handoffEscrow"];
                         NSDictionary *after = FSDV3Command(scope, command);
                         NSMutableDictionary *result =
                             [FSDV3Receipt(request, [method isEqual:@"executing"] ? @"executing"
                                                    : [method isEqual:@"clear"]   ? @"cleared"
                                                    : [method isEqual:@"consume"] ? @"empty"
                                                                                  : @"registered")
                                 mutableCopy];
                         if ([method isEqual:@"consume"]) {
                           BOOL registered = NO;
                           for (NSDictionary *s in FSDV3Row(after, target)[@"payload"][@"sessions"])
                             if ([s[@"debugSessionId"] isEqual:escrow == NSNull.null
                                                                   ? nil
                                                                   : escrow[@"debugSessionId"]] &&
                                 [s[@"owner"] isEqual:owner] &&
                                 [s[@"creatorRealmId"] isEqual:scope.fence.realmId])
                               registered = YES;
                           if (escrow != NSNull.null && registered &&
                               [escrow[@"eligibleIdentity"] isEqual:FSDV3IdentityJSON(target)] &&
                               [escrow[@"expiresAt"] unsignedLongLongValue] >
                                   (uint64_t)(NSDate.date.timeIntervalSince1970 * 1000)) {
                             result[@"status"] = @"consumed";
                             result[@"handoff"] = [escrow dictionaryWithValuesForKeys:@[
                               @"debugSessionId", @"moduleId", @"namespace", @"link", @"digest",
                               @"expiresAt"
                             ]];
                           } else
                             result[@"handoff"] = NSNull.null;
                         }
                         return result;
                       }];
  }
}
- (NSDictionary *)cleanupPlan:(NSDictionary *)input {
  FDExact(input, @[ @"protocolVersion", @"identity" ]);
  FDCheck(FDInt(input[@"protocolVersion"]) && [input[@"protocolVersion"] isEqual:@2],
          @"E_INVALID_REQUEST");
  FoundationResourceIdentityV3 *target = FSDV3Identity(input[@"identity"]);
  NSDictionary *h = FSDV3Parse([self inspectHeadForInstallation:target.installation]),
               *r = FSDV3Row(h, target);
  if ([r[@"status"] isEqual:@"completed"])
    return @{@"record" : FSDV3Record(r), @"registry" : FSDV3Registry(h), @"status" : @"completed"};
  return [_authority withDebugCleanupIdentity:target
                                         work:^id(FoundationResourceSessionScopeV3 *scope) {
                                           NSDictionary *head = FSDV3Head(scope),
                                                        *row = FSDV3Row(head, target);
                                           FDCheck(row && ![row[@"status"] isEqual:@"prepared"],
                                                   @"E_CLEANUP_REQUIRED");
                                           return @{
                                             @"record" : FSDV3Record(row),
                                             @"registry" : FSDV3Registry(head),
                                             @"status" : row[@"status"]
                                           };
                                         }];
}
- (id)withCleanupPlan:(NSDictionary *)input work:(id (^)(NSDictionary *))work {
  FDExact(input, @[ @"protocolVersion", @"identity" ]);
  FDCheck(FDInt(input[@"protocolVersion"]) && [input[@"protocolVersion"] isEqual:@2],
          @"E_INVALID_REQUEST");
  FoundationResourceIdentityV3 *target = FSDV3Identity(input[@"identity"]);
  return [_authority withDebugCleanupIdentity:target
                                         work:^id(FoundationResourceSessionScopeV3 *scope) {
                                           NSDictionary *row = FSDV3Row(FSDV3Head(scope), target);
                                           FDCheck(row && ![row[@"status"] isEqual:@"prepared"],
                                                   @"E_CLEANUP_REQUIRED");
                                           return work(FSDV3Record(row));
                                         }];
}
- (id)executeScript:(NSDictionary *)request
       assertCaller:(dispatch_block_t)assertCaller
            prepare:(FoundationDebugScriptPrepareV3)prepare {
  FDCheck(_internalHost, @"E_NOT_INTERNAL");
  FDExact(request, @[
    @"protocolVersion", @"identity", @"fence", @"debugSessionId", @"moduleId", @"namespace",
    @"artifactId", @"relativePath"
  ]);
  FDCheck(FDInt(request[@"protocolVersion"]) && [request[@"protocolVersion"] isEqual:@3],
          @"E_INVALID_REQUEST");
  FDNamespace(request);
  NSString *artifact = request[@"artifactId"], *relative = request[@"relativePath"];
  FDCheck(FDMatch(artifact, @"^sha256:[a-f0-9]{64}$"), @"E_INVALID_REQUEST");
  FSDFilePortableV3(relative);
  FDCheck([relative hasSuffix:@".js"] || [relative hasSuffix:@".bundle"], @"E_DEBUG_SCRIPT_FORMAT");
  FoundationResourceIdentityV3 *identity = FSDV3Identity(request[@"identity"]);
  FoundationResourceFenceV3 *fence = FSDV3Fence(request[@"fence"]);
  NSDictionary * (^owned)(FoundationResourceSessionScopeV3 *) =
      ^NSDictionary *(FoundationResourceSessionScopeV3 *scope) {
        assertCaller();
        NSDictionary *found = nil;
        for (NSDictionary *s in [self currentSessions:scope])
          if ([s[@"namespace"] isEqual:request[@"namespace"]] &&
              [s[@"moduleId"] isEqual:request[@"moduleId"]] &&
              [s[@"debugSessionId"] isEqual:request[@"debugSessionId"]]) {
            FDCheck(!found, @"E_DEBUG_OWNER");
            found = s;
          }
        FDCheck(found != nil, @"E_DEBUG_OWNER");
        [scope requireCurrentProducerForDomain:@"debug" moduleId:found[@"owner"][@"moduleId"]];
        return FDCopy(found);
      };
  NSDictionary *initial =
      [_authority withCurrentIdentity:identity
                                fence:fence
                                 work:^id(FoundationResourceSessionScopeV3 *scope) {
                                   return owned(scope);
                                 }];
  FoundationDebugScriptEvaluationV3 evaluate = [_runtime
      withModuleAccess:nil
                  work:^id(dispatch_block_t held) {
                    [self->_authority
                        withCurrentIdentity:identity
                                      fence:fence
                                       work:^id(FoundationResourceSessionScopeV3 *scope) {
                                         held();
                                         FDCheck([initial isEqual:owned(scope)], @"E_DEBUG_OWNER");
                                         return NSNull.null;
                                       }];
                    NSString *path =
                        [NSString stringWithFormat:@"installed/%@/%@/%@", request[@"namespace"],
                                                   [artifact substringFromIndex:7], relative];
                    FoundationDebugScriptEvaluationV3 result = prepare(path, held);
                    held();
                    return result;
                  }];
  [_authority
      withCurrentIdentity:identity
                    fence:fence
                     work:^id(FoundationResourceSessionScopeV3 *scope) {
                       FDCheck([initial isEqual:owned(scope)], @"E_DEBUG_OWNER");
                       NSString *prefix =
                                    [NSString stringWithFormat:@"%@\n%@\n", scope.fence.bootId,
                                                               scope.fence.realmId],
                                *key = [prefix stringByAppendingFormat:@"%@\n%@\n%@",
                                                                       request[@"namespace"],
                                                                       artifact, relative];
                       @synchronized(self->_executedScripts) {
                         for (NSString *old in self->_executedScripts.copy)
                           if (![old hasPrefix:prefix])
                             [self->_executedScripts removeObject:old];
                         FDCheck(![self->_executedScripts containsObject:key],
                                 @"E_DEBUG_SCRIPT_CONSUMED");
                         FDCheck(self->_executedScripts.count < 4096, @"E_DEBUG_CAPACITY");
                         FSDV3Command(scope, @{
                           @"kind" : @"debug-executing",
                           @"debugSessionId" : request[@"debugSessionId"],
                           @"moduleId" : request[@"moduleId"],
                           @"namespace" : request[@"namespace"]
                         });
                         [self->_executedScripts addObject:key];
                       }
                       return NSNull.null;
                     }];
  assertCaller();
  return evaluate();
}
- (NSDictionary *)coverage:(FoundationResourceSessionScopeV3 *)scope
                      head:(NSDictionary *)head
               environment:(NSString *)environment {
  NSDictionary *slot = head[@"environments"][environment];
  FoundationResourceEnrollmentV3 *entry = [scope enrollmentForDomain:@"debug"];
  FDCheck(slot && entry && [slot[@"coverageId"] isEqual:entry.coverageId] &&
              [entry.environment isEqual:environment] &&
              [slot[@"startGeneration"] unsignedLongLongValue] == entry.startGeneration,
          @"E_DOMAIN_NOT_ENROLLED");
  return slot;
}
- (NSDictionary *)lifecycle:(NSString *)operation input:(NSDictionary *)input {
  @synchronized(self) {
    FDCheck(FDInt(input[@"protocolVersion"]) && [input[@"protocolVersion"] isEqual:@3],
            @"E_INVALID_REQUEST");
    NSMutableDictionary *result;
    if ([operation isEqual:@"capabilities"]) {
      FDExact(input, @[ @"protocolVersion" ]);
      return @{
        @"protocolVersion" : @3,
        @"domain" : @"debug",
        @"coverageRetirement" : @1,
        @"recoverableCommit" : @1,
        @"nativeProducerGate" : @YES
      };
    }
    FDCheck([input[@"domain"] isEqual:@"debug"], @"E_INVALID_REQUEST");
    if ([operation isEqual:@"admit"]) {
      FDExact(input, @[ @"protocolVersion", @"domain", @"target", @"candidate" ]);
      FDCheck([input[@"target"] isEqual:@"candidate"], @"E_INVALID_REQUEST");
      NSDictionary *candidate = input[@"candidate"];
      FDExact(candidate,
              @[ @"protocolVersion", @"identity", @"currentFence", @"transitionTicket" ]);
      FDCheck(FDInt(candidate[@"protocolVersion"]) && [candidate[@"protocolVersion"] isEqual:@3] &&
                  FDId(candidate[@"transitionTicket"]),
              @"E_INVALID_REQUEST");
      result = [_authority
          withCandidateIdentity:FSDV3Identity(candidate[@"identity"])
                   currentFence:FSDV3Fence(candidate[@"currentFence"])
               transitionTicket:candidate[@"transitionTicket"]
                           work:^id(FoundationResourceSessionScopeV3 *scope) {
                             NSDictionary *head = FSDV3Command(scope, @{@"kind" : @"admit"}),
                                          *slot = [self coverage:scope
                                                            head:head
                                                     environment:scope.identity.environment];
                             [scope recordAdmissionForDomain:@"debug"
                                             durableHeadJSON:FSDV3JSON(head)];
                             return [@{
                               @"status" : @"admitted",
                               @"coverageId" : slot[@"coverageId"],
                               @"headRevision" : head[@"revision"]
                             } mutableCopy];
                           }];
    } else if ([operation isEqual:@"begin"] || [operation isEqual:@"complete"]) {
      FDExact(input, @[
        @"protocolVersion", @"domain", @"previousIdentity", @"currentFence", @"cleanupTicket"
      ]);
      FDCheck(FDId(input[@"cleanupTicket"]), @"E_INVALID_REQUEST");
      FoundationResourceIdentityV3 *identity = FSDV3Identity(input[@"previousIdentity"]);
      FoundationResourceFenceV3 *fence = FSDV3Fence(input[@"currentFence"]);
      NSString *ticket = input[@"cleanupTicket"];
      __block BOOL restart = NO;
      if ([operation isEqual:@"begin"]) {
        dispatch_block_t cancel = [_authority
            withCleanupIdentity:identity
                   currentFence:fence
                  cleanupTicket:ticket
                           work:^id(FoundationResourceSessionScopeV3 *scope) {
                             NSDictionary *h = FSDV3Command(scope, @{@"kind" : @"retire"}),
                                          *r = FSDV3Row(h, identity);
                             dispatch_block_t native = [self ownCancellationForIdentity:identity];
                             dispatch_block_t physical =
                                 r && ![r[@"status"] isEqual:@"completed"]
                                     ? [self->_runtime captureCancellationForRecord:FSDV3Record(r)]
                                     : (dispatch_block_t) ^ {};
                             return [^{
                               native();
                               physical();
                             } copy];
                           }];
        cancel();
      } else {
        @try {
          [self closeAndConfirmIdentity:identity currentFence:fence cleanupTicket:ticket];
        } @catch (NSException *error) {
          if ([error.reason isEqual:@"E_RESTART_REQUIRED"])
            restart = YES;
          else
            @throw;
        }
      }
      result = [_authority
          withCleanupIdentity:identity
                 currentFence:fence
                cleanupTicket:ticket
                         work:^id(FoundationResourceSessionScopeV3 *scope) {
                           NSDictionary *h = FSDV3Head(scope),
                                        *slot = [self coverage:scope
                                                          head:h
                                                   environment:identity.environment];
                           FoundationResourceNativeConfirmationV3 *proof =
                               [scope cachedCleanupConfirmationForDomain:@"debug"];
                           return [@{
                             @"status" : proof ? @"completed"
                             : restart         ? @"restart-required"
                                               : @"pending",
                             @"coverageId" : slot[@"coverageId"],
                             @"headRevision" : proof ? @(proof.headRevision) : h[@"revision"],
                             @"basis" : proof ? proof.basis : NSNull.null
                           } mutableCopy];
                         }];
    } else if ([operation isEqual:@"inspect"] || [operation isEqual:@"compact"]) {
      FDExact(input, [operation isEqual:@"inspect"]
                         ? @[ @"protocolVersion", @"domain", @"fence", @"generation" ]
                         : @[ @"protocolVersion", @"domain", @"fence" ]);
      FoundationResourceFenceV3 *fence = FSDV3Fence(input[@"fence"]);
      result = [_authority
          withObservationFence:fence
                          work:^id(FoundationResourceSessionScopeV3 *scope) {
                            NSDictionary *h = FSDV3Head(scope),
                                         *slot = [self coverage:scope
                                                           head:h
                                                    environment:scope.identity.environment];
                            int64_t start = [slot[@"startGeneration"] longLongValue],
                                    old = [slot[@"retiredThrough"] longLongValue];
                            if ([operation isEqual:@"inspect"]) {
                              FDCheck(FDInt(input[@"generation"]), @"E_INVALID_REQUEST");
                              int64_t generation = [input[@"generation"] longLongValue];
                              FDCheck(generation >= start && generation <= old &&
                                          generation <= scope.producerClosedThrough,
                                      @"E_DEBUG_NOT_RETIRED");
                              return [@{
                                @"status" : @"retired-covered",
                                @"coverageId" : slot[@"coverageId"],
                                @"startGeneration" : @(start),
                                @"retiredThrough" : @(old)
                              } mutableCopy];
                            }
                            int64_t through = scope.producerClosedThrough;
                            NSMutableArray *pins = [scope.retainedPins mutableCopy];
                            [self->_taskLock lock];
                            for (FoundationSessionDebugTaskV3 *task in self->_tasks)
                              [pins addObject:task.identity];
                            [self->_taskLock unlock];
                            for (FoundationResourceIdentityV3 *pin in pins)
                              if ([pin.environment isEqual:scope.identity.environment] &&
                                  (int64_t)pin.generation >= start &&
                                  (int64_t)pin.generation <= through)
                                through = (int64_t)pin.generation - 1;
                            for (NSDictionary *row in FSDV3Rows(h)) {
                              NSDictionary *identity = row[@"identity"];
                              int64_t generation = [identity[@"generation"] longLongValue];
                              if ([identity[@"environment"] isEqual:scope.identity.environment] &&
                                  generation >= start && generation <= through &&
                                  ![row[@"status"] isEqual:@"completed"])
                                through = generation - 1;
                            }
                            through = MAX(old, through);
                            h = FSDV3Command(
                                scope,
                                @{@"kind" : @"compact",
                                  @"retiredThrough" : @(through)});
                            return [@{
                              @"status" : through < scope.producerClosedThrough ? @"deferred"
                                                                                : @"completed",
                              @"coverageId" : slot[@"coverageId"],
                              @"retiredThrough" : @(through),
                              @"headRevision" : h[@"revision"],
                              @"liveRecords" : @([h[@"live"] count]),
                              @"legacyRecords" : @([h[@"legacy"] count])
                            } mutableCopy];
                          }];
    } else {
      FDCheck(NO, @"E_INVALID_REQUEST");
      return nil;
    }
    for (NSString *key in input)
      if (!result[key])
        result[key] = input[key];
    return result;
  }
}
- (NSArray *)currentSessions:(FoundationResourceSessionScopeV3 *)scope {
  return FSDFilesSessionsV3(FSDV3Head(scope), FSDV3IdentityJSON(scope.identity),
                            scope.fence.realmId);
}
- (id)moduleFile:(NSDictionary *)raw assertCaller:(dispatch_block_t)assertCaller {
  FDCheck(_internalHost, @"E_NOT_INTERNAL");
  NSDictionary *request = FSDFileRequestV3(raw);
  FoundationResourceIdentityV3 *identity = FSDV3Identity(request[@"identity"]);
  FoundationResourceFenceV3 *fence = FSDV3Fence(request[@"fence"]);
  NSString *token = request[@"moduleLockToken"] == NSNull.null ? nil : request[@"moduleLockToken"],
           *operation = request[@"operation"];
  return [_runtime
      withModuleAccess:token
                  work:^id(dispatch_block_t held) {
                    NSArray * (^allowed)(FoundationResourceSessionScopeV3 *) =
                        ^NSArray *(FoundationResourceSessionScopeV3 *scope) {
                          assertCaller();
                          held();
                          NSArray *sessions = [self currentSessions:scope];
                          for (NSString *module in FSDFileAuthorizeV3(sessions, request))
                            [scope requireCurrentProducerForDomain:@"debug" moduleId:module];
                          return sessions;
                        };
                    if ([@[ @"readText", @"inspectFile", @"listChildren", @"fileUrl" ]
                            containsObject:operation]) {
                      [self->_authority
                          withCurrentIdentity:identity
                                        fence:fence
                                         work:^id(FoundationResourceSessionScopeV3 *scope) {
                                           allowed(scope);
                                           return NSNull.null;
                                         }];
                      id output = [self->_runtime fileOperation:operation input:request];
                      return [self->_authority
                          withCurrentIdentity:identity
                                        fence:fence
                                         work:^id(FoundationResourceSessionScopeV3 *scope) {
                                           NSArray *sessions = allowed(scope);
                                           held();
                                           return [operation isEqual:@"listChildren"]
                                                      ? FSDFileFilterV3(sessions, request[@"path"],
                                                                        output)
                                                      : output;
                                         }];
                    }
                    return [self->_authority
                        withCurrentIdentity:identity
                                      fence:fence
                                       work:^id(FoundationResourceSessionScopeV3 *scope) {
                                         allowed(scope);
                                         id output = [self->_runtime fileOperation:operation
                                                                             input:request];
                                         held();
                                         return output;
                                       }];
                  }];
}
- (NSDictionary *)receiveTransfer:(NSDictionary *)request
                     assertCaller:(dispatch_block_t)assertCaller {
  FDCheck(_internalHost, @"E_NOT_INTERNAL");
  FDExact(request, @[
    @"protocolVersion", @"identity", @"fence", @"debugSessionId", @"moduleId", @"namespace",
    @"stage", @"relativePath", @"transferHandle", @"moduleLockToken"
  ]);
  FDCheck(FDInt(request[@"protocolVersion"]) && [request[@"protocolVersion"] isEqual:@3],
          @"E_INVALID_REQUEST");
  FDNamespace(request);
  FDStage(request[@"stage"]);
  FSDFilePortableV3(request[@"relativePath"]);
  FDCheck(FDMatch(request[@"transferHandle"], @"^net3:[0-9a-f-]{36}$") &&
              FDMatch(request[@"moduleLockToken"], @"^[0-9a-fA-F-]{36}$"),
          @"E_INVALID_REQUEST");
  FoundationResourceIdentityV3 *identity = FSDV3Identity(request[@"identity"]);
  FoundationResourceFenceV3 *fence = FSDV3Fence(request[@"fence"]);
  NSString *stage = request[@"stage"], *relative = request[@"relativePath"];
  NSDictionary * (^owned)(FoundationResourceSessionScopeV3 *) =
      ^NSDictionary *(FoundationResourceSessionScopeV3 *scope) {
        assertCaller();
        NSDictionary *found = nil;
        for (NSDictionary *session in [self currentSessions:scope])
          if ([session[@"debugSessionId"] isEqual:request[@"debugSessionId"]] &&
              [session[@"moduleId"] isEqual:request[@"moduleId"]] &&
              [session[@"namespace"] isEqual:request[@"namespace"]]) {
            FDCheck(!found, @"E_DEBUG_OWNER");
            found = session;
          }
        FDCheck(found && [found[@"stages"] containsObject:stage], @"E_DEBUG_OWNER");
        [scope requireCurrentProducerForDomain:@"debug" moduleId:found[@"owner"][@"moduleId"]];
        return FDCopy(found);
      };
  NSDictionary *initial =
      [_authority withCurrentIdentity:identity
                                fence:fence
                                 work:^id(FoundationResourceSessionScopeV3 *scope) {
                                   return owned(scope);
                                 }];
  return [_runtime
      withTransferReadIdentity:identity
                         fence:fence
                      moduleId:initial[@"owner"][@"moduleId"]
                        handle:request[@"transferHandle"]
                          work:^id(NSInputStream *input, uint64_t size, NSString *hash) {
                            return [self->_runtime
                                withModuleAccess:request[@"moduleLockToken"]
                                            work:^id(dispatch_block_t held) {
                                              [self->_authority
                                                  withCurrentIdentity:identity
                                                                fence:fence
                                                                 work:^id(
                                                                     FoundationResourceSessionScopeV3
                                                                         *scope) {
                                                                   held();
                                                                   FDCheck(
                                                                       [initial
                                                                           isEqual:owned(scope)],
                                                                       @"E_DEBUG_OWNER");
                                                                   return NSNull.null;
                                                                 }];
                                              return [self->_runtime
                                                  copyIntoStage:stage
                                                   relativePath:relative
                                                          input:input
                                                           size:size
                                                         sha256:hash
                                                     assertHeld:held
                                                        publish:^id(dispatch_block_t commit) {
                                                          return [self->_authority
                                                              withCurrentIdentity:identity
                                                                            fence:fence
                                                                             work:^id(
                                                                                 FoundationResourceSessionScopeV3
                                                                                     *scope) {
                                                                               held();
                                                                               FDCheck(
                                                                                   [initial
                                                                                       isEqual:
                                                                                           owned(
                                                                                               scope)],
                                                                                   @"E_DEBUG_OWNER");
                                                                               commit();
                                                                               held();
                                                                               return @{
                                                                                 @"protocolVersion" :
                                                                                     @3,
                                                                                 @"path" : [stage
                                                                                     stringByAppendingPathComponent:
                                                                                         relative],
                                                                                 @"size" : @(size),
                                                                                 @"sha256" : hash
                                                                               };
                                                                             }];
                                                        }];
                                            }];
                          }];
}
@end

static FoundationSessionDebugDomainV3 *FSDV3NativeOwner(void) {
  FDCheck(FoundationSessionDebugUsesV3(), @"E_DEBUG_V3_REQUIRED");
  id owner = FoundationSessionRequiredDomainOwnerV3(@"debug");
  FDCheck([owner isKindOfClass:FoundationSessionDebugDomainV3.class],
          @"E_DEBUG_OWNER_CONFIGURATION");
  return owner;
}
NSDictionary *FoundationSessionDebugLifecycleV3(NSString *operation, NSDictionary *input) {
  FoundationSessionDebugDomainV3 *owner;
  if ([operation isEqual:@"capabilities"]) {
    FDCheck([FoundationSessionRequiredHostConfiguration()
                    .candidateBuildConfiguration[@"FoundationCandidateKeyProviderEnabled"]
                isEqual:@YES],
            @"E_DEBUG_V3_REQUIRED");
    id actual = FoundationSessionRequiredDomainOwnerV3(@"debug");
    FDCheck([actual isKindOfClass:FoundationSessionDebugDomainV3.class],
            @"E_DEBUG_OWNER_CONFIGURATION");
    owner = actual;
  } else
    owner = FSDV3NativeOwner();
  return [owner lifecycle:operation input:input];
}

id FoundationSessionDebugModuleFileV3(id callerSession, NSDictionary *input) {
  FoundationResourceFenceV3 *fence = FSDV3Fence(input[@"fence"]);
  dispatch_block_t check = ^{
    FoundationSessionDebugCheckCallerRealm(callerSession, fence.bootId, fence.realmId);
  };
  check();
  return [FSDV3NativeOwner() moduleFile:input assertCaller:check];
}
NSDictionary *FoundationSessionDebugReceiveTransferV3(id callerSession, NSDictionary *input) {
  FoundationResourceFenceV3 *fence = FSDV3Fence(input[@"fence"]);
  dispatch_block_t check = ^{
    FoundationSessionDebugCheckCallerRealm(callerSession, fence.bootId, fence.realmId);
  };
  check();
  return [FSDV3NativeOwner() receiveTransfer:input assertCaller:check];
}

id FoundationSessionDebugExecuteScriptV3(id callerSession, NSDictionary *request,
                                         FoundationDebugScriptPrepareV3 prepare) {
  FoundationResourceFenceV3 *fence = FSDV3Fence(request[@"fence"]);
  dispatch_block_t check = ^{
    FoundationSessionDebugCheckCallerRealm(callerSession, fence.bootId, fence.realmId);
  };
  check();
  return [FSDV3NativeOwner() executeScript:request assertCaller:check prepare:prepare];
}
