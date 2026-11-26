import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  ALL_GUARDED_CAPABILITIES,
  ConsentGate,
  ConsentRequiredError,
  InMemoryConsentStorage,
} from '../../packages/foundation-privacy/dist/index.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PRIVACY_PKG_DIR = path.join(ROOT, 'packages/foundation-privacy');

test('ConsentGate blocks guard(analytics) and guard(push) with E_CONSENT_REQUIRED before consent', () => {
  const gate = new ConsentGate({ requiredPolicyVersion: 'v1.0' });

  assert.equal(gate.getStatus(), 'unknown');
  assert.equal(gate.isGranted(), false);
  assert.equal(gate.isGranted('analytics'), false);
  assert.equal(gate.isGranted('push'), false);

  let analyticsRan = false;
  assert.throws(
    () => {
      gate.guard('analytics', () => {
        analyticsRan = true;
        return 'sent';
      });
    },
    (err) => {
      assert.ok(err instanceof ConsentRequiredError);
      assert.equal(err.code, 'E_CONSENT_REQUIRED');
      assert.equal(err.capability, 'analytics');
      assert.equal(err.status, 'unknown');
      assert.equal(err.requiredPolicyVersion, 'v1.0');
      return true;
    },
  );
  assert.equal(analyticsRan, false);

  let pushRan = false;
  assert.throws(
    () => {
      gate.guard('push', () => {
        pushRan = true;
        return 'registered';
      });
    },
    (err) => {
      assert.ok(err instanceof ConsentRequiredError);
      assert.equal(err.code, 'E_CONSENT_REQUIRED');
      assert.equal(err.capability, 'push');
      return true;
    },
  );
  assert.equal(pushRan, false);

  // Grant only analytics — push must remain blocked while analytics succeeds
  gate.grant('v1.0', ['analytics']);
  assert.equal(gate.getStatus(), 'granted');
  assert.equal(gate.isGranted(), true);
  assert.equal(gate.isGranted('analytics'), true);
  assert.equal(gate.isGranted('push'), false);

  assert.equal(
    gate.guard('analytics', () => 'event_ok'),
    'event_ok',
  );
  assert.throws(
    () => gate.guard('push', () => 'push_ok'),
    (err) => err instanceof ConsentRequiredError && err.code === 'E_CONSENT_REQUIRED',
  );
});

test('ConsentGate deferUntilGranted holds SDK initializers until grant(), then fires them in FIFO order', () => {
  const gate = new ConsentGate({
    requiredPolicyVersion: 'v1.0',
    now: () => '2026-11-26T12:00:00.000Z',
  });
  const initOrder = [];

  gate.deferUntilGranted('analytics', () => initOrder.push('analytics_1'));
  const cancelPush = gate.deferUntilGranted('push', () => initOrder.push('push_cancelled'));
  gate.deferUntilGranted('crash_reporting', () => initOrder.push('crash_2'));
  gate.deferUntilGranted('push', () => initOrder.push('push_3'));
  gate.deferUntilGranted('advertising', () => initOrder.push('ads_4'));

  // Unsubscribe the cancelled push initializer before grant
  cancelPush();
  assert.deepEqual(initOrder, []);

  // Partial grant: analytics + crash_reporting + push (excludes advertising)
  const record = gate.grant('v1.0', ['analytics', 'crash_reporting', 'push']);
  assert.equal(record.status, 'granted');
  assert.equal(record.policyVersion, 'v1.0');
  assert.equal(record.decidedAt, '2026-11-26T12:00:00.000Z');
  assert.deepEqual(initOrder, ['analytics_1', 'crash_2', 'push_3']);

  // Granting again with full capabilities runs only the remaining deferred advertising initializer
  gate.grant('v1.0');
  assert.deepEqual(initOrder, ['analytics_1', 'crash_2', 'push_3', 'ads_4']);
  assert.deepEqual(gate.getRecord().allowedCapabilities, [...ALL_GUARDED_CAPABILITIES]);

  // Deferring after already granted executes immediately
  gate.deferUntilGranted('device_id', () => initOrder.push('device_immediate'));
  assert.deepEqual(initOrder, ['analytics_1', 'crash_2', 'push_3', 'ads_4', 'device_immediate']);
});

test('ConsentGate policy version upgrade (v1.0 -> v2.0) invalidates old grant and blocks until re-consented', () => {
  const sharedStorage = new InMemoryConsentStorage();

  const gateV1 = new ConsentGate({
    requiredPolicyVersion: 'v1.0',
    storage: sharedStorage,
  });
  gateV1.grant('v1.0');
  assert.equal(gateV1.getStatus(), 'granted');
  assert.equal(gateV1.isGranted(), true);
  assert.equal(gateV1.guard('analytics', () => 42), 42);

  // App upgrades privacy policy to v2.0 over the same persisted storage
  const gateV2 = new ConsentGate({
    requiredPolicyVersion: 'v2.0',
    storage: sharedStorage,
  });
  assert.equal(gateV2.getStatus(), 'unknown');
  assert.equal(gateV2.isGranted(), false);
  assert.equal(gateV2.isGranted('analytics'), false);

  assert.throws(
    () => gateV2.guard('analytics', () => 'blocked'),
    (err) =>
      err instanceof ConsentRequiredError &&
      err.code === 'E_CONSENT_REQUIRED' &&
      err.status === 'unknown' &&
      err.requiredPolicyVersion === 'v2.0',
  );

  // Deferred initializers must wait until v2.0 is explicitly granted
  const v2Inits = [];
  gateV2.deferUntilGranted('analytics', () => v2Inits.push('v2_analytics'));
  assert.deepEqual(v2Inits, []);

  // Re-granting stale v1.0 does NOT satisfy v2.0
  gateV2.grant('v1.0');
  assert.equal(gateV2.getStatus(), 'unknown');
  assert.equal(gateV2.isGranted(), false);
  assert.deepEqual(v2Inits, []);

  // Re-consenting with v2.0 unblocks guard and flushes deferred initializers
  gateV2.grant('v2.0');
  assert.equal(gateV2.getStatus(), 'granted');
  assert.equal(gateV2.isGranted('analytics'), true);
  assert.deepEqual(v2Inits, ['v2_analytics']);
  assert.equal(gateV2.guard('analytics', () => 'allowed_v2'), 'allowed_v2');
});

test('ConsentGate revoke() triggers immediate teardown hooks and re-blocks capabilities', () => {
  const gate = new ConsentGate({ requiredPolicyVersion: 'v2.0' });
  gate.grant('v2.0');
  assert.equal(gate.isGranted('analytics'), true);
  assert.equal(gate.isGranted('push'), true);

  const teardowns = [];
  gate.onRevoke(() => teardowns.push('stop_analytics'));
  const unsubCancelled = gate.onRevoke(() => teardowns.push('cancelled_hook'));
  gate.onRevoke(() => teardowns.push('stop_push'));
  gate.onRevoke(() => teardowns.push('stop_crash_reporting'));
  unsubCancelled();

  const revokedRecord = gate.revoke();
  assert.equal(revokedRecord.status, 'revoked');
  assert.equal(revokedRecord.policyVersion, 'v2.0');
  assert.deepEqual(revokedRecord.allowedCapabilities, []);
  assert.deepEqual(teardowns, ['stop_analytics', 'stop_push', 'stop_crash_reporting']);

  assert.equal(gate.getStatus(), 'revoked');
  assert.equal(gate.isGranted(), false);
  assert.equal(gate.isGranted('analytics'), false);

  assert.throws(
    () => gate.guard('analytics', () => 'should_fail'),
    (err) =>
      err instanceof ConsentRequiredError &&
      err.code === 'E_CONSENT_REQUIRED' &&
      err.status === 'revoked',
  );
  assert.throws(
    () => gate.guard('push', () => 'should_fail'),
    (err) =>
      err instanceof ConsentRequiredError &&
      err.code === 'E_CONSENT_REQUIRED' &&
      err.status === 'revoked',
  );
});

test('dist/ outputs exist and Android Kotlin & HarmonyOS ArkTS consent gate contracts match', () => {
  for (const rel of [
    'dist/index.js',
    'dist/index.d.ts',
    'dist/types.js',
    'dist/types.d.ts',
    'dist/consent-gate.js',
    'dist/consent-gate.d.ts',
  ]) {
    assert.ok(fs.existsSync(path.join(PRIVACY_PKG_DIR, rel)), `Missing built artifact: ${rel}`);
  }

  const kt = fs.readFileSync(
    path.join(
      PRIVACY_PKG_DIR,
      'android/src/main/java/org/foundation/privacy/FoundationConsentGate.kt',
    ),
    'utf8',
  );
  assert.match(kt, /package org\.foundation\.privacy/);
  assert.match(kt, /enum class ConsentStatus/);
  assert.match(kt, /enum class GuardedCapability/);
  assert.match(kt, /class ConsentRequiredException/);
  assert.match(kt, /E_CONSENT_REQUIRED/);
  assert.match(kt, /class FoundationConsentGate/);
  assert.match(kt, /fun getStatus\(\):\s*ConsentStatus/);
  assert.match(kt, /fun isGranted\(capability:\s*GuardedCapability\? = null\):\s*Boolean/);
  assert.match(kt, /fun <T> guard\(capability:\s*GuardedCapability,\s*work:\s*\(\) -> T\):\s*T/);
  assert.match(kt, /fun deferUntilGranted\(/);
  assert.match(kt, /fun onRevoke\(/);
  assert.match(kt, /fun grant\(/);
  assert.match(kt, /fun revoke\(\):\s*ConsentRecord/);

  const ets = fs.readFileSync(
    path.join(PRIVACY_PKG_DIR, 'harmony/src/main/ets/FoundationConsentGate.ets'),
    'utf8',
  );
  assert.match(ets, /export type ConsentStatus = 'unknown' \| 'granted' \| 'revoked'/);
  assert.match(ets, /export type GuardedCapability =/);
  assert.match(ets, /export class ConsentRequiredError extends Error/);
  assert.match(ets, /E_CONSENT_REQUIRED/);
  assert.match(ets, /export class FoundationConsentGate/);
  assert.match(ets, /getStatus\(\):\s*ConsentStatus/);
  assert.match(ets, /isGranted\(capability\?:\s*GuardedCapability\):\s*boolean/);
  assert.match(ets, /guard<T>\(capability:\s*GuardedCapability,\s*work:\s*\(\) => T\):\s*T/);
  assert.match(ets, /deferUntilGranted\(/);
  assert.match(ets, /onRevoke\(/);
  assert.match(ets, /grant\(/);
  assert.match(ets, /revoke\(\):\s*ConsentRecord/);
});

test('iOS FoundationConsentGate.mm compiles cleanly with clang++ -Wall -Wextra -Werror (macOS + iOS Simulator) and passes runtime assertions', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(PRIVACY_PKG_DIR, 'ios');
  const gateMm = path.join(iosDir, 'FoundationConsentGate.mm');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-privacy-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationConsentGate.sim.o');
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
        gateMm,
        '-o',
        simObj,
      ],
      { stdio: 'pipe' },
    );
    assert.ok(fs.existsSync(simObj));

    // 2. macOS SDK compile + execute runtime verification harness
    const harnessMm = path.join(tmpDir, 'harness.mm');
    const binaryPath = path.join(tmpDir, 'consent_gate_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationConsentGate.h"
#include <cassert>
#include <iostream>
#include <string>
#include <vector>

int main() {
  @autoreleasepool {
    FPRInMemoryConsentStorage *storage = [[FPRInMemoryConsentStorage alloc] init];
    FPRConsentGate *gateV1 =
        [[FPRConsentGate alloc] initWithRequiredPolicyVersion:@"v1.0" storage:storage];

    assert([gateV1 getStatus] == FPRConsentStatusUnknown);
    assert(![gateV1 isGranted]);

    // 1. Blocks guard before consent with E_CONSENT_REQUIRED
    NSError *err = nil;
    __block bool analyticsRan = false;
    BOOL ok = [gateV1 guardCapability:FPRGuardedCapabilityAnalytics
                                error:&err
                                 work:^{
                                   analyticsRan = true;
                                 }];
    assert(!ok);
    assert(!analyticsRan);
    assert(err != nil);
    assert(err.code == FPRConsentErrorRequired);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_CONSENT_REQUIRED"]);

    // 2. deferUntilGranted queues FIFO and supports unsubscribe
    std::vector<std::string> initOrder;
    std::vector<std::string> *initOrderPtr = &initOrder;
    [gateV1 deferUntilGrantedForCapability:FPRGuardedCapabilityAnalytics
                                 initBlock:^{
                                   initOrderPtr->push_back("analytics_1");
                                 }];
    FPRConsentUnsubscribeBlock cancelPush =
        [gateV1 deferUntilGrantedForCapability:FPRGuardedCapabilityPush
                                     initBlock:^{
                                       initOrderPtr->push_back("push_cancelled");
                                     }];
    [gateV1 deferUntilGrantedForCapability:FPRGuardedCapabilityPush
                                 initBlock:^{
                                   initOrderPtr->push_back("push_2");
                                 }];
    cancelPush();
    assert(initOrder.empty());

    [gateV1 grantWithPolicyVersion:@"v1.0" capabilities:nil];
    assert([gateV1 getStatus] == FPRConsentStatusGranted);
    assert([gateV1 isGranted]);
    assert([gateV1 isGrantedForCapability:FPRGuardedCapabilityAnalytics]);
    assert(initOrder.size() == 2);
    assert(initOrder[0] == "analytics_1");
    assert(initOrder[1] == "push_2");

    err = nil;
    ok = [gateV1 guardCapability:FPRGuardedCapabilityAnalytics
                           error:&err
                            work:^{
                              analyticsRan = true;
                            }];
    assert(ok);
    assert(err == nil);
    assert(analyticsRan);

    // 3. Policy upgrade v1.0 -> v2.0 invalidates old grant
    FPRConsentGate *gateV2 =
        [[FPRConsentGate alloc] initWithRequiredPolicyVersion:@"v2.0" storage:storage];
    assert([gateV2 getStatus] == FPRConsentStatusUnknown);
    assert(![gateV2 isGranted]);

    err = nil;
    ok = [gateV2 guardCapability:FPRGuardedCapabilityPush
                           error:&err
                            work:^{
                            }];
    assert(!ok);
    assert(err != nil);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_CONSENT_REQUIRED"]);

    [gateV2 grantWithPolicyVersion:@"v2.0" capabilities:nil];
    assert([gateV2 isGranted]);

    // 4. revoke() fires teardown hooks immediately and re-blocks
    std::vector<std::string> teardowns;
    std::vector<std::string> *teardownsPtr = &teardowns;
    [gateV2 onRevoke:^{
      teardownsPtr->push_back("stop_analytics");
    }];
    FPRConsentUnsubscribeBlock cancelTeardown = [gateV2 onRevoke:^{
      teardownsPtr->push_back("cancelled");
    }];
    [gateV2 onRevoke:^{
      teardownsPtr->push_back("stop_push");
    }];
    cancelTeardown();

    [gateV2 revoke];
    assert([gateV2 getStatus] == FPRConsentStatusRevoked);
    assert(![gateV2 isGranted]);
    assert(teardowns.size() == 2);
    assert(teardowns[0] == "stop_analytics");
    assert(teardowns[1] == "stop_push");

    err = nil;
    ok = [gateV2 guardCapability:FPRGuardedCapabilityAnalytics
                           error:&err
                            work:^{
                            }];
    assert(!ok);
    assert(err != nil);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_CONSENT_REQUIRED"]);
  }
  std::cout << "IOS_CONSENT_GATE_OK" << std::endl;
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
        gateMm,
        harnessMm,
        '-framework',
        'Foundation',
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const output = execFileSync(binaryPath, { encoding: 'utf8' }).trim();
    assert.equal(output, 'IOS_CONSENT_GATE_OK');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
