import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createSessionLiteUmbrellaIncludeDir } from "./ios-umbrella-include.mjs";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const LITE_DIR = path.join(ROOT, "packages/foundation-native-session/ios/lite");
const BOILERPLATE_IOS_DIR = path.join(ROOT, "apps/mobile/ios/Boilerplate");
const PLAYLET_IOS_DIR = path.join(BOILERPLATE_IOS_DIR, "Playlet");
const INFO_PLIST = path.join(BOILERPLATE_IOS_DIR, "Info.plist");

const OWNER_MM = path.join(LITE_DIR, "FoundationSessionLiteOwner.mm");
const HOST_MM = path.join(LITE_DIR, "FoundationSessionLiteHost.mm");
const REGISTRY_MM = path.join(
  BOILERPLATE_IOS_DIR,
  "FoundationSessionLiteHostRegistry.mm",
);
const AUTH_PROVIDER_H = path.join(PLAYLET_IOS_DIR, "PlayletAuthProvider.h");
const AUTH_PROVIDER_MM = path.join(PLAYLET_IOS_DIR, "PlayletAuthProvider.mm");
const DEEPLINK_PARSER_MM = path.join(PLAYLET_IOS_DIR, "PlayletDeepLinkParser.mm");
const CAPABILITIES_H = path.join(PLAYLET_IOS_DIR, "PlayletNativeCapabilities.h");
const CAPABILITIES_MM = path.join(PLAYLET_IOS_DIR, "PlayletNativeCapabilities.mm");
const APP_DELEGATE_SWIFT = path.join(BOILERPLATE_IOS_DIR, "AppDelegate.swift");
const BRIDGING_HEADER_H = path.join(
  ROOT,
  "apps/mobile/ios/Boilerplate-Bridging-Header.h",
);
const PBXPROJ_PATH = path.join(
  ROOT,
  "apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj",
);

const isDarwin = process.platform === "darwin";

let workDir;
let cachedReport;

after(() => {
  if (workDir) {
    rmSync(workDir, { recursive: true, force: true });
    workDir = null;
  }
});

const HARNESS_MM = String.raw`
#import <FoundationNativeSession/FoundationSessionLiteHost.h>
#import "FoundationSessionLiteHostRegistry.h"
#import "PlayletAuthProvider.h"
#import "PlayletDeepLinkParser.h"
#import "PlayletNativeCapabilities.h"

#include <mutex>

static void Require(BOOL cond, NSString *message) {
  if (!cond) {
    @throw [NSException exceptionWithName:@"PlayletIOSTestFailure"
                                   reason:message
                                 userInfo:nil];
  }
}

#pragma mark - In-process NSURLProtocol Mock Server (mirrors PlayletMockServer auth API)

static std::mutex gMockMutex;
static NSMutableDictionary<NSString *, NSString *> *gValidRefreshTokens = nil;
static int gTokenSeq = 0;
static BOOL gSimulateNetworkOffline = NO;

static void ResetMockAuthState(void) {
  std::lock_guard<std::mutex> lock(gMockMutex);
  gValidRefreshTokens = [NSMutableDictionary dictionary];
  gTokenSeq = 0;
  gSimulateNetworkOffline = NO;
}

static void ExpireAllRefreshTokensForUser(NSString *username) {
  std::lock_guard<std::mutex> lock(gMockMutex);
  NSArray<NSString *> *keys = [gValidRefreshTokens allKeys];
  for (NSString *tok in keys) {
    if ([gValidRefreshTokens[tok] isEqualToString:username]) {
      [gValidRefreshTokens removeObjectForKey:tok];
    }
  }
}

static NSData *ReadRequestBody(NSURLRequest *request) {
  if (request.HTTPBody != nil) {
    return request.HTTPBody;
  }
  NSInputStream *stream = request.HTTPBodyStream;
  if (stream == nil) {
    return [NSData data];
  }
  NSMutableData *buffer = [NSMutableData data];
  [stream open];
  uint8_t chunk[1024];
  while (stream.hasBytesAvailable) {
    NSInteger read = [stream read:chunk maxLength:sizeof(chunk)];
    if (read <= 0) {
      break;
    }
    [buffer appendBytes:chunk length:(NSUInteger)read];
  }
  [stream close];
  return buffer;
}

@interface PlayletMockURLProtocol : NSURLProtocol
@end

@implementation PlayletMockURLProtocol

+ (BOOL)canInitWithRequest:(NSURLRequest *)request {
  return request.URL != nil;
}

+ (NSURLRequest *)canonicalRequestForRequest:(NSURLRequest *)request {
  return request;
}

- (void)respondWithStatus:(NSInteger)status jsonObject:(NSDictionary *)obj {
  NSData *data = [NSJSONSerialization dataWithJSONObject:obj options:0 error:nil];
  NSHTTPURLResponse *resp =
      [[NSHTTPURLResponse alloc] initWithURL:self.request.URL
                                  statusCode:status
                                 HTTPVersion:@"HTTP/1.1"
                                headerFields:@{@"Content-Type" : @"application/json"}];
  [self.client URLProtocol:self
        didReceiveResponse:resp
        cacheStoragePolicy:NSURLCacheStorageNotAllowed];
  [self.client URLProtocol:self didLoadData:data];
  [self.client URLProtocolDidFinishLoading:self];
}

- (void)startLoading {
  BOOL offline = NO;
  {
    std::lock_guard<std::mutex> lock(gMockMutex);
    offline = gSimulateNetworkOffline;
  }
  if (offline) {
    NSError *netErr = [NSError errorWithDomain:NSURLErrorDomain
                                          code:NSURLErrorNotConnectedToInternet
                                      userInfo:nil];
    [self.client URLProtocol:self didFailWithError:netErr];
    return;
  }

  NSString *path = self.request.URL.path ?: @"";
  NSString *method = self.request.HTTPMethod ?: @"GET";
  NSData *rawBody = ReadRequestBody(self.request);
  NSDictionary *body =
      rawBody.length > 0 ? [NSJSONSerialization JSONObjectWithData:rawBody options:0 error:nil] : @{};
  if (![body isKindOfClass:NSDictionary.class]) {
    [self respondWithStatus:400
                 jsonObject:@{@"error" : @{@"code" : @"INVALID_JSON", @"message" : @"Invalid JSON"}}];
    return;
  }

  if ([method isEqualToString:@"POST"] && [path isEqualToString:@"/api/v1/auth/login"]) {
    NSString *username = [body[@"username"] isKindOfClass:NSString.class]
                             ? ((NSString *)body[@"username"]).lowercaseString
                             : @"";
    NSString *password = [body[@"password"] isKindOfClass:NSString.class] ? body[@"password"] : @"";
    BOOL validUser = ([username isEqualToString:@"alice"] || [username isEqualToString:@"bob"]);
    if (!validUser || ![password isEqualToString:@"playlet123"]) {
      [self respondWithStatus:401
                   jsonObject:@{
                     @"error" : @{
                       @"code" : @"INVALID_CREDENTIALS",
                       @"message" : @"账号或密码错误",
                     }
                   }];
      return;
    }

    NSString *accessToken = nil;
    NSString *refreshToken = nil;
    {
      std::lock_guard<std::mutex> lock(gMockMutex);
      gTokenSeq++;
      accessToken = [NSString stringWithFormat:@"at_%@_%04d", username, gTokenSeq];
      refreshToken = [NSString stringWithFormat:@"rt_%@_%04d", username, gTokenSeq];
      gValidRefreshTokens[refreshToken] = username;
    }
    NSString *userId = [NSString stringWithFormat:@"u_%@", username];
    NSString *tier = [username isEqualToString:@"alice"] ? @"vip" : @"standard";
    [self respondWithStatus:200
                 jsonObject:@{
                   @"accessToken" : accessToken,
                   @"refreshToken" : refreshToken,
                   @"expiresInSec" : @3600,
                   @"user" : @{
                     @"userId" : userId,
                     @"username" : username,
                     @"tier" : tier,
                   },
                 }];
    return;
  }

  if ([method isEqualToString:@"POST"] && [path isEqualToString:@"/api/v1/auth/refresh"]) {
    NSString *rt = [body[@"refreshToken"] isKindOfClass:NSString.class] ? body[@"refreshToken"] : @"";
    NSString *username = nil;
    NSString *accessToken = nil;
    NSString *refreshToken = nil;
    {
      std::lock_guard<std::mutex> lock(gMockMutex);
      username = gValidRefreshTokens[rt];
      if (username != nil) {
        [gValidRefreshTokens removeObjectForKey:rt];
        gTokenSeq++;
        accessToken = [NSString stringWithFormat:@"at_%@_%04d", username, gTokenSeq];
        refreshToken = [NSString stringWithFormat:@"rt_%@_%04d", username, gTokenSeq];
        gValidRefreshTokens[refreshToken] = username;
      }
    }
    if (username == nil) {
      [self respondWithStatus:401
                   jsonObject:@{
                     @"error" : @{
                       @"code" : @"REFRESH_EXPIRED",
                       @"message" : @"刷新令牌已失效，请重新登录",
                     }
                   }];
      return;
    }
    NSString *userId = [NSString stringWithFormat:@"u_%@", username];
    [self respondWithStatus:200
                 jsonObject:@{
                   @"accessToken" : accessToken,
                   @"refreshToken" : refreshToken,
                   @"expiresInSec" : @3600,
                   @"user" : @{
                     @"userId" : userId,
                     @"username" : username,
                     @"tier" : [username isEqualToString:@"alice"] ? @"vip" : @"standard",
                   },
                 }];
    return;
  }

  [self respondWithStatus:404
               jsonObject:@{@"error" : @{@"code" : @"NOT_FOUND", @"message" : @"Not Found"}}];
}

- (void)stopLoading {
}

@end

#pragma mark - Tests

static NSDictionary *RunDeepLinkParserTests(void) {
  PlayletDeepLinkRoute *r1 =
      [PlayletDeepLinkParser parseURLString:@"playletstore://playlet/pl-1001?episode=4"];
  Require(r1 != nil, @"Valid deep link must parse");
  Require([r1.playletId isEqualToString:@"pl-1001"], @"playletId mismatch");
  Require(r1.episode == 4, @"episode must be 4");
  Require(!r1.episodeWasClamped, @"valid episode must not be clamped");
  Require([r1.canonicalURL.absoluteString
              isEqualToString:@"playletstore://playlet/pl-1001?episode=4"],
          @"canonical URL mismatch");
  Require([PlayletDeepLinkParser isPlayletSchemeURL:r1.canonicalURL],
          @"isPlayletSchemeURL must be YES");

  PlayletDeepLinkRoute *r2 =
      [PlayletDeepLinkParser parseURLString:@"playletstore://playlet/pl-1002"];
  Require(r2 != nil && [r2.playletId isEqualToString:@"pl-1002"] && r2.episode == 1 &&
              !r2.episodeWasClamped,
          @"Missing episode must default to 1 without clamped flag");

  PlayletDeepLinkRoute *r3 =
      [PlayletDeepLinkParser parseURLString:@"PLAYLETSTORE://PLAYLET/pl_1003/?episode=20"];
  Require(r3 != nil && [r3.playletId isEqualToString:@"pl_1003"] && r3.episode == 20 &&
              !r3.episodeWasClamped,
          @"Case-insensitive scheme/host and max episode 20 must parse");

  NSArray<NSString *> *clampedCases = @[
    @"playletstore://playlet/pl-1001?episode=0",
    @"playletstore://playlet/pl-1001?episode=-5",
    @"playletstore://playlet/pl-1001?episode=21",
    @"playletstore://playlet/pl-1001?episode=99999",
    @"playletstore://playlet/pl-1001?episode=abc",
    @"playletstore://playlet/pl-1001?episode=3abc",
    @"playletstore://playlet/pl-1001?episode=",
  ];
  for (NSString *urlStr in clampedCases) {
    PlayletDeepLinkRoute *r = [PlayletDeepLinkParser parseURLString:urlStr];
    Require(r != nil && r.episode == 1 && r.episodeWasClamped,
            [NSString stringWithFormat:@"Expected clamped episode=1 for %@", urlStr]);
  }

  PlayletDeepLinkRoute *rCustom =
      [PlayletDeepLinkParser parseURLString:@"playletstore://playlet/pl-1001?episode=25"
                                 maxEpisode:30];
  Require(rCustom != nil && rCustom.episode == 25 && !rCustom.episodeWasClamped,
          @"Custom maxEpisode=30 must accept episode 25");

  NSArray<NSString *> *invalidCases = @[
    @"",
    @"not-a-url",
    @"https://playlet/pl-1001?episode=1",
    @"foundation-debug://playlet/pl-1001",
    @"playletstore://other/pl-1001",
    @"playletstore:///pl-1001",
    @"playletstore://playlet",
    @"playletstore://playlet/",
    @"playletstore://playlet/pl-1001/extra",
    @"playletstore://playlet/..",
    @"playletstore://playlet/pl%201001",
    @"playletstore://user@playlet/pl-1001",
    @"playletstore://playlet:8080/pl-1001",
  ];
  for (NSString *badStr in invalidCases) {
    PlayletDeepLinkRoute *r = [PlayletDeepLinkParser parseURLString:badStr];
    Require(r == nil, [NSString stringWithFormat:@"Invalid deep link must be rejected: %@", badStr]);
  }
  Require([PlayletDeepLinkParser parseURL:nil] == nil, @"nil URL must return nil");
  Require(![PlayletDeepLinkParser isPlayletSchemeURL:[NSURL URLWithString:@"https://example.com"]],
          @"https must not match playletstore scheme");

  return @{
    @"ok" : @YES,
    @"clampedChecked" : @(clampedCases.count),
    @"invalidRejected" : @(invalidCases.count),
  };
}

static NSDictionary *RunAuthProviderTests(NSString *baseDir) {
  ResetMockAuthState();

  PlayletAuthProvider *defaultProvider = [[PlayletAuthProvider alloc] init];
  Require([defaultProvider.baseURL.absoluteString isEqualToString:@"http://127.0.0.1:18080"],
          @"Default baseURL must be http://127.0.0.1:18080");

  NSURLSessionConfiguration *mockCfg = [NSURLSessionConfiguration ephemeralSessionConfiguration];
  mockCfg.protocolClasses = @[ [PlayletMockURLProtocol class] ];
  NSURLSession *mockSession = [NSURLSession sessionWithConfiguration:mockCfg];

  NSURL *baseURL = [NSURL URLWithString:@"http://127.0.0.1:18080"];
  PlayletAuthProvider *provider = [[PlayletAuthProvider alloc] initWithBaseURL:baseURL
                                                                       session:mockSession];
  FSLIdentity *identity = [[FSLIdentity alloc] initWithInstallation:@"inst-ios-test"
                                                        environment:@"development"
                                                         generation:0];
  dispatch_semaphore_t sem = dispatch_semaphore_create(0);

  // 1. Login as alice
  FSLAuthenticationRequest *aliceReq =
      [[FSLAuthenticationRequest alloc] initWithIntent:@"login"
                                              identity:identity
                                         accountIdHint:@"alice"
                                           credentials:nil];
  __block FSLAuthenticationResult *aliceRes = nil;
  __block NSError *aliceErr = nil;
  [provider authenticateWithRequest:aliceReq
                         completion:^(FSLAuthenticationResult *r, NSError *e) {
                           aliceRes = r;
                           aliceErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Alice login timed out");
  Require(aliceRes != nil && aliceErr == nil,
          [NSString stringWithFormat:@"Alice login must succeed (err=%@)",
                                     aliceErr.localizedDescription ?: @"nil"]);
  Require([aliceRes.accountId isEqualToString:@"u_alice"], @"Alice accountId must be u_alice");
  Require([aliceRes.credentials.accessToken hasPrefix:@"at_alice_"], @"Alice accessToken prefix");
  Require([aliceRes.credentials.refreshToken hasPrefix:@"rt_alice_"], @"Alice refreshToken prefix");
  Require(aliceRes.expiresAt > FSLCurrentEpochMillis(), @"Alice expiresAt must be in the future");
  Require([[provider description] rangeOfString:aliceRes.credentials.accessToken].location ==
              NSNotFound,
          @"Provider description must never leak tokens");

  // 2. Login as bob (via u_bob alias)
  FSLAuthenticationRequest *bobReq =
      [[FSLAuthenticationRequest alloc] initWithIntent:@"login"
                                              identity:identity
                                         accountIdHint:@"u_bob"
                                           credentials:nil];
  __block FSLAuthenticationResult *bobRes = nil;
  __block NSError *bobErr = nil;
  [provider authenticateWithRequest:bobReq
                         completion:^(FSLAuthenticationResult *r, NSError *e) {
                           bobRes = r;
                           bobErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Bob login timed out");
  Require(bobRes != nil && bobErr == nil && [bobRes.accountId isEqualToString:@"u_bob"],
          @"Bob login must succeed with u_bob");

  // 3. Refresh alice tokens (verifying rotation)
  FSLAuthenticationRequest *refreshReq =
      [[FSLAuthenticationRequest alloc] initWithIntent:@"refresh"
                                              identity:identity
                                         accountIdHint:nil
                                           credentials:aliceRes.credentials];
  __block FSLAuthenticationResult *refreshRes = nil;
  __block NSError *refreshErr = nil;
  [provider authenticateWithRequest:refreshReq
                         completion:^(FSLAuthenticationResult *r, NSError *e) {
                           refreshRes = r;
                           refreshErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Refresh timed out");
  Require(refreshRes != nil && refreshErr == nil, @"Refresh must succeed");
  Require([refreshRes.accountId isEqualToString:@"u_alice"], @"Refresh accountId must be u_alice");
  Require(![refreshRes.credentials.accessToken isEqualToString:aliceRes.credentials.accessToken],
          @"Refresh must rotate accessToken");
  Require(![refreshRes.credentials.refreshToken isEqualToString:aliceRes.credentials.refreshToken],
          @"Refresh must rotate refreshToken");

  // 4. Expired refresh token -> FSLErrorAuthExpired
  ExpireAllRefreshTokensForUser(@"alice");
  FSLAuthenticationRequest *expiredRefreshReq =
      [[FSLAuthenticationRequest alloc] initWithIntent:@"refresh"
                                              identity:identity
                                         accountIdHint:nil
                                           credentials:refreshRes.credentials];
  __block FSLAuthenticationResult *expiredRes = nil;
  __block NSError *expiredErr = nil;
  [provider authenticateWithRequest:expiredRefreshReq
                         completion:^(FSLAuthenticationResult *r, NSError *e) {
                           expiredRes = r;
                           expiredErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Expired refresh timed out");
  Require(expiredRes == nil && expiredErr != nil && expiredErr.code == FSLErrorAuthExpired,
          @"Expired refresh token must map to FSLErrorAuthExpired");

  // 5. Invalid credentials -> FSLErrorAuthRejected (no password echoed)
  FSLAuthenticationRequest *badPassReq =
      [[FSLAuthenticationRequest alloc] initWithIntent:@"login"
                                              identity:identity
                                         accountIdHint:@"alice:wrongpass"
                                           credentials:nil];
  __block FSLAuthenticationResult *badPassRes = nil;
  __block NSError *badPassErr = nil;
  [provider authenticateWithRequest:badPassReq
                         completion:^(FSLAuthenticationResult *r, NSError *e) {
                           badPassRes = r;
                           badPassErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Bad password login timed out");
  Require(badPassRes == nil && badPassErr != nil && badPassErr.code == FSLErrorAuthRejected,
          @"Invalid credentials must map to FSLErrorAuthRejected");
  Require([badPassErr.localizedDescription rangeOfString:@"wrongpass"].location == NSNotFound,
          @"Error message must never echo password");

  // 6. Offline transport error -> FSLErrorUnavailable
  {
    std::lock_guard<std::mutex> lock(gMockMutex);
    gSimulateNetworkOffline = YES;
  }
  __block NSError *offlineErr = nil;
  [provider authenticateWithRequest:aliceReq
                         completion:^(FSLAuthenticationResult *r, NSError *e) {
                           (void)r;
                           offlineErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Offline test timed out");
  Require(offlineErr != nil && offlineErr.code == FSLErrorUnavailable,
          @"Network failure must map to FSLErrorUnavailable");
  {
    std::lock_guard<std::mutex> lock(gMockMutex);
    gSimulateNetworkOffline = NO;
  }

  // 7. Missing credentials on refresh -> FSLErrorAuthExpired
  FSLAuthenticationRequest *missingCredReq =
      [[FSLAuthenticationRequest alloc] initWithIntent:@"refresh"
                                              identity:identity
                                         accountIdHint:nil
                                           credentials:nil];
  __block NSError *missingCredErr = nil;
  [provider authenticateWithRequest:missingCredReq
                         completion:^(FSLAuthenticationResult *r, NSError *e) {
                           (void)r;
                           missingCredErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Missing cred wait");
  Require(missingCredErr != nil && missingCredErr.code == FSLErrorAuthExpired,
          @"Missing refresh credentials must fail with FSLErrorAuthExpired");

  // 8. Unsupported intent -> FSLErrorProtocol
  FSLAuthenticationRequest *badIntentReq =
      [[FSLAuthenticationRequest alloc] initWithIntent:@"unknown_intent"
                                              identity:identity
                                         accountIdHint:nil
                                           credentials:nil];
  __block NSError *badIntentErr = nil;
  [provider authenticateWithRequest:badIntentReq
                         completion:^(FSLAuthenticationResult *r, NSError *e) {
                           (void)r;
                           badIntentErr = e;
                           dispatch_semaphore_signal(sem);
                         }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"Bad intent wait");
  Require(badIntentErr != nil && badIntentErr.code == FSLErrorProtocol,
          @"Unsupported intent must fail with FSLErrorProtocol");

  // 9. End-to-end FSLServices integration (login -> refresh -> logout) with PlayletAuthProvider
  NSString *servicesRoot = [baseDir stringByAppendingPathComponent:@"playlet-services"];
  FSLHostConfiguration *cfg = [[FSLHostConfiguration alloc]
         initWithRootDirectory:servicesRoot
                        origin:nil
        authenticationProvider:provider
               networkExecutor:[[FSLURLSessionNetworkExecutor alloc] init]
               transportPolicy:^BOOL(NSURL *url) {
                 return [url.scheme.lowercaseString isEqualToString:@"https"] ||
                        ([url.scheme.lowercaseString isEqualToString:@"http"] &&
                         ([url.host isEqualToString:@"127.0.0.1"] ||
                          [url.host isEqualToString:@"localhost"]));
               }
      additionalCleanupDomains:nil];
  NSError *err = nil;
  FSLServices *services = [[FSLServices alloc] initWithConfiguration:cfg
                                                         environment:@"development"
                                                               error:&err];
  Require(services != nil && err == nil, @"Init FSLServices with PlayletAuthProvider");
  Require([services openWithError:&err] != nil && err == nil, @"Open FSLServices");
  FSLRealm *realm0 = [services createRealmWithError:&err];
  Require(realm0 != nil && err == nil, @"Create realm0");

  __block FSLSnapshot *svcLoginSnap = nil;
  __block NSError *svcLoginErr = nil;
  [services loginWithRealm:realm0
             accountIdHint:@"alice"
                completion:^(FSLSnapshot *s, NSError *e) {
                  svcLoginSnap = s;
                  svcLoginErr = e;
                  dispatch_semaphore_signal(sem);
                }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"FSLServices login timed out");
  Require(svcLoginSnap != nil && svcLoginErr == nil &&
              [svcLoginSnap.accountId isEqualToString:@"u_alice"] &&
              svcLoginSnap.identity.generation == 1,
          @"FSLServices login with PlayletAuthProvider must authenticate u_alice");

  FSLRealm *realm1 = [services createRealmWithError:&err];
  Require(realm1 != nil && err == nil, @"Create realm1");

  __block FSLSnapshot *svcRefreshSnap = nil;
  __block NSError *svcRefreshErr = nil;
  [services refreshWithRealm:realm1
                  completion:^(FSLSnapshot *s, NSError *e) {
                    svcRefreshSnap = s;
                    svcRefreshErr = e;
                    dispatch_semaphore_signal(sem);
                  }];
  Require(dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) == 0,
          @"FSLServices refresh timed out");
  Require(svcRefreshSnap != nil && svcRefreshErr == nil &&
              [svcRefreshSnap.accountId isEqualToString:@"u_alice"] &&
              svcRefreshSnap.identity.generation == 1,
          @"FSLServices refresh with PlayletAuthProvider must succeed without bumping generation");

  FSLSnapshot *svcLogoutSnap = [services logoutWithRealm:realm1 error:&err];
  Require(svcLogoutSnap != nil && err == nil && svcLogoutSnap.accountId == nil &&
              svcLogoutSnap.identity.generation == 2,
          @"FSLServices logout must clear accountId and bump generation to 2");

  [mockSession invalidateAndCancel];

  return @{
    @"ok" : @YES,
    @"aliceAccountId" : aliceRes.accountId,
    @"bobAccountId" : bobRes.accountId,
    @"rotatedTokens" : @YES,
    @"servicesGenerationAfterLogout" : @(svcLogoutSnap.identity.generation),
  };
}

static NSDictionary *RunHostRegistryTests(void) {
  [FoundationSessionLiteHostRegistry resetForTesting];
  Require(![FoundationSessionLiteHostRegistry hasRegistration],
          @"Registry must be empty initially");
  Require([FoundationSessionLiteHostRegistry resolveAuthenticationProvider] == nil,
          @"Unregistered provider must resolve to nil");
  Require([FoundationSessionLiteHostRegistry registeredNetworkOrigin] == nil,
          @"Unregistered networkOrigin must be nil");

  // Declarative lazy factory registration via PlayletAuthProvider
  [PlayletAuthProvider registerWithHostRegistryWithBaseURL:nil
                                             networkOrigin:@"https://api.playlet.test"];
  Require([FoundationSessionLiteHostRegistry hasRegistration],
          @"Registry must report hasRegistration after PlayletAuthProvider registration");
  Require([[FoundationSessionLiteHostRegistry registeredNetworkOrigin]
              isEqualToString:@"https://api.playlet.test"],
          @"Registered networkOrigin mismatch");

  id<FSLAuthenticationProvider> resolved1 =
      [FoundationSessionLiteHostRegistry resolveAuthenticationProvider];
  id<FSLAuthenticationProvider> resolved2 =
      [FoundationSessionLiteHostRegistry resolveAuthenticationProvider];
  Require(resolved1 != nil && [resolved1 isKindOfClass:PlayletAuthProvider.class],
          @"Resolved provider must be PlayletAuthProvider");
  Require(resolved1 == resolved2, @"Lazy factory result must be cached across resolves");
  Require([((PlayletAuthProvider *)resolved1).baseURL.absoluteString
              isEqualToString:@"http://127.0.0.1:18080"],
          @"Default baseURL must be applied when nil passed");

  // Direct provider registration replaces factory
  NSURL *customURL = [NSURL URLWithString:@"https://auth.playlet.test"];
  PlayletAuthProvider *direct = [[PlayletAuthProvider alloc] initWithBaseURL:customURL];
  [FoundationSessionLiteHostRegistry registerAuthenticationProvider:direct
                                                      networkOrigin:@"https://auth.playlet.test"];
  Require([FoundationSessionLiteHostRegistry resolveAuthenticationProvider] == direct,
          @"Direct provider registration must return registered instance");
  Require([[FoundationSessionLiteHostRegistry registeredNetworkOrigin]
              isEqualToString:@"https://auth.playlet.test"],
          @"Direct registration networkOrigin mismatch");

  [FoundationSessionLiteHostRegistry resetForTesting];
  Require(![FoundationSessionLiteHostRegistry hasRegistration],
          @"resetForTesting must clear hasRegistration");
  Require([FoundationSessionLiteHostRegistry resolveAuthenticationProvider] == nil,
          @"resetForTesting must clear resolved provider");
  Require([FoundationSessionLiteHostRegistry registeredNetworkOrigin] == nil,
          @"resetForTesting must clear networkOrigin");

  return @{
    @"ok" : @YES,
    @"cachedFactory" : @YES,
    @"directOverride" : @YES,
  };
}

static NSDictionary *RunNativeCapabilitiesTests(void) {
  [PlayletNativeCapabilities resetForTesting];
  Require(![PlayletNativeCapabilities isInstalled],
          @"Capabilities must start uninstalled after reset");

  NSArray<NSString *> *managers = [PlayletNativeCapabilities registeredNativeViewManagers];
  Require(managers.count == 2, @"Expected exactly 2 registered native view managers");
  Require([managers containsObject:@"FoundationVideoView"],
          @"Expected FoundationVideoView in registeredNativeViewManagers");
  Require([managers containsObject:@"FoundationWebView"],
          @"Expected FoundationWebView in registeredNativeViewManagers");

  [PlayletNativeCapabilities installCrashAndAnrHooks];
  Require([PlayletNativeCapabilities isInstalled],
          @"Capabilities must report installed after installCrashAndAnrHooks");
  // Idempotent second call must not crash or toggle state.
  [PlayletNativeCapabilities installCrashAndAnrHooks];
  Require([PlayletNativeCapabilities isInstalled],
          @"Second installCrashAndAnrHooks call must be idempotent");

  [PlayletNativeCapabilities resetForTesting];
  Require(![PlayletNativeCapabilities isInstalled],
          @"resetForTesting must restore uninstalled state");

  return @{
    @"ok" : @YES,
    @"viewManagers" : managers,
  };
}

int main(int argc, char **argv) {
  @autoreleasepool {
    if (argc < 2) {
      fprintf(stderr, "Usage: %s <tempDir>\n", argv[0]);
      return 2;
    }
    NSString *baseDir = [NSString stringWithUTF8String:argv[1]];
    @try {
      NSDictionary *report = @{
        @"deepLink" : RunDeepLinkParserTests(),
        @"auth" : RunAuthProviderTests(baseDir),
        @"registry" : RunHostRegistryTests(),
        @"capabilities" : RunNativeCapabilitiesTests(),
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

function compileAndRunPlayletNativeSuite() {
  if (cachedReport) return cachedReport;
  workDir = mkdtempSync(path.join(tmpdir(), "ios-playlet-host-"));
  const umbrellaIncludeDir = createSessionLiteUmbrellaIncludeDir(workDir, ROOT);
  const harnessPath = path.join(workDir, "main.mm");
  const runDir = path.join(workDir, "run");
  const registryObj = path.join(workDir, "FoundationSessionLiteHostRegistry.o");
  const authObj = path.join(workDir, "PlayletAuthProvider.o");
  const deepLinkObj = path.join(workDir, "PlayletDeepLinkParser.o");
  const capabilitiesObj = path.join(workDir, "PlayletNativeCapabilities.o");
  const harnessObj = path.join(workDir, "main.o");
  const compiledBinary = path.join(workDir, "ios-playlet-host-tests");
  writeFileSync(harnessPath, HARNESS_MM, "utf8");

  // 1. Strict -Wall -Wextra -Werror object compile using unified <FoundationNativeSession/...> umbrella include
  for (const [src, out] of [
    [REGISTRY_MM, registryObj],
    [AUTH_PROVIDER_MM, authObj],
    [DEEPLINK_PARSER_MM, deepLinkObj],
    [CAPABILITIES_MM, capabilitiesObj],
    [harnessPath, harnessObj],
  ]) {
    const objCompile = spawnSync(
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
        "-I",
        BOILERPLATE_IOS_DIR,
        "-I",
        PLAYLET_IOS_DIR,
        "-c",
        src,
        "-o",
        out,
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(
      objCompile.status,
      0,
      `Strict clang++ compile failed for ${path.basename(src)}:\n${objCompile.stderr}\n${objCompile.stdout}`,
    );
  }

  // 2. Link with FoundationSessionLiteOwner + FoundationSessionLiteHost
  const link = spawnSync(
    "clang++",
    [
      "-std=c++20",
      "-fobjc-arc",
      "-Wall",
      "-Wextra",
      "-I",
      umbrellaIncludeDir,
      "-I",
      BOILERPLATE_IOS_DIR,
      "-I",
      PLAYLET_IOS_DIR,
      OWNER_MM,
      HOST_MM,
      registryObj,
      authObj,
      deepLinkObj,
      capabilitiesObj,
      harnessObj,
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
    link.status,
    0,
    `clang++ link failed:\n${link.stderr}\n${link.stdout}`,
  );

  // 3. Execute live native unit tests
  const exec = spawnSync(compiledBinary, [runDir], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(
    exec.status,
    0,
    `Native Playlet test binary failed:\n${exec.stderr}\n${exec.stdout}`,
  );
  cachedReport = JSON.parse(exec.stdout);
  return cachedReport;
}

test("iOS Playlet Info.plist: registers playletstore URL scheme and camera/photo permissions", () => {
  const plistText = readFileSync(INFO_PLIST, "utf8");
  assert.match(plistText, /<string>foundation-debug<\/string>/);
  assert.match(plistText, /<string>playletstore<\/string>/);
  assert.match(plistText, /<key>NSCameraUsageDescription<\/key>/);
  assert.match(plistText, /<key>NSPhotoLibraryUsageDescription<\/key>/);
  if (isDarwin) {
    const lint = spawnSync("plutil", ["-lint", INFO_PLIST], {
      cwd: ROOT,
      encoding: "utf8",
    });
    assert.equal(lint.status, 0, `plutil -lint failed:\n${lint.stderr}\n${lint.stdout}`);
  }
});

test(
  "iOS Playlet ObjC++: compiles with -Wall -Wextra -Werror against iOS Simulator SDK",
  { skip: !isDarwin },
  (t) => {
    const sdkProbe = spawnSync("xcrun", ["--sdk", "iphonesimulator", "--show-sdk-path"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    if (sdkProbe.status !== 0 || !sdkProbe.stdout.trim()) {
      t.skip("iOS Simulator SDK not installed on this macOS host");
      return;
    }
    const sdkPath = sdkProbe.stdout.trim();
    const simTmp = mkdtempSync(path.join(tmpdir(), "ios-playlet-sim-"));
    try {
      const umbrellaIncludeDir = createSessionLiteUmbrellaIncludeDir(
        simTmp,
        ROOT,
      );
      for (const src of [
        REGISTRY_MM,
        AUTH_PROVIDER_MM,
        DEEPLINK_PARSER_MM,
        CAPABILITIES_MM,
      ]) {
        const check = spawnSync(
          "xcrun",
          [
            "--sdk",
            "iphonesimulator",
            "clang++",
            "-x",
            "objective-c++",
            "-std=c++20",
            "-fobjc-arc",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-isysroot",
            sdkPath,
            "-target",
            "arm64-apple-ios16.0-simulator",
            "-I",
            umbrellaIncludeDir,
            "-I",
            BOILERPLATE_IOS_DIR,
            "-I",
            PLAYLET_IOS_DIR,
            "-fsyntax-only",
            src,
          ],
          { cwd: ROOT, encoding: "utf8" },
        );
        assert.equal(
          check.status,
          0,
          `iOS Simulator SDK compile failed for ${path.basename(src)}:\n${check.stderr}\n${check.stdout}`,
        );
      }
    } finally {
      rmSync(simTmp, { recursive: true, force: true });
    }
  },
);

test("iOS Playlet headers: use unified <FoundationNativeSession/...> umbrella import without __has_include fallback", () => {
  const authHeader = readFileSync(AUTH_PROVIDER_H, "utf8");
  assert.match(
    authHeader,
    /#import\s+<FoundationNativeSession\/FoundationSessionLiteTypes\.h>/,
  );
  assert.doesNotMatch(authHeader, /__has_include/);
});

test(
  "iOS FoundationSessionLiteHostRegistry: declarative lazy factory, direct override & reset",
  { skip: !isDarwin },
  () => {
    const report = compileAndRunPlayletNativeSuite();
    assert.equal(report.registry.ok, true);
    assert.equal(report.registry.cachedFactory, true);
    assert.equal(report.registry.directOverride, true);
  },
);

test(
  "iOS PlayletDeepLinkParser: validates schemes/hosts/paths and clamps out-of-range episodes",
  { skip: !isDarwin },
  () => {
    const report = compileAndRunPlayletNativeSuite();
    assert.equal(report.deepLink.ok, true);
    assert.ok(report.deepLink.clampedChecked >= 7);
    assert.ok(report.deepLink.invalidRejected >= 13);
  },
);

test(
  "iOS PlayletAuthProvider: live login/refresh/error mapping & FSLServices integration",
  { skip: !isDarwin },
  () => {
    const report = compileAndRunPlayletNativeSuite();
    assert.equal(report.auth.ok, true);
    assert.equal(report.auth.aliceAccountId, "u_alice");
    assert.equal(report.auth.bobAccountId, "u_bob");
    assert.equal(report.auth.rotatedTokens, true);
    assert.equal(report.auth.servicesGenerationAfterLogout, 2);
  },
);

test(
  "iOS PlayletNativeCapabilities: compiles with -std=c++17 -Wall -Wextra -Werror on macOS and iOS Simulator SDKs and runs live checks",
  { skip: !isDarwin },
  () => {
    // 1. Strict -std=c++17 compile on macOS SDK
    const macCheck = spawnSync(
      "xcrun",
      [
        "--sdk",
        "macosx",
        "clang++",
        "-x",
        "objective-c++",
        "-std=c++17",
        "-fobjc-arc",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-I",
        PLAYLET_IOS_DIR,
        "-fsyntax-only",
        CAPABILITIES_MM,
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(
      macCheck.status,
      0,
      `macOS SDK -std=c++17 compile failed:\n${macCheck.stderr}\n${macCheck.stdout}`,
    );

    // 2. Strict -std=c++17 compile on iOS Simulator SDK (when installed)
    const sdkProbe = spawnSync("xcrun", ["--sdk", "iphonesimulator", "--show-sdk-path"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    if (sdkProbe.status === 0 && sdkProbe.stdout.trim()) {
      const simCheck = spawnSync(
        "xcrun",
        [
          "--sdk",
          "iphonesimulator",
          "clang++",
          "-x",
          "objective-c++",
          "-std=c++17",
          "-fobjc-arc",
          "-Wall",
          "-Wextra",
          "-Werror",
          "-isysroot",
          sdkProbe.stdout.trim(),
          "-target",
          "arm64-apple-ios16.0-simulator",
          "-I",
          PLAYLET_IOS_DIR,
          "-fsyntax-only",
          CAPABILITIES_MM,
        ],
        { cwd: ROOT, encoding: "utf8" },
      );
      assert.equal(
        simCheck.status,
        0,
        `iOS Simulator SDK -std=c++17 compile failed:\n${simCheck.stderr}\n${simCheck.stdout}`,
      );
    }

    // 3. Live runtime assertions from compiled native suite
    const report = compileAndRunPlayletNativeSuite();
    assert.equal(report.capabilities.ok, true);
    assert.deepEqual(report.capabilities.viewManagers, [
      "FoundationVideoView",
      "FoundationWebView",
    ]);
  },
);

test("iOS AppDelegate, bridging header, and Xcode project wire PlayletNativeCapabilities.installCrashAndAnrHooks()", () => {
  const appDelegate = readFileSync(APP_DELEGATE_SWIFT, "utf8");
  const bridgingHeader = readFileSync(BRIDGING_HEADER_H, "utf8");
  const pbxproj = readFileSync(PBXPROJ_PATH, "utf8");
  const capabilitiesHeader = readFileSync(CAPABILITIES_H, "utf8");

  assert.match(capabilitiesHeader, /\+\s*\(void\)installCrashAndAnrHooks;/);
  assert.match(
    capabilitiesHeader,
    /\+\s*\(NSArray<NSString \*>\s*\*\)registeredNativeViewManagers;/,
  );
  assert.match(
    bridgingHeader,
    /#import\s+"Boilerplate\/Playlet\/PlayletNativeCapabilities\.h"/,
  );
  assert.match(
    appDelegate,
    /PlayletNativeCapabilities\.installCrashAndAnrHooks\(\)/,
  );
  assert.match(pbxproj, /Boilerplate\/Playlet\/PlayletNativeCapabilities\.h/);
  assert.match(pbxproj, /Boilerplate\/Playlet\/PlayletNativeCapabilities\.mm/);
});
