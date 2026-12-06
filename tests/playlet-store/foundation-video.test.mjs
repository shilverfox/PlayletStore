import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  VideoPreloadQueue,
  buildVideoRequestHeaders,
  clampSeekPosition,
  nextPlaybackRate,
  validateVideoSource,
} from '../../packages/foundation-video/dist/controller.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const VIDEO_PKG_DIR = path.join(ROOT, 'packages/foundation-video');

test('VideoPreloadQueue: bounded LRU eviction and alice -> bob epoch revocation with zero leakage', () => {
  const queue = new VideoPreloadQueue(3);
  assert.equal(queue.capacity, 3);

  // Unauthenticated private source must be rejected
  assert.equal(
    queue.enqueue({
      url: 'https://cdn.example.com/private/ep-vip.mp4',
      policy: 'private',
      episodeId: 'ep-vip-no-auth',
      sessionEpoch: 1,
    }),
    false,
  );
  assert.equal(queue.size, 0);

  // Enqueue public trailer + 2 private Alice episodes (epoch 1)
  assert.equal(
    queue.enqueue({
      url: 'https://cdn.example.com/public/ep-1.mp4',
      policy: 'public',
      episodeId: 'ep-1',
    }),
    true,
  );
  assert.equal(
    queue.enqueue({
      url: 'https://cdn.example.com/private/ep-2.mp4',
      policy: 'private',
      episodeId: 'ep-2',
      authToken: 'alice_token_1',
      sessionEpoch: 1,
    }),
    true,
  );
  assert.equal(
    queue.enqueue({
      url: 'https://cdn.example.com/private/ep-3.mp4',
      policy: 'private',
      episodeId: 'ep-3',
      authToken: 'alice_token_1',
      sessionEpoch: 1,
    }),
    true,
  );
  assert.equal(queue.size, 3);

  // Touch ep-1 to refresh its LRU recency; adding ep-4 should evict ep-2 (oldest)
  assert.equal(queue.get('ep-1', 0)?.episodeId, 'ep-1');
  assert.equal(
    queue.enqueue({
      url: 'https://cdn.example.com/private/ep-4.mp4',
      policy: 'private',
      episodeId: 'ep-4',
      authToken: 'alice_token_1',
      sessionEpoch: 1,
    }),
    true,
  );
  assert.equal(queue.size, 3);
  assert.equal(queue.has('ep-2', 1), false);
  assert.equal(queue.has('ep-1', 0), true);
  assert.equal(queue.has('ep-3', 1), true);
  assert.equal(queue.has('ep-4', 1), true);

  // Switch alice (epoch 1) -> bob (epoch 2): revokeEpoch(1) purges all Alice private entries
  const purged = queue.revokeEpoch(1);
  assert.equal(purged, 2);
  assert.equal(queue.has('ep-3', 1), false);
  assert.equal(queue.has('ep-4', 1), false);
  assert.equal(queue.has('ep-1', 0), true); // public entry preserved

  // Enqueue Bob's private episode under epoch 2
  assert.equal(
    queue.enqueue({
      url: 'https://cdn.example.com/private/ep-5.mp4',
      policy: 'private',
      episodeId: 'ep-5',
      authToken: 'bob_token_2',
      sessionEpoch: 2,
    }),
    true,
  );
  assert.equal(queue.has('ep-5', 2), true);
  assert.equal(queue.get('ep-5', 1), undefined);

  // clearForUserSwitch purges all private entries across all epochs
  const cleared = queue.clearForUserSwitch();
  assert.equal(cleared, 1);
  assert.equal(queue.has('ep-5', 2), false);
  assert.equal(queue.has('ep-1', 0), true);
});

test('validateVideoSource & buildVideoRequestHeaders: private requires auth/epoch, public strips tokens', () => {
  // Missing URL
  const emptyUrl = validateVideoSource({
    url: '   ',
    policy: 'public',
    episodeId: 'ep-0',
  });
  assert.equal(emptyUrl.ok, false);
  assert.equal(emptyUrl.code, 'E_VIDEO_INVALID_URL');

  // Private missing authToken
  const missingToken = validateVideoSource({
    url: 'https://cdn.example.com/vip/ep-8.mp4',
    policy: 'private',
    episodeId: 'ep-8',
    sessionEpoch: 1,
  });
  assert.equal(missingToken.ok, false);
  assert.equal(missingToken.code, 'E_VIDEO_AUTH_REQUIRED');

  // Private missing valid sessionEpoch
  const missingEpoch = validateVideoSource({
    url: 'https://cdn.example.com/vip/ep-8.mp4',
    policy: 'private',
    episodeId: 'ep-8',
    authToken: 'at_alice_secret',
    sessionEpoch: 0,
  });
  assert.equal(missingEpoch.ok, false);
  assert.equal(missingEpoch.code, 'E_VIDEO_AUTH_REQUIRED');

  // Valid private source attaches both Authorization and X-Foundation-Video-Token
  const validPrivate = {
    url: 'https://cdn.example.com/vip/ep-8.mp4',
    policy: 'private',
    episodeId: 'ep-8',
    authToken: 'at_alice_secret',
    sessionEpoch: 2,
  };
  assert.deepEqual(validateVideoSource(validPrivate), { ok: true });
  assert.deepEqual(buildVideoRequestHeaders(validPrivate), {
    Authorization: 'Bearer at_alice_secret',
    'X-Foundation-Video-Token': 'at_alice_secret',
  });

  // Bearer-prefixed token is normalized cleanly
  assert.deepEqual(
    buildVideoRequestHeaders({
      ...validPrivate,
      authToken: 'Bearer at_alice_prefixed',
    }),
    {
      Authorization: 'Bearer at_alice_prefixed',
      'X-Foundation-Video-Token': 'at_alice_prefixed',
    },
  );

  // Public source NEVER attaches auth headers even if authToken is accidentally passed
  const publicWithAccidentalToken = {
    url: 'https://cdn.example.com/public/ep-1.mp4',
    policy: 'public',
    episodeId: 'ep-1',
    authToken: 'should_never_leak',
    sessionEpoch: 2,
  };
  assert.deepEqual(validateVideoSource(publicWithAccidentalToken), { ok: true });
  assert.deepEqual(buildVideoRequestHeaders(publicWithAccidentalToken), {});
});

test('clampSeekPosition & nextPlaybackRate: boundary clamping and commercial rate cycle', () => {
  assert.equal(clampSeekPosition(-10, 120), 0);
  assert.equal(clampSeekPosition(0, 120), 0);
  assert.equal(clampSeekPosition(45.5, 120), 45.5);
  assert.equal(clampSeekPosition(999, 120), 120);
  assert.equal(clampSeekPosition(Number.NaN, 120), 0);
  assert.equal(clampSeekPosition(30, 0), 0);

  assert.equal(nextPlaybackRate(1.0), 1.25);
  assert.equal(nextPlaybackRate(1.25), 1.5);
  assert.equal(nextPlaybackRate(1.5), 2.0);
  assert.equal(nextPlaybackRate(2.0), 0.75);
  assert.equal(nextPlaybackRate(0.75), 1.0);
});

test('dist/ outputs and ControlledVideoPlayer commercial contract', () => {
  for (const rel of [
    'dist/index.js',
    'dist/index.d.ts',
    'dist/types.js',
    'dist/types.d.ts',
    'dist/controller.js',
    'dist/controller.d.ts',
    'dist/ControlledVideoPlayer.js',
    'dist/ControlledVideoPlayer.d.ts',
    'dist/NativeVideoSurface.js',
    'dist/NativeVideoSurface.d.ts',
  ]) {
    assert.ok(fs.existsSync(path.join(VIDEO_PKG_DIR, rel)), `Missing built artifact: ${rel}`);
  }

  const distIndexJs = fs.readFileSync(path.join(VIDEO_PKG_DIR, 'dist/index.js'), 'utf8');
  const distIndexDts = fs.readFileSync(path.join(VIDEO_PKG_DIR, 'dist/index.d.ts'), 'utf8');
  assert.match(distIndexJs, /NativeVideoSurface/);
  assert.match(distIndexDts, /NativeVideoSurface/);

  const playerSrc = fs.readFileSync(
    path.join(VIDEO_PKG_DIR, 'src/ControlledVideoPlayer.tsx'),
    'utf8',
  );
  assert.match(playerSrc, /export function ControlledVideoPlayer/);
  assert.match(playerSrc, /NativeVideoSurface/);
  assert.match(playerSrc, /Range:\s*"bytes=0-1023"/);
  assert.match(playerSrc, /E_VIDEO_UNAUTHORIZED/);
  assert.match(playerSrc, /E_VIDEO_VIP_REQUIRED/);
  assert.match(playerSrc, /VIP 私密流/);
  assert.match(playerSrc, /HD · 流媒体已就绪/);
  assert.match(playerSrc, /source\.sessionEpoch/);
});

test('Android Kotlin & HarmonyOS ArkTS native video bridge contracts', () => {
  const kt = fs.readFileSync(
    path.join(VIDEO_PKG_DIR, 'android/src/main/java/org/foundation/video/FoundationVideoBridge.kt'),
    'utf8',
  );
  assert.match(kt, /package org\.foundation\.video/);
  assert.match(kt, /class FoundationVideoBridge/);
  assert.match(kt, /fun prepare\(/);
  assert.match(kt, /fun play\(/);
  assert.match(kt, /fun pause\(/);
  assert.match(kt, /fun seekTo\(ms:\s*Long\)/);
  assert.match(kt, /fun setPlaybackRate\(rate:\s*Float\)/);
  assert.match(kt, /fun revokeSession\(epoch:\s*Long\)/);
  assert.match(kt, /X-Foundation-Video-Token/);
  assert.match(kt, /E_VIDEO_AUTH_REQUIRED/);

  const ets = fs.readFileSync(
    path.join(VIDEO_PKG_DIR, 'harmony/src/main/ets/FoundationVideoBridge.ets'),
    'utf8',
  );
  assert.match(ets, /import\s*\{\s*media\s*\}\s*from\s*'@kit\.MediaKit'/);
  assert.match(ets, /export class FoundationVideoBridge/);
  assert.match(ets, /createMediaSourceWithUrl/);
  assert.match(ets, /setPlaybackRate\(/);
  assert.match(ets, /revokeSession\(epoch:\s*number\)/);
  assert.match(ets, /X-Foundation-Video-Token/);
  assert.match(ets, /E_VIDEO_AUTH_REQUIRED/);
});

test('iOS FoundationVideoBridge.mm compiles cleanly with clang++ -Wall -Wextra -Werror (macOS + iOS Simulator) and passes runtime assertions', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(VIDEO_PKG_DIR, 'ios');
  const bridgeMm = path.join(iosDir, 'FoundationVideoBridge.mm');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-video-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationVideoBridge.sim.o');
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
    const binaryPath = path.join(tmpDir, 'video_bridge_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationVideoBridge.h"
#include <cassert>
#include <cmath>
#include <iostream>

int main() {
  @autoreleasepool {
    FSVVideoBridge *bridge = [[FSVVideoBridge alloc] init];
    assert(bridge.state == FSVVideoPlaybackStateIdle);
    assert(bridge.activeRequestHeaders.count == 0);

    // 1. Private source without authToken fails with FSVVideoErrorAuthRequired
    NSError *err = nil;
    NSURL *vipUrl = [NSURL URLWithString:@"https://cdn.example.com/vip/ep-8.mp4"];
    BOOL ok = [bridge prepareWithURL:vipUrl
                              policy:FSVVideoSourcePolicyPrivate
                           authToken:nil
                        sessionEpoch:1
                               error:&err];
    assert(!ok);
    assert(err != nil);
    assert(err.code == FSVVideoErrorAuthRequired);
    assert(bridge.state == FSVVideoPlaybackStateError);

    // 2. Valid private source for Alice (epoch 1)
    err = nil;
    ok = [bridge prepareWithURL:vipUrl
                         policy:FSVVideoSourcePolicyPrivate
                      authToken:@"alice_secret_tok"
                   sessionEpoch:1
                          error:&err];
    assert(ok);
    assert(err == nil);
    assert(bridge.state == FSVVideoPlaybackStatePaused);
    assert(bridge.activeSessionEpoch == 1);
    assert([bridge.activeRequestHeaders[@"Authorization"] isEqualToString:@"Bearer alice_secret_tok"]);
    assert([bridge.activeRequestHeaders[@"X-Foundation-Video-Token"] isEqualToString:@"alice_secret_tok"]);

    // Play, rate change, seek
    assert([bridge play]);
    assert(bridge.state == FSVVideoPlaybackStatePlaying);
    [bridge setPlaybackRate:1.5f];
    assert(std::fabs(bridge.playbackRate - 1.5f) < 0.001f);
    [bridge setPlaybackRate:3.0f]; // unsupported rate ignored
    assert(std::fabs(bridge.playbackRate - 1.5f) < 0.001f);
    assert([bridge seekToSeconds:42.5]);
    assert(std::fabs(bridge.currentTimeSeconds - 42.5) < 0.001);

    // 3. Revoke Alice epoch 1 -> immediately clears headers, URL, epoch, state
    [bridge revokeSessionEpoch:1];
    assert(bridge.state == FSVVideoPlaybackStateIdle);
    assert(bridge.activeURL == nil);
    assert(bridge.activeSessionEpoch == 0);
    assert(bridge.activeRequestHeaders.count == 0);
    assert(std::fabs(bridge.currentTimeSeconds - 0.0) < 0.001);

    // 4. Public source strips accidental authToken
    NSURL *pubUrl = [NSURL URLWithString:@"https://cdn.example.com/public/ep-1.mp4"];
    ok = [bridge prepareWithURL:pubUrl
                         policy:FSVVideoSourcePolicyPublic
                      authToken:@"should_not_attach"
                   sessionEpoch:2
                          error:&err];
    assert(ok);
    assert(bridge.activeRequestHeaders.count == 0);
    assert(bridge.activeSessionEpoch == 0);

    // 5. Bob private source under epoch 2
    ok = [bridge prepareWithURL:vipUrl
                         policy:FSVVideoSourcePolicyPrivate
                      authToken:@"Bearer bob_tok_2"
                   sessionEpoch:2
                          error:&err];
    assert(ok);
    assert(bridge.activeSessionEpoch == 2);
    assert([bridge.activeRequestHeaders[@"Authorization"] isEqualToString:@"Bearer bob_tok_2"]);
    assert([bridge.activeRequestHeaders[@"X-Foundation-Video-Token"] isEqualToString:@"bob_tok_2"]);
  }
  std::cout << "IOS_VIDEO_BRIDGE_OK" << std::endl;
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
        '-framework',
        'AVFoundation',
        '-framework',
        'CoreMedia',
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const output = execFileSync(binaryPath, { encoding: 'utf8' }).trim();
    assert.equal(output, 'IOS_VIDEO_BRIDGE_OK');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Android FoundationVideoViewManager, FoundationVideoPackage, and MainApplication registration', () => {
  const androidAppJavaDir = path.join(ROOT, 'apps/mobile/android/app/src/main/java/com/boilerplate');
  const viewManagerKt = fs.readFileSync(
    path.join(androidAppJavaDir, 'playlet/FoundationVideoViewManager.kt'),
    'utf8',
  );
  assert.match(viewManagerKt, /package com\.boilerplate\.playlet/);
  assert.match(viewManagerKt, /class FoundationVideoViewManager\s*:\s*SimpleViewManager<FrameLayout>/);
  assert.match(viewManagerKt, /"FoundationVideoView"/);
  assert.match(viewManagerKt, /TextureView/);
  assert.match(viewManagerKt, /ExoPlayer/);
  assert.match(viewManagerKt, /DefaultLoadControl/);
  assert.match(viewManagerKt, /FoundationVideoCache/);
  assert.match(viewManagerKt, /@ReactProp\(name = "sourceUri"\)/);
  assert.match(viewManagerKt, /@ReactProp\(name = "preloadUri"\)/);
  assert.match(viewManagerKt, /@ReactProp\(name = "policy"\)/);
  assert.match(viewManagerKt, /@ReactProp\(name = "authToken"\)/);
  assert.match(viewManagerKt, /@ReactProp\(name = "sessionEpoch"/);
  assert.match(viewManagerKt, /@ReactProp\(name = "paused"/);
  assert.match(viewManagerKt, /@ReactProp\(name = "muted"/);
  assert.match(viewManagerKt, /@ReactProp\(name = "playbackRate"/);
  assert.match(viewManagerKt, /@ReactProp\(name = "seekToSec"/);
  assert.match(viewManagerKt, /X-Foundation-Video-Token/);
  assert.match(viewManagerKt, /FoundationVideoView TTFF=/);
  assert.match(viewManagerKt, /override fun onDropViewInstance/);

  const videoCacheKt = fs.readFileSync(
    path.join(androidAppJavaDir, 'playlet/FoundationVideoCache.kt'),
    'utf8',
  );
  assert.match(videoCacheKt, /SimpleCache/);
  assert.match(videoCacheKt, /CacheDataSource/);
  assert.match(videoCacheKt, /CacheWriter/);
  assert.match(videoCacheKt, /evictPrivateSession/);

  const packageKt = fs.readFileSync(
    path.join(androidAppJavaDir, 'playlet/FoundationVideoPackage.kt'),
    'utf8',
  );
  assert.match(packageKt, /package com\.boilerplate\.playlet/);
  assert.match(packageKt, /class FoundationVideoPackage\s*:\s*ReactPackage/);
  assert.match(packageKt, /FoundationVideoViewManager\(\)/);

  const mainAppKt = fs.readFileSync(path.join(androidAppJavaDir, 'MainApplication.kt'), 'utf8');
  assert.match(mainAppKt, /FoundationVideoPackage\(\)/);
});

test('HarmonyOS FoundationVideoSurface.ets native XComponent + AVPlayer contract', () => {
  const surfaceEts = fs.readFileSync(
    path.join(VIDEO_PKG_DIR, 'harmony/src/main/ets/FoundationVideoSurface.ets'),
    'utf8',
  );
  assert.match(surfaceEts, /export struct FoundationVideoSurface/);
  assert.match(surfaceEts, /XComponent/);
  assert.match(surfaceEts, /surfaceId/);
  assert.match(surfaceEts, /FoundationVideoBridge/);
  assert.match(surfaceEts, /sessionEpoch/);
  assert.match(surfaceEts, /revokeSession/);
  assert.match(surfaceEts, /createAVPlayer/);
  assert.match(surfaceEts, /preloadUri/);
});

test('VideoPreloadPool sliding window, next-episode preloadUri, and zero-leak private session eviction', async () => {
  const { VideoPreloadPool } = await import(path.join(VIDEO_PKG_DIR, 'dist/preloadPool.js'));
  const pool = new VideoPreloadPool({ preloadAhead: 1, retainBehind: 1 });

  const episodes = [
    { episodeId: 'ep-1', url: 'https://cdn.example.com/ep1.mp4', policy: 'public' },
    { episodeId: 'ep-2', url: 'https://cdn.example.com/ep2.mp4', policy: 'public' },
    { episodeId: 'ep-3', url: 'https://cdn.example.com/ep3.mp4', policy: 'private', authToken: 'tok-alice', sessionEpoch: 1 },
    { episodeId: 'ep-4', url: 'https://cdn.example.com/ep4.mp4', policy: 'private', authToken: 'tok-alice', sessionEpoch: 1 },
  ];

  // Episode 0 active -> prefetches ep-2
  const next0 = pool.setActiveIndex(episodes, 0);
  assert.equal(next0, 'https://cdn.example.com/ep2.mp4');
  assert.equal(pool.hasPreloaded('ep-2', 0), true);
  assert.equal(pool.getStats().cacheMisses, 1);

  // Swipe to ep-2 -> cache HIT, prefetches ep-3 (private epoch 1)
  const next1 = pool.setActiveIndex(episodes, 1);
  assert.equal(next1, 'https://cdn.example.com/ep3.mp4');
  assert.equal(pool.getStats().cacheHits, 1);
  assert.equal(pool.hasPreloaded('ep-3', 1), true);

  // Swipe to ep-3 -> cache HIT, retains ep-2, evicts ep-1, prefetches ep-4
  const next2 = pool.setActiveIndex(episodes, 2);
  assert.equal(next2, 'https://cdn.example.com/ep4.mp4');
  assert.equal(pool.hasPreloaded('ep-1', 0), false);
  assert.equal(pool.hasPreloaded('ep-4', 1), true);

  // Account switch (alice epoch 1 -> bob): evictSession(1) purges all private slots immediately
  const evicted = pool.evictSession(1);
  assert.equal(evicted, 2);
  assert.equal(pool.hasPreloaded('ep-3', 1), false);
  assert.equal(pool.hasPreloaded('ep-4', 1), false);
  // Public slot remains intact
  assert.equal(pool.hasPreloaded('ep-2', 0), true);
});

test('iOS FoundationVideoViewManager.mm compiles cleanly with clang++ -Wall -Wextra -Werror (macOS + iOS Simulator) and passes runtime assertions', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(VIDEO_PKG_DIR, 'ios');
  const viewManagerMm = path.join(iosDir, 'FoundationVideoViewManager.mm');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-video-viewmanager-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationVideoViewManager.sim.o');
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
        viewManagerMm,
        '-o',
        simObj,
      ],
      { stdio: 'pipe' },
    );
    assert.ok(fs.existsSync(simObj));

    // 2. macOS SDK compile + execute runtime verification harness
    const harnessMm = path.join(tmpDir, 'surface_harness.mm');
    const binaryPath = path.join(tmpDir, 'video_view_manager_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationVideoViewManager.h"
#include <cassert>
#include <cmath>
#include <iostream>

int main() {
  @autoreleasepool {
    assert([[FSVVideoViewManager moduleName] isEqualToString:@"FoundationVideoView"]);
    FSVVideoViewManager *manager = [[FSVVideoViewManager alloc] init];
    FSVVideoSurfaceView *surface = [manager view];
    assert(surface != nil);
    assert(surface.player != nil);
    assert(surface.playerLayer != nil);
    assert(surface.activeRequestHeaders.count == 0);

    // 1. Private source for Alice (epoch 1) attaches Authorization + X-Foundation-Video-Token
    surface.paused = YES;
    surface.policy = @"private";
    surface.authToken = @"alice_surface_tok";
    surface.sessionEpoch = 1;
    surface.sourceUri = @"https://cdn.example.com/vip/ep-9.mp4";
    assert(surface.activeURL != nil);
    assert([surface.activeRequestHeaders[@"Authorization"] isEqualToString:@"Bearer alice_surface_tok"]);
    assert([surface.activeRequestHeaders[@"X-Foundation-Video-Token"] isEqualToString:@"alice_surface_tok"]);

    // 2. Playback rate and mute controls
    surface.muted = YES;
    assert(surface.player.muted == YES);
    surface.playbackRate = 1.5f;
    assert(std::fabs(surface.playbackRate - 1.5f) < 0.001f);

    // 3. Switch sessionEpoch (1 -> 2) with empty token auto-resets & clears headers
    surface.authToken = nil;
    surface.sessionEpoch = 2;
    assert(surface.activeURL == nil);
    assert(surface.activeRequestHeaders.count == 0);

    // 4. Public source strips accidental authToken
    surface.policy = @"public";
    surface.authToken = @"should_not_attach";
    surface.sourceUri = @"https://cdn.example.com/public/ep-1.mp4";
    assert(surface.activeURL != nil);
    assert(surface.activeRequestHeaders.count == 0);
  }
  std::cout << "IOS_VIDEO_VIEW_MANAGER_OK" << std::endl;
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
        viewManagerMm,
        harnessMm,
        '-framework',
        'Foundation',
        '-framework',
        'AVFoundation',
        '-framework',
        'CoreMedia',
        '-framework',
        'QuartzCore',
        '-framework',
        'AppKit',
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const output = execFileSync(binaryPath, { encoding: 'utf8' }).trim();
    assert.equal(output, 'IOS_VIDEO_VIEW_MANAGER_OK');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
