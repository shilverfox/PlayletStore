#pragma once
#import "FoundationSessionAuthenticationInternal.h"
#import "FoundationSessionSource2AuthenticationInternal.h"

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
static id FSLSV3EnrollmentLocked(NSDictionary *fence,
                                 id (^work)(NSString *, NSData *, NSString *, NSData *,
                                            NSDictionary *, BOOL, BOOL),
                                 NSString *controlBoot = nil) {
  return FoundationSessionWithModuleStorageLock(^id {
    return [FoundationBootLedger
        withSessionGate:controlBoot ?: fence[@"bootId"]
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
                       FoundationSessionAssertAnonymousSourceV3(source);
                       id latch = observation.discovery[@"latch"];
                       BOOL final = observation.enrollment && schema3 &&
                                    [latch isKindOfClass:NSDictionary.class] &&
                                    latch[@"final"] != NSNull.null;
                       return work(root, key, installation, cipher, source, observation.enrollment,
                                   final);
                     });
                   }];
  });
}
static FoundationSessionSource2Capture *FSLSV3SourceCapture(NSString *root, NSData *key,
                                                            NSString *installation, NSData *cipher,
                                                            NSDictionary *source) {
  // Old attach owns ordinary WAL recovery. Validation cannot normalize an
  // unknown writer before a trusted provider has accepted the existing source.
  FMCConfig c = FSCommitConfig(root, key, installation, NO);
  FNCConfig composite{};
  composite.session = c;
  FSLV3Require(!FMCRead(FMCJournalPath(c), FMCJournalLimit) &&
                   !FNCRead(FNCPath(composite, @"outer.prepare"), FNCOuterLimit),
               @"E_RECOVERY_REQUIRED");
  return [FoundationSessionSource2Capture captureApplicationId:NSBundle.mainBundle.bundleIdentifier
                                                        cipher:cipher
                                                        source:source];
}
static void FSLSV3BootstrapEnrollment(NSDictionary *fence, NSString *controlBoot = nil,
                                      BOOL (^cancelled)(void) = nil) {
  void (^checkOpen)(void) = ^{
    FSLV3Require(!cancelled || !cancelled(), @"E_DISPOSED");
  };
  FSLV3Fence(fence);
  FSLSV3Capabilities();
  id captured = FSLSV3EnrollmentLocked(
      fence,
      ^id(NSString *root, NSData *key, NSString *installation, NSData *cipher, NSDictionary *source,
          BOOL enrolled, BOOL final) {
        checkOpen();
        FSCK1BuildContext context = FCG1Build();
        context.installation = installation;
        FSLV3Require(context.configurationEnabled, @"E_LIFECYCLE_NOT_READY");
        FSCEP1Publication publication(root, key, context);
        if (final) {
          publication.assertSourceAuthenticationReadOnly();
          return NSNull.null;
        }
        FSLV3Require([source[@"fence"] isEqual:fence], @"E_STALE_FENCE");
        if (publication.hasIntentReadOnly()) {
          publication.assertSourceAuthenticationReadOnly();
          return NSNull.null;
        }
        FSLV3Require([source[@"formatVersion"] isEqual:@2], @"E_RECOVERY_REQUIRED");
        return FSLSV3SourceCapture(root, key, installation, cipher, source);
      },
      controlBoot);
  FoundationSessionSource2Approval *approval = nil;
  if (captured != NSNull.null) {
    // No ModuleStorage/Boot/Session lock is held during real backend IO or wait.
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    NSObject *resultLock = [NSObject new];
    __block FoundationSessionSource2Approval *result = nil;
    __block NSString *code = nil;
    dispatch_block_t cancel = FoundationSessionSource2Authorize(
        FoundationSessionRequiredHostConfiguration().authenticationProvider, captured,
        ^(FoundationSessionSource2Approval *value, NSString *error) {
          @synchronized(resultLock) {
            result = value;
            code = error;
          }
          dispatch_semaphore_signal(done);
        });
    if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 31 * NSEC_PER_SEC)) != 0)
      cancel();
    @synchronized(resultLock) {
      approval = result;
    }
    FSLV3Require(approval != nil && code == nil, code ?: @"E_AUTHENTICATION_REJECTED");
  }
  FSLSV3EnrollmentLocked(
      fence,
      ^id(NSString *root, NSData *key, NSString *installation, NSData *cipher, NSDictionary *source,
          BOOL enrolled, BOOL final) {
        checkOpen();
        FSCK1BuildContext context = FCG1Build();
        context.installation = installation;
        FSCEP1Publication publication(root, key, context);
        if (final) {
          FSLV3Require(captured == NSNull.null, @"E_STALE_FENCE");
          publication.assertSourceAuthenticationReadOnly();
          return NSNull.null;
        }
        FSLV3Require([source[@"fence"] isEqual:fence], @"E_STALE_FENCE");
        if (captured == NSNull.null) {
          FSLV3Require(publication.hasIntentReadOnly(), @"E_STALE_FENCE");
          publication.resume();
        } else {
          FSLV3Require(!publication.hasIntentReadOnly(), @"E_STALE_FENCE");
          FoundationSessionSource2Claim *claim =
              [approval claimCurrent:FSLSV3SourceCapture(root, key, installation, cipher, source)];
          NSDictionary *target = publication.retainedTemplateReadOnly(), *normalized = source;
          if (!target) {
            FSP3Store persisted(root, key);
            normalized = persisted.persistedPayload();
            FSLV3Require([normalized[@"formatVersion"] isEqual:@2] &&
                             normalized[@"pending"] == NSNull.null &&
                             normalized[@"refresh"] == NSNull.null,
                         @"E_LIFECYCLE_NOT_READY");
            if (normalized[@"debugRegistry"] == NSNull.null) {
              FSDebugLegacyKeychain();
              FoundationSessionValidateModuleInventory(normalized[@"debugRegistry"]);
              NSMutableDictionary *updated = FSP3Clone(normalized);
              updated[@"debugRegistry"] =
                  @{@"schemaVersion" : @2,
                    @"records" : @[],
                    @"handoffEscrow" : NSNull.null};
              FSSave(root, key, updated, YES);
              FSP3Store refreshed(root, key);
              normalized = refreshed.persistedPayload();
            }
            target = FSP3PartialMigrationTarget(
                normalized,
                [@"initial-" stringByAppendingString:NSUUID.UUID.UUIDString.lowercaseString]);
          }
          checkOpen();
          NSData *normalizedCipher = FSKeychainRead(installation);
          FoundationSessionSource2Binding *binding =
              [claim normalized:FSLSV3SourceCapture(root, key, installation, normalizedCipher,
                                                    normalized)];
          publication.resume(target, binding);
        }
        FCG1Observation after = FCG1Observe();
        FSLV3Require(after.enrollment &&
                         [after.discovery[@"latch"] isKindOfClass:NSDictionary.class] &&
                         after.discovery[@"latch"][@"final"] != NSNull.null,
                     @"E_SESSION_UNAVAILABLE");
        NSData *plain = [FSSessionCrypto open:FSKeychainRead(installation)
                                          key:key
                                          aad:FSAAD(installation)
                                        error:nil];
        FSLV3Require(plain != nil, @"E_SESSION_UNAVAILABLE");
        FSC3Decode(plain, NSBundle.mainBundle.bundleIdentifier, installation);
        return NSNull.null;
      },
      controlBoot);
}

static BOOL FSLSV3NeedsSource2AttachRecovery(void) {
  if (!FoundationCandidateEnrollmentGateEnabled())
    return NO;
  NSString *root = [FMCCanonicalContainerBase(
      NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
          .firstObject) stringByAppendingPathComponent:@"foundation-session-v2"];
  NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:root error:nil];
  return ([names containsObject:@"candidate-key-composite.enc"] ||
          [names containsObject:@".candidate-key-composite.enc.part"]) &&
         ![names containsObject:@"candidate-key-intent.enc"] &&
         ![names containsObject:@".candidate-key-intent.enc.part"];
}
static void FSLSV3RecoverSourceBeforeAttach(NSString *boot, NSString *environment,
                                            BOOL (^cancelled)(void)) {
  if (!FSLSV3NeedsSource2AttachRecovery())
    return;
  NSDictionary *fence = FSLSV3EnrollmentLocked(
      @{@"bootId" : boot},
      ^id(NSString *root, NSData *key, NSString *installation, NSData *, NSDictionary *source, BOOL,
          BOOL) {
        FSLV3Require(!cancelled || !cancelled(), @"E_DISPOSED");
        FSCK1BuildContext context = FCG1Build();
        context.installation = installation;
        FSCEP1Publication publication(root, key, context);
        if (publication.hasIntentReadOnly() || !publication.retainedTemplateReadOnly())
          return nil;
        FSLV3Require([source[@"formatVersion"] isEqual:@2] &&
                         [source[@"fence"][@"environment"] isEqual:environment],
                     @"E_STALE_FENCE");
        return FSLV3Copy(source[@"fence"]);
      },
      boot);
  if (fence)
    FSLSV3BootstrapEnrollment(fence, boot, cancelled);
}
static NSDictionary *FSLSV3Ensure(NSDictionary *request, BOOL (^cancelled)(void) = nil) {
  FSLV3Exact(request, @[ @"protocolVersion", @"operationId", @"fence" ]);
  FSLV3Require(FSLV3Integer(request[@"protocolVersion"]) &&
                   [request[@"protocolVersion"] isEqual:@3] && FSLV3Id(request[@"operationId"]),
               @"E_INVALID_REQUEST");
  FSLV3Fence(request[@"fence"]);
  FSLSV3BootstrapEnrollment(request[@"fence"], nil, cancelled);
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
  for (id<FoundationResourceDomainOwnerV3> owner in FSLSV3Owners()) {
    FSLV3Require(!cancelled || !cancelled(), @"E_DISPOSED");
    [owner enrollCurrentIdentity:identity fence:fence];
  }
  return FSLSV3Locked(raw, ^id(FSAV3Store *owner, NSDictionary *) {
    FSLV3Require(!cancelled || !cancelled(), @"E_DISPOSED");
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
