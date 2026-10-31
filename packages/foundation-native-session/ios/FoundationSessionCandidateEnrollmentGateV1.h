#pragma once
#import "FoundationCandidateEnrollmentGate.h"
#import "FoundationSessionCandidateEnrollmentPublicationV1.h"
#import "FoundationSessionAttachV3.h"

// Include after the original Session FS helpers. No independent store, bridge,
// automatic first enrollment, schema3 public reducer or capability is installed.
static void FCG1Require(BOOL ok) {
  if (!ok)
    @throw [NSException exceptionWithName:@"FoundationCandidateEnrollmentGate"
                                   reason:@"E_KEY_ENROLLMENT_BLOCKED"
                                 userInfo:nil];
}
static FSCK1BuildContext FCG1Build() {
#ifdef FOUNDATION_CANDIDATE_GATE_TEST_CONFIGURATION
  NSDictionary *info = FOUNDATION_CANDIDATE_GATE_TEST_CONFIGURATION();
#else
  NSDictionary *info = FoundationSessionRequiredHostConfiguration().candidateBuildConfiguration;
#endif
  FSCK1BuildContext c;
  c.appId = NSBundle.mainBundle.bundleIdentifier;
  id enabled = info[@"FoundationCandidateKeyProviderEnabled"],
     group = info[@"FoundationCandidateKeyAccessGroup"],
     prefix = info[@"FoundationCandidateKeyAppIdentifierPrefix"],
     policy = info[@"FoundationCandidateKeySigningPolicyHash"];
  if (!enabled && !group && !prefix && !policy)
    return c;
  FCG1Require(enabled && CFGetTypeID((__bridge CFTypeRef)enabled) == CFBooleanGetTypeID());
  if (![enabled boolValue]) {
    FCG1Require(!group && !prefix && !policy);
    return c;
  }
  FCG1Require(FSCK1Id(group) && FSCK1Id(prefix) && FSCK1Hex(policy));
  c.configurationEnabled = YES;
  c.accessGroup = [group copy];
  c.appIdentifierPrefix = [prefix copy];
  c.signingPolicyHash = [policy copy];
  // Trusted signed build input, not runtime SecTask entitlement attestation.
  FSCK1Provider validate(c);
  return c;
}
BOOL FoundationCandidateEnrollmentGateEnabled(void) {
  return FCG1Build().configurationEnabled;
}
static NSString *FCG1Root() {
  NSString *base =
      NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
          .firstObject;
  FCG1Require(base.isAbsolutePath);
  char *resolved = realpath(base.fileSystemRepresentation, NULL);
  FCG1Require(resolved != NULL);
  NSString *canonical =
      [NSFileManager.defaultManager stringWithFileSystemRepresentation:resolved
                                                                length:strlen(resolved)];
  free(resolved);
  FCG1Require(canonical != nil);
  NSString *root = [canonical stringByAppendingPathComponent:@"foundation-session-v2"];
  FMCCheckDirectory(root, YES);
  return root;
}
static BOOL FCG1RootExists(NSString *root) {
  struct stat s;
  if (lstat(root.fileSystemRepresentation, &s) != 0) {
    FCG1Require(errno == ENOENT);
    return NO;
  }
  FCG1Require(S_ISDIR(s.st_mode) && s.st_uid == geteuid() && (s.st_mode & 0777) == 0700);
  return YES;
}
static NSData *FCG1Tag(NSString *hex) {
  FCG1Require(FSCK1Hex(hex));
  NSMutableData *tag = [NSMutableData dataWithLength:32];
  for (NSUInteger i = 0; i < 32; i++) {
    unsigned n = 0;
    FCG1Require([[NSScanner scannerWithString:[hex substringWithRange:NSMakeRange(2 * i, 2)]]
        scanHexInt:&n]);
    ((uint8_t *)tag.mutableBytes)[i] = (uint8_t)n;
  }
  return tag;
}
static BOOL FCG1Artifacts(NSString *root) {
  NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:root error:nil];
  FCG1Require(names != nil);
  for (NSString *name in names)
    if ([name hasPrefix:@"candidate-key-"] ||
        [name hasPrefix:@".foundation-candidate-enrollment-"] ||
        [name hasPrefix:@"session-attach-prepare"] || [name hasPrefix:FSAV3TempPrefix] ||
        [name hasPrefix:@"session-business-prepare"] || [name hasPrefix:FSAV3ActualTemp(YES)] ||
        [name isEqual:@"network-legacy-v3"])
      return YES;
  return NO;
}
static NSDictionary *FCG1Plain(NSData *cipher, NSData *key) {
  FCG1Require(cipher && key.length == 32);
  NSError *error = nil;
  NSData *plain = [FSSessionCrypto open:cipher key:key aad:FSAAD(FSHash(key)) error:&error];
  FCG1Require(plain && error == nil);
  NSString *s = [[NSString alloc] initWithData:plain encoding:NSUTF8StringEncoding];
  FCG1Require(s && [[s dataUsingEncoding:NSUTF8StringEncoding] isEqual:plain]);
  NSDictionary *p = FSC3Obj(FSC3Parser(s).parse());
  if ([p[@"formatVersion"] isEqual:@3])
    return FSC3Decode(plain, NSBundle.mainBundle.bundleIdentifier, FSHash(key));
  FCG1Require([p[@"formatVersion"] isEqual:@2]);
  FSCheckState(p);
  return p;
}
static NSDictionary *FCG1Final(NSDictionary *maps) {
  NSDictionary *p = maps[@"intent"], *r = maps[@"binding"];
  id before = p[@"source"][@"fullFloors"][@"sessionProtected"];
  uint64_t version = before == NSNull.null ? 0 : FSCK1UInt(before[@"version"]);
  FCG1Require(version < 9007199254740991ULL);
  return @{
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
}
static void FCG1StableFinal(NSString *root, NSData *key, NSDictionary *latch, NSDictionary *maps) {
  FSCE1Sidecars permanent(root, key);
  FCG1Require([permanent.formalBindingMappings() isEqual:maps]);
  FCG1Require([latch[@"final"] isEqual:FCG1Final(maps)]);
  FSP3Store store(root, key);
  FMCConfig c = store.configForEnrollmentStableSuccessor();
  NSData *active = c.readActive();
  c.validateStable(active);
  NSDictionary *payload = FCG1Plain(active, key),
               *ref = payload[@"networkHead"][@"references"][@"legacyNegative"],
               *p = maps[@"intent"];
  FCG1Require((id)ref != NSNull.null &&
              [ref[@"sourceSessionCipherHash"] isEqual:p[@"source"][@"sessionCipherHash"]] &&
              [ref[@"sourceFloors"] isEqual:p[@"source"][@"fullFloors"]]);
  NSDictionary *actual = FSCommitFloor(FSHash(key)),
               *initial = latch[@"final"][@"targetCommitFloor"];
  FCG1Require(actual && [actual[@"version"] unsignedLongLongValue] >=
                            [initial[@"version"] unsignedLongLongValue]);
  if ([actual[@"version"] isEqual:initial[@"version"]])
    FCG1Require([actual isEqual:initial] &&
                [FSHash(active) isEqual:latch[@"final"][@"sessionCandidateCipherHash"]]);
}
struct FCG1Observation {
  BOOL enabled = NO, enrollment = NO, ordinaryAttach = NO;
  NSString *root = nil;
  NSData *key = nil;
  NSDictionary *discovery = nil;
};
static FCG1Observation FCG1Observe() {
  FCG1Observation out;
  FSCK1BuildContext context = FCG1Build();
  if (!context.configurationEnabled)
    return out;
  out.enabled = YES;
  // Provider lock is released before ANY Session filesystem access. No Boot
  // calls or Session acquisition occurs inside provider callbacks.
  FSCK1Provider appProvider(context);
  out.discovery = appProvider.discoverApp();
  out.root = FCG1Root();
  id latch = out.discovery[@"latch"], scope = out.discovery[@"keyScope"];
  FCG1Require(latch != NSNull.null || scope == NSNull.null);
  if (!FCG1RootExists(out.root)) {
    FCG1Require(latch == NSNull.null && scope == NSNull.null);
    return out;
  }
  BOOL artifacts = FCG1Artifacts(out.root);
  out.enrollment = artifacts || latch != NSNull.null || scope != NSNull.null;
  NSData *key = FNCRead([out.root stringByAppendingPathComponent:@"installation.secret"], 32);
  if (!out.enrollment) {
    if (key) {
      FCG1Require(key.length == 32);
      NSData *cipher = FSKeychainRead(FSHash(key));
      if (cipher)
        FCG1Require([FCG1Plain(cipher, key)[@"formatVersion"] isEqual:@2]);
    }
    return out;
  }
  FCG1Require(key.length == 32 &&
              [FNCRead([out.root stringByAppendingPathComponent:@"bootstrap.marker"], 64)
                  isEqual:[@"foundation-session-v2" dataUsingEncoding:NSUTF8StringEncoding]]);
  out.key = [key copy];
  context.installation = FSHash(key);
  FSCE1Sidecars files(out.root, key);
  FSP3Store store(out.root, key);
  FNCConfig bare{};
  bare.session = FSCommitConfig(out.root, key, context.installation, NO);
  NSData *staged = files.stagedComposite(),
         *outer = FNCRead(FNCPath(bare, @"outer.prepare"), FNCOuterLimit);
  FCG1Require(!(staged && outer));
  NSData *raw = staged ?: outer, *pRaw = files.intentBytes(), *rRaw = files.bindingBytes();
  if (latch != NSNull.null) {
    pRaw = files.formalIntentBytes();
    FCG1Require([latch[@"installation"] isEqual:context.installation] && pRaw);
    NSDictionary *p = files.intent(pRaw);
    FCG1Require([latch[@"appId"] isEqual:context.appId] &&
                [latch[@"enrollmentTransactionId"] isEqual:p[@"enrollmentTransactionId"]] &&
                [latch[@"planCipherHash"] isEqual:FSHash(pRaw)]);
  }
  BOOL attachArtifact = NO;
  for (NSString *name in [NSFileManager.defaultManager contentsOfDirectoryAtPath:out.root
                                                                           error:nil])
    if ([name hasPrefix:@"session-attach-prepare"] || [name hasPrefix:FSAV3TempPrefix] ||
        [name hasPrefix:@"session-business-prepare"] || [name hasPrefix:FSAV3ActualTemp(YES)])
      attachArtifact = YES;
  if (attachArtifact || (latch != NSNull.null && latch[@"final"] != NSNull.null && !raw)) {
    FCG1Require(latch != NSNull.null && latch[@"final"] != NSNull.null && !raw);
    FSAV3Store ordinary(out.root, key, context, FSAV3HasWitness(out.root, YES));
    out.ordinaryAttach = ordinary.inspectReadOnly();
    return out;
  }
  if (latch == NSNull.null || latch[@"bound"] == NSNull.null) {
    FCG1Require(raw && staged && !outer);
    NSDictionary *plan = files.validateInitialComposite(raw);
    FCG1Require(files.requiredPeak(raw) <= FNCDiskLimit);
    if (pRaw) {
      NSDictionary *p = files.intent(pRaw);
      FCG1Require([FSHash(raw) isEqual:p[@"compositePrepareCipherHash"]] &&
                  [plan[@"sessionTransactionId"] isEqual:p[@"sessionTransactionId"]] &&
                  [plan[@"sessionCandidateHash"] isEqual:p[@"sessionCandidateCipherHash"]] &&
                  [plan[@"source"][@"sourceSessionCipherHash"]
                      isEqual:p[@"source"][@"sessionCipherHash"]] &&
                  [plan[@"source"][@"sourceFloors"] isEqual:p[@"source"][@"fullFloors"]]);
    }
    if (rRaw) {
      FCG1Require(latch != NSNull.null && scope != NSNull.null);
      NSDictionary *maps = files.publicationMappings(raw), *r = maps[@"binding"];
      FSCK1Provider scoped(context);
      NSDictionary *target = FSCE1PossessionTarget(r);
      NSData *tag = FCG1Tag(r[@"possessionTag"]);
      scoped.firstPossession(target, latch, ^(NSDictionary *v, NSDictionary *t) {
        FCG1Require([v isEqual:latch] && [t isEqual:target]);
        return @{
          @"kind" : @"ExistingBindingRecord",
          @"bindingCipherHash" : FSHash(maps[@"bindingBytes"]),
          @"possessionTarget" : target,
          @"tag" : tag
        };
      });
    }
    return out;
  }
  FCG1Require(scope != NSNull.null && pRaw && rRaw);
  NSDictionary *maps = files.formalBindingMappings(), *r = maps[@"binding"];
  if (raw)
    FCG1Require([files.publicationMappings(raw) isEqual:maps]);
  if (latch[@"final"] != NSNull.null)
    FCG1Require(!staged);
  else
    FCG1Require(raw != nil);
  if (raw) {
    FNCConfig c = store.configForExactPreparedOuter(raw);
    NSDictionary *plan = FNCDecode(c, raw);
    FNCMatchExistingInner(c, plan);
    FNCPosition(c, plan);
    c.validateFullSourceFloors(plan[@"source"][@"sourceFloors"], FNCInner(c, plan));
    NSData *active = c.session.readActive();
    NSDictionary *asset = FNCAsset(c, FNCBase64(plan[@"assetCandidateCipher"], FNCAssetLimit),
                                   plan[@"assetReference"]);
    if ([FSHash(active) isEqual:plan[@"source"][@"sourceSessionCipherHash"]])
      c.validateSource(active, plan[@"source"], asset[@"keys"]);
    else if (latch[@"final"] == NSNull.null)
      FCG1Require(FMCRead(FMCJournalPath(c.session), FMCJournalLimit) != nil);
    c.validateTarget(FNCBase64(plan[@"sessionCandidateCipher"], FSLimit), plan[@"assetReference"]);
  } else
    FCG1Require(latch[@"final"] != NSNull.null);
  FSCK1Provider scoped(context);
  NSDictionary *target = FSCE1PossessionTarget(r);
  NSData *tag = FCG1Tag(r[@"possessionTag"]);
  scoped.verifyBoundPossession(target, tag, latch, ^(NSDictionary *v, NSDictionary *t, NSData *h) {
    FCG1Require([v isEqual:latch] && [t isEqual:target] && [h isEqual:tag] &&
                [v[@"bound"][@"bindingCipherHash"] isEqual:FSHash(maps[@"bindingBytes"])]);
    if (v[@"final"] != NSNull.null)
      FCG1StableFinal(out.root, key, v, maps);
  });
  return out;
}
void FoundationCandidateEnrollmentPreBootCheck(void) {
  (void)FCG1Observe();
}
void FoundationCandidateEnrollmentBeforeLegacySessionLoad(NSString *existingRoot) {
  FCG1Observation o = FCG1Observe();
  if (!o.enabled)
    return;
  FCG1Require([o.root isEqual:existingRoot] && !o.enrollment);
}
FoundationCandidateEnrollmentLoadRoute
FoundationCandidateEnrollmentRecoverBeforeAttach(NSString *existingRoot) {
  FCG1Observation o = FCG1Observe();
  if (!o.enabled)
    return FoundationCandidateEnrollmentLegacyV2;
  FCG1Require([o.root isEqual:existingRoot]);
  if (!o.enrollment)
    return FoundationCandidateEnrollmentLegacyV2;
  FCG1Require(o.key.length == 32);
  FSCK1BuildContext context = FCG1Build();
  context.installation = FSHash(o.key);
  FSCEP1Publication recovery(o.root, o.key, context);
  NSDictionary *initial = nil;
  if (o.discovery[@"latch"] == NSNull.null) {
    NSDictionary *source = FCG1Plain(FSKeychainRead(context.installation), o.key);
    FCG1Require([source[@"formatVersion"] isEqual:@2]);
    initial = FSP3PartialMigrationTarget(source, @"candidate-enrollment-native-recovery");
  }
  if (o.ordinaryAttach) {
    FSAV3Store ordinary(o.root, o.key, context, FSAV3HasWitness(o.root, YES));
    ordinary.recover();
    return FoundationCandidateEnrollmentSchema3BusinessUnavailable;
  }
  recovery.resume(initial);
  return FoundationCandidateEnrollmentSchema3BusinessUnavailable;
}

// Instance-only schema3 persistence. Never resolves business attach and never
// fills the v2 owner ivars. Scope errors are checked before any recovery write.
static BOOL FCG1AttachNativeInstance(NSString *existingRoot, NSString *nativeBoot,
                                     NSString *environment, FSAV3NativeAttempt &attempt) {
  attempt.checkScope(nativeBoot, environment);
  FCG1Observation o = FCG1Observe();
  if (!o.enabled || !o.enrollment)
    return NO;
  FCG1Require([o.root isEqual:existingRoot] && o.key.length == 32);
  NSDictionary *before = FCG1Plain(FSKeychainRead(FSHash(o.key)), o.key);
  FCG1Require([before[@"fence"][@"environment"] isEqual:environment]);
  attempt.checkBeforeRecovery(o.root, o.key, nativeBoot, environment);
  FCG1Require(FoundationCandidateEnrollmentRecoverBeforeAttach(existingRoot) ==
              FoundationCandidateEnrollmentSchema3BusinessUnavailable);
  FSCK1BuildContext context = FCG1Build();
  context.installation = FSHash(o.key);
  FSAV3Store ordinary(o.root, o.key, context);
  ordinary.attachNativeInstance(attempt, nativeBoot, environment);
  return YES;
}
