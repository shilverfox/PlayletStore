const React = require("react");
const { act, create } = require("react-test-renderer");
const { createHash } = require("node:crypto");
const { createModulePolicyGate } = require("./src/index.ts");
const {
  canonical,
  declaration,
} = require("../foundation-config/src/schema.ts");

jest.mock("react-native", () => ({
  NativeModules: {
    FoundationDebug: {
      getCapabilities: jest.fn(async () => ({ internalHost: true })),
    },
    FoundationFiles: {},
    FoundationNetwork: {},
    FoundationSecurity: {},
  },
  Platform: { OS: "android" },
  Linking: {
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
    getInitialURL: jest.fn(async () => null),
  },
  Pressable: "Pressable",
  TextInput: "TextInput",
  Text: "Text",
  View: "View",
}));
jest.mock(
  "@callstack/repack/client",
  () => ({ ScriptManager: { shared: {} } }),
  { virtual: true },
);
jest.mock(
  "@module-federation/enhanced/runtime",
  () => ({
    loadRemote: jest.fn(),
    registerPlugins: jest.fn(),
    registerRemotes: jest.fn(),
  }),
  { virtual: true },
);
jest.mock(
  "react-error-boundary",
  () => ({ ErrorBoundary: ({ children }) => children }),
  { virtual: true },
);
jest.mock("../../apps/mobile/src/foundation/HostContext", () => ({
  useHostServices: jest.fn(),
}));
jest.mock("../../apps/mobile/src/foundation/NativeDebugDiagnostics", () => ({
  __esModule: true,
  default: (props) => require("react").createElement("Scan", props),
}));
jest.mock("../foundation-native-debug/src/index.ts", () => ({
  createNativeDebug: jest.fn(),
}));
jest.mock("../foundation-native-network/src/index.ts", () => ({
  createNativeNetworkTransport: jest.fn(),
}));
jest.mock("../foundation-security/src/index.ts", () => ({
  createSecureStore: jest.fn(),
  createNativeSignatureVerifier: jest.fn(() => ({
    verify: jest.fn(async () => false),
  })),
  createNativeDigest: jest.fn(() => async () => "a".repeat(64)),
  createNativeFileInspector: jest.fn(() => ({ inspectFile: jest.fn() })),
  createNativeIntegrity: jest.fn(),
}));
jest.mock("../foundation-native-network/src/download.ts", () => ({
  createNativeDownloader: jest.fn(),
}));
jest.mock("../foundation-module-runtime/src/native-storage.ts", () => ({
  NativeModuleStorage: jest.fn(),
}));
jest.mock("../foundation-module-runtime/src/repack-local.ts", () => ({
  RepackLocalRuntime: jest.fn(),
}));
jest.mock("../foundation-module-runtime/src/portable-validator.ts", () => ({
  createPortableManifestValidator: jest.fn(() => async (value) => value),
}));
jest.mock("../foundation-module-runtime/src/index.ts", () => ({
  canonicalJson: JSON.stringify,
  moduleNamespace: () => "debug/controlled/demo_a",
  ModuleInstaller: jest.fn(),
}));
jest.mock("../../apps/mobile/src/foundation/releaseFixture.json", () => ({
  ...jest.requireActual("../../apps/mobile/src/foundation/releaseFixture.json"),
  enabled: true,
}));
jest.mock("../foundation-boot/src/index.ts", () => ({
  createNativeBoot: jest.fn(),
}));
jest.mock("../foundation-release-runtime/src/index.ts", () => ({
  ...jest.requireActual("../foundation-release-runtime/src/index.ts"),
  createReleaseValidator: jest.fn(),
}));
jest.mock("../foundation-release-runtime/src/native-installer.ts", () => ({
  createNativeReleaseInstaller: jest.fn(),
}));
jest.mock("../foundation-release-runtime/src/native-storage.ts", () => ({
  NativeComboStorage: { create: jest.fn() },
}));

const PolicyRemoteFrame =
  require("../../apps/mobile/src/foundation/PolicyRemoteFrame").default;
const InstallationDiagnostics =
  require("../../apps/mobile/src/foundation/InstallationDiagnostics").default;
const DebugHost = require("../../apps/mobile/src/foundation/DebugHost").default;
const ReleaseHost =
  require("../../apps/mobile/src/foundation/ReleaseHost").default;
const { createNativeBoot } = require("../foundation-boot/src/index.ts");
const {
  ReleaseRuntime,
  createReleaseValidator,
} = require("../foundation-release-runtime/src/index.ts");
// Capture before any per-fixture prototype spy; two fixtures in one test must not wrap the same mutable spy recursively.
const originalReleaseCancelLaunch = ReleaseRuntime.prototype.cancelLaunch;
const originalReleaseBeginLaunch = ReleaseRuntime.prototype.beginLaunch;
const {
  createNativeReleaseInstaller,
} = require("../foundation-release-runtime/src/native-installer.ts");
const {
  NativeComboStorage,
} = require("../foundation-release-runtime/src/native-storage.ts");
const { NativeModules, Linking } = require("react-native");
const {
  createNativeDebug,
} = require("../foundation-native-debug/src/index.ts");
const {
  createNativeNetworkTransport,
} = require("../foundation-native-network/src/index.ts");
const {
  useHostServices,
} = require("../../apps/mobile/src/foundation/HostContext");
const security = require("../foundation-security/src/index.ts");
const {
  createNativeDownloader,
} = require("../foundation-native-network/src/download.ts");
const {
  ModuleInstaller,
} = require("../foundation-module-runtime/src/index.ts");
const {
  NativeModuleStorage,
} = require("../foundation-module-runtime/src/native-storage.ts");
const {
  RepackLocalRuntime,
} = require("../foundation-module-runtime/src/repack-local.ts");
const { loadRemote } = require("@module-federation/enhanced/runtime");
const scope = {
  appId: "app",
  environment: "development",
  channel: "internal",
  platform: "android",
  runtimeId: "runtime-v1",
  audienceId: "account-a",
};
const decl = declaration({
  features: {},
  modules: ["demo_a", "demo_b", "host-recovery"],
  protectedModules: ["host-recovery"],
});
const digest = async (value) =>
  createHash("sha256").update(value).digest("hex");
const flush = () => new Promise((resolve) => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
async function policy(overrides = {}) {
  const { targetScope = scope, ...factoryOptions } = overrides;
  let current = {
    scope: targetScope,
    status: "fresh",
    revision: 1,
    features: {},
    disabledModules: [],
    expiresAt: Date.now() + 60_000,
  };
  const owner = new AbortController(),
    listeners = new Set();
  const source = {
    scopeKey: await digest(
      canonical({
        domain: "foundation-config-v1",
        scope: targetScope,
        declarationSha256: await digest(canonical(decl)),
      }),
    ),
    snapshot: () => current,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  const gate = await createModulePolicyGate({
    scope: targetScope,
    declaration: decl,
    source,
    signal: owner.signal,
    generation: 0,
    digest,
    ...factoryOptions,
  });
  gates.push(gate);
  return {
    gate,
    owner,
    configSnapshot: () => current,
    change(patch) {
      current = { ...current, ...patch };
      for (const fn of [...listeners]) fn(current);
    },
  };
}
const trees = [],
  gates = [];
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  jest.clearAllMocks();
  jest.restoreAllMocks();
  Linking.getInitialURL.mockResolvedValue(null);
  NativeModules.FoundationDebug.getCapabilities.mockResolvedValue({
    internalHost: true,
  });
  let stored = null;
  security.createSecureStore.mockReturnValue({
    write: jest.fn(async (_key, value) => {
      stored = value;
    }),
    read: jest.fn(async () => stored),
    delete: jest.fn(async () => {
      stored = null;
    }),
  });
  createNativeDownloader.mockReturnValue({ dispose: jest.fn(async () => {}) });
});

function debugMocks(p, initial = true) {
  const m = installationMocks();
  const fixture = require("../../apps/mobile/src/foundation/installationFixture.json");
  const namespace = "debug/session-1/demo_a";
  m.installer.install.mockResolvedValue(namespace);
  m.selected.manifest.moduleId = "demo_a";
  m.selected.manifest.routes = ["App"];
  m.storage.withExclusiveLock = async (work) => work();
  Object.assign(NativeModules.FoundationFiles, {
    clearDebugNamespace: jest.fn(async () => {}),
    acquireModuleLock: jest.fn(async () => "lock-token"),
    releaseModuleLock: jest.fn(async () => {}),
  });
  const session = {
    schemaVersion: 1,
    sessionId: "session-1",
    mode: "bundle",
    appId: "app",
    moduleId: "demo_a",
    platform: "android",
    runtimeId: fixture.android.host.runtimeId,
    sdkVersionRange: "*",
    expiresAt: Date.now() + 60_000,
    entryRoute: "App",
    artifactManifestUrl: "http://localhost:9200/artifact/android",
  };
  const link =
    "foundation-debug://session?url=" +
    encodeURIComponent("http://127.0.0.1:9300/session/1");
  const transport = jest.fn(async ({ url }) => ({
    status: 200,
    bodyText: JSON.stringify(
      url.includes(":9300")
        ? session
        : {
            manifest: m.selected.manifest,
            signature: {
              algorithm: "ecdsa-p256-sha256",
              keyId: "key",
              value: "synthetic",
            },
          },
    ),
  }));
  transport.dispose = jest.fn(async () => {});
  createNativeNetworkTransport.mockReturnValue(transport);
  const ownersAtReload = [];
  const debug = {
    capabilities: jest.fn(async () => ({ internalHost: true })),
    reload: jest.fn(async () => ({ accepted: true })),
  };
  createNativeDebug.mockImplementation((_binding, owner) => ({
    ...debug,
    reload: jest.fn(async () => {
      ownersAtReload.push(!owner.signal.aborted);
      return debug.reload();
    }),
  }));
  const records = new Map();
  const secure = {
    write: jest.fn(async (key, value) => records.set(key, value)),
    read: jest.fn(async (key) => records.get(key) ?? null),
    delete: jest.fn(async (key) => records.delete(key)),
  };
  security.createSecureStore.mockReturnValue(secure);
  useHostServices.mockReturnValue({ profile: "diagnostic-services", sessionRequired: false,
    appInfo: { appId: "app" },
    ...(p ? { configuration: { policy: p.gate } } : {}),
  });
  if (initial) Linking.getInitialURL.mockResolvedValue(link);
  return {
    ...m,
    debug,
    secure,
    transport,
    link,
    namespace,
    ownersAtReload,
    records,
  };
}

test("Debug initial/scan entry without policy or already killed A cannot fetch/install/import/mount", async () => {
  const missing = debugMocks(null);
  const tree = await mount(React.createElement(DebugHost, null, "normal"));
  await expect(
    tree.root.findByType("Scan").props.onLink(missing.link),
  ).rejects.toThrow("debug-entry-unavailable");
  expect(missing.transport).not.toHaveBeenCalled();
  expect(loadRemote).not.toHaveBeenCalled();
  const p = await policy();
  p.change({ revision: 2, disabledModules: ["demo_a"] });
  const killed = debugMocks(p);
  await mount(React.createElement(DebugHost, null, "normal"));
  expect(killed.transport).not.toHaveBeenCalled();
  expect(killed.installer.install).not.toHaveBeenCalled();
  expect(killed.bind).not.toHaveBeenCalled();
});

test("Debug actual controller/renderer waits for real module onReady and running kill really unmounts/closes/reloads with owner alive", async () => {
  const p = await policy(),
    m = debugMocks(p);
  const tree = await mount(React.createElement(DebugHost, null, "normal"));
  expect(m.installer.install).toHaveBeenCalledTimes(1);
  expect(m.bind).toHaveBeenCalledTimes(1);
  expect(m.installer.markHealthy).not.toHaveBeenCalled();
  const ready = tree.root.findByType("Remote").props.onFoundationReady;
  await act(async () => {
    ready("demo_a:v1");
    ready("demo_a:v1");
    await flush();
  });
  expect(m.installer.markHealthy).toHaveBeenCalledTimes(1);
  await act(async () => {
    p.change({ revision: 2, disabledModules: ["demo_a"] });
    await flush();
  });
  expect(tree.root.findAllByType("Remote")).toHaveLength(0);
  expect(m.counters.unmounted).toBe(1);
  expect(m.debug.reload).toHaveBeenCalledTimes(1);
  expect(m.ownersAtReload).toEqual([true]);
  expect(m.installer.cancelLaunch).not.toHaveBeenCalled();
  expect(
    createNativeDownloader.mock.results[0].value.dispose,
  ).toHaveBeenCalled();
});

test("Debug normal-runtime link validates gate before scoped pending write/reload, cancellation removes late pending under OS lock", async () => {
  const p = await policy(),
    m = debugMocks(p, false),
    write = deferred();
  const tree = await mount(React.createElement(DebugHost, null, "normal"));
  m.secure.write.mockImplementation(async (key, value) => {
    if (key.endsWith("-pending-link")) {
      await write.promise;
      m.records.set(key, value);
    }
  });
  let opening;
  await act(async () => {
    opening = tree.root.findByType("Scan").props.onLink(m.link);
    opening.catch(() => {});
    await flush();
  });
  expect(m.secure.write).toHaveBeenCalledWith(
    `${p.gate.scopeKey}-pending-link`,
    m.link,
  );
  await act(async () => {
    p.change({ status: "storage-error" });
    await flush();
  });
  await expect(opening).rejects.toThrow();
  await act(async () => {
    write.resolve();
    await flush();
  });
  expect(m.records.has(`${p.gate.scopeKey}-pending-link`)).toBe(false);
  expect(NativeModules.FoundationFiles.acquireModuleLock).toHaveBeenCalled();
  expect(NativeModules.FoundationFiles.releaseModuleLock).toHaveBeenCalled();
  expect(m.debug.reload).not.toHaveBeenCalled();
  expect(loadRemote).not.toHaveBeenCalled();
});

test("Debug physical beginLaunch late after policy stop receives SDK ticket cancellation, never bind/import/healthy", async () => {
  const p = await policy(),
    m = debugMocks(p),
    begin = deferred();
  m.installer.beginLaunch.mockImplementation(() => begin.promise);
  const tree = await mount(React.createElement(DebugHost, null, "normal"));
  await act(async () => {
    p.change({ revision: 2, disabledModules: ["demo_a"] });
    await flush();
  });
  await act(async () => {
    begin.resolve(m.selected);
    await flush();
  });
  expect(m.installer.cancelLaunch).toHaveBeenCalledWith(
    m.namespace,
    m.selected.artifactId,
    1,
  );
  expect(m.bind).not.toHaveBeenCalled();
  expect(loadRemote).not.toHaveBeenCalled();
  expect(m.installer.markHealthy).not.toHaveBeenCalled();
  expect(tree.root.findAllByType("Remote")).toHaveLength(0);
});

test("Debug late install namespace is actually cleaned after cancellation", async () => {
  const p = await policy(),
    m = debugMocks(p),
    install = deferred();
  m.installer.install.mockImplementation(() => install.promise);
  const tree = await mount(React.createElement(DebugHost, null, "normal"));
  await act(async () => {
    p.change({ status: "storage-error" });
    await flush();
  });
  await act(async () => {
    install.resolve(m.namespace);
    await flush();
  });
  expect(
    NativeModules.FoundationFiles.clearDebugNamespace,
  ).toHaveBeenCalledWith(m.namespace);
  expect(m.installer.beginLaunch).not.toHaveBeenCalled();
  expect(JSON.stringify(tree.toJSON())).not.toContain("Authorization");
});

test("a stale ready callback from a replaced lease cannot call the new lease's parent health handler", async () => {
  const p = await policy(),
    { Remote } = remoteCounters();
  const first = p.gate.reserveMount(
    p.gate.begin(["demo_a"], { kind: "static", generation: 0 }),
  );
  const second = p.gate.reserveMount(
    p.gate.begin(["demo_b"], { kind: "static", generation: 0 }),
  );
  const oldReady = jest.fn(),
    newReady = jest.fn(),
    invalidated = jest.fn();
  const tree = await mount(frame(p.gate, first, Remote, oldReady, invalidated));
  const late = tree.root.findByType("Remote").props.onFoundationReady;
  await act(async () => {
    tree.update(frame(p.gate, second, Remote, newReady, invalidated));
  });
  await act(async () => {
    late("demo_a:v1");
  });
  expect(newReady).not.toHaveBeenCalled();
  expect(oldReady).not.toHaveBeenCalled();
});

test("Debug rejected transport/provider secrets never enter failure UI", async () => {
  const p = await policy(),
    m = debugMocks(p);
  m.transport.mockRejectedValue(
    new Error("Authorization: Bearer private-reader-value"),
  );
  const tree = await mount(React.createElement(DebugHost, null, "normal"));
  expect(JSON.stringify(tree.toJSON())).toContain("session-rejected");
  expect(JSON.stringify(tree.toJSON())).not.toContain("private-reader-value");
  expect(m.installer.install).not.toHaveBeenCalled();
  expect(loadRemote).not.toHaveBeenCalled();
  // A transient request failure must not latch policyClosing and destroy the
  // retained scan/paste retry path. Normal runtime retry persists+fresh reloads.
  const fixture = require("../../apps/mobile/src/foundation/installationFixture.json");
  const session = {
    schemaVersion: 1,
    sessionId: "session-1",
    mode: "bundle",
    appId: "app",
    moduleId: "demo_a",
    platform: "android",
    runtimeId: fixture.android.host.runtimeId,
    sdkVersionRange: "*",
    expiresAt: Date.now() + 60_000,
    entryRoute: "App",
    artifactManifestUrl: "http://localhost:9200/artifact/android",
  };
  m.transport.mockResolvedValue({
    status: 200,
    bodyText: JSON.stringify(session),
  });
  await act(async () => {
    await tree.root.findByType("Scan").props.onLink(m.link);
  });
  expect(m.debug.reload).toHaveBeenCalledTimes(1);
  expect(m.ownersAtReload).toEqual([true]);
});

test("Debug late OS lock acquisition after cancellation releases the lock and performs no pending write/reload", async () => {
  const p = await policy(),
    m = debugMocks(p, false),
    lock = deferred();
  NativeModules.FoundationFiles.acquireModuleLock.mockImplementation(
    () => lock.promise,
  );
  const tree = await mount(React.createElement(DebugHost, null, "normal"));
  let opening;
  await act(async () => {
    opening = tree.root.findByType("Scan").props.onLink(m.link);
    opening.catch(() => {});
    await flush();
  });
  await act(async () => {
    p.change({ status: "storage-error" });
    await flush();
  });
  await expect(opening).rejects.toThrow();
  await act(async () => {
    lock.resolve("late-lock-token");
    await flush();
  });
  expect(NativeModules.FoundationFiles.releaseModuleLock).toHaveBeenCalledWith(
    "late-lock-token",
  );
  expect(m.secure.write).not.toHaveBeenCalled();
  expect(m.debug.reload).not.toHaveBeenCalled();
});
afterEach(async () => {
  await act(async () => {
    for (const tree of trees.splice(0)) tree.unmount();
  });
  for (const gate of gates.splice(0)) gate.dispose();
});
async function mount(element) {
  let tree;
  await act(async () => {
    tree = create(element);
    await flush();
  });
  trees.push(tree);
  return tree;
}
function remoteCounters() {
  const counters = { mounted: 0, unmounted: 0 };
  const Remote = ({ onFoundationReady }) => {
    React.useEffect(() => {
      counters.mounted++;
      return () => {
        counters.unmounted++;
      };
    }, []);
    return React.createElement("Remote", { onFoundationReady });
  };
  return { Remote, counters };
}
function frame(gate, lease, Component, ready, invalidated) {
  return React.createElement(PolicyRemoteFrame, {
    gate,
    lease,
    Component,
    onFoundationReady: ready,
    onInvalidated: invalidated,
  });
}

test("a lease revoked before rendering never mounts; invalidation is once across rerenders and late onReady cannot report health", async () => {
  const p = await policy(),
    { Remote, counters } = remoteCounters();
  const lease = p.gate.reserveMount(
    p.gate.begin(["demo_a"], { kind: "static", generation: 0 }),
  );
  p.change({ revision: 2, disabledModules: ["demo_a"] });
  const ready = jest.fn(),
    invalidated = jest.fn();
  const tree = await mount(frame(p.gate, lease, Remote, ready, invalidated));
  expect(counters.mounted).toBe(0);
  expect(tree.root.findAllByType("Remote")).toHaveLength(0);
  await act(async () => {
    tree.update(frame(p.gate, lease, Remote, ready, invalidated));
  });
  expect(invalidated).toHaveBeenCalledTimes(1);
  expect(ready).not.toHaveBeenCalled();
});

test("shared combo lease is not confirmed by Frame; killed reserved child really unmounts and stale onReady is ignored", async () => {
  const p = await policy(),
    { Remote, counters } = remoteCounters();
  const lease = p.gate.reserveMount(
    p.gate.begin(["demo_a", "demo_b"], { kind: "release", generation: 0 }),
  );
  const ready = jest.fn(),
    invalidated = jest.fn();
  const tree = await mount(frame(p.gate, lease, Remote, ready, invalidated));
  const lateReady = tree.root.findByType("Remote").props.onFoundationReady;
  await act(async () => {
    lateReady("demo_a:v1");
  });
  expect(ready).toHaveBeenCalledTimes(1);
  expect(p.gate.leaseSnapshot(lease).phase).toBe("reserved");
  await act(async () => {
    p.change({ revision: 2, disabledModules: ["demo_a"] });
  });
  expect(counters.unmounted).toBe(1);
  expect(tree.root.findAllByType("Remote")).toHaveLength(0);
  await act(async () => {
    lateReady("demo_b:v1");
    p.change({ revision: 3, disabledModules: [] });
  });
  expect(ready).toHaveBeenCalledTimes(1);
  expect(counters.mounted).toBe(1);
  expect(invalidated).toHaveBeenCalledTimes(1);
});

test("running restart-required unmounts a real renderer child and does not claim to stop its executed JS", async () => {
  const p = await policy(),
    { Remote, counters } = remoteCounters();
  const lease = p.gate.reserveMount(
    p.gate.begin(["demo_a"], { kind: "static", generation: 0 }),
  );
  p.gate.confirmMounted(lease);
  const invalidated = jest.fn();
  const tree = await mount(
    frame(p.gate, lease, Remote, jest.fn(), invalidated),
  );
  await act(async () => {
    p.change({ revision: 2, disabledModules: ["demo_a"] });
  });
  expect(p.gate.canRender(lease)).toBe(true);
  expect(p.gate.leaseSnapshot(lease).phase).toBe("restart-required");
  expect(counters.unmounted).toBe(1);
  expect(invalidated).toHaveBeenCalledWith("fresh-realm-required");
  expect(JSON.stringify(tree.toJSON())).toContain("fresh-realm-required");
});

test("storage failure/owner abort and normal unmount prevent deferred onReady callbacks", async () => {
  const p = await policy(),
    { Remote } = remoteCounters();
  const lease = p.gate.reserveMount(
    p.gate.begin(["demo_a"], { kind: "static", generation: 0 }),
  );
  const ready = jest.fn();
  const tree = await mount(frame(p.gate, lease, Remote, ready, jest.fn()));
  const late = tree.root.findByType("Remote").props.onFoundationReady;
  await act(async () => {
    p.change({ status: "storage-error" });
    p.owner.abort();
    late("demo_a:v1");
  });
  expect(ready).not.toHaveBeenCalled();
  const b = await policy(),
    second = b.gate.reserveMount(
      b.gate.begin(["demo_b"], { kind: "static", generation: 0 }),
    );
  const tree2 = await mount(frame(b.gate, second, Remote, ready, jest.fn()));
  const afterUnmount = tree2.root.findByType("Remote").props.onFoundationReady;
  await act(async () => {
    tree2.unmount();
  });
  afterUnmount("demo_b:v1");
  expect(ready).not.toHaveBeenCalled();
});

function installationMocks() {
  const selected = {
    artifactId: `sha256:${"a".repeat(64)}`,
    launchGeneration: 1,
    manifest: { artifactId: `sha256:${"a".repeat(64)}` },
  };
  const artifact = {
    manifest: selected.manifest,
    signature: { algorithm: "ecdsa-p256-sha256", keyId: "key", value: "test" },
  };
  const installer = {
    beginLaunch: jest.fn(async () => selected),
    cancelLaunch: jest.fn(async () => {}),
    markHealthy: jest.fn(async () => {}),
    install: jest.fn(async () => {}),
  };
  ModuleInstaller.mockImplementation(() => installer);
  const storage = {
    readManifest: jest.fn(async () => artifact),
    installedHandle: jest.fn(async () => "installed/controlled"),
    readPointer: jest.fn(async () => ({
      launching: selected.artifactId,
      generation: selected.launchGeneration,
    })),
  };
  NativeModuleStorage.mockImplementation(() => storage);
  const bind = jest.fn(async () => {});
  RepackLocalRuntime.mockImplementation(() => ({ bind }));
  const { Remote, counters } = remoteCounters();
  loadRemote.mockResolvedValue({
    default: Remote,
    foundationModuleIdentity: "demo_a:v1",
  });
  return { selected, installer, bind, storage, counters };
}

test("Installation keeps internal secure probe but no policy/no internal capability cannot launch/bind/import/mount", async () => {
  const m = installationMocks();
  useHostServices.mockReturnValue({ profile: "diagnostic-services", sessionRequired: false,});
  await mount(React.createElement(InstallationDiagnostics));
  expect(security.createSecureStore).toHaveBeenCalled();
  expect(m.installer.beginLaunch).not.toHaveBeenCalled();
  expect(m.bind).not.toHaveBeenCalled();
  expect(loadRemote).not.toHaveBeenCalled();
  NativeModules.FoundationDebug.getCapabilities.mockResolvedValue({
    internalHost: false,
  });
  security.createSecureStore.mockClear();
  await mount(React.createElement(InstallationDiagnostics));
  expect(security.createSecureStore).not.toHaveBeenCalled();
  expect(m.counters.mounted).toBe(0);
});

test("Installation health is confirmed only by real onReady, not successful bind/import; duplicate callbacks cannot acknowledge twice", async () => {
  const p = await policy(),
    m = installationMocks();
  useHostServices.mockReturnValue({ profile: "diagnostic-services", sessionRequired: false, configuration: { policy: p.gate } });
  const tree = await mount(React.createElement(InstallationDiagnostics));
  expect(m.bind).toHaveBeenCalledTimes(1);
  expect(loadRemote).toHaveBeenCalledTimes(1);
  expect(m.installer.markHealthy).not.toHaveBeenCalled();
  const ready = tree.root.findByType("Remote").props.onFoundationReady;
  await act(async () => {
    ready("wrong");
  });
  expect(m.installer.markHealthy).not.toHaveBeenCalled();
  await act(async () => {
    ready("demo_a:v1");
    ready("demo_a:v1");
    await flush();
  });
  expect(m.installer.markHealthy).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(tree.toJSON())).toContain("healthy");
  await act(async () => {
    p.change({ revision: 2, disabledModules: ["demo_a"] });
  });
  expect(m.counters.unmounted).toBe(1);
  expect(
    createNativeDownloader.mock.results[0].value.dispose,
  ).toHaveBeenCalled();
  expect(m.installer.cancelLaunch).not.toHaveBeenCalled(); // already healthy cannot be cancelled
});

test("Installation discards late import completion after kill without mount/health and invokes SDK cancellation", async () => {
  const p = await policy(),
    m = installationMocks(),
    delayed = deferred();
  useHostServices.mockReturnValue({ profile: "diagnostic-services", sessionRequired: false, configuration: { policy: p.gate } });
  loadRemote.mockImplementation(() => delayed.promise);
  const tree = await mount(React.createElement(InstallationDiagnostics));
  await act(async () => {
    p.change({ revision: 2, disabledModules: ["demo_a"] });
    await flush();
  });
  expect(m.installer.cancelLaunch).toHaveBeenCalledWith(
    "debug/controlled/demo_a",
    m.selected.artifactId,
    1,
  );
  await act(async () => {
    delayed.resolve({
      default: () => React.createElement("Remote"),
      foundationModuleIdentity: "demo_a:v1",
    });
    await flush();
  });
  expect(tree.root.findAllByType("Remote")).toHaveLength(0);
  expect(m.installer.markHealthy).not.toHaveBeenCalled();
});

test("late physical beginLaunch receives SDK cleanup rather than leaving an unacknowledged false failure marker", async () => {
  const p = await policy(),
    m = installationMocks(),
    delayed = deferred();
  m.installer.beginLaunch.mockImplementation(() => delayed.promise);
  useHostServices.mockReturnValue({ profile: "diagnostic-services", sessionRequired: false, configuration: { policy: p.gate } });
  await mount(React.createElement(InstallationDiagnostics));
  await act(async () => {
    p.change({ status: "storage-error" });
    await flush();
  });
  expect(m.installer.cancelLaunch).not.toHaveBeenCalled();
  await act(async () => {
    delayed.resolve(m.selected);
    await flush();
  });
  expect(m.installer.cancelLaunch).toHaveBeenCalledWith(
    "debug/controlled/demo_a",
    m.selected.artifactId,
    1,
  );
  expect(m.bind).not.toHaveBeenCalled();
  expect(loadRemote).not.toHaveBeenCalled();
});

test("Installation never renders raw provider errors/credentials in its failure UI", async () => {
  const p = await policy(),
    m = installationMocks();
  useHostServices.mockReturnValue({ profile: "diagnostic-services", sessionRequired: false, configuration: { policy: p.gate } });
  m.installer.beginLaunch.mockRejectedValue(
    new Error("Authorization: Bearer synthetic-secret"),
  );
  const tree = await mount(React.createElement(InstallationDiagnostics));
  expect(JSON.stringify(tree.toJSON())).not.toContain("synthetic-secret");
  expect(loadRemote).not.toHaveBeenCalled();
});

test("Frame reads latest phase after canRender when the clock crosses TTL between both calls", async () => {
  let time = Date.now();
  const p = await policy({ now: () => time }),
    { Remote, counters } = remoteCounters();
  const lease = p.gate.reserveMount(
    p.gate.begin(["demo_a"], { kind: "static", generation: 0 }),
  );
  p.gate.confirmMounted(lease);
  const gate = {
    ...p.gate,
    canRender(handle) {
      const allowed = p.gate.canRender(handle);
      time += 61_000;
      return allowed;
    },
  };
  const invalidated = jest.fn();
  const tree = await mount(frame(gate, lease, Remote, jest.fn(), invalidated));
  expect(p.gate.leaseSnapshot(lease).phase).toBe("restart-required");
  expect(counters.mounted).toBe(0);
  expect(tree.root.findAllByType("Remote")).toHaveLength(0);
  expect(invalidated).toHaveBeenCalledWith("fresh-realm-required");
});

test("onReady identity is stable across policy/parent renders but forwards to the latest parent callback", async () => {
  const p = await policy();
  const lease = p.gate.reserveMount(
    p.gate.begin(["demo_a"], { kind: "static", generation: 0 }),
  );
  const oldReady = jest.fn(),
    newReady = jest.fn(),
    invalidated = jest.fn();
  let effectCalls = 0;
  const Remote = ({ onFoundationReady }) => {
    React.useEffect(() => {
      effectCalls++;
      onFoundationReady("demo_a:v1");
    }, [onFoundationReady]);
    return React.createElement("Remote", { onFoundationReady });
  };
  const tree = await mount(frame(p.gate, lease, Remote, oldReady, invalidated));
  const initial = tree.root.findByType("Remote").props.onFoundationReady;
  await act(async () => {
    p.change({ revision: 2 });
    tree.update(frame(p.gate, lease, Remote, newReady, invalidated));
  });
  expect(tree.root.findByType("Remote").props.onFoundationReady).toBe(initial);
  expect(effectCalls).toBe(1);
  expect(oldReady).toHaveBeenCalledTimes(1);
  await act(async () => {
    initial("demo_a:v1");
  });
  expect(newReady).toHaveBeenCalledTimes(1);
  expect(p.gate.leaseSnapshot(lease).phase).toBe("reserved");
});

test("kill while onReady waits for pointer cannot dispatch markHealthy and cancels the exact pending launch", async () => {
  const p = await policy(),
    m = installationMocks(),
    pointer = deferred();
  m.storage.readPointer.mockImplementation(() => pointer.promise);
  useHostServices.mockReturnValue({ profile: "diagnostic-services", sessionRequired: false, configuration: { policy: p.gate } });
  const tree = await mount(React.createElement(InstallationDiagnostics));
  const ready = tree.root.findByType("Remote").props.onFoundationReady;
  await act(async () => {
    ready("demo_a:v1");
    await flush();
  });
  await act(async () => {
    p.change({ revision: 2, disabledModules: ["demo_a"] });
    await flush();
  });
  expect(m.installer.cancelLaunch).toHaveBeenCalledWith(
    "debug/controlled/demo_a",
    m.selected.artifactId,
    1,
  );
  await act(async () => {
    pointer.resolve({ launching: m.selected.artifactId, generation: 1 });
    await flush();
  });
  expect(m.installer.markHealthy).not.toHaveBeenCalled();
  expect(tree.root.findAllByType("Remote")).toHaveLength(0);
});

test("already dispatched healthy write is never falsely cancelled or rendered as successful after a kill", async () => {
  const p = await policy(),
    m = installationMocks(),
    write = deferred();
  m.installer.markHealthy.mockImplementation(() => write.promise);
  useHostServices.mockReturnValue({ profile: "diagnostic-services", sessionRequired: false, configuration: { policy: p.gate } });
  const tree = await mount(React.createElement(InstallationDiagnostics));
  const ready = tree.root.findByType("Remote").props.onFoundationReady;
  await act(async () => {
    ready("demo_a:v1");
    await flush();
  });
  expect(m.installer.markHealthy).toHaveBeenCalledTimes(1);
  await act(async () => {
    p.change({ status: "storage-error" });
    await flush();
  });
  expect(m.installer.cancelLaunch).not.toHaveBeenCalled();
  await act(async () => {
    write.resolve();
    await flush();
  });
  expect(JSON.stringify(tree.toJSON())).not.toContain(
    "local-executed · healthy",
  );
  expect(tree.root.findAllByType("Remote")).toHaveLength(0);
});

/** Caller integration: real ReleaseHost effect + real ReleaseRuntime state machine;
 * native/transport/signature/inventory producers are synthetic host adapters. */
async function releaseCaller(options = {}) {
  const fixture = require("../../apps/mobile/src/foundation/releaseFixture.json");
  const targetScope = {
    ...scope,
    ...fixture.scope,
    platform: "android",
    runtimeId: fixture.hosts.android.runtimeId,
    audienceId: "synthetic-anonymous",
  };
  const p = await policy({ targetScope });
  if (options.disabled)
    p.change({ revision: 2, disabledModules: options.disabled });
  const trace = [],
    reserve = jest.fn(p.gate.reserveMount),
    confirm = jest.fn(p.gate.confirmMounted),
    begin = jest.fn(p.gate.begin);
  const gate = {
    ...p.gate,
    begin,
    reserveMount: reserve,
    confirmMounted: confirm,
  };
  const sealed = (text) =>
    createHash("sha256")
      .update("caller-synthetic-seal\0" + text)
      .digest("hex");
  const integrity = {
    seal: async (text) => sealed(text),
    verify: async (text, tag) => tag === sealed(text),
  };
  security.createNativeIntegrity.mockReturnValue(integrity);
  const releaseId = "r-" + "a".repeat(64);
  const ids = options.modules ?? ["demo_a", "demo_b"];
  const artifacts = ids.map((id, index) => ({
    manifest: {
      moduleId: id,
      routes: options.routes ?? ["App"],
      moduleVersion: "1.0.0",
      artifactId: "sha256:" + String(index + 1).repeat(64),
    },
    signature: {
      algorithm: "ecdsa-p256-sha256",
      keyId: "key",
      value: "synthetic",
    },
  }));
  const combo = {
    schemaVersion: 1,
    ...fixture.scope,
    generation: 1,
    releaseId,
    platform: "android",
    runtimeId: options.historicalRuntimeId ?? fixture.hosts.android.runtimeId,
    spec: {
      schemaVersion: 1,
      buildSource: "caller-synthetic",
      variants: {
        android: {
          runtimeId:
            options.historicalRuntimeId ?? fixture.hosts.android.runtimeId,
          host: {
            ...fixture.hosts.android,
            runtimeId:
              options.historicalRuntimeId ?? fixture.hosts.android.runtimeId,
          },
          artifacts: Object.fromEntries(
            artifacts.map((a) => [a.manifest.moduleId, a.manifest.artifactId]),
          ),
        },
      },
    },
    releaseSignature: {
      algorithm: "ecdsa-p256-sha256",
      keyId: "key",
      value: "synthetic",
    },
    artifacts,
  };
  const recoveryTicket = {
    id: "old-launch",
    releaseId,
    generation: 1,
    revision: 1,
    realmId: "old-realm",
    moduleIds: ids,
  };
  let stored = {
    state: {
      schemaVersion: 1,
      revision: 1,
      maxGeneration: 1,
      decisionReleaseId: releaseId,
      current: null,
      previous: null,
      candidate: releaseId,
      launching:
        options.recovery || options.healthRecovery ? recoveryTicket : null,
      records: { [releaseId]: combo },
    },
    seal: "",
  };
  if (options.initialState)
    stored.state = structuredClone(options.initialState);
  stored.seal = sealed(JSON.stringify(stored.state));
  const storage = {
    read: async () => structuredClone(stored),
    compareAndSwap: async (expected, next) => {
      if (stored.state.revision !== expected) return false;
      stored = structuredClone(next);
      return true;
    },
  };
  NativeComboStorage.create.mockResolvedValue(storage);
  const authorityScope = "a".repeat(64);
  let proof = options.recovery
    ? {
        scopeKey: authorityScope,
        releaseId,
        id: recoveryTicket.id,
        generation: 1,
        bootId: "prior-boot",
        status: "pending",
      }
    : null;
  let healthProof = options.healthRecovery
    ? {
        kind: "healthy",
        scopeKey: authorityScope,
        releaseId,
        id: recoveryTicket.id,
        generation: 1,
        bootId: "prior-boot",
        status: "pending",
      }
    : null;
  let pending = null,
    nativeConsumed = false,
    nativeDeadline = 0,
    nativeFailureCount = 0;
  const healthAuthority = {
    scopeKey: authorityScope,
    read: jest.fn(async () =>
      healthProof ? structuredClone(healthProof) : null,
    ),
    prepare: jest.fn(async (ticket) => {
      if (options.nativePrepareBeforeLock)
        await options.nativePrepareBeforeLock.promise;
      if (!pending || nativeConsumed || ticket.id !== pending.id)
        throw new Error("stale-native-health");
      if (Date.now() > nativeDeadline) {
        pending = null;
        nativeConsumed = true;
        nativeFailureCount++;
        trace.push("native-health-deadline-rejected");
        throw new Error("native-health-deadline-expired");
      }
      trace.push("native-health-prepared");
      healthProof = {
        kind: "healthy",
        scopeKey: authorityScope,
        releaseId: ticket.releaseId,
        id: ticket.id,
        generation: ticket.generation,
        bootId: "caller-boot",
        status: "pending",
      };
      nativeConsumed = true;
      pending = null;
    }),
    ack: jest.fn(async (value) => {
      if (
        !healthProof ||
        JSON.stringify({ ...value, status: "pending" }) !==
          JSON.stringify({ ...healthProof, status: "pending" })
      )
        throw new Error("health-authority-mismatch");
      const shared = stored.state;
      if (
        shared.current !== value.releaseId ||
        shared.launching !== null ||
        shared.healthCommit?.id !== value.id
      )
        throw new Error("shared-health-not-committed");
      trace.push("native-health-ack-start");
      if (options.nativeHealthAck) await options.nativeHealthAck.promise;
      healthProof = { ...healthProof, status: "acknowledged" };
      trace.push("native-health-acknowledged");
    }),
  };
  const authority = {
    scopeKey: authorityScope,
    read: jest.fn(async () => (proof ? structuredClone(proof) : null)),
    ack: jest.fn(async (value) => {
      if (!proof || value.id !== proof.id)
        throw new Error("authority-mismatch");
      trace.push("native-ack");
      proof = { ...proof, status: "acknowledged" };
    }),
  };
  const boot = {
    attach: jest.fn(async () => ({
      recoveryRequired: false,
      blockedReleaseIds: [],
    })),
    healthAuthority: jest.fn((scopeKey) => {
      if (options.missingHealthAuthority)
        throw new Error("health-capability-unavailable");
      if (scopeKey !== authorityScope)
        throw new Error("health-authority-scope-mismatch");
      return healthAuthority;
    }),
    policyAuthority: jest.fn((scopeKey) => {
      if (scopeKey !== authorityScope)
        throw new Error("authority-scope-mismatch");
      return authority;
    }),
    beginReleaseScoped: jest.fn(async (ticket, scopeKey) => {
      if (scopeKey !== authorityScope) throw new Error("begin-scope-mismatch");
      if (healthProof && healthProof.status !== "acknowledged")
        throw new Error("health-recovery-required");
      healthProof = null;
      proof = null;
      nativeConsumed = false;
      pending = ticket;
      nativeDeadline = Date.now() + 15000;
      trace.push("native-begin");
      if (options.nativeBegin) await options.nativeBegin.promise;
    }),
    cancelRelease: jest.fn(async (ticket) => {
      if (!pending || nativeConsumed || ticket.id !== pending.id)
        throw new Error("stale-native-cancel");
      trace.push("native-cancel");
      proof = {
        scopeKey: authorityScope,
        releaseId: ticket.releaseId,
        id: ticket.id,
        generation: ticket.generation,
        bootId: "caller-boot",
        status: "pending",
      };
      pending = null;
    }),
    markRelease: jest.fn(async (ticket, healthy) => {
      if (!pending || nativeConsumed || ticket.id !== pending.id)
        throw new Error("stale-native-health");
      trace.push(healthy ? "native-healthy" : "native-failed");
      nativeConsumed = true;
      pending = null;
    }),
  };
  createNativeBoot.mockReturnValue(boot);
  NativeModules.FoundationSecurity.claimReleaseRealm = jest
    .fn()
    .mockResolvedValueOnce("caller-realm")
    .mockRejectedValue(new Error("already-claimed"));
  createReleaseValidator.mockImplementation(({ host: selectedHost }) => ({
    verifyCached: jest.fn(async (selectedCombo) => {
      if (selectedCombo.runtimeId !== selectedHost.runtimeId)
        throw new Error("current-host-runtime-incompatible");
      trace.push("verified-host:" + selectedHost.runtimeId);
    }),
    validate: jest.fn(async () => {
      throw new Error("offline-test");
    }),
    downloadRequest: jest.fn(),
  }));
  const hooks = {
    dispose: jest.fn(async () => {}),
    verifyInstalled: jest.fn(async () => {}),
    installArtifact: jest.fn(async () => {}),
  };
  let installerCount = 0;
  createNativeReleaseInstaller.mockImplementation(() => {
    if (installerCount++ === 0) return hooks;
    return {
      dispose: jest.fn(async () => {}),
      installArtifact: jest.fn(async () => {
        throw new Error("historical-install-forbidden");
      }),
      verifyInstalled: jest.fn(async () => {
        if (options.missingHistoricalArtifact)
          throw new Error("historical-artifact-missing");
        trace.push("historical-inventory-verified");
      }),
    };
  });
  const moduleStorage = {
    installedHandle: jest.fn(async (namespace) => namespace + "/verified"),
  };
  NativeModuleStorage.mockImplementation(() => moduleStorage);
  const bind = jest.fn(async () => {});
  RepackLocalRuntime.mockImplementation(() => ({ bind }));
  const network = jest.fn(async () => ({ status: 503, bodyText: "{}" }));
  network.dispose = jest.fn(async () => {});
  createNativeNetworkTransport.mockReturnValue(network);
  const counters = {
    demo_a: { mounted: 0, unmounted: 0 },
    demo_b: { mounted: 0, unmounted: 0 },
  };
  const RemoteA = ({ onFoundationReady }) => {
    React.useEffect(() => {
      counters.demo_a.mounted++;
      return () => {
        counters.demo_a.unmounted++;
      };
    }, []);
    return React.createElement("ReleaseA", { onFoundationReady });
  };
  const RemoteB = ({ onFoundationReady }) => {
    React.useEffect(() => {
      counters.demo_b.mounted++;
      return () => {
        counters.demo_b.unmounted++;
      };
    }, []);
    return React.createElement("ReleaseB", { onFoundationReady });
  };
  loadRemote.mockImplementation(async (id) => ({
    default: id === "demo_a/App" ? RemoteA : RemoteB,
    foundationModuleIdentity: fixture.expectedIdentities[id.split("/")[0]],
  }));
  const client = {
    snapshot: () => p.configSnapshot(),
    isModuleEnabled: (id) => !p.gate.snapshot().disabledModules.includes(id),
  };
  useHostServices.mockReturnValue({ profile: "diagnostic-services", sessionRequired: false,
    installationId: "synthetic-installation",
    ...(options.upgrade
      ? { upgradeRequired: true, upgrade: { client: options.upgrade.client } }
      : {}),
    configuration: {
      policy: gate,
      client,
      refresh: jest.fn(async () => client.snapshot()),
    },
  });
  const originalCancel = originalReleaseCancelLaunch;
  const markHealthy = jest.spyOn(ReleaseRuntime.prototype, "markHealthy"),
    markFailed = jest.spyOn(ReleaseRuntime.prototype, "markFailed"),
    cancelLaunch = jest.spyOn(ReleaseRuntime.prototype, "cancelLaunch"),
    reconcile = jest.spyOn(
      ReleaseRuntime.prototype,
      "reconcilePolicyCancellationNow",
    );
  cancelLaunch.mockImplementation(async function (ticket) {
    trace.push("shared-cancel");
    return originalCancel.call(this, ticket);
  });
  return {
    ...p,
    gate,
    combo,
    boot,
    authority,
    healthAuthority,
    readNativeHealth: () => structuredClone(healthProof),
    readNativeFailureCount: () => nativeFailureCount,
    readNativePending: () => structuredClone(pending),
    trace,
    reserve,
    confirm,
    begin,
    bind,
    network,
    hooks,
    markHealthy,
    markFailed,
    cancelLaunch,
    reconcile,
    counters,
    RemoteA,
    RemoteB,
    readState: () => structuredClone(stored.state),
  };
}

test("Release actual A+B effect reserves once only after both imports; real complete onReady set is required before health", async () => {
  const m = await releaseCaller(),
    a = deferred(),
    b = deferred();
  loadRemote.mockImplementation((id) =>
    id === "demo_a/App" ? a.promise : b.promise,
  );
  const tree = await mount(React.createElement(ReleaseHost, null, "normal"));
  expect(m.reserve).not.toHaveBeenCalled();
  expect(m.counters.demo_a.mounted).toBe(0);
  await act(async () => {
    a.resolve({ default: m.RemoteA, foundationModuleIdentity: "demo_a:v1" });
    await flush();
  });
  expect(m.reserve).not.toHaveBeenCalled();
  expect(tree.root.findAllByType("ReleaseA")).toHaveLength(0);
  await act(async () => {
    b.resolve({ default: m.RemoteB, foundationModuleIdentity: "demo_b:v1" });
    await flush();
  });
  expect(m.begin).toHaveBeenCalledWith(
    ["demo_a", "demo_b"],
    expect.objectContaining({ generation: 0, kind: "release" }),
  );
  expect(m.reserve).toHaveBeenCalledTimes(1);
  expect(m.confirm).not.toHaveBeenCalled();
  expect(m.counters.demo_a.mounted).toBe(1);
  expect(m.counters.demo_b.mounted).toBe(1);
  const readyA = tree.root.findByType("ReleaseA").props.onFoundationReady,
    readyB = tree.root.findByType("ReleaseB").props.onFoundationReady;
  await act(async () => {
    readyA("demo_a:v1");
    readyA("demo_a:v1");
    readyB("wrong");
    await flush();
  });
  expect(m.confirm).not.toHaveBeenCalled();
  expect(m.markHealthy).not.toHaveBeenCalled();
  await act(async () => {
    readyB("demo_b:v1");
    readyA("demo_a:v1");
    await flush();
  });
  expect(m.confirm).toHaveBeenCalledTimes(1);
  expect(m.markHealthy).toHaveBeenCalledTimes(1);
  expect(m.markHealthy).toHaveBeenCalledWith(
    expect.objectContaining({ moduleIds: ["demo_a", "demo_b"] }),
    ["demo_a", "demo_b"],
  );
  expect(m.healthAuthority.prepare).toHaveBeenCalledTimes(1);
  expect(m.healthAuthority.ack).toHaveBeenCalledTimes(1);
  expect(m.boot.markRelease).not.toHaveBeenCalledWith(expect.anything(), true);
  expect(m.readState().current).toBe(m.combo.releaseId);
  expect(m.cancelLaunch).not.toHaveBeenCalled();
  expect(m.markFailed).not.toHaveBeenCalled();
});

test("Release disabled A before admission gives zero import/mount and cannot publish B-only health", async () => {
  const m = await releaseCaller({ disabled: ["demo_a"] });
  const tree = await mount(React.createElement(ReleaseHost, null, "normal"));
  expect(loadRemote).not.toHaveBeenCalled();
  expect(m.bind).not.toHaveBeenCalled();
  expect(m.reserve).not.toHaveBeenCalled();
  expect(m.counters.demo_a.mounted + m.counters.demo_b.mounted).toBe(0);
  expect(tree.root.findAllByType("ReleaseB")).toHaveLength(0);
  expect(m.markHealthy).not.toHaveBeenCalled();
});

test("Release ticket with only A cannot reserve/mount or ACK the frozen expected A+B combo", async () => {
  const m = await releaseCaller({ modules: ["demo_a"] });
  await mount(React.createElement(ReleaseHost, null, "normal"));
  expect(loadRemote).not.toHaveBeenCalled();
  expect(m.reserve).not.toHaveBeenCalled();
  expect(m.confirm).not.toHaveBeenCalled();
  expect(m.markHealthy).not.toHaveBeenCalled();
  expect(m.markFailed).toHaveBeenCalledTimes(1);
});

test("Release policy kill during import uses native durable cancel before shared cancel/ACK, never artifact failure or late mount", async () => {
  const m = await releaseCaller(),
    late = deferred();
  loadRemote.mockImplementation(() => late.promise);
  const tree = await mount(React.createElement(ReleaseHost, null, "normal"));
  await act(async () => {
    m.change({ revision: 2, disabledModules: ["demo_a"] });
    await flush();
  });
  expect(m.boot.cancelRelease).toHaveBeenCalledTimes(1);
  expect(m.cancelLaunch).toHaveBeenCalledTimes(1);
  expect(m.trace.indexOf("native-cancel")).toBeLessThan(
    m.trace.indexOf("shared-cancel"),
  );
  expect(m.authority.ack).toHaveBeenCalledTimes(1);
  expect(m.readState().launching).toBe(null);
  expect(m.readState().candidate).toBe(m.combo.releaseId);
  expect(m.markFailed).not.toHaveBeenCalled();
  expect(m.markHealthy).not.toHaveBeenCalled();
  await act(async () => {
    late.resolve({ default: m.RemoteA, foundationModuleIdentity: "demo_a:v1" });
    await flush();
  });
  expect(m.reserve).not.toHaveBeenCalled();
  expect(tree.root.findAllByType("ReleaseA")).toHaveLength(0);
});

test("Release ordinary load rejection is real markFailed despite permit cancellation, and never policy-cancelled", async () => {
  const m = await releaseCaller();
  loadRemote.mockImplementation(async (id) => {
    if (id === "demo_a/App")
      return { default: m.RemoteA, foundationModuleIdentity: "demo_a:v1" };
    throw new Error("ordinary-module-b-load-failed");
  });
  await mount(React.createElement(ReleaseHost, null, "normal"));
  expect(loadRemote).toHaveBeenCalledTimes(2);
  expect(m.counters.demo_a.mounted).toBe(0);
  expect(m.markFailed).toHaveBeenCalledTimes(1);
  expect(m.boot.markRelease).toHaveBeenCalledWith(expect.anything(), false);
  expect(m.boot.cancelRelease).not.toHaveBeenCalled();
  expect(m.cancelLaunch).not.toHaveBeenCalled();
  expect(m.reserve).not.toHaveBeenCalled();
  expect(m.markHealthy).not.toHaveBeenCalled();
});

test("Release reserved A-ready/B-not-ready kill cancels whole combo; old B ready and higher policy restoration cannot fill health", async () => {
  const m = await releaseCaller();
  const tree = await mount(React.createElement(ReleaseHost, null, "normal"));
  const a = tree.root.findByType("ReleaseA").props.onFoundationReady;
  const b = tree.root.findByType("ReleaseB").props.onFoundationReady;
  await act(async () => {
    a("demo_a:v1");
    await flush();
  });
  expect(m.markHealthy).not.toHaveBeenCalled();
  expect(m.confirm).not.toHaveBeenCalled();
  await act(async () => {
    m.change({ revision: 2, disabledModules: ["demo_a"] });
    await flush();
  });
  expect(m.boot.cancelRelease).toHaveBeenCalledTimes(1);
  expect(m.cancelLaunch).toHaveBeenCalledTimes(1);
  expect(m.counters.demo_a.unmounted).toBe(1);
  expect(m.counters.demo_b.unmounted).toBe(1);
  await act(async () => {
    m.change({ revision: 3, disabledModules: [] });
    b("demo_b:v1");
    a("demo_a:v1");
    await flush();
  });
  expect(m.confirm).not.toHaveBeenCalled();
  expect(m.markHealthy).not.toHaveBeenCalled();
  expect(m.boot.markRelease).not.toHaveBeenCalled();
  expect(m.markFailed).not.toHaveBeenCalled();
  expect(m.readState().candidate).toBe(m.combo.releaseId);
  expect(m.readState().current).toBe(null);
});

test("Release running healthy combo kill really unmounts both children; consumed tickets and old ready cannot be cancelled/re-ACKed", async () => {
  const m = await releaseCaller();
  const tree = await mount(React.createElement(ReleaseHost, null, "normal"));
  const a = tree.root.findByType("ReleaseA").props.onFoundationReady,
    b = tree.root.findByType("ReleaseB").props.onFoundationReady;
  await act(async () => {
    a("demo_a:v1");
    b("demo_b:v1");
    await flush();
  });
  await act(async () => {
    m.change({ revision: 2, disabledModules: ["demo_a"] });
    await flush();
  });
  expect(m.counters.demo_a.unmounted).toBe(1);
  expect(m.counters.demo_b.unmounted).toBe(1);
  expect(tree.root.findAllByType("ReleaseA")).toHaveLength(0);
  expect(m.boot.cancelRelease).not.toHaveBeenCalled();
  expect(m.cancelLaunch).not.toHaveBeenCalled();
  await act(async () => {
    a("demo_a:v1");
    b("demo_b:v1");
    await flush();
  });
  expect(m.confirm).toHaveBeenCalledTimes(1);
  expect(m.markHealthy).toHaveBeenCalledTimes(1);
  expect(m.markFailed).not.toHaveBeenCalled();
  expect(m.readState().current).toBe(m.combo.releaseId);
});

test("Release current native authority pending journal is reconciled before a new scoped ticket executes", async () => {
  const m = await releaseCaller({ recovery: true });
  const tree = await mount(React.createElement(ReleaseHost, null, "normal"));
  expect(m.reconcile).toHaveBeenCalledTimes(1);
  expect(m.authority.ack).toHaveBeenCalledTimes(1);
  expect(m.boot.beginReleaseScoped).toHaveBeenCalledWith(
    expect.objectContaining({ moduleIds: ["demo_a", "demo_b"] }),
    "a".repeat(64),
  );
  expect(m.trace.indexOf("native-ack")).toBeLessThan(
    m.trace.indexOf("native-begin"),
  );
  expect(m.reserve).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByType("ReleaseA")).toHaveLength(1);
  const a = tree.root.findByType("ReleaseA").props.onFoundationReady,
    b = tree.root.findByType("ReleaseB").props.onFoundationReady;
  await act(async () => {
    a("demo_a:v1");
    b("demo_b:v1");
    await flush();
  });
  expect(m.markHealthy).toHaveBeenCalledTimes(1);
});

function controlledUpgrade(initial = true) {
  let allowed = initial;
  const listeners = new Set();
  return {
    client: {
      canEnterModules: () => allowed,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    change(next) {
      allowed = next;
      for (const listener of [...listeners]) listener();
    },
  };
}
test("C30 mandatory host performs zero release IO, preparation, imports and native launch", async () => {
  const upgrade = controlledUpgrade(false),
    m = await releaseCaller({ upgrade });
  const tree = await mount(React.createElement(ReleaseHost, null, "normal"));
  expect(m.network).not.toHaveBeenCalled();
  expect(createNativeReleaseInstaller).not.toHaveBeenCalled();
  expect(NativeComboStorage.create).not.toHaveBeenCalled();
  expect(m.boot.beginReleaseScoped).not.toHaveBeenCalled();
  expect(loadRemote).not.toHaveBeenCalled();
  expect(JSON.stringify(tree.toJSON())).toContain("blocked");
});
test("C30 withdrawal while native begin is physical pending cancels exact ticket only after begin settles", async () => {
  const upgrade = controlledUpgrade(),
    nativeBegin = deferred(),
    m = await releaseCaller({ upgrade, nativeBegin });
  await mount(React.createElement(ReleaseHost));
  expect(m.boot.beginReleaseScoped).toHaveBeenCalledTimes(1);
  await act(async () => {
    upgrade.change(false);
    await flush();
  });
  expect(m.boot.cancelRelease).not.toHaveBeenCalled();
  await act(async () => {
    nativeBegin.resolve();
    await flush();
  });
  expect(m.boot.cancelRelease).toHaveBeenCalledWith(
    m.boot.beginReleaseScoped.mock.calls[0][0],
  );
  expect(m.cancelLaunch).toHaveBeenCalledTimes(1);
  expect(m.markFailed).not.toHaveBeenCalled();
  expect(m.markHealthy).not.toHaveBeenCalled();
  expect(loadRemote).not.toHaveBeenCalled();
  expect(m.trace.indexOf("native-cancel")).toBeLessThan(
    m.trace.indexOf("shared-cancel"),
  );
});
test("C30 withdrawal during remote import aborts owned entry without counting ordinary failure", async () => {
  const upgrade = controlledUpgrade(),
    m = await releaseCaller({ upgrade }),
    load = deferred();
  loadRemote.mockImplementation(() => load.promise);
  const tree = await mount(React.createElement(ReleaseHost));
  await act(async () => {
    upgrade.change(false);
    await flush();
  });
  expect(m.cancelLaunch).toHaveBeenCalledTimes(1);
  expect(m.markFailed).not.toHaveBeenCalled();
  await act(async () => {
    load.resolve({ default: m.RemoteA, foundationModuleIdentity: "demo_a:v1" });
    await flush();
  });
  expect(tree.root.findAllByType("ReleaseA")).toHaveLength(0);
  expect(m.markHealthy).not.toHaveBeenCalled();
});
test("C30 healthy ticket withdrawal unmounts both real children without reversing committed healthy outcome", async () => {
  const upgrade = controlledUpgrade(),
    m = await releaseCaller({ upgrade });
  const tree = await mount(React.createElement(ReleaseHost));
  await act(async () => {
    tree.root.findByType("ReleaseA").props.onFoundationReady("demo_a:v1");
    tree.root.findByType("ReleaseB").props.onFoundationReady("demo_b:v1");
    await flush();
  });
  expect(m.markHealthy).toHaveBeenCalledTimes(1);
  expect(m.healthAuthority.prepare).toHaveBeenCalledTimes(1);
  expect(m.healthAuthority.ack).toHaveBeenCalledTimes(1);
  expect(m.boot.markRelease).not.toHaveBeenCalledWith(expect.anything(), true);
  await act(async () => {
    upgrade.change(false);
    await flush();
  });
  expect(m.counters.demo_a.unmounted).toBe(1);
  expect(m.counters.demo_b.unmounted).toBe(1);
  expect(m.boot.cancelRelease).not.toHaveBeenCalled();
  expect(m.cancelLaunch).not.toHaveBeenCalled();
  expect(m.markFailed).not.toHaveBeenCalled();
  expect(JSON.stringify(tree.toJSON())).toContain("fresh-realm-required");
});

test("C30 ordinary owner unmount cancels its exact unconsumed launch without crash or failed health", async () => {
  const m = await releaseCaller();
  const tree = await mount(React.createElement(ReleaseHost));
  expect(m.boot.beginReleaseScoped).toHaveBeenCalledTimes(1);
  await act(async () => {
    tree.unmount();
    await flush();
  });
  expect(m.boot.cancelRelease).toHaveBeenCalledWith(
    m.boot.beginReleaseScoped.mock.calls[0][0],
  );
  expect(m.cancelLaunch).toHaveBeenCalledTimes(1);
  expect(m.markHealthy).not.toHaveBeenCalled();
  expect(m.markFailed).not.toHaveBeenCalled();
  expect(m.boot.markRelease).not.toHaveBeenCalled();
  expect(m.readState().launching).toBeNull();
  expect(m.trace.indexOf("native-cancel")).toBeLessThan(
    m.trace.indexOf("shared-cancel"),
  );
});
test("C30 already dispatched healthy write settles truthfully after withdrawal without replacing fresh-realm UI", async () => {
  const upgrade = controlledUpgrade(),
    m = await releaseCaller({ upgrade }),
    healthy = deferred();
  const actualHealthy = m.markHealthy.getMockImplementation();
  m.markHealthy.mockImplementation(async function (...args) {
    await healthy.promise;
    return actualHealthy.apply(this, args);
  });
  const tree = await mount(React.createElement(ReleaseHost));
  await act(async () => {
    tree.root.findByType("ReleaseA").props.onFoundationReady("demo_a:v1");
    tree.root.findByType("ReleaseB").props.onFoundationReady("demo_b:v1");
    await flush();
  });
  expect(m.markHealthy).toHaveBeenCalledTimes(1);
  await act(async () => {
    upgrade.change(false);
    await flush();
  });
  expect(m.counters.demo_a.unmounted).toBe(1);
  expect(m.counters.demo_b.unmounted).toBe(1);
  await act(async () => {
    healthy.resolve();
    await flush();
  });
  expect(m.healthAuthority.prepare).toHaveBeenCalledTimes(1);
  expect(m.healthAuthority.ack).toHaveBeenCalledTimes(1);
  expect(m.boot.markRelease).not.toHaveBeenCalledWith(expect.anything(), true);
  expect(m.readState().current).toBe(m.combo.releaseId);
  expect(m.boot.cancelRelease).not.toHaveBeenCalled();
  expect(m.cancelLaunch).not.toHaveBeenCalled();
  expect(m.markFailed).not.toHaveBeenCalled();
  const rendered = JSON.stringify(tree.toJSON());
  expect(rendered).toContain("fresh-realm-required");
  expect(rendered).not.toContain("healthy · modules");
});

test("B13 mandatory health capability is fail-closed before native launch, imports or healthy fallback", async () => {
  const m = await releaseCaller({ missingHealthAuthority: true });
  await mount(React.createElement(ReleaseHost));
  expect(m.boot.healthAuthority).toHaveBeenCalledTimes(1);
  expect(m.boot.beginReleaseScoped).not.toHaveBeenCalled();
  expect(loadRemote).not.toHaveBeenCalled();
  expect(m.boot.markRelease).not.toHaveBeenCalled();
  expect(m.markHealthy).not.toHaveBeenCalled();
  expect(m.readState().current).toBeNull();
});

test("B13 native prepare crossing its ready deadline cannot publish current or call legacy healthy ACK", async () => {
  let time = Date.now();
  jest.spyOn(Date, "now").mockImplementation(() => time);
  const beforeLock = deferred(),
    m = await releaseCaller({ nativePrepareBeforeLock: beforeLock });
  const tree = await mount(React.createElement(ReleaseHost));
  await act(async () => {
    tree.root.findByType("ReleaseA").props.onFoundationReady("demo_a:v1");
    tree.root.findByType("ReleaseB").props.onFoundationReady("demo_b:v1");
    await flush();
  });
  expect(m.healthAuthority.prepare).toHaveBeenCalledTimes(1);
  expect(m.readState().current).toBeNull();
  await act(async () => {
    time += 16000;
    beforeLock.resolve();
    await flush();
  });
  expect(m.readNativeFailureCount()).toBe(1);
  expect(m.readNativeHealth()).toBeNull();
  expect(m.readNativePending()).toBeNull();
  expect(m.readState().current).toBeNull();
  expect(m.readState().candidate).toBe(m.combo.releaseId);
  expect(m.healthAuthority.ack).not.toHaveBeenCalled();
  expect(m.boot.markRelease).not.toHaveBeenCalledWith(expect.anything(), true);
  expect(m.markFailed).not.toHaveBeenCalled(); // native deadline owns its single failure; JS must not double-count.
  expect(JSON.stringify(tree.toJSON())).toContain(
    "health-commit-recovery-required",
  );
  expect(JSON.stringify(tree.toJSON())).not.toContain("healthy · modules");
});

test("B13 native accepted readiness remains healthy when shared/native ACK settles after the deadline", async () => {
  let time = Date.now();
  jest.spyOn(Date, "now").mockImplementation(() => time);
  const nativeAck = deferred(),
    m = await releaseCaller({ nativeHealthAck: nativeAck });
  const tree = await mount(React.createElement(ReleaseHost));
  const readyA = tree.root.findByType("ReleaseA").props.onFoundationReady;
  const readyB = tree.root.findByType("ReleaseB").props.onFoundationReady;
  await act(async () => {
    readyA("demo_a:v1");
    readyB("demo_b:v1");
    await flush();
  });
  expect(m.readNativePending()).toBeNull();
  expect(m.readNativeHealth().status).toBe("pending");
  expect(m.readState().current).toBe(m.combo.releaseId);
  expect(m.readState().launching).toBeNull();
  expect(m.readState().healthCommit.status).toBe("pending");
  await act(async () => {
    time += 16000;
    readyA("demo_a:v1");
    readyB("demo_b:v1");
    nativeAck.resolve();
    await flush();
  });
  expect(m.readNativeHealth().status).toBe("acknowledged");
  expect(m.readNativeFailureCount()).toBe(0);
  expect(m.readState().healthCommit).toBeNull();
  expect(m.readState().current).toBe(m.combo.releaseId);
  expect(m.healthAuthority.prepare).toHaveBeenCalledTimes(1);
  expect(m.healthAuthority.ack).toHaveBeenCalledTimes(1);
  expect(m.boot.markRelease).not.toHaveBeenCalled();
  expect(m.markFailed).not.toHaveBeenCalled();
  expect(m.boot.cancelRelease).not.toHaveBeenCalled();
  expect(JSON.stringify(tree.toJSON())).toContain(
    "healthy · modules:2 · offline",
  );
  expect(JSON.stringify(tree.toJSON())).not.toContain("failed");
});

test("B13 cold pending native health is reconciled before provision and new scoped launch", async () => {
  const m = await releaseCaller({ healthRecovery: true });
  await mount(React.createElement(ReleaseHost));
  expect(m.healthAuthority.ack).toHaveBeenCalledTimes(1);
  expect(m.trace.indexOf("native-health-acknowledged")).toBeLessThan(
    m.trace.indexOf("native-begin"),
  );
  expect(m.readState().current).toBe(m.combo.releaseId);
  expect(m.readState().candidate).toBeNull();
  expect(m.readState().launching.id).not.toBe("old-launch");
  expect(m.readNativeHealth()).toBeNull(); // New native scoped begin owns clearing the retained ACK.
  expect(m.markFailed).not.toHaveBeenCalled();
  expect(m.boot.markRelease).not.toHaveBeenCalled();
});

test("B13 cross-binary prior health uses signed historical host and inventory, then cannot execute its incompatible runtime", async () => {
  const previousRuntime = "android:sha256:" + "f".repeat(64);
  const m = await releaseCaller({
    healthRecovery: true,
    historicalRuntimeId: previousRuntime,
  });
  await mount(React.createElement(ReleaseHost));
  expect(m.healthAuthority.ack).toHaveBeenCalledTimes(1);
  expect(m.trace).toContain("verified-host:" + previousRuntime);
  expect(
    m.trace.filter((value) => value === "historical-inventory-verified"),
  ).toHaveLength(2);
  expect(m.readNativeHealth().status).toBe("acknowledged");
  expect(m.readState().healthCommit).toBeNull();
  expect(m.readState().launching).toBeNull();
  expect(m.readState().current).toBeNull(); // current-host verification discarded the incompatible old combo.
  expect(m.boot.beginReleaseScoped).not.toHaveBeenCalled();
  expect(loadRemote).not.toHaveBeenCalled();
  expect(m.markFailed).not.toHaveBeenCalled();
  expect(m.readNativeFailureCount()).toBe(0);
});

test("B13 missing historical bytes preserve prior healthy proof and prevent fallback into incompatible execution", async () => {
  const previousRuntime = "android:sha256:" + "f".repeat(64);
  const m = await releaseCaller({
    healthRecovery: true,
    historicalRuntimeId: previousRuntime,
    missingHistoricalArtifact: true,
  });
  await mount(React.createElement(ReleaseHost));
  expect(m.healthAuthority.ack).not.toHaveBeenCalled();
  expect(m.readNativeHealth().status).toBe("pending");
  expect(m.readState().launching.id).toBe("old-launch");
  expect(m.readState().current).toBeNull();
  expect(m.boot.beginReleaseScoped).not.toHaveBeenCalled();
  expect(loadRemote).not.toHaveBeenCalled();
  expect(m.markFailed).not.toHaveBeenCalled();
  expect(m.readNativeFailureCount()).toBe(0);
});

test("B14 actual Host persists offline healthy receipt after native ACK and cold-flushes original launch before new readiness", async () => {
  const first = await releaseCaller();
  const tree = await mount(React.createElement(ReleaseHost));
  await act(async () => {
    tree.root.findByType("ReleaseA").props.onFoundationReady("demo_a:v1");
    tree.root.findByType("ReleaseB").props.onFoundationReady("demo_b:v1");
    await flush();
  });
  const saved = first.readState();
  expect(first.readNativeHealth().status).toBe("acknowledged");
  expect(saved.healthCommit).toBeNull();
  expect(saved.healthOutbox.events).toHaveLength(1);
  const oldEvent = saved.healthOutbox.events[0];
  expect(oldEvent.status).toBe("ready");
  await act(async () => {
    tree.unmount();
    await flush();
  });
  trees.splice(trees.indexOf(tree), 1);

  const cold = await releaseCaller({ initialState: saved });
  const reports = [];
  cold.network.mockImplementation(async (request) => {
    if (request.url.includes("/provision"))
      return {
        status: 200,
        bodyText: JSON.stringify({
          token: "r".repeat(32),
          expiresAt: Date.now() + 60000,
        }),
      };
    if (request.url.endsWith("/health")) {
      const body = JSON.parse(request.body);
      reports.push(body);
      expect(cold.healthAuthority.prepare).not.toHaveBeenCalled();
      expect(cold.readState().healthOutbox.events[0].status).toBe("ready");
      return {
        status: 200,
        bodyText: JSON.stringify({ accepted: true, duplicate: false }),
      };
    }
    return { status: 503, bodyText: "{}" };
  });
  await mount(React.createElement(ReleaseHost));
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({
    launchId: oldEvent.launchId,
    releaseId: oldEvent.releaseId,
    generation: oldEvent.generation,
    outcome: "healthy",
  });
  expect(cold.readState().healthOutbox.events).toHaveLength(0);
  expect(cold.readState().launching.id).not.toBe(oldEvent.launchId);
  expect(cold.healthAuthority.prepare).not.toHaveBeenCalled();
});

test.each([
  { status: 200, ack: { accepted: true } },
  { status: 202, ack: { accepted: true, duplicate: false } },
])(
  "B14 Host rejects incomplete or non-200 health ACK ($status) and retains sealed event",
  async ({ status, ack }) => {
    const first = await releaseCaller({ healthRecovery: true });
    const initial = await mount(React.createElement(ReleaseHost));
    const saved = first.readState();
    expect(saved.healthOutbox.events).toHaveLength(1);
    await act(async () => {
      initial.unmount();
      await flush();
    });
    trees.splice(trees.indexOf(initial), 1);
    // The interrupted new ticket is explicitly cancelled by Host unmount; retain
    // the native-ACKed prior receipt and its ready event in the cloned cold model.
    const afterUnmount = first.readState();
    const cold = await releaseCaller({ initialState: afterUnmount });
    cold.network.mockImplementation(async (request) => {
      if (request.url.includes("/provision"))
        return {
          status: 200,
          bodyText: JSON.stringify({
            token: "r".repeat(32),
            expiresAt: Date.now() + 60000,
          }),
        };
      if (request.url.endsWith("/health"))
        return { status, bodyText: JSON.stringify(ack) };
      return { status: 503, bodyText: "{}" };
    });
    const tree = await mount(React.createElement(ReleaseHost));
    expect(cold.readState().healthOutbox.events).toEqual(
      saved.healthOutbox.events,
    );
    expect(tree.root.findAllByType("ReleaseA")).toHaveLength(1);
    expect(tree.root.findAllByType("ReleaseB")).toHaveLength(1);
    expect(cold.healthAuthority.prepare).not.toHaveBeenCalled();
  },
);

test("B14 withdrawal while shared beginLaunch returns late establishes native cancellation proof before shared cancel", async () => {
  const upgrade=controlledUpgrade(), issued=deferred(), released=deferred();
  const m=await releaseCaller({upgrade});
  jest.spyOn(ReleaseRuntime.prototype,"beginLaunch").mockImplementation(async function(){
    const ticket=await originalReleaseBeginLaunch.call(this);
    issued.resolve();
    await released.promise;
    return ticket;
  });
  await mount(React.createElement(ReleaseHost));
  await issued.promise;
  expect(m.readState().launching).not.toBe(null);
  expect(m.boot.beginReleaseScoped).not.toHaveBeenCalled();
  await act(async()=>{upgrade.change(false);await flush();});
  expect(m.cancelLaunch).not.toHaveBeenCalled();
  await act(async()=>{released.resolve();await flush();});
  expect(m.trace).toEqual(expect.arrayContaining(["native-begin","native-cancel","shared-cancel","native-ack"]));
  expect(m.trace.indexOf("native-begin")).toBeLessThan(m.trace.indexOf("native-cancel"));
  expect(m.trace.indexOf("native-cancel")).toBeLessThan(m.trace.indexOf("shared-cancel"));
  expect(m.readState().launching).toBe(null);
  expect(m.readState().candidate).toBe(m.combo.releaseId);
  expect(m.readNativeFailureCount()).toBe(0);
  expect(m.markFailed).not.toHaveBeenCalled();
  expect(m.markHealthy).not.toHaveBeenCalled();
  expect(loadRemote).not.toHaveBeenCalled();
});
