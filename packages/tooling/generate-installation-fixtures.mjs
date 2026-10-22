import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { generateKeyPairSync, sign, verify, createPublicKey } from 'node:crypto';
import { canonicalJson } from '../foundation-module-runtime/src/index.ts';

// Diagnostic-only ephemeral signing key. Private key never leaves this process.
const fixture = {};
let previous = {};
try { previous = JSON.parse(readFileSync(new URL('../../apps/mobile/src/foundation/installationFixture.json', import.meta.url), 'utf8')); } catch {}
mkdirSync(new URL('../../artifacts/debug/', import.meta.url), { recursive: true });
for (const platform of ['android', 'ios']) {
  const manifest = JSON.parse(readFileSync(new URL(`../../artifacts/modules/${platform}/demo_a/foundation-manifest.json`, import.meta.url), 'utf8'));
  let envelope, publicValue;
  try {
    const saved = JSON.parse(readFileSync(new URL(`../../artifacts/debug/${platform}.json`, import.meta.url), 'utf8'));
    const key = createPublicKey({ key: Buffer.from(previous[platform].publicKey, 'base64'), type: 'spki', format: 'der' });
    if (canonicalJson(saved.manifest) === canonicalJson(manifest) && verify('sha256', Buffer.from(canonicalJson(manifest)), key, Buffer.from(saved.signature.value, 'base64'))) {
      envelope = saved; publicValue = previous[platform].publicKey;
    }
  } catch {}
  if (!envelope) {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    envelope = { manifest, signature: { algorithm: 'ecdsa-p256-sha256', keyId: 'diagnostic-only', value: sign('sha256', Buffer.from(canonicalJson(manifest)), privateKey).toString('base64') } };
    publicValue = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  }
  writeFileSync(new URL(`../../artifacts/debug/${platform}.json`, import.meta.url), JSON.stringify(envelope));
  fixture[platform] = {
    host: { platform, engineId: manifest.engineId, bundleFormat: manifest.bundleFormat, runtimeId: manifest.runtimeId, runtimeScope: manifest.runtimeScope, basePackageFingerprint: manifest.basePackageFingerprint, sdkVersion: '1.0.0', sdkCapabilities: [], modules: {} },
    publicKey: publicValue,
    // Existing module server serves ../debug via a separate explicit HTTP mount below.
    envelopeUrl: `http://localhost:9200/artifact/${platform}`,
    baseUrl: `http://127.0.0.1:9100/${platform}/demo_a/`,
  };
}
writeFileSync(new URL('../../apps/mobile/src/foundation/installationFixture.json', import.meta.url), JSON.stringify(fixture, null, 2) + '\n');
console.log('Generated diagnostic envelopes and public trust fixture (no private key persisted)');
