#pragma once
#import "FoundationRecoverableMetadataCommit.h"

// Native-only engine. Caller holds Boot -> Session OS locks throughout, and
// invokes outer recovery BEFORE any ordinary Session loader/recovery. No bridge
// or production Session import is installed by this work package.
static const NSUInteger FNCOuterLimit = 4 * 1024 * 1024, FNCMetadataLimit = 64 * 1024,
                        FNCDiskLimit = 16 * 1024 * 1024, FNCAssetLimit = 1024 * 1024;
static NSString *const FNCOuterPurpose = @"session-v3-network-legacy-migration";
static NSString *const FNCAssetPurpose = @"network-legacy-negative-v3";
static NSString *const FNCTempPrefix = @".foundation-network-composite-";
enum class FNCResult { COMMITTED, RECOVERED, NO_PENDING };
struct FNCConfig {
  FMCConfig session;
  // All adapters are native strict codec/provider boundaries, NEVER optional
  // no-ops. They must not call FSLoad/ordinary recover or acquire other locks.
  void (^validateSource)(NSData *sourceCipher, NSDictionary *source, NSArray *keys);
  id (^referenceFromCipher)(NSData *cipher); // authenticated/schema-validated ref or NSNull
  void (^validateTarget)(NSData *candidate, NSDictionary *reference);
  void (^validateFullSourceFloors)(NSDictionary *sourceFloors, NSDictionary *inner);
  FMCPreparedCommitResult (^commitPrepared)(NSDictionary *inner, NSDictionary *sourceFloors,
                                            void (^reauthenticateOuter)(NSDictionary *,
                                                                        NSDictionary *));
  void (^cut)(NSString *phase);
};
// New-purpose encoding avoids random JSON slash-escaping growth of AEAD base64.
// Existing ordinary WAL serialization remains exactly unchanged.
static NSData *FNCJSON(id value, NSUInteger limit) {
  NSData *v = [NSJSONSerialization
      dataWithJSONObject:value
                 options:NSJSONWritingSortedKeys | NSJSONWritingWithoutEscapingSlashes
                   error:nil];
  FMCRequire(v && v.length <= limit);
  return v;
}
static BOOL FNCInteger(id v) {
  if (![v isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)v) == CFBooleanGetTypeID())
    return NO;
  NSString *text = [v stringValue];
  if ([text rangeOfString:@"^(0|[1-9][0-9]*)$" options:NSRegularExpressionSearch].location ==
      NSNotFound)
    return NO;
  return [[NSDecimalNumber decimalNumberWithString:text]
             compare:[NSDecimalNumber decimalNumberWithString:@"9007199254740991"]] !=
         NSOrderedDescending;
}
static void FNCValidateNumbers(id value, NSUInteger depth, NSUInteger *count) {
  FMCRequire(depth <= 32 && ++*count <= 65536);
  if ([value isKindOfClass:NSNumber.class]) {
    FMCRequire(FNCInteger(value));
    return;
  }
  if ([value isKindOfClass:NSArray.class])
    for (id item in value)
      FNCValidateNumbers(item, depth + 1, count);
  if ([value isKindOfClass:NSDictionary.class])
    for (id key in value)
      FNCValidateNumbers(value[key], depth + 1, count);
}
// Independent strict parser for this new private purpose. It constructs values
// only after grammar/token checks; Foundation never folds duplicate keys or
// rounds a raw numeric token. The ordinary WAL parser remains unchanged.
class FNCStrictParser {
  NSString *text;
  NSUInteger at = 0, nodes = 0;
  void whitespace() {
    while (at < text.length) {
      unichar c = [text characterAtIndex:at];
      if (c != 32 && c != 9 && c != 10 && c != 13)
        break;
      at++;
    }
  }
  unichar peek() {
    FMCRequire(at < text.length);
    return [text characterAtIndex:at];
  }
  void take(unichar c) {
    whitespace();
    FMCRequire(peek() == c);
    at++;
  }
  void validUnicode(NSString *s) {
    for (NSUInteger i = 0; i < s.length; i++) {
      unichar c = [s characterAtIndex:i];
      if (CFStringIsSurrogateHighCharacter(c))
        FMCRequire(i + 1 < s.length && CFStringIsSurrogateLowCharacter([s characterAtIndex:++i]));
      else
        FMCRequire(!CFStringIsSurrogateLowCharacter(c));
    }
  }
  NSString *string() {
    take(34);
    NSMutableString *out = [NSMutableString new];
    while (at < text.length) {
      unichar c = [text characterAtIndex:at++];
      if (c == 34) {
        validUnicode(out);
        return out;
      }
      FMCRequire(c >= 32);
      if (c != 92) {
        [out appendFormat:@"%C", c];
        continue;
      }
      FMCRequire(at < text.length);
      unichar e = [text characterAtIndex:at++];
      switch (e) {
      case 34:
      case 92:
      case 47:
        [out appendFormat:@"%C", e];
        break;
      case 'b':
        [out appendFormat:@"%C", (unichar)8];
        break;
      case 'f':
        [out appendFormat:@"%C", (unichar)12];
        break;
      case 'n':
        [out appendFormat:@"%C", (unichar)10];
        break;
      case 'r':
        [out appendFormat:@"%C", (unichar)13];
        break;
      case 't':
        [out appendFormat:@"%C", (unichar)9];
        break;
      case 'u': {
        FMCRequire(at + 4 <= text.length);
        NSString *hex = [text substringWithRange:NSMakeRange(at, 4)];
        NSRange match = [hex rangeOfString:@"^[a-fA-F0-9]{4}$" options:NSRegularExpressionSearch];
        FMCRequire(match.location == 0 && match.length == 4);
        unsigned n = 0;
        FMCRequire([[NSScanner scannerWithString:hex] scanHexInt:&n]);
        [out appendFormat:@"%C", (unichar)n];
        at += 4;
        break;
      }
      default:
        FMCRequire(NO);
      }
    }
    FMCRequire(NO);
    return nil;
  }
  NSNumber *number() {
    NSUInteger start = at;
    while (
        at < text.length &&
        [@"-+0123456789.eE" rangeOfString:[text substringWithRange:NSMakeRange(at, 1)]].location !=
            NSNotFound)
      at++;
    NSString *token = [text substringWithRange:NSMakeRange(start, at - start)];
    FMCRequire(
        token.length > 0 && token.length <= 16 &&
        [token rangeOfString:@"^(0|[1-9][0-9]*)$" options:NSRegularExpressionSearch].location !=
            NSNotFound &&
        [[NSDecimalNumber decimalNumberWithString:token]
            compare:[NSDecimalNumber decimalNumberWithString:@"9007199254740991"]] !=
            NSOrderedDescending);
    return @([token longLongValue]);
  }
  id value(NSUInteger depth) {
    FMCRequire(depth <= 32 && ++nodes <= 65536);
    whitespace();
    unichar c = peek();
    if (c == '{') {
      at++;
      NSMutableDictionary *o = [NSMutableDictionary new];
      whitespace();
      if (peek() == '}') {
        at++;
        return o;
      }
      while (YES) {
        NSString *key = string();
        FMCRequire(o[key] == nil);
        take(':');
        o[key] = value(depth + 1);
        whitespace();
        if (peek() == '}') {
          at++;
          return o;
        }
        take(',');
      }
    }
    if (c == '[') {
      at++;
      NSMutableArray *a = [NSMutableArray new];
      whitespace();
      if (peek() == ']') {
        at++;
        return a;
      }
      while (YES) {
        [a addObject:value(depth + 1)];
        whitespace();
        if (peek() == ']') {
          at++;
          return a;
        }
        take(',');
      }
    }
    if (c == '"')
      return string();
    for (NSString *literal in @[ @"true", @"false", @"null" ])
      if (c == [literal characterAtIndex:0]) {
        FMCRequire(at + literal.length <= text.length &&
                   [[text substringWithRange:NSMakeRange(at, literal.length)] isEqual:literal]);
        at += literal.length;
        return [literal isEqual:@"true"] ? @YES : [literal isEqual:@"false"] ? @NO : NSNull.null;
      }
    return number();
  }

public:
  FNCStrictParser(NSString *s) : text(s) {
  }
  id parse() {
    id result = value(0);
    whitespace();
    FMCRequire(at == text.length);
    return result;
  }
};
static id FNCParse(NSData *raw, NSUInteger limit) {
  FMCRequire([raw isKindOfClass:NSData.class] && raw.length > 0 && raw.length <= limit);
  NSString *utf8 = [[NSString alloc] initWithData:raw encoding:NSUTF8StringEncoding];
  FMCRequire(utf8 && [[utf8 dataUsingEncoding:NSUTF8StringEncoding] isEqual:raw]);
  return FNCStrictParser(utf8).parse();
}
static void FNCCut(FNCConfig &c, NSString *phase) {
  if (c.cut)
    c.cut(phase);
}
static BOOL FNCUUID(id s) {
  return [s isKindOfClass:NSString.class] && [s length] == 36 &&
         [[NSUUID alloc] initWithUUIDString:s] != nil && [[s lowercaseString] isEqual:s];
}
static BOOL FNCId(id s) {
  return [s isKindOfClass:NSString.class] && [s length] > 0 && [s length] <= 256 &&
         [s rangeOfString:@"^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$" options:NSRegularExpressionSearch]
                 .location != NSNotFound;
}
static NSData *FNCBase64(id raw, NSUInteger max) {
  FMCRequire([raw isKindOfClass:NSString.class]);
  NSData *v = [[NSData alloc] initWithBase64EncodedString:raw options:0];
  FMCRequire(v && v.length > 0 && v.length <= max &&
             [[v base64EncodedStringWithOptions:0] isEqual:raw]);
  return v;
}
static NSString *FNCRoot(FNCConfig &c) {
  return [c.session.root stringByAppendingPathComponent:@"network-legacy-v3"];
}
static NSString *FNCPath(FNCConfig &c, NSString *name) {
  return [FNCRoot(c) stringByAppendingPathComponent:name];
}
static NSData *FNCAAD(FNCConfig &c, NSString *purpose, NSString *domain, NSString *idValue) {
  return [[NSString stringWithFormat:@"%@\n%@\n%@\n%@\n%@", purpose, c.session.appId,
                                     c.session.installation, domain, idValue]
      dataUsingEncoding:NSUTF8StringEncoding];
}
static NSData *FNCRead(NSString *file, NSUInteger max) {
  NSData *v = FMCRead(file, max);
  if (v) {
    struct stat s;
    FMCRequire(lstat(file.fileSystemRepresentation, &s) == 0 && S_ISREG(s.st_mode) &&
               s.st_nlink == 1 && s.st_uid == geteuid() && !(s.st_mode & 0077));
  }
  return v;
}
static void FNCDirectory(FNCConfig &c, BOOL create) {
  FMCCheckDirectory(c.session.root, NO);
  NSString *root = FNCRoot(c);
  struct stat s;
  if (lstat(root.fileSystemRepresentation, &s) != 0) {
    FMCRequire(errno == ENOENT);
    if (!create)
      return;
    FMCRequire(mkdir(root.fileSystemRepresentation, 0700) == 0);
    FMCSync(c.session.root);
  }
  FMCCheckDirectory(root, NO);
  FMCRequire(lstat(root.fileSystemRepresentation, &s) == 0 && S_ISDIR(s.st_mode) &&
             s.st_uid == geteuid() && !(s.st_mode & 0077));
}
static NSArray *FNCTemps(FNCConfig &c) {
  FNCDirectory(c, NO);
  struct stat st;
  if (lstat(FNCRoot(c).fileSystemRepresentation, &st) != 0)
    return @[];
  NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:FNCRoot(c) error:nil];
  FMCRequire(names != nil);
  NSMutableArray *temps = [NSMutableArray new];
  for (NSString *name in names) {
    if ([@[ @"outer.prepare", @"negative.enc" ] containsObject:name]) {
      FNCRead(FNCPath(c, name), FNCOuterLimit);
      continue;
    }
    FMCRequire([name hasPrefix:FNCTempPrefix] && [name hasSuffix:@".part"]);
    NSString *idValue =
        [name substringWithRange:NSMakeRange(FNCTempPrefix.length,
                                             name.length - FNCTempPrefix.length - 5)];
    FMCRequire(FNCUUID(idValue) && temps.count < 8);
    FNCRead(FNCPath(c, name), FNCOuterLimit);
    [temps addObject:name];
  }
  return temps;
}
static NSUInteger FNCFileBytes(NSString *root, NSUInteger depth) {
  FMCRequire(depth <= 1);
  NSUInteger total = 0;
  NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:root error:nil];
  FMCRequire(names != nil);
  for (NSString *name in names) {
    NSString *file = [root stringByAppendingPathComponent:name];
    struct stat s;
    FMCRequire(lstat(file.fileSystemRepresentation, &s) == 0);
    if (S_ISDIR(s.st_mode)) {
      FMCRequire(depth == 0 && [name isEqual:@"network-legacy-v3"]);
      NSUInteger n = FNCFileBytes(file, depth + 1);
      FMCRequire(total <= FNCDiskLimit - n);
      total += n;
    } else {
      FMCRequire(S_ISREG(s.st_mode) && s.st_nlink == 1 && s.st_uid == geteuid() &&
                 !(s.st_mode & 0077) && s.st_size >= 0 && (uint64_t)s.st_size <= FNCDiskLimit);
      FMCRequire(total <= FNCDiskLimit - (NSUInteger)s.st_size);
      total += (NSUInteger)s.st_size;
    }
  }
  return total;
}
static void FNCWrite(FNCConfig &c, NSString *name, NSData *bytes) {
  FMCRequire(bytes && bytes.length <= FNCOuterLimit);
  FMCRequire(FNCTemps(c).count < 8);
  FNCDirectory(c, YES);
  NSString *path = FNCPath(c, name);
  struct stat s;
  if (lstat(path.fileSystemRepresentation, &s) == 0)
    FNCRead(path, FNCOuterLimit);
  else
    FMCRequire(errno == ENOENT);
  NSString *tmp = FNCPath(c, [NSString stringWithFormat:@"%@%@.part", FNCTempPrefix,
                                                        NSUUID.UUID.UUIDString.lowercaseString]);
  int fd = open(tmp.fileSystemRepresentation, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0600);
  FMCRequire(fd >= 0);
  @try {
    NSUInteger p = 0;
    while (p < bytes.length) {
      ssize_t n;
#ifdef FOUNDATION_NETWORK_COMPOSITE_TEST_WRITE
      n = FOUNDATION_NETWORK_COMPOSITE_TEST_WRITE(name, fd, (const uint8_t *)bytes.bytes + p,
                                                  bytes.length - p);
#else
      n = write(fd, (const uint8_t *)bytes.bytes + p, bytes.length - p);
#endif
      if (n < 0 && errno == EINTR)
        continue;
      FMCRequire(n > 0);
      p += (NSUInteger)n;
    }
    int synced;
#ifdef FOUNDATION_NETWORK_COMPOSITE_TEST_FSYNC
    synced = FOUNDATION_NETWORK_COMPOSITE_TEST_FSYNC(name, fd);
#else
    synced = fsync(fd);
#endif
    FMCRequire(synced == 0);
    FNCCut(c, [name stringByAppendingString:@":temp-fsync"]);
    FMCRequire(close(fd) == 0);
    fd = -1;
    FMCRequire(rename(tmp.fileSystemRepresentation, path.fileSystemRepresentation) == 0);
    FNCCut(c, [name stringByAppendingString:@":rename"]);
    FMCSync(FNCRoot(c));
    FNCCut(c, [name stringByAppendingString:@":directory-fsync"]);
  } @finally {
    if (fd >= 0)
      close(fd);
    unlink(tmp.fileSystemRepresentation);
  }
}
static void FNCSourceShape(FNCConfig &c, id source) {
  FMCExact(source, @[
    @"sourceVersion", @"sourceSessionCipherHash", @"sourceSetDigest", @"sourceCount",
    @"sourceFloors"
  ]);
  FMCRequire(FNCInteger(source[@"sourceVersion"]) && [source[@"sourceVersion"] isEqual:@2] &&
             FMCHex(source[@"sourceSessionCipherHash"]) && FMCHex(source[@"sourceSetDigest"]) &&
             FNCInteger(source[@"sourceCount"]) &&
             [source[@"sourceCount"] unsignedLongLongValue] <= 12000);
  id floors = source[@"sourceFloors"];
  FMCExact(floors, @[ @"platform", @"sessionProtected", @"sessionFileAnchor" ]);
  FMCRequire([floors[@"platform"] isEqual:@"ios"]);
  id p = floors[@"sessionProtected"];
  if (p != NSNull.null) {
    FMCExact(p, @[ @"formatVersion", @"version", @"digest", @"transactionId" ]);
    FMCRequire(FNCInteger(p[@"formatVersion"]) && [p[@"formatVersion"] isEqual:@1] &&
               [p[@"transactionId"] isKindOfClass:NSString.class] &&
               [p[@"transactionId"] length] == 36 &&
               [[NSUUID alloc] initWithUUIDString:p[@"transactionId"]] != nil);
    FMCRequire([FMCBinding(p)[@"digest"] isEqual:source[@"sourceSessionCipherHash"]]);
  }
  id anchor = floors[@"sessionFileAnchor"];
  FMCExact(anchor, @[ @"payload", @"tag" ]);
  id a = anchor[@"payload"];
  FMCExact(a, @[ @"formatVersion", @"installation", @"revision", @"digest", @"phase" ]);
  FMCRequire(FNCInteger(a[@"formatVersion"]) && [a[@"formatVersion"] isEqual:@2] &&
             [a[@"installation"] isEqual:c.session.installation] && FNCInteger(a[@"revision"]) &&
             FMCHex(a[@"digest"]) && [a[@"digest"] isEqual:source[@"sourceSessionCipherHash"]] &&
             [a[@"phase"] isEqual:@"committed"]);
  FNCBase64(anchor[@"tag"], 128);
}
static NSDictionary *FNCSourceFrom(id v) {
  NSMutableDictionary *r = [NSMutableDictionary new];
  for (NSString *key in @[
         @"sourceVersion", @"sourceSessionCipherHash", @"sourceSetDigest", @"sourceCount",
         @"sourceFloors"
       ])
    r[key] = v[key];
  return r;
}
static void FNCReference(FNCConfig &c, id ref) {
  FMCExact(ref, @[
    @"sourceVersion", @"sourceSessionCipherHash", @"sourceSetDigest", @"sourceCount",
    @"sourceFloors", @"formatVersion", @"purpose", @"installation", @"appId", @"domain", @"assetId",
    @"cipherHash"
  ]);
  FNCSourceShape(c, FNCSourceFrom(ref));
  FMCRequire(FNCInteger(ref[@"formatVersion"]) && [ref[@"formatVersion"] isEqual:@1] &&
             [ref[@"purpose"] isEqual:FNCAssetPurpose] &&
             [ref[@"installation"] isEqual:c.session.installation] &&
             [ref[@"appId"] isEqual:c.session.appId] && [ref[@"domain"] isEqual:@"network"] &&
             FNCUUID(ref[@"assetId"]) && FMCHex(ref[@"cipherHash"]));
}
static NSDictionary *FNCAsset(FNCConfig &c, NSData *cipher, NSDictionary *ref) {
  FNCReference(c, ref);
  FMCRequire(cipher && cipher.length <= FNCAssetLimit &&
             [FMCHash(cipher) isEqual:ref[@"cipherHash"]]);
  NSData *clear = c.session.open(cipher, FNCAAD(c, FNCAssetPurpose, @"network", ref[@"assetId"]));
  id asset = FNCParse(clear, FNCAssetLimit);
  FMCExact(asset, @[
    @"sourceVersion", @"sourceSessionCipherHash", @"sourceSetDigest", @"sourceCount",
    @"sourceFloors", @"formatVersion", @"purpose", @"installation", @"appId", @"domain", @"assetId",
    @"keys"
  ]);
  NSMutableDictionary *expected = [ref mutableCopy];
  [expected removeObjectForKey:@"cipherHash"];
  NSArray *keys = asset[@"keys"];
  FMCRequire([keys isKindOfClass:NSArray.class] && keys.count <= 12000 &&
             keys.count == [ref[@"sourceCount"] unsignedLongLongValue] &&
             [NSSet setWithArray:keys].count == keys.count);
  for (id key in keys)
    FMCRequire(FMCHex(key));
  expected[@"keys"] = keys;
  FMCRequire([asset isEqual:expected] &&
             [FMCHash(FMCJSON(keys, FNCAssetLimit)) isEqual:ref[@"sourceSetDigest"]]);
  return asset;
}
static NSDictionary *FNCInner(FNCConfig &c, NSDictionary *p) {
  return @{
    @"formatVersion" : @1,
    @"transactionId" : p[@"sessionTransactionId"],
    @"domain" : @"session",
    @"appId" : c.session.appId,
    @"installation" : c.session.installation,
    @"beforeCipherHash" : p[@"source"][@"sourceSessionCipherHash"],
    @"candidateHash" : p[@"sessionCandidateHash"],
    @"candidateCipher" : p[@"sessionCandidateCipher"],
    @"floors" : p[@"sessionFloors"]
  };
}
static NSData *FNCInnerEnvelope(FNCConfig &c, NSDictionary *inner) {
  NSData *sealed =
      c.session.seal(FMCJSON(inner, FMCJournalLimit), FMCAAD(c.session, inner[@"transactionId"]));
  FMCRequire(sealed);
  return FMCJSON(
      @{
        @"formatVersion" : @1,
        @"transactionId" : inner[@"transactionId"],
        @"cipher" : [sealed base64EncodedStringWithOptions:0]
      },
      FMCJournalLimit);
}
static void FNCPlan(FNCConfig &c, NSDictionary *p) {
  FMCExact(p, @[
    @"formatVersion", @"purpose", @"transactionId", @"sessionTransactionId", @"installation",
    @"appId", @"domain", @"assetReference", @"assetCandidateCipher", @"sessionCandidateHash",
    @"sessionCandidateCipher", @"source", @"sessionFloors"
  ]);
  FMCRequire(FNCInteger(p[@"formatVersion"]) && [p[@"formatVersion"] isEqual:@1] &&
             [p[@"purpose"] isEqual:FNCOuterPurpose] && FNCUUID(p[@"transactionId"]) &&
             FNCUUID(p[@"sessionTransactionId"]) &&
             ![p[@"transactionId"] isEqual:p[@"sessionTransactionId"]] &&
             [p[@"installation"] isEqual:c.session.installation] &&
             [p[@"appId"] isEqual:c.session.appId] && [p[@"domain"] isEqual:@"session"] &&
             FMCHex(p[@"sessionCandidateHash"]));
  FNCSourceShape(c, p[@"source"]);
  FNCReference(c, p[@"assetReference"]);
  FMCRequire([FNCSourceFrom(p[@"assetReference"]) isEqual:p[@"source"]]);
  NSData *asset = FNCBase64(p[@"assetCandidateCipher"], FNCAssetLimit),
         *target = FNCBase64(p[@"sessionCandidateCipher"], FMCCipherLimit);
  FMCRequire([FMCHash(target) isEqual:p[@"sessionCandidateHash"]]);
  FNCAsset(c, asset, p[@"assetReference"]);
  NSMutableDictionary *metadata = [p mutableCopy];
  [metadata removeObjectForKey:@"assetCandidateCipher"];
  [metadata removeObjectForKey:@"sessionCandidateCipher"];
  FNCJSON(metadata, FNCMetadataLimit);
  NSDictionary *inner = FNCInner(c, p);
  FMCDecodePreparedShape(c.session, FNCInnerEnvelope(c, inner));
  NSArray *rows = p[@"sessionFloors"];
  id protectedSource = p[@"source"][@"sourceFloors"][@"sessionProtected"];
  FMCRequire(FMCSame(rows[0][@"before"],
                     protectedSource == NSNull.null ? NSNull.null : FMCBinding(protectedSource)));
  id a = p[@"source"][@"sourceFloors"][@"sessionFileAnchor"][@"payload"];
  FMCRequire([rows[1][@"before"] isEqual:@{@"version" : a[@"revision"], @"digest" : a[@"digest"]}]);
}
static NSData *FNCEncode(FNCConfig &c, NSDictionary *plan) {
  NSData *plain = FNCJSON(plan, FNCOuterLimit),
         *sealed =
             c.session.seal(plain, FNCAAD(c, FNCOuterPurpose, @"session", plan[@"transactionId"]));
  FMCRequire(sealed);
  return FNCJSON(
      @{
        @"formatVersion" : @1,
        @"transactionId" : plan[@"transactionId"],
        @"cipher" : [sealed base64EncodedStringWithOptions:0]
      },
      FNCOuterLimit);
}
static NSDictionary *FNCDecode(FNCConfig &c, NSData *raw) {
  id e = FNCParse(raw, FNCOuterLimit);
  FMCExact(e, @[ @"formatVersion", @"transactionId", @"cipher" ]);
  FMCRequire(FNCInteger(e[@"formatVersion"]) && [e[@"formatVersion"] isEqual:@1] &&
             FNCUUID(e[@"transactionId"]));
  NSData *plain = c.session.open(FNCBase64(e[@"cipher"], FNCOuterLimit),
                                 FNCAAD(c, FNCOuterPurpose, @"session", e[@"transactionId"]));
  id plan = FNCParse(plain, FNCOuterLimit);
  FMCRequire([plan[@"transactionId"] isEqual:e[@"transactionId"]]);
  FNCPlan(c, plan);
  return plan;
}
static void FNCCheck(FNCConfig &c) {
  FMCRequire(c.validateSource && c.referenceFromCipher && c.validateTarget &&
             c.validateFullSourceFloors && c.commitPrepared && c.session.seal && c.session.open &&
             c.session.readActive && c.session.readFloor && c.session.validateStable &&
             c.session.validateCandidate);
  FMCConfigCheck(c.session);
  FMCRequire([c.session.domain isEqual:@"session"] && FNCId(c.session.appId) &&
             FNCId(c.session.installation));
  FNCTemps(c);
}
static uint64_t FNCMeasuredPeak(FNCConfig &c, NSDictionary *plan, NSData *outer) {
  NSUInteger current = FNCFileBytes(c.session.root, 0), inner = FMCJournalLimit,
             asset = FNCBase64(plan[@"assetCandidateCipher"], FNCAssetLimit).length;
  FMCRequire(outer.length <= FNCOuterLimit);
  // Do not double-count already durable targets on recovery. Keep all stale
  // controlled temporaries/other framework files charged; reserve two complete
  // encoded copies (target + temporary) of outer/asset, and the original 2MiB
  // hard cap for each ordinary-WAL copy (its randomized base64 slash escaping
  // cannot be predicted from a sample encryption), plus bounded
  // native anchor/marker growth. The SecItem system DB is expressly excluded.
  for (NSString *file in
       @[ FNCPath(c, @"outer.prepare"), FNCPath(c, @"negative.enc"), FMCJournalPath(c.session) ]) {
    NSData *v = FNCRead(file, FNCOuterLimit);
    if (v) {
      FMCRequire(current >= v.length);
      current -= v.length;
    }
  }
  uint64_t peak = (uint64_t)current + 2 * (uint64_t)outer.length + 2 * (uint64_t)asset +
                  2 * (uint64_t)inner + 4096;
  return peak;
}
static void FNCPeak(FNCConfig &c, NSDictionary *plan, NSData *outer) {
  FMCRequire(FNCMeasuredPeak(c, plan, outer) <= FNCDiskLimit);
}
static NSDictionary *FNCValidateReferencedForFinish(FNCConfig &c, NSDictionary *ref) {
  FNCCheck(c);
  FNCReference(c, ref);
  NSData *active = c.session.readActive();
  FMCRequire(active);
  id actual = c.referenceFromCipher(active);
  FMCRequire([actual isEqual:ref]);
  c.session.validateStable(active);
  FMCRequire(!FMCRead(FMCJournalPath(c.session), FMCJournalLimit));
  NSDictionary *asset = FNCAsset(c, FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit), ref);
  return asset;
}
static NSDictionary *FNCInspectReferenced(FNCConfig &c, NSDictionary *ref) {
  FNCCheck(c);
  FMCRequire(!FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit));
  return FNCValidateReferencedForFinish(c, ref);
}
static void FNCClearTempsAfterStable(FNCConfig &c) {
  for (NSString *name in FNCTemps(c))
    FMCRemove(FNCPath(c, name));
}
static void FNCMatchExistingInner(FNCConfig &c, NSDictionary *plan) {
  NSData *raw = FMCRead(FMCJournalPath(c.session), FMCJournalLimit);
  if (raw)
    FMCRequire([FMCDecodePreparedShape(c.session, raw) isEqual:FNCInner(c, plan)]);
}
static void FNCPosition(FNCConfig &c, NSDictionary *plan) {
  NSData *active = c.session.readActive();
  FMCRequire(active);
  BOOL after = [FMCHash(active) isEqual:plan[@"sessionCandidateHash"]];
  FMCRequire(after || [FMCHash(active) isEqual:plan[@"source"][@"sourceSessionCipherHash"]]);
  BOOL beforeSeen = NO, allAfter = YES;
  for (NSUInteger i = 0; i < [plan[@"sessionFloors"] count]; i++) {
    NSDictionary *row = plan[@"sessionFloors"][i], *actual = c.session.readFloor(row[@"name"]);
    id binding = actual ? FMCBinding(actual) : NSNull.null;
    BOOL isAfter = FMCSame(binding, row[@"after"]), isBefore = FMCSame(binding, row[@"before"]);
    FMCRequire(isAfter || isBefore);
    if (isAfter && !isBefore) {
      FMCRequire(!beforeSeen);
      if (i == 0)
        FMCRequire([actual[@"transactionId"] isEqual:plan[@"sessionTransactionId"]]);
    }
    if (!isAfter) {
      beforeSeen = YES;
      allAfter = NO;
    }
  }
  FMCRequire(!after || allAfter);
}
static void FNCFinish(FNCConfig &c, NSDictionary *plan, NSData *outer) {
  FNCMatchExistingInner(c, plan);
  FNCPosition(c, plan);
  NSData *active = c.session.readActive();
  FMCRequire(active);
  BOOL before = [FMCHash(active) isEqual:plan[@"source"][@"sourceSessionCipherHash"]],
       after = [FMCHash(active) isEqual:plan[@"sessionCandidateHash"]];
  FMCRequire(before || after);
  NSDictionary *asset =
      FNCAsset(c, FNCBase64(plan[@"assetCandidateCipher"], FNCAssetLimit), plan[@"assetReference"]);
  if (before)
    c.validateSource(active, plan[@"source"], asset[@"keys"]);
  c.validateTarget(FNCBase64(plan[@"sessionCandidateCipher"], FMCCipherLimit),
                   plan[@"assetReference"]);
  c.session.validateCandidate(FNCBase64(plan[@"sessionCandidateCipher"], FMCCipherLimit),
                              plan[@"sessionFloors"]);
  c.validateFullSourceFloors(plan[@"source"][@"sourceFloors"], FNCInner(c, plan));
  FNCPeak(c, plan, outer);
  NSData *existingAsset = FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit),
         *candidateAsset = FNCBase64(plan[@"assetCandidateCipher"], FNCAssetLimit);
  if (existingAsset)
    FMCRequire([existingAsset isEqual:candidateAsset]);
  else {
    FMCRequire(before);
    FNCWrite(c, @"negative.enc", candidateAsset);
    FNCCut(c, @"asset-published");
  }
  FMCRequire([FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit) isEqual:candidateAsset]);
  FNCAsset(c, candidateAsset, plan[@"assetReference"]);
  FNCCut(c, @"asset-verified");
  NSDictionary *inner = FNCInner(c, plan);
  c.commitPrepared(
      inner, plan[@"source"][@"sourceFloors"],
      ^(NSDictionary *expected, NSDictionary *sourceFloors) {
        NSData *durable = FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit);
        FMCRequire(durable && [durable isEqual:outer]);
        NSDictionary *authenticated = FNCDecode(c, durable);
        FMCRequire([authenticated isEqual:plan] && [FNCInner(c, authenticated) isEqual:expected] &&
                   [authenticated[@"source"][@"sourceFloors"] isEqual:sourceFloors]);
        FMCRequire([FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit) isEqual:candidateAsset]);
        FNCPosition(c, authenticated);
      });
  FNCCut(c, @"session-committed");
  FNCValidateReferencedForFinish(c, plan[@"assetReference"]);
  FMCRequire(
      [c.session.readActive() isEqual:FNCBase64(plan[@"sessionCandidateCipher"], FMCCipherLimit)]);
  c.validateFullSourceFloors(plan[@"source"][@"sourceFloors"], inner);
  FNCCut(c, @"target-verified");
  FMCRemove(FNCPath(c, @"outer.prepare"));
  FNCCut(c, @"outer-gc");
  FNCClearTempsAfterStable(c);
}
// A caller may explicitly request only bounded composite-temp collection after
// authenticating the stable Session and exact referenced asset. NO_PENDING alone
// never calls this and grants no readiness or cleanup authority.
static void FNCPruneStableTemps(FNCConfig &c) {
  FNCCheck(c);
  FMCRequire(!FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit) &&
             !FMCRead(FMCJournalPath(c.session), FMCJournalLimit));
  NSData *active = c.session.readActive();
  FMCRequire(active);
  id ref = c.referenceFromCipher(active);
  c.session.validateStable(active);
  if (ref != NSNull.null)
    FNCInspectReferenced(c, ref);
  else
    FMCRequire(!FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit));
  FNCClearTempsAfterStable(c);
}
static FNCResult FNCRecover(FNCConfig &c) {
  FNCCheck(c);
  NSData *outer = FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit);
  if (!outer) {
    NSData *active = c.session.readActive();
    FMCRequire(active);
    id ref = c.referenceFromCipher(active);
    if (ref != NSNull.null)
      FNCAsset(c, FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit), ref);
    else
      FMCRequire(!FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit));
    return FNCResult::NO_PENDING;
  }
  NSDictionary *plan = FNCDecode(c, outer);
  FNCFinish(c, plan, outer);
  return FNCResult::RECOVERED;
}
static FNCResult FNCPrepareAndCommit(FNCConfig &c, NSDictionary *input) {
  FNCCheck(c);
  NSUInteger nodes = 0;
  FNCValidateNumbers(input, 0, &nodes);
  NSDictionary *plan = FNCParse(FNCJSON(input, FNCOuterLimit), FNCOuterLimit);
  FNCPlan(c, plan);
  NSData *outer = FNCEncode(c, plan);
  FMCRequire([FNCDecode(c, outer) isEqual:plan]);
  NSData *pending = FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit);
  if (pending) {
    FMCRequire([FNCDecode(c, pending) isEqual:plan]);
    FNCFinish(c, plan, pending);
    return FNCResult::RECOVERED;
  }
  FMCRequire(!FMCRead(FMCJournalPath(c.session), FMCJournalLimit) &&
             !FNCRead(FNCPath(c, @"negative.enc"), FNCAssetLimit));
  NSData *active = c.session.readActive();
  FMCRequire(active && [FMCHash(active) isEqual:plan[@"source"][@"sourceSessionCipherHash"]] &&
             c.referenceFromCipher(active) == NSNull.null);
  c.session.validateStable(active);
  NSDictionary *asset =
      FNCAsset(c, FNCBase64(plan[@"assetCandidateCipher"], FNCAssetLimit), plan[@"assetReference"]);
  c.validateSource(active, plan[@"source"], asset[@"keys"]);
  c.validateTarget(FNCBase64(plan[@"sessionCandidateCipher"], FMCCipherLimit),
                   plan[@"assetReference"]);
  c.session.validateCandidate(FNCBase64(plan[@"sessionCandidateCipher"], FMCCipherLimit),
                              plan[@"sessionFloors"]);
  c.validateFullSourceFloors(plan[@"source"][@"sourceFloors"], FNCInner(c, plan));
  FNCPeak(c, plan, outer);
  FNCWrite(c, @"outer.prepare", outer);
  FNCCut(c, @"outer-prepared");
  FMCRequire([FNCRead(FNCPath(c, @"outer.prepare"), FNCOuterLimit) isEqual:outer]);
  FNCDecode(c, outer);
  FNCFinish(c, plan, outer);
  return FNCResult::COMMITTED;
}
