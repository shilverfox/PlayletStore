#pragma once
#import "FoundationDebugIdentityRegistry.h"
#import "FoundationSessionLifecyclePolicyV3.h"
// Pure fixed Debug mutations; native Session supplies the replay clock/scope.
static BOOL FSDCV3Matches(NSDictionary *s, NSDictionary *e) {
  return [s[@"debugSessionId"] isEqual:e[@"debugSessionId"]] &&
         [s[@"moduleId"] isEqual:e[@"moduleId"]] && [s[@"namespace"] isEqual:e[@"namespace"]];
}
static BOOL FSDCV3MetadataOnly(NSDictionary *s) {
  return [s[@"stages"] count] == 0 && [s[@"repairs"] count] == 0 && s[@"handoff"] == NSNull.null;
}
static void FSDCV3Prune(NSMutableDictionary *head, NSDictionary *e) {
  for (NSString *kind in @[ @"live", @"legacy" ])
    for (NSMutableDictionary *r in head[kind]) {
      if (![r[@"status"] isEqual:@"completed"] || ![r[@"identity"] isEqual:e[@"sourceIdentity"]])
        continue;
      NSMutableArray *keep = [NSMutableArray new];
      for (NSDictionary *s in r[@"payload"][@"sessions"]) {
        if (!FSDCV3Matches(s, e))
          [keep addObject:s];
        else
          FSLV3Require(FSDCV3MetadataOnly(s), @"E_CLEANUP_REQUIRED");
      }
      r[@"payload"][@"sessions"] = keep;
    }
}
static BOOL FSDCV3CanFinish(NSDictionary *head, NSDictionary *row) {
  NSArray *sessions = row[@"payload"][@"sessions"];
  if (!sessions.count)
    return YES;
  NSDictionary *e = head[@"references"][@"handoffEscrow"];
  return e != NSNull.null && sessions.count == 1 &&
         [e[@"sourceIdentity"] isEqual:row[@"identity"]] &&
         FSDCV3Matches(sessions.firstObject, e) && FSDCV3MetadataOnly(sessions.firstObject);
}
static void FSDCV3Admit(NSMutableDictionary *head, NSDictionary *context) {
  NSMutableDictionary *refs = head[@"references"], *e = refs[@"handoffEscrow"];
  if ((id)e == NSNull.null)
    return;
  NSDictionary *identity = context[@"identity"], *source = e[@"sourceIdentity"];
  uint64_t now = [context[@"admittedAt"] unsignedLongLongValue];
  BOOL valid = now > 0 && [e[@"expiresAt"] unsignedLongLongValue] > now &&
               [e[@"restoreTicket"] isEqual:context[@"ticket"]] &&
               [e[@"targetGeneration"] isEqual:identity[@"generation"]];
  for (NSString *key in @[ @"installation", @"appId", @"environment", @"accountId" ])
    valid = valid && [source[key] isEqual:identity[key]];
  if (valid)
    e[@"eligibleIdentity"] = FDCopy(identity);
  else {
    refs[@"handoffEscrow"] = NSNull.null;
    FSDCV3Prune(head, e);
  }
}
static void FSDCV3Apply(NSMutableDictionary *head, NSDictionary *command, NSDictionary *context,
                        NSMutableDictionary *row) {
  FSLV3Require([head[@"domain"] isEqual:@"debug"] && FSLV3Integer(context[@"admittedAt"]) &&
                   [context[@"admittedAt"] unsignedLongLongValue] > 0,
               @"E_NATIVE_DEBUG_CLOCK");
  NSString *scope = context[@"kind"], *op = command[@"kind"],
           *realm = context[@"fence"][@"realmId"];
  uint64_t now = [context[@"admittedAt"] unsignedLongLongValue];
  NSDictionary *identity = context[@"identity"];
  NSMutableArray *records = [NSMutableArray new];
  [records addObjectsFromArray:head[@"live"]];
  [records addObjectsFromArray:head[@"legacy"]];
  NSArray *keys = @[ @"kind", @"debugSessionId", @"moduleId", @"namespace" ];
  void (^exact)(NSArray *) = ^(NSArray *extra) {
    FSLV3Exact(command, [keys arrayByAddingObjectsFromArray:extra]);
  };
  NSArray * (^sessions)(NSDictionary *) = ^NSArray *(NSDictionary *r) {
    return r[@"payload"][@"sessions"];
  };
  NSMutableDictionary * (^registered)(void) = ^NSMutableDictionary * {
    FSLV3Require([scope isEqual:@"current"] && [row[@"status"] isEqual:@"prepared"],
                 @"E_RESOURCE_NOT_CURRENT");
    NSMutableDictionary *found = nil;
    for (NSMutableDictionary *s in sessions(row))
      if ([s[@"debugSessionId"] isEqual:command[@"debugSessionId"]]) {
        FSLV3Require(!found, @"E_DEBUG_OWNER");
        found = s;
      }
    FSLV3Require(found && [found[@"namespace"] isEqual:command[@"namespace"]] &&
                     [found[@"moduleId"] isEqual:command[@"moduleId"]] &&
                     [found[@"creatorRealmId"] isEqual:realm],
                 @"E_DEBUG_OWNER");
    return found;
  };
  NSMutableDictionary * (^registerSession)(NSDictionary *) = ^NSMutableDictionary *(
      NSDictionary *input) {
    FSLV3Require([scope isEqual:@"current"] && [row[@"status"] isEqual:@"prepared"],
                 @"E_RESOURCE_NOT_CURRENT");
    FDNamespace(input);
    FDOwner(input[@"owner"]);
    for (NSMutableDictionary *old in sessions(row))
      if ([old[@"debugSessionId"] isEqual:input[@"debugSessionId"]]) {
        FSLV3Require([old[@"namespace"] isEqual:input[@"namespace"]] &&
                         [old[@"owner"] isEqual:input[@"owner"]] &&
                         [old[@"creatorRealmId"] isEqual:realm],
                     @"E_DEBUG_OWNER");
        return old;
      }
    for (NSDictionary *r in records)
      for (NSDictionary *s in sessions(r))
        FSLV3Require(
            ![[s[@"namespace"] lowercaseString] isEqual:[input[@"namespace"] lowercaseString]] &&
                ([r[@"status"] isEqual:@"completed"] || [r[@"identity"] isEqual:identity] ||
                 ![s[@"owner"] isEqual:input[@"owner"]]),
            @"E_DEBUG_OWNER");
    NSMutableArray *a = row[@"payload"][@"sessions"];
    FSLV3Require(a.count < 64, @"E_DEBUG_CAPACITY");
    NSMutableDictionary *s = [@{
      @"debugSessionId" : input[@"debugSessionId"],
      @"moduleId" : input[@"moduleId"],
      @"namespace" : input[@"namespace"],
      @"owner" : FDCopy(input[@"owner"]),
      @"creatorRealmId" : realm,
      @"executionRealmId" : NSNull.null,
      @"stages" : [NSMutableArray new],
      @"repairs" : [NSMutableArray new],
      @"handoff" : NSNull.null
    } mutableCopy];
    [a addObject:s];
    return s;
  };
  if ([op isEqual:@"debug-session"]) {
    exact(@[ @"owner" ]);
    registerSession(command);
  } else if ([op isEqual:@"debug-stage"]) {
    exact(@[ @"stage" ]);
    NSMutableDictionary *s = registered();
    NSString *p = command[@"stage"];
    FDStage(p);
    NSMutableArray *a = s[@"stages"];
    if (![a containsObject:p]) {
      for (NSDictionary *r in records)
        for (NSDictionary *o in sessions(r))
          FSLV3Require(![o[@"stages"] containsObject:p], @"E_DEBUG_OWNER");
      FSLV3Require(a.count < 256, @"E_DEBUG_CAPACITY");
      [a addObject:p];
    }
  } else if ([op isEqual:@"debug-repair"]) {
    NSArray *fields = @[ @"journal", @"stage", @"target", @"quarantine" ];
    exact(fields);
    NSMutableDictionary *s = registered();
    NSDictionary *item = [command dictionaryWithValuesForKeys:fields];
    FDRepair(item, s);
    NSMutableArray *a = s[@"repairs"];
    NSDictionary *existing = nil;
    for (NSDictionary *r in a)
      if ([r[@"journal"] isEqual:item[@"journal"]])
        existing = r;
    if (existing)
      FSLV3Require([existing isEqual:item], @"E_DEBUG_OWNER");
    else {
      for (NSDictionary *r in records)
        for (NSDictionary *o in sessions(r))
          for (NSDictionary *repair in o[@"repairs"])
            FSLV3Require(![repair[@"journal"] isEqual:item[@"journal"]], @"E_DEBUG_OWNER");
      FSLV3Require(a.count < 256, @"E_DEBUG_CAPACITY");
      [a addObject:FDCopy(item)];
    }
  } else if ([op isEqual:@"debug-executing"]) {
    exact(@[]);
    NSMutableDictionary *s = registered();
    for (NSDictionary *r in records)
      for (NSDictionary *o in sessions(r))
        FSLV3Require(o == s || ![o[@"executionRealmId"] isEqual:realm], @"E_RESTART_REQUIRED");
    FSLV3Require(s[@"executionRealmId"] == NSNull.null || [s[@"executionRealmId"] isEqual:realm],
                 @"E_RESTART_REQUIRED");
    s[@"executionRealmId"] = realm;
  } else if ([op isEqual:@"debug-handoff"]) {
    exact(@[ @"owner", @"link", @"digest", @"expiresAt" ]);
    NSMutableDictionary *s = registerSession(command);
    NSDictionary *h = [command dictionaryWithValuesForKeys:@[ @"link", @"digest", @"expiresAt" ]];
    FDHandoff(h);
    FSLV3Require([h[@"expiresAt"] unsignedLongLongValue] > now, @"E_INVALID_REQUEST");
    for (NSDictionary *r in records)
      for (NSDictionary *o in sessions(r))
        FSLV3Require(o == s || o[@"handoff"] == NSNull.null, @"E_DEBUG_OWNER");
    FSLV3Require(s[@"handoff"] == NSNull.null || [s[@"handoff"] isEqual:h], @"E_DEBUG_OWNER");
    s[@"handoff"] = FDCopy(h);
  } else if ([op isEqual:@"debug-clear-handoff"]) {
    exact(@[ @"owner", @"digest" ]);
    NSMutableDictionary *s = registered();
    FDOwner(command[@"owner"]);
    FSLV3Require([s[@"owner"] isEqual:command[@"owner"]] &&
                     FDMatch(command[@"digest"], @"^[a-f0-9]{64}$"),
                 @"E_DEBUG_OWNER");
    if (s[@"handoff"] != NSNull.null) {
      FSLV3Require([s[@"handoff"][@"digest"] isEqual:command[@"digest"]], @"E_DEBUG_OWNER");
      s[@"handoff"] = NSNull.null;
    }
  } else if ([op isEqual:@"debug-consume-handoff"]) {
    FSLV3Exact(command, @[ @"kind", @"owner" ]);
    FSLV3Require([scope isEqual:@"current"], @"E_RESOURCE_NOT_CURRENT");
    FDOwner(command[@"owner"]);
    NSMutableDictionary *refs = head[@"references"];
    NSDictionary *e = refs[@"handoffEscrow"];
    if (e != NSNull.null) {
      if ([e[@"eligibleIdentity"] isEqual:identity] &&
          [e[@"expiresAt"] unsignedLongLongValue] > now) {
        NSMutableDictionary *input = [command mutableCopy];
        for (NSString *k in @[ @"debugSessionId", @"moduleId", @"namespace" ])
          input[k] = e[k];
        NSMutableDictionary *source = nil;
        for (NSMutableDictionary *r in records)
          if ([r[@"identity"] isEqual:e[@"sourceIdentity"]]) {
            FSLV3Require(!source, @"E_DEBUG_OWNER");
            source = r;
          }
        FSLV3Require(source && [source[@"status"] isEqual:@"completed"] &&
                         FSDCV3CanFinish(head, source),
                     @"E_CLEANUP_REQUIRED");
        FSDCV3Prune(head, e);
        registerSession(input);
      } else
        FSDCV3Prune(head, e);
      refs[@"handoffEscrow"] = NSNull.null;
    }
  } else if ([op isEqual:@"debug-clear-retired"]) {
    FSLV3Exact(command, @[ @"kind", @"expectedRevision" ]);
    FSLV3Require([scope isEqual:@"cleanup"] && [row[@"status"] isEqual:@"retiring"],
                 @"E_CLEANUP_REQUIRED");
    FSLV3Require(FSLV3Integer(command[@"expectedRevision"]) &&
                     [command[@"expectedRevision"] isEqual:head[@"revision"]],
                 @"E_CANDIDATE_MISMATCH");
    for (NSDictionary *s in sessions(row))
      FSLV3Require(![s[@"executionRealmId"] isEqual:realm], @"E_RESTART_REQUIRED");
    NSDictionary *escrow = head[@"references"][@"handoffEscrow"];
    NSMutableArray *keep = [NSMutableArray new];
    if (escrow != NSNull.null && [escrow[@"sourceIdentity"] isEqual:identity]) {
      NSMutableDictionary *stub = nil;
      for (NSMutableDictionary *s in sessions(row))
        if (FSDCV3Matches(s, escrow)) {
          FSLV3Require(!stub, @"E_DEBUG_OWNER");
          stub = s;
        }
      FSLV3Require(stub != nil, @"E_DEBUG_OWNER");
      stub[@"stages"] = [NSMutableArray new];
      stub[@"repairs"] = [NSMutableArray new];
      stub[@"handoff"] = NSNull.null;
      [keep addObject:stub];
    }
    row[@"payload"][@"sessions"] = keep;
  } else
    FSLV3Require(NO, @"E_INVALID_REQUEST");
}
