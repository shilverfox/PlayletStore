const React = require('react');
const { act, create } = require('react-test-renderer');
const { createHash } = require('node:crypto');
const { QueryClient } = require('@tanstack/react-query');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
jest.mock('react-native', () => ({
  Text: 'Text',
  Platform: { OS: 'android' },
  NativeModules: {
    FoundationDebug: {
      getCapabilities: jest.fn(async () => ({ internalHost: true })),
    },
    FoundationSecurity: { sha256: jest.fn() },
    FoundationFiles: { writeTextAtomic: jest.fn(async () => {}) },
    FoundationSession: { attach: jest.fn(), execute: jest.fn() },
  },
}));
jest.mock('../src/foundation/HostContext', () => ({
  useHostServices: jest.fn(),
}));
const {
  NetworkClient,
} = require('../../../packages/foundation-network/src/index.ts');
const { hostSessionIdentityKey } = require('../src/foundation/host-session');
const {
  createManagedSessionObserver,
} = require('../src/foundation/managed-session-observer');
const ManagedSessionDiagnostics =
  require('../src/foundation/ManagedSessionDiagnostics').default;
const { useHostServices } = require('../src/foundation/HostContext');
const { NativeModules } = require('react-native');
const digest = async (text) => createHash('sha256').update(text).digest('hex');
function fixture() {
  const identity = {
    installation: 'install',
    appId: 'com.boilerplate',
    environment: 'development',
    accountId: null,
    generation: 1,
  };
  let publicState = {
    fence: {
      installation: 'install',
      bootId: 'boot',
      realmId: 'realm',
      environment: 'development',
      generation: 1,
      revision: 4,
    },
    phase: 'authenticated',
    accountId: 'account',
    expiresAt: Date.now() + 600000,
    cleanupPending: false,
  };
  let status = 'ready';
  const controller = new AbortController(),
    listeners = new Set();
  const query = new QueryClient();
  query.setQueryData(['private-cache'], 'private-query-data-not-for-report');
  const resource = {
    identity: {
      installation: identity.installation,
      environment: identity.environment,
      generation: identity.generation,
    },
    identityKey: hostSessionIdentityKey(identity),
    signal: controller.signal,
    query,
    network: new NetworkClient({
      context: () => ({}),
      transport: async () => {
        throw Error('unexpected-http');
      },
    }),
    request: async () => {
      throw Error('unexpected-http');
    },
    capture: () => ({
      identity: {
        installation: publicState.fence.installation,
        environment: publicState.fence.environment,
        generation: publicState.fence.generation,
      },
      realm: {
        processNonce: publicState.fence.bootId,
        realmId: publicState.fence.realmId,
      },
    }),
    assertCurrent(ticket) {
      if (JSON.stringify(ticket) !== JSON.stringify(this.capture()))
        throw Error('stale');
    },
  };
  const session = {
    snapshot: () => ({
      status,
      identityKey: resource.identityKey,
      installation: publicState.fence.installation,
      environment: publicState.fence.environment,
      generation: publicState.fence.generation,
      accountId: publicState.accountId,
      expiresAt: publicState.expiresAt,
      credentials: { accessToken: 'private-token-not-for-report' },
    }),
    resources: () => resource,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    restore: jest.fn(),
    refresh: jest.fn(),
    logout: jest.fn(),
    switchAccount: jest.fn(),
    dispose: jest.fn(),
  };
  const host = {
    profile: 'internal-tools',
    sessionRequired: true,
    sessionIdentityKey: resource.identityKey,
    session,
    appInfo: { appId: 'com.boilerplate' },
  };
  return {
    host,
    session,
    query,
    controller,
    listeners,
    refreshRevision() {
      publicState = {
        ...publicState,
        expiresAt: 12345678900000,
        fence: {
          ...publicState.fence,
          revision: publicState.fence.revision + 1,
        },
      };
      for (const listener of listeners) listener();
    },
    retire() {
      status = 'transitioning';
      controller.abort();
      for (const listener of listeners) listener();
    },
  };
}
beforeEach(() => {
  jest.clearAllMocks();
  NativeModules.FoundationDebug.getCapabilities.mockResolvedValue({
    internalHost: true,
  });
  NativeModules.FoundationSecurity.sha256.mockImplementation(digest);
});
test('managed report reads only public snapshots and never performs Session/Query/Image mutation or exposes private fields', async () => {
  const f = fixture(),
    writes = [],
    statuses = [];
  const observer = await createManagedSessionObserver({
    host: f.host,
    platform: 'android',
    internalNativeHost: true,
    digest,
    write: async (path, text) => {
      writes.push({ path, report: JSON.parse(text) });
    },
    onStatus: (value) => statuses.push(value),
  });
  await observer.settled();
  expect(writes[0].report.completed).toBe(true);
  expect(writes[0].report.snapshot.generation).toBe(1);
  expect(writes[0].report.boundaries.nativeCAS).toBe(false);
  expect(JSON.stringify(writes)).not.toContain('private-token-not-for-report');
  expect(JSON.stringify(writes)).not.toContain(
    'private-query-data-not-for-report',
  );
  expect(f.query.getQueryData(['private-cache'])).toBe(
    'private-query-data-not-for-report',
  );
  f.refreshRevision();
  await observer.settled();
  expect(writes[1].report.snapshot.expiresAt).toBe(12345678900000);
  expect(writes[1].path).not.toBe(writes[0].path);
  expect(writes[1].report.sequence).toBeGreaterThan(writes[0].report.sequence);
  await observer.dispose();
  for (const method of [
    'restore',
    'refresh',
    'logout',
    'switchAccount',
    'dispose',
  ])
    expect(f.session[method]).not.toHaveBeenCalled();
  expect(f.listeners.size).toBe(0);
  expect(statuses[0].phase).toBe('completed');
});
test('retirement while an earlier file write is held creates a separate blocked fact and cannot publish stale UI completion', async () => {
  const f = fixture(),
    writes = [],
    statuses = [];
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const observer = await createManagedSessionObserver({
    host: f.host,
    platform: 'ios',
    internalNativeHost: true,
    digest,
    write: async (path, text) => {
      writes.push({ path, report: JSON.parse(text) });
      if (writes.length === 1) await held;
    },
    onStatus: (value) => statuses.push(value),
  });
  await Promise.resolve();
  f.retire();
  release();
  await observer.settled();
  expect(writes.length).toBeGreaterThanOrEqual(2);
  expect(new Set(writes.map((w) => w.path)).size).toBe(writes.length);
  expect(writes.at(-1).report.phase).toBe('blocked');
  expect(writes.at(-1).report.snapshot.status).toBe('transitioning');
  expect(statuses.some((s) => s.phase === 'completed')).toBe(false);
  await observer.dispose();
});
test('raw diagnostic profiles and public native hosts cannot create an observer or write any report', async () => {
  const f = fixture(),
    write = jest.fn();
  for (const profile of [
    'business',
    'diagnostic-services',
    'diagnostic-producer',
  ])
    await expect(
      createManagedSessionObserver({
        host: { ...f.host, profile },
        platform: 'android',
        internalNativeHost: true,
        digest,
        write,
      }),
    ).rejects.toThrow();
  await expect(
    createManagedSessionObserver({
      host: f.host,
      platform: 'android',
      internalNativeHost: false,
      digest,
      write,
    }),
  ).rejects.toThrow();
  expect(write).not.toHaveBeenCalled();
});
test('component proves native internal capability and writes only observation files without a second attach', async () => {
  const f = fixture();
  useHostServices.mockReturnValue(f.host);
  let tree;
  await act(async () => {
    tree = create(React.createElement(ManagedSessionDiagnostics));
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
  expect(NativeModules.FoundationDebug.getCapabilities).toHaveBeenCalledTimes(
    1,
  );
  expect(NativeModules.FoundationFiles.writeTextAtomic).toHaveBeenCalled();
  expect(
    NativeModules.FoundationFiles.writeTextAtomic.mock.calls[0][0],
  ).toMatch(/^staging\/managed-session-[a-f0-9]{64}-\d+\.json$/);
  expect(NativeModules.FoundationSession.attach).not.toHaveBeenCalled();
  expect(NativeModules.FoundationSession.execute).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
});
