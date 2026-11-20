import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/react-query';
import {
  LiteCoordinator,
  type NativeSessionLite,
  type LiteSnapshot,
} from '@foundation/session/lite';
import { createLiteHostSession } from '../src/foundation/host-session-lite.ts';
function fixture() {
  let snapshot: LiteSnapshot = {
    status: 'ready',
    installation: 'install',
    environment: 'development',
    generation: 0,
    accountId: null,
    expiresAt: null,
  };
  let realm = 0;
  const requests: unknown[] = [];
  const native: NativeSessionLite = {
    getCapabilities: async () => ({
      protocol: 4,
      platform: 'android',
      storeSchema: 4,
      singleProcess: true,
    }),
    open: async () => snapshot,
    getSnapshot: async () => snapshot,
    createRealm: async () => ({
      processNonce: 'process',
      realmId: String(++realm),
    }),
    closeRealm: async () => {},
    login: async () =>
      (snapshot = {
        ...snapshot,
        generation: snapshot.generation! + 1,
        accountId: 'account',
        expiresAt: Date.now() + 60000,
      }),
    logout: async () =>
      (snapshot = {
        ...snapshot,
        generation: snapshot.generation! + 1,
        accountId: null,
        expiresAt: null,
      }),
    switchEnvironment: async ({ environment }) =>
      (snapshot = {
        ...snapshot,
        environment,
        generation: snapshot.generation! + 1,
      }),
    refresh: async () => snapshot,
    storageGet: async () => null,
    storageSet: async () => true,
    cancelNetworkRequest: async () => true,
    networkRequest: async (input) => {
      requests.push(input);
      return {
        status: 200,
        body: '{"ok":true}',
        handle: null,
        bytes: 11,
        headers: { 'content-type': 'application/json' },
      };
    },
  };
  const debug = {
    commandLite: async () => {},
    fileLite: async () => {},
    evaluateLite: () => {
      throw Error('unused');
    },
    requestLite: async () => {},
    downloadLite: async () => {},
    cancelLite: async () => {},
  };
  return { native, debug, requests };
}
test('Lite host exposes a portable public snapshot and forwards NetworkClient policy to the single real native binding', async () => {
  const f = fixture(),
    coordinator = await LiteCoordinator.open(f.native, 'development'),
    query = new QueryClient();
  const host = createLiteHostSession(
    coordinator,
    query,
    'https://api.example/',
    f.debug,
  );
  assert.deepEqual(Object.keys(host.snapshot()).sort(), [
    'accountId',
    'environment',
    'expiresAt',
    'generation',
    'identityKey',
    'installation',
    'status',
  ]);
  const resources = host.resources();
  assert.equal(resources, host.resources());
  assert.equal('captureFence' in resources, false);
  const result = await resources.request({
    path: 'public',
    auth: false,
    headers: { Accept: 'application/json' },
    responseType: 'json',
  });
  assert.deepEqual(result.data, { ok: true });
  assert.equal(result.headers['content-type'], 'application/json');
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.requests[0], {
    realm: { processNonce: 'process', realmId: '1' },
    url: 'https://api.example/public',
    method: 'GET',
    body: null,
    headers: { accept: 'application/json' },
    authenticated: false,
    download: false,
    requestId: '1-1',
  });
  await host.dispose();
});
test('Lite host does not publish usable resources until a new realm is activated; old tickets and query data retire', async () => {
  const f = fixture(),
    coordinator = await LiteCoordinator.open(f.native, 'development'),
    query = new QueryClient(),
    host = createLiteHostSession(
      coordinator,
      query,
      'https://api.example/',
      f.debug,
    );
  const old = host.resources(),
    ticket = old.capture();
  query.setQueryData(['old'], 'secret');
  const states: string[] = [];
  host.subscribe(() => states.push(host.snapshot().status));
  await coordinator.login('account');
  assert.ok(states.includes('cleaning'));
  assert.equal(states.at(-1), 'ready');
  assert.equal(host.snapshot().accountId, 'account');
  assert.throws(() => old.assertCurrent(ticket));
  assert.notEqual(host.resources().identityKey, old.identityKey);
  assert.equal(query.getQueryData(['old']), undefined);
  await host.dispose();
});
test('Lite host never invents download integrity when the native transfer lacks its digest', async () => {
  const f = fixture(),
    coordinator = await LiteCoordinator.open(f.native, 'development'),
    host = createLiteHostSession(
      coordinator,
      new QueryClient(),
      'https://api.example/',
      f.debug,
    );
  await assert.rejects(
    host.resources().transfer({
      url: 'https://api.example/artifact',
      expectedSize: 11,
      signal: new AbortController().signal,
    }),
    /host-transfer-integrity-port-required/,
  );
  await host.dispose();
});
test('Lite host snapshot is referentially stable until identity changes (useSyncExternalStore contract)', async () => {
  const f = fixture(),
    coordinator = await LiteCoordinator.open(f.native, 'development'),
    host = createLiteHostSession(
      coordinator,
      new QueryClient(),
      'https://api.example/',
      f.debug,
    );
  const first = host.snapshot();
  assert.equal(host.snapshot(), first);
  assert.equal(host.snapshot(), first);
  await coordinator.login();
  await coordinator.logout();
  const next = host.snapshot();
  assert.notEqual(next, first);
  assert.equal(next.generation, first.generation! + 2);
  assert.equal(host.snapshot(), next);
  await host.dispose();
});
