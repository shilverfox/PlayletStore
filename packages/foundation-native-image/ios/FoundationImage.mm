#import "FoundationImage.h"
#import "FoundationImageHostConfiguration.h"
#import "FoundationImageLifecycleOwnerV3.h"
#import <FoundationNativeStorage/FoundationSessionCrypto.h>
#import <FoundationNativeStorage/FoundationRecoverableMetadataCommit.h>
#import <React/RCTViewManager.h>
#import <ImageIO/ImageIO.h>
#import <CommonCrypto/CommonDigest.h>
#import <CommonCrypto/CommonHMAC.h>
#import <Security/Security.h>
#import <math.h>
#import <fcntl.h>
#import <unistd.h>
#import <stdio.h>
#import <sys/file.h>

static const NSUInteger FIEncoded = 8 * 1024 * 1024, FIMemory = 32 * 1024 * 1024,
                        FIDisk = 64 * 1024 * 1024;
static NSString *FIHash(NSString *text) {
  NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
  NSMutableString *out = [NSMutableString new];
  for (int i = 0; i < CC_SHA256_DIGEST_LENGTH; i++)
    [out appendFormat:@"%02x", digest[i]];
  return out;
}
static BOOL FIIdentity(id value) {
  return [value isKindOfClass:NSString.class] && [value length] > 0 && [value length] <= 256 &&
         [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound;
}
static BOOL FIInteger(id value) {
  if (![value isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID())
    return NO;
  double d = [value doubleValue];
  return isfinite(d) && d >= 0 && d <= 9007199254740991.0 && floor(d) == d;
}

// Store monitor precedes this process/OS lock. Recursive calls keep the same fd.
static thread_local unsigned FIDepth = 0;
static NSString *FIRoot() {
  NSString *base = FMCCanonicalContainerBase(
      NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
          .firstObject);
  return [base stringByAppendingPathComponent:@"foundation-image-identities-v2"];
}
static BOOL FINoLink(NSString *path) {
  return ![[NSFileManager.defaultManager attributesOfItemAtPath:path error:nil][NSFileType]
      isEqual:NSFileTypeSymbolicLink];
}
class FIIdentityGuard {
  int fd = -1;
  bool nested = false;

public:
  bool valid = false;
  FIIdentityGuard() {
    if (FIDepth) {
      FIDepth++;
      nested = true;
      valid = true;
      return;
    }
    NSString *root = nil;
    @try {
      root = FIRoot();
      FMCCheckDirectory(root, YES);
    } @catch (NSException *e) {
      return;
    }
    if (!FINoLink(root) ||
        ![NSFileManager.defaultManager createDirectoryAtPath:root
                                 withIntermediateDirectories:YES
                                                  attributes:@{
                                                    NSFilePosixPermissions : @0700
                                                  }
                                                       error:nil])
      return;
    if (![[NSURL fileURLWithPath:root] setResourceValue:@YES
                                                 forKey:NSURLIsExcludedFromBackupKey
                                                  error:nil])
      return;
    fd = open([root stringByAppendingPathComponent:@"index.lock"].UTF8String,
              O_CREAT | O_RDWR | O_NONBLOCK | O_NOFOLLOW, 0600);
    if (fd < 0)
      return;
    struct stat lockInfo;
    if (fstat(fd, &lockInfo) != 0 || !S_ISREG(lockInfo.st_mode))
      return;
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 5;
    while (flock(fd, LOCK_EX | LOCK_NB) != 0) {
      if (errno != EWOULDBLOCK || NSProcessInfo.processInfo.systemUptime >= deadline)
        return;
      usleep(10000);
    }
    FIDepth = 1;
    valid = true;
  }
  ~FIIdentityGuard() {
    if (valid) {
      FIDepth--;
      if (!nested)
        flock(fd, LOCK_UN);
    }
    if (!nested && fd >= 0)
      close(fd);
  }
};
static NSString *FIHostInstallation() {
  NSData *data = FoundationImageReadExistingInstallationSecret();
  if (data.length != 32)
    return nil;
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
  NSMutableString *result = [NSMutableString new];
  for (unsigned i = 0; i < sizeof(digest); i++)
    [result appendFormat:@"%02x", digest[i]];
  return result;
}
static NSDictionary *FISelection = nil;
static NSDictionary *FISecureQuery() {
  NSString *installation = FIHostInstallation();
  if (!installation || !NSBundle.mainBundle.bundleIdentifier)
    return nil;
  return @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService :
        [NSString stringWithFormat:@"foundation.image.identity.v2.%@.%@",
                                   NSBundle.mainBundle.bundleIdentifier, installation],
    (__bridge id)kSecAttrAccount : @"floor",
    (__bridge id)kSecAttrSynchronizable : @NO
  };
}
static NSDictionary *FISecureFloor(OSStatus *status) {
  NSDictionary *base = FISecureQuery();
  if (!base) {
    *status = errSecParam;
    return nil;
  }
  NSMutableDictionary *query = [base mutableCopy];
  query[(__bridge id)kSecReturnData] = @YES;
  query[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
  CFTypeRef raw = NULL;
  *status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &raw);
  if (*status != errSecSuccess) {
    if (raw)
      CFRelease(raw);
    return nil;
  }
  NSData *bytes = CFBridgingRelease(raw);
  if (![bytes isKindOfClass:NSData.class] || bytes.length > 1024) {
    *status = errSecDecode;
    return nil;
  }
  NSDictionary *floor = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:nil];
  if (![floor isKindOfClass:NSDictionary.class] ||
      ![[NSSet setWithArray:floor.allKeys] isEqual:[NSSet setWithArray:@[ @"version", @"key" ]]] ||
      !FIInteger(floor[@"version"]) || [floor[@"version"] unsignedLongLongValue] < 1 ||
      ![floor[@"key"] isKindOfClass:NSString.class] ||
      [[NSData alloc] initWithBase64EncodedString:floor[@"key"] options:0].length != 32) {
    *status = errSecDecode;
    return nil;
  }
  return floor;
}
static NSString *FIMAC(NSString *body, NSDictionary *floor) {
  NSData *key = [[NSData alloc] initWithBase64EncodedString:floor[@"key"] options:0],
         *data = [[NSString stringWithFormat:@"%@\n%@\n%@", NSBundle.mainBundle.bundleIdentifier,
                                             FIHostInstallation(), body]
             dataUsingEncoding:NSUTF8StringEncoding];
  unsigned char tag[CC_SHA256_DIGEST_LENGTH];
  CCHmac(kCCHmacAlgSHA256, key.bytes, key.length, data.bytes, data.length, tag);
  return [[NSData dataWithBytes:tag length:sizeof(tag)] base64EncodedStringWithOptions:0];
}
static BOOL FIValidIdentity(NSDictionary *idn) {
  if (![idn isKindOfClass:NSDictionary.class])
    return NO;
  if (![idn[@"installation"] isEqual:FIHostInstallation()] ||
      ![idn[@"appId"] isEqual:NSBundle.mainBundle.bundleIdentifier])
    return NO;
  if (![idn isKindOfClass:NSDictionary.class] ||
      ![[NSSet setWithArray:idn.allKeys]
          isEqual:[NSSet setWithArray:@[
            @"installation", @"appId", @"environment", @"accountId", @"generation"
          ]]])
    return NO;
  for (NSString *key in @[ @"installation", @"appId", @"environment", @"accountId" ]) {
    NSString *v = idn[key];
    if (!FIIdentity(v) ||
        ![[v stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]
            isEqual:v])
      return NO;
  }
  return [@[ @"development", @"staging", @"production" ] containsObject:idn[@"environment"]] &&
         FIInteger(idn[@"generation"]) && [idn[@"generation"] unsignedLongLongValue] >= 1;
}
static NSString *FIIdentityKey(NSDictionary *idn) {
  if (!FIValidIdentity(idn))
    return nil;
  return [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:@[
                             idn[@"installation"], idn[@"appId"], idn[@"environment"],
                             idn[@"accountId"], idn[@"generation"]
                           ]
                                                                        options:0
                                                                          error:nil]
                               encoding:NSUTF8StringEncoding];
}
static BOOL FISyncRoot() {
  int fd = open(FIRoot().UTF8String, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  if (fd < 0)
    return NO;
  BOOL ok = fsync(fd) == 0;
  close(fd);
  return ok;
}
static NSData *FICommitKey() {
  NSData *secret = FoundationImageReadExistingInstallationSecret();
  FMCRequire(secret.length == 32);
  NSString *scope =
      [NSString stringWithFormat:@"foundation-image-identity-key-v3\n%@\n%@",
                                 NSBundle.mainBundle.bundleIdentifier, FIHostInstallation()];
  NSData *context = [scope dataUsingEncoding:NSUTF8StringEncoding];
  unsigned char bytes[CC_SHA256_DIGEST_LENGTH];
  CCHmac(kCCHmacAlgSHA256, secret.bytes, secret.length, context.bytes, context.length, bytes);
  return [NSData dataWithBytes:bytes length:sizeof(bytes)];
}
static NSData *FICommitAAD() {
  return [[NSString stringWithFormat:@"foundation-image-index-v3\n%@\n%@",
                                     NSBundle.mainBundle.bundleIdentifier, FIHostInstallation()]
      dataUsingEncoding:NSUTF8StringEncoding];
}
static NSDictionary *FICommitQuery() {
  NSMutableDictionary *q = [FISecureQuery() mutableCopy];
  FMCRequire(q != nil);
  q[(__bridge id)kSecAttrAccount] = @"commit-v3";
  return q;
}
static NSDictionary *FIReadCommitFloor() {
  NSMutableDictionary *q = [FICommitQuery() mutableCopy];
  q[(__bridge id)kSecReturnData] = @YES;
  q[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
  CFTypeRef raw = NULL;
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)q, &raw);
  if (status == errSecItemNotFound) {
    if (raw)
      CFRelease(raw);
    return nil;
  }
  FMCRequire(status == errSecSuccess);
  NSData *data = CFBridgingRelease(raw);
  NSDictionary *v = FMCParse(data, 1024);
  FMCExact(v, @[ @"formatVersion", @"version", @"digest", @"transactionId" ]);
  FMCRequire(FMCInteger(v[@"formatVersion"]) && [v[@"formatVersion"] isEqual:@1] &&
             FMCInteger(v[@"version"]) && [v[@"version"] unsignedLongLongValue] > 0 &&
             FMCHex(v[@"digest"]) && [v[@"transactionId"] isKindOfClass:NSString.class] &&
             [[NSUUID alloc] initWithUUIDString:v[@"transactionId"]] != nil);
  return v;
}
static void FIStoreSecure(NSDictionary *query, NSDictionary *value, BOOL existing) {
  NSMutableDictionary *q = [query mutableCopy];
  NSDictionary *attrs = @{
    (__bridge id)kSecValueData : FMCJSON(value, 1024),
    (__bridge id)kSecAttrAccessible : (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
  };
  OSStatus status;
  if (existing)
    status = SecItemUpdate((__bridge CFDictionaryRef)q, (__bridge CFDictionaryRef)attrs);
  else {
    [q addEntriesFromDictionary:attrs];
    status = SecItemAdd((__bridge CFDictionaryRef)q, NULL);
  }
  FMCRequire(status == errSecSuccess);
}
static NSDictionary *FIOriginalFloor() {
  OSStatus status;
  NSDictionary *v = FISecureFloor(&status);
  FMCRequire(v || status == errSecItemNotFound);
  return v;
}
static void FIValidateDocument(NSDictionary *doc, NSNumber *version) {
  FMCExact(doc, @[ @"formatVersion", @"revision", @"selection", @"records" ]);
  FMCRequire(FIInteger(doc[@"formatVersion"]) && [doc[@"formatVersion"] isEqual:@2] &&
             FIInteger(doc[@"revision"]) && [doc[@"revision"] isEqual:version] &&
             [doc[@"records"] isKindOfClass:NSMutableArray.class] &&
             [doc[@"records"] count] <= 256);
  id selection = doc[@"selection"];
  FMCRequire(selection == NSNull.null || FIValidIdentity(selection));
  NSMutableSet *seen = [NSMutableSet new];
  for (NSDictionary *record in doc[@"records"]) {
    FMCExact(record, @[ @"identity", @"status" ]);
    FMCRequire([@[ @"prepared", @"pending", @"completed" ] containsObject:record[@"status"]]);
    NSString *identity = FIIdentityKey(record[@"identity"]);
    FMCRequire(identity && ![seen containsObject:identity]);
    [seen addObject:identity];
  }
}
static NSMutableDictionary *FIDecodeIndex(NSData *raw, NSNumber *version, NSDictionary *legacy) {
  id envelope = FMCParse(raw, 524288);
  NSData *body;
  if (envelope[@"formatVersion"]) {
    FMCExact(envelope, @[ @"formatVersion", @"cipher" ]);
    FMCRequire(FIInteger(envelope[@"formatVersion"]) && [envelope[@"formatVersion"] isEqual:@3] &&
               [envelope[@"cipher"] isKindOfClass:NSString.class]);
    NSData *cipher = [[NSData alloc] initWithBase64EncodedString:envelope[@"cipher"] options:0];
    NSError *error = nil;
    body = [FSSessionCrypto open:cipher key:FICommitKey() aad:FICommitAAD() error:&error];
    FMCRequire(body);
  } else {
    FMCExact(envelope, @[ @"body", @"mac" ]);
    FMCRequire(legacy && [envelope[@"body"] isKindOfClass:NSString.class] &&
               [envelope[@"mac"] isKindOfClass:NSString.class] &&
               [FIMAC(envelope[@"body"], legacy) isEqual:envelope[@"mac"]]);
    body = [envelope[@"body"] dataUsingEncoding:NSUTF8StringEncoding];
  }
  NSMutableDictionary *doc = FMCParse(body, 250000);
  FIValidateDocument(doc, version);
  return doc;
}
static FMCConfig FICommitConfig(BOOL bootstrap) {
  FMCConfig c{};
  c.root = FIRoot();
  c.domain = @"image";
  c.appId = NSBundle.mainBundle.bundleIdentifier;
  c.installation = FIHostInstallation();
  c.floorNames = @[ @"image-protected", @"image-legacy-floor" ];
  c.cipherLimit = 524288;
  NSData *key = FICommitKey();
  NSString *file = [c.root stringByAppendingPathComponent:@"index.json"],
           *anchor = [c.root.stringByDeletingLastPathComponent
               stringByAppendingPathComponent:@"foundation-image-identities-v2.anchor"],
           *marker = [c.root stringByAppendingPathComponent:@"commit-v3.marker"];
  c.readActive = ^NSData * {
    return FMCRead(file, 524288);
  };
  c.readFloor = ^NSDictionary *(NSString *name) {
    if ([name isEqual:@"image-protected"])
      return FIReadCommitFloor();
    NSDictionary *v = FIOriginalFloor();
    return v ? @{@"version" : v[@"version"], @"digest" : FMCHash(FMCJSON(v, 1024))} : nil;
  };
  c.writeFloor = ^(NSString *name, NSDictionary *binding, NSString *tx, NSData *candidate) {
    if ([name isEqual:@"image-protected"]) {
      FIStoreSecure(
          FICommitQuery(), @{
            @"formatVersion" : @1,
            @"version" : binding[@"version"],
            @"digest" : binding[@"digest"],
            @"transactionId" : tx
          },
          FIReadCommitFloor() != nil);
    } else {
      NSDictionary *old = FIOriginalFloor(), *value = @{
        @"version" : binding[@"version"],
        @"key" : old ? old[@"key"] : [key base64EncodedStringWithOptions:0]
      };
      FMCRequire([FMCHash(FMCJSON(value, 1024)) isEqual:binding[@"digest"]]);
      FIStoreSecure(FISecureQuery(), value, old != nil);
    }
  };
  c.publish = ^(NSData *candidate) {
    FMCAtomic(file, candidate, 524288, nil);
  };
  c.finalize = ^(NSData *candidate) {
    FMCAtomic(anchor, [@"1" dataUsingEncoding:NSUTF8StringEncoding], 8, nil);
    FMCRequire([[NSURL fileURLWithPath:anchor] setResourceValue:@YES
                                                         forKey:NSURLIsExcludedFromBackupKey
                                                          error:nil]);
    FMCAtomic(marker, [@"foundation-image-commit-v3" dataUsingEncoding:NSUTF8StringEncoding], 128,
              nil);
  };
  c.validateStable = ^(NSData *active) {
    NSDictionary *floor = FIOriginalFloor(), *commitHead = FIReadCommitFloor();
    NSData *original = FMCRead(anchor, 8), *enrolled = FMCRead(marker, 128);
    if (!active) {
      FMCRequire(bootstrap && !floor && !commitHead && !original && !enrolled);
      return;
    }
    FMCRequire(floor && [original isEqual:[@"1" dataUsingEncoding:NSUTF8StringEncoding]]);
    FIDecodeIndex(active, floor[@"version"], floor);
    if (commitHead)
      FMCRequire([commitHead[@"digest"] isEqual:FMCHash(active)] &&
                 [enrolled isEqual:[@"foundation-image-commit-v3"
                                       dataUsingEncoding:NSUTF8StringEncoding]]);
    else
      FMCRequire(!enrolled);
  };
  c.validateCandidate = ^(NSData *candidate, NSArray *rows) {
    FMCRequire(rows.count == 2);
    FIDecodeIndex(candidate, rows[1][@"after"][@"version"], nil);
    NSDictionary *old = FIOriginalFloor(), *planned = @{
      @"version" : rows[1][@"after"][@"version"],
      @"key" : old ? old[@"key"] : [key base64EncodedStringWithOptions:0]
    };
    FMCRequire([FMCHash(FMCJSON(planned, 1024)) isEqual:rows[1][@"after"][@"digest"]]);
  };
  c.seal = ^NSData *(NSData *plain, NSData *aad) {
    NSError *error = nil;
    NSData *cipher = [FSSessionCrypto seal:plain key:key aad:aad error:&error];
    FMCRequire(cipher);
    return cipher;
  };
  c.open = ^NSData *(NSData *cipher, NSData *aad) {
    NSError *error = nil;
    NSData *plain = [FSSessionCrypto open:cipher key:key aad:aad error:&error];
    FMCRequire(plain);
    return plain;
  };
  return c;
}
static BOOL FIWriteIndex(NSArray *records) {
  @try {
    FMCRequire(FIDepth > 0);
    FMCConfig c = FICommitConfig(YES);
    FMCRecover(c);
    NSDictionary *old = FIOriginalFloor(), *commitHead = FIReadCommitFloor();
    uint64_t version = old ? [old[@"version"] unsignedLongLongValue] : 0,
             commit = commitHead ? [commitHead[@"version"] unsignedLongLongValue] : 0;
    FMCRequire(version < 9007199254740991ULL && commit < 9007199254740991ULL);
    NSData *plain = FMCJSON(
        @{
          @"formatVersion" : @2,
          @"revision" : @(version + 1),
          @"selection" : FISelection ?: NSNull.null,
          @"records" : records
        },
        250000);
    NSError *error = nil;
    NSData *cipher = [FSSessionCrypto seal:plain key:FICommitKey() aad:FICommitAAD() error:&error];
    FMCRequire(cipher);
    NSData *candidate = FMCJSON(
        @{@"formatVersion" : @3,
          @"cipher" : [cipher base64EncodedStringWithOptions:0]},
        524288);
    NSDictionary *nextLegacy = @{
      @"version" : @(version + 1),
      @"key" : old ? old[@"key"] : [FICommitKey() base64EncodedStringWithOptions:0]
    };
    FMCCommit(c, candidate, @[
      @{@"version" : @(commit + 1),
        @"digest" : FMCHash(candidate)},
      @{@"version" : @(version + 1),
        @"digest" : FMCHash(FMCJSON(nextLegacy, 1024))}
    ]);
    return YES;
  } @catch (NSException *e) {
    return NO;
  }
}
static NSMutableArray *FIReadIndex() {
  if (!FIDepth)
    return nil;
  @try {
    FMCConfig c = FICommitConfig(NO);
    FMCRecover(c);
    NSData *active = c.readActive();
    if (!active) {
      NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:FIRoot() error:nil];
      FMCRequire(names && [names isEqual:@[ @"index.lock" ]] && !FIOriginalFloor() &&
                 !FIReadCommitFloor());
      if (!FIWriteIndex(@[]))
        return nil;
      active = c.readActive();
    }
    c.validateStable(active);
    NSDictionary *floor = FIOriginalFloor();
    NSMutableDictionary *doc = FIDecodeIndex(active, floor[@"version"], floor);
    FISelection = doc[@"selection"] == NSNull.null ? nil : doc[@"selection"];
    return doc[@"records"];
  } @catch (NSException *e) {
    return nil;
  }
}
static NSMutableDictionary *FIFind(NSArray *records, NSDictionary *identity) {
  NSString *key = FIIdentityKey(identity);
  for (NSMutableDictionary *record in records)
    if ([FIIdentityKey(record[@"identity"]) isEqual:key])
      return record;
  return nil;
}
static NSString *FISelectIdentity(NSMutableArray *records, NSDictionary *identity) {
  if (![FIFind(records, identity)[@"status"] isEqual:@"prepared"])
    return @"E_IMAGE_IDENTITY_RETIRED";
  if (FISelection && ([identity[@"generation"] unsignedLongLongValue] <
                          [FISelection[@"generation"] unsignedLongLongValue] ||
                      ([identity[@"generation"] isEqual:FISelection[@"generation"]] &&![identity
                          isEqual:FISelection])))
    return @"E_IMAGE_IDENTITY_STALE";
  if (![FISelection isEqual:identity]) {
    FISelection = identity;
    if (!FIWriteIndex(records))
      return @"E_IMAGE_LEDGER_IO";
  }
  return nil;
}
static BOOL FIPrepared(NSDictionary *identity) {
  FIIdentityGuard guard;
  if (!guard.valid)
    return NO;
  NSArray *records = FIReadIndex();
  return
      [FISelection isEqual:identity] && [FIFind(records, identity)[@"status"] isEqual:@"prepared"];
}
static NSString *FIDirectory(NSDictionary *identity) {
  NSString *key = FIIdentityKey(identity);
  if (!key)
    return nil;
  NSString *dir =
      [FIRoot() stringByAppendingPathComponent:[@"cache-" stringByAppendingString:FIHash(key)]];
  return FINoLink(dir) ? dir : nil;
}
static BOOL FIRemoveIdentity(NSDictionary *identity) {
  NSString *dir = FIDirectory(identity);
  if (!dir)
    return NO;
  NSFileManager *fm = NSFileManager.defaultManager;
  if (![fm fileExistsAtPath:dir])
    return YES;
  NSDirectoryEnumerator *walk = [fm enumeratorAtPath:dir];
  for (NSString *name in walk)
    if (!FINoLink([dir stringByAppendingPathComponent:name]))
      return NO;
  return [fm removeItemAtPath:dir error:nil] && FISyncRoot();
}
id FoundationImageWithLegacySnapshotV3(id (^work)(NSDictionary *)) {
  FIIdentityGuard guard;
  FMCRequire(guard.valid);
  NSFileManager *fm = NSFileManager.defaultManager;
  for (NSString *privacy in @[ @"private", @"public" ]) {
    NSString *root =
        [NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES).firstObject
            stringByAppendingPathComponent:[NSString stringWithFormat:@"foundation-images-%@-v1",
                                                                      privacy]];
    FMCRequire(FINoLink(root));
    for (NSString *path in [fm subpathsAtPath:root]) {
      NSDictionary *a = [fm attributesOfItemAtPath:[root stringByAppendingPathComponent:path]
                                             error:nil];
      FMCRequire([a[NSFileType] isEqual:NSFileTypeDirectory]);
    }
  }
  NSString *file = [FIRoot() stringByAppendingPathComponent:@"index.json"];
  if (![fm fileExistsAtPath:file] && !FIOriginalFloor() && !FIReadCommitFloor() &&
      ![fm fileExistsAtPath:[FIRoot() stringByAppendingPathComponent:@"metadata-prepare.enc"]]) {
    FMCRequire(![fm fileExistsAtPath:[FIRoot().stringByDeletingLastPathComponent
                                         stringByAppendingPathComponent:
                                             @"foundation-image-identities-v2.anchor"]]);
    FMCRequire([[NSSet setWithArray:[fm contentsOfDirectoryAtPath:FIRoot() error:nil]]
        isEqual:[NSSet setWithObject:@"index.lock"]]);
    return work(nil);
  }
  NSArray *records = FIReadIndex();
  FMCRequire(records != nil);
  NSString *sourceDigest = FMCHash(FMCRead(file, 524288));
  NSMutableArray *legacy = [NSMutableArray new];
  NSMutableSet *mapped = [NSMutableSet new];
  for (NSDictionary *row in records) {
    NSDictionary *identity = row[@"identity"];
    NSString *directory = FIDirectory(identity),
             *name = [@"image-v2/" stringByAppendingString:FIHash(FIIdentityKey(identity))];
    FMCRequire(directory && FINoLink(directory));
    [mapped addObject:directory.lastPathComponent];
    NSArray *files = [fm contentsOfDirectoryAtPath:directory error:nil];
    if ([fm fileExistsAtPath:directory])
      FMCRequire(files != nil);
    else
      files = @[];
    NSMutableArray *temporary = [NSMutableArray new];
    for (NSString *filename in files) {
      NSDictionary *a =
          [fm attributesOfItemAtPath:[directory stringByAppendingPathComponent:filename] error:nil];
      FMCRequire([a[NSFileType] isEqual:NSFileTypeRegular] &&
                 ([filename rangeOfString:@"^[a-f0-9]{64}\\.img$" options:NSRegularExpressionSearch]
                          .location != NSNotFound ||
                  [filename rangeOfString:@"^\\.incoming-[A-Fa-f0-9-]{36}$"
                                  options:NSRegularExpressionSearch]
                          .location != NSNotFound));
      if ([filename hasPrefix:@".incoming-"])
        [temporary addObject:[name stringByAppendingPathComponent:filename]];
    }
    NSString *status =
        [row[@"status"] isEqual:@"pending"]
            ? @"retiring"
            : ([row[@"status"] isEqual:@"completed"] ? (files.count ? @"retiring" : @"completed")
                                                     : @"prepared");
    [legacy addObject:[@{
              @"identity" : identity,
              @"status" : status,
              @"payload" : [@{@"namespace" : name, @"temporaryFiles" : temporary} mutableCopy],
              @"sourceVersion" : @2,
              @"sourceDigest" : sourceDigest
            } mutableCopy]];
  }
  for (NSString *name in [fm contentsOfDirectoryAtPath:FIRoot() error:nil])
    if ([name hasPrefix:@"cache-"])
      FMCRequire([mapped containsObject:name]);
  return work(@{@"legacy" : legacy, @"references" : @{@"selection" : FISelection ?: NSNull.null}});
}
@interface FIEntry : NSObject
@property(nonatomic, strong) UIImage *image;
@property(nonatomic, copy) NSDictionary *identity;
@property(nonatomic, copy) NSString *key;
@property(nonatomic) BOOL privateImage;
@property(nonatomic) BOOL cacheable;
@property(nonatomic) NSUInteger bytes;
@property(nonatomic) NSTimeInterval expires;
@end
@implementation FIEntry
@end
@interface FITask : NSObject
@property(nonatomic, copy) NSDictionary *spec;
@property(nonatomic, strong) NSURLSessionDataTask *task;
@property(nonatomic, strong) NSMutableData *data;
@property(nonatomic, copy) RCTPromiseResolveBlock resolve;
@property(nonatomic, copy) RCTPromiseRejectBlock reject;
@property(nonatomic) BOOL terminal;
@property(nonatomic) BOOL noStore;
@property(nonatomic) NSTimeInterval started;
@end
@implementation FITask
@end
@interface FIStore : NSObject
@property(nonatomic, strong) NSMutableDictionary<NSString *, FIEntry *> *cache;
@property(nonatomic, strong) NSMutableArray<NSString *> *order;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSDictionary *> *grants;
@property(nonatomic, strong) NSMutableArray<NSString *> *grantOrder;
@property(nonatomic, strong) NSMutableDictionary<NSString *, FITask *> *tasks;
@property(nonatomic, strong) NSMutableDictionary<NSString *, FITask *> *work;
@property(nonatomic, strong) NSMutableSet<NSString *> *retired;
@property(nonatomic, strong) NSMutableArray<NSString *> *history;
@property(nonatomic, strong) NSHashTable<FoundationImageTokenView *> *views;
@property(nonatomic, copy) NSString *app;
@property(nonatomic, copy) NSString *environment;
@property(nonatomic, copy) NSString *account;
@property(nonatomic) uint64_t generation;
@property(nonatomic, copy) NSDictionary *selectedIdentity;
+ (instancetype)shared;
- (NSDictionary *)spec:(NSDictionary *)input
               request:(BOOL)request
       transportPolicy:(FoundationImageTransportPolicy)transportPolicy;
- (BOOL)current:(NSDictionary *)spec;
- (UIImage *)image:(NSDictionary *)binding;
- (void)refresh;
- (void)forget:(NSString *)key;
- (NSString *)file:(NSString *)handle;
- (NSString *)disk:(NSDictionary *)spec;
- (BOOL)finish:(FITask *)item code:(NSString *)code value:(id)value;
- (NSString *)accountDisk:(NSString *)app
              environment:(NSString *)environment
                  account:(NSString *)account;
- (BOOL)clearAccountDisk;
- (BOOL)trimDisk:(BOOL)privateImage;
- (void)recoverSpool;
- (void)retireIdentity:(NSDictionary *)identity;
@end
@implementation FIStore
+ (instancetype)shared {
  static FIStore *store;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    store = [FIStore new];
  });
  return store;
}
- (instancetype)init {
  if ((self = [super init])) {
    _cache = [NSMutableDictionary new];
    _order = [NSMutableArray new];
    _grants = [NSMutableDictionary new];
    _grantOrder = [NSMutableArray new];
    _tasks = [NSMutableDictionary new];
    _work = [NSMutableDictionary new];
    _retired = [NSMutableSet new];
    _history = [NSMutableArray new];
    _views = [NSHashTable weakObjectsHashTable];
    _app = @"unconfigured";
    _environment = @"unconfigured";
    if (![FoundationImageLifecycleOwnerV3 isManaged])
      [self recoverSpool];
  }
  return self;
}
- (void)recoverSpool {
  NSFileManager *fm = NSFileManager.defaultManager;
  NSRegularExpression *pattern =
      [NSRegularExpression regularExpressionWithPattern:@"^\\.incoming-[A-Fa-f0-9-]{36}$"
                                                options:0
                                                  error:nil];
  for (NSString *kind in @[ @"private", @"public" ]) {
    NSString *root =
        [NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES).firstObject
            stringByAppendingPathComponent:[NSString
                                               stringWithFormat:@"foundation-images-%@-v1", kind]];
    if ([[fm attributesOfItemAtPath:root error:nil][NSFileType] isEqual:NSFileTypeSymbolicLink])
      continue;
    NSDirectoryEnumerator *walk = [fm enumeratorAtURL:[NSURL fileURLWithPath:root]
                           includingPropertiesForKeys:nil
                                              options:0
                                         errorHandler:nil];
    for (NSURL *url in walk) {
      NSDictionary *a = [fm attributesOfItemAtPath:url.path error:nil];
      if ([a[NSFileType] isEqual:NSFileTypeSymbolicLink]) {
        [walk skipDescendants];
        continue;
      }
      if ([a[NSFileType] isEqual:NSFileTypeRegular] &&
          [pattern numberOfMatchesInString:url.lastPathComponent
                                   options:0
                                     range:NSMakeRange(0, url.lastPathComponent.length)])
        [fm removeItemAtPath:url.path error:nil];
    }
  }
}
- (BOOL)current:(NSDictionary *)s {
  return ![s[@"private"] boolValue] ||
         ([s[@"appId"] isEqual:_app] && [s[@"environment"] isEqual:_environment] &&
          [s[@"accountId"] isEqual:_account] &&
          [s[@"accountGeneration"] unsignedLongLongValue] == _generation &&
          (s[@"identity"]
               ? ([s[@"identity"] isEqual:_selectedIdentity] && FIPrepared(s[@"identity"]))
               : !_selectedIdentity));
}
- (NSString *)file:(NSString *)handle {
  if (![handle isKindOfClass:NSString.class] || ![handle hasPrefix:@"staging/"] ||
      handle.length > 1024)
    return nil;
  NSString *root = [NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,
                                                        NSUserDomainMask, YES)
                        .firstObject stringByAppendingPathComponent:@"foundation"],
           *current = root;
  NSFileManager *fm = NSFileManager.defaultManager;
  NSCharacterSet *allowed =
      [NSCharacterSet characterSetWithCharactersInString:
                          @"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-"];
  if ([[[fm attributesOfItemAtPath:root
                             error:nil] objectForKey:NSFileType] isEqual:NSFileTypeSymbolicLink])
    return nil;
  for (NSString *part in [handle componentsSeparatedByString:@"/"]) {
    if (!part.length || [part isEqual:@"."] || [part isEqual:@".."] ||
        [part rangeOfCharacterFromSet:allowed.invertedSet].location != NSNotFound)
      return nil;
    current = [current stringByAppendingPathComponent:part];
    if ([[[fm attributesOfItemAtPath:current
                               error:nil] objectForKey:NSFileType] isEqual:NSFileTypeSymbolicLink])
      return nil;
  }
  return [current hasPrefix:[root stringByAppendingString:@"/"]] ? current : nil;
}
- (NSString *)accountDisk:(NSString *)app
              environment:(NSString *)environment
                  account:(NSString *)account {
  NSArray *scope = @[ app, environment, account ];
  NSString *identity = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:scope
                                                                                      options:0
                                                                                        error:nil]
                                             encoding:NSUTF8StringEncoding];
  NSString *root =
      [NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES).firstObject
          stringByAppendingPathComponent:@"foundation-images-private-v1"];
  return [root stringByAppendingPathComponent:FIHash(identity)];
}
- (NSString *)disk:(NSDictionary *)s {
  @synchronized(self) {
    FIIdentityGuard guard;
    if (s[@"identity"] && !guard.valid)
      return nil;
    if ([s[@"private"] boolValue] && ![self current:s])
      return nil;
    BOOL priv = [s[@"private"] boolValue];
    NSString *root =
        s[@"identity"] ? FIDirectory(s[@"identity"])
        : priv
            ? [self accountDisk:s[@"appId"] environment:s[@"environment"] account:s[@"accountId"]]
            : [NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES)
                      .firstObject stringByAppendingPathComponent:@"foundation-images-public-v1"];
    NSFileManager *fm = NSFileManager.defaultManager;
    for (NSString *dir in @[ root.stringByDeletingLastPathComponent, root ])
      if ([[fm attributesOfItemAtPath:dir error:nil][NSFileType] isEqual:NSFileTypeSymbolicLink])
        return nil;
    if (![fm createDirectoryAtPath:root
            withIntermediateDirectories:YES
                             attributes:@{NSFilePosixPermissions : @0700}
                                  error:nil])
      return nil;
    [[NSURL fileURLWithPath:root] setResourceValue:@YES
                                            forKey:NSURLIsExcludedFromBackupKey
                                             error:nil];
    NSString *file =
        [root stringByAppendingPathComponent:[s[@"key"] stringByAppendingString:@".img"]];
    if ([[fm attributesOfItemAtPath:file error:nil][NSFileType] isEqual:NSFileTypeSymbolicLink])
      return nil;
    return file;
  }
}
- (BOOL)clearAccountDisk {
  if (!self.account)
    return YES;
  NSString *root = [self accountDisk:self.app environment:self.environment account:self.account];
  NSFileManager *fm = NSFileManager.defaultManager;
  if ([[fm attributesOfItemAtPath:root.stringByDeletingLastPathComponent
                            error:nil][NSFileType] isEqual:NSFileTypeSymbolicLink])
    return NO;
  return ![fm fileExistsAtPath:root] || [fm removeItemAtPath:root error:nil];
}
- (BOOL)trimDisk:(BOOL)privateImage {
  NSString *root =
      [NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES).firstObject
          stringByAppendingPathComponent:privateImage ? @"foundation-images-private-v1"
                                                      : @"foundation-images-public-v1"];
  NSFileManager *fm = NSFileManager.defaultManager;
  NSMutableArray *records = [NSMutableArray new];
  uint64_t total = 0;
  NSDirectoryEnumerator *walk = [fm enumeratorAtURL:[NSURL fileURLWithPath:root]
                         includingPropertiesForKeys:@[ NSURLIsSymbolicLinkKey ]
                                            options:NSDirectoryEnumerationSkipsHiddenFiles
                                       errorHandler:nil];
  for (NSURL *url in walk) {
    NSNumber *link = nil;
    [url getResourceValue:&link forKey:NSURLIsSymbolicLinkKey error:nil];
    if (link.boolValue) {
      [walk skipDescendants];
      continue;
    }
    if (![url.path hasSuffix:@".img"])
      continue;
    NSDictionary *a = [fm attributesOfItemAtPath:url.path error:nil];
    total += [a[NSFileSize] unsignedLongLongValue];
    [records addObject:@{
      @"path" : url.path,
      @"size" : a[NSFileSize] ?: @0,
      @"date" : a[NSFileModificationDate] ?: NSDate.distantPast
    }];
  }
  [records sortUsingDescriptors:@[ [NSSortDescriptor sortDescriptorWithKey:@"date"
                                                                 ascending:YES] ]];
  for (NSDictionary *record in records) {
    if (total <= FIDisk && -[record[@"date"] timeIntervalSinceNow] < 300)
      continue;
    if (![fm removeItemAtPath:record[@"path"] error:nil])
      return NO;
    total -= [record[@"size"] unsignedLongLongValue];
  }
  return total <= FIDisk;
}
- (NSDictionary *)spec:(NSDictionary *)input
               request:(BOOL)request
       transportPolicy:(FoundationImageTransportPolicy)transportPolicy {
  if (!FIInteger(input[@"protocolVersion"]) || [input[@"protocolVersion"] intValue] != 1 ||
      !FIIdentity(input[@"moduleId"]) || !FIIdentity(input[@"sessionId"]) ||
      !FIIdentity(input[@"appId"]) || !FIIdentity(input[@"environment"]) ||
      !FIInteger(input[@"accountGeneration"]) || (request && !FIIdentity(input[@"requestId"])))
    return nil;
  NSString *privacy = input[@"privacy"], *policy = input[@"cachePolicy"] ?: @"default";
  BOOL isPrivate = [privacy isEqual:@"private"];
  if (![@[ @"public", @"private" ] containsObject:privacy] ||
      ![@[ @"default", @"refresh", @"cache-only", @"memory-only" ] containsObject:policy] ||
      !FIInteger(input[@"width"]) || !FIInteger(input[@"height"]) ||
      [input[@"width"] intValue] < 1 || [input[@"height"] intValue] < 1 ||
      [input[@"width"] intValue] > 2048 || [input[@"height"] intValue] > 2048)
    return nil;
  NSDictionary *source = input[@"source"];
  if (![source isKindOfClass:NSDictionary.class])
    return nil;
  NSString *kind = source[@"kind"], *value = nil, *auth = source[@"authorizationIdentity"] ?: @"";
  NSDictionary *headers = source[@"headers"] ?: @{};
  if (![headers isKindOfClass:NSDictionary.class] || headers.count > 32 ||
      ![auth isKindOfClass:NSString.class])
    return nil;
  NSMutableArray *canonical = [NSMutableArray new];
  NSMutableDictionary *lower = [NSMutableDictionary new];
  NSCharacterSet *headerSet =
      [NSCharacterSet characterSetWithCharactersInString:
                          @"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-"];
  for (id key in headers) {
    id v = headers[key];
    if (![key isKindOfClass:NSString.class] || ![v isKindOfClass:NSString.class] || ![key length] ||
        [key length] > 128 ||
        [key rangeOfCharacterFromSet:headerSet.invertedSet].location != NSNotFound ||
        [v length] > 8192 ||
        [v rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound)
      return nil;
    lower[[key lowercaseString]] = v;
  }
  for (NSString *key in [[lower allKeys] sortedArrayUsingSelector:@selector(compare:)])
    [canonical addObject:[NSString stringWithFormat:@"%@:%@", key, lower[key]]];
  if ([kind isEqual:@"remote"]) {
    value = source[@"uri"];
    if (![value isKindOfClass:NSString.class] || value.length > 4096 ||
        [value rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].location !=
            NSNotFound ||
        [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound)
      return nil;
    NSURLComponents *url = [NSURLComponents componentsWithString:value];
    NSString *scheme = url.scheme.lowercaseString, *host = url.host.lowercaseString;
    if (!url.URL || !host.length || url.user.length || url.password.length || url.fragment ||
        !FoundationImageAllowsSchemeHost(scheme, host, transportPolicy))
      return nil;
  } else if ([kind isEqual:@"asset"]) {
    value = source[@"name"];
    NSCharacterSet *asset =
        [NSCharacterSet characterSetWithCharactersInString:
                            @"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"];
    if (isPrivate || !FIIdentity(value) || value.length > 128 ||
        [value rangeOfCharacterFromSet:asset.invertedSet].location != NSNotFound)
      return nil;
  } else if ([kind isEqual:@"file"]) {
    value = source[@"handle"];
    if (isPrivate || ![self file:value])
      return nil;
  } else
    return nil;
  NSMutableDictionary *s = [input mutableCopy];
  s[@"kind"] = kind;
  s[@"value"] = value;
  s[@"headers"] = lower;
  s[@"private"] = @(isPrivate);
  s[@"cachePolicy"] = policy;
  if (isPrivate) {
    if (FoundationImageReadExistingInstallationSecret().length != 32)
      return nil;
    if (_selectedIdentity) {
      if (![input[@"identity"] isEqual:_selectedIdentity])
        return nil;
      s[@"identity"] = _selectedIdentity;
    } else if (input[@"identity"])
      return nil;
  }
  if (isPrivate) {
    if (!FIIdentity(auth) || ![kind isEqual:@"remote"] || !FIIdentity(input[@"accountId"]) ||
        ![self current:s])
      return nil;
  } else if (auth.length || lower[@"authorization"] || lower[@"cookie"] ||
             lower[@"proxy-authorization"])
    return nil;
  NSArray *parts = @[
    s[@"identity"] ? FIIdentityKey(s[@"identity"]) : @"legacy", input[@"appId"],
    input[@"environment"], isPrivate ? input[@"accountId"] : @"public", @"scope-v1", privacy, auth,
    value, [input[@"width"] stringValue], [input[@"height"] stringValue],
    [policy isEqual:@"memory-only"] ? @"memory" : @"default",
    FIHash([canonical componentsJoinedByString:@"\n"]),
    [kind isEqual:@"file"]
        ? [NSString stringWithFormat:@"%@/%@", input[@"moduleId"], input[@"sessionId"]]
        : kind
  ];
  s[@"key"] = FIHash([[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:parts
                                                                                    options:0
                                                                                      error:nil]
                                           encoding:NSUTF8StringEncoding]);
  return s;
}
- (void)retireIdentity:(NSDictionary *)identity {
  for (FITask *task in _tasks.allValues.copy)
    if ([task.spec[@"identity"] isEqual:identity]) {
      [task.task cancel];
      [self finish:task code:@"E_IMAGE_CANCELLED" value:nil];
      [task.data setLength:0];
      NSMutableDictionary *redacted = [task.spec mutableCopy];
      [redacted removeObjectsForKeys:@[ @"headers", @"source", @"value" ]];
      task.spec = redacted;
    }
  for (NSString *key in _cache.allKeys)
    if ([_cache[key].identity isEqual:identity])
      [self forget:key];
  for (NSString *token in _grants.allKeys)
    if ([_grants[token][@"identity"] isEqual:identity]) {
      [_grants removeObjectForKey:token];
      [_grantOrder removeObject:token];
    }
  if ([_selectedIdentity isEqual:identity]) {
    _selectedIdentity = nil;
    _account = nil;
    _app = @"unconfigured";
    _environment = @"unconfigured";
  }
  [self refresh];
}
- (void)refresh {
  dispatch_async(dispatch_get_main_queue(), ^{
    @synchronized(self) {
      for (FoundationImageTokenView *v in self.views)
        [v refresh];
    }
  });
}
- (void)forget:(NSString *)key {
  [_cache removeObjectForKey:key];
  [_order removeObject:key];
  for (NSString *token in _grants.allKeys)
    if ([_grants[token][@"key"] isEqual:key]) {
      [_grants removeObjectForKey:token];
      [_grantOrder removeObject:token];
    }
  [self refresh];
}
- (UIImage *)image:(NSDictionary *)binding {
  if (![binding isKindOfClass:NSDictionary.class] || !FIIdentity(binding[@"token"]) ||
      !FIIdentity(binding[@"moduleId"]) || !FIIdentity(binding[@"sessionId"]))
    return nil;
  @synchronized(self) {
    FIIdentityGuard guard;
    if (!guard.valid)
      return nil;
    NSDictionary *g = _grants[binding[@"token"]];
    if (!g || ![g[@"moduleId"] isEqual:binding[@"moduleId"]] ||
        ![g[@"sessionId"] isEqual:binding[@"sessionId"]] || ![self current:g] ||
        ([g[@"private"] boolValue] &&
         (![g[@"appId"] isEqual:binding[@"appId"]] ||
          ![g[@"environment"] isEqual:binding[@"environment"]] ||
          ![g[@"accountId"] isEqual:binding[@"accountId"]] ||
          ![g[@"accountGeneration"] isEqual:binding[@"accountGeneration"]])))
      return nil;
    return _cache[g[@"key"]].image;
  }
}
- (BOOL)finish:(FITask *)item code:(NSString *)code value:(id)value {
  @synchronized(self) {
    if (item.terminal)
      return NO;
    item.terminal = YES;
    [_tasks removeObjectForKey:item.spec[@"requestId"]];
    [_retired addObject:item.spec[@"requestId"]];
    [_history addObject:item.spec[@"requestId"]];
    while (_history.count > 4096) {
      [_retired removeObject:_history.firstObject];
      [_history removeObjectAtIndex:0];
    }
  }
  if (code)
    item.reject(code, @"Controlled image request failed", nil);
  else
    item.resolve(value);
  return YES;
}
@end

@implementation FoundationImage {
  NSURLSession *_session;
  FIStore *_store;
  dispatch_queue_t _queue;
  FoundationImageTransportPolicy _transportPolicy;
}
RCT_EXPORT_MODULE(FoundationImage)
+ (BOOL)requiresMainQueueSetup {
  return NO;
}
- (instancetype)init {
  if ((self = [super init])) {
    _transportPolicy = FoundationImageAcquireHostConfiguration().transportPolicy;
    _store = FIStore.shared;
    _queue = dispatch_queue_create("foundation.images.methods", DISPATCH_QUEUE_SERIAL);
    NSURLSessionConfiguration *cfg = [NSURLSessionConfiguration ephemeralSessionConfiguration];
    cfg.URLCache = nil;
    cfg.URLCredentialStorage = nil;
    cfg.HTTPCookieStorage = nil;
    cfg.HTTPShouldSetCookies = NO;
    cfg.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    cfg.timeoutIntervalForRequest = 20;
    cfg.timeoutIntervalForResource = 30;
    NSOperationQueue *delegates = [NSOperationQueue new];
    delegates.maxConcurrentOperationCount = 1;
    _session = [NSURLSession sessionWithConfiguration:cfg delegate:self delegateQueue:delegates];
  }
  return self;
}
- (dispatch_queue_t)methodQueue {
  return _queue;
}
- (NSDictionary *)constantsToExport {
  return @{
    @"protocolVersion" : @1,
    @"capabilities" : @{
      @"durableIdentityCleanup" : @2,
      @"identityDiskBytesPerScope" : @(FIDisk),
      @"identityCapacity" : @256,
      @"privateCache" : @YES,
      @"privateDiskCache" : @YES,
      @"publicDiskCache" : @YES,
      @"cancelPreload" : @YES,
      @"queryCache" : @YES,
      @"clearCache" : @YES,
      @"tokenView" : @YES,
      @"formats" : @[ @"png", @"jpeg" ],
      @"animated" : @NO,
      @"svg" : @NO,
      @"maxEncodedBytes" : @(FIEncoded),
      @"maxDecodedPixels" : @4194304,
      @"maxOriginalPixels" : @33554432,
      @"maxActive" : @4,
      @"memoryBytes" : @(FIMemory),
      @"diskBytes" : @(FIDisk)
    }
  };
}
RCT_EXPORT_METHOD(getLifecycleCapabilitiesV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [FoundationImageLifecycleOwnerV3.shared operation:@"capabilities"
                                              input:input
                                            resolve:resolve
                                             reject:reject];
}
RCT_EXPORT_METHOD(admitIdentityV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [FoundationImageLifecycleOwnerV3.shared operation:@"admit"
                                              input:input
                                            resolve:resolve
                                             reject:reject];
}
RCT_EXPORT_METHOD(beginIdentityCleanupV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [FoundationImageLifecycleOwnerV3.shared operation:@"begin"
                                              input:input
                                            resolve:resolve
                                             reject:reject];
}
RCT_EXPORT_METHOD(completeIdentityCleanupV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [FoundationImageLifecycleOwnerV3.shared operation:@"complete"
                                              input:input
                                            resolve:resolve
                                             reject:reject];
}
RCT_EXPORT_METHOD(inspectRetiredIdentityV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [FoundationImageLifecycleOwnerV3.shared operation:@"inspect"
                                              input:input
                                            resolve:resolve
                                             reject:reject];
}
RCT_EXPORT_METHOD(compactIdentityMetadataV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [FoundationImageLifecycleOwnerV3.shared operation:@"compact"
                                              input:input
                                            resolve:resolve
                                             reject:reject];
}
- (void)identityOperation:(NSDictionary *)input
                operation:(NSString *)operation
                  resolve:(RCTPromiseResolveBlock)resolve
                   reject:(RCTPromiseRejectBlock)reject {
  if ([FoundationImageLifecycleOwnerV3 isManaged]) {
    reject(@"E_IMAGE_V3_REQUIRED", @"Use native V3 lifecycle", nil);
    return;
  }
  NSDictionary *identity = input[@"identity"];
  if (![input isKindOfClass:NSDictionary.class] ||
      ![[NSSet setWithArray:input.allKeys]
          isEqual:[NSSet setWithArray:@[ @"protocolVersion", @"identity" ]]] ||
      !FIInteger(input[@"protocolVersion"]) || [input[@"protocolVersion"] intValue] != 2 ||
      !FIValidIdentity(identity)) {
    reject(@"E_IMAGE_IDENTITY", @"Invalid identity", nil);
    return;
  }
  @synchronized(_store) {
    FIIdentityGuard guard;
    NSMutableArray *records = guard.valid ? FIReadIndex() : nil;
    if (!records) {
      reject(@"E_IMAGE_LEDGER_IO", @"Identity ledger unavailable", nil);
      return;
    }
    NSMutableDictionary *record = FIFind(records, identity);
    if ([operation isEqual:@"prepare"]) {
      if (record && ![record[@"status"] isEqual:@"prepared"]) {
        reject(@"E_IMAGE_IDENTITY_RETIRED", @"Identity retired", nil);
        return;
      }
      if (!record) {
        if (records.count >= 256) {
          reject(@"E_IMAGE_LEDGER_CAPACITY", @"Identity ledger full", nil);
          return;
        }
        [records addObject:[@{@"identity" : identity, @"status" : @"prepared"} mutableCopy]];
        if (!FIWriteIndex(records)) {
          reject(@"E_IMAGE_LEDGER_IO", @"Identity write failed", nil);
          return;
        }
      }
    } else if ([operation isEqual:@"select"]) {
      NSString *selectionError = FISelectIdentity(records, identity);
      if (selectionError) {
        reject(selectionError, @"Identity selection failed", nil);
        return;
      }
      if (_store.selectedIdentity && ![_store.selectedIdentity isEqual:identity])
        [_store retireIdentity:_store.selectedIdentity];
      _store.selectedIdentity = identity;
      _store.app = identity[@"appId"];
      _store.environment = identity[@"environment"];
      _store.account = identity[@"accountId"];
      _store.generation = [identity[@"generation"] unsignedLongLongValue];
    } else {
      if (!record) {
        reject(@"E_IMAGE_IDENTITY_MIGRATION_REQUIRED", @"Missing identity mapping", nil);
        return;
      }
      if ([record[@"status"] isEqual:@"prepared"]) {
        record[@"status"] = @"pending";
        if (!FIWriteIndex(records)) {
          reject(@"E_IMAGE_LEDGER_IO", @"Retirement write failed", nil);
          return;
        }
      }
      [_store retireIdentity:identity];
      if (![record[@"status"] isEqual:@"completed"]) {
        if (!FIRemoveIdentity(identity)) {
          reject(@"E_IMAGE_CLEAR", @"Identity cache deletion failed", nil);
          return;
        }
        record[@"status"] = @"completed";
        if (!FIWriteIndex(records)) {
          reject(@"E_IMAGE_LEDGER_IO", @"Completion write failed", nil);
          return;
        }
      }
    }
    NSDictionary *receipt = @{
      @"protocolVersion" : @2,
      @"identity" : identity,
      @"status" : [operation isEqual:@"cleanup"] ? @"completed" : @"prepared"
    };
    if ([operation isEqual:@"cleanup"])
      dispatch_async(dispatch_get_main_queue(), ^{
        @synchronized(self->_store) {
          for (FoundationImageTokenView *view in self->_store.views)
            [view refresh];
        }
        resolve(receipt);
      });
    else
      resolve(receipt);
  }
}
RCT_EXPORT_METHOD(prepareIdentity : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self identityOperation:input operation:@"prepare" resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(selectIdentity : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self identityOperation:input operation:@"select" resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(cleanupIdentity : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self identityOperation:input operation:@"cleanup" resolve:resolve reject:reject];
}
- (BOOL)trimIdentity:(NSDictionary *)identity {
  NSString *dir = FIDirectory(identity);
  if (!dir)
    return NO;
  NSFileManager *fm = NSFileManager.defaultManager;
  NSArray *names = [fm contentsOfDirectoryAtPath:dir error:nil];
  uint64_t total = 0;
  NSMutableArray *files = [NSMutableArray new];
  for (NSString *name in names) {
    NSString *file = [dir stringByAppendingPathComponent:name];
    if (!FINoLink(file))
      return NO;
    if (![name hasSuffix:@".img"])
      continue;
    NSDictionary *a = [fm attributesOfItemAtPath:file error:nil];
    total += [a[NSFileSize] unsignedLongLongValue];
    [files addObject:@{
      @"file" : file,
      @"size" : a[NSFileSize] ?: @0,
      @"date" : a[NSFileModificationDate] ?: NSDate.distantPast
    }];
  }
  [files sortUsingDescriptors:@[ [NSSortDescriptor sortDescriptorWithKey:@"date" ascending:YES] ]];
  for (NSDictionary *record in files)
    if (total > FIDisk || -[record[@"date"] timeIntervalSinceNow] > 300) {
      if (![fm removeItemAtPath:record[@"file"] error:nil])
        return NO;
      total -= [record[@"size"] unsignedLongLongValue];
    }
  return YES;
}
RCT_EXPORT_METHOD(getAccount : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)
                      reject) {
  @synchronized(_store) {
    resolve(@{
      @"appId" : _store.app,
      @"environment" : _store.environment,
      @"accountId" : _store.account ?: NSNull.null,
      @"generation" : @(_store.generation)
    });
  }
}
RCT_EXPORT_METHOD(inspectToken : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if ([FoundationImageLifecycleOwnerV3 isManaged]) {
    [FoundationImageLifecycleOwnerV3.shared operation:@"inspectToken"
                                                input:input
                                              resolve:resolve
                                               reject:reject];
    return;
  }
  resolve(@{@"valid" : @([_store image:input] != nil)});
}
RCT_EXPORT_METHOD(inspectCaches : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)
                      reject) {
  @synchronized(_store) {
    NSMutableDictionary *result = [NSMutableDictionary new];
    NSFileManager *fm = NSFileManager.defaultManager;
    for (NSString *kind in @[ @"private", @"public" ]) {
      NSString *root =
          [NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES).firstObject
              stringByAppendingPathComponent:[NSString stringWithFormat:@"foundation-images-%@-v1",
                                                                        kind]];
      NSUInteger count = 0;
      uint64_t bytes = 0;
      if (![[fm attributesOfItemAtPath:root
                                 error:nil][NSFileType] isEqual:NSFileTypeSymbolicLink]) {
        NSDirectoryEnumerator *walk = [fm enumeratorAtURL:[NSURL fileURLWithPath:root]
                               includingPropertiesForKeys:nil
                                                  options:0
                                             errorHandler:nil];
        for (NSURL *url in walk) {
          NSDictionary *a = [fm attributesOfItemAtPath:url.path error:nil];
          if ([a[NSFileType] isEqual:NSFileTypeSymbolicLink]) {
            [walk skipDescendants];
            continue;
          }
          if ([a[NSFileType] isEqual:NSFileTypeRegular]) {
            count++;
            bytes += [a[NSFileSize] unsignedLongLongValue];
          }
        }
      }
      result[[kind stringByAppendingString:@"Files"]] = @(count);
      result[[kind stringByAppendingString:@"Bytes"]] = @(bytes);
    }
    NSUInteger cost = 0;
    for (FIEntry *entry in _store.cache.allValues)
      cost += entry.bytes;
    result[@"memoryEntries"] = @(_store.cache.count);
    result[@"memoryBytes"] = @(cost);
    result[@"active"] = @(_store.work.count);
    result[@"grants"] = @(_store.grants.count);
    NSHashTable *leased =
        [NSHashTable hashTableWithOptions:NSPointerFunctionsStrongMemory |
                                          NSPointerFunctionsObjectPointerPersonality];
    NSUInteger leasedBytes = 0;
    for (NSDictionary *grant in _store.grants.allValues) {
      FIEntry *entry = _store.cache[grant[@"key"]];
      if (entry && ![leased containsObject:entry]) {
        [leased addObject:entry];
        leasedBytes += entry.bytes;
      }
    }
    result[@"leasedBytes"] = @(leasedBytes);
    resolve(result);
  }
}
RCT_EXPORT_METHOD(setAccount : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if ([FoundationImageLifecycleOwnerV3 isManaged]) {
    reject(@"E_IMAGE_V3_REQUIRED", @"Use native current identity", nil);
    return;
  }
  __block BOOL diskOK = YES;
  id acc = input[@"accountId"];
  if (acc == NSNull.null)
    acc = nil;
  if (!FIIdentity(input[@"appId"]) || !FIIdentity(input[@"environment"]) ||
      (acc && !FIIdentity(acc)) || !FIInteger(input[@"generation"])) {
    reject(@"E_IMAGE_ACCOUNT_GENERATION", @"Invalid image account", nil);
    return;
  }
  @synchronized(_store) {
    if (_store.selectedIdentity) {
      reject(@"E_IMAGE_IDENTITY_REQUIRED", @"Use identity API", nil);
      return;
    }
    uint64_t gen = [input[@"generation"] unsignedLongLongValue];
    if (gen < _store.generation ||
        (gen == _store.generation &&
         (![input[@"appId"] isEqual:_store.app] ||
          ![input[@"environment"] isEqual:_store.environment] ||
          !((!acc && !_store.account) || [acc isEqual:_store.account])))) {
      reject(@"E_IMAGE_ACCOUNT_GENERATION", @"Invalid account generation", nil);
      return;
    }
    if (gen > _store.generation) {
      diskOK = [_store clearAccountDisk];
      _store.app = input[@"appId"];
      _store.environment = input[@"environment"];
      _store.account = acc;
      _store.generation = gen;
      for (FITask *t in _store.tasks.allValues.copy)
        if ([t.spec[@"private"] boolValue]) {
          [_store finish:t code:@"E_IMAGE_CANCELLED" value:nil];
          [t.task cancel];
        }
      for (NSString *key in _store.cache.allKeys)
        if (_store.cache[key].privateImage)
          [_store forget:key];
    }
  }
  dispatch_async(dispatch_get_main_queue(), ^{
    @synchronized(self->_store) {
      for (FoundationImageTokenView *view in self->_store.views)
        [view refresh];
    }
    if (diskOK)
      resolve(nil);
    else
      reject(@"E_IMAGE_CLEAR", @"Account cache deletion failed", nil);
  });
}
- (NSData *)local:(NSDictionary *)s {
  if ([s[@"kind"] isEqual:@"file"]) {
    NSString *file = [_store file:s[@"value"]];
    NSDictionary *attrs =
        (file ? [NSFileManager.defaultManager attributesOfItemAtPath:file error:nil] : nil);
    if (![attrs[NSFileType] isEqual:NSFileTypeRegular] ||
        [attrs[NSFileSize] unsignedLongLongValue] > FIEncoded)
      return nil;
    return [NSData dataWithContentsOfFile:file options:NSDataReadingUncached error:nil];
  }
  NSString *file = [NSBundle.mainBundle pathForResource:s[@"value"] ofType:@"png"]
                       ?: [NSBundle.mainBundle pathForResource:s[@"value"] ofType:@"jpg"];
  if (file) {
    NSDictionary *attrs =
        (file ? [NSFileManager.defaultManager attributesOfItemAtPath:file error:nil] : nil);
    return [attrs[NSFileSize] unsignedLongLongValue] <= FIEncoded
               ? [NSData dataWithContentsOfFile:file]
               : nil;
  }
  UIImage *asset = [UIImage imageNamed:s[@"value"]];
  uint64_t w = (uint64_t)(asset.size.width * asset.scale),
           h = (uint64_t)(asset.size.height * asset.scale);
  if (!asset || !w || !h || w > 32768 || h > 32768 || w * h > 4194304)
    return nil;
  NSData *encoded = UIImagePNGRepresentation(asset);
  return encoded.length <= FIEncoded ? encoded : nil;
}
- (void)publish:(FITask *)item bytes:(NSData *)data cache:(NSString *)location {
  NSDictionary *s = item.spec;
  @synchronized(_store) {
    if (item.terminal || ![_store current:s]) {
      [_store finish:item code:@"E_IMAGE_CANCELLED" value:nil];
      return;
    }
  }
  if (!data.length || data.length > FIEncoded) {
    [_store finish:item code:@"E_IMAGE_TOO_LARGE" value:nil];
    return;
  }
  CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
  NSString *format = source ? (__bridge NSString *)CGImageSourceGetType(source) : nil;
  NSDictionary *info =
      source ? CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, NULL)) : nil;
  uint64_t w = [info[(__bridge NSString *)kCGImagePropertyPixelWidth] unsignedLongLongValue],
           h = [info[(__bridge NSString *)kCGImagePropertyPixelHeight] unsignedLongLongValue];
  if (!source || ![@[ @"public.png", @"public.jpeg" ] containsObject:format] ||
      CGImageSourceGetCount(source) != 1 || !w || !h || w > 32768 || h > 32768 ||
      w * h > 33554432) {
    if (source)
      CFRelease(source);
    [_store finish:item code:@"E_IMAGE_DECODE" value:nil];
    return;
  }
  NSDictionary *options = @{
    (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways : @YES,
    (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform : @YES,
    (__bridge NSString *)
    kCGImageSourceThumbnailMaxPixelSize : @(MAX([s[@"width"] intValue], [s[@"height"] intValue])),
    (__bridge NSString *)kCGImageSourceShouldCacheImmediately : @YES
  };
  CGImageRef cg = CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)options);
  CFRelease(source);
  if (!cg) {
    [_store finish:item code:@"E_IMAGE_DECODE" value:nil];
    return;
  }
  NSUInteger cost = CGImageGetBytesPerRow(cg) * CGImageGetHeight(cg);
  UIImage *image = [UIImage imageWithCGImage:cg];
  CGImageRelease(cg);
  if (cost > 16 * 1024 * 1024) {
    [_store finish:item code:@"E_IMAGE_TOO_LARGE" value:nil];
    return;
  }
  @synchronized(_store) {
    FIIdentityGuard guard;
    if (s[@"identity"] && !guard.valid) {
      [_store finish:item code:@"E_IMAGE_LEDGER_IO" value:nil];
      return;
    }
    if (item.terminal || ![_store current:s]) {
      [_store finish:item code:@"E_IMAGE_CANCELLED" value:nil];
      return;
    }
    [_store forget:s[@"key"]];
    NSUInteger total = 0;
    for (FIEntry *e in _store.cache.allValues)
      total += e.bytes;
    while (total + cost > FIMemory && _store.order.count) {
      NSString *key = _store.order.firstObject;
      total -= _store.cache[key].bytes;
      [_store forget:key];
    }
    FIEntry *entry = [FIEntry new];
    entry.identity = s[@"identity"];
    entry.key = s[@"key"];
    entry.image = image;
    entry.bytes = cost;
    entry.privateImage = [s[@"private"] boolValue];
    entry.cacheable = !item.noStore;
    entry.expires = NSDate.date.timeIntervalSince1970 + 300;
    _store.cache[entry.key] = entry;
    [_store.order addObject:entry.key];
    if (!item.noStore && ![s[@"cachePolicy"] isEqual:@"memory-only"] &&
        ![location isEqual:@"disk"] && [s[@"kind"] isEqual:@"remote"]) {
      NSString *file = [_store disk:s];
      NSData *sanitized = UIImagePNGRepresentation(entry.image);
      NSString *temporary =
          file ? [[file stringByDeletingLastPathComponent]
                     stringByAppendingPathComponent:[@".incoming-"
                                                        stringByAppendingString:NSUUID.UUID
                                                                                    .UUIDString]]
               : nil;
      BOOL written = temporary && sanitized.length && sanitized.length <= FIEncoded &&
                     [sanitized writeToFile:temporary
                                    options:NSDataWritingFileProtectionComplete
                                      error:nil];
      if (written) {
        [NSFileManager.defaultManager setAttributes:@{NSFilePosixPermissions : @0600}
                                       ofItemAtPath:temporary
                                              error:nil];
        int fd = open(temporary.UTF8String, O_RDONLY | O_NOFOLLOW);
        written = fd >= 0;
        if (fd >= 0) {
          written = fsync(fd) == 0;
          close(fd);
        }
        if (written)
          written = rename(temporary.UTF8String, file.UTF8String) == 0;
      }
      if (temporary)
        [NSFileManager.defaultManager removeItemAtPath:temporary error:nil];
      if (!written || !(s[@"identity"] ? [self trimIdentity:s[@"identity"]]
                                       : [_store trimDisk:entry.privateImage])) {
        [_store forget:entry.key];
        [_store finish:item code:@"E_IMAGE_DISK" value:nil];
        return;
      }
    }
    [self grant:item entry:entry cache:location];
  }
}
- (void)grant:(FITask *)item entry:(FIEntry *)entry cache:(NSString *)location {
  FIIdentityGuard guard;
  if (item.terminal || (item.spec[@"identity"] && !guard.valid) || ![_store current:item.spec]) {
    [_store finish:item code:@"E_IMAGE_CANCELLED" value:nil];
    return;
  }
  while (_store.grants.count >= 64) {
    NSString *old = _store.grantOrder.firstObject;
    [_store.grants removeObjectForKey:old];
    [_store.grantOrder removeObjectAtIndex:0];
    [_store refresh];
  }
  NSString *token = NSUUID.UUID.UUIDString;
  NSMutableDictionary *grant = [item.spec mutableCopy];
  [grant removeObjectsForKeys:@[ @"headers", @"source", @"value" ]];
  _store.grants[token] = grant;
  [_store.grantOrder addObject:token];
  [_store finish:item
            code:nil
           value:@{
             @"token" : token,
             @"width" : @(entry.image.size.width),
             @"height" : @(entry.image.size.height),
             @"cache" : location,
             @"durationMs" : @((NSDate.date.timeIntervalSince1970 - item.started) * 1000)
           }];
}
RCT_EXPORT_METHOD(load : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if ([FoundationImageLifecycleOwnerV3 isManaged]) {
    [FoundationImageLifecycleOwnerV3.shared operation:@"load"
                                                input:input
                                              resolve:resolve
                                               reject:reject];
    return;
  }
  NSDictionary *s;
  @synchronized(_store) {
    s = [_store spec:input request:YES transportPolicy:_transportPolicy];
  }
  if (!s) {
    reject(@"E_IMAGE_REQUEST", @"Invalid controlled image request", nil);
    return;
  }
  FITask *item = [FITask new];
  item.spec = s;
  item.resolve = resolve;
  item.reject = reject;
  item.started = NSDate.date.timeIntervalSince1970;
  item.data = [NSMutableData new];
  @synchronized(_store) {
    FIIdentityGuard guard;
    if (!guard.valid) {
      reject(@"E_IMAGE_LEDGER_IO", @"Image lock unavailable", nil);
      return;
    }
    if (_store.tasks[s[@"requestId"]] || [_store.retired containsObject:s[@"requestId"]]) {
      reject(@"E_IMAGE_DUPLICATE", @"Duplicate request", nil);
      return;
    }
    if (_store.work.count >= 4) {
      reject(@"E_IMAGE_BUSY", @"Image concurrency limit", nil);
      return;
    }
    _store.tasks[s[@"requestId"]] = item;
    _store.work[s[@"requestId"]] = item;
    FIEntry *e = _store.cache[s[@"key"]];
    if (e && e.cacheable && e.expires > NSDate.date.timeIntervalSince1970 &&
        ![s[@"cachePolicy"] isEqual:@"refresh"]) {
      [_store.order removeObject:e.key];
      [_store.order addObject:e.key];
      [self grant:item entry:e cache:@"memory"];
      [_store.work removeObjectForKey:s[@"requestId"]];
      return;
    }
  }
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    @try {
      if (item.terminal)
        return;
      NSData *data = nil;
      NSString *location = @"local";
      if (![@[ @"refresh", @"memory-only" ] containsObject:s[@"cachePolicy"]]) {
        @synchronized(self->_store) {
          FIIdentityGuard guard;
          if (!guard.valid) {
            [self->_store finish:item code:@"E_IMAGE_LEDGER_IO" value:nil];
            return;
          }
          NSString *file = [self->_store disk:s];
          NSDictionary *a =
              (file ? [NSFileManager.defaultManager attributesOfItemAtPath:file error:nil] : nil);
          if ([a[NSFileType] isEqual:NSFileTypeRegular] &&
              [a[NSFileSize] unsignedLongLongValue] <= FIEncoded &&
              -[a[NSFileModificationDate] timeIntervalSinceNow] < 300) {
            data = [NSData dataWithContentsOfFile:file options:NSDataReadingUncached error:nil];
            location = @"disk";
          }
        }
      }
      if (data) {
        [self publish:item bytes:data cache:location];
        return;
      }
      if ([s[@"cachePolicy"] isEqual:@"cache-only"]) {
        [self->_store finish:item code:@"E_IMAGE_CACHE_MISS" value:nil];
        return;
      }
      if (![s[@"kind"] isEqual:@"remote"]) {
        [self publish:item bytes:[self local:s] cache:@"local"];
        return;
      }
      NSMutableURLRequest *request =
          [NSMutableURLRequest requestWithURL:[NSURL URLWithString:s[@"value"]]];
      request.cachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
      [request setValue:@"no-store" forHTTPHeaderField:@"Cache-Control"];
      for (NSString *key in s[@"headers"])
        [request setValue:s[@"headers"][key] forHTTPHeaderField:key];
      @synchronized(self->_store) {
        if (item.terminal || ![self->_store current:s]) {
          [self->_store finish:item code:@"E_IMAGE_CANCELLED" value:nil];
          return;
        }
        item.task = [self->_session dataTaskWithRequest:request];
        [item.task resume];
      }
    } @finally {
      if (!item.task)
        @synchronized(self->_store) {
          [self->_store.work removeObjectForKey:s[@"requestId"]];
        }
    }
  });
}
- (FITask *)item:(NSURLSessionTask *)task {
  @synchronized(_store) {
    for (FITask *t in _store.work.allValues)
      if (t.task == task)
        return t;
    return nil;
  }
}
- (void)URLSession:(NSURLSession *)session
                          task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response
                    newRequest:(NSURLRequest *)request
             completionHandler:(void (^)(NSURLRequest *))completionHandler {
  completionHandler(nil);
}
- (void)URLSession:(NSURLSession *)session
              dataTask:(NSURLSessionDataTask *)task
    didReceiveResponse:(NSURLResponse *)response
     completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
  FITask *item = [self item:task];
  if (!item || item.terminal ||
      ![(NSHTTPURLResponse *)response isKindOfClass:NSHTTPURLResponse.class] ||
      [(NSHTTPURLResponse *)response statusCode] != 200 ||
      response.expectedContentLength > FIEncoded) {
    if (item)
      [_store finish:item code:@"E_IMAGE_HTTP" value:nil];
    completionHandler(NSURLSessionResponseCancel);
    return;
  }
  NSString *control = [(NSHTTPURLResponse *)response valueForHTTPHeaderField:@"Cache-Control"];
  for (NSString *directive in [control componentsSeparatedByString:@","])
    if ([[[[directive componentsSeparatedByString:@"="] firstObject]
            stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet]
            caseInsensitiveCompare:@"no-store"] == NSOrderedSame)
      item.noStore = YES;
  if (item.noStore && ![item.spec[@"cachePolicy"] isEqual:@"memory-only"]) {
    @synchronized(_store) {
      FIIdentityGuard guard;
      if (!guard.valid) {
        [_store finish:item code:@"E_IMAGE_LEDGER_IO" value:nil];
        completionHandler(NSURLSessionResponseCancel);
        return;
      }
      NSString *file = [_store disk:item.spec];
      if (file && [NSFileManager.defaultManager fileExistsAtPath:file] &&
          ![NSFileManager.defaultManager removeItemAtPath:file error:nil]) {
        [_store finish:item code:@"E_IMAGE_DISK" value:nil];
        completionHandler(NSURLSessionResponseCancel);
        return;
      }
    }
  }
  completionHandler(NSURLSessionResponseAllow);
}
- (void)URLSession:(NSURLSession *)session
          dataTask:(NSURLSessionDataTask *)task
    didReceiveData:(NSData *)data {
  FITask *item = [self item:task];
  if (!item || item.terminal)
    return;
  @synchronized(_store) {
    if (item.data.length + data.length > FIEncoded) {
      [_store finish:item code:@"E_IMAGE_TOO_LARGE" value:nil];
      [task cancel];
      return;
    }
    [item.data appendData:data];
  }
}
- (void)URLSession:(NSURLSession *)session
                    task:(NSURLSessionTask *)task
    didCompleteWithError:(NSError *)error {
  FITask *item = [self item:task];
  if (!item)
    return;
  @try {
    if (item.terminal)
      return;
    if (error) {
      [_store finish:item
                code:error.code == NSURLErrorCancelled  ? @"E_IMAGE_CANCELLED"
                     : error.code == NSURLErrorTimedOut ? @"E_IMAGE_TIMEOUT"
                                                        : @"E_IMAGE_CONNECTION"
               value:nil];
      return;
    }
    [self publish:item bytes:item.data cache:@"network"];
  } @finally {
    @synchronized(_store) {
      [_store.work removeObjectForKey:item.spec[@"requestId"]];
    }
  }
}
RCT_EXPORT_METHOD(cancel : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if ([FoundationImageLifecycleOwnerV3 isManaged]) {
    [FoundationImageLifecycleOwnerV3.shared operation:@"cancel"
                                                input:input
                                              resolve:resolve
                                               reject:reject];
    return;
  }
  if (!FIIdentity(input[@"requestId"]) || !FIIdentity(input[@"moduleId"]) ||
      !FIIdentity(input[@"sessionId"])) {
    reject(@"E_IMAGE_OWNER", @"Invalid task owner", nil);
    return;
  }
  @synchronized(_store) {
    FITask *item = _store.tasks[input[@"requestId"]];
    if (item && (![item.spec[@"moduleId"] isEqual:input[@"moduleId"]] ||
                 ![item.spec[@"sessionId"] isEqual:input[@"sessionId"]])) {
      reject(@"E_IMAGE_OWNER", @"Invalid task owner", nil);
      return;
    }
    if (item) {
      [_store finish:item code:@"E_IMAGE_CANCELLED" value:nil];
      [item.task cancel];
    }
    resolve(@(item != nil));
  }
}
RCT_EXPORT_METHOD(query : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if ([FoundationImageLifecycleOwnerV3 isManaged]) {
    [FoundationImageLifecycleOwnerV3.shared operation:@"query"
                                                input:input
                                              resolve:resolve
                                               reject:reject];
    return;
  }
  @synchronized(_store) {
    FIIdentityGuard guard;
    if (!guard.valid) {
      reject(@"E_IMAGE_LEDGER_IO", @"Image lock unavailable", nil);
      return;
    }
    NSDictionary *s = [_store spec:input request:NO transportPolicy:_transportPolicy];
    if (!s) {
      reject(@"E_IMAGE_REQUEST", @"Invalid cache query", nil);
      return;
    }
    NSString *location = @"none";
    FIEntry *e = _store.cache[s[@"key"]];
    if (e && e.cacheable && e.expires > NSDate.date.timeIntervalSince1970)
      location = @"memory";
    else if (![s[@"cachePolicy"] isEqual:@"memory-only"]) {
      NSString *file = [_store disk:s];
      NSDictionary *a =
          (file ? [NSFileManager.defaultManager attributesOfItemAtPath:file error:nil] : nil);
      if ([a[NSFileType] isEqual:NSFileTypeRegular] &&
          [a[NSFileSize] unsignedLongLongValue] <= FIEncoded &&
          -[a[NSFileModificationDate] timeIntervalSinceNow] < 300)
        location = @"disk";
    }
    resolve(@{@"cache" : location});
  }
}
RCT_EXPORT_METHOD(clear : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if ([FoundationImageLifecycleOwnerV3 isManaged]) {
    [FoundationImageLifecycleOwnerV3.shared operation:@"clear"
                                                input:input
                                              resolve:resolve
                                               reject:reject];
    return;
  }
  __block BOOL diskOK = YES;
  NSString *scope = input[@"scope"];
  BOOL priv = [scope isEqual:@"account"];
  @synchronized(_store) {
    if ((priv && _store.selectedIdentity) || ![@[ @"public", @"account" ] containsObject:scope] ||
        (priv && (![input[@"appId"] isEqual:_store.app] ||
                  ![input[@"environment"] isEqual:_store.environment] ||
                  ![input[@"accountId"] isEqual:_store.account] ||
                  [input[@"accountGeneration"] unsignedLongLongValue] != _store.generation))) {
      reject(@"E_IMAGE_SCOPE", @"Invalid cache scope", nil);
      return;
    }
    for (FITask *t in _store.tasks.allValues.copy)
      if ([t.spec[@"private"] boolValue] == priv) {
        [_store finish:t code:@"E_IMAGE_CANCELLED" value:nil];
        [t.task cancel];
      }
    for (NSString *key in _store.cache.allKeys)
      if (_store.cache[key].privateImage == priv)
        [_store forget:key];
    if (priv)
      diskOK = [_store clearAccountDisk];
    if (!priv) {
      NSString *file = [_store disk:@{@"key" : @"clear"}];
      if (file) {
        NSString *root = file.stringByDeletingLastPathComponent;
        diskOK = ![NSFileManager.defaultManager fileExistsAtPath:root] ||
                 [NSFileManager.defaultManager removeItemAtPath:root error:nil];
      } else
        diskOK = NO;
    }
  }
  dispatch_async(dispatch_get_main_queue(), ^{
    @synchronized(self->_store) {
      for (FoundationImageTokenView *v in self->_store.views)
        [v refresh];
    }
    if (diskOK)
      resolve(nil);
    else
      reject(@"E_IMAGE_CLEAR", @"Cache deletion failed", nil);
  });
}
RCT_EXPORT_METHOD(release : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if ([FoundationImageLifecycleOwnerV3 isManaged]) {
    [FoundationImageLifecycleOwnerV3.shared operation:@"release"
                                                input:input
                                              resolve:resolve
                                               reject:reject];
    return;
  }
  if (!FIIdentity(input[@"token"]) || !FIIdentity(input[@"moduleId"]) ||
      !FIIdentity(input[@"sessionId"])) {
    reject(@"E_IMAGE_OWNER", @"Invalid token owner", nil);
    return;
  }
  @synchronized(_store) {
    NSDictionary *grant = _store.grants[input[@"token"]];
    if (grant && (![grant[@"moduleId"] isEqual:input[@"moduleId"]] ||
                  ![grant[@"sessionId"] isEqual:input[@"sessionId"]])) {
      reject(@"E_IMAGE_OWNER", @"Invalid token owner", nil);
      return;
    }
    [_store.grants removeObjectForKey:input[@"token"]];
    [_store.grantOrder removeObject:input[@"token"]];
    if (grant) {
      NSString *key = grant[@"key"];
      BOOL leased = NO;
      for (NSDictionary *other in _store.grants.allValues)
        if ([other[@"key"] isEqual:key])
          leased = YES;
      if (!leased && !_store.cache[key].cacheable)
        [_store forget:key];
    }
    [_store refresh];
    resolve(nil);
  }
}
- (void)invalidate {
  if ([FoundationImageLifecycleOwnerV3 isManaged])
    [FoundationImageLifecycleOwnerV3.shared invalidateRuntime];
  [_session invalidateAndCancel];
  @synchronized(_store) {
    for (FITask *t in _store.tasks.allValues.copy)
      [_store finish:t code:@"E_IMAGE_CANCELLED" value:nil];
    [_store.work removeAllObjects];
    [_store.grants removeAllObjects];
    [_store.grantOrder removeAllObjects];
    for (NSString *key in _store.cache.allKeys)
      [_store forget:key];
    _store.app = @"unconfigured";
    _store.environment = @"unconfigured";
    _store.account = nil;
    _store.generation = 0;
    _store.selectedIdentity = nil;
  }
}
@end
@implementation FoundationImageTokenView
- (instancetype)init {
  return [self initWithFrame:CGRectZero];
}
- (instancetype)initWithFrame:(CGRect)frame {
  if ((self = [super initWithFrame:frame])) {
    self.contentMode = UIViewContentModeScaleAspectFill;
    self.clipsToBounds = YES;
    @synchronized(FIStore.shared) {
      [FIStore.shared.views addObject:self];
    }
  }
  return self;
}
- (void)setBinding:(NSDictionary *)value {
  _binding = [value copy];
  [self refresh];
}
- (void)refresh {
  if ([FoundationImageLifecycleOwnerV3 isManaged]) {
    [FoundationImageLifecycleOwnerV3.shared renderView:self binding:_binding];
    return;
  }
  @synchronized(FIStore.shared) {
    FIIdentityGuard guard;
    self.image = guard.valid ? [FIStore.shared image:_binding] : nil;
  }
}
- (void)didMoveToWindow {
  [super didMoveToWindow];
  if (self.window)
    [self refresh];
  else
    self.image = nil;
}
@end
@interface FoundationImageViewManager : RCTViewManager
@end
@implementation FoundationImageViewManager
RCT_EXPORT_MODULE(FoundationImageView)
+ (BOOL)requiresMainQueueSetup {
  return YES;
}
- (UIView *)view {
  return [FoundationImageTokenView new];
}
RCT_EXPORT_VIEW_PROPERTY(binding, NSDictionary)
RCT_CUSTOM_VIEW_PROPERTY(resizeMode, NSString, FoundationImageTokenView) {
  view.contentMode = [json isEqual:@"contain"]   ? UIViewContentModeScaleAspectFit
                     : [json isEqual:@"stretch"] ? UIViewContentModeScaleToFill
                     : [json isEqual:@"center"]  ? UIViewContentModeCenter
                                                 : UIViewContentModeScaleAspectFill;
}
@end
