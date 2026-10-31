#pragma once
#import "FoundationSessionLifecyclePolicyV3.h"
// Deterministic metadata only; no IO lease, producer or physical cleanup is synthesized.
static void FSDTV3Apply(NSMutableDictionary *value, NSString *phase, uint64_t admittedAt) {
  FSLV3Require([@[ @"begin", @"fail", @"commit" ] containsObject:phase], @"E_INVALID_REQUEST");
  NSMutableDictionary *head = value[@"debugHead"], *refs = head[@"references"];
  NSDictionary *before = FSLV3Copy(head);
  NSMutableArray *records = [NSMutableArray arrayWithArray:head[@"live"]];
  [records addObjectsFromArray:head[@"legacy"]];
  NSDictionary * (^identity)(NSDictionary *) = ^NSDictionary *(NSDictionary *state) {
    return @{
      @"installation" : head[@"installation"],
      @"appId" : head[@"appId"],
      @"environment" : state[@"fence"][@"environment"],
      @"accountId" : state[@"accountId"],
      @"generation" : state[@"fence"][@"generation"]
    };
  };
  void (^prune)(NSDictionary *) = ^(NSDictionary *e) {
    if (!e)
      return;
    for (NSMutableDictionary *row in records)
      if ([row[@"status"] isEqual:@"completed"] &&
          [row[@"identity"] isEqual:e[@"sourceIdentity"]]) {
        NSMutableArray *keep = [NSMutableArray new];
        for (NSDictionary *s in row[@"payload"][@"sessions"]) {
          BOOL match = [s[@"debugSessionId"] isEqual:e[@"debugSessionId"]] &&
                       [s[@"moduleId"] isEqual:e[@"moduleId"]] &&
                       [s[@"namespace"] isEqual:e[@"namespace"]];
          if (!match)
            [keep addObject:s];
          else
            FSLV3Require([s[@"stages"] count] == 0 && [s[@"repairs"] count] == 0 &&
                             s[@"handoff"] == NSNull.null,
                         @"E_CLEANUP_REQUIRED");
        }
        row[@"payload"][@"sessions"] = keep;
      }
  };
  NSDictionary *old = refs[@"handoffEscrow"] == NSNull.null ? nil : refs[@"handoffEscrow"];
  if ([phase isEqual:@"commit"]) {
    if (old && (admittedAt == 0 || ![old[@"eligibleIdentity"] isEqual:identity(value)] ||
                [old[@"expiresAt"] unsignedLongLongValue] <= admittedAt)) {
      refs[@"handoffEscrow"] = NSNull.null;
      prune(old);
    }
  } else {
    refs[@"handoffEscrow"] = NSNull.null;
    prune(old);
    NSDictionary *pending = value[@"pending"], *previous = identity(pending[@"cleanupPrevious"]);
    BOOL eligible =
        [phase isEqual:@"begin"] && admittedAt > 0 && [pending[@"intent"] isEqual:@"restore"];
    for (NSMutableDictionary *row in records)
      for (NSMutableDictionary *s in row[@"payload"][@"sessions"]) {
        NSDictionary *h = s[@"handoff"];
        if (h == NSNull.null)
          continue;
        if (eligible && [row[@"identity"] isEqual:previous] &&
            [h[@"expiresAt"] unsignedLongLongValue] > admittedAt) {
          FSLV3Require(refs[@"handoffEscrow"] == NSNull.null, @"E_DEBUG_OWNER");
          NSMutableDictionary *e = [@{
            @"sourceIdentity" : FSLV3Copy(previous),
            @"targetGeneration" : value[@"fence"][@"generation"],
            @"restoreTicket" : pending[@"ticket"],
            @"eligibleIdentity" : NSNull.null
          } mutableCopy];
          for (NSString *key in @[ @"debugSessionId", @"moduleId", @"namespace" ])
            e[key] = s[key];
          for (NSString *key in @[ @"link", @"digest", @"expiresAt" ])
            e[key] = h[key];
          refs[@"handoffEscrow"] = e;
        }
        s[@"handoff"] = NSNull.null;
      }
  }
  if (![head isEqual:before]) {
    FSLV3Require([head[@"revision"] unsignedLongLongValue] < 9007199254740991ULL,
                 @"E_IDENTITY_METADATA_CAPACITY");
    head[@"revision"] = @([head[@"revision"] unsignedLongLongValue] + 1);
  }
}
