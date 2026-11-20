jest.mock('@callstack/repack/client', () => ({
  ScriptManager: { shared: {} },
}));
const React = require('react');
const { act, create } = require('react-test-renderer');
const { QueryClient, useQueryClient } = require('@tanstack/react-query');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let mockTrace, mockSession, mockInitial, mockInternal, mockLateConfig;
const mockInfo = {
  appInfo: {
    appId: 'com.boilerplate',
    platform: 'android',
    runtimeId: 'android:sha256:' + 'a'.repeat(64),
    hostVersion: '1.0.0',
    buildId: '1',
    systemVersion: '1',
    apiVersion: '34',
    language: 'en',
    timeZone: 'UTC',
    screen: { width: 100, height: 100, scale: 1 },
    capabilities: [],
  },
  installationId: 'a'.repeat(32),
};
jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  Platform: { OS: 'android' },
  NativeEventEmitter: jest.fn(),
  NativeModules: {
    FoundationBoot: {},
    FoundationFiles: { acquireModuleLock: jest.fn() },
    FoundationSecurity: { seal: jest.fn() },
    FoundationNetwork: { request: jest.fn() },
    FoundationAppInfo: { getInfo: jest.fn() },
    FoundationLifecycle: { getSnapshot: jest.fn() },
    FoundationConnectivity: {},
    FoundationPermissions: { getStatus: jest.fn() },
    FoundationDebug: {
      getCapabilities: jest.fn(async () => ({ internalHost: mockInternal })),
    },
  },
}));
jest.mock('@foundation/app-info', () => ({
  createAppInfoProvider: jest.fn(() => ({ getInfo: async () => mockInfo })),
  readNativeRuntimeCompatibility: jest.fn(async () => ({
    runtimeId: 'android:sha256:' + 'b'.repeat(64),
  })),
}));
jest.mock('@foundation/boot', () => ({
  createNativeBoot: () => ({
    attach: async () => ({
      recoveryRequired: false,
      bootId: 'boot',
      hostFailures: 0,
      revision: 1,
    }),
    markHostReady: async () => {
      mockTrace.push('host-ready');
    },
  }),
}));
jest.mock('@foundation/connectivity', () => ({
  ConnectivityObserver: class {
    async start() {}
    dispose() {}
  },
}));
jest.mock('@foundation/lifecycle', () => ({
  LifecycleCoordinator: class {
    async start() {}
    dispose() {}
  },
}));
jest.mock('@foundation/permissions', () => ({
  PermissionProvider: class {
    async getStatus() {}
    dispose() {}
  },
}));
jest.mock('../src/foundation/host-session-platform', () => ({
  createNativeHostSession: jest.fn(async (options) => {
    mockTrace.push('session-attach');
    await options.beforeRestore?.(mockInitial);
    mockTrace.push('session-begin');
    mockTrace.push('debug-registry-bootstrap');
    mockSession = makeSession(mockInitial);
    return mockSession;
  }),
}));
jest.mock('../src/foundation/host-configuration', () => ({
  createNativeHostConfiguration: jest.fn(async (options) => {
    mockTrace.push('config-secure-write');
    const result = makeControl(options);
    if (mockLateConfig) {
      await mockLateConfig;
    }
    return result;
  }),
}));
jest.mock('../src/foundation/host-upgrade', () => ({
  createNativeHostUpgrade: jest.fn(async (options) => {
    mockTrace.push('upgrade-secure-write');
    return makeControl(options);
  }),
}));
jest.mock('../src/foundation/configFixture.json', () => ({
  ...jest.requireActual('../src/foundation/configFixture.json'),
  enabled: true,
}));
jest.mock('../src/foundation/upgradeFixture.json', () => ({
  ...jest.requireActual('../src/foundation/upgradeFixture.json'),
  enabled: true,
}));
const BootHost = require('../src/foundation/BootHost').default;
const { HostSiteProvider } = require('../src/foundation/HostSiteContext');
const { useHostServices } = require('../src/foundation/HostContext');
const { deriveHostProfile } = require('../src/foundation/host-site');
const {
  createNativeHostSession,
} = require('../src/foundation/host-session-platform');
const {
  createNativeHostConfiguration,
} = require('../src/foundation/host-configuration');
const { createNativeHostUpgrade } = require('../src/foundation/host-upgrade');
const config = require('../src/foundation/configFixture.json');
let controls, captured, query, mounts, tree;
function publicState(accountId = null, generation = 0, cleanupPending = false) {
  return {
    fence: {
      installation: 'install',
      bootId: 'boot',
      realmId: 'realm',
      environment: 'development',
      generation,
      revision: 1,
    },
    phase: accountId ? 'authenticated' : 'anonymous',
    accountId,
    cleanupPending,
    expiresAt: accountId ? Date.now() + 600000 : null,
  };
}
function makeControl(options) {
  const control = {
    closed: false,
    generation: options.generation,
    signal: options.signal,
    refresh: jest.fn(async () => {}),
    client: { refresh: jest.fn(async () => {}), canEnterModules: () => true },
    policy: { closed: false },
    dispose: jest.fn(async () => {
      control.closed = true;
      control.policy.closed = true;
    }),
  };
  options.signal.addEventListener(
    'abort',
    () => {
      control.closed = true;
      control.policy.closed = true;
    },
    { once: true },
  );
  controls.push(control);
  return control;
}
function makeSession(initial) {
  let state = {
    ...initial,
    fence: { ...initial.fence, generation: initial.fence.generation + 1 },
  };
  let status = 'ready',
    resource,
    snapshot;
  const listeners = new Set();
  const publish = () => {
    snapshot = {
      status,
      installation: state.fence.installation,
      environment: state.fence.environment,
      generation: state.fence.generation,
      accountId: state.accountId,
      expiresAt: state.expiresAt,
      identityKey: resource.identityKey,
    };
    for (const listener of listeners) listener();
  };
  const replace = () => {
    const controller = new AbortController(),
      client = new QueryClient();
    resource = {
      identity: {
        installation: state.fence.installation,
        environment: state.fence.environment,
        generation: state.fence.generation,
      },
      identityKey: JSON.stringify([state.accountId, state.fence.generation]),
      query: client,
      signal: controller.signal,
      controller,
    };
  };
  replace();
  publish();
  return {
    snapshot: () => snapshot,
    resources: () => resource,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: jest.fn(async () => {
      resource.controller.abort();
      resource.query.clear();
      status = 'disposed';
    }),
    transition() {
      resource.controller.abort();
      resource.query.clear();
      status = 'transitioning';
      publish();
    },
    complete(accountId) {
      state = publicState(accountId, state.fence.generation + 1);
      status = 'ready';
      replace();
      publish();
    },
    refresh() {
      state = {
        ...state,
        fence: { ...state.fence, revision: state.fence.revision + 1 },
      };
      publish();
    },
  };
}
function Child() {
  captured = useHostServices();
  query = useQueryClient();
  React.useEffect(() => {
    mounts++;
  }, []);
  return React.createElement('Child');
}
const site = () => ({
  environment: 'development',
  baseUrl: 'https://api.example/',
  authProvider: {
    validate: async () => {
      throw Error('test-provider-not-invoked');
    },
    refresh: async () => {
      throw Error('test-provider-not-invoked');
    },
  },
  configuration: {
    configuration: config,
    credentials: async () => {
      throw Error('test-credential-not-invoked');
    },
  },
});
async function tick() {
  await act(async () => {
    for (let n = 0; n < 40; n++) await Promise.resolve();
  });
}
async function render(profile, selectedSite) {
  await act(async () => {
    tree = create(
      React.createElement(
        HostSiteProvider,
        { profile, site: selectedSite },
        React.createElement(
          BootHost,
          { pollConfiguration: false },
          React.createElement(Child),
        ),
      ),
    );
  });
  await tick();
}
beforeEach(() => {
  delete require('react-native').NativeModules.FoundationSession;
  jest.clearAllMocks();
  mockTrace = [];
  mockInternal = true;
  mockInitial = publicState();
  mockSession = undefined;
  mockLateConfig = undefined;
  captured = undefined;
  controls = [];
  mounts = 0;
  tree = undefined;
});
test('Source3 bootstrap uses the installed descriptor instead of the internal fixture runtime ID', async () => {
  require('react-native').NativeModules.FoundationSession = {
    resourceProtocol: 3,
  };
  await render('internal-tools');
  const {
    createAppInfoProvider,
    readNativeRuntimeCompatibility,
  } = require('@foundation/app-info');
  expect(readNativeRuntimeCompatibility).toHaveBeenCalledWith(
    require('react-native').NativeModules.FoundationAppInfo,
    'android',
  );
  expect(createAppInfoProvider).toHaveBeenCalledWith(
    require('react-native').NativeModules.FoundationAppInfo,
    expect.objectContaining({ runtimeId: 'android:sha256:' + 'b'.repeat(64) }),
  );
});
test('Source3 native guest policy may recover a negative guest state without removing cleanup', async () => {
  require('react-native').NativeModules.FoundationSession = {
    resourceProtocol: 3,
    authenticationMode: 'anonymous-only',
  };
  mockInitial = { ...publicState(null, 1, true), phase: 'blocked' };
  await render('internal-tools');
  expect(mockTrace).toContain('session-begin');
  expect(createNativeHostSession).toHaveBeenCalledTimes(1);
});
afterEach(async () => {
  if (tree) await act(async () => tree.unmount());
});
test('profile derivation never accepts unguarded diagnostics or lets native flags bypass a configured business site', () => {
  expect(
    deriveHostProfile({
      internalNativeHost: true,
      diagnostic: 'session-network',
      sessionDiagnostic: false,
      requestedProfile: 'diagnostic-services',
    }),
  ).toBe('business');
  expect(
    deriveHostProfile({
      internalNativeHost: true,
      diagnostic: 'all',
      sessionDiagnostic: false,
      requestedProfile: 'diagnostic-producer',
    }),
  ).toBe('business');
  expect(
    deriveHostProfile({
      internalNativeHost: false,
      diagnostic: 'session-network',
      sessionDiagnostic: true,
    }),
  ).toBe('business');
  expect(
    deriveHostProfile({
      internalNativeHost: true,
      diagnostic: 'release',
      sessionDiagnostic: false,
    }),
  ).toBe('diagnostic-services');
  expect(
    deriveHostProfile({
      internalNativeHost: true,
      diagnostic: 'core',
      sessionDiagnostic: true,
    }),
  ).toBe('diagnostic-producer');
  expect(
    deriveHostProfile({
      internalNativeHost: true,
      diagnostic: 'all',
      sessionDiagnostic: false,
    }),
  ).toBe('internal-tools');
  expect(
    deriveHostProfile({
      internalNativeHost: true,
      diagnostic: 'session-network',
      sessionDiagnostic: true,
      requestedProfile: 'diagnostic-producer',
      siteConfigured: true,
    }),
  ).toBe('business');
  expect(
    deriveHostProfile({
      internalNativeHost: true,
      diagnostic: 'all',
      sessionDiagnostic: false,
      requestedProfile: { toString: () => 'internal-tools' },
    }),
  ).toBe('business');
});
test('unconfigured business blocks before any Session attach or secure control-plane writer', async () => {
  await render('business');
  expect(captured).toBeUndefined();
  expect(createNativeHostSession).not.toHaveBeenCalled();
  expect(createNativeHostConfiguration).not.toHaveBeenCalled();
  expect(mockTrace).not.toContain('upgrade-secure-write');
  expect(JSON.stringify(tree.toJSON())).toContain('host-site-unconfigured');
});
test('internal formal anonymous bootstrap completes Debug registry before opaque configuration/upgrade writes and owns its Query', async () => {
  await render('internal-tools');
  expect(captured.sessionRequired).toBe(true);
  expect(captured.session).toBe(mockSession);
  expect(createNativeHostSession).toHaveBeenCalledTimes(1);
  expect(query).toBe(mockSession.resources().query);
  expect(mockTrace.indexOf('debug-registry-bootstrap')).toBeLessThan(
    mockTrace.indexOf('config-secure-write'),
  );
  expect(mockTrace.indexOf('debug-registry-bootstrap')).toBeLessThan(
    mockTrace.indexOf('upgrade-secure-write'),
  );
  expect(createNativeHostConfiguration.mock.calls[0][0].generation).toBe(1);
});
test.each([
  publicState('A', 8),
  { ...publicState(null, 8, true), phase: 'blocked' },
])(
  'internal missing auth refuses existing credentials/cleanup before begin or writers',
  async (state) => {
    mockInitial = state;
    await render('internal-tools');
    expect(captured).toBeUndefined();
    expect(mockTrace).toEqual(['host-ready', 'session-attach']);
    expect(createNativeHostSession).toHaveBeenCalledTimes(1);
    expect(createNativeHostConfiguration).not.toHaveBeenCalled();
  },
);
test('producer keeps ownership of its own single attach; diagnostic services preserve actual configuration/upgrade wiring', async () => {
  await render('diagnostic-producer');
  expect(captured.sessionRequired).toBe(false);
  expect(captured.configuration).toBeUndefined();
  expect(createNativeHostSession).not.toHaveBeenCalled();
  expect(createNativeHostConfiguration).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
  tree = undefined;
  await render('diagnostic-services');
  expect(captured.configuration).toBeDefined();
  expect(captured.upgrade).toBeDefined();
  expect(createNativeHostSession).not.toHaveBeenCalled();
  expect(createNativeHostUpgrade).toHaveBeenCalledTimes(1);
});
test('internal diagnostics fail on a public native host or a configured business site', async () => {
  mockInternal = false;
  await render('diagnostic-services');
  expect(captured).toBeUndefined();
  expect(createNativeHostConfiguration).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
  tree = undefined;
  mockInternal = true;
  await render('diagnostic-producer', site());
  expect(captured).toBeUndefined();
  expect(createNativeHostSession).not.toHaveBeenCalled();
});
test('identity transition closes old gate before unmount; ready identity binds new Query/policy while refresh preserves the same admission', async () => {
  await render('business', site());
  const previousQuery = query,
    previousControl = controls[0],
    firstMounts = mounts;
  expect(captured.sessionRequired).toBe(true);
  expect(query).toBe(mockSession.resources().query);
  await act(async () => mockSession.refresh());
  await tick();
  expect(query).toBe(previousQuery);
  expect(mounts).toBe(firstMounts);
  expect(createNativeHostConfiguration).toHaveBeenCalledTimes(1);
  await act(async () => mockSession.transition());
  expect(previousControl.policy.closed).toBe(true);
  expect(tree.root.findAllByType('Child')).toHaveLength(0);
  await act(async () => mockSession.complete('B'));
  await tick();
  expect(query).not.toBe(previousQuery);
  expect(query).toBe(mockSession.resources().query);
  expect(controls[1].generation).toBe(2);
  expect(mounts).toBe(firstMounts + 1);
  expect(captured.sessionIdentityKey).toBe(mockSession.resources().identityKey);
});
test('late old identity control initialization is disposed and cannot poison the newer Session', async () => {
  let release;
  mockLateConfig = new Promise((resolve) => (release = resolve));
  await render('business', site());
  expect(mockSession).toBeDefined();
  expect(captured).toBeUndefined();
  await act(async () => mockSession.transition());
  mockLateConfig = undefined;
  await act(async () => mockSession.complete('B'));
  await tick();
  expect(captured.session).toBe(mockSession);
  await act(async () => release());
  await tick();
  expect(controls[0].closed).toBe(true);
  expect(controls[1].closed).toBe(false);
  expect(mockSession.dispose).not.toHaveBeenCalled();
  expect(captured.sessionIdentityKey).toBe(mockSession.resources().identityKey);
});
