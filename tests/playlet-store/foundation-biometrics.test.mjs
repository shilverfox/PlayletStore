import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  BiometricAndRiskGuard,
  NonceReplayGuard,
  evaluateDeviceRisk,
  hmacSha256Hex,
  sha256Hex,
  signAntiReplayRequest,
  verifyAntiReplayRequest,
} from '../../packages/foundation-biometrics/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BIOMETRICS_PKG_DIR = path.join(REPO_ROOT, 'packages', 'foundation-biometrics');

function createMockDriver(overrides = {}) {
  const calls = {
    authenticate: [],
    collectRiskSignals: 0,
    sessionChanges: [],
  };

  const driver = {
    async getAvailableBiometricKind() {
      return overrides.kind ?? 'face_id';
    },
    async collectRiskSignals() {
      calls.collectRiskSignals += 1;
      return overrides.riskSignals ? [...overrides.riskSignals] : [];
    },
    async authenticate(request) {
      calls.authenticate.push(request);
      if (overrides.authenticate) {
        return overrides.authenticate(request);
      }
      return { ok: true, kind: overrides.kind ?? 'face_id' };
    },
    onSessionChanged(nextEpoch) {
      calls.sessionChanges.push(nextEpoch);
    },
  };

  return { driver, calls };
}

test('evaluateDeviceRisk scores critical, high, medium, and low risk levels accurately', () => {
  const clean = evaluateDeviceRisk([]);
  assert.deepEqual(clean, {
    level: 'low',
    score: 0,
    signals: [],
    blocked: false,
  });

  const emu = evaluateDeviceRisk(['emulator']);
  assert.equal(emu.level, 'medium');
  assert.equal(emu.blocked, false);
  assert.ok(emu.score > 0 && emu.score < 70);

  const dbg = evaluateDeviceRisk(['debugger_attached']);
  assert.equal(dbg.level, 'high');
  assert.equal(dbg.blocked, false);
  assert.ok(dbg.score >= 70);

  const rooted = evaluateDeviceRisk(['rooted'], { blockOnCritical: true });
  assert.equal(rooted.level, 'critical');
  assert.equal(rooted.blocked, true);
  assert.ok(rooted.score >= 90);

  const hooked = evaluateDeviceRisk(['hook_detected', 'hook_detected'], { blockOnCritical: true });
  assert.equal(hooked.level, 'critical');
  assert.equal(hooked.blocked, true);
  assert.deepEqual(hooked.signals, ['hook_detected']);

  const jailbrokenUnblocked = evaluateDeviceRisk(['jailbroken'], { blockOnCritical: false });
  assert.equal(jailbrokenUnblocked.level, 'critical');
  assert.equal(jailbrokenUnblocked.blocked, false);
});

test('BiometricAndRiskGuard handles success, cancelled, locked out, critical risk block, and stale epoch', async () => {
  // 1. Success flow
  {
    const { driver, calls } = createMockDriver({ kind: 'face_id', riskSignals: [] });
    const guard = new BiometricAndRiskGuard({ driver, initialSessionEpoch: 3 });

    const res = await guard.authenticate({
      reason: 'Confirm wallet withdrawal',
      userId: 'user-alice',
      sessionEpoch: 3,
      requireLowRisk: true,
    });
    assert.deepEqual(res, { ok: true, kind: 'face_id' });
    assert.equal(calls.collectRiskSignals, 1);
    assert.equal(calls.authenticate.length, 1);
  }

  // 2. Cancelled flow
  {
    const { driver } = createMockDriver({
      authenticate: async () => ({
        ok: false,
        errorCode: 'E_BIOMETRICS_CANCELLED',
        message: 'User cancelled biometric prompt',
      }),
    });
    const guard = new BiometricAndRiskGuard({ driver, initialSessionEpoch: 1 });
    const res = await guard.authenticate({
      reason: 'Unlock vault',
      userId: 'user-alice',
      sessionEpoch: 1,
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'E_BIOMETRICS_CANCELLED');
  }

  // 3. Locked out flow
  {
    const { driver } = createMockDriver({
      authenticate: async () => ({
        ok: false,
        errorCode: 'E_BIOMETRICS_LOCKED_OUT',
        message: 'Too many failed attempts',
      }),
    });
    const guard = new BiometricAndRiskGuard({ driver, initialSessionEpoch: 1 });
    const res = await guard.authenticate({
      reason: 'Unlock vault',
      userId: 'user-alice',
      sessionEpoch: 1,
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'E_BIOMETRICS_LOCKED_OUT');
  }

  // 4. Blocked on critical risk (driver.authenticate must never be invoked)
  {
    const { driver, calls } = createMockDriver({
      riskSignals: ['rooted', 'hook_detected'],
    });
    const guard = new BiometricAndRiskGuard({ driver, initialSessionEpoch: 5 });
    const res = await guard.authenticate({
      reason: 'Authorize transfer',
      userId: 'user-alice',
      sessionEpoch: 5,
      requireLowRisk: true,
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'E_RISK_ENVIRONMENT_BLOCKED');
    assert.equal(calls.authenticate.length, 0);
  }

  // 5. Stale epoch rejected upfront and when session switches mid-flight
  {
    let resolveAuth;
    const { driver, calls } = createMockDriver({
      authenticate: () =>
        new Promise((resolve) => {
          resolveAuth = resolve;
        }),
    });
    const guard = new BiometricAndRiskGuard({ driver, initialSessionEpoch: 2 });

    const staleUpfront = await guard.authenticate({
      reason: 'Stale prompt',
      userId: 'user-alice',
      sessionEpoch: 1,
    });
    assert.equal(staleUpfront.ok, false);
    assert.equal(staleUpfront.errorCode, 'E_BIOMETRICS_EPOCH_STALE');
    assert.equal(calls.authenticate.length, 0);

    const inflightPromise = guard.authenticate({
      reason: 'Inflight prompt',
      userId: 'user-alice',
      sessionEpoch: 2,
    });

    guard.onSessionChanged(3);
    assert.equal(guard.sessionEpoch, 3);
    assert.deepEqual(calls.sessionChanges, [3]);

    resolveAuth({ ok: true, kind: 'face_id' });
    const inflightResult = await inflightPromise;
    assert.equal(inflightResult.ok, false);
    assert.equal(inflightResult.errorCode, 'E_BIOMETRICS_EPOCH_STALE');
  }
});

test('pure-JS SHA-256 and HMAC-SHA256 match Node crypto byte-for-byte with zero Node crypto import', () => {
  const distSource = fs.readFileSync(
    path.join(BIOMETRICS_PKG_DIR, 'dist/biometrics-security.js'),
    'utf8',
  );
  assert.doesNotMatch(distSource, /node:crypto|require\(['"]crypto['"]\)|from ['"]crypto['"]/);

  const testVectors = [
    { secret: 'short-key', msg: '' },
    { secret: 'playlet-secret-key', msg: 'POST\n/v1/wallet/pay\n1700000000\nnonce-1\n{"amount":99}' },
    { secret: 'k'.repeat(100), msg: 'UTF-8 payload: 你好世界 🎬' },
  ];

  for (const { secret, msg } of testVectors) {
    const expectedSha = crypto.createHash('sha256').update(msg, 'utf8').digest('hex');
    assert.equal(sha256Hex(msg), expectedSha);

    const expectedHmac = crypto.createHmac('sha256', secret).update(msg, 'utf8').digest('hex');
    assert.equal(hmacSha256Hex(secret, msg), expectedHmac);
  }
});

test('anti-replay signing and verification enforce timestamp skew, nonce uniqueness, and signature integrity', () => {
  const secret = 'foundation-anti-replay-secret-v1';
  const nowSec = 1764380000;
  const nonceGuard = new NonceReplayGuard({ windowSec: 300, maxEntries: 64 });

  const body = JSON.stringify({ orderId: 'ord_1001', coins: 500 });
  const headers = signAntiReplayRequest({
    method: 'POST',
    path: '/api/v1/orders/confirm',
    body,
    secret,
    timestampSec: nowSec,
    nonce: 'nonce-unique-001',
  });

  assert.equal(headers['X-Foundation-Timestamp'], String(nowSec));
  assert.equal(headers['X-Foundation-Nonce'], 'nonce-unique-001');
  assert.match(headers['X-Foundation-Signature'], /^[0-9a-f]{64}$/);

  // 1. Valid request passes
  const valid = verifyAntiReplayRequest({
    method: 'POST',
    path: '/api/v1/orders/confirm',
    body,
    secret,
    headers,
    nowSec: nowSec + 10,
    nonceGuard,
  });
  assert.deepEqual(valid, { ok: true });

  // 2. Reused nonce fails with E_REPLAY_NONCE_REUSED
  const replayed = verifyAntiReplayRequest({
    method: 'POST',
    path: '/api/v1/orders/confirm',
    body,
    secret,
    headers,
    nowSec: nowSec + 12,
    nonceGuard,
  });
  assert.equal(replayed.ok, false);
  assert.equal(replayed.errorCode, 'E_REPLAY_NONCE_REUSED');

  // 3. Expired timestamp (> 300s skew) fails with E_REPLAY_TIMESTAMP_EXPIRED
  const expired = verifyAntiReplayRequest({
    method: 'POST',
    path: '/api/v1/orders/confirm',
    body,
    secret,
    headers,
    nowSec: nowSec + 301,
    nonceGuard,
  });
  assert.equal(expired.ok, false);
  assert.equal(expired.errorCode, 'E_REPLAY_TIMESTAMP_EXPIRED');

  // 4. Tampered body fails with E_REPLAY_INVALID_SIGNATURE
  const freshHeaders = signAntiReplayRequest({
    method: 'POST',
    path: '/api/v1/orders/confirm',
    body,
    secret,
    timestampSec: nowSec,
    nonce: 'nonce-unique-002',
  });
  const tamperedBody = verifyAntiReplayRequest({
    method: 'POST',
    path: '/api/v1/orders/confirm',
    body: JSON.stringify({ orderId: 'ord_1001', coins: 999999 }),
    secret,
    headers: freshHeaders,
    nowSec,
    nonceGuard,
  });
  assert.equal(tamperedBody.ok, false);
  assert.equal(tamperedBody.errorCode, 'E_REPLAY_INVALID_SIGNATURE');

  // 5. Tampered signature fails with E_REPLAY_INVALID_SIGNATURE
  const tamperedSig = verifyAntiReplayRequest({
    method: 'POST',
    path: '/api/v1/orders/confirm',
    body,
    secret,
    headers: {
      ...freshHeaders,
      'X-Foundation-Signature': '0'.repeat(64),
    },
    nowSec,
    nonceGuard,
  });
  assert.equal(tamperedSig.ok, false);
  assert.equal(tamperedSig.errorCode, 'E_REPLAY_INVALID_SIGNATURE');
});

test('Android Kotlin FoundationBiometricsBridge.kt satisfies BiometricPrompt, risk collector, and session-epoch contract', () => {
  const ktPath = path.join(
    BIOMETRICS_PKG_DIR,
    'android/src/main/java/org/foundation/biometrics/FoundationBiometricsBridge.kt',
  );
  const kt = fs.readFileSync(ktPath, 'utf8');

  assert.match(kt, /package org\.foundation\.biometrics/);
  assert.match(kt, /import androidx\.biometric\.BiometricManager/);
  assert.match(kt, /import androidx\.biometric\.BiometricPrompt/);
  assert.match(kt, /class FoundationBiometricsBridge/);
  assert.match(kt, /fun onSessionChanged\(epoch: Long\)/);
  assert.match(kt, /fun collectRiskSignals\(\)/);
  assert.match(kt, /cancelAuthentication\(\)/);
  assert.match(kt, /E_BIOMETRICS_UNAVAILABLE/);
  assert.match(kt, /E_BIOMETRICS_LOCKED_OUT/);
  assert.match(kt, /E_BIOMETRICS_CANCELLED/);
  assert.match(kt, /E_BIOMETRICS_EPOCH_STALE/);
  assert.match(kt, /E_RISK_ENVIRONMENT_BLOCKED/);
});

test('HarmonyOS ArkTS FoundationBiometricsBridge.ets satisfies @kit.UserAuthenticationKit userAuth, risk probe, and session-epoch contract', () => {
  const etsPath = path.join(
    BIOMETRICS_PKG_DIR,
    'harmony/src/main/ets/FoundationBiometricsBridge.ets',
  );
  const ets = fs.readFileSync(etsPath, 'utf8');

  assert.match(ets, /import\s+\{\s*userAuth\s*\}\s+from\s+'@kit\.UserAuthenticationKit'/);
  assert.match(ets, /class FoundationBiometricsBridge/);
  assert.match(ets, /onSessionChanged\(epoch: number\)/);
  assert.match(ets, /collectRiskSignals\(\)/);
  assert.match(ets, /userAuth\.getUserAuthInstance\(/);
  assert.match(ets, /E_BIOMETRICS_UNAVAILABLE/);
  assert.match(ets, /E_BIOMETRICS_LOCKED_OUT/);
  assert.match(ets, /E_BIOMETRICS_CANCELLED/);
  assert.match(ets, /E_BIOMETRICS_EPOCH_STALE/);
  assert.match(ets, /E_RISK_ENVIRONMENT_BLOCKED/);
});

test('iOS FoundationBiometricsBridge.mm compiles cleanly with clang++ -Wall -Wextra -Werror (iOS Simulator + macOS) and passes runtime harness', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(BIOMETRICS_PKG_DIR, 'ios');
  const bridgeMm = path.join(iosDir, 'FoundationBiometricsBridge.mm');
  const bridgeSrc = fs.readFileSync(bridgeMm, 'utf8');
  assert.match(bridgeSrc, /LAContext/);
  assert.match(bridgeSrc, /FBMContextBridge/);
  assert.match(bridgeSrc, /onSessionChangedEpoch:/);
  assert.match(bridgeSrc, /E_BIOMETRICS_EPOCH_STALE/);
  assert.match(bridgeSrc, /E_RISK_ENVIRONMENT_BLOCKED/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-biometrics-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationBiometricsBridge.sim.o');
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
    const binaryPath = path.join(tmpDir, 'biometrics_bridge_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationBiometricsBridge.h"
#include <cassert>
#include <iostream>

int main() {
  @autoreleasepool {
    // 1. Risk evaluation scoring
    FBMRiskAssessment *clean = [FBMContextBridge evaluateRiskSignals:@[] blockOnCritical:YES];
    assert([clean.level isEqualToString:@"low"]);
    assert(clean.score == 0);
    assert(!clean.blocked);

    FBMRiskAssessment *emu = [FBMContextBridge evaluateRiskSignals:@[@"emulator"] blockOnCritical:YES];
    assert([emu.level isEqualToString:@"medium"]);
    assert(!emu.blocked);

    FBMRiskAssessment *jb = [FBMContextBridge evaluateRiskSignals:@[@"jailbroken", @"hook_detected"]
                                                  blockOnCritical:YES];
    assert([jb.level isEqualToString:@"critical"]);
    assert(jb.blocked);
    assert(jb.score == 100);

    // 2. FBMContextBridge auth flows & session-epoch isolation
    FBMContextBridge *bridge = [[FBMContextBridge alloc] initWithSessionEpoch:4];
    bridge.riskProbeHook = ^NSArray<NSString *> * {
      return @[];
    };
    bridge.biometricEvaluateHook = ^(NSString *reason, BOOL allowFallback, FBMAuthCompletion completion) {
      (void)reason;
      (void)allowFallback;
      completion([FBMBiometricAuthResult successWithKind:@"face_id"]);
    };

    // Valid epoch & clean risk succeeds
    __block FBMBiometricAuthResult *res1 = nil;
    [bridge authenticateWithReason:@"Confirm purchase"
                            userId:@"alice"
                      sessionEpoch:4
       allowDevicePasscodeFallback:NO
                    requireLowRisk:YES
                        completion:^(FBMBiometricAuthResult *result) {
                          res1 = result;
                        }];
    assert(res1 != nil);
    assert(res1.ok);
    assert([res1.kind isEqualToString:@"face_id"]);

    // Stale epoch rejected
    __block FBMBiometricAuthResult *resStale = nil;
    [bridge authenticateWithReason:@"Confirm purchase"
                            userId:@"alice"
                      sessionEpoch:3
       allowDevicePasscodeFallback:NO
                    requireLowRisk:YES
                        completion:^(FBMBiometricAuthResult *result) {
                          resStale = result;
                        }];
    assert(resStale != nil);
    assert(!resStale.ok);
    assert([resStale.errorCode isEqualToString:FBMErrorEpochStale]);

    // Critical risk blocked before invoking biometric hook
    __block int evalHookCalls = 0;
    bridge.riskProbeHook = ^NSArray<NSString *> * {
      return @[@"jailbroken"];
    };
    bridge.biometricEvaluateHook = ^(NSString *reason, BOOL allowFallback, FBMAuthCompletion completion) {
      (void)reason;
      (void)allowFallback;
      evalHookCalls += 1;
      completion([FBMBiometricAuthResult successWithKind:@"face_id"]);
    };

    __block FBMBiometricAuthResult *resBlocked = nil;
    [bridge authenticateWithReason:@"Confirm purchase"
                            userId:@"alice"
                      sessionEpoch:4
       allowDevicePasscodeFallback:NO
                    requireLowRisk:YES
                        completion:^(FBMBiometricAuthResult *result) {
                          resBlocked = result;
                        }];
    assert(resBlocked != nil);
    assert(!resBlocked.ok);
    assert([resBlocked.errorCode isEqualToString:FBMErrorRiskEnvironmentBlocked]);
    assert(evalHookCalls == 0);

    // Mid-flight session change invalidates epoch
    bridge.riskProbeHook = ^NSArray<NSString *> * {
      return @[];
    };
    __block FBMAuthCompletion deferredCompletion = nil;
    bridge.biometricEvaluateHook = ^(NSString *reason, BOOL allowFallback, FBMAuthCompletion completion) {
      (void)reason;
      (void)allowFallback;
      deferredCompletion = [completion copy];
    };

    __block FBMBiometricAuthResult *resMidFlight = nil;
    [bridge authenticateWithReason:@"Confirm purchase"
                            userId:@"alice"
                      sessionEpoch:4
       allowDevicePasscodeFallback:NO
                    requireLowRisk:YES
                        completion:^(FBMBiometricAuthResult *result) {
                          resMidFlight = result;
                        }];
    assert(deferredCompletion != nil);
    [bridge onSessionChangedEpoch:5];
    assert(bridge.sessionEpoch == 5);
    deferredCompletion([FBMBiometricAuthResult successWithKind:@"face_id"]);
    assert(resMidFlight != nil);
    assert(!resMidFlight.ok);
    assert([resMidFlight.errorCode isEqualToString:FBMErrorEpochStale]);

    std::cout << "FBMContextBridge runtime harness PASSED" << std::endl;
  }
  return 0;
}
`,
      'utf8',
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
        '-framework',
        'Foundation',
        '-framework',
        'LocalAuthentication',
        '-I',
        iosDir,
        bridgeMm,
        harnessMm,
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const out = execFileSync(binaryPath, [], { encoding: 'utf8' });
    assert.match(out, /FBMContextBridge runtime harness PASSED/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
