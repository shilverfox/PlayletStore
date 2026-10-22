// Actual ReleaseHost + actual ReleaseRuntime/policy. Synthetic native/transport/signature/inventory adapters, no device claim.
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
jest.mock("../../apps/mobile/host-modules.json", () => ({
  ...jest.requireActual("../../apps/mobile/host-modules.json"),
  modules: {...jest.requireActual("../../apps/mobile/host-modules.json").modules,
    catalog_final:{runtimeIdentity:'catalog_final:v1',expose:'./App',entryRoute:'App',usages:['release']}}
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

jest.mock('../../apps/mobile/module-host-acceptance.json',()=>{
 const f=jest.requireActual('../../apps/mobile/src/foundation/releaseFixture.json');
 return {schemaVersion:1,enabled:true,profile:'diagnostic-services',scope:f.scope,expectedIdentities:{catalog_final:'catalog_final:v1'},platforms:{android:{binaryAppId:'com.boilerplate',baseline:'build-inputs',sdkVersion:'1.0.0',sdkCapabilities:[],modules:{},osApi:34},ios:{binaryAppId:'org.reactjs.native.example.Boilerplate',baseline:'build-inputs',sdkVersion:'1.0.0',sdkCapabilities:[],modules:{},osApi:26}},release:{origin:f.origin,provisionOrigin:f.provisionUrl.slice(0,-'/provision'.length),releasePublicKeys:f.releasePublicKeys,artifactPublicKeys:f.artifactPublicKeys},configuration:{origin:'http://127.0.0.1:19800',provisionOrigin:'http://127.0.0.1:19801',audienceId:'synthetic-anonymous',publicKeys:f.releasePublicKeys,declaration:{features:{},modules:['catalog_final','host-recovery'],protectedModules:['host-recovery']}}};
});
global.__FOUNDATION_ACCEPTANCE_BASELINE__={platform:'android',host:jest.requireActual('../../apps/mobile/src/foundation/releaseFixture.json').hosts.android};
const {getCompiledHostAcceptance}=require('../../apps/mobile/src/foundation/host-acceptance');
const compiledAcceptance=getCompiledHostAcceptance();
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
  modules: ["demo_a", "demo_b", "catalog_final", "host-recovery"],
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


const releaseFixture=require('../../apps/mobile/src/foundation/releaseFixture.json');
function selection(value={catalog_final:'catalog_final:v1'}) {releaseFixture.expectedIdentities={...value};}
beforeEach(()=>{selection();for(const id of ['catalog_final','demo_a','demo_b'])delete globalThis[id];});
afterEach(()=>{for(const id of ['catalog_final','demo_a','demo_b'])delete globalThis[id];});
function Catalog({onFoundationReady}) {return React.createElement('CatalogFinal',{onFoundationReady});}
async function catalog(options={}) {
 const result=await releaseCaller({modules:['catalog_final'],...options});
 loadRemote.mockImplementation(async id=>({default:Catalog,foundationModuleIdentity:id==='catalog_final/App'?'catalog_final:v1':'wrong'}));
 return result;
}
test('registered catalog-only full combo binds and imports dynamic local remote; exact ready performs actual health state machine once',async()=>{
 const m=await catalog();const tree=await mount(React.createElement(ReleaseHost,null,'fallback'));
 expect(loadRemote).toHaveBeenCalledWith('catalog_final/App');expect(m.bind).toHaveBeenCalledTimes(1);expect(m.begin).toHaveBeenCalledWith(['catalog_final'],expect.objectContaining({kind:'release'}));
 expect(m.markHealthy).not.toHaveBeenCalled();const ready=tree.root.findByType('CatalogFinal').props.onFoundationReady;
 await act(async()=>{ready('wrong');await flush();});expect(m.markHealthy).not.toHaveBeenCalled();
 await act(async()=>{ready('catalog_final:v1');ready('catalog_final:v1');await flush();});
 expect(m.markHealthy).toHaveBeenCalledTimes(1);expect(m.markHealthy).toHaveBeenCalledWith(expect.objectContaining({moduleIds:['catalog_final']}),['catalog_final']);expect(m.healthAuthority.prepare).toHaveBeenCalledTimes(1);expect(m.healthAuthority.ack).toHaveBeenCalledTimes(1);expect(m.readState().current).toBe(m.combo.releaseId);
});
test('unregistered descriptor identity selection is rejected before installed handle binding or remote loading',async()=>{
 const m=await catalog({modules:['unregistered']});selection({unregistered:'unregistered:v1'});await mount(React.createElement(ReleaseHost));expect(m.bind).not.toHaveBeenCalled();expect(loadRemote).not.toHaveBeenCalled();expect(m.markHealthy).not.toHaveBeenCalled();
});
test('registered id with a different compiled expected identity is rejected before remote loading',async()=>{
 const m=await catalog();selection({catalog_final:'catalog_final:v2'});await mount(React.createElement(ReleaseHost));expect(m.bind).not.toHaveBeenCalled();expect(loadRemote).not.toHaveBeenCalled();
});
test('a combo extra module cannot be substituted for explicit catalog-only selection',async()=>{
 const m=await catalog({modules:['catalog_final','demo_a']});await mount(React.createElement(ReleaseHost));expect(m.bind).not.toHaveBeenCalled();expect(loadRemote).not.toHaveBeenCalled();expect(m.markHealthy).not.toHaveBeenCalled();
});
test('signed fixture adapter returning non-App routes cannot bypass compiled expose/route registration',async()=>{
 const m=await catalog({routes:['Other']});await mount(React.createElement(ReleaseHost));expect(m.bind).not.toHaveBeenCalled();expect(loadRemote).not.toHaveBeenCalled();expect(m.markHealthy).not.toHaveBeenCalled();
});
test.each(['catalog_final','demo_b'])('fresh realm rejects already executed compiled %s even if it is outside this selected combo',async id=>{
 const m=await catalog();globalThis[id]={executed:true};await mount(React.createElement(ReleaseHost));expect(NativeModules.FoundationSecurity.claimReleaseRealm).not.toHaveBeenCalled();expect(m.bind).not.toHaveBeenCalled();expect(loadRemote).not.toHaveBeenCalled();
});
test('expected identity selection is detached from mutable fixture across local bind await',async()=>{
 const m=await catalog(),blocked=deferred();m.bind.mockImplementation(()=>blocked.promise);const tree=await mount(React.createElement(ReleaseHost));expect(m.bind).toHaveBeenCalledTimes(1);
 selection({catalog_final:'catalog_final:v2'});await act(async()=>{blocked.resolve();await flush();});
 expect(tree.root.findAllByType('CatalogFinal')).toHaveLength(1);await act(async()=>{tree.root.findByType('CatalogFinal').props.onFoundationReady('catalog_final:v1');await flush();});expect(m.healthAuthority.ack).toHaveBeenCalledTimes(1);
});
test('wrong remote export identity does not mount or report health',async()=>{
 const m=await catalog();loadRemote.mockResolvedValue({default:Catalog,foundationModuleIdentity:'catalog_final:wrong'});const tree=await mount(React.createElement(ReleaseHost));expect(tree.root.findAllByType('CatalogFinal')).toHaveLength(0);expect(m.markHealthy).not.toHaveBeenCalled();
});
test('native internal capability remains required for registered catalog',async()=>{
 const m=await catalog();NativeModules.FoundationDebug.getCapabilities.mockResolvedValue({internalHost:false});await mount(React.createElement(ReleaseHost));expect(m.bind).not.toHaveBeenCalled();expect(loadRemote).not.toHaveBeenCalled();expect(m.begin).not.toHaveBeenCalled();
});
test('running catalog policy stop removes its frame and rejects a stale ready',async()=>{
 const m=await catalog(),tree=await mount(React.createElement(ReleaseHost)),ready=tree.root.findByType('CatalogFinal').props.onFoundationReady;
 await act(async()=>{m.change({revision:2,disabledModules:['catalog_final']});await flush();});expect(tree.root.findAllByType('CatalogFinal')).toHaveLength(0);
 await act(async()=>{ready('catalog_final:v1');await flush();});expect(m.markHealthy).not.toHaveBeenCalled();expect(m.cancelLaunch).toHaveBeenCalledTimes(1);
});

async function acceptanceCaller(options={}) {
 const result=await catalog(options);

 const current=useHostServices();
 useHostServices.mockReturnValue({...current,moduleAcceptance:compiledAcceptance,appInfo:{appId:'com.boilerplate',platform:'android',runtimeId:compiledAcceptance.host.runtimeId}});
 return result;
}
test('compiled acceptance follows verified combo local bind/dynamic import/ready/native health, with no legacy selection override',async()=>{
 const m=await acceptanceCaller();selection({demo_a:'demo_a:v1'});
 const tree=await mount(React.createElement(ReleaseHost,{acceptance:compiledAcceptance}));expect(m.bind).toHaveBeenCalledTimes(1);expect(loadRemote).toHaveBeenCalledWith('catalog_final/App');
 await act(async()=>{tree.root.findByType('CatalogFinal').props.onFoundationReady('catalog_final:v1');await flush();});expect(m.healthAuthority.prepare).toHaveBeenCalledTimes(1);expect(m.healthAuthority.ack).toHaveBeenCalledTimes(1);
});
test.each(['business','internal-tools','diagnostic-producer'])('compiled ReleaseHost rejects wrong profile %s before installer/local bind/import',async profile=>{
 const m=await acceptanceCaller();useHostServices.mockReturnValue({...useHostServices(),profile});await mount(React.createElement(ReleaseHost,{acceptance:compiledAcceptance}));expect(m.bind).not.toHaveBeenCalled();expect(loadRemote).not.toHaveBeenCalled();expect(m.begin).not.toHaveBeenCalled();
});
test('compiled ReleaseHost native internal=false is rejected and cannot fall through normal children',async()=>{
 const m=await acceptanceCaller();NativeModules.FoundationDebug.getCapabilities.mockResolvedValue({internalHost:false});const tree=await mount(React.createElement(ReleaseHost,{acceptance:compiledAcceptance},React.createElement('Fallback')));expect(tree.root.findAllByType('Fallback')).toHaveLength(0);expect(m.bind).not.toHaveBeenCalled();expect(loadRemote).not.toHaveBeenCalled();
});
test.each(['app','environment','channel','platform','runtimeId','audienceId'])('compiled ReleaseHost rejects policy %s drift before installing/binding/importing',async field=>{
 const m=await acceptanceCaller(),current=useHostServices(),client=current.configuration.client;
 const key=field==='app'?'appId':field;useHostServices.mockReturnValue({...current,configuration:{...current.configuration,client:{...client,snapshot:()=>({...client.snapshot(),scope:{...client.snapshot().scope,[key]:'wrong'}})}}});
 await mount(React.createElement(ReleaseHost,{acceptance:compiledAcceptance}));expect(m.bind).not.toHaveBeenCalled();expect(loadRemote).not.toHaveBeenCalled();expect(m.begin).not.toHaveBeenCalled();
});
test('compiled ReleaseHost rejects wrong actual binary identity',async()=>{const m=await acceptanceCaller();const current=useHostServices();useHostServices.mockReturnValue({...current,appInfo:{...current.appInfo,appId:'wrong.binary'}});await mount(React.createElement(ReleaseHost,{acceptance:compiledAcceptance}));expect(m.bind).not.toHaveBeenCalled();expect(loadRemote).not.toHaveBeenCalled();});

test.each([undefined,{wrong:'reference'}])('compiled ReleaseHost rejects missing/wrong Boot compiled-source marker before any module work (%s)',async marker=>{const m=await acceptanceCaller();useHostServices.mockReturnValue({...useHostServices(),moduleAcceptance:marker});await mount(React.createElement(ReleaseHost,{acceptance:compiledAcceptance}));expect(m.bind).not.toHaveBeenCalled();expect(loadRemote).not.toHaveBeenCalled();expect(m.begin).not.toHaveBeenCalled();});
