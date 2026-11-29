import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  ALLOWED_MEDIA_MIMES,
  MediaPickerAndUploader,
} from '../../packages/foundation-media-picker/dist/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const MEDIA_PICKER_PKG_DIR = path.join(REPO_ROOT, 'packages/foundation-media-picker');

test('ALLOWED_MEDIA_MIMES matches required allowlist', () => {
  assert.deepEqual(
    [...ALLOWED_MEDIA_MIMES],
    ['image/jpeg', 'image/png', 'image/webp', 'video/mp4'],
  );
});

test('permission gate blocks camera and photos when denied without invoking pickerDriver', async () => {
  let pickCalls = 0;
  const permissionStatus = {
    camera: 'denied',
    photos: 'restricted',
  };

  const uploader = new MediaPickerAndUploader({
    permissionChecker: {
      check: (source) => permissionStatus[source],
    },
    pickerDriver: {
      pick: async () => {
        pickCalls += 1;
        return {
          assetId: 'should-not-happen',
          uri: 'file:///tmp/photo.jpg',
          mimeType: 'image/jpeg',
          kind: 'image',
          sizeBytes: 128,
        };
      },
    },
  });

  const camRes = await uploader.pickMedia({ source: 'camera', kind: 'image' });
  assert.equal(camRes.ok, false);
  assert.equal(camRes.errorCode, 'E_MEDIA_PERMISSION_DENIED');

  const photosRes = await uploader.pickMedia({ source: 'photos', kind: 'video' });
  assert.equal(photosRes.ok, false);
  assert.equal(photosRes.errorCode, 'E_MEDIA_PERMISSION_DENIED');

  assert.equal(pickCalls, 0);
});

test('rejects unsafe MIME (application/x-sh) and oversized files (E_MEDIA_TOO_LARGE)', async () => {
  let nextAsset = {
    assetId: 'bad-mime-1',
    uri: 'file:///tmp/payload.sh',
    mimeType: 'application/x-sh',
    kind: 'image',
    sizeBytes: 512,
    bytes: new Uint8Array(512),
  };

  const uploader = new MediaPickerAndUploader({
    permissionChecker: { check: () => 'granted' },
    pickerDriver: { pick: async () => nextAsset },
    defaultMaxBytes: 1024,
  });

  const badMime = await uploader.pickMedia({ source: 'photos', kind: 'image' });
  assert.equal(badMime.ok, false);
  assert.equal(badMime.errorCode, 'E_MEDIA_UNSUPPORTED_MIME');

  nextAsset = {
    assetId: 'too-large-1',
    uri: 'file:///tmp/huge.jpg',
    mimeType: 'image/jpeg',
    kind: 'image',
    sizeBytes: 4096,
    bytes: new Uint8Array(4096),
  };

  const tooLarge = await uploader.pickMedia({
    source: 'photos',
    kind: 'image',
    maxBytes: 1024,
  });
  assert.equal(tooLarge.ok, false);
  assert.equal(tooLarge.errorCode, 'E_MEDIA_TOO_LARGE');
});

test('image compression hook shrinks asset before upload', async () => {
  const originalBytes = new Uint8Array(4000).fill(0xab);
  let compressCalls = 0;
  let capturedCompressOpts = null;

  const uploader = new MediaPickerAndUploader({
    permissionChecker: { check: () => 'granted' },
    pickerDriver: {
      pick: async () => ({
        assetId: 'photo-raw-1',
        uri: 'file:///tmp/raw.png',
        mimeType: 'image/png',
        kind: 'image',
        sizeBytes: originalBytes.byteLength,
        width: 3000,
        height: 2000,
        bytes: originalBytes,
      }),
    },
    compressor: {
      compress: async (asset, opts) => {
        compressCalls += 1;
        capturedCompressOpts = opts;
        const shrunk = new Uint8Array(800).fill(0xcd);
        return {
          ...asset,
          mimeType: 'image/webp',
          width: opts.maxWidth ?? 1080,
          height: 720,
          sizeBytes: shrunk.byteLength,
          bytes: shrunk,
        };
      },
    },
    uploadTransport: {
      uploadChunk: async () => ({
        ok: true,
        remoteUrl: 'https://cdn.playletstore.com/media/photo-raw-1.webp',
      }),
    },
  });

  const picked = await uploader.pickMedia({
    source: 'photos',
    kind: 'image',
    compress: { maxBytes: 1024, quality: 0.75, maxWidth: 1080 },
  });

  assert.equal(picked.ok, true);
  assert.equal(compressCalls, 1);
  assert.deepEqual(capturedCompressOpts, { maxBytes: 1024, quality: 0.75, maxWidth: 1080 });
  assert.equal(picked.asset.mimeType, 'image/webp');
  assert.equal(picked.asset.sizeBytes, 800);
  assert.equal(picked.asset.bytes.byteLength, 800);

  const uploaded = await uploader.uploadChunked(picked.asset, {
    userId: 'alice',
    sessionEpoch: 1,
    authToken: 'Bearer tok-alice',
    chunkSizeBytes: 512,
  });

  assert.equal(uploaded.ok, true);
  assert.equal(uploaded.uploadedBytes, 800);
  assert.equal(uploaded.totalBytes, 800);
  assert.equal(uploaded.remoteUrl, 'https://cdn.playletstore.com/media/photo-raw-1.webp');
});

test('uploadChunked requires non-empty authToken (E_MEDIA_AUTH_REQUIRED)', async () => {
  const uploader = new MediaPickerAndUploader({
    permissionChecker: { check: () => 'granted' },
    pickerDriver: { pick: async () => null },
    uploadTransport: {
      uploadChunk: async () => ({ ok: true }),
    },
  });

  const asset = {
    assetId: 'auth-check-1',
    uri: 'file:///tmp/a.jpg',
    mimeType: 'image/jpeg',
    kind: 'image',
    sizeBytes: 100,
    bytes: new Uint8Array(100),
  };

  const res = await uploader.uploadChunked(asset, {
    userId: 'alice',
    sessionEpoch: 1,
    authToken: '   ',
  });

  assert.equal(res.ok, false);
  assert.equal(res.errorCode, 'E_MEDIA_AUTH_REQUIRED');
  assert.equal(res.uploadedBytes, 0);
});

test('resumable chunked upload retries transient failures, resumes from offset, and aborts cleanly on cancelForUserSwitch(2)', async () => {
  // 1. Transient failure retry + resume from partial offset
  const payload = new Uint8Array(1000);
  for (let i = 0; i < payload.length; i += 1) {
    payload[i] = i % 251;
  }

  const receivedOffsets = [];
  let transientFailuresLeft = 2;
  const progressEvents = [];

  const uploader = new MediaPickerAndUploader({
    permissionChecker: { check: () => 'granted' },
    pickerDriver: { pick: async () => null },
    uploadTransport: {
      queryResumeOffset: async (uploadId) => (uploadId === 'resume-existing' ? 400 : 0),
      uploadChunk: async (req) => {
        if (req.chunkIndex === 2 && transientFailuresLeft > 0) {
          transientFailuresLeft -= 1;
          return { ok: false, retryable: true, message: 'transient 503' };
        }
        receivedOffsets.push(req.offsetBytes);
        return { ok: true };
      },
      finalizeUpload: async (req) => ({
        ok: true,
        remoteUrl: `https://cdn.playletstore.com/u/${req.userId}/${req.uploadId}.mp4`,
      }),
    },
  });

  const asset = {
    assetId: 'clip-1',
    uri: 'file:///tmp/clip.mp4',
    mimeType: 'video/mp4',
    kind: 'video',
    sizeBytes: payload.byteLength,
    bytes: payload,
  };

  const resumed = await uploader.uploadChunked(asset, {
    uploadId: 'resume-existing',
    userId: 'alice',
    sessionEpoch: 1,
    authToken: 'Bearer tok-alice',
    chunkSizeBytes: 200,
    maxRetriesPerChunk: 3,
    onProgress: (p) => progressEvents.push(p),
  });

  assert.equal(resumed.ok, true);
  assert.equal(resumed.uploadId, 'resume-existing');
  assert.equal(resumed.uploadedBytes, 1000);
  assert.equal(resumed.totalBytes, 1000);
  assert.equal(resumed.remoteUrl, 'https://cdn.playletstore.com/u/alice/resume-existing.mp4');
  // Resumed at 400 -> only chunks at 400, 600, 800 uploaded
  assert.deepEqual(receivedOffsets, [400, 600, 800]);
  assert.equal(transientFailuresLeft, 0);
  assert.deepEqual(
    progressEvents.map((p) => p.uploadedBytes),
    [600, 800, 1000],
  );

  // 2. Mid-upload cancelForUserSwitch(2) aborts immediately with E_MEDIA_UPLOAD_ABORTED
  const abortedIds = [];
  const uploadedChunksByUser = [];

  const switchUploader = new MediaPickerAndUploader({
    permissionChecker: { check: () => 'granted' },
    pickerDriver: { pick: async () => null },
    uploadTransport: {
      uploadChunk: async (req) => {
        uploadedChunksByUser.push({
          userId: req.userId,
          epoch: req.sessionEpoch,
          offset: req.offsetBytes,
        });
        if (req.userId === 'alice' && req.offsetBytes === 200) {
          // Simulate user switching from Alice (epoch 1) to Bob (epoch 2) mid-flight
          const cancelled = switchUploader.cancelForUserSwitch(2);
          assert.equal(cancelled, 1);
        }
        return { ok: true };
      },
      abortUpload: (uploadId) => {
        abortedIds.push(uploadId);
      },
      finalizeUpload: async (req) => ({
        ok: true,
        remoteUrl: `https://cdn.playletstore.com/u/${req.userId}/${req.uploadId}.mp4`,
      }),
    },
  });

  const aliceAborted = await switchUploader.uploadChunked(asset, {
    uploadId: 'shared-id-1',
    userId: 'alice',
    sessionEpoch: 1,
    authToken: 'Bearer tok-alice',
    chunkSizeBytes: 200,
  });

  assert.equal(aliceAborted.ok, false);
  assert.equal(aliceAborted.errorCode, 'E_MEDIA_UPLOAD_ABORTED');
  assert.equal(aliceAborted.uploadedBytes, 200);
  assert.deepEqual(abortedIds, ['shared-id-1']);
  assert.equal(switchUploader.sessionEpoch, 2);

  // Alice's stale epoch 1 retry is immediately rejected without touching transport
  const staleRetry = await switchUploader.uploadChunked(asset, {
    uploadId: 'shared-id-1',
    userId: 'alice',
    sessionEpoch: 1,
    authToken: 'Bearer tok-alice',
    chunkSizeBytes: 200,
  });
  assert.equal(staleRetry.ok, false);
  assert.equal(staleRetry.errorCode, 'E_MEDIA_UPLOAD_ABORTED');

  // Bob on epoch 2 uploads cleanly from offset 0 (zero cross-account resume leakage!)
  const bobRes = await switchUploader.uploadChunked(asset, {
    uploadId: 'shared-id-1',
    userId: 'bob',
    sessionEpoch: 2,
    authToken: 'Bearer tok-bob',
    chunkSizeBytes: 500,
  });
  assert.equal(bobRes.ok, true);
  assert.equal(bobRes.uploadedBytes, 1000);
  assert.equal(bobRes.remoteUrl, 'https://cdn.playletstore.com/u/bob/shared-id-1.mp4');

  const bobOffsets = uploadedChunksByUser
    .filter((c) => c.userId === 'bob')
    .map((c) => c.offset);
  assert.deepEqual(bobOffsets, [0, 500]);
});

test('Android Kotlin FoundationMediaPickerBridge.kt satisfies PickVisualMedia, camera, MIME/size guard, and cancelForUserSwitch contract', () => {
  const ktPath = path.join(
    MEDIA_PICKER_PKG_DIR,
    'android/src/main/java/org/foundation/mediapicker/FoundationMediaPickerBridge.kt',
  );
  const kt = fs.readFileSync(ktPath, 'utf8');

  assert.match(kt, /package org\.foundation\.mediapicker/);
  assert.match(kt, /ActivityResultContracts\.PickVisualMedia/);
  assert.match(kt, /class FoundationMediaPickerBridge/);
  assert.match(kt, /E_MEDIA_PERMISSION_DENIED/);
  assert.match(kt, /E_MEDIA_UNSUPPORTED_MIME/);
  assert.match(kt, /E_MEDIA_TOO_LARGE/);
  assert.match(kt, /E_MEDIA_UPLOAD_ABORTED/);
  assert.match(kt, /fun launchPickVisualMedia\(/);
  assert.match(kt, /fun launchCameraCapture\(/);
  assert.match(kt, /fun validateAsset\(/);
  assert.match(kt, /fun cancelForUserSwitch\(epoch: Long\)/);
});

test('HarmonyOS ArkTS FoundationMediaPickerBridge.ets satisfies @kit.MediaLibraryKit PhotoViewPicker, MIME/size guard, and cancelForUserSwitch contract', () => {
  const etsPath = path.join(
    MEDIA_PICKER_PKG_DIR,
    'harmony/src/main/ets/FoundationMediaPickerBridge.ets',
  );
  const ets = fs.readFileSync(etsPath, 'utf8');

  assert.match(ets, /import\s+\{\s*photoAccessHelper\s*\}\s+from\s+'@kit\.MediaLibraryKit'/);
  assert.match(ets, /class FoundationMediaPickerBridge/);
  assert.match(ets, /PhotoViewPicker/);
  assert.match(ets, /E_MEDIA_PERMISSION_DENIED/);
  assert.match(ets, /E_MEDIA_UNSUPPORTED_MIME/);
  assert.match(ets, /E_MEDIA_TOO_LARGE/);
  assert.match(ets, /E_MEDIA_UPLOAD_ABORTED/);
  assert.match(ets, /validateAsset\(/);
  assert.match(ets, /cancelForUserSwitch\(epoch: number\)/);
});

test('iOS FoundationMediaPickerBridge.mm compiles cleanly with clang++ -Wall -Wextra -Werror (iOS Simulator + macOS) and passes runtime harness', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(MEDIA_PICKER_PKG_DIR, 'ios');
  const bridgeMm = path.join(iosDir, 'FoundationMediaPickerBridge.mm');
  const bridgeSrc = fs.readFileSync(bridgeMm, 'utf8');
  assert.match(bridgeSrc, /PHPickerViewController/);
  assert.match(bridgeSrc, /UIImagePickerController/);
  assert.match(bridgeSrc, /E_MEDIA_PERMISSION_DENIED/);
  assert.match(bridgeSrc, /E_MEDIA_UNSUPPORTED_MIME/);
  assert.match(bridgeSrc, /E_MEDIA_TOO_LARGE/);
  assert.match(bridgeSrc, /cancelForUserSwitchEpoch:/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-media-picker-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationMediaPickerBridge.sim.o');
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
    const binaryPath = path.join(tmpDir, 'media_picker_bridge_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationMediaPickerBridge.h"
#include <cassert>
#include <iostream>

int main() {
  @autoreleasepool {
    FMPMediaPickerBridge *bridge = [[FMPMediaPickerBridge alloc] initWithDefaultMaxBytes:1024];

    // 1. Permission gate denies camera and photos when hook returns NO
    bridge.permissionCheckerHook = ^BOOL(FMPMediaPickSource source) {
      (void)source;
      return NO;
    };
    NSError *err = nil;
    BOOL camAuth = [bridge authorizeSource:FMPMediaPickSourceCamera error:&err];
    assert(!camAuth);
    assert(err != nil);
    assert(err.code == FMPMediaPickerErrorPermissionDenied);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_MEDIA_PERMISSION_DENIED"]);

    // 2. MIME allowlist rejects application/x-sh
    err = nil;
    BOOL badMime = [bridge validateAssetWithMimeType:@"application/x-sh"
                                           sizeBytes:128
                                            maxBytes:1024
                                               error:&err];
    assert(!badMime);
    assert(err != nil);
    assert(err.code == FMPMediaPickerErrorUnsupportedMime);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_MEDIA_UNSUPPORTED_MIME"]);

    // 3. Size guard rejects oversized file
    err = nil;
    BOOL tooLarge = [bridge validateAssetWithMimeType:@"image/jpeg"
                                            sizeBytes:2048
                                             maxBytes:1024
                                                error:&err];
    assert(!tooLarge);
    assert(err != nil);
    assert(err.code == FMPMediaPickerErrorTooLarge);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_MEDIA_TOO_LARGE"]);

    // 4. Valid MIME & size passes
    err = nil;
    BOOL validAsset = [bridge validateAssetWithMimeType:@"video/mp4"
                                              sizeBytes:512
                                               maxBytes:1024
                                                  error:&err];
    assert(validAsset);
    assert(err == nil);

    // 5. Auth token guard rejects empty token
    err = nil;
    BOOL noAuth = [bridge registerUploadId:@"up-1" sessionEpoch:1 authToken:@"  " error:&err];
    assert(!noAuth);
    assert(err != nil);
    assert(err.code == FMPMediaPickerErrorAuthRequired);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_MEDIA_AUTH_REQUIRED"]);

    // 6. Active upload tracking + atomic cancelForUserSwitchEpoch:
    __block NSMutableArray<NSString *> *aborted = [NSMutableArray array];
    bridge.onUploadAborted = ^(NSString *uploadId, NSInteger newEpoch) {
      assert(newEpoch == 2);
      [aborted addObject:uploadId];
    };

    err = nil;
    BOOL regOk = [bridge registerUploadId:@"up-1"
                             sessionEpoch:1
                                authToken:@"Bearer tok-alice"
                                    error:&err];
    assert(regOk);
    assert(err == nil);
    assert([bridge isUploadActive:@"up-1" sessionEpoch:1]);
    [bridge recordResumeOffset:400 forUploadId:@"up-1" sessionEpoch:1];
    assert([bridge resumeOffsetForUploadId:@"up-1"] == 400);

    NSUInteger cancelled = [bridge cancelForUserSwitchEpoch:2];
    assert(cancelled == 1);
    assert(bridge.sessionEpoch == 2);
    assert(bridge.activeUploadCount == 0);
    assert(![bridge isUploadActive:@"up-1" sessionEpoch:1]);
    assert([bridge resumeOffsetForUploadId:@"up-1"] == 0);
    assert(aborted.count == 1);
    assert([aborted[0] isEqualToString:@"up-1"]);

    // Stale epoch 1 registration is rejected with E_MEDIA_UPLOAD_ABORTED
    err = nil;
    BOOL staleReg = [bridge registerUploadId:@"up-stale"
                                sessionEpoch:1
                                   authToken:@"Bearer tok-alice"
                                       error:&err];
    assert(!staleReg);
    assert(err != nil);
    assert(err.code == FMPMediaPickerErrorUploadAborted);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_MEDIA_UPLOAD_ABORTED"]);

    std::cout << "FMPMediaPickerBridge runtime harness PASSED" << std::endl;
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
        bridgeMm,
        harnessMm,
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const output = execFileSync(binaryPath, [], { encoding: 'utf8' });
    assert.match(output, /FMPMediaPickerBridge runtime harness PASSED/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
