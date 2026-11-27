import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ShareCoordinator,
  ShareError,
  buildPlayletShareCard,
  sanitizeShareUrl,
} from '../../packages/foundation-share/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const SHARE_PKG_DIR = path.join(REPO_ROOT, 'packages/foundation-share');

function createMockBridge(overrides = {}) {
  const calls = {
    share: [],
    copyToClipboard: [],
    savePosterToGallery: [],
  };

  const bridge = {
    async share(payload) {
      calls.share.push(payload);
      if (overrides.share) {
        return overrides.share(payload);
      }
      return { completed: true };
    },
    async copyToClipboard(text) {
      calls.copyToClipboard.push(text);
      if (overrides.copyToClipboard) {
        return overrides.copyToClipboard(text);
      }
    },
    async savePosterToGallery(posterImageUri) {
      calls.savePosterToGallery.push(posterImageUri);
      if (overrides.savePosterToGallery) {
        return overrides.savePosterToGallery(posterImageUri);
      }
    },
  };

  return { bridge, calls };
}

test('sanitizeShareUrl strips sensitive query params and embedded credentials while preserving safe params', () => {
  const dirty =
    'https://alice:topsecret@share.playletstore.com/playlet/pl-101?episode=5&token=tok_1&accessToken=at_2&refreshToken=rt_3&password=pw_4&authorization=Bearer_5&secret=sec_6&inviter=vip88#ep5';
  const clean = sanitizeShareUrl(dirty);
  const parsed = new URL(clean);

  assert.equal(parsed.origin, 'https://share.playletstore.com');
  assert.equal(parsed.username, '');
  assert.equal(parsed.password, '');
  assert.equal(parsed.pathname, '/playlet/pl-101');
  assert.equal(parsed.searchParams.get('episode'), '5');
  assert.equal(parsed.searchParams.get('inviter'), 'vip88');
  assert.equal(parsed.hash, '#ep5');

  for (const sensitive of [
    'token',
    'accessToken',
    'refreshToken',
    'password',
    'authorization',
    'secret',
  ]) {
    assert.equal(parsed.searchParams.has(sensitive), false, `Expected ${sensitive} to be stripped`);
  }

  // Case-insensitive query param stripping on custom playletstore:// deep link
  const dirtyDeepLink =
    'playletstore://playlet/pl-202?episode=2&TOKEN=leak&AccessToken=leak2&SECRET=leak3';
  const cleanDeepLink = sanitizeShareUrl(dirtyDeepLink);
  assert.equal(cleanDeepLink, 'playletstore://playlet/pl-202?episode=2');
});

test('sanitizeShareUrl rejects javascript:, file://, data:, empty, and control-character URLs', () => {
  const unsafeUrls = [
    'javascript:alert(1)',
    'JAVASCRIPT:void(0)',
    'file:///etc/passwd',
    'FILE:///Users/lee/secret.txt',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    '   ',
    'https://share.playletstore.com/playlet/1\r\nX-Injected: true',
    'not a valid url',
  ];

  for (const bad of unsafeUrls) {
    assert.throws(
      () => sanitizeShareUrl(bad),
      (err) => err instanceof ShareError && err.errorCode === 'E_SHARE_UNSAFE_URL',
      `Expected E_SHARE_UNSAFE_URL for ${JSON.stringify(bad)}`,
    );
  }
});

test('buildPlayletShareCard produces valid playletstore:// DeepLink, HTTPS landing URL, and poster metadata', () => {
  const card = buildPlayletShareCard({
    playletId: 'ceo-secret-99',
    title: 'Midnight Heir',
    episode: 12,
    inviterTag: 'ref_alice',
    posterImageUri: 'https://cdn.playletstore.com/posters/ceo-secret-99.png',
  });

  assert.equal(card.playletId, 'ceo-secret-99');
  assert.equal(card.episode, 12);
  assert.equal(card.title, 'Midnight Heir');
  assert.equal(
    card.deepLinkUri,
    'playletstore://playlet/ceo-secret-99?episode=12&inviter=ref_alice',
  );
  assert.equal(
    card.url,
    'https://share.playletstore.com/playlet/ceo-secret-99?episode=12&inviter=ref_alice',
  );
  assert.equal(card.posterImageUri, 'https://cdn.playletstore.com/posters/ceo-secret-99.png');
  assert.equal(card.inviterTag, 'ref_alice');
  assert.equal(card.channel, 'system_sheet');
  assert.match(card.text, /Midnight Heir/);
  assert.match(card.text, /Episode 12/);

  // Without inviterTag
  const basicCard = buildPlayletShareCard({
    playletId: 'pl-7',
    title: 'Starlight',
    episode: 1,
  });
  assert.equal(basicCard.deepLinkUri, 'playletstore://playlet/pl-7?episode=1');
  assert.equal(basicCard.url, 'https://share.playletstore.com/playlet/pl-7?episode=1');
  assert.equal('inviterTag' in basicCard, false);
  assert.equal('posterImageUri' in basicCard, false);

  // Invalid inputs rejected
  assert.throws(
    () => buildPlayletShareCard({ playletId: '', title: 'X', episode: 1 }),
    (err) => err instanceof ShareError && err.errorCode === 'E_SHARE_INVALID_PAYLOAD',
  );
  assert.throws(
    () => buildPlayletShareCard({ playletId: 'pl-1', title: 'X', episode: 0 }),
    (err) => err instanceof ShareError && err.errorCode === 'E_SHARE_INVALID_PAYLOAD',
  );
});

test('ShareCoordinator enforces photos permission before save_poster', async () => {
  const posterUri = 'https://cdn.playletstore.com/posters/ep1.png';

  // Denied -> blocked with E_SHARE_PHOTOS_PERMISSION_DENIED, native gallery saver NOT called
  const deniedMock = createMockBridge();
  const deniedCoordinator = new ShareCoordinator(deniedMock.bridge, {
    async checkPhotosPermission() {
      return 'denied';
    },
  });

  const deniedResult = await deniedCoordinator.share({
    title: 'Midnight Heir',
    text: 'Check out this poster',
    posterImageUri: posterUri,
    channel: 'save_poster',
  });

  assert.equal(deniedResult.ok, false);
  assert.equal(deniedResult.channel, 'save_poster');
  assert.equal(deniedResult.completed, false);
  assert.equal(deniedResult.errorCode, 'E_SHARE_PHOTOS_PERMISSION_DENIED');
  assert.equal(deniedMock.calls.savePosterToGallery.length, 0);

  // Granted -> calls nativeBridge.savePosterToGallery and succeeds
  const grantedMock = createMockBridge();
  const grantedCoordinator = new ShareCoordinator(grantedMock.bridge, {
    async checkPhotosPermission() {
      return 'granted';
    },
  });

  const grantedResult = await grantedCoordinator.share({
    title: 'Midnight Heir',
    text: 'Check out this poster',
    posterImageUri: posterUri,
    channel: 'save_poster',
  });

  assert.equal(grantedResult.ok, true);
  assert.equal(grantedResult.channel, 'save_poster');
  assert.equal(grantedResult.completed, true);
  assert.deepEqual(grantedMock.calls.savePosterToGallery, [posterUri]);
});

test('ShareCoordinator copy_link copies sanitized URL or DeepLink and rejects unsafe URLs', async () => {
  const { bridge, calls } = createMockBridge();
  const coordinator = new ShareCoordinator(bridge, {
    async checkPhotosPermission() {
      return 'granted';
    },
  });

  const res = await coordinator.share({
    title: 'Midnight Heir',
    text: 'Watch now',
    url: 'https://share.playletstore.com/playlet/pl-1?episode=3&accessToken=secret_jwt&secret=xyz',
    channel: 'copy_link',
  });

  assert.equal(res.ok, true);
  assert.equal(res.channel, 'copy_link');
  assert.equal(res.completed, true);
  assert.deepEqual(calls.copyToClipboard, [
    'https://share.playletstore.com/playlet/pl-1?episode=3',
  ]);

  // Fallback to sanitized deepLinkUri when url is omitted
  const deepLinkRes = await coordinator.share({
    title: 'Midnight Heir',
    text: 'Watch now',
    deepLinkUri: 'playletstore://playlet/pl-1?episode=3&token=leaked',
    channel: 'copy_link',
  });
  assert.equal(deepLinkRes.ok, true);
  assert.equal(calls.copyToClipboard[1], 'playletstore://playlet/pl-1?episode=3');

  // Unsafe URL rejected before touching clipboard
  const unsafeRes = await coordinator.share({
    title: 'Bad Link',
    text: 'Do not share',
    url: 'javascript:alert(document.cookie)',
    channel: 'copy_link',
  });
  assert.equal(unsafeRes.ok, false);
  assert.equal(unsafeRes.errorCode, 'E_SHARE_UNSAFE_URL');
  assert.equal(calls.copyToClipboard.length, 2);

  // Missing both url and deepLinkUri -> E_SHARE_INVALID_PAYLOAD
  const invalidRes = await coordinator.share({
    title: 'Missing Link',
    text: 'No link provided',
    channel: 'copy_link',
  });
  assert.equal(invalidRes.ok, false);
  assert.equal(invalidRes.errorCode, 'E_SHARE_INVALID_PAYLOAD');
});

test('ShareCoordinator system_sheet & wechat_* map completed and cancelled outcomes', async () => {
  const completedMock = createMockBridge({
    async share() {
      return { completed: true };
    },
  });
  const completedCoordinator = new ShareCoordinator(completedMock.bridge, {
    async checkPhotosPermission() {
      return 'denied';
    },
  });

  const okRes = await completedCoordinator.share({
    title: 'Midnight Heir',
    text: 'Watch Episode 4',
    url: 'https://share.playletstore.com/playlet/pl-9?episode=4&refreshToken=rt_secret',
    channel: 'system_sheet',
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.channel, 'system_sheet');
  assert.equal(okRes.completed, true);
  assert.equal(
    completedMock.calls.share[0].url,
    'https://share.playletstore.com/playlet/pl-9?episode=4',
  );

  // Cancelled share -> E_SHARE_CANCELLED
  const cancelledMock = createMockBridge({
    async share() {
      return { completed: false, cancelled: true };
    },
  });
  const cancelledCoordinator = new ShareCoordinator(cancelledMock.bridge, {
    async checkPhotosPermission() {
      return 'denied';
    },
  });

  const cancelRes = await cancelledCoordinator.share({
    title: 'Midnight Heir',
    text: 'Watch Episode 4',
    url: 'https://share.playletstore.com/playlet/pl-9?episode=4',
    channel: 'wechat_session',
  });
  assert.equal(cancelRes.ok, false);
  assert.equal(cancelRes.channel, 'wechat_session');
  assert.equal(cancelRes.completed, false);
  assert.equal(cancelRes.errorCode, 'E_SHARE_CANCELLED');

  // Invalid payload (blank title)
  const badPayload = await completedCoordinator.share({
    title: '   ',
    text: 'Watch Episode 4',
    channel: 'system_sheet',
  });
  assert.equal(badPayload.ok, false);
  assert.equal(badPayload.errorCode, 'E_SHARE_INVALID_PAYLOAD');
});

test('Android Kotlin FoundationShareBridge.kt satisfies tri-platform share contract', () => {
  const ktPath = path.join(
    SHARE_PKG_DIR,
    'android/src/main/java/org/foundation/share/FoundationShareBridge.kt',
  );
  const kt = fs.readFileSync(ktPath, 'utf8');

  assert.match(kt, /package org\.foundation\.share/);
  assert.match(kt, /class FoundationShareBridge/);
  assert.match(kt, /Intent\.ACTION_SEND/);
  assert.match(kt, /Intent\.createChooser/);
  assert.match(kt, /ClipboardManager/);
  assert.match(kt, /fun savePosterToGallery\(/);
  assert.match(kt, /hasPhotosPermission\(/);
  assert.match(kt, /READ_MEDIA_IMAGES/);
  assert.match(kt, /E_SHARE_PHOTOS_PERMISSION_DENIED/);
  assert.match(kt, /E_SHARE_UNSAFE_URL/);
  assert.match(kt, /E_SHARE_CANCELLED/);
  assert.match(kt, /fun sanitizeShareUrl\(/);
});

test('HarmonyOS ArkTS FoundationShareBridge.ets satisfies tri-platform share contract', () => {
  const etsPath = path.join(
    SHARE_PKG_DIR,
    'harmony/src/main/ets/FoundationShareBridge.ets',
  );
  const ets = fs.readFileSync(etsPath, 'utf8');

  assert.match(ets, /import\s+\{\s*systemShare\s*\}\s+from\s+'@kit\.ShareKit'/);
  assert.match(ets, /pasteboard/);
  assert.match(ets, /ohos\.permission\.READ_IMAGEVIDEO/);
  assert.match(ets, /class FoundationShareBridge/);
  assert.match(ets, /savePosterToGallery\(/);
  assert.match(ets, /E_SHARE_PHOTOS_PERMISSION_DENIED/);
  assert.match(ets, /E_SHARE_UNSAFE_URL/);
  assert.match(ets, /sanitizeShareUrl\(/);
  assert.match(ets, /systemShare\.ShareController/);
});

test('iOS FoundationShareBridge.mm compiles cleanly with clang++ -Wall -Wextra -Werror (iOS Simulator + macOS) and passes runtime harness', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(SHARE_PKG_DIR, 'ios');
  const bridgeMm = path.join(iosDir, 'FoundationShareBridge.mm');
  const bridgeSrc = fs.readFileSync(bridgeMm, 'utf8');
  assert.match(bridgeSrc, /UIActivityViewController/);
  assert.match(bridgeSrc, /UIPasteboard/);
  assert.match(bridgeSrc, /PHPhotoLibrary/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-share-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationShareBridge.sim.o');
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
    const binaryPath = path.join(tmpDir, 'share_bridge_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationShareBridge.h"
#include <cassert>
#include <iostream>

int main() {
  @autoreleasepool {
    // 1. sanitizeShareUrl strips sensitive params & embedded credentials
    NSError *err = nil;
    NSString *clean = [FSHShareBridge
        sanitizeShareUrl:@"https://user:pass@share.playletstore.com/playlet/pl-1?episode=5&token=t1&accessToken=a2&refreshToken=r3&password=p4&authorization=z5&secret=s6&inviter=vip"
                   error:&err];
    assert(err == nil);
    assert(clean != nil);
    assert([clean isEqualToString:@"https://share.playletstore.com/playlet/pl-1?episode=5&inviter=vip"]);

    // Rejects javascript: and file://
    NSArray<NSString *> *badUrls = @[
      @"javascript:alert(1)",
      @"file:///etc/passwd",
      @"data:text/html,<h1>x</h1>",
      @"   ",
    ];
    for (NSString *bad in badUrls) {
      NSError *badErr = nil;
      NSString *res = [FSHShareBridge sanitizeShareUrl:bad error:&badErr];
      assert(res == nil);
      assert(badErr != nil);
      assert(badErr.code == FSHShareErrorUnsafeUrl);
      assert([badErr.userInfo[@"errorCode"] isEqualToString:@"E_SHARE_UNSAFE_URL"]);
    }

    // 2. save_poster denied when photos permission is denied
    FSHShareBridge *bridge = [[FSHShareBridge alloc] init];
    __block int gallerySaveCount = 0;
    bridge.gallerySaver = ^BOOL(NSString *uri) {
      assert(uri.length > 0);
      gallerySaveCount += 1;
      return YES;
    };
    bridge.photosPermissionProvider = ^FSHPhotosPermissionStatus {
      return FSHPhotosPermissionStatusDenied;
    };

    FSHSharePayload *posterPayload =
        [[FSHSharePayload alloc] initWithTitle:@"Midnight Heir"
                                          text:@"Save poster"
                                           url:nil
                                   deepLinkUri:nil
                                posterImageUri:@"https://cdn.playletstore.com/p1.png"
                                       channel:FSHShareChannelSavePoster];
    FSHShareResult *deniedRes = [bridge shareWithPayload:posterPayload];
    assert(!deniedRes.isOk);
    assert(!deniedRes.completed);
    assert([deniedRes.errorCode isEqualToString:@"E_SHARE_PHOTOS_PERMISSION_DENIED"]);
    assert(gallerySaveCount == 0);

    // Granted -> saves poster
    bridge.photosPermissionProvider = ^FSHPhotosPermissionStatus {
      return FSHPhotosPermissionStatusGranted;
    };
    FSHShareResult *grantedRes = [bridge shareWithPayload:posterPayload];
    assert(grantedRes.isOk);
    assert(grantedRes.completed);
    assert(gallerySaveCount == 1);

    // 3. copy_link copies sanitized URL
    __block NSString *copiedText = nil;
    bridge.clipboardWriter = ^(NSString *text) {
      copiedText = [text copy];
    };
    FSHSharePayload *copyPayload =
        [[FSHSharePayload alloc] initWithTitle:@"Midnight Heir"
                                          text:@"Copy link"
                                           url:@"https://share.playletstore.com/playlet/pl-1?episode=2&secret=leak"
                                   deepLinkUri:nil
                                posterImageUri:nil
                                       channel:FSHShareChannelCopyLink];
    FSHShareResult *copyRes = [bridge shareWithPayload:copyPayload];
    assert(copyRes.isOk);
    assert(copyRes.completed);
    assert([copiedText isEqualToString:@"https://share.playletstore.com/playlet/pl-1?episode=2"]);

    // 4. system_sheet completed & cancelled
    bridge.activityPresenter = ^BOOL(FSHSharePayload *sanitized, BOOL *outCancelled) {
      assert([sanitized.url isEqualToString:@"https://share.playletstore.com/playlet/pl-1?episode=2"]);
      *outCancelled = NO;
      return YES;
    };
    FSHSharePayload *sheetPayload =
        [[FSHSharePayload alloc] initWithTitle:@"Midnight Heir"
                                          text:@"Watch Episode 2"
                                           url:@"https://share.playletstore.com/playlet/pl-1?episode=2&token=secret"
                                   deepLinkUri:nil
                                posterImageUri:nil
                                       channel:FSHShareChannelSystemSheet];
    FSHShareResult *sheetOk = [bridge shareWithPayload:sheetPayload];
    assert(sheetOk.isOk);
    assert(sheetOk.completed);

    bridge.activityPresenter = ^BOOL(FSHSharePayload *sanitized, BOOL *outCancelled) {
      (void)sanitized;
      *outCancelled = YES;
      return NO;
    };
    FSHShareResult *sheetCancel = [bridge shareWithPayload:sheetPayload];
    assert(!sheetCancel.isOk);
    assert(!sheetCancel.completed);
    assert([sheetCancel.errorCode isEqualToString:@"E_SHARE_CANCELLED"]);
  }
  std::cout << "IOS_SHARE_BRIDGE_OK" << std::endl;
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
    assert.equal(output, 'IOS_SHARE_BRIDGE_OK');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
