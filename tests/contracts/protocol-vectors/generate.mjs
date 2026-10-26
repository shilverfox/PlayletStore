// Contract fixtures, not compiled RN artifacts or production trust material.
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson, createArtifactManifest, sha256 } from "@foundation/module-contracts";
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
mkdirSync(out, { recursive: true });
const root = mkdtempSync(path.join(tmpdir(), 'foundation-protocol-fixture-'));
const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const fixtures = { schemaVersion: 1, scope: 'contract-fixture-not-device-runtime', publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(), artifacts: [] };
try {
  for (const platform of ['android', 'ios', 'harmony']) {
    for (const version of ['1.0.0', '1.0.1']) {
      const directory = path.join(root, platform, version);
      mkdirSync(directory, { recursive: true });
      const files = { 'entry.js': `module.exports = { fixture: true, platform: '${platform}', version: '${version}' };\n` };
      for (const [name, bytes] of Object.entries(files)) writeFileSync(path.join(directory, name), bytes);
      const host = { platform, engineId: 'contract-test-engine', bundleFormat: 'metro-js', runtimeId: `${platform}:sha256:${sha256('contract-test-runtime')}`, runtimeScope: 'build-inputs', basePackageFingerprint: sha256('contract-test-host'), sdkVersion: '1.0.0', sdkCapabilities: ['network'], osApi: 24, modules: { dependency: '1.0.0' } };
      const manifest = createArtifactManifest(directory, { moduleId: 'protocol_fixture', moduleVersion: version, buildId: `fixture-${version}`, platform, engineId: host.engineId, bundleFormat: host.bundleFormat, runtimeId: host.runtimeId, runtimeScope: host.runtimeScope, basePackageFingerprint: host.basePackageFingerprint, sdkVersionRange: '^1.0.0', sdkCapabilities: ['network'], routes: ['App'], entry: 'entry.js', dependencies: { dependency: '1.0.0' }, osApiRange: { min: 23, max: 35 } });
      fixtures.artifacts.push({ host, files, artifact: { manifest, signature: { algorithm: 'ecdsa-p256-sha256', keyId: 'fixture-only', value: sign('sha256', Buffer.from(canonicalJson(manifest)), keys.privateKey).toString('base64') } } });
    }
  }
  writeFileSync(path.join(out, 'artifacts.json'), JSON.stringify(fixtures, null, 2) + '\n');
} finally { rmSync(root, { recursive: true, force: true }); }
