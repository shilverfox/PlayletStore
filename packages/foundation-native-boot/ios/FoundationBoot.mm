#import "FoundationBoot.h"
#import "FoundationBootConfiguration.h"
#import <Security/Security.h>
#import <CommonCrypto/CommonHMAC.h>
#import <CommonCrypto/CommonDigest.h>
#import <math.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>

static const NSUInteger BootLimit = 65536;
static const NSUInteger BootThreshold = 3;
static NSMutableDictionary *BootMemory;
static NSRecursiveLock *BootMutex;
static BOOL BootRealmAttached;
static BOOL BootFailureJournalConfigured;
static BOOL BootFailureJournalEnabled;
static NSError *BootError(void) {
  return [NSError errorWithDomain:@"FoundationBoot"
                             code:1
                         userInfo:@{NSLocalizedDescriptionKey : @"Native boot ledger unavailable"}];
}
static void BootRequire(BOOL condition) {
  if (!condition)
    @throw [NSException exceptionWithName:@"FoundationBoot"
                                   reason:@"Invalid native boot state"
                                 userInfo:nil];
}
// Native host configuration only; the ledger/mutex/queue remain process singletons.
static FoundationNativeBootPreflight BootPreflight;
static BOOL BootPreflightUsed;
void FoundationConfigureReleaseFailureJournal(BOOL enabled) {
  [FoundationBootLedger configureReleaseFailureJournal:enabled];
}
void FoundationConfigureNativeBootPreflight(FoundationNativeBootPreflight preflight) {
  @synchronized(FoundationBootLedger.class) {
    BootRequire(preflight != nil);
    BootRequire(BootPreflight == preflight || (!BootPreflightUsed && BootPreflight == nil));
    BootPreflight = [preflight copy];
  }
}
static void BootPreflightCheck(void) {
  FoundationNativeBootPreflight preflight;
  @synchronized(FoundationBootLedger.class) {
    BootPreflightUsed = YES;
    preflight = BootPreflight;
  }
  BootRequire(preflight != nil);
  preflight();
}
static NSString *BootRoot(void) {
  NSString *root =
      [NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
              .firstObject stringByAppendingPathComponent:@"foundation-boot"];
  NSDictionary *attributes = [NSFileManager.defaultManager attributesOfItemAtPath:root error:nil];
  BootRequire(!attributes || [attributes[NSFileType] isEqual:NSFileTypeDirectory]);
  BootRequire([NSFileManager.defaultManager createDirectoryAtPath:root
                                      withIntermediateDirectories:YES
                                                       attributes:@{
                                                         NSFilePosixPermissions : @0700
                                                       }
                                                            error:nil]);
  [[NSURL fileURLWithPath:root] setResourceValue:@YES
                                          forKey:NSURLIsExcludedFromBackupKey
                                           error:nil];
  return root;
}
// Stable across OS container migration; inaccessible through FoundationFiles' controlled root.
static NSData *BootReadBounded(NSString *path, NSUInteger limit) {
  int fd = open(path.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW);
  BootRequire(fd >= 0);
  @try {
    struct stat info;
    BootRequire(fstat(fd, &info) == 0 && S_ISREG(info.st_mode) && info.st_size > 0 &&
                (uint64_t)info.st_size <= limit);
    NSMutableData *data = [NSMutableData dataWithLength:(NSUInteger)info.st_size];
    NSUInteger offset = 0;
    while (offset < data.length) {
      ssize_t count = read(fd, (uint8_t *)data.mutableBytes + offset, data.length - offset);
      if (count < 0 && errno == EINTR)
        continue;
      BootRequire(count > 0);
      offset += (NSUInteger)count;
    }
    uint8_t extra;
    BootRequire(read(fd, &extra, 1) == 0);
    return data;
  } @finally {
    close(fd);
  }
}
static NSData *BootExistingServiceKey(NSString *service) {
  NSDictionary *query = @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : service,
    (__bridge id)kSecAttrAccount : @"state",
    (__bridge id)kSecAttrSynchronizable : @NO,
    (__bridge id)kSecReturnData : @YES,
    (__bridge id)kSecMatchLimit : (__bridge id)kSecMatchLimitOne
  };
  CFTypeRef result = NULL;
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
  if (status == errSecItemNotFound) {
    if (result)
      CFRelease(result);
    return nil;
  }
  BootRequire(status == errSecSuccess);
  NSData *key = CFBridgingRelease(result);
  BootRequire([key isKindOfClass:NSData.class] && key.length == 32);
  return key;
}
static BOOL BootValidService(NSString *service, NSString *prefix) {
  if (![service isKindOfClass:NSString.class])
    return NO;
  if ([service isEqual:prefix])
    return YES; // Original pre-container prototype.
  NSString *start = [prefix stringByAppendingString:@"."];
  if (![service hasPrefix:start])
    return NO;
  NSString *suffix = [service substringFromIndex:start.length];
  return suffix.length == 64 &&
         [suffix rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch].location !=
             NSNotFound;
}
static void BootSaveInstallation(NSString *path, NSString *service) {
  NSData *bytes = [service dataUsingEncoding:NSUTF8StringEncoding];
  BootRequire(bytes.length > 0 && bytes.length <= 512);
  NSString *temp = [path stringByAppendingFormat:@".%@.part", NSUUID.UUID.UUIDString];
  int fd = open(temp.fileSystemRepresentation, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0600);
  BootRequire(fd >= 0);
  @try {
    NSUInteger offset = 0;
    while (offset < bytes.length) {
      ssize_t count = write(fd, (const uint8_t *)bytes.bytes + offset, bytes.length - offset);
      if (count < 0 && errno == EINTR)
        continue;
      BootRequire(count > 0);
      offset += (NSUInteger)count;
    }
    BootRequire(fsync(fd) == 0);
    close(fd);
    fd = -1;
    // The boot OS lock serializes creation; never overwrite a marker.
    BootRequire(link(temp.fileSystemRepresentation, path.fileSystemRepresentation) == 0);
    BootRequire(unlink(temp.fileSystemRepresentation) == 0);
    int directory = open(path.stringByDeletingLastPathComponent.fileSystemRepresentation,
                         O_RDONLY | O_DIRECTORY);
    BootRequire(directory >= 0);
    int synced = fsync(directory);
    close(directory);
    BootRequire(synced == 0);
    [[NSURL fileURLWithPath:path] setResourceValue:@YES
                                            forKey:NSURLIsExcludedFromBackupKey
                                             error:nil];
  } @finally {
    if (fd >= 0)
      close(fd);
    unlink(temp.fileSystemRepresentation);
  }
}
static NSString *BootService(void) {
  NSString *prefix = [@"foundation.native.boot.hmac.v1."
      stringByAppendingString:NSBundle.mainBundle.bundleIdentifier ?: @"app"];
  NSString *marker = [BootRoot().stringByDeletingLastPathComponent
      stringByAppendingPathComponent:@"foundation-boot-installation.id"];
  struct stat info;
  if (lstat(marker.fileSystemRepresentation, &info) == 0) {
    BootRequire(S_ISREG(info.st_mode));
    NSString *service = [[NSString alloc] initWithData:BootReadBounded(marker, 512)
                                              encoding:NSUTF8StringEncoding];
    BootRequire(BootValidService(service, prefix));
    return service;
  }
  BootRequire(errno == ENOENT);
  NSString *ledger = [BootRoot() stringByAppendingPathComponent:@"state.json"], *service = nil;
  if (lstat(ledger.fileSystemRepresentation, &info) == 0) {
    BootRequire(S_ISREG(info.st_mode));
    NSDictionary *envelope =
        [NSJSONSerialization JSONObjectWithData:BootReadBounded(ledger, BootLimit)
                                        options:0
                                          error:nil];
    BootRequire([envelope isKindOfClass:NSDictionary.class] && envelope.count == 2 &&
                [envelope[@"payload"] isKindOfClass:NSString.class] &&
                [envelope[@"tag"] isKindOfClass:NSString.class]);
    NSData *received = [[NSData alloc] initWithBase64EncodedString:envelope[@"tag"] options:0];
    BootRequire(received.length == 32 &&
                [[received base64EncodedStringWithOptions:0] isEqual:envelope[@"tag"]]);
    NSMutableData *domain = [NSMutableData new];
    uint8_t zero = 0;
    for (NSString *part in
         @[ @"foundation-native-boot-v1", NSBundle.mainBundle.bundleIdentifier ?: @"app" ]) {
      [domain appendData:[part dataUsingEncoding:NSUTF8StringEncoding]];
      [domain appendBytes:&zero length:1];
    }
    [domain appendData:[envelope[@"payload"] dataUsingEncoding:NSUTF8StringEncoding]];
    NSDictionary *query = @{
      (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrAccount : @"state",
      (__bridge id)kSecAttrSynchronizable : @NO,
      (__bridge id)kSecReturnAttributes : @YES,
      (__bridge id)kSecMatchLimit : @257
    };
    CFTypeRef result = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
    BootRequire(status == errSecSuccess);
    NSArray *candidates = CFBridgingRelease(result);
    BootRequire([candidates isKindOfClass:NSArray.class] && candidates.count <= 256);
    for (NSDictionary *candidate in candidates) {
      NSString *name = candidate[(__bridge id)kSecAttrService];
      if (!BootValidService(name, prefix))
        continue;
      NSData *key = BootExistingServiceKey(name);
      if (!key)
        continue;
      uint8_t tag[32], delta = 0;
      CCHmac(kCCHmacAlgSHA256, key.bytes, key.length, domain.bytes, domain.length, tag);
      const uint8_t *other = (const uint8_t *)received.bytes;
      for (NSUInteger i = 0; i < 32; i++)
        delta |= tag[i] ^ other[i];
      if (delta == 0) {
        BootRequire(service == nil);
        service = name;
      }
    }
    BootRequire(service != nil); // No valid key means unavailable, never fresh history.
  } else {
    BootRequire(errno == ENOENT);
    uint8_t bytes[32];
    BootRequire(SecRandomCopyBytes(kSecRandomDefault, sizeof(bytes), bytes) == errSecSuccess);
    NSMutableString *suffix = [NSMutableString new];
    for (NSUInteger i = 0; i < sizeof(bytes); i++)
      [suffix appendFormat:@"%02x", bytes[i]];
    service = [NSString stringWithFormat:@"%@.%@", prefix, suffix];
  }
  BootSaveInstallation(marker, service);
  return service;
}
static BOOL BootHasKey(void) {
  NSDictionary *query = @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : BootService(),
    (__bridge id)kSecAttrAccount : @"state",
    (__bridge id)kSecAttrSynchronizable : @NO,
    (__bridge id)kSecMatchLimit : (__bridge id)kSecMatchLimitOne
  };
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, NULL);
  BootRequire(status == errSecSuccess || status == errSecItemNotFound);
  return status == errSecSuccess;
}
static NSData *BootKey(BOOL create) {
  NSString *service = BootService();
  NSMutableDictionary *query = [@{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : service,
    (__bridge id)kSecAttrAccount : @"state",
    (__bridge id)kSecAttrSynchronizable : @NO,
    (__bridge id)kSecReturnData : @YES,
    (__bridge id)kSecMatchLimit : (__bridge id)kSecMatchLimitOne
  } mutableCopy];
  CFTypeRef result = NULL;
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
  if (status == errSecSuccess) {
    NSData *key = CFBridgingRelease(result);
    BootRequire([key isKindOfClass:NSData.class] && key.length == 32);
    return key;
  }
  if (result)
    CFRelease(result);
  BootRequire(status == errSecItemNotFound && create);
  uint8_t bytes[32];
  BootRequire(SecRandomCopyBytes(kSecRandomDefault, sizeof(bytes), bytes) == errSecSuccess);
  NSData *key = [NSData dataWithBytes:bytes length:sizeof(bytes)];
  memset(bytes, 0, sizeof(bytes));
  [query removeObjectForKey:(__bridge id)kSecReturnData];
  [query removeObjectForKey:(__bridge id)kSecMatchLimit];
  query[(__bridge id)kSecValueData] = key;
  query[(__bridge id)kSecAttrAccessible] =
      (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly;
  status = SecItemAdd((__bridge CFDictionaryRef)query, NULL);
  if (status == errSecDuplicateItem)
    return BootKey(NO);
  BootRequire(status == errSecSuccess);
  return key;
}
static NSData *BootTag(NSString *payload, BOOL create) {
  NSData *bytes = [payload dataUsingEncoding:NSUTF8StringEncoding];
  BootRequire(bytes && bytes.length <= BootLimit);
  NSMutableData *domain = [NSMutableData data];
  uint8_t zero = 0;
  for (NSString *part in
       @[ @"foundation-native-boot-v1", NSBundle.mainBundle.bundleIdentifier ?: @"app" ]) {
    [domain appendData:[part dataUsingEncoding:NSUTF8StringEncoding]];
    [domain appendBytes:&zero length:1];
  }
  [domain appendData:bytes];
  NSData *key = BootKey(create);
  uint8_t tag[CC_SHA256_DIGEST_LENGTH];
  CCHmac(kCCHmacAlgSHA256, key.bytes, key.length, domain.bytes, domain.length, tag);
  return [NSData dataWithBytes:tag length:sizeof(tag)];
}
static NSString *BootBinary(void) {
  NSDictionary *attributes =
      [NSFileManager.defaultManager attributesOfItemAtPath:NSBundle.mainBundle.executablePath
                                                     error:nil];
  return [NSString
      stringWithFormat:@"%@:%@:%@:%@",
                       [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleVersion"] ?: @"0",
                       [NSBundle.mainBundle
                           objectForInfoDictionaryKey:@"CFBundleShortVersionString"]
                           ?: @"0",
                       attributes[NSFileModificationDate] ?: @"missing",
                       attributes[NSFileSize] ?: @0];
}
static NSMutableDictionary *BootFresh(void) {
  return [@{
    @"schemaVersion" : @1,
    @"revision" : @0,
    @"binaryId" : BootBinary(),
    @"bootId" : @"unstarted",
    @"hostPending" : @NO,
    @"hostFailures" : @0,
    @"healthCommit" : NSNull.null,
    @"policyCancellation" : NSNull.null,
    @"releasePending" : NSNull.null,
    @"releaseFailures" : [NSMutableDictionary new],
    @"startedAt" : @0
  } mutableCopy];
}
static BOOL BootReleaseId(id value) {
  return [value isKindOfClass:NSString.class] && [value length] == 66 &&
         [value rangeOfString:@"^r-[a-f0-9]{64}$" options:NSRegularExpressionSearch].location !=
             NSNotFound;
}
static BOOL BootInteger(id value, unsigned long long max) {
  return [value isKindOfClass:NSNumber.class] &&
         CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID() &&
         [value doubleValue] >= 0 && [value doubleValue] <= (double)max &&
         floor([value doubleValue]) == [value doubleValue];
}
static void BootValidate(NSMutableDictionary *state) {
  if (!state[@"healthCommit"])
    state[@"healthCommit"] = NSNull.null;
  if (!state[@"policyCancellation"])
    state[@"policyCancellation"] = NSNull.null;
  NSMutableSet *keys = [NSMutableSet setWithArray:@[
    @"healthCommit", @"policyCancellation", @"schemaVersion", @"revision", @"binaryId", @"bootId",
    @"hostPending", @"hostFailures", @"releasePending", @"releaseFailures", @"startedAt"
  ]];
  if (state[@"failureCommit"])
    [keys addObject:@"failureCommit"];
  BootRequire([state isKindOfClass:NSDictionary.class] &&
              [[NSSet setWithArray:state.allKeys] isEqual:keys] &&
              [state[@"schemaVersion"] isEqual:@1] &&
              BootInteger(state[@"revision"], 9007199254740991ULL) &&
              BootInteger(state[@"hostFailures"], 100));
  BootRequire([state[@"bootId"] isKindOfClass:NSString.class] && [state[@"bootId"] length] > 0 &&
              [state[@"bootId"] length] <= 128 &&
              [state[@"binaryId"] isKindOfClass:NSString.class]);
  BootRequire(CFGetTypeID((__bridge CFTypeRef)state[@"hostPending"]) == CFBooleanGetTypeID() &&
              [state[@"releaseFailures"] isKindOfClass:NSDictionary.class] &&
              [state[@"releaseFailures"] count] <= 16);
  if (state[@"policyCancellation"] != NSNull.null) {
    NSDictionary *j = state[@"policyCancellation"];
    BootRequire([j isKindOfClass:NSDictionary.class] &&
                [[NSSet setWithArray:j.allKeys]
                    isEqual:[NSSet setWithArray:@[
                      @"scopeKey", @"releaseId", @"id", @"generation", @"bootId", @"status"
                    ]]]);
    BootRequire([j[@"scopeKey"] isKindOfClass:NSString.class] &&
                [j[@"scopeKey"] rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch]
                        .location != NSNotFound &&
                BootReleaseId(j[@"releaseId"]) &&
                BootInteger(j[@"generation"], 9007199254740991ULL) &&
                [j[@"generation"] longLongValue] > 0);
    for (NSString *k in @[ @"id", @"bootId" ])
      BootRequire([j[k] isKindOfClass:NSString.class] &&
                  [j[k] rangeOfString:@"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"
                              options:NSRegularExpressionSearch]
                          .location != NSNotFound);
    BootRequire([@[ @"pending", @"acknowledged" ] containsObject:j[@"status"]]);
    if ([j[@"status"] isEqual:@"pending"])
      BootRequire(state[@"releasePending"] == NSNull.null);
  }
  if (state[@"healthCommit"] != NSNull.null) {
    NSDictionary *j = state[@"healthCommit"];
    BootRequire([j isKindOfClass:NSDictionary.class] &&
                [[NSSet setWithArray:j.allKeys]
                    isEqual:[NSSet setWithArray:@[
                      @"kind", @"scopeKey", @"releaseId", @"id", @"generation", @"bootId", @"status"
                    ]]]);
    BootRequire([j[@"kind"] isEqual:@"healthy"] && [j[@"scopeKey"] isKindOfClass:NSString.class] &&
                [j[@"scopeKey"] rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch]
                        .location != NSNotFound &&
                BootReleaseId(j[@"releaseId"]) &&
                BootInteger(j[@"generation"], 9007199254740991ULL) &&
                [j[@"generation"] longLongValue] > 0);
    for (NSString *k in @[ @"id", @"bootId" ])
      BootRequire([j[k] isKindOfClass:NSString.class] &&
                  [j[k] rangeOfString:@"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"
                              options:NSRegularExpressionSearch]
                          .location != NSNotFound);
    BootRequire([@[ @"pending", @"acknowledged" ] containsObject:j[@"status"]] &&
                state[@"releasePending"] == NSNull.null &&
                state[@"policyCancellation"] == NSNull.null);
  }
  if (state[@"failureCommit"] && state[@"failureCommit"] != NSNull.null) {
    NSDictionary *j = state[@"failureCommit"];
    BootRequire([j isKindOfClass:NSDictionary.class] &&
                [[NSSet setWithArray:j.allKeys]
                    isEqual:[NSSet setWithArray:@[
                      @"kind", @"scopeKey", @"releaseId", @"id", @"generation", @"bootId", @"status"
                    ]]]);
    BootRequire([j[@"kind"] isEqual:@"failed"] && [j[@"scopeKey"] isKindOfClass:NSString.class] &&
                [j[@"scopeKey"] length] == 64 &&
                [j[@"scopeKey"] rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch]
                        .location != NSNotFound &&
                BootReleaseId(j[@"releaseId"]));
    for (NSString *k in @[ @"id", @"bootId" ])
      BootRequire([j[k] isKindOfClass:NSString.class] &&
                  [j[k] rangeOfString:@"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"
                              options:NSRegularExpressionSearch]
                          .location != NSNotFound);
    BootRequire(BootInteger(j[@"generation"], 9007199254740991ULL) &&
                [j[@"generation"] longLongValue] > 0 &&
                [@[ @"pending", @"acknowledged" ] containsObject:j[@"status"]] &&
                state[@"releasePending"] == NSNull.null &&
                state[@"policyCancellation"] == NSNull.null &&
                state[@"healthCommit"] == NSNull.null);
  }
  for (NSString *release in state[@"releaseFailures"]) {
    NSDictionary *failure = state[@"releaseFailures"][release];
    BootRequire(BootReleaseId(release) && [failure isKindOfClass:NSDictionary.class] &&
                BootInteger(failure[@"count"], 100) &&
                BootInteger(failure[@"updatedAt"], 9007199254740991ULL));
  }
  if (state[@"releasePending"] != NSNull.null) {
    NSDictionary *pending = state[@"releasePending"];
    if (pending[@"scopeKey"])
      BootRequire([pending[@"scopeKey"] isKindOfClass:NSString.class] &&
                  [pending[@"scopeKey"] rangeOfString:@"^[a-f0-9]{64}$"
                                              options:NSRegularExpressionSearch]
                          .location != NSNotFound);
    BootRequire([pending isKindOfClass:NSDictionary.class] &&
                BootReleaseId(pending[@"releaseId"]) &&
                [pending[@"launchId"] isKindOfClass:NSString.class] &&
                [pending[@"launchId"] length] > 0 && [pending[@"launchId"] length] <= 128 &&
                BootInteger(pending[@"generation"], 9007199254740991ULL) &&
                [pending[@"generation"] longLongValue] > 0);
  }
}
static NSMutableDictionary *BootRead(void) {
  NSString *file = [BootRoot() stringByAppendingPathComponent:@"state.json"];
  NSDictionary *attributes = [NSFileManager.defaultManager attributesOfItemAtPath:file error:nil];
  if (!attributes) {
    BootRequire(!BootHasKey());
    return BootFresh();
  }
  BootRequire([attributes[NSFileType] isEqual:NSFileTypeRegular] &&
              [attributes[NSFileSize] unsignedLongLongValue] > 0 &&
              [attributes[NSFileSize] unsignedLongLongValue] <= BootLimit);
  NSDictionary *envelope =
      [NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:file]
                                      options:0
                                        error:nil];
  BootRequire([envelope isKindOfClass:NSDictionary.class] && envelope.count == 2 &&
              [envelope[@"payload"] isKindOfClass:NSString.class] &&
              [envelope[@"tag"] isKindOfClass:NSString.class]);
  NSString *payload = envelope[@"payload"], *encoded = envelope[@"tag"];
  NSData *received = [[NSData alloc] initWithBase64EncodedString:encoded options:0];
  BootRequire(received.length == 32 &&
              [[received base64EncodedStringWithOptions:0] isEqual:encoded]);
  NSData *expected = BootTag(payload, NO);
  uint8_t delta = 0;
  const uint8_t *a = (const uint8_t *)received.bytes, *b = (const uint8_t *)expected.bytes;
  for (NSUInteger i = 0; i < 32; i++)
    delta |= a[i] ^ b[i];
  BootRequire(delta == 0);
  NSMutableDictionary *state =
      [NSJSONSerialization JSONObjectWithData:[payload dataUsingEncoding:NSUTF8StringEncoding]
                                      options:NSJSONReadingMutableContainers
                                        error:nil];
  BootValidate(state);
  return state;
}
static NSMutableDictionary *BootWrite(NSMutableDictionary *state) {
  state[@"revision"] = @([state[@"revision"] unsignedLongLongValue] + 1);
  BootValidate(state);
  NSData *body = [NSJSONSerialization dataWithJSONObject:state
                                                 options:NSJSONWritingSortedKeys
                                                   error:nil];
  NSString *payload = [[NSString alloc] initWithData:body encoding:NSUTF8StringEncoding];
  BootRequire(payload != nil);
  NSData *bytes = [NSJSONSerialization dataWithJSONObject:@{
    @"payload" : payload,
    @"tag" : [BootTag(payload, YES) base64EncodedStringWithOptions:0]
  }
                                                  options:0
                                                    error:nil];
  BootRequire(bytes && bytes.length <= BootLimit);
  NSString *root = BootRoot(), *target = [root stringByAppendingPathComponent:@"state.json"],
           *temp = [root
               stringByAppendingPathComponent:[NSString stringWithFormat:@"state-%@.part",
                                                                         NSUUID.UUID.UUIDString]];
  NSDictionary *old = [NSFileManager.defaultManager attributesOfItemAtPath:target error:nil];
  BootRequire(!old || [old[NSFileType] isEqual:NSFileTypeRegular]);
  int fd = open(temp.fileSystemRepresentation, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0600);
  BootRequire(fd >= 0);
  BOOL success = NO;
  @try {
    const uint8_t *buffer = (const uint8_t *)bytes.bytes;
    NSUInteger offset = 0;
    while (offset < bytes.length) {
      ssize_t count = write(fd, buffer + offset, bytes.length - offset);
      if (count < 0 && errno == EINTR)
        continue;
      BootRequire(count > 0);
      offset += (NSUInteger)count;
    }
    BootRequire(fsync(fd) == 0);
    close(fd);
    fd = -1;
    BootRequire(rename(temp.fileSystemRepresentation, target.fileSystemRepresentation) == 0);
    int directory = open(root.fileSystemRepresentation, O_RDONLY | O_DIRECTORY);
    BootRequire(directory >= 0);
    int synced = fsync(directory);
    close(directory);
    BootRequire(synced == 0);
    success = YES;
    BootMemory = [state mutableCopy];
    return state;
  } @finally {
    if (fd >= 0)
      close(fd);
    if (!success)
      unlink(temp.fileSystemRepresentation);
  }
}
static id BootLocked(id (^work)(void)) {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    BootMutex = [NSRecursiveLock new];
  });
  [BootMutex lock];
  int fd = -1;
  @try {
    NSString *lock = [BootRoot() stringByAppendingPathComponent:@"state.lock"];
    fd = open(lock.fileSystemRepresentation, O_CREAT | O_RDWR | O_NOFOLLOW | O_NONBLOCK, 0600);
    struct stat info;
    BootRequire(fd >= 0 && fstat(fd, &info) == 0 && S_ISREG(info.st_mode));
    double deadline = NSProcessInfo.processInfo.systemUptime + 3;
    while (flock(fd, LOCK_EX | LOCK_NB) != 0) {
      BootRequire((errno == EWOULDBLOCK || errno == EAGAIN || errno == EINTR) &&
                  NSProcessInfo.processInfo.systemUptime < deadline);
      usleep(10000);
    }
    BootPreflightCheck();
    return work();
  } @finally {
    if (fd >= 0) {
      flock(fd, LOCK_UN);
      close(fd);
    }
    [BootMutex unlock];
  }
}
static unsigned long long BootNow(void) {
  return (unsigned long long)(NSDate.date.timeIntervalSince1970 * 1000);
}
static void BootFailRelease(NSMutableDictionary *state, NSDictionary *pending) {
  if (BootFailureJournalEnabled && pending[@"scopeKey"]) {
    BootRequire((!state[@"failureCommit"] || state[@"failureCommit"] == NSNull.null) &&
                state[@"healthCommit"] == NSNull.null &&
                state[@"policyCancellation"] == NSNull.null);
    state[@"failureCommit"] = [@{
      @"kind" : @"failed",
      @"scopeKey" : pending[@"scopeKey"],
      @"releaseId" : pending[@"releaseId"],
      @"id" : pending[@"launchId"],
      @"generation" : pending[@"generation"],
      @"bootId" : state[@"bootId"],
      @"status" : @"pending"
    } mutableCopy];
  }
  NSMutableDictionary *failures = state[@"releaseFailures"];
  NSString *release = pending[@"releaseId"];
  if (!failures[release] && failures.count >= 16) {
    NSString *oldest =
        [failures.allKeys sortedArrayUsingComparator:^NSComparisonResult(NSString *a, NSString *b) {
          return [failures[a][@"updatedAt"] compare:failures[b][@"updatedAt"]];
        }].firstObject;
    [failures removeObjectForKey:oldest];
  }
  failures[release] = [@{
    @"count" : @(MIN(100, [failures[release][@"count"] unsignedIntegerValue] + 1)),
    @"updatedAt" : @(BootNow())
  } mutableCopy];
  state[@"releasePending"] = NSNull.null;
}
static NSDictionary *BootSnapshot(NSDictionary *state) {
  NSMutableArray *blocked = [NSMutableArray new];
  for (NSString *release in state[@"releaseFailures"])
    if ([state[@"releaseFailures"][release][@"count"] unsignedIntegerValue] >= BootThreshold)
      [blocked addObject:release];
  return @{
    @"schemaVersion" : @1,
    @"revision" : state[@"revision"],
    @"bootId" : state[@"bootId"],
    @"hostFailures" : state[@"hostFailures"],
    @"hostPending" : state[@"hostPending"],
    @"recoveryRequired" : @([state[@"hostFailures"] unsignedIntegerValue] >= BootThreshold),
    @"blockedReleaseIds" : blocked,
    @"reason" : [state[@"hostFailures"] unsignedIntegerValue] >= BootThreshold
        ? @"incomplete-startup"
        : @"normal"
  };
}
static NSMutableDictionary *BootCurrent(NSString *bootId) {
  NSMutableDictionary *state = BootRead();
  BootRequire(BootMemory && [BootMemory[@"bootId"] isEqual:bootId] &&
              [state[@"bootId"] isEqual:bootId]);
  return state;
}

// Presentation only. The input cannot authorize retry or mutate the ledger.
// Never include exception text, paths, key status or previous account material.
static NSDictionary *BootRecoveryPresentation(NSDictionary *snapshot, BOOL retryAvailable) {
  id reason = [snapshot isKindOfClass:NSDictionary.class] ? snapshot[@"reason"] : nil;
  NSString *message;
  if ([reason isKindOfClass:NSString.class] && [reason isEqual:@"incomplete-startup"])
    message =
        @"Native startup paused after consecutive incomplete attempts. Existing data is retained. Module startup is paused.";
  else if ([reason isKindOfClass:NSString.class] && [reason isEqual:@"storage-unavailable"])
    message =
        @"Native startup state could not be verified. Existing data is retained. Module startup is paused.";
  else
    message =
        @"Native startup is unavailable. Existing data is retained. Module startup is paused.";
  return @{
    @"title" : @"Foundation Recovery",
    @"message" : message,
    @"retryExplanation" : retryAvailable
        ? @"You can retry startup using the verified native state."
        : @"Retry is unavailable because the native startup state cannot be verified.",
    @"retryAvailable" : @(retryAvailable)
  };
}

@implementation FoundationBootLedger
+ (void)configureReleaseFailureJournal:(BOOL)enabled {
  @synchronized(self) {
    BootRequire(!BootFailureJournalConfigured || BootFailureJournalEnabled == enabled);
    BootFailureJournalEnabled = enabled;
    BootFailureJournalConfigured = YES;
  }
}
+ (id)withSessionGate:(NSString *)bootId work:(id (^)(void))work {
  return BootLocked(^id {
    BootCurrent(bootId);
    return work();
  });
}
+ (id)withReleaseLaunchGate:(NSString *)bootId
                   scopeKey:(NSString *)scopeKey
                  releaseId:(NSString *)releaseId
                   launchId:(NSString *)launchId
                 generation:(NSNumber *)generation
                       work:(id (^)(void))work {
  return BootLocked(^id {
    NSMutableDictionary *state = BootCurrent(bootId);
    BootRequire([state[@"hostFailures"] unsignedIntegerValue] < BootThreshold &&
                [scopeKey isKindOfClass:NSString.class] && scopeKey.length == 64 &&
                BootInteger(generation, 9007199254740991ULL) && generation.longLongValue > 0);
    NSDictionary *p = state[@"releasePending"];
    if ([p isKindOfClass:NSDictionary.class]) {
      BootRequire([p[@"scopeKey"] isEqual:scopeKey] && [p[@"releaseId"] isEqual:releaseId] &&
                  [p[@"launchId"] isEqual:launchId] && [p[@"generation"] isEqual:generation] &&
                  NSProcessInfo.processInfo.systemUptime <= [p[@"deadlineUptime"] doubleValue]);
    } else {
      // Current native healthy fact authorizes later lazy chunks, not history.
      NSDictionary *h = state[@"healthCommit"];
      BootRequire(state[@"policyCancellation"] == NSNull.null &&
                  (!state[@"failureCommit"] || state[@"failureCommit"] == NSNull.null) &&
                  [h isKindOfClass:NSDictionary.class] && [h[@"kind"] isEqual:@"healthy"] &&
                  [h[@"bootId"] isEqual:bootId] && [h[@"scopeKey"] isEqual:scopeKey] &&
                  [h[@"releaseId"] isEqual:releaseId] && [h[@"id"] isEqual:launchId] &&
                  [h[@"generation"] isEqual:generation] &&
                  [@[ @"pending", @"acknowledged" ] containsObject:h[@"status"]]);
    }
    return work();
  });
}
+ (NSDictionary *)beginHostBoot {
  BootRealmAttached = NO;
  @try {
    return BootLocked(^id {
      NSMutableDictionary *state = BootRead();
      if (![state[@"binaryId"] isEqual:BootBinary()]) {
        state[@"binaryId"] = BootBinary();
        state[@"hostFailures"] = @0;
        state[@"hostPending"] = @NO;
      }
      if ([state[@"hostPending"] boolValue])
        state[@"hostFailures"] = @(MIN(100, [state[@"hostFailures"] unsignedIntegerValue] + 1));
      if (state[@"releasePending"] != NSNull.null)
        BootFailRelease(state, state[@"releasePending"]);
      state[@"bootId"] = NSUUID.UUID.UUIDString;
      state[@"startedAt"] = @(BootNow());
      state[@"hostPending"] = @([state[@"hostFailures"] unsignedIntegerValue] < BootThreshold);
      return BootSnapshot(BootWrite(state));
    });
  } @catch (NSException *exception) {
    BootMemory = nil;
    return @{
      @"schemaVersion" : @1,
      @"revision" : @0,
      @"bootId" : @"unavailable",
      @"hostFailures" : @3,
      @"hostPending" : @NO,
      @"recoveryRequired" : @YES,
      @"blockedReleaseIds" : @[],
      @"reason" : @"storage-unavailable"
    };
  }
}
+ (NSDictionary *)snapshot {
  return BootLocked(^id {
    return BootSnapshot(BootRead());
  });
}
+ (NSDictionary *)prepareReload {
  @try {
    return BootLocked(^id {
      NSMutableDictionary *state = BootRead();
      BootRequire(BootMemory && [BootMemory[@"bootId"] isEqual:state[@"bootId"]]);
      if ([state[@"hostPending"] boolValue])
        state[@"hostFailures"] = @(MIN(100, [state[@"hostFailures"] unsignedIntegerValue] + 1));
      if (state[@"releasePending"] != NSNull.null)
        BootFailRelease(state, state[@"releasePending"]);
      state[@"bootId"] = NSUUID.UUID.UUIDString;
      state[@"startedAt"] = @(BootNow());
      state[@"hostPending"] = @([state[@"hostFailures"] unsignedIntegerValue] < BootThreshold);
      BootRealmAttached = NO;
      return BootSnapshot(BootWrite(state));
    });
  } @catch (NSException *exception) {
    BootMemory = nil;
    return @{
      @"schemaVersion" : @1,
      @"revision" : @0,
      @"bootId" : @"unavailable",
      @"hostFailures" : @3,
      @"hostPending" : @NO,
      @"recoveryRequired" : @YES,
      @"blockedReleaseIds" : @[],
      @"reason" : @"storage-unavailable"
    };
  }
}
+ (NSDictionary *)retryHostBoot:(NSString *)bootId error:(NSError **)error {
  @try {
    return BootLocked(^id {
      NSMutableDictionary *state = BootCurrent(bootId);
      BootRealmAttached = NO;
      state[@"hostFailures"] = @0;
      state[@"hostPending"] = @YES;
      state[@"bootId"] = NSUUID.UUID.UUIDString;
      state[@"startedAt"] = @(BootNow());
      return BootSnapshot(BootWrite(state));
    });
  } @catch (NSException *exception) {
    if (error)
      *error = BootError();
    return nil;
  }
}
+ (UIViewController *)recoveryControllerWithRetry:(void (^)(void))retry {
  return [self recoveryControllerWithSnapshot:@{} retry:retry];
}
+ (UIViewController *)recoveryControllerWithSnapshot:(NSDictionary *)snapshot
                                               retry:(void (^)(void))retry {
  NSDictionary *presentation = BootRecoveryPresentation(snapshot, BootMemory != nil);
  UIViewController *controller = [UIViewController new];
  controller.view.backgroundColor = UIColor.systemBackgroundColor;
  UIStackView *stack = [UIStackView new];
  stack.axis = UILayoutConstraintAxisVertical;
  stack.spacing = 20;
  stack.translatesAutoresizingMaskIntoConstraints = NO;
  UILabel *title = [UILabel new];
  title.text = presentation[@"title"];
  title.accessibilityIdentifier = @"foundation-recovery-title";
  title.font = [UIFont preferredFontForTextStyle:UIFontTextStyleTitle1];
  title.adjustsFontForContentSizeCategory = YES;
  UILabel *message = [UILabel new];
  message.text = presentation[@"message"];
  message.accessibilityIdentifier = @"foundation-recovery-message";
  message.numberOfLines = 0;
  message.font = [UIFont preferredFontForTextStyle:UIFontTextStyleBody];
  message.adjustsFontForContentSizeCategory = YES;
  UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
  [button setTitle:@"Retry startup" forState:UIControlStateNormal];
  button.enabled = [presentation[@"retryAvailable"] boolValue];
  button.accessibilityIdentifier = @"foundation-recovery-retry";
  [button addAction:[UIAction actionWithHandler:^(__kindof UIAction *action) {
            retry();
          }]
      forControlEvents:UIControlEventTouchUpInside];
  UILabel *explanation = [UILabel new];
  explanation.text = presentation[@"retryExplanation"];
  explanation.accessibilityIdentifier = @"foundation-recovery-retry-explanation";
  explanation.numberOfLines = 0;
  explanation.font = [UIFont preferredFontForTextStyle:UIFontTextStyleBody];
  explanation.adjustsFontForContentSizeCategory = YES;
  for (UIView *view in @[ title, message, explanation, button ])
    [stack addArrangedSubview:view];
  [controller.view addSubview:stack];
  [NSLayoutConstraint activateConstraints:@[
    [stack.leadingAnchor constraintEqualToAnchor:controller.view.safeAreaLayoutGuide.leadingAnchor
                                        constant:24],
    [stack.trailingAnchor constraintEqualToAnchor:controller.view.safeAreaLayoutGuide.trailingAnchor
                                         constant:-24],
    [stack.topAnchor constraintEqualToAnchor:controller.view.safeAreaLayoutGuide.topAnchor
                                    constant:32]
  ]];
  return controller;
}
@end
@implementation FoundationBoot {
  BOOL _attached;
  NSString *_attachedBootId;
}
RCT_EXPORT_MODULE(FoundationBoot)
+ (BOOL)requiresMainQueueSetup {
  return NO;
}
- (void)result:(RCTPromiseResolveBlock)resolve
        reject:(RCTPromiseRejectBlock)reject
          work:(id (^)(void))work {
  @try {
    resolve(work());
  } @catch (NSException *exception) {
    reject(@"E_BOOT", @"Native boot ledger operation failed", BootError());
  }
}
RCT_EXPORT_METHOD(getState : (RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)
                      reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return BootLocked(^id {
              NSMutableDictionary *state = BootRead();
              BootRequire(BootMemory && [BootMemory[@"bootId"] isEqual:state[@"bootId"]]);
              if (!self->_attached) {
                if (BootRealmAttached) {
                  if ([state[@"hostPending"] boolValue])
                    state[@"hostFailures"] =
                        @(MIN(100, [state[@"hostFailures"] unsignedIntegerValue] + 1));
                  if (state[@"releasePending"] != NSNull.null)
                    BootFailRelease(state, state[@"releasePending"]);
                  state[@"bootId"] = NSUUID.UUID.UUIDString;
                  state[@"startedAt"] = @(BootNow());
                  state[@"hostPending"] =
                      @([state[@"hostFailures"] unsignedIntegerValue] < BootThreshold);
                  BootWrite(state);
                }
                BootRealmAttached = YES;
                self->_attached = YES;
                self->_attachedBootId = state[@"bootId"];
              } else
                BootRequire([self->_attachedBootId isEqual:state[@"bootId"]]);
              return BootSnapshot(state);
            });
          }];
}
RCT_EXPORT_METHOD(markHostReady : (NSString *)bootId resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return BootLocked(^id {
              NSMutableDictionary *state = BootCurrent(bootId);
              BootRequire([state[@"hostFailures"] unsignedIntegerValue] < BootThreshold);
              state[@"hostPending"] = @NO;
              state[@"hostFailures"] = @0;
              return BootSnapshot(BootWrite(state));
            });
          }];
}
RCT_EXPORT_METHOD(beginRelease : (NSString *)bootId releaseId : (NSString *)releaseId launchId : (
    NSString *)launchId generation : (NSNumber *)generation resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return BootLocked(^id {
              NSMutableDictionary *state = BootCurrent(bootId);
              BootRequire(BootReleaseId(releaseId) && [launchId isKindOfClass:NSString.class] &&
                          launchId.length > 0 && launchId.length <= 128 &&
                          BootInteger(generation, 9007199254740991ULL) &&
                          generation.longLongValue > 0 && state[@"releasePending"] == NSNull.null &&
                          state[@"policyCancellation"] == NSNull.null &&
                          state[@"healthCommit"] == NSNull.null &&
                          (!state[@"failureCommit"] || state[@"failureCommit"] == NSNull.null) &&
                          [state[@"hostFailures"] unsignedIntegerValue] < BootThreshold &&
                          [state[@"releaseFailures"][releaseId][@"count"] unsignedIntegerValue] <
                              BootThreshold);
              state[@"releasePending"] = [@{
                @"releaseId" : releaseId,
                @"launchId" : launchId,
                @"generation" : generation,
                @"deadlineUptime" : @(NSProcessInfo.processInfo.systemUptime + 15)
              } mutableCopy];
              return BootSnapshot(BootWrite(state));
            });
          }];
}
RCT_EXPORT_METHOD(beginReleaseScoped : (NSString *)bootId releaseId : (
    NSString *)releaseId launchId : (NSString *)launchId generation : (NSNumber *)
                      generation scopeKey : (NSString *)scopeKey resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return BootLocked(^id {
              NSMutableDictionary *state = BootCurrent(bootId);
              BootRequire([scopeKey isKindOfClass:NSString.class] &&
                          [scopeKey rangeOfString:@"^[a-f0-9]{64}$"
                                          options:NSRegularExpressionSearch]
                                  .location != NSNotFound &&
                          BootReleaseId(releaseId) && [launchId isKindOfClass:NSString.class] &&
                          [launchId rangeOfString:@"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"
                                          options:NSRegularExpressionSearch]
                                  .location != NSNotFound &&
                          BootInteger(generation, 9007199254740991ULL) &&
                          generation.longLongValue > 0 && state[@"releasePending"] == NSNull.null &&
                          [state[@"hostFailures"] unsignedIntegerValue] < BootThreshold &&
                          [state[@"releaseFailures"][releaseId][@"count"] unsignedIntegerValue] <
                              BootThreshold);
              if (state[@"policyCancellation"] != NSNull.null)
                BootRequire([state[@"policyCancellation"][@"status"] isEqual:@"acknowledged"] &&
                            [state[@"policyCancellation"][@"scopeKey"] isEqual:scopeKey]);
              if (state[@"healthCommit"] != NSNull.null)
                BootRequire([state[@"healthCommit"][@"status"] isEqual:@"acknowledged"] &&
                            [state[@"healthCommit"][@"scopeKey"] isEqual:scopeKey]);
              if (state[@"failureCommit"] && state[@"failureCommit"] != NSNull.null)
                BootRequire([state[@"failureCommit"][@"status"] isEqual:@"acknowledged"] &&
                            [state[@"failureCommit"][@"scopeKey"] isEqual:scopeKey]);
              state[@"healthCommit"] = NSNull.null;
              state[@"policyCancellation"] = NSNull.null;
              [state removeObjectForKey:@"failureCommit"];
              state[@"releasePending"] = [@{
                @"scopeKey" : scopeKey,
                @"releaseId" : releaseId,
                @"launchId" : launchId,
                @"generation" : generation,
                @"deadlineUptime" : @(NSProcessInfo.processInfo.systemUptime + 15)
              } mutableCopy];
              return BootSnapshot(BootWrite(state));
            });
          }];
}
RCT_EXPORT_METHOD(getPolicyCancellation : (NSString *)bootId scopeKey : (NSString *)
                      scopeKey resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return BootLocked(^id {
              NSMutableDictionary *state = BootCurrent(bootId);
              BootRequire([scopeKey isKindOfClass:NSString.class] &&
                          [scopeKey rangeOfString:@"^[a-f0-9]{64}$"
                                          options:NSRegularExpressionSearch]
                                  .location != NSNotFound);
              id j = state[@"policyCancellation"];
              if (j != NSNull.null)
                BootRequire([j[@"scopeKey"] isEqual:scopeKey]);
              return j;
            });
          }];
}
RCT_EXPORT_METHOD(ackPolicyCancellation : (NSString *)bootId scopeKey : (NSString *)
                      scopeKey releaseId : (NSString *)releaseId launchId : (NSString *)
                          launchId generation : (NSNumber *)generation originBootId : (NSString *)
                              originBootId resolver : (RCTPromiseResolveBlock)
                                  resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return BootLocked(^id {
              NSMutableDictionary *state = BootCurrent(bootId);
              NSMutableDictionary *j = state[@"policyCancellation"];
              BootRequire(
                  BootInteger(generation, 9007199254740991ULL) &&
                  [j isKindOfClass:NSDictionary.class] && [j[@"scopeKey"] isEqual:scopeKey] &&
                  [j[@"releaseId"] isEqual:releaseId] && [j[@"id"] isEqual:launchId] &&
                  [j[@"generation"] isEqual:generation] && [j[@"bootId"] isEqual:originBootId]);
              if ([j[@"status"] isEqual:@"pending"]) {
                j[@"status"] = @"acknowledged";
                BootWrite(state);
              }
              return BootSnapshot(state);
            });
          }];
}
RCT_EXPORT_METHOD(prepareReleaseHealth : (NSString *)bootId releaseId : (
    NSString *)releaseId launchId : (NSString *)launchId generation : (NSNumber *)
                      generation scopeKey : (NSString *)scopeKey resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self
      result:resolve
      reject:reject
        work:^id {
          return BootLocked(^id {
            NSMutableDictionary *state = BootCurrent(bootId);
            BootRequire([scopeKey isKindOfClass:NSString.class] &&
                        [scopeKey rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch]
                                .location != NSNotFound &&
                        BootInteger(generation, 9007199254740991ULL) &&
                        generation.longLongValue > 0 &&
                        state[@"policyCancellation"] == NSNull.null);
            if (state[@"healthCommit"] != NSNull.null) {
              NSDictionary *j = state[@"healthCommit"];
              BootRequire([j[@"bootId"] isEqual:bootId] && [j[@"scopeKey"] isEqual:scopeKey] &&
                          [j[@"releaseId"] isEqual:releaseId] && [j[@"id"] isEqual:launchId] &&
                          [j[@"generation"] isEqual:generation]);
              return BootSnapshot(state);
            }
            NSDictionary *pending = state[@"releasePending"];
            BootRequire([pending isKindOfClass:NSDictionary.class] &&
                        [pending[@"scopeKey"] isEqual:scopeKey] &&
                        [pending[@"releaseId"] isEqual:releaseId] &&
                        [pending[@"launchId"] isEqual:launchId] &&
                        [pending[@"generation"] isEqual:generation]);
            if (NSProcessInfo.processInfo.systemUptime > [pending[@"deadlineUptime"] doubleValue]) {
              BootFailRelease(state, pending);
              BootWrite(state);
              BootRequire(NO);
            }
            state[@"healthCommit"] = [@{
              @"kind" : @"healthy",
              @"scopeKey" : scopeKey,
              @"releaseId" : releaseId,
              @"id" : launchId,
              @"generation" : generation,
              @"bootId" : bootId,
              @"status" : @"pending"
            } mutableCopy];
            state[@"releasePending"] = NSNull.null;
            return BootSnapshot(BootWrite(state));
          });
        }];
}
RCT_EXPORT_METHOD(prepareReleaseFailure : (NSString *)bootId releaseId : (
    NSString *)releaseId launchId : (NSString *)launchId generation : (NSNumber *)
                      generation scopeKey : (NSString *)scopeKey resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return BootLocked(^id {
              BootRequire(
                  BootFailureJournalEnabled && [scopeKey isKindOfClass:NSString.class] &&
                  scopeKey.length == 64 &&
                  [scopeKey rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch]
                          .location != NSNotFound &&
                  BootInteger(generation, 9007199254740991ULL) && generation.longLongValue > 0);
              NSMutableDictionary *state = BootCurrent(bootId);
              NSDictionary *j = state[@"failureCommit"];
              if (j && j != NSNull.null) {
                BootRequire([j[@"scopeKey"] isEqual:scopeKey] &&
                            [j[@"releaseId"] isEqual:releaseId] && [j[@"id"] isEqual:launchId] &&
                            [j[@"generation"] isEqual:generation] && [j[@"bootId"] isEqual:bootId]);
                return BootSnapshot(state);
              }
              BootRequire(state[@"healthCommit"] == NSNull.null &&
                          state[@"policyCancellation"] == NSNull.null);
              NSDictionary *pending = state[@"releasePending"];
              BootRequire([pending isKindOfClass:NSDictionary.class] &&
                          [pending[@"scopeKey"] isEqual:scopeKey] &&
                          [pending[@"releaseId"] isEqual:releaseId] &&
                          [pending[@"launchId"] isEqual:launchId] &&
                          [pending[@"generation"] isEqual:generation]);
              BootFailRelease(state, pending);
              return BootSnapshot(BootWrite(state));
            });
          }];
}
RCT_EXPORT_METHOD(getReleaseFailure : (NSString *)bootId scopeKey : (NSString *)
                      scopeKey resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return BootLocked(^id {
              BootRequire(BootFailureJournalEnabled && [scopeKey isKindOfClass:NSString.class] &&
                          scopeKey.length == 64 &&
                          [scopeKey rangeOfString:@"^[a-f0-9]{64}$"
                                          options:NSRegularExpressionSearch]
                                  .location != NSNotFound);
              NSMutableDictionary *state = BootCurrent(bootId);
              id j = state[@"failureCommit"];
              if (j && j != NSNull.null)
                BootRequire([j[@"scopeKey"] isEqual:scopeKey]);
              return j ?: NSNull.null;
            });
          }];
}
RCT_EXPORT_METHOD(ackReleaseFailure : (NSString *)bootId scopeKey : (NSString *)
                      scopeKey releaseId : (NSString *)releaseId launchId : (NSString *)
                          launchId generation : (NSNumber *)generation originBootId : (NSString *)
                              originBootId resolver : (RCTPromiseResolveBlock)
                                  resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self
      result:resolve
      reject:reject
        work:^id {
          return BootLocked(^id {
            BootRequire(BootFailureJournalEnabled && BootInteger(generation, 9007199254740991ULL) &&
                        generation.longLongValue > 0);
            NSMutableDictionary *state = BootCurrent(bootId), *j = state[@"failureCommit"];
            BootRequire([j isKindOfClass:NSDictionary.class] && [j[@"scopeKey"] isEqual:scopeKey] &&
                        [j[@"releaseId"] isEqual:releaseId] && [j[@"id"] isEqual:launchId] &&
                        [j[@"generation"] isEqual:generation] &&
                        [j[@"bootId"] isEqual:originBootId]);
            if ([j[@"status"] isEqual:@"pending"]) {
              j[@"status"] = @"acknowledged";
              BootWrite(state);
            }
            return BootSnapshot(state);
          });
        }];
}
RCT_EXPORT_METHOD(getReleaseHealth : (NSString *)bootId scopeKey : (NSString *)scopeKey resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return BootLocked(^id {
              NSMutableDictionary *state = BootCurrent(bootId);
              BootRequire([scopeKey isKindOfClass:NSString.class] &&
                          [scopeKey rangeOfString:@"^[a-f0-9]{64}$"
                                          options:NSRegularExpressionSearch]
                                  .location != NSNotFound);
              id j = state[@"healthCommit"];
              if (j != NSNull.null)
                BootRequire([j[@"scopeKey"] isEqual:scopeKey]);
              return j;
            });
          }];
}
RCT_EXPORT_METHOD(ackReleaseHealth : (NSString *)bootId scopeKey : (NSString *)
                      scopeKey releaseId : (NSString *)releaseId launchId : (NSString *)
                          launchId generation : (NSNumber *)generation originBootId : (NSString *)
                              originBootId resolver : (RCTPromiseResolveBlock)
                                  resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return BootLocked(^id {
              NSMutableDictionary *state = BootCurrent(bootId);
              NSMutableDictionary *j = state[@"healthCommit"];
              BootRequire(
                  BootInteger(generation, 9007199254740991ULL) &&
                  [j isKindOfClass:NSDictionary.class] && [j[@"scopeKey"] isEqual:scopeKey] &&
                  [j[@"releaseId"] isEqual:releaseId] && [j[@"id"] isEqual:launchId] &&
                  [j[@"generation"] isEqual:generation] && [j[@"bootId"] isEqual:originBootId]);
              if ([j[@"status"] isEqual:@"pending"]) {
                j[@"status"] = @"acknowledged";
                [state[@"releaseFailures"] removeObjectForKey:releaseId];
                BootWrite(state);
              }
              return BootSnapshot(state);
            });
          }];
}
RCT_EXPORT_METHOD(cancelRelease : (NSString *)bootId releaseId : (NSString *)releaseId launchId : (
    NSString *)launchId generation : (NSNumber *)generation resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return BootLocked(^id {
              NSMutableDictionary *state = BootCurrent(bootId);
              if (state[@"policyCancellation"] != NSNull.null) {
                NSDictionary *j = state[@"policyCancellation"];
                BootRequire(BootInteger(generation, 9007199254740991ULL) &&
                            [j[@"bootId"] isEqual:bootId] && [j[@"releaseId"] isEqual:releaseId] &&
                            [j[@"id"] isEqual:launchId] && [j[@"generation"] isEqual:generation] &&
                            state[@"releasePending"] == NSNull.null);
                return BootSnapshot(state);
              }
              NSDictionary *pending = state[@"releasePending"];
              BootRequire(BootInteger(generation, 9007199254740991ULL) &&
                          generation.longLongValue > 0 &&
                          [pending isKindOfClass:NSDictionary.class] &&
                          [pending[@"releaseId"] isEqual:releaseId] &&
                          [pending[@"launchId"] isEqual:launchId] &&
                          [pending[@"generation"] isEqual:generation]);
              BootRequire([pending[@"scopeKey"] isKindOfClass:NSString.class] &&
                          state[@"policyCancellation"] == NSNull.null);
              state[@"policyCancellation"] = [@{
                @"scopeKey" : pending[@"scopeKey"],
                @"releaseId" : releaseId,
                @"id" : launchId,
                @"generation" : generation,
                @"bootId" : bootId,
                @"status" : @"pending"
              } mutableCopy];
              state[@"releasePending"] = NSNull.null;
              return BootSnapshot(BootWrite(state));
            });
          }];
}
RCT_EXPORT_METHOD(markRelease : (NSString *)bootId releaseId : (NSString *)
                      releaseId launchId : (NSString *)launchId generation : (NSNumber *)
                          generation healthy : (BOOL)healthy resolver : (RCTPromiseResolveBlock)
                              resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self result:resolve
        reject:reject
          work:^id {
            return BootLocked(^id {
              NSMutableDictionary *state = BootCurrent(bootId);
              NSDictionary *pending = state[@"releasePending"];
              BootRequire([pending isKindOfClass:NSDictionary.class] &&
                          [pending[@"releaseId"] isEqual:releaseId] &&
                          [pending[@"launchId"] isEqual:launchId] &&
                          [pending[@"generation"] isEqual:generation]);
              if (healthy && NSProcessInfo.processInfo.systemUptime >
                                 [pending[@"deadlineUptime"] doubleValue]) {
                BootFailRelease(state, pending);
                BootWrite(state);
                BootRequire(NO);
              }
              if (healthy) {
                [state[@"releaseFailures"] removeObjectForKey:releaseId];
                state[@"releasePending"] = NSNull.null;
              } else
                BootFailRelease(state, pending);
              return BootSnapshot(BootWrite(state));
            });
          }];
}
@end
