#import "FoundationSession.h"
#import <FoundationNativeHttp/FoundationNetworkFenceGuard.h>
#import "FoundationSessionNativeServices.h"
#import "FoundationSessionHostInternal.h"
#import <FoundationNativeBoot/FoundationBoot.h>
#import "FoundationDebugIdentityRegistry.h"
#import <FoundationNativeStorage/FoundationRecoverableMetadataCommit.h>
#import <Security/Security.h>
#import <CommonCrypto/CommonDigest.h>
#import <CommonCrypto/CommonHMAC.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>

static const NSUInteger FSLimit = 1048576, FSReceiptLimit = 256;
#import "FoundationCandidateEnrollmentGate.h"
static const unsigned long long FSMax = 9007199254740991ULL;
static void FSRequire(BOOL good) {
  if (!good)
    @throw [NSException exceptionWithName:@"FoundationSession"
                                   reason:@"Session unavailable"
                                 userInfo:nil];
}
static BOOL FSId(id value) {
  return [value isKindOfClass:NSString.class] && [value length] <= 256 &&
         [value rangeOfString:@"^[A-Za-z0-9][A-Za-z0-9:._-]*$" options:NSRegularExpressionSearch]
                 .location != NSNotFound;
}
static BOOL FSInteger(id value) {
  return [value isKindOfClass:NSNumber.class] &&
         CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID() &&
         isfinite([value doubleValue]) && [value doubleValue] >= 0 &&
         [value doubleValue] <= FSMax && floor([value doubleValue]) == [value doubleValue];
}
static void FSExact(id value, NSArray *keys) {
  FSRequire([value isKindOfClass:NSDictionary.class] &&
            [NSSet setWithArray:[value allKeys]].count == keys.count &&
            [[NSSet setWithArray:[value allKeys]] isEqual:[NSSet setWithArray:keys]]);
}
static unsigned long long FSMonotonic(void) {
  return (unsigned long long)(NSProcessInfo.processInfo.systemUptime * 1000);
}
static unsigned long long FSNow(void) {
  return (unsigned long long)(NSDate.date.timeIntervalSince1970 * 1000);
}
static NSData *FSJSON(id value) {
  NSError *error = nil;
  NSData *data = [NSJSONSerialization dataWithJSONObject:value
                                                 options:NSJSONWritingSortedKeys
                                                   error:&error];
  FSRequire(data && data.length <= FSLimit);
  return data;
}
static NSMutableDictionary *FSParse(NSData *data) {
  FSRequire(data && data.length <= FSLimit);
  id value = [NSJSONSerialization JSONObjectWithData:data
                                             options:NSJSONReadingMutableContainers
                                               error:nil];
  FSRequire([value isKindOfClass:NSDictionary.class]);
  return value;
}
static NSString *FSHash(NSData *data) {
  unsigned char hash[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(data.bytes, (CC_LONG)data.length, hash);
  NSMutableString *value = [NSMutableString new];
  for (NSUInteger i = 0; i < sizeof(hash); i++)
    [value appendFormat:@"%02x", hash[i]];
  return value;
}
static NSData *FSRandom(NSUInteger size) {
  NSMutableData *data = [NSMutableData dataWithLength:size];
  FSRequire(SecRandomCopyBytes(kSecRandomDefault, size, data.mutableBytes) == errSecSuccess);
  return data;
}
static NSString *FSRoot(void) {
  (void)FoundationSessionRequiredHostConfiguration();
  NSString *base = FMCCanonicalContainerBase(
      NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
          .firstObject);
  NSString *path = [base stringByAppendingPathComponent:@"foundation-session-v2"];
  FMCCheckDirectory(path, YES);
  struct stat info;
  if (lstat(path.fileSystemRepresentation, &info) == 0)
    FSRequire(S_ISDIR(info.st_mode));
  else
    FSRequire(errno == ENOENT);
  FSRequire([NSFileManager.defaultManager createDirectoryAtPath:path
                                    withIntermediateDirectories:YES
                                                     attributes:@{
                                                       NSFilePosixPermissions : @0700
                                                     }
                                                          error:nil]);
  FSRequire([[NSURL fileURLWithPath:path] setResourceValue:@YES
                                                    forKey:NSURLIsExcludedFromBackupKey
                                                     error:nil]);
  return path;
}
static NSData *FSRead(NSString *path) {
  int fd = open(path.fileSystemRepresentation, O_RDONLY | O_NONBLOCK | O_NOFOLLOW);
  if (fd < 0) {
    FSRequire(errno == ENOENT);
    return nil;
  }
  @try {
    struct stat info;
    FSRequire(fstat(fd, &info) == 0 && S_ISREG(info.st_mode) && info.st_size >= 0 &&
              info.st_size <= FSLimit);
    NSMutableData *data = [NSMutableData dataWithLength:(NSUInteger)info.st_size];
    NSUInteger offset = 0;
    while (offset < data.length) {
      ssize_t n = read(fd, (uint8_t *)data.mutableBytes + offset, data.length - offset);
      if (n < 0 && errno == EINTR)
        continue;
      FSRequire(n > 0);
      offset += (NSUInteger)n;
    }
    uint8_t extra;
    FSRequire(read(fd, &extra, 1) == 0);
    return data;
  } @finally {
    close(fd);
  }
}
static void FSWrite(NSString *path, NSData *data) {
  FSRequire(data.length <= FSLimit);
  NSString *tmp = [path.stringByDeletingLastPathComponent
      stringByAppendingPathComponent:[NSUUID.UUID.UUIDString stringByAppendingString:@".pending"]];
  int fd = open(tmp.fileSystemRepresentation, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
  FSRequire(fd >= 0);
  @try {
    NSUInteger offset = 0;
    while (offset < data.length) {
      ssize_t n = write(fd, (const uint8_t *)data.bytes + offset, data.length - offset);
      if (n < 0 && errno == EINTR)
        continue;
      FSRequire(n > 0);
      offset += (NSUInteger)n;
    }
    FSRequire(fsync(fd) == 0);
    close(fd);
    fd = -1;
    struct stat info;
    if (lstat(path.fileSystemRepresentation, &info) == 0)
      FSRequire(S_ISREG(info.st_mode));
    else
      FSRequire(errno == ENOENT);
    FSRequire(rename(tmp.fileSystemRepresentation, path.fileSystemRepresentation) == 0);
    int directory = open(path.stringByDeletingLastPathComponent.fileSystemRepresentation,
                         O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    FSRequire(directory >= 0);
    int result = fsync(directory);
    close(directory);
    FSRequire(result == 0);
  } @finally {
    if (fd >= 0)
      close(fd);
    unlink(tmp.fileSystemRepresentation);
  }
}
static id FSLocked(id (^work)(NSString *root)) {
  NSString *root = FSRoot();
  NSString *path = [root stringByAppendingPathComponent:@"session.lock"];
  int fd = open(path.fileSystemRepresentation, O_CREAT | O_RDWR | O_NONBLOCK | O_NOFOLLOW, 0600);
  FSRequire(fd >= 0);
  @try {
    struct stat info;
    FSRequire(fstat(fd, &info) == 0 && S_ISREG(info.st_mode));
    double deadline = NSProcessInfo.processInfo.systemUptime + 3;
    while (flock(fd, LOCK_EX | LOCK_NB) != 0) {
      FSRequire((errno == EWOULDBLOCK || errno == EAGAIN || errno == EINTR) &&
                NSProcessInfo.processInfo.systemUptime < deadline);
      usleep(10000);
    }
    return work(root);
  } @finally {
    flock(fd, LOCK_UN);
    close(fd);
  }
}
static NSDictionary *FSQuery(NSString *installation) {
  return @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService :
        [NSString stringWithFormat:@"foundation.session.v2.%@.%@",
                                   NSBundle.mainBundle.bundleIdentifier, installation],
    (__bridge id)kSecAttrAccount : @"ledger",
    (__bridge id)kSecAttrSynchronizable : @NO
  };
}
static NSData *FSKeychainRead(NSString *installation) {
  NSMutableDictionary *q = [FSQuery(installation) mutableCopy];
  q[(__bridge id)kSecReturnData] = @YES;
  q[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
  CFTypeRef raw = NULL;
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)q, &raw);
  if (status == errSecItemNotFound) {
    if (raw)
      CFRelease(raw);
    return nil;
  }
  FSRequire(status == errSecSuccess);
  NSData *data = CFBridgingRelease(raw);
  FSRequire([data isKindOfClass:NSData.class] && data.length <= FSLimit);
  return data;
}
static void FSKeychainWrite(NSString *installation, NSData *data, BOOL existing) {
  NSMutableDictionary *q = [FSQuery(installation) mutableCopy];
  NSDictionary *attributes = @{
    (__bridge id)kSecValueData : data,
    (__bridge id)kSecAttrAccessible : (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly
  };
  OSStatus status;
  if (existing)
    status = SecItemUpdate((__bridge CFDictionaryRef)q, (__bridge CFDictionaryRef)attributes);
  else {
    [q addEntriesFromDictionary:attributes];
    status = SecItemAdd((__bridge CFDictionaryRef)q, NULL);
  }
  FSRequire(status == errSecSuccess);
}
static NSData *FSAAD(NSString *installation) {
  return [[NSString stringWithFormat:@"foundation-session-v2\n%@\n%@",
                                     NSBundle.mainBundle.bundleIdentifier, installation]
      dataUsingEncoding:NSUTF8StringEncoding];
}
static NSDictionary *FSPublic(NSDictionary *state) {
  return @{
    @"fence" : state[@"fence"],
    @"phase" : state[@"phase"],
    @"accountId" : state[@"accountId"],
    @"expiresAt" : state[@"expiresAt"],
    @"cleanupPending" :
        @(![state[@"pending"] isEqual:NSNull.null] && ![state[@"pending"][@"acked"] boolValue])
  };
}
static void FSCheckFence(id raw) {
  FSExact(raw,
          @[ @"installation", @"bootId", @"realmId", @"environment", @"generation", @"revision" ]);
  for (NSString *key in @[ @"installation", @"bootId", @"realmId", @"environment" ])
    FSRequire(FSId(raw[key]));
  FSRequire(FSInteger(raw[@"generation"]) && FSInteger(raw[@"revision"]) &&
            [@[ @"development", @"staging", @"production" ] containsObject:raw[@"environment"]]);
}
static void FSSecret(id value) {
  FSRequire([value isKindOfClass:NSDictionary.class]);
  NSMutableSet *keys = [NSMutableSet setWithArray:[value allKeys]];
  [keys minusSet:[NSSet setWithArray:@[ @"accessToken", @"refreshToken", @"expiresAt" ]]];
  FSRequire(keys.count == 0 && FSInteger(value[@"expiresAt"]) &&
            [value[@"expiresAt"] unsignedLongLongValue] > FSNow());
  for (NSString *k in @[ @"accessToken", @"refreshToken" ]) {
    id token = value[k];
    if (!token && [k isEqual:@"refreshToken"])
      continue;
    FSRequire(
        [token isKindOfClass:NSString.class] && [token length] > 0 && [token length] <= 16384 &&
        [token rangeOfString:@"^[\\x21-\\x7e]+$" options:NSRegularExpressionSearch].location !=
            NSNotFound);
  }
}
static void FSStoredSecret(id value) {
  FSRequire([value isKindOfClass:NSDictionary.class]);
  NSMutableSet *keys = [NSMutableSet setWithArray:[value allKeys]];
  [keys minusSet:[NSSet setWithArray:@[ @"accessToken", @"refreshToken", @"expiresAt" ]]];
  FSRequire(keys.count == 0 && FSInteger(value[@"expiresAt"]) &&
            [value[@"expiresAt"] unsignedLongLongValue] > 0);
  for (NSString *k in @[ @"accessToken", @"refreshToken" ]) {
    id token = value[k];
    if (!token && [k isEqual:@"refreshToken"])
      continue;
    FSRequire(
        [token isKindOfClass:NSString.class] && [token length] > 0 && [token length] <= 16384 &&
        [token rangeOfString:@"^[\\x21-\\x7e]+$" options:NSRegularExpressionSearch].location !=
            NSNotFound);
  }
}
static void FSCheckPublic(id value) {
  FSExact(value, @[ @"fence", @"phase", @"accountId", @"expiresAt", @"cleanupPending" ]);
  FSCheckFence(value[@"fence"]);
  FSRequire([@[ @"anonymous", @"authenticated", @"transitioning", @"blocked" ]
                containsObject:value[@"phase"]] &&
            CFGetTypeID((__bridge CFTypeRef)value[@"cleanupPending"]) == CFBooleanGetTypeID());
  if ([value[@"phase"] isEqual:@"authenticated"])
    FSRequire(FSId(value[@"accountId"]) && FSInteger(value[@"expiresAt"]) &&
              ![value[@"cleanupPending"] boolValue]);
  else
    FSRequire([value[@"accountId"] isEqual:NSNull.null] &&
              [value[@"expiresAt"] isEqual:NSNull.null]);
  if ([value[@"phase"] isEqual:@"anonymous"])
    FSRequire(![value[@"cleanupPending"] boolValue]);
}
static void FSCheckState(NSDictionary *state) {
  if (!state[@"debugRegistry"])
    ((NSMutableDictionary *)state)[@"debugRegistry"] = NSNull.null;
  FDValidateRegistry(state[@"debugRegistry"]);
  FDRegistryDomain(state, NSBundle.mainBundle.bundleIdentifier);
  if (!state[@"networkRetirements"])
    ((NSMutableDictionary *)state)[@"networkRetirements"] = [NSMutableArray new];
  id retirements = state[@"networkRetirements"];
  FSRequire([retirements isKindOfClass:NSArray.class] && [retirements count] <= 12000 &&
            [NSSet setWithArray:retirements].count == [retirements count]);
  for (id key in retirements)
    FSRequire([key isKindOfClass:NSString.class] &&
              [key rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch].location !=
                  NSNotFound);
  FSExact(state, @[
    @"debugRegistry", @"networkRetirements", @"formatVersion", @"fence", @"phase", @"accountId",
    @"expiresAt", @"credentials", @"pending", @"refresh", @"receipts", @"order"
  ]);
  FSRequire([state[@"formatVersion"] isEqual:@2]);
  FSCheckFence(state[@"fence"]);
  id pending = state[@"pending"];
  if (![pending isEqual:NSNull.null]) {
    FSExact(pending,
            @[ @"ticket", @"intent", @"cleanupPrevious", @"acked", @"bootId", @"realmId" ]);
    FSRequire(FSId(pending[@"ticket"]) && FSId(pending[@"bootId"]) && FSId(pending[@"realmId"]) &&
              [@[ @"restore", @"switch", @"logout", @"expire", @"revoke" ]
                  containsObject:pending[@"intent"]] &&
              CFGetTypeID((__bridge CFTypeRef)pending[@"acked"]) == CFBooleanGetTypeID());
    FSCheckPublic(pending[@"cleanupPrevious"]);
  }
  id refresh = state[@"refresh"];
  if (![refresh isEqual:NSNull.null]) {
    FSExact(refresh, @[ @"ticket", @"deadline", @"bootId", @"realmId" ]);
    FSRequire(FSId(refresh[@"ticket"]) && FSId(refresh[@"bootId"]) && FSId(refresh[@"realmId"]) &&
              FSInteger(refresh[@"deadline"]));
  }
  FSRequire(![@[ @"transitioning", @"blocked" ] containsObject:state[@"phase"]] ||
            ![pending isEqual:NSNull.null]);
  FSRequire([refresh isEqual:NSNull.null] || [state[@"phase"] isEqual:@"authenticated"]);
  FSCheckPublic(FSPublic(state));
  if ([state[@"phase"] isEqual:@"authenticated"]) {
    FSStoredSecret(state[@"credentials"]);
    FSRequire([state[@"expiresAt"] isEqual:state[@"credentials"][@"expiresAt"]] &&
              [pending isEqual:NSNull.null]);
  } else
    FSRequire([state[@"credentials"] isEqual:NSNull.null]);
  FSRequire([state[@"receipts"] isKindOfClass:NSDictionary.class] &&
            [state[@"order"] isKindOfClass:NSArray.class] &&
            [state[@"order"] count] <= FSReceiptLimit &&
            [state[@"receipts"] count] == [state[@"order"] count] &&
            [NSSet setWithArray:state[@"order"]].count == [state[@"order"] count]);
  for (id operation in state[@"order"]) {
    FSRequire(FSId(operation));
    NSDictionary *entry = state[@"receipts"][operation];
    FSExact(entry, entry[@"cleanupPrevious"] ? @[ @"requestHash", @"receipt", @"cleanupPrevious" ]
                                             : @[ @"requestHash", @"receipt" ]);
    FSRequire([entry[@"requestHash"] isKindOfClass:NSString.class] &&
              [entry[@"requestHash"] rangeOfString:@"^[a-f0-9]{64}$"
                                           options:NSRegularExpressionSearch]
                      .location != NSNotFound);
    NSDictionary *r = entry[@"receipt"];
    FSExact(r, @[ @"operationId", @"status", @"code", @"state", @"ticket" ]);
    FSRequire([r[@"operationId"] isEqual:operation] &&
              [@[ @"committed", @"rejected" ] containsObject:r[@"status"]] && [@[
                @"OK", @"STALE_FENCE", @"STORAGE_UNAVAILABLE", @"CLEANUP_REQUIRED", @"EXPIRED",
                @"CANCELLED"
              ] containsObject:r[@"code"]] &&
              ([r[@"status"] isEqual:@"committed"] == [r[@"code"] isEqual:@"OK"]) &&
              ([r[@"ticket"] isEqual:NSNull.null] || FSId(r[@"ticket"])));
    FSCheckPublic(r[@"state"]);
    if (entry[@"cleanupPrevious"])
      FSCheckPublic(entry[@"cleanupPrevious"]);
  }
}
static NSDictionary *FSAnchor(NSData *key, NSString *installation, NSNumber *revision,
                              NSString *digest, NSString *phase) {
  NSDictionary *payload = @{
    @"formatVersion" : @2,
    @"installation" : installation,
    @"revision" : revision,
    @"digest" : digest,
    @"phase" : phase
  };
  NSData *bytes = FSJSON(payload);
  uint8_t tag[32];
  CCHmac(kCCHmacAlgSHA256, key.bytes, key.length, bytes.bytes, bytes.length, tag);
  return @{
    @"payload" : payload,
    @"tag" : [[NSData dataWithBytes:tag length:32] base64EncodedStringWithOptions:0]
  };
}
static NSDictionary *FSValidateAnchor(NSData *data, NSData *key, NSString *installation) {
  NSDictionary *v = FSParse(data);
  FSExact(v, @[ @"payload", @"tag" ]);
  NSDictionary *p = v[@"payload"];
  FSExact(p, @[ @"formatVersion", @"installation", @"revision", @"digest", @"phase" ]);
  FSRequire([p[@"formatVersion"] isEqual:@2] && [p[@"installation"] isEqual:installation] &&
            FSInteger(p[@"revision"]) &&
            [@[ @"pending", @"committed" ] containsObject:p[@"phase"]] &&
            [p[@"digest"] isKindOfClass:NSString.class] && [p[@"digest"] length] == 64);
  NSDictionary *expected = FSAnchor(key, installation, p[@"revision"], p[@"digest"], p[@"phase"]);
  FSRequire([expected[@"tag"] isEqual:v[@"tag"]]);
  return p;
}
static NSDictionary *FSCommitQuery(NSString *installation) {
  NSMutableDictionary *q = [FSQuery(installation) mutableCopy];
  q[(__bridge id)kSecAttrAccount] = @"commit-v3";
  return q;
}
static NSDictionary *FSCommitFloor(NSString *installation) {
  NSMutableDictionary *q = [FSCommitQuery(installation) mutableCopy];
  q[(__bridge id)kSecReturnData] = @YES;
  q[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
  CFTypeRef raw = NULL;
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)q, &raw);
  if (status == errSecItemNotFound) {
    if (raw)
      CFRelease(raw);
    return nil;
  }
  FSRequire(status == errSecSuccess);
  NSData *data = CFBridgingRelease(raw);
  FSRequire([data isKindOfClass:NSData.class] && data.length <= 1024);
  NSDictionary *v = FSParse(data);
  FSExact(v, @[ @"formatVersion", @"version", @"digest", @"transactionId" ]);
  FSRequire(FSInteger(v[@"formatVersion"]) && [v[@"formatVersion"] isEqual:@1] &&
            FSInteger(v[@"version"]) && [v[@"version"] unsignedLongLongValue] > 0 &&
            FMCHex(v[@"digest"]) && [v[@"transactionId"] isKindOfClass:NSString.class] &&
            [[NSUUID alloc] initWithUUIDString:v[@"transactionId"]] != nil);
  return v;
}
static void FSWriteCommitFloor(NSString *installation, NSDictionary *binding, NSString *tx) {
  NSDictionary *value = @{
    @"formatVersion" : @1,
    @"version" : binding[@"version"],
    @"digest" : binding[@"digest"],
    @"transactionId" : tx
  };
  NSMutableDictionary *q = [FSCommitQuery(installation) mutableCopy];
  NSDictionary *attrs = @{
    (__bridge id)kSecValueData : FSJSON(value),
    (__bridge id)kSecAttrAccessible : (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly
  };
  OSStatus status;
  if (FSCommitFloor(installation))
    status = SecItemUpdate((__bridge CFDictionaryRef)q, (__bridge CFDictionaryRef)attrs);
  else {
    [q addEntriesFromDictionary:attrs];
    status = SecItemAdd((__bridge CFDictionaryRef)q, NULL);
  }
  FSRequire(status == errSecSuccess);
}
static NSMutableDictionary *FSDecodeCipher(NSData *cipher, NSData *key, NSString *installation) {
  FSRequire(cipher && cipher.length <= FSLimit);
  NSError *error = nil;
  NSData *plain = [FSSessionCrypto open:cipher key:key aad:FSAAD(installation) error:&error];
  FSRequire(plain);
  NSMutableDictionary *state = FSParse(plain);
  FSCheckState(state);
  FSRequire([state[@"fence"][@"installation"] isEqual:installation]);
  return state;
}
static FMCConfig FSCommitConfig(NSString *root, NSData *key, NSString *installation,
                                BOOL bootstrap) {
  FMCConfig c{};
  c.root = root;
  c.domain = @"session";
  c.appId = NSBundle.mainBundle.bundleIdentifier;
  c.installation = installation;
  c.floorNames = @[ @"session-protected", @"session-file-anchor" ];
  c.cipherLimit = FSLimit;
  NSString *anchor = [root stringByAppendingPathComponent:@"anchor.json"],
           *marker = [root stringByAppendingPathComponent:@"commit-v3.marker"];
  c.readActive = ^NSData * {
    return FSKeychainRead(installation);
  };
  c.readFloor = ^NSDictionary *(NSString *name) {
    if ([name isEqual:@"session-protected"])
      return FSCommitFloor(installation);
    NSData *raw = FSRead(anchor);
    if (!raw)
      return nil;
    NSDictionary *v = FSValidateAnchor(raw, key, installation);
    return @{@"version" : v[@"revision"], @"digest" : v[@"digest"]};
  };
  c.writeFloor = ^(NSString *name, NSDictionary *binding, NSString *tx, NSData *candidate) {
    if ([name isEqual:@"session-protected"])
      FSWriteCommitFloor(installation, binding, tx);
    else
      FSWrite(anchor, FSJSON(FSAnchor(key, installation, binding[@"version"], binding[@"digest"],
                                      @"pending")));
  };
  c.publish = ^(NSData *candidate) {
    FSKeychainWrite(installation, candidate, FSKeychainRead(installation) != nil);
  };
  c.finalize = ^(NSData *candidate) {
    NSMutableDictionary *state = FSDecodeCipher(candidate, key, installation);
    FSWrite(anchor, FSJSON(FSAnchor(key, installation, state[@"fence"][@"revision"],
                                    FSHash(candidate), @"committed")));
    FSWrite(marker, [@"foundation-session-commit-v3" dataUsingEncoding:NSUTF8StringEncoding]);
  };
  c.validateStable = ^(NSData *active) {
    NSDictionary *commitHead = FSCommitFloor(installation);
    NSData *raw = FSRead(anchor), *enrolled = FSRead(marker);
    if (!active) {
      FSRequire(bootstrap && !commitHead && !raw && !enrolled);
      return;
    }
    NSMutableDictionary *state = FSDecodeCipher(active, key, installation);
    FSRequire(raw);
    NSDictionary *floor = FSValidateAnchor(raw, key, installation);
    FSRequire([floor[@"digest"] isEqual:FSHash(active)] &&
              [floor[@"revision"] isEqual:state[@"fence"][@"revision"]]);
    if (commitHead)
      FSRequire([commitHead[@"digest"] isEqual:FSHash(active)] &&
                [enrolled isEqual:[@"foundation-session-commit-v3"
                                      dataUsingEncoding:NSUTF8StringEncoding]]);
    else
      FSRequire(!enrolled);
  };
  c.validateCandidate = ^(NSData *candidate, NSArray *rows) {
    NSMutableDictionary *state = FSDecodeCipher(candidate, key, installation);
    FSRequire(rows.count == 2 &&
              [rows[1][@"after"][@"version"] isEqual:state[@"fence"][@"revision"]] &&
              [rows[1][@"after"][@"digest"] isEqual:FSHash(candidate)]);
  };
  c.seal = ^NSData *(NSData *plain, NSData *aad) {
    NSError *e = nil;
    NSData *value = [FSSessionCrypto seal:plain key:key aad:aad error:&e];
    FSRequire(value);
    return value;
  };
  c.open = ^NSData *(NSData *cipher, NSData *aad) {
    NSError *e = nil;
    NSData *value = [FSSessionCrypto open:cipher key:key aad:aad error:&e];
    FSRequire(value);
    return value;
  };
  return c;
}
static void FSSave(NSString *root, NSData *key, NSMutableDictionary *state, BOOL existing) {
  FoundationCandidateEnrollmentBeforeLegacySessionLoad(root);
  FSCheckState(state);
  NSString *installation = state[@"fence"][@"installation"];
  FMCConfig c = FSCommitConfig(root, key, installation, !existing);
  FMCRecover(c);
  NSError *error = nil;
  NSData *cipher = [FSSessionCrypto seal:FSJSON(state)
                                     key:key
                                     aad:FSAAD(installation)
                                   error:&error];
  FSRequire(cipher && cipher.length <= FSLimit);
  NSDictionary *prior = FSCommitFloor(installation);
  unsigned long long version = prior ? [prior[@"version"] unsignedLongLongValue] : 0;
  FSRequire(version < FSMax);
  FMCCommit(c, cipher, @[
    @{@"version" : @(version + 1),
      @"digest" : FSHash(cipher)},
    @{@"version" : state[@"fence"][@"revision"], @"digest" : FSHash(cipher)}
  ]);
}
static NSMutableDictionary *FSLoad(NSString *root, NSData **material) {
  FoundationCandidateEnrollmentBeforeLegacySessionLoad(root);
  NSData *key = FSRead([root stringByAppendingPathComponent:@"installation.secret"]),
         *anchor = FSRead([root stringByAppendingPathComponent:@"anchor.json"]);
  if (!key) {
    FSRequire(
        !anchor && !FSRead([root stringByAppendingPathComponent:@"bootstrap.marker"]) &&
        !FMCRead([root stringByAppendingPathComponent:@"metadata-prepare.enc"], FMCJournalLimit) &&
        !FSRead([root stringByAppendingPathComponent:@"commit-v3.marker"]));
    *material = nil;
    return nil;
  }
  FSRequire(key.length == 32 &&
            [FSRead([root stringByAppendingPathComponent:@"bootstrap.marker"])
                isEqual:[@"foundation-session-v2" dataUsingEncoding:NSUTF8StringEncoding]]);
  *material = key;
  NSString *installation = FSHash(key);
  FMCConfig c = FSCommitConfig(root, key, installation, NO);
  FMCRecover(c);
  NSData *cipher = FSKeychainRead(installation);
  c.validateStable(cipher);
  NSMutableDictionary *state = FSDecodeCipher(cipher, key, installation);
  NSDictionary *floor = FSValidateAnchor(
      FSRead([root stringByAppendingPathComponent:@"anchor.json"]), key, installation);
  if ([floor[@"phase"] isEqual:@"pending"])
    FSWrite(
        [root stringByAppendingPathComponent:@"anchor.json"],
        FSJSON(FSAnchor(key, installation, floor[@"revision"], floor[@"digest"], @"committed")));
  return state;
}
static void FSDebugLegacyKeychain(void) {
  NSDictionary *q = @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : [NSString
        stringWithFormat:@"foundation.secure.%@.debug-host", NSBundle.mainBundle.bundleIdentifier],
    (__bridge id)kSecMatchLimit : (__bridge id)kSecMatchLimitAll,
    (__bridge id)kSecReturnAttributes : @YES
  };
  CFTypeRef raw = NULL;
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)q, &raw);
  if (raw)
    CFRelease(raw);
  FDCheck(status == errSecItemNotFound, status == errSecSuccess ? @"E_DEBUG_MIGRATION_REQUIRED"
                                                                : @"E_DEBUG_IDENTITY_UNAVAILABLE");
}

// Candidate enrollment native gate implementation uses the original FS helpers.
#import "FoundationSessionCandidateEnrollmentGateV1.h"
#import "FoundationSessionResourceAuthorityV3Internal.h"
#import "FoundationSessionReleaseV3Internal.h"
#import "FoundationSessionLifecycleServiceV3.h"
#import "FoundationSessionDebugDomainV3.h"
static void FSBump(NSMutableDictionary *state, BOOL generation) {
  NSMutableDictionary *f = state[@"fence"];
  FSRequire([f[@"revision"] unsignedLongLongValue] < FSMax);
  f[@"revision"] = @([f[@"revision"] unsignedLongLongValue] + 1);
  if (generation) {
    FSRequire([f[@"generation"] unsignedLongLongValue] < FSMax);
    f[@"generation"] = @([f[@"generation"] unsignedLongLongValue] + 1);
  }
}
static void FSTombstone(NSMutableDictionary *state, NSString *phase) {
  state[@"accountId"] = NSNull.null;
  state[@"expiresAt"] = NSNull.null;
  state[@"credentials"] = NSNull.null;
  state[@"phase"] = phase;
  state[@"refresh"] = NSNull.null;
}

// Only queue/resume or JS result publication may run inside these gates; never wait for network IO.
id FoundationSessionWithNetworkFence(NSDictionary *identity, NSDictionary *rawFence,
                                     NSString *authentication,
                                     id (^work)(NSString *authorization)) {
  NSDictionary *fence = FNFence(rawFence);
  FNCheck([[FoundationBootLedger snapshot][@"bootId"] isEqual:fence[@"bootId"]], @"E_STALE_FENCE");
  @try {
    return [FoundationBootLedger
        withSessionGate:fence[@"bootId"]
                   work:^id {
                     return FSLocked(^id(NSString *root) {
                       NSData *key = nil;
                       NSMutableDictionary *state = FSLoad(root, &key);
                       FNCheck(state && key, @"E_SESSION_UNAVAILABLE");
                       NSString *authorization = FNAuthorize(
                           identity, fence, authentication, FSPublic(state),
                           state[@"credentials"] == NSNull.null ? nil : state[@"credentials"],
                           [NSSet setWithArray:state[@"networkRetirements"]],
                           NSBundle.mainBundle.bundleIdentifier, FSNow());
                       return work(authorization);
                     });
                   }];
  } @catch (NSException *exception) {
    if ([exception.name isEqual:@"FoundationNetworkFence"])
      @throw;
    @throw [NSException exceptionWithName:@"FoundationNetworkFence"
                                   reason:@"E_SESSION_UNAVAILABLE"
                                 userInfo:nil];
  }
}
id FoundationSessionRetireNetworkIdentity(NSDictionary *raw, id (^work)(void)) {
  NSDictionary *identity = FNIdentity(raw);
  NSString *boot = [FoundationBootLedger snapshot][@"bootId"];
  @try {
    return [FoundationBootLedger
        withSessionGate:boot
                   work:^id {
                     return FSLocked(^id(NSString *root) {
                       NSData *key = nil;
                       NSMutableDictionary *state = FSLoad(root, &key);
                       FNCheck(state && key, @"E_SESSION_UNAVAILABLE");
                       NSDictionary *pending =
                           state[@"pending"] == NSNull.null ? nil : state[@"pending"];
                       if (FNRetirementIsNew(identity, FSPublic(state), pending[@"cleanupPrevious"],
                                             [NSSet setWithArray:state[@"networkRetirements"]],
                                             NSBundle.mainBundle.bundleIdentifier)) {
                         NSMutableArray *retirements = state[@"networkRetirements"];
                         FNCheck(retirements.count < 12000, @"E_SESSION_UNAVAILABLE");
                         [retirements addObject:FNIdentityKey(identity)];
                         FSSave(root, key, state, YES);
                       }
                       return work();
                     });
                   }];
  } @catch (NSException *exception) {
    if ([exception.name isEqual:@"FoundationNetworkFence"])
      @throw;
    @throw [NSException exceptionWithName:@"FoundationNetworkFence"
                                   reason:@"E_SESSION_UNAVAILABLE"
                                 userInfo:nil];
  }
}
// Debug metadata participates in the original Keychain+anchor transaction; public fence and receipts stay unchanged.
static id FSDebugLocked(id (^work)(NSString *, NSData *, NSMutableDictionary *)) {
  @try {
    NSString *boot = [FoundationBootLedger snapshot][@"bootId"];
    return [FoundationBootLedger
        withSessionGate:boot
                   work:^id {
                     return FSLocked(^id(NSString *root) {
                       NSData *key = nil;
                       NSMutableDictionary *state = FSLoad(root, &key);
                       FDCheck(state && key && [state[@"fence"][@"bootId"] isEqual:boot],
                               @"E_DEBUG_IDENTITY_UNAVAILABLE");
                       return work(root, key, state);
                     });
                   }];
  } @catch (NSException *e) {
    if ([e.name isEqual:@"FoundationDebugIdentity"] ||
        [e.name isEqual:@"FoundationDebugNeedsInventory"])
      @throw;
    FDCheck(NO, @"E_DEBUG_IDENTITY_UNAVAILABLE");
    return nil;
  }
}
static void FSDebugSave(NSString *root, NSData *key, NSMutableDictionary *state) {
  FDValidateRegistry(state[@"debugRegistry"]);
  FDCheck(FDJSON(state).length + 28 <= FSLimit, @"E_DEBUG_CAPACITY");
  FSSave(root, key, state, YES);
}
BOOL FoundationSessionDebugUsesV3(void) {
  NSString *boot = [FoundationBootLedger snapshot][@"bootId"];
  return [[FoundationBootLedger
      withSessionGate:boot
                 work:^id {
                   return FSLocked(^id(NSString *root) {
                     FCG1Observation observation = FCG1Observe();
                     if (observation.enrollment)
                       return @YES;
                     NSData *key =
                         FSRead([root stringByAppendingPathComponent:@"installation.secret"]);
                     if (!key) {
                       FSRequire(
                           !FSRead([root stringByAppendingPathComponent:@"anchor.json"]) &&
                           !FSRead([root stringByAppendingPathComponent:@"bootstrap.marker"]) &&
                           !FSRead([root stringByAppendingPathComponent:@"commit-v3.marker"]) &&
                           !FMCRead([root stringByAppendingPathComponent:@"metadata-prepare.enc"],
                                    FMCJournalLimit));
                       return @NO;
                     }
                     FSRequire(key.length == 32);
                     NSString *installation = FSHash(key);
                     NSData *cipher = FSKeychainRead(installation);
                     FSRequire(cipher && cipher.length <= FSLimit);
                     NSData *plain = [FSSessionCrypto open:cipher
                                                       key:key
                                                       aad:FSAAD(installation)
                                                     error:nil];
                     FSRequire(plain != nil);
                     NSDictionary *value = FSParse(plain);
                     if ([value[@"formatVersion"] isEqual:@3]) {
                       FSC3Decode(plain, NSBundle.mainBundle.bundleIdentifier, installation);
                       return @YES;
                     }
                     FSCheckState(value);
                     return @NO;
                   });
                 }] boolValue];
}
FoundationSessionDebugTaskV3 *
FoundationSessionDebugAdmitHostTaskV3(NSString *module, NSString *session,
                                      dispatch_block_t cancelAndDrain) {
  if (!FoundationSessionDebugUsesV3()) {
    FDCheck(!FoundationCandidateEnrollmentGateEnabled(), @"E_LIFECYCLE_NOT_READY");
    return nil;
  }
  id domain = FoundationSessionRequiredDomainOwnerV3(@"debug");
  FSRequire([domain isKindOfClass:FoundationSessionDebugDomainV3.class]);
  return [(FoundationSessionDebugDomainV3 *)domain admitHostModule:module
                                                         sessionId:session
                                                    cancelAndDrain:cancelAndDrain];
}
NSDictionary *FoundationSessionDebugCommand(NSString *op, NSDictionary *input, BOOL internal,
                                            id (^capture)(NSArray *owners)) {
  if (FoundationSessionDebugUsesV3()) {
    id domain = FoundationSessionRequiredDomainOwnerV3(@"debug");
    FSRequire([domain isKindOfClass:FoundationSessionDebugDomainV3.class]);
    NSDictionary *receipt = [(FoundationSessionDebugDomainV3 *)domain operateMethod:op input:input];
    return @{@"receipt" : receipt, @"owners" : @[], @"captured" : NSNull.null};
  }

  __block BOOL inventoryHeld = NO;
  id (^perform)(void) = ^id {
    return FSDebugLocked(^id(NSString *root, NSData *key, NSMutableDictionary *state) {
      BOOL fresh = state[@"debugRegistry"] == NSNull.null;
      if (fresh && !inventoryHeld)
        @throw [NSException exceptionWithName:@"FoundationDebugNeedsInventory"
                                       reason:@"inventory"
                                     userInfo:nil];
      if (inventoryHeld) {
        FSDebugLegacyKeychain();
        FoundationSessionValidateModuleInventory(state[@"debugRegistry"]);
      }
      NSData *before = FDJSON(state[@"debugRegistry"]);
      NSDictionary *receipt = FDApply(state, op, input, NSBundle.mainBundle.bundleIdentifier,
                                      FSNow(), internal, inventoryHeld);
      if (![before isEqual:FDJSON(state[@"debugRegistry"])])
        FSDebugSave(root, key, state);
      NSMutableArray *owners = [NSMutableArray new];
      if ([op isEqual:@"beginIdentityCleanup"]) {
        NSDictionary *r = FDRecord(state[@"debugRegistry"], input[@"identity"]);
        if (![r[@"status"] isEqual:@"completed"])
          for (NSDictionary *session in r[@"sessions"])
            if (![owners containsObject:session[@"owner"]])
              [owners addObject:session[@"owner"]];
      }
      id captured = (capture && owners.count) ? capture(owners) : NSNull.null;
      return @{@"receipt" : receipt, @"owners" : owners, @"captured" : captured};
    });
  };
  if ([op isEqual:@"prepareIdentity"]) {
    return FoundationSessionWithModuleStorageLock(^id {
      inventoryHeld = YES;
      return perform();
    });
  }
  @try {
    return perform();
  } @catch (NSException *e) {
    if (![e.name isEqual:@"FoundationDebugNeedsInventory"])
      @throw;
    return FoundationSessionWithModuleStorageLock(^id {
      inventoryHeld = YES;
      return perform();
    });
  }
}
// Only local main-thread Debug map cancellation runs here; it never enters Network or waits on module lock.
BOOL FoundationSessionDebugWithOwners(NSDictionary *input, void (^work)(NSArray *owners)) {
  if (FoundationSessionDebugUsesV3()) {
    id domain = FoundationSessionRequiredDomainOwnerV3(@"debug");
    FSRequire([domain isKindOfClass:FoundationSessionDebugDomainV3.class]);
    return [[(FoundationSessionDebugDomainV3 *)domain
        withCleanupPlan:input
                   work:^id(NSDictionary *record) {
                     NSMutableArray *owners = [NSMutableArray new];
                     for (NSDictionary *session in record[@"sessions"])
                       if (![owners containsObject:session[@"owner"]])
                         [owners addObject:session[@"owner"]];
                     if (owners.count)
                       work(owners);
                     return @(owners.count > 0);
                   }] boolValue];
  }

  return [FSDebugLocked(^id(NSString *root, NSData *key, NSMutableDictionary *state) {
    NSDictionary *plan = FDPlan(state, input, NSBundle.mainBundle.bundleIdentifier);
    if ([plan[@"status"] isEqual:@"completed"])
      return @NO;
    NSMutableArray *owners = [NSMutableArray new];
    for (NSDictionary *session in plan[@"record"][@"sessions"])
      if (![owners containsObject:session[@"owner"]])
        [owners addObject:session[@"owner"]];
    if (owners.count)
      work(owners);
    return @YES;
  }) boolValue];
}
NSDictionary *FoundationSessionDebugPlan(NSDictionary *input) {
  if (FoundationSessionDebugUsesV3()) {
    id domain = FoundationSessionRequiredDomainOwnerV3(@"debug");
    FSRequire([domain isKindOfClass:FoundationSessionDebugDomainV3.class]);
    return [(FoundationSessionDebugDomainV3 *)domain cleanupPlan:input];
  }

  return FSDebugLocked(^id(NSString *root, NSData *key, NSMutableDictionary *state) {
    NSMutableDictionary *plan =
        [FDPlan(state, input, NSBundle.mainBundle.bundleIdentifier) mutableCopy];
    if ([plan[@"status"] isEqual:@"retiring"])
      plan[@"registry"] = FDCopy(state[@"debugRegistry"]);
    return plan;
  });
}
NSDictionary *FoundationSessionDebugFinish(NSDictionary *input, NSDictionary *plan) {
  if (FoundationSessionDebugUsesV3()) {
    id domain = FoundationSessionRequiredDomainOwnerV3(@"debug");
    FSRequire([domain isKindOfClass:FoundationSessionDebugDomainV3.class]);
    return [(FoundationSessionDebugDomainV3 *)domain operateMethod:@"completeIdentityCleanup"
                                                             input:input];
  }

  return FSDebugLocked(^id(NSString *root, NSData *key, NSMutableDictionary *state) {
    NSData *before = FDJSON(state[@"debugRegistry"]);
    NSDictionary *receipt = FDFinish(state, input, plan, NSBundle.mainBundle.bundleIdentifier);
    if (![before isEqual:FDJSON(state[@"debugRegistry"])])
      FSDebugSave(root, key, state);
    return receipt;
  });
}
@interface FoundationSession ()
@property(atomic, copy) NSDictionary *releaseCallerSnapshot;
- (FoundationReleaseRuntimeV3 *)foundationReleaseRuntime;
@end
@implementation FoundationSession {
  dispatch_queue_t _queue;
  NSRecursiveLock *_instanceGate;
  BOOL _closed;
  NSString *_realm;
  NSString *_boot;
  NSString *_environment;
  FoundationReleaseRuntimeV3 *_releaseRuntimeV3;
  FSAV3NativeAttempt _schema3AttachAttempt;
  NSMutableDictionary<NSString *, dispatch_block_t> *_authenticationTasksV3;
}
@synthesize moduleRegistry = _moduleRegistry;
RCT_EXPORT_MODULE(FoundationSession)
+ (BOOL)requiresMainQueueSetup {
  return NO;
}
- (NSDictionary *)constantsToExport {
  FoundationSessionHostConfiguration *host = FoundationSessionRequiredHostConfiguration();
  return @{
    @"resourceProtocol" : FoundationCandidateEnrollmentGateEnabled() ? @3 : @2,
    @"authenticationMode" : host.anonymousOnly ? @"anonymous-only"
    : host.authenticationProvider              ? @"trusted-provider"
                                               : @"unconfigured"
  };
}

- (void)foundationDebugCheckCallerBoot:(NSString *)boot realm:(NSString *)realm {
  [_instanceGate lock];
  @try {
    FSLV3Require(!_closed && [_boot isEqual:boot] && [_realm isEqual:realm],
                 @"E_DEBUG_CALLER_REALM");
  } @finally {
    [_instanceGate unlock];
  }
}
- (instancetype)init {
  if ((self = [super init])) {
    _queue = dispatch_queue_create("foundation.session.v2", DISPATCH_QUEUE_SERIAL);
    _instanceGate = [NSRecursiveLock new];
    _authenticationTasksV3 = [NSMutableDictionary new];
  }
  return self;
}
- (FoundationReleaseRuntimeV3 *)foundationReleaseRuntime {
  @synchronized(self) {
    if (!_releaseRuntimeV3) {
      __weak FoundationSession *weak = self;
      _releaseRuntimeV3 = [[FoundationReleaseRuntimeV3 alloc]
          initWithCaller:self
             checkCaller:^(FoundationResourceFenceV3 *fence) {
               FoundationSession *caller = weak;
               NSDictionary *snapshot = caller.releaseCallerSnapshot;
               FSR3Require(caller && [snapshot[@"bootId"] isEqual:fence.bootId] &&
                               [snapshot[@"realmId"] isEqual:fence.realmId],
                           @"E_RELEASE_CALLER_REALM");
             }];
    }
    return _releaseRuntimeV3;
  }
}
RCT_EXPORT_METHOD(openReleaseRuntimeV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return [[self foundationReleaseRuntime] open:input];
          }];
}
RCT_EXPORT_METHOD(closeReleaseRuntimeV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    [[self foundationReleaseRuntime]
             close:input
        completion:^(NSException *error) {
          if (error) {
            reject(@"E_RELEASE_DRAIN", @"Physical release drain failed", nil);
            return;
          }
          resolve(@{
            @"protocolVersion" : @3,
            @"runtimeToken" : input[@"runtimeToken"],
            @"status" : @"closed"
          });
        }];
  } @catch (NSException *e) {
    reject(@"E_RELEASE_DRAIN", @"Physical release drain unavailable", nil);
  }
}
RCT_EXPORT_METHOD(releaseModuleFileV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return [[self foundationReleaseRuntime] file:input];
          }];
}
RCT_EXPORT_METHOD(receiveReleaseTransferV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return [[self foundationReleaseRuntime] receive:input];
          }];
}
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(evaluateReleaseScriptV3 : (NSDictionary *)input) {
  return @([[self foundationReleaseRuntime] evaluate:input]);
}

- (dispatch_queue_t)methodQueue {
  return _queue;
}
- (void)result:(RCTPromiseResolveBlock)resolve
        reject:(RCTPromiseRejectBlock)reject
          work:(id (^)(void))work {
  [_instanceGate lock];
  @try {
    FSRequire(!_closed);
    resolve(work());
  } @catch (NSException *exception) {
    NSString *code = [@[
      @"E_LIFECYCLE_V3_REQUIRED", @"E_LIFECYCLE_NOT_READY", @"E_OPERATION_UNKNOWN",
      @"E_AUTHENTICATION_UNAVAILABLE"
    ] containsObject:exception.reason]
                         ? exception.reason
                         : @"E_SESSION_UNAVAILABLE";
    reject(code, @"Session operation unavailable", nil);
  } @finally {
    [_instanceGate unlock];
  }
}
// Capture only caller ownership under the instance monitor. Read-only backend
// validation and the ModuleStorage/Boot/Session windows run outside this lock.
- (void)sourceResult:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject
             capture:(NSDictionary * (^)(void))capture
                work:(id (^)(NSDictionary *, BOOL (^)(void)))work {
  NSString *operation = NSUUID.UUID.UUIDString;
  NSMutableDictionary *cancellation = [@{@"closed" : @NO} mutableCopy];
  BOOL (^cancelled)(void) = ^BOOL {
    @synchronized(cancellation) {
      return [cancellation[@"closed"] boolValue];
    }
  };
  dispatch_block_t cancel = ^{
    @synchronized(cancellation) {
      cancellation[@"closed"] = @YES;
    }
  };
  NSDictionary *request;
  [_instanceGate lock];
  @try {
    FSLV3Require(!_closed && _authenticationTasksV3.count < 8, @"E_DISPOSED");
    request = FSLV3Copy(capture());
    _authenticationTasksV3[operation] = cancel;
  } @catch (NSException *exception) {
    reject(@"E_SESSION_UNAVAILABLE", @"Native Session source unavailable", nil);
    return;
  } @finally {
    [_instanceGate unlock];
  }
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    id reply = nil;
    NSString *code = nil;
    @try {
      FSLV3Require(!cancelled(), @"E_DISPOSED");
      reply = work(request, cancelled);
    } @catch (NSException *exception) {
      NSArray *safe = @[
        @"E_DISPOSED", @"E_AUTHENTICATION_PROVIDER_REQUIRED", @"E_AUTHENTICATION_REJECTED",
        @"E_STALE_FENCE", @"E_RECOVERY_REQUIRED", @"E_LIFECYCLE_NOT_READY"
      ];
      code = [safe containsObject:exception.reason] ? exception.reason : @"E_SESSION_UNAVAILABLE";
    }
    [self->_instanceGate lock];
    @try {
      [self->_authenticationTasksV3 removeObjectForKey:operation];
      if (self->_closed || cancelled())
        reject(@"E_DISPOSED", @"Session disposed", nil);
      else if (code)
        reject(code, @"Native Session source rejected", nil);
      else
        resolve(reply);
    } @finally {
      [self->_instanceGate unlock];
    }
  });
}
- (void)protocol:(NSDictionary *)input keys:(NSArray *)keys {
  FSExact(input, keys);
  FSRequire(FSInteger(input[@"protocolVersion"]) && [input[@"protocolVersion"] isEqual:@2]);
}
- (void)owner:(NSDictionary *)state {
  FSRequire(_realm && _boot && [_realm isEqual:state[@"fence"][@"realmId"]] &&
            [_boot isEqual:state[@"fence"][@"bootId"]] &&
            [_environment isEqual:state[@"fence"][@"environment"]]);
}

- (void)lifecycleOwnerFence:(NSDictionary *)fence {
  FSLV3Fence(fence);
  FSRequire(!_closed && _boot && _realm && [fence[@"bootId"] isEqual:_boot] &&
            [fence[@"realmId"] isEqual:_realm] && [fence[@"environment"] isEqual:_environment]);
}
RCT_EXPORT_METHOD(getLifecycleCapabilitiesV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            FSLV3Exact(input, @[ @"protocolVersion" ]);
            FSLV3Require([input[@"protocolVersion"] isEqual:@3] &&
                             FSLV3Integer(input[@"protocolVersion"]),
                         @"E_INVALID_REQUEST");
            return FSLSV3Capabilities();
          }];
}
RCT_EXPORT_METHOD(ensureLifecycleV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self sourceResult:resolve
      reject:reject
      capture:^NSDictionary * {
        [self lifecycleOwnerFence:input[@"fence"]];
        return input;
      }
      work:^id(NSDictionary *request, BOOL (^cancelled)(void)) {
        return FSLSV3Ensure(request, cancelled);
      }];
}
RCT_EXPORT_METHOD(acknowledgeCleanupV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            [self lifecycleOwnerFence:input[@"currentFence"]];
            return FSLSV3Acknowledge(input);
          }];
}
RCT_EXPORT_METHOD(inspectLifecycleOperationV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            FSRequire([input[@"bootId"] isEqual:self->_boot] &&
                      [input[@"environment"] isEqual:self->_environment]);
            return FSLSV3Inspect(input);
          }];
}
RCT_EXPORT_METHOD(inspectSessionOperationV3 : (NSDictionary *)input resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self
      result:resolve
      reject:reject
        work:^id {
          FSLV3Exact(input, @[ @"protocolVersion", @"bootId", @"environment", @"operationId" ]);
          FSLV3Require(FSLV3Integer(input[@"protocolVersion"]) &&
                           [input[@"protocolVersion"] isEqual:@3] && FSLV3Id(input[@"bootId"]) &&
                           FSLV3Id(input[@"operationId"]) &&
                           [input[@"bootId"] isEqual:self->_boot] &&
                           [input[@"environment"] isEqual:self->_environment],
                       @"E_STALE_FENCE");
          id reply = [FoundationBootLedger
              withSessionGate:input[@"bootId"]
                         work:^id {
                           return FSLocked(^id(NSString *root) {
                             FCG1Observation observation = FCG1Observe();
                             FSLV3Require(observation.enabled && observation.enrollment &&
                                              observation.key != nil,
                                          @"E_LIFECYCLE_V3_REQUIRED");
                             FSCK1BuildContext context = FCG1Build();
                             context.installation = FSHash(observation.key);
                             FSAV3Store owner(root, observation.key, context, YES);
                             owner.recover();
                             FSLV3Require(!owner.inspectReadOnly(), @"E_RECOVERY_REQUIRED");
                             NSDictionary *value = FSAV3Payload(
                                 FSKeychainRead(context.installation), observation.key);
                             [self owner:value];
                             return FSBV3InspectSessionOperation(
                                        value, input[@"operationId"],
                                        NSBundle.mainBundle.bundleIdentifier, context.installation)
                                        ?: NSNull.null;
                           });
                         }];
          if ([NSBundle.mainBundle.infoDictionary[@"FoundationInternalHost"] isEqual:@"YES"])
            NSLog(@"FoundationSession inspect-session-ready:%llu", FSMonotonic());
          return @{
            @"protocolVersion" : @3,
            @"operationId" : input[@"operationId"],
            @"status" : reply == NSNull.null ? @"unknown" : @"recorded",
            @"result" : reply
          };
        }];
}

RCT_EXPORT_METHOD(prepareCandidateV3 : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  NSString *operation = NSUUID.UUID.UUIDString;
  __block BOOL completed = NO;
  @try {
    [_instanceGate lock];
    @try {
      [self lifecycleOwnerFence:input[@"currentFence"]];
    } @finally {
      [_instanceGate unlock];
    }
    dispatch_block_t cancel = FSLSV3Prepare(input, ^(NSDictionary *reply, NSString *code) {
      [self->_instanceGate lock];
      @try {
        completed = YES;
        [self->_authenticationTasksV3 removeObjectForKey:operation];
        if (self->_closed)
          reject(@"E_DISPOSED", @"Session disposed", nil);
        else if (code)
          reject(code, @"Native candidate rejected", nil);
        else
          resolve(reply);
      } @finally {
        [self->_instanceGate unlock];
      }
    });
    [_instanceGate lock];
    @try {
      if (!completed) {
        if (_closed)
          cancel();
        else
          _authenticationTasksV3[operation] = cancel;
      }
    } @finally {
      [_instanceGate unlock];
    }
  } @catch (NSException *exception) {
    reject(@"E_SESSION_UNAVAILABLE", @"Native candidate rejected", nil);
  }
}
RCT_EXPORT_METHOD(getCapabilities : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            [self protocol:input keys:@[ @"protocolVersion" ]];
            return @{
              @"protocolVersion" : @2,
              @"atomicFence" : @YES,
              @"secureTombstone" : @YES,
              @"operationReceipts" : @YES
            };
          }];
}
- (NSDictionary *)attachRequest:(NSDictionary *)input {
  [self protocol:input keys:@[ @"protocolVersion", @"bootId", @"environment" ]];
  FSRequire(FSId(input[@"bootId"]) &&
            [@[ @"development", @"staging", @"production" ] containsObject:input[@"environment"]]);
  return [FoundationBootLedger
      withSessionGate:input[@"bootId"]
                 work:^id {
                   return FSLocked(^id(NSString *root) {
                     if (FCG1AttachNativeInstance(root, input[@"bootId"], input[@"environment"],
                                                  self->_schema3AttachAttempt)) {
                       FCG1Observation observation = FCG1Observe();
                       NSDictionary *value =
                           FSAV3Payload(FSKeychainRead(FSHash(observation.key)), observation.key);
                       self->_realm = value[@"fence"][@"realmId"];
                       self->_boot = input[@"bootId"];
                       self->_environment = input[@"environment"];
                       self.releaseCallerSnapshot =
                           @{@"bootId" : self->_boot, @"realmId" : self->_realm};
                       return FSBV3Public(value);
                     }
                     FSRequire(FoundationCandidateEnrollmentRecoverBeforeAttach(root) ==
                               FoundationCandidateEnrollmentLegacyV2);
                     NSData *key;
                     NSMutableDictionary *state = FSLoad(root, &key);
                     if (self->_realm) {
                       FSRequire([input[@"bootId"] isEqual:self->_boot] &&
                                 [input[@"environment"] isEqual:self->_environment]);
                       [self owner:state];
                       return FSPublic(state);
                     }
                     if (!state) {
                       FSWrite([root stringByAppendingPathComponent:@"bootstrap.marker"],
                               [@"foundation-session-v2" dataUsingEncoding:NSUTF8StringEncoding]);
                       key = FSRandom(32);
                       FSWrite([root stringByAppendingPathComponent:@"installation.secret"], key);
                       state = [@{
                         @"formatVersion" : @2,
                         @"fence" : [@{
                           @"installation" : FSHash(key),
                           @"bootId" : input[@"bootId"],
                           @"realmId" : NSUUID.UUID.UUIDString,
                           @"environment" : input[@"environment"],
                           @"generation" : @0,
                           @"revision" : @1
                         } mutableCopy],
                         @"phase" : @"anonymous",
                         @"accountId" : NSNull.null,
                         @"expiresAt" : NSNull.null,
                         @"credentials" : NSNull.null,
                         @"pending" : NSNull.null,
                         @"refresh" : NSNull.null,
                         @"receipts" : [NSMutableDictionary new],
                         @"order" : [NSMutableArray new]
                       } mutableCopy];
                       FSSave(root, key, state, NO);
                     } else {
                       FSRequire(![state[@"fence"][@"bootId"] isEqual:input[@"bootId"]]);
                       FSRequire([state[@"fence"][@"environment"] isEqual:input[@"environment"]]);
                       state[@"fence"][@"bootId"] = input[@"bootId"];
                       state[@"fence"][@"realmId"] = NSUUID.UUID.UUIDString;
                       state[@"refresh"] = NSNull.null;
                       FSBump(state, NO);
                       FSSave(root, key, state, YES);
                     }
                     self->_realm = state[@"fence"][@"realmId"];
                     self->_boot = input[@"bootId"];
                     self->_environment = input[@"environment"];
                     self.releaseCallerSnapshot =
                         @{@"bootId" : self->_boot, @"realmId" : self->_realm};
                     return FSPublic(state);
                   });
                 }];
}
RCT_EXPORT_METHOD(attach : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    if (!FSLSV3NeedsSource2AttachRecovery()) {
      [self result:resolve
            reject:reject
              work:^id {
                return [self attachRequest:input];
              }];
      return;
    }
    [self sourceResult:resolve
        reject:reject
        capture:^NSDictionary * {
          [self protocol:input keys:@[ @"protocolVersion", @"bootId", @"environment" ]];
          FSLV3Require(!self->_boot && FSId(input[@"bootId"]) &&
                           [@[ @"development", @"staging", @"production" ]
                               containsObject:input[@"environment"]],
                       @"E_STALE_FENCE");
          return input;
        }
        work:^id(NSDictionary *request, BOOL (^cancelled)(void)) {
          FSLSV3RecoverSourceBeforeAttach(request[@"bootId"], request[@"environment"], cancelled);
          [self->_instanceGate lock];
          @try {
            FSLV3Require(!cancelled() && !self->_closed, @"E_DISPOSED");
            return [self attachRequest:request];
          } @finally {
            [self->_instanceGate unlock];
          }
        }];
  } @catch (NSException *exception) {
    reject(@"E_SESSION_UNAVAILABLE", @"Native Session source unavailable", nil);
  }
}
RCT_EXPORT_METHOD(inspect : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            [self protocol:input
                      keys:@[ @"protocolVersion", @"bootId", @"environment", @"operationId" ]];
            FSRequire([input[@"bootId"] isEqual:self->_boot] &&
                      [input[@"environment"] isEqual:self->_environment] &&
                      FSId(input[@"operationId"]));
            return [FoundationBootLedger
                withSessionGate:self->_boot
                           work:^id {
                             return FSLocked(^id(NSString *root) {
                               FCG1Observation observation = FCG1Observe();
                               if (observation.enabled && observation.enrollment) {
                                 FSCK1BuildContext context = FCG1Build();
                                 context.installation = FSHash(observation.key);
                                 FSAV3Store owner(root, observation.key, context, YES);
                                 owner.recover();
                                 NSDictionary *value = FSAV3Payload(
                                     FSKeychainRead(context.installation), observation.key);
                                 [self owner:value];
                                 id receipt = value[@"receipts"][input[@"operationId"]][@"receipt"];
                                 FSLV3Require(receipt != nil, @"E_OPERATION_UNKNOWN");
                                 return receipt;
                               }
                               NSData *key;
                               NSMutableDictionary *state = FSLoad(root, &key);
                               [self owner:state];
                               id stored = state[@"receipts"][input[@"operationId"]];
                               FSRequire(stored);
                               return stored[@"receipt"];
                             });
                           }];
          }];
}
RCT_EXPORT_METHOD(execute : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if ([input[@"kind"] isEqual:@"commitRefresh"]) {
    @try {
      [self protocol:input
                keys:@[
                  @"protocolVersion", @"kind", @"operationId", @"fence", @"ticket", @"credentials"
                ]];
      [self lifecycleOwnerFence:input[@"fence"]];
      BOOL managed = [[FoundationBootLedger
          withSessionGate:input[@"fence"][@"bootId"]
                     work:^id {
                       return FSLocked(^id(NSString *) {
                         FCG1Observation observation = FCG1Observe();
                         return @(observation.enabled && observation.enrollment);
                       });
                     }] boolValue];
      if (managed) {
        NSString *operation = NSUUID.UUID.UUIDString;
        __block BOOL completed = NO;
        dispatch_block_t cancel = FSLSV3Refresh(input, ^(NSDictionary *reply, NSString *code) {
          [self->_instanceGate lock];
          @try {
            completed = YES;
            [self->_authenticationTasksV3 removeObjectForKey:operation];
            if (self->_closed)
              reject(@"E_DISPOSED", @"Session disposed", nil);
            else if (code)
              reject(code, @"Native refresh rejected", nil);
            else
              resolve(reply);
          } @finally {
            [self->_instanceGate unlock];
          }
        });
        [_instanceGate lock];
        @try {
          if (!completed) {
            if (_closed)
              cancel();
            else
              _authenticationTasksV3[operation] = cancel;
          }
        } @finally {
          [_instanceGate unlock];
        }
        return;
      }
    } @catch (NSException *) {
      reject(@"E_SESSION_UNAVAILABLE", @"Native refresh rejected", nil);
      return;
    }
  }
  [self
      result:resolve
      reject:reject
        work:^id {
          NSString *kind = input[@"kind"];
          NSDictionary *extra = @{
            @"begin" : @[ @"intent", @"nextEnvironment" ],
            @"acknowledgeCleanup" : @[ @"ticket", @"completed" ],
            @"commit" : @[ @"ticket", @"accountId", @"credentials" ],
            @"beginRefresh" : @[],
            @"commitRefresh" : @[ @"ticket", @"credentials" ],
            @"fail" : @[ @"ticket", @"reason" ]
          };
          FSRequire([kind isKindOfClass:NSString.class] && extra[kind]);
          NSMutableArray *keys =
              [@[ @"protocolVersion", @"kind", @"operationId", @"fence" ] mutableCopy];
          [keys addObjectsFromArray:extra[kind]];
          [self protocol:input keys:keys];
          FSRequire(FSId(input[@"operationId"]));
          FSCheckFence(input[@"fence"]);
          return [FoundationBootLedger
              withSessionGate:self->_boot
                         work:^id {
                           return FSLocked(^id(NSString *root) {
                             FCG1Observation observation = FCG1Observe();
                             if (observation.enabled && observation.enrollment) {
                               FSCK1BuildContext context = FCG1Build();
                               context.installation = FSHash(observation.key);
                               FSAV3Store owner(root, observation.key, context, YES);
                               owner.recover();
                               NSDictionary *actual = FSAV3Payload(
                                   FSKeychainRead(context.installation), observation.key);
                               [self owner:actual];
                               if ([@[ @"begin", @"fail" ] containsObject:kind]) {
                                 BOOL trace =
                                     [kind isEqual:@"begin"] &&
                                     [NSBundle.mainBundle.infoDictionary[@"FoundationInternalHost"]
                                         isEqual:@"YES"];
                                 if (trace)
                                   NSLog(@"FoundationSession business-begin-start:%llu",
                                         FSMonotonic());
                                 NSDictionary *reply = owner.commitNegative(input);
                                 if (trace)
                                   NSLog(@"FoundationSession business-begin-ready:%llu",
                                         FSMonotonic());
                                 return reply;
                               }
                               if ([kind isEqual:@"commit"])
                                 return owner.commitCandidate(input);
                               if ([kind isEqual:@"beginRefresh"])
                                 return owner.refresh(input);
                               FSLV3Require(NO, [kind isEqual:@"acknowledgeCleanup"]
                                                    ? @"E_LIFECYCLE_V3_REQUIRED"
                                                    : @"E_LIFECYCLE_NOT_READY");
                             }
                             NSData *key;
                             NSMutableDictionary *state = FSLoad(root, &key);
                             [self owner:state];
                             NSData *requestBytes = FSJSON(input);
                             FSRequire(requestBytes.length <= 65536);
                             NSString *requestHash = FSHash(requestBytes);
                             NSDictionary *duplicate = state[@"receipts"][input[@"operationId"]];
                             if (duplicate) {
                               FSRequire([duplicate[@"requestHash"] isEqual:requestHash]);
                               NSMutableDictionary *reply =
                                   [@{@"receipt" : duplicate[@"receipt"]} mutableCopy];
                               if (duplicate[@"cleanupPrevious"])
                                 reply[@"cleanupPrevious"] = duplicate[@"cleanupPrevious"];
                               return reply;
                             }
                             NSDictionary *previous = FSParse(FSJSON(FSPublic(state)));
                             NSString *code = @"OK", *ticket = nil;
                             NSDictionary *restore = nil, *cleanupPrevious = nil;
                             BOOL bumpGeneration = NO;
                             if (![input[@"fence"] isEqual:state[@"fence"]])
                               code = @"STALE_FENCE";
                             else if ([kind isEqual:@"begin"]) {
                               FSRequire(
                                   [@[ @"restore", @"switch", @"logout", @"expire", @"revoke" ]
                                       containsObject:input[@"intent"]] &&
                                   [input[@"nextEnvironment"] isEqual:self->_environment]);
                               id old = state[@"pending"];
                               cleanupPrevious =
                                   [old isEqual:NSNull.null] ? previous : old[@"cleanupPrevious"];
                               if ([input[@"intent"] isEqual:@"restore"] &&
                                   [state[@"phase"] isEqual:@"authenticated"])
                                 restore = @{
                                   @"accountId" : state[@"accountId"],
                                   @"credentials" : state[@"credentials"]
                                 };
                               ticket = NSUUID.UUID.UUIDString;
                               state[@"pending"] = [@{
                                 @"ticket" : ticket,
                                 @"intent" : input[@"intent"],
                                 @"cleanupPrevious" : cleanupPrevious,
                                 @"acked" : @NO,
                                 @"bootId" : self->_boot,
                                 @"realmId" : self->_realm
                               } mutableCopy];
                               FSTombstone(state, @"transitioning");
                               bumpGeneration = YES;
                             } else if ([kind isEqual:@"beginRefresh"]) {
                               if (![state[@"phase"] isEqual:@"authenticated"] ||
                                   ![state[@"pending"] isEqual:NSNull.null] ||
                                   ![state[@"refresh"] isEqual:NSNull.null])
                                 code = @"CLEANUP_REQUIRED";
                               else if ([state[@"expiresAt"] unsignedLongLongValue] <= FSNow())
                                 code = @"EXPIRED";
                               else {
                                 ticket = NSUUID.UUID.UUIDString;
                                 state[@"refresh"] = @{
                                   @"ticket" : ticket,
                                   @"deadline" : @(FSMonotonic() + 60000),
                                   @"bootId" : self->_boot,
                                   @"realmId" : self->_realm
                                 };
                               }
                             } else if ([kind isEqual:@"commitRefresh"]) {
                               id refresh = state[@"refresh"];
                               if ([refresh isEqual:NSNull.null] ||
                                   ![refresh[@"ticket"] isEqual:input[@"ticket"]] ||
                                   ![refresh[@"bootId"] isEqual:self->_boot] ||
                                   ![refresh[@"realmId"] isEqual:self->_realm])
                                 code = @"STALE_FENCE";
                               else if ([refresh[@"deadline"] unsignedLongLongValue] <=
                                        FSMonotonic())
                                 code = @"EXPIRED";
                               else if (!FSInteger(input[@"credentials"][@"expiresAt"]) ||
                                        [input[@"credentials"][@"expiresAt"]
                                            unsignedLongLongValue] <= FSNow())
                                 code = @"EXPIRED";
                               else {
                                 FSSecret(input[@"credentials"]);
                                 state[@"credentials"] = input[@"credentials"];
                                 state[@"expiresAt"] = input[@"credentials"][@"expiresAt"];
                                 state[@"refresh"] = NSNull.null;
                                 ticket = input[@"ticket"];
                               }
                             } else if ([kind isEqual:@"fail"] &&
                                        ![state[@"refresh"] isEqual:NSNull.null] &&
                                        [state[@"refresh"][@"ticket"] isEqual:input[@"ticket"]] &&
                                        [state[@"refresh"][@"bootId"] isEqual:self->_boot] &&
                                        [state[@"refresh"][@"realmId"] isEqual:self->_realm]) {
                               FSRequire(
                                   [@[ @"authentication", @"cleanup", @"cancelled", @"expired" ]
                                       containsObject:input[@"reason"]]);
                               ticket = input[@"ticket"];
                               state[@"pending"] = [@{
                                 @"ticket" : ticket,
                                 @"intent" : @"revoke",
                                 @"cleanupPrevious" : previous,
                                 @"acked" : @NO,
                                 @"bootId" : self->_boot,
                                 @"realmId" : self->_realm
                               } mutableCopy];
                               FSTombstone(state, @"blocked");
                               bumpGeneration = YES;
                             } else {
                               id pending = state[@"pending"];
                               if ([pending isEqual:NSNull.null] ||
                                   ![pending[@"ticket"] isEqual:input[@"ticket"]] ||
                                   ![pending[@"bootId"] isEqual:self->_boot] ||
                                   ![pending[@"realmId"] isEqual:self->_realm])
                                 code = @"STALE_FENCE";
                               else {
                                 ticket = input[@"ticket"];
                                 if ([kind isEqual:@"acknowledgeCleanup"]) {
                                   NSArray *domains =
                                       @[ @"network", @"query", @"images", @"debug", @"storage" ];
                                   FSRequire([input[@"completed"] isKindOfClass:NSArray.class] &&
                                             [input[@"completed"] count] == domains.count &&
                                             [[NSSet setWithArray:input[@"completed"]]
                                                 isEqual:[NSSet setWithArray:domains]]);
                                   pending[@"acked"] = @YES;
                                 } else if ([kind isEqual:@"commit"]) {
                                   if ([@[ @"logout", @"expire", @"revoke" ]
                                           containsObject:pending[@"intent"]])
                                     FSRequire([input[@"accountId"] isEqual:NSNull.null] &&
                                               [input[@"credentials"] isEqual:NSNull.null]);
                                   if (![pending[@"acked"] boolValue])
                                     code = @"CLEANUP_REQUIRED";
                                   else if ([input[@"accountId"] isEqual:NSNull.null]) {
                                     FSRequire([input[@"credentials"] isEqual:NSNull.null]);
                                     FSTombstone(state, @"anonymous");
                                     state[@"pending"] = NSNull.null;
                                   } else if (!FSInteger(input[@"credentials"][@"expiresAt"]) ||
                                              [input[@"credentials"][@"expiresAt"]
                                                  unsignedLongLongValue] <= FSNow())
                                     code = @"EXPIRED";
                                   else {
                                     FSRequire(FSId(input[@"accountId"]));
                                     FSSecret(input[@"credentials"]);
                                     state[@"accountId"] = input[@"accountId"];
                                     state[@"credentials"] = input[@"credentials"];
                                     state[@"expiresAt"] = input[@"credentials"][@"expiresAt"];
                                     state[@"phase"] = @"authenticated";
                                     state[@"pending"] = NSNull.null;
                                   }
                                 } else if ([kind isEqual:@"fail"]) {
                                   FSRequire(
                                       [@[ @"authentication", @"cleanup", @"cancelled", @"expired" ]
                                           containsObject:input[@"reason"]]);
                                   FSTombstone(state, @"blocked");
                                   pending[@"acked"] = @NO;
                                   bumpGeneration = YES;
                                 }
                               }
                             }
                             if ([code isEqual:@"OK"])
                               FSBump(state, bumpGeneration);
                             FDTransition(state, kind, code, input, previous, FSNow(),
                                          NSBundle.mainBundle.bundleIdentifier);
                             NSDictionary *receipt = @{
                               @"operationId" : input[@"operationId"],
                               @"status" : [code isEqual:@"OK"] ? @"committed" : @"rejected",
                               @"code" : code,
                               @"state" : FSPublic(state),
                               @"ticket" : ticket ?: NSNull.null
                             };
                             NSMutableDictionary *entry =
                                 [@{@"requestHash" : requestHash, @"receipt" : receipt}
                                     mutableCopy];
                             if (cleanupPrevious)
                               entry[@"cleanupPrevious"] = cleanupPrevious;
                             state[@"receipts"][input[@"operationId"]] = entry;
                             [state[@"order"] addObject:input[@"operationId"]];
                             while ([state[@"order"] count] > FSReceiptLimit) {
                               NSString *oldest = [state[@"order"] firstObject];
                               [state[@"receipts"] removeObjectForKey:oldest];
                               [state[@"order"] removeObjectAtIndex:0];
                             }
                             FSSave(root, key, state, YES);
                             NSMutableDictionary *reply = [@{@"receipt" : receipt} mutableCopy];
                             if (cleanupPrevious)
                               reply[@"cleanupPrevious"] = cleanupPrevious;
                             if (restore)
                               reply[@"restoreCandidate"] = restore;
                             return reply;
                           });
                         }];
        }];
}
- (void)invalidate {
  [_instanceGate lock];
  @try {
    _closed = YES;
    self.releaseCallerSnapshot = nil;
    [_releaseRuntimeV3 invalidate];
    NSArray *cancellations = [_authenticationTasksV3.allValues copy];
    [_authenticationTasksV3 removeAllObjects];
    for (dispatch_block_t cancel in cancellations)
      cancel();
  } @finally {
    [_instanceGate unlock];
  }
}
@end

void FoundationSessionDebugCheckCallerRealm(id module, NSString *boot, NSString *realm) {
  FSLV3Require([module isKindOfClass:FoundationSession.class], @"E_DEBUG_CALLER_REALM");
  [(FoundationSession *)module foundationDebugCheckCallerBoot:boot realm:realm];
}

FoundationReleaseRuntimeV3 *FoundationReleaseRuntimeForCallerV3(id caller) {
  FSR3Require([caller isKindOfClass:FoundationSession.class], @"E_RELEASE_CALLER_REALM");
  return [(FoundationSession *)caller foundationReleaseRuntime];
}
