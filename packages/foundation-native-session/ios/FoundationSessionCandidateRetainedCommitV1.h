#pragma once
#import "FoundationSessionCandidateKeyEnrollmentV1.h"

// Native-private retaining mode. Ordinary FMCCommit/FMCRecover/CommitPrepared
// behavior, serialization and limits are unchanged. Caller holds Boot->Session
// and, during publication, the provider lock. No React or production import.
// The required validator reopens authenticated durable C/P/R, compares the
// complete inner plan/full source tuple and never acquires upstream locks.
static NSDictionary *FSCR1Plan(FMCConfig &c, NSDictionary *incoming, NSData **newEnvelope) {
  NSUInteger nodes = 0;
  FNCValidateNumbers(incoming, 0, &nodes);
  NSData *clear = FMCJSON(incoming, FMCJournalLimit);
  NSDictionary *snapshot = FMCParse(clear, FMCJournalLimit);
  NSString *tx = snapshot[@"transactionId"];
  FMCRequire(FNCUUID(tx));
  NSData *sealed = c.seal(clear, FMCAAD(c, tx));
  FMCRequire(sealed && sealed.length <= FMCJournalLimit);
  NSData *raw = FMCJSON(
      @{
        @"formatVersion" : @1,
        @"transactionId" : tx,
        @"cipher" : [sealed base64EncodedStringWithOptions:0]
      },
      FMCJournalLimit);
  NSDictionary *plan = FMCDecodePreparedShape(c, raw);
  id before = plan[@"floors"][0][@"before"];
  if (before != NSNull.null)
    FMCRequire([before[@"digest"] isEqual:plan[@"beforeCipherHash"]]);
  if (newEnvelope)
    *newEnvelope = raw;
  return plan;
}
static void FSCR1Config(FMCConfig &c, void (^authority)(NSDictionary *)) {
  FMCRequire(authority && c.readActive && c.readFloor && c.writeFloor && c.publish &&
             c.validateStable && c.validateCandidate && c.seal && c.open);
  FMCConfigCheck(c);
}
static void FSCR1Position(FMCConfig &c, NSDictionary *plan, BOOL *isAfter, BOOL *allBefore) {
  NSData *active = c.readActive();
  NSString *hash = active ? FMCHash(active) : nil;
  BOOL after = [hash isEqual:plan[@"candidateHash"]], all = YES, before = YES, seenBefore = NO;
  FMCRequire(after || FMCSame(hash, plan[@"beforeCipherHash"]));
  for (NSDictionary *row in plan[@"floors"]) {
    NSDictionary *floor = c.readFloor(row[@"name"]);
    id actual = floor ? FMCBinding(floor) : NSNull.null;
    BOOL a = FMCSame(actual, row[@"after"]), b = FMCSame(actual, row[@"before"]);
    FMCRequire(a || b);
    if (a && !b) {
      FMCRequire(!seenBefore);
      if ([row[@"name"] isEqual:c.floorNames[0]])
        FMCRequire([floor[@"transactionId"] isEqual:plan[@"transactionId"]]);
    }
    if (!a) {
      seenBefore = YES;
      all = NO;
    }
    if (!b)
      before = NO;
  }
  FMCRequire(!after || all);
  if (isAfter)
    *isAfter = after;
  if (allBefore)
    *allBefore = before;
}
static void FSCR1VerifyRetained(FMCConfig &c, NSDictionary *expected,
                                void (^authority)(NSDictionary *)) {
  FSCR1Config(c, authority);
  NSDictionary *plan = FSCR1Plan(c, expected, nullptr);
  NSData *raw = FMCRead(FMCJournalPath(c), FMCJournalLimit);
  FMCRequire(raw && [FMCDecodePreparedShape(c, raw) isEqual:plan]);
  // Foreign inner never reaches the native outer/payload authority callback.
  authority(plan);
  NSData *candidate = FNCBase64(plan[@"candidateCipher"], c.cipherLimit);
  c.validateCandidate(candidate, plan[@"floors"]);
  BOOL after = NO;
  FSCR1Position(c, plan, &after, nullptr);
  FMCRequire(after);
  FMCRequire([c.readActive() isEqual:candidate]);
  c.validateStable(candidate);
  for (NSDictionary *row in plan[@"floors"]) {
    NSDictionary *actual = c.readFloor(row[@"name"]);
    FMCRequire(actual && FMCSame(FMCBinding(actual), row[@"after"]));
    if ([row[@"name"] isEqual:c.floorNames[0]])
      FMCRequire([actual[@"transactionId"] isEqual:plan[@"transactionId"]]);
  }
  FMCRequire([FMCRead(FMCJournalPath(c), FMCJournalLimit) isEqual:raw]);
}
static FMCPreparedCommitResult FSCR1CommitPreparedRetaining(FMCConfig &c, NSDictionary *expected,
                                                            void (^authority)(NSDictionary *)) {
  FSCR1Config(c, authority);
  NSData *newRaw = nil;
  NSDictionary *plan = FSCR1Plan(c, expected, &newRaw);
  NSData *oldRaw = FMCRead(FMCJournalPath(c), FMCJournalLimit);
  if (oldRaw)
    FMCRequire([FMCDecodePreparedShape(c, oldRaw) isEqual:plan]);
  authority(plan);
  NSData *candidate = FNCBase64(plan[@"candidateCipher"], c.cipherLimit);
  c.validateCandidate(candidate, plan[@"floors"]);
  BOOL after = NO, before = NO;
  FSCR1Position(c, plan, &after, &before);
  // An intended C tx plus after-floor is not an observation of a retained
  // ordinary commit. Never fabricate this missing completion lineage.
  FMCRequire(oldRaw || !after);
  if (!oldRaw) {
    if (before)
      c.validateStable(c.readActive());
    FMCAtomic(FMCJournalPath(c), newRaw, FMCJournalLimit, ^(NSString *phase) {
      FMCCut(c, [@"journal:" stringByAppendingString:phase]);
    });
    FMCCut(c, @"prepared");
    FMCRequire([FMCRead(FMCJournalPath(c), FMCJournalLimit) isEqual:newRaw]);
  }
  // Exactly the established prefix state machine, stopping before journal GC.
  // Every mutation uses the real supplied native floor/Keychain providers.
  for (NSDictionary *row in plan[@"floors"]) {
    NSDictionary *actual = c.readFloor(row[@"name"]);
    if (!FMCSame(actual ? FMCBinding(actual) : NSNull.null, row[@"after"])) {
      c.writeFloor(row[@"name"], row[@"after"], plan[@"transactionId"], candidate);
      FMCCut(c, [@"floor:" stringByAppendingString:row[@"name"]]);
    }
  }
  for (NSDictionary *row in plan[@"floors"]) {
    NSDictionary *actual = c.readFloor(row[@"name"]);
    FMCRequire(actual && FMCSame(FMCBinding(actual), row[@"after"]));
    if ([row[@"name"] isEqual:c.floorNames[0]])
      FMCRequire([actual[@"transactionId"] isEqual:plan[@"transactionId"]]);
  }
  if (!after) {
    c.publish(candidate);
    FMCCut(c, @"published");
  }
  if (c.finalize)
    c.finalize(candidate);
  FMCCut(c, @"finalized");
  FSCR1VerifyRetained(c, plan, authority);
  FMCCut(c, @"verified");
  return oldRaw ? FMCPreparedCommitResult::RECOVERED : FMCPreparedCommitResult::COMMITTED;
}

static void FSCR1OuterAuthority(FNCConfig &c, NSData *outer, NSDictionary *expected) {
  NSData *actual = FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit);
  FMCRequire(actual && [actual isEqual:outer]);
  NSDictionary *plan = FNCDecode(c, actual);
  FMCRequire([FNCInner(c, plan) isEqual:expected]);
  FNCMatchExistingInner(c, plan);
  FNCPosition(c, plan);
  FNCAsset(c, FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit), plan[@"assetReference"]);
  FMCRequire([FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit)
      isEqual:FNCBase64(plan[@"assetCandidateCipher"], FNCAssetLimit)]);
  c.validateFullSourceFloors(plan[@"source"][@"sourceFloors"], expected);
}
static void FSCR1VerifyCompositeRetained(FNCConfig &c, NSData *input) {
  NSData *outer = [input copy];
  FNCCheck(c);
  NSDictionary *plan = FNCDecode(c, outer);
  NSDictionary *inner = FNCInner(c, plan);
  FSCR1VerifyRetained(c.session, inner, ^(NSDictionary *expected) {
    FSCR1OuterAuthority(c, outer, expected);
  });
  FMCRequire([c.session.readActive()
                 isEqual:FNCBase64(plan[@"sessionCandidateCipher"], c.session.cipherLimit)] &&
             [c.referenceFromCipher(c.session.readActive()) isEqual:plan[@"assetReference"]]);
  c.validateTarget(c.session.readActive(), plan[@"assetReference"]);
}
// Low-level native commit primitive only. This does NOT establish OS BOUND or
// FINAL. The future provider-locked orchestrator owns that authority; no normal
// Boot/Session reader or React export invokes this entry point.
static FMCPreparedCommitResult FSCR1FinishCompositeRetaining(FNCConfig &c, FSCE1Sidecars &files,
                                                             NSData *input) {
  NSData *outer = [input copy];
  FNCCheck(c);
  NSDictionary *plan = FNCDecode(c, outer);
  FMCRequire([FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit) isEqual:outer]);
  FNCMatchExistingInner(c, plan);
  FNCPosition(c, plan);
  NSData *active = c.session.readActive(),
         *candidate = FNCBase64(plan[@"sessionCandidateCipher"], c.session.cipherLimit);
  BOOL before = [FMCHash(active) isEqual:plan[@"source"][@"sourceSessionCipherHash"]];
  // Reject a lost commit-lineage before writing/reconstructing any asset.
  FMCRequire(before || FMCRead(FMCJournalPath(c.session), FMCJournalLimit) != nil);
  NSDictionary *asset =
      FNCAsset(c, FNCBase64(plan[@"assetCandidateCipher"], FNCAssetLimit), plan[@"assetReference"]);
  if (before)
    c.validateSource(active, plan[@"source"], asset[@"keys"]);
  c.validateTarget(candidate, plan[@"assetReference"]);
  c.session.validateCandidate(candidate, plan[@"sessionFloors"]);
  c.validateFullSourceFloors(plan[@"source"][@"sourceFloors"], FNCInner(c, plan));
  FMCRequire(files.requiredPeak(outer) <= FNCDiskLimit);
  NSData *expectedAsset = FNCBase64(plan[@"assetCandidateCipher"], FNCAssetLimit),
         *existingAsset = FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit);
  if (existingAsset)
    FMCRequire([existingAsset isEqual:expectedAsset]);
  else {
    FMCRequire(before);
    FNCWrite(c, @"negative.enc", expectedAsset);
    FNCCut(c, @"asset-published");
  }
  FNCAsset(c, FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit), plan[@"assetReference"]);
  FNCCut(c, @"asset-verified");
  FMCPreparedCommitResult result =
      FSCR1CommitPreparedRetaining(c.session, FNCInner(c, plan), ^(NSDictionary *expected) {
        FSCR1OuterAuthority(c, outer, expected);
      });
  FNCCut(c, @"session-committed");
  FSCR1VerifyCompositeRetained(c, outer);
  FNCCut(c, @"target-verified");
  return result;
}

static NSDictionary *FSCR1ExpectedFinal(FNCConfig &c, NSDictionary *plan, NSDictionary *maps) {
  NSDictionary *p = maps[@"intent"], *r = maps[@"binding"];
  id old = plan[@"source"][@"sourceFloors"][@"sessionProtected"];
  uint64_t prior = old == NSNull.null ? 0 : FSCK1UInt(old[@"version"]);
  FMCRequire(prior < 9007199254740991ULL);
  NSDictionary *protectedAfter = @{
    @"formatVersion" : @1,
    @"version" : @(prior + 1),
    @"digest" : r[@"sessionCandidateCipherHash"],
    @"transactionId" : r[@"sessionTransactionId"]
  };
  return @{
    @"formatVersion" : @1,
    @"purpose" : @"session-candidate-key-latch-v1",
    @"appId" : c.session.appId,
    @"installation" : c.session.installation,
    @"enrollmentTransactionId" : p[@"enrollmentTransactionId"],
    @"planCipherHash" : FSHash(maps[@"intentBytes"]),
    @"bound" : @{@"bindingCipherHash" : FSHash(maps[@"bindingBytes"])},
    @"final" : @{
      @"bindingCipherHash" : FSHash(maps[@"bindingBytes"]),
      @"sessionTransactionId" : r[@"sessionTransactionId"],
      @"sessionCandidateCipherHash" : r[@"sessionCandidateCipherHash"],
      @"targetCommitFloor" : protectedAfter
    }
  };
}
// Called ONLY by withBoundCompositePublication's collection action, while its
// exact FINAL has just been reread under the same provider OS lock. The latch
// is not a JS proof or a stand-alone authorization token.
// Exact cleanup's parent durability is independently repeatable even when a
// previous unlink completed but fsync failed/its reply was unknown.
class FSCR1CleanupParents {
  NSString *root, *engine;
  struct stat rootIdentity, engineIdentity;
  void check() {
    FMCCheckDirectory(root, NO);
    FMCCheckDirectory(engine, NO);
    struct stat a, b;
    FMCRequire(lstat(root.fileSystemRepresentation, &a) == 0 &&
               lstat(engine.fileSystemRepresentation, &b) == 0 && S_ISDIR(a.st_mode) &&
               S_ISDIR(b.st_mode) && a.st_dev == rootIdentity.st_dev &&
               a.st_ino == rootIdentity.st_ino && a.st_uid == rootIdentity.st_uid &&
               (a.st_mode & 0777) == 0700 && b.st_dev == engineIdentity.st_dev &&
               b.st_ino == engineIdentity.st_ino && b.st_uid == engineIdentity.st_uid &&
               (b.st_mode & 0777) == 0700);
  }
  void sync(NSString *directory, struct stat expected, NSString *phase) {
    check();
    int fd = open(directory.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    FMCRequire(fd >= 0);
    int result = -1;
    @try {
      struct stat actual;
      FMCRequire(fstat(fd, &actual) == 0 && S_ISDIR(actual.st_mode) &&
                 actual.st_dev == expected.st_dev && actual.st_ino == expected.st_ino &&
                 actual.st_uid == expected.st_uid && (actual.st_mode & 0777) == 0700);
#ifdef FOUNDATION_CANDIDATE_ENROLLMENT_CLEANUP_TEST_FSYNC
      result = FOUNDATION_CANDIDATE_ENROLLMENT_CLEANUP_TEST_FSYNC(phase, fd);
#else
      result = fsync(fd);
#endif
    } @finally {
      FMCRequire(close(fd) == 0);
    }
    FMCRequire(result == 0);
#ifdef FOUNDATION_SESSION_PERSISTENCE_V3_TEST_CUT
    FOUNDATION_SESSION_PERSISTENCE_V3_TEST_CUT([phase stringByAppendingString:@":synced"]);
#endif
    check();
  }

public:
  explicit FSCR1CleanupParents(NSString *existingRoot)
      : root([existingRoot copy]),
        engine([existingRoot stringByAppendingPathComponent:@"network-legacy-v3"]) {
    FMCCheckDirectory(root, NO);
    FMCCheckDirectory(engine, NO);
    FMCRequire(lstat(root.fileSystemRepresentation, &rootIdentity) == 0 &&
               lstat(engine.fileSystemRepresentation, &engineIdentity) == 0 &&
               S_ISDIR(rootIdentity.st_mode) && S_ISDIR(engineIdentity.st_mode) &&
               rootIdentity.st_dev == engineIdentity.st_dev && rootIdentity.st_uid == geteuid() &&
               engineIdentity.st_uid == geteuid() && (rootIdentity.st_mode & 0777) == 0700 &&
               (engineIdentity.st_mode & 0777) == 0700);
  }
  void syncRoot() {
    sync(root, rootIdentity, @"enrollment-cleanup-root");
  }
  void syncEngine() {
    sync(engine, engineIdentity, @"enrollment-cleanup-engine");
  }
  void unlinkExact(NSString *file, NSData *expected) {
    check();
    NSData *actual = FNCRead(file, FNCOuterLimit);
    FMCRequire(actual && [actual isEqual:expected]);
    FMCRequire(unlink(file.fileSystemRepresentation) == 0);
    check();
  }
};
static void FSCR1CollectExactAfterFinal(FNCConfig &c, FSCE1Sidecars &files, NSData *input,
                                        NSDictionary *providerLockedFinal) {
  NSData *raw = [input copy];
  FNCCheck(c);
  NSDictionary *plan = FNCDecode(c, raw), *maps = files.publicationMappings(raw);
  NSDictionary *latch =
      FSCK1DecodeLatch(FSCK1EncodeLatch(providerLockedFinal, c.session.appId), c.session.appId);
  FMCRequire([latch isEqual:FSCR1ExpectedFinal(c, plan, maps)]);
  NSData *outer = FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit),
         *inner = FMCRead(FMCJournalPath(c.session), FMCJournalLimit);
  FSCR1CleanupParents parents(c.session.root);
  if (!outer) {
    // Completed GC may be retried after a legitimate metadata successor. Its
    // real stable loader, not the historical initial floor tuple, is authority.
    FMCRequire(!inner);
    NSData *active = c.session.readActive();
    c.session.validateStable(active);
    FMCRequire([c.referenceFromCipher(active) isEqual:plan[@"assetReference"]]);
    FNCAsset(c, FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit), plan[@"assetReference"]);
    parents.syncRoot();
    parents.syncEngine();
    return;
  }
  FMCRequire([outer isEqual:raw] && [FNCDecode(c, outer) isEqual:plan]);
  if (inner)
    FSCR1VerifyCompositeRetained(c, raw);
  else {
    // Only the FINAL-protected partial GC branch may lack an inner WAL.
    FNCPosition(c, plan);
    FMCRequire([c.session.readActive()
        isEqual:FNCBase64(plan[@"sessionCandidateCipher"], c.session.cipherLimit)]);
    c.session.validateStable(c.session.readActive());
    c.validateFullSourceFloors(plan[@"source"][@"sourceFloors"], FNCInner(c, plan));
    FMCRequire([c.referenceFromCipher(c.session.readActive()) isEqual:plan[@"assetReference"]]);
    FNCAsset(c, FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit), plan[@"assetReference"]);
  }
  if (inner) {
    FMCRequire([FMCDecodePreparedShape(c.session, inner) isEqual:FNCInner(c, plan)]);
    parents.unlinkExact(FMCJournalPath(c.session), inner);
    FNCCut(c, @"enrollment-inner-unlinked");
  }
  parents.syncRoot();
  FNCCut(c, @"enrollment-inner-gc");
  FMCRequire([FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit) isEqual:raw]);
  parents.unlinkExact(FNCPath(c, @"outer.prepare"), raw);
  FNCCut(c, @"enrollment-outer-unlinked");
  parents.syncEngine();
  FNCCut(c, @"enrollment-outer-gc");
}
