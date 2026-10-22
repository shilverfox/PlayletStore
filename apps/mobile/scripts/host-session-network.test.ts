import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  createFencedNativeSessionNetworkProvider,
  type NativeFencedNetworkBinding,
  type FencedNativeNetworkRequest,
} from '../src/foundation/host-session-network.ts';
import type { SessionFence } from '../../../packages/foundation-session/src/fenced-v2.ts';
import type {
  AuthProvider,
  AuthSnapshot,
} from '../../../packages/foundation-network/src/index.ts';
import {
  createFetchTransport,
  NetworkClient,
} from '../../../packages/foundation-network/src/index.ts';
import { createNativeNetworkTransport } from '../../../packages/foundation-native-network/src/index.ts';

const identity = {
  installation: 'installation',
  appId: 'test.app',
  environment: 'development' as const,
  accountId: 'account-a',
  generation: 4,
};
function fixture() {
  let fence: SessionFence = {
    installation: 'installation',
    bootId: 'boot',
    realmId: 'realm',
    environment: 'development',
    generation: 4,
    revision: 8,
  };
  const calls: FencedNativeNetworkRequest[] = [];
  const signal = new AbortController();
  const snapshot: AuthSnapshot = {
    generation: 4,
    scopeId: 'scope',
    nativeSession: true,
  };
  const auth: AuthProvider = {
    capture: () => snapshot,
    isCurrent: () => true,
    refresh: async () => {
      fence = { ...fence, revision: fence.revision + 2 };
      return snapshot;
    },
  };
  const binding: NativeFencedNetworkBinding = {
    async getCapabilities() {
      return {
        protocolVersion: 2,
        nativeRequestFence: true,
        durableIdentityRetirement: true,
        credentialInjection: 'native',
      };
    },
    async requestFenced(input) {
      calls.push(input);
      return {
        requestId: input.requestId,
        status: 200,
        headers: {},
        bodyText: '{}',
      };
    },
    async retireIdentity(input) {
      return { ...input, status: 'retired' };
    },
    async cancel() {
      return true;
    },
    async cancelScope() {
      return 0;
    },
  };
  const options = {
    appId: 'test.app',
    environment: 'development' as const,
    baseUrl: 'https://example.test/api/',
    digest: async (value: string) =>
      createHash('sha256').update(value).digest('hex'),
  };
  return {
    binding,
    options,
    calls,
    input: {
      identity,
      fence,
      captureFence: () => fence,
      auth,
      signal: signal.signal,
    },
    signal,
    revise() {
      fence = { ...fence, revision: fence.revision + 1 };
    },
  };
}

test('V2 absent or falsely advertising a legacy bridge fails before IO', async () => {
  const f = fixture();
  await assert.rejects(
    createFencedNativeSessionNetworkProvider(undefined!, f.options),
    /unsupported/,
  );
  f.binding.getCapabilities = async () => ({
    protocolVersion: 1,
    nativeRequestFence: false,
  });
  await assert.rejects(
    createFencedNativeSessionNetworkProvider(f.binding, f.options),
  );
  assert.equal(f.calls.length, 0);
});

test('native auth sends no JS token; auth:false retains exact identity/fence with authentication:none', async (t) => {
  const f = fixture(),
    provider = await createFencedNativeSessionNetworkProvider(
      f.binding,
      f.options,
    ),
    resource = await provider.create(f.input);
  t.after(() => resource.dispose());
  await resource.client.request({ path: 'private' }).promise;
  await resource.client.request({ path: 'public', auth: false }).promise;
  assert.equal(f.calls[0].authentication, 'native-session');
  assert.equal(f.calls[1].authentication, 'none');
  assert.deepEqual(f.calls[1].identity, identity);
  assert.deepEqual(f.calls[1].fence, f.input.captureFence());
  for (const call of f.calls) {
    assert.equal(
      Object.keys(call.headers).some(
        (key) => key.toLowerCase() === 'authorization',
      ),
      false,
    );
    assert.equal(Object.hasOwn(call, 'nativeSession'), false);
    assert.equal(Object.hasOwn(call, 'credentials'), false);
  }
  await assert.rejects(
    resource.client.request({
      path: 'private',
      headers: { Authorization: 'Bearer smuggled' },
    }).promise,
  );
  await assert.rejects(
    resource.client.request({
      path: 'public',
      auth: false,
      headers: { aUtHoRiZaTiOn: 'Bearer smuggled' },
    }).promise,
  );
  assert.equal(f.calls.length, 2);
});

test('401 refresh retries with current revision; a response from a changed fence is rejected', async (t) => {
  const f = fixture();
  f.binding.requestFenced = async (input) => {
    f.calls.push(input);
    return {
      requestId: input.requestId,
      status: f.calls.length === 1 ? 401 : 200,
      headers: {},
      bodyText: '{}',
    };
  };
  const provider = await createFencedNativeSessionNetworkProvider(
      f.binding,
      f.options,
    ),
    resource = await provider.create(f.input);
  t.after(() => resource.dispose());
  await resource.client.request({ path: 'private' }).promise;
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls[1].fence.revision > f.calls[0].fence.revision);
  f.binding.requestFenced = async (input) => {
    f.revise();
    return {
      requestId: input.requestId,
      status: 200,
      headers: {},
      bodyText: '{}',
    };
  };
  await assert.rejects(resource.client.request({ path: 'private' }).promise);
});

test('retirement requires exact receipt, no current-identity substitution or cancelled ACK', async () => {
  const f = fixture(),
    provider = await createFencedNativeSessionNetworkProvider(
      f.binding,
      f.options,
    );
  await provider.retireIdentity(identity, f.signal.signal);
  f.binding.retireIdentity = async (input) => ({
    ...input,
    identity: { ...identity, generation: identity.generation + 1 },
    status: 'retired',
  });
  await assert.rejects(
    provider.retireIdentity(identity, f.signal.signal),
    /retirement-mismatch/,
  );
  f.binding.retireIdentity = async (input) => {
    f.signal.abort();
    return { ...input, status: 'retired' };
  };
  await assert.rejects(
    provider.retireIdentity(identity, f.signal.signal),
    /cancelled/,
  );
});

test('fetch and legacy native transports reject native auth marker without IO', async () => {
  let io = 0;
  const request = {
    requestId: 'request',
    url: 'https://example.test',
    method: 'GET',
    headers: {},
    nativeSession: true as const,
  };
  const fetchTransport = createFetchTransport((async () => {
    io++;
    throw new Error('must-not-dispatch');
  }) as typeof fetch);
  await assert.rejects(fetchTransport(request, new AbortController().signal));
  const transport = createNativeNetworkTransport(
    {
      async request() {
        io++;
        throw new Error('must-not-dispatch');
      },
      async cancel() {
        return true;
      },
      async cancelScope() {
        return 0;
      },
    },
    { owner: () => ({ moduleId: 'host', sessionId: 'session' }) },
  );
  await assert.rejects(transport(request, new AbortController().signal));
  assert.equal(io, 0);
});

test('mixed native marker plus JS credential is rejected before transport', async () => {
  let io = 0;
  const snapshot = {
    generation: 1,
    scopeId: 'scope',
    nativeSession: true as const,
    authorization: 'Bearer forbidden',
  };
  const client = new NetworkClient({
    context: () => ({
      baseUrl: 'https://example.test',
      environmentId: 'development',
      moduleId: 'host',
      sessionId: 'scope',
    }),
    auth: {
      capture: () => snapshot,
      isCurrent: () => true,
      refresh: async () => snapshot,
    },
    transport: async () => {
      io++;
      return { status: 200, headers: {}, bodyText: '{}' };
    },
  });
  await assert.rejects(client.request({ path: '/' }).promise);
  assert.equal(io, 0);
  client.dispose();
});

test('native stale/retired/expired errors are terminal and never connection retried', async (t) => {
  for (const code of [
    'E_STALE_FENCE',
    'E_IDENTITY_RETIRED',
    'E_AUTH_REQUIRED',
    'E_SESSION_EXPIRED',
  ]) {
    const f = fixture();
    let calls = 0;
    f.binding.requestFenced = async () => {
      calls++;
      throw { code };
    };
    const provider = await createFencedNativeSessionNetworkProvider(
        f.binding,
        f.options,
      ),
      resource = await provider.create(f.input);
    t.after(() => resource.dispose());
    await assert.rejects(
      resource.client.request({
        path: 'private',
        retry: { maxRetries: 2, baseDelayMs: 1 },
      }).promise,
    );
    assert.equal(calls, 1);
  }
});

test('abort and explicit disposal share the pending native cancellation barrier', async () => {
  const f = fixture();
  let dispatch!: () => void;
  const dispatched = new Promise<void>((resolve) => {
    dispatch = resolve;
  });
  f.binding.requestFenced = () => {
    dispatch();
    return new Promise(() => {});
  };
  let release!: () => void;
  const nativeCancellation = new Promise<boolean>((resolve) => {
    release = () => resolve(true);
  });
  f.binding.cancel = () => nativeCancellation;
  const provider = await createFencedNativeSessionNetworkProvider(
      f.binding,
      f.options,
    ),
    resource = await provider.create(f.input);
  const task = resource.client.request({ path: 'private' });
  const cancelled = assert.rejects(task.promise);
  await dispatched;
  f.signal.abort();
  let disposed = false;
  const first = resource.dispose(),
    second = resource.dispose();
  assert.equal(first, second);
  void first.then(() => {
    disposed = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(disposed, false);
  release();
  await first;
  await cancelled;
  assert.equal(disposed, true);
});
