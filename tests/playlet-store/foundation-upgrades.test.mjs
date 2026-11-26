import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { validateStatus } from '../../packages/foundation-permissions/src/index.ts';
import { parseAppDeepLink } from '../../packages/foundation-routing/src/index.ts';
import { redactSensitiveFields } from '../../packages/foundation-observability/src/index.ts';
import { createScopedKV } from '../../packages/foundation-storage/src/index.ts';
import {
  LITE_AUTH_FAILURE_REASONS,
  extractLiteAuthFailureReason,
} from '../../packages/foundation-session/src/lite.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');

test('FRIC-001: HarmonyOS FoundationSessionPackage.h registers FoundationSessionLite C++ TurboModule', () => {
  const header = fs.readFileSync(
    path.join(ROOT, 'packages/foundation-native-session/harmony/src/main/cpp/FoundationSessionPackage.h'),
    'utf8',
  );
  assert.match(header, /class SessionLiteModule/);
  assert.match(header, /"FoundationSessionLite"/);
  assert.match(header, /ARK_ASYNC_METHOD_METADATA\(open,1\)/);
  assert.match(header, /ARK_ASYNC_METHOD_METADATA\(networkRequest,1\)/);
});

test('FRIC-002: AndroidLiteHost.Configuration supports configurable networkTransport defaulting to HTTPS', () => {
  const kt = fs.readFileSync(
    path.join(ROOT, 'packages/foundation-native-session/android/src/main/java/org/foundation/session/lite/android/AndroidLiteHost.kt'),
    'utf8',
  );
  assert.match(kt, /val networkTransport:\s*\(okhttp3\.HttpUrl\)\s*->\s*Boolean\s*=\s*\{\s*it\.isHttps\s*\}/);
  assert.match(kt, /c\.networkTransport,/);
});

test('FRIC-003: iOS FSLCanonicalizeNetworkOrigin allows loopback HTTP only when transportPolicy permits', () => {
  const mm = fs.readFileSync(
    path.join(ROOT, 'packages/foundation-native-session/ios/lite/FoundationSessionLiteHost.mm'),
    'utf8',
  );
  assert.match(mm, /FSLCanonicalizeNetworkOrigin\(\s*NSString \*_Nullable rawOrigin,\s*FSLTransportPolicyBlock _Nullable transportPolicy\)/);
  assert.match(mm, /isLoopback/);
  assert.match(mm, /transportPolicy\(candidateURL\)/);
});

test('FRIC-004: @foundation/permissions accepts both camera and photos permissions', () => {
  const cam = validateStatus({ permission: 'camera', status: 'granted', canRequest: false });
  assert.equal(cam.permission, 'camera');
  const photos = validateStatus({ permission: 'photos', status: 'denied', canRequest: true });
  assert.equal(photos.permission, 'photos');
  assert.throws(() => validateStatus({ permission: 'location', status: 'granted', canRequest: false }), /E_INVALID_RESPONSE/);
});

test('FRIC-006: @foundation/routing parseAppDeepLink parses host-based parameterized app DeepLinks', () => {
  const tpl = { scheme: 'playletstore', host: 'playlet', pathTemplate: '/:playletId' };
  const ok = parseAppDeepLink('playletstore://playlet/pl-1001?episode=4', tpl);
  assert.ok(ok);
  assert.equal(ok.scheme, 'playletstore');
  assert.equal(ok.host, 'playlet');
  assert.deepEqual({ ...ok.params }, { playletId: 'pl-1001' });
  assert.deepEqual({ ...ok.query }, { episode: '4' });
  assert.equal(parseAppDeepLink('https://evil.com/playlet/pl-1001', tpl), null);
  assert.equal(parseAppDeepLink('playletstore://playlet/../secret', tpl), null);
});

test('FRIC-011: @foundation/observability redactSensitiveFields preserves safe metadata and masks secrets', () => {
  const sanitized = redactSensitiveFields({
    platform: 'android',
    errorCode: 'TOKEN_EXPIRED',
    playletId: 'pl-1001',
    accessToken: 'at_alice_secret',
    refreshToken: 'rt_alice_secret',
    nested: { authorization: 'Bearer xyz', configVersion: '2026.11.25-r1' },
  });
  assert.equal(sanitized.platform, 'android');
  assert.equal(sanitized.errorCode, 'TOKEN_EXPIRED');
  assert.equal(sanitized.playletId, 'pl-1001');
  assert.equal(sanitized.accessToken, '[REDACTED]');
  assert.equal(sanitized.refreshToken, '[REDACTED]');
  assert.equal(sanitized.nested.authorization, '[REDACTED]');
  assert.equal(sanitized.nested.configVersion, '2026.11.25-r1');
});

test('FRIC-005 & FRIC-008: HarmonyOS native-deeplink inbox & parameterized HostSessionService exist', () => {
  const inbox = fs.readFileSync(
    path.join(ROOT, 'packages/foundation-native-deeplink/harmony/src/main/ets/FoundationDeepLinkInbox.ets'),
    'utf8',
  );
  assert.match(inbox, /class FoundationDeepLinkInbox/);
  assert.match(inbox, /consumePending\(\)/);
  const hostSvc = fs.readFileSync(
    path.join(ROOT, 'apps/harmony/harmony/entry/src/main/ets/foundation/HostSessionService.ets'),
    'utf8',
  );
  assert.match(hostSvc, /export interface HostLiteSessionOptions/);
  assert.match(hostSvc, /options\?:HostLiteSessionOptions/);
});

test('FRIC-009: @foundation/image exports ControlledImage RN component', () => {
  const idx = fs.readFileSync(path.join(ROOT, 'packages/foundation-image/src/index.ts'), 'utf8');
  assert.match(idx, /ControlledImage/);
  const comp = fs.readFileSync(path.join(ROOT, 'packages/foundation-image/src/ControlledImage.tsx'), 'utf8');
  assert.match(comp, /export function ControlledImage/);
  assert.match(comp, /policy === "private"/);
});

test('FRIC-010: @foundation/scoped-storage createScopedKV isolates data by userId + epoch', () => {
  let identity = { userId: null, epoch: 0 };
  const kv = createScopedKV(() => identity);
  assert.equal(kv.set('progress', { ep: 1 }), false);
  assert.equal(kv.get('progress'), null);

  identity = { userId: 'u_alice', epoch: 1 };
  assert.equal(kv.set('progress', { ep: 8, sec: 45 }), true);
  assert.deepEqual(kv.get('progress'), { ep: 8, sec: 45 });

  identity = { userId: 'u_bob', epoch: 2 };
  assert.equal(kv.get('progress'), null);
  kv.set('progress', { ep: 2, sec: 10 });
  assert.deepEqual(kv.get('progress'), { ep: 2, sec: 10 });

  kv.clearUser('u_alice');
  identity = { userId: 'u_alice', epoch: 1 };
  assert.equal(kv.get('progress'), null);
});

test('FRIC-020: @foundation/ui exports SafeAreaContainer and PlayletStoreApp uses it without hardcoded insets', () => {
  const uiIndex = fs.readFileSync(
    path.join(ROOT, 'packages/foundation-ui/src/index.ts'),
    'utf8',
  );
  assert.match(uiIndex, /SafeAreaContainer/);

  const containerSrc = fs.readFileSync(
    path.join(ROOT, 'packages/foundation-ui/src/SafeAreaContainer.tsx'),
    'utf8',
  );
  assert.match(containerSrc, /export function SafeAreaContainer/);
  assert.match(containerSrc, /export function resolveSafeAreaInsets/);
  assert.match(containerSrc, /react-native-safe-area-context/);
  assert.match(containerSrc, /ios:\s*\{\s*top:\s*54,\s*bottom:\s*20\s*\}/);
  assert.match(containerSrc, /harmony:\s*\{\s*top:\s*44,\s*bottom:\s*16\s*\}/);
  assert.match(containerSrc, /android:\s*\{\s*top:\s*0,\s*bottom:\s*0\s*\}/);

  const appSrc = fs.readFileSync(
    path.join(ROOT, 'apps/mobile/src/playlet-store/PlayletStoreApp.tsx'),
    'utf8',
  );
  assert.match(appSrc, /import\s*\{\s*SafeAreaContainer\s*\}\s*from\s*['"]@foundation\/ui['"]/);
  assert.match(appSrc, /<SafeAreaContainer\b/);
  assert.doesNotMatch(appSrc, /SAFE_TOP_INSET|SAFE_BOTTOM_INSET/);
});

test('FRIC-007: Session Lite supports structured auth reasonCode across Android, iOS, and TypeScript', () => {
  assert.deepEqual(
    [...LITE_AUTH_FAILURE_REASONS],
    ['INVALID_CREDENTIALS', 'REFRESH_EXPIRED', 'NETWORK_ERROR', 'CANCELLED', 'UNKNOWN'],
  );

  // TypeScript extraction from native error shapes
  assert.equal(
    extractLiteAuthFailureReason({
      code: 'E_AUTHENTICATION_REJECTED',
      userInfo: { reasonCode: 'INVALID_CREDENTIALS' },
    }),
    'INVALID_CREDENTIALS',
  );
  assert.equal(
    extractLiteAuthFailureReason({
      code: 'E_AUTHENTICATION_REJECTED',
      message: 'Session Lite authentication failed (REFRESH_EXPIRED)',
    }),
    'REFRESH_EXPIRED',
  );
  assert.equal(
    extractLiteAuthFailureReason({ reasonCode: 'NETWORK_ERROR' }),
    'NETWORK_ERROR',
  );
  assert.equal(
    extractLiteAuthFailureReason({ reasonCode: 'CANCELLED' }),
    'CANCELLED',
  );
  // Backward-compatible legacy E_AUTHENTICATION_REJECTED without reasonCode
  assert.equal(
    extractLiteAuthFailureReason({ code: 'E_AUTHENTICATION_REJECTED' }),
    'UNKNOWN',
  );
  assert.equal(extractLiteAuthFailureReason({ code: 'E_LITE_STALE' }), null);

  // Android LiteRuntime & RN module bridge
  const liteRuntimeKt = fs.readFileSync(
    path.join(
      ROOT,
      'packages/foundation-native-session/android/src/main/java/org/foundation/session/lite/LiteRuntime.kt',
    ),
    'utf8',
  );
  assert.match(liteRuntimeKt, /enum class LiteAuthFailureReason/);
  for (const reason of LITE_AUTH_FAILURE_REASONS) {
    assert.match(liteRuntimeKt, new RegExp(`\\b${reason}\\b`));
  }
  assert.match(liteRuntimeKt, /class LiteAuthenticationRejectedException/);
  assert.match(liteRuntimeKt, /fun rejected\(/);

  const litePkgKt = fs.readFileSync(
    path.join(
      ROOT,
      'packages/foundation-native-session/android/src/main/java/org/foundation/session/lite/android/FoundationSessionLitePackage.kt',
    ),
    'utf8',
  );
  assert.match(litePkgKt, /LiteAuthenticationRejectedException/);
  assert.match(litePkgKt, /putString\("reasonCode",\s*cause\.reasonCode\.wireCode\)/);

  // iOS Types, Owner, Host, and RN Module bridge
  const iosTypes = fs.readFileSync(
    path.join(ROOT, 'packages/foundation-native-session/ios/lite/FoundationSessionLiteTypes.h'),
    'utf8',
  );
  assert.match(iosTypes, /FSLAuthFailureReasonKey/);
  assert.match(iosTypes, /FSLAuthFailureReasonInvalidCredentials/);
  assert.match(iosTypes, /FSLAuthFailureReasonRefreshExpired/);
  assert.match(iosTypes, /FSLAuthFailureReasonNetworkError/);
  assert.match(iosTypes, /FSLAuthFailureReasonCancelled/);
  assert.match(iosTypes, /FSLAuthFailureReasonUnknown/);
  assert.match(iosTypes, /FSLMakeAuthRejectedError/);

  const iosHost = fs.readFileSync(
    path.join(ROOT, 'packages/foundation-native-session/ios/lite/FoundationSessionLiteHost.mm'),
    'utf8',
  );
  assert.match(iosHost, /FSLMakeAuthRejectedError\(/);
  assert.match(iosHost, /FSLAuthFailureReasonRefreshExpired/);

  const iosModule = fs.readFileSync(
    path.join(ROOT, 'packages/foundation-native-session/ios/lite/FoundationSessionLiteModule.mm'),
    'utf8',
  );
  assert.match(iosModule, /FSLAuthFailureReasonFromError\(/);
});
