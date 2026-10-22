import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  sign,
  verify,
} from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import {
  canonicalJson,
  createArtifactManifest,
  validateArtifactManifest,
  assertHostCompatibility,
} from '../../../packages/module-contracts/artifact-manifest.mjs';
import {
  ReleaseRuntime,
  createReleaseValidator,
  type ComboState,
  type CachedCombo,
  type SealedState,
  type PolicyCancellation,
} from '../../../packages/foundation-release-runtime/src/index.ts';
import {
  createNativeBoot,
  type NativeBootBinding,
  type BootState,
} from '../../../packages/foundation-boot/src/index.ts';

/** Actual ReleaseRuntime/Boot SDK, ECDSA manifest validation, HMAC sealed state
 * and real disk writes. Native Boot/realm and admission changes are explicit
 * producers; this is no device, OS lock, Root React caller or native-ledger proof. */
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(
    path.join(tmpdir(), 'release-admission-review-'),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const sha = (text: string | Buffer) =>
      createHash('sha256').update(text).digest('hex'),
    keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const signature = (payload: unknown) => ({
    algorithm: 'ecdsa-p256-sha256' as const,
    keyId: 'review',
    value: sign(
      'sha256',
      Buffer.from(canonicalJson(payload)),
      keys.privateKey,
    ).toString('base64'),
  });
  const verifier = {
    verify: async (input: any) =>
      input.signature.keyId === 'review' &&
      verify(
        'sha256',
        Buffer.from(input.payload),
        keys.publicKey,
        Buffer.from(input.signature.value, 'base64'),
      ),
  };
  const scope = {
      appId: 'review-app',
      environment: 'staging' as const,
      channel: 'stable',
    },
    scopeKey = sha(canonicalJson(scope));
  const host = {
    platform: 'android' as const,
    engineId: 'hermes-review',
    bundleFormat: 'metro-js' as const,
    runtimeId: `android:sha256:${'a'.repeat(64)}`,
    runtimeScope: 'build-inputs' as const,
    basePackageFingerprint: 'b'.repeat(64),
    sdkCapabilities: ['network'],
    sdkVersion: '1.0.0',
    osApi: 34,
  };
  const artifactDir = path.join(root, 'artifact');
  await fs.mkdir(artifactDir);
  await fs.writeFile(
    path.join(artifactDir, 'index.js'),
    'export const identity="review";',
  );
  const { sdkVersion, osApi, ...metadata } = host;
  const manifest = createArtifactManifest(artifactDir, {
      ...metadata,
      moduleId: 'review',
      moduleVersion: '1.0.0',
      buildId: 'review',
      sdkVersionRange: '^1.0.0',
      routes: ['App'],
      dependencies: {},
      entry: 'index.js',
    }),
    artifact = { manifest, signature: signature(manifest) };
  const spec = {
      schemaVersion: 1 as const,
      buildSource: 'ci/review',
      variants: {
        android: {
          runtimeId: host.runtimeId,
          host,
          artifacts: { review: manifest.artifactId },
        },
      },
    },
    releaseId = `r-${sha(canonicalJson(spec))}`;
  const combo: CachedCombo = {
    schemaVersion: 1,
    ...scope,
    generation: 1,
    releaseId,
    platform: 'android',
    runtimeId: host.runtimeId,
    spec,
    releaseSignature: signature({
      schemaVersion: 1,
      appId: scope.appId,
      environment: scope.environment,
      releaseId,
      spec,
    }),
    artifacts: [artifact],
  };
  const integrity = {
    seal: async (text: string) =>
      createHmac('sha256', 'host-test-integrity-key')
        .update(text)
        .digest('hex'),
    verify: async (text: string, seal: string) =>
      seal === (await integrity.seal(text)),
  };
  const file = path.join(root, 'combo.json');
  const read = async () =>
    JSON.parse(await fs.readFile(file, 'utf8')) as SealedState;
  const write = async (value: SealedState) => {
    const tmp = file + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(value));
    await fs.rename(tmp, file);
  };
  const initial: ComboState = {
    schemaVersion: 1,
    revision: 0,
    maxGeneration: 1,
    decisionReleaseId: releaseId,
    current: null,
    previous: null,
    candidate: releaseId,
    launching: null,
    records: { [releaseId]: combo },
  };
  await write({
    state: initial,
    seal: await integrity.seal(canonicalJson(initial)),
  });
  const validator = createReleaseValidator({
    scope,
    host,
    releaseVerifier: verifier,
    artifactVerifier: verifier,
    digest: async (text) => sha(text),
    trustedOrigins: ['https://review.test'],
    validateManifest: (raw, h) => {
      const value = validateArtifactManifest(raw);
      assertHostCompatibility(value, h);
      return value;
    },
  });
  const trace: string[] = [];
  let proof: PolicyCancellation | null = null,
    pending: { releaseId: string; id: string; generation: number } | null =
      null;
  let boot: BootState = {
    schemaVersion: 1,
    revision: 0,
    bootId: 'boot-review',
    hostFailures: 0,
    hostPending: false,
    recoveryRequired: false,
    blockedReleaseIds: [],
    reason: 'normal',
  };
  const persistBoot = async () => {
    boot = { ...boot, revision: boot.revision + 1 };
    await fs.writeFile(
      path.join(root, 'native-boot-producer.json'),
      JSON.stringify({ boot, pending, proof }),
    );
    return boot;
  };
  const binding: NativeBootBinding = {
    getState: async () => boot,
    markHostReady: async () => {
      throw Error('not-used');
    },
    beginRelease: async () => {
      throw Error('unscoped-not-used');
    },
    markRelease: async () => {
      throw Error('health-not-used');
    },
    async beginReleaseScoped(bootId, r, id, generation, key) {
      assert.equal(bootId, boot.bootId);
      assert.equal(key, scopeKey);
      assert.equal(pending, null);
      pending = { releaseId: r, id, generation };
      trace.push('native-begin');
      return persistBoot();
    },
    async cancelRelease(bootId, r, id, generation) {
      assert.equal(bootId, boot.bootId);
      assert.deepEqual(pending, { releaseId: r, id, generation });
      pending = null;
      proof = {
        scopeKey,
        releaseId: r,
        id,
        generation,
        bootId,
        status: 'pending',
      };
      trace.push('native-cancel');
      return persistBoot();
    },
    getPolicyCancellation: async () => proof,
    async ackPolicyCancellation(_bootId, key, r, id, generation, originBootId) {
      assert.deepEqual(proof, {
        scopeKey: key,
        releaseId: r,
        id,
        generation,
        bootId: originBootId,
        status: 'pending',
      });
      proof = { ...proof!, status: 'acknowledged' };
      trace.push('native-cancel-ack');
      return persistBoot();
    },
  };
  const native = createNativeBoot(binding);
  await native.attach();
  const options = {
    validator,
    integrity,
    storage: {
      read,
      compareAndSwap: async (expected: number, next: SealedState) => {
        if ((await read()).state.revision !== expected) return false;
        await write(next);
        return true;
      },
    },
    id: () => 'launch-review',
    claimFreshRealm: async () => 'realm-review',
    verifyInstalled: async (input: typeof artifact) => {
      assert.equal(
        await fs.readFile(path.join(artifactDir, input.manifest.entry), 'utf8'),
        'export const identity="review";',
      );
    },
    installArtifact: async () => {
      throw Error('install-not-used');
    },
    policyCancellation: native.policyAuthority(scopeKey),
  };
  return {
    options,
    native,
    binding,
    read,
    write,
    integrity,
    scope,
    scopeKey,
    trace,
    releaseId,
  };
}
test('late aborted ticket cannot be cancelled before native begin; correct durable native begin→cancel→shared reconcile preserves candidate', async (t) => {
  const f = await fixture(t),
    abort = new AbortController();
  f.options.claimFreshRealm = async () => {
    abort.abort();
    return 'realm-review';
  };
  const runtime = new ReleaseRuntime(f.options),
    launch = (await runtime.beginLaunch())!;
  assert.equal(abort.signal.aborted, true);
  await assert.rejects(runtime.cancelLaunch(launch.ticket), {
    code: 'policy-journal-missing',
  });
  assert.equal((await f.read()).state.launching!.id, launch.ticket.id);
  assert.deepEqual(f.trace, []);
  // Root's corrected bookkeeping order. No bind/import/render occurs on this path.
  await f.native.beginReleaseScoped(launch.ticket, f.scopeKey);
  await f.native.cancelRelease(launch.ticket);
  await runtime.cancelLaunch(launch.ticket);
  const state = (await f.read()).state;
  assert.equal(state.launching, null);
  assert.equal(state.candidate, f.releaseId);
  assert.equal(state.maxGeneration, 1);
  assert.equal(state.current, null);
  assert.deepEqual(f.trace, [
    'native-begin',
    'native-cancel',
    'native-cancel-ack',
  ]);
});
test('native begin failure keeps an explicit unconfirmed launch; no fake proof or shared cancellation is accepted', async (t) => {
  const f = await fixture(t),
    runtime = new ReleaseRuntime(f.options),
    launch = (await runtime.beginLaunch())!;
  f.binding.beginReleaseScoped = async () => {
    throw Error('native-disk-unavailable');
  };
  await assert.rejects(f.native.beginReleaseScoped(launch.ticket, f.scopeKey));
  await assert.rejects(runtime.cancelLaunch(launch.ticket), {
    code: 'policy-journal-missing',
  });
  assert.equal((await f.read()).state.launching!.id, launch.ticket.id);
  assert.deepEqual(f.trace, []);
});
test('unconfirmed health ACK and admission invalidation preserve sealed queue; a confirmed exact ACK drains only its own event', async (t) => {
  const f = await fixture(t),
    stored = await f.read(),
    event = {
      launchId: 'health-review',
      releaseId: f.releaseId,
      generation: 1,
      platform: 'android' as const,
      bootId: 'boot-review',
      status: 'ready' as const,
    };
  const state = {
    ...stored.state,
    healthOutbox: {
      scope: f.scope,
      scopeKey: f.scopeKey,
      installationId: 'install-review',
      events: [event],
    },
  };
  await f.write({ state, seal: await f.integrity.seal(canonicalJson(state)) });
  let admitted = true,
    mode = 'malformed',
    attempts = 0;
  const runtime = new ReleaseRuntime({
    ...f.options,
    healthCommit: {
      scopeKey: f.scopeKey,
      read: async () => null,
      prepare: async () => {
        throw Error('not-used');
      },
      ack: async () => {
        throw Error('not-used');
      },
    },
    healthReporting: {
      scope: f.scope,
      installationId: 'install-review',
      send: async () => {
        assert.equal(admitted, true);
        attempts++;
        await Promise.resolve();
        if (mode === 'invalidated') admitted = false;
        if (!admitted) throw Error('admission-invalidated-after-await');
        return mode === 'malformed'
          ? ({ accepted: true, duplicate: 'not-a-boolean' } as any)
          : { accepted: true, duplicate: false };
      },
    },
  });
  await assert.rejects(runtime.flushHealthReports(), {
    code: 'health-report-not-acknowledged',
  });
  assert.equal((await f.read()).state.healthOutbox!.events.length, 1);
  mode = 'invalidated';
  await assert.rejects(runtime.flushHealthReports(), /invalidated/);
  assert.equal((await f.read()).state.healthOutbox!.events.length, 1);
  admitted = true;
  mode = 'confirmed';
  assert.equal((await runtime.flushHealthReports()).acknowledged, 1);
  assert.equal((await f.read()).state.healthOutbox!.events.length, 0);
  assert.equal(attempts, 3);
});
