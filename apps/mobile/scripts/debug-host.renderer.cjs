const React = require('react');
const { act, create } = require('react-test-renderer');
const { createHash } = require('node:crypto');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let mockHealthWait;
let mockServices,
  mockSessionDocument,
  mockEnvelope,
  mockTrace,
  mockInstallWait,
  mockReloadError,
  mockClearWait,
  mockConsumed,
  mockNative;
const mockDigest = (value) => createHash('sha256').update(value).digest('hex');
jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TextInput: 'TextInput',
  Pressable: 'Pressable',
  Platform: { OS: 'android' },
  Linking: {
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
    getInitialURL: jest.fn(async () => null),
  },
  NativeModules: {
    get FoundationDebug() {
      return mockNative;
    },
    FoundationNetwork: {
      download: jest.fn(async () => ({})),
      cancel: jest.fn(async () => true),
      cancelScope: jest.fn(async () => 0),
    },
    FoundationSecurity: {},
    FoundationFiles: {
      acquireModuleLock: jest.fn(async () => 'lock'),
      releaseModuleLock: jest.fn(async () => {}),
      mkdir: jest.fn(async () => {
        mockTrace.push('mkdir');
      }),
      removeTree: jest.fn(async () => {}),
      listChildren: jest.fn(async () => []),
      moveDirectory: jest.fn(async () => {}),
      readText: jest.fn(async () => null),
      writeTextAtomic: jest.fn(async () => {}),
      clearDebugNamespace: jest.fn(async () => {}),
      fileUrl: jest.fn(async (p) => p),
    },
  },
}));
jest.mock(
  '@callstack/repack/client',
  () => ({ ScriptManager: { shared: {} } }),
  { virtual: true },
);
jest.mock(
  '@module-federation/enhanced/runtime',
  () => ({
    loadRemote: jest.fn(async () => ({
      default: ({ onFoundationReady }) => {
        React.useEffect(
          () => onFoundationReady('demo_a:v1'),
          [onFoundationReady],
        );
        return React.createElement('Remote');
      },
      foundationModuleIdentity: 'demo_a:v1',
    })),
    registerPlugins: jest.fn(),
    registerRemotes: jest.fn(),
  }),
  { virtual: true },
);
jest.mock(
  'react-error-boundary',
  () => ({ ErrorBoundary: ({ children }) => children }),
  { virtual: true },
);
jest.mock('../src/foundation/HostContext', () => ({
  useHostServices: () => mockServices,
}));
jest.mock('../src/foundation/NativeDebugDiagnostics', () => ({
  __esModule: true,
  default: () => React.createElement('LegacyDiagnostic'),
}));
jest.mock('../src/foundation/host-session.ts', () => ({
  hostSessionIdentityKey: (i) =>
    JSON.stringify([
      i.installation,
      i.appId,
      i.environment,
      i.accountId,
      i.generation,
    ]),
}));
jest.mock('../../../packages/foundation-security/src/index.ts', () => ({
  createSecureStore: jest.fn(() => ({
    read: jest.fn(async () => null),
    write: jest.fn(async () => {}),
    delete: jest.fn(async () => {}),
  })),
  createNativeDigest: () => async (v) => mockDigest(v),
  createNativeFileInspector: () => ({ inspectFile: jest.fn() }),
  createNativeSignatureVerifier: () => ({ verify: jest.fn(async () => true) }),
}));
jest.mock('../../../packages/foundation-native-network/src/index.ts', () => ({
  createNativeNetworkTransport: jest.fn((_binding, options) => {
    const transport = jest.fn(async ({ url }, signal) => {
      mockTrace.push('http');
      if (signal.aborted) throw Error('aborted');
      return {
        status: 200,
        bodyText: JSON.stringify(
          url.includes(':9300') ? mockSessionDocument : mockEnvelope,
        ),
      };
    });
    transport.owner = options.owner();
    transport.dispose = jest.fn(async () =>
      mockTrace.push('transport-disposed'),
    );
    return transport;
  }),
}));
jest.mock(
  '../../../packages/foundation-native-network/src/download.ts',
  () => ({
    createNativeDownloader: jest.fn((_binding, options) => ({
      owner: options.owner(),
      dispose: jest.fn(async () => mockTrace.push('downloads-disposed')),
    })),
  }),
);
jest.mock(
  '../../../packages/foundation-module-runtime/src/portable-validator.ts',
  () => ({ createPortableManifestValidator: () => async (v) => v }),
);
jest.mock(
  '../../../packages/foundation-module-runtime/src/repack-local.ts',
  () => ({
    RepackLocalRuntime: class {
      async bind() {
        mockTrace.push('bind');
      }
    },
  }),
);
jest.mock('../../../packages/foundation-module-runtime/src/index.ts', () => ({
  ...jest.requireActual(
    '../../../packages/foundation-module-runtime/src/index.ts',
  ),
  ModuleInstaller: class {
    constructor(options) {
      this.storage = options.storage;
      mockTrace.push('installer');
    }
    async install(_artifact, _base, options) {
      const namespace = `debug/${options.debugSessionId}/demo_a`;
      await this.storage.withExclusiveLock(async () => {
        await this.storage.createStage(namespace, 'sha256:' + 'a'.repeat(64));
        if (mockInstallWait) await mockInstallWait.promise;
      });
      return namespace;
    }
    async beginLaunch() {
      return {
        manifest: mockEnvelope.manifest,
        artifactId: 'sha256:' + 'a'.repeat(64),
        launchGeneration: 1,
      };
    }
    async markHealthy() {
      mockTrace.push('healthy');
      if (mockHealthWait) await mockHealthWait.promise;
    }
    async cancelLaunch() {
      mockTrace.push('cancel-launch');
    }
  },
}));
const DebugHost = require('../src/foundation/DebugHost').default;
const {
  createDurableHostSessionDebugProvider,
} = require('../src/foundation/host-session-debug');
const {
  NativeDebugError,
} = require('../../../packages/foundation-native-debug/src/index.ts');
const { Linking, NativeModules } = require('react-native');
const security = require('../../../packages/foundation-security/src/index.ts');
const {
  createNativeNetworkTransport,
} = require('../../../packages/foundation-native-network/src/index.ts');
const fixture = require('../src/foundation/installationFixture.json');
const link =
  'foundation-debug://session?url=' +
  encodeURIComponent('http://127.0.0.1:9300/session/one');
let trees = [];
const flush = () => new Promise((resolve) => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function gate() {
  const listeners = new Set(),
    snapshot = { closed: false, disabledModules: [] };
  return {
    scopeKey: 'scope',
    generation: 1,
    begin: () => ({}),
    checkpoint: () => {},
    run: (_permit, work) => work(new AbortController().signal),
    reserveMount: () => ({}),
    canRender: () => true,
    leaseSnapshot: () => ({ phase: 'running' }),
    confirmMounted: () => {},
    cancel: () => {},
    release: () => {},
    snapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
async function services({
  handoff = null,
  profile = 'business',
  required = true,
} = {}) {
  const identity = {
      installation: 'install',
      appId: 'app',
      environment: 'development',
      accountId: 'A',
      generation: 1,
    },
    fence = {
      installation: 'install',
      bootId: 'boot',
      realmId: 'realm',
      environment: 'development',
      generation: 1,
      revision: 5,
    },
    abort = new AbortController(),
    listeners = new Set();
  mockConsumed = handoff;
  const receipt = (input, status) => ({
    protocolVersion: 2,
    identity: input.identity,
    status,
    ...(input.debugSessionId
      ? { debugSessionId: input.debugSessionId, namespace: input.namespace }
      : {}),
  });
  mockNative = {
    getCapabilities: jest.fn(async () => ({
      internalHost: true,
      scan: true,
      reload: true,
      cameraPermission: 'granted',
    })),
    scan: jest.fn(async () => link),
    reload: jest.fn(async () => {
      mockTrace.push('reload');
      if (mockReloadError) throw mockReloadError;
      return { accepted: true };
    }),
    cancel: jest.fn(async () => true),
    cancelScope: jest.fn(async (owner) => {
      mockTrace.push('debug-cancel');
      return 1;
    }),
    getIdentityCapabilities: jest.fn(async () => ({
      protocolVersion: 2,
      durableIdentityCleanup: true,
      sessionFence: true,
      legacyInventory: true,
    })),
    prepareIdentity: jest.fn(async (input) => {
      mockTrace.push('prepare');
      return receipt(input, 'prepared');
    }),
    registerIdentitySession: jest.fn(async (input) => {
      mockTrace.push('session-register');
      return receipt(input, 'registered');
    }),
    registerIdentityStage: jest.fn(async (input) => {
      mockTrace.push('stage-register');
      return { ...receipt(input, 'registered'), stage: input.stage };
    }),
    registerIdentityRepair: jest.fn(async (input) => ({
      ...receipt(input, 'registered'),
      journal: input.journal,
      stage: input.stage,
      target: input.target,
      quarantine: input.quarantine,
    })),
    markIdentityExecuting: jest.fn(async (input) => {
      mockTrace.push('mark-executing');
      return receipt(input, 'executing');
    }),
    registerIdentityHandoff: jest.fn(async (input) => {
      mockTrace.push('handoff-register');
      return receipt(input, 'registered');
    }),
    clearIdentityHandoff: jest.fn(async (input) => {
      mockTrace.push('handoff-clear');
      if (mockClearWait) await mockClearWait.promise;
      return receipt(input, 'cleared');
    }),
    consumeIdentityHandoff: jest.fn(async (input) => {
      mockTrace.push('consume');
      const selected = mockConsumed;
      mockConsumed = null;
      return {
        protocolVersion: 2,
        identity: input.identity,
        status: selected ? 'consumed' : 'empty',
        handoff: selected,
      };
    }),
    beginIdentityCleanup: jest.fn(async (input) => receipt(input, 'pending')),
    completeIdentityCleanup: jest.fn(async (input) =>
      receipt(input, 'completed'),
    ),
  };
  const runtime = await createDurableHostSessionDebugProvider(mockNative, {
    appId: 'app',
    environment: 'development',
  });
  const controllerCreate = jest.spyOn(runtime, 'createController'),
    beforeStage = jest.spyOn(runtime, 'beforeCreateStage'),
    beforeRepair = jest.spyOn(runtime, 'beforeCreateRepair');
  let snapshot = {
    status: 'ready',
    identityKey: JSON.stringify([
      identity.installation,
      identity.appId,
      identity.environment,
      identity.accountId,
      identity.generation,
    ]),
    session: {
      fence,
      phase: 'authenticated',
      accountId: 'A',
      expiresAt: Date.now() + 600000,
      cleanupPending: false,
    },
  };
  const resources = {
    query: { getQueryCache: () => ({}) },
    network: { request: async () => ({}) },
    identity,
    identityKey: JSON.stringify([
      identity.installation,
      identity.appId,
      identity.environment,
      identity.accountId,
      identity.generation,
    ]),
    signal: abort.signal,
    captureFence: () => {
      if (abort.signal.aborted || snapshot.status !== 'ready')
        throw Error('stale');
      return fence;
    },
  };
  const session = {
    debugRuntime: runtime,
    resources: () => resources,
    snapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const result = {
    appInfo: { appId: 'app' },
    profile,
    sessionRequired: required,
    session,
    sessionIdentityKey: resources.identityKey,
    configuration: { policy: gate() },
  };
  return {
    result,
    runtime,
    resources,
    abort,
    controllerCreate,
    beforeStage,
    beforeRepair,
    change(status) {
      snapshot = { ...snapshot, status };
      for (const listener of listeners) listener();
    },
    handoff: {
      debugSessionId: 'session-1',
      moduleId: 'demo_a',
      namespace: 'debug/session-1/demo_a',
      link,
      digest: mockDigest(link),
      expiresAt: mockSessionDocument.expiresAt,
    },
  };
}
async function mount() {
  let tree;
  await act(async () => {
    tree = create(
      React.createElement(DebugHost, null, React.createElement('Normal')),
    );
    await flush();
  });
  trees.push(tree);
  return tree;
}
function text(tree) {
  return JSON.stringify(tree.toJSON());
}
async function press(tree, label) {
  const target = tree.root
    .findAllByType('Pressable')
    .find((node) =>
      node.findAllByType('Text').some((t) => t.props.children === label),
    );
  expect(target).toBeDefined();
  await act(async () => {
    target.props.onPress();
    await flush();
  });
}
async function paste(tree, value = link) {
  await act(async () => {
    tree.root.findByType('TextInput').props.onChangeText(value);
  });
  await press(tree, 'Open module link');
}
beforeEach(() => {
  jest.clearAllMocks();
  mockTrace = [];
  mockInstallWait = undefined;
  mockHealthWait = undefined;
  mockReloadError = undefined;
  mockClearWait = undefined;
  delete globalThis.demo_a;
  Linking.getInitialURL.mockResolvedValue(null);
  mockSessionDocument = {
    schemaVersion: 1,
    sessionId: 'session-1',
    mode: 'bundle',
    appId: 'app',
    moduleId: 'demo_a',
    platform: 'android',
    runtimeId: fixture.android.host.runtimeId,
    sdkVersionRange: '*',
    expiresAt: Date.now() + 600000,
    entryRoute: 'App',
    artifactManifestUrl: 'http://localhost:9200/artifact/android',
  };
  mockEnvelope = {
    manifest: { moduleId: 'demo_a', routes: ['App'] },
    signature: {
      algorithm: 'ecdsa-p256-sha256',
      keyId: 'key',
      value: 'synthetic',
    },
  };
});
afterEach(async () => {
  mockInstallWait?.resolve();
  mockHealthWait?.resolve();
  mockClearWait?.resolve();
  await act(async () => {
    for (const tree of trees) tree.unmount();
    await flush();
  });
  trees = [];
});
test('managed host consumes native handoff once and uses the exact shared runtime, durable hooks and owner', async () => {
  const setup = await services();
  setup.handoff.expiresAt = mockSessionDocument.expiresAt;
  mockConsumed = setup.handoff;
  mockServices = setup.result;
  const tree = await mount();
  expect(setup.controllerCreate).toHaveBeenCalledTimes(1);
  expect(setup.beforeStage).toHaveBeenCalledTimes(1);
  expect(setup.beforeRepair).toHaveBeenCalledTimes(1);
  expect(mockNative.consumeIdentityHandoff).toHaveBeenCalledTimes(1);
  expect(mockNative.registerIdentitySession).toHaveBeenCalledTimes(1);
  expect(mockNative.registerIdentityStage).toHaveBeenCalledTimes(1);
  expect(mockNative.registerIdentityStage.mock.calls[0][0].stage).toMatch(
    /^staging\/modules-debug-v2-/,
  );
  expect(mockTrace.indexOf('stage-register')).toBeLessThan(
    mockTrace.indexOf('mkdir'),
  );
  expect(mockTrace.indexOf('mark-executing')).toBeLessThan(
    mockTrace.indexOf('bind'),
  );
  expect(mockNative.registerIdentitySession.mock.calls[0][0].owner).toEqual(
    createNativeNetworkTransport.mock.results[0].value.owner,
  );
  expect(text(tree)).toContain('Remote');
  expect(security.createSecureStore).not.toHaveBeenCalled();
  expect(
    NativeModules.FoundationFiles.clearDebugNamespace,
  ).not.toHaveBeenCalled();
});
test('OS initial URL stays visible without HTTP or automatic reload replay', async () => {
  const setup = await services();
  mockServices = setup.result;
  Linking.getInitialURL.mockResolvedValue(link);
  const tree = await mount();
  expect(tree.root.findByType('TextInput').props.value).toBe(link);
  expect(text(tree)).toContain('initial-link-ready');
  expect(mockTrace).not.toContain('http');
  expect(mockNative.reload).not.toHaveBeenCalled();
});
test('foreground paste registers exact native handoff before reload without legacy secure IO', async () => {
  const setup = await services();
  mockServices = setup.result;
  const tree = await mount();
  await paste(tree);
  expect(mockTrace.indexOf('handoff-register')).toBeLessThan(
    mockTrace.indexOf('reload'),
  );
  expect(mockNative.registerIdentityHandoff).toHaveBeenCalledTimes(1);
  expect(mockNative.clearIdentityHandoff).not.toHaveBeenCalled();
  expect(security.createSecureStore).not.toHaveBeenCalled();
  expect(mockNative.registerIdentityHandoff.mock.calls[0][0].owner).toEqual(
    createNativeNetworkTransport.mock.results[0].value.owner,
  );
});
test('normal unmount after accepted reload preserves encrypted handoff', async () => {
  const setup = await services();
  mockServices = setup.result;
  const tree = await mount();
  await paste(tree);
  await act(async () => tree.unmount());
  expect(mockNative.clearIdentityHandoff).not.toHaveBeenCalled();
});
test('confirmed native reload rejection clears only the exact pending handoff', async () => {
  const setup = await services();
  mockServices = setup.result;
  mockReloadError = new NativeDebugError('E_BACKGROUND');
  const tree = await mount();
  await paste(tree);
  expect(mockNative.clearIdentityHandoff).toHaveBeenCalledTimes(1);
  const input = mockNative.clearIdentityHandoff.mock.calls[0][0];
  expect(input.digest).toBe(mockDigest(link));
  expect(input).not.toHaveProperty('link');
  expect(input).not.toHaveProperty('expiresAt');
  expect(setup.resources.captureFence().revision).toBe(5);
});
test('unconfirmed clear stays pending, disables new opens and retries exact clear on explicit exit', async () => {
  const setup = await services();
  mockServices = setup.result;
  mockReloadError = new NativeDebugError('E_BACKGROUND');
  mockClearWait = deferred();
  const tree = await mount();
  await paste(tree);
  expect(text(tree)).toContain('pending handoff');
  expect(
    tree.root
      .findAllByType('Pressable')
      .find((p) =>
        p
          .findAllByType('Text')
          .some((t) => t.props.children === 'Open module link'),
      ).props.disabled,
  ).toBe(true);
  mockClearWait.reject(Error('write unknown'));
  await act(async () => {
    await flush();
  });
  mockClearWait = undefined;
  mockReloadError = undefined;
  await press(tree, 'Exit module debug');
  expect(mockNative.clearIdentityHandoff).toHaveBeenCalledTimes(2);
  expect(mockNative.reload).toHaveBeenCalledTimes(2);
});
test('identity abort immediately cancels the real owner and waits the tracked install mutation before native completed', async () => {
  const setup = await services();
  mockConsumed = setup.handoff;
  mockServices = setup.result;
  mockInstallWait = deferred();
  const tree = await mount();
  expect(mockTrace).toContain('mkdir');
  let closed = false;
  await act(async () => {
    setup.abort.abort();
    setup.change('transitioning');
    await flush();
  });
  expect(mockNative.cancelScope).toHaveBeenCalled();
  expect(mockTrace).toContain('downloads-disposed');
  expect(text(tree)).not.toContain('Remote');
  const closing = setup.runtime
    .closeIdentity(setup.resources.identity, new AbortController().signal)
    .then(() => (closed = true));
  await flush();
  expect(closed).toBe(false);
  expect(mockNative.completeIdentityCleanup).not.toHaveBeenCalled();
  mockInstallWait.resolve();
  await closing;
  expect(mockNative.completeIdentityCleanup).toHaveBeenCalledTimes(1);
});
test('producer and missing managed session cannot load a Remote or touch diagnostic secure storage', async () => {
  const setup = await services({ profile: 'diagnostic-producer' });
  mockServices = setup.result;
  const tree = await mount();
  expect(text(tree)).toContain('Normal');
  expect(setup.controllerCreate).not.toHaveBeenCalled();
  expect(mockNative.consumeIdentityHandoff).not.toHaveBeenCalled();
  expect(security.createSecureStore).not.toHaveBeenCalled();
});
test('managed QR scan uses the same real owner and automatically schedules the validated handoff', async () => {
  const setup = await services();
  mockServices = setup.result;
  const tree = await mount();
  await press(tree, 'Scan module QR');
  expect(mockNative.scan).toHaveBeenCalledTimes(1);
  expect(mockNative.registerIdentityHandoff).toHaveBeenCalledTimes(1);
  const scanned = mockNative.scan.mock.calls[0][0],
    handoff = mockNative.registerIdentityHandoff.mock.calls[0][0];
  expect({ moduleId: scanned.moduleId, sessionId: scanned.sessionId }).toEqual(
    handoff.owner,
  );
  expect(mockNative.reload).toHaveBeenCalledTimes(1);
});
test('refresh revision within the same identity keeps the original controller and consumes handoff once', async () => {
  const setup = await services();
  mockConsumed = setup.handoff;
  mockServices = setup.result;
  await mount();
  await act(async () => {
    setup.resources.captureFence().revision++;
    setup.change('ready');
    await flush();
  });
  expect(setup.controllerCreate).toHaveBeenCalledTimes(1);
  expect(mockNative.consumeIdentityHandoff).toHaveBeenCalledTimes(1);
});
test('explicit exit from executed managed remote requests a fresh realm without raw namespace cleanup or account mutation', async () => {
  const setup = await services();
  mockConsumed = setup.handoff;
  mockServices = setup.result;
  const tree = await mount();
  await press(tree, 'Exit module debug');
  expect(mockNative.reload).toHaveBeenCalledTimes(1);
  expect(mockNative.completeIdentityCleanup).not.toHaveBeenCalled();
  expect(mockNative.clearIdentityHandoff).not.toHaveBeenCalled();
  expect(
    NativeModules.FoundationFiles.clearDebugNamespace,
  ).not.toHaveBeenCalled();
  expect(setup.resources.captureFence().revision).toBe(5);
});
test('business host without its required native session remains closed before transport creation', async () => {
  const setup = await services();
  mockServices = { ...setup.result, session: undefined };
  const tree = await mount();
  expect(text(tree)).toContain('host-session-required');
  expect(mockTrace).not.toContain('http');
  expect(setup.controllerCreate).not.toHaveBeenCalled();
  expect(security.createSecureStore).not.toHaveBeenCalled();
});

test('identity retirement waits for the actual pending health write before native completion', async () => {
  const setup = await services();
  mockConsumed = setup.handoff;
  mockServices = setup.result;
  mockHealthWait = deferred();
  const tree = await mount();
  expect(mockTrace).toContain('healthy');
  await act(async () => {
    setup.abort.abort();
    setup.change('transitioning');
    await flush();
  });
  mockNative.completeIdentityCleanup.mockImplementation(async (input) => ({
    protocolVersion: 2,
    identity: input.identity,
    status: 'restart-required',
  }));
  let completed = false;
  const retiring = setup.runtime
    .closeIdentity(setup.resources.identity, new AbortController().signal)
    .then(
      () => {
        completed = true;
        return undefined;
      },
      (error) => {
        completed = true;
        return error;
      },
    );
  await flush();
  expect(completed).toBe(false);
  expect(mockNative.completeIdentityCleanup).not.toHaveBeenCalled();
  mockHealthWait.resolve();
  const failure = await retiring;
  expect(failure.code).toBe('restart-required');
  expect(mockNative.completeIdentityCleanup).toHaveBeenCalledTimes(1);
  expect(text(tree)).not.toContain('Remote');
});
test('native same-realm execution refusal remains restart-required and does not bind or mount a remote', async () => {
  const setup = await services();
  mockConsumed = setup.handoff;
  mockServices = setup.result;
  mockNative.markIdentityExecuting.mockRejectedValue({
    code: 'E_RESTART_REQUIRED',
  });
  const tree = await mount();
  expect(text(tree)).toContain('restart-required');
  expect(mockTrace).not.toContain('bind');
  expect(text(tree)).not.toContain('"Remote"');
  expect(mockNative.completeIdentityCleanup).not.toHaveBeenCalled();
});
