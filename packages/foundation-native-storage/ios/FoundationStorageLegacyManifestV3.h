#pragma once
#import "FoundationStorageDomainHeadV3.h"
// One private protected plan. No raw business data is retained or imported.
static NSString *FSTL3ScopePath(FoundationResourceIdentityV3 *identity, NSString *module) {
  return FSTV3LegacyScopePath(identity, module);
}
static NSString *FSTL3AccountPath(FoundationResourceIdentityV3 *identity) {
  FSTV3Require(identity.accountId != nil, @"E_STORAGE_LEGACY_SCOPE");
  return [NSString stringWithFormat:@"pointers/storage-accounts/%@.json", FMCHash(FSTV3Bytes(@{
                                      @"appId" : identity.appId,
                                      @"environment" : identity.environment,
                                      @"accountId" : identity.accountId
                                    }))];
}
static BOOL FSTL3Text(id value) {
  return FSTV3Matches(value, @"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$");
}
static NSString *FSTL3TempId(NSString *path, NSString *target) {
  NSString *prefix = [target stringByAppendingString:@"."];
  if (![path hasPrefix:prefix] || ![path hasSuffix:@".tmp"])
    return nil;
  NSString *token =
      [path substringWithRange:NSMakeRange(prefix.length, path.length - prefix.length - 4)];
  if (token.length != 36 || ![[NSUUID alloc] initWithUUIDString:token])
    return nil;
  return token;
}
static void FSTL3Validate(NSDictionary *manifest, NSString *installation) {
  FoundationResourceExactV3(
      manifest,
      @[ @"formatVersion", @"appId", @"installation", @"revision", @"enrollment", @"entries" ]);
  FSTV3Require(FoundationResourceUIntV3(manifest[@"formatVersion"], 0) == 1 &&
                   [manifest[@"appId"] isEqual:NSBundle.mainBundle.bundleIdentifier] &&
                   [manifest[@"installation"] isEqual:installation] &&
                   FoundationResourceUIntV3(manifest[@"revision"], 0) > 0,
               @"E_STORAGE_LEGACY_MANIFEST");
  NSDictionary *seed = manifest[@"enrollment"];
  FoundationResourceExactV3(seed, @[ @"environment", @"startGeneration", @"coverageId" ]);
  FSTV3Require(
      [@[ @"development", @"staging", @"production" ] containsObject:seed[@"environment"]] &&
          FSTV3Id(seed[@"coverageId"]),
      @"E_STORAGE_LEGACY_SEED");
  FoundationResourceUIntV3(seed[@"startGeneration"], 0);
  NSArray *entries = manifest[@"entries"];
  FSTV3Require([entries isKindOfClass:NSArray.class] && entries.count <= 256,
               @"E_STORAGE_LEGACY_CAPACITY");
  NSMutableSet *identities = [NSMutableSet new], *generations = [NSMutableSet new],
               *files = [NSMutableSet new];
  for (NSDictionary *entry in entries) {
    FoundationResourceExactV3(entry,
                              @[ @"identity", @"oldEpoch", @"account", @"files", @"mapping" ]);
    FoundationResourceIdentityV3 *identity =
        FoundationResourceIdentityFromJsonV3(entry[@"identity"]);
    FSTV3Require([@[ @"retained", @"empty-unpinned" ] containsObject:entry[@"mapping"]],
                 @"E_STORAGE_LEGACY_MAPPING");
    FSTV3Require([identity.appId isEqual:manifest[@"appId"]] &&
                     [identity.installation isEqual:installation] && FSTV3Id(entry[@"oldEpoch"]),
                 @"E_STORAGE_LEGACY_IDENTITY");
    NSString *key = FSTV3IdentityKey(identity),
             *generation =
                 [NSString stringWithFormat:@"%@:%llu", identity.environment, identity.generation];
    FSTV3Require(![identities containsObject:key] && ![generations containsObject:generation],
                 @"E_STORAGE_LEGACY_DUPLICATE");
    [identities addObject:key];
    [generations addObject:generation];
    id account = entry[@"account"];
    if (account != NSNull.null) {
      FoundationResourceExactV3(account, @[ @"path", @"digest" ]);
      FSTV3Require([account[@"path"] isEqual:FSTL3AccountPath(identity)] &&
                       FMCHex(account[@"digest"]),
                   @"E_STORAGE_LEGACY_ACCOUNT");
    }
    NSArray *owned = entry[@"files"];
    FSTV3Require([owned isKindOfClass:NSArray.class] && owned.count <= 4096,
                 @"E_STORAGE_LEGACY_CAPACITY");
    for (NSDictionary *file in owned) {
      FoundationResourceExactV3(file, @[ @"moduleId", @"path", @"digest", @"kind" ]);
      NSString *module = file[@"moduleId"], *path = file[@"path"], *kind = file[@"kind"];
      FSTV3Require(FSTL3Text(module) && FMCHex(file[@"digest"]) &&
                       [@[ @"scope", @"temp", @"empty-tombstone" ] containsObject:kind],
                   @"E_STORAGE_LEGACY_FILE");
      NSString *target = FSTL3ScopePath(identity, module);
      FSTV3Require([kind isEqual:@"temp"] ? FSTL3TempId(path, target) != nil
                                          : [path isEqual:target],
                   @"E_STORAGE_LEGACY_PATH");
      FSTV3Require(![files containsObject:path], @"E_STORAGE_LEGACY_DUPLICATE_FILE");
      [files addObject:path];
    }
  }
  FSTV3Bytes(manifest, FSTV3Limit - 28);
}
static FSTV3Slot FSTL3Slot(NSString *base, NSString *installation) {
  return FSTV3Slot(
      base, installation, @"legacy", @"manifest.enc",
      ^uint64_t(NSData *bytes) {
        return FoundationResourceUIntV3(
            FoundationResourceParseJsonV3(bytes, FSTV3Limit)[@"revision"], 0);
      },
      ^(NSData *bytes) {
        FSTL3Validate(FoundationResourceParseJsonV3(bytes, FSTV3Limit), installation);
      });
}
static NSMutableDictionary *FSTL3Read(NSString *base, NSString *installation, BOOL recover) {
  FSTV3Slot slot = FSTL3Slot(base, installation);
  if (recover)
    slot.recover();
  NSData *raw = slot.readOnly();
  return raw ? FoundationResourceParseJsonV3(raw, FSTV3Limit) : nil;
}
static NSDictionary *FSTL3Entry(NSDictionary *manifest, FoundationResourceIdentityV3 *identity) {
  for (NSDictionary *entry in manifest[@"entries"])
    if ([entry[@"identity"] isEqual:FoundationResourceIdentityJsonV3(identity)])
      return entry;
  return nil;
}
static NSMutableDictionary *FSTL3Row(NSDictionary *entry) {
  FoundationResourceIdentityV3 *identity = FoundationResourceIdentityFromJsonV3(entry[@"identity"]);
  NSMutableDictionary *scopes = [NSMutableDictionary new];
  NSMutableArray *writes = [NSMutableArray new];
  for (NSDictionary *file in entry[@"files"]) {
    NSString *module = file[@"moduleId"], *target = FSTL3ScopePath(identity, module);
    scopes[module] = @{@"moduleId" : module, @"path" : target};
    if ([file[@"kind"] isEqual:@"temp"])
      [writes addObject:@{
        @"id" : FSTL3TempId(file[@"path"], target),
        @"moduleId" : module,
        @"temp" : file[@"path"],
        @"target" : target,
        @"backup" : NSNull.null
      }];
  }
  NSMutableArray *ordered = [NSMutableArray new];
  for (NSString *module in [scopes.allKeys sortedArrayUsingSelector:@selector(compare:)])
    [ordered addObject:scopes[module]];
  FSTV3Require(writes.count <= 64, @"E_STORAGE_LEGACY_CAPACITY");
  return FSTV3Copy(@{
    @"identity" : entry[@"identity"],
    @"status" : @"prepared",
    @"payload" : @{@"accountEpoch" : entry[@"oldEpoch"], @"scopes" : ordered, @"writes" : writes},
    @"sourceVersion" : @2,
    @"sourceDigest" : FMCHash(FSTV3Bytes(entry))
  });
}
static NSMutableDictionary *FSTL3Head(NSDictionary *manifest) {
  NSMutableDictionary *head = FSTV3FreshHead(manifest[@"installation"]);
  NSDictionary *seed = manifest[@"enrollment"];
  head[@"environments"][seed[@"environment"]] = @{
    @"coverageId" : seed[@"coverageId"],
    @"startGeneration" : seed[@"startGeneration"],
    @"retiredThrough" : @([seed[@"startGeneration"] longLongValue] - 1)
  };
  for (NSDictionary *entry in manifest[@"entries"])
    if ([entry[@"mapping"] isEqual:@"retained"])
      [head[@"legacy"] addObject:FSTL3Row(entry)];
  return head;
}
static void FSTL3VerifyHead(NSDictionary *head, NSDictionary *manifest) {
  if (!manifest) {
    FSTV3Require([head[@"legacy"] count] == 0, @"E_STORAGE_LEGACY_MANIFEST_MISSING");
    return;
  }
  NSDictionary *seed = manifest[@"enrollment"],
               *coverage = head[@"environments"][seed[@"environment"]];
  FSTV3Require(coverage && [coverage[@"coverageId"] isEqual:seed[@"coverageId"]] &&
                   [coverage[@"startGeneration"] isEqual:seed[@"startGeneration"]],
               @"E_STORAGE_LEGACY_SEED_MISMATCH");
  for (NSDictionary *row in head[@"legacy"]) {
    NSDictionary *entry =
        FSTL3Entry(manifest, FoundationResourceIdentityFromJsonV3(row[@"identity"]));
    FSTV3Require(entry != nil && [entry[@"mapping"] isEqual:@"retained"] &&
                     [row[@"sourceDigest"] isEqual:FMCHash(FSTV3Bytes(entry))] &&
                     [row[@"payload"][@"accountEpoch"] isEqual:entry[@"oldEpoch"]],
                 @"E_STORAGE_LEGACY_MANIFEST_MISMATCH");
    if (![row[@"status"] isEqual:@"completed"])
      FSTV3Require([row[@"payload"] isEqual:FSTL3Row(entry)[@"payload"]],
                   @"E_STORAGE_LEGACY_MANIFEST_MISMATCH");
  }
}
static NSMutableDictionary *FSTL3ManagedReadHead(NSString *base, NSString *installation,
                                                 BOOL recover) {
  NSMutableDictionary *head = FSTV3ReadHead(base, installation, recover);
  NSDictionary *manifest = FSTL3Read(base, installation, recover);
  if (head)
    FSTL3VerifyHead(head, manifest);
  return head;
}
static NSString *FSTL3Root() {
  return [FMCCanonicalContainerBase(
      NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
          .firstObject) stringByAppendingPathComponent:@"foundation"];
}
static NSData *FSTL3ReadSource(NSString *relative, NSUInteger *total, BOOL missing = NO) {
  NSString *path = [FSTL3Root() stringByAppendingPathComponent:relative];
  FMCCheckDirectory(path.stringByDeletingLastPathComponent, YES);
  int fd = open(path.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
  if (fd < 0) {
    FSTV3Require(missing && errno == ENOENT, @"E_STORAGE_LEGACY_FILE_MISSING");
    return nil;
  }
  @try {
    struct stat st, named;
    FSTV3Require(fstat(fd, &st) == 0 && lstat(path.fileSystemRepresentation, &named) == 0 &&
                     S_ISREG(st.st_mode) && st.st_uid == geteuid() && st.st_nlink == 1 &&
                     st.st_dev == named.st_dev && st.st_ino == named.st_ino && st.st_size > 0 &&
                     st.st_size <= 1048576,
                 @"E_STORAGE_LEGACY_FILE");
    FSTV3Require(*total + (NSUInteger)st.st_size <= 16777216, @"E_STORAGE_LEGACY_SOURCE_BUDGET");
    *total += (NSUInteger)st.st_size;
    NSMutableData *bytes = [NSMutableData dataWithLength:(NSUInteger)st.st_size];
    NSUInteger offset = 0;
    while (offset < bytes.length) {
      ssize_t n = read(fd, (uint8_t *)bytes.mutableBytes + offset, bytes.length - offset);
      if (n < 0 && errno == EINTR)
        continue;
      FSTV3Require(n > 0, @"E_STORAGE_LEGACY_FILE");
      offset += (NSUInteger)n;
    }
    uint8_t extra;
    FSTV3Require(read(fd, &extra, 1) == 0 && fstat(fd, &st) == 0 &&
                     lstat(path.fileSystemRepresentation, &named) == 0 &&
                     st.st_dev == named.st_dev && st.st_ino == named.st_ino &&
                     st.st_size == (off_t)bytes.length,
                 @"E_STORAGE_LEGACY_SOURCE_CHANGED");
    return bytes;
  } @finally {
    close(fd);
  }
}
static NSArray *FSTL3Names(NSString *relative) {
  NSString *directory = [FSTL3Root() stringByAppendingPathComponent:relative];
  struct stat st;
  if (lstat(directory.fileSystemRepresentation, &st) != 0) {
    FSTV3Require(errno == ENOENT, @"E_STORAGE_LEGACY_DIRECTORY");
    return @[];
  }
  FMCCheckDirectory(directory, NO);
  FSTV3Require(st.st_uid == geteuid(), @"E_STORAGE_LEGACY_DIRECTORY");
  NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:directory error:nil];
  FSTV3Require(names != nil && names.count <= 4096, @"E_STORAGE_LEGACY_CAPACITY");
  return [names sortedArrayUsingSelector:@selector(compare:)];
}
static void FSTL3ValidateRecord(NSDictionary *record) {
  FoundationResourceExactV3(record, @[ @"schemaVersion", @"data", @"digest" ]);
  FSTV3Require(FoundationResourceUIntV3(record[@"schemaVersion"], 0) >= 1 &&
                   [record[@"data"] isKindOfClass:NSDictionary.class] &&
                   [record[@"data"] count] <= 4096 && FMCHex(record[@"digest"]),
               @"E_STORAGE_LEGACY_RECORD");
  // Ordinary business record digests are opaque legacy input. Negative-only
  // cleanup binds raw source SHA, never reads/imports data as a V3 producer.
}
static void FSTL3ValidateScope(NSDictionary *scope, NSDictionary *account) {
  FoundationResourceExactV3(scope, @[ @"appId", @"environment", @"accountId", @"moduleId" ]);
  for (NSString *key in @[ @"appId", @"environment", @"accountId", @"moduleId" ])
    FSTV3Require(FSTL3Text(scope[key]), @"E_STORAGE_LEGACY_SCOPE");
  for (NSString *key in @[ @"appId", @"environment", @"accountId" ])
    FSTV3Require([scope[key] isEqual:account[key]], @"E_STORAGE_LEGACY_SCOPE");
}
static NSDictionary *FSTL3Envelope(NSData *bytes, NSDictionary *scope) {
  NSDictionary *value = FoundationResourceParseJsonV3(bytes, FSTV3Limit);
  FoundationResourceExactV3(
      value, @[ @"formatVersion", @"scope", @"epoch", @"revision", @"current", @"backup" ]);
  FSTV3Require(FoundationResourceUIntV3(value[@"formatVersion"], 0) == 1 &&
                   [value[@"scope"] isEqual:scope] && FSTL3Text(value[@"epoch"]),
               @"E_STORAGE_LEGACY_ENVELOPE");
  FoundationResourceUIntV3(value[@"revision"], 0);
  FSTL3ValidateRecord(value[@"current"]);
  if (value[@"backup"] != NSNull.null)
    FSTL3ValidateRecord(value[@"backup"]);
  return value;
}
static BOOL FSTL3Empty(NSDictionary *value) {
  return [value[@"revision"] unsignedLongLongValue] == 0 &&
         [value[@"current"][@"schemaVersion"] unsignedLongLongValue] == 1 &&
         [value[@"current"][@"data"] count] == 0 && value[@"backup"] == NSNull.null &&
         [value[@"current"][@"digest"] isEqual:FMCHash(FSTV3Bytes(
                                                   @{@"schemaVersion" : @1,
                                                     @"data" : @{}}))];
}
static NSDictionary *FSTL3Account(NSData *raw, NSString *filename) {
  NSDictionary *state = FoundationResourceParseJsonV3(raw, FSTV3Limit);
  FoundationResourceExactV3(state, @[
    @"formatVersion", @"account", @"epoch", @"scopes", @"pendingCleanup", @"cleanupReceipts",
    @"identityTargets"
  ]);
  NSDictionary *account = state[@"account"];
  FoundationResourceExactV3(account, @[ @"appId", @"environment", @"accountId" ]);
  for (NSString *key in account)
    FSTV3Require(FSTL3Text(account[key]), @"E_STORAGE_LEGACY_ACCOUNT");
  FSTV3Require(
      FoundationResourceUIntV3(state[@"formatVersion"], 0) == 2 &&
          [account[@"appId"] isEqual:NSBundle.mainBundle.bundleIdentifier] &&
          [@[ @"development", @"staging", @"production" ] containsObject:account[@"environment"]] &&
          FSTL3Text(state[@"epoch"]) &&
          [filename isEqual:[FMCHash(FSTV3Bytes(account)) stringByAppendingString:@".json"]],
      @"E_STORAGE_LEGACY_ACCOUNT");
  NSDictionary *scopes = state[@"scopes"], *receipts = state[@"cleanupReceipts"],
               *targets = state[@"identityTargets"];
  FSTV3Require([scopes isKindOfClass:NSDictionary.class] && scopes.count <= 4096 &&
                   [receipts isKindOfClass:NSDictionary.class] && receipts.count <= 256 &&
                   [targets isKindOfClass:NSDictionary.class] && targets.count <= 256,
               @"E_STORAGE_LEGACY_CAPACITY");
  for (NSString *hash in scopes) {
    FSTV3Require(FMCHex(hash), @"E_STORAGE_LEGACY_SCOPE");
    FSTL3ValidateScope(scopes[hash], account);
    FSTV3Require([FMCHash(FSTV3Bytes(scopes[hash])) isEqual:hash], @"E_STORAGE_LEGACY_SCOPE_HASH");
  }
  id pending = state[@"pendingCleanup"];
  if (pending != NSNull.null) {
    FoundationResourceExactV3(pending, @[ @"oldEpoch", @"nextEpoch" ]);
    FSTV3Require(FSTL3Text(pending[@"oldEpoch"]) && FSTL3Text(pending[@"nextEpoch"]) &&
                     ![pending[@"oldEpoch"] isEqual:pending[@"nextEpoch"]] &&
                     [pending[@"nextEpoch"] isEqual:state[@"epoch"]],
                 @"E_STORAGE_LEGACY_PENDING");
  }
  NSUInteger active = 0;
  for (NSString *transaction in receipts) {
    NSDictionary *receipt = receipts[transaction];
    FoundationResourceExactV3(receipt, @[ @"transactionId", @"oldEpoch", @"nextEpoch", @"status" ]);
    FSTV3Require(FSTL3Text(transaction) && [receipt[@"transactionId"] isEqual:transaction] &&
                     FSTL3Text(receipt[@"oldEpoch"]) && FSTL3Text(receipt[@"nextEpoch"]) &&
                     ![receipt[@"oldEpoch"] isEqual:receipt[@"nextEpoch"]] &&
                     [@[ @"pending", @"completed" ] containsObject:receipt[@"status"]],
                 @"E_STORAGE_LEGACY_RECEIPT");
    if ([receipt[@"status"] isEqual:@"pending"]) {
      active++;
      FSTV3Require(pending != NSNull.null && [receipt[@"oldEpoch"] isEqual:pending[@"oldEpoch"]] &&
                       [receipt[@"nextEpoch"] isEqual:pending[@"nextEpoch"]],
                   @"E_STORAGE_LEGACY_RECEIPT");
    }
  }
  FSTV3Require(active <= 1, @"E_STORAGE_LEGACY_RECEIPT");
  for (NSString *hash in targets) {
    NSDictionary *target = targets[hash];
    FoundationResourceExactV3(target, @[ @"identity", @"transactionId", @"expectedEpoch" ]);
    NSDictionary *identity = target[@"identity"];
    FoundationResourceExactV3(identity,
                              @[ @"installation", @"environment", @"accountId", @"generation" ]);
    FSTV3Require(FSTL3Text(identity[@"installation"]) &&
                     [identity[@"environment"] isEqual:account[@"environment"]] &&
                     [identity[@"accountId"] isEqual:account[@"accountId"]] &&
                     FSTL3Text(target[@"expectedEpoch"]) &&
                     [hash isEqual:FMCHash(FSTV3Bytes(identity))] &&
                     [target[@"transactionId"] isEqual:hash],
                 @"E_STORAGE_LEGACY_TARGET");
    FoundationResourceUIntV3(identity[@"generation"], 0);
  }
  return state;
}
static NSMutableDictionary *FSTL3Preflight(FoundationResourceSessionScopeV3 *scope) {
  [scope assertActive];
  FSTV3Require(scope.kind == FoundationResourceAuthorizationEnrollmentV3,
               @"E_STORAGE_LEGACY_AUTHORITY");
  NSArray *accounts = FSTL3Names(@"pointers/storage-accounts"),
          *files = FSTL3Names(@"pointers/storage");
  FSTV3Require(accounts.count <= 256, @"E_STORAGE_LEGACY_CAPACITY");
  NSUInteger total = 0;
  NSMutableDictionary *states = [NSMutableDictionary new], *scopeIndex = [NSMutableDictionary new],
                      *fileIndex = [NSMutableDictionary new], *entries = [NSMutableDictionary new];
  for (NSString *name in accounts) {
    FSTV3Require(FSTV3Matches(name, @"^[a-f0-9]{64}\\.json$"), @"E_STORAGE_LEGACY_UNKNOWN_FILE");
    NSString *path = [@"pointers/storage-accounts/" stringByAppendingString:name];
    NSData *bytes = FSTL3ReadSource(path, &total);
    NSDictionary *state = FSTL3Account(bytes, name);
    states[name] = @{@"state" : state, @"path" : path, @"digest" : FMCHash(bytes)};
    for (NSString *hash in state[@"scopes"]) {
      FSTV3Require(scopeIndex[hash] == nil, @"E_STORAGE_LEGACY_AMBIGUOUS");
      scopeIndex[hash] = @{@"account" : name, @"scope" : state[@"scopes"][hash]};
    }
  }
  for (NSString *name in files) {
    BOOL plain = FSTV3Matches(name, @"^[a-f0-9]{64}\\.json$");
    BOOL temporary = FSTV3Matches(name, @"^[a-f0-9]{64}\\.json\\.[0-9A-Fa-f-]{36}\\.tmp$");
    FSTV3Require(plain || temporary, @"E_STORAGE_LEGACY_UNKNOWN_FILE");
    NSString *hash = [name substringToIndex:64];
    NSDictionary *indexed = scopeIndex[hash];
    FSTV3Require(indexed != nil, @"E_STORAGE_LEGACY_UNINDEXED");
    NSString *path = [@"pointers/storage/" stringByAppendingString:name];
    NSData *raw = FSTL3ReadSource(path, &total);
    NSDictionary *envelope = FSTL3Envelope(raw, indexed[@"scope"]);
    if (temporary)
      FSTV3Require(
          FSTL3TempId(path, [@"pointers/storage/"
                                stringByAppendingString:[hash stringByAppendingString:@".json"]]) !=
              nil,
          @"E_STORAGE_LEGACY_TEMP");
    NSMutableArray *items = fileIndex[hash];
    if (!items) {
      items = [NSMutableArray new];
      fileIndex[hash] = items;
    }
    [items addObject:@{
      @"moduleId" : indexed[@"scope"][@"moduleId"],
      @"path" : path,
      @"digest" : FMCHash(raw),
      @"kind" : temporary    ? @"temp"
      : FSTL3Empty(envelope) ? @"empty-tombstone"
                             : @"scope",
      @"epoch" : envelope[@"epoch"],
      @"empty" : @(FSTL3Empty(envelope))
    }];
  }
  for (NSString *hash in scopeIndex)
    FSTV3Require([fileIndex[hash] count] > 0, @"E_STORAGE_LEGACY_INDEXED_FILE_MISSING");
  for (NSString *name in states) {
    NSDictionary *source = states[name], *state = source[@"state"],
                 *targets = state[@"identityTargets"];
    NSMutableDictionary *byEpoch = [NSMutableDictionary new];
    for (NSString *hash in targets) {
      NSDictionary *target = targets[hash];
      NSMutableArray *list = byEpoch[target[@"expectedEpoch"]];
      if (!list) {
        list = [NSMutableArray new];
        byEpoch[target[@"expectedEpoch"]] = list;
      }
      [list addObject:target];
    }
    for (NSString *hash in state[@"scopes"]) {
      NSArray *owned = fileIndex[hash];
      NSString *oneEpoch = nil;
      for (NSDictionary *file in owned) {
        if (oneEpoch)
          FSTV3Require([oneEpoch isEqual:file[@"epoch"]], @"E_STORAGE_LEGACY_AMBIGUOUS");
        else
          oneEpoch = file[@"epoch"];
        NSArray *matching = byEpoch[file[@"epoch"]];
        FSTV3Require(matching.count == 1, @"E_STORAGE_LEGACY_MAPPING_REQUIRED");
        NSDictionary *target = matching[0];
        NSMutableDictionary *raw = FSTV3Copy(target[@"identity"]);
        raw[@"appId"] = NSBundle.mainBundle.bundleIdentifier;
        FoundationResourceIdentityV3 *identity = FoundationResourceIdentityFromJsonV3(raw);
        FSTV3Require([identity.installation isEqual:scope.identity.installation] &&
                         identity.generation <= scope.fence.generation,
                     @"E_STORAGE_LEGACY_IDENTITY");
        NSString *key = FSTV3IdentityKey(identity);
        NSMutableDictionary *entry = entries[key];
        if (!entry) {
          entry = FSTV3Copy(@{
            @"identity" : raw,
            @"oldEpoch" : target[@"expectedEpoch"],
            @"account" : @{@"path" : source[@"path"], @"digest" : source[@"digest"]},
            @"files" : @[]
          });
          entries[key] = entry;
        }
        FSTV3Require([entry[@"oldEpoch"] isEqual:target[@"expectedEpoch"]],
                     @"E_STORAGE_LEGACY_AMBIGUOUS");
        NSMutableDictionary *record = FSTV3Copy(file);
        [record removeObjectForKey:@"epoch"];
        [record removeObjectForKey:@"empty"];
        [entry[@"files"] addObject:record];
      }
    }
    for (FoundationResourceIdentityV3 *pin in scope.retainedPins)
      if (pin.accountId && [pin.environment isEqual:state[@"account"][@"environment"]] &&
          [pin.accountId isEqual:state[@"account"][@"accountId"]]) {
        NSString *key = FSTV3IdentityKey(pin);
        if (entries[key] || pin.generation >= scope.identity.generation)
          continue;
        NSDictionary *found = nil;
        for (NSString *hash in targets) {
          NSDictionary *target = targets[hash];
          NSMutableDictionary *identity = FSTV3Copy(target[@"identity"]);
          identity[@"appId"] = NSBundle.mainBundle.bundleIdentifier;
          if ([identity isEqual:FoundationResourceIdentityJsonV3(pin)]) {
            FSTV3Require(found == nil, @"E_STORAGE_LEGACY_AMBIGUOUS");
            found = target;
          }
        }
        if (!found)
          for (NSString *scopeHash in state[@"scopes"])
            for (NSDictionary *file in fileIndex[scopeHash])
              FSTV3Require([file[@"empty"] boolValue], @"E_STORAGE_LEGACY_MAPPING_REQUIRED");
        // An authenticated native pin may have a bound-empty mapping only after
        // this complete inventory proved no actual resources for its old epoch.
        entries[key] = FSTV3Copy(@{
          @"identity" : FoundationResourceIdentityJsonV3(pin),
          @"oldEpoch" : found ? found[@"expectedEpoch"]
                              : [@"legacy-empty-" stringByAppendingString:key],
          @"account" : @{@"path" : source[@"path"], @"digest" : source[@"digest"]},
          @"files" : @[]
        });
      }
  }
  for (FoundationResourceIdentityV3 *pin in scope.retainedPins) {
    NSString *key = FSTV3IdentityKey(pin);
    if (pin.generation < scope.identity.generation && !entries[key])
      entries[key] = FSTV3Copy(@{
        @"identity" : FoundationResourceIdentityJsonV3(pin),
        @"oldEpoch" : [@"legacy-empty-" stringByAppendingString:key],
        @"account" : NSNull.null,
        @"files" : @[]
      });
  }
  NSMutableSet *pinned = [NSMutableSet new];
  for (FoundationResourceIdentityV3 *pin in scope.retainedPins)
    [pinned addObject:FSTV3IdentityKey(pin)];
  NSMutableArray *ordered = [NSMutableArray new];
  for (NSString *key in [entries.allKeys sortedArrayUsingSelector:@selector(compare:)]) {
    NSMutableDictionary *entry = entries[key];
    BOOL empty = YES;
    for (NSDictionary *file in entry[@"files"]) {
      NSUInteger ignored = 0;
      NSData *bytes = FSTL3ReadSource(file[@"path"], &ignored);
      NSDictionary *identity = entry[@"identity"];
      NSDictionary *legacyScope = @{
        @"appId" : identity[@"appId"],
        @"environment" : identity[@"environment"],
        @"accountId" : identity[@"accountId"],
        @"moduleId" : file[@"moduleId"]
      };
      FSTV3Require([FMCHash(bytes) isEqual:file[@"digest"]], @"E_STORAGE_LEGACY_SOURCE_CHANGED");
      if (!FSTL3Empty(FSTL3Envelope(bytes, legacyScope)))
        empty = NO;
    }
    entry[@"mapping"] = empty && ![pinned containsObject:key] ? @"empty-unpinned" : @"retained";
    [ordered addObject:entry];
  }
  NSDictionary *seed = @{
    @"environment" : scope.identity.environment,
    @"startGeneration" : @(scope.identity.generation),
    @"coverageId" : NSUUID.UUID.UUIDString
  };
  NSMutableDictionary *manifest = FSTV3Copy(@{
    @"formatVersion" : @1,
    @"appId" : NSBundle.mainBundle.bundleIdentifier,
    @"installation" : scope.identity.installation,
    @"revision" : @1,
    @"enrollment" : seed,
    @"entries" : ordered
  });
  FSTL3Validate(manifest, scope.identity.installation);
  FSTV3ValidateHead(FSTL3Head(manifest), scope.identity.installation);
  FSTV3Require([FSTL3Names(@"pointers/storage-accounts") isEqual:accounts] &&
                   [FSTL3Names(@"pointers/storage") isEqual:files],
               @"E_STORAGE_LEGACY_SOURCE_CHANGED");
  return manifest;
}
static void FSTL3VerifySources(NSDictionary *manifest) {
  NSUInteger total = 0;
  NSMutableSet *accounts = [NSMutableSet new], *files = [NSMutableSet new];
  for (NSDictionary *entry in manifest[@"entries"]) {
    id account = entry[@"account"];
    if (account != NSNull.null && ![accounts containsObject:account[@"path"]]) {
      NSData *bytes = FSTL3ReadSource(account[@"path"], &total);
      FSTV3Require([FMCHash(bytes) isEqual:account[@"digest"]], @"E_STORAGE_LEGACY_SOURCE_CHANGED");
      FSTL3Account(bytes, [account[@"path"] lastPathComponent]);
      [accounts addObject:account[@"path"]];
    }
    for (NSDictionary *file in entry[@"files"]) {
      NSData *bytes = FSTL3ReadSource(file[@"path"], &total);
      FSTV3Require([FMCHash(bytes) isEqual:file[@"digest"]], @"E_STORAGE_LEGACY_SOURCE_CHANGED");
      [files addObject:file[@"path"]];
    }
  }
  // No newly created or unindexed data may hide beside the original plan.
  for (NSString *name in FSTL3Names(@"pointers/storage"))
    FSTV3Require([files containsObject:[@"pointers/storage/" stringByAppendingString:name]],
                 @"E_STORAGE_LEGACY_UNKNOWN_FILE");
  for (NSString *name in FSTL3Names(@"pointers/storage-accounts")) {
    NSString *path = [@"pointers/storage-accounts/" stringByAppendingString:name];
    if ([accounts containsObject:path])
      continue;
    NSData *bytes = FSTL3ReadSource(path, &total);
    NSDictionary *state = FSTL3Account(bytes, name);
    FSTV3Require([state[@"scopes"] count] == 0, @"E_STORAGE_LEGACY_UNKNOWN_FILE");
  }
}
static NSMutableDictionary *FSTL3CreateHead(NSString *base,
                                            FoundationResourceSessionScopeV3 *scope) {
  NSMutableDictionary *manifest = FSTL3Read(base, scope.identity.installation, YES);
  if (!manifest) {
    manifest = FSTL3Preflight(scope); // Everything, including head budget, before mint.
    FSTL3VerifySources(manifest);
    FSTV3HeadSlot(base, scope.identity.installation).ensureEnrollmentKey();
    FSTL3Slot(base, scope.identity.installation).write(FSTV3Bytes(manifest, FSTV3Limit - 28));
    FSTV3Require([FSTL3Read(base, scope.identity.installation, NO) isEqual:manifest],
                 @"E_STORAGE_LEGACY_READBACK");
  }
  NSDictionary *seed = manifest[@"enrollment"];
  FSTV3Require([seed[@"environment"] isEqual:scope.identity.environment] &&
                   [seed[@"startGeneration"] unsignedLongLongValue] <= scope.identity.generation,
               @"E_STORAGE_LEGACY_SEED");
  FSTL3VerifySources(manifest);
  return FSTL3Head(manifest);
}
static void FSTL3Unlink(NSDictionary *file, BOOL mayBeMissing) {
  NSUInteger total = 0;
  NSData *bytes = FSTL3ReadSource(file[@"path"], &total, mayBeMissing);
  if (!bytes)
    return;
  FSTV3Require([FMCHash(bytes) isEqual:file[@"digest"]], @"E_STORAGE_LEGACY_SOURCE_CHANGED");
  NSString *path = [FSTL3Root() stringByAppendingPathComponent:file[@"path"]];
  FSTV3Require(unlink(path.fileSystemRepresentation) == 0, @"E_STORAGE_LEGACY_DELETE");
  FMCSync(path.stringByDeletingLastPathComponent);
}
static void FSTL3EraseRow(NSString *base, FoundationResourceSessionScopeV3 *scope,
                          NSDictionary *row) {
  FSTV3Require(scope.kind == FoundationResourceAuthorizationCleanupV3 &&
                   [row[@"status"] isEqual:@"retiring"] &&
                   [row[@"identity"] isEqual:FoundationResourceIdentityJsonV3(scope.identity)],
               @"E_STORAGE_LEGACY_CLEANUP_AUTHORITY");
  NSDictionary *manifest = FSTL3Read(base, scope.identity.installation, YES);
  FSTV3Require(manifest != nil, @"E_STORAGE_LEGACY_MANIFEST_MISSING");
  NSDictionary *entry = FSTL3Entry(manifest, scope.identity);
  FSTV3Require(entry && [row[@"sourceDigest"] isEqual:FMCHash(FSTV3Bytes(entry))],
               @"E_STORAGE_LEGACY_MANIFEST_MISMATCH");
  // Account bytes remain fixed until all referencing legacy entries are gone.
  // The durable retiring head is the only permission to resume missing unlinks.
  id account = entry[@"account"];
  NSUInteger total = 0;
  if (account != NSNull.null) {
    NSData *bytes = FSTL3ReadSource(account[@"path"], &total);
    FSTV3Require([FMCHash(bytes) isEqual:account[@"digest"]], @"E_STORAGE_LEGACY_SOURCE_CHANGED");
  }
  for (NSDictionary *file in entry[@"files"])
    FSTL3Unlink(file, YES);
}
static void FSTL3Collect(NSString *base, FoundationResourceSessionScopeV3 *scope,
                         NSDictionary *head) {
  NSMutableDictionary *manifest = FSTL3Read(base, scope.identity.installation, YES);
  if (!manifest)
    return;
  FSTL3VerifyHead(head, manifest);
  NSMutableArray *keep = [NSMutableArray new], *removed = [NSMutableArray new];
  for (NSDictionary *entry in manifest[@"entries"]) {
    FoundationResourceIdentityV3 *identity =
        FoundationResourceIdentityFromJsonV3(entry[@"identity"]);
    BOOL pinned = NO;
    for (FoundationResourceIdentityV3 *pin in scope.retainedPins)
      if ([entry[@"identity"] isEqual:FoundationResourceIdentityJsonV3(pin)])
        pinned = YES;
    BOOL exists = FSTV3Row(head, identity) != nil;
    FSTV3Require(!pinned || ![entry[@"mapping"] isEqual:@"empty-unpinned"],
                 @"E_STORAGE_LEGACY_REFERENCE_CHANGED");
    if (pinned || exists)
      [keep addObject:entry];
    else
      [removed addObject:entry];
  }
  if (!removed.count)
    return;
  // The head is already durable with these exact mappings absent. First
  // finish negative physical GC, then retire the protected manifest entries.
  for (NSDictionary *entry in removed)
    for (NSDictionary *file in entry[@"files"])
      FSTL3Unlink(file, YES);
  NSMutableSet *remainingAccounts = [NSMutableSet new], *done = [NSMutableSet new];
  for (NSDictionary *entry in keep)
    if (entry[@"account"] != NSNull.null)
      [remainingAccounts addObject:entry[@"account"][@"path"]];
  for (NSDictionary *entry in removed) {
    id account = entry[@"account"];
    if (account == NSNull.null || [remainingAccounts containsObject:account[@"path"]] ||
        [done containsObject:account[@"path"]])
      continue;
    NSUInteger total = 0;
    NSData *bytes = FSTL3ReadSource(account[@"path"], &total, YES);
    if (bytes) {
      FSTV3Require([FMCHash(bytes) isEqual:account[@"digest"]], @"E_STORAGE_LEGACY_SOURCE_CHANGED");
      NSDictionary *state = FSTL3Account(bytes, [account[@"path"] lastPathComponent]);
      for (NSString *name in FSTL3Names(@"pointers/storage"))
        FSTV3Require(!state[@"scopes"][[name substringToIndex:MIN((NSUInteger)64, name.length)]],
                     @"E_STORAGE_LEGACY_ACCOUNT_REFERENCED");
      FSTL3Unlink(account, YES);
    }
    [done addObject:account[@"path"]];
  }
  uint64_t revision = FoundationResourceUIntV3(manifest[@"revision"], 0);
  FSTV3Require(revision < FSTV3Max, @"E_STORAGE_LEGACY_CAPACITY");
  manifest[@"revision"] = @(revision + 1);
  manifest[@"entries"] = keep;
  FSTL3Validate(manifest, scope.identity.installation);
  FSTL3Slot(base, scope.identity.installation).write(FSTV3Bytes(manifest, FSTV3Limit - 28));
}
