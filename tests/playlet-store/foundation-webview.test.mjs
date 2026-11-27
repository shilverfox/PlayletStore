import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { ControlledWebViewBridge } from '../../packages/foundation-webview/dist/bridge.js';
import {
  FOUNDATION_BRIDGE_INJECTED_JS,
  createBridgeResolveScript,
} from '../../packages/foundation-webview/dist/injected-sdk.js';
import {
  canInjectAuthHeader,
  validateNavigationUrl,
} from '../../packages/foundation-webview/dist/security.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const WEBVIEW_PKG_DIR = path.join(ROOT, 'packages/foundation-webview');

const BASE_POLICY = {
  allowedHosts: ['h5.playletstore.com', '*.playletstore.com', 'partner-cdn.example.com'],
  authTrustedHosts: ['account.playletstore.com', 'pay.playletstore.com'],
  allowLoopbackHttp: false,
  allowedBridgeMethods: ['getAppInfo', 'openDeepLink', 'getAuthHeader', 'closeWebView', 'trackEvent'],
};

test('validateNavigationUrl: blocks javascript:, file://, data:, non-HTTPS, and non-allowlisted hosts with E_WEBVIEW_URL_BLOCKED', () => {
  const blockedUrls = [
    '',
    '   ',
    'not-a-valid-url',
    'javascript:alert(1)',
    'JAVASCRIPT:void(0)',
    'file:///etc/passwd',
    'data:text/html,<script>alert(1)</script>',
    'http://h5.playletstore.com/promo',
    'http://127.0.0.1:8080/debug',
    'http://localhost:3000/dev',
    'https://evil.example.net/phish',
    'https://evil-playletstore.com/spoof',
    'https://playletstore.com/bare-apex-not-matching-wildcard',
  ];

  for (const url of blockedUrls) {
    const res = validateNavigationUrl(url, BASE_POLICY);
    assert.equal(res.allowed, false, `Expected URL to be blocked: ${url}`);
    assert.equal(res.errorCode, 'E_WEBVIEW_URL_BLOCKED', `Expected E_WEBVIEW_URL_BLOCKED for: ${url}`);
  }

  // Allowed HTTPS exact & wildcard hosts
  const exactOk = validateNavigationUrl('https://h5.playletstore.com/activity?id=42', BASE_POLICY);
  assert.equal(exactOk.allowed, true);
  assert.equal(exactOk.hostname, 'h5.playletstore.com');

  const wildcardOk = validateNavigationUrl('https://account.playletstore.com/profile', BASE_POLICY);
  assert.equal(wildcardOk.allowed, true);
  assert.equal(wildcardOk.hostname, 'account.playletstore.com');

  const partnerOk = validateNavigationUrl('https://partner-cdn.example.com/landing', BASE_POLICY);
  assert.equal(partnerOk.allowed, true);
  assert.equal(partnerOk.hostname, 'partner-cdn.example.com');

  // Loopback HTTP allowed ONLY when allowLoopbackHttp: true AND loopback host is in allowedHosts
  const loopbackPolicy = {
    ...BASE_POLICY,
    allowedHosts: [...BASE_POLICY.allowedHosts, '127.0.0.1', 'localhost'],
    allowLoopbackHttp: true,
  };
  assert.equal(validateNavigationUrl('http://127.0.0.1:8080/preview', loopbackPolicy).allowed, true);
  assert.equal(validateNavigationUrl('http://localhost:3000/preview', loopbackPolicy).allowed, true);
  // Non-loopback HTTP still blocked even when allowLoopbackHttp is true
  const nonLoopbackHttp = validateNavigationUrl('http://h5.playletstore.com/promo', loopbackPolicy);
  assert.equal(nonLoopbackHttp.allowed, false);
  assert.equal(nonLoopbackHttp.errorCode, 'E_WEBVIEW_URL_BLOCKED');
});

test('canInjectAuthHeader: returns true ONLY for validated authTrustedHosts', () => {
  assert.equal(canInjectAuthHeader('https://account.playletstore.com/me', BASE_POLICY), true);
  assert.equal(canInjectAuthHeader('https://pay.playletstore.com/checkout', BASE_POLICY), true);

  // Allowlisted third-party or general H5 pages MUST NOT receive auth headers
  assert.equal(canInjectAuthHeader('https://partner-cdn.example.com/landing', BASE_POLICY), false);
  assert.equal(canInjectAuthHeader('https://h5.playletstore.com/activity', BASE_POLICY), false);

  // Non-HTTPS or blocked URLs MUST NOT receive auth headers even if host is in authTrustedHosts
  assert.equal(canInjectAuthHeader('http://account.playletstore.com/me', BASE_POLICY), false);
  assert.equal(canInjectAuthHeader('javascript:alert(1)', BASE_POLICY), false);
});

test('ControlledWebViewBridge: enforces URL allowlist, method allowlist, auth origin isolation, and revokeSession(2) alice -> bob teardown', async () => {
  const teardownEvents = [];
  const bridge = new ControlledWebViewBridge({
    policy: BASE_POLICY,
    initialSessionEpoch: 1,
    initialAuthHeader: 'Bearer alice_token_epoch_1',
    appInfo: { appName: 'PlayletStore', version: '1.0.0' },
    onTeardownSession: (event) => {
      teardownEvents.push(event);
    },
  });

  // 1. Blocked origin URL -> E_WEBVIEW_URL_BLOCKED
  const blockedOriginRes = await bridge.dispatch({
    requestId: 'req_1',
    method: 'getAppInfo',
    originUrl: 'https://evil.example.net/steal',
  });
  assert.equal(blockedOriginRes.ok, false);
  assert.equal(blockedOriginRes.errorCode, 'E_WEBVIEW_URL_BLOCKED');

  // 2. Unauthorized JSBridge method -> E_WEBVIEW_BRIDGE_METHOD_DENIED
  const deniedMethodRes = await bridge.dispatch({
    requestId: 'req_2',
    method: 'requestPermission', // not in BASE_POLICY.allowedBridgeMethods
    originUrl: 'https://account.playletstore.com/me',
  });
  assert.equal(deniedMethodRes.ok, false);
  assert.equal(deniedMethodRes.errorCode, 'E_WEBVIEW_BRIDGE_METHOD_DENIED');

  const unknownMethodRes = await bridge.dispatch({
    requestId: 'req_3',
    method: 'execShell',
    originUrl: 'https://account.playletstore.com/me',
  });
  assert.equal(unknownMethodRes.ok, false);
  assert.equal(unknownMethodRes.errorCode, 'E_WEBVIEW_BRIDGE_METHOD_DENIED');

  // 3. Allowed non-auth method on allowlisted partner host succeeds
  const appInfoRes = await bridge.dispatch({
    requestId: 'req_4',
    method: 'getAppInfo',
    originUrl: 'https://partner-cdn.example.com/landing',
  });
  assert.equal(appInfoRes.ok, true);
  assert.deepEqual(appInfoRes.data, {
    appName: 'PlayletStore',
    version: '1.0.0',
    sessionEpoch: 1,
  });

  // 4. getAuthHeader succeeds ONLY for authTrustedHosts
  const trustedAuthRes = await bridge.dispatch({
    requestId: 'req_5',
    method: 'getAuthHeader',
    originUrl: 'https://account.playletstore.com/me',
  });
  assert.equal(trustedAuthRes.ok, true);
  assert.deepEqual(trustedAuthRes.data, {
    authorization: 'Bearer alice_token_epoch_1',
    sessionEpoch: 1,
  });

  // 5. getAuthHeader is REJECTED with E_WEBVIEW_AUTH_ORIGIN_DENIED for non-trusted allowlisted hosts
  const untrustedPartnerAuthRes = await bridge.dispatch({
    requestId: 'req_6',
    method: 'getAuthHeader',
    originUrl: 'https://partner-cdn.example.com/landing',
  });
  assert.equal(untrustedPartnerAuthRes.ok, false);
  assert.equal(untrustedPartnerAuthRes.errorCode, 'E_WEBVIEW_AUTH_ORIGIN_DENIED');
  assert.equal(untrustedPartnerAuthRes.data, undefined);

  const untrustedH5AuthRes = await bridge.dispatch({
    requestId: 'req_7',
    method: 'getAuthHeader',
    originUrl: 'https://h5.playletstore.com/activity',
  });
  assert.equal(untrustedH5AuthRes.ok, false);
  assert.equal(untrustedH5AuthRes.errorCode, 'E_WEBVIEW_AUTH_ORIGIN_DENIED');

  // 6. revokeSession(2) clears Alice's auth header & triggers cookie/storage wipe callback
  const teardown = await bridge.revokeSession(2);
  assert.deepEqual(teardown, {
    previousEpoch: 1,
    nextEpoch: 2,
    clearedCookies: true,
    clearedStorage: true,
  });
  assert.equal(bridge.getSessionEpoch(), 2);
  assert.equal(bridge.getCachedAuthHeader(), null);
  assert.equal(teardownEvents.length, 1);
  assert.deepEqual(teardownEvents[0], teardown);

  // Subsequent getAuthHeader returns E_WEBVIEW_NO_AUTH_SESSION (zero Alice leak)
  const postRevokeAuthRes = await bridge.dispatch({
    requestId: 'req_8',
    method: 'getAuthHeader',
    originUrl: 'https://account.playletstore.com/me',
  });
  assert.equal(postRevokeAuthRes.ok, false);
  assert.equal(postRevokeAuthRes.errorCode, 'E_WEBVIEW_NO_AUTH_SESSION');

  // Stale epoch-1 token write is ignored; epoch-2 Bob token succeeds
  assert.equal(bridge.setAuthHeader('Bearer stale_alice', 1), false);
  assert.equal(bridge.getCachedAuthHeader(), null);
  assert.equal(bridge.setAuthHeader('Bearer bob_token_epoch_2', 2), true);

  const bobAuthRes = await bridge.dispatch({
    requestId: 'req_9',
    method: 'getAuthHeader',
    originUrl: 'https://pay.playletstore.com/checkout',
  });
  assert.equal(bobAuthRes.ok, true);
  assert.deepEqual(bobAuthRes.data, {
    authorization: 'Bearer bob_token_epoch_2',
    sessionEpoch: 2,
  });
});

test('dist/ outputs exist and Android Kotlin & HarmonyOS ArkTS WebView guard contracts match', () => {
  for (const rel of [
    'dist/index.js',
    'dist/index.d.ts',
    'dist/types.js',
    'dist/types.d.ts',
    'dist/security.js',
    'dist/security.d.ts',
    'dist/bridge.js',
    'dist/bridge.d.ts',
  ]) {
    assert.ok(fs.existsSync(path.join(WEBVIEW_PKG_DIR, rel)), `Missing built artifact: ${rel}`);
  }

  const kt = fs.readFileSync(
    path.join(WEBVIEW_PKG_DIR, 'android/src/main/java/org/foundation/webview/FoundationWebViewGuard.kt'),
    'utf8',
  );
  assert.match(kt, /package org\.foundation\.webview/);
  assert.match(kt, /class FoundationWebViewGuard/);
  assert.match(kt, /shouldOverrideUrlLoading/);
  assert.match(kt, /WebViewClient/);
  assert.match(kt, /validateNavigationUrl/);
  assert.match(kt, /canInjectAuthHeader/);
  assert.match(kt, /dispatchBridgeCall/);
  assert.match(kt, /fun revokeSession\(nextEpoch:\s*Long\)/);
  assert.match(kt, /CookieManager\.getInstance\(\)/);
  assert.match(kt, /removeAllCookies/);
  assert.match(kt, /WebStorage\.getInstance\(\)\.deleteAllData/);
  assert.match(kt, /E_WEBVIEW_URL_BLOCKED/);
  assert.match(kt, /E_WEBVIEW_BRIDGE_METHOD_DENIED/);
  assert.match(kt, /E_WEBVIEW_AUTH_ORIGIN_DENIED/);

  const ets = fs.readFileSync(
    path.join(WEBVIEW_PKG_DIR, 'harmony/src/main/ets/FoundationWebViewGuard.ets'),
    'utf8',
  );
  assert.match(ets, /import\s*\{\s*webview\s*\}\s*from\s*'@kit\.ArkWeb'/);
  assert.match(ets, /export class FoundationWebViewGuard/);
  assert.match(ets, /onLoadIntercept\(url:\s*string\):\s*boolean/);
  assert.match(ets, /createJavaScriptProxy/);
  assert.match(ets, /validateNavigationUrl\(rawUrl:\s*string\)/);
  assert.match(ets, /canInjectAuthHeader\(rawUrl:\s*string\)/);
  assert.match(ets, /revokeSession\(nextEpoch:\s*number\)/);
  assert.match(ets, /webview\.WebCookieManager\.clearAllCookiesSync\(\)/);
  assert.match(ets, /webview\.WebStorage\.deleteAllData\(\)/);
  assert.match(ets, /E_WEBVIEW_URL_BLOCKED/);
  assert.match(ets, /E_WEBVIEW_BRIDGE_METHOD_DENIED/);
  assert.match(ets, /E_WEBVIEW_AUTH_ORIGIN_DENIED/);
});

test('iOS FoundationWebViewGuard.mm compiles cleanly with clang++ -Wall -Wextra -Werror (iOS Simulator + macOS) and passes runtime harness', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(WEBVIEW_PKG_DIR, 'ios');
  const guardMm = path.join(iosDir, 'FoundationWebViewGuard.mm');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-webview-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationWebViewGuard.sim.o');
    execFileSync(
      'clang++',
      [
        '-std=c++17',
        '-fobjc-arc',
        '-Wall',
        '-Wextra',
        '-Werror',
        '-target',
        'arm64-apple-ios17.0-simulator',
        '-isysroot',
        simSdk,
        '-I',
        iosDir,
        '-c',
        guardMm,
        '-o',
        simObj,
      ],
      { stdio: 'pipe' },
    );
    assert.ok(fs.existsSync(simObj));

    // 2. macOS SDK compile + execute runtime verification harness
    const harnessMm = path.join(tmpDir, 'harness.mm');
    const binaryPath = path.join(tmpDir, 'webview_guard_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationWebViewGuard.h"
#include <cassert>
#include <iostream>

int main() {
  @autoreleasepool {
    FVWWebViewSecurityPolicy *policy = [[FVWWebViewSecurityPolicy alloc]
        initWithAllowedHosts:@[@"h5.playletstore.com", @"*.playletstore.com", @"partner-cdn.example.com"]
            authTrustedHosts:@[@"account.playletstore.com", @"pay.playletstore.com"]
           allowLoopbackHttp:NO
        allowedBridgeMethods:@[@"getAppInfo", @"getAuthHeader", @"closeWebView"]];

    FVWWebViewGuard *guard = [[FVWWebViewGuard alloc] initWithPolicy:policy initialSessionEpoch:1];
    assert([guard conformsToProtocol:@protocol(WKNavigationDelegate)]);
    assert([guard conformsToProtocol:@protocol(WKScriptMessageHandler)]);
    assert(guard.sessionEpoch == 1);
    assert(guard.cachedAuthHeader == nil);

    // 1. Blocked dangerous schemes, non-HTTPS, and non-allowlisted hosts
    NSArray<NSString *> *blockedUrls = @[
      @"javascript:alert(1)",
      @"file:///etc/passwd",
      @"data:text/html,<h1>x</h1>",
      @"http://h5.playletstore.com/promo",
      @"http://127.0.0.1:8080/dev",
      @"https://evil.example.net/phish",
      @"https://playletstore.com/apex",
    ];
    for (NSString *badUrl in blockedUrls) {
      NSError *err = nil;
      BOOL ok = [guard validateNavigationUrl:badUrl error:&err];
      assert(!ok);
      assert(err != nil);
      assert(err.code == FVWWebViewErrorUrlBlocked);
      assert([err.userInfo[@"errorCode"] isEqualToString:@"E_WEBVIEW_URL_BLOCKED"]);
    }

    // Allowed URLs
    NSError *err = nil;
    assert([guard validateNavigationUrl:@"https://account.playletstore.com/me" error:&err]);
    assert(err == nil);
    assert([guard validateNavigationUrl:@"https://partner-cdn.example.com/landing" error:&err]);
    assert(err == nil);

    // 2. Auth origin isolation
    assert([guard canInjectAuthHeaderForUrl:@"https://account.playletstore.com/me"]);
    assert(![guard canInjectAuthHeaderForUrl:@"https://partner-cdn.example.com/landing"]);
    assert(![guard canInjectAuthHeaderForUrl:@"https://h5.playletstore.com/activity"]);

    [guard setAuthHeader:@"Bearer alice_ios_token"];
    FVWWebViewBridgeResult *authOk =
        [guard dispatchBridgeRequestId:@"r1"
                                method:@"getAuthHeader"
                             originUrl:@"https://account.playletstore.com/me"
                                params:nil];
    assert(authOk.isOk);
    assert([authOk.data[@"authorization"] isEqualToString:@"Bearer alice_ios_token"]);
    assert([authOk.data[@"sessionEpoch"] integerValue] == 1);

    FVWWebViewBridgeResult *authDenied =
        [guard dispatchBridgeRequestId:@"r2"
                                method:@"getAuthHeader"
                             originUrl:@"https://partner-cdn.example.com/landing"
                                params:nil];
    assert(!authDenied.isOk);
    assert([authDenied.errorCode isEqualToString:@"E_WEBVIEW_AUTH_ORIGIN_DENIED"]);

    FVWWebViewBridgeResult *methodDenied =
        [guard dispatchBridgeRequestId:@"r3"
                                method:@"execShell"
                             originUrl:@"https://account.playletstore.com/me"
                                params:nil];
    assert(!methodDenied.isOk);
    assert([methodDenied.errorCode isEqualToString:@"E_WEBVIEW_BRIDGE_METHOD_DENIED"]);

    // 3. revokeSessionEpoch:2 clears auth header & invokes teardown callback
    __block NSInteger prevCaptured = 0;
    __block NSInteger nextCaptured = 0;
    guard.onSessionTeardown = ^(NSInteger prevEpoch, NSInteger nextEpoch) {
      prevCaptured = prevEpoch;
      nextCaptured = nextEpoch;
    };

    [guard revokeSessionEpoch:2];
    assert(guard.sessionEpoch == 2);
    assert(guard.cachedAuthHeader == nil);
    assert(guard.teardownCount == 1);
    assert(prevCaptured == 1);
    assert(nextCaptured == 2);

    FVWWebViewBridgeResult *postRevoke =
        [guard dispatchBridgeRequestId:@"r4"
                                method:@"getAuthHeader"
                             originUrl:@"https://account.playletstore.com/me"
                                params:nil];
    assert(!postRevoke.isOk);
    assert([postRevoke.errorCode isEqualToString:@"E_WEBVIEW_NO_AUTH_SESSION"]);

    // 4. Loopback HTTP allowed when allowLoopbackHttp == YES
    FVWWebViewSecurityPolicy *devPolicy = [[FVWWebViewSecurityPolicy alloc]
        initWithAllowedHosts:@[@"127.0.0.1", @"localhost"]
            authTrustedHosts:@[]
           allowLoopbackHttp:YES
        allowedBridgeMethods:@[@"getAppInfo"]];
    FVWWebViewGuard *devGuard = [[FVWWebViewGuard alloc] initWithPolicy:devPolicy];
    assert([devGuard validateNavigationUrl:@"http://127.0.0.1:8080/preview" error:nil]);
    assert([devGuard validateNavigationUrl:@"http://localhost:3000/preview" error:nil]);
  }
  std::cout << "IOS_WEBVIEW_GUARD_OK" << std::endl;
  return 0;
}
`,
    );

    execFileSync(
      'clang++',
      [
        '-std=c++17',
        '-fobjc-arc',
        '-Wall',
        '-Wextra',
        '-Werror',
        '-isysroot',
        macSdk,
        '-I',
        iosDir,
        guardMm,
        harnessMm,
        '-framework',
        'Foundation',
        '-framework',
        'WebKit',
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const output = execFileSync(binaryPath, { encoding: 'utf8' }).trim();
    assert.equal(output, 'IOS_WEBVIEW_GUARD_OK');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('FOUNDATION_BRIDGE_INJECTED_JS executes in node:vm, posts to native transports, and resolves/rejects via __resolve & createBridgeResolveScript', async () => {
  const bridge = new ControlledWebViewBridge({
    policy: BASE_POLICY,
    initialSessionEpoch: 1,
    initialAuthHeader: 'Bearer alice_vm_token',
    appInfo: { appName: 'PlayletStore', version: '2.0.0' },
  });

  // 1. Android transport (__FoundationWebViewNative) + end-to-end dispatch + resolve/reject
  const postedMessages = [];
  const sandbox = {
    window: {
      location: { href: 'https://account.playletstore.com/activity' },
      __FoundationWebViewNative: {
        postMessage(json) {
          postedMessages.push(json);
        },
      },
    },
    setTimeout,
    clearTimeout,
    Promise,
    Error,
    JSON,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(FOUNDATION_BRIDGE_INJECTED_JS, ctx);

  // Re-injecting must be idempotent and preserve pending calls
  const p1 = vm.runInContext(
    'window.FoundationBridge.invoke("getAppInfo", { from: "h5" })',
    ctx,
  );
  vm.runInContext(FOUNDATION_BRIDGE_INJECTED_JS, ctx);

  assert.equal(postedMessages.length, 1);
  const req1 = JSON.parse(postedMessages[0]);
  assert.equal(req1.method, 'getAppInfo');
  assert.equal(req1.originUrl, 'https://account.playletstore.com/activity');
  assert.deepEqual(req1.params, { from: 'h5' });
  assert.ok(req1.requestId.length > 0);

  const res1 = await bridge.dispatch(req1);
  const resolveScript1 = createBridgeResolveScript(res1);
  assert.match(resolveScript1, /window\.FoundationBridge && window\.FoundationBridge\.__resolve\(/);
  vm.runInContext(resolveScript1, ctx);

  const data1 = await p1;
  assert.deepEqual(data1, {
    appName: 'PlayletStore',
    version: '2.0.0',
    sessionEpoch: 1,
  });

  // 2. Denied method rejects cleanly with errorCode
  const p2 = vm.runInContext(
    'window.FoundationBridge.invoke("execShell", { cmd: "id" })',
    ctx,
  );
  assert.equal(postedMessages.length, 2);
  const req2 = JSON.parse(postedMessages[1]);
  assert.notEqual(req2.requestId, req1.requestId);

  const res2 = await bridge.dispatch(req2);
  assert.equal(res2.ok, false);
  vm.runInContext(createBridgeResolveScript(res2), ctx);

  await assert.rejects(p2, (err) => {
    assert.equal(err.errorCode, 'E_WEBVIEW_BRIDGE_METHOD_DENIED');
    assert.equal(err.code, 'E_WEBVIEW_BRIDGE_METHOD_DENIED');
    return true;
  });

  // 3. Verify iOS, HarmonyOS, and ReactNativeWebView fallback transports
  for (const transport of ['ios', 'harmony', 'rn']) {
    const received = [];
    const transportWindow = {
      location: { href: 'https://h5.playletstore.com/test' },
    };
    if (transport === 'ios') {
      transportWindow.webkit = {
        messageHandlers: {
          FoundationBridge: { postMessage: (msg) => received.push(msg) },
        },
      };
    } else if (transport === 'harmony') {
      transportWindow.__FoundationHarmonyBridge = {
        postMessage: (msg) => received.push(msg),
      };
    } else {
      transportWindow.ReactNativeWebView = {
        postMessage: (msg) => received.push(msg),
      };
    }
    const tCtx = vm.createContext({
      window: transportWindow,
      setTimeout,
      clearTimeout,
      Promise,
      Error,
      JSON,
    });
    vm.runInContext(FOUNDATION_BRIDGE_INJECTED_JS, tCtx);
    const pending = vm.runInContext('window.FoundationBridge.invoke("closeWebView", {})', tCtx);
    assert.equal(received.length, 1, `Expected message on ${transport} transport`);
    const parsed = JSON.parse(received[0]);
    vm.runInContext(
      createBridgeResolveScript({ requestId: parsed.requestId, ok: true, data: { closed: true } }),
      tCtx,
    );
    const out = await pending;
    assert.deepEqual(out, { closed: true });
  }
});

test('ControlledWebView dist exports, Android ViewManager/Package/MainApplication registration, and HarmonyOS component contracts match', () => {
  for (const rel of [
    'dist/injected-sdk.js',
    'dist/injected-sdk.d.ts',
    'dist/ControlledWebView.js',
    'dist/ControlledWebView.d.ts',
  ]) {
    assert.ok(fs.existsSync(path.join(WEBVIEW_PKG_DIR, rel)), `Missing built artifact: ${rel}`);
  }

  const indexJs = fs.readFileSync(path.join(WEBVIEW_PKG_DIR, 'dist/index.js'), 'utf8');
  assert.match(indexJs, /FOUNDATION_BRIDGE_INJECTED_JS/);
  assert.match(indexJs, /createBridgeResolveScript/);
  assert.match(indexJs, /ControlledWebView/);
  assert.match(indexJs, /isNativeWebViewAvailable/);

  const controlledJs = fs.readFileSync(
    path.join(WEBVIEW_PKG_DIR, 'dist/ControlledWebView.js'),
    'utf8',
  );
  assert.match(controlledJs, /FoundationWebView/);
  assert.match(controlledJs, /controlled-webview-blocked/);
  assert.match(controlledJs, /controlled-webview-fallback/);
  assert.match(controlledJs, /resolveBridgeResponse/);
  assert.match(controlledJs, /E_WEBVIEW_URL_BLOCKED/);

  // Android FoundationWebViewManager.kt + FoundationWebViewPackage.kt + MainApplication.kt
  const androidManager = fs.readFileSync(
    path.join(
      ROOT,
      'apps/mobile/android/app/src/main/java/com/boilerplate/playlet/FoundationWebViewManager.kt',
    ),
    'utf8',
  );
  assert.match(androidManager, /class FoundationWebViewManager\s*:\s*SimpleViewManager<WebView>/);
  assert.match(androidManager, /"FoundationWebView"/);
  assert.match(androidManager, /javaScriptEnabled\s*=\s*true/);
  assert.match(androidManager, /domStorageEnabled\s*=\s*true/);
  assert.match(androidManager, /allowFileAccess\s*=\s*false/);
  assert.match(androidManager, /allowContentAccess\s*=\s*false/);
  assert.match(androidManager, /__FoundationWebViewNative/);
  assert.match(androidManager, /@JavascriptInterface/);
  assert.match(androidManager, /shouldOverrideUrlLoading/);
  assert.match(androidManager, /onPageFinished/);
  assert.match(androidManager, /resolveBridgeResponse/);
  assert.match(androidManager, /onBridgeMessage/);
  assert.match(androidManager, /CookieManager\.getInstance\(\)/);
  assert.match(androidManager, /WebStorage\.getInstance\(\)\.deleteAllData\(\)/);

  const androidPkg = fs.readFileSync(
    path.join(
      ROOT,
      'apps/mobile/android/app/src/main/java/com/boilerplate/playlet/FoundationWebViewPackage.kt',
    ),
    'utf8',
  );
  assert.match(androidPkg, /class FoundationWebViewPackage\s*:\s*ReactPackage/);
  assert.match(androidPkg, /FoundationWebViewManager\(\)/);

  const mainApp = fs.readFileSync(
    path.join(ROOT, 'apps/mobile/android/app/src/main/java/com/boilerplate/MainApplication.kt'),
    'utf8',
  );
  assert.match(mainApp, /add\(com\.boilerplate\.playlet\.FoundationWebViewPackage\(\)\)/);

  // HarmonyOS FoundationWebViewComponent.ets
  const harmonyComponent = fs.readFileSync(
    path.join(WEBVIEW_PKG_DIR, 'harmony/src/main/ets/FoundationWebViewComponent.ets'),
    'utf8',
  );
  assert.match(harmonyComponent, /@Component/);
  assert.match(harmonyComponent, /export struct FoundationWebViewComponent/);
  assert.match(harmonyComponent, /FoundationWebViewGuard/);
  assert.match(harmonyComponent, /onLoadIntercept/);
  assert.match(harmonyComponent, /javaScriptProxy/);
  assert.match(harmonyComponent, /__FoundationHarmonyBridge/);
  assert.match(harmonyComponent, /onPageEnd/);
  assert.match(harmonyComponent, /runJavaScript/);
  assert.match(harmonyComponent, /window\.FoundationBridge && window\.FoundationBridge\.__resolve/);
});

test('iOS FoundationWebViewManager.mm compiles cleanly with clang++ -Wall -Wextra -Werror (iOS Simulator + macOS) and passes runtime harness', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(WEBVIEW_PKG_DIR, 'ios');
  const guardMm = path.join(iosDir, 'FoundationWebViewGuard.mm');
  const managerMm = path.join(iosDir, 'FoundationWebViewManager.mm');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-webview-mgr-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationWebViewManager.sim.o');
    execFileSync(
      'clang++',
      [
        '-std=c++17',
        '-fobjc-arc',
        '-Wall',
        '-Wextra',
        '-Werror',
        '-target',
        'arm64-apple-ios17.0-simulator',
        '-isysroot',
        simSdk,
        '-I',
        iosDir,
        '-c',
        managerMm,
        '-o',
        simObj,
      ],
      { stdio: 'pipe' },
    );
    assert.ok(fs.existsSync(simObj));

    // 2. macOS SDK compile + execute runtime verification harness
    const harnessMm = path.join(tmpDir, 'manager_harness.mm');
    const binaryPath = path.join(tmpDir, 'webview_manager_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationWebViewManager.h"
#include <cassert>
#include <iostream>

int main() {
  @autoreleasepool {
    assert([[FVWWebViewManager moduleName] isEqualToString:@"FoundationWebView"]);
    FVWWebViewManager *manager = [[FVWWebViewManager alloc] init];
    FVWWebViewContainer *container = [manager view];
    assert(container != nil);
    assert(container.webView != nil);
    assert(container.userContentController != nil);

    container.allowedHosts = @[@"h5.playletstore.com", @"account.playletstore.com"];
    container.authTrustedHosts = @[@"account.playletstore.com"];
    container.allowLoopbackHttp = NO;
    container.allowedBridgeMethods = @[@"getAppInfo", @"getAuthHeader"];
    container.authHeader = @"Bearer alice_ios_mgr_token";
    container.sessionEpoch = 1;
    container.injectedJavaScript = @"window.FoundationBridge = { __initialized: true };";
    assert(container.userContentController.userScripts.count == 1);

    // Blocked URL must not load
    container.sourceUrl = @"javascript:alert(1)";
    assert(container.lastLoadedRequest == nil);

    // Allowlisted non-trusted host loads WITHOUT Authorization header
    container.sourceUrl = @"https://h5.playletstore.com/promo";
    assert(container.lastLoadedRequest != nil);
    assert([container.lastLoadedRequest.URL.absoluteString isEqualToString:@"https://h5.playletstore.com/promo"]);
    assert([container.lastLoadedRequest valueForHTTPHeaderField:@"Authorization"] == nil);

    // Auth-trusted host loads WITH Authorization header
    container.sourceUrl = @"https://account.playletstore.com/me";
    assert(container.lastLoadedRequest != nil);
    assert([[container.lastLoadedRequest valueForHTTPHeaderField:@"Authorization"]
        isEqualToString:@"Bearer alice_ios_mgr_token"]);

    // Incoming bridge message forwards to onBridgeMessage + FVWWebViewGuard
    __block NSString *capturedRaw = nil;
    container.onBridgeMessage = ^(NSDictionary *body) {
      capturedRaw = body[@"data"];
    };
    NSString *msgJson = @"{\\"requestId\\":\\"fb_1\\",\\"method\\":\\"getAuthHeader\\",\\"originUrl\\":\\"https://account.playletstore.com/me\\",\\"params\\":{}}";
    FVWWebViewBridgeResult *res = [container handleIncomingBridgeJson:msgJson
                                                            originUrl:@"https://account.playletstore.com/me"];
    assert(capturedRaw != nil && [capturedRaw isEqualToString:msgJson]);
    assert(res != nil && res.isOk);
    assert([res.data[@"authorization"] isEqualToString:@"Bearer alice_ios_mgr_token"]);

    // resolveBridgeResponseJson builds safe __resolve evaluateJavaScript call
    [container resolveBridgeResponseJson:@"{\\"requestId\\":\\"fb_1\\",\\"ok\\":true,\\"data\\":{\\"ok\\":1}}"];
    assert(container.lastEvaluatedScript != nil);
    assert([container.lastEvaluatedScript containsString:@"window.FoundationBridge && window.FoundationBridge.__resolve("]);

    // Session epoch transition revokes auth header and clears lastLoadedRequest
    container.sessionEpoch = 2;
    assert(container.authHeader == nil);
    assert(container.lastLoadedRequest == nil);
    assert(container.guard.sessionEpoch == 2);
    assert(container.guard.cachedAuthHeader == nil);
  }
  std::cout << "IOS_WEBVIEW_MANAGER_OK" << std::endl;
  return 0;
}
`,
    );

    execFileSync(
      'clang++',
      [
        '-std=c++17',
        '-fobjc-arc',
        '-Wall',
        '-Wextra',
        '-Werror',
        '-isysroot',
        macSdk,
        '-I',
        iosDir,
        guardMm,
        managerMm,
        harnessMm,
        '-framework',
        'Foundation',
        '-framework',
        'AppKit',
        '-framework',
        'WebKit',
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const output = execFileSync(binaryPath, { encoding: 'utf8' }).trim();
    assert.equal(output, 'IOS_WEBVIEW_MANAGER_OK');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
