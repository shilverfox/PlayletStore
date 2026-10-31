#pragma once
#import "FoundationRecoverableMetadataCommit.h"
#import "FoundationResourceJsonV3.h"
#import "FoundationSessionCrypto.h"
#import <Security/Security.h>
#include <sys/file.h>

static const uint64_t FSTV3Max = 9007199254740991ULL;
static const NSUInteger FSTV3Limit = 1048576;
static void FSTV3Require(BOOL ok, NSString *code = @"E_STORAGE_UNAVAILABLE") {
  if (!ok)
    @throw [NSException exceptionWithName:code reason:code userInfo:nil];
}
static BOOL FSTV3Matches(id value, NSString *pattern) {
  if (![value isKindOfClass:NSString.class])
    return NO;
  NSRange match = [value rangeOfString:pattern options:NSRegularExpressionSearch];
  return match.location == 0 && match.length == [value length];
}
static BOOL FSTV3Id(id value) {
  return FSTV3Matches(value, @"^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$");
}
static void FSTV3Module(id value) {
  FSTV3Require(FSTV3Matches(value, @"^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$"), @"E_STORAGE_MODULE");
}
static NSString *FSTV3Service() {
  return [@"foundation.storage.v3." stringByAppendingString:NSBundle.mainBundle.bundleIdentifier];
}
static NSData *FSTV3Bytes(id value, NSUInteger limit = FSTV3Limit) {
  return FoundationResourceJsonBytesV3(value, limit);
}
static id FSTV3Copy(id value) {
  return FoundationResourceParseJsonV3(FSTV3Bytes(value), FSTV3Limit);
}
static NSString *FSTV3JSON(id value) {
  return [[NSString alloc] initWithData:FSTV3Bytes(value) encoding:NSUTF8StringEncoding];
}
static NSData *FSTV3Text(NSString *value) {
  FSTV3Require([value isKindOfClass:NSString.class], @"E_STORAGE_INPUT");
  NSData *data = [value dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
  FSTV3Require(data != nil && data.length <= FSTV3Limit, @"E_STORAGE_INPUT_BUDGET");
  return data;
}
static NSData *FSTV3Keychain(NSString *account) {
  CFTypeRef result = NULL;
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef) @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : FSTV3Service(),
    (__bridge id)kSecAttrAccount : account,
    (__bridge id)kSecReturnData : @YES,
    (__bridge id)kSecMatchLimit : (__bridge id)kSecMatchLimitOne
  },
                                        &result);
  if (status == errSecItemNotFound)
    return nil;
  FSTV3Require(status == errSecSuccess && result != NULL, @"E_STORAGE_KEYCHAIN_UNAVAILABLE");
  id value = CFBridgingRelease(result);
  FSTV3Require([value isKindOfClass:NSData.class], @"E_STORAGE_KEYCHAIN_UNAVAILABLE");
  return value;
}
static void FSTV3PutKeychain(NSString *account, NSData *data, BOOL existing) {
  NSDictionary *query = @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : FSTV3Service(),
    (__bridge id)kSecAttrAccount : account
  };
  OSStatus status;
  if (existing)
    status = SecItemUpdate((__bridge CFDictionaryRef)query,
                           (__bridge CFDictionaryRef) @{(__bridge id)kSecValueData : data});
  else {
    NSMutableDictionary *item = [query mutableCopy];
    item[(__bridge id)kSecValueData] = data;
    item[(__bridge id)kSecAttrAccessible] =
        (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
    status = SecItemAdd((__bridge CFDictionaryRef)item, NULL);
  }
  FSTV3Require(status == errSecSuccess, @"E_STORAGE_KEYCHAIN_PUBLICATION");
  FSTV3Require([FSTV3Keychain(account) isEqual:data], @"E_STORAGE_KEYCHAIN_READBACK");
}
static NSArray *FSTV3KeychainAccounts() {
  CFTypeRef result = NULL;
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef) @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : FSTV3Service(),
    (__bridge id)kSecReturnAttributes : @YES,
    (__bridge id)kSecMatchLimit : (__bridge id)kSecMatchLimitAll
  },
                                        &result);
  if (status == errSecItemNotFound)
    return @[];
  FSTV3Require(status == errSecSuccess && result != NULL, @"E_STORAGE_KEYCHAIN_UNAVAILABLE");
  id items = CFBridgingRelease(result);
  FSTV3Require([items isKindOfClass:NSArray.class], @"E_STORAGE_KEYCHAIN_UNAVAILABLE");
  NSMutableArray *accounts = [NSMutableArray new];
  for (NSDictionary *item in items) {
    id account = item[(__bridge id)kSecAttrAccount];
    FSTV3Require([account isKindOfClass:NSString.class], @"E_STORAGE_KEYCHAIN_UNAVAILABLE");
    [accounts addObject:account];
  }
  return accounts;
}
static void FSTV3DeleteKeychain(NSString *account) {
  OSStatus status = SecItemDelete((__bridge CFDictionaryRef) @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : FSTV3Service(),
    (__bridge id)kSecAttrAccount : account
  });
  FSTV3Require(status == errSecSuccess || status == errSecItemNotFound,
               @"E_STORAGE_KEYCHAIN_DELETE");
  FSTV3Require(FSTV3Keychain(account) == nil, @"E_STORAGE_KEYCHAIN_DELETE");
}
static NSString *FSTV3Base() {
  NSString *base = FMCCanonicalContainerBase(
      NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
          .firstObject);
  NSString *root = [base stringByAppendingPathComponent:@"foundation-storage-v3"];
  FMCCheckDirectory(root, YES);
  if (mkdir(root.fileSystemRepresentation, 0700) != 0)
    FSTV3Require(errno == EEXIST, @"E_STORAGE_DIRECTORY");
  FMCCheckDirectory(root, NO);
  struct stat st;
  FSTV3Require(lstat(root.fileSystemRepresentation, &st) == 0 && st.st_uid == geteuid() &&
                   !(st.st_mode & 0077),
               @"E_STORAGE_DIRECTORY");
  FSTV3Require([[NSURL fileURLWithPath:root] setResourceValue:@YES
                                                       forKey:NSURLIsExcludedFromBackupKey
                                                        error:nil],
               @"E_STORAGE_BACKUP");
  return root;
}
static NSString *FSTV3EnsurePath(NSString *base, NSString *relative) {
  FMCCheckDirectory(base, NO);
  NSString *current = base;
  for (NSString *part in [relative componentsSeparatedByString:@"/"]) {
    FSTV3Require(FSTV3Matches(part, @"^[A-Za-z0-9_][A-Za-z0-9._-]{0,255}$") &&
                     ![part isEqual:@"."] && ![part isEqual:@".."],
                 @"E_STORAGE_PATH");
    current = [current stringByAppendingPathComponent:part];
    if (mkdir(current.fileSystemRepresentation, 0700) != 0)
      FSTV3Require(errno == EEXIST, @"E_STORAGE_DIRECTORY");
    FMCCheckDirectory(current, NO);
    struct stat st;
    FSTV3Require(lstat(current.fileSystemRepresentation, &st) == 0 && st.st_uid == geteuid() &&
                     !(st.st_mode & 0077),
                 @"E_STORAGE_DIRECTORY");
  }
  return current;
}
static BOOL FSTV3Present(NSString *base) {
  NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:base error:nil];
  FSTV3Require(names != nil);
  for (NSString *name in names)
    if (![name isEqual:@"locks"])
      return YES;
  return FSTV3KeychainAccounts().count > 0;
}
static id FSTV3Locked(id (^work)(NSString *)) {
  static NSLock *local;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    local = [NSLock new];
  });
  FSTV3Require(!NSThread.isMainThread, @"E_STORAGE_IO_THREAD");
  FSTV3Require(NSThread.currentThread.threadDictionary[@"foundation.storage.v3.lock"] == nil,
               @"E_STORAGE_LOCK_REENTRY");
  FSTV3Require([local lockBeforeDate:[NSDate dateWithTimeIntervalSinceNow:30]], @"E_STORAGE_BUSY");
  int fd = -1;
  BOOL acquired = NO;
  @try {
    NSString *base = FSTV3Base(), *locks = FSTV3EnsurePath(base, @"locks"),
             *file = [locks stringByAppendingPathComponent:@"storage.lock"];
    fd = open(file.fileSystemRepresentation, O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC, 0600);
    struct stat actual, named;
    FSTV3Require(fd >= 0 && fstat(fd, &actual) == 0 &&
                     lstat(file.fileSystemRepresentation, &named) == 0 && S_ISREG(actual.st_mode) &&
                     actual.st_uid == geteuid() && actual.st_nlink == 1 &&
                     actual.st_dev == named.st_dev && actual.st_ino == named.st_ino,
                 @"E_STORAGE_LOCK_FILE");
    double deadline = NSProcessInfo.processInfo.systemUptime + 30;
    while (!(acquired = flock(fd, LOCK_EX | LOCK_NB) == 0)) {
      FSTV3Require((errno == EWOULDBLOCK || errno == EAGAIN) &&
                       NSProcessInfo.processInfo.systemUptime < deadline,
                   @"E_STORAGE_BUSY");
      usleep(10000);
    }
    NSThread.currentThread.threadDictionary[@"foundation.storage.v3.lock"] = base;
    return work(base);
  } @finally {
    [NSThread.currentThread.threadDictionary removeObjectForKey:@"foundation.storage.v3.lock"];
    if (fd >= 0) {
      if (acquired)
        flock(fd, LOCK_UN);
      close(fd);
    }
    [local unlock];
  }
}
class FSTV3Slot {
  NSString *base, *installation, *relative, *activeName, *directory, *active, *installHash,
      *slotHash, *keyAccount, *floorAccount;
  uint64_t (^revision)(NSData *);
  void (^validate)(NSData *);
  NSData *key() {
    NSData *key = FSTV3Keychain(keyAccount);
    FSTV3Require(key.length == 32, @"E_STORAGE_KEY_UNAVAILABLE");
    return key;
  }
  NSData *aad(NSString *purpose, NSData *inner = nil) {
    NSMutableData *data =
        [[[NSString stringWithFormat:@"foundation-storage-v3\n%@\n%@\n%@/%@\n%@\n",
                                     NSBundle.mainBundle.bundleIdentifier, installation, relative,
                                     activeName, purpose] dataUsingEncoding:NSUTF8StringEncoding]
            mutableCopy];
    if (inner)
      [data appendData:inner];
    return data;
  }
  NSData *crypt(NSData *data, BOOL seal, NSString *purpose, NSData *inner = nil) {
    FSTV3Require(data.length > 0 &&
                     data.length <= ([purpose isEqual:@"wal"] ? FMCJournalLimit : FSTV3Limit),
                 @"E_STORAGE_CIPHER_BUDGET");
    NSError *error = nil;
    NSData *result =
        seal ? [FSSessionCrypto seal:data key:key() aad:aad(purpose, inner) error:&error]
             : [FSSessionCrypto open:data key:key() aad:aad(purpose, inner) error:&error];
    FSTV3Require(result && !error, @"E_STORAGE_CIPHER");
    return result;
  }
  NSDictionary *floor() {
    NSData *raw = FSTV3Keychain(floorAccount);
    if (!raw)
      return nil;
    NSDictionary *value = FoundationResourceParseJsonV3(raw, 4096);
    FoundationResourceExactV3(value,
                              @[ @"formatVersion", @"version", @"digest", @"transactionId" ]);
    FSTV3Require(FoundationResourceUIntV3(value[@"formatVersion"], 0) == 1 &&
                     FoundationResourceUIntV3(value[@"version"], 0) > 0 &&
                     FMCHex(value[@"digest"]) &&
                     [value[@"transactionId"] isKindOfClass:NSString.class] &&
                     [[NSUUID alloc] initWithUUIDString:value[@"transactionId"]] != nil,
                 @"E_STORAGE_PROTECTED_FLOOR");
    return value;
  }
  FMCConfig config() {
    FSTV3Slot *self = this;
    FMCConfig c{};
    c.root = directory;
    c.appId = NSBundle.mainBundle.bundleIdentifier;
    c.installation = installation;
    c.domain = [relative isEqual:@"head"]     ? @"storage-domain-head-v3"
               : [relative isEqual:@"legacy"] ? @"storage-legacy-manifest-v3"
                                              : @"storage-scope-v3";
    c.floorNames = @[ [relative isEqual:@"head"]     ? @"storage-head-v3"
                      : [relative isEqual:@"legacy"] ? @"storage-legacy-manifest-v3"
                                                     : @"storage-scope-v3" ];
    c.cipherLimit = FSTV3Limit;
    c.readActive = ^NSData * {
      return FMCRead(self->active, FSTV3Limit);
    };
    c.publish = ^(NSData *candidate) {
      FMCAtomic(self->active, candidate, FSTV3Limit, nil);
    };
    c.readFloor = ^NSDictionary *(NSString *) {
      return self->floor();
    };
    c.writeFloor = ^(NSString *, NSDictionary *binding, NSString *tx, NSData *) {
      NSDictionary *before = self->floor();
      FSTV3Require([binding[@"version"] unsignedLongLongValue] ==
                       (before ? [before[@"version"] unsignedLongLongValue] : 0) + 1,
                   @"E_STORAGE_FLOOR_ORDER");
      FSTV3PutKeychain(self->floorAccount, FSTV3Bytes(@{
                         @"formatVersion" : @1,
                         @"version" : binding[@"version"],
                         @"digest" : binding[@"digest"],
                         @"transactionId" : tx
                       }),
                       before != nil);
    };
    c.validateStable = ^(NSData *candidate) {
      NSDictionary *floor = self->floor();
      if (!candidate) {
        FSTV3Require(floor == nil, @"E_STORAGE_ANCHOR_WITHOUT_DATA");
        return;
      }
      FSTV3Require(floor && [floor[@"digest"] isEqual:FMCHash(candidate)],
                   @"E_STORAGE_ANCHOR_MISMATCH");
      NSData *plain = self->crypt(candidate, NO, @"active");
      self->validate(plain);
      FSTV3Require([floor[@"version"] unsignedLongLongValue] == self->revision(plain),
                   @"E_STORAGE_ANCHOR_MISMATCH");
    };
    c.validateCandidate = ^(NSData *candidate, NSArray *rows) {
      NSData *plain = self->crypt(candidate, NO, @"active");
      self->validate(plain);
      FSTV3Require(rows.count == 1 && [rows[0][@"after"][@"digest"] isEqual:FMCHash(candidate)] &&
                       [rows[0][@"after"][@"version"] unsignedLongLongValue] ==
                           self->revision(plain),
                   @"E_STORAGE_CANDIDATE_FLOOR");
    };
    c.finalize = ^(NSData *) {
    };
    c.seal = ^NSData *(NSData *plain, NSData *inner) {
      return self->crypt(plain, YES, @"wal", inner);
    };
    c.open = ^NSData *(NSData *sealed, NSData *inner) {
      return self->crypt(sealed, NO, @"wal", inner);
    };
    return c;
  }

public:
  FSTV3Slot(NSString *existingBase, NSString *install, NSString *path, NSString *name,
            uint64_t (^getRevision)(NSData *), void (^validator)(NSData *))
      : base([existingBase copy]), installation([install copy]), relative([path copy]),
        activeName([name copy]), revision([getRevision copy]), validate([validator copy]) {
    FSTV3Require(FSTV3Id(install) && revision != nil && validate != nil);
    BOOL headSlot = [relative isEqual:@"head"] && [activeName isEqual:@"head.enc"];
    BOOL scopeSlot =
        [activeName isEqual:@"scope.enc"] &&
        FSTV3Matches(relative,
                     @"^scopes/[a-f0-9]{64}/[a-f0-9]{64}/[A-Za-z0-9][A-Za-z0-9._-]{0,255}$");
    BOOL legacySlot = [relative isEqual:@"legacy"] && [activeName isEqual:@"manifest.enc"];
    FSTV3Require(headSlot || scopeSlot || legacySlot, @"E_STORAGE_SLOT_PATH");
    directory = [base stringByAppendingPathComponent:relative];
    active = [directory stringByAppendingPathComponent:activeName];
    installHash = FMCHash(FSTV3Text(
        [NSString stringWithFormat:@"%@\n%@", NSBundle.mainBundle.bundleIdentifier, installation]));
    slotHash = FMCHash(FSTV3Text([relative stringByAppendingPathComponent:activeName]));
    keyAccount = [@"key." stringByAppendingString:installHash];
    floorAccount = [NSString stringWithFormat:@"floor.%@.%@", installHash, slotHash];
  }
  void ensureEnrollmentKey() {
    NSData *existing = FSTV3Keychain(keyAccount);
    if (existing) {
      key();
      return;
    }
    FSTV3Require([relative isEqual:@"head"] && !FMCRead(active, FSTV3Limit) &&
                     !FMCRead([directory stringByAppendingPathComponent:@"metadata-prepare.enc"],
                              FMCJournalLimit),
                 @"E_STORAGE_KEY_UNAVAILABLE");
    for (NSString *account in FSTV3KeychainAccounts())
      FSTV3Require(![account hasPrefix:[@"floor." stringByAppendingString:installHash]],
                   @"E_STORAGE_KEY_UNAVAILABLE");
    NSMutableData *material = [NSMutableData dataWithLength:32];
    FSTV3Require(SecRandomCopyBytes(kSecRandomDefault, material.length, material.mutableBytes) ==
                     errSecSuccess,
                 @"E_STORAGE_KEY_UNAVAILABLE");
    @try {
      FSTV3PutKeychain(keyAccount, material, NO);
    } @finally {
      [material resetBytesInRange:NSMakeRange(0, material.length)];
    }
    key();
  }
  NSData *readOnly() {
    struct stat st;
    if (lstat(directory.fileSystemRepresentation, &st) != 0) {
      FSTV3Require(errno == ENOENT && floor() == nil, @"E_STORAGE_ANCHOR_WITHOUT_DATA");
      return nil;
    }
    FMCCheckDirectory(directory, NO);
    FSTV3Require(!FMCRead([directory stringByAppendingPathComponent:@"metadata-prepare.enc"],
                          FMCJournalLimit),
                 @"E_STORAGE_RECOVERY_REQUIRED");
    NSData *candidate = FMCRead(active, FSTV3Limit);
    FMCConfig c = config();
    c.validateStable(candidate);
    return candidate ? crypt(candidate, NO, @"active") : nil;
  }
  void recover() {
    struct stat st;
    if (lstat(directory.fileSystemRepresentation, &st) != 0) {
      readOnly();
      return;
    }
    FMCCheckDirectory(directory, NO);
    FMCConfig c = config();
    FMCRecover(c);
    readOnly();
  }
  void write(NSData *plain) {
    validate(plain);
    FSTV3Require(plain.length <= FSTV3Limit - 28, @"E_STORAGE_CIPHER_BUDGET");
    FSTV3EnsurePath(base, relative);
    FMCConfig c = config();
    FMCRecover(c);
    NSData *before = c.readActive();
    uint64_t old = before ? revision(crypt(before, NO, @"active")) : 0;
    FSTV3Require(old < FSTV3Max && revision(plain) == old + 1, @"E_STORAGE_REVISION");
    NSData *candidate = crypt(plain, YES, @"active");
    FSTV3Require(candidate.length <= FSTV3Limit, @"E_STORAGE_CIPHER_BUDGET");
    FMCCommit(c, candidate, @[
      @{@"version" : @(revision(plain)),
        @"digest" : FMCHash(candidate)}
    ]);
    FSTV3Require([readOnly() isEqual:plain], @"E_STORAGE_DURABLE_READBACK");
  }
  void eraseClosed(FoundationResourceSessionScopeV3 *scope) {
    [scope assertActive];
    FSTV3Require(
        scope.kind == FoundationResourceAuthorizationCleanupV3 &&
            [scope.identity.installation isEqual:installation] &&
            [scope.identity.appId isEqual:NSBundle.mainBundle.bundleIdentifier] &&
            [relative hasPrefix:[NSString stringWithFormat:@"scopes/%@/",
                                                           FMCHash(FSTV3Bytes(
                                                               FoundationResourceIdentityJsonV3(
                                                                   scope.identity)))]],
        @"E_STORAGE_CLEANUP_AUTHORITY");
    if (FMCRead(active, FSTV3Limit) ||
        FMCRead([directory stringByAppendingPathComponent:@"metadata-prepare.enc"],
                FMCJournalLimit))
      recover();
    struct stat st;
    if (lstat(directory.fileSystemRepresentation, &st) == 0) {
      FMCCheckDirectory(directory, NO);
      NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:directory error:nil];
      for (NSString *name in names)
        FSTV3Require([name isEqual:activeName], @"E_STORAGE_UNKNOWN_FILES");
      FMCRemove(active);
    } else
      FSTV3Require(errno == ENOENT, @"E_STORAGE_DIRECTORY");
    FSTV3DeleteKeychain(floorAccount);
    if (lstat(directory.fileSystemRepresentation, &st) == 0) {
      FSTV3Require(rmdir(directory.fileSystemRepresentation) == 0, @"E_STORAGE_DELETE");
      FMCSync(directory.stringByDeletingLastPathComponent);
    }
    NSString *parent = directory.stringByDeletingLastPathComponent,
             *stop = [base stringByAppendingPathComponent:@"scopes"];
    while (![parent isEqual:stop] && [parent hasPrefix:[stop stringByAppendingString:@"/"]]) {
      FMCCheckDirectory(parent, NO);
      NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:parent error:nil];
      if (names.count)
        break;
      FSTV3Require(rmdir(parent.fileSystemRepresentation) == 0, @"E_STORAGE_DELETE");
      FMCSync(parent.stringByDeletingLastPathComponent);
      parent = parent.stringByDeletingLastPathComponent;
    }
  }
};
