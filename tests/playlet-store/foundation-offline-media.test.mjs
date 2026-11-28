import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  OfflineMediaError,
  OfflineMediaManager,
  createXorDemoCipher,
} from '../../packages/foundation-offline-media/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const OFFLINE_PKG_DIR = path.join(REPO_ROOT, 'packages/foundation-offline-media');

function makePatternBytes(length) {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    bytes[i] = (i * 37 + 13) & 0xff;
  }
  return bytes;
}

function createRangeMockFetcher(payloadByUrl, onFetch) {
  const requests = [];
  const fetcher = {
    async fetchRange(url, startByte, endByte, headers) {
      requests.push({ url, startByte, endByte, headers: { ...headers } });
      if (onFetch) {
        await onFetch({ url, startByte, endByte, headers, count: requests.length });
      }
      const source = payloadByUrl[url];
      assert.ok(source, `Unexpected fetch URL: ${url}`);
      const clampedEnd = Math.min(endByte, source.byteLength - 1);
      const chunk = source.slice(startByte, clampedEnd + 1);
      return {
        status: 206,
        chunk,
        totalBytes: source.byteLength,
      };
    },
  };
  return { fetcher, requests };
}

test('chunked Range download pauses mid-download, resumes from exact byte offset without duplicate ranges, and preserves byte-for-byte integrity', async () => {
  const mediaUrl = 'https://cdn.playletstore.com/public/trailer-01.mp4';
  const originalBytes = makePatternBytes(2500);
  const chunkSizeBytes = 1000;

  let manager;
  const { fetcher, requests } = createRangeMockFetcher(
    { [mediaUrl]: originalBytes },
    async ({ count }) => {
      // Pause right as the first chunk completes
      if (count === 1) {
        manager.pause('trailer-01');
      }
    },
  );

  manager = new OfflineMediaManager({
    fetcher,
    chunkSizeBytes,
  });

  const pausedRecord = await manager.download({
    mediaId: 'trailer-01',
    url: mediaUrl,
    policy: 'public',
    userId: 'alice',
    sessionEpoch: 1,
    totalBytes: originalBytes.byteLength,
  });

  assert.equal(pausedRecord.state, 'paused');
  assert.equal(pausedRecord.bytesDownloaded, 1000);
  assert.equal(pausedRecord.totalBytes, 2500);
  assert.equal(pausedRecord.encrypted, false);
  assert.equal(requests.length, 1);
  assert.deepEqual(
    { start: requests[0].startByte, end: requests[0].endByte },
    { start: 0, end: 999 },
  );
  assert.equal(requests[0].headers.Range, 'bytes=0-999');
  assert.equal(requests[0].headers.Authorization, undefined);

  // Resume from exact offset 1000 without duplicating [0..999]
  const completedRecord = await manager.resume('trailer-01');
  assert.equal(completedRecord.state, 'completed');
  assert.equal(completedRecord.bytesDownloaded, 2500);
  assert.equal(completedRecord.totalBytes, 2500);
  assert.equal(requests.length, 3);
  assert.deepEqual(
    requests.map((r) => [r.startByte, r.endByte]),
    [
      [0, 999],
      [1000, 1999],
      [2000, 2499],
    ],
  );

  const playbackBytes = manager.openForPlayback('trailer-01', {
    userId: 'alice',
    sessionEpoch: 1,
    tier: 'free',
  });
  assert.deepEqual(playbackBytes, originalBytes);
});

test('private VIP download enforces authToken, encrypts at rest, blocks other users and expired VIP, and revokes on user switch & VIP expiry', async () => {
  const vipUrl = 'https://cdn.playletstore.com/private/ep-99-vip.mp4';
  const plaintext = makePatternBytes(1800);
  const { fetcher, requests } = createRangeMockFetcher({ [vipUrl]: plaintext });

  const manager = new OfflineMediaManager({
    fetcher,
    cipher: createXorDemoCipher(),
    chunkSizeBytes: 600,
  });

  // 1. Missing authToken -> E_OFFLINE_AUTH_REQUIRED
  await assert.rejects(
    () =>
      manager.download({
        mediaId: 'ep-99-vip',
        url: vipUrl,
        policy: 'private',
        userId: 'alice',
        sessionEpoch: 1,
        requiresVip: true,
        authToken: '   ',
      }),
    (err) => err instanceof OfflineMediaError && err.errorCode === 'E_OFFLINE_AUTH_REQUIRED',
  );
  assert.equal(requests.length, 0);

  // 2. Valid private VIP download attaches Authorization + X-Foundation-Video-Token
  const record = await manager.download({
    mediaId: 'ep-99-vip',
    url: vipUrl,
    policy: 'private',
    userId: 'alice',
    sessionEpoch: 1,
    requiresVip: true,
    authToken: 'tok_alice_vip_secret',
  });

  assert.equal(record.state, 'completed');
  assert.equal(record.encrypted, true);
  assert.equal(record.requiresVip, true);
  assert.equal(record.bytesDownloaded, plaintext.byteLength);
  assert.equal(requests.length, 3);
  for (const req of requests) {
    assert.equal(req.headers.Authorization, 'Bearer tok_alice_vip_secret');
    assert.equal(req.headers['X-Foundation-Video-Token'], 'tok_alice_vip_secret');
  }

  // 3. Stored bytes are encrypted (not equal to plaintext)
  const storedBytes = manager.getStoredBytes('ep-99-vip');
  assert.ok(storedBytes);
  assert.equal(storedBytes.byteLength, plaintext.byteLength);
  assert.notDeepEqual(storedBytes, plaintext);

  // 4. Blocks bob -> E_OFFLINE_USER_MISMATCH
  assert.throws(
    () =>
      manager.openForPlayback('ep-99-vip', {
        userId: 'bob',
        sessionEpoch: 1,
        tier: 'vip',
      }),
    (err) => err instanceof OfflineMediaError && err.errorCode === 'E_OFFLINE_USER_MISMATCH',
  );

  // 5. Blocks expired VIP (tier: 'free') -> E_OFFLINE_VIP_REQUIRED
  assert.throws(
    () =>
      manager.openForPlayback('ep-99-vip', {
        userId: 'alice',
        sessionEpoch: 1,
        tier: 'free',
      }),
    (err) => err instanceof OfflineMediaError && err.errorCode === 'E_OFFLINE_VIP_REQUIRED',
  );

  // 6. Valid alice VIP playback returns exact plaintext
  const decrypted = manager.openForPlayback('ep-99-vip', {
    userId: 'alice',
    sessionEpoch: 1,
    tier: 'vip',
  });
  assert.deepEqual(decrypted, plaintext);

  // 7. revokeForUserSwitch destroys key material & marks private record revoked
  const revokedCount = manager.revokeForUserSwitch('bob', 2);
  assert.equal(revokedCount, 1);
  assert.equal(manager.getRecord('ep-99-vip')?.state, 'revoked');
  assert.equal(manager.getStoredBytes('ep-99-vip')?.byteLength, 0);

  assert.throws(
    () =>
      manager.openForPlayback('ep-99-vip', {
        userId: 'alice',
        sessionEpoch: 1,
        tier: 'vip',
      }),
    (err) => err instanceof OfflineMediaError && err.errorCode === 'E_OFFLINE_KEY_REVOKED',
  );

  // 8. revokeVipEntitlement destroys VIP private media for bob on epoch 2
  const bobVipRecord = await manager.download({
    mediaId: 'ep-100-vip',
    url: vipUrl,
    policy: 'private',
    userId: 'bob',
    sessionEpoch: 2,
    requiresVip: true,
    authToken: 'tok_bob_vip_secret',
  });
  assert.equal(bobVipRecord.state, 'completed');

  const vipRevoked = manager.revokeVipEntitlement('bob');
  assert.equal(vipRevoked, 1);
  assert.equal(manager.getRecord('ep-100-vip')?.state, 'revoked');
  assert.throws(
    () =>
      manager.openForPlayback('ep-100-vip', {
        userId: 'bob',
        sessionEpoch: 2,
        tier: 'vip',
      }),
    (err) => err instanceof OfflineMediaError && err.errorCode === 'E_OFFLINE_KEY_REVOKED',
  );
});

test('Android Kotlin FoundationOfflineMediaStore.kt satisfies Keystore + Range resume + revokeEpoch contract', () => {
  const ktPath = path.join(
    OFFLINE_PKG_DIR,
    'android/src/main/java/org/foundation/offlinemedia/FoundationOfflineMediaStore.kt',
  );
  const kt = fs.readFileSync(ktPath, 'utf8');

  assert.match(kt, /package org\.foundation\.offlinemedia/);
  assert.match(kt, /class FoundationOfflineMediaStore/);
  assert.match(kt, /AndroidKeyStore/);
  assert.match(kt, /KeyGenParameterSpec/);
  assert.match(kt, /AES\/GCM\/NoPadding/);
  assert.match(kt, /data class RangeResumeMetadata/);
  assert.match(kt, /fun storeEncryptedChunk\(/);
  assert.match(kt, /fun openMedia\(/);
  assert.match(kt, /fun revokeEpoch\(epoch: Long\)/);
  assert.match(kt, /E_OFFLINE_USER_MISMATCH/);
  assert.match(kt, /E_OFFLINE_KEY_REVOKED/);
  assert.match(kt, /E_OFFLINE_VIP_REQUIRED/);
});

test('HarmonyOS ArkTS FoundationOfflineMediaStore.ets satisfies HUKS + Range resume + revokeEpoch contract', () => {
  const etsPath = path.join(
    OFFLINE_PKG_DIR,
    'harmony/src/main/ets/FoundationOfflineMediaStore.ets',
  );
  const ets = fs.readFileSync(etsPath, 'utf8');

  assert.match(ets, /import\s+\{\s*huks\s*\}\s+from\s+'@kit\.UniversalKeystoreKit'/);
  assert.match(ets, /class FoundationOfflineMediaStore/);
  assert.match(ets, /huks\.generateKeyItem/);
  assert.match(ets, /huks\.deleteKeyItem/);
  assert.match(ets, /interface OfflineRangeResumeMetadata/);
  assert.match(ets, /storeEncryptedChunk\(/);
  assert.match(ets, /openMedia\(/);
  assert.match(ets, /revokeEpoch\(epoch: number\)/);
  assert.match(ets, /E_OFFLINE_USER_MISMATCH/);
  assert.match(ets, /E_OFFLINE_KEY_REVOKED/);
  assert.match(ets, /E_OFFLINE_VIP_REQUIRED/);
});

test('iOS FoundationOfflineMediaStore.mm compiles cleanly with clang++ -Wall -Wextra -Werror (iOS Simulator + macOS) and passes runtime harness', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(OFFLINE_PKG_DIR, 'ios');
  const storeMm = path.join(iosDir, 'FoundationOfflineMediaStore.mm');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-offline-media-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationOfflineMediaStore.sim.o');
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
        storeMm,
        '-o',
        simObj,
      ],
      { stdio: 'pipe' },
    );
    assert.ok(fs.existsSync(simObj));

    // 2. macOS SDK compile + execute runtime verification harness
    const harnessMm = path.join(tmpDir, 'harness.mm');
    const binaryPath = path.join(tmpDir, 'offline_media_store_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationOfflineMediaStore.h"
#include <cassert>
#include <iostream>

int main() {
  @autoreleasepool {
    FOMOfflineMediaStore *store = [[FOMOfflineMediaStore alloc] init];

    // 1. Store 2 chunks for alice (epoch 1, VIP)
    NSData *chunk1 = [@"PLAYLET_HEADER_CHUNK_01:" dataUsingEncoding:NSUTF8StringEncoding];
    NSData *chunk2 = [@"PLAYLET_VIDEO_PAYLOAD_02" dataUsingEncoding:NSUTF8StringEncoding];
    NSMutableData *expected = [NSMutableData dataWithData:chunk1];
    [expected appendData:chunk2];

    BOOL ok1 = [store storeEncryptedChunk:chunk1
                               forMediaId:@"ep-vip-1"
                                   userId:@"alice"
                             sessionEpoch:1
                              requiresVip:YES];
    BOOL ok2 = [store storeEncryptedChunk:chunk2
                               forMediaId:@"ep-vip-1"
                                   userId:@"alice"
                             sessionEpoch:1
                              requiresVip:YES];
    assert(ok1 && ok2);
    assert([store bytesDownloadedForMediaId:@"ep-vip-1"] == expected.length);

    // 2. Stored ciphertext != plaintext
    NSData *rawCipher = [store rawCiphertextForMediaId:@"ep-vip-1"];
    assert(rawCipher != nil && rawCipher.length > 0);
    assert(![rawCipher isEqualToData:expected]);

    // 3. Rejects bob -> E_OFFLINE_USER_MISMATCH
    NSError *err = nil;
    NSData *bobAttempt = [store openMediaId:@"ep-vip-1"
                                     userId:@"bob"
                               sessionEpoch:1
                                      isVip:YES
                                      error:&err];
    assert(bobAttempt == nil);
    assert(err != nil && err.code == FOMOfflineMediaErrorUserMismatch);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_OFFLINE_USER_MISMATCH"]);

    // 4. Rejects non-VIP alice -> E_OFFLINE_VIP_REQUIRED
    err = nil;
    NSData *freeAttempt = [store openMediaId:@"ep-vip-1"
                                      userId:@"alice"
                                sessionEpoch:1
                                       isVip:NO
                                       error:&err];
    assert(freeAttempt == nil);
    assert(err != nil && err.code == FOMOfflineMediaErrorVipRequired);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_OFFLINE_VIP_REQUIRED"]);

    // 5. Valid alice VIP open returns exact plaintext
    err = nil;
    NSData *opened = [store openMediaId:@"ep-vip-1"
                                 userId:@"alice"
                           sessionEpoch:1
                                  isVip:YES
                                  error:&err];
    assert(err == nil);
    assert(opened != nil);
    assert([opened isEqualToData:expected]);

    // 6. Standard 4-arg storeEncryptedChunk:forMediaId:userId:sessionEpoch: works
    NSData *pubChunk = [@"STANDARD_PRIVATE_EP" dataUsingEncoding:NSUTF8StringEncoding];
    assert([store storeEncryptedChunk:pubChunk
                           forMediaId:@"ep-std-1"
                               userId:@"alice"
                         sessionEpoch:1]);
    err = nil;
    NSData *stdOpened = [store openMediaId:@"ep-std-1"
                                    userId:@"alice"
                              sessionEpoch:1
                                     isVip:NO
                                     error:&err];
    assert(err == nil && [stdOpened isEqualToData:pubChunk]);

    // 7. revokeSessionEpoch: destroys keys & blocks playback with E_OFFLINE_KEY_REVOKED
    NSUInteger revoked = [store revokeSessionEpoch:1];
    assert(revoked == 2);

    err = nil;
    NSData *afterRevoke = [store openMediaId:@"ep-vip-1"
                                      userId:@"alice"
                                sessionEpoch:1
                                       isVip:YES
                                       error:&err];
    assert(afterRevoke == nil);
    assert(err != nil && err.code == FOMOfflineMediaErrorKeyRevoked);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_OFFLINE_KEY_REVOKED"]);

    std::cout << "IOS_OFFLINE_MEDIA_STORE_HARNESS_OK" << std::endl;
  }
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
        '-framework',
        'Foundation',
        storeMm,
        harnessMm,
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const output = execFileSync(binaryPath, [], { encoding: 'utf8' });
    assert.match(output, /IOS_OFFLINE_MEDIA_STORE_HARNESS_OK/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
