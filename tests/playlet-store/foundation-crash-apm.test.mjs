import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BreadcrumbRingBuffer,
  CrashAndAnrReporter,
  FrameJankMonitor,
  createTraceparent,
  parseTraceparent,
} from '@foundation/observability';

const ROOT = path.resolve(import.meta.dirname, '../..');

test('W3C traceparent: createTraceparent & parseTraceparent comply with W3C Trace Context format', () => {
  const w3cRegex = /^00-[0-9a-f]{32}-[0-9a-f]{16}-(01|00)$/;

  const sampled = createTraceparent(true);
  assert.match(sampled, w3cRegex);
  assert.ok(sampled.endsWith('-01'));
  const parsedSampled = parseTraceparent(sampled);
  assert.ok(parsedSampled);
  assert.equal(parsedSampled.version, '00');
  assert.equal(parsedSampled.traceId.length, 32);
  assert.equal(parsedSampled.spanId.length, 16);
  assert.equal(parsedSampled.flags, '01');
  assert.equal(parsedSampled.sampled, true);
  assert.equal(parsedSampled.raw, sampled);

  const unsampled = createTraceparent(false);
  assert.match(unsampled, w3cRegex);
  assert.ok(unsampled.endsWith('-00'));
  const parsedUnsampled = parseTraceparent(unsampled);
  assert.ok(parsedUnsampled);
  assert.equal(parsedUnsampled.flags, '00');
  assert.equal(parsedUnsampled.sampled, false);

  // Uniqueness check
  assert.notEqual(sampled, unsampled);

  // Invalid headers must be rejected
  assert.equal(parseTraceparent(''), null);
  assert.equal(parseTraceparent('invalid-header'), null);
  assert.equal(
    parseTraceparent('ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'),
    null,
    'version ff is invalid per W3C spec',
  );
  assert.equal(
    parseTraceparent('00-00000000000000000000000000000000-00f067aa0ba902b7-01'),
    null,
    'all-zero traceId is invalid',
  );
  assert.equal(
    parseTraceparent('00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01'),
    null,
    'all-zero spanId is invalid',
  );
  assert.equal(
    parseTraceparent('00-4BF92F3577B34DA6A3CE929D0E0E4736-00f067aa0ba902b7-01'),
    null,
    'uppercase hex is invalid per W3C spec',
  );
});

test('BreadcrumbRingBuffer: enforces max 50 ring eviction, redacts secrets, and isolates user switches', () => {
  const ring = new BreadcrumbRingBuffer(50, 1);
  assert.equal(ring.capacity, 50);
  assert.equal(ring.sessionEpoch, 1);

  for (let i = 1; i <= 65; i++) {
    ring.add({
      category: 'navigation',
      message: `Visited episode ${i} with Bearer secret_jwt_${i}`,
      data: {
        episode: i,
        accessToken: `at_alice_secret_${i}`,
        refreshToken: `rt_alice_secret_${i}`,
        password: `pw_${i}`,
        nested: {
          authorization: `Bearer nested_tok_${i}`,
          playletId: 'pl-1001',
        },
      },
    });
  }

  assert.equal(ring.size, 50);
  const snap = ring.snapshot();
  assert.equal(snap.length, 50);
  // Oldest 15 evicted -> first remaining is #16, last is #65
  assert.equal(snap[0].data.episode, 16);
  assert.equal(snap[49].data.episode, 65);
  assert.equal(snap[0].sessionEpoch, 1);

  const serialized = JSON.stringify(snap);
  assert.ok(!serialized.includes('secret_jwt_'), 'Bearer token must not appear in message');
  assert.ok(!serialized.includes('at_alice_secret_'), 'accessToken must be redacted');
  assert.ok(!serialized.includes('rt_alice_secret_'), 'refreshToken must be redacted');
  assert.ok(!serialized.includes('pw_'), 'password must be redacted');
  assert.ok(!serialized.includes('nested_tok_'), 'nested authorization must be redacted');
  assert.equal(snap[0].data.accessToken, '[REDACTED]');
  assert.equal(snap[0].data.nested.playletId, 'pl-1001');

  // Switch user -> wipes all previous user breadcrumbs and advances sessionEpoch
  ring.clearForUserSwitch(2);
  assert.equal(ring.size, 0);
  assert.equal(ring.sessionEpoch, 2);
  assert.deepEqual(ring.snapshot(), []);

  ring.add({
    category: 'auth',
    message: 'Bob logged in',
    data: { playletId: 'pl-2002' },
  });
  assert.equal(ring.size, 1);
  assert.equal(ring.snapshot()[0].sessionEpoch, 2);
  assert.equal(ring.snapshot()[0].message, 'Bob logged in');
});

test('CrashAndAnrReporter: builds scrubbed envelopes & OTLP /v1/logs payloads with zero plaintext secrets', () => {
  const ring = new BreadcrumbRingBuffer(50, 3);
  ring.add({
    category: 'http',
    message: 'POST /v1/pay with at_alice_live_token',
    data: {
      endpoint: '/v1/pay',
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.supersecret',
      password: 'MyPlaintextPassword123!',
    },
  });

  const reporter = new CrashAndAnrReporter({
    serviceName: 'playlet-store-mobile',
    breadcrumbs: ring,
  });

  const traceparent = createTraceparent(true);
  const parsedTrace = parseTraceparent(traceparent);
  assert.ok(parsedTrace);

  const kinds = [
    { kind: 'js_exception', platform: 'ios', signal: 'TypeError', expectedSeverity: 'FATAL' },
    { kind: 'native_crash', platform: 'android', signal: 'SIGSEGV', expectedSeverity: 'FATAL' },
    { kind: 'anr', platform: 'android', signal: 'ANR_WATCHDOG', expectedSeverity: 'ERROR' },
    { kind: 'harmony_freeze', platform: 'harmony', signal: 'APP_FREEZE', expectedSeverity: 'ERROR' },
  ];

  for (const item of kinds) {
    const { envelope, payload } = reporter.buildOtlpCrashPayload(
      {
        kind: item.kind,
        platform: item.platform,
        sessionEpoch: 3,
        traceparent,
        signal: item.signal,
        message: `Failure with Bearer raw_bearer_secret and password=hunter2`,
        stack: `at fetch (api.ts:42) token=rt_refresh_secret_99`,
        metadata: {
          accessToken: 'at_meta_secret_77',
          api_key: 'sk-live-secret-key',
          route: '/playlet/pl-1001',
        },
        timestampMs: 1764200000000,
      },
      {
        'service.version': '2.1.0',
        secret_header: 'do-not-leak-resource-secret',
      },
    );

    assert.equal(envelope.kind, item.kind);
    assert.equal(envelope.platform, item.platform);
    assert.equal(envelope.sessionEpoch, 3);
    assert.equal(envelope.traceparent, traceparent);
    assert.equal(envelope.signal, item.signal);
    assert.equal(envelope.breadcrumbs.length, 1);
    assert.equal(envelope.scrubbedMetadata.route, '/playlet/pl-1001');
    assert.equal(envelope.scrubbedMetadata.accessToken, '[REDACTED]');
    assert.equal(envelope.scrubbedMetadata.api_key, '[REDACTED]');

    // Verify OTLP /v1/logs structure
    assert.equal(payload.resourceLogs.length, 1);
    const scopeLogs = payload.resourceLogs[0].scopeLogs;
    assert.equal(scopeLogs.length, 1);
    const logRecord = scopeLogs[0].logRecords[0];
    assert.equal(logRecord.traceId, parsedTrace.traceId);
    assert.equal(logRecord.spanId, parsedTrace.spanId);
    assert.equal(logRecord.flags, 1);
    assert.equal(logRecord.severityText, item.expectedSeverity);
    assert.equal(logRecord.timeUnixNano, '1764200000000000000');

    // Zero plaintext secrets anywhere in the serialized OTLP payload
    const json = JSON.stringify(payload);
    for (const forbidden of [
      'at_alice_live_token',
      'eyJhbGciOiJIUzI1NiJ9.supersecret',
      'MyPlaintextPassword123!',
      'raw_bearer_secret',
      'hunter2',
      'rt_refresh_secret_99',
      'at_meta_secret_77',
      'sk-live-secret-key',
      'do-not-leak-resource-secret',
    ]) {
      assert.ok(!json.includes(forbidden), `OTLP payload leaked secret: ${forbidden}`);
    }
  }
});

test('FrameJankMonitor: classifies normal/jank/frozen frames, computes FPS/jankRate/maxStall, and resets cleanly', () => {
  const monitor = new FrameJankMonitor();

  // 8 normal frames (< 16.7ms), 1 jank frame (> 33.4ms), 1 frozen frame (> 700ms)
  for (let i = 0; i < 8; i++) {
    assert.equal(monitor.recordFrameDurationMs(16.0), 'normal');
  }
  assert.equal(monitor.recordFrameDurationMs(50.0), 'jank');
  assert.equal(monitor.recordFrameDurationMs(822.0), 'frozen');

  const summary = monitor.getSummary();
  assert.equal(summary.totalFrames, 10);
  assert.equal(summary.normalFrames, 8);
  assert.equal(summary.jankFrames, 1);
  assert.equal(summary.frozenFrames, 1);
  // Total duration = 8*16 + 50 + 822 = 1000ms -> avg = 100ms -> estimatedFps = 10
  assert.equal(summary.averageFrameMs, 100);
  assert.equal(summary.estimatedFps, 10);
  // 2 stalled (1 jank + 1 frozen) out of 10 = 20%
  assert.equal(summary.jankRatePercent, 20);
  assert.equal(summary.maxStallMs, 822);

  monitor.reset();
  const empty = monitor.getSummary();
  assert.equal(empty.totalFrames, 0);
  assert.equal(empty.normalFrames, 0);
  assert.equal(empty.jankFrames, 0);
  assert.equal(empty.frozenFrames, 0);
  assert.equal(empty.estimatedFps, 0);
  assert.equal(empty.jankRatePercent, 0);
  assert.equal(empty.maxStallMs, 0);
});

test('Android Kotlin & HarmonyOS ArkTS native crash/ANR hooks satisfy platform contracts', () => {
  const ktPath = path.join(
    ROOT,
    'packages/foundation-native-observability/android/src/main/java/org/foundation/observability/FoundationCrashAnrHook.kt',
  );
  const kt = fs.readFileSync(ktPath, 'utf8');
  assert.match(kt, /class FoundationCrashAnrHook/);
  assert.match(kt, /val anrThresholdMs:\s*Long\s*=\s*5000L/);
  assert.match(kt, /Thread\.getDefaultUncaughtExceptionHandler\(\)/);
  assert.match(kt, /Thread\.setDefaultUncaughtExceptionHandler/);
  assert.match(kt, /prior\?\.uncaughtException\(thread, throwable\)/);
  assert.match(kt, /fun clearForUserSwitch\(epoch:\s*Long\)/);
  assert.match(kt, /breadcrumbs\.clear\(\)/);
  assert.match(kt, /ANR_WATCHDOG/);

  const etsPath = path.join(
    ROOT,
    'packages/foundation-native-observability/harmony/src/main/ets/FoundationCrashAnrHook.ets',
  );
  const ets = fs.readFileSync(etsPath, 'utf8');
  assert.match(ets, /@ohos\.app\.ability\.errorManager/);
  assert.match(ets, /@kit\.PerformanceAnalysisKit/);
  assert.match(ets, /export class FoundationCrashAnrHook/);
  assert.match(ets, /errorManager\.on\("error"/);
  assert.match(ets, /hiAppEvent\.event\.APP_CRASH/);
  assert.match(ets, /hiAppEvent\.event\.APP_FREEZE/);
  assert.match(ets, /clearForUserSwitch\(epoch:\s*number\)/);
  assert.match(ets, /this\.breadcrumbs\s*=\s*\[\]/);
});

test('iOS FoundationCrashAnrHook compiles cleanly with -Wall -Wextra -Werror on dual SDKs and passes runtime harness', () => {
  const simSdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], {
    encoding: 'utf8',
  }).trim();
  const macSdk = execFileSync('xcrun', ['--sdk', 'macosx', '--show-sdk-path'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(ROOT, 'packages/foundation-native-observability/ios');
  const hookMm = path.join(iosDir, 'FoundationCrashAnrHook.mm');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-crash-anr-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationCrashAnrHook.sim.o');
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
        hookMm,
        '-o',
        simObj,
      ],
      { stdio: 'pipe' },
    );
    assert.ok(fs.existsSync(simObj));

    // 2. macOS SDK compile + execute runtime verification harness
    const harnessMm = path.join(tmpDir, 'harness.mm');
    const binaryPath = path.join(tmpDir, 'crash_anr_hook_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationCrashAnrHook.h"
#include <cassert>
#include <csignal>
#include <iostream>

int main() {
  @autoreleasepool {
    __block NSMutableArray<NSDictionary<NSString *, id> *> *captured = [NSMutableArray array];
    FoundationCrashAnrHook *hook = [[FoundationCrashAnrHook alloc]
        initWithStallThresholdMs:5000.0
                  maxBreadcrumbs:50
                   reportHandler:^(NSDictionary<NSString *, id> *report) {
                     [captured addObject:report];
                   }];

    assert(hook.stallThresholdMs == 5000.0);
    assert(hook.maxBreadcrumbs == 50);
    assert(hook.sessionEpoch == 0);

    hook.activeTraceparent = @"00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
    [hook installCrashHandlers];

    // Add 60 breadcrumbs (verifies ring eviction to 50 + secret redaction)
    for (int i = 1; i <= 60; i++) {
      [hook addBreadcrumbWithCategory:@"nav"
                              message:[NSString stringWithFormat:@"ep %d Bearer tok_%d", i, i]
                                 data:@{
                                   @"episode" : @(i),
                                   @"accessToken" : @"at_alice_secret",
                                   @"password" : @"pw_secret",
                                 }];
    }
    NSArray<NSDictionary<NSString *, id> *> *crumbs = [hook breadcrumbsSnapshot];
    assert(crumbs.count == 50);
    assert([crumbs.firstObject[@"data"][@"episode"] integerValue] == 11);
    assert([crumbs.lastObject[@"data"][@"episode"] integerValue] == 60);
    assert([crumbs.firstObject[@"data"][@"accessToken"] isEqualToString:@"[REDACTED]"]);
    assert([crumbs.firstObject[@"data"][@"password"] isEqualToString:@"[REDACTED]"]);
    assert(![crumbs.firstObject[@"message"] containsString:@"tok_11"]);

    // Watchdog stall threshold check
    assert(![hook evaluateMainThreadStallMs:4999.0]);
    assert(captured.count == 0);
    assert([hook evaluateMainThreadStallMs:5200.0]);
    assert(captured.count == 1);
    assert([captured.lastObject[@"kind"] isEqualToString:@"anr"]);
    assert([captured.lastObject[@"signal"] isEqualToString:@"MAIN_THREAD_WATCHDOG"]);
    // Duplicate stall while still blocked does not spam
    assert(![hook evaluateMainThreadStallMs:6000.0]);
    assert(captured.count == 1);

    // POSIX signal metadata recording
    NSDictionary<NSString *, id> *sigReport = [hook recordSignalMetadata:SIGSEGV];
    assert([sigReport[@"kind"] isEqualToString:@"native_crash"]);
    assert([sigReport[@"signal"] isEqualToString:@"SIGSEGV"]);
    assert([FoundationCrashAnrHook lastRecordedSignalNumber] == SIGSEGV);

    // NSException recording with inline secret scrubbing
    NSException *ex = [NSException exceptionWithName:@"NSRangeException"
                                              reason:@"Index out of bounds at_alice_leak"
                                            userInfo:nil];
    NSDictionary<NSString *, id> *exReport = [hook recordUncaughtException:ex];
    assert([exReport[@"signal"] isEqualToString:@"NSRangeException"]);
    assert(![exReport[@"message"] containsString:@"at_alice_leak"]);

    // Account switch isolation: wipes breadcrumbs, traceparent, signal metadata, updates epoch
    [hook clearForUserSwitchEpoch:2];
    assert(hook.sessionEpoch == 2);
    assert([hook breadcrumbsSnapshot].count == 0);
    assert([hook.activeTraceparent isEqualToString:@""]);
    assert([FoundationCrashAnrHook lastRecordedSignalNumber] == 0);

    [hook uninstall];
  }
  std::cout << "IOS_CRASH_ANR_HOOK_OK" << std::endl;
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
        hookMm,
        harnessMm,
        '-framework',
        'Foundation',
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const output = execFileSync(binaryPath, { encoding: 'utf8' }).trim();
    assert.equal(output, 'IOS_CRASH_ANR_HOOK_OK');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
