#pragma once
#import "FoundationStorageProtectedSlotV3.h"
static NSString *FSTV3IdentityKey(FoundationResourceIdentityV3 *identity) {
  return FMCHash(FSTV3Bytes(FoundationResourceIdentityJsonV3(identity)));
}
static NSString *FSTV3ScopePath(FoundationResourceIdentityV3 *identity, NSString *epoch,
                                NSString *module) {
  FSTV3Require(FSTV3Id(epoch), @"E_STORAGE_EPOCH");
  FSTV3Module(module);
  return [NSString stringWithFormat:@"scopes/%@/%@/%@/scope.enc", FSTV3IdentityKey(identity),
                                    FMCHash(FSTV3Text(epoch)), module];
}
static NSString *FSTV3PendingPath(FoundationResourceIdentityV3 *identity, NSString *epoch,
                                  NSString *module) {
  return [FSTV3ScopePath(identity, epoch, module).stringByDeletingLastPathComponent
      stringByAppendingPathComponent:@"metadata-prepare.enc"];
}
static NSString *FSTV3LegacyScopePath(FoundationResourceIdentityV3 *identity, NSString *module) {
  FSTV3Module(module);
  FSTV3Require(identity.accountId != nil, @"E_STORAGE_LEGACY_SCOPE");
  NSDictionary *scope = @{
    @"appId" : identity.appId,
    @"environment" : identity.environment,
    @"accountId" : identity.accountId,
    @"moduleId" : module
  };
  return [NSString stringWithFormat:@"pointers/storage/%@.json", FMCHash(FSTV3Bytes(scope))];
}
static void FSTV3ValidateHead(NSDictionary *head, NSString *installation) {
  FoundationResourceExactV3(head, @[
    @"formatVersion", @"domain", @"installation", @"appId", @"revision", @"environments", @"live",
    @"legacy", @"references"
  ]);
  FSTV3Require(FoundationResourceUIntV3(head[@"formatVersion"], 0) == 3 &&
                   [head[@"domain"] isEqual:@"storage"] &&
                   [head[@"installation"] isEqual:installation] &&
                   [head[@"appId"] isEqual:NSBundle.mainBundle.bundleIdentifier],
               @"E_STORAGE_HEAD_SCOPE");
  FoundationResourceUIntV3(head[@"revision"], 0);
  FoundationResourceExactV3(head[@"references"], @[]);
  NSDictionary *environments = head[@"environments"];
  FSTV3Require([environments isKindOfClass:NSDictionary.class] && environments.count <= 3,
               @"E_STORAGE_ENVIRONMENT");
  NSMutableSet *coverages = [NSMutableSet new];
  for (NSString *environment in environments) {
    FSTV3Require([@[ @"development", @"staging", @"production" ] containsObject:environment],
                 @"E_STORAGE_ENVIRONMENT");
    NSDictionary *coverage = environments[environment];
    FoundationResourceExactV3(coverage, @[ @"coverageId", @"startGeneration", @"retiredThrough" ]);
    FSTV3Require(FSTV3Id(coverage[@"coverageId"]) &&
                     ![coverages containsObject:coverage[@"coverageId"]],
                 @"E_STORAGE_COVERAGE");
    [coverages addObject:coverage[@"coverageId"]];
    int64_t start = FoundationResourceUIntV3(coverage[@"startGeneration"], 0),
            retired = FoundationResourceUIntV3(coverage[@"retiredThrough"], -1);
    FSTV3Require(retired >= start - 1, @"E_STORAGE_COVERAGE");
  }
  NSMutableSet *identities = [NSMutableSet new], *generations = [NSMutableSet new],
               *paths = [NSMutableSet new], *operations = [NSMutableSet new];
  NSMutableSet *epochs = [NSMutableSet new], *writeTargets = [NSMutableSet new];
  for (NSString *kind in @[ @"live", @"legacy" ]) {
    NSArray *rows = head[kind];
    FSTV3Require([rows isKindOfClass:NSArray.class] && rows.count <= 256, @"E_STORAGE_CAPACITY");
    for (NSDictionary *row in rows) {
      FoundationResourceExactV3(
          row, [kind isEqual:@"legacy"]
                   ? @[ @"identity", @"status", @"payload", @"sourceVersion", @"sourceDigest" ]
                   : @[ @"identity", @"status", @"payload" ]);
      if ([kind isEqual:@"legacy"])
        FSTV3Require(FoundationResourceUIntV3(row[@"sourceVersion"], 0) == 2 &&
                         FMCHex(row[@"sourceDigest"]),
                     @"E_STORAGE_LEGACY");
      FoundationResourceIdentityV3 *identity =
          FoundationResourceIdentityFromJsonV3(row[@"identity"]);
      FSTV3Require([identity.appId isEqual:NSBundle.mainBundle.bundleIdentifier] &&
                       [identity.installation isEqual:installation],
                   @"E_STORAGE_IDENTITY");
      NSString *key = FSTV3IdentityKey(identity),
               *generation = [NSString
                   stringWithFormat:@"%@:%llu", identity.environment, identity.generation];
      FSTV3Require(![identities containsObject:key] && ![generations containsObject:generation],
                   @"E_STORAGE_DUPLICATE_IDENTITY");
      [identities addObject:key];
      [generations addObject:generation];
      FSTV3Require([@[ @"prepared", @"retiring", @"completed" ] containsObject:row[@"status"]],
                   @"E_STORAGE_STATUS");
      if ([kind isEqual:@"live"]) {
        NSDictionary *coverage = environments[identity.environment];
        FSTV3Require(coverage &&
                         identity.generation >=
                             (uint64_t)FoundationResourceUIntV3(coverage[@"startGeneration"], 0) &&
                         (int64_t)identity.generation >
                             FoundationResourceUIntV3(coverage[@"retiredThrough"], -1),
                     @"E_STORAGE_COVERAGE");
      }
      NSDictionary *payload = row[@"payload"];
      FoundationResourceExactV3(payload, @[ @"accountEpoch", @"scopes", @"writes" ]);
      NSString *epoch = payload[@"accountEpoch"];
      FSTV3Require(FSTV3Id(epoch), @"E_STORAGE_EPOCH");
      if (![row[@"status"] isEqual:@"completed"]) {
        FSTV3Require(![epochs containsObject:epoch], @"E_STORAGE_DUPLICATE_EPOCH");
        [epochs addObject:epoch];
      }
      NSArray *scopes = payload[@"scopes"], *writes = payload[@"writes"];
      FSTV3Require([scopes isKindOfClass:NSArray.class] && scopes.count <= 4096 &&
                       [writes isKindOfClass:NSArray.class] && writes.count <= 64,
                   @"E_STORAGE_CAPACITY");
      NSMutableSet *modules = [NSMutableSet new];
      for (NSDictionary *item in scopes) {
        FoundationResourceExactV3(item, @[ @"moduleId", @"path" ]);
        NSString *module = item[@"moduleId"];
        FSTV3Module(module);
        FSTV3Require(![modules containsObject:module] &&
                         [item[@"path"] isEqual:([kind isEqual:@"legacy"]
                                                     ? FSTV3LegacyScopePath(identity, module)
                                                     : FSTV3ScopePath(identity, epoch, module))] &&
                         ![paths containsObject:item[@"path"]],
                     @"E_STORAGE_SCOPE_PATH");
        [modules addObject:module];
        [paths addObject:item[@"path"]];
      }
      for (NSDictionary *item in writes) {
        FoundationResourceExactV3(item, @[ @"id", @"moduleId", @"temp", @"target", @"backup" ]);
        NSString *operation = item[@"id"], *module = item[@"moduleId"];
        FSTV3Module(module);
        BOOL legacy = [kind isEqual:@"legacy"];
        NSString *target = legacy ? FSTV3LegacyScopePath(identity, module)
                                  : FSTV3ScopePath(identity, epoch, module);
        NSString *temporary = legacy ? [NSString stringWithFormat:@"%@.%@.tmp", target, operation]
                                     : FSTV3PendingPath(identity, epoch, module);
        if (legacy)
          FSTV3Require(operation.length == 36 &&
                           [[NSUUID alloc] initWithUUIDString:operation] != nil,
                       @"E_STORAGE_LEGACY_TEMP");
        FSTV3Require(
            FSTV3Id(operation) && [modules containsObject:module] &&
                ![operations containsObject:operation] && [item[@"target"] isEqual:target] &&
                ![writeTargets containsObject:target] && [item[@"temp"] isEqual:temporary] &&
                (item[@"backup"] == NSNull.null ||
                 [item[@"backup"] isEqual:[target stringByAppendingString:@".backup"]]),
            @"E_STORAGE_WRITE_PATH");
        [operations addObject:operation];
        [writeTargets addObject:target];
      }
      if ([row[@"status"] isEqual:@"completed"])
        FSTV3Require(scopes.count == 0 && writes.count == 0, @"E_STORAGE_COMPLETED_REFERENCES");
    }
  }
  FSTV3Bytes(head);
}
static NSMutableDictionary *FSTV3FreshHead(NSString *installation) {
  return FSTV3Copy(@{
    @"formatVersion" : @3,
    @"domain" : @"storage",
    @"installation" : installation,
    @"appId" : NSBundle.mainBundle.bundleIdentifier,
    @"revision" : @0,
    @"environments" : @{},
    @"live" : @[],
    @"legacy" : @[],
    @"references" : @{}
  });
}
static NSMutableDictionary *FSTV3Row(NSDictionary *head, FoundationResourceIdentityV3 *identity) {
  for (NSString *kind in @[ @"live", @"legacy" ])
    for (NSMutableDictionary *row in head[kind])
      if ([row[@"identity"] isEqual:FoundationResourceIdentityJsonV3(identity)])
        return row;
  return nil;
}
static FSTV3Slot FSTV3HeadSlot(NSString *base, NSString *installation) {
  return FSTV3Slot(
      base, installation, @"head", @"head.enc",
      ^uint64_t(NSData *bytes) {
        return FoundationResourceUIntV3(
            FoundationResourceParseJsonV3(bytes, FSTV3Limit)[@"revision"], 0);
      },
      ^(NSData *bytes) {
        FSTV3ValidateHead(FoundationResourceParseJsonV3(bytes, FSTV3Limit), installation);
      });
}
static NSMutableDictionary *FSTV3ReadHead(NSString *base, NSString *installation, BOOL recover) {
  FSTV3Slot slot = FSTV3HeadSlot(base, installation);
  if (recover)
    slot.recover();
  NSData *bytes = slot.readOnly();
  return bytes ? FoundationResourceParseJsonV3(bytes, FSTV3Limit) : nil;
}
static NSMutableDictionary *FSTV3SaveHead(NSString *base, NSString *installation,
                                          NSDictionary *head) {
  NSMutableDictionary *next = FSTV3Copy(head);
  uint64_t revision = FoundationResourceUIntV3(next[@"revision"], 0);
  FSTV3Require(revision < FSTV3Max, @"E_STORAGE_CAPACITY");
  next[@"revision"] = @(revision + 1);
  FSTV3ValidateHead(next, installation);
  FSTV3HeadSlot(base, installation).write(FSTV3Bytes(next));
  NSMutableDictionary *read = FSTV3ReadHead(base, installation, NO);
  FSTV3Require([read isEqual:next], @"E_STORAGE_READBACK");
  return read;
}
