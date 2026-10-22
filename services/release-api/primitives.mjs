import { createHash, randomBytes, timingSafeEqual, createPublicKey, verify, sign } from 'node:crypto';
import { canonicalJson, validateArtifactManifest, PLATFORMS } from '../../packages/module-contracts/artifact-manifest.mjs';

export const digest = data => createHash('sha256').update(data).digest('hex');
export const secret = () => randomBytes(32).toString('base64url');
export function fail(status, code) { const error = new Error(code); error.status = status; throw error; }
export function object(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) fail(400, 'invalid-object');
  return value;
}
export function id(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) fail(400, 'invalid-identifier');
  return value;
}
export function artifactId(value) { if (typeof value !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(value)) fail(400, 'invalid-artifact-id'); return value; }
export function environment(value) { if (!['development', 'staging', 'production'].includes(value)) fail(400, 'invalid-environment'); return value; }
export function integer(value, min, max) { if (!Number.isSafeInteger(value) || value < min || value > max) fail(400, 'invalid-integer'); return value; }
export function text(value, max = 2048) { if (typeof value !== 'string' || !value || value.length > max || /[\x00-\x1f]/.test(value)) fail(400, 'invalid-text'); return value; }
export function equalHash(a, b) { return typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b)); }
export function signedArtifact(input, keys) {
  object(input, ['manifest', 'signature']);
  try { validateArtifactManifest(input.manifest); } catch { fail(400, 'invalid-manifest'); }
  if (input.manifest.files.length > 2048 || input.manifest.files.reduce((sum, f) => sum + f.size, 0) > 512 * 1024 * 1024) fail(413, 'artifact-too-large');
  object(input.signature, ['algorithm', 'keyId', 'value']);
  const s = input.signature;
  if (s.algorithm !== 'ecdsa-p256-sha256' || !Object.hasOwn(keys ?? {}, s.keyId) || typeof s.value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(s.value) || s.value.length > 256) fail(400, 'signature-rejected');
  try {
    const key = createPublicKey(keys[s.keyId]);
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1' || !verify('sha256', Buffer.from(canonicalJson(input.manifest)), key, Buffer.from(s.value, 'base64'))) fail(400, 'signature-rejected');
  } catch { fail(400, 'signature-rejected'); }
  return input;
}
export function signEnvelope(payload, privateKey, keyId) {
  return { payload, signature: { algorithm: 'ecdsa-p256-sha256', keyId, value: sign('sha256', Buffer.from(canonicalJson(payload)), privateKey).toString('base64') } };
}
export function stableBucket({ appId, environment, channel, releaseId, installationId }) {
  text(installationId, 128);
  // Per-release seed remains stable across channel generations and stop/resume.
  return Number.parseInt(digest(canonicalJson([appId, environment, channel, releaseId, installationId])).slice(0, 8), 16) % 10000;
}
export async function jsonBody(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) fail(415, 'json-required');
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 1024 * 1024) fail(413, 'body-too-large'); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'invalid-json'); }
}
export function validateGrants(grants) {
  if (!Array.isArray(grants) || !grants.length || grants.length > 64) fail(400, 'invalid-grants');
  return grants.map(g => {
    object(g, ['appId', 'environment', 'role', 'permissions']); id(g.appId); environment(g.environment);
    const roles = { admin: ['read', 'upload', 'gate', 'release', 'promote', 'credentials', 'audit'], publisher: ['read', 'upload', 'release', 'promote'], reader: ['read', 'audit'], client: ['resolve', 'health'] };
    if (!Object.hasOwn(roles, g.role)) fail(400, 'invalid-role');
    const permissions = g.permissions ?? roles[g.role];
    if (!Array.isArray(permissions) || !permissions.length || new Set(permissions).size !== permissions.length || permissions.some(p => !roles[g.role].includes(p))) fail(400, 'invalid-permissions');
    return { ...g, permissions };
  });
}
export { canonicalJson, PLATFORMS };
