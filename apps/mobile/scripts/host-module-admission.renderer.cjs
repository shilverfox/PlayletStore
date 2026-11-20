const React = require('react');
const { act, create } = require('react-test-renderer');
const { QueryClient } = require('@tanstack/react-query');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let mockRemoteRenders = 0;
jest.mock('react-native', () => ({
  Text: 'Text',
  NativeModules: {
    FoundationDebug: {
      getCapabilities: jest.fn(async () => ({ internalHost: true })),
    },
  },
}));
jest.mock('../src/foundation/HostContext', () => ({
  useHostServices: jest.fn(),
}));
jest.mock('../src/foundation/PolicyRemoteFrame', () => ({
  __esModule: true,
  default: ({ Component, onFoundationReady }) =>
    React.createElement(Component, { onFoundationReady }),
}));
jest.mock(
  'demo_b/App',
  () => ({
    __esModule: true,
    default: function Remote({ onFoundationReady }) {
      mockRemoteRenders++;
      React.useEffect(() => {
        onFoundationReady('demo_b:v1');
      }, [onFoundationReady]);
      return React.createElement('Remote');
    },
  }),
  { virtual: true },
);
const {
  createHostModuleAdmission,
} = require('../src/foundation/host-module-admission');
const { hostSessionIdentityKey } = require('../src/foundation/host-session');
const {
  NetworkClient,
} = require('../../../packages/foundation-network/src/index.ts');
const { useHostServices } = require('../src/foundation/HostContext');
const { NativeModules } = require('react-native');
const StaticModuleHost = require('../src/foundation/StaticModuleHost').default;
const options = (kind) => ({ kind, internalNativeHost: true });
function fixture(profile = 'business') {
  let state = {
    fence: {
      installation: 'installation',
      bootId: 'boot-1',
      realmId: 'realm-1',
      environment: 'production',
      generation: 2,
      revision: 8,
    },
    accountId: 'A',
    expiresAt: Date.now() + 600000,
    cleanupPending: false,
    phase: 'authenticated',
  };
  let status = 'ready';
  const listeners = new Set(),
    controller = new AbortController();
  const identity = {
    installation: 'installation',
    appId: 'com.boilerplate',
    environment: 'production',
    accountId: 'A',
    generation: 2,
  };
  const key = hostSessionIdentityKey(identity);
  const resource = {
    identity: {
      installation: identity.installation,
      environment: identity.environment,
      generation: identity.generation,
    },
    identityKey: key,
    signal: controller.signal,
    query: new QueryClient(),
    network: new NetworkClient({
      context: () => ({}),
      transport: async () => {
        throw Error('no-test-io');
      },
    }),
    request: async () => {
      throw Error('unexpected-network');
    },
    capture: () => ({
      identity: {
        installation: state.fence.installation,
        environment: state.fence.environment,
        generation: state.fence.generation,
      },
      realm: { processNonce: state.fence.bootId, realmId: state.fence.realmId },
    }),
    assertCurrent(ticket) {
      if (JSON.stringify(ticket) !== JSON.stringify(this.capture()))
        throw Error('stale');
    },
  };
  const session = {
    snapshot: () => ({
      identityKey: hostSessionIdentityKey({
        ...identity,
        accountId: state.accountId,
        generation: state.fence.generation,
      }),
      status,
      installation: state.fence.installation,
      environment: state.fence.environment,
      generation: state.fence.generation,
      accountId: state.accountId,
      expiresAt: state.expiresAt,
    }),
    resources: () => resource,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const host = {
    profile,
    sessionRequired: true,
    sessionIdentityKey: key,
    session,
    appInfo: { appId: 'com.boilerplate' },
  };
  return {
    host,
    resource,
    session,
    controller,
    listeners,
    state: () => state,
    patch: (change) => {
      state = { ...state, ...change };
    },
    setStatus: (value) => (status = value),
    emit: () => {
      for (const listener of listeners) listener();
    },
    refresh: () => {
      state = {
        ...state,
        fence: { ...state.fence, revision: state.fence.revision + 1 },
      };
      for (const listener of listeners) listener();
    },
  };
}
function diagnostic() {
  return {
    profile: 'diagnostic-services',
    sessionRequired: false,
    appInfo: { appId: 'com.boilerplate' },
  };
}
function configuration() {
  let phase = 'reserved';
  const gate = {
    generation: 2,
    begin: jest.fn(() => ({})),
    checkpoint: jest.fn(),
    run: jest.fn(async (_permit, work) => work()),
    subscribe: jest.fn(() => () => {}),
    canRender: () => true,
    leaseSnapshot: () => ({ phase }),
    reserveMount: jest.fn(() => ({})),
    confirmMounted: jest.fn(() => {
      phase = 'running';
    }),
    release: jest.fn(),
    cancel: jest.fn(),
  };
  return { policy: gate, refresh: jest.fn(async () => {}) };
}
let tree;
async function tick() {
  await act(async () => {
    for (let i = 0; i < 15; i++) await Promise.resolve();
  });
}
async function render(host) {
  useHostServices.mockReturnValue(host);
  await act(async () => {
    tree = create(React.createElement(StaticModuleHost));
  });
  await tick();
}
beforeEach(() => {
  jest.clearAllMocks();
  tree = undefined;
  mockRemoteRenders = 0;
  NativeModules.FoundationDebug.getCapabilities.mockResolvedValue({
    internalHost: true,
  });
});
afterEach(async () => {
  if (tree) await act(async () => tree.unmount());
});
test('managed admission requires explicit context fields and complete live resources; legacy objects cannot fall through', () => {
  for (const patch of [
    { profile: undefined },
    { sessionRequired: undefined },
    { sessionRequired: false },
    { session: undefined },
    { sessionIdentityKey: undefined },
  ]) {
    const f = fixture();
    Object.assign(f.host, patch);
    expect(() =>
      createHostModuleAdmission(f.host, options('release')),
    ).toThrow();
  }
  for (const field of ['request', 'query', 'capture']) {
    const f = fixture();
    f.resource[field] = undefined;
    expect(() =>
      createHostModuleAdmission(f.host, options('release')),
    ).toThrow();
  }
});
test('business permits managed signed release/debug admission and always rejects unsigned static entry', () => {
  const f = fixture();
  expect(
    createHostModuleAdmission(f.host, {
      kind: 'release',
      internalNativeHost: false,
    }).mode,
  ).toBe('managed');
  expect(createHostModuleAdmission(f.host, options('debug')).identityKey).toBe(
    f.host.sessionIdentityKey,
  );
  expect(() => createHostModuleAdmission(f.host, options('static'))).toThrow(
    'host-static-distribution-forbidden',
  );
  expect(() =>
    createHostModuleAdmission(fixture('internal-tools').host, {
      kind: 'static',
      internalNativeHost: false,
    }),
  ).toThrow('host-module-internal-only');
});
test('only explicit native-internal diagnostic-services can use legacy consumers; producers and mixed contexts reject', () => {
  const host = diagnostic();
  const admitted = createHostModuleAdmission(host, options('static'));
  expect(admitted.mode).toBe('diagnostic-services');
  expect(admitted.captureTicket()).toBeUndefined();
  for (const patch of [
    { sessionRequired: undefined },
    { sessionRequired: true },
    { session: {} },
    { sessionIdentityKey: 'stale' },
    { profile: 'diagnostic-producer' },
  ])
    expect(() =>
      createHostModuleAdmission({ ...host, ...patch }, options('release')),
    ).toThrow();
  expect(() =>
    createHostModuleAdmission(host, {
      kind: 'static',
      internalNativeHost: false,
    }),
  ).toThrow();
  expect(() =>
    createHostModuleAdmission(
      { ...host, profile: undefined },
      options('release'),
    ),
  ).toThrow();
});
test('refresh keeps identity and realm; stale realm capture rejects', () => {
  const f = fixture(),
    admission = createHostModuleAdmission(f.host, options('release')),
    invalidated = jest.fn();
  const remove = admission.subscribe(invalidated),
    old = admission.captureTicket();
  f.refresh();
  expect(admission.captureTicket()).toEqual(old);
  expect(invalidated).not.toHaveBeenCalled();
  f.patch({ fence: { ...f.state().fence, realmId: 'retired' } });
  expect(() => admission.checkpoint()).toThrow('host-module-fence-stale');
  remove();
});
test.each(['accountId', 'appId', 'environment', 'generation', 'installation'])(
  'a foreign resource identity %s rejects even when its supplied key string lies',
  (field) => {
    const f = fixture();
    f.resource.identity[field] = field === 'generation' ? 3 : 'foreign';
    expect(() =>
      createHostModuleAdmission(f.host, options('release')),
    ).toThrow();
  },
);
test('old context cannot adopt another account, resource scope, boot or realm after admission', () => {
  for (const mutate of [
    (f) =>
      f.patch({ accountId: 'B', fence: { ...f.state().fence, generation: 3 } }),
    (f) => f.patch({ fence: { ...f.state().fence, bootId: 'another-boot' } }),
    (f) => f.patch({ fence: { ...f.state().fence, realmId: 'another-realm' } }),
    (f) => (f.resource.signal = new AbortController().signal),
    (f) => (f.resource.query = new QueryClient()),
  ]) {
    const f = fixture(),
      admission = createHostModuleAdmission(f.host, options('release'));
    mutate(f);
    expect(() => admission.checkpoint()).toThrow();
  }
});
test('transition, pending cleanup, expiry and abort deny late work; subscribers invalidate once and detach', () => {
  for (const mutate of [
    (f) => f.setStatus('transitioning'),
    (f) =>
      f.patch({
        phase: 'blocked',
        accountId: null,
        expiresAt: null,
        cleanupPending: true,
      }),
    (f) => f.patch({ expiresAt: Date.now() - 1 }),
    (f) => f.controller.abort(),
  ]) {
    const f = fixture(),
      admission = createHostModuleAdmission(f.host, options('release')),
      invalidated = jest.fn();
    const remove = admission.subscribe(invalidated);
    mutate(f);
    f.emit();
    f.emit();
    expect(() => admission.checkpoint()).toThrow();
    expect(invalidated).toHaveBeenCalledTimes(1);
    remove();
    expect(f.listeners.size).toBe(0);
  }
});
test('captureTicket cannot publish readiness changed during a synchronous capture', () => {
  const f = fixture(),
    admission = createHostModuleAdmission(f.host, options('release'));
  f.resource.capture = () => {
    f.patch({ phase: 'anonymous', accountId: null, expiresAt: null });
    return {
      identity: {
        installation: f.state().fence.installation,
        environment: f.state().fence.environment,
        generation: f.state().fence.generation,
      },
      realm: {
        processNonce: f.state().fence.bootId,
        realmId: f.state().fence.realmId,
      },
    };
  };
  expect(() => admission.checkpoint()).toThrow('host-module-fence-stale');
});
test('StaticModuleHost blocks business/legacy/producer before policy refresh or remote loading', async () => {
  for (const host of [
    fixture().host,
    { configuration: undefined },
    { ...diagnostic(), profile: 'diagnostic-producer' },
  ]) {
    host.configuration = configuration();
    await render(host);
    expect(host.configuration.refresh).not.toHaveBeenCalled();
    expect(host.configuration.policy.run).not.toHaveBeenCalled();
    expect(mockRemoteRenders).toBe(0);
    await act(async () => tree.unmount());
    tree = undefined;
  }
});
test('StaticModuleHost permits only guarded internal diagnostics and closes a managed static frame on Session transition', async () => {
  const f = fixture('internal-tools');
  f.host.configuration = configuration();
  await render(f.host);
  expect(tree.root.findAllByType('Remote')).toHaveLength(1);
  expect(f.listeners.size).toBe(1);
  await act(async () => {
    f.setStatus('transitioning');
    f.emit();
  });
  expect(tree.root.findAllByType('Remote')).toHaveLength(0);
  await act(async () => tree.unmount());
  tree = undefined;
  expect(f.listeners.size).toBe(0);
  const host = { ...diagnostic(), configuration: configuration() };
  await render(host);
  expect(tree.root.findAllByType('Remote')).toHaveLength(1);
});
test('changing legacy context to business cannot render the previous unsigned frame even once', async () => {
  const host = { ...diagnostic(), configuration: configuration() };
  await render(host);
  const renders = mockRemoteRenders;
  const next = fixture().host;
  next.configuration = host.configuration;
  useHostServices.mockReturnValue(next);
  await act(async () => tree.update(React.createElement(StaticModuleHost)));
  expect(mockRemoteRenders).toBe(renders);
  expect(tree.root.findAllByType('Remote')).toHaveLength(0);
});
test('late native capabilities cannot admit a retired Session or an unmounted host', async () => {
  const f = fixture('internal-tools');
  f.host.configuration = configuration();
  let release;
  NativeModules.FoundationDebug.getCapabilities.mockImplementation(
    () => new Promise((resolve) => (release = resolve)),
  );
  await render(f.host);
  f.setStatus('transitioning');
  await act(async () => release({ internalHost: true }));
  await tick();
  expect(f.host.configuration.refresh).not.toHaveBeenCalled();
});

test('a legacy refresh finishing after business context commit cannot start an unsigned import', async () => {
  let release;
  const config = configuration();
  config.refresh.mockImplementation(
    () => new Promise((resolve) => (release = resolve)),
  );
  const host = { ...diagnostic(), configuration: config };
  await render(host);
  const next = fixture().host;
  next.configuration = config;
  useHostServices.mockReturnValue(next);
  await act(async () => tree.update(React.createElement(StaticModuleHost)));
  await act(async () => release());
  await tick();
  expect(config.policy.run).not.toHaveBeenCalled();
  expect(mockRemoteRenders).toBe(0);
});
