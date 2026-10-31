#pragma once
#import "FoundationSessionPayloadCodecV3.h"
#import "FoundationSessionPreparedCommitV3.h"
#import "FoundationNetworkLegacyCompositeV3.h"

// Native-private existing-installation persistence adapter. Include AFTER the
// production FS* helpers. Caller owns Boot -> Session OS locks for every call.
// No React export, enrollment, fresh key creation or capability is installed.
static NSMutableDictionary *FSP3Clone(id value) {
  return (NSMutableDictionary *)FSC3Obj(
      FSC3Parser([[NSString alloc] initWithData:FSC3JSON(value) encoding:NSUTF8StringEncoding])
          .parse());
}
static NSString *FSP3HeadDigest(id head) {
  return FMCHash(FSC3JSON(head));
}
static NSString *FSP3RegistryDigest(id registry) {
  return FDHash(FDJSON(registry));
} // Exact original v2 routine, including slash escaping.
static NSString *FSP3NetworkDigest(NSArray *keys) {
  return FMCHash(FMCJSON(keys, FNCAssetLimit));
} // Original order, never sorted.
static void FSP3SourceEligible(NSDictionary *source) {
  FSCheckState(source);
  FMCRequire([source[@"formatVersion"] isEqual:@2] &&
             [@[ @"anonymous", @"authenticated" ] containsObject:source[@"phase"]] &&
             source[@"pending"] == NSNull.null && source[@"refresh"] == NSNull.null &&
             source[@"debugRegistry"] != NSNull.null);
}
static NSDictionary *FSP3LegacyDebugHead(NSDictionary *source) {
  NSDictionary *registry = source[@"debugRegistry"];
  NSString *digest = FSP3RegistryDigest(registry);
  NSMutableArray *legacy = [NSMutableArray new];
  for (NSDictionary *r in registry[@"records"])
    [legacy addObject:@{
      @"identity" : r[@"identity"],
      @"status" : r[@"status"],
      @"payload" : @{@"sessions" : r[@"sessions"]},
      @"sourceVersion" : @2,
      @"sourceDigest" : digest
    }];
  return @{
    @"formatVersion" : @3,
    @"domain" : @"debug",
    @"installation" : source[@"fence"][@"installation"],
    @"appId" : NSBundle.mainBundle.bundleIdentifier,
    @"revision" : @0,
    @"environments" : @{},
    @"live" : @[],
    @"legacy" : legacy,
    @"references" : @{@"handoffEscrow" : registry[@"handoffEscrow"]}
  };
}
// Explicit native builder for a PARTIAL retained migration only. It does not
// create enrollment, candidate, ACK or Image/Storage completion facts.
static NSDictionary *FSP3PartialMigrationTarget(NSDictionary *source, NSString *migrationId) {
  FSP3SourceEligible(source);
  FSC3Id(migrationId);
  NSMutableDictionary *target = [NSMutableDictionary new];
  for (NSString *k in @[
         @"fence", @"phase", @"accountId", @"expiresAt", @"credentials", @"pending", @"refresh",
         @"receipts", @"order"
       ])
    target[k] = source[k];
  target[@"formatVersion"] = @3;
  target[@"debugHead"] = FSP3LegacyDebugHead(source);
  target[@"networkHead"] = @{
    @"formatVersion" : @3,
    @"domain" : @"network",
    @"installation" : source[@"fence"][@"installation"],
    @"appId" : NSBundle.mainBundle.bundleIdentifier,
    @"revision" : @0,
    @"environments" : @{},
    @"live" : @[],
    @"legacy" : @[],
    @"references" : @{@"legacyNegative" : NSNull.null}
  };
  target[@"lifecycleReceipts"] = @[];
  target[@"lifecycle"] = @{
    @"formatVersion" : @3,
    @"producerClosedThrough" : @(-1),
    @"enrollment" : @{},
    @"candidates" : @[],
    @"candidateAuthorization" : NSNull.null,
    @"cleanupConfirmation" : NSNull.null,
    @"migration" : @{
      @"id" : migrationId,
      @"phase" : @"preparing",
      @"sourceDigests" : @{
        @"debug" : FSP3RegistryDigest(source[@"debugRegistry"]),
        @"network" : FSP3NetworkDigest(source[@"networkRetirements"])
      },
      @"targetDigests" : @{
        @"debug" : FSP3HeadDigest(target[@"debugHead"]),
        @"network" : FSP3HeadDigest(target[@"networkHead"])
      },
      @"completedDomains" : @[],
      @"legacyNetworkAsset" : NSNull.null
    }
  };
  FSC3Validate(target, NSBundle.mainBundle.bundleIdentifier, source[@"fence"][@"installation"]);
  return FSP3Clone(target);
}

// New schema-aware config entry; the already-frozen v2 FSP wrapper and generic
// FMC algorithms are unchanged. Every branch retains durable native authority.
static FMCPreparedCommitResult
FSP3CommitPrepared(FMCConfig &nativeConfig, NSString *root, NSData *key, NSDictionary *inner,
                   NSDictionary *fullSource,
                   void (^validateOuter)(NSDictionary *, NSDictionary *)) {
  FMCRequire(validateOuter != nil && key.length == 32 && [nativeConfig.root isEqual:root] &&
             [nativeConfig.domain isEqual:@"session"] &&
             [nativeConfig.installation isEqual:FSHash(key)] &&
             [nativeConfig.appId isEqual:NSBundle.mainBundle.bundleIdentifier]);
  NSDictionary *source = FSP3Clone(fullSource);
  return FMCCommitPrepared(nativeConfig, inner, ^(NSDictionary *same) {
    validateOuter(same, FSP3Clone(source));
    FSPValidatePreparedSourceFloors(root, key, source, same);
  });
}

class FSP3Store {
  NSString *root, *installation;
  NSData *key;
  NSString *observedHash = nil;
  void guard() {
    FMCCheckDirectory(root, NO);
    FMCRequire(key.length == 32 &&
               [FSRead([root stringByAppendingPathComponent:@"installation.secret"]) isEqual:key] &&
               [FSRead([root stringByAppendingPathComponent:@"bootstrap.marker"])
                   isEqual:[@"foundation-session-v2" dataUsingEncoding:NSUTF8StringEncoding]]);
  }
  NSDictionary *decode(NSData *cipher) {
    FMCRequire(cipher && cipher.length <= FSLimit);
    NSError *e = nil;
    NSData *plain = [FSSessionCrypto open:cipher key:key aad:FSAAD(installation) error:&e];
    FMCRequire(plain);
    NSString *utf8 = [[NSString alloc] initWithData:plain encoding:NSUTF8StringEncoding];
    FMCRequire(utf8 && [[utf8 dataUsingEncoding:NSUTF8StringEncoding] isEqual:plain]);
    NSDictionary *p = FSC3Obj(FSC3Parser(utf8).parse());
    if ([p[@"formatVersion"] isEqual:@3])
      p = FSC3Decode(plain, NSBundle.mainBundle.bundleIdentifier, installation);
    else {
      FMCRequire([p[@"formatVersion"] isEqual:@2]);
      FSCheckState(p);
    }
    FMCRequire([p[@"fence"][@"installation"] isEqual:installation]);
    return p;
  }
  NSData *sealEncoded(NSData *plain) {
    FMCRequire(plain && plain.length <= 901120);
    NSError *e = nil;
    NSData *cipher = [FSSessionCrypto seal:plain key:key aad:FSAAD(installation) error:&e];
    FMCRequire(cipher && cipher.length <= FSLimit);
    return cipher;
  }
  NSData *sealTarget(NSDictionary *payload) {
    return sealEncoded(FSC3Encode(payload, NSBundle.mainBundle.bundleIdentifier, installation));
  }
  id reference(NSDictionary *payload) {
    return [payload[@"formatVersion"] isEqual:@3]
               ? payload[@"networkHead"][@"references"][@"legacyNegative"]
               : NSNull.null;
  }
  NSDictionary *verifyAsset(id ref, NSData *cipher) {
    FMCRequire(ref && ref != NSNull.null);
    FNCConfig native{};
    native.session = FSCommitConfig(root, key, installation, NO);
    NSDictionary *asset = FNCAsset(native, cipher, ref);
    // This is a historical HMAC binding. Future ordinary writes legitimately
    // advance current floors, so do NOT compare historical source to current.
    FSValidateAnchor(FSJSON(ref[@"sourceFloors"][@"sessionFileAnchor"]), key, installation);
    return asset;
  }
  NSDictionary *assetFor(NSDictionary *payload, id witnessRef, NSData *witness) {
    id ref = reference(payload);
    FMCRequire(ref != NSNull.null);
    if (witness) {
      FMCRequire([ref isEqual:witnessRef]);
      return verifyAsset(ref, witness);
    }
    return verifyAsset(ref, FNCRead([[root stringByAppendingPathComponent:@"network-legacy-v3"]
                                        stringByAppendingPathComponent:@"negative.enc"],
                                    FNCAssetLimit));
  }
  void stableV3(NSData *cipher, NSDictionary *payload) {
    assetFor(payload, nil, nil);
    NSDictionary *protectedFloor = FSCommitFloor(installation);
    NSDictionary *anchor = FSValidateAnchor(
        FSRead([root stringByAppendingPathComponent:@"anchor.json"]), key, installation);
    FMCRequire(
        protectedFloor && [protectedFloor[@"digest"] isEqual:FSHash(cipher)] &&
        [anchor[@"digest"] isEqual:FSHash(cipher)] &&
        [anchor[@"revision"] isEqual:payload[@"fence"][@"revision"]] &&
        [anchor[@"phase"] isEqual:@"committed"] &&
        [FSRead([root stringByAppendingPathComponent:@"commit-v3.marker"])
            isEqual:[@"foundation-session-commit-v3" dataUsingEncoding:NSUTF8StringEncoding]]);
  }
  FMCConfig config(id witnessRef = nil, NSData *witness = nil, BOOL onlyV3 = NO) {
    FMCConfig c = FSCommitConfig(root, key, installation, NO);
    auto legacyStable = c.validateStable;
    auto legacyCandidate = c.validateCandidate;
    auto legacyFinalize = c.finalize;
    FSP3Store *self = this;
    c.validateStable = ^(NSData *cipher) {
      NSDictionary *p = self->decode(cipher);
      if ([p[@"formatVersion"] isEqual:@2])
        legacyStable(cipher);
      else
        self->stableV3(cipher, p);
    };
    c.validateCandidate = ^(NSData *cipher, NSArray *rows) {
      NSDictionary *p = self->decode(cipher);
      if ([p[@"formatVersion"] isEqual:@2]) {
        FMCRequire(!onlyV3);
        legacyCandidate(cipher, rows);
        return;
      }
      self->assetFor(p, witnessRef, witness);
      FMCRequire(rows.count == 2 &&
                 [rows[1][@"after"][@"version"] isEqual:p[@"fence"][@"revision"]] &&
                 [rows[1][@"after"][@"digest"] isEqual:FSHash(cipher)]);
    };
    c.finalize = ^(NSData *cipher) {
      NSDictionary *p = self->decode(cipher);
      if ([p[@"formatVersion"] isEqual:@2]) {
        FMCRequire(!onlyV3);
        legacyFinalize(cipher);
        return;
      }
      self->assetFor(p, nil, nil);
      FSWrite([self->root stringByAppendingPathComponent:@"anchor.json"],
              FSJSON(FSAnchor(self->key, self->installation, p[@"fence"][@"revision"],
                              FSHash(cipher), @"committed")));
      FSWrite([self->root stringByAppendingPathComponent:@"commit-v3.marker"],
              [@"foundation-session-commit-v3" dataUsingEncoding:NSUTF8StringEncoding]);
    };
    return c;
  }
  void metadataOnly(NSDictionary *before, NSDictionary *after) {
    // This package has no Session reducer/producer enrollment authority. Keep
    // all public state, credentials, pending and result facts exactly retained.
    for (NSString *k in @[
           @"fence", @"phase", @"accountId", @"expiresAt", @"credentials", @"pending", @"refresh",
           @"receipts", @"order", @"lifecycleReceipts"
         ])
      FMCRequire([before[k] isEqual:after[k]]);
    NSDictionary *b = before[@"lifecycle"], *a = after[@"lifecycle"];
    FMCRequire([a[@"producerClosedThrough"] isEqual:b[@"producerClosedThrough"]]);
    for (NSString *k in
         @[ @"enrollment", @"candidates", @"candidateAuthorization", @"cleanupConfirmation" ])
      FMCRequire([b[k] isEqual:a[k]]);
    for (NSString *head in @[ @"debugHead", @"networkHead" ]) {
      NSDictionary *old = before[head], *next = after[head];
      unsigned long long prior = [old[@"revision"] unsignedLongLongValue],
                         revision = [next[@"revision"] unsignedLongLongValue];
      FMCRequire(revision == prior || revision == prior + 1);
      for (NSString *k in @[ @"environments", @"live", @"legacy", @"references" ])
        FMCRequire([old[k] isEqual:next[k]]);
    }
    id oldMigration = b[@"migration"], newMigration = a[@"migration"];
    FMCRequire((oldMigration == NSNull.null) == (newMigration == NSNull.null));
    if (oldMigration != NSNull.null) {
      for (NSString *k in
           @[ @"id", @"phase", @"sourceDigests", @"completedDomains", @"legacyNetworkAsset" ])
        FMCRequire([oldMigration[k] isEqual:newMigration[k]]);
      FMCRequire([newMigration[@"targetDigests"] isEqual:@{
        @"debug" : FSP3HeadDigest(after[@"debugHead"]),
        @"network" : FSP3HeadDigest(after[@"networkHead"])
      }]);
    }
  }
  void partialShape(NSDictionary *target, id ref) {
    FSC3Validate(target, NSBundle.mainBundle.bundleIdentifier, installation);
    NSDictionary *life = target[@"lifecycle"], *d = target[@"debugHead"],
                 *n = target[@"networkHead"], *m = life[@"migration"];
    FMCRequire([life[@"producerClosedThrough"] isEqual:@(-1)] && [life[@"enrollment"] count] == 0 &&
               [life[@"candidates"] count] == 0 && life[@"candidateAuthorization"] == NSNull.null &&
               life[@"cleanupConfirmation"] == NSNull.null && ((id)m) != NSNull.null);
    for (NSDictionary *h in @[ d, n ])
      FMCRequire([h[@"revision"] isEqual:@0] && [h[@"environments"] count] == 0 &&
                 [h[@"live"] count] == 0);
    FMCRequire([n[@"legacy"] count] == 0 && [target[@"lifecycleReceipts"] count] == 0 &&
               [reference(target) isEqual:ref] && [m[@"legacyNetworkAsset"] isEqual:ref]);
    FMCExact(m[@"sourceDigests"], @[ @"debug", @"network" ]);
    FMCExact(m[@"targetDigests"], @[ @"debug", @"network" ]);
    FMCRequire([m[@"targetDigests"][@"debug"] isEqual:FSP3HeadDigest(d)] &&
               [m[@"targetDigests"][@"network"] isEqual:FSP3HeadDigest(n)]);
    NSArray *completed = m[@"completedDomains"];
    FMCRequire(completed.count == 0 || [completed isEqual:@[ @"network" ]]);
  }
  void preserveSource(NSDictionary *source, NSDictionary *target, id ref) {
    FSP3SourceEligible(source);
    partialShape(target, ref);
    for (NSString *k in @[
           @"fence", @"phase", @"accountId", @"expiresAt", @"credentials", @"pending", @"refresh",
           @"receipts", @"order"
         ])
      FMCRequire([source[k] isEqual:target[k]]);
    FMCRequire([FSP3LegacyDebugHead(source) isEqual:target[@"debugHead"]]);
    NSDictionary *m = target[@"lifecycle"][@"migration"];
    FMCRequire(
        [m[@"sourceDigests"][@"debug"] isEqual:FSP3RegistryDigest(source[@"debugRegistry"])] &&
        [m[@"sourceDigests"][@"network"] isEqual:FSP3NetworkDigest(source[@"networkRetirements"])]);
  }
  NSDictionary *buildControlledMigrationPlan(NSDictionary *templateValue, NSDictionary *source,
                                             NSData *before) {
    FNCConfig native{};
    native.session = FSCommitConfig(root, key, installation, NO);
    NSDictionary *sourceFloors = @{
      @"platform" : @"ios",
      @"sessionProtected" : FSCommitFloor(installation) ?: NSNull.null,
      @"sessionFileAnchor" : FSParse(FSRead([root stringByAppendingPathComponent:@"anchor.json"]))
    };
    NSDictionary *sourceBinding = @{
      @"sourceVersion" : @2,
      @"sourceSessionCipherHash" : FSHash(before),
      @"sourceSetDigest" : FSP3NetworkDigest(source[@"networkRetirements"]),
      @"sourceCount" : @([source[@"networkRetirements"] count]),
      @"sourceFloors" : sourceFloors
    };
    NSMutableDictionary *asset = [sourceBinding mutableCopy];
    [asset addEntriesFromDictionary:@{
      @"formatVersion" : @1,
      @"purpose" : FNCAssetPurpose,
      @"installation" : installation,
      @"appId" : NSBundle.mainBundle.bundleIdentifier,
      @"domain" : @"network",
      @"assetId" : NSUUID.UUID.UUIDString.lowercaseString,
      @"keys" : source[@"networkRetirements"]
    }];
    NSData *assetCipher =
        native.session.seal(FNCJSON(asset, FNCAssetLimit),
                            FNCAAD(native, FNCAssetPurpose, @"network", asset[@"assetId"]));
    FMCRequire(assetCipher && assetCipher.length <= FNCAssetLimit);
    NSMutableDictionary *ref = [asset mutableCopy];
    [ref removeObjectForKey:@"keys"];
    ref[@"cipherHash"] = FSHash(assetCipher);
    NSMutableDictionary *target = FSP3Clone(templateValue);
    target[@"networkHead"][@"references"][@"legacyNegative"] = ref;
    target[@"lifecycle"][@"migration"][@"legacyNetworkAsset"] = ref;
    target[@"lifecycle"][@"migration"][@"targetDigests"] = @{
      @"debug" : FSP3HeadDigest(target[@"debugHead"]),
      @"network" : FSP3HeadDigest(target[@"networkHead"])
    };
    preserveSource(source, target, ref);
    NSData *candidate = sealTarget(target);
    NSDictionary *protectedFloor = FSCommitFloor(installation);
    FMCRequire(!protectedFloor || [protectedFloor[@"version"] unsignedLongLongValue] < FSMax);
    NSArray *floors = @[
      @{
        @"name" : @"session-protected",
        @"before" : protectedFloor ? FMCBinding(protectedFloor) : NSNull.null,
        @"after" : @{
          @"version" : @([protectedFloor[@"version"] unsignedLongLongValue] + 1),
          @"digest" : FSHash(candidate)
        }
      },
      @{
        @"name" : @"session-file-anchor",
        @"before" : @{@"version" : source[@"fence"][@"revision"], @"digest" : FSHash(before)},
        @"after" : @{@"version" : target[@"fence"][@"revision"], @"digest" : FSHash(candidate)}
      }
    ];
    NSDictionary *plan = @{
      @"formatVersion" : @1,
      @"purpose" : FNCOuterPurpose,
      @"transactionId" : NSUUID.UUID.UUIDString.lowercaseString,
      @"sessionTransactionId" : NSUUID.UUID.UUIDString.lowercaseString,
      @"installation" : installation,
      @"appId" : NSBundle.mainBundle.bundleIdentifier,
      @"domain" : @"session",
      @"source" : sourceBinding,
      @"assetReference" : ref,
      @"assetCandidateCipher" : [assetCipher base64EncodedStringWithOptions:0],
      @"sessionCandidateHash" : FSHash(candidate),
      @"sessionCandidateCipher" : [candidate base64EncodedStringWithOptions:0],
      @"sessionFloors" : floors
    };
    return plan;
  }
  FNCConfig composite(NSDictionary *preview = nil) {
    FNCConfig bare{};
    bare.session = FSCommitConfig(root, key, installation, NO);
    NSData *outer = FNCRead(FNCPath(bare, @"outer.prepare"), FNCOuterLimit);
    NSDictionary *plan = outer ? FNCDecode(bare, outer) : preview;
    id witnessRef = plan ? plan[@"assetReference"] : nil;
    NSData *witness = plan ? FNCBase64(plan[@"assetCandidateCipher"], FNCAssetLimit) : nil;
    NSData *active = FSKeychainRead(installation);
    BOOL onlyV3 = witness || [decode(active)[@"formatVersion"] isEqual:@3];
    FNCConfig c{};
    c.session = config(witnessRef, witness, onlyV3);
    FSP3Store *self = this;
    c.referenceFromCipher = ^id(NSData *cipher) {
      return self->reference(self->decode(cipher));
    };
    c.validateSource = ^(NSData *cipher, NSDictionary *source, NSArray *keys) {
      NSDictionary *p = self->decode(cipher);
      FSP3SourceEligible(p);
      FMCRequire([p[@"networkRetirements"] isEqual:keys] &&
                 [FSHash(cipher) isEqual:source[@"sourceSessionCipherHash"]] &&
                 [FSP3NetworkDigest(keys) isEqual:source[@"sourceSetDigest"]]);
    };
    c.validateTarget = ^(NSData *cipher, NSDictionary *ref) {
      NSDictionary *target = self->decode(cipher);
      self->partialShape(target, ref);
      NSDictionary *asset = self->assetFor(target, witnessRef, witness);
      NSDictionary *m = target[@"lifecycle"][@"migration"];
      FMCRequire([m[@"sourceDigests"][@"network"] isEqual:asset[@"sourceSetDigest"]]);
      NSData *current = FSKeychainRead(self->installation);
      if ([FSHash(current) isEqual:ref[@"sourceSessionCipherHash"]])
        self->preserveSource(self->decode(current), target, ref);
      else {
        FMCRequire([FSHash(current) isEqual:FSHash(cipher)]);
        NSMutableArray *records = [NSMutableArray new];
        for (NSDictionary *r in target[@"debugHead"][@"legacy"]) {
          FMCRequire([r[@"sourceDigest"] isEqual:m[@"sourceDigests"][@"debug"]]);
          [records addObject:@{
            @"identity" : r[@"identity"],
            @"status" : r[@"status"],
            @"sessions" : r[@"payload"][@"sessions"]
          }];
        }
        NSDictionary *registry = @{
          @"schemaVersion" : @2,
          @"records" : records,
          @"handoffEscrow" : target[@"debugHead"][@"references"][@"handoffEscrow"]
        };
        FDValidateRegistry(registry);
        FMCRequire([FSP3RegistryDigest(registry) isEqual:m[@"sourceDigests"][@"debug"]]);
      }
    };
    c.validateFullSourceFloors = ^(NSDictionary *floors, NSDictionary *inner) {
      FSPValidatePreparedSourceFloors(self->root, self->key, floors, inner);
    };
    FMCConfig innerConfig = c.session;

#ifdef FOUNDATION_SESSION_PERSISTENCE_V3_TEST_CUT
    c.cut = ^(NSString *phase) {
      FOUNDATION_SESSION_PERSISTENCE_V3_TEST_CUT(phase);
    };
#endif
    c.commitPrepared =
        ^FMCPreparedCommitResult(NSDictionary *inner, NSDictionary *floors,
                                 void (^validateOuter)(NSDictionary *, NSDictionary *)) {
          FMCConfig commit = innerConfig;
          return FSP3CommitPrepared(commit, self->root, self->key, inner, floors, validateOuter);
        };
    return c;
  }
  void route() {
    guard();
    // This ordinary private route has no enrollment FINAL authority. Never
    // consume retained lineage merely because a normal loader was requested.
    NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:root error:nil];
    FMCRequire(names != nil);
    for (NSString *name in names)
      FMCRequire(![name hasPrefix:@"candidate-key-"] &&
                 ![name hasPrefix:@".foundation-candidate-enrollment-"]);
    FNCConfig c = composite();
    FNCRecover(c);
    NSData *active = FSKeychainRead(installation);
    FMCConfig ordinary = config(nil, nil, [decode(active)[@"formatVersion"] isEqual:@3]);
    FMCRecover(ordinary);
    ordinary.validateStable(FSKeychainRead(installation));
  }

public:
  BOOL legacyNetworkKeyRetired(NSDictionary *payload, NSString *identityKey) {
    return [assetFor(payload, nil, nil)[@"keys"] containsObject:identityKey];
  }
  FSP3Store(NSString *nativeRoot, NSData *existingInstallationKey)
      : root([nativeRoot copy]), installation(FSHash(existingInstallationKey)),
        key([existingInstallationKey copy]) {
  }
  NSDictionary *persistedPayload() {
    route();
    NSData *active = FSKeychainRead(installation);
    NSDictionary *p = decode(active);
    observedHash = FSHash(active);
    return FSP3Clone(p);
  }
  NSString *currentCipherHash() {
    FMCRequire(observedHash != nil);
    return observedHash;
  }
  void writeV3(NSDictionary *value) {
    // Reject malformed/over-budget new requests before route() can recover any
    // existing legitimate transaction. Encrypt this SAME encoded snapshot.
    NSData *plain = FSC3Encode(value, NSBundle.mainBundle.bundleIdentifier, installation);
    NSDictionary *target = FSC3Decode(plain, NSBundle.mainBundle.bundleIdentifier, installation);
    FMCRequire(observedHash != nil);
    NSString *expected = observedHash;
    route();
    NSData *currentRaw = FSKeychainRead(installation);
    NSDictionary *current = decode(currentRaw);
    FMCRequire([expected isEqual:FSHash(currentRaw)] && [current[@"formatVersion"] isEqual:@3]);
    FMCRequire([reference(target) isEqual:reference(current)]);
    metadataOnly(current, target);
    NSData *candidate = sealEncoded(plain);
    FMCConfig c = config(nil, nil, YES);
    NSDictionary *prior = FSCommitFloor(installation);
    FMCRequire(prior && [prior[@"version"] unsignedLongLongValue] < FSMax);
    FMCCommit(c, candidate, @[
      @{
        @"version" : @([prior[@"version"] unsignedLongLongValue] + 1),
        @"digest" : FSHash(candidate)
      },
      @{@"version" : target[@"fence"][@"revision"], @"digest" : FSHash(candidate)}
    ]);
    observedHash = FSHash(FSKeychainRead(installation));
  }
  // Existing-key no-write preparation. Never route/recover or publish here.
  // The returned FNC envelope is sealed ONCE and is the only publication bytes.
  NSData *prepareControlledMigrationExact(NSDictionary *targetWithoutRef) {
    NSData *encoded =
        FSC3Encode(targetWithoutRef, NSBundle.mainBundle.bundleIdentifier, installation);
    NSDictionary *templateValue =
        FSC3Decode(encoded, NSBundle.mainBundle.bundleIdentifier, installation);
    FMCRequire(observedHash != nil);
    guard();
    FNCConfig native{};
    native.session = FSCommitConfig(root, key, installation, NO);
    FMCRequire(!FMCRead(FMCJournalPath(native.session), FMCJournalLimit) &&
               !FNCRead(FNCPath(native, @"outer.prepare"), FNCOuterLimit) &&
               !FNCRead(FNCPath(native, @"negative.enc"), FNCAssetLimit));
    for (NSString *name in @[
           @"candidate-key-composite.enc", @"candidate-key-intent.enc", @"candidate-key-binding.enc"
         ]) {
      struct stat st;
      FMCRequire(lstat([root stringByAppendingPathComponent:name].fileSystemRepresentation, &st) !=
                     0 &&
                 errno == ENOENT);
    }
    NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:root error:nil];
    FMCRequire(names != nil);
    for (NSString *name in names)
      FMCRequire(![name hasPrefix:@".foundation-candidate-enrollment-"]);
    NSData *active = FSKeychainRead(installation);
    FMCRequire(active && [FSHash(active) isEqual:observedHash]);
    native.session.validateStable(active);
    NSDictionary *source = decode(active);
    FSP3SourceEligible(source);
    preserveSource(source, templateValue, NSNull.null);
    NSDictionary *plan = buildControlledMigrationPlan(templateValue, source, active);
    FNCConfig c = composite(plan);
    FNCCheck(c);
    FNCPlan(c, plan);
    c.validateSource(active, plan[@"source"], source[@"networkRetirements"]);
    c.validateTarget(FNCBase64(plan[@"sessionCandidateCipher"], FSLimit), plan[@"assetReference"]);
    c.validateFullSourceFloors(plan[@"source"][@"sourceFloors"], FNCInner(c, plan));
    NSData *raw = FNCEncode(c, plan);
    FMCRequire([FNCDecode(c, raw) isEqual:plan]);
    return [raw copy];
  }
  // Native-private providers for an exact already sealed prepare. No route,
  // recovery, source attach or mutation. The store must outlive these blocks.
  FMCConfig configForEnrollmentStableSuccessor() {
    guard();
    return config(nil, nil, YES);
  }
  FNCConfig configForExactPreparedOuter(NSData *input) {
    guard();
    NSData *raw = [input copy];
    FNCConfig bare{};
    bare.session = FSCommitConfig(root, key, installation, NO);
    NSDictionary *plan = FNCDecode(bare, raw);
    FNCConfig c = composite(plan);
    FNCCheck(c);
    return c;
  }
  FNCResult controlledMigration(NSDictionary *targetWithoutRef) {
    NSData *templateBytes =
        FSC3Encode(targetWithoutRef, NSBundle.mainBundle.bundleIdentifier, installation);
    NSDictionary *templateValue =
        FSC3Decode(templateBytes, NSBundle.mainBundle.bundleIdentifier, installation);
    FMCRequire(observedHash != nil);
    NSString *expected = observedHash;
    route();
    NSData *currentRaw = FSKeychainRead(installation);
    NSDictionary *source = decode(currentRaw);
    FMCRequire([expected isEqual:FSHash(currentRaw)]);
    FSP3SourceEligible(source);
    preserveSource(source, templateValue, NSNull.null);
    NSDictionary *plan = buildControlledMigrationPlan(templateValue, source, currentRaw);
    FNCConfig c = composite(plan);
    FNCResult result = FNCPrepareAndCommit(c, plan);
    observedHash = FSHash(FSKeychainRead(installation));
    return result;
  }
};
