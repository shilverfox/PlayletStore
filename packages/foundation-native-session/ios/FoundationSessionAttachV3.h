#pragma once
#import "FoundationSessionHostInternal.h"
#import "FoundationSessionCandidateEnrollmentPublicationV1.h"
#import "FoundationSessionBusinessReducerV3.h"

// Native-private typed ordinary attach plan. Include after the original FS*
// helpers. No bridge, automatic enrollment, arbitrary JSON writer or readiness.
static NSString *const FSAV3Purpose = @"session-schema3-attach-v1";
static NSString *const FSAV3File = @"session-attach-prepare.enc";
static NSString *const FSAV3TempPrefix = @".foundation-session-attach-";
static const NSUInteger FSAV3Limit = 2097152, FSAV3MetadataLimit = 16384;
static NSString *FSAV3ActualPurpose(BOOL business) {
  return business ? @"session-schema3-business-v1" : FSAV3Purpose;
}
static NSString *FSAV3ActualFile(BOOL business) {
  return business ? @"session-business-prepare.enc" : FSAV3File;
}
static NSString *FSAV3ActualTemp(BOOL business) {
  return business ? @".foundation-session-business-" : FSAV3TempPrefix;
}
static NSUInteger FSAV3BodyLimit(BOOL business) {
  return business ? 4194304 : FSAV3Limit;
}
static BOOL FSAV3HasWitness(NSString *root, BOOL business) {
  for (NSString *name in [NSFileManager.defaultManager contentsOfDirectoryAtPath:root error:nil])
    if ([name hasPrefix:business ? @"session-business-prepare" : @"session-attach-prepare"] ||
        [name hasPrefix:FSAV3ActualTemp(business)])
      return YES;
  return NO;
}
static void FSAV3Require(BOOL ok) {
  if (!ok)
    @throw [NSException exceptionWithName:@"FoundationSessionAttachV3"
                                   reason:@"E_SESSION_UNAVAILABLE"
                                 userInfo:nil];
}
static NSData *FSAV3AAD(NSString *app, NSString *installation, NSString *tx, BOOL business = NO) {
  FSAV3Require(FSCK1Id(app) && FSCK1Hex(installation) && FSCK1UUID(tx));
  return [[NSString stringWithFormat:@"%@\n%@\n%@\nsession\n%@", FSAV3ActualPurpose(business), app,
                                     installation, tx] dataUsingEncoding:NSUTF8StringEncoding];
}
static NSDictionary *FSAV3Payload(NSData *cipher, NSData *key) {
  FSAV3Require(cipher.length > 0 && cipher.length <= FSLimit && key.length == 32);
  NSError *e = nil;
  NSData *plain = [FSSessionCrypto open:cipher key:key aad:FSAAD(FSHash(key)) error:&e];
  FSAV3Require(plain && e == nil);
  return FSC3Decode(plain, NSBundle.mainBundle.bundleIdentifier, FSHash(key));
}
static NSString *FSAV3Facts(NSDictionary *payload, NSString *app, NSString *installation) {
  // Validate ORIGINAL native numbers before copying/serialization; top-level
  // fence and refresh are the only fields excluded from the immutable facts.
  FSC3Validate(payload, app, installation);
  NSMutableDictionary *facts = [payload mutableCopy];
  [facts removeObjectsForKeys:@[ @"fence", @"refresh" ]];
  return FSHash(FSC3JSON(facts));
}
static NSData *FSAV3InnerEnvelope(FMCConfig &c, NSDictionary *plan) {
  NSUInteger nodes = 0;
  FNCValidateNumbers(plan, 0, &nodes);
  NSData *clear = FMCJSON(plan, FMCJournalLimit),
         *sealed = c.seal(clear, FMCAAD(c, plan[@"transactionId"]));
  FSAV3Require(sealed && sealed.length <= FMCJournalLimit);
  return FMCJSON(
      @{
        @"formatVersion" : @1,
        @"transactionId" : plan[@"transactionId"],
        @"cipher" : [sealed base64EncodedStringWithOptions:0]
      },
      FMCJournalLimit);
}
static void FSAV3Shape(NSDictionary *value, NSString *root, NSData *key, BOOL business = NO) {
  NSUInteger nodes = 0;
  FNCValidateNumbers(value, 0, &nodes);
  NSMutableArray *fields = [@[
    @"formatVersion", @"purpose", @"appId", @"installation", @"transactionId", @"beforeFence",
    @"beforeRefresh", @"immutableFactsDigest", @"sourceFloors", @"inner"
  ] mutableCopy];
  if (business)
    [fields addObjectsFromArray:@[ @"sourceCipher", @"request" ]];
  FSCK1Exact(value, fields);
  NSString *app = NSBundle.mainBundle.bundleIdentifier, *installation = FSHash(key),
           *tx = value[@"transactionId"];
  FSAV3Require(key.length == 32 && FSCK1UInt(value[@"formatVersion"]) == 1 &&
               [value[@"purpose"] isEqual:FSAV3ActualPurpose(business)] &&
               [value[@"appId"] isEqual:app] && [value[@"installation"] isEqual:installation] &&
               FSCK1UUID(tx) && FSCK1Hex(value[@"immutableFactsDigest"]));
  NSDictionary *before = value[@"beforeFence"];
  FSLV3Fence(before);
  FSAV3Require([before[@"installation"] isEqual:installation] &&
               FSCK1UInt(before[@"revision"]) < FSMax);
  id refresh = value[@"beforeRefresh"];
  if (refresh != NSNull.null) {
    FSCK1Exact(refresh, @[ @"ticket", @"deadline", @"bootId", @"realmId" ]);
    for (NSString *k in @[ @"ticket", @"bootId", @"realmId" ])
      FSAV3Require(FSCK1Id(refresh[k]));
    FSCK1UInt(refresh[@"deadline"]);
  }
  NSDictionary *source = value[@"sourceFloors"];
  FSCK1Exact(source, @[ @"platform", @"sessionProtected", @"sessionFileAnchor" ]);
  FSAV3Require([source[@"platform"] isEqual:@"ios"] && source[@"sessionProtected"] != NSNull.null);
  NSDictionary *protectedFloor = source[@"sessionProtected"];
  FSCK1Exact(protectedFloor, @[ @"formatVersion", @"version", @"digest", @"transactionId" ]);
  FSAV3Require(FSCK1UInt(protectedFloor[@"formatVersion"]) == 1 &&
               FSCK1UInt(protectedFloor[@"version"]) > 0 &&
               FSCK1UInt(protectedFloor[@"version"]) < FSMax &&
               FSCK1Hex(protectedFloor[@"digest"]) &&
               ([protectedFloor[@"transactionId"] isKindOfClass:NSString.class] &&
                [protectedFloor[@"transactionId"] length] == 36 &&
                [[NSUUID alloc] initWithUUIDString:protectedFloor[@"transactionId"]] != nil));
  NSDictionary *anchor = FSValidateAnchor(FSJSON(source[@"sessionFileAnchor"]), key, installation);
  FSAV3Require([anchor[@"phase"] isEqual:@"committed"] &&
               [anchor[@"revision"] isEqual:before[@"revision"]] &&
               [anchor[@"digest"] isEqual:protectedFloor[@"digest"]]);
  FSP3Store store(root, key);
  FMCConfig c = store.configForEnrollmentStableSuccessor();
  NSDictionary *inner = value[@"inner"],
               *checked = FMCDecodePreparedShape(c, FSAV3InnerEnvelope(c, inner));
  FSAV3Require([checked isEqual:inner] && [inner[@"transactionId"] isEqual:tx] &&
               ![tx isEqual:protectedFloor[@"transactionId"]]);
  NSArray *rows = inner[@"floors"];
  FSAV3Require(
      [inner[@"beforeCipherHash"] isEqual:protectedFloor[@"digest"]] &&
      [rows[0][@"before"] isEqual:FMCBinding(protectedFloor)] &&
      [rows[0][@"after"][@"version"] unsignedLongLongValue] ==
          FSCK1UInt(protectedFloor[@"version"]) + 1 &&
      [rows[1][@"before"]
          isEqual:@{@"version" : before[@"revision"], @"digest" : inner[@"beforeCipherHash"]}]);
  NSData *candidate = FNCBase64(inner[@"candidateCipher"], FSLimit);
  NSDictionary *target = FSAV3Payload(candidate, key), *after = target[@"fence"];
  if (!business) {
    for (NSString *k in @[ @"installation", @"environment", @"generation" ])
      FSAV3Require([before[k] isEqual:after[k]]);
    FSAV3Require(FSCK1UInt(after[@"revision"]) == FSCK1UInt(before[@"revision"]) + 1 &&
                 ![before[@"bootId"] isEqual:after[@"bootId"]] &&
                 ![before[@"realmId"] isEqual:after[@"realmId"]] &&
                 target[@"refresh"] == NSNull.null &&
                 [FSAV3Facts(target, app, installation) isEqual:value[@"immutableFactsDigest"]]);
    if (refresh != NSNull.null)
      FSAV3Require([target[@"phase"] isEqual:@"authenticated"] &&
                   target[@"pending"] == NSNull.null);
  } else {
    NSData *sourceCipher = FNCBase64(value[@"sourceCipher"], FSLimit);
    FSAV3Require([FSHash(sourceCipher) isEqual:inner[@"beforeCipherHash"]]);
    NSDictionary *original = FSAV3Payload(sourceCipher, key);
    FSAV3Require([original[@"fence"] isEqual:before] &&
                 [FSAV3Facts(original, app, installation) isEqual:value[@"immutableFactsDigest"]]);
    NSDictionary *reduced =
        FSBV3ApplyBusiness(original, value[@"request"], app, installation, ^NSString * {
          return target[@"pending"][@"ticket"];
        });
    FSAV3Require([reduced[@"changed"] boolValue] && [reduced[@"payload"] isEqual:target]);
  }
  c.validateCandidate(candidate, rows);
  NSMutableDictionary *metadata = FSP3Clone(value);
  [metadata[@"inner"] removeObjectForKey:@"candidateCipher"];
  if (business) {
    [metadata removeObjectForKey:@"sourceCipher"];
    [metadata[@"request"] removeObjectForKey:@"head"];
  }
  FSCE1Canonical(metadata, business ? 65536 : FSAV3MetadataLimit);
}
static NSData *FSAV3Seal(NSDictionary *value, NSString *root, NSData *key, BOOL business = NO) {
  NSData *plain = FSCE1Canonical(value, FSAV3BodyLimit(business));
  NSDictionary *body = FSCE1Parse(plain, FSAV3BodyLimit(business));
  FSAV3Shape(body, root, key, business);
  NSError *e = nil;
  NSData *cipher = [FSSessionCrypto
       seal:plain
        key:key
        aad:FSAV3AAD(body[@"appId"], body[@"installation"], body[@"transactionId"], business)
      error:&e];
  FSAV3Require(cipher && e == nil);
  return FSCE1Canonical(
      @{
        @"formatVersion" : @1,
        @"transactionId" : body[@"transactionId"],
        @"cipher" : [cipher base64EncodedStringWithOptions:0]
      },
      FSAV3BodyLimit(business));
}
static NSDictionary *FSAV3Open(NSData *raw, NSString *root, NSData *key, BOOL business = NO) {
  NSDictionary *envelope = FSCE1Parse(raw, FSAV3BodyLimit(business));
  FSCK1Exact(envelope, @[ @"formatVersion", @"transactionId", @"cipher" ]);
  FSAV3Require(FSCK1UInt(envelope[@"formatVersion"]) == 1 && FSCK1UUID(envelope[@"transactionId"]));
  NSError *e = nil;
  NSData *plain = [FSSessionCrypto open:FNCBase64(envelope[@"cipher"], FSAV3BodyLimit(business))
                                    key:key
                                    aad:FSAV3AAD(NSBundle.mainBundle.bundleIdentifier, FSHash(key),
                                                 envelope[@"transactionId"], business)
                                  error:&e];
  FSAV3Require(plain && e == nil);
  NSDictionary *body = FSCE1Parse(plain, FSAV3BodyLimit(business));
  FSAV3Require([body[@"transactionId"] isEqual:envelope[@"transactionId"]]);
  FSAV3Shape(body, root, key, business);
  return body;
}
static NSDictionary *FSAV3Build(NSString *root, NSData *key, NSString *nativeBoot,
                                NSString *nativeRealm) {
  // Caller holds Boot -> Session and has validated nativeBoot via BootCurrent;
  // realm is a once-per-instance native UUID. This helper has no React caller.
  FSAV3Require(FSCK1Id(nativeBoot) && FSCK1Id(nativeRealm));
  FSP3Store store(root, key);
  FMCConfig c = store.configForEnrollmentStableSuccessor();
  FSAV3Require(!FMCRead(FMCJournalPath(c), FMCJournalLimit) &&
               !FNCRead([root stringByAppendingPathComponent:FSAV3File], FSAV3Limit));
  for (NSString *name in [NSFileManager.defaultManager contentsOfDirectoryAtPath:root error:nil])
    FSAV3Require(![name hasPrefix:FSAV3TempPrefix]);
  NSData *beforeRaw = c.readActive();
  c.validateStable(beforeRaw);
  NSDictionary *before = FSAV3Payload(beforeRaw, key);
  FSAV3Require(![nativeBoot isEqual:before[@"fence"][@"bootId"]] &&
               ![nativeRealm isEqual:before[@"fence"][@"realmId"]] &&
               FSCK1UInt(before[@"fence"][@"revision"]) < FSMax);
  NSMutableDictionary *target = FSP3Clone(before);
  target[@"fence"][@"bootId"] = [nativeBoot copy];
  target[@"fence"][@"realmId"] = [nativeRealm copy];
  target[@"fence"][@"revision"] = @(FSCK1UInt(before[@"fence"][@"revision"]) + 1);
  target[@"refresh"] = NSNull.null;
  NSData *encoded = FSC3Encode(target, NSBundle.mainBundle.bundleIdentifier, FSHash(key));
  NSError *e = nil;
  NSData *candidate = [FSSessionCrypto seal:encoded key:key aad:FSAAD(FSHash(key)) error:&e];
  FSAV3Require(candidate && candidate.length <= FSLimit && e == nil);
  NSDictionary *prior = FSCommitFloor(FSHash(key));
  FSAV3Require(prior && FSCK1UInt(prior[@"version"]) < FSMax);
  NSString *tx = NSUUID.UUID.UUIDString.lowercaseString;
  NSArray *rows = @[
    @{
      @"name" : @"session-protected",
      @"before" : FMCBinding(prior),
      @"after" : @{@"version" : @(FSCK1UInt(prior[@"version"]) + 1), @"digest" : FSHash(candidate)}
    },
    @{
      @"name" : @"session-file-anchor",
      @"before" : @{@"version" : before[@"fence"][@"revision"], @"digest" : FSHash(beforeRaw)},
      @"after" : @{@"version" : target[@"fence"][@"revision"], @"digest" : FSHash(candidate)}
    }
  ];
  NSDictionary *inner = @{
    @"formatVersion" : @1,
    @"transactionId" : tx,
    @"domain" : @"session",
    @"appId" : NSBundle.mainBundle.bundleIdentifier,
    @"installation" : FSHash(key),
    @"beforeCipherHash" : FSHash(beforeRaw),
    @"candidateHash" : FSHash(candidate),
    @"candidateCipher" : [candidate base64EncodedStringWithOptions:0],
    @"floors" : rows
  };
  NSDictionary *body = @{
    @"formatVersion" : @1,
    @"purpose" : FSAV3Purpose,
    @"appId" : NSBundle.mainBundle.bundleIdentifier,
    @"installation" : FSHash(key),
    @"transactionId" : tx,
    @"beforeFence" : before[@"fence"],
    @"beforeRefresh" : before[@"refresh"],
    @"immutableFactsDigest" : FSAV3Facts(before, NSBundle.mainBundle.bundleIdentifier, FSHash(key)),
    @"sourceFloors" : @{
      @"platform" : @"ios",
      @"sessionProtected" : prior,
      @"sessionFileAnchor" : FSParse(FSRead([root stringByAppendingPathComponent:@"anchor.json"]))
    },
    @"inner" : inner
  };
  FSAV3Shape(body, root, key);
  FSPValidatePreparedSourceFloors(root, key, body[@"sourceFloors"], inner);
  FSAV3InnerEnvelope(c, inner);
  FSAV3Seal(body, root, key);
  return FSP3Clone(body);
}

// A read-only vector verifier; no recovery, GC or stable-only precondition.
// The argument must be the already authenticated durable witness, not JS JSON.
static void FSAV3Position(NSDictionary *body, NSString *root, NSData *key, BOOL business = NO) {
  body = FSCE1Parse(FSCE1Canonical(body, FSAV3BodyLimit(business)), FSAV3BodyLimit(business));
  FSAV3Shape(body, root, key, business);
  FSP3Store store(root, key);
  FMCConfig c = store.configForEnrollmentStableSuccessor();
  NSDictionary *inner = body[@"inner"];
  NSData *wal = FMCRead(FMCJournalPath(c), FMCJournalLimit);
  if (wal)
    FSAV3Require([FMCDecodePreparedShape(c, wal) isEqual:inner]);
  FSPValidatePreparedSourceFloors(root, key, body[@"sourceFloors"], inner);
  BOOL after = NO, before = NO;
  FSCR1Position(c, inner, &after, &before);
  if (!after) {
    NSDictionary *active = FSAV3Payload(c.readActive(), key);
    FSAV3Require(
        [active[@"fence"] isEqual:body[@"beforeFence"]] &&
        [active[@"refresh"] isEqual:body[@"beforeRefresh"]] &&
        [FSAV3Facts(active, c.appId, c.installation) isEqual:body[@"immutableFactsDigest"]]);
    if (before)
      c.validateStable(c.readActive());
  } else if (!wal)
    c.validateStable(c.readActive());
}

static void FSAV3Cut(NSString *phase) {
#ifdef FOUNDATION_SESSION_ATTACH_V3_TEST_CUT
  FOUNDATION_SESSION_ATTACH_V3_TEST_CUT(phase);
#endif
}
// Exact witness persistence; no Session lock acquisition and no OS-key creation.
// Caller owns Boot -> Session; final authority is a separate provider action.
class FSAV3Files {
  NSString *root;
  BOOL business;
  NSData *key;
  struct stat parent, assetParent;
  NSString *path(NSString *name) {
    return [root stringByAppendingPathComponent:name];
  }
  void check() {
    FMCCheckDirectory(root, NO);
    NSString *engine = [root stringByAppendingPathComponent:@"network-legacy-v3"];
    FMCCheckDirectory(engine, NO);
    struct stat a;
    FSAV3Require(lstat(engine.fileSystemRepresentation, &a) == 0 && S_ISDIR(a.st_mode) &&
                 a.st_dev == assetParent.st_dev && a.st_ino == assetParent.st_ino &&
                 a.st_uid == assetParent.st_uid && (a.st_mode & 0777) == 0700);
    struct stat s;
    FSAV3Require(lstat(root.fileSystemRepresentation, &s) == 0 && S_ISDIR(s.st_mode) &&
                 s.st_dev == parent.st_dev && s.st_ino == parent.st_ino &&
                 s.st_uid == parent.st_uid && (s.st_mode & 0777) == 0700 &&
                 [FNCRead(path(@"installation.secret"), 32) isEqual:key] &&
                 [FNCRead(path(@"bootstrap.marker"), 64)
                     isEqual:[@"foundation-session-v2" dataUsingEncoding:NSUTF8StringEncoding]]);
  }
  NSArray *temps() {
    check();
    NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:root error:nil];
    FSAV3Require(names != nil);
    NSMutableArray *out = [NSMutableArray new];
    for (NSString *name in names) {
      if ([name hasPrefix:business ? @"session-business-prepare" : @"session-attach-prepare"])
        FSAV3Require([name isEqual:FSAV3ActualFile(business)]);
      if ([name hasPrefix:FSAV3ActualTemp(business)]) {
        FSAV3Require([name hasSuffix:@".part"] &&
                     name.length == FSAV3ActualTemp(business).length + 36 + 5);
        NSString *tx = [name substringWithRange:NSMakeRange(FSAV3ActualTemp(business).length, 36)];
        FSAV3Require(FSCK1UUID(tx));
        FNCRead(path(name), FSAV3BodyLimit(business));
        [out addObject:name];
        FSAV3Require(out.count == 1);
      }
    }
    return out;
  }
  int syncFD(NSString *phase, int fd) {
#ifdef FOUNDATION_SESSION_ATTACH_V3_TEST_FSYNC
    return FOUNDATION_SESSION_ATTACH_V3_TEST_FSYNC(phase, fd);
#else
    return fsync(fd);
#endif
  }
  void syncRoot(NSString *phase) {
    check();
    int fd = open(root.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    FSAV3Require(fd >= 0);
    @try {
      struct stat s;
      FSAV3Require(fstat(fd, &s) == 0 && S_ISDIR(s.st_mode) && s.st_dev == parent.st_dev &&
                   s.st_ino == parent.st_ino && s.st_uid == parent.st_uid &&
                   (s.st_mode & 0777) == 0700);
      FSAV3Require(syncFD(phase, fd) == 0);
    } @finally {
      FSAV3Require(close(fd) == 0);
    }
    FSAV3Cut(phase);
    check();
  }
  void syncFile(NSString *name, NSData *raw, NSString *phase) {
    check();
    NSString *file = path(name);
    int fd = open(file.fileSystemRepresentation, O_RDWR | O_NOFOLLOW | O_NONBLOCK);
    FSAV3Require(fd >= 0);
    struct stat before, after;
    @try {
      FSAV3Require(fstat(fd, &before) == 0 && S_ISREG(before.st_mode) &&
                   before.st_uid == geteuid() && before.st_nlink == 1 && !(before.st_mode & 0077) &&
                   [FNCRead(file, FSAV3BodyLimit(business)) isEqual:raw]);
      FSAV3Require(syncFD(phase, fd) == 0);
    } @finally {
      FSAV3Require(close(fd) == 0);
    }
    check();
    FSAV3Require(lstat(file.fileSystemRepresentation, &after) == 0 &&
                 before.st_dev == after.st_dev && before.st_ino == after.st_ino &&
                 [FNCRead(file, FSAV3BodyLimit(business)) isEqual:raw]);
    FSAV3Cut(phase);
  }

public:
  FSAV3Files(NSString *existingRoot, NSData *existingKey, BOOL businessMode = NO)
      : root([existingRoot copy]), business(businessMode), key([existingKey copy]) {
    FMCCheckDirectory(root, NO);
    FSAV3Require(key.length == 32 && lstat(root.fileSystemRepresentation, &parent) == 0 &&
                 S_ISDIR(parent.st_mode) && parent.st_uid == geteuid() &&
                 (parent.st_mode & 0777) == 0700);
    NSString *engine = [root stringByAppendingPathComponent:@"network-legacy-v3"];
    FMCCheckDirectory(engine, NO);
    FSAV3Require(lstat(engine.fileSystemRepresentation, &assetParent) == 0 &&
                 S_ISDIR(assetParent.st_mode) && assetParent.st_dev == parent.st_dev &&
                 assetParent.st_uid == geteuid() && (assetParent.st_mode & 0777) == 0700);
    check();
  }
  NSData *read() {
    check();
    NSData *formal = FNCRead(path(FSAV3ActualFile(business)), FSAV3BodyLimit(business));
    NSArray *pending = temps();
    FSAV3Require(!(formal && pending.count));
    NSData *raw = formal          ? formal
                  : pending.count ? FNCRead(path(pending[0]), FSAV3BodyLimit(business))
                                  : nil;
    if (raw) {
      NSDictionary *body = FSAV3Open(raw, root, key, business);
      if (pending.count)
        FSAV3Require(
            [pending[0] isEqual:[NSString stringWithFormat:@"%@%@.part", FSAV3ActualTemp(business),
                                                           body[@"transactionId"]]]);
    }
    return raw;
  }
  uint64_t requiredPeak(NSData *input) {
    NSData *raw = [input copy];
    NSDictionary *body = FSAV3Open(raw, root, key, business);
    FSAV3Position(body, root, key, business);
    uint64_t other = FNCFileBytes(root, 0);
    NSMutableSet *deduct = [NSMutableSet new];
    auto admit = [&](NSString *file, NSData *bytes) {
      if (bytes) {
        FSAV3Require(![deduct containsObject:file] && other >= bytes.length);
        [deduct addObject:file];
        other -= bytes.length;
      }
    };
    FSCE1Sidecars p(root, key);
    NSDictionary *maps = p.formalBindingMappings();
    admit(path(@"candidate-key-intent.enc"), maps[@"intentBytes"]);
    admit(path(@"candidate-key-binding.enc"), maps[@"bindingBytes"]);
    NSData *existing = read();
    if (existing)
      FSAV3Require([existing isEqual:raw]);
    NSData *formal = FNCRead(path(FSAV3ActualFile(business)), FSAV3BodyLimit(business));
    admit(path(FSAV3ActualFile(business)), formal);
    for (NSString *temp in temps()) {
      NSData *v = FNCRead(path(temp), FSAV3BodyLimit(business));
      FSAV3Require([v isEqual:raw]);
      admit(path(temp), v);
    }
    FSP3Store store(root, key);
    FMCConfig c = store.configForEnrollmentStableSuccessor();
    NSData *inner = FMCRead(FMCJournalPath(c), FMCJournalLimit);
    if (inner) {
      FSAV3Require([FMCDecodePreparedShape(c, inner) isEqual:body[@"inner"]]);
      admit(FMCJournalPath(c), inner);
    }
    // Authenticate anchor/marker roles before deduction. Reserve BOTH the
    // maximum formal and next temp representation: revision 9 -> 10 can grow
    // the formal, so counting only the old formal would understate a later cut.
    NSDictionary *after = body[@"inner"][@"floors"][1][@"after"];
    NSDictionary *pending =
                     FSAnchor(key, FSHash(key), after[@"version"], after[@"digest"], @"pending"),
                 *committed =
                     FSAnchor(key, FSHash(key), after[@"version"], after[@"digest"], @"committed");
    NSData *anchorRaw = FNCRead(path(@"anchor.json"), 4096);
    FSAV3Require(anchorRaw != nil);
    FSValidateAnchor(anchorRaw, key, FSHash(key));
    NSDictionary *actualAnchor = FSParse(anchorRaw);
    FSAV3Require([actualAnchor isEqual:body[@"sourceFloors"][@"sessionFileAnchor"]] ||
                 [actualAnchor isEqual:pending] || [actualAnchor isEqual:committed]);
    NSUInteger anchorTemp = MAX(FSJSON(pending).length, FSJSON(committed).length),
               anchorFormal =
                   MAX(anchorRaw.length,
                       MAX(FSJSON(body[@"sourceFloors"][@"sessionFileAnchor"]).length, anchorTemp));
    admit(path(@"anchor.json"), anchorRaw);
    NSData *marker = [@"foundation-session-commit-v3" dataUsingEncoding:NSUTF8StringEncoding],
           *actualMarker = FNCRead(path(@"commit-v3.marker"), 64);
    if (actualMarker) {
      FSAV3Require([actualMarker isEqual:marker]);
      admit(path(@"commit-v3.marker"), actualMarker);
    }
    return other + FSCE1PRReserve + (uint64_t)raw.length + FMCJournalLimit + anchorFormal +
           anchorTemp + 2 * (uint64_t)marker.length;
  }
  void persistExact(NSData *input) {
    NSData *raw = [input copy];
    NSDictionary *body = FSAV3Open(raw, root, key, business);
    FSAV3Require(requiredPeak(raw) <= FNCDiskLimit);
    NSString *tmp =
        [NSString stringWithFormat:@"%@%@.part", FSAV3ActualTemp(business), body[@"transactionId"]];
    NSData *existing = read();
    if (existing)
      FSAV3Require([existing isEqual:raw]);
    if (FNCRead(path(FSAV3ActualFile(business)), FSAV3BodyLimit(business))) {
      syncFile(FSAV3ActualFile(business), raw, @"witness-formal-file-fsync");
      syncRoot(@"witness-formal-directory-fsync");
      return;
    }
    if (!existing) {
      int fd =
          open(path(tmp).fileSystemRepresentation, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
      FSAV3Require(fd >= 0);
      @try {
        NSUInteger offset = 0;
        while (offset < raw.length) {
          ssize_t n;
#ifdef FOUNDATION_SESSION_ATTACH_V3_TEST_WRITE
          n = FOUNDATION_SESSION_ATTACH_V3_TEST_WRITE(fd, (const uint8_t *)raw.bytes + offset,
                                                      raw.length - offset);
#else
          n = write(fd, (const uint8_t *)raw.bytes + offset, raw.length - offset);
#endif
          if (n < 0 && errno == EINTR)
            continue;
          FSAV3Require(n > 0);
          offset += (NSUInteger)n;
        }
        FSAV3Require(syncFD(@"witness-temp-file-fsync", fd) == 0);
        FSAV3Cut(@"witness-temp-file-fsync");
      } @finally {
        close(fd);
      }
    } else
      syncFile(tmp, raw, @"witness-temp-file-fsync");
    syncRoot(@"witness-temp-directory-fsync");
    check();
    FSAV3Require([FNCRead(path(tmp), FSAV3BodyLimit(business)) isEqual:raw]);
    int renamed;
#ifdef FOUNDATION_SESSION_ATTACH_V3_TEST_RENAME
    renamed = FOUNDATION_SESSION_ATTACH_V3_TEST_RENAME(path(tmp), path(FSAV3ActualFile(business)));
#else
    renamed = rename(path(tmp).fileSystemRepresentation,
                     path(FSAV3ActualFile(business)).fileSystemRepresentation);
#endif
    FSAV3Require(renamed == 0);
    FSAV3Cut(@"witness-rename");
    check();
    syncRoot(@"witness-directory-fsync");
    FSAV3Require([read() isEqual:raw]);
  }
  // Only after actual provider FINAL + exact stable target validation. No
  // default FMCRecover/temp-GC; unrelated ordinary temps are never removed.
  void collectExact(NSData *input) {
    NSData *raw = [input copy];
    NSDictionary *body = FSAV3Open(raw, root, key, business);
    FSAV3Position(body, root, key, business);
    FSP3Store store(root, key);
    FMCConfig c = store.configForEnrollmentStableSuccessor();
    FSAV3Require([c.readActive() isEqual:FNCBase64(body[@"inner"][@"candidateCipher"], FSLimit)]);
    c.validateStable(c.readActive());
    NSData *inner = FMCRead(FMCJournalPath(c), FMCJournalLimit);
    if (inner) {
      FSAV3Require([FMCDecodePreparedShape(c, inner) isEqual:body[@"inner"]]);
      check();
      FSAV3Require([FMCRead(FMCJournalPath(c), FMCJournalLimit) isEqual:inner]);
      FSAV3Require(unlink(FMCJournalPath(c).fileSystemRepresentation) == 0);
      FSAV3Cut(@"attach-inner-unlinked");
    }
    syncRoot(@"attach-inner-gc-directory-fsync");
    NSArray *pending = temps();
    FSAV3Require(pending.count == 0);
    NSData *formal = FNCRead(path(FSAV3ActualFile(business)), FSAV3BodyLimit(business));
    if (formal) {
      FSAV3Require([formal isEqual:raw]);
      check();
      FSAV3Require(
          [FNCRead(path(FSAV3ActualFile(business)), FSAV3BodyLimit(business)) isEqual:raw]);
      FSAV3Require(unlink(path(FSAV3ActualFile(business)).fileSystemRepresentation) == 0);
      FSAV3Cut(@"attach-witness-unlinked");
    }
    syncRoot(@"attach-witness-gc-directory-fsync");
    FSAV3Require(!read() && !FMCRead(FMCJournalPath(c), FMCJournalLimit));
  }
  void syncAbsentAfterStable() {
    check();
    FSAV3Require(!read() && !FMCRead(path(@"metadata-prepare.enc"), FMCJournalLimit));
    syncRoot(@"attach-absent-cleanup-directory-fsync");
  }
};

static NSData *FSAV3Tag(NSString *hex) {
  FSAV3Require(FSCK1Hex(hex));
  NSMutableData *tag = [NSMutableData dataWithLength:32];
  for (NSUInteger i = 0; i < 32; i++) {
    unsigned byte = 0;
    FSAV3Require([[NSScanner scannerWithString:[hex substringWithRange:NSMakeRange(i * 2, 2)]]
        scanHexInt:&byte]);
    ((uint8_t *)tag.mutableBytes)[i] = (uint8_t)byte;
  }
  return tag;
}
static NSDictionary *FSAV3FinalLatch(NSDictionary *maps, NSString *app, NSString *installation) {
  NSDictionary *p = maps[@"intent"], *r = maps[@"binding"];
  id source = p[@"source"][@"fullFloors"][@"sessionProtected"];
  uint64_t v = source == NSNull.null ? 0 : FSCK1UInt(source[@"version"]);
  FSAV3Require(v < FSMax);
  NSDictionary *floor = @{
    @"formatVersion" : @1,
    @"version" : @(v + 1),
    @"digest" : r[@"sessionCandidateCipherHash"],
    @"transactionId" : r[@"sessionTransactionId"]
  };
  return FSCK1DecodeLatch(FSCK1EncodeLatch(
                              @{
                                @"formatVersion" : @1,
                                @"purpose" : @"session-candidate-key-latch-v1",
                                @"appId" : app,
                                @"installation" : installation,
                                @"enrollmentTransactionId" : p[@"enrollmentTransactionId"],
                                @"planCipherHash" : FSHash(maps[@"intentBytes"]),
                                @"bound" : @{@"bindingCipherHash" : FSHash(maps[@"bindingBytes"])},
                                @"final" : @{
                                  @"bindingCipherHash" : FSHash(maps[@"bindingBytes"]),
                                  @"sessionTransactionId" : r[@"sessionTransactionId"],
                                  @"sessionCandidateCipherHash" : r[@"sessionCandidateCipherHash"],
                                  @"targetCommitFloor" : floor
                                }
                              },
                              app),
                          app);
}
// One live bridge instance owns this native-only slot. No field is supplied
// by React; it is bound before a durable witness write and retained on errors.
class FSAV3NativeAttempt {
  friend class FSAV3Store;
  NSString *app = nil, *installation = nil, *boot = nil, *environment = nil, *realm = nil;
  NSData *raw = nil;
  NSDictionary *beforeFence = nil, *targetFence = nil, *targetProtected = nil;
  NSString *transactionId = nil, *candidateHash = nil;
  BOOL completed = NO;

public:
  void checkScope(NSString *nativeBoot, NSString *nativeEnvironment) {
    if (boot)
      FSAV3Require([boot isEqual:nativeBoot] && [environment isEqual:nativeEnvironment]);
  }
  void checkBeforeRecovery(NSString *root, NSData *key, NSString *nativeBoot,
                           NSString *nativeEnvironment) {
    checkScope(nativeBoot, nativeEnvironment);
    if (!boot)
      return;
    FSAV3Require([app isEqual:NSBundle.mainBundle.bundleIdentifier] &&
                 [installation isEqual:FSHash(key)]);
    FSAV3Files files(root, key);
    NSData *durable = files.read();
    if (!transactionId) {
      FSAV3Require(!durable);
      return;
    }
    NSData *active = FSKeychainRead(installation);
    NSString *hash = FSHash(active);
    if (completed) {
      FSAV3Require(!durable && [hash isEqual:candidateHash] &&
                   [FSAV3Payload(active, key)[@"fence"] isEqual:targetFence]);
      return;
    }
    FSAV3Require(raw != nil);
    NSDictionary *body = FSAV3Open(raw, root, key);
    if (durable)
      FSAV3Require([durable isEqual:raw]);
    else
      FSAV3Require([hash isEqual:body[@"inner"][@"beforeCipherHash"]] ||
                   [hash isEqual:candidateHash]);
  }
};

// Native-private successor orchestrator. No business attach/capability is wired.
// All calls require the existing Boot -> Session OS locks, except read-only
// preBoot inspection while Boot's global writer gate is held. Provider callbacks
// only read/operate already-owned native providers; no upstream lock acquisition.
class FSAV3Store {
  NSString *root, *app, *installation;
  NSData *key;
  BOOL business;
  FSCE1Sidecars sidecars;
  FSP3Store store;
  FSAV3Files files;
  FSCK1Provider provider;
  void origin(NSDictionary *latch, NSDictionary *target, NSData *tag, NSDictionary *body) {
    FSAV3Require(!FSAV3HasWitness(root, !business));
    NSDictionary *maps = sidecars.formalBindingMappings(), *p = maps[@"intent"],
                 *r = maps[@"binding"];
    FSAV3Require([latch isEqual:FSAV3FinalLatch(maps, app, installation)] &&
                 [target isEqual:FSCE1PossessionTarget(r)] &&
                 [tag isEqual:FSAV3Tag(r[@"possessionTag"])]);
    FNCConfig bare{};
    bare.session = FSCommitConfig(root, key, installation, NO);
    FSAV3Require(!sidecars.stagedComposite() &&
                 !FNCRead(FNCPath(bare, @"outer.prepare"), FNCOuterLimit));
    FMCConfig c = store.configForEnrollmentStableSuccessor();
    NSDictionary *initial = latch[@"final"][@"targetCommitFloor"],
                 *actual = FSCommitFloor(installation);
    FSAV3Require(actual && FSCK1UInt(actual[@"version"]) >= FSCK1UInt(initial[@"version"]));
    if ([actual[@"version"] isEqual:initial[@"version"]])
      FSAV3Require([actual isEqual:initial] &&
                   [FSHash(c.readActive()) isEqual:latch[@"final"][@"sessionCandidateCipherHash"]]);
    NSDictionary *payload = FSAV3Payload(c.readActive(), key),
                 *ref = payload[@"networkHead"][@"references"][@"legacyNegative"];
    FSAV3Require((id)ref != NSNull.null &&
                 [ref[@"sourceSessionCipherHash"] isEqual:p[@"source"][@"sessionCipherHash"]] &&
                 [ref[@"sourceFloors"] isEqual:p[@"source"][@"fullFloors"]]);
    if (body) {
      NSDictionary *source = body[@"sourceFloors"][@"sessionProtected"];
      FSAV3Require(FSCK1UInt(source[@"version"]) >= FSCK1UInt(initial[@"version"]) &&
                   ![body[@"transactionId"] isEqual:latch[@"final"][@"sessionTransactionId"]]);
      if ([source[@"version"] isEqual:initial[@"version"]])
        FSAV3Require([source isEqual:initial] &&
                     [body[@"inner"][@"beforeCipherHash"]
                         isEqual:latch[@"final"][@"sessionCandidateCipherHash"]]);
      FSAV3Position(body, root, key, business);
    } else {
      FSAV3Require(!FMCRead(FMCJournalPath(c), FMCJournalLimit));
      c.validateStable(c.readActive());
    }
  }
  NSDictionary *expected() {
    return FSAV3FinalLatch(sidecars.formalBindingMappings(), app, installation);
  }
  NSDictionary *target() {
    return FSCE1PossessionTarget(sidecars.formalBindingMappings()[@"binding"]);
  }
  NSData *tag() {
    return FSAV3Tag(sidecars.formalBindingMappings()[@"binding"][@"possessionTag"]);
  }

public:
  FSAV3Store(NSString *existingRoot, NSData *existingKey, FSCK1BuildContext trustedBuild,
             BOOL businessMode = NO)
      : root([existingRoot copy]), app([NSBundle.mainBundle.bundleIdentifier copy]),
        installation(FSHash(existingKey)), key([existingKey copy]), business(businessMode),
        sidecars(existingRoot, existingKey), store(existingRoot, existingKey),
        files(existingRoot, existingKey, businessMode), provider(trustedBuild) {
    FSAV3Require([trustedBuild.appId isEqual:app] &&
                 [trustedBuild.installation isEqual:installation]);
  }
  // Fresh actual OS possession + exact permanent origin + full vector, no WAL
  // recovery/GC or stable-only read before legitimate pending vectors are known.
  BOOL inspectReadOnly() {
    NSData *raw = files.read();
    NSDictionary *body = raw ? FSAV3Open(raw, root, key, business) : nil;
    NSDictionary *latch = expected(), *t = target();
    NSData *h = tag();
    provider.verifyBoundPossession(t, h, latch, ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
      origin(v, p, mac, body);
      if (raw)
        FSAV3Require(files.requiredPeak(raw) <= FNCDiskLimit);
    });
    return raw != nil;
  }
  NSString *storageLease(NSDictionary *binding, NSDictionary *fence) {
    FSAV3Require(business && !files.read());
    return provider.storageLeaseCommitment(
        binding, target(), tag(), expected(), ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
          origin(v, p, mac, nil);
          NSDictionary *value = FSAV3Payload(FSKeychainRead(installation), key);
          NSMutableDictionary *life = FSLV3Copy(value[@"lifecycle"]);
          life[@"migration"] = NSNull.null;
          FSLV3Current(
              FSBV3Public(value), life,
              @{@"protocolVersion" : @3,
                @"identity" : binding[@"identity"],
                @"fence" : fence},
              app, installation, FSNow(),
              @{@"lifecycleBytes" : @65536}, value[@"pending"]);
          FSAV3Require([fence[@"bootId"] isEqual:binding[@"bootId"]] &&
                       [fence[@"realmId"] isEqual:binding[@"realmId"]] &&
                       [[NSSet setWithArray:[life[@"enrollment"] allKeys]]
                           isEqual:[NSSet setWithArray:FSLV3Domains()]]);
        });
  }
  NSDictionary *commitBusiness(NSDictionary * (^buildRequest)(NSDictionary *)) {
    FSAV3Require(business);
    recover();
    __block NSDictionary *reply = nil, *prepared = nil;
    NSDictionary *latch = expected(), *t = target();
    NSData *h = tag();
    provider.withFinalSessionSuccessor(
        latch, t, h,
        ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
          origin(v, p, mac, nil);
        },
        ^id {
          FSAV3Require(!files.read());
          FMCConfig c = store.configForEnrollmentStableSuccessor();
          NSData *beforeRaw = c.readActive();
          c.validateStable(beforeRaw);
          NSDictionary *before = FSAV3Payload(beforeRaw, key);
          NSDictionary *request = buildRequest(before);
          NSDictionary *result =
              FSBV3ApplyBusiness(before, request, app, installation, ^NSString * {
                return NSUUID.UUID.UUIDString;
              });
          reply = result[@"reply"];
          if (![result[@"changed"] boolValue])
            return @YES;
          NSDictionary *next = result[@"payload"];
          NSData *plain = FSC3Encode(next, app, installation);
          NSError *error = nil;
          NSData *candidate = [FSSessionCrypto seal:plain
                                                key:key
                                                aad:FSAAD(installation)
                                              error:&error];
          FSAV3Require(candidate && !error && candidate.length <= FSLimit);
          NSDictionary *prior = FSCommitFloor(installation);
          FSAV3Require(prior && FSCK1UInt(prior[@"version"]) < FSMax);
          NSString *tx = NSUUID.UUID.UUIDString.lowercaseString;
          NSDictionary *inner = @{
            @"formatVersion" : @1,
            @"transactionId" : tx,
            @"domain" : @"session",
            @"appId" : app,
            @"installation" : installation,
            @"beforeCipherHash" : FSHash(beforeRaw),
            @"candidateHash" : FSHash(candidate),
            @"candidateCipher" : [candidate base64EncodedStringWithOptions:0],
            @"floors" : @[
              @{
                @"name" : @"session-protected",
                @"before" : FMCBinding(prior),
                @"after" : @{
                  @"version" : @(FSCK1UInt(prior[@"version"]) + 1),
                  @"digest" : FSHash(candidate)
                }
              },
              @{
                @"name" : @"session-file-anchor",
                @"before" :
                    @{@"version" : before[@"fence"][@"revision"], @"digest" : FSHash(beforeRaw)},
                @"after" :
                    @{@"version" : next[@"fence"][@"revision"], @"digest" : FSHash(candidate)}
              }
            ]
          };
          NSDictionary *body = @{
            @"formatVersion" : @1,
            @"purpose" : FSAV3ActualPurpose(YES),
            @"appId" : app,
            @"installation" : installation,
            @"transactionId" : tx,
            @"beforeFence" : before[@"fence"],
            @"beforeRefresh" : before[@"refresh"],
            @"immutableFactsDigest" : FSAV3Facts(before, app, installation),
            @"sourceFloors" : @{
              @"platform" : @"ios",
              @"sessionProtected" : prior,
              @"sessionFileAnchor" :
                  FSParse(FSRead([root stringByAppendingPathComponent:@"anchor.json"]))
            },
            @"inner" : inner,
            @"sourceCipher" : [beforeRaw base64EncodedStringWithOptions:0],
            @"request" : FSP3Clone(request)
          };
          NSData *raw = FSAV3Seal(body, root, key, YES);
          FSAV3Require(files.requiredPeak(raw) <= FNCDiskLimit);
          prepared = body;
          files.persistExact(raw);
          return @YES;
        },
        ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
          origin(v, p, mac, prepared);
        });
    recover();
    FSAV3Require(reply != nil);
    return reply;
  }

  NSDictionary *commitNegative(NSDictionary *request) {
    FSAV3Require([@[ @"begin", @"fail" ] containsObject:request[@"kind"]]);
    recover();
    NSDictionary *cached = retainedReply(request, NO);
    if (cached)
      return cached;
    __block NSDictionary *restoreCandidate = nil;
    NSDictionary *reply = commitBusiness(^NSDictionary *(NSDictionary *source) {
      FoundationSessionAssertAnonymousSourceV3(source);
      // Only the original successful begin reply may contain this old V2
      // candidate. It is excluded from the typed plan, receipt and recovery.
      if ([request[@"kind"] isEqual:@"begin"] && [request[@"intent"] isEqual:@"restore"] &&
          [source[@"phase"] isEqual:@"authenticated"] && source[@"credentials"] != NSNull.null)
        restoreCandidate = @{
          @"accountId" : source[@"accountId"],
          @"credentials" : FSLV3Copy(source[@"credentials"])
        };
      return @{
        @"kind" : @"native-negative-transition",
        @"request" : FSLV3Copy(request),
        @"admittedAt" : @((uint64_t)(NSDate.date.timeIntervalSince1970 * 1000))
      };
    });
    NSMutableDictionary *result = FSLV3Copy(reply);
    if (restoreCandidate)
      result[@"restoreCandidate"] = restoreCandidate;
    return result;
  }
  NSDictionary *commitLifecycle(NSString *kind, NSDictionary *request) {
    FSAV3Require(
        [@[ @"native-acknowledge-cleanup", @"native-ensure-lifecycle" ] containsObject:kind]);
    return commitBusiness(^NSDictionary *(NSDictionary *) {
      return @{@"kind" : kind, @"request" : FSLV3Copy(request)};
    });
  }
  NSDictionary *refresh(NSDictionary *request) {
    FSLV3Require(!FoundationSessionRequiredHostConfiguration().anonymousOnly,
                 @"E_AUTHENTICATION_PROVIDER_REQUIRED");
    FSAV3Require([@[ @"beginRefresh", @"commitRefresh" ] containsObject:request[@"kind"]]);
    return commitBusiness(^NSDictionary *(NSDictionary *) {
      return @{
        @"kind" : @"native-refresh",
        @"request" : FSLV3Copy(request),
        @"ticket" : [request[@"kind"] isEqual:@"beginRefresh"] ? NSUUID.UUID.UUIDString
                                                               : request[@"ticket"],
        @"verifiedAt" : @(FSNow()),
        @"monotonicAt" : @(FSMonotonic())
      };
    });
  }
  NSDictionary *commitEmbeddedDomain(NSString *domain, NSDictionary *command, NSString *kind,
                                     NSDictionary *identity, NSDictionary *fence,
                                     NSString *ticket) {
    return commitBusiness(^NSDictionary *(NSDictionary *source) {
      uint64_t now = FSNow();
      return @{
        @"kind" : [command[@"kind"] isEqual:@"enroll"] ? @"native-embedded-domain-enrollment"
                                                       : @"native-embedded-domain-command",
        @"domain" : domain,
        @"command" : FSLV3Copy(command),
        @"admittedAt" : @(now),
        @"context" : @{
          @"kind" : kind,
          @"identity" : FSLV3Copy(identity),
          @"fence" : FSLV3Copy(fence),
          @"ticket" : ticket ?: NSNull.null
        }
      };
    });
  }
  NSDictionary *retainedReply(NSDictionary *request, BOOL lifecycle) {
    FSAV3Require(!inspectReadOnly());
    NSDictionary *value = FSAV3Payload(FSKeychainRead(installation), key);
    return lifecycle ? FSBV3RetainedReply(value, request)
                     : FSBV3RetainedLegacyReply(value, request);
  }
  NSDictionary *commitCandidate(NSDictionary *request) {
    FSLV3Require(!FoundationSessionRequiredHostConfiguration().anonymousOnly ||
                     request[@"accountId"] == NSNull.null,
                 @"E_AUTHENTICATION_PROVIDER_REQUIRED");
    NSDictionary *cached = retainedReply(request, NO);
    if (cached)
      return cached;
    NSDictionary *source = FSAV3Payload(FSKeychainRead(installation), key),
                 *fence = source[@"fence"];
    NSDictionary *identity = @{
      @"installation" : installation,
      @"appId" : app,
      @"environment" : fence[@"environment"],
      @"generation" : fence[@"generation"],
      @"accountId" : request[@"accountId"]
    };
    NSDictionary *credential = @{
      @"identity" : identity,
      @"transitionTicket" : request[@"ticket"],
      @"credentials" : request[@"credentials"]
    };
    NSData *commitment = provider.credentialCommitment(
        credential, target(), tag(), expected(),
        ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
          origin(v, p, mac, nil);
        },
        ^(NSDictionary *, NSDictionary *) {
          FSLV3Require([fence isEqual:request[@"fence"]], @"E_STALE_FENCE");
          NSMutableDictionary *life = FSLV3Copy(source[@"lifecycle"]);
          life[@"migration"] = NSNull.null;
          FSLV3Candidate(
              FSBV3Public(source), source[@"pending"], life,
              @{
                @"protocolVersion" : @3,
                @"identity" : identity,
                @"currentFence" : fence,
                @"transitionTicket" : request[@"ticket"]
              },
              app, installation,
              @{@"lifecycleBytes" : @65536});
        });
    NSMutableString *digest = [NSMutableString new];
    const uint8_t *bytes = (const uint8_t *)commitment.bytes;
    for (NSUInteger i = 0; i < commitment.length; i++)
      [digest appendFormat:@"%02x", bytes[i]];
    return commitBusiness(^NSDictionary *(NSDictionary *) {
      return @{
        @"kind" : @"native-commit-candidate",
        @"request" : FSLV3Copy(request),
        @"credentialCommitment" : digest,
        @"verifiedAt" : @(FSNow())
      };
    });
  }
  NSDictionary *prepareCandidate(NSDictionary *request) {
    FSLV3Require(!FoundationSessionRequiredHostConfiguration().anonymousOnly ||
                     request[@"credentials"] == NSNull.null,
                 @"E_AUTHENTICATION_PROVIDER_REQUIRED");
    FSAV3Require(business);
    NSDictionary *credential = @{
      @"identity" : request[@"identity"],
      @"transitionTicket" : request[@"transitionTicket"],
      @"credentials" : request[@"credentials"]
    };
    NSData *commitment = provider.credentialCommitment(
        credential, target(), tag(), expected(),
        ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
          origin(v, p, mac, nil);
        },
        ^(NSDictionary *, NSDictionary *) {
          NSDictionary *value = FSAV3Payload(FSKeychainRead(installation), key);
          NSMutableDictionary *life = FSLV3Copy(value[@"lifecycle"]);
          life[@"migration"] = NSNull.null;
          NSMutableDictionary *context = FSLV3Copy(request);
          [context removeObjectsForKeys:@[ @"operationId", @"credentials" ]];
          FSLV3CandidateContext(
              FSBV3Public(value), value[@"pending"], life, context, app, installation,
              @{@"lifecycleBytes" : @65536});
        });
    NSMutableString *digest = [NSMutableString new];
    const uint8_t *bytes = (const uint8_t *)commitment.bytes;
    for (NSUInteger i = 0; i < commitment.length; i++)
      [digest appendFormat:@"%02x", bytes[i]];
    return commitBusiness(^NSDictionary *(NSDictionary *) {
      return @{
        @"kind" : @"native-prepare-candidate",
        @"request" : FSLV3Copy(request),
        @"credentialCommitment" : digest,
        @"verifiedAt" : @(FSNow())
      };
    });
  }
  void commitEnrollment(NSString *domain, NSDictionary *head) {
    commitBusiness(^NSDictionary *(NSDictionary *before) {
      return FSBV3EnrollmentFact(before, domain, head, app, installation);
    });
  }
  void commitDomainFact(NSString *kind, NSString *domain, NSDictionary *head,
                        NSDictionary *identity, NSDictionary *fence, NSString *ticket,
                        NSString *basis = nil) {
    FSAV3Require([@[ @"native-admission", @"native-cleanup-confirmation" ] containsObject:kind]);
    commitBusiness(^NSDictionary *(NSDictionary *before) {
      return FSBV3DomainFact(before, kind, domain, head, identity, fence, ticket, basis, app,
                             installation);
    });
  }

  NSData *buildNoWrite(NSString *nativeBoot, NSString *nativeRealm) {
    FSAV3Require(!business);
    FSAV3Require(!files.read());
    NSDictionary *latch = expected(), *t = target();
    NSData *h = tag();
    return provider.withFinalSessionSuccessor(
        latch, t, h,
        ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
          origin(v, p, mac, nil);
        },
        ^id {
          NSDictionary *body = FSAV3Build(root, key, nativeBoot, nativeRealm);
          NSData *raw = FSAV3Seal(body, root, key, business);
          FSAV3Require(files.requiredPeak(raw) <= FNCDiskLimit);
          return raw;
        },
        ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
          origin(v, p, mac, nil);
        });
  }
  void prepareExactForNativeAttempt(NSString *nativeBoot, NSString *nativeRealm) {
    // First callers may choose to build/retain a native attempt, but cannot
    // supply their own before/after facts, private digest or ciphertext.
    NSData *raw = buildNoWrite(nativeBoot, nativeRealm);
    NSDictionary *body = FSAV3Open(raw, root, key, business), *latch = expected(), *t = target();
    NSData *h = tag();
    provider.withFinalSessionSuccessor(
        latch, t, h,
        ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
          origin(v, p, mac, nil);
        },
        ^id {
          FSAV3Position(body, root, key, business);
          files.persistExact(raw);
          return @YES;
        },
        ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
          origin(v, p, mac, body);
        });
  }
  // Actual native instance caller only. BootCurrent was checked under Boot,
  // then Session was locked. A new bridge cannot adopt an existing same-Boot
  // realm. The completed slot remains private and never grants business owner.
  void attachNativeInstance(FSAV3NativeAttempt &attempt, NSString *nativeBoot,
                            NSString *nativeEnvironment) {
    FSAV3Require(FSCK1Id(nativeBoot) &&
                 [@[ @"development", @"staging", @"production" ] containsObject:nativeEnvironment]);
    attempt.checkScope(nativeBoot, nativeEnvironment);
    FSAV3Require(!files.read());
    NSDictionary *current = FSAV3Payload(FSKeychainRead(installation), key);
    FSAV3Require([current[@"fence"][@"environment"] isEqual:nativeEnvironment]);
    if (!attempt.boot) {
      FSAV3Require(![current[@"fence"][@"bootId"] isEqual:nativeBoot]);
      attempt.app = [app copy];
      attempt.installation = [installation copy];
      attempt.boot = [nativeBoot copy];
      attempt.environment = [nativeEnvironment copy];
      attempt.realm = NSUUID.UUID.UUIDString.lowercaseString;
      FSAV3Cut(@"attach-instance-reserved");
    }
    FSAV3Require([attempt.app isEqual:app] && [attempt.installation isEqual:installation]);
    if (!attempt.transactionId) {
      NSData *built = buildNoWrite(attempt.boot, attempt.realm);
      NSDictionary *body = FSAV3Open(built, root, key, business), *inner = body[@"inner"];
      attempt.raw = [built copy];
      attempt.beforeFence = [body[@"beforeFence"] copy];
      attempt.targetFence =
          [FSAV3Payload(FNCBase64(inner[@"candidateCipher"], FSLimit), key)[@"fence"] copy];
      attempt.transactionId = [inner[@"transactionId"] copy];
      attempt.candidateHash = [inner[@"candidateHash"] copy];
      attempt.targetProtected = @{
        @"formatVersion" : @1,
        @"version" : inner[@"floors"][0][@"after"][@"version"],
        @"digest" : attempt.candidateHash,
        @"transactionId" : attempt.transactionId
      };
      FSAV3Cut(@"attach-instance-planned");
    }
    auto verify = [&]() {
      NSDictionary *l = expected(), *t = target();
      NSData *h = tag();
      provider.verifyBoundPossession(t, h, l, ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
        origin(v, p, mac, nil);
        NSData *active = FSKeychainRead(installation);
        FSAV3Require([FSHash(active) isEqual:attempt.candidateHash] &&
                     [FSAV3Payload(active, key)[@"fence"] isEqual:attempt.targetFence] &&
                     [FSCommitFloor(installation) isEqual:attempt.targetProtected]);
      });
    };
    if (!attempt.completed &&
        ![FSHash(FSKeychainRead(installation)) isEqual:attempt.candidateHash]) {
      FSAV3Require(attempt.raw != nil);
      NSDictionary *body = FSAV3Open(attempt.raw, root, key), *l = expected(), *t = target();
      NSData *h = tag();
      provider.withFinalSessionSuccessor(
          l, t, h,
          ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
            origin(v, p, mac, nil);
          },
          ^id {
            FSAV3Position(body, root, key, business);
            files.persistExact(attempt.raw);
            return @YES;
          },
          ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
            origin(v, p, mac, body);
          });
      recover();
    }
    verify();
    recover();
    verify();
    FSAV3Cut(@"attach-instance-before-completed");
    attempt.completed = YES;
    attempt.raw = nil;
    FSAV3Cut(@"attach-instance-completed");
  }
  void recover() {
    NSData *raw = files.read();
    NSDictionary *body = raw ? FSAV3Open(raw, root, key, business) : nil;
    NSDictionary *latch = expected(), *t = target();
    NSData *h = tag();
    provider.withFinalSessionSuccessor(
        latch, t, h,
        ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
          origin(v, p, mac, body);
        },
        ^id {
          if (!raw) {
            files.syncAbsentAfterStable();
            return @YES;
          }
          files.persistExact(raw);
          FMCConfig c = store.configForEnrollmentStableSuccessor();
          NSDictionary *inner = body[@"inner"];
          BOOL after = NO;
          FSCR1Position(c, inner, &after, nullptr);
          NSData *existingInner = FMCRead(FMCJournalPath(c), FMCJournalLimit);
          if (after && !existingInner) {
            c.validateStable(c.readActive());
            FSAV3Position(body, root, key, business);
          } else {
            FSAV3Require(files.requiredPeak(raw) <= FNCDiskLimit);
            FSCR1CommitPreparedRetaining(c, inner, ^(NSDictionary *plan) {
              FSAV3Require([files.read() isEqual:raw] &&
                           [FSAV3Open(raw, root, key, business) isEqual:body] &&
                           [plan isEqual:inner]);
              origin(latch, t, h, body);
              FSAV3Require(files.requiredPeak(raw) <= FNCDiskLimit);
            });
          }
          FSAV3Cut(@"attach-retained-verified");
          FSAV3Position(body, root, key, business);
          c.validateStable(c.readActive());
          files.collectExact(raw);
          return @YES;
        },
        ^(NSDictionary *v, NSDictionary *p, NSData *mac) {
          origin(v, p, mac, nil);
        });
  }
};
