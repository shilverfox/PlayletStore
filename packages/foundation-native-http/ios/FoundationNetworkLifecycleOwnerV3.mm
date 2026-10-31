#import "FoundationNetworkLifecycleOwnerV3Internal.h"
#import <FoundationNativeStorage/FoundationRecoverableMetadataCommit.h>
#import <Security/Security.h>
#include <sys/file.h>
#include <atomic>
void FNN3Require(BOOL ok, NSString *code) {
  if (!ok)
    @throw [NSException exceptionWithName:@"FoundationNetworkV3" reason:code userInfo:nil];
}
NSString *FNN3Error(NSException *e) {
  return FNN3Matches(e.reason, @"^E_[A-Z0-9_]+$") ? e.reason : @"E_NETWORK_V3_STATE";
}
BOOL FNN3Matches(id value, NSString *pattern) {
  if (![value isKindOfClass:NSString.class])
    return NO;
  NSRange r = [value rangeOfString:pattern options:NSRegularExpressionSearch];
  return r.location == 0 && r.length == [value length];
}
void FNN3Sync(NSString *path) {
  int fd = open(path.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  FNN3Require(fd >= 0, @"E_NETWORK_V3_IO");
  @try {
    struct stat st;
    FNN3Require(fstat(fd, &st) == 0 && S_ISDIR(st.st_mode) && fsync(fd) == 0, @"E_NETWORK_V3_IO");
  } @finally {
    close(fd);
  }
}
static NSData *FNN3Bytes(id value) {
  return FoundationResourceJsonBytesV3(value, 1048576);
}
static NSString *FNN3JSON(id value) {
  return [[NSString alloc] initWithData:FNN3Bytes(value) encoding:NSUTF8StringEncoding];
}
static NSString *FNN3Key(FoundationResourceIdentityV3 *identity) {
  return FMCHash(FNN3Bytes(FoundationResourceIdentityJsonV3(identity)));
}
static NSString *FNN3Hash(NSString *text) {
  return FMCHash([text dataUsingEncoding:NSUTF8StringEncoding]);
}
static NSString *FNN3Root(void) {
  NSString *base = FMCCanonicalContainerBase(
      NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
          .firstObject);
  NSString *root = [base stringByAppendingPathComponent:@"foundation-network-v3"];
  if (mkdir(root.fileSystemRepresentation, 0700) != 0)
    FNN3Require(errno == EEXIST, @"E_NETWORK_V3_PATH");
  FMCCheckDirectory(root, NO);
  struct stat st;
  FNN3Require(lstat(root.fileSystemRepresentation, &st) == 0 && st.st_uid == geteuid() &&
                  (st.st_mode & 0777) == 0700,
              @"E_NETWORK_V3_PATH");
  FNN3Require([[NSURL fileURLWithPath:root] setResourceValue:@YES
                                                      forKey:NSURLIsExcludedFromBackupKey
                                                       error:nil],
              @"E_NETWORK_V3_IO");
  return root;
}
static void FNN3Mkdir(NSString *path) {
  if (mkdir(path.fileSystemRepresentation, 0700) != 0)
    FNN3Require(errno == EEXIST, @"E_NETWORK_V3_IO");
  FMCCheckDirectory(path, NO);
  struct stat st;
  FNN3Require(lstat(path.fileSystemRepresentation, &st) == 0 && st.st_uid == geteuid() &&
                  (st.st_mode & 0777) == 0700,
              @"E_NETWORK_V3_PATH");
  FNN3Sync(path.stringByDeletingLastPathComponent);
}
static int FNN3Open(NSString *path, BOOL create, BOOL writable) {
  int fd = open(path.fileSystemRepresentation,
                (writable ? O_RDWR : O_RDONLY) | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC |
                    (create ? O_CREAT : 0),
                0600);
  if (fd < 0) {
    FNN3Require(!create && errno == ENOENT, @"E_NETWORK_V3_IO");
    return -1;
  }
  struct stat st, named;
  BOOL good = fstat(fd, &st) == 0 && lstat(path.fileSystemRepresentation, &named) == 0 &&
              S_ISREG(st.st_mode) && st.st_uid == geteuid() && st.st_nlink == 1 &&
              !(st.st_mode & 0077) && st.st_dev == named.st_dev && st.st_ino == named.st_ino;
  if (!good) {
    close(fd);
    FNN3Require(NO, @"E_NETWORK_V3_PATH");
  }
  return fd;
}
static NSDictionary *FNN3ModeQuery(void) {
  return @{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService :
        [@"foundation.network.v3." stringByAppendingString:NSBundle.mainBundle.bundleIdentifier],
    (__bridge id)kSecAttrAccount : @"managed",
    (__bridge id)kSecAttrSynchronizable : @NO
  };
}
@interface FNN3Flight ()
@property(copy) dispatch_block_t releaseWork;
@end
@implementation FNN3Flight
- (void)close {
  dispatch_block_t release;
  @synchronized(self) {
    release = _releaseWork;
    _releaseWork = nil;
  }
  if (release)
    release();
}
- (void)dealloc {
  [self close];
}
@end
@implementation FNN3Job
@end
@interface FoundationNetworkTransferV3 ()
@property(nonatomic, copy, readwrite) NSString *handle;
@property(nonatomic, readwrite) uint64_t size;
@property(nonatomic, copy, readwrite) NSString *sha256;
@end
@implementation FoundationNetworkTransferV3
@end
@interface FoundationNetworkTransferInfoV3 ()
@property(nonatomic, readwrite) uint64_t size;
@property(nonatomic, copy, readwrite) NSString *sha256;
@property(nonatomic, copy) dispatch_block_t check;
@property(nonatomic, copy) id (^publish)(id (^)(void));
@end
@implementation FoundationNetworkTransferInfoV3
- (void)checkpoint {
  FNN3Require(_check != nil, @"E_NETWORK_TRANSFER_UNAVAILABLE");
  _check();
}
- (id)withLivePublication:(id (^)(void))work {
  FNN3Require(_publish != nil, @"E_NETWORK_TRANSFER_UNAVAILABLE");
  return _publish(work);
}
@end
@interface FNN3TransferRetirement ()
@property(nonatomic, copy) void (^observe)(void (^)(NSException *));
@end
@implementation FNN3TransferRetirement
- (void)whenSettled:(void (^)(NSException *))completed {
  _observe(completed);
}
@end
@interface FNN3Shared : NSObject
@property int fd;
@property NSUInteger references;
@property FoundationResourceIdentityV3 *identity;
@end
@implementation FNN3Shared
@end
@interface FNN3Grant : NSObject {
  std::atomic<bool> _revokedFlag;
}
@property FoundationResourceIdentityV3 *identity;
@property FoundationResourceFenceV3 *fence;
@property NSString *module;
@property NSString *path;
@property uint64_t size;
@property NSString *digestHex;
@property(nonatomic) BOOL revoked;
@property NSUInteger borrowers;
@property BOOL retirementDurable;
@property(nonatomic, strong) NSException *retirementFailure;
@property(nonatomic, strong) NSMutableArray *settlementWaiters;
@end
static void FNN3CompleteGrant(FNN3Grant *grant) {
  if (grant.retirementFailure || grant.revoked && grant.retirementDurable && grant.borrowers == 0) {
    NSArray *callbacks = [grant.settlementWaiters copy];
    [grant.settlementWaiters removeAllObjects];
    for (void (^callback)(NSException *) in callbacks)
      callback(grant.retirementFailure);
  }
}
@implementation FNN3Grant
- (BOOL)revoked {
  return _revokedFlag.load(std::memory_order_acquire);
}
- (void)setRevoked:(BOOL)value {
  @synchronized(self) {
    _revokedFlag.store(value, std::memory_order_release);
  }
}
@end
@interface FNN3Input : NSInputStream
@property int fd;
@property FNN3Flight *flight;
@property FNN3Grant *grant;
@property FoundationNetworkLifecycleOwnerV3 *owner;
@property BOOL closed;
@property(nonatomic, copy) void (^borrowClosed)(NSException *);
@end
@implementation FNN3Input
- (void)open {
}
- (NSInteger)read:(uint8_t *)buffer maxLength:(NSUInteger)length {
  if (_closed || _grant.revoked) {
    errno = ECANCELED;
    return -1;
  }
  ssize_t n;
  do {
    n = read(_fd, buffer, length);
  } while (n < 0 && errno == EINTR);
  return n;
}
- (BOOL)getBuffer:(uint8_t **)buffer length:(NSUInteger *)len {
  return NO;
}
- (BOOL)hasBytesAvailable {
  return !_closed;
}
- (NSStreamStatus)streamStatus {
  return _closed ? NSStreamStatusClosed : NSStreamStatusOpen;
}
- (NSError *)streamError {
  return [NSError errorWithDomain:@"FoundationNetworkV3" code:ECANCELED userInfo:nil];
}
- (void)close {
  FNN3Flight *flight;
  NSException *error = nil;
  void (^borrowClosed)(NSException *);
  @synchronized(self) {
    if (_closed)
      return;
    _closed = YES;
    if (_fd >= 0) {
      if (close(_fd) != 0)
        error = [NSException exceptionWithName:@"FoundationNetwork"
                                        reason:@"E_NETWORK_TRANSFER_CLOSE"
                                      userInfo:nil];
      _fd = -1;
    }
    flight = _flight;
    _flight = nil;
    borrowClosed = _borrowClosed;
    _borrowClosed = nil;
  }
  @try {
    [flight close];
  } @catch (NSException *e) {
    if (!error)
      error = e;
  }
  if (borrowClosed)
    borrowClosed(error);
  if (error)
    @throw error;
}
- (void)dealloc {
  @try {
    [self close];
  } @catch (NSException *e) {
  }
}

@end
@interface FoundationNetworkLifecycleOwnerV3 ()
@property(atomic, copy) NSSet<FoundationResourceIdentityV3 *> *revokedSnapshot;
@end
@implementation FoundationNetworkLifecycleOwnerV3 {
  id<FoundationNetworkSessionProviderV3> _provider;
  NSHashTable<id<FoundationNetworkRuntimeV3>> *_runtimes;
  NSMutableDictionary<NSString *, FNN3Shared *> *_shared;
  NSMutableDictionary<NSString *, FNN3Grant *> *_handles;
  NSMutableDictionary<NSString *, NSDictionary *> *_reservations;
  NSMutableSet<FoundationResourceIdentityV3 *> *_revoked;
  NSThread *_lockedThread;
  NSUInteger _depth;
  FoundationResourceSessionScopeV3 *_scope;
  NSString *_scopeModule, *_scopeAuthentication, *_authorization;
}
+ (instancetype)ownerWithConfiguration:(FoundationNetworkHostConfiguration *)configuration {
  static FoundationNetworkLifecycleOwnerV3 *value;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    value = [self new];
  });
  @synchronized(value) {
    if (configuration.sessionProviderV3) {
      FNN3Require(!value->_provider || value->_provider == configuration.sessionProviderV3,
                  @"E_NETWORK_V3_CONFIGURATION");
      value->_provider = configuration.sessionProviderV3;
      for (id<FoundationNetworkRuntimeV3> runtime in value->_runtimes)
        [runtime enterManagedNetworkV3];
    }
  }
  return value;
}
- (instancetype)init {
  if ((self = [super init])) {
    _runtimes = [NSHashTable weakObjectsHashTable];
    _shared = [NSMutableDictionary new];
    _handles = [NSMutableDictionary new];
    _reservations = [NSMutableDictionary new];
    _revoked = [NSMutableSet new];
    self.revokedSnapshot = [NSSet set];
  }
  return self;
}
- (NSString *)domain {
  return @"network";
}
- (id)locked:(id (^)(NSString *root))work {
  @synchronized(self) {
    if (_depth) {
      FNN3Require(_lockedThread == NSThread.currentThread, @"E_NETWORK_V3_LOCK");
      return work(FNN3Root());
    }
    NSString *root = FNN3Root();
    int fd = FNN3Open([root stringByAppendingPathComponent:@"owner.lock"], YES, YES);
    @try {
      double deadline = NSProcessInfo.processInfo.systemUptime + 5;
      while (flock(fd, LOCK_EX | LOCK_NB) != 0) {
        FNN3Require((errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR) &&
                        NSProcessInfo.processInfo.systemUptime < deadline,
                    @"E_NETWORK_V3_LOCK_TIMEOUT");
        usleep(10000);
      }
      _lockedThread = NSThread.currentThread;
      _depth = 1;
      @try {
        return work(root);
      } @finally {
        _depth = 0;
        _lockedThread = nil;
      }
    } @finally {
      flock(fd, LOCK_UN);
      close(fd);
    }
  }
}
- (BOOL)managed {
  @synchronized(self) {
    if (_provider)
      return YES;
    NSMutableDictionary *q = [FNN3ModeQuery() mutableCopy];
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)q, NULL);
    if (status != errSecItemNotFound)
      return YES;
    NSString *base = NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,
                                                         NSUserDomainMask, YES)
                         .firstObject,
             *path = [[base stringByAppendingPathComponent:@"foundation-network-v3"]
                 stringByAppendingPathComponent:@"managed.marker"];
    struct stat st;
    return lstat(path.fileSystemRepresentation, &st) == 0 || errno != ENOENT;
  }
}
- (void)markManaged:(NSString *)root {
  NSMutableDictionary *q = [FNN3ModeQuery() mutableCopy];
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)q, NULL);
  if (status == errSecItemNotFound) {
    q[(__bridge id)kSecValueData] = [NSData dataWithBytes:"\1" length:1];
    q[(__bridge id)kSecAttrAccessible] =
        (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
    status = SecItemAdd((__bridge CFDictionaryRef)q, NULL);
  }
  FNN3Require(status == errSecSuccess, @"E_NETWORK_V3_MODE");
  NSString *path = [root stringByAppendingPathComponent:@"managed.marker"];
  int fd = FNN3Open(path, YES, YES);
  @try {
    struct stat st;
    FNN3Require(fstat(fd, &st) == 0 && st.st_size <= 1, @"E_NETWORK_V3_MODE");
    if (st.st_size == 0) {
      FNN3Require(write(fd, "\1", 1) == 1 && fsync(fd) == 0, @"E_NETWORK_V3_IO");
      FNN3Sync(root);
    } else {
      uint8_t byte;
      FNN3Require(read(fd, &byte, 1) == 1 && byte == 1, @"E_NETWORK_V3_MODE");
    }
  } @finally {
    close(fd);
  }
}
- (void)registerRuntime:(id<FoundationNetworkRuntimeV3>)runtime {
  @synchronized(self) {
    [_runtimes addObject:runtime];
    if ([self managed])
      [runtime enterManagedNetworkV3];
  }
}
- (id<FoundationNetworkSessionProviderV3>)provider {
  FNN3Require(_provider != nil, @"E_SESSION_UNAVAILABLE");
  return _provider;
}
- (void)validateScope:(FoundationResourceSessionScopeV3 *)scope
                 kind:(FoundationResourceAuthorizationKindV3)kind
             identity:(FoundationResourceIdentityV3 *)identity
                fence:(FoundationResourceFenceV3 *)fence
               ticket:(NSString *)ticket {
  [scope assertActive];
  FNN3Require(scope.kind == kind && [scope.identity isEqual:identity] &&
                  [scope.fence isEqual:fence] &&
                  (scope.ticket == ticket || [scope.ticket isEqual:ticket]) &&
                  [identity.appId isEqual:NSBundle.mainBundle.bundleIdentifier],
              @"E_NETWORK_V3_AUTHORITY");
}
- (id)invoke:(FoundationResourceAuthorizationKindV3)kind
    identity:(FoundationResourceIdentityV3 *)identity
       fence:(FoundationResourceFenceV3 *)fence
      ticket:(NSString *)ticket
        work:(FoundationResourceWorkV3)work {
  NSThread *thread = NSThread.currentThread;
  __block BOOL live = YES;
  __block NSUInteger calls = 0;
  FoundationResourceWorkV3 guarded = ^id(FoundationResourceSessionScopeV3 *scope) {
    FNN3Require(live && NSThread.currentThread == thread && calls++ == 0,
                @"E_NETWORK_V3_AUTHORITY_CALLBACK");
    [self validateScope:scope kind:kind identity:identity fence:fence ticket:ticket];
    return work(scope);
  };
  @try {
    id result;
    switch (kind) {
    case FoundationResourceAuthorizationEnrollmentV3:
      result = [[self provider] withEnrollmentIdentity:identity fence:fence work:guarded];
      break;
    case FoundationResourceAuthorizationCurrentV3:
      result = [[self provider] withCurrentIdentity:identity fence:fence work:guarded];
      break;
    case FoundationResourceAuthorizationCandidateV3:
      result = [[self provider] withCandidateIdentity:identity
                                         currentFence:fence
                                     transitionTicket:ticket
                                                 work:guarded];
      break;
    case FoundationResourceAuthorizationCleanupV3:
      result = [[self provider] withCleanupIdentity:identity
                                       currentFence:fence
                                      cleanupTicket:ticket
                                               work:guarded];
      break;
    default:
      FNN3Require(NO, @"E_NETWORK_V3_AUTHORITY");
    }
    FNN3Require(calls == 1, @"E_NETWORK_V3_AUTHORITY_CALLBACK");
    return result;
  } @finally {
    live = NO;
  }
}
- (NSMutableDictionary *)head:(FoundationResourceSessionScopeV3 *)scope {
  NSDictionary *head = FoundationResourceParseJsonV3(
      [[scope readEmbeddedDomainHeadForDomain:@"network"] dataUsingEncoding:NSUTF8StringEncoding],
      1048576);
  FNN3Require([head[@"domain"] isEqual:@"network"] &&
                  [head[@"installation"] isEqual:scope.identity.installation] &&
                  [head[@"appId"] isEqual:NSBundle.mainBundle.bundleIdentifier],
              @"E_NETWORK_V3_HEAD");
  return (NSMutableDictionary *)head;
}
- (NSDictionary *)command:(NSString *)kind
                    scope:(FoundationResourceSessionScopeV3 *)scope
                    extra:(NSDictionary *)extra {
  NSMutableDictionary *command = [@{@"kind" : kind} mutableCopy];
  if (extra)
    [command addEntriesFromDictionary:extra];
  NSString *result = [scope applyEmbeddedDomainCommandForDomain:@"network"
                                                    commandJSON:FNN3JSON(command)],
           *read = [scope readEmbeddedDomainHeadForDomain:@"network"];
  FNN3Require([FNN3Bytes(FoundationResourceParseJsonV3(
                  [result dataUsingEncoding:NSUTF8StringEncoding], 1048576))
                  isEqual:FNN3Bytes(FoundationResourceParseJsonV3(
                              [read dataUsingEncoding:NSUTF8StringEncoding], 1048576))],
              @"E_NETWORK_V3_READBACK");
  return [self head:scope];
}
- (NSDictionary *)slot:(NSDictionary *)head scope:(FoundationResourceSessionScopeV3 *)scope {
  NSDictionary *slot = head[@"environments"][scope.identity.environment];
  FoundationResourceEnrollmentV3 *enrollment = [scope enrollmentForDomain:@"network"];
  FNN3Require(slot && enrollment && [slot[@"coverageId"] isEqual:enrollment.coverageId] &&
                  FoundationResourceUIntV3(slot[@"startGeneration"], 0) ==
                      enrollment.startGeneration,
              @"E_NETWORK_V3_COVERAGE");
  return slot;
}
- (NSDictionary *)row:(NSDictionary *)head identity:(FoundationResourceIdentityV3 *)identity {
  NSDictionary *found = nil;
  for (NSString *kind in @[ @"live", @"legacy" ])
    for (NSDictionary *row in head[kind])
      if ([row[@"identity"] isEqual:FoundationResourceIdentityJsonV3(identity)]) {
        FNN3Require(found == nil, @"E_NETWORK_V3_HEAD");
        found = row;
      }
  return found;
}
- (NSString *)flightPath:(NSString *)name root:(NSString *)root {
  FNN3Require([name isEqual:@"legacy"] || FNN3Matches(name, @"^[a-f0-9]{64}$"),
              @"E_NETWORK_V3_PATH");
  return [root stringByAppendingPathComponent:[NSString stringWithFormat:@"flight-%@.lock", name]];
}
- (FNN3Flight *)retainFlight:(NSString *)name
                    identity:(FoundationResourceIdentityV3 *)identity
                          fd:(int)fd {
  FNN3Shared *s = _shared[name];
  if (s) {
    if (fd >= 0)
      close(fd);
    s.references++;
  } else {
    FNN3Require(fd >= 0, @"E_NETWORK_V3_IO");
    if (flock(fd, LOCK_SH | LOCK_NB) != 0) {
      close(fd);
      FNN3Require(NO, @"E_NETWORK_V3_DRAIN_PENDING");
    }
    s = [FNN3Shared new];
    s.fd = fd;
    s.references = 1;
    s.identity = identity;
    _shared[name] = s;
  }
  FNN3Flight *flight = [FNN3Flight new];
  flight.releaseWork = ^{
    @synchronized(self) {
      FNN3Shared *actual = self->_shared[name];
      FNN3Require(actual && actual.references > 0, @"E_NETWORK_V3_FLIGHT");
      if (--actual.references == 0) {
        [self->_shared removeObjectForKey:name];
        flock(actual.fd, LOCK_UN);
        close(actual.fd);
      }
    }
  };
  return flight;
}
- (id)exclusiveFlight:(NSString *)name root:(NSString *)root work:(id (^)(void))work {
  if (_shared[name].references)
    return nil;
  int fd = FNN3Open([self flightPath:name root:root], NO, YES);
  if (fd < 0)
    return work();
  @try {
    if (flock(fd, LOCK_EX | LOCK_NB) != 0) {
      FNN3Require(errno == EAGAIN || errno == EWOULDBLOCK, @"E_NETWORK_V3_IO");
      return nil;
    }
    return work();
  } @finally {
    flock(fd, LOCK_UN);
    close(fd);
  }
}
- (FNN3Flight *)legacyFlight {
  return [self locked:^id(NSString *root) {
    FNN3Require(![self managed], @"E_NETWORK_V3_REQUIRED");
    int fd =
        self->_shared[@"legacy"] ? -1 : FNN3Open([self flightPath:@"legacy" root:root], YES, YES);
    return [self retainFlight:@"legacy" identity:nil fd:fd];
  }];
}
- (id)legacyTransaction:(id (^)(void))work {
  return [self locked:^id(NSString *root) {
    FNN3Require(![self managed], @"E_NETWORK_V3_REQUIRED");
    return work();
  }];
}
- (NSString *)inspectHeadForInstallation:(NSString *)installation {
  return [self locked:^id(NSString *root) {
    return [[self provider] inspectNetworkHeadForInstallation:installation];
  }];
}
- (void)enrollCurrentIdentity:(FoundationResourceIdentityV3 *)identity
                        fence:(FoundationResourceFenceV3 *)fence {
  [self locked:^id(NSString *root) {
    [self invoke:FoundationResourceAuthorizationEnrollmentV3
        identity:identity
           fence:fence
          ticket:nil
            work:^id(FoundationResourceSessionScopeV3 *scope) {
              [self markManaged:root];
              for (id<FoundationNetworkRuntimeV3> r in self->_runtimes)
                [r enterManagedNetworkV3];
              return nil;
            }];
    FNN3Require([[self exclusiveFlight:@"legacy"
                                  root:root
                                  work:^id {
                                    return @YES;
                                  }] boolValue],
                @"E_NETWORK_V3_DRAIN_PENDING");
    return [self invoke:FoundationResourceAuthorizationEnrollmentV3
               identity:identity
                  fence:fence
                 ticket:nil
                   work:^id(FoundationResourceSessionScopeV3 *scope) {
                     NSDictionary *old = [self head:scope][@"environments"][identity.environment];
                     NSDictionary *head = [self command:@"enroll"
                                                  scope:scope
                                                  extra:@{
                                                    @"coverageId" : old[@"coverageId"]
                                                        ?: NSUUID.UUID.UUIDString.lowercaseString
                                                  }];
                     [scope recordEnrollmentForDomain:@"network" durableHeadJSON:FNN3JSON(head)];
                     return nil;
                   }];
  }];
}
- (void)admitCandidateIdentity:(FoundationResourceIdentityV3 *)identity
                  currentFence:(FoundationResourceFenceV3 *)fence
              transitionTicket:(NSString *)ticket {
  [self locked:^id(NSString *root) {
    return [self invoke:FoundationResourceAuthorizationCandidateV3
               identity:identity
                  fence:fence
                 ticket:ticket
                   work:^id(FoundationResourceSessionScopeV3 *scope) {
                     NSDictionary *head = [self command:@"admit" scope:scope extra:nil];
                     [self slot:head scope:scope];
                     [scope recordAdmissionForDomain:@"network" durableHeadJSON:FNN3JSON(head)];
                     return nil;
                   }];
  }];
}
- (id)withNetworkIdentity:(FoundationResourceIdentityV3 *)identity
                    fence:(FoundationResourceFenceV3 *)fence
                 moduleId:(NSString *)module
           authentication:(NSString *)authentication
                     work:(id (^)(NSString *))work {
  return [self locked:^id(NSString *root) {
    FNN3Require([@[ @"native-session", @"none" ] containsObject:authentication],
                @"E_INVALID_REQUEST");
    if (self->_scope) {
      [self validateScope:self->_scope
                     kind:FoundationResourceAuthorizationCurrentV3
                 identity:identity
                    fence:fence
                   ticket:nil];
      FNN3Require([self->_scopeModule isEqual:module] &&
                      [self->_scopeAuthentication isEqual:authentication],
                  @"E_NETWORK_V3_AUTHORITY");
      return work(self->_authorization);
    }
    __block NSUInteger calls = 0;
    __block BOOL live = YES;
    NSThread *thread = NSThread.currentThread;
    @try {
      id result = [[self provider]
          withCurrentNetworkIdentity:identity
                               fence:fence
                            moduleId:module
                      authentication:authentication
                                work:^id(FoundationResourceSessionScopeV3 *scope,
                                         NSString *authorization) {
                                  FNN3Require(live && thread == NSThread.currentThread &&
                                                  calls++ == 0,
                                              @"E_NETWORK_V3_AUTHORITY_CALLBACK");
                                  [self validateScope:scope
                                                 kind:FoundationResourceAuthorizationCurrentV3
                                             identity:identity
                                                fence:fence
                                               ticket:nil];
                                  [scope requireCurrentProducerForDomain:@"network"
                                                                moduleId:module];
                                  NSDictionary *head = [self head:scope];
                                  [self slot:head scope:scope];
                                  NSDictionary *row = [self row:head identity:identity];
                                  if (!row)
                                    head = [self command:@"register" scope:scope extra:nil];
                                  FNN3Require([[self row:head identity:identity][@"status"]
                                                  isEqual:@"prepared"],
                                              @"E_IDENTITY_RETIRED");
                                  self->_scope = scope;
                                  self->_scopeModule = module;
                                  self->_scopeAuthentication = authentication;
                                  self->_authorization = authorization;
                                  @try {
                                    return work(authorization);
                                  } @finally {
                                    self->_scope = nil;
                                    self->_scopeModule = nil;
                                    self->_scopeAuthentication = nil;
                                    self->_authorization = nil;
                                  }
                                }];
      FNN3Require(calls == 1, @"E_NETWORK_V3_AUTHORITY_CALLBACK");
      return result;
    } @finally {
      live = NO;
    }
  }];
}
- (dispatch_block_t)beginNativeWorkForIdentity:(FoundationResourceIdentityV3 *)identity
                                         fence:(FoundationResourceFenceV3 *)fence
                                      moduleId:(NSString *)module {
  FNN3Flight *flight = [self beginWorkForIdentity:identity fence:fence module:module];
  return ^{
    [flight close];
  };
}
- (FNN3Flight *)beginWorkForIdentity:(FoundationResourceIdentityV3 *)identity
                               fence:(FoundationResourceFenceV3 *)fence
                              module:(NSString *)module {
  return [self locked:^id(NSString *root) {
    __block int fd = -1;
    NSString *key = FNN3Key(identity);
    @try {
      [self withNetworkIdentity:identity
                          fence:fence
                       moduleId:module
                 authentication:@"none"
                           work:^id(NSString *a) {
                             if (!self->_shared[key])
                               fd = FNN3Open([self flightPath:key root:root], YES, YES);
                             return nil;
                           }];
      int owned = fd;
      fd = -1;
      FNN3Flight *flight = [self retainFlight:key identity:identity fd:owned];
      return flight;
    } @finally {
      if (fd >= 0)
        close(fd);
    }
  }];
}
- (NSString *)ownedDirectory:(FoundationResourceIdentityV3 *)identity
                        root:(NSString *)root
                      create:(BOOL)create {
  NSString *owned = [root stringByAppendingPathComponent:@"owned"],
           *path = [owned stringByAppendingPathComponent:FNN3Key(identity)];
  if (create) {
    FNN3Mkdir(owned);
    FNN3Mkdir(path);
  } else {
    FMCCheckDirectory(owned, YES);
    FMCCheckDirectory(path, YES);
  }
  return path;
}
- (NSString *)realmDirectory:(FoundationResourceIdentityV3 *)identity
                       fence:(FoundationResourceFenceV3 *)fence
                      module:(NSString *)module
                        root:(NSString *)root {
  NSString *dir = [self ownedDirectory:identity root:root create:YES];
  dir = [dir stringByAppendingPathComponent:[@"module-" stringByAppendingString:FNN3Hash(module)]];
  FNN3Mkdir(dir);
  dir = [dir stringByAppendingPathComponent:
                 [@"realm-" stringByAppendingString:FNN3Hash([NSString
                                                        stringWithFormat:@"%@\n%@", fence.bootId,
                                                                         fence.realmId])]];
  FNN3Mkdir(dir);
  return dir;
}
- (uint64_t)inventory:(NSString *)path
              entries:(NSMutableArray *)entries
                count:(NSUInteger *)count
              cleanup:(BOOL)cleanup {
  struct stat st;
  if (lstat(path.fileSystemRepresentation, &st) != 0) {
    FNN3Require(errno == ENOENT, @"E_NETWORK_V3_PATH");
    return 0;
  }
  FNN3Require(++*count <= 4096 && st.st_uid == geteuid() && !S_ISLNK(st.st_mode),
              @"E_NETWORK_V3_INVENTORY");
  if (S_ISREG(st.st_mode)) {
    FNN3Require(st.st_nlink == 1 && st.st_size >= 0 && st.st_size <= 537001984LL &&
                    !(st.st_mode & 0077),
                @"E_NETWORK_V3_INVENTORY");
    if (cleanup)
      FNN3Require(
          FNN3Matches(
              path.lastPathComponent,
              @"^(transfer-[a-fA-F0-9-]{36}\\.bin|download-[a-fA-F0-9-]{36}\\.partial|upload-[a-fA-F0-9-]{36}\\.body)$"),
          @"E_NETWORK_V3_INVENTORY");
    if (entries)
      [entries addObject:path];
    return (uint64_t)st.st_size;
  }
  FNN3Require(S_ISDIR(st.st_mode), @"E_NETWORK_V3_PATH");
  NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:path error:nil];
  FNN3Require(names != nil && names.count <= 4096, @"E_NETWORK_V3_INVENTORY");
  uint64_t bytes = 0;
  for (NSString *name in names) {
    NSString *child = [path stringByAppendingPathComponent:name];
    struct stat sub;
    FNN3Require(lstat(child.fileSystemRepresentation, &sub) == 0, @"E_NETWORK_V3_PATH");
    if (cleanup && S_ISDIR(sub.st_mode))
      FNN3Require(FNN3Matches(name, @"^(module|realm)-[a-f0-9]{64}$"), @"E_NETWORK_V3_INVENTORY");
    bytes += [self inventory:child entries:entries count:count cleanup:cleanup];
    FNN3Require(bytes <= 2147483648ULL, @"E_NETWORK_V3_CAPACITY");
  }
  if (entries)
    [entries addObject:path];
  return bytes;
}
- (FNN3Job *)newTransferForIdentity:(FoundationResourceIdentityV3 *)identity
                              fence:(FoundationResourceFenceV3 *)fence
                             module:(NSString *)module
                            session:(NSString *)session
                       expectedSize:(uint64_t)size
                             upload:(BOOL)upload {
  return [self locked:^id(NSString *root) {
    FNN3Require(size <= 536870912ULL, @"E_INVALID_REQUEST");
    FNN3Flight *flight = [self beginWorkForIdentity:identity fence:fence module:module];
    @try {
      uint64_t reserve = size + (upload ? 131072 : 0), ownedReserve = 0, allReserve = 0;
      for (NSDictionary *r in self->_reservations.allValues) {
        allReserve += [r[@"bytes"] unsignedLongLongValue];
        if ([r[@"identity"] isEqual:identity])
          ownedReserve += [r[@"bytes"] unsignedLongLongValue];
      }
      NSUInteger count = 0;
      uint64_t own = [self inventory:[self ownedDirectory:identity root:root create:NO]
                             entries:nil
                               count:&count
                             cleanup:NO];
      count = 0;
      uint64_t all = [self inventory:[root stringByAppendingPathComponent:@"owned"]
                             entries:nil
                               count:&count
                             cleanup:NO];
      FNN3Require(own + ownedReserve + reserve <= 1074790400ULL &&
                      all + allReserve + reserve <= 2147483648ULL &&
                      self->_handles.count + self->_reservations.count < 256,
                  @"E_NETWORK_V3_CAPACITY");
      __block NSString *directory;
      [self withNetworkIdentity:identity
                          fence:fence
                       moduleId:module
                 authentication:@"none"
                           work:^id(NSString *a) {
                             directory = [self realmDirectory:identity
                                                        fence:fence
                                                       module:module
                                                         root:root];
                             return nil;
                           }];
      FNN3Job *job = [FNN3Job new];
      job.identity = identity;
      job.fence = fence;
      job.module = module;
      job.session = session;
      job.identifier = NSUUID.UUID.UUIDString.lowercaseString;
      job.directory = directory;
      job.destination =
          [directory stringByAppendingPathComponent:[NSString stringWithFormat:@"transfer-%@.bin",
                                                                               job.identifier]];
      job.partial = [directory
          stringByAppendingPathComponent:[NSString stringWithFormat:@"download-%@.partial",
                                                                    job.identifier]];
      self->_reservations[job.identifier] = @{@"identity" : identity, @"bytes" : @(reserve)};
      FNN3Flight *owned = [FNN3Flight new];
      NSString *key = job.identifier;
      owned.releaseWork = ^{
        @synchronized(self) {
          [self->_reservations removeObjectForKey:key];
          [flight close];
        }
      };
      job.flight = owned;
      return job;
    } @catch (NSException *e) {
      [flight close];
      @throw;
    }
  }];
}
- (FoundationNetworkTransferV3 *)publishTransfer:(FNN3Job *)job
                                            size:(uint64_t)size
                                          sha256:(NSString *)hash {
  return [self locked:^id(NSString *root) {
    FNN3Require(self->_scope && [self->_scope.identity isEqual:job.identity] &&
                    [self->_scopeModule isEqual:job.module],
                @"E_NETWORK_V3_AUTHORITY");
    int fd = FNN3Open(job.destination, NO, NO);
    FNN3Require(fd >= 0, @"E_NETWORK_V3_FILE");
    struct stat st;
    BOOL valid = fstat(fd, &st) == 0 && st.st_size == (off_t)size;
    close(fd);
    FNN3Require(valid && FNN3Matches(hash, @"^[a-f0-9]{64}$") && self->_handles.count < 256,
                @"E_NETWORK_V3_FILE");
    FNN3Grant *grant = [FNN3Grant new];
    grant.identity = job.identity;
    grant.fence = job.fence;
    grant.module = job.module;
    grant.path = job.destination;
    grant.size = size;
    grant.digestHex = hash;
    NSString *handle = [@"net3:" stringByAppendingString:NSUUID.UUID.UUIDString.lowercaseString];
    self->_handles[handle] = grant;
    job.published = YES;
    FNN3Sync(job.directory);
    FoundationNetworkTransferV3 *result = [FoundationNetworkTransferV3 new];
    result.handle = handle;
    result.size = size;
    result.sha256 = hash;
    return result;
  }];
}
- (void)discardTransfer:(FNN3Job *)job {
  [self locked:^id(NSString *root) {
    NSMutableArray *files = [@[
      job.partial,
      [job.directory stringByAppendingPathComponent:[NSString stringWithFormat:@"upload-%@.body",
                                                                               job.identifier]]
    ] mutableCopy];
    if (!job.published)
      [files addObject:job.destination];
    for (NSString *file in files) {
      struct stat st;
      if (lstat(file.fileSystemRepresentation, &st) != 0) {
        FNN3Require(errno == ENOENT, @"E_NETWORK_V3_IO");
        continue;
      }
      FNN3Require(S_ISREG(st.st_mode) && st.st_nlink == 1 && st.st_uid == geteuid() &&
                      unlink(file.fileSystemRepresentation) == 0,
                  @"E_NETWORK_V3_PATH");
    }
    struct stat st;
    if (lstat(job.directory.fileSystemRepresentation, &st) == 0)
      FNN3Sync(job.directory);
    return nil;
  }];
}
- (id)withTransferReadForIdentity:(FoundationResourceIdentityV3 *)identity
                            fence:(FoundationResourceFenceV3 *)fence
                         moduleId:(NSString *)module
                           handle:(NSString *)handle
                             work:(id (^)(NSInputStream *, FoundationNetworkTransferInfoV3 *))work {
  __block FNN3Input *input;
  __block FoundationNetworkTransferInfoV3 *info;
  [self locked:^id(NSString *root) {
    FNN3Flight *flight = [self beginWorkForIdentity:identity fence:fence module:module];
    @try {
      [self withNetworkIdentity:identity
                          fence:fence
                       moduleId:module
                 authentication:@"none"
                           work:^id(NSString *a) {
                             FNN3Grant *grant = self->_handles[handle];
                             FNN3Require(grant && !grant.revoked &&
                                             [grant.identity isEqual:identity] &&
                                             [grant.module isEqual:module] &&
                                             [grant.fence.bootId isEqual:fence.bootId] &&
                                             [grant.fence.realmId isEqual:fence.realmId],
                                         @"E_NETWORK_V3_HANDLE");
                             int fd = FNN3Open(grant.path, NO, NO);
                             FNN3Require(fd >= 0, @"E_NETWORK_V3_FILE");
                             struct stat st;
                             if (fstat(fd, &st) != 0 || st.st_size != (off_t)grant.size) {
                               close(fd);
                               FNN3Require(NO, @"E_NETWORK_V3_FILE");
                             }
                             input = [FNN3Input new];
                             input.fd = fd;
                             input.owner = self;
                             input.grant = grant;
                             input.flight = flight;
                             info = [FoundationNetworkTransferInfoV3 new];
                             info.size = grant.size;
                             info.sha256 = grant.digestHex;
                             grant.borrowers++;
                             NSThread *thread = NSThread.currentThread;
                             info.check = ^{
                               FNN3Require(NSThread.currentThread == thread && !input.closed &&
                                               !grant.revoked,
                                           @"E_NETWORK_TRANSFER_REVOKED");
                             };
                             dispatch_block_t checkBorrow = info.check;
                             info.publish = ^id(id (^publish)(void)) {
                               @synchronized(grant) {
                                 checkBorrow();
                                 return publish();
                               }
                             };
                             input.borrowClosed = ^(NSException *error) {
                               @synchronized(self) {
                                 FNN3Require(grant.borrowers > 0, @"E_NETWORK_TRANSFER_REFERENCE");
                                 grant.borrowers--;
                                 if (error)
                                   grant.retirementFailure = error;
                                 FNN3CompleteGrant(grant);
                               }
                             };
                             return nil;
                           }];
      return nil;
    } @catch (NSException *e) {
      [flight close];
      @throw;
    }
  }];
  @try {
    return work(input, info);
  } @finally {
    [input close];
  }
}
- (FNN3TransferRetirement *)captureTransferRetirementForIdentity:
                                (FoundationResourceIdentityV3 *)identity
                                                           fence:(FoundationResourceFenceV3 *)fence
                                                          module:(NSString *)module
                                                          handle:(NSString *)handle {
  return [self locked:^id(NSString *root) {
    FNN3Grant *grant = self->_handles[handle];
    FNN3Require(grant && [grant.identity isEqual:identity] && [grant.module isEqual:module] &&
                    [grant.fence.bootId isEqual:fence.bootId] &&
                    [grant.fence.realmId isEqual:fence.realmId],
                @"E_NETWORK_V3_HANDLE");
    FNN3TransferRetirement *retirement = [FNN3TransferRetirement new];
    retirement.revoke = ^{
      [self locked:^id(NSString *root) {
        grant.revoked = YES;
        @try {
          int fd = FNN3Open(grant.path, NO, NO);
          if (fd >= 0)
            @try {
              struct stat descriptor, named;
              FNN3Require(fstat(fd, &descriptor) == 0 &&
                              lstat(grant.path.fileSystemRepresentation, &named) == 0 &&
                              descriptor.st_dev == named.st_dev &&
                              descriptor.st_ino == named.st_ino,
                          @"E_NETWORK_V3_PATH");
              FNN3Require(unlink(grant.path.fileSystemRepresentation) == 0, @"E_NETWORK_V3_IO");
            } @finally {
              close(fd);
            }
          struct stat parent;
          NSString *directory = grant.path.stringByDeletingLastPathComponent;
          FNN3Sync(lstat(directory.fileSystemRepresentation, &parent) == 0 ? directory : root);
          grant.retirementDurable = YES;
          if (self->_handles[handle] == grant)
            [self->_handles removeObjectForKey:handle];
        } @catch (NSException *e) {
          grant.retirementFailure = e;
          @throw;
        } @finally {
          FNN3CompleteGrant(grant);
        }
        return nil;
      }];
    };
    retirement.observe = ^(void (^completed)(NSException *)) {
      @synchronized(self) {
        if (grant.retirementFailure ||
            grant.revoked && grant.retirementDurable && grant.borrowers == 0) {
          completed(grant.retirementFailure);
          return;
        }
        if (!grant.settlementWaiters)
          grant.settlementWaiters = [NSMutableArray new];
        [grant.settlementWaiters addObject:[completed copy]];
      }
    };
    return retirement;
  }];
}

- (void)releaseTransferForIdentity:(FoundationResourceIdentityV3 *)identity
                             fence:(FoundationResourceFenceV3 *)fence
                            module:(NSString *)module
                            handle:(NSString *)handle {
  [self withNetworkIdentity:identity
                      fence:fence
                   moduleId:module
             authentication:@"none"
                       work:^id(NSString *a) {
                         FNN3Grant *grant = self->_handles[handle];
                         if (!grant)
                           return nil;
                         FNN3Require([grant.identity isEqual:identity] &&
                                         [grant.module isEqual:module] &&
                                         [grant.fence.bootId isEqual:fence.bootId] &&
                                         [grant.fence.realmId isEqual:fence.realmId],
                                     @"E_NETWORK_V3_HANDLE");
                         grant.revoked = YES;
                         [self->_handles removeObjectForKey:handle];
                         int fd = FNN3Open(grant.path, NO, NO);
                         if (fd >= 0) {
                           close(fd);
                           FNN3Require(unlink(grant.path.fileSystemRepresentation) == 0,
                                       @"E_NETWORK_V3_IO");
                           FNN3Sync(grant.path.stringByDeletingLastPathComponent);
                         }
                         return nil;
                       }];
}
- (NSDictionary *)reply:(NSDictionary *)head
                   slot:(NSDictionary *)slot
                 status:(NSString *)status
                  basis:(NSString *)basis {
  return @{
    @"coverageId" : slot[@"coverageId"],
    @"headRevision" : head[@"revision"],
    @"status" : status,
    @"basis" : basis ?: NSNull.null
  };
}
- (NSDictionary *)cleanup:(FoundationResourceIdentityV3 *)identity
                    fence:(FoundationResourceFenceV3 *)fence
                   ticket:(NSString *)ticket
                    begin:(BOOL)begin {
  return [self locked:^id(NSString *root) {
    NSDictionary *first =
        [self invoke:FoundationResourceAuthorizationCleanupV3
            identity:identity
               fence:fence
              ticket:ticket
                work:^id(FoundationResourceSessionScopeV3 *scope) {
                  FoundationResourceNativeConfirmationV3 *cached =
                      [scope cachedCleanupConfirmationForDomain:@"network"];
                  if (cached)
                    return @{
                      @"coverageId" : cached.coverageId,
                      @"headRevision" : @(cached.headRevision),
                      @"status" : @"completed",
                      @"basis" : cached.basis
                    };
                  NSDictionary *head = [self head:scope], *slot = [self slot:head scope:scope];
                  int64_t start = FoundationResourceUIntV3(slot[@"startGeneration"], 0),
                          through = FoundationResourceUIntV3(slot[@"retiredThrough"], -1);
                  if ((int64_t)identity.generation >= start &&
                      (int64_t)identity.generation <= through) {
                    [scope recordCleanupConfirmationForDomain:@"network"
                                              durableHeadJSON:FNN3JSON(head)
                                                        basis:@"retired-range"];
                    return [self reply:head slot:slot status:@"completed" basis:@"retired-range"];
                  }
                  FNN3Require((int64_t)identity.generation <= scope.producerClosedThrough,
                              @"E_NETWORK_V3_PRODUCER_OPEN");
                  if (begin) {
                    head = [self command:@"retire" scope:scope extra:nil];
                    [self->_revoked addObject:identity];
                    self.revokedSnapshot = self->_revoked;
                    for (NSString *key in self->_handles.allKeys) {
                      FNN3Grant *grant = self->_handles[key];
                      if ([grant.identity isEqual:identity]) {
                        grant.revoked = YES;
                        [self->_handles removeObjectForKey:key];
                      }
                    }
                    for (id<FoundationNetworkRuntimeV3> runtime in self->_runtimes)
                      [runtime retireNetworkIdentityV3:identity];
                  }
                  return [self reply:head slot:slot status:@"pending" basis:nil];
                }];
    if (begin || [first[@"status"] isEqual:@"completed"])
      return first;
    id completed = [self
        exclusiveFlight:FNN3Key(identity)
                   root:root
                   work:^id {
                     return [self
                           invoke:FoundationResourceAuthorizationCleanupV3
                         identity:identity
                            fence:fence
                           ticket:ticket
                             work:^id(FoundationResourceSessionScopeV3 *scope) {
                               NSDictionary *head = [self head:scope],
                                            *slot = [self slot:head scope:scope],
                                            *target = [self row:head identity:identity];
                               int64_t start =
                                   FoundationResourceUIntV3(slot[@"startGeneration"], 0);
                               FNN3Require(target || (int64_t)identity.generation >= start,
                                           @"E_NETWORK_V3_MIGRATION_REQUIRED");
                               FNN3Require(![target[@"status"] isEqual:@"prepared"],
                                           @"E_NETWORK_V3_CLEANUP_NOT_BEGUN");
                               FNN3Require(!self->_shared[FNN3Key(identity)],
                                           @"E_NETWORK_V3_DRAIN_PENDING");
                               for (FNN3Grant *grant in self->_handles.allValues)
                                 FNN3Require(![grant.identity isEqual:identity],
                                             @"E_NETWORK_V3_DRAIN_PENDING");
                               NSString *base = [self ownedDirectory:identity root:root create:NO];
                               struct stat st;
                               if (!target)
                                 FNN3Require(lstat(base.fileSystemRepresentation, &st) != 0 &&
                                                 errno == ENOENT,
                                             @"E_NETWORK_V3_LOST_OWNER");
                               else if (lstat(base.fileSystemRepresentation, &st) == 0) {
                                 NSMutableArray *entries = [NSMutableArray new];
                                 NSUInteger count = 0;
                                 [self inventory:base entries:entries count:&count cleanup:YES];
                                 for (NSString *path in entries) {
                                   FNN3Require(lstat(path.fileSystemRepresentation, &st) == 0,
                                               @"E_NETWORK_V3_IO");
                                   if (S_ISDIR(st.st_mode)) {
                                     FNN3Sync(path);
                                     FNN3Require(rmdir(path.fileSystemRepresentation) == 0,
                                                 @"E_NETWORK_V3_IO");
                                   } else
                                     FNN3Require(unlink(path.fileSystemRepresentation) == 0,
                                                 @"E_NETWORK_V3_IO");
                                 }
                                 FNN3Sync(base.stringByDeletingLastPathComponent);
                               } else
                                 FNN3Require(errno == ENOENT, @"E_NETWORK_V3_IO");
                               NSString *flight = [self flightPath:FNN3Key(identity) root:root];
                               if (lstat(flight.fileSystemRepresentation, &st) == 0) {
                                 FNN3Require(S_ISREG(st.st_mode) && !S_ISLNK(st.st_mode) &&
                                                 unlink(flight.fileSystemRepresentation) == 0,
                                             @"E_NETWORK_V3_IO");
                                 FNN3Sync(root);
                               } else
                                 FNN3Require(errno == ENOENT, @"E_NETWORK_V3_IO");
                               head = [self command:@"finish" scope:scope extra:nil];
                               NSString *basis = target ? @"physical" : @"covered-empty";
                               [scope recordCleanupConfirmationForDomain:@"network"
                                                         durableHeadJSON:FNN3JSON(head)
                                                                   basis:basis];
                               return [self reply:head slot:slot status:@"completed" basis:basis];
                             }];
                   }];
    return completed ?: first;
  }];
}
- (void)closeAndConfirmIdentity:(FoundationResourceIdentityV3 *)identity
                   currentFence:(FoundationResourceFenceV3 *)fence
                  cleanupTicket:(NSString *)ticket {
  NSDictionary *first = [self cleanup:identity fence:fence ticket:ticket begin:YES];
  if (![first[@"status"] isEqual:@"completed"])
    [self cleanup:identity fence:fence ticket:ticket begin:NO];
}
- (id)observe:(FoundationResourceFenceV3 *)fence work:(FoundationResourceWorkV3)work {
  NSThread *thread = NSThread.currentThread;
  __block NSUInteger calls = 0;
  __block BOOL live = YES;
  @try {
    id result = [[self provider]
        withObservationFence:fence
                        work:^id(FoundationResourceSessionScopeV3 *scope) {
                          FNN3Require(live && thread == NSThread.currentThread && calls++ == 0,
                                      @"E_NETWORK_V3_AUTHORITY_CALLBACK");
                          [scope assertActive];
                          FNN3Require(scope.kind == FoundationResourceAuthorizationObservationV3 &&
                                          [scope.fence isEqual:fence] &&
                                          [scope.identity.appId
                                              isEqual:NSBundle.mainBundle.bundleIdentifier],
                                      @"E_NETWORK_V3_AUTHORITY");
                          return work(scope);
                        }];
    FNN3Require(calls == 1, @"E_NETWORK_V3_AUTHORITY_CALLBACK");
    return result;
  } @finally {
    live = NO;
  }
}
- (NSDictionary *)compact:(FoundationResourceFenceV3 *)fence {
  return [self locked:^id(NSString *root) {
    return [self
        observe:fence
           work:^id(FoundationResourceSessionScopeV3 *scope) {
             NSDictionary *head = [self head:scope], *slot = [self slot:head scope:scope];
             int64_t start = FoundationResourceUIntV3(slot[@"startGeneration"], 0),
                     previous = FoundationResourceUIntV3(slot[@"retiredThrough"], -1),
                     through = scope.producerClosedThrough;
             FNN3Require(through >= previous, @"E_NETWORK_V3_CLOSED_ROLLBACK");
             NSMutableSet *pins = [NSMutableSet setWithArray:scope.retainedPins];
             for (FNN3Shared *shared in self->_shared.allValues)
               if (shared.identity)
                 [pins addObject:shared.identity];
             for (FNN3Grant *grant in self->_handles.allValues)
               [pins addObject:grant.identity];
             for (FoundationResourceIdentityV3 *pin in pins)
               if ([pin.environment isEqual:scope.identity.environment] &&
                   (int64_t)pin.generation >= start && (int64_t)pin.generation <= through)
                 through = (int64_t)pin.generation - 1;
             for (NSString *kind in @[ @"live", @"legacy" ])
               for (NSDictionary *row in head[kind]) {
                 FoundationResourceIdentityV3 *id =
                     FoundationResourceIdentityFromJsonV3(row[@"identity"]);
                 if ([id.environment isEqual:scope.identity.environment] &&
                     (int64_t)id.generation >= start && (int64_t)id.generation <= through &&
                     ![row[@"status"] isEqual:@"completed"])
                   through = (int64_t)id.generation - 1;
               }
             through = MAX(previous, through);
             head = [self command:@"compact" scope:scope extra:@{@"retiredThrough" : @(through)}];
             for (FoundationResourceIdentityV3 *old in self->_revoked.copy)
               if ([old.environment isEqual:scope.identity.environment] &&
                   (int64_t)old.generation <= through && ![pins containsObject:old])
                 [self->_revoked removeObject:old];
             self.revokedSnapshot = self->_revoked;
             return @{
               @"status" : through < scope.producerClosedThrough ? @"deferred" : @"completed",
               @"coverageId" : slot[@"coverageId"],
               @"retiredThrough" : @(through),
               @"headRevision" : head[@"revision"],
               @"liveRecords" : @([head[@"live"] count]),
               @"legacyRecords" : @([head[@"legacy"] count])
             };
           }];
  }];
}
- (FoundationNetworkTransferV3 *)importTransferForIdentity:(FoundationResourceIdentityV3 *)identity
                                                     fence:(FoundationResourceFenceV3 *)fence
                                                  moduleId:(NSString *)module
                                                    source:(id<FoundationNetworkTransferSourceV3>)
                                                               source {
  FNN3Require([source.identity isEqual:identity] && [source.moduleId isEqual:module] &&
                  source.size <= 536870912ULL && FNN3Matches(source.sha256, @"^[a-f0-9]{64}$"),
              @"E_NETWORK_V3_SOURCE");
  FNN3Job *job = [self newTransferForIdentity:identity
                                        fence:fence
                                       module:module
                                      session:@"native-import"
                                 expectedSize:source.size
                                       upload:NO];
  @try {
    __block uint64_t size = 0;
    __block NSString *hash;
    __block NSUInteger calls = 0;
    __block BOOL live = YES;
    NSThread *thread = NSThread.currentThread;
    @try {
      [source withVerifiedInput:^id(NSInputStream *input) {
        FNN3Require(live && thread == NSThread.currentThread && calls++ == 0,
                    @"E_NETWORK_V3_SOURCE");
        int fd = open(job.partial.fileSystemRepresentation,
                      O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW | O_CLOEXEC, 0600);
        FNN3Require(fd >= 0, @"E_NETWORK_V3_IO");
        @try {
          CC_SHA256_CTX digest;
          CC_SHA256_Init(&digest);
          uint8_t bytes[65536];
          while (YES) {
            FNN3Require(![self.revokedSnapshot containsObject:identity], @"E_IDENTITY_RETIRED");
            NSInteger n = [input read:bytes maxLength:sizeof(bytes)];
            FNN3Require(n >= 0, @"E_NETWORK_V3_IO");
            if (n == 0)
              break;
            size += (uint64_t)n;
            FNN3Require(size <= source.size, @"E_SIZE");
            NSUInteger offset = 0;
            while (offset < (NSUInteger)n) {
              ssize_t written = write(fd, bytes + offset, (NSUInteger)n - offset);
              if (written < 0 && errno == EINTR)
                continue;
              FNN3Require(written > 0, @"E_NETWORK_V3_IO");
              offset += written;
            }
            CC_SHA256_Update(&digest, bytes, (CC_LONG)n);
          }
          uint8_t out[32];
          CC_SHA256_Final(out, &digest);
          NSMutableString *text = [NSMutableString new];
          for (int i = 0; i < 32; i++)
            [text appendFormat:@"%02x", out[i]];
          hash = text;
          FNN3Require(fsync(fd) == 0, @"E_NETWORK_V3_IO");
          return nil;
        } @finally {
          close(fd);
        }
      }];
      FNN3Require(calls == 1, @"E_NETWORK_V3_SOURCE");
    } @finally {
      live = NO;
    }
    FNN3Require(size == source.size && [hash isEqual:source.sha256], @"E_SIZE");
    return [self withNetworkIdentity:identity
                               fence:fence
                            moduleId:module
                      authentication:@"none"
                                work:^id(NSString *a) {
                                  FNN3Require(link(job.partial.fileSystemRepresentation,
                                                   job.destination.fileSystemRepresentation) == 0 &&
                                                  unlink(job.partial.fileSystemRepresentation) == 0,
                                              @"E_NETWORK_V3_IO");
                                  FNN3Sync(job.directory);
                                  return [self publishTransfer:job size:size sha256:hash];
                                }];
  } @finally {
    @try {
      [self discardTransfer:job];
    } @finally {
      [job.flight close];
    }
  }
}
- (NSDictionary *)lifecycle:(NSString *)operation input:(NSDictionary *)input {
  FNN3Require(FoundationResourceUIntV3(input[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
  NSMutableDictionary *result;
  if ([operation isEqual:@"capabilities"]) {
    FoundationResourceExactV3(input, @[ @"protocolVersion" ]);
    [self provider];
    return @{
      @"protocolVersion" : @3,
      @"domain" : @"network",
      @"coverageRetirement" : @1,
      @"recoverableCommit" : @1,
      @"nativeProducerGate" : @YES
    };
  }
  FNN3Require([input[@"domain"] isEqual:@"network"], @"E_INVALID_REQUEST");
  if ([operation isEqual:@"admit"]) {
    if ([input[@"target"] isEqual:@"current"]) {
      FoundationResourceExactV3(input, @[ @"protocolVersion", @"domain", @"target", @"current" ]);
      NSDictionary *c = input[@"current"];
      FoundationResourceExactV3(c, @[ @"protocolVersion", @"identity", @"fence" ]);
      FNN3Require(FoundationResourceUIntV3(c[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
      FoundationResourceIdentityV3 *identity = FoundationResourceIdentityFromJsonV3(c[@"identity"]);
      FoundationResourceFenceV3 *fence = FoundationResourceFenceFromJsonV3(c[@"fence"]);
      result = [self locked:^id(NSString *root) {
        return [self
              invoke:FoundationResourceAuthorizationCurrentV3
            identity:identity
               fence:fence
              ticket:nil
                work:^id(FoundationResourceSessionScopeV3 *scope) {
                  for (NSString *domain in @[ @"debug", @"image", @"network", @"storage" ])
                    FNN3Require([scope enrollmentForDomain:domain] != nil,
                                @"E_LIFECYCLE_NOT_READY");
                  NSDictionary *head = [self head:scope], *slot = [self slot:head scope:scope];
                  FNN3Require((int64_t)identity.generation > scope.producerClosedThrough &&
                                  identity.generation >=
                                      FoundationResourceUIntV3(slot[@"startGeneration"], 0) &&
                                  (int64_t)identity.generation >
                                      FoundationResourceUIntV3(slot[@"retiredThrough"], -1),
                              @"E_IDENTITY_RETIRED");
                  return
                      [@{@"coverageId" : slot[@"coverageId"], @"headRevision" : head[@"revision"]}
                          mutableCopy];
                }];
      }];
    } else {
      FoundationResourceExactV3(input, @[ @"protocolVersion", @"domain", @"target", @"candidate" ]);
      FNN3Require([input[@"target"] isEqual:@"candidate"], @"E_INVALID_REQUEST");
      NSDictionary *c = input[@"candidate"];
      FoundationResourceExactV3(
          c, @[ @"protocolVersion", @"identity", @"currentFence", @"transitionTicket" ]);
      FNN3Require(FoundationResourceUIntV3(c[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
      FoundationResourceIdentityV3 *identity = FoundationResourceIdentityFromJsonV3(c[@"identity"]);
      FoundationResourceFenceV3 *fence = FoundationResourceFenceFromJsonV3(c[@"currentFence"]);
      NSString *ticket = c[@"transitionTicket"];
      FNN3Require(FNN3Matches(ticket, @"^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$"),
                  @"E_INVALID_REQUEST");
      [self admitCandidateIdentity:identity currentFence:fence transitionTicket:ticket];
      result = [self locked:^id(NSString *root) {
        return [self
              invoke:FoundationResourceAuthorizationCandidateV3
            identity:identity
               fence:fence
              ticket:ticket
                work:^id(FoundationResourceSessionScopeV3 *scope) {
                  NSDictionary *head = [self head:scope], *slot = [self slot:head scope:scope];
                  return
                      [@{@"coverageId" : slot[@"coverageId"], @"headRevision" : head[@"revision"]}
                          mutableCopy];
                }];
      }];
    }
    result[@"status"] = @"admitted";
  } else if ([operation isEqual:@"begin"] || [operation isEqual:@"complete"]) {
    FoundationResourceExactV3(
        input,
        @[ @"protocolVersion", @"domain", @"previousIdentity", @"currentFence", @"cleanupTicket" ]);
    FNN3Require(FNN3Matches(input[@"cleanupTicket"], @"^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$"),
                @"E_INVALID_REQUEST");
    result = [[self cleanup:FoundationResourceIdentityFromJsonV3(input[@"previousIdentity"])
                      fence:FoundationResourceFenceFromJsonV3(input[@"currentFence"])
                     ticket:input[@"cleanupTicket"]
                      begin:[operation isEqual:@"begin"]] mutableCopy];
  } else if ([operation isEqual:@"compact"]) {
    FoundationResourceExactV3(input, @[ @"protocolVersion", @"domain", @"fence" ]);
    result = [[self compact:FoundationResourceFenceFromJsonV3(input[@"fence"])] mutableCopy];
  } else if ([operation isEqual:@"inspect"]) {
    FoundationResourceExactV3(input, @[ @"protocolVersion", @"domain", @"fence", @"generation" ]);
    uint64_t generation = FoundationResourceUIntV3(input[@"generation"], 0);
    FoundationResourceFenceV3 *fence = FoundationResourceFenceFromJsonV3(input[@"fence"]);
    result = [self locked:^id(NSString *root) {
      return
          [self observe:fence
                   work:^id(FoundationResourceSessionScopeV3 *scope) {
                     NSDictionary *head = [self head:scope], *slot = [self slot:head scope:scope];
                     int64_t start = FoundationResourceUIntV3(slot[@"startGeneration"], 0),
                             through = FoundationResourceUIntV3(slot[@"retiredThrough"], -1);
                     FNN3Require((int64_t)generation >= start && (int64_t)generation <= through &&
                                     (int64_t)generation <= scope.producerClosedThrough,
                                 @"E_NETWORK_V3_NOT_RETIRED");
                     return [@{
                       @"status" : @"retired-covered",
                       @"coverageId" : slot[@"coverageId"],
                       @"startGeneration" : @(start),
                       @"retiredThrough" : @(through)
                     } mutableCopy];
                   }];
    }];
  } else {
    FNN3Require(NO, @"E_INVALID_REQUEST");
    return nil;
  }
  for (NSString *key in input)
    if (!result[key])
      result[key] = input[key];
  return result;
}
@end
