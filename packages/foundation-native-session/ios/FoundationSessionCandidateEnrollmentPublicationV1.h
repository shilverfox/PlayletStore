#pragma once
#import "FoundationSessionCandidateRetainedCommitV1.h"

// Existing-installation, explicit native-private orchestration only. The caller
// holds Boot->Session OS locks before construction and throughout each method.
// No production Boot discovery/route is enabled and no React capability exists.
// P and C are prepared by the separately validated no-write/staging slice.
class FSCEP1Publication {
  NSString *root, *installation;
  NSData *key;
  FSCE1Sidecars files;
  FSP3Store store;
  FSCK1Provider provider;
  NSData *compositeBytes() {
    FNCConfig c{};
    c.session = FSCommitConfig(root, key, installation, NO);
    NSData *staged = files.stagedComposite(),
           *active = FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit);
    FMCRequire(!(staged && active));
    return staged ?: active;
  }
  NSDictionary *intentLatch() {
    NSData *raw = files.intentBytes();
    FMCRequire(raw);
    NSDictionary *p = files.intent(raw);
    return @{
      @"formatVersion" : @1,
      @"purpose" : @"session-candidate-key-latch-v1",
      @"appId" : NSBundle.mainBundle.bundleIdentifier,
      @"installation" : installation,
      @"enrollmentTransactionId" : p[@"enrollmentTransactionId"],
      @"planCipherHash" : FSHash(raw),
      @"bound" : NSNull.null,
      @"final" : NSNull.null
    };
  }
  void intentProof(NSDictionary *latch, BOOL formal = YES) {
    if (formal)
      files.formalIntentBytes();
    FMCRequire([latch isEqual:intentLatch()]);
    NSData *c = compositeBytes(), *pRaw = files.intentBytes();
    FMCRequire(c && pRaw);
    NSDictionary *p = files.intent(pRaw), *plan = files.validateInitialComposite(c);
    FMCRequire(
        [FSHash(c) isEqual:p[@"compositePrepareCipherHash"]] &&
        [plan[@"sessionTransactionId"] isEqual:p[@"sessionTransactionId"]] &&
        [plan[@"sessionCandidateHash"] isEqual:p[@"sessionCandidateCipherHash"]] &&
        [plan[@"source"][@"sourceSessionCipherHash"] isEqual:p[@"source"][@"sessionCipherHash"]] &&
        [plan[@"source"][@"sourceFloors"] isEqual:p[@"source"][@"fullFloors"]] &&
        files.requiredPeak(c) <= FNCDiskLimit);
  }
  NSDictionary *unsignedBinding() {
    NSData *pRaw = files.intentBytes();
    NSDictionary *p = files.intent(pRaw);
    NSMutableDictionary *r = [NSMutableDictionary new];
    for (NSString *k in @[
           @"formatVersion", @"algorithm", @"candidateCanonicalVersion", @"appId", @"installation",
           @"keyId", @"enrollmentTransactionId", @"challenge", @"compositePrepareCipherHash",
           @"sessionTransactionId", @"sessionCandidateCipherHash"
         ])
      r[k] = p[k];
    r[@"purpose"] = FSCE1BindingPurpose;
    r[@"planCipherHash"] = FSHash(pRaw);
    r[@"sourceSessionCipherHash"] = p[@"source"][@"sessionCipherHash"];
    return FSCK1CopyTarget(r, NO);
  }
  static NSData *selfHex(NSString *hex) {
    FMCRequire(FSCK1Hex(hex));
    NSMutableData *out = [NSMutableData dataWithLength:32];
    for (NSUInteger i = 0; i < 32; i++) {
      unsigned byte = 0;
      FMCRequire([[NSScanner scannerWithString:[hex substringWithRange:NSMakeRange(i * 2, 2)]]
          scanHexInt:&byte]);
      ((uint8_t *)out.mutableBytes)[i] = (uint8_t)byte;
    }
    return out;
  }
  static NSString *hexTag(NSData *tag) {
    FMCRequire(tag.length == 32);
    NSMutableString *s = [NSMutableString new];
    for (NSUInteger i = 0; i < 32; i++)
      [s appendFormat:@"%02x", ((const uint8_t *)tag.bytes)[i]];
    return s;
  }
  NSDictionary *firstEvidence(NSDictionary *latch, NSDictionary *target = nil) {
    intentProof(latch);
    NSDictionary *expected = unsignedBinding();
    if (target)
      FMCRequire([target isEqual:expected]);
    NSData *raw = files.bindingBytes();
    if (!raw)
      return @{@"kind" : @"NoBindingRecord"};
    NSDictionary *maps = files.publicationMappings(compositeBytes()), *r = maps[@"binding"];
    FMCRequire([FSCE1PossessionTarget(r) isEqual:expected]);
    return @{
      @"kind" : @"ExistingBindingRecord",
      @"bindingCipherHash" : FSHash(raw),
      @"possessionTarget" : FSCE1PossessionTarget(r),
      @"tag" : selfHex(r[@"possessionTag"])
    };
  }
  void bindingProof(NSDictionary *latch, NSDictionary *target, NSData *tag, NSData *c = nil) {
    files.formalIntentBytes();
    if (latch[@"bound"] != NSNull.null)
      files.formalBindingMappings();
    NSDictionary *maps = c ? files.publicationMappings(c) : files.stableBindingMappings(),
                 *r = maps[@"binding"];
    NSDictionary *base = intentLatch();
    for (NSString *k in @[
           @"formatVersion", @"purpose", @"appId", @"installation", @"enrollmentTransactionId",
           @"planCipherHash"
         ])
      FMCRequire([base[k] isEqual:latch[k]]);
    FMCRequire([latch[@"bound"][@"bindingCipherHash"] isEqual:FSHash(maps[@"bindingBytes"])] &&
               [target isEqual:FSCE1PossessionTarget(r)] &&
               [tag isEqual:selfHex(r[@"possessionTag"])]);
  }
  NSDictionary *expectedFinal(NSDictionary *maps) {
    NSDictionary *p = maps[@"intent"], *r = maps[@"binding"];
    id before = p[@"source"][@"fullFloors"][@"sessionProtected"];
    uint64_t version = before == NSNull.null ? 0 : FSCK1UInt(before[@"version"]);
    FMCRequire(version < 9007199254740991ULL);
    NSMutableDictionary *v = [intentLatch() mutableCopy];
    v[@"bound"] = @{@"bindingCipherHash" : FSHash(maps[@"bindingBytes"])};
    v[@"final"] = @{
      @"bindingCipherHash" : FSHash(maps[@"bindingBytes"]),
      @"sessionTransactionId" : r[@"sessionTransactionId"],
      @"sessionCandidateCipherHash" : r[@"sessionCandidateCipherHash"],
      @"targetCommitFloor" : @{
        @"formatVersion" : @1,
        @"version" : @(version + 1),
        @"digest" : r[@"sessionCandidateCipherHash"],
        @"transactionId" : r[@"sessionTransactionId"]
      }
    };
    return FSCK1DecodeLatch(FSCK1EncodeLatch(v, NSBundle.mainBundle.bundleIdentifier),
                            NSBundle.mainBundle.bundleIdentifier);
  }
  void stableSuccessor(NSDictionary *latch, NSDictionary *target, NSData *tag) {
    NSDictionary *maps = files.formalBindingMappings();
    bindingProof(latch, target, tag);
    FMCRequire([latch isEqual:expectedFinal(maps)]);
    FMCConfig c = store.configForEnrollmentStableSuccessor();
    NSData *active = c.readActive();
    c.validateStable(active);
    NSError *error = nil;
    NSData *plain = [FSSessionCrypto open:active key:key aad:FSAAD(installation) error:&error];
    FMCRequire(plain && error == nil);
    NSDictionary *payload = FSC3Decode(plain, NSBundle.mainBundle.bundleIdentifier, installation),
                 *ref = payload[@"networkHead"][@"references"][@"legacyNegative"],
                 *p = maps[@"intent"];
    FMCRequire((id)ref != NSNull.null &&
               [ref[@"sourceSessionCipherHash"] isEqual:p[@"source"][@"sessionCipherHash"]] &&
               [ref[@"sourceFloors"] isEqual:p[@"source"][@"fullFloors"]]);
    NSDictionary *actual = FSCommitFloor(installation),
                 *initial = latch[@"final"][@"targetCommitFloor"];
    FMCRequire(actual && [actual[@"version"] unsignedLongLongValue] >=
                             [initial[@"version"] unsignedLongLongValue]);
    if ([actual[@"version"] isEqual:initial[@"version"]])
      FMCRequire([actual isEqual:initial] &&
                 [FSHash(active) isEqual:latch[@"final"][@"sessionCandidateCipherHash"]]);
  }

public:
  FSCEP1Publication(NSString *nativeRoot, NSData *existingKey, FSCK1BuildContext trustedBuild)
      : root([nativeRoot copy]), installation(FSHash(existingKey)), key([existingKey copy]),
        files(nativeRoot, existingKey), store(nativeRoot, existingKey), provider(trustedBuild) {
    FMCRequire([trustedBuild.installation isEqual:installation]);
  }
  BOOL hasIntentReadOnly() {
    return files.intentBytes() != nil;
  }
  NSDictionary *retainedTemplateReadOnly() {
    NSData *raw = files.stagedComposite();
    if (!raw)
      return nil;
    files.validateInitialComposite(raw);
    NSMutableDictionary *value = FSP3Clone(files.authenticationCandidateForComposite(raw));
    value[@"networkHead"][@"references"][@"legacyNegative"] = NSNull.null;
    value[@"lifecycle"][@"migration"][@"legacyNetworkAsset"] = NSNull.null;
    FSC3Validate(value, NSBundle.mainBundle.bundleIdentifier, installation);
    return value;
  }
  void assertSourceAuthenticationReadOnly() {
    NSData *pRaw = files.intentBytes();
    if (!pRaw)
      return;
    NSDictionary *p = files.intent(pRaw);
    NSData *c = compositeBytes();
    if (c)
      FoundationSessionSource2ValidateCandidate(p[@"source"][@"authentication"],
                                                files.authenticationCandidateForComposite(c),
                                                p[@"source"][@"sessionCipherHash"]);
    else
      files.assertStableAuthentication(p);
  }
  NSDictionary *prepareFirst(NSDictionary *nativeTemplate,
                             FoundationSessionSource2Binding *authentication = nil) {
    // Invalid new data cannot trigger any recovery/key/latch side effects.
    FSC3Encode(nativeTemplate, NSBundle.mainBundle.bundleIdentifier, installation);
    NSDictionary *d = provider.discoverApp();
    NSData *existingP = files.intentBytes(), *existingR = files.bindingBytes();
    NSData *raw = files.stagedComposite();
    if (existingP) {
      assertSourceAuthenticationReadOnly();
      FMCRequire(raw);
      NSDictionary *v = intentLatch();
      intentProof(v, NO);
      FMCRequire(d[@"latch"] == NSNull.null || [d[@"latch"] isEqual:v]);
      files.recoverExactTemp(@"c", raw);
      files.recoverExactTemp(@"p", existingP);
      return v;
    }
    if (!authentication)
      FMCRequire([FoundationSessionSource2Mode(nativeTemplate) isEqual:@"anonymous"]);
    FMCRequire(!existingR && d[@"latch"] == NSNull.null && d[@"keyScope"] == NSNull.null);
    if (raw) {
      files.validateInitialComposite(raw);
      files.recoverExactTemp(@"c", raw);
    } else {
      store.persistedPayload();
      raw = store.prepareControlledMigrationExact(nativeTemplate);
      files.stageComposite(raw);
    }
    FNCConfig c = store.configForExactPreparedOuter(raw);
    NSDictionary *plan = FNCDecode(c, raw);
    NSDictionary *candidate = files.authenticationCandidateForComposite(raw);
    FoundationSessionSource2Binding *sourceAuthentication =
        authentication
            ?: FoundationSessionSource2AnonymousCandidate(
                   candidate, plan[@"source"][@"sourceSessionCipherHash"]);
    NSDictionary *marker =
        [sourceAuthentication markerForCandidate:candidate
                                      sourceHash:plan[@"source"][@"sourceSessionCipherHash"]];
    NSDictionary *p = @{
      @"formatVersion" : @1,
      @"purpose" : FSCE1IntentPurpose,
      @"algorithm" : @"HMAC-SHA256",
      @"candidateCanonicalVersion" : @1,
      @"appId" : NSBundle.mainBundle.bundleIdentifier,
      @"installation" : installation,
      @"keyId" : NSUUID.UUID.UUIDString.lowercaseString,
      @"enrollmentTransactionId" : NSUUID.UUID.UUIDString.lowercaseString,
      @"challenge" : FSHash(FSRandom(32)),
      @"source" : @{
        @"sessionSchema" : @2,
        @"sessionCipherHash" : plan[@"source"][@"sourceSessionCipherHash"],
        @"fullFloors" : plan[@"source"][@"sourceFloors"],
        @"authentication" : marker
      },
      @"compositePrepareCipherHash" : FSHash(raw),
      @"sessionTransactionId" : plan[@"sessionTransactionId"],
      @"sessionCandidateCipherHash" : plan[@"sessionCandidateHash"]
    };
    files.writeIntentExact(files.sealIntent(p));
    return intentLatch();
  }
  NSDictionary *bindFirst() {
    NSDictionary *intent = intentLatch();
    intentProof(intent, NO);
    NSData *pRaw = files.intentBytes();
    files.recoverExactTemp(@"p", pRaw);
    provider.recordIntent(intent, ^(NSDictionary *v) {
      intentProof(v);
    });
    provider.ensureFirstKey(intent, ^(NSDictionary *v) {
      return firstEvidence(v);
    });
    NSDictionary *target = unsignedBinding();
    NSData *tag = provider.firstPossession(target, intent, ^(NSDictionary *v, NSDictionary *t) {
      return firstEvidence(v, t);
    });
    NSData *rRaw = files.bindingBytes();
    if (rRaw) {
      FMCRequire([selfHex(files.binding(rRaw)[@"possessionTag"]) isEqual:tag]);
      files.recoverExactTemp(@"r", rRaw);
    } else {
      NSMutableDictionary *r = [target mutableCopy];
      r[@"possessionTag"] = hexTag(tag);
      rRaw = files.sealBinding(r);
      files.writeBindingExact(rRaw);
    }
    NSMutableDictionary *bound = [intent mutableCopy];
    bound[@"bound"] = @{@"bindingCipherHash" : FSHash(rRaw)};
    return provider.recordBound(bound, target, tag, ^(NSDictionary *v, NSDictionary *t, NSData *h) {
      intentProof(intent);
      bindingProof(v, t, h, compositeBytes());
    });
  }
  NSDictionary *resume(NSDictionary *initialNativeTemplate = nil,
                       FoundationSessionSource2Binding *authentication = nil) {
    assertSourceAuthenticationReadOnly();
    NSDictionary *d = provider.discoverApp();
    id latch = d[@"latch"];
    if (latch == NSNull.null) {
      FMCRequire(initialNativeTemplate != nil);
      prepareFirst(initialNativeTemplate, authentication);
      bindFirst();
    } else if (latch[@"bound"] == NSNull.null) {
      bindFirst();
    }
    // BOUND/FINAL must never run the source-before/unbound preparation again.
    return publishOrResume();
  }
  NSDictionary *publishOrResume() {
    NSDictionary *maps = files.formalBindingMappings(), *r = maps[@"binding"],
                 *final = expectedFinal(maps);
    NSDictionary *target = FSCE1PossessionTarget(r);
    NSData *tag = selfHex(r[@"possessionTag"]), *raw = compositeBytes();
    id currentLatch = provider.discoverApp()[@"latch"];
    if ([currentLatch isKindOfClass:NSDictionary.class] && currentLatch[@"final"] != NSNull.null)
      FMCRequire(files.stagedComposite() == nil);
    if (!raw) {
      // Permanent P/R and actual OS FINAL suffice after completed GC. Never
      // rebuild C or its intended tx, and never ordinary-recover a foreign WAL.
      FMCConfig c = store.configForEnrollmentStableSuccessor();
      NSString *journal = FMCJournalPath(c);
      FMCRequire(!FMCRead(journal, FMCJournalLimit));
      return provider.withBoundCompositePublication(
          final, target, tag,
          ^(NSDictionary *v, NSDictionary *t, NSData *h) {
            stableSuccessor(v, t, h);
          },
          ^{
            FMCRequire(NO);
          }, // No C: publishing is forbidden, not a no-op.
          ^(NSDictionary *, NSDictionary *, NSData *) {
            FMCRequire(NO);
          },
          ^(NSDictionary *v, NSDictionary *t, NSData *h) {
            stableSuccessor(v, t, h);
          },
          ^(NSDictionary *v) {
            FMCRequire([v isEqual:final]);
            FMCRequire(compositeBytes() == nil && !FMCRead(journal, FMCJournalLimit));
            FSCR1CleanupParents parents(root);
            parents.syncRoot();
            parents.syncEngine();
            FMCRequire(compositeBytes() == nil && !FMCRead(journal, FMCJournalLimit));
          });
    }
    __block FNCConfig c = store.configForExactPreparedOuter(raw);
    return provider.withBoundCompositePublication(
        final, target, tag,
        ^(NSDictionary *v, NSDictionary *t, NSData *h) {
          bindingProof(v, t, h, raw);
        },
        ^{
          files.promoteExactComposite(raw);
          FSCR1FinishCompositeRetaining(c, files, raw);
        },
        ^(NSDictionary *v, NSDictionary *t, NSData *h) {
          bindingProof(v, t, h, raw);
          FMCRequire(
              [v isEqual:FSCR1ExpectedFinal(c, FNCDecode(c, raw), files.publicationMappings(raw))]);
          FSCR1VerifyCompositeRetained(c, raw);
        },
        ^(NSDictionary *v, NSDictionary *t, NSData *h) {
          stableSuccessor(v, t, h);
        },
        ^(NSDictionary *v) {
          FSCR1CollectExactAfterFinal(c, files, raw, v);
        });
  }
};
