import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  RealtimeClient,
  RealtimeError,
  computeBackoffMs,
  validateRealtimeUrl,
} from '../../packages/foundation-realtime/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const REALTIME_PKG_DIR = path.join(REPO_ROOT, 'packages', 'foundation-realtime');

function createMockDriver() {
  let openHandler = null;
  let messageHandler = null;
  let closeHandler = null;
  let errorHandler = null;

  const state = {
    connectCalls: [],
    sent: [],
    closeCalls: [],
    closed: false,
  };

  const driver = {
    connect(url, headers) {
      state.connectCalls.push({ url, headers: { ...headers } });
    },
    send(raw) {
      state.sent.push(raw);
    },
    close(code = 1000, reason = '') {
      state.closed = true;
      state.closeCalls.push({ code, reason });
    },
    onOpen(handler) {
      openHandler = handler;
    },
    onMessage(handler) {
      messageHandler = handler;
    },
    onClose(handler) {
      closeHandler = handler;
    },
    onError(handler) {
      errorHandler = handler;
    },
  };

  return {
    driver,
    state,
    emitOpen() {
      openHandler?.();
    },
    emitMessage(raw) {
      messageHandler?.(typeof raw === 'string' ? raw : JSON.stringify(raw));
    },
    emitClose(code = 1006, reason = 'abnormal') {
      closeHandler?.(code, reason);
    },
    emitError(err) {
      errorHandler?.(err);
    },
  };
}

function createFakeTimers() {
  let now = 1_700_000_000_000;
  let nextId = 1;
  const tasks = new Map();

  return {
    nowFn: () => now,
    setTimeoutFn(fn, ms) {
      const id = nextId++;
      tasks.set(id, { id, fn, runAt: now + ms });
      return id;
    },
    clearTimeoutFn(id) {
      tasks.delete(id);
    },
    advanceBy(ms) {
      const target = now + ms;
      while (true) {
        let earliest = null;
        for (const task of tasks.values()) {
          if (task.runAt <= target && (earliest === null || task.runAt < earliest.runAt)) {
            earliest = task;
          }
        }
        if (earliest === null) {
          break;
        }
        tasks.delete(earliest.id);
        now = earliest.runAt;
        earliest.fn();
      }
      now = target;
    },
    pendingCount() {
      return tasks.size;
    },
  };
}

test('URL validation rejects insecure remote ws:// with E_REALTIME_INSECURE_URL and allows wss:// & configured loopback', () => {
  // Secure schemes allowed by default
  assert.equal(validateRealtimeUrl('wss://rt.playletstore.com/ws').protocol, 'wss:');
  assert.equal(validateRealtimeUrl('https://rt.playletstore.com/sse').protocol, 'https:');

  // Insecure remote ws:// and http:// rejected
  for (const bad of [
    'ws://rt.playletstore.com/ws',
    'http://rt.playletstore.com/sse',
    'ws://127.0.0.1:8080/ws',
    'ws://localhost:8080/ws',
    'ftp://rt.playletstore.com/ws',
  ]) {
    assert.throws(
      () => validateRealtimeUrl(bad, false),
      (err) => err instanceof RealtimeError && err.code === 'E_REALTIME_INSECURE_URL',
      `Expected E_REALTIME_INSECURE_URL for ${bad}`,
    );
  }

  // Loopback ws:// allowed only when allowLoopback: true
  assert.equal(validateRealtimeUrl('ws://127.0.0.1:8080/ws', true).hostname, '127.0.0.1');
  assert.equal(validateRealtimeUrl('ws://localhost:8080/ws', true).hostname, 'localhost');

  // Remote ws:// is STILL rejected even when allowLoopback: true
  assert.throws(
    () => validateRealtimeUrl('ws://remote.playletstore.com/ws', true),
    (err) => err instanceof RealtimeError && err.code === 'E_REALTIME_INSECURE_URL',
  );

  // RealtimeClient constructor rejects insecure remote ws://
  assert.throws(
    () =>
      new RealtimeClient({
        url: 'ws://remote.playletstore.com/ws',
        driverFactory: () => createMockDriver().driver,
      }),
    (err) => err instanceof RealtimeError && err.code === 'E_REALTIME_INSECURE_URL',
  );

  // RealtimeClient with allowLoopback: true accepts ws://127.0.0.1
  const mock = createMockDriver();
  const loopbackClient = new RealtimeClient({
    url: 'ws://127.0.0.1:9001/ws',
    allowLoopback: true,
    driverFactory: () => mock.driver,
  });
  loopbackClient.connect();
  assert.equal(mock.state.connectCalls.length, 1);
  assert.equal(mock.state.connectCalls[0].url, 'ws://127.0.0.1:9001/ws');
  loopbackClient.close();
});

test('computeBackoffMs grows exponentially, caps at maxMs, and bounds jitter deterministically', () => {
  const policy = { baseMs: 100, maxMs: 1000, maxAttempts: 8, jitterRatio: 0.25 };

  // randomFn = 0.5 -> zero jitter offset
  assert.equal(computeBackoffMs(0, policy, () => 0.5), 100);
  assert.equal(computeBackoffMs(1, policy, () => 0.5), 200);
  assert.equal(computeBackoffMs(2, policy, () => 0.5), 400);
  assert.equal(computeBackoffMs(3, policy, () => 0.5), 800);
  assert.equal(computeBackoffMs(4, policy, () => 0.5), 1000);
  assert.equal(computeBackoffMs(10, policy, () => 0.5), 1000);

  // Lower & upper jitter bounds
  assert.equal(computeBackoffMs(2, policy, () => 0), 300); // 400 * (1 - 0.25)
  assert.equal(computeBackoffMs(2, policy, () => 1), 500); // 400 * (1 + 0.25)
  // Upper jitter never exceeds maxMs
  assert.equal(computeBackoffMs(5, policy, () => 1), 1000);
});

test('message deduplication fires listeners once per messageId and drops cross-account targetUserId messages', () => {
  const mock = createMockDriver();
  const dropped = [];
  const received = [];

  const client = new RealtimeClient({
    url: 'wss://rt.playletstore.com/ws',
    userId: 'alice',
    sessionEpoch: 1,
    dedupeCacheSize: 3,
    heartbeatIntervalMs: 0,
    driverFactory: () => mock.driver,
    onDroppedMessage: (reason, detail) => dropped.push({ reason, detail }),
  });

  const unsub = client.subscribe('episode.updates', (msg) => {
    received.push(msg);
  });

  client.connect();
  mock.emitOpen();

  // Duplicate messageId delivered twice -> listener fires once
  const msg1 = {
    messageId: 'm-1',
    channel: 'episode.updates',
    payload: { episodeId: 'ep-10' },
    sentAt: '2026-11-28T00:00:00.000Z',
    targetUserId: 'alice',
  };
  mock.emitMessage(msg1);
  mock.emitMessage(msg1);

  assert.equal(received.length, 1);
  assert.equal(received[0].messageId, 'm-1');
  assert.equal(dropped.length, 1);
  assert.equal(dropped[0].reason, 'duplicate');

  // Cross-account message targeting bob -> dropped silently
  mock.emitMessage({
    messageId: 'm-bob-secret',
    channel: 'episode.updates',
    payload: { vipCoupon: 'BOB-ONLY' },
    sentAt: '2026-11-28T00:00:01.000Z',
    targetUserId: 'bob',
  });
  assert.equal(received.length, 1);
  assert.equal(dropped.length, 2);
  assert.equal(dropped[1].reason, 'cross_account');

  // Bounded LRU eviction (dedupeCacheSize = 3): m-2, m-3, m-4 evict m-1
  mock.emitMessage({
    messageId: 'm-2',
    channel: 'episode.updates',
    payload: { n: 2 },
    sentAt: '2026-11-28T00:00:02.000Z',
  });
  mock.emitMessage({
    messageId: 'm-3',
    channel: 'episode.updates',
    payload: { n: 3 },
    sentAt: '2026-11-28T00:00:03.000Z',
  });
  mock.emitMessage({
    messageId: 'm-4',
    channel: 'episode.updates',
    payload: { n: 4 },
    sentAt: '2026-11-28T00:00:04.000Z',
  });
  assert.equal(client.dedupeCacheSize, 3);

  // m-1 was evicted so re-delivery is accepted; m-4 is still cached so duplicate is dropped
  mock.emitMessage(msg1);
  mock.emitMessage({
    messageId: 'm-4',
    channel: 'episode.updates',
    payload: { n: 4 },
    sentAt: '2026-11-28T00:00:04.000Z',
  });
  assert.equal(received.length, 5);
  assert.equal(dropped.filter((d) => d.reason === 'duplicate').length, 2);

  unsub();
  client.close();
});

test('outbound queue buffers while disconnected and flushes in FIFO order on reconnect', () => {
  const drivers = [];
  const timers = createFakeTimers();

  const client = new RealtimeClient({
    url: 'wss://rt.playletstore.com/ws',
    userId: 'alice',
    maxOutboundQueueSize: 3,
    heartbeatIntervalMs: 0,
    backoff: { baseMs: 100, maxMs: 500, maxAttempts: 5, jitterRatio: 0 },
    nowFn: timers.nowFn,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    driverFactory: () => {
      const m = createMockDriver();
      drivers.push(m);
      return m.driver;
    },
  });

  // Publish while disconnected -> buffered (bounded to 3, so oldest 'drop-me' evicted)
  client.publish('chat', { seq: 0 }, { messageId: 'drop-me' });
  client.publish('chat', { seq: 1 }, { messageId: 'q-1' });
  client.publish('chat', { seq: 2 }, { messageId: 'q-2' });
  client.publish('chat', { seq: 3 }, { messageId: 'q-3' });
  assert.equal(client.pendingOutboundCount, 3);

  client.connect();
  assert.equal(drivers.length, 1);
  assert.equal(drivers[0].state.sent.length, 0);

  // Socket opens -> flushes q-1, q-2, q-3
  drivers[0].emitOpen();
  assert.equal(client.pendingOutboundCount, 0);
  assert.deepEqual(
    drivers[0].state.sent.map((raw) => JSON.parse(raw).messageId),
    ['q-1', 'q-2', 'q-3'],
  );

  // Socket drops -> publish while reconnecting buffers and flushes on next open
  drivers[0].emitClose(1006, 'network_lost');
  assert.equal(client.state, 'reconnecting');
  client.publish('chat', { seq: 4 }, { messageId: 'q-4' });
  assert.equal(client.pendingOutboundCount, 1);

  timers.advanceBy(100);
  assert.equal(drivers.length, 2);
  drivers[1].emitOpen();
  assert.equal(client.pendingOutboundCount, 0);
  assert.deepEqual(
    drivers[1].state.sent.map((raw) => JSON.parse(raw).messageId),
    ['q-4'],
  );

  client.close();
});

test('onSessionChanged atomically closes old socket, wipes outbound queue, subscriptions & dedupe cache (zero alice -> bob leakage)', () => {
  const drivers = [];
  const timers = createFakeTimers();
  const aliceReceived = [];
  const bobReceived = [];

  const client = new RealtimeClient({
    url: 'wss://rt.playletstore.com/ws',
    userId: 'alice',
    sessionEpoch: 1,
    authToken: 'tok-alice',
    heartbeatIntervalMs: 0,
    nowFn: timers.nowFn,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    driverFactory: () => {
      const m = createMockDriver();
      drivers.push(m);
      return m.driver;
    },
  });

  client.subscribe('wallet.balance', (msg) => aliceReceived.push(msg));
  client.connect();
  assert.equal(drivers[0].state.connectCalls[0].headers['Authorization'], 'Bearer tok-alice');
  assert.equal(drivers[0].state.connectCalls[0].headers['X-Session-Epoch'], '1');

  drivers[0].emitOpen();
  drivers[0].emitMessage({
    messageId: 'shared-msg-id',
    channel: 'wallet.balance',
    payload: { coins: 500 },
    sentAt: '2026-11-28T00:00:00.000Z',
    targetUserId: 'alice',
  });
  assert.equal(aliceReceived.length, 1);
  assert.equal(client.dedupeCacheSize, 1);

  // Disconnect alice temporarily and queue an outbound message that must NOT leak to bob
  drivers[0].emitClose(1006, 'drop');
  client.publish('wallet.balance', { action: 'alice-purchase' }, { messageId: 'alice-queued-1' });
  assert.equal(client.pendingOutboundCount, 1);

  // Re-open alice's socket before session switch so we verify close() is called on active socket
  timers.advanceBy(1000);
  assert.equal(drivers.length, 2);
  const aliceActiveSocket = drivers[1];

  // Atomic session switch: alice -> bob (epoch 2)
  client.onSessionChanged('bob', 2, 'tok-bob');

  assert.equal(aliceActiveSocket.state.closed, true);
  assert.equal(aliceActiveSocket.state.closeCalls[0].code, 4001);
  assert.equal(aliceActiveSocket.state.closeCalls[0].reason, 'session_changed');
  assert.equal(client.currentUserId, 'bob');
  assert.equal(client.sessionEpoch, 2);
  assert.equal(client.pendingOutboundCount, 0);
  assert.equal(client.subscriptionCount, 0);
  assert.equal(client.dedupeCacheSize, 0);
  assert.equal(client.state, 'disconnected');

  // Late message on alice's old socket is completely ignored
  aliceActiveSocket.emitMessage({
    messageId: 'late-alice-msg',
    channel: 'wallet.balance',
    payload: { coins: 999 },
    sentAt: '2026-11-28T00:00:05.000Z',
    targetUserId: 'alice',
  });
  assert.equal(aliceReceived.length, 1);

  // Bob subscribes and connects: uses tok-bob & epoch 2, zero alice outbound frames flushed
  client.subscribe('wallet.balance', (msg) => bobReceived.push(msg));
  client.connect();
  assert.equal(drivers.length, 3);
  const bobSocket = drivers[2];
  assert.equal(bobSocket.state.connectCalls[0].headers['Authorization'], 'Bearer tok-bob');
  assert.equal(bobSocket.state.connectCalls[0].headers['X-Session-Epoch'], '2');

  bobSocket.emitOpen();
  assert.equal(bobSocket.state.sent.length, 0);

  // Because dedupe cache was cleared, bob can receive 'shared-msg-id' targeting bob
  bobSocket.emitMessage({
    messageId: 'shared-msg-id',
    channel: 'wallet.balance',
    payload: { coins: 42 },
    sentAt: '2026-11-28T00:00:06.000Z',
    targetUserId: 'bob',
  });
  assert.equal(bobReceived.length, 1);
  assert.equal(bobReceived[0].payload.coins, 42);
  // Alice's old listener was cleared and never called for bob's message
  assert.equal(aliceReceived.length, 1);

  client.close();
});

test('heartbeat watchdog cancels on pong and triggers clean reconnect on missed pong timeout', () => {
  const drivers = [];
  const timers = createFakeTimers();
  const errors = [];

  const client = new RealtimeClient({
    url: 'wss://rt.playletstore.com/ws',
    userId: 'alice',
    heartbeatIntervalMs: 0, // driven explicitly via sendHeartbeat()
    heartbeatTimeoutMs: 500,
    backoff: { baseMs: 200, maxMs: 1000, maxAttempts: 5, jitterRatio: 0 },
    nowFn: timers.nowFn,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    onError: (err) => errors.push(err),
    driverFactory: () => {
      const m = createMockDriver();
      drivers.push(m);
      return m.driver;
    },
  });

  client.connect();
  drivers[0].emitOpen();

  // 1. Healthy ping -> pong frame cancels watchdog
  assert.equal(client.sendHeartbeat(), true);
  assert.equal(client.isAwaitingPong, true);
  assert.equal(JSON.parse(drivers[0].state.sent[0]).type, 'ping');

  drivers[0].emitMessage({ type: 'pong' });
  assert.equal(client.isAwaitingPong, false);

  timers.advanceBy(1000);
  assert.equal(client.state, 'connected');
  assert.equal(drivers.length, 1);

  // 2. Missed pong -> watchdog fires at 500ms, closes socket (4000), reconnects after 200ms backoff
  assert.equal(client.sendHeartbeat(), true);
  assert.equal(client.isAwaitingPong, true);

  timers.advanceBy(500);
  assert.equal(drivers[0].state.closed, true);
  assert.equal(drivers[0].state.closeCalls[0].code, 4000);
  assert.equal(drivers[0].state.closeCalls[0].reason, 'heartbeat_timeout');
  assert.equal(client.state, 'reconnecting');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'E_REALTIME_HEARTBEAT_TIMEOUT');

  timers.advanceBy(200);
  assert.equal(drivers.length, 2);
  drivers[1].emitOpen();
  assert.equal(client.state, 'connected');

  client.close();
});

test('Android Kotlin FoundationRealtimeSocket.kt satisfies OkHttp WebSocket, WSS, and session-change contract', () => {
  const ktPath = path.join(
    REALTIME_PKG_DIR,
    'android/src/main/java/org/foundation/realtime/FoundationRealtimeSocket.kt',
  );
  const kt = fs.readFileSync(ktPath, 'utf8');

  assert.match(kt, /package org\.foundation\.realtime/);
  assert.match(kt, /import okhttp3\.OkHttpClient/);
  assert.match(kt, /import okhttp3\.WebSocket/);
  assert.match(kt, /import okhttp3\.WebSocketListener/);
  assert.match(kt, /class FoundationRealtimeSocket/);
  assert.match(kt, /E_REALTIME_INSECURE_URL/);
  assert.match(kt, /fun validateUrl\(/);
  assert.match(kt, /fun connect\(/);
  assert.match(kt, /fun closeOnSessionChange\(epoch: Long\)/);
  assert.match(kt, /X-Session-Epoch/);
});

test('HarmonyOS ArkTS FoundationRealtimeSocket.ets satisfies @kit.NetworkKit webSocket, WSS, and session-change contract', () => {
  const etsPath = path.join(
    REALTIME_PKG_DIR,
    'harmony/src/main/ets/FoundationRealtimeSocket.ets',
  );
  const ets = fs.readFileSync(etsPath, 'utf8');

  assert.match(ets, /import\s+\{\s*webSocket\s*\}\s+from\s+'@kit\.NetworkKit'/);
  assert.match(ets, /class FoundationRealtimeSocket/);
  assert.match(ets, /E_REALTIME_INSECURE_URL/);
  assert.match(ets, /validateUrl\(/);
  assert.match(ets, /webSocket\.createWebSocket\(\)/);
  assert.match(ets, /closeOnSessionChange\(epoch: number\)/);
  assert.match(ets, /X-Session-Epoch/);
});

test('iOS FoundationRealtimeSocket.mm compiles cleanly with clang++ -Wall -Wextra -Werror (iOS Simulator + macOS) and passes runtime harness', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(REALTIME_PKG_DIR, 'ios');
  const socketMm = path.join(iosDir, 'FoundationRealtimeSocket.mm');
  const socketSrc = fs.readFileSync(socketMm, 'utf8');
  assert.match(socketSrc, /NSURLSessionWebSocketTask/);
  assert.match(socketSrc, /E_REALTIME_INSECURE_URL/);
  assert.match(socketSrc, /closeOnSessionChangeEpoch:/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-realtime-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationRealtimeSocket.sim.o');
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
        socketMm,
        '-o',
        simObj,
      ],
      { stdio: 'pipe' },
    );
    assert.ok(fs.existsSync(simObj));

    // 2. macOS SDK compile + execute runtime verification harness
    const harnessMm = path.join(tmpDir, 'harness.mm');
    const binaryPath = path.join(tmpDir, 'realtime_socket_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationRealtimeSocket.h"
#include <cassert>
#include <iostream>

int main() {
  @autoreleasepool {
    // 1. Rejects insecure remote ws:// with E_REALTIME_INSECURE_URL
    NSError *err = nil;
    NSURL *bad = [FRTRealtimeSocket validateRealtimeUrl:@"ws://remote.playletstore.com/ws"
                                          allowLoopback:NO
                                                  error:&err];
    assert(bad == nil);
    assert(err != nil);
    assert(err.code == FRTRealtimeSocketErrorInsecureUrl);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_REALTIME_INSECURE_URL"]);

    // Rejects loopback when allowLoopback=NO
    err = nil;
    NSURL *loopDenied = [FRTRealtimeSocket validateRealtimeUrl:@"ws://127.0.0.1:8080/ws"
                                                 allowLoopback:NO
                                                         error:&err];
    assert(loopDenied == nil);
    assert(err != nil);
    assert(err.code == FRTRealtimeSocketErrorInsecureUrl);

    // Allows wss:// and loopback ws://127.0.0.1 when allowLoopback=YES
    err = nil;
    NSURL *wssOk = [FRTRealtimeSocket validateRealtimeUrl:@"wss://rt.playletstore.com/ws"
                                            allowLoopback:NO
                                                    error:&err];
    assert(wssOk != nil);
    assert(err == nil);

    err = nil;
    NSURL *loopOk = [FRTRealtimeSocket validateRealtimeUrl:@"ws://127.0.0.1:8080/ws"
                                             allowLoopback:YES
                                                     error:&err];
    assert(loopOk != nil);
    assert(err == nil);

    // 2. Connect, send, and closeOnSessionChangeEpoch:
    FRTRealtimeSocket *socket = [[FRTRealtimeSocket alloc] init];
    __block NSString *capturedAuth = nil;
    __block NSString *capturedEpoch = nil;
    __block NSMutableArray<NSString *> *sentFrames = [NSMutableArray array];
    __block NSInteger closedCode = 0;
    __block NSString *closedReason = nil;
    __block int openCount = 0;

    socket.onOpen = ^{
      openCount += 1;
    };
    socket.transportConnectHook = ^(NSURLRequest *request) {
      capturedAuth = [request valueForHTTPHeaderField:@"Authorization"];
      capturedEpoch = [request valueForHTTPHeaderField:@"X-Session-Epoch"];
    };
    socket.transportSendHook = ^BOOL(NSString *raw) {
      [sentFrames addObject:raw];
      return YES;
    };
    socket.transportCloseHook = ^(NSInteger code, NSString *reason) {
      closedCode = code;
      closedReason = reason;
    };

    err = nil;
    BOOL connected = [socket connectWithUrl:@"wss://rt.playletstore.com/ws"
                                    headers:@{@"Authorization": @"Bearer tok-alice"}
                              allowLoopback:NO
                                      error:&err];
    assert(connected);
    assert(err == nil);
    assert(socket.isConnected);
    assert(openCount == 1);
    assert([capturedAuth isEqualToString:@"Bearer tok-alice"]);
    assert([capturedEpoch isEqualToString:@"0"]);

    BOOL sent = [socket sendText:@"{\\"messageId\\":\\"m1\\"}" error:&err];
    assert(sent);
    assert(sentFrames.count == 1);

    // Atomic session switch closes with 4001 / session_changed and wipes headers
    [socket closeOnSessionChangeEpoch:2];
    assert(!socket.isConnected);
    assert(socket.sessionEpoch == 2);
    assert(socket.lastHeaders == nil);
    assert(closedCode == 4001);
    assert([closedReason isEqualToString:@"session_changed"]);

    // Sending after session teardown fails with FRTRealtimeSocketErrorNotConnected
    err = nil;
    BOOL sentAfterClose = [socket sendText:@"{\\"messageId\\":\\"m2\\"}" error:&err];
    assert(!sentAfterClose);
    assert(err != nil);
    assert(err.code == FRTRealtimeSocketErrorNotConnected);

    // Reconnect for new user uses new session epoch
    err = nil;
    BOOL reconnected = [socket connectWithUrl:@"wss://rt.playletstore.com/ws"
                                      headers:@{@"Authorization": @"Bearer tok-bob"}
                                allowLoopback:NO
                                        error:&err];
    assert(reconnected);
    assert(err == nil);
    assert([capturedAuth isEqualToString:@"Bearer tok-bob"]);
    assert([capturedEpoch isEqualToString:@"2"]);

    std::cout << "FRTRealtimeSocket runtime harness PASSED" << std::endl;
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
        socketMm,
        harnessMm,
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const out = execFileSync(binaryPath, [], { encoding: 'utf8' });
    assert.match(out, /FRTRealtimeSocket runtime harness PASSED/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
