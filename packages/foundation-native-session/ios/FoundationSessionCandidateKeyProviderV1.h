#pragma once
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <CommonCrypto/CommonDigest.h>
#import "FoundationSessionCandidateCommitmentV3.h"
#import "FoundationSessionStorageLeaseV3.h"
#import "FoundationSessionCandidateKeyPossessionV1.h"
#include <sys/file.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <limits.h>

// Private OS provider only. No production import/React export or default signing
// configuration. Native callbacks are mandatory boundaries, NOT Session grants.
// Lock order: Boot -> Session -> this provider. Callbacks never acquire upstream
// locks or reenter this provider. SecItem handles/material never leave this TU.
static NSString *const FSCK1Error = @"FoundationSessionCandidateKeyProviderV1";
static const NSUInteger FSCK1LatchLimit = 4096;
static void FSCK1Fail(NSString *reason = @"E_KEY_ENROLLMENT_BLOCKED") {
  @throw [NSException exceptionWithName:FSCK1Error reason:reason userInfo:nil];
}
static void FSCK1Require(BOOL ok) {
  if (!ok)
    FSCK1Fail();
}
static BOOL FSCK1OSNonSynchronizingAttribute(id value) {
  if (!value)
    return YES;
  CFTypeRef raw = (__bridge CFTypeRef)value;
  if (CFGetTypeID(raw) == CFBooleanGetTypeID())
    return !CFBooleanGetValue((CFBooleanRef)raw);
  // Security may return an integer NSNumber for a non-synchronizable item.
  // This is an OS attribute adapter, not the protocol JSON Boolean validator.
  if (CFGetTypeID(raw) != CFNumberGetTypeID() || CFNumberIsFloatType((CFNumberRef)raw))
    return NO;
  int64_t integer = 1;
  return CFNumberGetValue((CFNumberRef)raw, kCFNumberSInt64Type, &integer) && integer == 0;
}
static void FSCK1Exact(id v, NSArray *keys) {
  FSCK1Require([v isKindOfClass:NSDictionary.class] &&
               [[NSSet setWithArray:[v allKeys]] isEqual:[NSSet setWithArray:keys]]);
}
static BOOL FSCK1Pattern(id s, NSString *pattern, NSUInteger max) {
  if (![s isKindOfClass:NSString.class] || ![s length] || [s length] > max)
    return NO;
  NSRange r = [s rangeOfString:pattern options:NSRegularExpressionSearch];
  return r.location == 0 && r.length == [s length];
}
static BOOL FSCK1Id(id s) {
  return FSCK1Pattern(s, @"[A-Za-z0-9][A-Za-z0-9:._-]{0,255}", 256);
}
static BOOL FSCK1Hex(id s) {
  return FSCK1Pattern(s, @"[a-f0-9]{64}", 64);
}
static BOOL FSCK1UUID(id s) {
  return FSCK1Pattern(s, @"[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}", 36);
}
static unsigned long long FSCK1UInt(id v) {
  FSCK1Require([v isKindOfClass:NSNumber.class] &&
               CFGetTypeID((__bridge CFTypeRef)v) != CFBooleanGetTypeID());
  double d = [v doubleValue];
  FSCK1Require(isfinite(d) && d >= 0 && d <= 9007199254740991.0 && floor(d) == d);
  unsigned long long n = [v unsignedLongLongValue];
  FSCK1Require(n <= 9007199254740991ULL);
  if ([v isKindOfClass:NSDecimalNumber.class]) {
    NSDecimal a = [v decimalValue], b = [NSDecimalNumber decimalNumberWithMantissa:n
                                                                          exponent:0
                                                                        isNegative:NO]
                                            .decimalValue;
    FSCK1Require(NSDecimalCompare(&a, &b) == NSOrderedSame);
  } else
    FSCK1Require([v compare:@(n)] == NSOrderedSame);
  return n;
}
static NSString *FSCK1Hash(NSData *data) {
  FSCK1Require([data isKindOfClass:NSData.class] && data.length <= UINT32_MAX);
  uint8_t out[32];
  CC_SHA256(data.bytes, (CC_LONG)data.length, out);
  NSMutableString *s = [NSMutableString new];
  for (NSUInteger i = 0; i < 32; i++)
    [s appendFormat:@"%02x", out[i]];
  return [s copy];
}
static void FSCK1Text(NSMutableData *out, NSString *s) {
  FSCK1Require(FSCK1Id(s));
  NSData *b = [s dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
  FSCK1Require(b && b.length == s.length);
  uint32_t n = (uint32_t)b.length;
  uint8_t prefix[4] = {(uint8_t)(n >> 24), (uint8_t)(n >> 16), (uint8_t)(n >> 8), (uint8_t)n};
  [out appendBytes:prefix length:4];
  [out appendData:b];
}
static NSString *FSCK1AppHash(NSString *app) {
  NSMutableData *d = [NSMutableData new];
  FSCK1Text(d, app);
  return FSCK1Hash(d);
}
static NSString *FSCK1ScopeHash(NSString *app, NSString *installation) {
  NSMutableData *d = [NSMutableData new];
  FSCK1Text(d, app);
  FSCK1Text(d, installation);
  return FSCK1Hash(d);
}
static void FSCK1LatchShape(id value, NSString *app) {
  FSCK1Exact(value, @[
    @"formatVersion", @"purpose", @"appId", @"installation", @"enrollmentTransactionId",
    @"planCipherHash", @"bound", @"final"
  ]);
  FSCK1Require(FSCK1UInt(value[@"formatVersion"]) == 1 &&
               [value[@"purpose"] isEqual:@"session-candidate-key-latch-v1"] &&
               FSCK1Id(value[@"appId"]) && [value[@"appId"] isEqual:app] &&
               FSCK1Id(value[@"installation"]) && FSCK1UUID(value[@"enrollmentTransactionId"]) &&
               FSCK1Hex(value[@"planCipherHash"]));
  id bound = value[@"bound"], final = value[@"final"];
  if (bound != NSNull.null) {
    FSCK1Exact(bound, @[ @"bindingCipherHash" ]);
    FSCK1Require(FSCK1Hex(bound[@"bindingCipherHash"]));
  }
  if (final != NSNull.null) {
    FSCK1Require(bound != NSNull.null);
    FSCK1Exact(final, @[
      @"bindingCipherHash", @"sessionTransactionId", @"sessionCandidateCipherHash",
      @"targetCommitFloor"
    ]);
    FSCK1Require(FSCK1Hex(final[@"bindingCipherHash"]) &&
                 [final[@"bindingCipherHash"] isEqual:bound[@"bindingCipherHash"]] &&
                 FSCK1UUID(final[@"sessionTransactionId"]) &&
                 FSCK1Hex(final[@"sessionCandidateCipherHash"]));
    NSDictionary *floor = final[@"targetCommitFloor"];
    FSCK1Exact(floor, @[ @"formatVersion", @"version", @"digest", @"transactionId" ]);
    FSCK1Require(FSCK1UInt(floor[@"formatVersion"]) == 1 && FSCK1UInt(floor[@"version"]) > 0 &&
                 [floor[@"digest"] isEqual:final[@"sessionCandidateCipherHash"]] &&
                 [floor[@"transactionId"] isEqual:final[@"sessionTransactionId"]]);
  }
}
static NSData *FSCK1EncodeLatch(NSDictionary *v, NSString *app) {
  // Validate the ORIGINAL NSNumber before JSON can round NSDecimalNumber.
  FSCK1LatchShape(v, app);
  NSError *error = nil;
  NSData *raw = [NSJSONSerialization
      dataWithJSONObject:v
                 options:NSJSONWritingSortedKeys | NSJSONWritingWithoutEscapingSlashes
                   error:&error];
  FSCK1Require(raw && !error && raw.length > 0 && raw.length <= FSCK1LatchLimit);
  return [raw copy];
}
static NSDictionary *FSCK1DecodeLatch(NSData *raw, NSString *app) {
  FSCK1Require([raw isKindOfClass:NSData.class] && raw.length > 0 && raw.length <= FSCK1LatchLimit);
  const uint8_t *bytes = (const uint8_t *)raw.bytes;
  FSCK1Require(!(raw.length >= 3 && bytes[0] == 0xef && bytes[1] == 0xbb && bytes[2] == 0xbf));
  NSString *s = [[NSString alloc] initWithData:raw encoding:NSUTF8StringEncoding];
  FSCK1Require(s && [[s dataUsingEncoding:NSUTF8StringEncoding] isEqual:raw]);
  NSError *error = nil;
  id v = [NSJSONSerialization JSONObjectWithData:raw options:0 error:&error];
  FSCK1Require(v && !error && [FSCK1EncodeLatch(v, app) isEqual:raw]);
  return v;
}
static NSDictionary *FSCK1CopyTarget(NSDictionary *input, BOOL credential) {
  // Crypto canonical validation happens before any object serialization can
  // round native decimal values. Copy strings/dictionaries before callbacks.
  if (credential)
    FSCV3Canonical(input);
  else
    FCKP1Canonical(input);
  NSData *raw = [NSJSONSerialization
      dataWithJSONObject:input
                 options:NSJSONWritingSortedKeys | NSJSONWritingWithoutEscapingSlashes
                   error:nil];
  FSCK1Require(raw && raw.length <= 65536);
  NSDictionary *v = [NSJSONSerialization JSONObjectWithData:raw options:0 error:nil];
  if (credential)
    FSCV3Canonical(v);
  else
    FCKP1Canonical(v);
  return v;
}
static NSData *FSCK1CopyTag(NSData *input) {
  FSCK1Require([input isKindOfClass:NSData.class] && input.length == 32);
  return [input copy];
}

struct FSCK1BuildContext {
  NSString *appId = nil;
  NSString *accessGroup = nil;
  NSString *appIdentifierPrefix = nil;
  // Fixed trusted CI policy canonical hash, known BEFORE compilation. Never
  // embed/reinsert the final artifactEvidenceHash, which would be circular.
  // Only a trusted compiled configuration can enable this; the release gate
  // MUST check final signed entitlements and historical group invariance before
  // distribution. These fields do NOT attest entitlements at runtime.
  NSString *signingPolicyHash = nil;
  BOOL configurationEnabled = NO;
  // May be nil for app-fixed pre-Boot discovery after SessionRoot was lost.
  NSString *installation = nil;
};
typedef void (^FSCK1NativeCheck)(NSDictionary *latch);
// Mandatory native P/R/source/C adapter results, not a caller boolean. Only an
// authenticated absence may produce NoBindingRecord. Existing R is load-only.
typedef NSDictionary * (^FSCK1FirstBindingCheck)(NSDictionary *latch);
typedef NSDictionary * (^FSCK1FirstPossessionCheck)(NSDictionary *latch,
                                                    NSDictionary *possessionTarget);
static NSDictionary *FSCK1FirstEvidence(NSDictionary *input) {
  FSCK1Require([input isKindOfClass:NSDictionary.class]);
  if ([input[@"kind"] isEqual:@"NoBindingRecord"]) {
    FSCK1Exact(input, @[ @"kind" ]);
    return @{@"kind" : @"NoBindingRecord"};
  }
  FSCK1Exact(input, @[ @"kind", @"bindingCipherHash", @"possessionTarget", @"tag" ]);
  FSCK1Require([input[@"kind"] isEqual:@"ExistingBindingRecord"] &&
               FSCK1Hex(input[@"bindingCipherHash"]));
  return @{
    @"kind" : @"ExistingBindingRecord",
    @"bindingCipherHash" : [input[@"bindingCipherHash"] copy],
    @"possessionTarget" : FSCK1CopyTarget(input[@"possessionTarget"], NO),
    @"tag" : FSCK1CopyTag(input[@"tag"])
  };
}
// Adapters authenticate exact P/R bytes and compare THIS target/tag against R;
// a boolean latch-only check cannot bind arbitrary caller material to R.
typedef void (^FSCK1BindingCheck)(NSDictionary *latch, NSDictionary *possessionTarget, NSData *tag);
typedef void (^FSCK1CredentialCheck)(NSDictionary *latch, NSDictionary *credentialTarget);

class FSCK1Provider {
  FSCK1BuildContext c;
  NSString *keyService, *latchService;
  void context() {
    if (!c.configurationEnabled || !FSCK1Hex(c.signingPolicyHash) || !FSCK1Id(c.accessGroup) ||
        !FSCK1Id(c.appIdentifierPrefix))
      FSCK1Fail(@"E_KEY_ENROLLMENT_UNSUPPORTED");
    FSCK1Require(FSCK1Id(c.appId) && [c.appId isEqual:NSBundle.mainBundle.bundleIdentifier]);
    if (c.installation)
      FSCK1Require(FSCK1Id(c.installation));
  }
  void scoped(NSDictionary *v) {
    FSCK1Require(c.installation && [v[@"installation"] isEqual:c.installation]);
  }
  NSMutableDictionary *query(NSString *service, NSString *account) {
    NSMutableDictionary *q = [@{
      (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService : service,
      (__bridge id)kSecAttrAccessGroup : c.accessGroup,
      (__bridge id)kSecAttrSynchronizable : @NO
    } mutableCopy];
    if (account)
      q[(__bridge id)kSecAttrAccount] = account;
    return q;
  }
  void attributes(id v, NSString *service, NSString *account) {
    FSCK1Require([v isKindOfClass:NSDictionary.class] &&
                 [v[(__bridge id)kSecAttrService] isEqual:service] &&
                 [v[(__bridge id)kSecAttrAccessGroup] isEqual:c.accessGroup] &&
                 (!account || [v[(__bridge id)kSecAttrAccount] isEqual:account]) &&
                 [v[(__bridge id)kSecAttrAccessible]
                     isEqual:(__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly]);
    id sync = v[(__bridge id)kSecAttrSynchronizable];
    FSCK1Require(FSCK1OSNonSynchronizingAttribute(sync));
  }
  NSDictionary *item(NSString *service, NSString *account) {
    NSMutableDictionary *q = query(service, account);
    q[(__bridge id)kSecReturnAttributes] = @YES;
    q[(__bridge id)kSecReturnData] = @YES;
    q[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
    CFTypeRef result = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)q, &result);
    id v = CFBridgingRelease(result);
    if (status == errSecItemNotFound) {
      FSCK1Require(v == nil);
      return nil;
    }
    FSCK1Require(status == errSecSuccess);
    attributes(v, service, account);
    FSCK1Require([v[(__bridge id)kSecValueData] isKindOfClass:NSData.class]);
    return v;
  }
  NSDictionary *latch() {
    NSDictionary *v = item(latchService, @"state");
    return v ? FSCK1DecodeLatch(v[(__bridge id)kSecValueData], c.appId) : nil;
  }
  NSArray *keyScopes() {
    NSMutableDictionary *q = query(keyService, nil);
    q[(__bridge id)kSecReturnAttributes] = @YES;
    q[(__bridge id)kSecMatchLimit] = @2;
    CFTypeRef result = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)q, &result);
    id rows = CFBridgingRelease(result);
    if (status == errSecItemNotFound) {
      FSCK1Require(rows == nil);
      return @[];
    }
    FSCK1Require(status == errSecSuccess && [rows isKindOfClass:NSArray.class] &&
                 [rows count] == 1);
    NSDictionary *row = rows[0];
    attributes(row, keyService, nil);
    FSCK1Require(FSCK1Hex(row[(__bridge id)kSecAttrAccount]));
    return rows;
  }
  NSDictionary *discovery() {
    NSDictionary *v = latch();
    NSArray *keys = keyScopes();
    if (v && keys.count)
      FSCK1Require([keys[0][(__bridge id)kSecAttrAccount]
          isEqual:FSCK1ScopeHash(c.appId, v[@"installation"])]);
    return @{
      @"latch" : v ?: (id)NSNull.null,
      @"keyScope" : keys.count ? keys[0][(__bridge id)kSecAttrAccount] : (id)NSNull.null
    };
  }
  NSData *loadKey() {
    FSCK1Require(c.installation != nil);
    NSDictionary *v = item(keyService, FSCK1ScopeHash(c.appId, c.installation));
    NSData *key = v[(__bridge id)kSecValueData];
    FSCK1Require(key.length == 32);
    return [key copy];
  }
  void sameBase(NSDictionary *a, NSDictionary *b) {
    for (NSString *field in @[
           @"formatVersion", @"purpose", @"appId", @"installation", @"enrollmentTransactionId",
           @"planCipherHash"
         ])
      FSCK1Require([a[field] isEqual:b[field]]);
  }
  void targetScope(NSDictionary *target, NSDictionary *v) {
    // Canonical validates the entire exact target and original numeric values.
    FCKP1Canonical(target);
    scoped(v);
    FSCK1Require([target[@"appId"] isEqual:c.appId] &&
                 [target[@"installation"] isEqual:c.installation] &&
                 [target[@"enrollmentTransactionId"] isEqual:v[@"enrollmentTransactionId"]] &&
                 [target[@"planCipherHash"] isEqual:v[@"planCipherHash"]]);
    if (v[@"final"] != NSNull.null)
      FSCK1Require([target[@"sessionTransactionId"] isEqual:v[@"final"][@"sessionTransactionId"]] &&
                   [target[@"sessionCandidateCipherHash"]
                       isEqual:v[@"final"][@"sessionCandidateCipherHash"]]);
  }
  void writeLatch(NSDictionary *prior, NSDictionary *next) {
    NSData *raw = FSCK1EncodeLatch(next, c.appId);
    NSMutableDictionary *q = query(latchService, @"state");
    OSStatus status;
    NSDictionary *values = @{
      (__bridge id)kSecValueData : raw,
      (__bridge id)kSecAttrAccessible : (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    };
    if (prior)
      status = SecItemUpdate((__bridge CFDictionaryRef)q, (__bridge CFDictionaryRef)values);
    else {
      [q addEntriesFromDictionary:values];
      status = SecItemAdd((__bridge CFDictionaryRef)q, NULL);
    }
    // A duplicate Add is not a replacement. Unknown write results ALWAYS fail;
    // next invocation must reread actual state, never manufacture an ACK.
    FSCK1Require(status == errSecSuccess || (!prior && status == errSecDuplicateItem));
    FSCK1Require([latch() isEqual:next]);
  }
  static NSString *lockDirectory() {
    NSString *base =
        NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
            .firstObject;
    FSCK1Require([base isKindOfClass:NSString.class]);
    FSCK1Require([NSFileManager.defaultManager createDirectoryAtPath:base
                                         withIntermediateDirectories:YES
                                                          attributes:nil
                                                               error:nil]);
    char resolved[PATH_MAX];
    FSCK1Require(realpath(base.fileSystemRepresentation, resolved) != NULL);
    // Only canonicalize the trusted OS base. Never resolve appended managed
    // paths, which would hide attacker-controlled symlinks.
    NSString *root =
        [[@(resolved) stringByAppendingPathComponent:@"foundation-candidate-keys-v1"] copy];
    struct stat s;
    if (lstat(root.fileSystemRepresentation, &s) != 0) {
      FSCK1Require(errno == ENOENT);
      int made = mkdir(root.fileSystemRepresentation, 0700);
      FSCK1Require(made == 0 || errno == EEXIST);
    }
    FSCK1Require(lstat(root.fileSystemRepresentation, &s) == 0 && S_ISDIR(s.st_mode) &&
                 s.st_uid == geteuid() && !(s.st_mode & 0077));
    return root;
  }
  id locked(id (^work)(void)) {
    context();
    static NSRecursiveLock *mutex;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      mutex = [NSRecursiveLock new];
    });
    [mutex lock];
    int fd = -1;
    @try {
      NSString *file = [lockDirectory() stringByAppendingPathComponent:@"provider.lock"];
      fd = open(file.fileSystemRepresentation, O_CREAT | O_RDWR | O_NOFOLLOW | O_NONBLOCK, 0600);
      struct stat s;
      FSCK1Require(fd >= 0 && fstat(fd, &s) == 0 && S_ISREG(s.st_mode) && s.st_nlink == 1 &&
                   s.st_uid == geteuid() && !(s.st_mode & 0077));
      double deadline = NSProcessInfo.processInfo.systemUptime + 3;
      while (flock(fd, LOCK_EX | LOCK_NB) != 0) {
        FSCK1Require((errno == EWOULDBLOCK || errno == EAGAIN || errno == EINTR) &&
                     NSProcessInfo.processInfo.systemUptime < deadline);
        usleep(10000);
      }
      return work();
    } @catch (NSException *e) {
      // Never propagate a native adapter's material-bearing diagnostic.
      if ([e.name isEqual:FSCK1Error] &&
          [@[ @"E_KEY_ENROLLMENT_BLOCKED", @"E_KEY_ENROLLMENT_UNSUPPORTED" ]
              containsObject:e.reason])
        @throw;
      FSCK1Fail();
      return nil;
    } @finally {
      if (fd >= 0) {
        flock(fd, LOCK_UN);
        close(fd);
      }
      [mutex unlock];
    }
  }
  NSDictionary *freshExact(NSDictionary *expected) {
    NSDictionary *d = discovery(), *v = d[@"latch"];
    FSCK1Require(v != (id)NSNull.null && [v isEqual:expected]);
    scoped(v);
    return v;
  }

public:
  explicit FSCK1Provider(FSCK1BuildContext input) : c(input) {
    // Defensive immutable copies; configuration never comes from React.
    c.appId = [input.appId copy];
    c.accessGroup = [input.accessGroup copy];
    c.installation = [input.installation copy];
    c.signingPolicyHash = [input.signingPolicyHash copy];
    c.appIdentifierPrefix = [input.appIdentifierPrefix copy];
    context();
    keyService =
        [@"foundation.session.candidate.hmac.v1." stringByAppendingString:FSCK1AppHash(c.appId)];
    latchService = [@"foundation.session.candidate.enrollment.v1."
        stringByAppendingString:FSCK1AppHash(c.appId)];
  }
  NSDictionary *discoverApp() {
    return locked(^id {
      return discovery();
    });
  }
  NSDictionary *recordIntent(NSDictionary *input, FSCK1NativeCheck verifyInitialPlan) {
    FSCK1Require(verifyInitialPlan != nil);
    NSDictionary *next = FSCK1DecodeLatch(FSCK1EncodeLatch(input, c.appId), c.appId);
    scoped(next);
    FSCK1Require(next[@"bound"] == NSNull.null && next[@"final"] == NSNull.null);
    return locked(^id {
      NSDictionary *d = discovery();
      id prior = d[@"latch"];
      if (prior != NSNull.null) {
        FSCK1Require([prior isEqual:next]);
        verifyInitialPlan(next);
        return prior;
      }
      FSCK1Require(d[@"keyScope"] == NSNull.null);
      verifyInitialPlan(next);
      writeLatch(nil, next);
      return latch();
    });
  }
  void ensureFirstKey(NSDictionary *input, FSCK1FirstBindingCheck verifyFirstBindingWindow) {
    FSCK1Require(verifyFirstBindingWindow != nil);
    NSDictionary *expected = FSCK1DecodeLatch(FSCK1EncodeLatch(input, c.appId), c.appId);
    scoped(expected);
    FSCK1Require(expected[@"bound"] == NSNull.null && expected[@"final"] == NSNull.null);
    locked(^id {
      NSDictionary *v = freshExact(expected);
      NSDictionary *evidence = FSCK1FirstEvidence(verifyFirstBindingWindow(v));
      if ([evidence[@"kind"] isEqual:@"ExistingBindingRecord"]) {
        targetScope(evidence[@"possessionTarget"], v);
        // Even before protected BOUND exists, durable R pins the original key.
        // Never enter Random/Add or manufacture a new R/TAG in this branch.
        FSCK1Require(FCKP1Matches(evidence[@"possessionTarget"], loadKey(), evidence[@"tag"]));
        return NSNull.null;
      }
      NSDictionary *existing = item(keyService, FSCK1ScopeHash(c.appId, c.installation));
      if (existing) {
        FSCK1Require([existing[(__bridge id)kSecValueData] length] == 32);
        return NSNull.null;
      }
      uint8_t bytes[32];
      OSStatus randomStatus = SecRandomCopyBytes(kSecRandomDefault, sizeof(bytes), bytes);
      if (randomStatus != errSecSuccess) {
        memset(bytes, 0, sizeof(bytes));
        FSCK1Fail();
      }
      NSData *key = [NSData dataWithBytes:bytes length:sizeof(bytes)];
      memset(bytes, 0, sizeof(bytes));
      NSMutableDictionary *q = query(keyService, FSCK1ScopeHash(c.appId, c.installation));
      q[(__bridge id)kSecValueData] = key;
      q[(__bridge id)kSecAttrAccessible] =
          (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly;
      OSStatus status = SecItemAdd((__bridge CFDictionaryRef)q, NULL);
      FSCK1Require(status == errSecSuccess || status == errSecDuplicateItem);
      NSData *actual = loadKey();
      if (status == errSecSuccess)
        FSCK1Require(FCKP1Equal32(actual, key));
      // A duplicate is usable ONLY in the still-INTENT first-binding window;
      // it is not evidence that an earlier candidate key was preserved.
      FSCK1Require([latch() isEqual:v]);
      return NSNull.null;
    });
  }
  NSData *firstPossession(NSDictionary *targetInput, NSDictionary *input,
                          FSCK1FirstPossessionCheck verifyFirstBindingWindow) {
    NSDictionary *target = FSCK1CopyTarget(targetInput, NO);
    FSCK1Require(verifyFirstBindingWindow != nil);
    NSDictionary *expected = FSCK1DecodeLatch(FSCK1EncodeLatch(input, c.appId), c.appId);
    FSCK1Require(expected[@"bound"] == NSNull.null && expected[@"final"] == NSNull.null);
    targetScope(target, expected);
    return locked(^id {
      NSDictionary *v = freshExact(expected);
      NSDictionary *evidence = FSCK1FirstEvidence(verifyFirstBindingWindow(v, target));
      if ([evidence[@"kind"] isEqual:@"ExistingBindingRecord"]) {
        targetScope(evidence[@"possessionTarget"], v);
        FSCK1Require([target isEqual:evidence[@"possessionTarget"]] &&
                     FCKP1Matches(target, loadKey(), evidence[@"tag"]));
        return [evidence[@"tag"] copy];
      }
      return FCKP1Possession(target, loadKey());
    });
  }
  BOOL verifyBoundPossession(NSDictionary *targetInput, NSData *tagInput, NSDictionary *input,
                             FSCK1BindingCheck verifyBinding) {
    NSDictionary *target = FSCK1CopyTarget(targetInput, NO);
    NSData *tag = FSCK1CopyTag(tagInput);
    FSCK1Require(verifyBinding != nil);
    NSDictionary *expected = FSCK1DecodeLatch(FSCK1EncodeLatch(input, c.appId), c.appId);
    FSCK1Require(expected[@"bound"] != NSNull.null);
    targetScope(target, expected);
    return [locked(^id {
      NSDictionary *v = freshExact(expected);
      verifyBinding(v, target, tag);
      FSCK1Require(FCKP1Matches(target, loadKey(), tag));
      return @YES;
    }) boolValue];
  }
  NSDictionary *recordBound(NSDictionary *input, NSDictionary *targetInput, NSData *tagInput,
                            FSCK1BindingCheck verifyDurableBinding) {
    NSDictionary *target = FSCK1CopyTarget(targetInput, NO);
    NSData *tag = FSCK1CopyTag(tagInput);
    FSCK1Require(verifyDurableBinding != nil);
    NSDictionary *next = FSCK1DecodeLatch(FSCK1EncodeLatch(input, c.appId), c.appId);
    scoped(next);
    FSCK1Require(next[@"bound"] != NSNull.null && next[@"final"] == NSNull.null);
    targetScope(target, next);
    return locked(^id {
      NSDictionary *v = discovery()[@"latch"];
      FSCK1Require(v != (id)NSNull.null);
      scoped(v);
      sameBase(v, next);
      FSCK1Require(v[@"final"] == NSNull.null && (v[@"bound"] == NSNull.null || [v isEqual:next]));
      verifyDurableBinding(next, target, tag);
      FSCK1Require(FCKP1Matches(target, loadKey(), tag));
      if (![v isEqual:next])
        writeLatch(v, next);
      return latch();
    });
  }
  NSDictionary *recordFinal(NSDictionary *input, NSDictionary *targetInput, NSData *tagInput,
                            FSCK1BindingCheck verifyStableInitialTarget) {
    NSDictionary *target = FSCK1CopyTarget(targetInput, NO);
    NSData *tag = FSCK1CopyTag(tagInput);
    FSCK1Require(verifyStableInitialTarget != nil);
    NSDictionary *next = FSCK1DecodeLatch(FSCK1EncodeLatch(input, c.appId), c.appId);
    scoped(next);
    FSCK1Require(next[@"final"] != NSNull.null);
    targetScope(target, next);
    return locked(^id {
      NSDictionary *v = discovery()[@"latch"];
      FSCK1Require(v != (id)NSNull.null);
      scoped(v);
      sameBase(v, next);
      FSCK1Require(v[@"bound"] != NSNull.null && [v[@"bound"] isEqual:next[@"bound"]] &&
                   (v[@"final"] == NSNull.null || [v isEqual:next]));
      verifyStableInitialTarget(next, target, tag);
      FSCK1Require(FCKP1Matches(target, loadKey(), tag));
      if (![v isEqual:next])
        writeLatch(v, next);
      return latch();
    });
  }
  // New private publication transaction. Caller already holds Boot->Session;
  // these actions must not reacquire upstream locks or any public provider API.
  // Publication is explicit, never hidden inside a proof callback. An unknown
  // FINAL write throws before collection; existing FINAL never republishes.
  NSDictionary *withBoundCompositePublication(NSDictionary *input, NSDictionary *targetInput,
                                              NSData *tagInput,
                                              FSCK1BindingCheck verifyDurableBinding,
                                              void (^publishExactRetaining)(void),
                                              FSCK1BindingCheck verifyRetainedCompletion,
                                              FSCK1BindingCheck verifyFinalAndStableSuccessor,
                                              void (^collectExactAfterFinal)(NSDictionary *)) {
    FSCK1Require(verifyDurableBinding && publishExactRetaining && verifyRetainedCompletion &&
                 verifyFinalAndStableSuccessor && collectExactAfterFinal);
    NSDictionary *target = FSCK1CopyTarget(targetInput, NO);
    NSData *tag = FSCK1CopyTag(tagInput);
    NSDictionary *next = FSCK1DecodeLatch(FSCK1EncodeLatch(input, c.appId), c.appId);
    scoped(next);
    FSCK1Require(next[@"bound"] != NSNull.null && next[@"final"] != NSNull.null);
    targetScope(target, next);
    return locked(^id {
      NSDictionary *v = discovery()[@"latch"];
      FSCK1Require(v != (id)NSNull.null);
      scoped(v);
      sameBase(v, next);
      FSCK1Require(v[@"bound"] != NSNull.null && [v[@"bound"] isEqual:next[@"bound"]] &&
                   (v[@"final"] == NSNull.null || [v isEqual:next]));
      verifyDurableBinding(v, target, tag);
      FSCK1Require(FCKP1Matches(target, loadKey(), tag));
      if (v[@"final"] == NSNull.null) {
        publishExactRetaining();
        verifyRetainedCompletion(next, target, tag);
        freshExact(v);
        FSCK1Require(FCKP1Matches(target, loadKey(), tag));
        writeLatch(v, next);
        FSCK1Require([latch() isEqual:next]);
      }
      verifyFinalAndStableSuccessor(next, target, tag);
      freshExact(next);
      collectExactAfterFinal(next);
      freshExact(next);
      return latch();
    });
  }
  // Native-only normal successor scope. Exact OS FINAL and possession are
  // checked under the same provider lock before/after the explicit action.
  // Caller already holds Boot -> Session; callbacks must not acquire upstream
  // locks or reenter this provider. No BOUND enrollment publication is allowed.
  id withFinalSessionSuccessor(NSDictionary *input, NSDictionary *possessionInput, NSData *tagInput,
                               FSCK1BindingCheck verifyBefore, id (^performSuccessor)(void),
                               FSCK1BindingCheck verifyAfter) {
    FSCK1Require(verifyBefore && performSuccessor && verifyAfter);
    NSDictionary *expected = FSCK1DecodeLatch(FSCK1EncodeLatch(input, c.appId), c.appId);
    NSDictionary *target = FSCK1CopyTarget(possessionInput, NO);
    NSData *tag = FSCK1CopyTag(tagInput);
    scoped(expected);
    FSCK1Require(expected[@"final"] != NSNull.null);
    targetScope(target, expected);
    return locked(^id {
      NSDictionary *v = freshExact(expected);
      verifyBefore(v, target, tag);
      FSCK1Require(FCKP1Matches(target, loadKey(), tag));
      id result = performSuccessor();
      freshExact(expected);
      verifyAfter(expected, target, tag);
      freshExact(expected);
      FSCK1Require(FCKP1Matches(target, loadKey(), tag));
      return result;
    });
  }
  NSString *storageLeaseCommitment(NSDictionary *binding, NSDictionary *possessionInput,
                                   NSData *tagInput, NSDictionary *input,
                                   FSCK1BindingCheck verifyCurrent) {
    FSCK1Require(verifyCurrent != nil);
    NSDictionary *expected = FSCK1DecodeLatch(FSCK1EncodeLatch(input, c.appId), c.appId);
    NSDictionary *target = FSCK1CopyTarget(possessionInput, NO);
    NSData *tag = FSCK1CopyTag(tagInput);
    scoped(expected);
    FSCK1Require(expected[@"final"] != NSNull.null);
    targetScope(target, expected);
    FSSLV3Canonical(binding);
    FSCK1Require([binding[@"identity"][@"appId"] isEqual:c.appId] &&
                 [binding[@"identity"][@"installation"] isEqual:c.installation]);
    return locked(^id {
      NSDictionary *actual = freshExact(expected);
      verifyCurrent(actual, target, tag);
      NSData *key = loadKey();
      FSCK1Require(FCKP1Matches(target, key, tag));
      NSString *result = FSSLV3Derive(binding, key);
      freshExact(expected);
      verifyCurrent(expected, target, tag);
      FSCK1Require(FCKP1Matches(target, loadKey(), tag));
      return result;
    });
  }
  NSData *credentialCommitment(NSDictionary *targetInput, NSDictionary *possessionInput,
                               NSData *tagInput, NSDictionary *input,
                               FSCK1BindingCheck verifyBindingAndCurrentSuccessor,
                               FSCK1CredentialCheck verifyCurrentCredentialAuthority) {
    NSDictionary *target = FSCK1CopyTarget(targetInput, YES),
                 *possessionTarget = FSCK1CopyTarget(possessionInput, NO);
    NSData *tag = FSCK1CopyTag(tagInput);
    FSCK1Require(verifyBindingAndCurrentSuccessor != nil &&
                 verifyCurrentCredentialAuthority != nil);
    NSDictionary *expected = FSCK1DecodeLatch(FSCK1EncodeLatch(input, c.appId), c.appId);
    FSCK1Require(expected[@"final"] != NSNull.null);
    targetScope(possessionTarget, expected);
    FSCV3Canonical(target);
    FSCK1Require([target[@"identity"][@"appId"] isEqual:c.appId] &&
                 [target[@"identity"][@"installation"] isEqual:c.installation]);
    return locked(^id {
      NSDictionary *v = freshExact(expected);
      verifyBindingAndCurrentSuccessor(v, possessionTarget, tag);
      verifyCurrentCredentialAuthority(v, target);
      NSData *key = loadKey();
      FSCK1Require(FCKP1Matches(possessionTarget, key, tag));
      return FSCV3Commitment(target, key);
    });
  }
};
