import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PushCoordinator } from '../../packages/foundation-push/dist/index.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PUSH_PKG_DIR = path.join(ROOT, 'packages/foundation-push');

function createHarness({ channel = 'fcm', token = 'tok_device_001', permission = 'granted' } = {}) {
  const boundCalls = [];
  const unboundCalls = [];
  const badgeHistory = [];
  let permissionRequests = 0;
  let tokenFetches = 0;

  const nativeBridge = {
    getChannel: () => channel,
    requestPermission: async () => {
      permissionRequests += 1;
      return permission;
    },
    fetchDeviceToken: async () => {
      tokenFetches += 1;
      return token;
    },
    setBadgeCount: async (count) => {
      badgeHistory.push(count);
    },
  };

  const backendAdapter = {
    bindDeviceToken: async (input) => {
      boundCalls.push({ ...input });
    },
    unbindDeviceToken: async (input) => {
      unboundCalls.push({ ...input });
    },
  };

  const coordinator = new PushCoordinator({
    nativeBridge,
    backendAdapter,
    now: () => '2026-11-26T12:00:00.000Z',
  });

  return {
    coordinator,
    boundCalls,
    unboundCalls,
    badgeHistory,
    getPermissionRequests: () => permissionRequests,
    getTokenFetches: () => tokenFetches,
  };
}

test('PushCoordinator: Consent Gate blocks registration before consent and auto-unbinds on revokeConsent()', async () => {
  const h = createHarness({ channel: 'fcm', token: 'fcm_tok_alice' });

  assert.equal(h.coordinator.isConsentGranted(), false);

  // Refuses registration before consent is granted
  const blocked = await h.coordinator.registerForUser('alice', 1);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.errorCode, 'E_CONSENT_REQUIRED');
  assert.equal(h.getPermissionRequests(), 0, 'Must not prompt permission before consent');
  assert.equal(h.getTokenFetches(), 0, 'Must not fetch token before consent');
  assert.equal(h.boundCalls.length, 0);
  assert.equal(h.coordinator.getActiveRegistration(), null);

  // Grant consent -> registration succeeds
  h.coordinator.setConsentGranted(true);
  const okRes = await h.coordinator.registerForUser('alice', 1);
  assert.equal(okRes.ok, true);
  assert.deepEqual(okRes.registration, {
    channel: 'fcm',
    deviceToken: 'fcm_tok_alice',
    userId: 'alice',
    sessionEpoch: 1,
    registeredAt: '2026-11-26T12:00:00.000Z',
  });
  assert.equal(h.boundCalls.length, 1);

  // Set badge to 5, then revokeConsent() -> immediately unbinds token, clears state, resets badge to 0
  assert.equal(await h.coordinator.setBadgeCount(5), 5);
  assert.equal(h.coordinator.getBadgeCount(), 5);

  await h.coordinator.revokeConsent();
  assert.equal(h.coordinator.isConsentGranted(), false);
  assert.equal(h.coordinator.getActiveRegistration(), null);
  assert.equal(h.coordinator.getCurrentUserId(), null);
  assert.equal(h.coordinator.getBadgeCount(), 0);
  assert.deepEqual(h.unboundCalls, [
    {
      channel: 'fcm',
      deviceToken: 'fcm_tok_alice',
      userId: 'alice',
      sessionEpoch: 1,
    },
  ]);

  // Subsequent registration is blocked again
  const blockedAgain = await h.coordinator.registerForUser('alice', 2);
  assert.equal(blockedAgain.ok, false);
  assert.equal(blockedAgain.errorCode, 'E_CONSENT_REQUIRED');
});

test('PushCoordinator: alice -> bob switch automatically unbinds alice, clears badge to 0, and binds bob', async () => {
  const h = createHarness({ channel: 'apns', token: 'apns_shared_device_tok' });
  h.coordinator.setConsentGranted(true);

  const aliceReg = await h.coordinator.registerForUser('alice', 1);
  assert.equal(aliceReg.ok, true);
  assert.equal(await h.coordinator.setBadgeCount(7), 7);
  // Negative badge count clamps to 0
  assert.equal(await h.coordinator.setBadgeCount(-3), 0);
  assert.equal(await h.coordinator.setBadgeCount(4), 4);

  // Switch session alice (epoch 1) -> bob (epoch 2)
  const bobReg = await h.coordinator.onSessionChanged('bob', 2);
  assert.ok(bobReg && bobReg.ok);
  assert.equal(bobReg.registration.userId, 'bob');
  assert.equal(bobReg.registration.sessionEpoch, 2);

  // Alice's token was immediately unbound before Bob was bound
  assert.deepEqual(h.unboundCalls, [
    {
      channel: 'apns',
      deviceToken: 'apns_shared_device_tok',
      userId: 'alice',
      sessionEpoch: 1,
    },
  ]);
  assert.equal(h.boundCalls.length, 2);
  assert.deepEqual(h.boundCalls[1], {
    channel: 'apns',
    deviceToken: 'apns_shared_device_tok',
    userId: 'bob',
    sessionEpoch: 2,
  });
  // Badge count was reset to 0 on switch
  assert.equal(h.coordinator.getBadgeCount(), 0);
  assert.equal(h.badgeHistory.at(-1), 0);

  // Logout (nextUserId = null) unbinds bob and does not re-bind
  const logoutRes = await h.coordinator.onSessionChanged(null, 0);
  assert.equal(logoutRes, null);
  assert.equal(h.coordinator.getActiveRegistration(), null);
  assert.equal(h.unboundCalls.length, 2);
  assert.equal(h.unboundCalls[1].userId, 'bob');
  assert.equal(h.unboundCalls[1].sessionEpoch, 2);
  assert.equal(h.boundCalls.length, 2);
});

test('PushCoordinator: notification click routes matching deepLinkUri and rejects cross-account targetUserId with E_PUSH_USER_MISMATCH', async () => {
  const h = createHarness({ channel: 'harmony_push', token: 'hms_tok_001' });
  h.coordinator.setConsentGranted(true);
  await h.coordinator.registerForUser('alice', 1);

  const inbox = [];
  const onRouteDeepLink = (uri) => inbox.push(uri);

  // 1. Matching targetUserId -> routes cleanly
  const matched = h.coordinator.handleNotificationClick(
    {
      notificationId: 'notif_001',
      title: 'Episode 4 is live',
      body: 'Continue watching now',
      deepLinkUri: 'playletstore://playlet/pl-1001?episode=4',
      targetUserId: 'alice',
      badgeCount: 1,
      receivedAt: '2026-11-26T12:05:00.000Z',
    },
    onRouteDeepLink,
  );
  assert.deepEqual(matched, {
    routed: true,
    deepLinkUri: 'playletstore://playlet/pl-1001?episode=4',
    notificationId: 'notif_001',
  });
  assert.deepEqual(inbox, ['playletstore://playlet/pl-1001?episode=4']);

  // 2. Cross-account targetUserId ('bob' while 'alice' is active) -> E_PUSH_USER_MISMATCH
  const mismatched = h.coordinator.handleNotificationClick(
    {
      notificationId: 'notif_002',
      title: 'Private VIP message for Bob',
      body: 'Should never route to Alice',
      deepLinkUri: 'playletstore://playlet/pl-1001?episode=4',
      targetUserId: 'bob',
      receivedAt: '2026-11-26T12:06:00.000Z',
    },
    onRouteDeepLink,
  );
  assert.deepEqual(mismatched, {
    routed: false,
    reason: 'E_PUSH_USER_MISMATCH',
    notificationId: 'notif_002',
  });
  assert.equal(inbox.length, 1, 'Cross-account notification must not enqueue into DeepLinkInbox');

  // 3. Notification without deepLinkUri -> E_PUSH_NO_DEEPLINK
  const noUri = h.coordinator.handleNotificationClick(
    {
      notificationId: 'notif_003',
      title: 'Announcement',
      body: 'No link attached',
      targetUserId: 'alice',
      receivedAt: '2026-11-26T12:07:00.000Z',
    },
    onRouteDeepLink,
  );
  assert.deepEqual(noUri, {
    routed: false,
    reason: 'E_PUSH_NO_DEEPLINK',
    notificationId: 'notif_003',
  });

  // 4. After logout, targeted notification for alice is also rejected with E_PUSH_USER_MISMATCH
  await h.coordinator.onSessionChanged(null, 0);
  const loggedOutClick = h.coordinator.handleNotificationClick(
    {
      notificationId: 'notif_004',
      title: 'Stale click',
      body: 'Clicked after logout',
      deepLinkUri: 'playletstore://playlet/pl-1001?episode=4',
      targetUserId: 'alice',
      receivedAt: '2026-11-26T12:08:00.000Z',
    },
    onRouteDeepLink,
  );
  assert.deepEqual(loggedOutClick, {
    routed: false,
    reason: 'E_PUSH_USER_MISMATCH',
    notificationId: 'notif_004',
  });
});

test('dist/ outputs exist and Android Kotlin & HarmonyOS ArkTS native push bridge contracts match', () => {
  for (const rel of [
    'dist/index.js',
    'dist/index.d.ts',
    'dist/types.js',
    'dist/types.d.ts',
    'dist/push-coordinator.js',
    'dist/push-coordinator.d.ts',
  ]) {
    assert.ok(fs.existsSync(path.join(PUSH_PKG_DIR, rel)), `Missing built artifact: ${rel}`);
  }

  const kt = fs.readFileSync(
    path.join(PUSH_PKG_DIR, 'android/src/main/java/org/foundation/push/FoundationPushBridge.kt'),
    'utf8',
  );
  assert.match(kt, /package org\.foundation\.push/);
  assert.match(kt, /class FoundationPushBridge/);
  assert.match(kt, /FCM\("fcm"\)/);
  assert.match(kt, /HMS\("hms"\)/);
  assert.match(kt, /XIAOMI\("xiaomi"\)/);
  assert.match(kt, /OPPO\("oppo"\)/);
  assert.match(kt, /VIVO\("vivo"\)/);
  assert.match(kt, /fun requestPermission\(\)/);
  assert.match(kt, /fun fetchDeviceToken\(\)/);
  assert.match(kt, /fun unbindOnSessionChange\(epoch:\s*Long\)/);
  assert.match(kt, /fun setBadgeCount\(count:\s*Int\)/);
  assert.match(kt, /E_CONSENT_REQUIRED/);
  assert.match(kt, /E_PUSH_USER_MISMATCH/);

  const ets = fs.readFileSync(
    path.join(PUSH_PKG_DIR, 'harmony/src/main/ets/FoundationPushBridge.ets'),
    'utf8',
  );
  assert.match(ets, /import\s*\{\s*pushService\s*\}\s*from\s*'@kit\.PushKit'/);
  assert.match(ets, /export class FoundationPushBridge/);
  assert.match(ets, /pushService\.getToken\(\)/);
  assert.match(ets, /pushService\.deleteToken\(\)/);
  assert.match(ets, /unbindOnSessionChange\(epoch:\s*number\)/);
  assert.match(ets, /extractDeepLinkFromWant\(want:\s*Want\)/);
  assert.match(ets, /E_CONSENT_REQUIRED/);
  assert.match(ets, /E_PUSH_USER_MISMATCH/);
});

test('iOS FoundationPushBridge.mm compiles cleanly with clang++ -Wall -Wextra -Werror (macOS + iOS Simulator) and passes runtime assertions', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(PUSH_PKG_DIR, 'ios');
  const bridgeMm = path.join(iosDir, 'FoundationPushBridge.mm');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-push-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationPushBridge.sim.o');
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
        bridgeMm,
        '-o',
        simObj,
      ],
      { stdio: 'pipe' },
    );
    assert.ok(fs.existsSync(simObj));

    // 2. macOS SDK compile + execute runtime verification harness
    const harnessMm = path.join(tmpDir, 'harness.mm');
    const binaryPath = path.join(tmpDir, 'push_bridge_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationPushBridge.h"
#include <cassert>
#include <iostream>

int main() {
  @autoreleasepool {
    FPUXPushBridge *bridge = [[FPUXPushBridge alloc] initWithChannel:FPUXPushChannelAPNs];
    assert(!bridge.isConsentGranted);
    assert(bridge.badgeCount == 0);
    assert(bridge.activeRegistration == nil);

    // 1. Consent Gate blocks registration before consent
    NSError *err = nil;
    FPUXPushRegistration *blocked = [bridge registerForUserId:@"alice" sessionEpoch:1 error:&err];
    assert(blocked == nil);
    assert(err != nil);
    assert(err.code == FPUXPushErrorConsentRequired);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_CONSENT_REQUIRED"]);

    // 2. APNs device token hex encoding + consent grant + Alice registration
    const unsigned char rawBytes[] = {0xde, 0xad, 0xbe, 0xef};
    NSData *tokenData = [NSData dataWithBytes:rawBytes length:sizeof(rawBytes)];
    NSString *hexToken = [bridge didRegisterForRemoteNotificationsWithDeviceToken:tokenData];
    assert([hexToken isEqualToString:@"deadbeef"]);

    [bridge setConsentGranted:YES];
    err = nil;
    FPUXPushRegistration *aliceReg = [bridge registerForUserId:@"alice" sessionEpoch:1 error:&err];
    assert(aliceReg != nil);
    assert(err == nil);
    assert([aliceReg.userId isEqualToString:@"alice"]);
    assert([aliceReg.deviceToken isEqualToString:@"deadbeef"]);
    assert(aliceReg.sessionEpoch == 1);

    // Badge clamping & setting
    [bridge setBadgeCount:-5];
    assert(bridge.badgeCount == 0);
    [bridge setBadgeCount:6];
    assert(bridge.badgeCount == 6);

    // 3. Matching deep-link click routes cleanly; mismatched targetUserId rejects with E_PUSH_USER_MISMATCH
    err = nil;
    NSString *routed = [bridge routeNotificationClickWithDeepLinkUri:@"playletstore://playlet/pl-1001?episode=4"
                                                        targetUserId:@"alice"
                                                               error:&err];
    assert([routed isEqualToString:@"playletstore://playlet/pl-1001?episode=4"]);
    assert(err == nil);

    err = nil;
    NSString *rejected = [bridge routeNotificationClickWithDeepLinkUri:@"playletstore://playlet/pl-1001?episode=4"
                                                          targetUserId:@"bob"
                                                                 error:&err];
    assert(rejected == nil);
    assert(err != nil);
    assert(err.code == FPUXPushErrorUserMismatch);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_PUSH_USER_MISMATCH"]);

    // 4. Switch alice -> bob unbinds alice, resets badge to 0, and binds bob
    err = nil;
    FPUXPushRegistration *bobReg = [bridge unbindOnSessionChangeToUserId:@"bob" nextEpoch:2 error:&err];
    assert(bobReg != nil);
    assert(err == nil);
    assert([bobReg.userId isEqualToString:@"bob"]);
    assert(bobReg.sessionEpoch == 2);
    assert(bridge.unbindCount == 1);
    assert([bridge.lastUnboundUserId isEqualToString:@"alice"]);
    assert(bridge.badgeCount == 0);

    // 5. revokeConsent unbinds bob and clears state
    [bridge setBadgeCount:3];
    [bridge revokeConsent];
    assert(!bridge.isConsentGranted);
    assert(bridge.activeRegistration == nil);
    assert(bridge.badgeCount == 0);
    assert(bridge.unbindCount == 2);
    assert([bridge.lastUnboundUserId isEqualToString:@"bob"]);
  }
  std::cout << "IOS_PUSH_BRIDGE_OK" << std::endl;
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
        bridgeMm,
        harnessMm,
        '-framework',
        'Foundation',
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const output = execFileSync(binaryPath, { encoding: 'utf8' }).trim();
    assert.equal(output, 'IOS_PUSH_BRIDGE_OK');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
