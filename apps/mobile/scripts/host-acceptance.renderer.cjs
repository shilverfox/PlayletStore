const React = require("react");
const { act, create } = require("react-test-renderer");
const { QueryClient, useQueryClient } = require("@tanstack/react-query");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let mockTrace, mockSession, mockInitial, mockInternal, mockLateConfig;
const mockInfo = {
  appInfo: {
    appId: "com.boilerplate",
    platform: "android",
    runtimeId: "android:sha256:" + "a".repeat(64),
    hostVersion: "1.0.0",
    buildId: "1",
    systemVersion: "1",
    apiVersion: "34",
    language: "en",
    timeZone: "UTC",
    screen: { width: 100, height: 100, scale: 1 },
    capabilities: [],
  },
  installationId: "a".repeat(32),
};
jest.mock("react-native", () => ({
  View: "View",
  Text: "Text",
  Platform: { OS: "android" },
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
jest.mock("../../../packages/foundation-app-info/src/index.ts", () => ({
  createAppInfoProvider: jest.fn((_binding, trusted) => ({
    getInfo: async () => ({
      ...mockInfo,
      appInfo: { ...mockInfo.appInfo, runtimeId: trusted.runtimeId },
    }),
  })),
}));
jest.mock("../../../packages/foundation-boot/src/index.ts", () => ({
  createNativeBoot: () => ({
    attach: async () => ({
      recoveryRequired: false,
      bootId: "boot",
      hostFailures: 0,
      revision: 1,
    }),
    markHostReady: async () => {
      mockTrace.push("host-ready");
    },
  }),
}));
jest.mock("../../../packages/foundation-connectivity/src/index.ts", () => ({
  ConnectivityObserver: class {
    async start() {}
    dispose() {}
  },
}));
jest.mock("../../../packages/foundation-lifecycle/src/index.ts", () => ({
  LifecycleCoordinator: class {
    async start() {}
    dispose() {}
  },
}));
jest.mock("../../../packages/foundation-permissions/src/index.ts", () => ({
  PermissionProvider: class {
    async getStatus() {}
    dispose() {}
  },
}));
jest.mock("../src/foundation/host-session-platform", () => ({
  createNativeHostSession: jest.fn(async (options) => {
    mockTrace.push("session-attach");
    await options.beforeRestore?.(mockInitial);
    mockTrace.push("session-begin");
    mockTrace.push("debug-registry-bootstrap");
    mockSession = makeSession(mockInitial);
    return mockSession;
  }),
}));
jest.mock("../src/foundation/host-configuration", () => ({
  createNativeHostConfiguration: jest.fn(async (options) => {
    mockTrace.push("config-secure-write");
    const result = makeControl(options);
    if (mockLateConfig) {
      await mockLateConfig;
    }
    return result;
  }),
}));
jest.mock("../src/foundation/host-upgrade", () => ({
  createNativeHostUpgrade: jest.fn(async (options) => {
    mockTrace.push("upgrade-secure-write");
    return makeControl(options);
  }),
}));
jest.mock("../src/foundation/configFixture.json", () => ({
  ...jest.requireActual("../src/foundation/configFixture.json"),
  enabled: true,
}));
jest.mock("../src/foundation/upgradeFixture.json", () => ({
  ...jest.requireActual("../src/foundation/upgradeFixture.json"),
  enabled: true,
}));
jest.mock("../module-host-acceptance.json", () => ({
  schemaVersion: 1,
  enabled: true,
  profile: "diagnostic-services",
  scope: {
    appId: "foundation-diagnostic",
    environment: "development",
    channel: "internal",
  },
  expectedIdentities: { demo_a: "demo_a:v1" },
  platforms: {
    android: {
      binaryAppId: "com.boilerplate",
      baseline: "build-inputs",
      sdkVersion: "1.0.0",
      sdkCapabilities: [],
      modules: {},
      osApi: 34,
    },
    ios: {
      binaryAppId: "org.reactjs.native.example.Boilerplate",
      baseline: "build-inputs",
      sdkVersion: "1.0.0",
      sdkCapabilities: [],
      modules: {},
      osApi: 26,
    },
  },
  release: {
    origin: "http://127.0.0.1:19500",
    provisionOrigin: "http://127.0.0.1:19501",
    releasePublicKeys: jest.requireActual(
      "../src/foundation/releaseFixture.json",
    ).releasePublicKeys,
    artifactPublicKeys: jest.requireActual(
      "../src/foundation/releaseFixture.json",
    ).artifactPublicKeys,
  },
  configuration: {
    origin: "http://127.0.0.1:19800",
    provisionOrigin: "http://127.0.0.1:19801",
    audienceId: "config-test",
    publicKeys: jest.requireActual("../src/foundation/configFixture.json")
      .publicKeys,
    declaration: {
      features: {},
      modules: ["demo_a", "host-recovery"],
      protectedModules: ["host-recovery"],
    },
  },
}));
global.__FOUNDATION_ACCEPTANCE_BASELINE__ = {
  platform: "android",
  host: {
    platform: "android",
    runtimeId: "android:sha256:" + "c".repeat(64),
    engineId: "hermes-config:0.14.1+250829098.0.7",
    bundleFormat: "repack-federation-js",
    runtimeScope: "build-inputs",
    basePackageFingerprint: "d".repeat(64),
    sdkVersion: "1.0.0",
    sdkCapabilities: [],
    modules: {},
    osApi: 34,
  },
};
const {
  getCompiledHostAcceptance,
  assertCompiledHostAcceptance,
} = require("../src/foundation/host-acceptance");
const acceptance = getCompiledHostAcceptance();
const BootHost = require("../src/foundation/BootHost").default;
const { HostSiteProvider } = require("../src/foundation/HostSiteContext");
const { useHostServices } = require("../src/foundation/HostContext");
const { deriveHostProfile } = require("../src/foundation/host-site");
const {
  createNativeHostSession,
} = require("../src/foundation/host-session-platform");
const {
  createNativeHostConfiguration,
} = require("../src/foundation/host-configuration");
const { createNativeHostUpgrade } = require("../src/foundation/host-upgrade");
const config = require("../src/foundation/configFixture.json");
let controls, captured, query, mounts, tree;
function publicState(accountId = null, generation = 0, cleanupPending = false) {
  return {
    fence: {
      installation: "install",
      bootId: "boot",
      realmId: "realm",
      environment: "development",
      generation,
      revision: 1,
    },
    phase: accountId ? "authenticated" : "anonymous",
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
    "abort",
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
  let status = "ready",
    resource,
    snapshot;
  const listeners = new Set();
  const publish = () => {
    snapshot = { status, session: state, identityKey: resource.identityKey };
    for (const listener of listeners) listener();
  };
  const replace = () => {
    const controller = new AbortController(),
      client = new QueryClient();
    resource = {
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
      status = "disposed";
    }),
    transition() {
      resource.controller.abort();
      resource.query.clear();
      status = "transitioning";
      publish();
    },
    complete(accountId) {
      state = publicState(accountId, state.fence.generation + 1);
      status = "ready";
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
  return React.createElement("Child");
}
const site = () => ({
  environment: "development",
  baseUrl: "https://api.example/",
  authProvider: {
    validate: async () => {
      throw Error("test-provider-not-invoked");
    },
    refresh: async () => {
      throw Error("test-provider-not-invoked");
    },
  },
  configuration: {
    configuration: config,
    credentials: async () => {
      throw Error("test-credential-not-invoked");
    },
  },
});
async function tick() {
  await act(async () => {
    for (let n = 0; n < 40; n++) await Promise.resolve();
  });
}
async function render(profile, selectedSite, selectedAcceptance = acceptance) {
  await act(async () => {
    tree = create(
      React.createElement(
        HostSiteProvider,
        { profile, site: selectedSite },
        React.createElement(
          BootHost,
          { pollConfiguration: false, acceptance: selectedAcceptance },
          React.createElement(Child),
        ),
      ),
    );
  });
  await tick();
}
beforeEach(() => {
  jest.clearAllMocks();
  mockTrace = [];
  mockInternal = true;
  mockInfo.appInfo.appId = "com.boilerplate";
  mockInitial = publicState();
  mockSession = undefined;
  mockLateConfig = undefined;
  captured = undefined;
  controls = [];
  mounts = 0;
  tree = undefined;
});
afterEach(async () => {
  if (tree) await act(async () => tree.unmount());
});

test("actual BootHost uses same detached compiled acceptance for build runtime and config provider; diagnostic has no business Session", async () => {
  await render("diagnostic-services");
  expect(captured.profile).toBe("diagnostic-services");expect(captured.moduleAcceptance).toBe(acceptance);
  expect(captured.sessionRequired).toBe(false);
  expect(createNativeHostSession).not.toHaveBeenCalled();
  const args = createNativeHostConfiguration.mock.calls[0][0];
  expect(args.acceptance).toBe(acceptance);
  expect(args.configuration.origin).toBe("http://127.0.0.1:19800");
  expect(args.configuration.scope).toEqual(acceptance.scope);
  expect(args.runtimeId).toBe(acceptance.host.runtimeId);
  const get = jest.fn(async () => ({ token: "public-provision-test" }));
  await args.credentials(new AbortController().signal, get);
  expect(get).toHaveBeenCalledWith(
    "http://127.0.0.1:19801/provision",
    expect.anything(),
  );
  expect(captured.appInfo.runtimeId).toBe(acceptance.host.runtimeId);
  expect(captured.session).toBeUndefined();
});
test.each(["business", "internal-tools", "diagnostic-producer"])(
  "acceptance rejects profile %s before control writes or Session startup",
  async (profile) => {
    await render(profile);
    expect(captured).toBeUndefined();
    expect(createNativeHostConfiguration).not.toHaveBeenCalled();
    expect(createNativeHostSession).not.toHaveBeenCalled();
  },
);
test("actual native internal=false rejects acceptance with no controls or Session", async () => {
  mockInternal = false;
  await render("diagnostic-services");
  expect(captured).toBeUndefined();
  expect(createNativeHostConfiguration).not.toHaveBeenCalled();
  expect(createNativeHostSession).not.toHaveBeenCalled();
});
test("actual native binary identity mismatch rejects before controls", async () => {
  mockInfo.appInfo.appId = "wrong.binary";
  await render("diagnostic-services");
  expect(captured).toBeUndefined();
  expect(createNativeHostConfiguration).not.toHaveBeenCalled();
});
test("configured business site cannot be repurposed as diagnostic acceptance", async () => {
  await render("diagnostic-services", site());
  expect(captured).toBeUndefined();
  expect(createNativeHostConfiguration).not.toHaveBeenCalled();
  expect(createNativeHostSession).not.toHaveBeenCalled();
});
test("a detached lookalike policy cannot replace the compiled authority singleton", async () => {
  await render("diagnostic-services", undefined, { ...acceptance });
  expect(captured).toBeUndefined();
  expect(createNativeHostConfiguration).not.toHaveBeenCalled();
});
test("compiled context platform/runtime mismatch is rejected", () => {
  expect(() =>
    assertCompiledHostAcceptance(acceptance, {
      profile: "diagnostic-services",
      internalHost: true,
      platform: "ios",
    }),
  ).toThrow("host-acceptance-context-rejected");
  expect(() =>
    assertCompiledHostAcceptance(acceptance, {
      profile: "diagnostic-services",
      internalHost: true,
      platform: "android",
      appInfo: { ...mockInfo.appInfo, runtimeId: "wrong" },
    }),
  ).toThrow("host-acceptance-scope-rejected");
});

test("default entry import remains inert with enabled raw config but no compiled acceptance baseline", () => {
  const prior = global.__FOUNDATION_ACCEPTANCE_BASELINE__;
  delete global.__FOUNDATION_ACCEPTANCE_BASELINE__;
  try {
    jest.isolateModules(() => {
      const isolated = require("../src/foundation/host-acceptance");
      expect(() => isolated.getCompiledHostAcceptance()).toThrow(
        "host-acceptance-build-unavailable",
      );
      expect(() => require("../src/foundation/BootHost")).not.toThrow();
    });
  } finally {
    global.__FOUNDATION_ACCEPTANCE_BASELINE__ = prior;
  }
});

test('acceptance scope failure is a controlled visible error, without a fabricated recovery or fallback',async()=>{mockInfo.appInfo.appId='wrong.binary';await render('diagnostic-services');expect(JSON.stringify(tree.toJSON())).toContain('host-acceptance-scope-rejected');expect(captured).toBeUndefined();});
