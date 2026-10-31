#pragma once
#import "FoundationSessionPayloadCodecV3.h"
#import "FoundationSessionCandidateCommitmentV3.h"
#import "FoundationSessionEmbeddedDomainReducerV3.h"
#import "FoundationSessionDebugTransitionV3.h"

// Native-private business transitions. The owner supplies authenticated payloads
// under actual Boot/Session locks and commits through its ordinary durable WAL.
static NSDictionary *FSBV3Public(NSDictionary *value) {
  id pending = value[@"pending"];
  return @{
    @"fence" : value[@"fence"],
    @"phase" : value[@"phase"],
    @"accountId" : value[@"accountId"],
    @"expiresAt" : value[@"expiresAt"],
    @"cleanupPending" : @(![pending isEqual:NSNull.null] && ![pending[@"acked"] boolValue])
  };
}
static void FSBV3TrimReceipts(NSMutableDictionary *value) {
  NSMutableSet *pins = [NSMutableSet new];
  id pending = value[@"pending"];
  if (pending != NSNull.null)
    [pins addObject:pending[@"ticket"]];
  if (value[@"refresh"] != NSNull.null)
    [pins addObject:value[@"refresh"][@"ticket"]];
  NSDictionary *life = value[@"lifecycle"];
  for (NSString *key in @[ @"candidateAuthorization", @"cleanupConfirmation" ])
    if (life[key] != NSNull.null)
      [pins addObject:life[key][@"ticket"]];
  for (NSDictionary *candidate in life[@"candidates"])
    [pins addObject:candidate[@"ticket"]];
  BOOL (^pinned)(NSDictionary *) = ^BOOL(NSDictionary *result) {
    for (NSString *key in @[ @"ticket", @"transitionTicket", @"cleanupTicket" ])
      if (result[key] && [pins containsObject:result[key]])
        return YES;
    return NO;
  };
  NSMutableDictionary *legacy = value[@"receipts"];
  NSMutableArray *order = value[@"order"], *rows = value[@"lifecycleReceipts"];
  while (legacy.count + rows.count + 1 > 224 ||
         FSC3JSON(@{@"receipts" : legacy, @"lifecycleReceipts" : rows, @"order" : order}).length >
             163840) {
    NSString *remove = nil;
    for (NSString *operation in order)
      if (!pinned(legacy[operation][@"receipt"])) {
        remove = operation;
        break;
      }
    if (remove) {
      [legacy removeObjectForKey:remove];
      [order removeObject:remove];
      continue;
    }
    NSUInteger index =
        [rows indexOfObjectPassingTest:^BOOL(NSDictionary *row, NSUInteger i, BOOL *stop) {
          return !pinned(row[@"result"]);
        }];
    FSLV3Require(index != NSNotFound, @"E_IDENTITY_METADATA_CAPACITY");
    [rows removeObjectAtIndex:index];
  }
}
static NSString *FSBV3LegacyRequestHash(NSDictionary *request) {
  NSError *error = nil;
  NSData *bytes = [NSJSONSerialization dataWithJSONObject:request
                                                  options:NSJSONWritingSortedKeys
                                                    error:&error];
  FSLV3Require(bytes != nil && error == nil, @"E_INVALID_REQUEST");
  uint8_t hash[32];
  CC_SHA256(bytes.bytes, (CC_LONG)bytes.length, hash);
  NSMutableString *digest = [NSMutableString new];
  for (NSUInteger i = 0; i < 32; i++)
    [digest appendFormat:@"%02x", hash[i]];
  return digest;
}
// Read-only public result projection. No restoreCandidate/token is persisted or
// reconstructed; absence is unknown rather than permission to execute again.
static NSDictionary *FSBV3InspectSessionOperation(NSDictionary *source, NSString *operation,
                                                  NSString *app, NSString *installation) {
  FSC3Validate(source, app, installation);
  FSLV3Require(FSLV3Id(operation), @"E_INVALID_REQUEST");
  NSDictionary *row = source[@"receipts"][operation];
  if (!row)
    return nil;
  NSMutableDictionary *reply = [@{@"receipt" : FSLV3Copy(row[@"receipt"])} mutableCopy];
  if (row[@"cleanupPrevious"])
    reply[@"cleanupPrevious"] = FSLV3Copy(row[@"cleanupPrevious"]);
  return reply;
}

static NSDictionary *FSBV3RetainedLegacyReply(NSDictionary *source, NSDictionary *request) {
  NSString *operation = request[@"operationId"];
  FSLV3Require(FSLV3Id(operation), @"E_INVALID_REQUEST");
  NSString *digest = FSBV3LegacyRequestHash(request);
  NSDictionary *row = source[@"receipts"][operation];
  if (row) {
    FSLV3Require([row[@"requestHash"] isEqual:digest], @"E_CANDIDATE_MISMATCH");
    NSMutableDictionary *reply = [@{@"receipt" : FSLV3Copy(row[@"receipt"])} mutableCopy];
    if (row[@"cleanupPrevious"])
      reply[@"cleanupPrevious"] = FSLV3Copy(row[@"cleanupPrevious"]);
    return reply;
  }
  for (NSDictionary *other in source[@"lifecycleReceipts"])
    FSLV3Require(![other[@"operationId"] isEqual:operation], @"E_CANDIDATE_MISMATCH");
  return nil;
}
static void FSBV3MigrationDigests(NSMutableDictionary *value);
static NSDictionary *FSBV3NegativeTransition(NSDictionary *source, NSDictionary *request,
                                             NSString *app, NSString *installation,
                                             NSString * (^requestCommitment)(NSDictionary *),
                                             NSString * (^allocateTicket)(void),
                                             NSNumber *admittedAt = nil) {
  FSC3Validate(source, app, installation);
  NSString *kind = request[@"kind"];
  FSLV3Require([@[ @"begin", @"fail" ] containsObject:kind], @"E_INVALID_REQUEST");
  NSMutableArray *keys = [@[ @"protocolVersion", @"kind", @"operationId", @"fence" ] mutableCopy];
  [keys addObjectsFromArray:[kind isEqual:@"begin"] ? @[ @"intent", @"nextEnvironment" ]
                                                    : @[ @"ticket", @"reason" ]];
  FSLV3Exact(request, keys);
  FSLV3Require(FSLV3Integer(request[@"protocolVersion"]) &&
                   [request[@"protocolVersion"] isEqual:@2] && FSLV3Id(request[@"operationId"]),
               @"E_INVALID_REQUEST");
  NSString *operation = request[@"operationId"];
  NSString *hash = requestCommitment(request);
  FSLV3Require(FSLV3Digest(hash), @"E_INVALID_REQUEST");
  NSDictionary *cached = source[@"receipts"][operation];
  if (cached) {
    FSLV3Require([cached[@"requestHash"] isEqual:hash], @"E_CANDIDATE_MISMATCH");
    NSMutableDictionary *reply = [@{@"receipt" : cached[@"receipt"]} mutableCopy];
    if (cached[@"cleanupPrevious"])
      reply[@"cleanupPrevious"] = cached[@"cleanupPrevious"];
    return @{@"payload" : FSLV3Copy(source), @"reply" : reply, @"changed" : @NO};
  }
  for (NSDictionary *record in source[@"lifecycleReceipts"])
    FSLV3Require(![record[@"operationId"] isEqual:operation], @"E_CANDIDATE_MISMATCH");
  NSDictionary *before = FSBV3Public(source);
  NSDictionary *fence = source[@"fence"];
  FSLV3Fence(request[@"fence"]);
  FSLV3Require([fence isEqual:request[@"fence"]], @"E_STALE_FENCE");
  NSMutableDictionary *value = FSLV3Copy(source);
  id pending = source[@"pending"];
  NSDictionary *previous = ![pending isEqual:NSNull.null] ? pending[@"cleanupPrevious"] : before;
  NSString *ticket, *intent;
  if ([kind isEqual:@"begin"]) {
    intent = request[@"intent"];
    FSLV3Require(
        [@[ @"restore", @"switch", @"logout", @"expire", @"revoke" ] containsObject:intent],
        @"E_INVALID_REQUEST");
    FSLV3Require([request[@"nextEnvironment"] isEqual:fence[@"environment"]],
                 @"E_LIFECYCLE_UNSUPPORTED");
    ticket = allocateTicket();
    FSLV3Require(FSLV3Id(ticket), @"E_INVALID_REQUEST");
  } else {
    id active = ![pending isEqual:NSNull.null] ? pending : source[@"refresh"];
    FSLV3Require(![active isEqual:NSNull.null] && [active[@"ticket"] isEqual:request[@"ticket"]],
                 @"E_CANDIDATE_MISMATCH");
    FSLV3Require([active[@"bootId"] isEqual:fence[@"bootId"]] &&
                     [active[@"realmId"] isEqual:fence[@"realmId"]],
                 @"E_STALE_FENCE");
    FSLV3Require([@[ @"authentication", @"cleanup", @"cancelled", @"expired" ]
                     containsObject:request[@"reason"]],
                 @"E_INVALID_REQUEST");
    ticket = active[@"ticket"];
    intent = @"revoke";
  }
  FSLV3Require([fence[@"generation"] unsignedLongLongValue] < 9007199254740991ULL &&
                   [fence[@"revision"] unsignedLongLongValue] < 9007199254740991ULL,
               @"E_IDENTITY_METADATA_CAPACITY");
  value[@"fence"][@"generation"] = @([fence[@"generation"] unsignedLongLongValue] + 1);
  value[@"fence"][@"revision"] = @([fence[@"revision"] unsignedLongLongValue] + 1);
  value[@"phase"] = [kind isEqual:@"begin"] ? @"transitioning" : @"blocked";
  value[@"accountId"] = NSNull.null;
  value[@"expiresAt"] = NSNull.null;
  value[@"credentials"] = NSNull.null;
  value[@"refresh"] = NSNull.null;
  value[@"pending"] = [@{
    @"ticket" : ticket,
    @"intent" : intent,
    @"cleanupPrevious" : previous,
    @"acked" : @NO,
    @"bootId" : fence[@"bootId"],
    @"realmId" : fence[@"realmId"]
  } mutableCopy];
  NSDictionary *originalLife = source[@"lifecycle"];
  NSMutableDictionary *projected = FSLV3Copy(originalLife);
  projected[@"migration"] = NSNull.null;
  NSMutableDictionary *closed = FSLV3Copy(FSLV3CloseBefore(
      before, source[@"pending"], FSBV3Public(value), projected, app, installation,
      @{@"lifecycleBytes" : @65536}));
  closed[@"migration"] = originalLife[@"migration"];
  value[@"lifecycle"] = closed;
  NSDictionary *receipt = @{
    @"operationId" : operation,
    @"status" : @"committed",
    @"code" : @"OK",
    @"state" : FSBV3Public(value),
    @"ticket" : ticket
  };
  FSBV3TrimReceipts(value);
  value[@"receipts"][operation] =
      @{@"requestHash" : hash, @"receipt" : receipt, @"cleanupPrevious" : previous};
  [value[@"order"] addObject:operation];
  if (admittedAt)
    FSDTV3Apply(value, kind, [admittedAt unsignedLongLongValue]);
  FSBV3MigrationDigests(value);
  FSC3Validate(value, app, installation);
  return @{
    @"payload" : value,
    @"reply" : @{@"receipt" : receipt, @"cleanupPrevious" : previous},
    @"changed" : @YES
  };
}

static NSString *FSBV3Hash(id value) {
  NSData *data = FSC3JSON(value);
  uint8_t bytes[32];
  CC_SHA256(data.bytes, (CC_LONG)data.length, bytes);
  NSMutableString *result = [NSMutableString new];
  for (NSUInteger i = 0; i < 32; i++)
    [result appendFormat:@"%02x", bytes[i]];
  return result;
}
static void FSBV3MigrationDigests(NSMutableDictionary *value) {
  if (value[@"lifecycle"][@"migration"] != NSNull.null)
    value[@"lifecycle"][@"migration"][@"targetDigests"] =
        @{@"debug" : FSBV3Hash(value[@"debugHead"]), @"network" : FSBV3Hash(value[@"networkHead"])};
}
static NSDictionary *FSBV3EnrollmentFactAt(NSDictionary *source, NSString *domain,
                                           NSDictionary *head, NSString *app,
                                           NSString *installation, NSNumber *admittedAt) {
  FSC3Validate(source, app, installation);
  FSLV3Require([FSLV3Domains() containsObject:domain], @"E_INVALID_REQUEST");
  FSLV3Require(FSLV3Integer(admittedAt) && [admittedAt unsignedLongLongValue] > 0,
               @"E_INVALID_REQUEST");
  NSDictionary *state = FSBV3Public(source), *fence = state[@"fence"],
               *coverage = head[@"environments"][fence[@"environment"]];
  FSLV3Require(coverage != nil, @"E_MIGRATION_REQUIRED");
  NSDictionary *entry = @{
    @"coverageId" : coverage[@"coverageId"],
    @"environment" : fence[@"environment"],
    @"startGeneration" : coverage[@"startGeneration"]
  };
  NSMutableDictionary *life = FSLV3Copy(source[@"lifecycle"]);
  life[@"enrollment"][domain] = entry;
  life[@"producerClosedThrough"] = @(MAX([life[@"producerClosedThrough"] longLongValue],
                                         [fence[@"generation"] longLongValue] - 1));
  FSC3Validator(app, installation).head(head, domain, life, state);
  NSMutableDictionary *fact = [@{
    @"protocolVersion" : @3,
    @"kind" : @"native-enrollment",
    @"domain" : domain,
    @"fence" : fence,
    @"enrollment" : entry,
    @"headDigest" : FSBV3Hash(head),
    @"headRevision" : head[@"revision"],
    @"admittedAt" : admittedAt
  } mutableCopy];
  if ([@[ @"debug", @"network" ] containsObject:domain])
    fact[@"head"] = FSLV3Copy(head);
  return fact;
}
static NSDictionary *FSBV3EnrollmentFact(NSDictionary *source, NSString *domain, NSDictionary *head,
                                         NSString *app, NSString *installation) {
  return FSBV3EnrollmentFactAt(source, domain, head, app, installation,
                               @((uint64_t)(NSDate.date.timeIntervalSince1970 * 1000)));
}
static NSDictionary *FSBV3ApplyEnrollmentFact(NSDictionary *source, NSDictionary *fact,
                                              NSString *app, NSString *installation) {
  FSC3Validate(source, app, installation);
  NSString *domain = fact[@"domain"];
  FSLV3Require([FSLV3Domains() containsObject:domain], @"E_INVALID_REQUEST");
  NSMutableArray *keys = [@[
    @"protocolVersion", @"kind", @"domain", @"fence", @"enrollment", @"headDigest", @"headRevision",
    @"admittedAt"
  ] mutableCopy];
  BOOL embedded = [@[ @"debug", @"network" ] containsObject:domain];
  if (embedded)
    [keys addObject:@"head"];
  FSLV3Exact(fact, keys);
  FSLV3Require(FSLV3Integer(fact[@"protocolVersion"]) && [fact[@"protocolVersion"] isEqual:@3] &&
                   [fact[@"kind"] isEqual:@"native-enrollment"] &&
                   FSLV3Digest(fact[@"headDigest"]) && FSLV3Integer(fact[@"headRevision"]) &&
                   FSLV3Integer(fact[@"admittedAt"]) &&
                   [fact[@"admittedAt"] unsignedLongLongValue] > 0,
               @"E_INVALID_REQUEST");
  NSDictionary *state = FSBV3Public(source), *fence = state[@"fence"];
  FSLV3Require([fence isEqual:fact[@"fence"]], @"E_STALE_FENCE");
  NSMutableDictionary *life = FSLV3Copy(source[@"lifecycle"]), *projected = FSLV3Copy(life);
  projected[@"migration"] = NSNull.null;
  FSLV3RetainedSnapshot(
      state, source[@"pending"], projected, app, installation,
      @{@"lifecycleBytes" : @65536});
  NSDictionary *entry = fact[@"enrollment"];
  FSLV3Exact(entry, @[ @"coverageId", @"environment", @"startGeneration" ]);
  FSLV3Require(FSLV3Id(entry[@"coverageId"]) &&
                   [entry[@"environment"] isEqual:fence[@"environment"]] &&
                   FSLV3Integer(entry[@"startGeneration"]) &&
                   [entry[@"startGeneration"] unsignedLongLongValue] <=
                       [fence[@"generation"] unsignedLongLongValue],
               @"E_INVALID_REQUEST");
  if (life[@"enrollment"][domain]) {
    FSLV3Require([life[@"enrollment"][domain] isEqual:entry], @"E_CANDIDATE_MISMATCH");
    return @{@"payload" : FSLV3Copy(source), @"reply" : @{}, @"changed" : @NO};
  }
  life[@"enrollment"][domain] = FSLV3Copy(entry);
  life[@"producerClosedThrough"] = @(MAX([life[@"producerClosedThrough"] longLongValue],
                                         [fence[@"generation"] longLongValue] - 1));
  NSMutableDictionary *value = FSLV3Copy(source);
  value[@"lifecycle"] = life;
  if (embedded) {
    NSString *name = [domain stringByAppendingString:@"Head"];
    NSMutableDictionary *head = FSLV3Copy(source[name]);
    if (!head[@"environments"][fence[@"environment"]]) {
      FSLV3Require([head[@"revision"] unsignedLongLongValue] < 9007199254740991ULL,
                   @"E_IDENTITY_METADATA_CAPACITY");
      head[@"environments"][fence[@"environment"]] = @{
        @"coverageId" : entry[@"coverageId"],
        @"startGeneration" : entry[@"startGeneration"],
        @"retiredThrough" : @([entry[@"startGeneration"] longLongValue] - 1)
      };
      head[@"revision"] = @([head[@"revision"] unsignedLongLongValue] + 1);
    }
    FSLV3Require([head isEqual:fact[@"head"]] && [FSBV3Hash(head) isEqual:fact[@"headDigest"]],
                 @"E_CANDIDATE_MISMATCH");
    value[name] = head;
  }
  if ([[NSSet setWithArray:[life[@"enrollment"] allKeys]]
          isEqual:[NSSet setWithArray:FSLV3Domains()]])
    life[@"migration"] = NSNull.null;
  FSBV3MigrationDigests(value);
  FSC3Validate(value, app, installation);
  return @{@"payload" : value, @"reply" : @{}, @"changed" : @YES};
}

static void FSBV3LinkedDomain(NSDictionary *source, NSString *kind, NSDictionary *target,
                              NSDictionary *fence, NSString *ticket, NSString *app,
                              NSString *installation) {
  NSDictionary *state = FSBV3Public(source);
  NSMutableDictionary *life = FSLV3Copy(source[@"lifecycle"]);
  life[@"migration"] = NSNull.null;
  NSDictionary *request = [kind isEqual:@"native-admission"] ? @{
    @"protocolVersion" : @3,
    @"identity" : target,
    @"currentFence" : fence,
    @"transitionTicket" : ticket
  }
                                                             : @{
                                                                 @"protocolVersion" : @3,
                                                                 @"previousIdentity" : target,
                                                                 @"currentFence" : fence,
                                                                 @"cleanupTicket" : ticket
                                                               };
  if ([kind isEqual:@"native-admission"])
    FSLV3Candidate(
        state, source[@"pending"], life, request, app, installation,
        @{@"lifecycleBytes" : @65536});
  else
    FSLV3Pending(
        state, source[@"pending"], life, request, app, installation,
        @{@"lifecycleBytes" : @65536});
}
static NSDictionary *FSBV3DomainFact(NSDictionary *source, NSString *kind, NSString *domain,
                                     NSDictionary *head, NSDictionary *target, NSDictionary *fence,
                                     NSString *ticket, NSString *basis, NSString *app,
                                     NSString *installation) {
  FSC3Validate(source, app, installation);
  FSLV3Require([@[ @"native-admission", @"native-cleanup-confirmation" ] containsObject:kind] &&
                   [FSLV3Domains() containsObject:domain],
               @"E_INVALID_REQUEST");
  FSBV3LinkedDomain(source, kind, target, fence, ticket, app, installation);
  NSDictionary *life = source[@"lifecycle"], *state = FSBV3Public(source);
  FSC3Validator(app, installation).head(head, domain, life, state);
  NSDictionary *slot = head[@"environments"][fence[@"environment"]],
               *entry = life[@"enrollment"][domain];
  FSLV3Require([slot[@"coverageId"] isEqual:entry[@"coverageId"]], @"E_CANDIDATE_MISMATCH");
  NSMutableArray *rows = [NSMutableArray new];
  for (NSString *name in @[ @"live", @"legacy" ])
    for (NSDictionary *row in head[name])
      if ([row[@"identity"] isEqual:target])
        [rows addObject:row];
  NSMutableDictionary *proof =
      [@{@"coverageId" : slot[@"coverageId"], @"headRevision" : head[@"revision"]} mutableCopy];
  if ([kind isEqual:@"native-admission"])
    FSLV3Require(rows.count == 0, @"E_CANDIDATE_MISMATCH");
  else {
    FSLV3Require([@[ @"physical", @"covered-empty", @"retired-range" ] containsObject:basis],
                 @"E_INVALID_REQUEST");
    FSLV3Require([target[@"generation"] longLongValue] <=
                     [life[@"producerClosedThrough"] longLongValue],
                 @"E_CLEANUP_REQUIRED");
    if ([domain isEqual:@"image"])
      FSLV3Require(![head[@"references"][@"selection"] isEqual:target], @"E_CLEANUP_REQUIRED");
    if ([basis isEqual:@"physical"])
      FSLV3Require(rows.count == 1 && [rows[0][@"status"] isEqual:@"completed"],
                   @"E_CLEANUP_REQUIRED");
    else {
      FSLV3Require(rows.count == 0 && [target[@"generation"] longLongValue] >=
                                          [slot[@"startGeneration"] longLongValue],
                   @"E_CLEANUP_REQUIRED");
      if ([basis isEqual:@"retired-range"])
        FSLV3Require([target[@"generation"] longLongValue] <=
                         [slot[@"retiredThrough"] longLongValue],
                     @"E_CLEANUP_REQUIRED");
    }
    proof[@"basis"] = basis;
  }
  NSMutableDictionary *fact = [@{
    @"protocolVersion" : @3,
    @"kind" : kind,
    @"domain" : domain,
    @"fence" : fence,
    @"identity" : target,
    @"ticket" : ticket,
    @"proof" : proof,
    @"headDigest" : FSBV3Hash(head)
  } mutableCopy];
  if ([@[ @"debug", @"network" ] containsObject:domain])
    fact[@"head"] = FSLV3Copy(head);
  return fact;
}
static NSDictionary *FSBV3ApplyDomainFact(NSDictionary *source, NSDictionary *fact, NSString *app,
                                          NSString *installation) {
  FSC3Validate(source, app, installation);
  NSString *domain = fact[@"domain"], *kind = fact[@"kind"], *ticket = fact[@"ticket"];
  BOOL embedded = [@[ @"debug", @"network" ] containsObject:domain];
  NSMutableArray *keys = [@[
    @"protocolVersion", @"kind", @"domain", @"fence", @"identity", @"ticket", @"proof",
    @"headDigest"
  ] mutableCopy];
  if (embedded)
    [keys addObject:@"head"];
  FSLV3Exact(fact, keys);
  FSLV3Require([FSLV3Domains() containsObject:domain] && FSLV3Integer(fact[@"protocolVersion"]) &&
                   [fact[@"protocolVersion"] isEqual:@3] && FSLV3Digest(fact[@"headDigest"]) &&
                   [@[ @"native-admission", @"native-cleanup-confirmation" ] containsObject:kind],
               @"E_INVALID_REQUEST");
  NSDictionary *target = fact[@"identity"], *proof = fact[@"proof"];
  FSBV3LinkedDomain(source, kind, target, fact[@"fence"], ticket, app, installation);
  NSMutableDictionary *value = FSLV3Copy(source), *life = value[@"lifecycle"];
  NSDictionary *entry = life[@"enrollment"][domain];
  FSLV3Require([entry[@"coverageId"] isEqual:proof[@"coverageId"]] &&
                   FSLV3Integer(proof[@"headRevision"]),
               @"E_CANDIDATE_MISMATCH");
  if ([kind isEqual:@"native-admission"]) {
    FSLV3Exact(proof, @[ @"coverageId", @"headRevision" ]);
    NSMutableDictionary *admitted = life[@"candidateAuthorization"][@"admitted"];
    if (admitted[domain]) {
      FSLV3Require([admitted[domain] isEqual:proof[@"coverageId"]], @"E_CANDIDATE_MISMATCH");
      return @{@"payload" : FSLV3Copy(source), @"reply" : @{}, @"changed" : @NO};
    }
    admitted[domain] = proof[@"coverageId"];
  } else {
    FSLV3Exact(proof, @[ @"coverageId", @"headRevision", @"basis" ]);
    FSLV3Require(
        [@[ @"physical", @"covered-empty", @"retired-range" ] containsObject:proof[@"basis"]] &&
            [target[@"generation"] longLongValue] <= [life[@"producerClosedThrough"] longLongValue],
        @"E_CLEANUP_REQUIRED");
    if (![proof[@"basis"] isEqual:@"physical"])
      FSLV3Require([target[@"generation"] longLongValue] >=
                       [entry[@"startGeneration"] longLongValue],
                   @"E_CLEANUP_REQUIRED");
    NSMutableDictionary *confirmation = life[@"cleanupConfirmation"];
    if ((id)confirmation == NSNull.null)
      confirmation = FSLV3Copy(@{@"ticket" : ticket, @"previous" : target, @"domains" : @{}});
    FSLV3Require([confirmation[@"ticket"] isEqual:ticket] &&
                     [confirmation[@"previous"] isEqual:target],
                 @"E_CANDIDATE_MISMATCH");
    NSMutableDictionary *domains = confirmation[@"domains"];
    if (domains[domain]) {
      FSLV3Require([domains[domain] isEqual:proof], @"E_CANDIDATE_MISMATCH");
      return @{@"payload" : FSLV3Copy(source), @"reply" : @{}, @"changed" : @NO};
    }
    domains[domain] = FSLV3Copy(proof);
    life[@"cleanupConfirmation"] = confirmation;
  }
  if (embedded) {
    NSDictionary *head = fact[@"head"], *old = source[[domain stringByAppendingString:@"Head"]];
    FSLV3Require([FSBV3Hash(head) isEqual:fact[@"headDigest"]], @"E_CANDIDATE_MISMATCH");
    FSC3Validator(app, installation).head(head, domain, life, FSBV3Public(value));
    uint64_t revision = [head[@"revision"] unsignedLongLongValue],
             previous = [old[@"revision"] unsignedLongLongValue];
    FSLV3Require(revision == previous ||
                     (previous < 9007199254740991ULL && revision == previous + 1),
                 @"E_CANDIDATE_MISMATCH");
    if ([kind isEqual:@"native-admission"])
      FSLV3Require([head isEqual:old], @"E_CANDIDATE_MISMATCH");
    else {
      for (NSString *key in @[
             @"formatVersion", @"domain", @"installation", @"appId", @"environments", @"references"
           ])
        FSLV3Require([head[key] isEqual:old[key]], @"E_CANDIDATE_MISMATCH");
      for (NSString *name in @[ @"live", @"legacy" ]) {
        NSArray *before = old[name], *after = head[name];
        FSLV3Require(before.count == after.count, @"E_CANDIDATE_MISMATCH");
        for (NSUInteger i = 0; i < before.count; i++) {
          NSDictionary *a = before[i], *b = after[i];
          if (![a[@"identity"] isEqual:target])
            FSLV3Require([a isEqual:b], @"E_CANDIDATE_MISMATCH");
          else {
            FSLV3Require([a[@"identity"] isEqual:b[@"identity"]] &&
                             [b[@"status"] isEqual:@"completed"],
                         @"E_CANDIDATE_MISMATCH");
            if ([name isEqual:@"legacy"])
              FSLV3Require([a[@"sourceVersion"] isEqual:b[@"sourceVersion"]] &&
                               [a[@"sourceDigest"] isEqual:b[@"sourceDigest"]],
                           @"E_CANDIDATE_MISMATCH");
          }
        }
      }
    }
    value[[domain stringByAppendingString:@"Head"]] = FSLV3Copy(head);
  }
  FSBV3MigrationDigests(value);
  FSC3Validate(value, app, installation);
  return @{@"payload" : value, @"reply" : @{}, @"changed" : @YES};
}

static NSDictionary *FSBV3RetainedReply(NSDictionary *source, NSDictionary *request) {
  NSString *operation = request[@"operationId"], *commitment = FSBV3Hash(request);
  FSLV3Require(FSLV3Id(operation), @"E_INVALID_REQUEST");
  for (NSDictionary *row in source[@"lifecycleReceipts"])
    if ([row[@"operationId"] isEqual:operation]) {
      FSLV3Require([row[@"requestCommitment"] isEqual:commitment], @"E_CANDIDATE_MISMATCH");
      return FSLV3Copy(row[@"result"]);
    }
  FSLV3Require(source[@"receipts"][operation] == nil, @"E_CANDIDATE_MISMATCH");
  return nil;
}
static void FSBV3AppendLifecycle(NSMutableDictionary *value, NSDictionary *request,
                                 NSDictionary *result) {
  FSBV3TrimReceipts(value);
  [value[@"lifecycleReceipts"] addObject:@{
    @"operationId" : request[@"operationId"],
    @"requestCommitment" : FSBV3Hash(request),
    @"result" : FSLV3Copy(result)
  }];
}
static NSDictionary *FSBV3Ensure(NSDictionary *source, NSDictionary *request, NSString *app,
                                 NSString *installation) {
  FSC3Validate(source, app, installation);
  FSLV3Exact(request, @[ @"protocolVersion", @"operationId", @"fence" ]);
  FSLV3Require(FSLV3Integer(request[@"protocolVersion"]) &&
                   [request[@"protocolVersion"] isEqual:@3],
               @"E_INVALID_REQUEST");
  NSDictionary *cached = FSBV3RetainedReply(source, request);
  if (cached)
    return @{@"payload" : FSLV3Copy(source), @"reply" : cached, @"changed" : @NO};
  NSDictionary *state = FSBV3Public(source), *life = source[@"lifecycle"];
  FSLV3Require([state[@"fence"] isEqual:request[@"fence"]], @"E_STALE_FENCE");
  NSMutableArray *missing = [NSMutableArray new];
  for (NSString *domain in FSLV3Domains())
    if (!life[@"enrollment"][domain])
      [missing addObject:domain];
  NSMutableDictionary *reply = FSLV3Copy(request);
  reply[@"state"] = state;
  if (!missing.count && life[@"migration"] == NSNull.null) {
    reply[@"status"] = @"ready";
    reply[@"enrollment"] = FSLV3Copy(life[@"enrollment"]);
  } else {
    reply[@"status"] = @"blocked";
    reply[@"reason"] = @"migration-required";
    reply[@"domains"] = missing.count ? missing : FSLV3Domains();
  }
  NSMutableDictionary *value = FSLV3Copy(source);
  FSBV3AppendLifecycle(value, request, reply);
  FSC3Validate(value, app, installation);
  return @{@"payload" : value, @"reply" : reply, @"changed" : @YES};
}
static NSDictionary *FSBV3Acknowledge(NSDictionary *source, NSDictionary *request, NSString *app,
                                      NSString *installation) {
  FSC3Validate(source, app, installation);
  NSDictionary *cached = FSBV3RetainedReply(source, request);
  if (cached)
    return @{@"payload" : FSLV3Copy(source), @"reply" : cached, @"changed" : @NO};
  NSMutableDictionary *life = FSLV3Copy(source[@"lifecycle"]);
  life[@"migration"] = NSNull.null;
  NSDictionary *confirmations = FSLV3CheckACK(
      FSBV3Public(source), source[@"pending"], life, request, app, installation,
      @{@"lifecycleBytes" : @65536});
  NSMutableDictionary *value = FSLV3Copy(source);
  uint64_t revision = [value[@"fence"][@"revision"] unsignedLongLongValue];
  FSLV3Require(revision < 9007199254740991ULL, @"E_IDENTITY_METADATA_CAPACITY");
  value[@"fence"][@"revision"] = @(revision + 1);
  value[@"phase"] = @"transitioning";
  value[@"pending"][@"acked"] = @YES;
  NSMutableDictionary *reply = FSLV3Copy(request);
  [reply removeObjectForKey:@"query"];
  reply[@"status"] = @"acknowledged";
  reply[@"state"] = FSBV3Public(value);
  reply[@"confirmations"] = confirmations;
  FSBV3AppendLifecycle(value, request, reply);
  FSC3Validate(value, app, installation);
  return @{@"payload" : value, @"reply" : reply, @"changed" : @YES};
}
static NSDictionary *FSBV3Prepare(NSDictionary *source, NSDictionary *fact, NSString *app,
                                  NSString *installation) {
  FSLV3Exact(fact, @[ @"kind", @"request", @"credentialCommitment", @"verifiedAt" ]);
  FSLV3Require([fact[@"kind"] isEqual:@"native-prepare-candidate"] &&
                   FSLV3Digest(fact[@"credentialCommitment"]) && FSLV3Integer(fact[@"verifiedAt"]),
               @"E_INVALID_REQUEST");
  NSDictionary *request = fact[@"request"];
  FSLV3Exact(request, @[
    @"protocolVersion", @"identity", @"currentFence", @"transitionTicket", @"operationId",
    @"credentials"
  ]);
  FSC3Validate(source, app, installation);
  NSDictionary *cached = FSBV3RetainedReply(source, request);
  if (cached)
    return @{@"payload" : FSLV3Copy(source), @"reply" : cached, @"changed" : @NO};
  NSDictionary *target = request[@"identity"];
  FSCV3Canonical(@{
    @"identity" : target,
    @"transitionTicket" : request[@"transitionTicket"],
    @"credentials" : request[@"credentials"]
  });
  if (request[@"credentials"] != NSNull.null)
    FSLV3Require([request[@"credentials"][@"expiresAt"] unsignedLongLongValue] >
                     [fact[@"verifiedAt"] unsignedLongLongValue],
                 @"E_CANDIDATE_MISMATCH");
  NSMutableDictionary *context = FSLV3Copy(request);
  [context removeObjectsForKeys:@[ @"operationId", @"credentials" ]];
  NSMutableDictionary *projected = FSLV3Copy(source[@"lifecycle"]);
  projected[@"migration"] = NSNull.null;
  FSLV3CandidateContext(
      FSBV3Public(source), source[@"pending"], projected, context, app, installation,
      @{@"lifecycleBytes" : @65536});
  FSLV3Require([[NSSet setWithArray:[projected[@"enrollment"] allKeys]]
                   isEqual:[NSSet setWithArray:FSLV3Domains()]],
               @"E_LIFECYCLE_NOT_READY");
  NSMutableDictionary *value = FSLV3Copy(source), *life = value[@"lifecycle"];
  id previous = life[@"candidateAuthorization"];
  if (previous != NSNull.null)
    FSLV3Require([previous[@"ticket"] isEqual:request[@"transitionTicket"]] &&
                     [previous[@"identity"] isEqual:target] &&
                     [previous[@"credentialCommitment"] isEqual:fact[@"credentialCommitment"]],
                 @"E_CANDIDATE_MISMATCH");
  else {
    FSLV3Require([life[@"candidates"] count] < 4, @"E_IDENTITY_METADATA_CAPACITY");
    [life[@"candidates"]
        addObject:@{@"ticket" : request[@"transitionTicket"], @"identity" : FSLV3Copy(target)}];
    life[@"candidateAuthorization"] = FSLV3Copy(@{
      @"ticket" : request[@"transitionTicket"],
      @"identity" : target,
      @"credentialCommitment" : fact[@"credentialCommitment"],
      @"admitted" : @{}
    });
  }
  NSMutableDictionary *reply = FSLV3Copy(context);
  reply[@"operationId"] = request[@"operationId"];
  reply[@"status"] = @"prepared";
  FSBV3AppendLifecycle(value, request, reply);
  FSC3Validate(value, app, installation);
  return @{@"payload" : value, @"reply" : reply, @"changed" : @YES};
}

static NSDictionary *FSBV3CommitCandidate(NSDictionary *source, NSDictionary *fact, NSString *app,
                                          NSString *installation) {
  FSLV3Exact(fact, @[ @"kind", @"request", @"credentialCommitment", @"verifiedAt" ]);
  FSLV3Require([fact[@"kind"] isEqual:@"native-commit-candidate"] &&
                   FSLV3Digest(fact[@"credentialCommitment"]) && FSLV3Integer(fact[@"verifiedAt"]),
               @"E_INVALID_REQUEST");
  NSDictionary *request = fact[@"request"];
  FSLV3Exact(request, @[
    @"protocolVersion", @"kind", @"operationId", @"fence", @"ticket", @"accountId", @"credentials"
  ]);
  FSLV3Require(FSLV3Integer(request[@"protocolVersion"]) &&
                   [request[@"protocolVersion"] isEqual:@2] &&
                   [request[@"kind"] isEqual:@"commit"] && FSLV3Id(request[@"operationId"]),
               @"E_INVALID_REQUEST");
  FSC3Validate(source, app, installation);
  NSString *operation = request[@"operationId"], *hash = FSBV3LegacyRequestHash(request);
  NSDictionary *cached = source[@"receipts"][operation];
  if (cached) {
    FSLV3Require([cached[@"requestHash"] isEqual:hash], @"E_CANDIDATE_MISMATCH");
    return @{
      @"payload" : FSLV3Copy(source),
      @"reply" : @{@"receipt" : FSLV3Copy(cached[@"receipt"])},
      @"changed" : @NO
    };
  }
  for (NSDictionary *row in source[@"lifecycleReceipts"])
    FSLV3Require(![row[@"operationId"] isEqual:operation], @"E_CANDIDATE_MISMATCH");
  NSDictionary *fence = source[@"fence"];
  FSLV3Require([fence isEqual:request[@"fence"]], @"E_STALE_FENCE");
  NSDictionary *target = @{
    @"installation" : installation,
    @"appId" : app,
    @"environment" : fence[@"environment"],
    @"generation" : fence[@"generation"],
    @"accountId" : request[@"accountId"]
  };
  NSMutableDictionary *life = FSLV3Copy(source[@"lifecycle"]);
  life[@"migration"] = NSNull.null;
  FSLV3Candidate(
      FSBV3Public(source), source[@"pending"], life,
      @{
        @"protocolVersion" : @3,
        @"identity" : target,
        @"currentFence" : fence,
        @"transitionTicket" : request[@"ticket"]
      },
      app, installation,
      @{@"lifecycleBytes" : @65536});
  NSDictionary *auth = life[@"candidateAuthorization"];
  FSLV3Require([auth[@"credentialCommitment"] isEqual:fact[@"credentialCommitment"]] &&
                   [[NSSet setWithArray:[auth[@"admitted"] allKeys]]
                       isEqual:[NSSet setWithArray:FSLV3Domains()]],
               @"E_CANDIDATE_MISMATCH");
  FSCV3Canonical(@{
    @"identity" : target,
    @"transitionTicket" : request[@"ticket"],
    @"credentials" : request[@"credentials"]
  });
  id credentials = request[@"credentials"];
  if (credentials != NSNull.null)
    FSLV3Require([credentials[@"expiresAt"] unsignedLongLongValue] >
                     [fact[@"verifiedAt"] unsignedLongLongValue],
                 @"E_CANDIDATE_MISMATCH");
  NSMutableDictionary *value = FSLV3Copy(source);
  uint64_t revision = [fence[@"revision"] unsignedLongLongValue];
  FSLV3Require(revision < 9007199254740991ULL, @"E_IDENTITY_METADATA_CAPACITY");
  value[@"fence"][@"revision"] = @(revision + 1);
  value[@"accountId"] = target[@"accountId"];
  value[@"expiresAt"] = credentials == NSNull.null ? NSNull.null : credentials[@"expiresAt"];
  value[@"phase"] = credentials == NSNull.null ? @"anonymous" : @"authenticated";
  value[@"credentials"] = credentials == NSNull.null ? NSNull.null : FSLV3Copy(credentials);
  value[@"pending"] = NSNull.null;
  value[@"refresh"] = NSNull.null;
  NSMutableDictionary *actual = value[@"lifecycle"];
  actual[@"candidateAuthorization"] = NSNull.null;
  actual[@"cleanupConfirmation"] = NSNull.null;
  NSMutableArray *candidates = actual[@"candidates"];
  for (NSInteger index = (NSInteger)candidates.count - 1; index >= 0; index--)
    if ([candidates[index][@"ticket"] isEqual:request[@"ticket"]])
      [candidates removeObjectAtIndex:index];
  NSDictionary *receipt = @{
    @"operationId" : operation,
    @"status" : @"committed",
    @"code" : @"OK",
    @"state" : FSBV3Public(value),
    @"ticket" : NSNull.null
  };
  FSBV3TrimReceipts(value);
  value[@"receipts"][operation] = @{@"requestHash" : hash, @"receipt" : receipt};
  [value[@"order"] addObject:operation];
  FSDTV3Apply(value, @"commit", [fact[@"verifiedAt"] unsignedLongLongValue]);
  FSBV3MigrationDigests(value);
  FSC3Validate(value, app, installation);
  return @{@"payload" : value, @"reply" : @{@"receipt" : receipt}, @"changed" : @YES};
}

static NSArray *FSBV3PinJSON(NSDictionary *value, NSDictionary *target, NSString *app) {
  NSMutableDictionary *pins = [NSMutableDictionary new];
  void (^add)(NSDictionary *) = ^(NSDictionary *identity) {
    FSLV3Identity(identity);
    pins[FSBV3Hash(identity)] = FSLV3Copy(identity);
    FSLV3Require(pins.count <= 512, @"E_IDENTITY_METADATA_CAPACITY");
  };
  add(target);
  add(FSLV3StateIdentity(FSBV3Public(value), app));
  if (value[@"pending"] != NSNull.null)
    add(FSLV3StateIdentity(value[@"pending"][@"cleanupPrevious"], app));
  NSDictionary *life = value[@"lifecycle"];
  for (NSDictionary *candidate in life[@"candidates"])
    add(candidate[@"identity"]);
  if (life[@"candidateAuthorization"] != NSNull.null)
    add(life[@"candidateAuthorization"][@"identity"]);
  if (life[@"cleanupConfirmation"] != NSNull.null)
    add(life[@"cleanupConfirmation"][@"previous"]);
  for (NSString *name in @[ @"debugHead", @"networkHead" ])
    for (NSString *kind in @[ @"live", @"legacy" ])
      for (NSDictionary *row in value[name][kind])
        if (![row[@"status"] isEqual:@"completed"])
          add(row[@"identity"]);
  id escrow = value[@"debugHead"][@"references"][@"handoffEscrow"];
  if (escrow != NSNull.null) {
    add(escrow[@"sourceIdentity"]);
    if (escrow[@"eligibleIdentity"] != NSNull.null)
      add(escrow[@"eligibleIdentity"]);
    else {
      NSMutableDictionary *future = FSLV3Copy(escrow[@"sourceIdentity"]);
      future[@"generation"] = escrow[@"targetGeneration"];
      add(future);
    }
  }
  NSMutableArray *result = [NSMutableArray new];
  for (NSString *key in [pins.allKeys sortedArrayUsingSelector:@selector(compare:)])
    [result addObject:pins[key]];
  return result;
}
static NSDictionary *FSBV3EmbeddedContext(NSDictionary *source, NSString *domain, NSString *kind,
                                          NSDictionary *target, NSDictionary *fence,
                                          NSString *ticket, uint64_t admittedAt, NSString *app,
                                          NSString *installation) {
  FSLV3Require([@[ @"debug", @"network" ] containsObject:domain], @"E_INVALID_REQUEST");
  FSC3Validate(source, app, installation);
  NSDictionary *state = FSBV3Public(source);
  NSMutableDictionary *life = FSLV3Copy(source[@"lifecycle"]);
  life[@"migration"] = NSNull.null;
  NSDictionary *budget = @{@"lifecycleBytes" : @65536};
  if ([kind isEqual:@"current"])
    FSLV3Current(
        state, life,
        @{@"protocolVersion" : @3,
          @"identity" : target,
          @"fence" : fence},
        app, installation, admittedAt, budget, source[@"pending"]);
  else if ([kind isEqual:@"candidate"])
    FSLV3Candidate(
        state, source[@"pending"], life, @{
          @"protocolVersion" : @3,
          @"identity" : target,
          @"currentFence" : fence,
          @"transitionTicket" : ticket
        },
        app, installation, budget);
  else if ([kind isEqual:@"cleanup"])
    FSLV3Pending(
        state, source[@"pending"], life, @{
          @"protocolVersion" : @3,
          @"previousIdentity" : target,
          @"currentFence" : fence,
          @"cleanupTicket" : ticket
        },
        app, installation, budget);
  else {
    FSLV3Require([@[ @"enrollment", @"observation" ] containsObject:kind],
                 @"E_RESOURCE_AUTHORITY_KIND");
    FSLV3RetainedSnapshot(state, source[@"pending"], life, app, installation, budget);
    FSLV3Require([state[@"fence"] isEqual:fence] && [FSLV3StateIdentity(state, app) isEqual:target],
                 @"E_STALE_FENCE");
  }
  return @{
    @"kind" : kind,
    @"identity" : FSLV3Copy(target),
    @"fence" : FSLV3Copy(fence),
    @"ticket" : ticket ?: NSNull.null,
    @"producerClosedThrough" : life[@"producerClosedThrough"],
    @"enrollment" : life[@"enrollment"][domain] ?: NSNull.null,
    @"retainedPins" : FSBV3PinJSON(source, target, app),
    @"admittedAt" : @(admittedAt)
  };
}
static NSDictionary *FSBV3EmbeddedDomainFact(NSDictionary *source, NSDictionary *fact,
                                             NSString *app, NSString *installation) {
  FSLV3Exact(fact, @[ @"kind", @"domain", @"command", @"context", @"admittedAt" ]);
  BOOL atomicEnrollment = [fact[@"kind"] isEqual:@"native-embedded-domain-enrollment"];
  FSLV3Require(([fact[@"kind"] isEqual:@"native-embedded-domain-command"] || atomicEnrollment) &&
                   FSLV3Integer(fact[@"admittedAt"]) &&
                   [fact[@"admittedAt"] unsignedLongLongValue] > 0,
               @"E_INVALID_REQUEST");
  NSString *domain = fact[@"domain"];
  NSDictionary *context = fact[@"context"];
  if (atomicEnrollment)
    FSLV3Require([fact[@"command"][@"kind"] isEqual:@"enroll"] &&
                     [context[@"kind"] isEqual:@"enrollment"],
                 @"E_RESOURCE_AUTHORITY_KIND");
  NSDictionary *expected = FSBV3EmbeddedContext(
      source, domain, context[@"kind"], context[@"identity"], context[@"fence"],
      context[@"ticket"] == NSNull.null ? nil : context[@"ticket"],
      [fact[@"admittedAt"] unsignedLongLongValue], app, installation);
  FSLV3Exact(context, @[ @"kind", @"identity", @"fence", @"ticket" ]);
  for (NSString *key in @[ @"kind", @"identity", @"fence", @"ticket" ])
    FSLV3Require([expected[key] isEqual:context[key]], @"E_CANDIDATE_MISMATCH");
  NSDictionary *old = source[[domain stringByAppendingString:@"Head"]];
  NSDictionary *head =
      FSERV3Apply(FSLV3Copy(old), FSLV3Copy(fact[@"command"]), FSLV3Copy(expected));
  if (atomicEnrollment) {
    // The embedded head and its native enrollment live in this SAME Session WAL.
    // Publish their existing enrollment fact atomically, before full validation
    // can observe new coverage against the old producer-closed floor.
    NSDictionary *enrollment =
        FSBV3EnrollmentFactAt(source, domain, head, app, installation, fact[@"admittedAt"]);
    if (source[@"lifecycle"][@"enrollment"][domain])
      FSLV3Require([head isEqual:old], @"E_CANDIDATE_MISMATCH");
    NSDictionary *applied = FSBV3ApplyEnrollmentFact(source, enrollment, app, installation);
    return @{
      @"payload" : applied[@"payload"],
      @"reply" : FSLV3Copy(head),
      @"changed" : applied[@"changed"]
    };
  }
  FSC3Validator(app, installation).head(head, domain, source[@"lifecycle"], FSBV3Public(source));
  if ([head isEqual:old])
    return @{@"payload" : FSLV3Copy(source), @"reply" : FSLV3Copy(old), @"changed" : @NO};
  FSLV3Require([old[@"revision"] unsignedLongLongValue] < 9007199254740991ULL &&
                   [head[@"revision"] unsignedLongLongValue] ==
                       [old[@"revision"] unsignedLongLongValue] + 1,
               @"E_CANDIDATE_MISMATCH");
  NSMutableDictionary *value = FSLV3Copy(source);
  value[[domain stringByAppendingString:@"Head"]] = FSLV3Copy(head);
  FSBV3MigrationDigests(value);
  FSC3Validate(value, app, installation);
  return @{@"payload" : value, @"reply" : FSLV3Copy(head), @"changed" : @YES};
}

static NSDictionary *FSBV3Refresh(NSDictionary *source, NSDictionary *fact, NSString *app,
                                  NSString *installation) {
  FSLV3Exact(fact, @[ @"kind", @"request", @"ticket", @"verifiedAt", @"monotonicAt" ]);
  FSLV3Require([fact[@"kind"] isEqual:@"native-refresh"] && FSLV3Integer(fact[@"verifiedAt"]) &&
                   FSLV3Integer(fact[@"monotonicAt"]) && FSLV3Id(fact[@"ticket"]),
               @"E_INVALID_REQUEST");
  NSDictionary *request = fact[@"request"];
  NSString *kind = request[@"kind"];
  FSLV3Require([@[ @"beginRefresh", @"commitRefresh" ] containsObject:kind], @"E_INVALID_REQUEST");
  NSMutableArray *keys = [@[ @"protocolVersion", @"kind", @"operationId", @"fence" ] mutableCopy];
  if ([kind isEqual:@"commitRefresh"])
    [keys addObjectsFromArray:@[ @"ticket", @"credentials" ]];
  FSLV3Exact(request, keys);
  FSLV3Require(FSLV3Integer(request[@"protocolVersion"]) &&
                   [request[@"protocolVersion"] isEqual:@2] && FSLV3Id(request[@"operationId"]),
               @"E_INVALID_REQUEST");
  FSC3Validate(source, app, installation);
  NSString *operation = request[@"operationId"], *hash = FSBV3LegacyRequestHash(request);
  NSDictionary *cached = source[@"receipts"][operation];
  if (cached) {
    FSLV3Require([cached[@"requestHash"] isEqual:hash], @"E_CANDIDATE_MISMATCH");
    return @{
      @"payload" : FSLV3Copy(source),
      @"reply" : @{@"receipt" : FSLV3Copy(cached[@"receipt"])},
      @"changed" : @NO
    };
  }
  for (NSDictionary *row in source[@"lifecycleReceipts"])
    FSLV3Require(![row[@"operationId"] isEqual:operation], @"E_CANDIDATE_MISMATCH");
  NSDictionary *fence = source[@"fence"];
  FSLV3Require([fence isEqual:request[@"fence"]] && [source[@"phase"] isEqual:@"authenticated"] &&
                   source[@"pending"] == NSNull.null &&
                   [source[@"expiresAt"] unsignedLongLongValue] >
                       [fact[@"verifiedAt"] unsignedLongLongValue],
               @"E_STALE_FENCE");
  uint64_t revision = [fence[@"revision"] unsignedLongLongValue],
           monotonic = [fact[@"monotonicAt"] unsignedLongLongValue];
  FSLV3Require(revision < 9007199254740991ULL, @"E_IDENTITY_METADATA_CAPACITY");
  NSMutableDictionary *value = FSLV3Copy(source);
  value[@"fence"][@"revision"] = @(revision + 1);
  NSString *ticket = fact[@"ticket"];
  if ([kind isEqual:@"beginRefresh"]) {
    FSLV3Require(source[@"refresh"] == NSNull.null && monotonic <= 9007199254740991ULL - 60000,
                 @"E_CANDIDATE_MISMATCH");
    value[@"refresh"] = FSLV3Copy(@{
      @"ticket" : ticket,
      @"bootId" : fence[@"bootId"],
      @"realmId" : fence[@"realmId"],
      @"deadline" : @(monotonic + 60000)
    });
  } else {
    NSDictionary *refresh = source[@"refresh"];
    FSLV3Require((id)refresh != NSNull.null && [refresh[@"ticket"] isEqual:ticket] &&
                     [request[@"ticket"] isEqual:ticket] &&
                     [refresh[@"bootId"] isEqual:fence[@"bootId"]] &&
                     [refresh[@"realmId"] isEqual:fence[@"realmId"]] &&
                     [refresh[@"deadline"] unsignedLongLongValue] > monotonic,
                 @"E_STALE_FENCE");
    NSDictionary *credentials = request[@"credentials"];
    FSCV3Canonical(@{
      @"identity" : FSLV3StateIdentity(FSBV3Public(source), app),
      @"transitionTicket" : ticket,
      @"credentials" : credentials
    });
    FSLV3Require([credentials[@"expiresAt"] unsignedLongLongValue] >
                     [fact[@"verifiedAt"] unsignedLongLongValue],
                 @"E_STALE_FENCE");
    value[@"credentials"] = FSLV3Copy(credentials);
    value[@"expiresAt"] = credentials[@"expiresAt"];
    value[@"refresh"] = NSNull.null;
  }
  NSDictionary *receipt = @{
    @"operationId" : operation,
    @"status" : @"committed",
    @"code" : @"OK",
    @"state" : FSBV3Public(value),
    @"ticket" : [kind isEqual:@"beginRefresh"] ? ticket : NSNull.null
  };
  FSBV3TrimReceipts(value);
  value[@"receipts"][operation] = @{@"requestHash" : hash, @"receipt" : receipt};
  [value[@"order"] addObject:operation];
  FSC3Validate(value, app, installation);
  return @{@"payload" : value, @"reply" : @{@"receipt" : receipt}, @"changed" : @YES};
}
static NSDictionary *FSBV3ApplyBusiness(NSDictionary *source, NSDictionary *request, NSString *app,
                                        NSString *installation, NSString * (^ticket)(void)) {
  NSString *kind = request[@"kind"];
  if ([kind isEqual:@"native-negative-transition"]) {
    FSLV3Exact(request, @[ @"kind", @"request", @"admittedAt" ]);
    FSLV3Require(FSLV3Integer(request[@"admittedAt"]), @"E_INVALID_REQUEST");
    return FSBV3NegativeTransition(
        source, request[@"request"], app, installation,
        ^NSString *(NSDictionary *r) {
          return FSBV3LegacyRequestHash(r);
        },
        ticket, request[@"admittedAt"]);
  }

  if ([kind isEqual:@"native-refresh"])
    return FSBV3Refresh(source, request, app, installation);
  if ([@[ @"native-embedded-domain-command", @"native-embedded-domain-enrollment" ]
          containsObject:kind])
    return FSBV3EmbeddedDomainFact(source, request, app, installation);
  if ([kind isEqual:@"native-commit-candidate"])
    return FSBV3CommitCandidate(source, request, app, installation);
  if ([kind isEqual:@"native-prepare-candidate"])
    return FSBV3Prepare(source, request, app, installation);
  if ([kind isEqual:@"native-acknowledge-cleanup"])
    return FSBV3Acknowledge(source, request[@"request"], app, installation);
  if ([kind isEqual:@"native-ensure-lifecycle"])
    return FSBV3Ensure(source, request[@"request"], app, installation);
  if ([kind isEqual:@"native-enrollment"])
    return FSBV3ApplyEnrollmentFact(source, request, app, installation);
  if ([@[ @"native-admission", @"native-cleanup-confirmation" ] containsObject:kind])
    return FSBV3ApplyDomainFact(source, request, app, installation);
  return FSBV3NegativeTransition(
      source, request, app, installation,
      ^NSString *(NSDictionary *r) {
        return FSBV3LegacyRequestHash(r);
      },
      ticket);
}
