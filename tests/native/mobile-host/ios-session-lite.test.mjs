import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { extractObjCBridges } from "../../../tools/delivery/native-bridge-contract.mjs";
import { createSessionLiteUmbrellaIncludeDir } from "./ios-umbrella-include.mjs";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const LITE_DIR = path.join(ROOT, "packages/foundation-native-session/ios/lite");
const OWNER_MM = path.join(LITE_DIR, "FoundationSessionLiteOwner.mm");
const HOST_MM = path.join(LITE_DIR, "FoundationSessionLiteHost.mm");
const MODULE_MM = path.join(LITE_DIR, "FoundationSessionLiteModule.mm");
const MODULE_H = path.join(LITE_DIR, "FoundationSessionLiteModule.h");

let workDir;
let compiledBinary;
let cachedReport;

after(() => {
  if (workDir) {
    rmSync(workDir, { recursive: true, force: true });
  }
});

function validatePublicSnapshot(raw) {
  assert.equal(typeof raw, "object");
  assert.notEqual(raw, null);
  assert.deepEqual(Object.keys(raw).sort(), [
    "accountId",
    "environment",
    "expiresAt",
    "generation",
    "installation",
    "status",
  ]);
  assert.ok(["loading", "cleaning", "ready", "blocked"].includes(raw.status));
  if (raw.status === "ready") {
    assert.equal(typeof raw.installation, "string");
    assert.ok(raw.installation.length > 0);
    assert.ok(
      ["development", "staging", "production"].includes(raw.environment),
    );
    assert.ok(Number.isSafeInteger(raw.generation) && raw.generation >= 0);
  }
  assert.equal(raw.accountId === null, raw.expiresAt === null);
  assert.equal("accessToken" in raw, false);
  assert.equal("refreshToken" in raw, false);
  assert.equal("credentials" in raw, false);
}

const HARNESS_MM = String.raw`
#import <FoundationNativeSession/FoundationSessionLiteHost.h>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <mutex>
#include <thread>

static void Require(BOOL cond, NSString *message) {
  if (!cond) {
    @throw [NSException exceptionWithName:@"FSLTestFailure"
                                   reason:message
                                 userInfo:nil];
  }
}

@interface TestCountingDomain : NSObject <FSLCleanupDomain>
@property(nonatomic, copy, readonly) NSString *name;
@property(nonatomic, assign) int cleanupCount;
@property(nonatomic, strong, nullable) FSLIdentity *lastTarget;
- (instancetype)initWithName:(NSString *)name;
@end

@implementation TestCountingDomain
- (instancetype)initWithName:(NSString *)name {
  self = [super init];
  if (self != nil) {
    _name = [name copy];
  }
  return self;
}
- (BOOL)cleanupForTargetIdentity:(FSLIdentity *)targetIdentity
                           error:(NSError *_Nullable *_Nullable)error {
  (void)error;
  _cleanupCount++;
  _lastTarget = targetIdentity;
  return YES;
}
@end

@interface TestAuthProvider : NSObject <FSLAuthenticationProvider>
@property(nonatomic, copy) NSString *nextAccountId;
@property(nonatomic, copy) NSString *nextAccessToken;
@property(nonatomic, copy) NSString *nextRefreshToken;
@property(nonatomic, assign) int64_t nextExpiresDeltaMs;
@property(nonatomic, assign) int callCount;
@property(nonatomic, copy, nullable) NSString *lastIntent;
@property(nonatomic, copy, nullable) NSString *lastHint;
@property(nonatomic, copy, nullable) NSString *lastPreviousAccessToken;
@end

@implementation TestAuthProvider
- (void)authenticateWithRequest:(FSLAuthenticationRequest *)request
                     completion:(void (^)(FSLAuthenticationResult *_Nullable,
                                          NSError *_Nullable))completion {
  _callCount++;
  _lastIntent = request.intent;
  _lastHint = request.accountIdHint;
  _lastPreviousAccessToken = request.credentials.accessToken;
  // Verify redaction on request description.
  Require([[request description] isEqualToString:@"FSLAuthenticationRequest(REDACTED)"],
          @"Auth request description must be redacted");
  FSLCredentials *creds =
      [[FSLCredentials alloc] initWithAccessToken:_nextAccessToken
                                     refreshToken:_nextRefreshToken];
  int64_t expiresAt = FSLCurrentEpochMillis() + _nextExpiresDeltaMs;
  FSLAuthenticationResult *res =
      [[FSLAuthenticationResult alloc] initWithAccountId:_nextAccountId
                                             credentials:creds
                                               expiresAt:expiresAt];
  Require([[res description] isEqualToString:@"FSLAuthenticationResult(REDACTED)"],
          @"Auth result description must be redacted");
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
    completion(res, nil);
  });
}
@end

@interface TestCancelToken : NSObject <FSLNetworkCancellation>
@property(nonatomic, copy) void (^onCancel)(void);
- (instancetype)initWithBlock:(void (^)(void))block;
@end

@implementation TestCancelToken
- (instancetype)initWithBlock:(void (^)(void))block {
  self = [super init];
  if (self != nil) {
    _onCancel = [block copy];
  }
  return self;
}
- (void)cancel {
  if (_onCancel != nil) {
    _onCancel();
  }
}
@end

@interface TestNetworkExecutor : NSObject <FSLNetworkExecutor>
@property(nonatomic, copy, nullable) NSString *lastAuthHeader;
@property(nonatomic, copy, nullable) NSString *lastURL;
@property(nonatomic, assign) BOOL holdUntilCancelled;
@property(nonatomic, assign) BOOL cancelTriggered;
@property(nonatomic, assign) BOOL heldRequestDrained;
@end

@implementation TestNetworkExecutor
- (id<FSLNetworkCancellation>)
    executeRequest:(FSLNetworkRequest *)request
        completion:(void (^)(FSLNetworkResult *_Nullable,
                             NSError *_Nullable))completion {
  _lastAuthHeader = request.headers[@"Authorization"];
  _lastURL = request.url.absoluteString;

  if (_holdUntilCancelled) {
    auto stateMutex = std::make_shared<std::mutex>();
    auto stateCv = std::make_shared<std::condition_variable>();
    auto cancelled = std::make_shared<bool>(false);
    __weak TestNetworkExecutor *weakSelf = self;

    std::thread([stateMutex, stateCv, cancelled, weakSelf, completion]() {
      @autoreleasepool {
        std::unique_lock<std::mutex> lock(*stateMutex);
        stateCv->wait_for(lock, std::chrono::seconds(5),
                          [&]() { return *cancelled; });
        std::this_thread::sleep_for(std::chrono::milliseconds(20));
        TestNetworkExecutor *strongSelf = weakSelf;
        if (strongSelf != nil) {
          strongSelf->_heldRequestDrained = YES;
        }
        completion(nil, FSLMakeError(FSLErrorStale, @"Mock cancelled"));
      }
    }).detach();

    return [[TestCancelToken alloc] initWithBlock:^{
      TestNetworkExecutor *strongSelf = weakSelf;
      if (strongSelf != nil) {
        strongSelf->_cancelTriggered = YES;
      }
      {
        std::lock_guard<std::mutex> lock(*stateMutex);
        *cancelled = true;
      }
      stateCv->notify_all();
    }];
  }

  NSString *body = @"{\"ok\":true}";
  NSData *data = [body dataUsingEncoding:NSUTF8StringEncoding];
  FSLNetworkResult *result =
      [[FSLNetworkResult alloc] initWithStatus:200
                                          body:body
                                        handle:nil
                                         bytes:(int64_t)data.length
                                       headers:@{@"content-type" : @"application/json"}
                                        sha256:FSLSHA256HexFromData(data)];
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
    completion(result, nil);
  });
  return [[TestCancelToken alloc] initWithBlock:^{}];
}
@end

static NSDictionary *RunOwnerTests(NSString *baseDir) {
  NSString *stateDir = [baseDir stringByAppendingPathComponent:@"owner-state"];
  FSLFileStateStore *store = [[FSLFileStateStore alloc] initWithRootDirectory:stateDir];
  NSError *err = nil;

  // Create a stray temp file to verify removeTempFilesWithError on open.
  Require(FSLEnsureSecureDirectory(stateDir, &err), @"Ensure state dir");
  NSString *strayTemp =
      [stateDir stringByAppendingPathComponent:
                    [NSString stringWithFormat:@"state.v4.json.%@.tmp",
                                               FSLRandomUUIDString()]];
  Require([@"stray" writeToFile:strayTemp
                     atomically:NO
                       encoding:NSUTF8StringEncoding
                          error:&err],
          @"Write stray temp");

  TestCountingDomain *domain = [[TestCountingDomain alloc] initWithName:@"test-domain"];
  FSLOwner *owner = [[FSLOwner alloc] initWithStore:store
                                        environment:@"production"
                                     cleanupDomains:@[]
                                              error:&err];
  Require(owner != nil && err == nil, @"Init owner");
  Require([owner registerCleanupDomain:domain error:&err],
          @"Register domain before open");

  // Verify observer isolation from exceptions.
  __block int observerCalls = 0;
  id<FSLSubscription> throwingSub = [owner subscribe:^(FSLSnapshot *snap) {
    (void)snap;
    @throw [NSException exceptionWithName:@"ObserverBoom" reason:@"boom" userInfo:nil];
  }];
  id<FSLSubscription> countingSub = [owner subscribe:^(FSLSnapshot *snap) {
    (void)snap;
    observerCalls++;
  }];

  FSLSnapshot *opened = [owner openWithError:&err];
  Require(opened != nil && err == nil, @"Fresh open must succeed");
  Require([opened.status isEqualToString:FSLStatusReady], @"Status ready");
  Require(opened.identity.generation == 0, @"Fresh generation 0");
  Require([opened.identity.environment isEqualToString:@"production"], @"Env production");
  Require(domain.cleanupCount == 1, @"Fresh open runs initial cleanup");
  Require(observerCalls >= 2, @"Healthy observer notified despite throwing observer");
  Require(![[NSFileManager defaultManager] fileExistsAtPath:strayTemp],
          @"Stray temp file removed on open");

  // Registration permanently closed after first open.
  TestCountingDomain *lateDomain = [[TestCountingDomain alloc] initWithName:@"late"];
  err = nil;
  BOOL lateReg = [owner registerCleanupDomain:lateDomain error:&err];
  Require(!lateReg && err != nil && err.code == FSLErrorRegistrationClosed,
          @"Registration must close permanently after first open");

  // Realm creation, capture, and stale realm rejection.
  err = nil;
  FSLRealm *realm1 = [owner createRealmWithError:&err];
  Require(realm1 != nil && err == nil, @"Create realm1");
  FSLCapture *cap1 = [owner captureRealm:realm1 error:&err];
  Require(cap1 != nil && [owner isCurrentCapture:cap1], @"Capture realm1");

  FSLRealm *realm2 = [owner createRealmWithError:&err];
  Require(realm2 != nil && ![realm1 isEqual:realm2], @"Create realm2");
  err = nil;
  Require([owner captureRealm:realm1 error:&err] == nil && err.code == FSLErrorStale,
          @"Old realm1 must be rejected as stale");
  Require(![owner isCurrentCapture:cap1], @"cap1 no longer current");
  err = nil;

  // Redacted credentials description.
  FSLCredentials *secretCreds = [[FSLCredentials alloc] initWithAccessToken:@"tok_secret_123"
                                                               refreshToken:@"ref_secret_456"];
  Require([[secretCreds description] isEqualToString:@"FSLCredentials(REDACTED)"],
          @"Credentials description redacted");
  Require([[secretCreds description] rangeOfString:@"tok_secret_123"].location == NSNotFound,
          @"Credentials description must not leak token");

  [throwingSub cancel];
  [countingSub cancel];

  // Reload from disk preserves installation and generation.
  NSString *origInstall = opened.identity.installation;
  FSLOwner *reloadedOwner = [[FSLOwner alloc] initWithStore:store
                                                environment:@"production"
                                             cleanupDomains:@[ domain ]
                                                      error:&err];
  FSLSnapshot *reloaded = [reloadedOwner openWithError:&err];
  Require(reloaded != nil && [reloaded.identity.installation isEqualToString:origInstall] &&
              reloaded.identity.generation == 0,
          @"Reload preserves installation and generation");

  // Corrupt state file -> reopen recovers cleanly to a fresh identity and runs cleanup.
  Require([@"{\"broken\":true}" writeToFile:store.stateFilePath
                                 atomically:YES
                                   encoding:NSUTF8StringEncoding
                                      error:&err],
          @"Corrupt state file");
  int cleanupsBeforeCorrupt = domain.cleanupCount;
  FSLOwner *recoveredOwner = [[FSLOwner alloc] initWithStore:store
                                                 environment:@"production"
                                              cleanupDomains:@[ domain ]
                                                       error:&err];
  FSLSnapshot *recovered = [recoveredOwner openWithError:&err];
  Require(recovered != nil && [recovered.status isEqualToString:FSLStatusReady],
          @"Corrupt state recovers to ready");
  Require(![recovered.identity.installation isEqualToString:origInstall],
          @"Recovery generates new installation");
  Require(recovered.identity.generation == 0, @"Recovery resets generation to 0");
  Require(domain.cleanupCount == cleanupsBeforeCorrupt + 1,
          @"Recovery runs cleanup domains");

  return @{
    @"ok" : @YES,
    @"freshSnapshot" : [opened toPublicDictionary],
    @"recoveredSnapshot" : [recovered toPublicDictionary],
  };
}

static NSDictionary *RunAuthorityDrainTest(NSString *baseDir) {
  NSString *stateDir = [baseDir stringByAppendingPathComponent:@"authority-state"];
  FSLFileStateStore *store = [[FSLFileStateStore alloc] initWithRootDirectory:stateDir];
  NSError *err = nil;
  FSLOwner *owner = [[FSLOwner alloc] initWithStore:store
                                        environment:@"development"
                                     cleanupDomains:@[]
                                              error:&err];
  FSLIdentityAuthority *authority = [[FSLIdentityAuthority alloc] initWithOwner:owner];
  Require([owner registerCleanupDomain:authority error:&err], @"Register authority");
  Require([owner openWithError:&err] != nil, @"Open authority owner");

  FSLRealm *realm = [owner createRealmWithError:&err];
  FSLCapture *capture = [authority captureRealm:realm error:&err];
  Require(capture != nil, @"Capture for worker");

  std::mutex mtx;
  std::condition_variable cv;
  bool workerEntered = false;
  bool cancelCalled = false;
  std::atomic<bool> workerSawStaleWhileCleanup{false};
  std::atomic<bool> workerClosedLease{false};

  std::thread worker([&]() {
    @autoreleasepool {
      NSError *leaseErr = nil;
      FSLLease *lease = [authority
          enterCapture:capture
         cancelHandler:^{
           {
             std::lock_guard<std::mutex> lock(mtx);
             cancelCalled = true;
           }
           cv.notify_all();
         }
                 error:&leaseErr];
      Require(lease != nil, @"Worker entered lease");
      {
        std::lock_guard<std::mutex> lock(mtx);
        workerEntered = true;
      }
      cv.notify_all();

      // Wait until authority cancels us during logout cleanup.
      {
        std::unique_lock<std::mutex> lock(mtx);
        cv.wait_for(lock, std::chrono::seconds(5), [&]() { return cancelCalled; });
      }
      // Exercise lock-free reads while FSLOwner holds _opMutex in finishCleanup!
      // If FSLOwner locked _opMutex here, this would deadlock.
      BOOL stillCurrent = [owner isCurrentCapture:capture];
      FSLSnapshot *snapDuringCleanup = owner.snapshot;
      if (!stillCurrent && [snapDuringCleanup.status isEqualToString:FSLStatusCleaning]) {
        workerSawStaleWhileCleanup.store(true);
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(30));
      workerClosedLease.store(true);
      [lease close];
    }
  });

  {
    std::unique_lock<std::mutex> lock(mtx);
    Require(cv.wait_for(lock, std::chrono::seconds(5), [&]() { return workerEntered; }),
            @"Worker must enter lease");
  }

  // Trigger logout -> cleanup -> authority.revokeAndDrain must wait for worker!
  FSLSnapshot *afterLogout = [owner logoutWithError:&err];
  Require(afterLogout != nil && err == nil, @"Logout succeeded without deadlock");
  Require(workerClosedLease.load(),
          @"Logout cleanup MUST NOT finish before worker closes its lease");
  Require(workerSawStaleWhileCleanup.load(),
          @"Worker observed cleaning/stale lock-free without deadlocking");
  Require(afterLogout.identity.generation == 1, @"Logout bumped generation");

  worker.join();

  return @{
    @"ok" : @YES,
    @"cancelCalled" : @(cancelCalled),
    @"workerSawStaleWhileCleanup" : @(workerSawStaleWhileCleanup.load()),
    @"workerClosedLeaseBeforeCleanupDone" : @(workerClosedLease.load()),
  };
}

static NSDictionary *RunServicesEndToEndTest(NSString *baseDir) {
  NSString *rootDir = [baseDir stringByAppendingPathComponent:@"services-root"];
  TestAuthProvider *auth = [[TestAuthProvider alloc] init];
  auth.nextAccountId = @"acct_42";
  auth.nextAccessToken = @"secret_bearer_token_v1";
  auth.nextRefreshToken = @"secret_refresh_token_v1";
  auth.nextExpiresDeltaMs = 3600LL * 1000LL;

  TestNetworkExecutor *net = [[TestNetworkExecutor alloc] init];
  FSLHostConfiguration *cfg =
      [[FSLHostConfiguration alloc] initWithRootDirectory:rootDir
                                                   origin:@"https://api.playlet.test"
                                   authenticationProvider:auth
                                          networkExecutor:net
                                          transportPolicy:nil
                                 additionalCleanupDomains:nil];
  NSError *err = nil;
  FSLServices *services = [[FSLServices alloc] initWithConfiguration:cfg
                                                         environment:@"production"
                                                               error:&err];
  Require(services != nil && err == nil, @"Create FSLServices");

  FSLSnapshot *opened = [services openWithError:&err];
  Require(opened != nil && opened.identity.generation == 0, @"Open services");
  FSLRealm *realm0 = [services createRealmWithError:&err];
  Require(realm0 != nil, @"Create realm0");

  // 1. Login via native authentication provider.
  dispatch_semaphore_t sem = dispatch_semaphore_create(0);
  __block FSLSnapshot *loginSnap = nil;
  __block NSError *loginErr = nil;
  [services loginWithRealm:realm0
             accountIdHint:@"hint_42"
                completion:^(FSLSnapshot *snap, NSError *e) {
                  loginSnap = snap;
                  loginErr = e;
                  dispatch_semaphore_signal(sem);
                }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Login timed out");
  Require(loginSnap != nil && loginErr == nil, @"Login succeeded");
  Require(loginSnap.identity.generation == 1, @"Login bumped generation to 1");
  Require([loginSnap.accountId isEqualToString:@"acct_42"], @"Account matches");
  Require([auth.lastIntent isEqualToString:@"login"] &&
              [auth.lastHint isEqualToString:@"hint_42"],
          @"Provider received login intent and hint");

  // Old realm0 must be rejected after login.
  err = nil;
  Require([services storageGetWithRealm:realm0 key:@"k" found:NULL error:&err] == nil &&
              err.code == FSLErrorStale,
          @"Old realm0 rejected after login");

  err = nil;
  FSLRealm *realm1 = [services createRealmWithError:&err];
  Require(realm1 != nil && err == nil, @"Create realm1 after login");
  NSString *loginNamespaceDir =
      [services.storage namespaceDirectoryForIdentity:loginSnap.identity];

  // 2. KV storage & Scoped CAS persistence.
  Require([services storageSetWithRealm:realm1 key:@"theme" value:@"dark" error:&err],
          @"storageSet theme");
  BOOL found = NO;
  NSString *gotTheme =
      [services storageGetWithRealm:realm1 key:@"theme" found:&found error:&err];
  Require(found && [gotTheme isEqualToString:@"dark"], @"storageGet returns dark");
  Require([[NSFileManager defaultManager] fileExistsAtPath:loginNamespaceDir],
          @"Namespace directory exists on disk");

  FSLScopedDocument *doc0 =
      [services readScopedWithRealm:realm1 moduleId:@"feed-cache" error:&err];
  Require(doc0 != nil && doc0.version == 0 && doc0.data == nil, @"Initial scoped doc v0");

  BOOL casUpdated = NO;
  Require([services compareAndSetScopedWithRealm:realm1
                                        moduleId:@"feed-cache"
                                 expectedVersion:0
                                            data:@"{\"items\":[1]}"
                                         updated:&casUpdated
                                           error:&err],
          @"CAS 0->1 call");
  Require(casUpdated, @"CAS 0->1 succeeded");

  // CAS conflict with stale version 0 must return updated == NO (not fatal error).
  casUpdated = YES;
  Require([services compareAndSetScopedWithRealm:realm1
                                        moduleId:@"feed-cache"
                                 expectedVersion:0
                                            data:@"{\"items\":[999]}"
                                         updated:&casUpdated
                                           error:&err],
          @"CAS conflict call");
  Require(!casUpdated, @"CAS conflict rejected stale version 0");

  FSLScopedDocument *doc1 =
      [services readScopedWithRealm:realm1 moduleId:@"feed-cache" error:&err];
  Require(doc1 != nil && doc1.version == 1 &&
              [doc1.data isEqualToString:@"{\"items\":[1]}"],
          @"Scoped doc v1 persisted");

  // 3. Network requests: HTTPS-only enforcement, origin check, native Bearer injection.
  __block FSLNetworkResult *netRes = nil;
  __block NSError *netErr = nil;
  [services networkRequestWithRealm:realm1
                                url:@"http://api.playlet.test/insecure"
                             method:@"GET"
                               body:nil
                            headers:nil
                      authenticated:NO
                           download:NO
                          requestId:nil
                         completion:^(FSLNetworkResult *r, NSError *e) {
                           netRes = r;
                           netErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"HTTP policy check wait");
  Require(netRes == nil && netErr.code == FSLErrorProtocol,
          @"Non-HTTPS rejected by default transport policy");

  // Foreign origin rejected for authenticated request.
  netRes = nil;
  netErr = nil;
  [services networkRequestWithRealm:realm1
                                url:@"https://evil.example.com/steal"
                             method:@"GET"
                               body:nil
                            headers:nil
                      authenticated:YES
                           download:NO
                          requestId:nil
                         completion:^(FSLNetworkResult *r, NSError *e) {
                           netRes = r;
                           netErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Origin check wait");
  Require(netRes == nil && netErr.code == FSLErrorProtocol,
          @"Foreign origin rejected for authenticated request");

  // Authenticated request to configured origin injects native Bearer and strips caller Auth header.
  netRes = nil;
  netErr = nil;
  [services networkRequestWithRealm:realm1
                                url:@"https://api.playlet.test/v1/profile"
                             method:@"GET"
                               body:nil
                            headers:@{@"Authorization" : @"Bearer spoofed"}
                      authenticated:YES
                           download:NO
                          requestId:@"req-auth-1"
                         completion:^(FSLNetworkResult *r, NSError *e) {
                           netRes = r;
                           netErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Auth request wait");
  Require(netRes != nil && netErr == nil && netRes.status == 200, @"Auth request succeeded");
  Require([net.lastAuthHeader isEqualToString:@"Bearer secret_bearer_token_v1"],
          @"Native injected real Bearer token and stripped spoofed Authorization");

  // 4. cancelNetworkRequest cancels in-flight task and waits for full drain.
  net.holdUntilCancelled = YES;
  net.cancelTriggered = NO;
  net.heldRequestDrained = NO;
  __block NSError *cancelledNetErr = nil;
  [services networkRequestWithRealm:realm1
                                url:@"https://api.playlet.test/v1/slow"
                             method:@"GET"
                               body:nil
                            headers:nil
                      authenticated:YES
                           download:NO
                          requestId:@"req-slow-1"
                         completion:^(FSLNetworkResult *r, NSError *e) {
                           (void)r;
                           cancelledNetErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  BOOL didCancel = NO;
  Require([services cancelNetworkRequestWithRealm:realm1
                                        requestId:@"req-slow-1"
                                        cancelled:&didCancel
                                            error:&err],
          @"cancelNetworkRequest call succeeded");
  Require(didCancel && net.cancelTriggered && net.heldRequestDrained,
          @"cancelNetworkRequest cancelled and drained in-flight request");
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Cancelled request completion wait");
  Require(cancelledNetErr != nil && cancelledNetErr.code == FSLErrorStale,
          @"Cancelled request completed with stale error");
  net.holdUntilCancelled = NO;

  // 5. Refresh credentials to short expiry and verify FSLErrorAuthExpired after expiry.
  auth.nextAccessToken = @"secret_bearer_token_v2";
  auth.nextRefreshToken = @"secret_refresh_token_v2";
  auth.nextExpiresDeltaMs = 50;
  __block FSLSnapshot *refreshSnap = nil;
  __block NSError *refreshErr = nil;
  [services refreshWithRealm:realm1
                  completion:^(FSLSnapshot *s, NSError *e) {
                    refreshSnap = s;
                    refreshErr = e;
                    dispatch_semaphore_signal(sem);
                  }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Refresh wait");
  Require(refreshSnap != nil && refreshErr == nil && refreshSnap.identity.generation == 1,
          @"Refresh succeeded without bumping generation");
  Require([auth.lastPreviousAccessToken isEqualToString:@"secret_bearer_token_v1"],
          @"Refresh passed previous native credentials to provider");

  std::this_thread::sleep_for(std::chrono::milliseconds(80));
  netRes = nil;
  netErr = nil;
  [services networkRequestWithRealm:realm1
                                url:@"https://api.playlet.test/v1/expired"
                             method:@"GET"
                               body:nil
                            headers:nil
                      authenticated:YES
                           download:NO
                          requestId:nil
                         completion:^(FSLNetworkResult *r, NSError *e) {
                           netRes = r;
                           netErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Expired request wait");
  Require(netRes == nil && netErr.code == FSLErrorAuthExpired,
          @"Expired credentials rejected with FSLErrorAuthExpired");

  // 6. Logout physically wipes old identity namespace on disk and rejects old realm1.
  FSLSnapshot *logoutSnap = [services logoutWithRealm:realm1 error:&err];
  Require(logoutSnap != nil && err == nil, @"Logout succeeded");
  Require(logoutSnap.identity.generation == 2, @"Logout bumped generation to 2");
  Require(logoutSnap.accountId == nil && logoutSnap.expiresAt == nil,
          @"Logout cleared accountId and expiresAt");
  Require(![[NSFileManager defaultManager] fileExistsAtPath:loginNamespaceDir],
          @"Old identity namespace directory physically wiped on disk by logout");

  err = nil;
  Require([services storageGetWithRealm:realm1 key:@"theme" found:NULL error:&err] == nil &&
              err.code == FSLErrorStale,
          @"Old realm1 rejected after logout");

  // 7. switchEnvironment transitions to staging and bumps generation.
  err = nil;
  FSLRealm *realm2 = [services createRealmWithError:&err];
  Require(realm2 != nil && err == nil, @"Create realm2");
  err = nil;
  FSLSnapshot *switchSnap =
      [services switchRealm:realm2 toEnvironment:@"staging" error:&err];
  Require(switchSnap != nil && err == nil, @"switchEnvironment succeeded");
  Require([switchSnap.identity.environment isEqualToString:@"staging"] &&
              switchSnap.identity.generation == 3,
          @"switchEnvironment moved to staging and bumped generation to 3");

  return @{
    @"ok" : @YES,
    @"loginSnapshot" : [loginSnap toPublicDictionary],
    @"logoutSnapshot" : [logoutSnap toPublicDictionary],
    @"switchSnapshot" : [switchSnap toPublicDictionary],
    @"networkResult" : [netRes ?: [[FSLNetworkResult alloc] initWithStatus:200
                                                                      body:@"ok"
                                                                    handle:nil
                                                                     bytes:2
                                                                   headers:@{}
                                                                    sha256:@"00"] toDictionary],
  };
}

static NSDictionary *RunHostInstallTests(NSString *baseDir) {
  NSString *hostDir = [baseDir stringByAppendingPathComponent:@"host-install"];
  [FSLHost resetForTesting];
  Require(![FSLHost isInstalled], @"FSLHost must not be installed before install");
  Require([FSLHost networkOrigin] == nil, @"FSLHost networkOrigin must be nil before install");

  // Invalid networkOrigin values must fail-closed with FSLErrorProtocol without installing.
  NSArray<NSString *> *invalidOrigins = @[
    @"",
    @"   ",
    @"not-a-url",
    @"http://api.example.com",
    @"http://api.example.com/",
    @"https://",
    @"https:///",
    @"https://user:pass@api.example.com",
    @"https://user@api.example.com/",
    @"https://@api.example.com/",
    @"https://api.example.com/v1",
    @"https://api.example.com/v1/",
    @"https://api.example.com//",
    @"https://api.example.com?foo=bar",
    @"https://api.example.com/?",
    @"https://api.example.com#frag",
    @"https://api.example.com/#",
    @"https://api.example.com:",
    @"https://api.example.com:0",
    @"https://api.example.com:70000",
    @"https://api.example.com\\@evil.example.com/",
    @"https://api.example.com%2f/",
  ];

  for (NSString *badOrigin in invalidOrigins) {
    FSLHostConfiguration *badCfg =
        [[FSLHostConfiguration alloc] initWithRootDirectory:hostDir
                                                     origin:nil
                                     authenticationProvider:nil
                                            networkExecutor:nil
                                            transportPolicy:nil
                                   additionalCleanupDomains:nil];
    badCfg.networkOrigin = badOrigin;
    NSError *err = nil;
    BOOL ok = [FSLHost installWithConfiguration:badCfg error:&err];
    Require(!ok, [NSString stringWithFormat:@"Invalid origin must be rejected: %@", badOrigin]);
    Require(err != nil && [err.domain isEqualToString:FSLErrorDomain] &&
                err.code == FSLErrorProtocol,
            [NSString stringWithFormat:@"Invalid origin must fail with FSLErrorProtocol: %@",
                                       badOrigin]);
    Require(![FSLHost isInstalled],
            [NSString stringWithFormat:@"Host must remain uninstalled after invalid origin: %@",
                                       badOrigin]);
    Require([FSLHost networkOrigin] == nil,
            @"networkOrigin must remain nil after rejected install");
  }

  // Optional nil networkOrigin installs cleanly with nil origin and resets cleanly.
  FSLHostConfiguration *nilOriginCfg =
      [[FSLHostConfiguration alloc] initWithRootDirectory:hostDir
                                                   origin:nil
                                   authenticationProvider:nil
                                          networkExecutor:nil
                                          transportPolicy:nil
                                 additionalCleanupDomains:nil];
  NSError *err = nil;
  Require([FSLHost installWithConfiguration:nilOriginCfg error:&err] && err == nil,
          @"Install with nil networkOrigin must succeed");
  Require([FSLHost isInstalled], @"FSLHost isInstalled must be YES after install");
  Require([FSLHost networkOrigin] == nil,
          @"FSLHost networkOrigin must be nil when installed without origin");

  // Second install while installed must fail with FSLErrorUnavailable.
  err = nil;
  Require(![FSLHost installWithConfiguration:nilOriginCfg error:&err] &&
              err.code == FSLErrorUnavailable,
          @"Second install must fail while already installed");

  [FSLHost resetForTesting];
  Require(![FSLHost isInstalled], @"FSLHost isInstalled must be NO after resetForTesting");
  Require([FSLHost networkOrigin] == nil,
          @"FSLHost networkOrigin must be nil after resetForTesting");

  // Valid HTTPS origins canonicalize to lowercase scheme + host (+ optional non-443 port) + "/".
  NSArray<NSArray<NSString *> *> *validCases = @[
    @[ @"https://api.example.com", @"https://api.example.com/" ],
    @[ @"https://api.example.com/", @"https://api.example.com/" ],
    @[ @"HTTPS://API.Example.COM", @"https://api.example.com/" ],
    @[ @"https://api.example.com:8443", @"https://api.example.com:8443/" ],
    @[ @"https://api.example.com:8443/", @"https://api.example.com:8443/" ],
    @[ @"https://api.example.com:443/", @"https://api.example.com/" ],
  ];

  NSMutableArray<NSString *> *canonicalResults = [NSMutableArray array];
  for (NSArray<NSString *> *pair in validCases) {
    NSString *inputOrigin = pair[0];
    NSString *expectedOrigin = pair[1];
    FSLHostConfiguration *cfg =
        [[FSLHostConfiguration alloc] initWithRootDirectory:hostDir
                                                     origin:nil
                                     authenticationProvider:nil
                                            networkExecutor:nil
                                            transportPolicy:nil
                                   additionalCleanupDomains:nil];
    cfg.networkOrigin = inputOrigin;
    err = nil;
    Require([FSLHost installWithConfiguration:cfg error:&err] && err == nil,
            [NSString stringWithFormat:@"Valid origin must install: %@", inputOrigin]);
    Require([FSLHost isInstalled], @"FSLHost isInstalled must be YES");
    NSString *actualOrigin = [FSLHost networkOrigin];
    Require([actualOrigin isEqualToString:expectedOrigin],
            [NSString stringWithFormat:@"Expected %@ for %@, got %@", expectedOrigin, inputOrigin,
                                       actualOrigin]);
    // Mutating caller configuration after install must not mutate installed host origin.
    cfg.networkOrigin = @"http://evil.example.com";
    Require([[FSLHost networkOrigin] isEqualToString:expectedOrigin],
            @"Post-install config mutation must not affect installed FSLHost networkOrigin");
    [canonicalResults addObject:actualOrigin];
    [FSLHost resetForTesting];
    Require(![FSLHost isInstalled] && [FSLHost networkOrigin] == nil,
            @"resetForTesting must clear installed state and networkOrigin");
  }

  return @{
    @"ok" : @YES,
    @"rejectedCount" : @(invalidOrigins.count),
    @"canonicalResults" : canonicalResults,
  };
}

int main(int argc, char **argv) {
  @autoreleasepool {
    if (argc < 2) {
      fprintf(stderr, "Missing temp directory argument\n");
      return 2;
    }
    NSString *baseDir = [NSString stringWithUTF8String:argv[1]];
    @try {
      NSDictionary *report = @{
        @"owner" : RunOwnerTests(baseDir),
        @"authority" : RunAuthorityDrainTest(baseDir),
        @"services" : RunServicesEndToEndTest(baseDir),
        @"host" : RunHostInstallTests(baseDir),
      };
      NSError *jsonErr = nil;
      NSData *out = [NSJSONSerialization dataWithJSONObject:report
                                                    options:NSJSONWritingSortedKeys
                                                      error:&jsonErr];
      if (out == nil) {
        fprintf(stderr, "JSON error: %s\n", jsonErr.localizedDescription.UTF8String);
        return 3;
      }
      fwrite(out.bytes, 1, out.length, stdout);
      return 0;
    } @catch (NSException *ex) {
      fprintf(stderr, "FAILED [%s]: %s\n", ex.name.UTF8String, ex.reason.UTF8String);
      return 1;
    }
  }
}
`;

function compileAndRunNativeSuite() {
  if (cachedReport) return cachedReport;
  workDir = mkdtempSync(path.join(tmpdir(), "ios-session-lite-"));
  const umbrellaIncludeDir = createSessionLiteUmbrellaIncludeDir(workDir, ROOT);
  const harnessPath = path.join(workDir, "main.mm");
  const runDir = path.join(workDir, "run");
  compiledBinary = path.join(workDir, "ios-session-lite-tests");
  writeFileSync(harnessPath, HARNESS_MM, "utf8");

  const compile = spawnSync(
    "clang++",
    [
      "-x",
      "objective-c++",
      "-std=c++20",
      "-fobjc-arc",
      "-Wall",
      "-Wextra",
      "-Werror",
      "-I",
      umbrellaIncludeDir,
      OWNER_MM,
      HOST_MM,
      harnessPath,
      "-framework",
      "Foundation",
      "-framework",
      "Security",
      "-o",
      compiledBinary,
    ],
    { cwd: ROOT, encoding: "utf8" },
  );
  assert.equal(
    compile.status,
    0,
    `clang++ compilation failed:\n${compile.stderr}\n${compile.stdout}`,
  );

  const exec = spawnSync(compiledBinary, [runDir], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(
    exec.status,
    0,
    `Native test binary failed:\n${exec.stderr}\n${exec.stdout}`,
  );
  cachedReport = JSON.parse(exec.stdout);
  return cachedReport;
}

const isDarwin = process.platform === "darwin";

test(
  "iOS Session Lite: FSLOwner lifecycle, registration lock, corruption recovery, realms & redaction",
  { skip: !isDarwin },
  () => {
    const report = compileAndRunNativeSuite();
    assert.equal(report.owner.ok, true);
    validatePublicSnapshot(report.owner.freshSnapshot);
    assert.equal(report.owner.freshSnapshot.status, "ready");
    assert.equal(report.owner.freshSnapshot.generation, 0);
    assert.equal(report.owner.freshSnapshot.accountId, null);
    assert.equal(report.owner.freshSnapshot.expiresAt, null);

    validatePublicSnapshot(report.owner.recoveredSnapshot);
    assert.equal(report.owner.recoveredSnapshot.status, "ready");
    assert.equal(report.owner.recoveredSnapshot.generation, 0);
    assert.notEqual(
      report.owner.recoveredSnapshot.installation,
      report.owner.freshSnapshot.installation,
    );
  },
);

test(
  "iOS Session Lite: FSLIdentityAuthority concurrent worker lease cancel & drain without deadlock",
  { skip: !isDarwin },
  () => {
    const report = compileAndRunNativeSuite();
    assert.equal(report.authority.ok, true);
    assert.equal(report.authority.cancelCalled, true);
    assert.equal(report.authority.workerSawStaleWhileCleanup, true);
    assert.equal(report.authority.workerClosedLeaseBeforeCleanupDone, true);
  },
);

test(
  "iOS Session Lite: FSLServices end-to-end login, storage, CAS, auth network, cancel, switch & wipe",
  { skip: !isDarwin },
  () => {
    const report = compileAndRunNativeSuite();
    assert.equal(report.services.ok, true);

    validatePublicSnapshot(report.services.loginSnapshot);
    assert.equal(report.services.loginSnapshot.generation, 1);
    assert.equal(report.services.loginSnapshot.accountId, "acct_42");
    assert.equal(typeof report.services.loginSnapshot.expiresAt, "number");

    validatePublicSnapshot(report.services.logoutSnapshot);
    assert.equal(report.services.logoutSnapshot.generation, 2);
    assert.equal(report.services.logoutSnapshot.accountId, null);
    assert.equal(report.services.logoutSnapshot.expiresAt, null);

    validatePublicSnapshot(report.services.switchSnapshot);
    assert.equal(report.services.switchSnapshot.environment, "staging");
    assert.equal(report.services.switchSnapshot.generation, 3);
    assert.equal(report.services.switchSnapshot.accountId, null);
    assert.equal(report.services.switchSnapshot.expiresAt, null);
  },
);

test(
  "iOS Session Lite: FSLHost install state, resetForTesting & strict HTTPS networkOrigin validation",
  { skip: !isDarwin },
  () => {
    const report = compileAndRunNativeSuite();
    assert.equal(report.host.ok, true);
    assert.ok(report.host.rejectedCount >= 20);
    assert.deepEqual(report.host.canonicalResults, [
      "https://api.example.com/",
      "https://api.example.com/",
      "https://api.example.com/",
      "https://api.example.com:8443/",
      "https://api.example.com:8443/",
      "https://api.example.com/",
    ]);
  },
);

test("iOS Session Lite: FoundationSessionLiteModule RN bridge contract & protocol 4 exports", () => {
  const headerSource = readFileSync(MODULE_H, "utf8");
  const moduleSource = readFileSync(MODULE_MM, "utf8");

  assert.match(
    headerSource,
    /@interface\s+FoundationSessionLiteModule\s*:\s*RCTEventEmitter\s*<[^>]*RCTBridgeModule[^>]*>/,
  );

  // Parse using the repository's actual native-bridge-contract tokenizer/extractor.
  const implementations = extractObjCBridges(moduleSource);
  assert.equal(implementations.length, 1);
  const impl = implementations[0];
  assert.equal(impl.implementation, "FoundationSessionLiteModule");
  assert.equal(impl.module, "FoundationSessionLite");

  const exportedMethods = impl.declarations
    .filter((d) => d.kind === "method")
    .map((d) => d.jsName)
    .sort();

  assert.deepEqual(exportedMethods, [
    "cancelNetworkRequest",
    "closeRealm",
    "compareAndSetScoped",
    "createRealm",
    "getCapabilities",
    "getSnapshot",
    "login",
    "logout",
    "networkRequest",
    "open",
    "readScoped",
    "refresh",
    "storageGet",
    "storageSet",
    "switchEnvironment",
  ]);

  const constantsMatch = moduleSource.match(
    /-\s*\(NSDictionary\s*\*\)\s*constantsToExport\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(constantsMatch, "constantsToExport implementation must exist");
  assert.match(
    constantsMatch[1],
    /@"enabled"\s*:\s*@\s*\(\s*\[FSLHost\s+isInstalled\]\s*\)/,
  );
  assert.match(
    constantsMatch[1],
    /@"networkOrigin"\s*:\s*\[FSLHost\s+networkOrigin\]\s*\?:\s*\[NSNull\s+null\]/,
  );
  assert.match(
    moduleSource,
    /\+\s*\(BOOL\)\s*requiresMainQueueSetup\s*\{\s*return\s+NO;\s*\}/,
  );
  assert.match(moduleSource, /@"protocol"\s*:\s*@4/);
  assert.match(moduleSource, /@"platform"\s*:\s*@"ios"/);
  assert.match(moduleSource, /@"storeSchema"\s*:\s*@4/);
  assert.match(moduleSource, /@"singleProcess"\s*:\s*@YES/);
  assert.match(moduleSource, /@"FoundationSessionLiteChanged"/);
  assert.match(moduleSource, /-\s*\(void\)invalidate\s*\{/);
});
