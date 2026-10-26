#pragma once
#import <Foundation/Foundation.h>
#import <CoreFoundation/CoreFoundation.h>
#include <math.h>

// B15b production policy helper. No bridge, capabilities, IO or resource side
// effects. Native callers must hold Boot/Session and any outer resource locks.
static NSString *const FSLV3ErrorDomain = @"FoundationSessionLifecycleV3";
static void FSLV3Require(BOOL ok, NSString *code) {
  if (!ok)
    @throw [NSException exceptionWithName:FSLV3ErrorDomain reason:code userInfo:nil];
}
static BOOL FSLV3Integer(id v, long long minimum = 0) {
  if (![v isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)v) == CFBooleanGetTypeID())
    return NO;
  double d = [v doubleValue];
  return isfinite(d) && floor(d) == d && d >= minimum && d <= 9007199254740991.0;
}
static BOOL FSLV3Boolean(id v) {
  return v && CFGetTypeID((__bridge CFTypeRef)v) == CFBooleanGetTypeID();
}
static BOOL FSLV3Match(id v, NSString *pattern) {
  if (![v isKindOfClass:NSString.class])
    return NO;
  NSRange r = [v rangeOfString:pattern options:NSRegularExpressionSearch];
  return r.location == 0 && r.length == [v length];
}
static BOOL FSLV3Id(id v) {
  return FSLV3Match(v, @"^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$");
}
static BOOL FSLV3Digest(id v) {
  return FSLV3Match(v, @"^[a-f0-9]{64}$");
}
static NSArray *FSLV3Domains() {
  return @[ @"debug", @"image", @"storage", @"network" ];
}
static NSArray *FSLV3Environments() {
  return @[ @"development", @"staging", @"production" ];
}
static void FSLV3Exact(id v, NSArray *keys) {
  FSLV3Require([v isKindOfClass:NSDictionary.class], @"E_INVALID_REQUEST");
  FSLV3Require([[NSSet setWithArray:[v allKeys]] isEqual:[NSSet setWithArray:keys]],
               @"E_INVALID_REQUEST");
}
static void FSLV3Subset(id v, NSArray *keys) {
  FSLV3Require([v isKindOfClass:NSDictionary.class], @"E_INVALID_REQUEST");
  for (id key in v)
    FSLV3Require([keys containsObject:key], @"E_INVALID_REQUEST");
}
static NSData *FSLV3JSON(id v) {
  FSLV3Require([NSJSONSerialization isValidJSONObject:v], @"E_INVALID_REQUEST");
  NSError *e = nil;
  NSData *raw = [NSJSONSerialization
      dataWithJSONObject:v
                 options:(NSJSONWritingSortedKeys | NSJSONWritingWithoutEscapingSlashes)
                   error:&e];
  FSLV3Require(raw != nil, @"E_INVALID_REQUEST");
  return raw;
}
static NSMutableDictionary *FSLV3Copy(NSDictionary *v) {
  return [NSJSONSerialization JSONObjectWithData:FSLV3JSON(v)
                                         options:NSJSONReadingMutableContainers
                                           error:nil];
}
static NSUInteger FSLV3Budget(id budget) {
  FSLV3Exact(budget, @[ @"lifecycleBytes" ]);
  FSLV3Require(FSLV3Integer(budget[@"lifecycleBytes"]) &&
                   [budget[@"lifecycleBytes"] unsignedLongLongValue] > 0 &&
                   [budget[@"lifecycleBytes"] unsignedLongLongValue] <= 65536,
               @"E_INVALID_REQUEST");
  return [budget[@"lifecycleBytes"] unsignedIntegerValue];
}
static void FSLV3Identity(id v) {
  FSLV3Exact(v, @[ @"installation", @"appId", @"environment", @"accountId", @"generation" ]);
  FSLV3Require(FSLV3Id(v[@"installation"]) && FSLV3Id(v[@"appId"]) &&
                   [FSLV3Environments() containsObject:v[@"environment"]] &&
                   (v[@"accountId"] == NSNull.null || FSLV3Id(v[@"accountId"])) &&
                   FSLV3Integer(v[@"generation"]),
               @"E_INVALID_REQUEST");
}
static void FSLV3Fence(id v) {
  FSLV3Exact(
      v, @[ @"installation", @"bootId", @"realmId", @"environment", @"generation", @"revision" ]);
  FSLV3Require(FSLV3Id(v[@"installation"]) && FSLV3Id(v[@"bootId"]) && FSLV3Id(v[@"realmId"]) &&
                   [FSLV3Environments() containsObject:v[@"environment"]] &&
                   FSLV3Integer(v[@"generation"]) && FSLV3Integer(v[@"revision"]),
               @"E_INVALID_REQUEST");
}
static void FSLV3Public(id v) {
  FSLV3Exact(v, @[ @"fence", @"accountId", @"phase", @"cleanupPending", @"expiresAt" ]);
  FSLV3Fence(v[@"fence"]);
  FSLV3Require([@[ @"anonymous", @"authenticated", @"transitioning", @"blocked" ]
                   containsObject:v[@"phase"]] &&
                   FSLV3Boolean(v[@"cleanupPending"]),
               @"E_INVALID_REQUEST");
  if ([v[@"phase"] isEqual:@"authenticated"])
    FSLV3Require(FSLV3Id(v[@"accountId"]) && FSLV3Integer(v[@"expiresAt"]) &&
                     ![v[@"cleanupPending"] boolValue],
                 @"E_INVALID_REQUEST");
  else
    FSLV3Require(v[@"accountId"] == NSNull.null && v[@"expiresAt"] == NSNull.null,
                 @"E_INVALID_REQUEST");
  if ([v[@"phase"] isEqual:@"anonymous"])
    FSLV3Require(![v[@"cleanupPending"] boolValue], @"E_INVALID_REQUEST");
}
static NSDictionary *FSLV3StateIdentity(NSDictionary *state, NSString *app) {
  FSLV3Public(state);
  FSLV3Require(FSLV3Id(app), @"E_INVALID_REQUEST");
  NSDictionary *f = state[@"fence"];
  return @{
    @"installation" : f[@"installation"],
    @"appId" : app,
    @"environment" : f[@"environment"],
    @"accountId" : state[@"accountId"],
    @"generation" : f[@"generation"]
  };
}
static void FSLV3Enrollment(id e) {
  FSLV3Exact(e, @[ @"coverageId", @"environment", @"startGeneration" ]);
  FSLV3Require(FSLV3Id(e[@"coverageId"]) &&
                   [FSLV3Environments() containsObject:e[@"environment"]] &&
                   FSLV3Integer(e[@"startGeneration"]),
               @"E_INVALID_REQUEST");
}
static void FSLV3Coverage(id c) {
  FSLV3Exact(c, @[ @"coverageId", @"startGeneration", @"retiredThrough" ]);
  FSLV3Require(FSLV3Id(c[@"coverageId"]) && FSLV3Integer(c[@"startGeneration"]) &&
                   FSLV3Integer(c[@"retiredThrough"], -1) &&
                   [c[@"retiredThrough"] longLongValue] >=
                       [c[@"startGeneration"] longLongValue] - 1,
               @"E_INVALID_REQUEST");
}
static void FSLV3Confirmation(id c) {
  FSLV3Exact(c, @[ @"coverageId", @"headRevision", @"basis" ]);
  FSLV3Require(
      FSLV3Id(c[@"coverageId"]) && FSLV3Integer(c[@"headRevision"]) &&
          [@[ @"physical", @"covered-empty", @"retired-range" ] containsObject:c[@"basis"]],
      @"E_INVALID_REQUEST");
}
static void FSLV3Lifecycle(id v, id budget) {
  NSUInteger limit = FSLV3Budget(budget);
  FSLV3Exact(v, @[
    @"formatVersion", @"producerClosedThrough", @"enrollment", @"candidates",
    @"candidateAuthorization", @"cleanupConfirmation", @"migration"
  ]);
  FSLV3Require(FSLV3Integer(v[@"formatVersion"]) && [v[@"formatVersion"] isEqual:@3] &&
                   FSLV3Integer(v[@"producerClosedThrough"], -1),
               @"E_INVALID_REQUEST");
  FSLV3Subset(v[@"enrollment"], FSLV3Domains());
  NSMutableSet *coverageIds = [NSMutableSet new];
  for (NSString *domain in v[@"enrollment"]) {
    id e = v[@"enrollment"][domain];
    FSLV3Enrollment(e);
    FSLV3Require(![coverageIds containsObject:e[@"coverageId"]], @"E_INVALID_REQUEST");
    [coverageIds addObject:e[@"coverageId"]];
  }
  FSLV3Require([v[@"candidates"] isKindOfClass:NSArray.class], @"E_INVALID_REQUEST");
  FSLV3Require([v[@"candidates"] count] <= 4, @"E_IDENTITY_METADATA_CAPACITY");
  NSMutableArray *candidates = [NSMutableArray new];
  NSMutableSet *tickets = [NSMutableSet new], *candidateIdentities = [NSMutableSet new],
               *candidateGenerations = [NSMutableSet new];
  for (id c in v[@"candidates"]) {
    FSLV3Exact(c, @[ @"ticket", @"identity" ]);
    FSLV3Identity(c[@"identity"]);
    FSLV3Require(FSLV3Id(c[@"ticket"]) && ![candidates containsObject:c] &&
                     ![tickets containsObject:c[@"ticket"]] &&
                     ![candidateIdentities containsObject:c[@"identity"]] &&
                     ![candidateGenerations containsObject:c[@"identity"][@"generation"]],
                 @"E_INVALID_REQUEST");
    [candidates addObject:c];
    [tickets addObject:c[@"ticket"]];
    [candidateIdentities addObject:c[@"identity"]];
    [candidateGenerations addObject:c[@"identity"][@"generation"]];
  }
  id auth = v[@"candidateAuthorization"];
  if (auth != NSNull.null) {
    FSLV3Exact(auth, @[ @"ticket", @"identity", @"credentialCommitment", @"admitted" ]);
    FSLV3Identity(auth[@"identity"]);
    FSLV3Require(FSLV3Id(auth[@"ticket"]) && FSLV3Digest(auth[@"credentialCommitment"]),
                 @"E_INVALID_REQUEST");
    FSLV3Subset(auth[@"admitted"], FSLV3Domains());
    for (NSString *d in auth[@"admitted"]) {
      id e = v[@"enrollment"][d];
      FSLV3Require(e && [auth[@"admitted"][d] isEqual:e[@"coverageId"]], @"E_CANDIDATE_MISMATCH");
    }
  }
  id confirmation = v[@"cleanupConfirmation"];
  if (confirmation != NSNull.null) {
    FSLV3Exact(confirmation, @[ @"ticket", @"previous", @"domains" ]);
    FSLV3Require(FSLV3Id(confirmation[@"ticket"]), @"E_INVALID_REQUEST");
    FSLV3Identity(confirmation[@"previous"]);
    FSLV3Subset(confirmation[@"domains"], FSLV3Domains());
    for (NSString *d in confirmation[@"domains"]) {
      FSLV3Confirmation(confirmation[@"domains"][d]);
    }
  }
  // Composite migration codec/IO is a separate B15b work package. Reject it
  // explicitly instead of treating an unvalidated asset reference as authority.
  FSLV3Require(v[@"migration"] == NSNull.null, @"E_LIFECYCLE_UNSUPPORTED");
  FSLV3Require(FSLV3JSON(v).length <= limit, @"E_IDENTITY_METADATA_CAPACITY");
}
static void FSLV3IOSPending(id p) {
  FSLV3Exact(p, @[ @"ticket", @"intent", @"cleanupPrevious", @"acked", @"bootId", @"realmId" ]);
  FSLV3Require(FSLV3Id(p[@"ticket"]) && FSLV3Id(p[@"bootId"]) && FSLV3Id(p[@"realmId"]) &&
                   [@[ @"restore", @"switch", @"logout", @"expire", @"revoke" ]
                       containsObject:p[@"intent"]] &&
                   FSLV3Boolean(p[@"acked"]),
               @"E_INVALID_REQUEST");
  FSLV3Public(p[@"cleanupPrevious"]);
}
static void FSLV3Scope(NSDictionary *identity, NSDictionary *state, NSString *app,
                       NSString *installation) {
  FSLV3Identity(identity);
  FSLV3Public(state);
  FSLV3Require(FSLV3Id(app) && FSLV3Id(installation), @"E_INVALID_REQUEST");
  FSLV3Require([identity[@"appId"] isEqual:app] &&
                   [identity[@"installation"] isEqual:installation] &&
                   [state[@"fence"][@"installation"] isEqual:installation] &&
                   [identity[@"environment"] isEqual:state[@"fence"][@"environment"]],
               @"E_STALE_FENCE");
}
// Structural decoding is separate from native state association. Future loaders
// may inspect an old realm's pending record, but it never grants current actions.
static void FSLV3AssociateNativeState(NSDictionary *state, id pending, NSDictionary *life,
                                      NSString *app, NSString *installation, id budget,
                                      BOOL requireFreshRealm) {
  FSLV3Lifecycle(life, budget);
  FSLV3Public(state);
  NSDictionary *current = FSLV3StateIdentity(state, app);
  FSLV3Scope(current, state, app, installation);
  long long generation = [current[@"generation"] longLongValue];
  FSLV3Require([life[@"producerClosedThrough"] longLongValue] < generation, @"E_INVALID_REQUEST");
  for (NSString *d in life[@"enrollment"]) {
    id e = life[@"enrollment"][d];
    FSLV3Require([e[@"environment"] isEqual:current[@"environment"]] &&
                     [e[@"startGeneration"] longLongValue] <= generation,
                 @"E_INVALID_REQUEST");
  }
  for (id c in life[@"candidates"]) {
    FSLV3Require([c[@"identity"][@"environment"] isEqual:current[@"environment"]],
                 @"E_INVALID_REQUEST");
    FSLV3Scope(c[@"identity"], state, app, installation);
    FSLV3Require([c[@"identity"][@"generation"] longLongValue] <= generation, @"E_INVALID_REQUEST");
  }
  if (life[@"candidateAuthorization"] != NSNull.null) {
    id a = life[@"candidateAuthorization"];
    FSLV3Require([life[@"candidates"]
                     containsObject:@{@"ticket" : a[@"ticket"], @"identity" : a[@"identity"]}],
                 @"E_CANDIDATE_MISMATCH");
  }
  if (life[@"candidateAuthorization"] != NSNull.null)
    FSLV3Require([state[@"phase"] isEqual:@"transitioning"] &&
                     ![state[@"cleanupPending"] boolValue],
                 @"E_CANDIDATE_MISMATCH");
  BOOL hasPending = pending && pending != NSNull.null;
  if (hasPending) {
    FSLV3IOSPending(pending);
    if (requireFreshRealm)
      FSLV3Require([pending[@"bootId"] isEqual:state[@"fence"][@"bootId"]] &&
                       [pending[@"realmId"] isEqual:state[@"fence"][@"realmId"]],
                   @"E_STALE_FENCE");
    FSLV3Require([@[ @"transitioning", @"blocked" ] containsObject:state[@"phase"]] &&
                     [state[@"cleanupPending"] boolValue] != [pending[@"acked"] boolValue],
                 @"E_CLEANUP_REQUIRED");
    FSLV3Scope(FSLV3StateIdentity(pending[@"cleanupPrevious"], app), state, app, installation);
    FSLV3Require([pending[@"cleanupPrevious"][@"fence"][@"generation"] longLongValue] < generation,
                 @"E_INVALID_REQUEST");
  } else
    FSLV3Require([@[ @"anonymous", @"authenticated" ] containsObject:state[@"phase"]],
                 @"E_INVALID_REQUEST");
  id auth = life[@"candidateAuthorization"];
  if (auth != NSNull.null) {
    FSLV3Scope(auth[@"identity"], state, app, installation);
    FSLV3Require(
        hasPending && [state[@"phase"] isEqual:@"transitioning"] && [pending[@"acked"] boolValue] &&
            [auth[@"ticket"] isEqual:pending[@"ticket"]] &&
            [auth[@"identity"][@"generation"] longLongValue] == generation &&
            (!requireFreshRealm || ([pending[@"bootId"] isEqual:state[@"fence"][@"bootId"]] &&
                                    [pending[@"realmId"] isEqual:state[@"fence"][@"realmId"]])),
        @"E_CANDIDATE_MISMATCH");
  }
  id c = life[@"cleanupConfirmation"];
  if (c != NSNull.null) {
    FSLV3Require([c[@"previous"][@"environment"] isEqual:current[@"environment"]] &&
                     [c[@"previous"][@"generation"] longLongValue] < generation,
                 @"E_INVALID_REQUEST");
    FSLV3Scope(c[@"previous"], state, app, installation);
    FSLV3Require(hasPending && [c[@"ticket"] isEqual:pending[@"ticket"]] &&
                     [c[@"previous"] isEqual:FSLV3StateIdentity(pending[@"cleanupPrevious"], app)],
                 @"E_CLEANUP_REQUIRED");
  }
}
// Validates an authenticated retained snapshot without granting fresh realm
// authority. Load/recovery and negative closure only; never a producer gate.
static void FSLV3RetainedSnapshot(NSDictionary *state, id pending, NSDictionary *life,
                                  NSString *app, NSString *installation, id budget) {
  FSLV3AssociateNativeState(state, pending, life, app, installation, budget, NO);
}
static void FSLV3Authority(NSDictionary *state, id pending, NSDictionary *life, NSString *app,
                           NSString *installation, id budget) {
  FSLV3AssociateNativeState(state, pending, life, app, installation, budget, YES);
}
// iOS stores refresh separately from transition pending; generation stays active.
static void FSLV3RefreshAuthority(NSDictionary *state, NSDictionary *refresh, NSDictionary *life,
                                  NSString *app, NSString *installation, id budget) {
  FSLV3Authority(state, NSNull.null, life, app, installation, budget);
  FSLV3Exact(refresh, @[ @"ticket", @"deadline", @"bootId", @"realmId" ]);
  FSLV3Require(FSLV3Id(refresh[@"ticket"]) && FSLV3Integer(refresh[@"deadline"]) &&
                   FSLV3Id(refresh[@"bootId"]) && FSLV3Id(refresh[@"realmId"]),
               @"E_INVALID_REQUEST");
  FSLV3Require([refresh[@"bootId"] isEqual:state[@"fence"][@"bootId"]] &&
                   [refresh[@"realmId"] isEqual:state[@"fence"][@"realmId"]],
               @"E_STALE_FENCE");
  FSLV3Require([state[@"phase"] isEqual:@"authenticated"] && ![state[@"cleanupPending"] boolValue],
               @"E_CLEANUP_REQUIRED");
}
static void FSLV3RequireEnrollment(NSDictionary *life, NSString *domain, NSDictionary *identity) {
  FSLV3Require([FSLV3Domains() containsObject:domain], @"E_INVALID_REQUEST");
  NSDictionary *e = life[@"enrollment"][domain];
  FSLV3Require(e && [e[@"environment"] isEqual:identity[@"environment"]] &&
                   [identity[@"generation"] longLongValue] >= [e[@"startGeneration"] longLongValue],
               @"E_MIGRATION_REQUIRED");
}
static void FSLV3Current(NSDictionary *state, NSDictionary *life, NSDictionary *request,
                         NSString *app, NSString *installation, unsigned long long now, id budget,
                         id pending = NSNull.null) {
  FSLV3Authority(state, pending, life, app, installation, budget);
  FSLV3Exact(request, @[ @"protocolVersion", @"identity", @"fence" ]);
  FSLV3Require(FSLV3Integer(request[@"protocolVersion"]) &&
                   [request[@"protocolVersion"] isEqual:@3] && FSLV3Integer(@(now)),
               @"E_INVALID_REQUEST");
  FSLV3Fence(request[@"fence"]);
  FSLV3Scope(request[@"identity"], state, app, installation);
  FSLV3Require([request[@"fence"] isEqual:state[@"fence"]] &&
                   [request[@"identity"] isEqual:FSLV3StateIdentity(state, app)],
               @"E_STALE_FENCE");
  FSLV3Require([@[ @"anonymous", @"authenticated" ] containsObject:state[@"phase"]] &&
                   ![state[@"cleanupPending"] boolValue],
               @"E_CLEANUP_REQUIRED");
  FSLV3Require([request[@"identity"][@"generation"] longLongValue] >
                   [life[@"producerClosedThrough"] longLongValue],
               @"E_IDENTITY_RETIRED");
  if ([state[@"phase"] isEqual:@"authenticated"])
    FSLV3Require([state[@"expiresAt"] unsignedLongLongValue] > now, @"E_STALE_FENCE");
}
static void FSLV3Pending(NSDictionary *state, id pending, NSDictionary *life, NSDictionary *request,
                         NSString *app, NSString *installation, id budget) {
  FSLV3Authority(state, pending, life, app, installation, budget);
  FSLV3Exact(request,
             @[ @"protocolVersion", @"previousIdentity", @"currentFence", @"cleanupTicket" ]);
  FSLV3Require(FSLV3Integer(request[@"protocolVersion"]) &&
                   [request[@"protocolVersion"] isEqual:@3] && FSLV3Id(request[@"cleanupTicket"]),
               @"E_INVALID_REQUEST");
  FSLV3Fence(request[@"currentFence"]);
  FSLV3Identity(request[@"previousIdentity"]);
  FSLV3Require([request[@"previousIdentity"][@"appId"] isEqual:app] &&
                   [request[@"previousIdentity"][@"installation"] isEqual:installation],
               @"E_STALE_FENCE");
  FSLV3Require(pending && pending != NSNull.null, @"E_STALE_FENCE");
  FSLV3IOSPending(pending);
  FSLV3Require([@[ @"transitioning", @"blocked" ] containsObject:state[@"phase"]] &&
                   [request[@"currentFence"] isEqual:state[@"fence"]] &&
                   [pending[@"bootId"] isEqual:state[@"fence"][@"bootId"]] &&
                   [pending[@"realmId"] isEqual:state[@"fence"][@"realmId"]],
               @"E_STALE_FENCE");
  FSLV3Require([state[@"cleanupPending"] boolValue] && ![pending[@"acked"] boolValue],
               @"E_CLEANUP_REQUIRED");
  FSLV3Require([pending[@"ticket"] isEqual:request[@"cleanupTicket"]] &&
                   [request[@"previousIdentity"]
                       isEqual:FSLV3StateIdentity(pending[@"cleanupPrevious"], app)] &&
                   [request[@"previousIdentity"][@"generation"] longLongValue] <
                       [state[@"fence"][@"generation"] longLongValue],
               @"E_CANDIDATE_MISMATCH");
}
static void FSLV3CandidateContext(NSDictionary *state, id pending, NSDictionary *life,
                                  NSDictionary *request, NSString *app, NSString *installation,
                                  id budget) {
  FSLV3Authority(state, pending, life, app, installation, budget);
  FSLV3Exact(request, @[ @"protocolVersion", @"identity", @"currentFence", @"transitionTicket" ]);
  FSLV3Require(FSLV3Integer(request[@"protocolVersion"]) &&
                   [request[@"protocolVersion"] isEqual:@3] &&
                   FSLV3Id(request[@"transitionTicket"]),
               @"E_INVALID_REQUEST");
  FSLV3Fence(request[@"currentFence"]);
  FSLV3Identity(request[@"identity"]);
  FSLV3Require([request[@"identity"][@"appId"] isEqual:app] &&
                   [request[@"identity"][@"installation"] isEqual:installation],
               @"E_STALE_FENCE");
  FSLV3Require(pending && pending != NSNull.null, @"E_STALE_FENCE");
  FSLV3IOSPending(pending);
  FSLV3Require([state[@"phase"] isEqual:@"transitioning"] &&
                   [request[@"currentFence"] isEqual:state[@"fence"]] &&
                   [pending[@"bootId"] isEqual:state[@"fence"][@"bootId"]] &&
                   [pending[@"realmId"] isEqual:state[@"fence"][@"realmId"]],
               @"E_STALE_FENCE");
  FSLV3Require([pending[@"acked"] boolValue] && ![state[@"cleanupPending"] boolValue],
               @"E_CLEANUP_REQUIRED");
  FSLV3Require([pending[@"ticket"] isEqual:request[@"transitionTicket"]] &&
                   [request[@"identity"][@"environment"] isEqual:state[@"fence"][@"environment"]] &&
                   [request[@"identity"][@"generation"] isEqual:state[@"fence"][@"generation"]],
               @"E_CANDIDATE_MISMATCH");
  if ([@[ @"logout", @"expire", @"revoke" ] containsObject:pending[@"intent"]])
    FSLV3Require(request[@"identity"][@"accountId"] == NSNull.null, @"E_CANDIDATE_MISMATCH");
}
static void FSLV3Candidate(NSDictionary *state, id pending, NSDictionary *life,
                           NSDictionary *request, NSString *app, NSString *installation,
                           id budget) {
  FSLV3CandidateContext(state, pending, life, request, app, installation, budget);
  id auth = life[@"candidateAuthorization"];
  FSLV3Require(auth != NSNull.null && [auth[@"ticket"] isEqual:request[@"transitionTicket"]] &&
                   [auth[@"identity"] isEqual:request[@"identity"]],
               @"E_CANDIDATE_MISMATCH");
}
static NSDictionary *FSLV3CheckACK(NSDictionary *state, id pending, NSDictionary *life,
                                   NSDictionary *request, NSString *app, NSString *installation,
                                   id budget) {
  FSLV3Exact(request, @[
    @"protocolVersion", @"previousIdentity", @"currentFence", @"cleanupTicket", @"operationId",
    @"query"
  ]);
  FSLV3Require(FSLV3Id(request[@"operationId"]), @"E_INVALID_REQUEST");
  NSDictionary *context = @{
    @"protocolVersion" : request[@"protocolVersion"],
    @"previousIdentity" : request[@"previousIdentity"],
    @"currentFence" : request[@"currentFence"],
    @"cleanupTicket" : request[@"cleanupTicket"]
  };
  FSLV3Pending(state, pending, life, context, app, installation, budget);
  id query = request[@"query"];
  FSLV3Exact(query, @[ @"realmId", @"cleanupTicket", @"previousIdentity", @"status", @"mode" ]);
  FSLV3Identity(query[@"previousIdentity"]);
  FSLV3Require(FSLV3Id(query[@"realmId"]) && FSLV3Id(query[@"cleanupTicket"]),
               @"E_INVALID_REQUEST");
  FSLV3Require([query[@"realmId"] isEqual:state[@"fence"][@"realmId"]] &&
                   [query[@"cleanupTicket"] isEqual:request[@"cleanupTicket"]] &&
                   [query[@"previousIdentity"] isEqual:request[@"previousIdentity"]] &&
                   [query[@"status"] isEqual:@"settled"] &&
                   [@[ @"old-realm-settled", @"cold-realm-absent" ] containsObject:query[@"mode"]],
               @"E_CLEANUP_REQUIRED");
  id confirmation = life[@"cleanupConfirmation"];
  FSLV3Require(confirmation != NSNull.null &&
                   [confirmation[@"ticket"] isEqual:request[@"cleanupTicket"]] &&
                   [confirmation[@"previous"] isEqual:request[@"previousIdentity"]],
               @"E_CLEANUP_REQUIRED");
  FSLV3Require([request[@"previousIdentity"][@"generation"] longLongValue] <=
                   [life[@"producerClosedThrough"] longLongValue],
               @"E_CLEANUP_REQUIRED");
  for (NSString *d in FSLV3Domains()) {
    id c = confirmation[@"domains"][d], e = life[@"enrollment"][d];
    FSLV3Require(c && e && [c[@"coverageId"] isEqual:e[@"coverageId"]] &&
                     [e[@"environment"] isEqual:request[@"previousIdentity"][@"environment"]],
                 @"E_CLEANUP_REQUIRED");
    if (![c[@"basis"] isEqual:@"physical"])
      FSLV3Require([request[@"previousIdentity"][@"generation"] longLongValue] >=
                       [e[@"startGeneration"] longLongValue],
                   @"E_CLEANUP_REQUIRED");
  }
  return FSLV3Copy(confirmation[@"domains"]);
}
static NSDictionary *FSLV3CloseBefore(NSDictionary *before, id beforePending, NSDictionary *after,
                                      NSDictionary *life, NSString *app, NSString *installation,
                                      id budget) {
  // Negative-only native hook: cold attach may retain old pending owners. No
  // caller-supplied before/after state or fresh-authority grant is exposed.
  FSLV3RetainedSnapshot(before, beforePending, life, app, installation, budget);
  FSLV3Public(after);
  NSDictionary *b = before[@"fence"], *a = after[@"fence"];
  for (NSString *k in @[ @"installation", @"bootId", @"realmId", @"environment" ])
    FSLV3Require([a[k] isEqual:b[k]], @"E_STALE_FENCE");
  FSLV3Require([a[@"generation"] longLongValue] == [b[@"generation"] longLongValue] + 1 &&
                   [a[@"revision"] longLongValue] > [b[@"revision"] longLongValue],
               @"E_STALE_FENCE");
  FSLV3Require([@[ @"transitioning", @"blocked" ] containsObject:after[@"phase"]] &&
                   [after[@"cleanupPending"] boolValue],
               @"E_CLEANUP_REQUIRED");
  NSMutableDictionary *next = FSLV3Copy(life);
  if ([a[@"generation"] longLongValue] > [b[@"generation"] longLongValue])
    next[@"producerClosedThrough"] =
        @(MAX([life[@"producerClosedThrough"] longLongValue], [b[@"generation"] longLongValue]));
  next[@"candidateAuthorization"] = NSNull.null;
  next[@"cleanupConfirmation"] = NSNull.null;
  FSLV3Lifecycle(next, budget);
  return next;
}
// Inventory is private native-derived input captured under the domain OS lock.
// This returns a metadata plan only; caller must revalidate before durable commit.
static NSDictionary *FSLV3Compact(NSDictionary *state, id pending, NSDictionary *life,
                                  NSDictionary *request, NSDictionary *inventory, NSString *app,
                                  NSString *installation, id budget) {
  FSLV3Authority(state, pending, life, app, installation, budget);
  FSLV3Exact(request, @[ @"protocolVersion", @"domain", @"fence" ]);
  FSLV3Require(FSLV3Integer(request[@"protocolVersion"]) &&
                   [request[@"protocolVersion"] isEqual:@3] &&
                   [FSLV3Domains() containsObject:request[@"domain"]],
               @"E_INVALID_REQUEST");
  FSLV3Fence(request[@"fence"]);
  NSDictionary *current = FSLV3StateIdentity(state, app);
  FSLV3Scope(current, state, app, installation);
  FSLV3Require([request[@"fence"] isEqual:state[@"fence"]], @"E_STALE_FENCE");
  FSLV3Exact(inventory, @[ @"coverage", @"records", @"pins" ]);
  FSLV3Coverage(inventory[@"coverage"]);
  id e = life[@"enrollment"][request[@"domain"]], coverage = inventory[@"coverage"];
  FSLV3Require(e != nil, @"E_MIGRATION_REQUIRED");
  FSLV3Require([e[@"coverageId"] isEqual:coverage[@"coverageId"]] &&
                   [e[@"startGeneration"] isEqual:coverage[@"startGeneration"]] &&
                   [e[@"environment"] isEqual:current[@"environment"]],
               @"E_RECOVERY_REQUIRED");
  FSLV3Require([inventory[@"records"] isKindOfClass:NSArray.class] &&
                   [inventory[@"pins"] isKindOfClass:NSArray.class],
               @"E_INVALID_REQUEST");
  FSLV3Require([inventory[@"records"] count] <= 512 && [inventory[@"pins"] count] <= 512,
               @"E_IDENTITY_METADATA_CAPACITY");
  NSMutableArray *pins = [NSMutableArray arrayWithObject:current];
  if (pending && pending != NSNull.null) {
    FSLV3IOSPending(pending);
    [pins addObject:FSLV3StateIdentity(pending[@"cleanupPrevious"], app)];
  }
  for (NSDictionary *c in life[@"candidates"])
    [pins addObject:c[@"identity"]];
  if (life[@"candidateAuthorization"] != NSNull.null)
    [pins addObject:life[@"candidateAuthorization"][@"identity"]];
  if (life[@"cleanupConfirmation"] != NSNull.null)
    [pins addObject:life[@"cleanupConfirmation"][@"previous"]];
  NSMutableArray *seen = [NSMutableArray new];
  NSMutableSet *generations = [NSMutableSet new];
  for (id row in inventory[@"records"]) {
    FSLV3Exact(row, @[ @"identity", @"status" ]);
    FSLV3Scope(row[@"identity"], state, app, installation);
    FSLV3Require([row[@"identity"][@"generation"] longLongValue] <=
                         [current[@"generation"] longLongValue] &&
                     [@[ @"prepared", @"retiring", @"completed" ] containsObject:row[@"status"]] &&
                     ![seen containsObject:row[@"identity"]] &&
                     ![generations containsObject:row[@"identity"][@"generation"]],
                 @"E_INVALID_REQUEST");
    [seen addObject:row[@"identity"]];
    [generations addObject:row[@"identity"][@"generation"]];
    if (![row[@"status"] isEqual:@"completed"])
      [pins addObject:row[@"identity"]];
  }
  [pins addObjectsFromArray:inventory[@"pins"]];
  long long retired = [life[@"producerClosedThrough"] longLongValue];
  FSLV3Require([coverage[@"retiredThrough"] longLongValue] <= retired &&
                   [coverage[@"retiredThrough"] longLongValue] <
                       [current[@"generation"] longLongValue],
               @"E_RECOVERY_REQUIRED");
  for (id pin in pins) {
    FSLV3Scope(pin, state, app, installation);
    FSLV3Require([pin[@"generation"] longLongValue] <= [current[@"generation"] longLongValue],
                 @"E_INVALID_REQUEST");
    if ([pin[@"generation"] longLongValue] >= [coverage[@"startGeneration"] longLongValue])
      retired = MIN(retired, [pin[@"generation"] longLongValue] - 1);
  }
  // Legacy (< E) resources do not manufacture coverage of pre-enrollment time.
  retired = MAX(retired, [coverage[@"startGeneration"] longLongValue] - 1);
  FSLV3Require(retired >= [coverage[@"retiredThrough"] longLongValue], @"E_RECOVERY_REQUIRED");
  NSMutableArray *retained = [NSMutableArray new], *removed = [NSMutableArray new];
  for (NSDictionary *row in inventory[@"records"]) {
    long long generation = [row[@"identity"][@"generation"] longLongValue];
    if ([row[@"status"] isEqual:@"completed"] &&
        generation >= [coverage[@"startGeneration"] longLongValue] && generation <= retired)
      [removed addObject:row[@"identity"]];
    else
      [retained addObject:row];
  }
  return FSLV3Copy(@{
    @"coverage" : @{
      @"coverageId" : coverage[@"coverageId"],
      @"startGeneration" : coverage[@"startGeneration"],
      @"retiredThrough" : @(retired)
    },
    @"retained" : retained,
    @"removed" : removed
  });
}
// Range-only observation: never an owner/account proof or Session ACK input.
static NSDictionary *FSLV3InspectRetired(NSDictionary *state, id pending, NSDictionary *life,
                                         NSDictionary *request, NSDictionary *coverage,
                                         NSString *app, NSString *installation, id budget) {
  FSLV3Authority(state, pending, life, app, installation, budget);
  FSLV3Exact(request, @[ @"protocolVersion", @"domain", @"fence", @"generation" ]);
  FSLV3Require(FSLV3Integer(request[@"protocolVersion"]) &&
                   [request[@"protocolVersion"] isEqual:@3] &&
                   [FSLV3Domains() containsObject:request[@"domain"]] &&
                   FSLV3Integer(request[@"generation"]),
               @"E_INVALID_REQUEST");
  FSLV3Fence(request[@"fence"]);
  FSLV3Require([request[@"fence"] isEqual:state[@"fence"]], @"E_STALE_FENCE");
  FSLV3Coverage(coverage);
  id e = life[@"enrollment"][request[@"domain"]];
  FSLV3Require(e != nil, @"E_MIGRATION_REQUIRED");
  FSLV3Require([e[@"coverageId"] isEqual:coverage[@"coverageId"]] &&
                   [e[@"startGeneration"] isEqual:coverage[@"startGeneration"]] &&
                   [e[@"environment"] isEqual:state[@"fence"][@"environment"]] &&
                   [coverage[@"retiredThrough"] longLongValue] <
                       [state[@"fence"][@"generation"] longLongValue] &&
                   [coverage[@"retiredThrough"] longLongValue] <=
                       [life[@"producerClosedThrough"] longLongValue],
               @"E_RECOVERY_REQUIRED");
  long long generation = [request[@"generation"] longLongValue];
  FSLV3Require(generation >= [coverage[@"startGeneration"] longLongValue] &&
                   generation <= [coverage[@"retiredThrough"] longLongValue],
               @"E_HISTORY_PRUNED");
  NSMutableDictionary *out = FSLV3Copy(request);
  out[@"status"] = @"retired-covered";
  out[@"coverageId"] = coverage[@"coverageId"];
  out[@"startGeneration"] = coverage[@"startGeneration"];
  out[@"retiredThrough"] = coverage[@"retiredThrough"];
  return out;
}
