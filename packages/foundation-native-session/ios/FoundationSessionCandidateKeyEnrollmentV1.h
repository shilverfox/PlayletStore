#pragma once
#import "FoundationSessionPersistenceV3.h"
#import "FoundationSessionSource2AuthenticationInternal.h"
#import "FoundationSessionCandidateKeyProviderV1.h"

// Native-private P/R and staged-C persistence only. Include after the real FS*
// helpers; the caller holds Boot -> Session OS locks. No production import,
// automatic enrollment, key creation, provider publication or capability grant.
static const NSUInteger FSCE1IntentLimit = 65536, FSCE1BindingLimit = 8192;
static const uint64_t FSCE1PRReserve = 147456;
static NSString *const FSCE1IntentPurpose = @"session-candidate-key-enrollment-v1";
static NSString *const FSCE1BindingPurpose = @"session-candidate-key-binding-v1";
static NSString *const FSCE1TempPrefix = @".foundation-candidate-enrollment-";
// Read-only name recognition; content, duplicate-kind and filesystem validation
// remain in temps() and the authenticated recovery path.
static NSString *FSCE1TempKind(NSString *name) {
  if (![name hasPrefix:FSCE1TempPrefix] || ![name hasSuffix:@".part"] ||
      name.length != FSCE1TempPrefix.length + 38 + 5)
    return nil;
  NSString *middle = [name substringWithRange:NSMakeRange(FSCE1TempPrefix.length, 38)];
  NSString *kind = [middle substringToIndex:1];
  if (![@[ @"p", @"r", @"c" ] containsObject:kind] ||
      [middle characterAtIndex:1] != '-' || !FSCK1UUID([middle substringFromIndex:2]))
    return nil;
  return kind;
}
static BOOL FSCE1HasTempKind(NSArray *names, NSString *kind) {
  for (NSString *name in names)
    if ([FSCE1TempKind(name) isEqual:kind])
      return YES;
  return NO;
}
static void FSCE1Require(BOOL ok) {
  if (!ok)
    @throw [NSException exceptionWithName:@"FoundationSessionCandidateKeyEnrollmentV1"
                                   reason:@"E_CANDIDATE_ENROLLMENT_BLOCKED"
                                 userInfo:nil];
}
static NSData *FSCE1Canonical(id value, NSUInteger limit) {
  NSUInteger nodes = 0;
  FNCValidateNumbers(value, 0, &nodes);
  return FNCJSON(value, limit);
}
static NSDictionary *FSCE1Parse(NSData *raw, NSUInteger limit) {
  id v = FNCParse(raw, limit);
  FSCE1Require([v isKindOfClass:NSDictionary.class] && [FSCE1Canonical(v, limit) isEqual:raw]);
  return v;
}
static void FSCE1IntentShape(NSDictionary *p, NSString *app, NSString *installation) {
  FSCK1Exact(p, @[
    @"formatVersion", @"purpose", @"algorithm", @"candidateCanonicalVersion", @"appId",
    @"installation", @"keyId", @"enrollmentTransactionId", @"challenge", @"source",
    @"compositePrepareCipherHash", @"sessionTransactionId", @"sessionCandidateCipherHash"
  ]);
  FSCE1Require(
      FSCK1UInt(p[@"formatVersion"]) == 1 && FSCK1UInt(p[@"candidateCanonicalVersion"]) == 1 &&
      [p[@"purpose"] isEqual:FSCE1IntentPurpose] && [p[@"algorithm"] isEqual:@"HMAC-SHA256"] &&
      FSCK1Id(p[@"appId"]) && [p[@"appId"] isEqual:app] && FSCK1Id(p[@"installation"]) &&
      [p[@"installation"] isEqual:installation]);
  for (NSString *k in @[ @"keyId", @"enrollmentTransactionId", @"sessionTransactionId" ])
    FSCE1Require(FSCK1UUID(p[k]));
  for (NSString *k in
       @[ @"challenge", @"compositePrepareCipherHash", @"sessionCandidateCipherHash" ])
    FSCE1Require(FSCK1Hex(p[k]));
  NSDictionary *source = p[@"source"];
  FSCK1Exact(source,
             source[@"authentication"]
                 ? @[ @"sessionSchema", @"sessionCipherHash", @"fullFloors", @"authentication" ]
                 : @[ @"sessionSchema", @"sessionCipherHash", @"fullFloors" ]);
  FSCE1Require(FSCK1UInt(source[@"sessionSchema"]) == 2 && FSCK1Hex(source[@"sessionCipherHash"]));
  if (source[@"authentication"]) {
    NSDictionary *a = source[@"authentication"];
    FSCK1Exact(a, @[
      @"formatVersion", @"purpose", @"mode", @"originalCipherHash", @"normalizedCipherHash",
      @"authenticationDigest", @"fullFenceDigest"
    ]);
    FSCE1Require(FSCK1UInt(a[@"formatVersion"]) == 1 &&
                 [a[@"purpose"] isEqual:@"session-source2-authentication-v1"] &&
                 [@[ @"anonymous", @"authenticated" ] containsObject:a[@"mode"]]);
    for (NSString *k in @[
           @"originalCipherHash", @"normalizedCipherHash", @"authenticationDigest",
           @"fullFenceDigest"
         ])
      FSCE1Require(FSCK1Hex(a[k]));
    FSCE1Require([a[@"normalizedCipherHash"] isEqual:source[@"sessionCipherHash"]]);
  }
  // Reuse the frozen complete native iOS source-floor SHAPE, not an invented
  // source authority. HMAC/current-cipher authentication happens in the store.
  FNCConfig c{};
  c.session.appId = app;
  c.session.installation = installation;
  FNCSourceShape(
      c, @{
        @"sourceVersion" : @2,
        @"sourceSessionCipherHash" : source[@"sessionCipherHash"],
        @"sourceSetDigest" : [@"0" stringByPaddingToLength:64 withString:@"0" startingAtIndex:0],
        @"sourceCount" : @0,
        @"sourceFloors" : source[@"fullFloors"]
      });
  id protectedFloor = source[@"fullFloors"][@"sessionProtected"];
  if (protectedFloor != NSNull.null)
    FSCE1Require(FSCK1UInt(protectedFloor[@"version"]) > 0);
}
static NSDictionary *FSCE1PossessionTarget(NSDictionary *r) {
  FSCK1Exact(r, @[
    @"formatVersion", @"purpose", @"algorithm", @"candidateCanonicalVersion", @"appId",
    @"installation", @"keyId", @"enrollmentTransactionId", @"planCipherHash",
    @"sourceSessionCipherHash", @"compositePrepareCipherHash", @"sessionTransactionId",
    @"sessionCandidateCipherHash", @"challenge", @"possessionTag"
  ]);
  FSCE1Require(FSCK1Hex(r[@"possessionTag"]));
  NSMutableDictionary *target = [r mutableCopy];
  [target removeObjectForKey:@"possessionTag"];
  return FSCK1CopyTarget(target, NO);
}
static void FSCE1BindingShape(NSDictionary *r, NSString *app, NSString *installation) {
  NSDictionary *t = FSCE1PossessionTarget(r);
  FSCE1Require([t[@"appId"] isEqual:app] && [t[@"installation"] isEqual:installation]);
}
static NSData *FSCE1AAD(NSString *purpose, NSString *app, NSString *installation, NSString *tx) {
  FSCE1Require([@[ FSCE1IntentPurpose, FSCE1BindingPurpose ] containsObject:purpose] &&
               FSCK1Id(app) && FSCK1Id(installation) && FSCK1UUID(tx));
  return [[NSString stringWithFormat:@"%@\n%@\n%@\nsession\n%@", purpose, app, installation, tx]
      dataUsingEncoding:NSUTF8StringEncoding];
}
static void FSCE1Shape(NSDictionary *body, NSString *purpose, NSString *app,
                       NSString *installation) {
  // Check original native precision before a JSON clone can narrow values.
  NSUInteger nodes = 0;
  FNCValidateNumbers(body, 0, &nodes);
  if ([purpose isEqual:FSCE1IntentPurpose])
    FSCE1IntentShape(body, app, installation);
  else {
    FSCE1Require([purpose isEqual:FSCE1BindingPurpose]);
    FSCE1BindingShape(body, app, installation);
  }
}
static NSData *FSCE1Seal(NSDictionary *body, NSString *purpose, NSString *app,
                         NSString *installation, NSData *existingKey) {
  FSCE1Require([existingKey isKindOfClass:NSData.class] && existingKey.length == 32 &&
               [FSHash(existingKey) isEqual:installation]);
  FSCE1Shape(body, purpose, app, installation);
  NSUInteger cap = [purpose isEqual:FSCE1IntentPurpose] ? FSCE1IntentLimit : FSCE1BindingLimit;
  NSData *plain = FSCE1Canonical(body, cap);
  NSDictionary *snapshot = FSCE1Parse(plain, cap);
  NSError *error = nil;
  NSData *cipher = [FSSessionCrypto
       seal:plain
        key:existingKey
        aad:FSCE1AAD(purpose, app, installation, snapshot[@"enrollmentTransactionId"])
      error:&error];
  FSCE1Require(cipher && error == nil);
  return FSCE1Canonical(
      @{
        @"formatVersion" : @1,
        @"enrollmentTransactionId" : snapshot[@"enrollmentTransactionId"],
        @"cipher" : [cipher base64EncodedStringWithOptions:0]
      },
      cap);
}
static NSDictionary *FSCE1Open(NSData *raw, NSString *purpose, NSString *app,
                               NSString *installation, NSData *existingKey) {
  FSCE1Require([existingKey isKindOfClass:NSData.class] && existingKey.length == 32 &&
               [FSHash(existingKey) isEqual:installation]);
  NSUInteger cap = [purpose isEqual:FSCE1IntentPurpose] ? FSCE1IntentLimit : FSCE1BindingLimit;
  NSDictionary *e = FSCE1Parse(raw, cap);
  FSCK1Exact(e, @[ @"formatVersion", @"enrollmentTransactionId", @"cipher" ]);
  FSCE1Require(FSCK1UInt(e[@"formatVersion"]) == 1 && FSCK1UUID(e[@"enrollmentTransactionId"]));
  NSData *cipher = FNCBase64(e[@"cipher"], cap);
  NSError *error = nil;
  NSData *plain =
      [FSSessionCrypto open:cipher
                        key:existingKey
                        aad:FSCE1AAD(purpose, app, installation, e[@"enrollmentTransactionId"])
                      error:&error];
  FSCE1Require(plain && error == nil);
  NSDictionary *body = FSCE1Parse(plain, cap);
  FSCE1Shape(body, purpose, app, installation);
  FSCE1Require([body[@"enrollmentTransactionId"] isEqual:e[@"enrollmentTransactionId"]]);
  return body;
}

class FSCE1Sidecars {
  NSString *root, *app, *installation;
  NSData *key;
  NSString *path(NSString *name) {
    return [root stringByAppendingPathComponent:name];
  }
  void guard() {
    FMCCheckDirectory(root, NO);
    struct stat s;
    FSCE1Require(lstat(root.fileSystemRepresentation, &s) == 0 && S_ISDIR(s.st_mode) &&
                 s.st_uid == geteuid() && !(s.st_mode & 0077));
    FSCE1Require(key.length == 32 && [FNCRead(path(@"installation.secret"), 32) isEqual:key] &&
                 [FNCRead(path(@"bootstrap.marker"), 64)
                     isEqual:[@"foundation-session-v2" dataUsingEncoding:NSUTF8StringEncoding]]);
  }
  FNCConfig bare() {
    FNCConfig c{};
    c.session = FSCommitConfig(root, key, installation, NO);
    return c;
  }
  NSDictionary *decodeC(NSData *raw) {
    FSCE1Require(raw && raw.length <= FNCOuterLimit);
    FNCConfig c = bare();
    return FNCDecode(c, raw);
  }
  void cut(NSString *phase) {
#ifdef FOUNDATION_CANDIDATE_ENROLLMENT_TEST_CUT
    FOUNDATION_CANDIDATE_ENROLLMENT_TEST_CUT(phase);
#endif
  }
  NSArray *temps() {
    NSArray *files = [NSFileManager.defaultManager contentsOfDirectoryAtPath:root error:nil];
    FSCE1Require(files != nil);
    NSMutableArray *out = [NSMutableArray new];
    NSMutableSet *kinds = [NSMutableSet new];
    for (NSString *name in files)
      if ([name hasPrefix:FSCE1TempPrefix]) {
        NSString *kind = FSCE1TempKind(name);
        FSCE1Require(kind != nil);
        FSCE1Require(![kinds containsObject:kind]);
        [kinds addObject:kind];
        FNCRead(path(name), [kind isEqual:@"p"]   ? FSCE1IntentLimit
                            : [kind isEqual:@"r"] ? FSCE1BindingLimit
                                                  : FNCOuterLimit);
        [out addObject:name];
        FSCE1Require(out.count <= 3);
      }
    return out;
  }
  void writeOnce(NSString *name, NSData *raw, NSUInteger cap, NSString *kind) {
    NSData *existing = FNCRead(path(name), cap);
    if (existing) {
      FSCE1Require([existing isEqual:raw]);
      syncExactFormal(name, raw, cap, kind);
      return;
    }
    // Do not overwrite/adopt an unproven stale temp. Explicit recovery below
    // requires the caller's exact already authenticated bytes/hash.
    for (NSString *temp in temps())
      FSCE1Require(![temp hasPrefix:[FSCE1TempPrefix stringByAppendingFormat:@"%@-", kind]]);
    NSString *tmp = path([NSString stringWithFormat:@"%@%@-%@.part", FSCE1TempPrefix, kind,
                                                    NSUUID.UUID.UUIDString.lowercaseString]);
    int fd = open(tmp.fileSystemRepresentation, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0600);
    FSCE1Require(fd >= 0);
    BOOL fullyWritten = NO, durable = NO, preserve = NO;
    @try {
      NSUInteger offset = 0;
      while (offset < raw.length) {
        ssize_t n;
#ifdef FOUNDATION_CANDIDATE_ENROLLMENT_TEST_WRITE
        n = FOUNDATION_CANDIDATE_ENROLLMENT_TEST_WRITE(
            kind, fd, (const uint8_t *)raw.bytes + offset, raw.length - offset);
#else
        n = write(fd, (const uint8_t *)raw.bytes + offset, raw.length - offset);
#endif
        if (n < 0 && errno == EINTR)
          continue;
        FSCE1Require(n > 0);
        offset += (NSUInteger)n;
      }
      fullyWritten = YES;
      int synced;
#ifdef FOUNDATION_CANDIDATE_ENROLLMENT_TEST_FSYNC
      synced = FOUNDATION_CANDIDATE_ENROLLMENT_TEST_FSYNC(kind, fd);
#else
      synced = fsync(fd);
#endif
      FSCE1Require(synced == 0);
      durable = YES;
      cut([kind stringByAppendingString:@":temp-fsync"]);
      FSCE1Require(close(fd) == 0);
      fd = -1;
      syncDirectory(kind);
      cut([kind stringByAppendingString:@":temp-directory-fsync"]);
      int renamed;
#ifdef FOUNDATION_CANDIDATE_ENROLLMENT_TEST_RENAME
      renamed = FOUNDATION_CANDIDATE_ENROLLMENT_TEST_RENAME(kind, tmp, path(name));
#else
      renamed = rename(tmp.fileSystemRepresentation, path(name).fileSystemRepresentation);
#endif
      FSCE1Require(renamed == 0);
      cut([kind stringByAppendingString:@":rename"]);
      syncDirectory(kind);
      cut([kind stringByAppendingString:@":directory-fsync"]);
      FSCE1Require([FNCRead(path(name), cap) isEqual:raw]);
    } @catch (NSException *e) {
      // Unknown rename/directory outcome must not erase the only durable R.
      // Read BOTH exact locations, then reject this call. A later independent
      // recovery may use only authenticated exact bytes, never infer absence.
      preserve = durable || ([kind isEqual:@"r"] && fullyWritten);
      if (preserve) {
        NSData *a = FNCRead(path(name), cap), *b = FNCRead(tmp, cap);
        FSCE1Require((!a || [a isEqual:raw]) && (!b || [b isEqual:raw]));
      }
      @throw;
    } @finally {
      if (fd >= 0)
        close(fd);
      if (!preserve)
        unlink(tmp.fileSystemRepresentation);
    }
  }
  void syncExactFormal(NSString *name, NSData *raw, NSUInteger cap, NSString *kind) {
    guard();
    struct stat parent, before, after;
    FSCE1Require(lstat(root.fileSystemRepresentation, &parent) == 0 && S_ISDIR(parent.st_mode) &&
                 parent.st_uid == geteuid() && (parent.st_mode & 0777) == 0700);
    int fd = open(path(name).fileSystemRepresentation, O_RDWR | O_NONBLOCK | O_NOFOLLOW);
    FSCE1Require(fd >= 0);
    @try {
      FSCE1Require(fstat(fd, &before) == 0 && S_ISREG(before.st_mode) && before.st_nlink == 1 &&
                   before.st_uid == geteuid() && !(before.st_mode & 0077) &&
                   [FNCRead(path(name), cap) isEqual:raw]);
      FSCE1Require(lstat(path(name).fileSystemRepresentation, &after) == 0 &&
                   after.st_dev == before.st_dev && after.st_ino == before.st_ino);
      int result;
#ifdef FOUNDATION_CANDIDATE_ENROLLMENT_TEST_FSYNC
      result = FOUNDATION_CANDIDATE_ENROLLMENT_TEST_FSYNC(kind, fd);
#else
      result = fsync(fd);
#endif
      FSCE1Require(result == 0);
      cut([kind stringByAppendingString:@":formal-file-fsync"]);
    } @finally {
      FSCE1Require(close(fd) == 0);
    }
    auto sameParent = [&]() {
      FMCCheckDirectory(root, NO);
      struct stat current;
      FSCE1Require(lstat(root.fileSystemRepresentation, &current) == 0 &&
                   S_ISDIR(current.st_mode) && current.st_dev == parent.st_dev &&
                   current.st_ino == parent.st_ino && current.st_uid == parent.st_uid &&
                   (current.st_mode & 0777) == 0700);
    };
    sameParent();
    syncDirectory(kind);
    cut([kind stringByAppendingString:@":formal-directory-fsync"]);
    sameParent();
    FSCE1Require(lstat(path(name).fileSystemRepresentation, &after) == 0 &&
                 after.st_dev == before.st_dev && after.st_ino == before.st_ino &&
                 [FNCRead(path(name), cap) isEqual:raw]);
  }
  void syncDirectory(NSString *kind) {
    int fd = open(root.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    FSCE1Require(fd >= 0);
    int result;
#ifdef FOUNDATION_CANDIDATE_ENROLLMENT_TEST_DIRECTORY_FSYNC
    result = FOUNDATION_CANDIDATE_ENROLLMENT_TEST_DIRECTORY_FSYNC(kind, fd);
#else
    result = fsync(fd);
#endif
    close(fd);
    FSCE1Require(result == 0);
  }
  void historicalP(NSDictionary *p) {
    FSCE1IntentShape(p, app, installation);
    FSValidateAnchor(FSJSON(p[@"source"][@"fullFloors"][@"sessionFileAnchor"]), key, installation);
  }
  NSData *rawIncludingTemp(NSString *name, NSString *kind, NSUInteger cap) {
    NSData *formal = FNCRead(path(name), cap), *pending = nil;
    for (NSString *tmp in temps())
      if ([tmp hasPrefix:[FSCE1TempPrefix stringByAppendingFormat:@"%@-", kind]])
        pending = FNCRead(path(tmp), cap);
    if (formal && pending)
      FSCE1Require([formal isEqual:pending]);
    return formal ?: pending;
  }
  void pMapsC(NSDictionary *p, NSDictionary *plan, NSData *c) {
    historicalP(p);
    FSCE1Require(
        [FSHash(c) isEqual:p[@"compositePrepareCipherHash"]] &&
        [plan[@"sessionTransactionId"] isEqual:p[@"sessionTransactionId"]] &&
        [plan[@"sessionCandidateHash"] isEqual:p[@"sessionCandidateCipherHash"]] &&
        [plan[@"source"][@"sourceSessionCipherHash"] isEqual:p[@"source"][@"sessionCipherHash"]] &&
        [plan[@"source"][@"sourceFloors"] isEqual:p[@"source"][@"fullFloors"]]);
    FoundationSessionSource2ValidateCandidate(p[@"source"][@"authentication"],
                                              authenticationCandidateForComposite(c),
                                              p[@"source"][@"sessionCipherHash"]);
  }
  void rMapsP(NSDictionary *r, NSDictionary *p, NSData *pRaw) {
    FSCE1BindingShape(r, app, installation);
    FSCE1Require([r[@"planCipherHash"] isEqual:FSHash(pRaw)] &&
                 [r[@"sourceSessionCipherHash"] isEqual:p[@"source"][@"sessionCipherHash"]]);
    for (NSString *k in @[
           @"formatVersion", @"algorithm", @"candidateCanonicalVersion", @"appId", @"installation",
           @"keyId", @"enrollmentTransactionId", @"challenge", @"compositePrepareCipherHash",
           @"sessionTransactionId", @"sessionCandidateCipherHash"
         ])
      FSCE1Require([r[k] isEqual:p[k]]);
  }

public:
  FSCE1Sidecars(NSString *existingRoot, NSData *existingKey)
      : root([existingRoot copy]), app([NSBundle.mainBundle.bundleIdentifier copy]),
        installation(FSHash(existingKey)), key([existingKey copy]) {
    FSCE1Require(FSCK1Id(app));
    guard();
  }
  NSData *intentBytes() {
    guard();
    NSData *raw = rawIncludingTemp(@"candidate-key-intent.enc", @"p", FSCE1IntentLimit);
    if (raw)
      historicalP(FSCE1Open(raw, FSCE1IntentPurpose, app, installation, key));
    return raw;
  }
  // A durable R temp counts as existing R, NEVER authenticated absence. This
  // reader does not rename/adopt it; exact recovery is a separate operation.
  NSData *bindingBytes() {
    guard();
    NSData *raw = rawIncludingTemp(@"candidate-key-binding.enc", @"r", FSCE1BindingLimit);
    if (raw)
      FSCE1Open(raw, FSCE1BindingPurpose, app, installation, key);
    return raw;
  }
  NSDictionary *intent(NSData *raw) {
    guard();
    NSDictionary *p = FSCE1Open(raw, FSCE1IntentPurpose, app, installation, key);
    historicalP(p);
    return p;
  }
  NSDictionary *binding(NSData *raw) {
    guard();
    return FSCE1Open(raw, FSCE1BindingPurpose, app, installation, key);
  }
  NSData *sealIntent(NSDictionary *body) {
    FSCE1Shape(body, FSCE1IntentPurpose, app, installation);
    guard();
    historicalP(body);
    return FSCE1Seal(body, FSCE1IntentPurpose, app, installation, key);
  }
  NSData *sealBinding(NSDictionary *body) {
    FSCE1Shape(body, FSCE1BindingPurpose, app, installation);
    guard();
    return FSCE1Seal(body, FSCE1BindingPurpose, app, installation, key);
  }
  // Authenticate source/current facts WITHOUT ordinary recovery/attach/write.
  NSDictionary *validateInitialComposite(NSData *raw) {
    guard();
    NSDictionary *plan = decodeC(raw);
    FNCConfig c = bare();
    FSCE1Require(!FMCRead(FMCJournalPath(c.session), FMCJournalLimit) &&
                 !FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit) &&
                 !FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit));
    NSData *active = FSKeychainRead(installation);
    FSCE1Require(active && [FSHash(active) isEqual:plan[@"source"][@"sourceSessionCipherHash"]]);
    c.session.validateStable(active);
    NSDictionary *source = FSDecodeCipher(active, key, installation);
    FSP3SourceEligible(source);
    NSDictionary *floors = @{
      @"platform" : @"ios",
      @"sessionProtected" : FSCommitFloor(installation) ?: NSNull.null,
      @"sessionFileAnchor" : FSParse(FNCRead(path(@"anchor.json"), 4096))
    };
    FSCE1Require([floors isEqual:plan[@"source"][@"sourceFloors"]]);
    NSDictionary *asset = FNCAsset(c, FNCBase64(plan[@"assetCandidateCipher"], FNCAssetLimit),
                                   plan[@"assetReference"]);
    FSCE1Require([source[@"networkRetirements"] isEqual:asset[@"keys"]]);
    NSError *error = nil;
    NSData *plain = [FSSessionCrypto open:FNCBase64(plan[@"sessionCandidateCipher"], FSLimit)
                                      key:key
                                      aad:FSAAD(installation)
                                    error:&error];
    FSCE1Require(plain && error == nil);
    NSDictionary *target = FSC3Decode(plain, app, installation);
    NSMutableDictionary *expected =
        FSP3Clone(FSP3PartialMigrationTarget(source, target[@"lifecycle"][@"migration"][@"id"]));
    NSDictionary *migration = target[@"lifecycle"][@"migration"];
    FSCE1Require([@[ @"preparing", @"publishing" ] containsObject:migration[@"phase"]] &&
                 ([migration[@"completedDomains"] count] == 0 ||
                  [migration[@"completedDomains"] isEqual:@[ @"network" ]]));
    expected[@"lifecycle"][@"migration"][@"phase"] = migration[@"phase"];
    expected[@"lifecycle"][@"migration"][@"completedDomains"] = migration[@"completedDomains"];
    expected[@"networkHead"][@"references"][@"legacyNegative"] = plan[@"assetReference"];
    expected[@"lifecycle"][@"migration"][@"legacyNetworkAsset"] = plan[@"assetReference"];
    expected[@"lifecycle"][@"migration"][@"targetDigests"] = @{
      @"debug" : FSP3HeadDigest(expected[@"debugHead"]),
      @"network" : FSP3HeadDigest(expected[@"networkHead"])
    };
    FSCE1Require([target isEqual:expected]);
    return plan;
  }
  uint64_t requiredPeak(NSData *raw) {
    guard();
    NSDictionary *plan = decodeC(raw);
    FNCConfig c = bare();
    uint64_t other = FNCFileBytes(root, 0);
    // Only authenticated, exact THIS-transaction role files may be deducted.
    // Merely recognizing a filename is never enough to remove its byte charge.
    NSMutableSet *deduct = [NSMutableSet new];
    auto admit = [&](NSString *file, NSData *value) {
      if (value) {
        FSCE1Require(![deduct containsObject:file] && other >= value.length);
        [deduct addObject:file];
        other -= value.length;
      }
    };
    NSData *staged = FNCRead(path(@"candidate-key-composite.enc"), FNCOuterLimit),
           *outer = FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit);
    FSCE1Require(!(staged && outer));
    for (NSData *v in @[ staged ?: NSData.data, outer ?: NSData.data ])
      if (v.length)
        FSCE1Require([v isEqual:raw]);
    admit(path(@"candidate-key-composite.enc"), staged);
    admit(FNCPath(c, @"outer.prepare"), outer);
    NSData *pRaw = intentBytes(), *rRaw = bindingBytes();
    NSDictionary *p = pRaw ? intent(pRaw) : nil, *r = rRaw ? binding(rRaw) : nil;
    if (p)
      pMapsC(p, plan, raw);
    if (r) {
      FSCE1Require(p != nil);
      rMapsP(r, p, pRaw);
    }
    NSData *pFormal = FNCRead(path(@"candidate-key-intent.enc"), FSCE1IntentLimit),
           *rFormal = FNCRead(path(@"candidate-key-binding.enc"), FSCE1BindingLimit);
    admit(path(@"candidate-key-intent.enc"), pFormal);
    admit(path(@"candidate-key-binding.enc"), rFormal);
    for (NSString *tmp in temps()) {
      NSString *kind = [tmp substringWithRange:NSMakeRange(FSCE1TempPrefix.length, 1)];
      NSData *v = FNCRead(path(tmp), FNCOuterLimit);
      if ([kind isEqual:@"c"])
        FSCE1Require(!staged && !outer && [v isEqual:raw]);
      else if ([kind isEqual:@"p"])
        FSCE1Require(!pFormal && [v isEqual:pRaw]);
      else
        FSCE1Require(!rFormal && [v isEqual:rRaw]);
      admit(path(tmp), v);
    }
    NSData *assetRaw = FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit);
    if (assetRaw) {
      FNCAsset(c, assetRaw, plan[@"assetReference"]);
      FSCE1Require([assetRaw isEqual:FNCBase64(plan[@"assetCandidateCipher"], FNCAssetLimit)]);
      admit(FNCPath(c, @"negative.enc"), assetRaw);
    }
    NSData *innerRaw = FMCRead(FMCJournalPath(c.session), FMCJournalLimit);
    if (innerRaw) {
      FSCE1Require([FMCDecodePreparedShape(c.session, innerRaw) isEqual:FNCInner(c, plan)]);
      admit(FMCJournalPath(c.session), innerRaw);
    }
    NSData *anchorRaw = FNCRead(path(@"anchor.json"), 4096);
    FSCE1Require(anchorRaw != nil);
    NSDictionary *actualAnchor = FSParse(anchorRaw);
    FSValidateAnchor(anchorRaw, key, installation);
    NSDictionary *sourceAnchor = plan[@"source"][@"sourceFloors"][@"sessionFileAnchor"],
                 *after = plan[@"sessionFloors"][1][@"after"];
    NSDictionary *pending =
                     FSAnchor(key, installation, after[@"version"], after[@"digest"], @"pending"),
                 *committed =
                     FSAnchor(key, installation, after[@"version"], after[@"digest"], @"committed");
    FSCE1Require([actualAnchor isEqual:sourceAnchor] || [actualAnchor isEqual:pending] ||
                 [actualAnchor isEqual:committed]);
    NSData *marker = FNCRead(path(@"commit-v3.marker"), 64),
           *targetMarker = [@"foundation-session-commit-v3" dataUsingEncoding:NSUTF8StringEncoding];
    if (marker)
      FSCE1Require([marker isEqual:targetMarker]);
    // Prove the retained 4096-byte bound covers BOTH anchor formal+temp and
    // marker formal+temp. A large padded/foreign anchor is not silently free.
    uint64_t anchors = MAX(anchorRaw.length + FSJSON(pending).length,
                           FSJSON(pending).length + FSJSON(committed).length);
    FSCE1Require(anchors + (marker ? marker.length : 0) + targetMarker.length <= 4096);
    admit(path(@"anchor.json"), anchorRaw);
    admit(path(@"commit-v3.marker"), marker);
    uint64_t asset = FNCBase64(plan[@"assetCandidateCipher"], FNCAssetLimit).length;
    uint64_t stage = other + 2 * (uint64_t)raw.length + FSCE1PRReserve + 4096;
    uint64_t publish = other + (uint64_t)raw.length + 2 * asset + 2 * (uint64_t)FMCJournalLimit +
                       FSCE1PRReserve + 4096;
    return MAX(stage, publish);
  }
  void stageComposite(NSData *input) {
    NSData *raw = [input copy];
    validateInitialComposite(raw);
    FSCE1Require(requiredPeak(raw) <= FNCDiskLimit);
    writeOnce(@"candidate-key-composite.enc", raw, FNCOuterLimit, @"c");
  }
  NSData *stagedComposite() {
    guard();
    NSData *raw = rawIncludingTemp(@"candidate-key-composite.enc", @"c", FNCOuterLimit);
    if (raw)
      decodeC(raw);
    return raw;
  }
  void writeIntentExact(NSData *input) {
    NSData *raw = [input copy];
    NSDictionary *p = intent(raw);
    NSData *c = stagedComposite();
    NSDictionary *plan = validateInitialComposite(c);
    pMapsC(p, plan, c);
    FSCE1Require(requiredPeak(c) <= FNCDiskLimit);
    writeOnce(@"candidate-key-intent.enc", raw, FSCE1IntentLimit, @"p");
  }
  void writeBindingExact(NSData *input) {
    NSData *raw = [input copy];
    NSDictionary *r = binding(raw);
    NSData *pRaw = intentBytes();
    FSCE1Require(pRaw != nil);
    NSDictionary *p = intent(pRaw);
    NSData *c = stagedComposite();
    validateInitialComposite(c);
    rMapsP(r, p, pRaw);
    FSCE1Require([FSHash(c) isEqual:r[@"compositePrepareCipherHash"]] &&
                 requiredPeak(c) <= FNCDiskLimit);
    writeOnce(@"candidate-key-binding.enc", raw, FSCE1BindingLimit, @"r");
  }
  NSDictionary *authenticationCandidateForComposite(NSData *raw) {
    NSDictionary *plan = decodeC(raw);
    NSError *error = nil;
    NSData *plain = [FSSessionCrypto open:FNCBase64(plan[@"sessionCandidateCipher"], FSLimit)
                                      key:key
                                      aad:FSAAD(installation)
                                    error:&error];
    FSCE1Require(plain && error == nil);
    return FSC3Decode(plain, app, installation);
  }
  void assertStableAuthentication(NSDictionary *p) {
    NSData *cipher = FSKeychainRead(installation);
    NSError *error = nil;
    NSData *plain = [FSSessionCrypto open:cipher key:key aad:FSAAD(installation) error:&error];
    FSCE1Require(plain && error == nil);
    NSDictionary *payload = FSC3Decode(plain, app, installation);
    NSDictionary *before = p[@"source"][@"fullFloors"][@"sessionProtected"],
                 *actual = FSCommitFloor(installation);
    uint64_t version = (id)before == NSNull.null ? 0 : FSCK1UInt(before[@"version"]);
    FSCE1Require(version < 9007199254740991ULL && actual &&
                 FSCK1UInt(actual[@"version"]) >= version + 1);
    FoundationSessionSource2ValidateStable(p[@"source"][@"authentication"], payload,
                                           p[@"source"][@"sessionCipherHash"],
                                           FSCK1UInt(actual[@"version"]) == version + 1);
  }
  NSDictionary *stableBindingMappings() {
    guard();
    NSData *pRaw = intentBytes(), *rRaw = bindingBytes();
    FSCE1Require(pRaw && rRaw);
    NSDictionary *p = intent(pRaw), *r = binding(rRaw);
    rMapsP(r, p, pRaw);
    FNCConfig c = bare();
    NSData *retained = stagedComposite() ?: FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit);
    if (retained)
      pMapsC(p, decodeC(retained), retained);
    else
      assertStableAuthentication(p);
    return @{
      @"intent" : p,
      @"binding" : r,
      @"intentBytes" : [pRaw copy],
      @"bindingBytes" : [rRaw copy]
    };
  }
  // Phase-specific permanent authority. Temp readers above are only for
  // unbound first-window recovery; BOUND/FINAL require durable formal P/R.
  NSData *formalIntentBytes() {
    guard();
    for (NSString *tmp in temps())
      FSCE1Require(![tmp hasPrefix:[FSCE1TempPrefix stringByAppendingString:@"p-"]]);
    NSData *raw = FNCRead(path(@"candidate-key-intent.enc"), FSCE1IntentLimit);
    FSCE1Require(raw != nil);
    historicalP(intent(raw));
    return [raw copy];
  }
  NSDictionary *formalBindingMappings() {
    NSData *pRaw = formalIntentBytes();
    for (NSString *tmp in temps())
      FSCE1Require(![tmp hasPrefix:[FSCE1TempPrefix stringByAppendingString:@"r-"]]);
    NSData *rRaw = FNCRead(path(@"candidate-key-binding.enc"), FSCE1BindingLimit);
    FSCE1Require(rRaw != nil);
    NSDictionary *p = intent(pRaw), *r = binding(rRaw);
    rMapsP(r, p, pRaw);
    FNCConfig c = bare();
    NSData *retained = stagedComposite() ?: FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit);
    if (retained)
      pMapsC(p, decodeC(retained), retained);
    else
      assertStableAuthentication(p);
    return @{
      @"intent" : p,
      @"binding" : r,
      @"intentBytes" : [pRaw copy],
      @"bindingBytes" : [rRaw copy]
    };
  }
  NSDictionary *publicationMappings(NSData *input) {
    NSData *raw = [input copy];
    NSDictionary *maps = stableBindingMappings();
    pMapsC(maps[@"intent"], decodeC(raw), raw);
    return maps;
  }
  // Only an explicit provider-locked BOUND action may call this primitive.
  // It does not itself grant BOUND; callers must verify current native state.
  void promoteExactComposite(NSData *input) {
    NSData *raw = [input copy];
    formalBindingMappings();
    publicationMappings(raw);
    FNCConfig c = bare();
    NSData *outer = FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit),
           *staged = FNCRead(path(@"candidate-key-composite.enc"), FNCOuterLimit);
    FSCE1Require(!(outer && staged) && requiredPeak(raw) <= FNCDiskLimit);
    if (outer) {
      FSCE1Require([outer isEqual:raw]);
      FMCCheckDirectory(root, NO);
      FNCDirectory(c, NO);
      struct stat from, to, file, absent;
      NSString *dst = FNCPath(c, @"outer.prepare");
      FSCE1Require(lstat(path(@"candidate-key-composite.enc").fileSystemRepresentation, &absent) !=
                       0 &&
                   errno == ENOENT);
      FSCE1Require(lstat(root.fileSystemRepresentation, &from) == 0 &&
                   lstat(FNCRoot(c).fileSystemRepresentation, &to) == 0 && S_ISDIR(from.st_mode) &&
                   S_ISDIR(to.st_mode) && from.st_dev == to.st_dev && from.st_uid == geteuid() &&
                   to.st_uid == geteuid() && (from.st_mode & 0777) == 0700 &&
                   (to.st_mode & 0777) == 0700);
      FSCE1Require(lstat(dst.fileSystemRepresentation, &file) == 0 && S_ISREG(file.st_mode) &&
                   file.st_nlink == 1 && file.st_uid == geteuid() && !(file.st_mode & 0077));
      auto sameParents = [&]() {
        FMCCheckDirectory(root, NO);
        FMCCheckDirectory(FNCRoot(c), NO);
        struct stat a, b;
        FSCE1Require(lstat(root.fileSystemRepresentation, &a) == 0 &&
                     lstat(FNCRoot(c).fileSystemRepresentation, &b) == 0 && S_ISDIR(a.st_mode) &&
                     S_ISDIR(b.st_mode) && a.st_dev == from.st_dev && a.st_ino == from.st_ino &&
                     a.st_uid == from.st_uid && (a.st_mode & 0777) == 0700 &&
                     b.st_dev == to.st_dev && b.st_ino == to.st_ino && b.st_uid == to.st_uid &&
                     (b.st_mode & 0777) == 0700);
      };
      // A prior rename may have been killed before either directory sync.
      // Re-establish publication durability here; do not rely on later writes.
      sameParents();
      FMCSync(root);
      cut(@"c:promotion-retry-source-fsync");
      sameParents();
      sameParents();
      FMCSync(FNCRoot(c));
      cut(@"c:promotion-retry-target-fsync");
      sameParents();
      struct stat after;
      FSCE1Require(lstat(dst.fileSystemRepresentation, &after) == 0 &&
                   after.st_dev == file.st_dev && after.st_ino == file.st_ino &&
                   [FNCRead(dst, FNCOuterLimit) isEqual:raw]);
      FSCE1Require(lstat(path(@"candidate-key-composite.enc").fileSystemRepresentation, &absent) !=
                       0 &&
                   errno == ENOENT);
      return;
    }
    FSCE1Require(staged && [staged isEqual:raw]);
    validateInitialComposite(raw);
    FNCDirectory(c, YES);
    struct stat source, from, to;
    NSString *src = path(@"candidate-key-composite.enc"), *dst = FNCPath(c, @"outer.prepare");
    FSCE1Require(lstat(src.fileSystemRepresentation, &source) == 0 && S_ISREG(source.st_mode) &&
                 source.st_nlink == 1 && source.st_uid == geteuid() && !(source.st_mode & 0077));
    FSCE1Require(lstat(root.fileSystemRepresentation, &from) == 0 &&
                 lstat(FNCRoot(c).fileSystemRepresentation, &to) == 0 && S_ISDIR(from.st_mode) &&
                 S_ISDIR(to.st_mode) && from.st_dev == to.st_dev && from.st_uid == geteuid() &&
                 to.st_uid == geteuid() && (from.st_mode & 0777) == 0700 &&
                 (to.st_mode & 0777) == 0700);
    auto sameParents = [&]() {
      FMCCheckDirectory(root, NO);
      FMCCheckDirectory(FNCRoot(c), NO);
      struct stat a, b;
      FSCE1Require(lstat(root.fileSystemRepresentation, &a) == 0 &&
                   lstat(FNCRoot(c).fileSystemRepresentation, &b) == 0 && S_ISDIR(a.st_mode) &&
                   S_ISDIR(b.st_mode) && a.st_dev == from.st_dev && a.st_ino == from.st_ino &&
                   a.st_uid == from.st_uid && (a.st_mode & 0777) == 0700 && b.st_dev == to.st_dev &&
                   b.st_ino == to.st_ino && b.st_uid == to.st_uid && (b.st_mode & 0777) == 0700);
    };
    sameParents();
    FSCE1Require(rename(src.fileSystemRepresentation, dst.fileSystemRepresentation) == 0);
    cut(@"c:promotion-rename");
    sameParents();
    sameParents();
    FMCSync(root);
    cut(@"c:promotion-source-fsync");
    sameParents();
    sameParents();
    FMCSync(FNCRoot(c));
    cut(@"c:promotion-target-fsync");
    sameParents();
    struct stat target;
    FSCE1Require(lstat(dst.fileSystemRepresentation, &target) == 0 &&
                 target.st_dev == source.st_dev && target.st_ino == source.st_ino &&
                 [FNCRead(dst, FNCOuterLimit) isEqual:raw]);
    FSCE1Require(lstat(src.fileSystemRepresentation, &target) != 0 && errno == ENOENT);
  }
  // Recovery requires exact authenticated bytes from the caller's already
  // verified P/OS-latch context. Never adopts a temp just by filename/mtime.
  void recoverExactTemp(NSString *kind, NSData *expected) {
    expected = [expected copy];
    FSCE1Require([@[ @"p", @"r", @"c" ] containsObject:kind]);
    guard();
    NSString *name = [kind isEqual:@"p"]   ? @"candidate-key-intent.enc"
                     : [kind isEqual:@"r"] ? @"candidate-key-binding.enc"
                                           : @"candidate-key-composite.enc";
    NSUInteger cap = [kind isEqual:@"p"]   ? FSCE1IntentLimit
                     : [kind isEqual:@"r"] ? FSCE1BindingLimit
                                           : FNCOuterLimit;
    NSData *c = [kind isEqual:@"c"] ? expected : stagedComposite();
    NSDictionary *plan = validateInitialComposite(c);
    if ([kind isEqual:@"p"])
      pMapsC(intent(expected), plan, c);
    else if ([kind isEqual:@"r"]) {
      NSData *pRaw = intentBytes();
      FSCE1Require(pRaw != nil);
      NSDictionary *p = intent(pRaw);
      pMapsC(p, plan, c);
      rMapsP(binding(expected), p, pRaw);
    }
    FSCE1Require(requiredPeak(c) <= FNCDiskLimit);
    NSData *existing = FNCRead(path(name), cap);
    if (existing) {
      FSCE1Require([existing isEqual:expected]);
      syncExactFormal(name, expected, cap, kind);
      return;
    }
    NSMutableArray *matching = [NSMutableArray new];
    for (NSString *temp in temps())
      if ([temp hasPrefix:[FSCE1TempPrefix stringByAppendingFormat:@"%@-", kind]])
        [matching addObject:temp];
    FSCE1Require(matching.count == 1 && [FNCRead(path(matching[0]), cap) isEqual:expected]);
    // A prior full write with a failed/unknown fsync must be made durable on
    // this retry before rename. Never treats mere readable cache as durable.
    int fd = open(path(matching[0]).fileSystemRepresentation, O_RDWR | O_NOFOLLOW | O_NONBLOCK);
    struct stat s;
    FSCE1Require(fd >= 0);
    @try {
      FSCE1Require(fstat(fd, &s) == 0 && S_ISREG(s.st_mode) && s.st_nlink == 1 &&
                   s.st_uid == geteuid() && !(s.st_mode & 0077) && fsync(fd) == 0);
    } @finally {
      close(fd);
    }
    FSCE1Require([FNCRead(path(matching[0]), cap) isEqual:expected] &&
                 rename(path(matching[0]).fileSystemRepresentation,
                        path(name).fileSystemRepresentation) == 0);
    FMCSync(root);
    FSCE1Require([FNCRead(path(name), cap) isEqual:expected]);
  }
};
