import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { NetworkClient } from '../../../packages/foundation-network/src/index.ts';
import { createImageIdentityLedger } from '../../../packages/foundation-image/src/identity-ledger.ts';
import { imageIdentityKey } from '../../../packages/foundation-image/src/identity-cleanup.ts';
import { ScopedStorage } from '@foundation/scoped-storage';
import { createNodeStorageBinding } from '../../../packages/foundation-storage/src/node.ts';
import type {
  NativeSessionV2,
  PublicSessionV2,
  SessionReceipt,
  SessionV2Reply,
} from '@foundation/session/fenced-v2';
import { SessionV2Error } from '@foundation/session/fenced-v2';
import { createLegacyNativeHostSession as createNativeHostSession } from '../src/foundation/host-session-platform.ts';
import { createLegacyNativeHostSession as createRuntimeHostSession } from '../src/foundation/host-session-platform-runtime.ts';
import { ModuleScope } from '../../../packages/foundation-core/src/index.ts';
import type { NativeDebugIdentityBinding } from '../src/foundation/host-session-debug.ts';
import type { NativeFencedNetworkBinding } from '../src/foundation/host-session-network.ts';
import type { SessionSecrets } from '@foundation/session/restoration';
import {
  createHostSession,
  type HostSessionOptions,
  type HostSessionIdentity,
} from '../src/foundation/host-session.ts';

/** These fixtures model native session/network/image retirement. They are NOT
 * native implementation, secure keychain, cross-process fence, or device proof.
 * Storage uses real ScopedStorage + files + Python fcntl OS locks. QueryClient,
 * coordinator, image transaction helper and HTTP auth provider are actual code. */
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'host-session-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const binding = createNodeStorageBinding(root);
  const trace: string[] = [];
  let sequence = 0;
  let state: PublicSessionV2 = {
    fence: {
      installation: 'installation',
      bootId: 'boot',
      realmId: 'realm-1',
      environment: 'development',
      generation: 0,
      revision: 0,
    },
    phase: 'anonymous',
    accountId: null,
    expiresAt: null,
    cleanupPending: false,
  };
  let cleanupPrevious = state;
  let credentials: SessionSecrets | null = null;
  let failDebug = false;
  let failMapping = false;
  const receipts = new Map<string, SessionReceipt>();
  const native: NativeSessionV2 = {
    getCapabilities: async () => ({
      protocolVersion: 2,
      atomicFence: true,
      secureTombstone: true,
      operationReceipts: true,
    }),
    attach: async () => state,
    inspect: async (input) => receipts.get(input.operationId),
    execute: async (input) => {
      trace.push(`native:${input.kind}`);
      let candidate: SessionV2Reply['restoreCandidate'];
      if (input.kind === 'begin') {
        if (!state.cleanupPending) cleanupPrevious = state;
        if (input.intent === 'restore' && credentials && state.accountId)
          candidate = { accountId: state.accountId, credentials };
        credentials = null;
        state = {
          ...state,
          fence: { ...state.fence, generation: state.fence.generation + 1 },
          phase: 'transitioning',
          accountId: null,
          expiresAt: null,
          cleanupPending: true,
        };
      } else if (input.kind === 'acknowledgeCleanup') {
        assert.deepEqual([...input.completed].sort(), [
          'debug',
          'images',
          'network',
          'query',
          'storage',
        ]);
        state = { ...state, cleanupPending: false };
      } else if (input.kind === 'commit') {
        assert.equal(state.cleanupPending, false);
        credentials = input.credentials;
        state = {
          ...state,
          accountId: input.accountId,
          phase: input.accountId ? 'authenticated' : 'anonymous',
          expiresAt: input.credentials?.expiresAt ?? null,
        };
      } else if (input.kind === 'fail') {
        state = {
          ...state,
          phase: 'blocked',
          accountId: null,
          expiresAt: null,
          cleanupPending: true,
        };
      } else if (input.kind === 'commitRefresh') {
        credentials = input.credentials;
        state = { ...state, expiresAt: credentials.expiresAt };
      }
      state = {
        ...state,
        fence: { ...state.fence, revision: state.fence.revision + 1 },
      };
      const receipt: SessionReceipt = {
        operationId: input.operationId,
        status: 'committed',
        code: 'OK',
        state,
        ticket: 'ticket',
      };
      receipts.set(input.operationId, receipt);
      await binding.writeTextAtomic(
        'staging/native-session-model.json',
        JSON.stringify({ state, cleanupPrevious }),
      );
      return {
        receipt,
        ...(input.kind === 'begin'
          ? {
              cleanupPrevious,
              ...(candidate ? { restoreCandidate: candidate } : {}),
            }
          : {}),
      };
    },
  };
  const ledger = createImageIdentityLedger({
    async exclusive(work) {
      const token = await binding.acquireModuleLock('foundation-storage', 5000);
      try {
        return await work();
      } finally {
        await binding.releaseModuleLock(token);
      }
    },
    read: () => binding.readText('staging/image-model.json'),
    writeAtomic: (value) =>
      binding.writeTextAtomic('staging/image-model.json', value),
    async retireOwned(identity) {
      trace.push(`image:retire:${identity.accountId}:${identity.generation}`);
    },
    async removeNamespace(identity) {
      trace.push(`image:remove:${imageIdentityKey(identity)}`);
    },
  });
  type DebugRecord = { key: string; retired: boolean };
  const debugRecords = async (): Promise<DebugRecord[] | null> => {
    const raw = await binding.readText('staging/debug-registry-model.json');
    return raw === null ? null : JSON.parse(raw);
  };
  const options: HostSessionOptions = {
    appId: 'test.app',
    bootId: 'boot',
    environment: 'development',
    native,
    timeoutMs: 2000,
    operationId: () => `operation-${++sequence}`,
    authProvider: {
      async validate(input) {
        trace.push('auth:validate');
        return input.credentials;
      },
      async refresh(input) {
        return { ...input.credentials, accessToken: 'refreshed' };
      },
    },
    images: { capabilities: { durableIdentityCleanup: 2 }, ...ledger },
    network: {
      capabilities: { nativeRequestFence: 1, durableIdentityRetirement: 1 },
      async create(input) {
        const client = new NetworkClient({
          auth: input.auth,
          context: () => ({
            baseUrl: 'https://test.invalid',
            environmentId: 'development',
            moduleId: 'host',
            sessionId: String(input.identity.generation),
          }),
          transport: async () => ({ status: 200, headers: {}, bodyText: '{}' }),
        });
        return {
          client,
          async dispose() {
            trace.push(`network:dispose:${input.identity.accountId}`);
            client.dispose();
          },
        };
      },
      async retireIdentity(identity) {
        trace.push(
          `network:retire:${identity.accountId}:${identity.generation}`,
        );
      },
    },
    debug: {
      capabilities: { durableIdentityCleanup: 1 },
      async prepareIdentity(identity) {
        const records = await debugRecords();
        if (records === null) throw new Error('debug-bootstrap-not-proven');
        const key = JSON.stringify(identity),
          record = records.find((value) => value.key === key);
        if (record?.retired) throw new Error('debug-identity-retired');
        if (!record) records.push({ key, retired: false });
        await binding.writeTextAtomic(
          'staging/debug-registry-model.json',
          JSON.stringify(records),
        );
      },
      async closeIdentity(identity) {
        trace.push(`debug:close:${identity.accountId}:${identity.generation}`);
        if (failDebug) throw new Error('debug-storage-failed');
        let records = await debugRecords();
        const key = JSON.stringify(identity);
        if (records === null) {
          if (
            identity.accountId !== null ||
            identity.generation !== 0 ||
            (await binding.listChildren('installed/debug')).length ||
            (await binding.listChildren('pointers/debug')).length
          )
            throw new Error('debug-migration-required');
          records = [{ key, retired: false }];
        }
        const record = records.find((value) => value.key === key);
        if (!record) throw new Error('debug-mapping-required');
        record.retired = true;
        await binding.writeTextAtomic(
          'staging/debug-registry-model.json',
          JSON.stringify(records),
        );
      },
    },
    storage(identity) {
      return {
        binding: failMapping
          ? {
              ...binding,
              writeTextAtomic: async () => {
                throw new Error('disk-full');
              },
            }
          : binding,
        scope: {
          appId: 'test.app',
          environment: identity.environment,
          accountId: identity.accountId,
          moduleId: 'host-session',
        },
        schema: {
          dataClassification: 'non-sensitive',
          version: 1,
          validate: (data) => data as Record<string, never>,
        },
        digest: async (value) =>
          createHash('sha256').update(value).digest('hex'),
        id: randomUUID,
      };
    },
  };
  return {
    options,
    trace,
    binding,
    state: () => state,
    failDebug(value: boolean) {
      failDebug = value;
    },
    failMapping(value: boolean) {
      failMapping = value;
    },
    coldRealm() {
      state = {
        ...state,
        fence: { ...state.fence, realmId: `realm-${++sequence}` },
      };
    },
  };
}
const credentials = (): SessionSecrets => ({
  accessToken: 'test-token',
  refreshToken: 'test-refresh',
  expiresAt: Date.now() + 60_000,
});
function authenticatedIdentity(
  value: HostSessionIdentity,
): HostSessionIdentity & { accountId: string } {
  assert.notEqual(value.accountId, null);
  return value as HostSessionIdentity & { accountId: string };
}

test('required provider absent is rejected before native attach, never an ACK', async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    createHostSession({ ...f.options, network: undefined! }),
    /provider-unsupported/,
  );
  assert.equal(f.trace.length, 0);
});

test('Debug prepare is mandatory for anonymous preCommit and failure cannot commit a ready identity', async (t) => {
  const f = await fixture(t);
  f.options.debug.prepareIdentity = async () => {
    throw new Error('debug-persistent-mapping-write-failed');
  };
  await assert.rejects(createHostSession(f.options));
  assert.equal(f.trace.includes('native:commit'), false);
  assert.equal(f.state().phase, 'blocked');
});

test('real storage mapping precedes native commit; A→B disposes old QueryClient without touching B', async (t) => {
  const f = await fixture(t);
  const service = await createHostSession(f.options);
  t.after(() => service.dispose());
  await service.switchAccount('account-a', credentials());
  const a = service.resources();
  a.query.setQueryData(['private'], 'a');
  const store = await ScopedStorage.open(
    f.options.storage(authenticatedIdentity(a.identity)),
  );
  await store.set('value', 'a-secret-data');
  store.dispose();
  const oldTarget = await ScopedStorage.lookupSessionIdentity(
    f.options.storage(authenticatedIdentity(a.identity)),
    {
      installation: a.identity.installation,
      environment: a.identity.environment,
      accountId: 'account-a',
      generation: a.identity.generation,
    },
  );
  assert.ok(oldTarget.expectedEpoch);
  await service.switchAccount('account-b', credentials());
  const b = service.resources();
  b.query.setQueryData(['private'], 'b');
  assert.notEqual(a.query, b.query);
  assert.equal(a.query.getQueryData(['private']), undefined);
  assert.equal(a.signal.aborted, true);
  assert.throws(() => a.captureFence(), /host-session-stale/);
  assert.equal(b.query.getQueryData(['private']), 'b');
  const cleared = await ScopedStorage.open(
    f.options.storage(authenticatedIdentity(a.identity)),
  );
  assert.equal(await cleared.get('value'), undefined);
  cleared.dispose();
  // Replay exact old receipt cannot clear a new epoch.
  const newer = await ScopedStorage.open(
    f.options.storage(authenticatedIdentity(a.identity)),
  );
  await newer.set('value', 'new-a-data');
  newer.dispose();
  await ScopedStorage.clearAccountTransaction(
    f.options.storage(authenticatedIdentity(a.identity)),
    oldTarget,
  );
  const retained = await ScopedStorage.open(
    f.options.storage(authenticatedIdentity(a.identity)),
  );
  assert.equal(await retained.get('value'), 'new-a-data');
  retained.dispose();
  assert.ok(
    f.trace.includes(`image:retire:account-a:${a.identity.generation}`),
  );
});

test('late mutation and cancelled query cannot publish into next identity', async (t) => {
  const f = await fixture(t),
    service = await createHostSession(f.options);
  t.after(() => service.dispose());
  await service.switchAccount('account-a', credentials());
  const a = service.resources();
  let finish!: (value: string) => void;
  const result = service.runMutation(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const rejected = assert.rejects(result, /stale-mutation/);
  let finishQuery!: (value: string) => void;
  const pendingQuery = a.query.fetchQuery({
    queryKey: ['late'],
    queryFn: () =>
      new Promise<string>((resolve) => {
        finishQuery = resolve;
      }),
  });
  const queryRejected = assert.rejects(pendingQuery);
  await service.switchAccount('account-b', credentials());
  finish('old-mutation');
  finishQuery('old-query');
  await rejected;
  await queryRejected;
  assert.equal(service.resources().query.getQueryData(['late']), undefined);
  assert.equal(a.query.getQueryData(['late']), undefined);
});

test('mapping write failure cannot commit credentials; cleanup failure cannot ACK', async (t) => {
  const f = await fixture(t),
    service = await createHostSession(f.options);
  t.after(() => service.dispose());
  f.failMapping(true);
  const before = f.trace.filter((value) => value === 'native:commit').length;
  await assert.rejects(service.switchAccount('account-a', credentials()));
  assert.equal(
    f.trace.filter((value) => value === 'native:commit').length,
    before,
  );
  assert.equal(f.state().phase, 'blocked');
  assert.throws(() => service.resources(), /admission-closed/);
  f.failMapping(false);
  f.failDebug(true);
  const acks = f.trace.filter(
    (value) => value === 'native:acknowledgeCleanup',
  ).length;
  await assert.rejects(service.restore());
  assert.equal(
    f.trace.filter((value) => value === 'native:acknowledgeCleanup').length,
    acks,
  );
});

test('cold realm resumes exact old identity cleanup and restores validated account at a new generation', async (t) => {
  const f = await fixture(t),
    first = await createHostSession(f.options);
  await first.switchAccount('account-a', credentials());
  const old = first.resources().identity;
  await first.dispose();
  f.coldRealm();
  const next = await createHostSession(f.options);
  t.after(() => next.dispose());
  assert.equal(next.snapshot().session.accountId, 'account-a');
  assert.ok(next.snapshot().session.fence.generation > old.generation);
  assert.ok(f.trace.includes(`network:retire:account-a:${old.generation}`));
  assert.ok(f.trace.includes(`debug:close:account-a:${old.generation}`));
  assert.ok(f.trace.includes(`image:retire:account-a:${old.generation}`));
  await next.logout();
  assert.equal(next.snapshot().session.phase, 'anonymous');
});

test('real HTTP auth provider validation is awaited before commit; expired credentials stay blocked', async (t) => {
  const f = await fixture(t);
  let validations = 0;
  const server = createServer((request, response) => {
    assert.equal(request.url, '/validate');
    validations++;
    response.setHeader('content-type', 'application/json');
    response.end(
      JSON.stringify({
        accessToken: 'http-validated',
        expiresAt: Date.now() + 60_000,
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  f.options.authProvider = {
    async validate(input) {
      return (await (
        await fetch(`http://127.0.0.1:${address.port}/validate`, {
          signal: input.signal,
        })
      ).json()) as SessionSecrets;
    },
    async refresh() {
      throw new Error('not-used');
    },
  };
  const service = await createHostSession(f.options);
  t.after(() => service.dispose());
  await service.switchAccount('account-a', credentials());
  assert.equal(validations, 1);
  assert.equal(service.snapshot().status, 'ready');
  f.options.authProvider.validate = async () => ({
    accessToken: 'expired',
    expiresAt: 1,
  });
  await assert.rejects(service.switchAccount('account-b', credentials()));
  assert.equal(service.snapshot().status, 'blocked');
});

test('refresh is single flight and a revision change preserves this identity QueryClient', async (t) => {
  const f = await fixture(t);
  let calls = 0;
  f.options.authProvider.refresh = async (input) => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 15));
    return { ...input.credentials, accessToken: 'next-token' };
  };
  let nativeFence: (() => unknown) | undefined;
  const create = f.options.network.create;
  f.options.network.create = async (input) => {
    nativeFence = input.captureFence;
    return create(input);
  };
  const service = await createHostSession(f.options);
  t.after(() => service.dispose());
  await service.switchAccount('account-a', credentials());
  const old = service.resources();
  const revision = service.snapshot().session.fence.revision;
  await Promise.all([service.refresh(), service.refresh()]);
  assert.equal(calls, 1);
  assert.equal(service.resources().query, old.query);
  assert.ok(service.snapshot().session.fence.revision > revision);
  assert.deepEqual(nativeFence!(), service.snapshot().session.fence);
});

test('late network factory after timeout is disposed and cannot return a ready host', async (t) => {
  const f = await fixture(t);
  let finish!: (
    value: Awaited<ReturnType<HostSessionOptions['network']['create']>>,
  ) => void;
  let disposals = 0;
  f.options.network.create = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  // Real FS/OS-lock cleanup must finish before this deliberately stalled factory.
  // A 60ms shared deadline conflated the cleanup domain with the behavior under test on a busy builder.
  f.options.timeoutMs = 1000;
  await assert.rejects(createHostSession(f.options), /host-session-timeout/);
  finish({
    client: new NetworkClient({
      context: () => {
        throw new Error('must-not-run');
      },
      transport: async () => {
        throw new Error('must-not-run');
      },
    }),
    async dispose() {
      disposals++;
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(disposals, 1);
});

test('abort during native attach prevents restore and every cleanup ACK', async (t) => {
  const f = await fixture(t),
    controller = new AbortController();
  let finish!: (value: PublicSessionV2) => void;
  f.options.native.attach = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  f.options.signal = controller.signal;
  const pending = createHostSession(f.options);
  const rejected = assert.rejects(pending, /host-session-disposed/);
  while (!finish) await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  finish(f.state());
  await rejected;
  assert.equal(f.trace.length, 0);
});

test('cold legacy missing mapping blocks instead of capturing the current epoch', async (t) => {
  const f = await fixture(t),
    first = await createHostSession(f.options);
  await first.switchAccount('account-a', credentials());
  await first.dispose();
  // Isolated test ledger: reproduce an old version without registered mappings.
  // No production/native metadata, installation, key, or watermark is touched.
  for (const child of await f.binding.listChildren(
    'pointers/storage-accounts',
  )) {
    const file = `pointers/storage-accounts/${child.name}`;
    const raw = await f.binding.readText(file);
    assert.ok(raw);
    const account = JSON.parse(raw);
    account.identityTargets = {};
    await f.binding.writeTextAtomic(file, JSON.stringify(account));
  }
  f.coldRealm();
  const acknowledgements = f.trace.filter(
    (value) => value === 'native:acknowledgeCleanup',
  ).length;
  await assert.rejects(createHostSession(f.options), /cleanup-failed/);
  assert.equal(
    f.trace.filter((value) => value === 'native:acknowledgeCleanup').length,
    acknowledgements,
  );
  assert.equal(f.state().phase, 'blocked');
});

test('native-driven expiry retires private resources and creates a fresh anonymous QueryClient', async (t) => {
  const f = await fixture(t),
    service = await createHostSession(f.options);
  t.after(() => service.dispose());
  await service.switchAccount('account-a', {
    ...credentials(),
    expiresAt: Date.now() + 600,
  });
  const old = service.resources();
  old.query.setQueryData(['private'], 'a');
  const deadline = Date.now() + 4000;
  while (
    !(
      service.snapshot().status === 'ready' &&
      service.snapshot().session.phase === 'anonymous'
    )
  ) {
    if (Date.now() > deadline) throw new Error('expiry-not-settled');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(old.signal.aborted, true);
  assert.equal(old.query.getQueryData(['private']), undefined);
  assert.notEqual(service.resources().query, old.query);
});

/** Strict native bridge producer model around existing persisted fixture state;
 * actual factory/provider/Query/ScopedStorage code is exercised, no native claim. */
async function platformFixture(t: TestContext) {
  const f = await fixture(t),
    requests: Parameters<NativeFencedNetworkBinding['requestFenced']>[0][] = [];
  const debug: NativeDebugIdentityBinding = {
    getIdentityCapabilities: async () => ({
      protocolVersion: 2,
      durableIdentityCleanup: true,
      sessionFence: true,
      legacyInventory: true,
    }),
    async prepareIdentity(input) {
      await f.options.debug.prepareIdentity(
        input.identity,
        input.fence,
        new AbortController().signal,
      );
      return {
        protocolVersion: 2,
        identity: input.identity,
        status: 'prepared',
      };
    },
    async beginIdentityCleanup(input) {
      await f.binding.writeTextAtomic(
        'staging/platform-debug-pending.json',
        JSON.stringify(input.identity),
      );
      return { ...input, status: 'pending' };
    },
    async completeIdentityCleanup(input) {
      assert.deepEqual(
        JSON.parse(
          (await f.binding.readText('staging/platform-debug-pending.json'))!,
        ),
        input.identity,
      );
      await f.options.debug.closeIdentity(
        input.identity,
        new AbortController().signal,
      );
      return { ...input, status: 'completed' };
    },
    // The factory lifecycle does not create Debug sessions. Producer operations
    // intentionally reject unless explicitly configured rather than fake success.
    registerIdentitySession: async () => {
      throw new Error('model-debug-session-not-configured');
    },
    registerIdentityStage: async () => {
      throw new Error('model-debug-stage-not-configured');
    },
    registerIdentityRepair: async () => {
      throw new Error('model-debug-repair-not-configured');
    },
    markIdentityExecuting: async () => {
      throw new Error('model-debug-realm-not-configured');
    },
    clearIdentityHandoff: async () => {
      throw new Error('model-debug-clear-not-configured');
    },
    registerIdentityHandoff: async () => {
      throw new Error('model-debug-handoff-not-configured');
    },
    consumeIdentityHandoff: async () => {
      throw new Error('model-debug-escrow-not-configured');
    },
  };
  const network: NativeFencedNetworkBinding = {
    getCapabilities: async () => ({
      protocolVersion: 2,
      nativeRequestFence: true,
      durableIdentityRetirement: true,
      credentialInjection: 'native',
    }),
    async requestFenced(input) {
      assert.deepEqual(input.fence, f.state().fence);
      assert.equal(input.identity.accountId, f.state().accountId);
      assert.equal(
        Object.keys(input.headers).some(
          (key) => key.toLowerCase() === 'authorization',
        ),
        false,
      );
      requests.push(input);
      return {
        requestId: input.requestId,
        status: 200,
        headers: {},
        bodyText: '{"native":"model"}',
      };
    },
    async retireIdentity(input) {
      await f.options.network.retireIdentity(
        input.identity,
        new AbortController().signal,
      );
      return { ...input, status: 'retired' };
    },
    async cancel() {
      return true;
    },
    async cancelScope() {
      return 0;
    },
  };
  const abort = new AbortController();
  const options = {
    appId: f.options.appId,
    authProvider: f.options.authProvider,
    baseUrl: 'https://api.test/',
    bootId: f.options.bootId,
    environment: f.options.environment,
    internalHost: false,
    native: {
      debug,
      files: f.binding,
      images: f.options.images,
      network,
      security: {
        sha256: async (value: string) =>
          createHash('sha256').update(value).digest('hex'),
      },
      session: f.options.native,
    },
    operationId: () => f.options.operationId(),
    signal: abort.signal,
  };
  return { ...f, options, requests, abort };
}
test('platform factory composes strict providers, real Query/identity FS and refreshed native fences', async (t) => {
  const f = await platformFixture(t),
    host = await createNativeHostSession(f.options);
  t.after(() => host.dispose());
  assert.equal(host.snapshot().status, 'ready');
  await host.switchAccount('account-a', credentials());
  const a = host.legacyResources();
  a.query.setQueryData(['private'], 'a');
  await a.network.request({ path: 'profile' }).promise;
  const revision = f.requests.at(-1)!.fence.revision;
  await host.refresh();
  await a.network.request({ path: 'profile' }).promise;
  assert.ok(f.requests.at(-1)!.fence.revision > revision);
  await host.switchAccount('account-b', credentials());
  assert.equal(a.query.getQueryData(['private']), undefined);
  assert.notEqual(host.legacyResources().query, a.query);
  assert.equal(f.requests[0].authentication, 'native-session');
});
test('platform factory rejects legacy Network/Debug and external HTTP before native attach', async (t) => {
  const f = await platformFixture(t);
  for (const baseUrl of [
    'http://public.test/',
    'http://127.0.0.1/',
    'https://user:secret@api.test/',
    'https://api.test/?token=x',
  ])
    await assert.rejects(
      createNativeHostSession({ ...f.options, baseUrl }),
      /endpoint-rejected/,
    );
  assert.equal(f.trace.length, 0);
  await assert.rejects(
    createNativeHostSession({
      ...f.options,
      native: {
        ...f.options.native,
        network: {
          ...f.options.native.network,
          getCapabilities: async () => ({ protocolVersion: 1 }),
        },
      },
    }),
  );
  await assert.rejects(
    createNativeHostSession({
      ...f.options,
      native: {
        ...f.options.native,
        debug: {
          ...f.options.native.debug,
          registerIdentityRepair: undefined!,
        },
      },
    }),
    /unsupported/,
  );
  assert.equal(f.trace.length, 0);
  const internal = await createNativeHostSession({
    ...f.options,
    internalHost: true,
    baseUrl: 'http://127.0.0.1:8080/',
  });
  await internal.dispose();
});
test('platform cancellation before attach or after capability observer cannot create a ready Host', async (t) => {
  const f = await platformFixture(t);
  f.abort.abort();
  await assert.rejects(createNativeHostSession(f.options), /cancelled/);
  assert.equal(f.trace.length, 0);
  const g = await platformFixture(t);
  g.options.native.debug.getIdentityCapabilities = async () => {
    g.abort.abort();
    return {
      protocolVersion: 2,
      durableIdentityCleanup: true,
      sessionFence: true,
      legacyInventory: true,
    };
  };
  await assert.rejects(createNativeHostSession(g.options));
  assert.equal(g.trace.includes('native:commit'), false);
});
test('native resource protocol selects legacy explicitly even when the binary also exports V3 methods', async (t) => {
  const f = await platformFixture(t);
  const native = Object.assign(f.options.native.session, {
    resourceProtocol: 2,
    getLifecycleCapabilitiesV3: async () => {
      throw new Error('must not negotiate an explicitly disabled V3 build');
    },
  });
  const host = await createRuntimeHostSession({
    ...f.options,
    native: { ...f.options.native, session: native },
  });
  t.after(() => host.dispose());
  assert.equal(host.resourceProtocol, 2);
  assert.equal(host.snapshot().status, 'ready');
});
test('native V3 selection never falls back to a legacy attach when a V3 provider is absent', async (t) => {
  const f = await platformFixture(t);
  const native = Object.assign(f.options.native.session, {
    resourceProtocol: 3,
  });
  await assert.rejects(
    createRuntimeHostSession({
      ...f.options,
      native: { ...f.options.native, session: native },
    }),
    /network-v3-unavailable/,
  );
  assert.equal(
    f.trace.some(
      (value) => value === 'native:attach' || value === 'native:begin',
    ),
    false,
  );
});
test('Debug same-realm restart-required reaches Host snapshot and never acknowledges cleanup', async (t) => {
  const f = await fixture(t),
    host = await createHostSession(f.options);
  t.after(() => host.dispose());
  await host.switchAccount('account-a', credentials());
  const count = f.trace.filter((x) => x === 'native:acknowledgeCleanup').length;
  f.options.debug.closeIdentity = async () => {
    throw new SessionV2Error('restart-required');
  };
  await assert.rejects(
    host.switchAccount('account-b', credentials()),
    (error: unknown) =>
      error instanceof SessionV2Error && error.code === 'restart-required',
  );
  assert.equal(host.snapshot().error, 'restart-required');
  assert.equal(host.snapshot().session.cleanupPending, true);
  assert.equal(
    f.trace.filter((x) => x === 'native:acknowledgeCleanup').length,
    count,
  );
});

test('site admission sees one validated attach and blocks before any begin or tombstone; callback snapshot cannot mutate authority', async (t) => {
  const f = await fixture(t);
  let attached = 0,
    admitted = 0;
  const attach = f.options.native.attach;
  f.options.native.attach = async (input) => {
    attached++;
    return attach(input);
  };
  f.options.beforeRestore = async (state) => {
    admitted++;
    assert.equal(state.phase, 'anonymous');
    assert.equal(Object.isFrozen(state.fence), true);
    throw new Error('site-authentication-provider-required');
  };
  await assert.rejects(createHostSession(f.options), /provider-required/);
  assert.equal(attached, 1);
  assert.equal(admitted, 1);
  assert.deepEqual(f.trace, []);
  assert.equal(f.state().fence.generation, 0);
  const g = await fixture(t);
  g.options.beforeRestore = async () => {};
  const host = await createHostSession(g.options);
  assert.equal(host.snapshot().status, 'ready');
  await host.switchAccount('account-a', credentials());
  await host.dispose();
  const before = structuredClone(g.state());
  g.trace.length = 0;
  g.options.beforeRestore = (state) => {
    assert.equal(state.phase, 'authenticated');
    assert.equal(state.accountId, 'account-a');
    throw new Error('business-auth-provider-required');
  };
  await assert.rejects(createHostSession(g.options), /provider-required/);
  assert.deepEqual(g.state(), before);
  assert.deepEqual(g.trace, []);
});

// Same real filesystem/Query/HTTP producer fixture used by the legacy factory
// tests above. The production identity runtime must retain all cleanup barriers.
test('production runtime restores and switches identities without a debug controller factory', async (t) => {
  const f = await platformFixture(t);
  const host = await createRuntimeHostSession(f.options);
  t.after(() => host.dispose());
  assert.equal(host.snapshot().status, 'ready');
  await host.switchAccount('account-a', credentials());
  const first = host.legacyResources();
  first.query.setQueryData(['private'], 'account-a-only');
  await first.network.request({ path: 'profile' }).promise;
  const revision = f.requests.at(-1)!.fence.revision;
  await host.refresh();
  await first.network.request({ path: 'profile' }).promise;
  assert.ok(f.requests.at(-1)!.fence.revision > revision);
  const owner = new ModuleScope({
    moduleId: 'debug-host',
    sessionId: 'production-no-controller',
  });
  t.after(() => owner.dispose());
  const before = f.trace.slice();
  let debugCalls = 0;
  const forbidden = async (): Promise<never> => {
    debugCalls++;
    throw new Error('debug path called');
  };
  assert.throws(
    () =>
      host.debugRuntime.createController(
        first.identity,
        () => host.snapshot().session.fence,
        {
          host: {
            appId: f.options.appId,
            platform: 'android',
            runtimeId: 'runtime',
            sdkVersion: '1.0.0',
            enabled: true,
          },
          owner,
          trustedSessionOrigins: ['https://debug.test'],
          trustedArtifactOrigins: ['https://artifact.test'],
          fetchJson: forbidden,
          artifactBaseUrl: () => 'https://artifact.test/',
          install: forbidden,
          execute: forbidden,
          cleanup: forbidden,
          reload: forbidden,
        },
      ),
    /host-session-debug-controller-unavailable/,
  );
  assert.equal(debugCalls, 0);
  assert.deepEqual(f.trace, before);
  await host.switchAccount('account-b', credentials());
  assert.equal(first.query.getQueryData(['private']), undefined);
  assert.notEqual(host.legacyResources().query, first.query);
  assert.equal(f.requests[0].authentication, 'native-session');
  await host.logout();
  assert.equal(host.snapshot().session.accountId, null);
  assert.ok(
    f.trace.some((event) => event.startsWith('debug:close:account-a:')),
  );
  assert.ok(
    f.trace.some((event) => event.startsWith('debug:close:account-b:')),
  );
});
test('production runtime debug identity cleanup failure blocks the new account', async (t) => {
  const f = await platformFixture(t);
  const host = await createRuntimeHostSession(f.options);
  t.after(() => host.dispose());
  await host.switchAccount('account-a', credentials());
  f.options.native.debug.completeIdentityCleanup = async () => {
    throw new Error('native-cleanup-failed');
  };
  await assert.rejects(host.switchAccount('account-b', credentials()));
  assert.equal(host.snapshot().status, 'blocked');
  assert.notEqual(host.snapshot().session.accountId, 'account-b');
});
