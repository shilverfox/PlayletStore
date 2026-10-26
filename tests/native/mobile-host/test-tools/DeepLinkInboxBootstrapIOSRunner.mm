#import "FoundationDeepLinkInboxBootstrapV1.h"
#import "FoundationDeepLinkInboxHeadBootstrapV1.h"
#import "FoundationDeepLinkInboxProcessOwnerV1.h"
#import <LocalAuthentication/LocalAuthentication.h>
#include <chrono>
#include <cstdio>
#include <fcntl.h>
#include <functional>
#include <future>
#include <spawn.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <thread>
#include <unistd.h>
extern char **environ;
// Hard guard: injected host runners must never reach the real Keychain.
static NSUInteger forbiddenKeychainCalls = 0;
extern "C" OSStatus SecItemCopyMatching(CFDictionaryRef, CFTypeRef *) { forbiddenKeychainCalls++; __builtin_trap(); }
extern "C" OSStatus SecItemAdd(CFDictionaryRef, CFTypeRef *) { forbiddenKeychainCalls++; __builtin_trap(); }
extern "C" OSStatus SecItemUpdate(CFDictionaryRef, CFDictionaryRef) { forbiddenKeychainCalls++; __builtin_trap(); }
extern "C" OSStatus SecItemDelete(CFDictionaryRef) { forbiddenKeychainCalls++; __builtin_trap(); }
extern "C" int SecRandomCopyBytes(SecRandomRef, size_t, void *) { forbiddenKeychainCalls++; __builtin_trap(); }
static NSMutableArray *passed;
static NSString *baseHome;
static void Need(bool b) {
  if (!b)
    @throw [NSException exceptionWithName:@"HOST_ASSERT"
                                   reason:@"assert"
                                 userInfo:nil];
}
static void Case(NSString *n, const std::function<void()> &f) {
  Need(![passed containsObject:n]);
  @autoreleasepool {
    @try {
      auto start = std::chrono::steady_clock::now();
      f();
      [passed addObject:n];
      fprintf(stderr, "CASE_PASS %s %lldms\n", n.UTF8String,
              (long long)std::chrono::duration_cast<std::chrono::milliseconds>(
                  std::chrono::steady_clock::now() - start)
                  .count());
    } @catch (NSException *e) {
      fprintf(stderr, "CASE_FAIL %s %s %s\n", n.UTF8String, e.name.UTF8String,
              e.reason.UTF8String);
      @throw e;
    }
  }
}
static void Reject(const std::function<void()> &f) {
  bool rejected = false;
  @try {
    try {
      f();
    } catch (const FDIF1::Error &e) {
      Need(e.code() != FDIF1::ErrorCode::Unsupported);
      rejected = true;
    }
  } @catch (NSException *e) {
    Need([@[
      @"E_INBOX_KEY_STATE_BLOCKED", @"E_INVALID_REQUEST",
      @"E_INBOX_AUTHENTICATION", @"E_INBOX_BOOTSTRAP_UNKNOWN",
      @"E_INBOX_CAPACITY"
    ] containsObject:e.reason]);
    rejected = true;
  }
  Need(rejected);
}
static NSString *Home(NSString *n) {
  NSString *p = [baseHome stringByAppendingPathComponent:n];
  Need(mkdir(p.fileSystemRepresentation, 0700) == 0);
  return p;
}
static NSString *Support(NSString *h) {
  return [h stringByAppendingPathComponent:@"Library/Application Support"];
}
static NSString *Boot(NSString *h) {
  return [Support(h)
      stringByAppendingPathComponent:@"foundation-deeplink-inbox-bootstrap-v1"];
}
static NSString *Inbox(NSString *h) {
  return [Support(h)
      stringByAppendingPathComponent:@"foundation-deeplink-inbox-v1"];
}
static NSDictionary *Tree(NSString *home) {
  NSMutableDictionary *out = [NSMutableDictionary dictionary];
  NSDirectoryEnumerator *e =
      [[NSFileManager defaultManager] enumeratorAtPath:home];
  for (NSString *n in e) {
    NSString *p = [home stringByAppendingPathComponent:n];
    struct stat s;
    Need(lstat(p.fileSystemRepresentation, &s) == 0);
    NSMutableDictionary *r = [@{
      @"mode" : @(s.st_mode),
      @"uid" : @(s.st_uid),
      @"gid" : @(s.st_gid),
      @"nlink" : @(s.st_nlink),
      @"ino" : @(s.st_ino),
      @"dev" : @(s.st_dev),
      @"size" : @(s.st_size)
    } mutableCopy];
    if (S_ISREG(s.st_mode))
      r[@"bytes"] = [NSData dataWithContentsOfFile:p];
    out[n] = r;
  }
  return out;
}
struct Model {
  NSString *__strong app;
  NSMutableArray<NSMutableDictionary *> *__strong rows = [NSMutableArray array];
  int adds = 0, randoms = 0, queries = 0;
  OSStatus failDiscovery = errSecSuccess, failAdd = errSecSuccess;
  std::function<void(NSString *)> phase;
  explicit Model(NSString *a) : app([a copy]) {}
  NSArray *copyRows() const {
    NSMutableArray *a = [NSMutableArray array];
    for (NSDictionary *r in rows)
      [a addObject:[r copy]];
    return [a copy];
  }
  OSStatus query(CFDictionaryRef input, CFTypeRef *out) {
    queries++;
    Need(*out == nullptr);
    NSDictionary *q = (__bridge NSDictionary *)input;
    Need([q[(__bridge id)kSecClass]
             isEqual:(__bridge id)kSecClassGenericPassword] &&
         [q[(__bridge id)kSecAttrService] isEqual:FDIO2::Service(app)] &&
         q[(__bridge id)kSecAttrAccessGroup] == nil);
    Need([q[(__bridge id)kSecUseDataProtectionKeychain] boolValue] &&
         [q[(__bridge id)kSecAttrSynchronizable]
             isEqual:(__bridge id)kSecAttrSynchronizableAny]);
    LAContext *c = q[(__bridge id)kSecUseAuthenticationContext];
    Need(c.interactionNotAllowed);
    NSString *account = q[(__bridge id)kSecAttrAccount];
    NSUInteger limit = [q[(__bridge id)kSecMatchLimit] unsignedIntegerValue];
    bool data = [q[(__bridge id)kSecReturnData] boolValue];
    Need(account ? (limit == 2 && data) : (limit == 10 && !data));
    if (!account && failDiscovery != errSecSuccess)
      return failDiscovery;
    NSMutableArray *a = [NSMutableArray array];
    for (NSDictionary *r in rows) {
      if (account && ![r[(__bridge id)kSecAttrAccount] isEqual:account])
        continue;
      NSMutableDictionary *x = [r mutableCopy];
      if (!data)
        [x removeObjectForKey:(__bridge id)kSecValueData];
      [a addObject:x];
      if (a.count == limit)
        break;
    }
    if (!a.count)
      return errSecItemNotFound;
    *out = CFBridgingRetain(a);
    return errSecSuccess;
  }
  OSStatus add(CFDictionaryRef input) {
    if (phase)
      phase(@"key.add.before");
    if (failAdd != errSecSuccess)
      return failAdd;
    NSDictionary *q = (__bridge NSDictionary *)input;
    NSString *n = q[(__bridge id)kSecAttrAccount];
    Need([q[(__bridge id)kSecClass]
             isEqual:(__bridge id)kSecClassGenericPassword] &&
         [q[(__bridge id)kSecAttrService] isEqual:FDIO2::Service(app)] &&
         q[(__bridge id)kSecAttrAccessible] == nil &&
         q[(__bridge id)kSecAttrAccessControl] != nil &&
         q[(__bridge id)kSecAttrAccessGroup] == nil &&
         [q[(__bridge id)kSecAttrSynchronizable] isEqual:@NO] &&
         [q[(__bridge id)kSecUseDataProtectionKeychain] boolValue]);
    CFErrorRef error = nullptr;
    SecAccessControlRef expected = SecAccessControlCreateWithFlags(
        kCFAllocatorDefault, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        (SecAccessControlCreateFlags)0, &error);
    bool exact = expected && !error &&
        CFGetTypeID((__bridge CFTypeRef)q[(__bridge id)kSecAttrAccessControl]) == SecAccessControlGetTypeID() &&
        CFEqual((__bridge CFTypeRef)q[(__bridge id)kSecAttrAccessControl], expected);
    if (expected) CFRelease(expected);
    if (error) CFRelease(error);
    Need(exact);
    NSData *data = q[(__bridge id)kSecValueData];
    Need(data.length == 32);
    for (NSDictionary *r in rows)
      if ([r[(__bridge id)kSecAttrAccount] isEqual:n])
        return errSecDuplicateItem;
    NSMutableDictionary *r = [q mutableCopy];
    // Injected fixture return, not a claim about OS roundtrip behavior.
    r[(__bridge id)kSecAttrAccessible] =
        (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
    [r removeObjectForKey:(__bridge id)kSecClass];
    [r removeObjectForKey:(__bridge id)kSecUseDataProtectionKeychain];
    r[(__bridge id)kSecAttrAccessGroup] = @"SYNTHETIC.com.foundation.host";
    r[(__bridge id)kSecValueData] = [NSData dataWithBytes:data.bytes
                                                   length:data.length];
    [rows addObject:r];
    adds++;
    if (phase)
      phase(@"key.add.after");
    return errSecSuccess;
  }
  OSStatus random(void *b, size_t n) {
    Need(n == 32);
    randoms++;
    for (size_t i = 0; i < n; i++)
      ((uint8_t *)b)[i] = (uint8_t)(randoms + i);
    return errSecSuccess;
  }
  FDIO2::Keychain::CopyPort copyPort() {
    return [this](CFDictionaryRef q, CFTypeRef *r) { return query(q, r); };
  }
  FDIO2::Keychain::AddPort addPort() {
    return [this](CFDictionaryRef q) { return add(q); };
  }
  FDIO2::Keychain::RandomPort randomPort() {
    return [this](void *b, size_t n) { return random(b, n); };
  }
  std::shared_ptr<FDIBS2::Bootstrap>
  bootstrap(NSString *h, std::shared_ptr<FDIBF2::TestConfig> c = {}) {
    return FDIBS2::Bootstrap::Synthetic(h, app, copyPort(), addPort(),
                                        randomPort(), std::move(c));
  }
  std::shared_ptr<FDIBS2::HeadBootstrap>
  head(NSString *h, std::shared_ptr<FDIBF2::TestConfig> c = {}) {
    return FDIBS2::HeadBootstrap::Synthetic(h, app, copyPort(), addPort(),
                                            randomPort(), std::move(c));
  }
  std::shared_ptr<FDIK2::KeyProvider> provider() {
    return FDIK2::KeyProvider::SyntheticForApp(app, copyPort());
  }
};
static NSDictionary *Empty(NSString *app, NSString *i) {
  return @{
    @"appId" : app,
    @"episodes" : @[],
    @"formatVersion" : @1,
    @"inboxInstallation" : i,
    @"nextIngressSeq" : @1,
    @"platform" : @"ios",
    @"purpose" : @"native-deep-link-ingress-v1",
    @"records" : @[],
    @"timeFloor" : @0,
    @"version" : @1
  };
}
static bool Partial(NSString *h, Model &m) {
  NSString *install = m.provider()->observeExisting().inboxInstallation();
  if (!install)
    return false;
  FDIC1::Scope s(m.app, install, @"ios");
  NSUInteger frame = FDIC1::Encode(Empty(m.app, install), s).length + 38,
             binding = FDIB2::Descriptor(s).length + frame + 45;
  for (NSString *n in @[ @".binding.part", @"binding.bin" ]) {
    NSString *p = [Boot(h) stringByAppendingPathComponent:n];
    struct stat st;
    if (lstat(p.fileSystemRepresentation, &st) == 0 &&
        (NSUInteger)st.st_size != binding)
      return true;
  }
  for (NSString *n in
       @[ @".inbox-state.part", @"inbox.enc", @"installation.id" ]) {
    NSString *p = [Inbox(h) stringByAppendingPathComponent:n];
    struct stat st;
    NSUInteger expected = [n isEqual:@"installation.id"] ? 36 : frame;
    if (lstat(p.fileSystemRepresentation, &st) == 0 &&
        (NSUInteger)st.st_size != expected)
      return true;
  }
  return false;
}
static int HoldLock(const char *home, const char *kind, const char *ready) {
  NSString *h = [NSString stringWithUTF8String:home];
  NSString *k = [NSString stringWithUTF8String:kind];
  Need([@[ @"boot", @"inbox" ] containsObject:k]);
  NSString *p = [[k isEqual:@"boot"] ? Boot(h) : Inbox(h)
      stringByAppendingPathComponent:[k isEqual:@"boot"] ? @"bootstrap.lock"
                                                         : @"inbox.lock"];
  int fd = open(p.fileSystemRepresentation, O_RDWR | O_NOFOLLOW | O_CLOEXEC);
  Need(fd >= 0);
  struct stat st;
  Need(fstat(fd, &st) == 0 && S_ISREG(st.st_mode) && st.st_size == 0 &&
       st.st_uid == geteuid());
  Need(flock(fd, LOCK_EX | LOCK_NB) == 0);
  int rf =
      open(ready, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
  Need(rf >= 0 && close(rf) == 0);
  NSString *release = [[NSString stringWithUTF8String:ready]
      stringByAppendingString:@".release"];
  auto end = std::chrono::steady_clock::now() + std::chrono::seconds(5);
  while (access(release.fileSystemRepresentation, F_OK) != 0) {
    Need(errno == ENOENT && std::chrono::steady_clock::now() < end);
    usleep(1000);
  }
  Need(flock(fd, LOCK_UN) == 0 && close(fd) == 0);
  return 0;
}
static void KernelContention(NSString *home, NSString *kind, Model &m,
                             const char *self) {
  NSString *ready = [home
      stringByAppendingPathComponent:[@"holder-" stringByAppendingString:kind]];
  char *args[] = {const_cast<char *>(self),
                  const_cast<char *>("--hold-lock"),
                  const_cast<char *>(home.fileSystemRepresentation),
                  const_cast<char *>(kind.UTF8String),
                  const_cast<char *>(ready.fileSystemRepresentation),
                  nullptr};
  pid_t pid;
  Need(posix_spawn(&pid, self, nullptr, nullptr, args, environ) == 0);
  auto end = std::chrono::steady_clock::now() + std::chrono::seconds(2);
  while (access(ready.fileSystemRepresentation, F_OK) != 0) {
    Need(errno == ENOENT && std::chrono::steady_clock::now() < end);
    usleep(1000);
  }
  auto c = std::make_shared<FDIBF2::TestConfig>();
  c->waitMilliseconds = 150;
  auto start = std::chrono::steady_clock::now();
  Reject([&] { m.bootstrap(home, c)->initializeOrResume(); });
  auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                std::chrono::steady_clock::now() - start)
                .count();
  Need(ms >= 140 && ms < 1500 && m.adds == 5);
  NSString *lock = [[kind isEqual:@"boot"] ? Boot(home) : Inbox(home)
      stringByAppendingPathComponent:[kind isEqual:@"boot"] ? @"bootstrap.lock"
                                                            : @"inbox.lock"];
  int fd = open(lock.fileSystemRepresentation, O_RDWR | O_NOFOLLOW | O_CLOEXEC);
  Need(fd >= 0);
  Need(flock(fd, LOCK_EX | LOCK_NB) != 0 &&
       (errno == EWOULDBLOCK || errno == EAGAIN));
  Need(close(fd) == 0);
  NSString *release = [ready stringByAppendingString:@".release"];
  int f = open(release.fileSystemRepresentation,
               O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
  Need(f >= 0 && close(f) == 0);
  int status;
  Need(waitpid(pid, &status, 0) == pid && WIFEXITED(status) &&
       WEXITSTATUS(status) == 0);
  Need((bool)m.bootstrap(home)->initializeOrResume() && m.adds == 5);
}
int main(int argc, char **argv) {
  @autoreleasepool {
    try {
      @try {
        if (argc == 5 && strcmp(argv[1], "--hold-lock") == 0)
          return HoldLock(argv[2], argv[3], argv[4]);
        Need(argc == 3 || argc == 4);
        NSString *mode =
            argc == 4 ? [NSString stringWithUTF8String:argv[3]] : @"all";
        Need([@[ @"all", @"core" ] containsObject:mode] ||
             [mode rangeOfString:@"^cuts-([0-9]|1[01])$"
                         options:NSRegularExpressionSearch]
                     .location == 0);
        baseHome = [NSString stringWithUTF8String:argv[1]];
        Need(mkdir(baseHome.fileSystemRepresentation, 0700) == 0);
        passed = [NSMutableArray array];
        NSString *app = @"com.foundation.synthetic.s2b";
        if ([mode isEqual:@"all"] || [mode isEqual:@"core"]) {
          for (NSString *variant in @[
                 @"bound-active-missing-lock", @"bound-marker-missing-lock",
                 @"legal-empty-inbox-no-lock", @"valid-bound-with-lock",
                 @"complete-missing-lock", @"bound-temp-missing-lock",
                 @"bound-prepare-missing-lock", @"bound-prepare-temp-missing-lock",
                 @"bound-active-missing-marker", @"bound-temp-missing-marker"
               ])
            Case([@"accurate-prefix-" stringByAppendingString:variant], [&] {
              NSString *h = Home(variant);
              Model m(app);
              auto cfg = std::make_shared<FDIBF2::TestConfig>();
              bool complete = [variant isEqual:@"complete-missing-lock"];
              bool empty = [variant isEqual:@"legal-empty-inbox-no-lock"];
              bool valid = [variant isEqual:@"valid-bound-with-lock"];
              if (!complete) {
                if ([variant isEqual:@"bound-marker-missing-lock"])
                  cfg->phase = [&](NSString *p) {
                    if ([p isEqual:@"write.create.before"] && m.adds == 4 &&
                        [[NSFileManager defaultManager] fileExistsAtPath:
                            [Inbox(h) stringByAppendingPathComponent:@"installation.id"]] &&
                        ![[NSFileManager defaultManager] fileExistsAtPath:
                            [Inbox(h) stringByAppendingPathComponent:@"inbox.enc"]])
                      @throw [NSException exceptionWithName:@"PREFIX_CUT" reason:nil userInfo:nil];
                  };
                else if (empty)
                  cfg->phase = [&](NSString *p) {
                    if ([p isEqual:@"lock.create.before"] && m.adds == 4 &&
                        [[NSFileManager defaultManager] fileExistsAtPath:Inbox(h)])
                      @throw [NSException exceptionWithName:@"PREFIX_CUT" reason:nil userInfo:nil];
                  };
                else
                  m.phase = [&](NSString *p) {
                    if ([p isEqual:@"key.add.before"] && m.adds == 4)
                      @throw [NSException exceptionWithName:@"PREFIX_CUT" reason:nil userInfo:nil];
                  };
              }
              bool cut = false;
              @try { m.bootstrap(h, cfg)->initializeOrResume(); }
              @catch (NSException *e) { Need([e.name isEqual:@"PREFIX_CUT"]); cut = true; }
              Need(complete ? !cut : cut);
              Need(m.adds == (complete ? 5 : 4));
              m.phase = {};
              NSString *lock = [Inbox(h) stringByAppendingPathComponent:@"inbox.lock"];
              NSString *marker = [Inbox(h) stringByAppendingPathComponent:@"installation.id"];
              NSString *active = [Inbox(h) stringByAppendingPathComponent:@"inbox.enc"];
              bool markerMissing = [variant hasSuffix:@"missing-marker"];
              if (!empty && !valid && !markerMissing)
                Need(unlink(lock.fileSystemRepresentation) == 0);
              if (markerMissing)
                Need(unlink(marker.fileSystemRepresentation) == 0);
              NSString *replacement = nil;
              if ([variant containsString:@"bound-temp-"])
                replacement = @".inbox-state.part";
              else if ([variant isEqual:@"bound-prepare-missing-lock"])
                replacement = @"inbox.prepare.enc";
              else if ([variant isEqual:@"bound-prepare-temp-missing-lock"])
                replacement = @".inbox-prepare.part";
              if (replacement)
                Need(rename(active.fileSystemRepresentation,
                            [Inbox(h) stringByAppendingPathComponent:replacement].fileSystemRepresentation) == 0);
              NSDictionary *tree = Tree(h);
              NSArray *rows = m.copyRows();
              int adds = m.adds, randoms = m.randoms;
              if (empty || valid) {
                Need((bool)m.bootstrap(h)->initializeOrResume());
                Need(m.adds == 5 && m.randoms == randoms + 1);
              } else {
                Reject([&] { m.bootstrap(h)->initializeOrResume(); });
                Need([tree isEqual:Tree(h)] && [rows isEqual:m.copyRows()] &&
                     m.adds == adds && m.randoms == randoms);
                Need([[NSFileManager defaultManager] fileExistsAtPath:lock] == markerMissing);
              }
            });
          Case(@"real-first-init-and-new-owner-cold-exact-no-key-recreate",
               [&] {
                 NSString *h = Home(@"first");
                 Model m(app);
                 auto a = m.bootstrap(h)->initializeOrResume();
                 Need(m.adds == 5 && m.randoms == 5);
                 NSString *i = a->inboxInstallation();
                 NSData *binding = [NSData
                     dataWithContentsOfFile:
                         [Boot(h)
                             stringByAppendingPathComponent:@"binding.bin"]];
                 Need(binding != nil);
                 Need([m.provider()
                           ->openBoundInitial(binding)
                           ->ledger()[@"version"] isEqual:@1]);
                 NSDictionary *before = Tree(h);
                 auto b = m.bootstrap(h)->initializeOrResume();
                 Need([b->inboxInstallation() isEqual:i] && m.adds == 5 &&
                      m.randoms == 5 && [before isEqual:Tree(h)]);
               });
          Case(@"genesis-seed-then-cold-idempotent-and-no-initializer-reset",
               [&] {
                 NSString *h = Home(@"head");
                 Model m(app);
                 m.bootstrap(h)->initializeOrResume();
                 Need((bool)m.head(h)->seedInitialOrResume());
                 Need(m.adds == 8 &&
                      m.provider()->observeHeadsExisting()->stage() ==
                          FDIK2::HeadStage::ReadySingle);
                 NSDictionary *before = Tree(h);
                 NSArray *rows = m.copyRows();
                 Need((bool)m.head(h)->seedInitialOrResume());
                 Need(m.adds == 8 && [before isEqual:Tree(h)] &&
                      [rows isEqual:m.copyRows()]);
                 Reject([&] { m.bootstrap(h)->initializeOrResume(); });
                 Need([before isEqual:Tree(h)] && [rows isEqual:m.copyRows()]);
               });
          for (OSStatus code : {errSecInteractionNotAllowed, errSecAuthFailed,
                                errSecNotAvailable, errSecMissingEntitlement})
            Case([NSString stringWithFormat:
                               @"discovery-error-before-any-private-create-%d",
                               (int)code],
                 [&] {
                   NSString *h = Home(
                       [NSString stringWithFormat:@"status-%d", (int)code]);
                   Model m(app);
                   m.failDiscovery = code;
                   auto b = m.bootstrap(h);
                   Reject([&] { b->initializeOrResume(); });
                   Need([Tree(h) count] == 0 && m.adds == 0);
                 });
          Case(@"add-failure-unknown-no-fallback-key-reset", [&] {
            NSString *h = Home(@"add-error");
            Model m(app);
            m.failAdd = errSecNotAvailable;
            Reject([&] { m.bootstrap(h)->initializeOrResume(); });
            Need(m.rows.count == 0 && m.adds == 0);
            m.failAdd = errSecSuccess;
            m.bootstrap(h)->initializeOrResume();
            Need(m.adds == 5);
          });
          for (NSString *name in @[
                 @"binding.bin", @"inbox.enc", @"installation.id",
                 @"inbox.lock", @"inbox-root", @"bootstrap.lock",
                 @"sidecar-root", @"AES-key", @"AUTH-key"
               ])
            Case(
                [@"complete-missing-no-repair-" stringByAppendingString:name],
                [&] {
                  NSString *h =
                      Home([@"missing-" stringByAppendingString:name]);
                  Model m(app);
                  m.bootstrap(h)->initializeOrResume();
                  if ([name isEqual:@"AES-key"] || [name isEqual:@"AUTH-key"]) {
                    NSUInteger at = [name isEqual:@"AES-key"] ? 1 : 2;
                    [m.rows removeObjectAtIndex:at];
                  } else {
                    NSString *p =
                        [name isEqual:@"sidecar-root"] ? Boot(h)
                        : [name isEqual:@"inbox-root"] ? Inbox(h)
                        : [name isEqual:@"binding.bin"] ||
                                [name isEqual:@"bootstrap.lock"]
                            ? [Boot(h) stringByAppendingPathComponent:name]
                            : [Inbox(h) stringByAppendingPathComponent:name];
                    Need([[NSFileManager defaultManager] removeItemAtPath:p
                                                                    error:nil]);
                  }
                  NSDictionary *tree = Tree(h);
                  NSArray *rows = m.copyRows();
                  Reject([&] { m.bootstrap(h)->initializeOrResume(); });
                  Need([tree isEqual:Tree(h)] && [rows isEqual:m.copyRows()] &&
                       m.adds == 5);
                });
          Case(@"ready-missing-head-never-reseed", [&] {
            NSString *h = Home(@"missing-head");
            Model m(app);
            m.bootstrap(h)->initializeOrResume();
            m.head(h)->seedInitialOrResume();
            for (NSUInteger i = 0; i < m.rows.count; i++)
              if ([m.rows[i][(__bridge id)kSecAttrAccount]
                      containsString:@".head."]) {
                [m.rows removeObjectAtIndex:i];
                break;
              }
            NSDictionary *tree = Tree(h);
            NSArray *rows = m.copyRows();
            Reject([&] { m.head(h)->seedInitialOrResume(); });
            Need([tree isEqual:Tree(h)] && [rows isEqual:m.copyRows()] &&
                 m.adds == 8);
          });
          Case(@"current-Inbox-lease-cannot-reverse-take-bootstrap-lock", [&] {
            NSString *h = Home(@"reverse");
            Model m(app);
            auto init = m.bootstrap(h)->initializeOrResume();
            FDIC1::Scope scope(app, init->inboxInstallation(), @"ios");
            auto files =
                FDIF1::TestAccess::OpenSyntheticExisting(h, app, scope);
            int effects = 0;
            auto config = std::make_shared<FDIBF2::TestConfig>();
            config->phase = [&](NSString *) { effects++; };
            auto b = m.bootstrap(h, config);
            files->withExistingLease([&](auto lease) {
              Reject([&] { b->initializeOrResume(); });
              lease->checkpoint();
            });
            Need(effects == 0 && m.adds == 5);
          });

          Case(@"empty-OS-existing-Inbox-never-creates-coordinator", [&] {
            NSString *h = Home(@"no-os-existing");
            Need([[NSFileManager defaultManager]
                      createDirectoryAtPath:Inbox(h)
                withIntermediateDirectories:YES
                                 attributes:@{
                                   NSFilePosixPermissions : @0700
                                 }
                                      error:nil]);
            NSDictionary *tree = Tree(h);
            Model m(app);
            Reject([&] { m.bootstrap(h)->initializeOrResume(); });
            Need([tree isEqual:Tree(h)] && m.adds == 0);
          });
          for (NSString *kind in
               @[ @"unknown", @"symlink", @"hardlink", @"mode" ])
            Case([@"real-sidecar-preserve-" stringByAppendingString:kind], [&] {
              NSString *h = Home([@"sidecar-" stringByAppendingString:kind]);
              Model m(app);
              m.bootstrap(h)->initializeOrResume();
              NSString *p =
                  [Boot(h) stringByAppendingPathComponent:@"binding.bin"];
              if ([kind isEqual:@"unknown"]) {
                Need([[NSData dataWithBytes:"x" length:1]
                    writeToFile:[Boot(h)
                                    stringByAppendingPathComponent:@".DS_Store"]
                     atomically:NO]);
              } else if ([kind isEqual:@"symlink"]) {
                NSString *saved =
                    [h stringByAppendingPathComponent:@"retained.binding"];
                Need(rename(p.fileSystemRepresentation,
                            saved.fileSystemRepresentation) == 0 &&
                     symlink(saved.fileSystemRepresentation,
                             p.fileSystemRepresentation) == 0);
              } else if ([kind isEqual:@"hardlink"]) {
                Need(link(p.fileSystemRepresentation,
                          [h stringByAppendingPathComponent:@"retained-link"]
                              .fileSystemRepresentation) == 0);
              } else
                Need(chmod(p.fileSystemRepresentation, 0644) == 0);
              NSDictionary *tree = Tree(h);
              NSArray *rows = m.copyRows();
              Reject([&] { m.bootstrap(h)->initializeOrResume(); });
              Need([tree isEqual:Tree(h)] && [rows isEqual:m.copyRows()] &&
                   m.adds == 5);
            });
          for (NSUInteger role : {1ul, 2ul})
            Case([NSString stringWithFormat:
                               @"same-name-native-key-replacement-role-%lu",
                               (unsigned long)role],
                 [&] {
                   NSString *h =
                       Home([NSString stringWithFormat:@"replacement-%lu",
                                                       (unsigned long)role]);
                   Model m(app);
                   m.bootstrap(h)->initializeOrResume();
                   m.rows[role][(__bridge id)kSecValueData] =
                       [NSMutableData dataWithLength:32];
                   NSDictionary *tree = Tree(h);
                   NSArray *rows = m.copyRows();
                   Reject([&] { m.bootstrap(h)->initializeOrResume(); });
                   Need([tree isEqual:Tree(h)] && [rows isEqual:m.copyRows()] &&
                        m.adds == 5);
                 });
          Case(@"modeled-headroom-and-entire-initial-peak-before-INTENT", [&] {
            NSString *h = Home(@"space");
            Model m(app);
            auto c = std::make_shared<FDIBF2::TestConfig>();
            c->available = 65535;
            Reject([&] { m.bootstrap(h, c)->initializeOrResume(); });
            Need(m.adds == 0 && [Tree(h) count] == 0);
            uint64_t peak = 768 + 3 * app.length;
            c->available = 65536 + peak - 1;
            Reject([&] { m.bootstrap(h, c)->initializeOrResume(); });
            Need(m.adds == 0);
            c->available = 65536 + peak;
            Need((bool)m.bootstrap(h, c)->initializeOrResume() && m.adds == 5);
          });
          Case(@"expired-and-foreign-thread-durable-proof-no-effects", [&] {
            NSString *h = Home(@"proof");
            Model m(app);
            m.bootstrap(h)->initializeOrResume();
            std::shared_ptr<const FDIBF2::DurableInitial> proof;
            FDIBS2::TestAccess::Existing(
                h, app, m.copyPort(), m.addPort(), m.randomPort(),
                [&](auto lease, auto keys) {
                  auto binding = keys->authenticateBound(
                      lease->read(FDIBF2::Leaf::Binding));
                  proof = lease->durableInitial(binding);
                  std::promise<bool> p;
                  auto done = p.get_future();
                  std::thread t([&] {
                    @autoreleasepool {
                      bool denied = false;
                      try {
                        proof->checkedBytes();
                      } catch (const FDIF1::Error &e) {
                        denied = e.code() == FDIF1::ErrorCode::Owner;
                      }
                      p.set_value(denied);
                    }
                  });
                  Need(done.get());
                  t.join();
                  proof->checkedBytes();
                });
            NSDictionary *tree = Tree(h);
            bool closed = false;
            try {
              proof->checkedBytes();
            } catch (const FDIF1::Error &e) {
              closed = e.code() == FDIF1::ErrorCode::Closed;
            }
            Need(closed && [tree isEqual:Tree(h)] && m.adds == 5);
          });
          for (NSString *kind in @[ @"boot", @"inbox" ])
            Case([@"independent-exec-real-flock-" stringByAppendingString:kind],
                 [&] {
                   NSString *h =
                       Home([@"kernel-" stringByAppendingString:kind]);
                   Model m(app);
                   m.bootstrap(h)->initializeOrResume();
                   KernelContention(h, kind, m, argv[0]);
                 });
        }
        // Every predetermined effect boundary is cut once. Independent physical
        // sizes decide which full prefixes may resume; partial bytes must
        // remain blocked.
        NSUInteger total = 0, resumable = 0, blocked = 0;
        if (![mode isEqual:@"core"]) {
          NSString *baseline = Home(@"cuts-baseline");
          Model model(app);
          auto recorder = std::make_shared<FDIBF2::TestConfig>();
          recorder->shortWrite = 17;
          NSMutableArray *events = [NSMutableArray array];
          auto record = [&](NSString *s) { [events addObject:s]; };
          recorder->phase = record;
          model.phase = record;
          @autoreleasepool {
            model.bootstrap(baseline, recorder)->initializeOrResume();
          }
          total = events.count;
          fprintf(stderr, "CUT_PLAN %lu\n", (unsigned long)total);
          Need(total > 50);
          for (NSUInteger cut = 1; cut <= total; cut++) {
            if (![mode isEqual:@"all"]) {
              NSUInteger group = [[mode substringFromIndex:5] integerValue];
              if ((cut - 1) % 12 != group)
                continue;
            }
            Case(
                [NSString stringWithFormat:@"exact-effect-cut-%lu",
                                           (unsigned long)cut],
                [&] {
                  NSString *h = Home([NSString
                      stringWithFormat:@"cut-%lu", (unsigned long)cut]);
                  Model m(app);
                  auto cfg = std::make_shared<FDIBF2::TestConfig>();
                  cfg->shortWrite = 17;
                  NSUInteger at = 0;
                  auto hook = [&](NSString *) {
                    if (++at == cut)
                      @throw [NSException exceptionWithName:@"CUT"
                                                     reason:@"CUT"
                                                   userInfo:nil];
                  };
                  cfg->phase = hook;
                  m.phase = hook;
                  bool threw = false;
                  @try {
                    m.bootstrap(h, cfg)->initializeOrResume();
                  } @catch (NSException *e) {
                    Need([e.name isEqual:@"CUT"]);
                    threw = true;
                  }
                  Need(threw);
                  m.phase = {};
                  auto clean = std::make_shared<FDIBF2::TestConfig>();
                  bool partial = Partial(h, m);
                  NSDictionary *tree = Tree(h);
                  NSArray *rows = m.copyRows();
                  if (partial) {
                    Reject(
                        [&] { m.bootstrap(h, clean)->initializeOrResume(); });
                    Need([tree isEqual:Tree(h)] && [rows isEqual:m.copyRows()]);
                    blocked++;
                  } else {
                    auto complete = m.bootstrap(h, clean)->initializeOrResume();
                    Need(complete->inboxInstallation() != nil &&
                         m.rows.count == 5);
                    resumable++;
                  }
                });
          }
        }
        Need(forbiddenKeychainCalls == 0);
        NSDictionary *out = @{
          @"forbiddenKeychainCalls" : @(forbiddenKeychainCalls),
          @"passed" : @(passed.count),
          @"cases" : passed,
          @"effectCuts" : @(total),
          @"mode" : mode,
          @"cutGroupCount" : @12,
          @"resumedFullPrefixes" : @(resumable),
          @"partialPrefixesPreservedBlocked" : @(blocked),
          @"realPOSIX" : @YES,
          @"realKeychain" : @NO,
          @"iOSSDK" : @NO,
          @"device" : @NO,
          @"HostOrIngressReady" : @NO
        };
        Need([[NSJSONSerialization dataWithJSONObject:out
                                              options:NSJSONWritingPrettyPrinted
                                                error:nil]
            writeToFile:[NSString stringWithUTF8String:argv[2]]
             atomically:YES]);
        printf("PASS %lu cases, %lu cuts (%lu resumed, %lu blocked retained)\n",
               (unsigned long)passed.count, (unsigned long)total,
               (unsigned long)resumable, (unsigned long)blocked);
        return 0;
      } @catch (NSException *e) {
        fprintf(stderr, "HOST_FAIL %s %s\n", e.name.UTF8String,
                e.reason.UTF8String);
        return 1;
      }
    } catch (const std::exception &e) {
      fprintf(stderr, "HOST_CPP_FAIL %s\n", e.what());
      return 1;
    }
  }
}
