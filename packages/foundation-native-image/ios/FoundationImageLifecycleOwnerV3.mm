#import "FoundationImageLifecycleOwnerV3.h"
#import "FoundationImageHostConfiguration.h"
#import <FoundationNativeStorage/FoundationResourceJsonV3.h>
#import <FoundationNativeStorage/FoundationRecoverableMetadataCommit.h>
#import <FoundationNativeStorage/FoundationSessionCrypto.h>
#import <CommonCrypto/CommonHMAC.h>
#import <Security/Security.h>
#import <ImageIO/ImageIO.h>
#include <sys/file.h>

static const NSUInteger FIV3Limit = 1048576, FIV3Encoded = 8 * 1024 * 1024;
static const int64_t FIV3Max = 9007199254740991LL;
static void FIV3Require(BOOL ok, NSString *code = @"E_IMAGE_V3_UNAVAILABLE") {
  if (!ok)
    @throw [NSException exceptionWithName:code reason:code userInfo:nil];
}
static NSString *FIV3Base() {
  return FMCCanonicalContainerBase(
      NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
          .firstObject);
}
static NSString *FIV3Root() {
  return [FIV3Base() stringByAppendingPathComponent:@"foundation-image-head-v3"];
}
static NSString *FIV3Installation() {
  NSData *secret = FoundationImageReadExistingInstallationSecret();
  FIV3Require(secret.length == 32);
  return FMCHash(secret);
}
static NSString *FIV3JSON(id value) {
  return [[NSString alloc] initWithData:FoundationResourceJsonBytesV3(value, FIV3Limit)
                               encoding:NSUTF8StringEncoding];
}
static id FIV3Copy(id value) {
  return FoundationResourceParseJsonV3(FoundationResourceJsonBytesV3(value, FIV3Limit), FIV3Limit);
}
static BOOL FIV3ID(id value) {
  return [value isKindOfClass:NSString.class] && [value length] <= 256 &&
         [value rangeOfString:@"^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$"
                      options:NSRegularExpressionSearch]
                 .location != NSNotFound;
}
static NSString *FIV3Key(FoundationResourceIdentityV3 *identity) {
  return FIV3JSON(FoundationResourceIdentityJsonV3(identity));
}
static NSString *FIV3LegacyNamespace(NSDictionary *identity) {
  NSArray *tuple = @[
    identity[@"installation"], identity[@"appId"], identity[@"environment"], identity[@"accountId"],
    identity[@"generation"]
  ];
  return [@"image-v2/" stringByAppendingString:FMCHash(FMCJSON(tuple, FIV3Limit))];
}
static BOOL FIV3Regex(NSString *value, NSString *pattern) {
  return [value isKindOfClass:NSString.class] &&
         [value rangeOfString:pattern options:NSRegularExpressionSearch].location != NSNotFound;
}
static NSString *FIV3Namespace(FoundationResourceIdentityV3 *identity) {
  return [NSString stringWithFormat:@"image-v3/%@/%@", identity.environment,
                                    FMCHash(FoundationResourceJsonBytesV3(
                                        FoundationResourceIdentityJsonV3(identity), FIV3Limit))];
}
static NSString *FIV3Directory(NSString *name, BOOL create) {
  NSString *directory;
  if (FIV3Regex(name, @"^image-v2/[a-f0-9]{64}$"))
    directory = [[FIV3Base() stringByAppendingPathComponent:@"foundation-image-identities-v2"]
        stringByAppendingPathComponent:[@"cache-" stringByAppendingString:name.lastPathComponent]];
  else {
    FIV3Require(FIV3Regex(name, @"^image-v3/(development|staging|production)/[a-f0-9]{64}$"),
                @"E_IMAGE_V3_PATH");
    directory = [[FIV3Root() stringByAppendingPathComponent:@"resources"]
        stringByAppendingPathComponent:name];
  }
  FMCCheckDirectory(directory, YES);
  if (create) {
    FIV3Require([NSFileManager.defaultManager createDirectoryAtPath:directory
                                        withIntermediateDirectories:YES
                                                         attributes:@{
                                                           NSFilePosixPermissions : @0700
                                                         }
                                                              error:nil]);
    FMCCheckDirectory(directory, NO);
    FIV3Require([[NSURL fileURLWithPath:directory] setResourceValue:@YES
                                                             forKey:NSURLIsExcludedFromBackupKey
                                                              error:nil]);
  }
  return directory;
}
static void FIV3Validate(NSDictionary *head) {
  FoundationResourceExactV3(head, @[
    @"formatVersion", @"domain", @"installation", @"appId", @"revision", @"environments", @"live",
    @"legacy", @"references"
  ]);
  FIV3Require(FoundationResourceUIntV3(head[@"formatVersion"], 0) == 3 &&
              [head[@"domain"] isEqual:@"image"] &&
              [head[@"installation"] isEqual:FIV3Installation()] &&
              [head[@"appId"] isEqual:NSBundle.mainBundle.bundleIdentifier]);
  FoundationResourceUIntV3(head[@"revision"], 0);
  NSDictionary *slots = head[@"environments"];
  FIV3Require([slots isKindOfClass:NSDictionary.class] && slots.count <= 3);
  for (NSString *environment in slots) {
    FIV3Require([@[ @"development", @"staging", @"production" ] containsObject:environment]);
    NSDictionary *slot = slots[environment];
    FoundationResourceExactV3(slot, @[ @"coverageId", @"startGeneration", @"retiredThrough" ]);
    FIV3Require(FIV3ID(slot[@"coverageId"]));
    int64_t start = FoundationResourceUIntV3(slot[@"startGeneration"], 0);
    FIV3Require(FoundationResourceUIntV3(slot[@"retiredThrough"], -1) >= start - 1);
  }
  NSMutableSet *identities = [NSMutableSet new], *namespaces = [NSMutableSet new];
  for (NSString *kind in @[ @"live", @"legacy" ]) {
    NSArray *rows = head[kind];
    FIV3Require([rows isKindOfClass:NSArray.class] && rows.count <= 256, @"E_IMAGE_V3_CAPACITY");
    for (NSDictionary *row in rows) {
      FoundationResourceExactV3(
          row, [kind isEqual:@"legacy"]
                   ? @[ @"identity", @"status", @"payload", @"sourceVersion", @"sourceDigest" ]
                   : @[ @"identity", @"status", @"payload" ]);
      FoundationResourceIdentityV3 *identity =
          FoundationResourceIdentityFromJsonV3(row[@"identity"]);
      FIV3Require([identity.installation isEqual:FIV3Installation()] &&
                  [identity.appId isEqual:NSBundle.mainBundle.bundleIdentifier] &&
                  ![identities containsObject:FIV3Key(identity)]);
      [identities addObject:FIV3Key(identity)];
      FIV3Require([@[ @"prepared", @"retiring", @"completed" ] containsObject:row[@"status"]]);
      FIV3Require([kind isEqual:@"legacy"] || slots[identity.environment]);
      if ([kind isEqual:@"legacy"])
        FIV3Require(FoundationResourceUIntV3(row[@"sourceVersion"], 0) == 2 &&
                    FMCHex(row[@"sourceDigest"]));
      NSDictionary *payload = row[@"payload"];
      FoundationResourceExactV3(payload, @[ @"namespace", @"temporaryFiles" ]);
      NSString *name = payload[@"namespace"];
      FIV3Require(([name isEqual:FIV3LegacyNamespace(row[@"identity"])] ||
                   ([kind isEqual:@"live"] && [name isEqual:FIV3Namespace(identity)])) &&
                  ![namespaces containsObject:name]);
      [namespaces addObject:name];
      NSArray *temporary = payload[@"temporaryFiles"];
      FIV3Require([temporary isKindOfClass:NSArray.class] && temporary.count <= 256 &&
                  [NSSet setWithArray:temporary].count == temporary.count);
      for (NSString *file in temporary)
        FIV3Require([file hasPrefix:[name stringByAppendingString:@"/"]] &&
                    FIV3Regex([file substringFromIndex:name.length + 1],
                              @"^\\.incoming-[A-Fa-f0-9-]{36}$"));
      if ([row[@"status"] isEqual:@"completed"])
        FIV3Require(temporary.count == 0);
    }
  }
  FoundationResourceExactV3(head[@"references"], @[ @"selection" ]);
  id selected = head[@"references"][@"selection"];
  if (selected != NSNull.null)
    FIV3Require(
        [identities containsObject:FIV3Key(FoundationResourceIdentityFromJsonV3(selected))]);
  FoundationResourceJsonBytesV3(head, FIV3Limit);
}
static thread_local unsigned FIV3Depth = 0;
class FIV3Guard {
  int fd = -1;
  BOOL nested = NO;

public:
  FIV3Guard() {
    if (FIV3Depth) {
      FIV3Depth++;
      nested = YES;
      return;
    }
    NSString *root = FIV3Root();
    FMCCheckDirectory(root, YES);
    FIV3Require([NSFileManager.defaultManager createDirectoryAtPath:root
                                        withIntermediateDirectories:YES
                                                         attributes:@{
                                                           NSFilePosixPermissions : @0700
                                                         }
                                                              error:nil]);
    FMCCheckDirectory(root, NO);
    FIV3Require([[NSURL fileURLWithPath:root] setResourceValue:@YES
                                                        forKey:NSURLIsExcludedFromBackupKey
                                                         error:nil]);
    fd = open([root stringByAppendingPathComponent:@"index.lock"].fileSystemRepresentation,
              O_CREAT | O_RDWR | O_NONBLOCK | O_NOFOLLOW, 0600);
    FIV3Require(fd >= 0);
    @try {
      struct stat st;
      FIV3Require(fstat(fd, &st) == 0 && S_ISREG(st.st_mode) && st.st_uid == geteuid() &&
                  st.st_nlink == 1 && !(st.st_mode & 0077));
      NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 5;
      while (flock(fd, LOCK_EX | LOCK_NB) != 0) {
        FIV3Require(errno == EWOULDBLOCK && NSProcessInfo.processInfo.systemUptime < deadline);
        usleep(10000);
      }
      FIV3Depth = 1;
    } @catch (NSException *error) {
      close(fd);
      fd = -1;
      @throw;
    }
  }
  ~FIV3Guard() {
    if (FIV3Depth)
      FIV3Depth--;
    if (!nested && fd >= 0) {
      flock(fd, LOCK_UN);
      close(fd);
    }
  }
};
static NSDictionary *FIV3Query() {
  return @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : [@"foundation.image.domain-head-v3."
        stringByAppendingString:NSBundle.mainBundle.bundleIdentifier],
    (__bridge id)kSecAttrAccount : @"protected-head",
    (__bridge id)kSecAttrSynchronizable : @NO
  };
}
static NSDictionary *FIV3Floor() {
  NSMutableDictionary *q = [FIV3Query() mutableCopy];
  q[(__bridge id)kSecReturnData] = @YES;
  q[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
  CFTypeRef raw = nullptr;
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)q, &raw);
  if (status == errSecItemNotFound) {
    if (raw)
      CFRelease(raw);
    return nil;
  }
  FIV3Require(status == errSecSuccess);
  NSData *data = CFBridgingRelease(raw);
  NSDictionary *value = FoundationResourceParseJsonV3(data, 1024);
  FoundationResourceExactV3(value, @[ @"formatVersion", @"version", @"digest", @"transactionId" ]);
  FIV3Require(FoundationResourceUIntV3(value[@"formatVersion"], 0) == 1 &&
              FoundationResourceUIntV3(value[@"version"], 1) > 0 && FMCHex(value[@"digest"]) &&
              [[NSUUID alloc] initWithUUIDString:value[@"transactionId"]]);
  return value;
}
static NSData *FIV3CryptoKey() {
  NSData *secret = FoundationImageReadExistingInstallationSecret();
  FIV3Require(secret.length == 32);
  NSData *purpose =
      [[NSString stringWithFormat:@"foundation-image-domain-head-v3-key\n%@\n%@",
                                  NSBundle.mainBundle.bundleIdentifier, FIV3Installation()]
          dataUsingEncoding:NSUTF8StringEncoding];
  unsigned char bytes[CC_SHA256_DIGEST_LENGTH];
  CCHmac(kCCHmacAlgSHA256, secret.bytes, secret.length, purpose.bytes, purpose.length, bytes);
  return [NSData dataWithBytes:bytes length:sizeof(bytes)];
}
static NSData *FIV3AAD() {
  return [[NSString stringWithFormat:@"foundation-image-domain-head-v3\n%@\n%@",
                                     NSBundle.mainBundle.bundleIdentifier, FIV3Installation()]
      dataUsingEncoding:NSUTF8StringEncoding];
}
static NSMutableDictionary *FIV3Decode(NSData *raw) {
  NSError *error = nil;
  NSData *plain = [FSSessionCrypto open:raw key:FIV3CryptoKey() aad:FIV3AAD() error:&error];
  FIV3Require(plain != nil);
  NSMutableDictionary *head = FoundationResourceParseJsonV3(plain, FIV3Limit);
  FIV3Validate(head);
  return head;
}
static FMCConfig FIV3Config() {
  FMCConfig c{};
  c.root = FIV3Root();
  c.domain = @"image-domain-head-v3";
  c.appId = NSBundle.mainBundle.bundleIdentifier;
  c.installation = FIV3Installation();
  c.floorNames = @[ @"image-head-v3" ];
  c.cipherLimit = FIV3Limit;
  NSString *file = [c.root stringByAppendingPathComponent:@"head.json"],
           *anchor = [FIV3Base() stringByAppendingPathComponent:@"foundation-image-head-v3.anchor"];
  c.readActive = ^NSData * {
    return FMCRead(file, FIV3Limit);
  };
  c.readFloor = ^NSDictionary *(NSString *name) {
    return FIV3Floor();
  };
  c.writeFloor = ^(NSString *name, NSDictionary *binding, NSString *transaction,
                   NSData *candidate) {
    NSMutableDictionary *query = [FIV3Query() mutableCopy];
    NSDictionary *value = @{
      @"formatVersion" : @1,
      @"version" : binding[@"version"],
      @"digest" : binding[@"digest"],
      @"transactionId" : transaction
    };
    NSDictionary *attributes = @{
      (__bridge id)kSecValueData : FoundationResourceJsonBytesV3(value, 1024),
      (__bridge id)
      kSecAttrAccessible : (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    };
    OSStatus result;
    if (FIV3Floor())
      result = SecItemUpdate((__bridge CFDictionaryRef)query, (__bridge CFDictionaryRef)attributes);
    else {
      [query addEntriesFromDictionary:attributes];
      result = SecItemAdd((__bridge CFDictionaryRef)query, nullptr);
    }
    FIV3Require(result == errSecSuccess);
  };
  c.publish = ^(NSData *candidate) {
    FMCAtomic(file, candidate, FIV3Limit, nil);
  };
  c.finalize = ^(NSData *candidate) {
    FMCAtomic(anchor, [@"1" dataUsingEncoding:NSUTF8StringEncoding], 8, nil);
    FIV3Require([[NSURL fileURLWithPath:anchor] setResourceValue:@YES
                                                          forKey:NSURLIsExcludedFromBackupKey
                                                           error:nil]);
  };
  c.validateStable = ^(NSData *active) {
    NSDictionary *floor = FIV3Floor();
    NSData *marker = FMCRead(anchor, 8);
    if (!active) {
      FIV3Require(!floor && !marker);
      return;
    }
    FIV3Require(floor && [marker isEqual:[@"1" dataUsingEncoding:NSUTF8StringEncoding]] &&
                [floor[@"digest"] isEqual:FMCHash(active)]);
    NSDictionary *head = FIV3Decode(active);
    FIV3Require(FoundationResourceUIntV3(head[@"revision"], 1) ==
                FoundationResourceUIntV3(floor[@"version"], 1));
  };
  c.validateCandidate = ^(NSData *candidate, NSArray *floors) {
    FIV3Require(floors.count == 1 && [floors[0][@"name"] isEqual:@"image-head-v3"]);
    NSDictionary *head = FIV3Decode(candidate), *binding = floors[0][@"after"];
    FIV3Require(FoundationResourceUIntV3(head[@"revision"], 1) ==
                    FoundationResourceUIntV3(binding[@"version"], 1) &&
                [binding[@"digest"] isEqual:FMCHash(candidate)]);
  };
  NSData *key = FIV3CryptoKey();
  c.seal = ^NSData *(NSData *plain, NSData *aad) {
    NSError *error = nil;
    NSData *raw = [FSSessionCrypto seal:plain key:key aad:aad error:&error];
    FIV3Require(raw != nil);
    return raw;
  };
  c.open = ^NSData *(NSData *raw, NSData *aad) {
    NSError *error = nil;
    NSData *plain = [FSSessionCrypto open:raw key:key aad:aad error:&error];
    FIV3Require(plain != nil);
    return plain;
  };
  return c;
}
static NSMutableDictionary *FIV3Read() {
  FIV3Require(FIV3Depth > 0);
  FMCConfig config = FIV3Config();
  FMCRecover(config);
  NSData *raw = config.readActive();
  config.validateStable(raw);
  if (!raw) {
    NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:FIV3Root() error:nil];
    FIV3Require(names && [NSSet setWithArray:names].count == 1 &&
                [names containsObject:@"index.lock"]);
    return nil;
  }
  return FIV3Decode(raw);
}
static void FIV3Reserve(NSDictionary *head) {
  NSMutableDictionary *future = FIV3Copy(head);
  future[@"revision"] = @(FIV3Max);
  for (NSString *kind in @[ @"live", @"legacy" ])
    for (NSMutableDictionary *row in future[kind])
      if (![row[@"status"] isEqual:@"completed"])
        row[@"status"] = @"completed";
  // Worst-case per producer's four bounded native tasks, including encrypted overhead.
  NSMutableData *budget = [FoundationResourceJsonBytesV3(future, FIV3Limit - 29) mutableCopy];
  FIV3Require(budget.length + 4 * 320 <= FIV3Limit - 29, @"E_IMAGE_V3_CAPACITY");
}
static void FIV3Save(NSMutableDictionary *head) {
  FIV3Reserve(head);
  NSMutableDictionary *old = FIV3Read();
  int64_t revision = old ? FoundationResourceUIntV3(old[@"revision"], 0) : 0;
  FIV3Require(revision < FIV3Max);
  head[@"revision"] = @(revision + 1);
  FIV3Validate(head);
  NSError *error = nil;
  NSData *candidate = [FSSessionCrypto seal:FoundationResourceJsonBytesV3(head, FIV3Limit - 29)
                                        key:FIV3CryptoKey()
                                        aad:FIV3AAD()
                                      error:&error];
  FIV3Require(candidate && candidate.length <= FIV3Limit);
  FMCConfig config = FIV3Config();
  FMCCommit(config, candidate, @[
    @{@"version" : @(revision + 1),
      @"digest" : FMCHash(candidate)}
  ]);
}

@interface FIV3Task : NSObject
@property(nonatomic, strong) NSDictionary *spec;
@property(nonatomic, strong) NSURLSessionDataTask *network;
@property(nonatomic, strong) NSMutableData *bytes;
@property(nonatomic, copy) RCTPromiseResolveBlock resolve;
@property(nonatomic, copy) RCTPromiseRejectBlock reject;
@property(nonatomic) BOOL terminal, noStore;
@property(nonatomic) NSTimeInterval started;
@end
@implementation FIV3Task
@end
@interface FoundationImageLifecycleOwnerV3 ()
@property(nonatomic, strong) NSMutableDictionary<NSString *, FIV3Task *> *tasks;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSDictionary *> *cache, *grants;
@property(nonatomic, strong) NSMutableArray<NSString *> *order, *grantOrder;
@property(nonatomic, strong) NSMutableSet<NSString *> *retired, *viewPending, *viewDone,
    *viewFailed;
@property(nonatomic, strong) NSHashTable<UIImageView *> *views;
@property(nonatomic, strong) NSMapTable<UIImageView *, NSDictionary *> *bindings;
@property(nonatomic, strong) NSURLSession *session;
@end
static thread_local __unsafe_unretained FoundationResourceSessionScopeV3 *FIV3CurrentScope = nil;
@implementation FoundationImageLifecycleOwnerV3
+ (instancetype)shared {
  static FoundationImageLifecycleOwnerV3 *value;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    value = [self new];
  });
  return value;
}
+ (BOOL)isManaged {
  if (FoundationImageAcquireHostConfiguration().sessionAuthorityV3)
    return YES;
  @try {
    struct stat st;
    NSString *root = FIV3Root(),
             *anchor =
                 [FIV3Base() stringByAppendingPathComponent:@"foundation-image-head-v3.anchor"];
    if (lstat(root.fileSystemRepresentation, &st) == 0 && !S_ISDIR(st.st_mode))
      return YES;
    if (lstat(anchor.fileSystemRepresentation, &st) == 0)
      return YES;
    if (lstat([root stringByAppendingPathComponent:@"head.json"].fileSystemRepresentation, &st) ==
            0 ||
        lstat(
            [root stringByAppendingPathComponent:@"metadata-prepare.enc"].fileSystemRepresentation,
            &st) == 0)
      return YES;
    NSMutableDictionary *query = [FIV3Query() mutableCopy];
    query[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, nullptr);
    return status != errSecItemNotFound;
  } @catch (NSException *e) {
    return YES;
  }
}
- (instancetype)init {
  if ((self = [super init])) {
    _tasks = [NSMutableDictionary new];
    _cache = [NSMutableDictionary new];
    _grants = [NSMutableDictionary new];
    _order = [NSMutableArray new];
    _grantOrder = [NSMutableArray new];
    _retired = [NSMutableSet new];
    _viewPending = [NSMutableSet new];
    _viewDone = [NSMutableSet new];
    _viewFailed = [NSMutableSet new];
    _views = [NSHashTable weakObjectsHashTable];
    _bindings = [NSMapTable weakToStrongObjectsMapTable];
    NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
    config.URLCache = nil;
    config.URLCredentialStorage = nil;
    config.HTTPCookieStorage = nil;
    config.HTTPShouldSetCookies = NO;
    config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    config.timeoutIntervalForRequest = 20;
    config.timeoutIntervalForResource = 30;
    NSOperationQueue *queue = [NSOperationQueue new];
    queue.maxConcurrentOperationCount = 1;
    _session = [NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:queue];
  }
  return self;
}
- (NSString *)domain {
  return @"image";
}
- (id)authorize:(FoundationResourceAuthorizationKindV3)kind
       identity:(FoundationResourceIdentityV3 *)identity
          fence:(FoundationResourceFenceV3 *)fence
         ticket:(NSString *)ticket
           work:(FoundationResourceWorkV3)work {
  id<FoundationResourceSessionAuthorityV3> authority =
      FoundationImageAcquireHostConfiguration().sessionAuthorityV3;
  FIV3Require(authority != nil);
  NSThread *thread = NSThread.currentThread;
  __block BOOL active = YES;
  __block NSUInteger count = 0;
  FoundationResourceWorkV3 callback = ^id(FoundationResourceSessionScopeV3 *scope) {
    FIV3Require(active && NSThread.currentThread == thread && count++ == 0,
                @"E_IMAGE_V3_AUTHORITY_CALLBACK");
    [scope assertActive];
    FIV3Require(scope.kind == kind && [scope.fence isEqual:fence] &&
                    ((!ticket && !scope.ticket) || [scope.ticket isEqual:ticket]) &&
                    (!identity || [scope.identity isEqual:identity]),
                @"E_IMAGE_V3_AUTHORITY");
    FIV3Require([scope.identity.installation isEqual:FIV3Installation()] &&
                    [scope.identity.appId isEqual:NSBundle.mainBundle.bundleIdentifier],
                @"E_IMAGE_V3_IDENTITY");
    return work(scope);
  };
  @try {
    id result;
    switch (kind) {
    case FoundationResourceAuthorizationEnrollmentV3:
      result = [authority withEnrollmentIdentity:identity fence:fence work:callback];
      break;
    case FoundationResourceAuthorizationCurrentV3:
      result = [authority withCurrentIdentity:identity fence:fence work:callback];
      break;
    case FoundationResourceAuthorizationCandidateV3:
      result = [authority withCandidateIdentity:identity
                                   currentFence:fence
                               transitionTicket:ticket
                                           work:callback];
      break;
    case FoundationResourceAuthorizationCleanupV3:
      result = [authority withCleanupIdentity:identity
                                 currentFence:fence
                                cleanupTicket:ticket
                                         work:callback];
      break;
    case FoundationResourceAuthorizationObservationV3:
      result = [authority withObservationFence:fence work:callback];
      break;
    }
    FIV3Require(count == 1, @"E_IMAGE_V3_AUTHORITY_CALLBACK");
    return result;
  } @finally {
    active = NO;
  }
}
- (NSMutableDictionary *)head {
  NSMutableDictionary *head = FIV3Read();
  FIV3Require(head != nil, @"E_IMAGE_V3_NOT_ENROLLED");
  return head;
}
- (NSMutableDictionary *)coverage:(NSMutableDictionary *)head
                            scope:(FoundationResourceSessionScopeV3 *)scope {
  NSMutableDictionary *slot = head[@"environments"][scope.identity.environment];
  FoundationResourceEnrollmentV3 *enrollment = [scope enrollmentForDomain:@"image"];
  FIV3Require(slot && enrollment && [slot[@"coverageId"] isEqual:enrollment.coverageId] &&
                  FoundationResourceUIntV3(slot[@"startGeneration"], 0) ==
                      enrollment.startGeneration,
              @"E_IMAGE_V3_COVERAGE");
  return slot;
}
- (NSMutableDictionary *)row:(NSMutableDictionary *)head
                    identity:(FoundationResourceIdentityV3 *)identity {
  NSDictionary *json = FoundationResourceIdentityJsonV3(identity);
  for (NSString *kind in @[ @"live", @"legacy" ])
    for (NSMutableDictionary *row in head[kind])
      if ([row[@"identity"] isEqual:json])
        return row;
  return nil;
}
- (nullable NSString *)inspectHeadForInstallation:(NSString *)installation {
  FIV3Require([installation isEqual:FIV3Installation()], @"E_IMAGE_V3_IDENTITY");
  @synchronized(self) {
    FIV3Guard lock;
    NSMutableDictionary *head = FIV3Read();
    return head ? FIV3JSON(head) : nil;
  }
}
- (void)enrollCurrentIdentity:(FoundationResourceIdentityV3 *)identity
                        fence:(FoundationResourceFenceV3 *)fence {
  @synchronized(self) {
    FIV3Guard lock;
    void (^enroll)(NSDictionary *) = ^(NSDictionary *legacy) {
      [self authorize:FoundationResourceAuthorizationEnrollmentV3
             identity:identity
                fence:fence
               ticket:nil
                 work:^id(FoundationResourceSessionScopeV3 *scope) {
                   NSMutableDictionary *head = FIV3Read();
                   if (!head)
                     head = [@{
                       @"formatVersion" : @3,
                       @"domain" : @"image",
                       @"installation" : FIV3Installation(),
                       @"appId" : NSBundle.mainBundle.bundleIdentifier,
                       @"revision" : @0,
                       @"environments" : [NSMutableDictionary new],
                       @"live" : [NSMutableArray new],
                       @"legacy" : legacy ? legacy[@"legacy"] : [NSMutableArray new],
                       @"references" : [@{
                         @"selection" : legacy ? legacy[@"references"][@"selection"] : NSNull.null
                       } mutableCopy]
                     } mutableCopy];
                   if (!head[@"environments"][identity.environment]) {
                     FoundationResourceEnrollmentV3 *enrollment =
                         [scope enrollmentForDomain:@"image"];
                     FIV3Require(!enrollment || enrollment.startGeneration == identity.generation,
                                 @"E_IMAGE_V3_COVERAGE");
                     head[@"environments"][identity.environment] = [@{
                       @"coverageId" : enrollment ? enrollment.coverageId : NSUUID.UUID.UUIDString,
                       @"startGeneration" : @(identity.generation),
                       @"retiredThrough" : @((int64_t)identity.generation - 1)
                     } mutableCopy];
                     FIV3Save(head);
                   }
                   [scope recordEnrollmentForDomain:@"image" durableHeadJSON:FIV3JSON(FIV3Read())];
                   return nil;
                 }];
    };
    if (FIV3Read())
      enroll(nil);
    else
      FoundationImageWithLegacySnapshotV3(^id(NSDictionary *snapshot) {
        enroll(snapshot);
        return nil;
      });
  }
}
- (void)admitCandidateIdentity:(FoundationResourceIdentityV3 *)identity
                  currentFence:(FoundationResourceFenceV3 *)fence
              transitionTicket:(NSString *)ticket {
  @synchronized(self) {
    FIV3Guard lock;
    [self authorize:FoundationResourceAuthorizationCandidateV3
           identity:identity
              fence:fence
             ticket:ticket
               work:^id(FoundationResourceSessionScopeV3 *scope) {
                 NSMutableDictionary *head = [self head], *slot = [self coverage:head scope:scope];
                 FIV3Require(identity.generation >=
                                     FoundationResourceUIntV3(slot[@"startGeneration"], 0) &&
                                 identity.generation >
                                     FoundationResourceUIntV3(slot[@"retiredThrough"], -1) &&
                                 identity.generation > scope.producerClosedThrough,
                             @"E_IMAGE_V3_RETIRED");
                 [scope recordAdmissionForDomain:@"image" durableHeadJSON:FIV3JSON(FIV3Read())];
                 return nil;
               }];
  }
}
- (id)withCurrent:(FoundationResourceIdentityV3 *)identity
            fence:(FoundationResourceFenceV3 *)fence
           module:(NSString *)module
         validate:(void (^)(NSString *))validate
             work:(id (^)(NSString *))work {
  @synchronized(self) {
    FIV3Guard lock;
    FoundationResourceWorkV3 callback = ^id(FoundationResourceSessionScopeV3 *scope) {
      [scope assertActive];
      FIV3Require(scope.kind == FoundationResourceAuthorizationCurrentV3 &&
                      [scope.identity isEqual:identity] && [scope.fence isEqual:fence],
                  @"E_IMAGE_V3_AUTHORITY");
      [scope requireCurrentProducerForDomain:@"image" moduleId:module];
      NSMutableDictionary *head = [self head], *slot = [self coverage:head scope:scope];
      FIV3Require(identity.generation > FoundationResourceUIntV3(slot[@"retiredThrough"], -1) &&
                      FoundationResourceUIntV3(head[@"revision"], 0) <= FIV3Max - 16,
                  @"E_IMAGE_V3_RETIRED");
      NSMutableDictionary *row = [self row:head identity:identity];
      FIV3Require(!row || [row[@"status"] isEqual:@"prepared"], @"E_IMAGE_V3_RETIRED");
      id selected = head[@"references"][@"selection"];
      FIV3Require(selected == NSNull.null ||
                      [selected isEqual:FoundationResourceIdentityJsonV3(identity)],
                  @"E_IMAGE_V3_MIGRATION_REQUIRED");
      NSString *name = row ? row[@"payload"][@"namespace"] : FIV3Namespace(identity);
      if (validate)
        validate(name);
      if (![head[@"live"] containsObject:row]) {
        FIV3Require([head[@"live"] count] < 256, @"E_IMAGE_V3_CAPACITY");
        if (row) {
          [head[@"legacy"] removeObject:row];
          row = [@{
            @"identity" : row[@"identity"],
            @"status" : @"prepared",
            @"payload" : row[@"payload"]
          } mutableCopy];
        } else
          row = [@{
            @"identity" : FoundationResourceIdentityJsonV3(identity),
            @"status" : @"prepared",
            @"payload" :
                [@{@"namespace" : name, @"temporaryFiles" : [NSMutableArray new]} mutableCopy]
          } mutableCopy];
        [head[@"live"] addObject:row];
        FIV3Save(head);
      }
      if (selected == NSNull.null) {
        head[@"references"][@"selection"] = FoundationResourceIdentityJsonV3(identity);
        FIV3Save(head);
      }
      FIV3Reserve(head);
      return work(name);
    };
    if (FIV3CurrentScope)
      return callback(FIV3CurrentScope);
    return [self authorize:FoundationResourceAuthorizationCurrentV3
                  identity:identity
                     fence:fence
                    ticket:nil
                      work:^id(FoundationResourceSessionScopeV3 *scope) {
                        FIV3CurrentScope = scope;
                        @try {
                          return callback(scope);
                        } @finally {
                          FIV3CurrentScope = nil;
                        }
                      }];
  }
}
- (id)withSpec:(NSDictionary *)spec work:(id (^)(NSString *))work {
  return [self withCurrent:spec[@"identity3"]
                     fence:spec[@"fence3"]
                    module:spec[@"moduleId"]
                  validate:^(NSString *name) {
                    FIV3Require([name isEqual:spec[@"namespace"]], @"E_IMAGE_V3_LEASE");
                  }
                      work:work];
}
- (BOOL)settled:(FoundationResourceIdentityV3 *)identity {
  NSString *key = FIV3Key(identity);
  if ([_viewPending containsObject:key] || [_viewFailed containsObject:key])
    return NO;
  for (FIV3Task *task in _tasks.allValues)
    if ([task.spec[@"identity3"] isEqual:identity])
      return NO;
  for (NSDictionary *grant in _grants.allValues)
    if ([grant[@"spec"][@"identity3"] isEqual:identity])
      return NO;
  for (NSDictionary *entry in _cache.allValues)
    if ([entry[@"spec"][@"identity3"] isEqual:identity])
      return NO;
  return YES;
}
- (void)finish:(FIV3Task *)task error:(NSString *)error result:(id)result {
  @synchronized(self) {
    if (task.terminal)
      return;
    task.terminal = YES;
    [_retired addObject:task.spec[@"requestId"]];
    if (_retired.count > 256)
      [_retired removeObject:_retired.anyObject];
    if (error)
      task.reject(error, @"Controlled image unavailable", nil);
    else
      task.resolve(result);
  }
}
- (void)forget:(NSString *)key {
  [_cache removeObjectForKey:key];
  [_order removeObject:key];
  for (NSString *token in _grants.allKeys.copy)
    if ([_grants[token][@"spec"][@"key"] isEqual:key]) {
      [_grants removeObjectForKey:token];
      [_grantOrder removeObject:token];
    }
  [self refreshViews];
}
- (void)retire:(FoundationResourceIdentityV3 *)identity {
  for (FIV3Task *task in _tasks.allValues.copy)
    if ([task.spec[@"identity3"] isEqual:identity]) {
      [task.network cancel];
      [self finish:task error:@"E_IMAGE_CANCELLED" result:nil];
    }
  for (NSString *key in _cache.allKeys.copy)
    if ([_cache[key][@"spec"][@"identity3"] isEqual:identity])
      [self forget:key];
  for (NSString *token in _grants.allKeys.copy)
    if ([_grants[token][@"spec"][@"identity3"] isEqual:identity]) {
      [_grants removeObjectForKey:token];
      [_grantOrder removeObject:token];
    }
  NSString *key = FIV3Key(identity);
  if (![_viewDone containsObject:key] && ![_viewPending containsObject:key]) {
    [_viewPending addObject:key];
    dispatch_async(dispatch_get_main_queue(), ^{
      @synchronized(self) {
        @try {
          for (UIImageView *view in self.views)
            [self renderView:view binding:[self.bindings objectForKey:view]];
          [self.viewPending removeObject:key];
          [self.viewDone addObject:key];
        } @catch (NSException *e) {
          [self.viewFailed addObject:key];
        }
      }
    });
  }
}
- (NSDictionary *)cleanup:(FoundationResourceIdentityV3 *)identity
                    fence:(FoundationResourceFenceV3 *)fence
                   ticket:(NSString *)ticket
                    begin:(BOOL)begin {
  @synchronized(self) {
    FIV3Guard lock;
    return [self
        authorize:FoundationResourceAuthorizationCleanupV3
         identity:identity
            fence:fence
           ticket:ticket
             work:^id(FoundationResourceSessionScopeV3 *scope) {
               NSMutableDictionary *head = [self head], *slot = [self coverage:head scope:scope];
               int64_t start = FoundationResourceUIntV3(slot[@"startGeneration"], 0),
                       retired = FoundationResourceUIntV3(slot[@"retiredThrough"], -1);
               NSString *basis = nil, *status = @"pending";
               if (identity.generation >= start && identity.generation <= retired) {
                 basis = @"retired-range";
                 status = @"completed";
               } else {
                 FIV3Require(identity.generation <= scope.producerClosedThrough,
                             @"E_IMAGE_V3_PRODUCER_NOT_CLOSED");
                 NSMutableDictionary *row = [self row:head identity:identity];
                 BOOL changed = NO;
                 if (begin) {
                   if ([row[@"status"] isEqual:@"prepared"]) {
                     row[@"status"] = @"retiring";
                     changed = YES;
                   }
                   if ([head[@"references"][@"selection"]
                           isEqual:FoundationResourceIdentityJsonV3(identity)]) {
                     head[@"references"][@"selection"] = NSNull.null;
                     changed = YES;
                   }
                   if (changed)
                     FIV3Save(head);
                   if (changed || (row && ![row[@"status"] isEqual:@"completed"]) ||
                       ![self settled:identity])
                     [self retire:identity];
                 } else {
                   FoundationResourceNativeConfirmationV3 *cached =
                       [scope cachedCleanupConfirmationForDomain:@"image"];
                   if (cached) {
                     FIV3Require([cached.coverageId isEqual:slot[@"coverageId"]],
                                 @"E_IMAGE_V3_CONFIRMATION");
                     if (cached.headRevision == FoundationResourceUIntV3(head[@"revision"], 0))
                       return @{
                         @"status" : @"completed",
                         @"basis" : cached.basis,
                         @"coverageId" : cached.coverageId,
                         @"headRevision" : @(cached.headRevision)
                       };
                   }
                   if ([self.viewFailed containsObject:FIV3Key(identity)])
                     status = @"restart-required";
                   else if ([self settled:identity]) {
                     if (row) {
                       FIV3Require(![row[@"status"] isEqual:@"prepared"],
                                   @"E_IMAGE_V3_CLEANUP_NOT_BEGUN");
                       if (![row[@"status"] isEqual:@"completed"]) {
                         [self removePayload:row[@"payload"]];
                         row[@"payload"][@"temporaryFiles"] = [NSMutableArray new];
                         row[@"status"] = @"completed";
                         FIV3Save(head);
                       }
                       basis = @"physical";
                     } else {
                       FIV3Require(identity.generation >= start, @"E_IMAGE_V3_MIGRATION_REQUIRED");
                       basis = @"covered-empty";
                     }
                     status = @"completed";
                   }
                 }
               }
               if (basis)
                 [scope recordCleanupConfirmationForDomain:@"image"
                                           durableHeadJSON:FIV3JSON(FIV3Read())
                                                     basis:basis];
               return @{
                 @"status" : status,
                 @"basis" : basis ?: NSNull.null,
                 @"coverageId" : slot[@"coverageId"],
                 @"headRevision" : head[@"revision"]
               };
             }];
  }
}
- (void)removePayload:(NSDictionary *)payload {
  NSString *directory = FIV3Directory(payload[@"namespace"], NO);
  struct stat st;
  if (lstat(directory.fileSystemRepresentation, &st) != 0) {
    FIV3Require(errno == ENOENT);
    return;
  }
  FIV3Require(S_ISDIR(st.st_mode));
  NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:directory error:nil];
  FIV3Require(names != nil);
  for (NSString *name in names) {
    NSString *file = [directory stringByAppendingPathComponent:name];
    FIV3Require((FIV3Regex(name, @"^((public|private)-)?[a-f0-9]{64}\\.img$") ||
                 FIV3Regex(name, @"^\\.incoming-[A-Fa-f0-9-]{36}$")) &&
                lstat(file.fileSystemRepresentation, &st) == 0 && S_ISREG(st.st_mode) &&
                st.st_nlink == 1);
    FIV3Require(unlink(file.fileSystemRepresentation) == 0);
  }
  FMCSync(directory);
  FIV3Require(rmdir(directory.fileSystemRepresentation) == 0);
  FMCSync(directory.stringByDeletingLastPathComponent);
}
- (void)closeAndConfirmIdentity:(FoundationResourceIdentityV3 *)identity
                   currentFence:(FoundationResourceFenceV3 *)fence
                  cleanupTicket:(NSString *)ticket {
  NSDictionary *reply = [self cleanup:identity fence:fence ticket:ticket begin:YES];
  if (![reply[@"status"] isEqual:@"completed"])
    [self cleanup:identity fence:fence ticket:ticket begin:NO];
}
- (NSDictionary *)observation:(FoundationResourceFenceV3 *)fence
                   generation:(NSNumber *)requested
                      compact:(BOOL)compact {
  @synchronized(self) {
    FIV3Guard lock;
    return [self
        authorize:FoundationResourceAuthorizationObservationV3
         identity:nil
            fence:fence
           ticket:nil
             work:^id(FoundationResourceSessionScopeV3 *scope) {
               NSMutableDictionary *head = [self head], *slot = [self coverage:head scope:scope];
               int64_t start = FoundationResourceUIntV3(slot[@"startGeneration"], 0),
                       previous = FoundationResourceUIntV3(slot[@"retiredThrough"], -1);
               if (!compact) {
                 int64_t generation = FoundationResourceUIntV3(requested, 0);
                 FIV3Require(generation >= start && generation <= previous &&
                                 generation <= scope.producerClosedThrough,
                             @"E_IMAGE_V3_NOT_RETIRED");
                 return @{
                   @"status" : @"retired-covered",
                   @"coverageId" : slot[@"coverageId"],
                   @"startGeneration" : @(start),
                   @"retiredThrough" : @(previous)
                 };
               }
               NSArray<FoundationResourceIdentityV3 *> *nativePins = scope.retainedPins;
               NSMutableSet *pins = [NSMutableSet new];
               for (FoundationResourceIdentityV3 *pin in nativePins)
                 [pins addObject:FIV3Key(pin)];
               id selection = head[@"references"][@"selection"];
               if (selection != NSNull.null)
                 [pins addObject:FIV3Key(FoundationResourceIdentityFromJsonV3(selection))];
               FIV3Require(scope.producerClosedThrough >= previous, @"E_IMAGE_V3_CLOSED_ROLLBACK");
               int64_t next = scope.producerClosedThrough;
               for (FoundationResourceIdentityV3 *pin in nativePins)
                 if ([pin.environment isEqual:scope.identity.environment] &&
                     pin.generation >= start && pin.generation <= next)
                   next = (int64_t)pin.generation - 1;
               if (selection != NSNull.null) {
                 FoundationResourceIdentityV3 *pin =
                     FoundationResourceIdentityFromJsonV3(selection);
                 if ([pin.environment isEqual:scope.identity.environment] &&
                     pin.generation >= start && pin.generation <= next)
                   next = (int64_t)pin.generation - 1;
               }
               for (NSString *kind in @[ @"live", @"legacy" ])
                 for (NSDictionary *row in head[kind]) {
                   FoundationResourceIdentityV3 *identity =
                       FoundationResourceIdentityFromJsonV3(row[@"identity"]);
                   if ([identity.environment isEqual:scope.identity.environment] &&
                       identity.generation >= start && identity.generation <= next &&
                       (![row[@"status"] isEqual:@"completed"] || ![self settled:identity]))
                     next = (int64_t)identity.generation - 1;
                 }
               next = MAX(previous, next);
               BOOL changed = next > previous;
               NSMutableArray *pruned = [NSMutableArray new];
               for (NSString *kind in @[ @"live", @"legacy" ]) {
                 NSMutableArray *retained = [NSMutableArray new];
                 for (NSDictionary *row in head[kind]) {
                   FoundationResourceIdentityV3 *identity =
                       FoundationResourceIdentityFromJsonV3(row[@"identity"]);
                   BOOL covered = [identity.environment isEqual:scope.identity.environment] &&
                                  ((identity.generation >= start && identity.generation <= next) ||
                                   ([kind isEqual:@"legacy"] && identity.generation < start));
                   if (covered && [row[@"status"] isEqual:@"completed"] &&
                       ![pins containsObject:FIV3Key(identity)] && [self settled:identity]) {
                     changed = YES;
                     [pruned addObject:FIV3Key(identity)];
                   } else
                     [retained addObject:row];
                 }
                 head[kind] = retained;
               }
               if (changed) {
                 slot[@"retiredThrough"] = @(next);
                 FIV3Save(head);
               }
               for (NSString *key in pruned) {
                 [self.viewDone removeObject:key];
                 [self.viewFailed removeObject:key];
               }
               return @{
                 @"status" : next < scope.producerClosedThrough ? @"deferred" : @"completed",
                 @"coverageId" : slot[@"coverageId"],
                 @"retiredThrough" : @(next),
                 @"headRevision" : head[@"revision"],
                 @"liveRecords" : @([head[@"live"] count]),
                 @"legacyRecords" : @([head[@"legacy"] count])
               };
             }];
  }
}
- (NSDictionary *)lifecycle:(NSString *)operation input:(NSDictionary *)input {
  FIV3Require(FoundationResourceUIntV3(input[@"protocolVersion"], 0) == 3, @"E_IMAGE_V3_REQUEST");
  if ([operation isEqual:@"capabilities"]) {
    FoundationResourceExactV3(input, @[ @"protocolVersion" ]);
    FIV3Require(FoundationImageAcquireHostConfiguration().sessionAuthorityV3 != nil);
    return @{
      @"protocolVersion" : @3,
      @"domain" : @"image",
      @"coverageRetirement" : @1,
      @"recoverableCommit" : @1,
      @"nativeProducerGate" : @YES
    };
  }
  if ([operation isEqual:@"admit"]) {
    FIV3Require([input[@"domain"] isEqual:@"image"], @"E_IMAGE_V3_REQUEST");
    BOOL candidate = [input[@"target"] isEqual:@"candidate"];
    FIV3Require(candidate || [input[@"target"] isEqual:@"current"], @"E_IMAGE_V3_REQUEST");
    FoundationResourceExactV3(
        input, candidate ? @[ @"protocolVersion", @"domain", @"target", @"candidate" ]
                         : @[ @"protocolVersion", @"domain", @"target", @"current" ]);
    NSDictionary *context = input[candidate ? @"candidate" : @"current"];
    FoundationResourceExactV3(
        context, candidate
                     ? @[ @"protocolVersion", @"identity", @"currentFence", @"transitionTicket" ]
                     : @[ @"protocolVersion", @"identity", @"fence" ]);
    FIV3Require(FoundationResourceUIntV3(context[@"protocolVersion"], 0) == 3,
                @"E_IMAGE_V3_REQUEST");
    FoundationResourceIdentityV3 *identity =
        FoundationResourceIdentityFromJsonV3(context[@"identity"]);
    FoundationResourceFenceV3 *fence =
        FoundationResourceFenceFromJsonV3(context[candidate ? @"currentFence" : @"fence"]);
    if (candidate)
      [self admitCandidateIdentity:identity
                      currentFence:fence
                  transitionTicket:context[@"transitionTicket"]];
    @synchronized(self) {
      FIV3Guard lock;
      if (!candidate)
        return [self
            authorize:FoundationResourceAuthorizationCurrentV3
             identity:identity
                fence:fence
               ticket:nil
                 work:^id(FoundationResourceSessionScopeV3 *scope) {
                   for (NSString *domain in @[ @"debug", @"image", @"storage", @"network" ])
                     FIV3Require([scope enrollmentForDomain:domain] != nil,
                                 @"E_LIFECYCLE_NOT_READY");
                   NSMutableDictionary *head = [self head], *slot = [self coverage:head
                                                                             scope:scope];
                   FIV3Require(identity.generation >=
                                       FoundationResourceUIntV3(slot[@"startGeneration"], 0) &&
                                   identity.generation >
                                       FoundationResourceUIntV3(slot[@"retiredThrough"], -1) &&
                                   identity.generation > scope.producerClosedThrough,
                               @"E_IMAGE_V3_RETIRED");
                   return @{
                     @"status" : @"admitted",
                     @"coverageId" : slot[@"coverageId"],
                     @"headRevision" : head[@"revision"]
                   };
                 }];
      NSMutableDictionary *head = [self head];
      return @{
        @"status" : @"admitted",
        @"coverageId" : head[@"environments"][identity.environment][@"coverageId"],
        @"headRevision" : head[@"revision"]
      };
    }
  }
  FIV3Require([input[@"domain"] isEqual:@"image"], @"E_IMAGE_V3_REQUEST");
  if ([operation isEqual:@"begin"] || [operation isEqual:@"complete"]) {
    FoundationResourceExactV3(
        input,
        @[ @"protocolVersion", @"previousIdentity", @"currentFence", @"cleanupTicket", @"domain" ]);
    return [self cleanup:FoundationResourceIdentityFromJsonV3(input[@"previousIdentity"])
                   fence:FoundationResourceFenceFromJsonV3(input[@"currentFence"])
                  ticket:input[@"cleanupTicket"]
                   begin:[operation isEqual:@"begin"]];
  }
  if ([operation isEqual:@"inspect"]) {
    FoundationResourceExactV3(input, @[ @"protocolVersion", @"domain", @"fence", @"generation" ]);
    return [self observation:FoundationResourceFenceFromJsonV3(input[@"fence"])
                  generation:input[@"generation"]
                     compact:NO];
  }
  FoundationResourceExactV3(input, @[ @"protocolVersion", @"domain", @"fence" ]);
  FIV3Require([operation isEqual:@"compact"], @"E_IMAGE_V3_REQUEST");
  return [self observation:FoundationResourceFenceFromJsonV3(input[@"fence"])
                generation:nil
                   compact:YES];
}
- (NSString *)controlledFile:(NSString *)handle {
  FIV3Require(FIV3Regex(handle, @"^staging/[A-Za-z0-9_][A-Za-z0-9._/-]{0,1015}$"),
              @"E_IMAGE_V3_SOURCE");
  NSString *root = [FIV3Base() stringByAppendingPathComponent:@"foundation"], *file = root;
  FMCCheckDirectory(root, NO);
  NSArray *parts = [handle componentsSeparatedByString:@"/"];
  for (NSUInteger i = 0; i < parts.count; i++) {
    NSString *part = parts[i];
    FIV3Require(part.length && ![part isEqual:@"."] && ![part isEqual:@".."], @"E_IMAGE_V3_SOURCE");
    file = [file stringByAppendingPathComponent:part];
    struct stat st;
    FIV3Require(lstat(file.fileSystemRepresentation, &st) == 0 &&
                    ((i + 1 == parts.count && S_ISREG(st.st_mode)) ||
                     (i + 1 < parts.count && S_ISDIR(st.st_mode))),
                @"E_IMAGE_V3_SOURCE");
  }
  return file;
}
- (NSDictionary *)spec:(NSDictionary *)input task:(BOOL)task {
  NSMutableArray *keys = [@[
    @"protocolVersion", @"current", @"moduleId", @"sessionId", @"source", @"privacy", @"width",
    @"height"
  ] mutableCopy];
  if (task)
    [keys addObject:@"requestId"];
  if (input[@"cachePolicy"])
    [keys addObject:@"cachePolicy"];
  FoundationResourceExactV3(input, keys);
  FIV3Require(FoundationResourceUIntV3(input[@"protocolVersion"], 0) == 3, @"E_IMAGE_V3_REQUIRED");
  NSDictionary *current = input[@"current"];
  FoundationResourceExactV3(current, @[ @"protocolVersion", @"identity", @"fence" ]);
  FIV3Require(FoundationResourceUIntV3(current[@"protocolVersion"], 0) == 3);
  FoundationResourceIdentityV3 *identity =
      FoundationResourceIdentityFromJsonV3(current[@"identity"]);
  FoundationResourceFenceV3 *fence = FoundationResourceFenceFromJsonV3(current[@"fence"]);
  FIV3Require(FIV3Regex(input[@"moduleId"], @"^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$") &&
                  FIV3ID(input[@"sessionId"]) && (!task || FIV3ID(input[@"requestId"])),
              @"E_IMAGE_V3_REQUEST");
  int64_t width = FoundationResourceUIntV3(input[@"width"], 1),
          height = FoundationResourceUIntV3(input[@"height"], 1);
  FIV3Require(width <= 2048 && height <= 2048 && width * height <= 4194304, @"E_IMAGE_V3_REQUEST");
  NSString *privacy = input[@"privacy"], *policy = input[@"cachePolicy"] ?: @"default";
  FIV3Require(
      [@[ @"private", @"public" ] containsObject:privacy] &&
          [@[ @"default", @"refresh", @"cache-only", @"memory-only" ] containsObject:policy] &&
          (![privacy isEqual:@"private"] || identity.accountId != nil),
      @"E_IMAGE_V3_REQUEST");
  NSDictionary *source = input[@"source"];
  FIV3Require([source isKindOfClass:NSDictionary.class], @"E_IMAGE_V3_REQUEST");
  NSString *kind = source[@"kind"], *value;
  NSMutableArray *sourceKeys = [NSMutableArray arrayWithObject:@"kind"];
  if ([kind isEqual:@"remote"]) {
    [sourceKeys addObject:@"uri"];
    if (source[@"headers"])
      [sourceKeys addObject:@"headers"];
    if (source[@"authorizationIdentity"])
      [sourceKeys addObject:@"authorizationIdentity"];
    value = source[@"uri"];
  } else if ([kind isEqual:@"file"]) {
    [sourceKeys addObject:@"handle"];
    value = source[@"handle"];
  } else {
    FIV3Require([kind isEqual:@"asset"], @"E_IMAGE_V3_REQUEST");
    [sourceKeys addObject:@"name"];
    value = source[@"name"];
  }
  FoundationResourceExactV3(source, sourceKeys);
  FIV3Require([value isKindOfClass:NSString.class] && value.length > 0 && value.length <= 8192,
              @"E_IMAGE_V3_SOURCE");
  NSDictionary *headers = source[@"headers"] ?: @{};
  FIV3Require([headers isKindOfClass:NSDictionary.class] && headers.count <= 32,
              @"E_IMAGE_V3_REQUEST");
  NSMutableDictionary *lower = [NSMutableDictionary new];
  for (NSString *key in headers) {
    id v = headers[key];
    FIV3Require(FIV3Regex(key, @"^[A-Za-z0-9-]{1,128}$") && [v isKindOfClass:NSString.class] &&
                    [v length] <= 8192 &&
                    [v rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location ==
                        NSNotFound &&
                    !lower[key.lowercaseString],
                @"E_IMAGE_V3_REQUEST");
    lower[key.lowercaseString] = v;
  }
  id authorization = source[@"authorizationIdentity"] ?: @"";
  FIV3Require([authorization isKindOfClass:NSString.class] && [authorization length] <= 256,
              @"E_IMAGE_V3_REQUEST");
  if ([privacy isEqual:@"public"]) {
    FIV3Require(!lower[@"authorization"] && !lower[@"cookie"] && !lower[@"proxy-authorization"] &&
                    ![authorization length],
                @"E_IMAGE_V3_REQUEST");
  } else
    FIV3Require(
        [kind isEqual:@"remote"] && [authorization length] > 0 && [authorization length] <= 256 &&
            [authorization rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location ==
                NSNotFound,
        @"E_IMAGE_V3_REQUEST");
  if ([kind isEqual:@"remote"]) {
    NSURLComponents *url = [NSURLComponents componentsWithString:value];
    FIV3Require(url && url.host.length &&
                    FoundationImageAllowsSchemeHost(
                        url.scheme.lowercaseString, url.host.lowercaseString,
                        FoundationImageAcquireHostConfiguration().transportPolicy) &&
                    !url.user && !url.password && !url.fragment && value.length <= 4096 &&
                    [value rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]
                            .location == NSNotFound &&
                    [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location ==
                        NSNotFound,
                @"E_IMAGE_V3_SOURCE");
  } else if ([kind isEqual:@"asset"])
    FIV3Require([privacy isEqual:@"public"] && FIV3Regex(value, @"^[A-Za-z0-9_-]{1,128}$"),
                @"E_IMAGE_V3_SOURCE");
  // Validation is complete before the real producer registers its resource row.
  __block NSDictionary *spec;
  [self withCurrent:identity
      fence:fence
      module:input[@"moduleId"]
      validate:^(NSString *name) {
        if ([kind isEqual:@"file"])
          [self controlledFile:value];
        NSString *key = FMCHash(FoundationResourceJsonBytesV3(
            @[
              FoundationResourceIdentityJsonV3(identity), input[@"moduleId"], source, privacy,
              @(width), @(height), lower, authorization
            ],
            FIV3Limit));
        spec = @{
          @"identity3" : identity,
          @"fence3" : fence,
          @"namespace" : name,
          @"moduleId" : input[@"moduleId"],
          @"sessionId" : input[@"sessionId"],
          @"requestId" : task ? input[@"requestId"] : @"query",
          @"privacy" : privacy,
          @"cachePolicy" : policy,
          @"kind" : kind,
          @"value" : value,
          @"headers" : lower,
          @"width" : @(width),
          @"height" : @(height),
          @"key" : key
        };
      }
      work:^id(NSString *name) {
        return nil;
      }];
  return spec;
}
- (NSString *)disk:(NSDictionary *)spec create:(BOOL)create {
  NSString *directory = FIV3Directory(spec[@"namespace"], create);
  NSString *name = [NSString stringWithFormat:@"%@-%@.img", spec[@"privacy"], spec[@"key"]];
  return [directory stringByAppendingPathComponent:name];
}
- (BOOL)freshDisk:(NSString *)file {
  struct stat st;
  if (lstat(file.fileSystemRepresentation, &st) != 0) {
    FIV3Require(errno == ENOENT);
    return NO;
  }
  FIV3Require(S_ISREG(st.st_mode) && st.st_nlink == 1 && st.st_uid == geteuid(),
              @"E_IMAGE_V3_PATH");
  return st.st_size > 0 && st.st_size <= FIV3Encoded &&
         (NSDate.date.timeIntervalSince1970 - st.st_mtimespec.tv_sec) < 300;
}
- (NSData *)readFile:(NSString *)file {
  int fd = open(file.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  FIV3Require(fd >= 0, @"E_IMAGE_V3_SOURCE");
  @try {
    struct stat st;
    FIV3Require(fstat(fd, &st) == 0 && S_ISREG(st.st_mode) && st.st_size > 0 &&
                    st.st_size <= FIV3Encoded,
                @"E_IMAGE_TOO_LARGE");
    NSMutableData *data = [NSMutableData dataWithLength:(NSUInteger)st.st_size];
    NSUInteger offset = 0;
    while (offset < data.length) {
      ssize_t count = read(fd, (char *)data.mutableBytes + offset, data.length - offset);
      FIV3Require(count > 0);
      offset += count;
    }
    char extra;
    FIV3Require(read(fd, &extra, 1) == 0, @"E_IMAGE_TOO_LARGE");
    return data;
  } @finally {
    close(fd);
  }
}
- (void)pin:(NSDictionary *)spec file:(NSString *)temporary add:(BOOL)add {
  [self withSpec:spec
            work:^id(NSString *name) {
              NSMutableDictionary *head = [self head], *row = [self row:head
                                                               identity:spec[@"identity3"]];
              FIV3Require(row && [row[@"status"] isEqual:@"prepared"]);
              NSMutableArray *files = row[@"payload"][@"temporaryFiles"];
              NSString *path = [name stringByAppendingPathComponent:temporary];
              if (add) {
                FIV3Require(files.count < 256 && ![files containsObject:path]);
                [files addObject:path];
              } else
                [files removeObject:path];
              FIV3Save(head);
              return nil;
            }];
}
- (void)reserveDisk:(NSString *)directory {
  NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:directory error:nil];
  FIV3Require(names != nil);
  NSMutableArray *files = [NSMutableArray new];
  uint64_t total = 0;
  for (NSString *name in names) {
    NSString *file = [directory stringByAppendingPathComponent:name];
    struct stat st;
    FIV3Require(lstat(file.fileSystemRepresentation, &st) == 0 && S_ISREG(st.st_mode) &&
                st.st_nlink == 1);
    if (FIV3Regex(name, @"^((public|private)-)?[a-f0-9]{64}\\.img$")) {
      FIV3Require(st.st_size >= 0 && st.st_size <= FIV3Encoded);
      total += st.st_size;
      [files addObject:@{
        @"path" : file,
        @"date" : @(st.st_mtimespec.tv_sec),
        @"size" : @(st.st_size)
      }];
    } else
      FIV3Require(FIV3Regex(name, @"^\\.incoming-[A-Fa-f0-9-]{36}$"));
  }
  [files sortUsingDescriptors:@[ [NSSortDescriptor sortDescriptorWithKey:@"date" ascending:YES] ]];
  for (NSDictionary *file in files) {
    if (total + FIV3Encoded <= 64 * 1024 * 1024)
      break;
    FIV3Require(unlink([file[@"path"] fileSystemRepresentation]) == 0);
    total -= [file[@"size"] unsignedLongLongValue];
  }
  FIV3Require(total + FIV3Encoded <= 64 * 1024 * 1024);
  FMCSync(directory);
}
- (UIImage *)decode:(NSData *)bytes spec:(NSDictionary *)spec cost:(NSUInteger *)cost {
  FIV3Require(bytes.length > 0 && bytes.length <= FIV3Encoded, @"E_IMAGE_TOO_LARGE");
  CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)bytes, nullptr);
  @try {
    FIV3Require(source != nullptr, @"E_IMAGE_DECODE");
    NSString *type = (__bridge NSString *)CGImageSourceGetType(source);
    NSDictionary *info = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, nullptr));
    uint64_t width = [info[(__bridge NSString *)kCGImagePropertyPixelWidth] unsignedLongLongValue],
             height =
                 [info[(__bridge NSString *)kCGImagePropertyPixelHeight] unsignedLongLongValue];
    FIV3Require([@[ @"public.png", @"public.jpeg" ] containsObject:type] &&
                    CGImageSourceGetCount(source) == 1 && width > 0 && height > 0 &&
                    width <= 32768 && height <= 32768 && width * height <= 33554432,
                @"E_IMAGE_DECODE");
    NSDictionary *options = @{
      (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways : @YES,
      (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform : @YES,
      (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize :
          @(MAX([spec[@"width"] intValue], [spec[@"height"] intValue])),
      (__bridge NSString *)kCGImageSourceShouldCacheImmediately : @YES
    };
    CGImageRef image =
        CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)options);
    FIV3Require(image != nullptr, @"E_IMAGE_DECODE");
    *cost = CGImageGetBytesPerRow(image) * CGImageGetHeight(image);
    UIImage *result = [UIImage imageWithCGImage:image];
    CGImageRelease(image);
    FIV3Require(*cost <= 16 * 1024 * 1024, @"E_IMAGE_TOO_LARGE");
    return result;
  } @finally {
    if (source)
      CFRelease(source);
  }
}
- (void)refreshViews {
  dispatch_async(dispatch_get_main_queue(), ^{
    @synchronized(self) {
      for (UIImageView *view in self.views)
        [self renderView:view binding:[self.bindings objectForKey:view]];
    }
  });
}
- (void)grant:(FIV3Task *)task entry:(NSDictionary *)entry cache:(NSString *)location {
  [self withSpec:task.spec
            work:^id(NSString *name) {
              FIV3Require(!task.terminal, @"E_IMAGE_CANCELLED");
              while (self.grants.count >= 64) {
                NSString *old = self.grantOrder.firstObject;
                [self.grants removeObjectForKey:old];
                [self.grantOrder removeObjectAtIndex:0];
                [self refreshViews];
              }
              NSString *token = NSUUID.UUID.UUIDString;
              self.grants[token] = @{@"spec" : entry[@"spec"], @"image" : entry[@"image"]};
              [self.grantOrder addObject:token];
              UIImage *image = entry[@"image"];
              [self finish:task
                     error:nil
                    result:@{
                      @"token" : token,
                      @"width" : @(image.size.width),
                      @"height" : @(image.size.height),
                      @"cache" : location,
                      @"durationMs" : @((NSDate.date.timeIntervalSince1970 - task.started) * 1000)
                    }];
              return nil;
            }];
}
- (void)publish:(FIV3Task *)task bytes:(NSData *)bytes location:(NSString *)location {
  @synchronized(self) {
    if (task.terminal)
      return;
  }
  NSUInteger cost = 0;
  UIImage *image = [self decode:bytes spec:task.spec cost:&cost];
  [self
      withSpec:task.spec
          work:^id(NSString *name) {
            FIV3Require(!task.terminal, @"E_IMAGE_CANCELLED");
            NSDictionary *spec = task.spec;
            [self forget:spec[@"key"]];
            NSUInteger total = 0;
            for (NSDictionary *entry in self.cache.allValues)
              total += [entry[@"cost"] unsignedIntegerValue];
            while (total + cost > 32 * 1024 * 1024 && self.order.count) {
              NSString *key = self.order.firstObject;
              total -= [self.cache[key][@"cost"] unsignedIntegerValue];
              [self forget:key];
            }
            NSMutableDictionary *safe = [spec mutableCopy];
            [safe removeObjectsForKeys:@[ @"headers", @"value" ]];
            NSDictionary *entry = @{
              @"spec" : safe,
              @"image" : image,
              @"cost" : @(cost),
              @"expires" : @(NSDate.date.timeIntervalSince1970 + 300),
              @"cacheable" : @(!task.noStore)
            };
            if (!task.noStore && ![spec[@"cachePolicy"] isEqual:@"memory-only"] &&
                ![location isEqual:@"disk"] && [spec[@"kind"] isEqual:@"remote"]) {
              NSData *sanitized = UIImagePNGRepresentation(image);
              FIV3Require(sanitized.length > 0 && sanitized.length <= FIV3Encoded,
                          @"E_IMAGE_TOO_LARGE");
              NSString *file = [self disk:spec create:YES],
                       *directory = file.stringByDeletingLastPathComponent,
                       *temp = [@".incoming-" stringByAppendingString:NSUUID.UUID.UUIDString];
              [self reserveDisk:directory];
              [self pin:spec file:temp add:YES];
              NSString *path = [directory stringByAppendingPathComponent:temp];
              @try {
                int fd = open(path.fileSystemRepresentation,
                              O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
                FIV3Require(fd >= 0, @"E_IMAGE_V3_DISK");
                @try {
                  NSUInteger at = 0;
                  while (at < sanitized.length) {
                    ssize_t count = write(fd, (char *)sanitized.bytes + at, sanitized.length - at);
                    FIV3Require(count > 0, @"E_IMAGE_V3_DISK");
                    at += count;
                  }
                  FIV3Require(fsync(fd) == 0, @"E_IMAGE_V3_DISK");
                } @finally {
                  close(fd);
                }
                FIV3Require(rename(path.fileSystemRepresentation, file.fileSystemRepresentation) ==
                                0,
                            @"E_IMAGE_V3_DISK");
                FMCSync(directory);
              } @finally {
                struct stat st;
                if (lstat(path.fileSystemRepresentation, &st) == 0) {
                  FIV3Require(S_ISREG(st.st_mode) && unlink(path.fileSystemRepresentation) == 0);
                  FMCSync(directory);
                }
                [self pin:spec file:temp add:NO];
              }
            }
            self.cache[spec[@"key"]] = entry;
            [self.order addObject:spec[@"key"]];
            [self grant:task entry:entry cache:location];
            return nil;
          }];
}
- (NSString *)errorCode:(NSException *)error {
  return FIV3Regex(error.name, @"^E_[A-Z0-9_]+$") ? error.name : @"E_IMAGE_V3_UNAVAILABLE";
}
- (void)loadSpec:(NSDictionary *)spec
         resolve:(RCTPromiseResolveBlock)resolve
          reject:(RCTPromiseRejectBlock)reject {
  FIV3Task *task = [FIV3Task new];
  task.spec = spec;
  task.resolve = resolve;
  task.reject = reject;
  task.bytes = [NSMutableData new];
  task.started = NSDate.date.timeIntervalSince1970;
  @synchronized(self) {
    FIV3Require(!_tasks[spec[@"requestId"]] && ![_retired containsObject:spec[@"requestId"]],
                @"E_IMAGE_DUPLICATE");
    FIV3Require(_tasks.count < 4, @"E_IMAGE_BUSY");
    _tasks[spec[@"requestId"]] = task;
  }
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    @try {
      [self withSpec:spec
                work:^id(NSString *name) {
                  FIV3Require(!task.terminal, @"E_IMAGE_CANCELLED");
                  NSDictionary *entry = self.cache[spec[@"key"]];
                  if (entry && [entry[@"cacheable"] boolValue] &&
                      [entry[@"expires"] doubleValue] > NSDate.date.timeIntervalSince1970 &&
                      ![spec[@"cachePolicy"] isEqual:@"refresh"])
                    [self grant:task entry:entry cache:@"memory"];
                  return nil;
                }];
      if (task.terminal)
        return;
      __block NSData *data = nil;
      if (![@[ @"refresh", @"memory-only" ] containsObject:spec[@"cachePolicy"]])
        [self withSpec:spec
                  work:^id(NSString *name) {
                    NSString *file = [self disk:spec create:NO];
                    if ([self freshDisk:file])
                      data = [self readFile:file];
                    return nil;
                  }];
      if (data) {
        [self publish:task bytes:data location:@"disk"];
        return;
      }
      FIV3Require(![spec[@"cachePolicy"] isEqual:@"cache-only"], @"E_IMAGE_CACHE_MISS");
      if (![spec[@"kind"] isEqual:@"remote"]) {
        [self withSpec:spec
                  work:^id(NSString *name) {
                    FIV3Require(!task.terminal, @"E_IMAGE_CANCELLED");
                    NSString *file;
                    if ([spec[@"kind"] isEqual:@"file"])
                      file = [self controlledFile:spec[@"value"]];
                    else {
                      file = [NSBundle.mainBundle pathForResource:spec[@"value"] ofType:nil];
                      if (!file)
                        file = [NSBundle.mainBundle pathForResource:spec[@"value"] ofType:@"png"];
                      FIV3Require(file != nil, @"E_IMAGE_ASSET");
                    }
                    data = [self readFile:file];
                    return nil;
                  }];
        [self publish:task bytes:data location:@"local"];
        return;
      }
      [self withSpec:spec
                work:^id(NSString *name) {
                  FIV3Require(!task.terminal, @"E_IMAGE_CANCELLED");
                  NSMutableURLRequest *request =
                      [NSMutableURLRequest requestWithURL:[NSURL URLWithString:spec[@"value"]]];
                  request.cachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
                  [request setValue:@"no-store" forHTTPHeaderField:@"Cache-Control"];
                  for (NSString *key in spec[@"headers"])
                    [request setValue:spec[@"headers"][key] forHTTPHeaderField:key];
                  task.network = [self.session dataTaskWithRequest:request];
                  [task.network resume];
                  return nil;
                }];
    } @catch (NSException *error) {
      [self finish:task error:[self errorCode:error] result:nil];
    } @finally {
      if (!task.network)
        @synchronized(self) {
          [self.tasks removeObjectForKey:spec[@"requestId"]];
        }
    }
  });
}
- (FIV3Task *)taskForNetwork:(NSURLSessionTask *)network {
  @synchronized(self) {
    for (FIV3Task *task in _tasks.allValues)
      if (task.network == network)
        return task;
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
              dataTask:(NSURLSessionDataTask *)network
    didReceiveResponse:(NSURLResponse *)response
     completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
  FIV3Task *task = [self taskForNetwork:network];
  if (!task || task.terminal) {
    completionHandler(NSURLSessionResponseCancel);
    return;
  }
  @try {
    FIV3Require([response isKindOfClass:NSHTTPURLResponse.class] &&
                    [(NSHTTPURLResponse *)response statusCode] == 200 &&
                    response.expectedContentLength <= FIV3Encoded,
                @"E_IMAGE_HTTP");
    NSString *control = [(NSHTTPURLResponse *)response valueForHTTPHeaderField:@"Cache-Control"];
    for (NSString *directive in [control componentsSeparatedByString:@","])
      if ([[[[directive componentsSeparatedByString:@"="] firstObject]
              stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet]
              caseInsensitiveCompare:@"no-store"] == NSOrderedSame)
        task.noStore = YES;
    [self withSpec:task.spec
              work:^id(NSString *name) {
                FIV3Require(!task.terminal, @"E_IMAGE_CANCELLED");
                if (task.noStore && ![task.spec[@"cachePolicy"] isEqual:@"memory-only"]) {
                  NSString *file = [self disk:task.spec create:NO];
                  struct stat st;
                  if (lstat(file.fileSystemRepresentation, &st) == 0) {
                    FIV3Require(S_ISREG(st.st_mode) && st.st_nlink == 1 &&
                                unlink(file.fileSystemRepresentation) == 0);
                    FMCSync(file.stringByDeletingLastPathComponent);
                  } else
                    FIV3Require(errno == ENOENT);
                }
                return nil;
              }];
    completionHandler(NSURLSessionResponseAllow);
  } @catch (NSException *error) {
    [self finish:task error:[self errorCode:error] result:nil];
    completionHandler(NSURLSessionResponseCancel);
  }
}
- (void)URLSession:(NSURLSession *)session
          dataTask:(NSURLSessionDataTask *)network
    didReceiveData:(NSData *)data {
  FIV3Task *task = [self taskForNetwork:network];
  if (!task || task.terminal)
    return;
  @try {
    [self withSpec:task.spec
              work:^id(NSString *name) {
                FIV3Require(!task.terminal, @"E_IMAGE_CANCELLED");
                FIV3Require(task.bytes.length + data.length <= FIV3Encoded, @"E_IMAGE_TOO_LARGE");
                [task.bytes appendData:data];
                return nil;
              }];
  } @catch (NSException *error) {
    [network cancel];
    [self finish:task error:[self errorCode:error] result:nil];
  }
}
- (void)URLSession:(NSURLSession *)session
                    task:(NSURLSessionTask *)network
    didCompleteWithError:(NSError *)error {
  FIV3Task *task = [self taskForNetwork:network];
  if (!task)
    return;
  @try {
    if (task.terminal)
      return;
    if (error) {
      [self finish:task
             error:error.code == NSURLErrorCancelled  ? @"E_IMAGE_CANCELLED"
                   : error.code == NSURLErrorTimedOut ? @"E_IMAGE_TIMEOUT"
                                                      : @"E_IMAGE_CONNECTION"
            result:nil];
      return;
    }
    [self publish:task bytes:task.bytes location:@"network"];
  } @catch (NSException *failure) {
    [self finish:task error:[self errorCode:failure] result:nil];
  } @finally {
    @synchronized(self) {
      [self.tasks removeObjectForKey:task.spec[@"requestId"]];
    }
  }
}
- (BOOL)binding:(NSDictionary *)binding matches:(NSDictionary *)spec {
  FoundationResourceIdentityV3 *identity = spec[@"identity3"];
  return [binding[@"moduleId"] isEqual:spec[@"moduleId"]] &&
         [binding[@"sessionId"] isEqual:spec[@"sessionId"]] &&
         [binding[@"appId"] isEqual:identity.appId] &&
         [binding[@"environment"] isEqual:identity.environment] &&
         [binding[@"accountId"] isEqual:identity.accountId ?: NSNull.null] &&
         FoundationResourceUIntV3(binding[@"accountGeneration"], 0) == identity.generation;
}
- (void)renderView:(UIImageView *)view binding:(NSDictionary *)binding {
  @synchronized(self) {
    [_views addObject:view];
    if (binding)
      [_bindings setObject:[binding copy] forKey:view];
    else
      [_bindings removeObjectForKey:view];
    @try {
      NSDictionary *grant = binding ? _grants[binding[@"token"]] : nil;
      if (!grant) {
        view.image = nil;
        return;
      }
      NSDictionary *spec = grant[@"spec"];
      FIV3Require([self binding:binding matches:spec], @"E_IMAGE_V3_BINDING");
      [self withSpec:spec
                work:^id(NSString *name) {
                  view.image = grant[@"image"];
                  return nil;
                }];
    } @catch (NSException *error) {
      view.image = nil;
    }
  }
}
- (void)clear:(NSDictionary *)input {
  FoundationResourceExactV3(
      input, @[ @"protocolVersion", @"current", @"moduleId", @"sessionId", @"scope" ]);
  FIV3Require(FoundationResourceUIntV3(input[@"protocolVersion"], 0) == 3 &&
                  FIV3ID(input[@"sessionId"]),
              @"E_IMAGE_V3_REQUEST");
  NSString *privacy = [input[@"scope"] isEqual:@"account"] ? @"private" : @"public";
  FIV3Require([@[ @"account", @"public" ] containsObject:input[@"scope"]], @"E_IMAGE_V3_REQUEST");
  NSDictionary *current = input[@"current"];
  FoundationResourceExactV3(current, @[ @"protocolVersion", @"identity", @"fence" ]);
  FIV3Require(FoundationResourceUIntV3(current[@"protocolVersion"], 0) == 3);
  FoundationResourceIdentityV3 *identity =
      FoundationResourceIdentityFromJsonV3(current[@"identity"]);
  FoundationResourceFenceV3 *fence = FoundationResourceFenceFromJsonV3(current[@"fence"]);
  [self withCurrent:identity
              fence:fence
             module:input[@"moduleId"]
           validate:nil
               work:^id(NSString *name) {
                 for (FIV3Task *task in self.tasks.allValues.copy)
                   if ([task.spec[@"identity3"] isEqual:identity] &&
                       [task.spec[@"privacy"] isEqual:privacy]) {
                     [task.network cancel];
                     [self finish:task error:@"E_IMAGE_CANCELLED" result:nil];
                   }
                 for (NSString *key in self.cache.allKeys.copy)
                   if ([self.cache[key][@"spec"][@"identity3"] isEqual:identity] &&
                       [self.cache[key][@"spec"][@"privacy"] isEqual:privacy])
                     [self forget:key];
                 for (NSString *token in self.grants.allKeys.copy)
                   if ([self.grants[token][@"spec"][@"identity3"] isEqual:identity] &&
                       [self.grants[token][@"spec"][@"privacy"] isEqual:privacy]) {
                     [self.grants removeObjectForKey:token];
                     [self.grantOrder removeObject:token];
                   }
                 NSString *directory = FIV3Directory(name, NO);
                 struct stat st;
                 if (lstat(directory.fileSystemRepresentation, &st) == 0) {
                   FIV3Require(S_ISDIR(st.st_mode));
                   NSArray *files =
                       [NSFileManager.defaultManager contentsOfDirectoryAtPath:directory error:nil];
                   FIV3Require(files != nil);
                   for (NSString *file in files) {
                     NSString *path = [directory stringByAppendingPathComponent:file];
                     FIV3Require(lstat(path.fileSystemRepresentation, &st) == 0 &&
                                 S_ISREG(st.st_mode) && st.st_nlink == 1);
                     if (FIV3Regex(file, [NSString stringWithFormat:@"^%@-[a-f0-9]{64}\\.img$",
                                                                    privacy]) ||
                         ([privacy isEqual:@"private"] && [name hasPrefix:@"image-v2/"] &&
                          FIV3Regex(file, @"^[a-f0-9]{64}\\.img$")))
                       FIV3Require(unlink(path.fileSystemRepresentation) == 0);
                   }
                   FMCSync(directory);
                 } else
                   FIV3Require(errno == ENOENT);
                 return nil;
               }];
}
- (void)operation:(NSString *)operation
            input:(NSDictionary *)input
          resolve:(RCTPromiseResolveBlock)resolve
           reject:(RCTPromiseRejectBlock)reject {
  @try {
    if ([@[ @"capabilities", @"admit", @"begin", @"complete", @"inspect", @"compact" ]
            containsObject:operation]) {
      NSMutableDictionary *result = [[self lifecycle:operation input:input] mutableCopy];
      for (NSString *key in input)
        if (!result[key])
          result[key] = input[key];
      resolve(result);
      return;
    }
    if ([operation isEqual:@"load"]) {
      [self loadSpec:[self spec:input task:YES] resolve:resolve reject:reject];
      return;
    }
    if ([operation isEqual:@"query"]) {
      NSDictionary *spec = [self spec:input task:NO];
      id result = [self
          withSpec:spec
              work:^id(NSString *name) {
                NSDictionary *entry = self.cache[spec[@"key"]];
                NSString *cache =
                    entry && [entry[@"cacheable"] boolValue] &&
                            [entry[@"expires"] doubleValue] > NSDate.date.timeIntervalSince1970
                        ? @"memory"
                        : (![spec[@"cachePolicy"] isEqual:@"memory-only"] &&
                                   [self freshDisk:[self disk:spec create:NO]]
                               ? @"disk"
                               : @"none");
                return @{@"cache" : cache};
              }];
      resolve(result);
      return;
    }
    if ([operation isEqual:@"clear"]) {
      [self clear:input];
      dispatch_async(dispatch_get_main_queue(), ^{
        @try {
          @synchronized(self) {
            for (UIImageView *view in self.views)
              [self renderView:view binding:[self.bindings objectForKey:view]];
          }
          resolve(nil);
        } @catch (NSException *error) {
          reject(@"E_IMAGE_VIEW_CLEAR", @"Image clearing unavailable", nil);
        }
      });
      return;
    }
    if ([operation isEqual:@"inspectToken"]) {
      @synchronized(self) {
        NSDictionary *grant = _grants[input[@"token"]];
        BOOL valid = NO;
        if (grant && [self binding:input matches:grant[@"spec"]]) {
          [self withSpec:grant[@"spec"]
                    work:^id(NSString *name) {
                      return nil;
                    }];
          valid = YES;
        }
        resolve(@{@"valid" : @(valid)});
      }
      return;
    }
    FIV3Require(FIV3ID(input[@"moduleId"]) && FIV3ID(input[@"sessionId"]), @"E_IMAGE_OWNER");
    @synchronized(self) {
      if ([operation isEqual:@"cancel"]) {
        FIV3Task *task = _tasks[input[@"requestId"]];
        if (!task) {
          resolve(@NO);
          return;
        }
        FIV3Require([task.spec[@"moduleId"] isEqual:input[@"moduleId"]] &&
                        [task.spec[@"sessionId"] isEqual:input[@"sessionId"]],
                    @"E_IMAGE_OWNER");
        [task.network cancel];
        [self finish:task error:@"E_IMAGE_CANCELLED" result:nil];
        resolve(@YES);
        return;
      }
      FIV3Require([operation isEqual:@"release"], @"E_IMAGE_V3_REQUIRED");
      for (FIV3Task *task in _tasks.allValues.copy)
        if ([task.spec[@"moduleId"] isEqual:input[@"moduleId"]] &&
            [task.spec[@"sessionId"] isEqual:input[@"sessionId"]]) {
          [task.network cancel];
          [self finish:task error:@"E_IMAGE_CANCELLED" result:nil];
        }
      for (NSString *token in _grants.allKeys.copy)
        if ([_grants[token][@"spec"][@"moduleId"] isEqual:input[@"moduleId"]] &&
            [_grants[token][@"spec"][@"sessionId"] isEqual:input[@"sessionId"]]) {
          [_grants removeObjectForKey:token];
          [_grantOrder removeObject:token];
        }
      [self refreshViews];
      resolve(nil);
    }
  } @catch (NSException *error) {
    reject([self errorCode:error], @"Image V3 operation unavailable", nil);
  }
}
- (void)invalidateRuntime {
  @synchronized(self) {
    for (FIV3Task *task in _tasks.allValues.copy) {
      [task.network cancel];
      [self finish:task error:@"E_IMAGE_CANCELLED" result:nil];
    }
    [_cache removeAllObjects];
    [_order removeAllObjects];
    [_grants removeAllObjects];
    [_grantOrder removeAllObjects];
    [self refreshViews];
  }
}
@end
