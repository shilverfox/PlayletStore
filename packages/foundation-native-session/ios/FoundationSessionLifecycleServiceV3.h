#pragma once
#import "FoundationSessionAuthenticationInternal.h"

static id FSLSV3Locked(NSDictionary *fence, id (^work)(FSAV3Store *, NSDictionary *),
                       BOOL exactFence = YES) {
  FSLV3Fence(fence);
  return [FoundationBootLedger
      withSessionGate:fence[@"bootId"]
                 work:^id {
                   return FSLocked(^id(NSString *root) {
                     FCG1Observation observation = FCG1Observe();
                     FSLV3Require(observation.enabled && observation.enrollment &&
                                      observation.key != nil,
                                  @"E_SESSION_UNAVAILABLE");
                     FSCK1BuildContext context = FCG1Build();
                     context.installation = FSHash(observation.key);
                     FSAV3Store owner(root, observation.key, context, YES);
                     owner.recover();
                     FSLV3Require(!owner.inspectReadOnly(), @"E_RECOVERY_REQUIRED");
                     NSDictionary *value =
                         FSAV3Payload(FSKeychainRead(context.installation), observation.key);
                     FoundationSessionAssertAnonymousSourceV3(value);
                     for (NSString *key in
                          @[ @"installation", @"bootId", @"realmId", @"environment" ])
                       FSLV3Require([value[@"fence"][key] isEqual:fence[key]], @"E_STALE_FENCE");
                     if (exactFence)
                       FSLV3Require([value[@"fence"] isEqual:fence], @"E_STALE_FENCE");
                     return work(&owner, value);
                   });
                 }];
}
static NSArray<id<FoundationResourceDomainOwnerV3>> *FSLSV3Owners(void) {
  return FoundationSessionRequiredDomainOwnersV3();
}
static NSDictionary *FSLSV3Capabilities(void) {
  FoundationSessionHostConfiguration *host = FoundationSessionRequiredHostConfiguration();
  FSLV3Require(host.moduleAuthorizer != nil &&
                   (host.authenticationProvider != nil || host.anonymousOnly) &&
                   FCG1Build().configurationEnabled,
               @"E_LIFECYCLE_NOT_READY");
  FSLSV3Owners();
  return @{
    @"protocolVersion" : @3,
    @"coverageRetirement" : @1,
    @"recoverableCommit" : @1,
    @"nativeProducerGate" : @YES,
    @"nativeCandidateBinding" : @YES,
    @"nativeCleanupConfirmation" : @YES,
    @"storageNativeLease" : @YES,
    @"publicSessionProtocol" : @2
  };
}
// First ensure adopts only the authenticated existing V2 installation. The
// resource ModuleStorage lock precedes Boot/Session and is released before the
// four resource owners are asked to persist actual enrollment heads.
static void FSLSV3BootstrapEnrollment(NSDictionary *fence) {
  FSLV3Fence(fence);
  FSLSV3Capabilities();
  FoundationSessionWithModuleStorageLock(^id {
    return [FoundationBootLedger
        withSessionGate:fence[@"bootId"]
                   work:^id {
                     return FSLocked(^id(NSString *root) {
                       FCG1Observation observation = FCG1Observe();
                       NSData *key =
                           FSRead([root stringByAppendingPathComponent:@"installation.secret"]);
                       FSLV3Require(key.length == 32, @"E_SESSION_UNAVAILABLE");
                       NSString *installation = FSHash(key);
                       NSData *cipher = FSKeychainRead(installation);
                       FSLV3Require(cipher != nil, @"E_SESSION_UNAVAILABLE");
                       NSData *plain = [FSSessionCrypto open:cipher
                                                         key:key
                                                         aad:FSAAD(installation)
                                                       error:nil];
                       FSLV3Require(plain != nil, @"E_SESSION_UNAVAILABLE");
                       NSDictionary *source = FSParse(plain);
                       BOOL schema3 = [source[@"formatVersion"] isEqual:@3];
                       if (schema3)
                         FSC3Decode(plain, NSBundle.mainBundle.bundleIdentifier, installation);
                       else
                         FSCheckState(source);
                       id latch = observation.discovery[@"latch"];
                       if (observation.enrollment && schema3 &&
                           [latch isKindOfClass:NSDictionary.class] &&
                           latch[@"final"] != NSNull.null)
                         return NSNull.null;
                       FSLV3Require([source[@"fence"] isEqual:fence], @"E_STALE_FENCE");
                       FoundationSessionAssertAnonymousSourceV3(source);
                       FSCK1BuildContext context = FCG1Build();
                       context.installation = installation;
                       FSLV3Require(context.configurationEnabled, @"E_LIFECYCLE_NOT_READY");
                       FSCEP1Publication publication(root, key, context);
                       if (observation.enrollment) {
                         // Never rescan or choose a new candidate after P/C/OS INTENT exists.
                         publication.resume();
                       } else {
                         FSP3Store persisted(root, key);
                         source = persisted.persistedPayload();
                         FSLV3Require([source[@"formatVersion"] isEqual:@2] &&
                                          [source[@"fence"] isEqual:fence],
                                      @"E_STALE_FENCE");
                         FoundationSessionAssertAnonymousSourceV3(source);
                         FSLV3Require(source[@"pending"] == NSNull.null &&
                                          source[@"refresh"] == NSNull.null &&
                                          [@[ @"anonymous", @"authenticated" ]
                                              containsObject:source[@"phase"]],
                                      @"E_LIFECYCLE_NOT_READY");
                         if (source[@"debugRegistry"] == NSNull.null) {
                           FSDebugLegacyKeychain();
                           FoundationSessionValidateModuleInventory(source[@"debugRegistry"]);
                           NSMutableDictionary *normalized = FSP3Clone(source);
                           normalized[@"debugRegistry"] = @{
                             @"schemaVersion" : @2,
                             @"records" : @[],
                             @"handoffEscrow" : NSNull.null
                           };
                           FSSave(root, key, normalized, YES);
                           FSP3Store refreshed(root, key);
                           source = refreshed.persistedPayload();
                         }
                         NSDictionary *target = FSP3PartialMigrationTarget(
                             source,
                             [@"initial-"
                                 stringByAppendingString:NSUUID.UUID.UUIDString.lowercaseString]);
                         publication.resume(target);
                       }
                       FCG1Observation final = FCG1Observe();
                       FSLV3Require(
                           final.enrollment &&
                               [final.discovery[@"latch"] isKindOfClass:NSDictionary.class] &&
                               final.discovery[@"latch"][@"final"] != NSNull.null,
                           @"E_SESSION_UNAVAILABLE");
                       NSData *finalPlain = [FSSessionCrypto open:FSKeychainRead(installation)
                                                              key:key
                                                              aad:FSAAD(installation)
                                                            error:nil];
                       FSLV3Require(finalPlain != nil, @"E_SESSION_UNAVAILABLE");
                       FSC3Decode(finalPlain, NSBundle.mainBundle.bundleIdentifier, installation);
                       return NSNull.null;
                     });
                   }];
  });
}

static NSDictionary *FSLSV3Ensure(NSDictionary *request) {
  FSLV3Exact(request, @[ @"protocolVersion", @"operationId", @"fence" ]);
  FSLV3Require(FSLV3Integer(request[@"protocolVersion"]) &&
                   [request[@"protocolVersion"] isEqual:@3] && FSLV3Id(request[@"operationId"]),
               @"E_INVALID_REQUEST");
  FSLV3Fence(request[@"fence"]);
  FSLSV3BootstrapEnrollment(request[@"fence"]);
  NSDictionary *cached = FSLSV3Locked(
      request[@"fence"],
      ^id(FSAV3Store *owner, NSDictionary *) {
        return owner->retainedReply(request, YES);
      },
      NO);
  if (cached)
    return cached;
  NSDictionary *value = FSLSV3Locked(request[@"fence"], ^id(FSAV3Store *, NSDictionary *value) {
    return FSLV3Copy(value);
  });
  FoundationResourceIdentityV3 *identity = FSRV3NativeIdentity(
      FSLV3StateIdentity(FSBV3Public(value), NSBundle.mainBundle.bundleIdentifier));
  NSDictionary *raw = request[@"fence"];
  FoundationResourceFenceV3 *fence = [[FoundationResourceFenceV3 alloc]
      initWithInstallation:raw[@"installation"]
                    bootId:raw[@"bootId"]
                   realmId:raw[@"realmId"]
               environment:raw[@"environment"]
                generation:[raw[@"generation"] unsignedLongLongValue]
                  revision:[raw[@"revision"] unsignedLongLongValue]];
  // Never hold Boot/Session while taking any domain OS lock.
  for (id<FoundationResourceDomainOwnerV3> owner in FSLSV3Owners())
    [owner enrollCurrentIdentity:identity fence:fence];
  return FSLSV3Locked(raw, ^id(FSAV3Store *owner, NSDictionary *) {
    return owner->commitLifecycle(@"native-ensure-lifecycle", request);
  });
}
static NSDictionary *FSLSV3Acknowledge(NSDictionary *request) {
  NSDictionary *cached = FSLSV3Locked(
      request[@"currentFence"],
      ^id(FSAV3Store *owner, NSDictionary *) {
        return owner->retainedReply(request, YES);
      },
      NO);
  if (cached)
    return cached;
  return FSLSV3Locked(request[@"currentFence"], ^id(FSAV3Store *owner, NSDictionary *) {
    return owner->commitLifecycle(@"native-acknowledge-cleanup", request);
  });
}
static dispatch_block_t FSLSV3Prepare(NSDictionary *input,
                                      void (^completion)(NSDictionary *, NSString *)) {
  NSDictionary *request = FSLV3Copy(input), *fence = request[@"currentFence"];
  NSDictionary *cached = FSLSV3Locked(
      fence,
      ^id(FSAV3Store *owner, NSDictionary *) {
        return owner->retainedReply(request, YES);
      },
      NO);
  if (cached) {
    completion(cached, nil);
    return ^{
    };
  }
  NSDictionary *captured = FSLSV3Locked(fence, ^id(FSAV3Store *, NSDictionary *value) {
    NSMutableDictionary *life = FSLV3Copy(value[@"lifecycle"]);
    life[@"migration"] = NSNull.null;
    NSMutableDictionary *context = FSLV3Copy(request);
    [context removeObjectsForKeys:@[ @"operationId", @"credentials" ]];
    FSLV3CandidateContext(
        FSBV3Public(value), value[@"pending"], life, context, NSBundle.mainBundle.bundleIdentifier,
        fence[@"installation"],
        @{@"lifecycleBytes" : @65536});
    FSCV3Canonical(@{
      @"identity" : request[@"identity"],
      @"transitionTicket" : request[@"transitionTicket"],
      @"credentials" : request[@"credentials"]
    });
    return FSLV3Copy(value);
  });
  NSDictionary *credentials = request[@"credentials"], *target = request[@"identity"];
  NSMutableDictionary *unverified = nil;
  if ((id)credentials != NSNull.null) {
    unverified = FSLV3Copy(credentials);
    unverified[@"accountId"] = target[@"accountId"];
  }
  FoundationSessionAuthenticationRequest *auth =
      FoundationSessionAuthenticationRequestFromNativeState(
          NSBundle.mainBundle.bundleIdentifier, FSBV3Public(captured), request[@"operationId"],
          request[@"transitionTicket"], captured[@"pending"][@"intent"], unverified[@"accountId"],
          unverified);
  NSObject *gate = [NSObject new];
  __block BOOL terminal = NO;
  void (^settle)(FoundationSessionVerifiedAuthentication *, NSString *) = ^(
      FoundationSessionVerifiedAuthentication *verified, NSString *error) {
    @synchronized(gate) {
      if (terminal)
        return;
      terminal = YES;
    }
    if (error) {
      completion(nil, error);
      return;
    }
    if (unverified) {
      BOOL refreshMatch = (unverified[@"refreshToken"] == nil && verified.refreshToken == nil) ||
                          [unverified[@"refreshToken"] isEqual:verified.refreshToken];
      if (!verified || ![verified.accountId isEqual:unverified[@"accountId"]] ||
          ![verified.accessToken isEqual:unverified[@"accessToken"]] ||
          verified.expiresAt != [unverified[@"expiresAt"] unsignedLongLongValue] || !refreshMatch) {
        completion(nil, @"E_AUTHENTICATION_REJECTED");
        return;
      }
    }
    @try {
      NSDictionary *reply = FSLSV3Locked(fence, ^id(FSAV3Store *owner, NSDictionary *value) {
        FSLV3Require([value[@"pending"] isEqual:captured[@"pending"]], @"E_STALE_FENCE");
        return owner->prepareCandidate(request);
      });
      completion(reply, nil);
    } @catch (NSException *exception) {
      completion(nil,
                 [exception.reason isEqual:@"E_STALE_FENCE"] ? @"E_STALE_FENCE" : @"E_SESSION");
    }
  };
  if (!unverified) {
    settle(nil, nil);
    return ^{
    };
  }
  dispatch_block_t cancel = FoundationSessionAuthenticate(
      FoundationSessionRequiredHostConfiguration().authenticationProvider, auth, settle);
  return ^{
    cancel();
  };
}
static NSDictionary *FSLSV3Inspect(NSDictionary *request) {
  FSLV3Exact(request, @[ @"protocolVersion", @"bootId", @"environment", @"operationId" ]);
  FSLV3Require(FSLV3Integer(request[@"protocolVersion"]) &&
                   [request[@"protocolVersion"] isEqual:@3] && FSLV3Id(request[@"operationId"]),
               @"E_INVALID_REQUEST");
  return [FoundationBootLedger
      withSessionGate:request[@"bootId"]
                 work:^id {
                   return FSLocked(^id(NSString *root) {
                     FCG1Observation observation = FCG1Observe();
                     FSLV3Require(observation.enabled && observation.enrollment &&
                                      observation.key != nil,
                                  @"E_SESSION_UNAVAILABLE");
                     FSCK1BuildContext context = FCG1Build();
                     context.installation = FSHash(observation.key);
                     FSAV3Store owner(root, observation.key, context, YES);
                     owner.recover();
                     FSLV3Require(!owner.inspectReadOnly(), @"E_RECOVERY_REQUIRED");
                     NSDictionary *value =
                         FSAV3Payload(FSKeychainRead(context.installation), observation.key);
                     FSLV3Require(
                         [value[@"fence"][@"bootId"] isEqual:request[@"bootId"]] &&
                             [value[@"fence"][@"environment"] isEqual:request[@"environment"]],
                         @"E_STALE_FENCE");
                     id result = NSNull.null;
                     for (NSDictionary *row in value[@"lifecycleReceipts"])
                       if ([row[@"operationId"] isEqual:request[@"operationId"]])
                         result = FSLV3Copy(row[@"result"]);
                     NSMutableDictionary *reply = FSLV3Copy(request);
                     reply[@"status"] = result == NSNull.null ? @"not-recorded" : @"recorded";
                     reply[@"result"] = result;
                     return reply; // Missing compatibility literal is an unknown observation.
                   });
                 }];
}

static dispatch_block_t FSLSV3Refresh(NSDictionary *input,
                                      void (^completion)(NSDictionary *, NSString *)) {
  NSDictionary *request = FSLV3Copy(input), *fence = request[@"fence"];
  NSDictionary *cached = FSLSV3Locked(
      fence,
      ^id(FSAV3Store *owner, NSDictionary *) {
        return owner->retainedReply(request, NO);
      },
      NO);
  if (cached) {
    completion(cached, nil);
    return ^{
    };
  }
  NSDictionary *captured = FSLSV3Locked(fence, ^id(FSAV3Store *, NSDictionary *value) {
    id refresh = value[@"refresh"];
    FSLV3Require(refresh != NSNull.null && [value[@"phase"] isEqual:@"authenticated"] &&
                     value[@"pending"] == NSNull.null &&
                     [refresh[@"ticket"] isEqual:request[@"ticket"]] &&
                     [refresh[@"bootId"] isEqual:fence[@"bootId"]] &&
                     [refresh[@"realmId"] isEqual:fence[@"realmId"]] &&
                     [refresh[@"deadline"] unsignedLongLongValue] > FSMonotonic(),
                 @"E_STALE_FENCE");
    return FSLV3Copy(value);
  });
  NSDictionary *credentials = request[@"credentials"];
  FSCV3Canonical(@{
    @"identity" : FSLV3StateIdentity(FSBV3Public(captured), NSBundle.mainBundle.bundleIdentifier),
    @"transitionTicket" : request[@"ticket"],
    @"credentials" : credentials
  });
  NSMutableDictionary *candidate = FSLV3Copy(credentials);
  candidate[@"accountId"] = captured[@"accountId"];
  FoundationSessionAuthenticationRequest *auth =
      FoundationSessionAuthenticationRequestFromNativeState(
          NSBundle.mainBundle.bundleIdentifier, FSBV3Public(captured), request[@"operationId"],
          request[@"ticket"], @"refresh", captured[@"accountId"], candidate);
  return FoundationSessionAuthenticate(
      FoundationSessionRequiredHostConfiguration().authenticationProvider, auth,
      ^(FoundationSessionVerifiedAuthentication *verified, NSString *error) {
        if (error) {
          completion(nil, error);
          return;
        }
        BOOL refreshMatch = (candidate[@"refreshToken"] == nil && verified.refreshToken == nil) ||
                            [candidate[@"refreshToken"] isEqual:verified.refreshToken];
        if (!verified || ![verified.accountId isEqual:candidate[@"accountId"]] ||
            ![verified.accessToken isEqual:candidate[@"accessToken"]] ||
            verified.expiresAt != [candidate[@"expiresAt"] unsignedLongLongValue] ||
            !refreshMatch) {
          completion(nil, @"E_AUTHENTICATION_REJECTED");
          return;
        }
        @try {
          NSDictionary *reply = FSLSV3Locked(fence, ^id(FSAV3Store *owner, NSDictionary *value) {
            FSLV3Require([value[@"refresh"] isEqual:captured[@"refresh"]], @"E_STALE_FENCE");
            return owner->refresh(request);
          });
          completion(reply, nil);
        } @catch (NSException *exception) {
          completion(nil,
                     [exception.reason isEqual:@"E_STALE_FENCE"] ? @"E_STALE_FENCE" : @"E_SESSION");
        }
      });
}
