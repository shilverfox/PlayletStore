#pragma once
#import "FoundationSessionLifecyclePolicyV3.h"
#import "FoundationSessionDebugCommandsV3.h"

// Pure fixed commands. Session reconstructs the native scope from the protected
// source and commits this deterministic delta through its ordinary typed WAL.
static NSDictionary *FSERV3Apply(NSDictionary *head, NSDictionary *command, NSDictionary *context) {
  NSMutableArray *contextKeys = [@[
    @"kind", @"identity", @"fence", @"ticket", @"producerClosedThrough", @"enrollment",
    @"retainedPins"
  ] mutableCopy];
  if (context[@"admittedAt"]) {
    FSLV3Require(FSLV3Integer(context[@"admittedAt"]), @"E_INVALID_REQUEST");
    [contextKeys addObject:@"admittedAt"];
  }
  FSLV3Exact(context, contextKeys);
  NSString *kind = context[@"kind"];
  FSLV3Require([@[ @"enrollment", @"current", @"candidate", @"cleanup", @"observation" ]
                   containsObject:kind],
               @"E_INVALID_REQUEST");
  NSDictionary *identity = context[@"identity"], *fence = context[@"fence"];
  FSLV3Require(FSLV3Integer(identity[@"generation"]) && FSLV3Integer(fence[@"generation"]) &&
                   FSLV3Integer(context[@"producerClosedThrough"], -1),
               @"E_INVALID_REQUEST");
  long long generation = [identity[@"generation"] longLongValue],
            currentGeneration = [fence[@"generation"] longLongValue],
            closed = [context[@"producerClosedThrough"] longLongValue];
  NSString *domain = head[@"domain"];
  FSLV3Require([@[ @"debug", @"network" ] containsObject:domain] &&
                   [identity[@"appId"] isEqual:head[@"appId"]] &&
                   [identity[@"installation"] isEqual:head[@"installation"]] &&
                   [identity[@"installation"] isEqual:fence[@"installation"]] &&
                   [identity[@"environment"] isEqual:fence[@"environment"]],
               @"E_INVALID_REQUEST");
  FSLV3Require([kind isEqual:@"cleanup"] ? generation < currentGeneration
                                         : generation == currentGeneration,
               @"E_INVALID_REQUEST");
  if ([@[ @"candidate", @"cleanup" ] containsObject:kind])
    FSLV3Require(FSLV3Id(context[@"ticket"]), @"E_INVALID_REQUEST");
  else
    FSLV3Require(context[@"ticket"] == NSNull.null, @"E_INVALID_REQUEST");
  NSDictionary *enrollment = context[@"enrollment"] == NSNull.null ? nil : context[@"enrollment"];
  NSArray *pins = context[@"retainedPins"];
  FSLV3Require([pins isKindOfClass:NSArray.class] && pins.count <= 512, @"E_INVALID_REQUEST");
  NSMutableDictionary *result = FSLV3Copy(head), *environments = result[@"environments"];
  NSString *environment = identity[@"environment"];
  void (^scope)(NSArray *) = ^(NSArray *allowed) {
    FSLV3Require([allowed containsObject:kind], @"E_RESOURCE_AUTHORITY_KIND");
  };
  NSMutableDictionary * (^coverage)(void) = ^NSMutableDictionary * {
    NSMutableDictionary *c = environments[environment];
    FSLV3Require(c && enrollment && [c[@"coverageId"] isEqual:enrollment[@"coverageId"]] &&
                     [environment isEqual:enrollment[@"environment"]] &&
                     [c[@"startGeneration"] isEqual:enrollment[@"startGeneration"]],
                 @"E_DOMAIN_NOT_ENROLLED");
    return c;
  };
  NSMutableDictionary * (^row)(void) = ^NSMutableDictionary * {
    NSMutableDictionary *found = nil;
    for (NSString *collection in @[ @"live", @"legacy" ])
      for (NSMutableDictionary *r in result[collection])
        if ([r[@"identity"] isEqual:identity]) {
          FSLV3Require(found == nil, @"E_INVALID_REQUEST");
          found = r;
        }
    return found;
  };
  NSMutableDictionary * (^preparedRow)(void) = ^NSMutableDictionary * {
    NSDictionary *c = coverage();
    FSLV3Require(generation >= [c[@"startGeneration"] longLongValue] &&
                     generation > [c[@"retiredThrough"] longLongValue] && generation > closed,
                 @"E_RESOURCE_RETIRED");
    NSMutableDictionary *old = row();
    if (old) {
      FSLV3Require([old[@"status"] isEqual:@"prepared"], @"E_RESOURCE_RETIRED");
      return old;
    }
    NSMutableArray *rows = result[@"live"];
    FSLV3Require(rows.count < 256, @"E_IDENTITY_METADATA_CAPACITY");
    NSMutableDictionary *payload = [domain isEqual:@"network"]
                                       ? [NSMutableDictionary new]
                                       : [@{@"sessions" : [NSMutableArray new]} mutableCopy];
    NSMutableDictionary *next =
        [@{@"identity" : FSLV3Copy(identity), @"status" : @"prepared", @"payload" : payload}
            mutableCopy];
    [rows addObject:next];
    return next;
  };
  NSString *operation = command[@"kind"];
  if ([operation isEqual:@"enroll"]) {
    FSLV3Exact(command, @[ @"kind", @"coverageId" ]);
    scope(@[ @"enrollment" ]);
    NSString *coverageId = command[@"coverageId"];
    FSLV3Require(FSLV3Id(coverageId), @"E_INVALID_REQUEST");
    NSDictionary *old = environments[environment];
    if (old)
      FSLV3Require([old[@"coverageId"] isEqual:coverageId], @"E_CANDIDATE_MISMATCH");
    else {
      FSLV3Require(enrollment == nil, @"E_DOMAIN_NOT_ENROLLED");
      for (NSString *e in environments)
        FSLV3Require(![environments[e][@"coverageId"] isEqual:coverageId], @"E_INVALID_REQUEST");
      environments[environment] = [@{
        @"coverageId" : coverageId,
        @"startGeneration" : @(generation),
        @"retiredThrough" : @(generation - 1)
      } mutableCopy];
    }
  } else if ([operation isEqual:@"admit"]) {
    FSLV3Exact(command, @[ @"kind" ]);
    scope(@[ @"candidate" ]);
    NSMutableDictionary *c = coverage();
    FSLV3Require(generation >= [c[@"startGeneration"] longLongValue] &&
                     generation > [c[@"retiredThrough"] longLongValue] && generation > closed,
                 @"E_RESOURCE_RETIRED");
    NSMutableDictionary *old = row();
    if (old)
      FSLV3Require([old[@"status"] isEqual:@"prepared"], @"E_RESOURCE_RETIRED");
    // Candidate admission attests coverage; it never creates a producer row.
    if ([domain isEqual:@"debug"])
      FSDCV3Admit(result, context);
  } else if ([operation isEqual:@"register"]) {
    FSLV3Exact(command, @[ @"kind" ]);
    scope(@[ @"current" ]);
    preparedRow();
  } else if ([operation isEqual:@"retire"]) {
    FSLV3Exact(command, @[ @"kind" ]);
    scope(@[ @"cleanup" ]);
    FSLV3Require(generation <= closed, @"E_CLEANUP_REQUIRED");
    NSMutableDictionary *old = row();
    if (old && [old[@"status"] isEqual:@"prepared"])
      old[@"status"] = @"retiring";
  } else if ([operation isEqual:@"finish"]) {
    FSLV3Exact(command, @[ @"kind" ]);
    scope(@[ @"cleanup" ]);
    FSLV3Require(generation <= closed, @"E_CLEANUP_REQUIRED");
    NSMutableDictionary *old = row();
    if (old && ![old[@"status"] isEqual:@"completed"]) {
      FSLV3Require([old[@"status"] isEqual:@"retiring"], @"E_CLEANUP_REQUIRED");
      if ([domain isEqual:@"debug"])
        FSLV3Require(FSDCV3CanFinish(result, old), @"E_CLEANUP_REQUIRED");
      old[@"status"] = @"completed";
    }
  } else if ([operation isEqual:@"compact"]) {
    FSLV3Exact(command, @[ @"kind", @"retiredThrough" ]);
    scope(@[ @"observation" ]);
    NSMutableDictionary *c = coverage();
    FSLV3Require(FSLV3Integer(command[@"retiredThrough"], -1), @"E_INVALID_REQUEST");
    long long floor = [command[@"retiredThrough"] longLongValue];
    FSLV3Require(floor >= [c[@"retiredThrough"] longLongValue] && floor < currentGeneration &&
                     floor <= closed,
                 @"E_RESOURCE_RETIRED");
    for (NSString *collection in @[ @"live", @"legacy" ]) {
      NSMutableArray *kept = [NSMutableArray new];
      for (NSDictionary *old in result[collection]) {
        NSDictionary *idn = old[@"identity"];
        BOOL eligible = [idn[@"environment"] isEqual:environment] &&
                        [idn[@"generation"] longLongValue] <= floor;
        if (eligible) {
          FSLV3Require([old[@"status"] isEqual:@"completed"], @"E_CLEANUP_REQUIRED");
          FSLV3Require(![pins containsObject:idn], @"E_RESOURCE_PINNED");
        } else
          [kept addObject:old];
      }
      result[collection] = kept;
    }
    c[@"retiredThrough"] = @(floor);
  } else {
    FSLV3Require([domain isEqual:@"debug"] && [operation hasPrefix:@"debug-"],
                 @"E_INVALID_REQUEST");
    NSMutableDictionary *target = nil;
    if ([@[ @"debug-session", @"debug-handoff", @"debug-consume-handoff" ]
            containsObject:operation]) {
      scope(@[ @"current" ]);
      target = preparedRow();
    } else {
      target = row();
      FSLV3Require(target != nil, @"E_DEBUG_OWNER");
    }
    if ([kind isEqual:@"current"]) {
      NSDictionary *c = coverage();
      FSLV3Require(generation >= [c[@"startGeneration"] longLongValue] &&
                       generation > [c[@"retiredThrough"] longLongValue] && generation > closed,
                   @"E_RESOURCE_RETIRED");
    } else
      scope(@[ @"cleanup" ]);
    FSDCV3Apply(result, command, context, target);
  }
  if (![head isEqual:result]) {
    FSLV3Require(FSLV3Integer(head[@"revision"]) &&
                     [head[@"revision"] longLongValue] < 9007199254740991LL,
                 @"E_IDENTITY_METADATA_CAPACITY");
    result[@"revision"] = @([head[@"revision"] longLongValue] + 1);
  }
  return result;
}
