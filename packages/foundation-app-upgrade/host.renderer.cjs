const { createHash } = require("node:crypto");
jest.mock("../../apps/mobile/src/foundation/native-policy-store", () => ({
  createNativePolicyPersistence: jest.fn(),
}));
jest.mock("../foundation-native-network/src/index.ts", () => ({
  createNativeNetworkTransport: jest.fn(),
}));
jest.mock("../foundation-security/src/index.ts", () => ({
  createNativeSignatureVerifier: jest.fn(() => ({ verify: async () => false })),
}));
const {
  createNativeHostUpgrade,
} = require("../../apps/mobile/src/foundation/host-upgrade");
const {
  initializationLifetime,
} = require("../../apps/mobile/src/foundation/initialization-lifetime");
const { ModuleScope } = require("../foundation-core/src/index.ts");
const {
  createNativePolicyPersistence,
} = require("../../apps/mobile/src/foundation/native-policy-store");
const {
  createNativeNetworkTransport,
} = require("../foundation-native-network/src/index.ts");
const diagnosticCatalog = {
  targets: [
    ["android", "com.boilerplate"],
    ["ios", "org.reactjs.native.example.Boilerplate"],
  ].map(([platform, binaryAppId]) => ({
    id: "diagnostic-" + platform,
    appId: "foundation-diagnostic",
    environment: "development",
    channel: "internal",
    platform,
    binaryAppId,
    distribution: "internal",
    uri: "https://example.com/",
    label: "明确的系统测试页面",
  })),
  reasons: { compatibility: "兼容性验收" },
};
const scopes = [],
  services = [];
function scope() {
  const s = new ModuleScope({
    moduleId: "host",
    sessionId: "upgrade-initializer",
  });
  scopes.push(s);
  return s;
}
function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
const digest = async (text) => createHash("sha256").update(text).digest("hex");
function options(overrides = {}) {
  const lifetime = new AbortController();
  return {
    appInfo: {
      appId: "com.boilerplate",
      platform: "android",
      hostVersion: "1.0",
      buildId: "1",
      runtimeId: "android:sha256:" + "a".repeat(64),
    },
    configuration: {
      enabled: true,
      scope: {
        appId: "foundation-diagnostic",
        environment: "development",
        channel: "internal",
      },
      audienceId: "foundation-upgrade-synthetic-v1",
      origin: "http://127.0.0.1:9900",
      provisionUrl: "http://127.0.0.1:9901/provision",
      publicKeys: { synthetic: "synthetic" },
      runtimeIds: { android: "android:sha256:" + "a".repeat(64), ios: "" },
      catalog: diagnosticCatalog,
    },
    credentials: jest.fn(async () => {
      throw Error("offline");
    }),
    files: {},
    installationId: "a".repeat(32),
    internalHost: true,
    network: {},
    platform: "android",
    security: {},
    signal: lifetime.signal,
    ...overrides,
  };
}
let store, network;
beforeEach(() => {
  jest.clearAllMocks();
  store = {
    read: jest.fn(async () => null),
    compareAndSwap: jest.fn(async () => false),
    dispose: jest.fn(async () => {}),
  };
  network = jest.fn(async () => ({ status: 503, bodyText: "{}" }));
  network.dispose = jest.fn(async () => {});
  createNativePolicyPersistence.mockReturnValue({
    digest,
    integrity: {
      seal: async (_, body) => digest(body),
      verify: async () => false,
    },
    store,
  });
  createNativeNetworkTransport.mockReturnValue(network);
});
afterEach(async () => {
  for (const item of scopes.splice(0)) item.dispose();
  for (const service of services.splice(0)) await service.dispose();
});
test("initializer success keeps service lifetime until actual host scope disposal", async () => {
  const host = scope();
  let lifetime;
  await host.run(
    (task) => {
      lifetime = initializationLifetime(host, task);
    },
    { timeoutMs: 25 },
  );
  expect(lifetime.aborted).toBe(false);
  host.dispose();
  expect(lifetime.aborted).toBe(true);
});
test("initializer actual timeout aborts lifetime while physical provider work is pending", async () => {
  const host = scope(),
    physical = deferred();
  let lifetime;
  const task = host.run(
    async (signal) => {
      lifetime = initializationLifetime(host, signal);
      await physical.promise;
    },
    { timeoutMs: 5 },
  );
  await expect(task).rejects.toMatchObject({ code: "timeout" });
  expect(lifetime.aborted).toBe(true);
  physical.resolve();
});
test("already aborted initialization task cannot create a surviving lifetime", () => {
  const host = scope(),
    task = new AbortController();
  task.abort();
  expect(initializationLifetime(host, task.signal).aborted).toBe(true);
});
test("host checks actual AppInfo binary against compiled exact-scope binary instead of self comparing", async () => {
  const input = options();
  input.appInfo = { ...input.appInfo, appId: "com.another.host" };
  await expect(createNativeHostUpgrade(input)).rejects.toThrow(
    "upgrade-host-scope-mismatch",
  );
  expect(input.credentials).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
  expect(network.dispose).toHaveBeenCalledTimes(1);
  expect(store.dispose).toHaveBeenCalledTimes(1);
});
test("host rejects catalog with no exact scope or multiple different binary IDs before persistence or credentials", async () => {
  const input = options();
  for (const targets of [
    diagnosticCatalog.targets.filter((t) => t.platform === "ios"),
    [
      ...diagnosticCatalog.targets,
      {
        ...diagnosticCatalog.targets[0],
        id: "another-android",
        binaryAppId: "com.another.host",
      },
    ],
  ]) {
    await expect(
      createNativeHostUpgrade({
        ...input,
        configuration: {
          ...input.configuration,
          catalog: { ...diagnosticCatalog, targets },
        },
      }),
    ).rejects.toThrow("host-upgrade-binary-scope");
  }
  expect(createNativePolicyPersistence).not.toHaveBeenCalled();
  expect(input.credentials).not.toHaveBeenCalled();
});
test("real host factory timeout disposes owned client/store/transport before credential physical provider settles", async () => {
  const host = scope(),
    physical = deferred(),
    input = options({ credentials: jest.fn(() => physical.promise) });
  let initializing;
  const task = host.run(
    async (signal) => {
      initializing = createNativeHostUpgrade({
        ...input,
        signal: initializationLifetime(host, signal),
      });
      await initializing;
    },
    { timeoutMs: 100 },
  );
  await expect(task).rejects.toMatchObject({ code: "timeout" });
  expect(input.credentials).toHaveBeenCalledTimes(1);
  expect(network.dispose).toHaveBeenCalledTimes(1);
  expect(store.dispose).toHaveBeenCalledTimes(1);
  physical.resolve({
    audienceId: input.configuration.audienceId,
    expiresAt: Date.now() + 10000,
    token: "a".repeat(40),
  });
  await expect(initializing).rejects.toThrow("host-upgrade-cancelled");
  expect(network).not.toHaveBeenCalled();
});
test("valid compiled binary host constructs its isolated app-upgrade service, disposed by host signal", async () => {
  const input = options(),
    host = scope();
  const service = await host.run(
    (task) =>
      createNativeHostUpgrade({
        ...input,
        signal: initializationLifetime(host, task),
      }),
    { timeoutMs: 100 },
  );
  services.push(service);
  expect(createNativePolicyPersistence).toHaveBeenCalledWith(
    input.files,
    input.security,
    input.installationId,
    "app-upgrade",
  );
  expect(service.admission.snapshot().canMount).toBe(false);
  host.dispose();
  expect(network.dispose).toHaveBeenCalledTimes(1);
  expect(store.dispose).toHaveBeenCalledTimes(1);
  expect(service.client.snapshot().phase).toBe("disposed");
});
