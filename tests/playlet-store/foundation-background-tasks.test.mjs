import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  BackgroundTaskScheduler,
  DEFAULT_BACKGROUND_TASK_TIMEOUT_MS,
  DEFAULT_MAX_HISTORY_ENTRIES,
} from '../../packages/foundation-background-tasks/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BG_PKG_DIR = path.join(REPO_ROOT, 'packages', 'foundation-background-tasks');

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('Consent gate skips requiresPrivacyConsent tasks with E_CONSENT_REQUIRED before consent and runs after consent', async () => {
  const scheduler = new BackgroundTaskScheduler({
    initialConsentGranted: false,
    initialUserId: 'alice',
    initialSessionEpoch: 1,
  });

  let analyticsRuns = 0;
  let configRuns = 0;

  scheduler.register({
    taskId: 'analytics-flush',
    kind: 'analytics_flush',
    requiresPrivacyConsent: true,
    userScoped: true,
    constraints: { requiresNetwork: true, timeoutMs: 5000 },
    async run(ctx) {
      assert.equal(ctx.userId, 'alice');
      assert.equal(ctx.sessionEpoch, 1);
      analyticsRuns += 1;
    },
  });

  scheduler.register({
    taskId: 'config-prefetch',
    kind: 'config_prefetch',
    requiresPrivacyConsent: false,
    userScoped: false,
    async run() {
      configRuns += 1;
    },
  });

  assert.equal(scheduler.listRegistered().length, 2);

  // Before consent: consent-gated task skips immediately without invoking run()
  const skipped = await scheduler.executeTask('analytics-flush');
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.errorCode, 'E_CONSENT_REQUIRED');
  assert.equal(skipped.sessionEpoch, 1);
  assert.equal(analyticsRuns, 0);

  // Non-consent-gated task still runs
  const configRes = await scheduler.executeTask('config-prefetch');
  assert.equal(configRes.status, 'completed');
  assert.equal(configRes.errorCode, undefined);
  assert.equal(configRuns, 1);

  // After consent is granted: consent-gated task runs and completes
  scheduler.setConsentGranted(true);
  const completed = await scheduler.executeTask('analytics-flush');
  assert.equal(completed.status, 'completed');
  assert.equal(completed.errorCode, undefined);
  assert.equal(analyticsRuns, 1);

  // Unregistered task fails with E_BG_TASK_NOT_FOUND
  const missing = await scheduler.executeTask('non-existent');
  assert.equal(missing.status, 'failed');
  assert.equal(missing.errorCode, 'E_BG_TASK_NOT_FOUND');

  // Unregister works
  assert.equal(scheduler.unregister('config-prefetch'), true);
  assert.equal(scheduler.listRegistered().length, 1);
});

test('Single-flight lock rejects concurrent execution of the same taskId with E_BG_TASK_ALREADY_RUNNING', async () => {
  const scheduler = new BackgroundTaskScheduler({
    initialConsentGranted: true,
    initialUserId: 'alice',
    initialSessionEpoch: 1,
  });

  const gate = createDeferred();
  let runCount = 0;

  scheduler.register({
    taskId: 'receipt-recovery',
    kind: 'payment_receipt_recovery',
    userScoped: true,
    async run() {
      runCount += 1;
      await gate.promise;
    },
  });

  const firstRun = scheduler.executeTask('receipt-recovery');
  assert.deepEqual(scheduler.getInFlightTaskIds(), ['receipt-recovery']);

  // Second concurrent call for same taskId is immediately skipped
  const secondRun = await scheduler.executeTask('receipt-recovery');
  assert.equal(secondRun.status, 'skipped');
  assert.equal(secondRun.errorCode, 'E_BG_TASK_ALREADY_RUNNING');
  assert.equal(runCount, 1);

  // Release first run; it completes and frees the lock
  gate.resolve();
  const firstResult = await firstRun;
  assert.equal(firstResult.status, 'completed');
  assert.deepEqual(scheduler.getInFlightTaskIds(), []);

  // Subsequent run after completion succeeds
  const thirdResult = await scheduler.executeTask('receipt-recovery');
  assert.equal(thirdResult.status, 'completed');
  assert.equal(runCount, 2);
});

test('Per-task timeout budget aborts slow task with timed_out and E_BG_TASK_TIMEOUT', async () => {
  assert.equal(DEFAULT_BACKGROUND_TASK_TIMEOUT_MS, 25_000);

  const scheduler = new BackgroundTaskScheduler({
    initialConsentGranted: true,
    initialUserId: 'alice',
    initialSessionEpoch: 3,
  });

  let signalAborted = false;

  scheduler.register({
    taskId: 'slow-i18n-prefetch',
    kind: 'i18n_prefetch',
    constraints: { timeoutMs: 40 },
    async run(ctx) {
      await new Promise((resolve) => {
        ctx.signal.addEventListener(
          'abort',
          () => {
            signalAborted = true;
            resolve();
          },
          { once: true },
        );
      });
    },
  });

  const result = await scheduler.executeTask('slow-i18n-prefetch');
  assert.equal(result.status, 'timed_out');
  assert.equal(result.errorCode, 'E_BG_TASK_TIMEOUT');
  assert.equal(result.sessionEpoch, 3);
  assert.equal(signalAborted, true);
  assert.deepEqual(scheduler.getInFlightTaskIds(), []);
});

test('onSessionChanged("bob", 2) aborts in-flight userScoped task (E_BG_SESSION_CHANGED) while non-user-scoped config_prefetch continues', async () => {
  const scheduler = new BackgroundTaskScheduler({
    initialConsentGranted: true,
    initialUserId: 'alice',
    initialSessionEpoch: 1,
  });

  const receiptGate = createDeferred();
  const configGate = createDeferred();
  let receiptAborted = false;
  let configAborted = false;
  let committedReceiptForAlice = false;

  scheduler.register({
    taskId: 'payment-receipt-recovery',
    kind: 'payment_receipt_recovery',
    userScoped: true,
    constraints: { timeoutMs: 5000 },
    async run(ctx) {
      ctx.signal.addEventListener(
        'abort',
        () => {
          receiptAborted = true;
        },
        { once: true },
      );
      await receiptGate.promise;
      if (!ctx.signal.aborted) {
        committedReceiptForAlice = true;
      }
    },
  });

  scheduler.register({
    taskId: 'config-prefetch',
    kind: 'config_prefetch',
    userScoped: false,
    constraints: { timeoutMs: 5000 },
    async run(ctx) {
      ctx.signal.addEventListener(
        'abort',
        () => {
          configAborted = true;
        },
        { once: true },
      );
      await configGate.promise;
    },
  });

  const receiptPromise = scheduler.executeTask('payment-receipt-recovery');
  const configPromise = scheduler.executeTask('config-prefetch');

  // Switch session alice(1) -> bob(2) while both tasks are in-flight
  const abortedCount = scheduler.onSessionChanged('bob', 2);
  assert.equal(abortedCount, 1);
  assert.deepEqual(scheduler.getSession(), { userId: 'bob', sessionEpoch: 2 });

  const receiptResult = await receiptPromise;
  assert.equal(receiptResult.status, 'aborted');
  assert.equal(receiptResult.errorCode, 'E_BG_SESSION_CHANGED');
  assert.equal(receiptResult.sessionEpoch, 1);
  assert.equal(receiptAborted, true);
  assert.equal(committedReceiptForAlice, false);

  // Release stale gate; stale-user commit must remain false
  receiptGate.resolve();

  // Global config_prefetch was NOT aborted and finishes cleanly
  assert.equal(configAborted, false);
  configGate.resolve();
  const configResult = await configPromise;
  assert.equal(configResult.status, 'completed');
  assert.equal(configResult.errorCode, undefined);
});

test('Bounded execution history retains at most 100 entries and captures task errors with E_BG_TASK_FAILED', async () => {
  assert.equal(DEFAULT_MAX_HISTORY_ENTRIES, 100);

  const scheduler = new BackgroundTaskScheduler({ initialConsentGranted: true });
  scheduler.register({
    taskId: 'fast-custom',
    kind: 'custom',
    async run() {
      // no-op
    },
  });
  scheduler.register({
    taskId: 'failing-custom',
    kind: 'custom',
    async run() {
      throw new Error('disk full');
    },
  });

  for (let i = 0; i < 105; i += 1) {
    await scheduler.executeTask('fast-custom');
  }
  const failRes = await scheduler.executeTask('failing-custom');
  assert.equal(failRes.status, 'failed');
  assert.equal(failRes.errorCode, 'E_BG_TASK_FAILED');
  assert.match(failRes.message ?? '', /disk full/);

  const history = scheduler.getHistory();
  assert.equal(history.length, 100);
  assert.equal(history[history.length - 1]?.taskId, 'failing-custom');
});

test('Android Kotlin FoundationBackgroundScheduler.kt satisfies WorkManager constraints and session-change contract', () => {
  const ktPath = path.join(
    BG_PKG_DIR,
    'android/src/main/java/org/foundation/backgroundtasks/FoundationBackgroundScheduler.kt',
  );
  const kt = fs.readFileSync(ktPath, 'utf8');

  assert.match(kt, /package org\.foundation\.backgroundtasks/);
  assert.match(kt, /import androidx\.work\.WorkManager/);
  assert.match(kt, /import androidx\.work\.Constraints/);
  assert.match(kt, /NetworkType\.CONNECTED/);
  assert.match(kt, /setRequiresCharging/);
  assert.match(kt, /class FoundationBackgroundScheduler/);
  assert.match(kt, /E_CONSENT_REQUIRED/);
  assert.match(kt, /enqueueUniqueWork/);
  assert.match(kt, /enqueueUniquePeriodicWork/);
  assert.match(kt, /fun cancelUserScopedOnSessionChange\(epoch: Long\)/);
  assert.match(kt, /cancelAllWorkByTag\(TAG_USER_SCOPED\)/);
});

test('HarmonyOS ArkTS FoundationBackgroundScheduler.ets satisfies @kit.BackgroundTasksKit workScheduler and session-change contract', () => {
  const etsPath = path.join(
    BG_PKG_DIR,
    'harmony/src/main/ets/FoundationBackgroundScheduler.ets',
  );
  const ets = fs.readFileSync(etsPath, 'utf8');

  assert.match(ets, /import\s+\{\s*workScheduler\s*\}\s+from\s+'@kit\.BackgroundTasksKit'/);
  assert.match(ets, /class FoundationBackgroundScheduler/);
  assert.match(ets, /E_CONSENT_REQUIRED/);
  assert.match(ets, /workScheduler\.startWork\(/);
  assert.match(ets, /workScheduler\.stopWork\(/);
  assert.match(ets, /cancelUserScopedOnSessionChange\(epoch: number\)/);
});

test('iOS FoundationBackgroundScheduler.mm compiles cleanly with clang++ -Wall -Wextra -Werror (iOS Simulator + macOS) and passes runtime harness', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(BG_PKG_DIR, 'ios');
  const schedulerMm = path.join(iosDir, 'FoundationBackgroundScheduler.mm');
  const src = fs.readFileSync(schedulerMm, 'utf8');
  assert.match(src, /BGTaskScheduler/);
  assert.match(src, /BGAppRefreshTaskRequest/);
  assert.match(src, /BGProcessingTaskRequest/);
  assert.match(src, /cancelUserScopedOnSessionChangeEpoch:/);
  assert.match(src, /E_CONSENT_REQUIRED/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-bg-tasks-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationBackgroundScheduler.sim.o');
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
        schedulerMm,
        '-o',
        simObj,
      ],
      { stdio: 'pipe' },
    );
    assert.ok(fs.existsSync(simObj));

    // 2. macOS SDK compile + execute runtime verification harness
    const harnessMm = path.join(tmpDir, 'harness.mm');
    const binaryPath = path.join(tmpDir, 'bg_scheduler_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationBackgroundScheduler.h"
#include <cassert>
#include <iostream>

int main() {
  @autoreleasepool {
    FBGTaskScheduler *scheduler = [[FBGTaskScheduler alloc] init];
    NSMutableArray<NSString *> *submittedIds = [NSMutableArray array];
    NSMutableArray<NSString *> *cancelledIds = [NSMutableArray array];

    scheduler.submitRequestHook = ^BOOL(NSString *taskId,
                                        FBGTaskRequestKind kind,
                                        BOOL requiresNetwork,
                                        BOOL requiresCharging,
                                        NSTimeInterval minIntervalSec,
                                        NSError * _Nullable * _Nullable error) {
      (void)kind;
      (void)requiresNetwork;
      (void)requiresCharging;
      (void)minIntervalSec;
      (void)error;
      [submittedIds addObject:taskId];
      return YES;
    };
    scheduler.cancelIdentifierHook = ^(NSString *taskId) {
      [cancelledIds addObject:taskId];
    };

    // 1. Consent gate blocks requiresPrivacyConsent=YES when consentGranted=NO
    NSError *err = nil;
    BOOL ok = [scheduler scheduleTaskWithIdentifier:@"com.playletstore.analytics.flush"
                                               kind:FBGTaskRequestKindAppRefresh
                                    requiresNetwork:YES
                                   requiresCharging:NO
                                     minIntervalSec:300
                             requiresPrivacyConsent:YES
                                         userScoped:YES
                                              error:&err];
    assert(!ok);
    assert(err != nil);
    assert(err.code == FBGTaskSchedulerErrorConsentRequired);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_CONSENT_REQUIRED"]);
    assert(submittedIds.count == 0);

    // 2. Global non-consent task schedules cleanly
    err = nil;
    ok = [scheduler scheduleTaskWithIdentifier:@"com.playletstore.config.prefetch"
                                          kind:FBGTaskRequestKindAppRefresh
                               requiresNetwork:YES
                              requiresCharging:NO
                                minIntervalSec:600
                        requiresPrivacyConsent:NO
                                    userScoped:NO
                                         error:&err];
    assert(ok);
    assert(err == nil);

    // 3. Grant consent -> user-scoped processing task schedules
    scheduler.consentGranted = YES;
    err = nil;
    ok = [scheduler scheduleTaskWithIdentifier:@"com.playletstore.payment.recovery"
                                          kind:FBGTaskRequestKindProcessing
                               requiresNetwork:YES
                              requiresCharging:YES
                                minIntervalSec:0
                        requiresPrivacyConsent:YES
                                    userScoped:YES
                                         error:&err];
    assert(ok);
    assert(err == nil);

    // 4. Single-flight rejects duplicate scheduling of active identifier
    err = nil;
    BOOL dup = [scheduler scheduleTaskWithIdentifier:@"com.playletstore.payment.recovery"
                                                kind:FBGTaskRequestKindProcessing
                                     requiresNetwork:YES
                                    requiresCharging:YES
                                      minIntervalSec:0
                              requiresPrivacyConsent:YES
                                          userScoped:YES
                                               error:&err];
    assert(!dup);
    assert(err != nil);
    assert(err.code == FBGTaskSchedulerErrorAlreadyRunning);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_BG_TASK_ALREADY_RUNNING"]);

    // 5. Session epoch switch cancels user-scoped tasks while preserving global tasks
    NSUInteger cancelledCount = [scheduler cancelUserScopedOnSessionChangeEpoch:2];
    assert(cancelledCount == 1);
    assert(scheduler.sessionEpoch == 2);
    assert([cancelledIds containsObject:@"com.playletstore.payment.recovery"]);
    assert(![cancelledIds containsObject:@"com.playletstore.config.prefetch"]);
    assert([scheduler.scheduledTaskIds containsObject:@"com.playletstore.config.prefetch"]);
    assert(![scheduler.scheduledTaskIds containsObject:@"com.playletstore.payment.recovery"]);

    std::cout << "FBGTaskScheduler runtime harness PASSED" << std::endl;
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
        '-I',
        iosDir,
        schedulerMm,
        harnessMm,
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const out = execFileSync(binaryPath, [], { encoding: 'utf8' });
    assert.match(out, /FBGTaskScheduler runtime harness PASSED/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
