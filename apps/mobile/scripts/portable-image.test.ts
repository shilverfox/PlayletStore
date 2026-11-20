import test from 'node:test';
import assert from 'node:assert/strict';
import { portableImageRequest } from '../src/foundation/portable-image.ts';
function fixture() {
  const ticket = {
    identity: {
      installation: 'install',
      environment: 'development' as const,
      generation: 1,
    },
    realm: { processNonce: 'process', realmId: 'realm' },
  };
  const controller = new AbortController();
  let current = true;
  const released: string[] = [],
    cancelled: string[] = [];
  const resources = {
    signal: controller.signal,
    capture: () => ticket,
    assertCurrent: () => {
      if (!current) throw Error('stale');
    },
  };
  const native = {
    portableImage: 1 as const,
    loadPortable: async (_: unknown) => ({ token: 'token' }),
    releasePortable: async (token: string) => {
      released.push(token);
    },
    cancelPortable: async (id: string) => {
      cancelled.push(id);
    },
  };
  const start = () =>
    portableImageRequest({
      native,
      resources,
      uri: 'https://image.example/public.png',
      public: true,
      requestId: 'image-1',
      moduleId: 'host-session',
    });
  return {
    native,
    resources,
    start,
    released,
    cancelled,
    controller,
    retire() {
      current = false;
    },
  };
}
test('portable image binds the actual identity and realm and releases its token on disposal', async () => {
  const f = fixture();
  let input: unknown;
  f.native.loadPortable = async (value) => {
    input = value;
    return { token: 'token' };
  };
  const r = f.start();
  assert.equal(await r.promise, 'token');
  assert.deepEqual(input, {
    moduleId: 'host-session',
    ticket: f.resources.capture(),
    uri: 'https://image.example/public.png',
    public: true,
    requestId: 'image-1',
  });
  r.dispose();
  assert.deepEqual(f.released, ['token']);
  assert.deepEqual(f.cancelled, ['image-1']);
});
test('portable image rejects a late realm result and releases the real native token', async () => {
  const f = fixture();
  let resolve!: (value: { token: string }) => void;
  f.native.loadPortable = () => new Promise((done) => (resolve = done));
  const r = f.start();
  f.retire();
  resolve({ token: 'late' });
  await assert.rejects(r.promise, /stale/);
  assert.deepEqual(f.released, ['late']);
  r.dispose();
});
test('portable image cancels physical work on identity invalidation and rejects its late result', async () => {
  const f = fixture();
  let resolve!: (value: { token: string }) => void;
  f.native.loadPortable = () => new Promise((done) => (resolve = done));
  const r = f.start();
  f.controller.abort();
  resolve({ token: 'late' });
  await assert.rejects(r.promise, /image-owner-ended/);
  assert.deepEqual(f.released, ['late']);
  assert.deepEqual(f.cancelled, ['image-1']);
});
test('portable image never falls back to an older provider', () => {
  const f = fixture();
  Object.assign(f.native, { portableImage: undefined });
  assert.throws(f.start, /image-portable-provider-required/);
});

import { createV3HostImagePort } from '../src/foundation/host-image-v3.ts';
test('retained iOS image producer forwards the real Source3 current and returns only a real token binding', async () => {
  const f = fixture();
  const ticket = f.resources.capture();
  const current = {
    identity: { ...ticket.identity, appId: 'binary.app', accountId: 'account' },
    fence: {
      installation: 'install',
      environment: 'development',
      generation: 1,
      bootId: 'process',
      realmId: 'realm',
      revision: 7,
    },
  };
  let loaded: Record<string, unknown> | undefined;
  const released: unknown[] = [];
  const source = {
    identity: current.identity,
    signal: f.resources.signal,
    captureCurrent: () => current,
  };
  const port = createV3HostImagePort(source as never, {
    getLifecycleCapabilitiesV3: async () => ({
      protocolVersion: 3,
      domain: 'image',
      coverageRetirement: 1,
      recoverableCommit: 1,
      nativeProducerGate: true,
    }),
    load: async (input) => {
      loaded = input;
      return { token: 'native-token' };
    },
    cancel: async () => true,
    release: async (input) => released.push(input),
  });
  assert.equal(port.presentation, 'controlled');
  const reply = await port.loadPortable({
    ticket,
    moduleId: 'host-session',
    requestId: 'ios-image',
    uri: 'https://image.example/public.png',
    public: true,
  });
  assert.equal(loaded?.current, current);
  assert.deepEqual(port.bindingFor!(reply.token), {
    moduleId: 'host-session',
    sessionId: 'realm',
    token: 'native-token',
    appId: 'binary.app',
    environment: 'development',
    accountId: 'account',
    accountGeneration: 1,
  });
  await port.releasePortable(reply.token);
  assert.deepEqual(released, [
    { moduleId: 'host-session', sessionId: 'realm', token: 'native-token' },
  ]);
});
test('retained iOS image producer rejects an ungranted native capability and never falls back', async () => {
  const f = fixture(),
    ticket = f.resources.capture();
  let calls = 0;
  const source = {
    identity: { ...ticket.identity, appId: 'binary.app', accountId: null },
    signal: f.resources.signal,
    captureCurrent: () => ({
      identity: { ...ticket.identity, appId: 'binary.app', accountId: null },
      fence: { bootId: 'process', realmId: 'realm' },
    }),
  };
  const port = createV3HostImagePort(source as never, {
    getLifecycleCapabilitiesV3: async () => ({ nativeProducerGate: false }),
    load: async () => {
      calls++;
      return { token: 'forbidden' };
    },
    cancel: async () => true,
    release: async () => true,
  });
  await assert.rejects(
    port.loadPortable({
      ticket,
      moduleId: 'host-session',
      requestId: 'ios-image',
      uri: 'https://image.example/public.png',
      public: true,
    }),
    /image-native-producer-required/,
  );
  assert.equal(calls, 0);
});
