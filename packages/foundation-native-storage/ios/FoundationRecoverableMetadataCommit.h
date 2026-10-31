// Objective-C++ primitive header. Swift underlying module imports only Foundation.
#if defined(__cplusplus)
#pragma once
#import <Foundation/Foundation.h>
#import <CommonCrypto/CommonDigest.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

// Private persistence protocol. Callers hold their existing OS lock throughout.
// No public Session revision, credential schema, or cleanup receipt is changed here.
static const NSUInteger FMCCipherLimit = 1048576, FMCJournalLimit = 2097152;
static void FMCRequire(BOOL ok) {
  if (!ok)
    @throw [NSException exceptionWithName:@"FoundationMetadataCommit"
                                   reason:@"Metadata unavailable"
                                 userInfo:nil];
}
static BOOL FMCInteger(id v) {
  return [v isKindOfClass:NSNumber.class] &&
         CFGetTypeID((__bridge CFTypeRef)v) != CFBooleanGetTypeID() && isfinite([v doubleValue]) &&
         [v doubleValue] >= 0 && [v doubleValue] <= 9007199254740991.0 &&
         floor([v doubleValue]) == [v doubleValue];
}
static void FMCExact(id v, NSArray *keys) {
  FMCRequire([v isKindOfClass:NSDictionary.class] &&
             [[NSSet setWithArray:[v allKeys]] isEqual:[NSSet setWithArray:keys]]);
}
static BOOL FMCHex(id v) {
  return
      [v isKindOfClass:NSString.class] && [v length] == 64 &&
      [v rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch].location != NSNotFound;
}
static NSString *FMCHash(NSData *v) {
  unsigned char bytes[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(v.bytes, (CC_LONG)v.length, bytes);
  NSMutableString *s = [NSMutableString new];
  for (unsigned i = 0; i < sizeof(bytes); i++)
    [s appendFormat:@"%02x", bytes[i]];
  return s;
}
static NSData *FMCJSON(id v, NSUInteger limit) {
  NSData *b = [NSJSONSerialization dataWithJSONObject:v options:NSJSONWritingSortedKeys error:nil];
  FMCRequire(b && b.length <= limit);
  return b;
}
static id FMCParse(NSData *b, NSUInteger limit) {
  FMCRequire(b && b.length > 0 && b.length <= limit);
  id v = [NSJSONSerialization JSONObjectWithData:b
                                         options:NSJSONReadingMutableContainers
                                           error:nil];
  FMCRequire(v != nil);
  return v;
}
static void FMCCheckDirectory(NSString *root, BOOL missing) {
  FMCRequire(root.isAbsolutePath);
  NSString *cursor = @"/";
  for (NSString *part in root.pathComponents) {
    if ([part isEqual:@"/"])
      continue;
    FMCRequire(![part isEqual:@".."] && ![part isEqual:@"."]);
    cursor = [cursor stringByAppendingPathComponent:part];
    struct stat st;
    if (lstat(cursor.fileSystemRepresentation, &st) != 0) {
      FMCRequire(missing && errno == ENOENT);
      continue;
    }
    FMCRequire(S_ISDIR(st.st_mode));
  }
}
// Canonicalize only the OS-returned container base, before appending any managed component.
// /var -> /private/var is an OS alias; a managed root symlink is never resolved here.
static NSString *FMCCanonicalContainerBase(NSString *osBase) {
  FMCRequire([osBase isKindOfClass:NSString.class] && osBase.isAbsolutePath);
  FMCRequire([NSFileManager.defaultManager createDirectoryAtPath:osBase
                                     withIntermediateDirectories:YES
                                                      attributes:@{
                                                        NSFilePosixPermissions : @0700
                                                      }
                                                           error:nil]);
  char *resolved = realpath(osBase.fileSystemRepresentation, NULL);
  FMCRequire(resolved != NULL);
  NSString *canonical =
      [NSFileManager.defaultManager stringWithFileSystemRepresentation:resolved
                                                                length:strlen(resolved)];
  free(resolved);
  FMCRequire(canonical != nil);
  FMCCheckDirectory(canonical, NO);
  return canonical;
}
static void FMCCheckTemps(NSString *root, BOOL remove) {
  NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:root error:nil];
  FMCRequire(names != nil);
  NSUInteger count = 0;
  for (NSString *name in names)
    if ([name hasPrefix:@"metadata-tmp-"]) {
      FMCRequire(++count <= 16 &&
                 [[NSUUID alloc] initWithUUIDString:[name substringFromIndex:13]] != nil);
      NSString *file = [root stringByAppendingPathComponent:name];
      struct stat st;
      FMCRequire(lstat(file.fileSystemRepresentation, &st) == 0 && S_ISREG(st.st_mode) &&
                 st.st_nlink == 1 && st.st_uid == geteuid() && !(st.st_mode & 0077) &&
                 st.st_size >= 0 && (uint64_t)st.st_size <= FMCJournalLimit);
      if (remove)
        FMCRequire(unlink(file.fileSystemRepresentation) == 0);
    }
  if (count && remove) {
    int fd = open(root.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    FMCRequire(fd >= 0);
    int result = fsync(fd);
    close(fd);
    FMCRequire(result == 0);
  }
}
static void FMCSync(NSString *root) {
  int fd = open(root.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  FMCRequire(fd >= 0);
  int r = fsync(fd);
  close(fd);
  FMCRequire(r == 0);
}
static NSData *FMCRead(NSString *file, NSUInteger limit) {
  int fd = open(file.fileSystemRepresentation, O_RDONLY | O_NONBLOCK | O_NOFOLLOW);
  if (fd < 0) {
    FMCRequire(errno == ENOENT);
    return nil;
  }
  @try {
    struct stat st;
    FMCRequire(fstat(fd, &st) == 0 && S_ISREG(st.st_mode) && st.st_size >= 0 &&
               (uint64_t)st.st_size <= limit);
    NSMutableData *b = [NSMutableData dataWithLength:(NSUInteger)st.st_size];
    NSUInteger p = 0;
    while (p < b.length) {
      ssize_t n = read(fd, (uint8_t *)b.mutableBytes + p, b.length - p);
      if (n < 0 && errno == EINTR)
        continue;
      FMCRequire(n > 0);
      p += (NSUInteger)n;
    }
    uint8_t extra;
    FMCRequire(read(fd, &extra, 1) == 0);
    return b;
  } @finally {
    close(fd);
  }
}
static void FMCAtomic(NSString *file, NSData *data, NSUInteger limit, void (^cut)(NSString *)) {
  FMCRequire(data && data.length <= limit);
  NSString *root = file.stringByDeletingLastPathComponent,
           *tmp = [root
               stringByAppendingPathComponent:[NSString stringWithFormat:@"metadata-tmp-%@",
                                                                         NSUUID.UUID.UUIDString]];
  int fd = open(tmp.fileSystemRepresentation, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
  FMCRequire(fd >= 0);
  @try {
    NSUInteger p = 0;
    while (p < data.length) {
      ssize_t n = write(fd, (const uint8_t *)data.bytes + p, data.length - p);
      if (n < 0 && errno == EINTR)
        continue;
      FMCRequire(n > 0);
      p += (NSUInteger)n;
    }
    FMCRequire(fsync(fd) == 0);
    if (cut)
      cut(@"temp-fsync");
    close(fd);
    fd = -1;
    struct stat st;
    if (lstat(file.fileSystemRepresentation, &st) == 0)
      FMCRequire(S_ISREG(st.st_mode));
    else
      FMCRequire(errno == ENOENT);
    FMCRequire(rename(tmp.fileSystemRepresentation, file.fileSystemRepresentation) == 0);
    if (cut)
      cut(@"rename");
    FMCSync(root);
    if (cut)
      cut(@"directory-fsync");
  } @finally {
    if (fd >= 0)
      close(fd);
    unlink(tmp.fileSystemRepresentation);
  }
}
static void FMCRemove(NSString *file) {
  struct stat st;
  if (lstat(file.fileSystemRepresentation, &st) != 0) {
    FMCRequire(errno == ENOENT);
    return;
  }
  FMCRequire(S_ISREG(st.st_mode));
  FMCRequire(unlink(file.fileSystemRepresentation) == 0);
  FMCSync(file.stringByDeletingLastPathComponent);
}
static NSDictionary *FMCBinding(id v) {
  FMCRequire([v isKindOfClass:NSDictionary.class] && FMCInteger(v[@"version"]) &&
             [v[@"version"] unsignedLongLongValue] > 0 && FMCHex(v[@"digest"]));
  return @{@"version" : v[@"version"], @"digest" : v[@"digest"]};
}
static BOOL FMCSame(id a, id b) {
  return (a == nil || a == NSNull.null) ? (b == nil || b == NSNull.null) : [a isEqual:b];
}

struct FMCConfig {
  NSString *root, *domain, *appId, *installation;
  NSArray<NSString *> *floorNames;
  NSUInteger cipherLimit;
  NSData * (^readActive)(void);
  void (^publish)(NSData *);
  NSDictionary * (^readFloor)(NSString *); // first protected floor also carries transactionId
  void (^writeFloor)(NSString *, NSDictionary *, NSString *, NSData *);
  void (^validateStable)(NSData *); // verifies all current floors, full original payload/schema
  void (^validateCandidate)(NSData *, NSArray *);
  void (^finalize)(NSData *); // normalize pending file anchor, no business/resource effects
  NSData * (^seal)(NSData *, NSData *);
  NSData * (^open)(NSData *, NSData *);
  void (^cut)(NSString *);
};
static NSString *FMCJournalPath(FMCConfig &c) {
  return [c.root stringByAppendingPathComponent:@"metadata-prepare.enc"];
}
static NSData *FMCAAD(FMCConfig &c, NSString *tx) {
  return [[NSString stringWithFormat:@"foundation-metadata-prepare-v1\n%@\n%@\n%@\n%@", c.appId,
                                     c.installation, c.domain, tx]
      dataUsingEncoding:NSUTF8StringEncoding];
}
static void FMCCut(FMCConfig &c, NSString *phase) {
#ifdef FOUNDATION_METADATA_COMMIT_TEST_CUT
  FOUNDATION_METADATA_COMMIT_TEST_CUT(phase);
#endif
  if (c.cut)
    c.cut(phase);
}
static void FMCConfigCheck(FMCConfig &c) {
  FMCCheckDirectory(c.root, NO);
  FMCCheckTemps(c.root, NO);
  for (NSString *name in [NSFileManager.defaultManager contentsOfDirectoryAtPath:c.root error:nil])
    if ([name hasPrefix:@"metadata-prepare"] && ![name isEqual:@"metadata-prepare.enc"])
      FMCRequire(NO);
  FMCRequire(c.root.length && c.appId.length && c.installation.length && [@[
               @"session", @"image", @"image-domain-head-v3", @"storage-domain-head-v3",
               @"storage-scope-v3", @"storage-legacy-manifest-v3"
             ] containsObject:c.domain] &&
             c.floorNames.count > 0 && c.floorNames.count <= 4 &&
             [NSSet setWithArray:c.floorNames].count == c.floorNames.count && c.cipherLimit > 0 &&
             c.cipherLimit <= FMCCipherLimit);
  NSArray *requiredFloors =
      [c.domain isEqual:@"session"] ? @[ @"session-protected", @"session-file-anchor" ]
      : [c.domain isEqual:@"image"] ? @[ @"image-protected", @"image-legacy-floor" ]
      : [c.domain isEqual:@"image-domain-head-v3"]   ? @[ @"image-head-v3" ]
      : [c.domain isEqual:@"storage-domain-head-v3"] ? @[ @"storage-head-v3" ]
      : [c.domain isEqual:@"storage-scope-v3"]       ? @[ @"storage-scope-v3" ]
                                                     : @[ @"storage-legacy-manifest-v3" ];
  FMCRequire([c.floorNames isEqual:requiredFloors]);
}
static NSDictionary *FMCDecode(FMCConfig &c, NSData *raw) {
  id outer = FMCParse(raw, FMCJournalLimit);
  FMCExact(outer, @[ @"formatVersion", @"transactionId", @"cipher" ]);
  FMCRequire(FMCInteger(outer[@"formatVersion"]) && [outer[@"formatVersion"] isEqual:@1]);
  NSString *tx = outer[@"transactionId"];
  FMCRequire([tx isKindOfClass:NSString.class] && tx.length == 36 &&
             [[NSUUID alloc] initWithUUIDString:tx] != nil &&
             [outer[@"cipher"] isKindOfClass:NSString.class]);
  NSData *sealed = [[NSData alloc] initWithBase64EncodedString:outer[@"cipher"] options:0];
  FMCRequire(sealed && sealed.length <= FMCJournalLimit);
  NSData *clear = c.open(sealed, FMCAAD(c, tx));
  id j = FMCParse(clear, FMCJournalLimit);
  FMCExact(j, @[
    @"formatVersion", @"transactionId", @"domain", @"appId", @"installation", @"beforeCipherHash",
    @"candidateHash", @"candidateCipher", @"floors"
  ]);
  FMCRequire(FMCInteger(j[@"formatVersion"]) && [j[@"formatVersion"] isEqual:@1] &&
             [j[@"transactionId"] isEqual:tx] && [j[@"domain"] isEqual:c.domain] &&
             [j[@"appId"] isEqual:c.appId] && [j[@"installation"] isEqual:c.installation] &&
             (j[@"beforeCipherHash"] == NSNull.null || FMCHex(j[@"beforeCipherHash"])) &&
             FMCHex(j[@"candidateHash"]) && [j[@"candidateCipher"] isKindOfClass:NSString.class]);
  NSData *candidate = [[NSData alloc] initWithBase64EncodedString:j[@"candidateCipher"] options:0];
  FMCRequire(candidate && candidate.length > 0 && candidate.length <= c.cipherLimit &&
             [FMCHash(candidate) isEqual:j[@"candidateHash"]]);
  NSArray *rows = j[@"floors"];
  FMCRequire([rows isKindOfClass:NSArray.class] && rows.count == c.floorNames.count);
  for (NSUInteger i = 0; i < rows.count; i++) {
    id r = rows[i];
    FMCExact(r, @[ @"name", @"before", @"after" ]);
    FMCRequire([r[@"name"] isEqual:c.floorNames[i]]);
    if (r[@"before"] != NSNull.null) {
      FMCExact(r[@"before"], @[ @"version", @"digest" ]);
      FMCBinding(r[@"before"]);
    }
    FMCExact(r[@"after"], @[ @"version", @"digest" ]);
    FMCBinding(r[@"after"]);
    unsigned long long prior = r[@"before"] == NSNull.null
                                   ? 0
                                   : [r[@"before"][@"version"] unsignedLongLongValue],
                       next = [r[@"after"][@"version"] unsignedLongLongValue];
    FMCRequire(
        i == 0 || [c.domain isEqual:@"image"]
            ? next == prior + 1
            : (r[@"before"] == NSNull.null ? next == 1 : (next == prior || next == prior + 1)));
  }
  FMCRequire([rows[0][@"after"][@"digest"] isEqual:j[@"candidateHash"]]);
  c.validateCandidate(candidate, rows);
  return j;
}
static void FMCRecover(FMCConfig &c) {
  FMCConfigCheck(c);
  NSData *raw = FMCRead(FMCJournalPath(c), FMCJournalLimit);
  if (!raw) {
    NSData *active = c.readActive();
    if (active) {
      c.validateStable(active);
      FMCCheckTemps(c.root, YES);
    }
    return;
  }
  NSDictionary *j = FMCDecode(c, raw);
  NSArray *rows = j[@"floors"];
  NSData *candidate = [[NSData alloc] initWithBase64EncodedString:j[@"candidateCipher"] options:0],
         *active = c.readActive();
  NSString *activeHash = active ? FMCHash(active) : nil;
  BOOL activeAfter = [activeHash isEqual:j[@"candidateHash"]];
  FMCRequire(activeAfter || FMCSame(activeHash, j[@"beforeCipherHash"]));
  BOOL beforeSeen = NO, allAfter = YES;
  for (NSUInteger i = 0; i < rows.count; i++) {
    id r = rows[i];
    NSDictionary *actual = c.readFloor(r[@"name"]);
    id binding = actual ? FMCBinding(actual) : NSNull.null;
    BOOL after = FMCSame(binding, r[@"after"]), before = FMCSame(binding, r[@"before"]);
    FMCRequire(after || before);
    if (after && !before) {
      FMCRequire(!beforeSeen);
      if (i == 0)
        FMCRequire([actual[@"transactionId"] isEqual:j[@"transactionId"]]);
    }
    if (!after) {
      beforeSeen = YES;
      allAfter = NO;
    }
  }
  FMCRequire(!activeAfter || allAfter);
  for (NSUInteger i = 0; i < rows.count; i++) {
    id r = rows[i];
    NSDictionary *current = c.readFloor(r[@"name"]);
    if (!FMCSame(current ? FMCBinding(current) : NSNull.null, r[@"after"])) {
      c.writeFloor(r[@"name"], r[@"after"], j[@"transactionId"], candidate);
      FMCCut(c, [@"floor:" stringByAppendingString:r[@"name"]]);
    }
  }
  for (id r in rows) {
    NSDictionary *actual = c.readFloor(r[@"name"]);
    FMCRequire(actual && FMCSame(FMCBinding(actual), r[@"after"]));
    if ([r[@"name"] isEqual:c.floorNames[0]])
      FMCRequire([actual[@"transactionId"] isEqual:j[@"transactionId"]]);
  }
  if (!activeAfter) {
    c.publish(candidate);
    FMCCut(c, @"published");
  }
  if (c.finalize)
    c.finalize(candidate);
  FMCCut(c, @"finalized");
  c.validateStable(candidate);
  FMCRequire([c.readActive() isEqual:candidate]);
  for (id r in rows)
    FMCRequire(FMCSame(FMCBinding(c.readFloor(r[@"name"])), r[@"after"]));
  FMCCut(c, @"verified");
  FMCRemove(FMCJournalPath(c));
  FMCCut(c, @"journal-gc");
  FMCCheckTemps(c.root, YES);
}
static void FMCCommit(FMCConfig &c, NSData *candidate, NSArray *afterBindings) {
  FMCRecover(c);
  NSData *before = c.readActive();
  c.validateStable(before);
  FMCRequire(candidate && candidate.length > 0 && candidate.length <= c.cipherLimit &&
             afterBindings.count == c.floorNames.count);
  NSString *tx = NSUUID.UUID.UUIDString;
  NSMutableArray *rows = [NSMutableArray new];
  for (NSUInteger i = 0; i < c.floorNames.count; i++) {
    NSDictionary *old = c.readFloor(c.floorNames[i]);
    [rows addObject:@{
      @"name" : c.floorNames[i],
      @"before" : old ? FMCBinding(old) : NSNull.null,
      @"after" : FMCBinding(afterBindings[i])
    }];
  }
  NSDictionary *j = @{
    @"formatVersion" : @1,
    @"transactionId" : tx,
    @"domain" : c.domain,
    @"appId" : c.appId,
    @"installation" : c.installation,
    @"beforeCipherHash" : before ? FMCHash(before) : NSNull.null,
    @"candidateHash" : FMCHash(candidate),
    @"candidateCipher" : [candidate base64EncodedStringWithOptions:0],
    @"floors" : rows
  };
  NSData *clear = FMCJSON(j, FMCJournalLimit), *sealed = c.seal(clear, FMCAAD(c, tx));
  FMCRequire(sealed && sealed.length <= FMCJournalLimit);
  NSData *outer = FMCJSON(
      @{
        @"formatVersion" : @1,
        @"transactionId" : tx,
        @"cipher" : [sealed base64EncodedStringWithOptions:0]
      },
      FMCJournalLimit);
  FMCDecode(c, outer);
  FMCAtomic(FMCJournalPath(c), outer, FMCJournalLimit, ^(NSString *phase) {
    FMCCut(c, [@"journal:" stringByAppendingString:phase]);
  });
  FMCCut(c, @"prepared");
  FMCRequire([FMCRead(FMCJournalPath(c), FMCJournalLimit) isEqual:outer]);
  FMCRecover(c);
}

// A private B15b entry point for a still-durable authenticated OUTER prepare.
// It never authenticates a caller's Boolean/proof claim. The mandatory native
// validator must re-read/authenticate that fixed outer prepare and compare the
// complete expected inner plan, including tx, source floors and exact cipher.
// Session callers additionally validate complete native source/target anchors.
// Ordinary FMCCommit/FMCRecover retain their existing behavior and limits.
enum class FMCPreparedCommitResult { COMMITTED, RECOVERED, ALREADY_COMMITTED };
// Decode/authenticate the ordinary WAL envelope and its complete fixed plan,
// deferring candidate semantics until it is proven to be THIS external plan.
// The original FMCDecode and ordinary recovery are unchanged.
static NSDictionary *FMCDecodePreparedShape(FMCConfig &c, NSData *raw) {
  FMCConfig structural = c;
  structural.validateCandidate = ^(NSData *, NSArray *) {
  };
  return FMCDecode(structural, raw);
}
static FMCPreparedCommitResult
FMCCommitPrepared(FMCConfig &c, NSDictionary *expectedInnerPlan,
                  void (^validateDurablePreparedAuthority)(NSDictionary *)) {
  FMCRequire(validateDurablePreparedAuthority != nil && c.readActive && c.readFloor &&
             c.writeFloor && c.publish && c.validateStable && c.validateCandidate && c.seal &&
             c.open);
  FMCConfigCheck(c); // Read-only checks; never recover/GC an unverified WAL.
  NSData *clear = FMCJSON(expectedInnerPlan, FMCJournalLimit);
  NSDictionary *snapshot = FMCParse(clear, FMCJournalLimit);
  NSString *tx = snapshot[@"transactionId"];
  FMCRequire([tx isKindOfClass:NSString.class] && tx.length == 36 &&
             [[NSUUID alloc] initWithUUIDString:tx] != nil);
  NSData *sealed = c.seal(clear, FMCAAD(c, tx));
  FMCRequire(sealed && sealed.length <= FMCJournalLimit);
  NSData *outer = FMCJSON(
      @{
        @"formatVersion" : @1,
        @"transactionId" : tx,
        @"cipher" : [sealed base64EncodedStringWithOptions:0]
      },
      FMCJournalLimit);
  NSDictionary *plan =
      FMCDecodePreparedShape(c, outer); // Strict AEAD/shape/context/hash/rows/bytes.
  NSData *candidate = [[NSData alloc] initWithBase64EncodedString:plan[@"candidateCipher"]
                                                          options:0];
  id protectedBefore = plan[@"floors"][0][@"before"];
  if (protectedBefore != NSNull.null)
    FMCRequire([protectedBefore[@"digest"] isEqual:plan[@"beforeCipherHash"]]);
  NSData *existingRaw = FMCRead(FMCJournalPath(c), FMCJournalLimit);
  if (existingRaw) {
    NSDictionary *existing = FMCDecodePreparedShape(c, existingRaw);
    FMCRequire([existing isEqual:plan]); // Foreign WAL remains completely untouched.
  }
  // Only this proven plan may reach candidate semantics or the durable native
  // outer validator. Foreign WALs cause zero provider-validation callbacks.
  validateDurablePreparedAuthority(FMCParse(FMCJSON(plan, FMCJournalLimit), FMCJournalLimit));
  c.validateCandidate(candidate, plan[@"floors"]);

  NSData *active = c.readActive();
  NSString *activeHash = active ? FMCHash(active) : nil;
  BOOL activeAfter = [activeHash isEqual:plan[@"candidateHash"]];
  FMCRequire(activeAfter || FMCSame(activeHash, plan[@"beforeCipherHash"]));
  BOOL beforeSeen = NO, allAfter = YES, allBefore = YES;
  for (NSDictionary *row in plan[@"floors"]) {
    NSDictionary *actual = c.readFloor(row[@"name"]);
    id binding = actual ? FMCBinding(actual) : NSNull.null;
    BOOL after = FMCSame(binding, row[@"after"]), before = FMCSame(binding, row[@"before"]);
    FMCRequire(after || before);
    if (after && !before) {
      FMCRequire(!beforeSeen);
      if ([row[@"name"] isEqual:c.floorNames[0]])
        FMCRequire([actual[@"transactionId"] isEqual:tx]);
    }
    if (!after) {
      beforeSeen = YES;
      allAfter = NO;
    }
    if (!before)
      allBefore = NO;
  }
  FMCRequire(!activeAfter || allAfter);
  if (existingRaw) {
    // No ordinary recovery is attempted until BOTH the durable external
    // authority and this exact ordinary plan have been verified.
    FMCRecover(c);
    return FMCPreparedCommitResult::RECOVERED;
  }
  if (activeAfter) {
    // A native full-source validator must also prove stable completion (for
    // Session, committed file-anchor/tag and protected tx). No finalize, temp
    // GC, floor write or fresh journal is allowed on this no-WAL replay path.
    FMCRequire(allAfter);
    c.validateStable(active);
    return FMCPreparedCommitResult::ALREADY_COMMITTED;
  }
  if (allBefore)
    c.validateStable(active);
  // A valid authenticated outer prepare can reconstruct its SAME missing inner
  // WAL at a legal after-prefix/before-suffix with active-before. It never uses
  // the unjournaled partial state as permission to mint a new transaction.
  FMCAtomic(FMCJournalPath(c), outer, FMCJournalLimit, ^(NSString *phase) {
    FMCCut(c, [@"journal:" stringByAppendingString:phase]);
  });
  FMCCut(c, @"prepared");
  NSData *readback = FMCRead(FMCJournalPath(c), FMCJournalLimit);
  FMCRequire([readback isEqual:outer] && [FMCDecode(c, readback) isEqual:plan]);
  FMCRecover(c);
  return FMCPreparedCommitResult::COMMITTED;
}

#endif // __cplusplus
