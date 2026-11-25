import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { validateStatus } from '../../packages/foundation-permissions/src/index.ts';
import { parseAppDeepLink } from '../../packages/foundation-routing/src/index.ts';
import { redactSensitiveFields } from '../../packages/foundation-observability/src/index.ts';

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
