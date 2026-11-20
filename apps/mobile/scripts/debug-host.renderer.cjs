const React = require('react');
const { act, create } = require('react-test-renderer');
const { createHash } = require('node:crypto');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let mockHealthWait,
  mockV3Exercise = false,
  mockLoadHook,
  mockBoundURL,
  mockTransferWait,
  mockInstallerHost,
  mockLocalFiles,
  mockReloadWait;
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
    FoundationAppInfo: { getRuntimeCompatibility: jest.fn() },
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
  () => ({
    ScriptManager: {
      shared: {
        hooks: {
          load: (fn) => {
            mockLoadHook = fn;
          },
        },
      },
    },
  }),
  { virtual: true },
);
jest.mock(
  '@module-federation/enhanced/runtime',
  () => ({
    loadRemote: jest.fn(async () => {
      if (mockV3Exercise)
        await mockLoadHook({
          script: { locator: { url: mockBoundURL } },
          loadScript: async () => {
            throw Error('raw-loader-unexpected');
          },
        });
      return {
        default: ({ onFoundationReady }) => {
          React.useEffect(
            () => onFoundationReady('demo_a:v1'),
            [onFoundationReady],
          );
          return React.createElement('Remote');
        },
        foundationModuleIdentity: 'demo_a:v1',
      };
    }),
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
jest.mock('@foundation/security', () => ({
  createSecureStore: jest.fn(() => ({
    read: jest.fn(async () => null),
    write: jest.fn(async () => {}),
    delete: jest.fn(async () => {}),
  })),
  createNativeDigest: () => async (v) => mockDigest(v),
  createNativeFileInspector: () => ({ inspectFile: jest.fn() }),
  createNativeSignatureVerifier: () => ({ verify: jest.fn(async () => true) }),
}));
jest.mock('@foundation/native-network', () => ({
  createNativeDownloader: jest.fn((_binding, options) => ({
    owner: options.owner(),
    dispose: jest.fn(async () => mockTrace.push('downloads-disposed')),
  })),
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
jest.mock('@foundation/module-runtime/portable-validator', () => ({
  createPortableManifestValidator: () => async (v) => v,
}));
jest.mock('@foundation/module-runtime/repack-local', () => ({
  RepackLocalRuntime: class {
    constructor(options) {
      this.options = options;
      mockLocalFiles = options.files;
    }
    async bind(manifest, directory) {
      mockTrace.push('bind');
      if (mockV3Exercise)
        mockBoundURL = await this.options.files.fileUrl(
          `${directory}/${manifest.entry}`,
        );
    }
  },
}));
jest.mock('@foundation/module-runtime', () => ({
  ...jest.requireActual('@foundation/module-runtime'),
  ModuleInstaller: class {
    constructor(options) {
      mockInstallerHost = options.host;
      this.storage = options.storage;
      this.downloader = options.downloader;
      mockTrace.push('installer');
    }
    async install(_artifact, _base, options) {
      const namespace = `debug/${options.debugSessionId}/demo_a`;
      await this.storage.withExclusiveLock(async () => {
        const stage = await this.storage.createStage(
          namespace,
          'sha256:' + 'a'.repeat(64),
        );
        if (mockV3Exercise)
          await this.downloader.download({
            url: 'http://localhost:9100/android/demo_a/entry.bundle',
            destinationHandle: stage + '/entry.bundle',
            expectedSize: 16,
            signal: options.signal,
          });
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
const { NativeDebugError } = require('@foundation/native-debug');
const { Linking, NativeModules } = require('react-native');
const security = require('@foundation/security');
const { createNativeNetworkTransport } = require('@foundation/native-network');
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
  if(required) mockSessionDocument.runtimeId='android:sha256:'+'f'.repeat(64);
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
      if (mockReloadWait) await mockReloadWait.promise;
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
    installation: identity.installation,environment: identity.environment,generation: identity.generation,accountId:'A',expiresAt:Date.now()+600000,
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
  // Portable presentation port; retained V3 mechanism assertions below still exercise
  // their real durable adapter, rather than exposing those fields to DebugHost.
  resources.capture = () => {
    resources.captureFence();
    return {identity:{installation:identity.installation,environment:identity.environment,generation:identity.generation},realm:{processNonce:fence.bootId,realmId:fence.realmId}};
  };
  resources.assertCurrent = () => resources.captureFence();
  let networkOwner, retainedDownloader, retainedTransport;
  const networks = new Map();
  const networkFor = async url => {
    const origin=new URL(url).origin;
    if(!networks.has(origin)) {
      const {createFencedNativeSessionNetworkProviderV3}=require('@foundation/native-network/v3');
      networks.set(origin,createFencedNativeSessionNetworkProviderV3(NativeModules.FoundationNetwork,{appId:identity.appId,environment:identity.environment,baseUrl:origin,moduleId:networkOwner.moduleId,sessionId:networkOwner.sessionId,digest:security.createNativeDigest(NativeModules.FoundationSecurity),allowInsecureHttp:true,maxResponseBytes:1048576}).then(provider=>resources.ownNetwork(provider)));
    }
    return networks.get(origin);
  };
  resources.debug = {
    bindOwner(owner) {networkOwner=owner; if(resources.resourceProtocol !== 3) {retainedDownloader=require('@foundation/native-network').createNativeDownloader(NativeModules.FoundationNetwork,{owner:()=>networkOwner});retainedTransport=createNativeNetworkTransport(NativeModules.FoundationNetwork,{maxResponseBytes:1048576,owner:()=>networkOwner});}},
    file(operation,input) {
      return resources.resourceProtocol === 3
        ? mockNative.moduleFileV3({protocolVersion:3,...resources.captureCurrent(),operation,...input})
        : operation === 'inspectFile' ? security.createNativeFileInspector().inspectFile(input.path)
        : operation === 'moveDirectory' ? NativeModules.FoundationFiles.moveDirectory(input.source,input.target)
        : operation === 'writeTextAtomic' ? NativeModules.FoundationFiles.writeTextAtomic(input.path,input.text)
        : NativeModules.FoundationFiles[operation](input.path);
    },
    evaluate(input) { return mockNative.evaluateScriptV3({protocolVersion:3,...resources.captureCurrent(),...input}); },
    async request(input,signal) {
      if(resources.resourceProtocol !== 3) return retainedTransport(input,signal);
      const value=await networkFor(input.url);
      const response=await value.client.request({path:input.url,method:input.method,headers:input.headers,responseType:'text',auth:false},{signal}).promise;
      return {status:response.status,headers:response.headers,bodyText:response.data};
    },
    async download(input,selected,lock) {
      if(resources.resourceProtocol !== 3) return retainedDownloader.download(input);
      const value=await networkFor(input.url), transfer=await value.downloader.downloadWithResult({url:input.url,expectedSize:input.expectedSize,signal:input.signal,authentication:'none'});
      try {
        resources.captureFence();
        const match=/^(staging\/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*)\/(.+)$/.exec(input.destinationHandle);
        const receipt=await mockNative.receiveTransferV3({protocolVersion:3,...resources.captureCurrent(),debugSessionId:selected.sessionId,moduleId:selected.moduleId,namespace:`debug/${selected.sessionId}/${selected.moduleId}`,stage:match[1],relativePath:match[2],transferHandle:transfer.handle,moduleLockToken:lock});
        if(receipt.protocolVersion!==3 || receipt.path!==input.destinationHandle || receipt.size!==transfer.size || receipt.sha256!==transfer.sha256) throw Error('debug-transfer-reply');
      } finally { await value.releaseTransfer(transfer.handle); }
    },
    beforeCreateRepair:()=>runtime.beforeCreateRepair(identity,resources.captureFence),
    beforeCreateStage:()=>runtime.beforeCreateStage(identity,resources.captureFence),
    prepareIdentity:signal=>runtime.prepareIdentity(identity,resources.captureFence(),signal),
    registerHandoff:(owner,handoff,signal)=>runtime.registerHandoff(identity,resources.captureFence,owner,handoff,signal),
    clearHandoff:(owner,handoff,signal)=>runtime.clearHandoff(identity,resources.captureFence,owner,handoff,signal),
    consumeHandoff:(owner,signal)=>runtime.consumeHandoff(identity,resources.captureFence,owner,signal),
    createController(options) {networkOwner=options.owner.identity;return runtime.createController(identity,resources.captureFence,options);},
    async dispose() {await retainedDownloader?.dispose();await retainedTransport?.dispose();await Promise.all([...networks.values()].map(async p=>(await p).dispose()));},
  };
  const portableResources = {...resources, identity:{installation:identity.installation,environment:identity.environment,generation:identity.generation}, request:resources.network.request};
  const session = {
    debugRuntime: runtime,
    resources: () => portableResources,
    snapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const result = {
    appInfo: { appId: 'app', apiVersion: '35', capabilities: ['native-http'] },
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
  mockInstallerHost = undefined;
  NativeModules.FoundationAppInfo.getRuntimeCompatibility.mockResolvedValue({
    schemaVersion: 1,
    platform: 'android',
    engineId: 'actual-engine',
    bundleFormat: 'repack-federation-js',
    runtimeId: 'android:sha256:' + 'f'.repeat(64),
    basePackageFingerprint: 'e'.repeat(64),
    profile: 'module-acceptance',
    runtimeScope: 'build-inputs',
  });
  mockV3Exercise = false;
  mockTransferWait = undefined;
  mockInstallWait = undefined;
  mockHealthWait = undefined;
  mockReloadError = undefined;
  mockReloadWait = undefined;
  mockLocalFiles = undefined;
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
  mockReloadWait?.resolve();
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
  mockReloadWait = undefined;
  mockLocalFiles = undefined;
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

/** JS consumer integration only: native Scope/IO proof is covered by the OS probes. */
async function managedV3() {
  const setup = await services();
  const resources = setup.resources;
  resources.resourceProtocol = 3;
  mockSessionDocument.runtimeId = 'android:sha256:' + 'f'.repeat(64);
  resources.captureCurrent = () => ({
    protocolVersion: 3,
    identity: resources.identity,
    fence: resources.captureFence(),
  });
  resources.ownNetwork = (provider) =>
    provider.create({
      identity: resources.identity,
      fence: resources.captureFence(),
      captureCurrent: resources.captureCurrent,
      signal: resources.signal,
      auth: {
        capture: () => ({ scopeId: 'fixture', generation: 1 }),
        isCurrent: () => true,
        refresh: async () => {
          throw Error('unused');
        },
      },
    });
  const network = NativeModules.FoundationNetwork;
  network.getLifecycleCapabilitiesV3 = jest.fn(async () => ({
    protocolVersion: 3,
    domain: 'network',
    coverageRetirement: 1,
    recoverableCommit: 1,
    nativeProducerGate: true,
  }));
  for (const name of [
    'admitIdentityV3',
    'beginIdentityCleanupV3',
    'completeIdentityCleanupV3',
    'inspectRetiredIdentityV3',
    'compactIdentityMetadataV3',
    'requestV3',
    'pickUploadV3',
    'uploadV3',
  ])
    network[name] = jest.fn(async () => {
      throw Error('unexpected ' + name);
    });
  network.downloadV3 = jest.fn(async (input) => {
    mockTrace.push('v3-download');
    if (mockTransferWait) await mockTransferWait.promise;
    return {
      requestId: input.requestId,
      handle: 'net3:11111111-1111-1111-1111-111111111111',
      size: 16,
      sha256: 'b'.repeat(64),
    };
  });
  network.releaseTransferV3 = jest.fn(async (input) => ({
    protocolVersion: 3,
    current: input.current,
    handle: input.handle,
    released: true,
  }));
  NativeModules.FoundationFiles.acquireModuleLock.mockResolvedValue(
    '22222222-2222-2222-2222-222222222222',
  );
  mockNative.moduleFileV3 = jest.fn(async (input) => {
    mockTrace.push('module-file:' + input.operation);
    if (input.operation === 'fileUrl')
      return 'file:///app/files/foundation/' + input.path;
    return undefined;
  });
  mockNative.receiveTransferV3 = jest.fn(async (input) => {
    mockTrace.push('v3-copy');
    return {
      protocolVersion: 3,
      path: input.stage + '/' + input.relativePath,
      size: 16,
      sha256: 'b'.repeat(64),
    };
  });
  mockNative.evaluateScriptV3 = jest.fn((input) => {
    mockTrace.push('native-eval');
    return true;
  });
  mockEnvelope.manifest.entry = 'entry.bundle';
  mockV3Exercise = true;
  setup.handoff.expiresAt = mockSessionDocument.expiresAt;
  mockConsumed = setup.handoff;
  mockServices = setup.result;
  return setup;
}
test('managed V3 downloads only opaque transfers, borrows the real module token and executes through the native Repack hook', async () => {
  const setup = await managedV3();
  const tree = await mount();
  expect(text(tree)).toContain('Remote');
  expect(mockNative.receiveTransferV3).toHaveBeenCalledTimes(1);
  const request = mockNative.receiveTransferV3.mock.calls[0][0];
  expect(request).toMatchObject({
    protocolVersion: 3,
    identity: setup.resources.identity,
    fence: setup.resources.captureFence(),
    debugSessionId: 'session-1',
    moduleId: 'demo_a',
    namespace: 'debug/session-1/demo_a',
    relativePath: 'entry.bundle',
    transferHandle: 'net3:11111111-1111-1111-1111-111111111111',
    moduleLockToken: '22222222-2222-2222-2222-222222222222',
  });
  expect(
    NativeModules.FoundationNetwork.downloadV3.mock.calls[0][0].sessionId,
  ).toBe(mockNative.registerIdentitySession.mock.calls[0][0].owner.sessionId);
  expect(mockNative.evaluateScriptV3).toHaveBeenCalledWith(
    expect.objectContaining({
      protocolVersion: 3,
      identity: setup.resources.identity,
      namespace: 'debug/session-1/demo_a',
      artifactId: 'sha256:' + 'a'.repeat(64),
      relativePath: 'entry.bundle',
    }),
  );
  expect(mockTrace.indexOf('v3-copy')).toBeLessThan(
    mockTrace.indexOf('native-eval'),
  );
  expect(NativeModules.FoundationFiles.mkdir).not.toHaveBeenCalled();
  expect(NativeModules.FoundationFiles.fileUrl).not.toHaveBeenCalled();
  const staleURL = mockBoundURL;
  await act(async () => {
    tree.unmount();
    await flush();
  });
  const raw = jest.fn();
  await expect(
    mockLoadHook({ script: { locator: { url: staleURL } }, loadScript: raw }),
  ).rejects.toThrow('E_NATIVE_SCRIPT_UNREGISTERED');
  expect(raw).not.toHaveBeenCalled();
});
test('managed V3 identity retirement rejects a late transfer before the controlled copy endpoint', async () => {
  const setup = await managedV3();
  mockTransferWait = deferred();
  await mount();
  expect(NativeModules.FoundationNetwork.downloadV3).toHaveBeenCalledTimes(1);
  await act(async () => {
    setup.abort.abort();
    mockTransferWait.resolve();
    await flush();
  });
  expect(mockNative.receiveTransferV3).not.toHaveBeenCalled();
  expect(mockNative.evaluateScriptV3).not.toHaveBeenCalled();
});

test('managed V3 compatibility comes from the installed native descriptor and actual host declaration', async () => {
  await managedV3();
  const tree = await mount();
  expect(text(tree)).toContain('Remote');
  expect(
    NativeModules.FoundationAppInfo.getRuntimeCompatibility,
  ).toHaveBeenCalledWith({ protocolVersion: 1 });
  expect(mockInstallerHost).toEqual({
    platform: 'android',
    engineId: 'actual-engine',
    bundleFormat: 'repack-federation-js',
    runtimeId: 'android:sha256:' + 'f'.repeat(64),
    runtimeScope: 'build-inputs',
    basePackageFingerprint: 'e'.repeat(64),
    sdkVersion: '1.0.0',
    sdkCapabilities: ['native-http'],
    modules: {},
    osApi: 35,
  });
  expect(mockInstallerHost.runtimeId).not.toBe(fixture.android.host.runtimeId);
});
test.each(['unsupported', 'malformed'])(
  'managed V3 refuses %s native compatibility without fixture fallback',
  async (mode) => {
    await managedV3();
    if (mode === 'unsupported')
      NativeModules.FoundationAppInfo.getRuntimeCompatibility.mockRejectedValue(
        { code: 'E_UNSUPPORTED' },
      );
    else
      NativeModules.FoundationAppInfo.getRuntimeCompatibility.mockResolvedValue(
        { ...fixture.android.host, schemaVersion: 1 },
      );
    const tree = await mount();
    expect(text(tree)).not.toContain('Remote');
    expect(mockInstallerHost).toBeUndefined();
    expect(mockNative.receiveTransferV3).not.toHaveBeenCalled();
    expect(mockNative.evaluateScriptV3).not.toHaveBeenCalled();
  },
);

test('managed V3 lazy chunks retain the live namespace owner while another link awaits realm reload', async () => {
  await managedV3();
  const tree = await mount();
  expect(text(tree)).toContain('Remote');
  const files = mockLocalFiles;
  globalThis.demo_a = {};
  mockSessionDocument = { ...mockSessionDocument, sessionId: 'session-2' };
  mockReloadWait = deferred();
  const nextLink =
    'foundation-debug://session?url=' +
    encodeURIComponent('http://127.0.0.1:9300/session/two');
  await paste(tree, nextLink);
  expect(mockNative.reload).toHaveBeenCalledTimes(1);
  const chunk =
    'installed/debug/session-1/demo_a/' + 'a'.repeat(64) + '/lazy.bundle';
  const url = await files.fileUrl(chunk);
  const raw = jest.fn();
  await expect(
    mockLoadHook({ script: { locator: { url } }, loadScript: raw }),
  ).resolves.toBe(true);
  expect(mockNative.evaluateScriptV3).toHaveBeenLastCalledWith(
    expect.objectContaining({
      debugSessionId: 'session-1',
      namespace: 'debug/session-1/demo_a',
      relativePath: 'lazy.bundle',
    }),
  );
  expect(raw).not.toHaveBeenCalled();
  mockReloadWait.resolve();
});
