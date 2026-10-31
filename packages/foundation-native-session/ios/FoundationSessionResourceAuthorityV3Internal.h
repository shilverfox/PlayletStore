#pragma once
#import "FoundationSessionResourceAuthorityV3.h"
#import "FoundationSessionReleaseV3Internal.h"

static NSDictionary *FSRV3Identity(FoundationResourceIdentityV3 *identity) {
  return @{
    @"installation" : identity.installation,
    @"appId" : identity.appId,
    @"environment" : identity.environment,
    @"accountId" : identity.accountId ?: NSNull.null,
    @"generation" : @(identity.generation)
  };
}
static FoundationResourceIdentityV3 *FSRV3NativeIdentity(NSDictionary *identity) {
  FSLV3Identity(identity);
  return [[FoundationResourceIdentityV3 alloc]
      initWithInstallation:identity[@"installation"]
                     appId:identity[@"appId"]
               environment:identity[@"environment"]
                 accountId:identity[@"accountId"] == NSNull.null ? nil : identity[@"accountId"]
                generation:[identity[@"generation"] unsignedLongLongValue]];
}
static NSDictionary *FSRV3Fence(FoundationResourceFenceV3 *fence) {
  return @{
    @"installation" : fence.installation,
    @"bootId" : fence.bootId,
    @"realmId" : fence.realmId,
    @"environment" : fence.environment,
    @"generation" : @(fence.generation),
    @"revision" : @(fence.revision)
  };
}
static NSArray *FSRV3Pins(NSDictionary *value, FoundationResourceIdentityV3 *target,
                          NSString *app) {
  NSMutableArray *result = [NSMutableArray new];
  for (NSDictionary *identity in FSBV3PinJSON(value, FSRV3Identity(target), app))
    [result addObject:FSRV3NativeIdentity(identity)];
  return [result copy];
}
@interface FSRV3Publication : NSObject <FoundationResourceSessionPublicationV3>
@property(nonatomic, copy) NSString * (^readHead)(NSString *);
@property(nonatomic, copy) NSString * (^applyCommand)(NSString *, NSString *);
@property(nonatomic, copy) void (^enrollment)(NSString *, NSString *);
@property(nonatomic, copy) void (^admission)(NSString *, NSString *);
@property(nonatomic, copy) void (^cleanup)(NSString *, NSString *, NSString *);
@property(nonatomic, copy) FoundationResourceNativeConfirmationV3 * (^cached)(NSString *);
@end
@implementation FSRV3Publication
- (NSString *)readEmbeddedDomainHeadForDomain:(NSString *)domain {
  return self.readHead(domain);
}
- (NSString *)applyEmbeddedDomainCommandForDomain:(NSString *)domain
                                      commandJSON:(NSString *)command {
  return self.applyCommand(domain, command);
}
- (void)recordEnrollmentForDomain:(NSString *)domain durableHeadJSON:(NSString *)head {
  self.enrollment(domain, head);
}
- (void)recordAdmissionForDomain:(NSString *)domain durableHeadJSON:(NSString *)head {
  self.admission(domain, head);
}
- (void)recordCleanupConfirmationForDomain:(NSString *)domain
                           durableHeadJSON:(NSString *)head
                                     basis:(NSString *)basis {
  self.cleanup(domain, head, basis);
}
- (FoundationResourceNativeConfirmationV3 *)cachedCleanupConfirmationForDomain:(NSString *)domain {
  return self.cached(domain);
}
@end
@implementation FoundationSessionResourceAuthorityV3
- (void)checkReleaseRuntimeForCaller:(id)caller token:(NSString *)token {
  [FoundationReleaseRuntimeForCallerV3(caller) checkToken:token];
}
- (id<FoundationNetworkReleaseWorkV3>)
    acquireReleaseControlForCaller:(id)caller
                          identity:(FoundationResourceIdentityV3 *)identity
                             fence:(FoundationResourceFenceV3 *)fence
                         sessionId:(NSString *)session {
  FoundationReleaseRuntimeV3 *runtime = FoundationReleaseRuntimeForCallerV3(caller);
  FoundationReleaseCurrentV3 *c = [FoundationReleaseCurrentV3 new];
  c.identity = identity;
  c.fence = fence;
  return [runtime enter:[runtime tokenForSession:session current:c] current:c];
}
- (FoundationNetworkReleaseDownloadV3 *)prepareReleaseDownloadForCaller:(id)caller
                                                                  input:(NSDictionary *)input {
  FoundationResourceExactV3(input, @[
    @"protocolVersion", @"runtimeToken", @"current", @"requestId", @"taskId", @"artifact",
    @"filePath", @"grant"
  ]);
  FSLV3Require(FoundationResourceUIntV3(input[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
  FoundationReleaseCurrentV3 *c = [FoundationReleaseCurrentV3 parse:input[@"current"]];
  NSDictionary *grant = input[@"grant"], *headers = grant[@"headers"];
  FoundationResourceExactV3(grant, @[ @"url", @"headers" ]);
  FoundationResourceExactV3(headers, @[ @"Authorization" ]);
  NSString *authorization = headers[@"Authorization"];
  FSLV3Require(
      [authorization isKindOfClass:NSString.class] && authorization.length >= 8 &&
          authorization.length <= 8192 && [authorization hasPrefix:@"Bearer "] &&
          [authorization rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location ==
              NSNotFound,
      @"E_RELEASE_GRANT");
  FoundationInstalledModulePolicyV3 *policy = (id)FoundationSessionReleaseRequiredPolicyV3();
  NSDictionary *file = [policy authorizeReleaseDownload:input[@"artifact"]
                                               filePath:input[@"filePath"]
                                                    url:[NSURL URLWithString:grant[@"url"]]
                                            environment:c.identity.environment];
  FoundationReleaseWorkV3 *work =
      [FoundationReleaseRuntimeForCallerV3(caller) enter:input[@"runtimeToken"] current:c];
  FoundationNetworkReleaseDownloadV3 *result = [FoundationNetworkReleaseDownloadV3 new];
  result.identity = c.identity;
  result.fence = c.fence;
  result.sessionId = work.sessionId;
  result.url = grant[@"url"];
  result.authorization = authorization;
  result.size = FoundationResourceUIntV3(file[@"size"], 0);
  result.sha256 = file[@"sha256"];
  result.work = work;
  return result;
}

- (id)authorized:(FoundationResourceAuthorizationKindV3)kind
          identity:(FoundationResourceIdentityV3 *)requested
             fence:(FoundationResourceFenceV3 *)fence
            ticket:(NSString *)ticket
     networkModule:(NSString *)networkModule
    authentication:(NSString *)authentication
     releaseLaunch:(NSDictionary *)launch
              work:(id (^)(FoundationResourceSessionScopeV3 *, NSString *))work {
  NSString *nativeBoot = fence ? fence.bootId : [FoundationBootLedger snapshot][@"bootId"];
  id (^gateWork)(void) = ^id {
    return FSLocked(^id(NSString *root) {
      FCG1Observation observation = FCG1Observe();
      FSLV3Require(observation.enabled && observation.enrollment && observation.key != nil,
                   @"E_SESSION_UNAVAILABLE");
      FSCK1BuildContext context = FCG1Build();
      context.installation = FSHash(observation.key);
      FSAV3Store owner(root, observation.key, context, YES);
      FSLV3Require(!owner.inspectReadOnly(), @"E_RECOVERY_REQUIRED");
      NSDictionary *value = FSAV3Payload(FSKeychainRead(context.installation), observation.key);
      FoundationSessionAssertAnonymousSourceV3(value);
      NSDictionary *actualFence = value[@"fence"];
      FoundationResourceFenceV3 *effectiveFence =
          fence
              ?: [[FoundationResourceFenceV3 alloc]
                     initWithInstallation:actualFence[@"installation"]
                                   bootId:actualFence[@"bootId"]
                                  realmId:actualFence[@"realmId"]
                              environment:actualFence[@"environment"]
                               generation:[actualFence[@"generation"] unsignedLongLongValue]
                                 revision:[actualFence[@"revision"] unsignedLongLongValue]];
      FSLV3Require([effectiveFence.bootId isEqual:nativeBoot], @"E_STALE_FENCE");
      NSString *effectiveTicket = ticket;
      if (kind == FoundationResourceAuthorizationCleanupV3 && fence == nil && ticket == nil) {
        FSLV3Require(value[@"pending"] != NSNull.null, @"E_CLEANUP_REQUIRED");
        effectiveTicket = value[@"pending"][@"ticket"];
      }
      NSDictionary *state = FSBV3Public(value), *currentFence = FSRV3Fence(effectiveFence);
      NSString *app = NSBundle.mainBundle.bundleIdentifier;
      FoundationResourceIdentityV3 *target =
          requested ?: FSRV3NativeIdentity(FSLV3StateIdentity(state, app));
      NSDictionary *identity = FSRV3Identity(target);
      FSLV3Require([target.appId isEqual:app] && [target.installation isEqual:context.installation],
                   @"E_STALE_FENCE");
      NSMutableDictionary *life = FSLV3Copy(value[@"lifecycle"]);
      life[@"migration"] = NSNull.null;
      NSDictionary *budget = @{@"lifecycleBytes" : @65536};
      if (kind == FoundationResourceAuthorizationObservationV3) {
        FSLV3Authority(state, value[@"pending"], life, app, context.installation, budget);
        FSLV3Require([state[@"fence"] isEqual:currentFence], @"E_STALE_FENCE");
      } else if (kind == FoundationResourceAuthorizationEnrollmentV3) {
        FSLV3RetainedSnapshot(state, value[@"pending"], life, app, context.installation, budget);
        FSLV3Require([state[@"fence"] isEqual:currentFence] &&
                         [FSLV3StateIdentity(state, app) isEqual:identity],
                     @"E_STALE_FENCE");
      } else if (kind == FoundationResourceAuthorizationCurrentV3) {
        FSLV3Current(
            state, life,
            @{@"protocolVersion" : @3,
              @"identity" : identity,
              @"fence" : currentFence},
            app, context.installation, FSNow(), budget, value[@"pending"]);
      } else if (kind == FoundationResourceAuthorizationCandidateV3) {
        FSLV3Candidate(
            state, value[@"pending"], life, @{
              @"protocolVersion" : @3,
              @"identity" : identity,
              @"currentFence" : currentFence,
              @"transitionTicket" : effectiveTicket
            },
            app, context.installation, budget);
      } else {
        FSLV3Require(kind == FoundationResourceAuthorizationCleanupV3,
                     @"E_RESOURCE_AUTHORITY_KIND");
        FSLV3Pending(
            state, value[@"pending"], life, @{
              @"protocolVersion" : @3,
              @"previousIdentity" : identity,
              @"currentFence" : currentFence,
              @"cleanupTicket" : effectiveTicket
            },
            app, context.installation, budget);
      }
      NSMutableDictionary *enrollments = [NSMutableDictionary new];
      for (NSString *domain in life[@"enrollment"]) {
        NSDictionary *row = life[@"enrollment"][domain];
        enrollments[domain] = [[FoundationResourceEnrollmentV3 alloc]
            initWithCoverageId:row[@"coverageId"]
                   environment:row[@"environment"]
               startGeneration:[row[@"startGeneration"] unsignedLongLongValue]];
      }
      if (kind == FoundationResourceAuthorizationCurrentV3 ||
          kind == FoundationResourceAuthorizationCandidateV3)
        FSLV3Require(
            [[NSSet setWithArray:enrollments.allKeys] isEqual:[NSSet setWithArray:FSLV3Domains()]],
            @"E_LIFECYCLE_NOT_READY");
      // Publication remains inside resource -> Boot -> Session locks. The scope
      // makes these callbacks unusable after this synchronous invocation returns.
      FSAV3Store *live = &owner;
      FSRV3Publication *publication = [FSRV3Publication new];
      NSString *scopeKind = @[ @"enrollment", @"current", @"candidate", @"cleanup",
                               @"observation" ][(NSUInteger)kind];
      publication.readHead = ^NSString *(NSString *domain) {
        FSLV3Require([@[ @"debug", @"network" ] containsObject:domain], @"E_INVALID_REQUEST");
        FSLV3Require(!live->inspectReadOnly(), @"E_RECOVERY_REQUIRED");
        NSDictionary *actual = FSAV3Payload(FSKeychainRead(context.installation), observation.key);
        FSLV3Require([actual[@"fence"] isEqual:currentFence], @"E_STALE_FENCE");
        return [[NSString alloc]
            initWithData:FSC3JSON(actual[[domain stringByAppendingString:@"Head"]])
                encoding:NSUTF8StringEncoding];
      };
      publication.applyCommand = ^NSString *(NSString *domain, NSString *command) {
        NSDictionary *result = live->commitEmbeddedDomain(
            domain, FSCE1Parse([command dataUsingEncoding:NSUTF8StringEncoding], 1048576),
            scopeKind, identity, currentFence, effectiveTicket);
        return [[NSString alloc] initWithData:FSC3JSON(result) encoding:NSUTF8StringEncoding];
      };
      publication.enrollment = ^(NSString *domain, NSString *head) {
        FSLV3Require(kind == FoundationResourceAuthorizationEnrollmentV3,
                     @"E_RESOURCE_AUTHORITY_KIND");
        live->commitEnrollment(domain,
                               FSCE1Parse([head dataUsingEncoding:NSUTF8StringEncoding], 1048576));
      };
      publication.admission = ^(NSString *domain, NSString *head) {
        FSLV3Require(kind == FoundationResourceAuthorizationCandidateV3,
                     @"E_RESOURCE_AUTHORITY_KIND");
        live->commitDomainFact(@"native-admission", domain,
                               FSCE1Parse([head dataUsingEncoding:NSUTF8StringEncoding], 1048576),
                               identity, currentFence, effectiveTicket);
      };
      publication.cleanup = ^(NSString *domain, NSString *head, NSString *basis) {
        FSLV3Require(kind == FoundationResourceAuthorizationCleanupV3,
                     @"E_RESOURCE_AUTHORITY_KIND");
        live->commitDomainFact(@"native-cleanup-confirmation", domain,
                               FSCE1Parse([head dataUsingEncoding:NSUTF8StringEncoding], 1048576),
                               identity, currentFence, effectiveTicket, basis);
      };
      publication.cached = ^FoundationResourceNativeConfirmationV3 *(NSString *domain) {
        FSLV3Require(kind == FoundationResourceAuthorizationCleanupV3 &&
                         [FSLV3Domains() containsObject:domain],
                     @"E_RESOURCE_AUTHORITY_KIND");
        FSLV3Require(!live->inspectReadOnly(), @"E_RECOVERY_REQUIRED");
        NSDictionary *actual = FSAV3Payload(FSKeychainRead(context.installation), observation.key);
        FSBV3LinkedDomain(actual, @"native-cleanup-confirmation", identity, currentFence,
                          effectiveTicket, app, context.installation);
        id confirmation = actual[@"lifecycle"][@"cleanupConfirmation"];
        if (confirmation == NSNull.null)
          return nil;
        FSLV3Require([confirmation[@"ticket"] isEqual:effectiveTicket] &&
                         [confirmation[@"previous"] isEqual:identity],
                     @"E_CANDIDATE_MISMATCH");
        NSDictionary *row = confirmation[@"domains"][domain];
        return row ? [[FoundationResourceNativeConfirmationV3 alloc]
                         initWithCoverageId:row[@"coverageId"]
                               headRevision:[row[@"headRevision"] unsignedLongLongValue]
                                      basis:row[@"basis"]]
                   : nil;
      };
      return [FoundationResourceSessionScopeV3 runAuthorizedWithKind:kind
          identity:target
          fence:effectiveFence
          ticket:effectiveTicket
          producerClosedThrough:[life[@"producerClosedThrough"] longLongValue]
          enrollments:enrollments
          moduleAuthorizer:^(NSString *module) {
            FoundationSessionInstalledModuleAuthorizerV3 authorizer =
                FoundationSessionRequiredHostConfiguration().moduleAuthorizer;
            FSLV3Require(authorizer != nil, @"E_MODULE_AUTHORITY_UNAVAILABLE");
            authorizer(module);
          }
          leaseMinter:^NSString *(FoundationStorageLeaseBindingV3 *binding) {
            FSLV3Require(kind == FoundationResourceAuthorizationCurrentV3 &&
                             [FSRV3Identity(binding.identity) isEqual:identity] &&
                             [binding.bootId isEqual:effectiveFence.bootId] &&
                             [binding.realmId isEqual:effectiveFence.realmId],
                         @"E_STALE_FENCE");
            return live->storageLease(
                @{
                  @"formatVersion" : @1,
                  @"purpose" : @"storage-lease-v3",
                  @"identity" : identity,
                  @"moduleId" : binding.moduleId,
                  @"accountEpoch" : binding.accountEpoch,
                  @"bootId" : binding.bootId,
                  @"realmId" : binding.realmId
                },
                currentFence);
          }
          publication:publication
          retainedPins:FSRV3Pins(value, target, app)
          work:^id(FoundationResourceSessionScopeV3 *scope) {
            NSString *authorization = nil;
            if (networkModule) {
              FSLV3Require(kind == FoundationResourceAuthorizationCurrentV3 &&
                               [@[ @"native-session", @"none" ] containsObject:authentication],
                           @"E_INVALID_REQUEST");
              [scope requireCurrentProducerForDomain:@"network" moduleId:networkModule];
              FSP3Store native(root, observation.key);
              FSLV3Require(
                  !native.legacyNetworkKeyRetired(value, FNIdentityKey(FSRV3Identity(target))),
                  @"E_IDENTITY_RETIRED");
              if ([authentication isEqual:@"native-session"]) {
                FSLV3Require(!FoundationSessionRequiredHostConfiguration().anonymousOnly,
                             @"E_AUTHENTICATION_PROVIDER_REQUIRED");
                NSDictionary *credentials = value[@"credentials"];
                FSLV3Require([value[@"phase"] isEqual:@"authenticated"] &&
                                 target.accountId != nil && (id)credentials != NSNull.null &&
                                 [credentials[@"expiresAt"] unsignedLongLongValue] > FSNow(),
                             @"E_AUTH_REQUIRED");
                authorization = [@"Bearer " stringByAppendingString:credentials[@"accessToken"]];
              }
            }
            return work(scope, authorization);
          }];
    });
  };
  if (!launch)
    return [FoundationBootLedger withSessionGate:nativeBoot work:gateWork];
  FoundationResourceExactV3(launch,
                            @[ @"scopeKey", @"releaseId", @"launchId", @"generation", @"bootId" ]);
  FSLV3Require([launch[@"bootId"] isEqual:nativeBoot], @"E_STALE_FENCE");
  return [FoundationBootLedger
      withReleaseLaunchGate:nativeBoot
                   scopeKey:launch[@"scopeKey"]
                  releaseId:launch[@"releaseId"]
                   launchId:launch[@"launchId"]
                 generation:@(FoundationResourceUIntV3(launch[@"generation"], 0))
                       work:gateWork];
}
- (id)authorized:(FoundationResourceAuthorizationKindV3)kind
          identity:(FoundationResourceIdentityV3 *)identity
             fence:(FoundationResourceFenceV3 *)fence
            ticket:(NSString *)ticket
     networkModule:(NSString *)module
    authentication:(NSString *)authentication
              work:(id (^)(FoundationResourceSessionScopeV3 *, NSString *))work {
  return [self authorized:kind
                 identity:identity
                    fence:fence
                   ticket:ticket
            networkModule:module
           authentication:authentication
            releaseLaunch:nil
                     work:work];
}
- (id)withCurrentReleaseIdentity:(FoundationResourceIdentityV3 *)identity
                           fence:(FoundationResourceFenceV3 *)fence
                          launch:(NSDictionary *)launch
                            work:(FoundationResourceWorkV3)work {
  return [self authorized:FoundationResourceAuthorizationCurrentV3
                 identity:identity
                    fence:fence
                   ticket:nil
            networkModule:nil
           authentication:nil
            releaseLaunch:launch
                     work:^id(FoundationResourceSessionScopeV3 *scope, NSString *authorization) {
                       return work(scope);
                     }];
}
- (id)authorized:(FoundationResourceAuthorizationKindV3)kind
        identity:(FoundationResourceIdentityV3 *)identity
           fence:(FoundationResourceFenceV3 *)fence
          ticket:(NSString *)ticket
            work:(FoundationResourceWorkV3)work {
  return [self authorized:kind
                 identity:identity
                    fence:fence
                   ticket:ticket
            networkModule:nil
           authentication:nil
                     work:^id(FoundationResourceSessionScopeV3 *scope, NSString *) {
                       return work(scope);
                     }];
}
- (id)withDebugCleanupIdentity:(FoundationResourceIdentityV3 *)identity
                          work:(FoundationResourceWorkV3)work {
  return [self authorized:FoundationResourceAuthorizationCleanupV3
                 identity:identity
                    fence:nil
                   ticket:nil
            networkModule:nil
           authentication:nil
                     work:^id(FoundationResourceSessionScopeV3 *scope, NSString *) {
                       return work(scope);
                     }];
}
- (id)withCurrentDebugHostModule:(NSString *)module work:(FoundationResourceWorkV3)work {
  return [self authorized:FoundationResourceAuthorizationCurrentV3
                 identity:nil
                    fence:nil
                   ticket:nil
            networkModule:nil
           authentication:nil
                     work:^id(FoundationResourceSessionScopeV3 *scope, NSString *authorization) {
                       [scope requireCurrentProducerForDomain:@"debug" moduleId:module];
                       return work(scope);
                     }];
}
- (id)withCurrentDebugOwnerModule:(NSString *)module
                        sessionId:(NSString *)sessionId
                             work:(FoundationResourceWorkV3)work {
  return [self authorized:FoundationResourceAuthorizationCurrentV3
                 identity:nil
                    fence:nil
                   ticket:nil
            networkModule:nil
           authentication:nil
                     work:^id(FoundationResourceSessionScopeV3 *scope, NSString *) {
                       [scope requireCurrentProducerForDomain:@"debug" moduleId:module];
                       NSString *json = [scope readEmbeddedDomainHeadForDomain:@"debug"];
                       NSDictionary *head =
                           FSCE1Parse([json dataUsingEncoding:NSUTF8StringEncoding], 1048576);
                       NSMutableArray *matches = [NSMutableArray new];
                       for (NSDictionary *row in head[@"live"])
                         if ([row[@"status"] isEqual:@"prepared"] &&
                             [row[@"identity"] isEqual:FSRV3Identity(scope.identity)])
                           for (NSDictionary *session in row[@"payload"][@"sessions"])
                             if ([session[@"owner"][@"moduleId"] isEqual:module] &&
                                 [session[@"owner"][@"sessionId"] isEqual:sessionId])
                               [matches addObject:session];
                       FSLV3Require(matches.count == 1, @"E_DEBUG_OWNER_UNAVAILABLE");
                       NSDictionary *session = matches[0];
                       NSString *realm = session[@"executionRealmId"] == NSNull.null
                                             ? session[@"creatorRealmId"]
                                             : session[@"executionRealmId"];
                       FSLV3Require([realm isEqual:scope.fence.realmId], @"E_STALE_FENCE");
                       return work(scope);
                     }];
}
- (NSString *)inspectNetworkHeadForInstallation:(NSString *)installation {
  return [self inspectEmbeddedHeadForInstallation:installation domain:@"network"];
}
- (NSString *)inspectDebugHeadForInstallation:(NSString *)installation {
  return [self inspectEmbeddedHeadForInstallation:installation domain:@"debug"];
}
- (NSString *)inspectEmbeddedHeadForInstallation:(NSString *)installation
                                          domain:(NSString *)domain {
  FSLV3Require([@[ @"debug", @"network" ] containsObject:domain], @"E_INVALID_REQUEST");
  FSLV3Require(FSLV3Id(installation), @"E_INVALID_REQUEST");
  NSString *boot = [FoundationBootLedger snapshot][@"bootId"];
  return [FoundationBootLedger
      withSessionGate:boot
                 work:^id {
                   return FSLocked(^id(NSString *root) {
                     FCG1Observation observation = FCG1Observe();
                     FSLV3Require(observation.enabled && observation.enrollment &&
                                      observation.key != nil,
                                  @"E_SESSION_UNAVAILABLE");
                     FSCK1BuildContext context = FCG1Build();
                     context.installation = FSHash(observation.key);
                     FSAV3Store owner(root, observation.key, context, YES);
                     FSLV3Require(!owner.inspectReadOnly(), @"E_RECOVERY_REQUIRED");
                     FSLV3Require([context.installation isEqual:installation], @"E_STALE_FENCE");
                     NSDictionary *payload =
                         FSAV3Payload(FSKeychainRead(installation), observation.key);
                     return [[NSString alloc]
                         initWithData:FSC3JSON(payload[[domain stringByAppendingString:@"Head"]])
                             encoding:NSUTF8StringEncoding];
                   });
                 }];
}
- (id)withCurrentNetworkIdentity:(FoundationResourceIdentityV3 *)identity
                           fence:(FoundationResourceFenceV3 *)fence
                        moduleId:(NSString *)module
                  authentication:(NSString *)authentication
                            work:(id (^)(FoundationResourceSessionScopeV3 *, NSString *))work {
  return [self authorized:FoundationResourceAuthorizationCurrentV3
                 identity:identity
                    fence:fence
                   ticket:nil
            networkModule:module
           authentication:authentication
                     work:work];
}
- (id)withObservationFence:(FoundationResourceFenceV3 *)fence work:(FoundationResourceWorkV3)work {
  return [self authorized:FoundationResourceAuthorizationObservationV3
                 identity:nil
                    fence:fence
                   ticket:nil
                     work:work];
}
- (id)withEnrollmentIdentity:(FoundationResourceIdentityV3 *)identity
                       fence:(FoundationResourceFenceV3 *)fence
                        work:(FoundationResourceWorkV3)work {
  return [self authorized:FoundationResourceAuthorizationEnrollmentV3
                 identity:identity
                    fence:fence
                   ticket:nil
                     work:work];
}
- (id)withCurrentIdentity:(FoundationResourceIdentityV3 *)identity
                    fence:(FoundationResourceFenceV3 *)fence
                     work:(FoundationResourceWorkV3)work {
  return [self authorized:FoundationResourceAuthorizationCurrentV3
                 identity:identity
                    fence:fence
                   ticket:nil
                     work:work];
}
- (id)withCandidateIdentity:(FoundationResourceIdentityV3 *)identity
               currentFence:(FoundationResourceFenceV3 *)fence
           transitionTicket:(NSString *)ticket
                       work:(FoundationResourceWorkV3)work {
  return [self authorized:FoundationResourceAuthorizationCandidateV3
                 identity:identity
                    fence:fence
                   ticket:ticket
                     work:work];
}
- (id)withCleanupIdentity:(FoundationResourceIdentityV3 *)identity
             currentFence:(FoundationResourceFenceV3 *)fence
            cleanupTicket:(NSString *)ticket
                     work:(FoundationResourceWorkV3)work {
  return [self authorized:FoundationResourceAuthorizationCleanupV3
                 identity:identity
                    fence:fence
                   ticket:ticket
                     work:work];
}
@end
