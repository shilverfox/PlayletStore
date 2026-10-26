import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { canonicalJson, sha256, validateArtifactDirectory, validateArtifactPath, satisfiesSdkRange } from '../../../packages/module-contracts/artifact-manifest.mjs';
import { ModuleInstaller, moduleNamespace, canonicalJson as runtimeCanonical, safePath } from '../../../packages/foundation-module-runtime/src/index.ts';
import { NodeModuleStorage, NodeDownloader, nodeManifestValidator, nodeSignatureVerifier } from '../../../packages/foundation-module-runtime/src/node.ts';
import { createPortableManifestValidator, satisfiesPortableRange } from '../../../packages/foundation-module-runtime/src/portable-validator.ts';

const fixtures = JSON.parse(await readFile(new URL('./fixtures/artifacts.json', import.meta.url), 'utf8'));
const cases = JSON.parse(await readFile(new URL('./fixtures/cases.json', import.meta.url), 'utf8'));
const adapters = { node: nodeManifestValidator, portable: createPortableManifestValidator(async (text) => sha256(text)) };
const verifier = nodeSignatureVerifier({ 'fixture-only': fixtures.publicKey });
const namespace = moduleNamespace('protocol_fixture');
const signal = () => new AbortController().signal;

// Execute the exact existing pure .ets source. This is host JS semantics after
// Node's TS erasure, NOT ArkTS compilation or a Harmony native bridge test.
const harmonySource = new URL('../../../apps/harmony/harmony/entry/src/main/ets/foundation/HarmonyReleasePlan.ets', import.meta.url);
const temporary = await mkdtemp(path.join(tmpdir(), 'protocol-harmony-plan-'));
let harmony;
try {
  await writeFile(path.join(temporary, 'HarmonyReleasePlan.ts'), await readFile(harmonySource));
  harmony = await import(pathToFileURL(path.join(temporary, 'HarmonyReleasePlan.ts')).href);
} finally { await rm(temporary, { recursive: true, force: true }); }

for (const vector of cases.canonical) {
  for (const [name, encode] of Object.entries({ tooling: canonicalJson, runtime: runtimeCanonical, harmonyPlan: harmony.releaseCanonical })) {
    test(`canonical/${name}/${vector.id}`, () => assert.equal(encode(vector.input), vector.expected));
  }
}
for (const vector of cases.ranges) {
  for (const [name, check] of Object.entries({ node: satisfiesSdkRange, portable: satisfiesPortableRange })) {
    test(`range/${name}/${vector.id}`, () => {
      if (vector[name] === 'reject-syntax') assert.throws(() => check(vector.actual, vector.range));
      else assert.equal(check(vector.actual, vector.range), vector[name]);
    });
  }
}
for (const vector of cases.paths) {
  for (const [name, validate, accepted] of [ ['tooling', validateArtifactPath, vector.common], ['runtime', safePath, vector.common], ['harmonyPlan', harmony.releasePath, vector.harmony] ]) {
    test(`path/${name}/${vector.id}`, () => {
      if (accepted) assert.doesNotThrow(() => validate(vector.input));
      else assert.throws(() => validate(vector.input));
    });
  }
}
for (const platform of ['android', 'ios', 'harmony']) {
  const entries = fixtures.artifacts.filter((f) => f.host.platform === platform);
  const baseline = entries[0];
  test(`fixture/${platform}/real-directory-inventory-and-signature`, async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), 'protocol-inventory-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    for (const entry of entries) {
      for (const [name, contents] of Object.entries(entry.files)) await writeFile(path.join(directory, name), contents);
      validateArtifactDirectory(directory, entry.artifact.manifest, entry.host);
      assert.equal(await verifier.verify({ payload: canonicalJson(entry.artifact.manifest), signature: entry.artifact.signature }), true);
    }
  });
  for (const [adapterName, validate] of Object.entries(adapters)) {
    for (const vector of cases.compatibility) {
      test(`compatibility/${platform}/${adapterName}/${vector.id}`, async () => {
        const run = () => Promise.resolve().then(() => validate(structuredClone(baseline.artifact.manifest), { ...structuredClone(baseline.host), ...vector.hostPatch }));
        if (vector.accepted) assert.equal((await run()).artifactId, baseline.artifact.manifest.artifactId);
        else await assert.rejects(run, new RegExp(vector.diagnostic));
      });
    }
    test(`signature/${platform}/${adapterName}/tampered-der-no-install`, async (t) => {
      const root = await mkdtemp(path.join(tmpdir(), 'protocol-signature-'));
      t.after(() => rm(root, { recursive: true, force: true }));
      const storage = new NodeModuleStorage(root);
      const installer = new ModuleInstaller({ storage, host: baseline.host, downloader: new NodeDownloader(storage), verifier, validate });
      const artifact = structuredClone(baseline.artifact);
      const bytes = Buffer.from(artifact.signature.value, 'base64');
      bytes[bytes.length - 1] ^= 1;
      artifact.signature.value = bytes.toString('base64');
      await assert.rejects(installer.install(artifact, 'http://127.0.0.1:1/', { signal: signal() }), /Artifact signature rejected/);
      assert.equal(await storage.readPointer(namespace), null);
    });
    test(`identity/${platform}/${adapterName}/modified-immutable-metadata`, async () => {
      const manifest = structuredClone(baseline.artifact.manifest);
      manifest.buildId = 'modified-after-hash';
      await assert.rejects(Promise.resolve().then(() => validate(manifest, baseline.host)), /[Ii]dentity/);
    });
    for (const vector of cases.lifecycle) {
      test(`lifecycle/${platform}/${adapterName}/${vector.id}`, async (t) => {
        const root = await mkdtemp(path.join(tmpdir(), 'protocol-lifecycle-'));
        t.after(() => rm(root, { recursive: true, force: true }));
        const server = createServer((req, res) => {
          const entry = entries.find((entry) => req.url === `/${entry.artifact.manifest.moduleVersion}/entry.js`);
          if (!entry) { res.writeHead(404); res.end(); return; }
          res.end(entry.files['entry.js']);
        });
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        t.after(() => new Promise((resolve) => server.close(resolve)));
        const storage = new NodeModuleStorage(root);
        const makeInstaller = () => new ModuleInstaller({ storage, host: baseline.host, downloader: new NodeDownloader(storage), verifier, validate });
        const installer = makeInstaller();
        const install = (entry) => installer.install(entry.artifact, `http://127.0.0.1:${server.address().port}/${entry.artifact.manifest.moduleVersion}/`, { signal: signal() });
        await install(entries[0]);
        const healthy = await installer.beginLaunch(namespace);
        await installer.markHealthy(namespace, healthy.artifactId, healthy.launchGeneration);
        await install(entries[1]);
        const candidate = await installer.beginLaunch(namespace);
        assert.equal(candidate.artifactId, entries[1].artifact.manifest.artifactId);
        if (vector.action === 'report-failure') await installer.recordLaunchFailure(namespace, candidate.artifactId, candidate.launchGeneration);
        if (vector.action === 'healthy-then-rollback') {
          await installer.markHealthy(namespace, candidate.artifactId, candidate.launchGeneration);
          await installer.rollback(namespace);
        }
        const restored = await makeInstaller().beginLaunch(namespace);
        assert.equal(restored.manifest.moduleVersion, vector.expectedVersion);
        assert.equal(await readFile(await storage.resolve(restored.entryHandle), 'utf8'), entries[0].files['entry.js']);
        if (vector.action !== 'healthy-then-rollback') {
          const pointer = await storage.readPointer(namespace);
          assert.equal(pointer.failures[candidate.artifactId], 1);
          await assert.rejects(installer.markHealthy(namespace, candidate.artifactId, candidate.launchGeneration), /Stale health confirmation/);
        }
      });
    }
  }
}
