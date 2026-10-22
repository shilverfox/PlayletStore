// Actual Host factories, signed ConfigClient, UpgradeController/admission and
// ModulePolicyGate. Native transport/storage are modeled; P256/HMAC are real.
const {
  createHash,
  createHmac,
  generateKeyPairSync,
  sign,
  verify,
} = require("node:crypto");
jest.mock("../../apps/mobile/src/foundation/native-policy-store", () => ({
  createNativePolicyPersistence: jest.fn(),
}));
jest.mock("../foundation-native-network/src/index.ts", () => ({
  createNativeNetworkTransport: jest.fn(),
}));
jest.mock("../foundation-security/src/index.ts", () => ({
  createNativeSignatureVerifier: jest.fn(),
}));
jest.mock("../../apps/mobile/src/foundation/host-credential-cache", () => ({
  ...jest.requireActual(
    "../../apps/mobile/src/foundation/host-credential-cache",
  ),
  createHostCredentialCache: jest.fn(),
}));
const cacheModule = require("../../apps/mobile/src/foundation/host-credential-cache");
const actualCache = jest.requireActual(
  "../../apps/mobile/src/foundation/host-credential-cache",
);
const {
  createNativeHostUpgrade,
} = require("../../apps/mobile/src/foundation/host-upgrade");
const {
  createNativeHostConfiguration,
} = require("../../apps/mobile/src/foundation/host-configuration");
const {
  createNativePolicyPersistence,
} = require("../../apps/mobile/src/foundation/native-policy-store");
const {
  createNativeNetworkTransport,
} = require("../foundation-native-network/src/index.ts");
const {
  createNativeSignatureVerifier,
} = require("../foundation-security/src/index.ts");
const { canonical } = require("../foundation-config/src/index.ts");
const { policyFeatures, upgradeDeclaration } = require("./src/schema.ts");
const hash = (text) => createHash("sha256").update(text).digest("hex");
const mac = (key, body) =>
  createHmac("sha256", "synthetic-integrity")
    .update(key + "\0" + body)
    .digest("hex");
const START = 100000;
const runtimeId = "android:sha256:" + "a".repeat(64);
const catalog = {
  targets: [
    {
      id: "android-internal",
      appId: "app",
      environment: "development",
      channel: "internal",
      platform: "android",
      binaryAppId: "com.boilerplate",
      distribution: "internal",
      uri: "https://example.com/",
      label: "Internal",
    },
  ],
  reasons: { compatibility: "Compatibility" },
};
const policy = {
  minimumVersion: "1",
  recommendedVersion: "1",
  minimumBuild: 1,
  recommendedBuild: 1,
  targetId: "android-internal",
  reasonId: "compatibility",
};
const declaration = {
  features: { enabled: { type: "boolean", default: false } },
  modules: ["demo", "host-recovery"],
  protectedModules: ["host-recovery"],
};
let services;
beforeEach(() => {
  jest.useFakeTimers({ now: START });
  jest.clearAllMocks();
  cacheModule.createHostCredentialCache.mockImplementation(
    actualCache.createHostCredentialCache,
  );
  services = [];
});
afterEach(async () => {
  for (const service of services) await service.dispose();
  jest.useRealTimers();
});

function legacyCache(options) {
  // The exact former Host renewal condition; only this dependency is replaced.
  let value;
  return {
    dispose() {
      value = undefined;
    },
    async get(signal) {
      if (!value || value.expiresAt <= Date.now())
        value = await options.load(signal);
      return value.token;
    },
  };
}
async function fixture(kind, extra = {}) {
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const scope = {
    appId: "app",
    environment: "development",
    channel: "internal",
    platform: "android",
    runtimeId,
    audienceId: "synthetic-audience",
  };
  const decl = kind === "upgrade" ? upgradeDeclaration(catalog) : declaration;
  const tokens = new Map(),
    deliveries = [];
  let serial = 0,
    saved = null,
    badIssuedAt = false;
  const credentials = jest.fn(async () => {
    const token = String(++serial).padStart(40, "a");
    const value = {
      audienceId: scope.audienceId,
      token,
      expiresAt: Date.now() + (extra.ttlMs ?? 600000),
    };
    tokens.set(token, value);
    return value;
  });
  const network = jest.fn(async ({ headers }) => {
    const credential = tokens.get(headers.Authorization?.slice(7));
    if (!credential || credential.expiresAt <= Date.now())
      return { status: 401, bodyText: "{}" };
    const payload = {
      ...scope,
      schemaVersion: 1,
      declarationSha256: hash(canonical(decl)),
      revision: 1,
      issuedAt: badIssuedAt ? START + 1 : START,
      expiresAt: Math.min(START + 3600000, credential.expiresAt),
      config: {
        features:
          kind === "upgrade" ? policyFeatures(policy) : { enabled: true },
        disabledModules: [],
        disableMode: "new-entry-and-next-restart",
      },
    };
    deliveries.push(payload);
    return {
      status: 200,
      bodyText: JSON.stringify({
        payload,
        signature: {
          algorithm: "ecdsa-p256-sha256",
          keyId: "key",
          value: sign(
            "sha256",
            Buffer.from(canonical(payload)),
            keys.privateKey,
          ).toString("base64"),
        },
      }),
    };
  });
  network.dispose = jest.fn(async () => {});
  createNativeNetworkTransport.mockReturnValue(network);
  createNativeSignatureVerifier.mockReturnValue({
    verify: async ({ payload, signature }) =>
      verify(
        "sha256",
        Buffer.from(payload),
        keys.publicKey,
        Buffer.from(signature.value, "base64"),
      ),
  });
  createNativePolicyPersistence.mockReturnValue({
    digest: async (text) => hash(text),
    integrity: {
      seal: async (key, body) => mac(key, body),
      verify: async (key, body, seal) => seal === mac(key, body),
    },
    store: {
      read: async () => saved,
      compareAndSwap: async (_, expected, next) => {
        if ((saved ? JSON.parse(saved.body).version : 0) !== expected)
          return false;
        saved = next;
        return true;
      },
      dispose: async () => {},
    },
  });
  const controller = new AbortController();
  const common = {
    configuration: {
      enabled: true,
      scope: { appId: "app", environment: "development", channel: "internal" },
      audienceId: scope.audienceId,
      origin:
        kind === "upgrade" ? "http://127.0.0.1:9900" : "http://127.0.0.1:9800",
      runtimeIds: { android: runtimeId, ios: "" },
      publicKeys: { key: "modeled-native-public-key" },
      catalog,
      declaration,
    },
    credentials,
    files: {},
    installationId: "a".repeat(32),
    internalHost: true,
    network: {},
    platform: "android",
    security: {},
    signal: controller.signal,
  };
  const service =
    kind === "upgrade"
      ? await createNativeHostUpgrade({
          ...common,
          appInfo: {
            appId: "com.boilerplate",
            platform: "android",
            hostVersion: "1",
            buildId: "1",
            runtimeId,
          },
        })
      : await createNativeHostConfiguration({
          ...common,
          runtimeId,
          generation: 1,
        });
  services.push(service);
  if (kind === "configuration") await service.refresh();
  let lease;
  if (kind === "upgrade") service.admission.markEntered();
  else {
    const permit = service.policy.begin(["demo"], {
      kind: "static",
      generation: 1,
    });
    lease = service.policy.reserveMount(permit);
    service.policy.confirmMounted(lease);
  }
  return {
    service,
    credentials,
    network,
    deliveries,
    controller,
    refresh: () =>
      kind === "upgrade" ? service.client.refresh() : service.refresh(),
    closed: () =>
      kind === "upgrade"
        ? service.admission.snapshot().restartRequired
        : service.policy.leaseSnapshot(lease).phase === "restart-required",
    badIssuedAt() {
      badIssuedAt = true;
    },
  };
}

for (const kind of ["upgrade", "configuration"]) {
  test(`${kind}: old expires-only cache closes entered realm at 10min; new credential cannot undo sticky closure`, async () => {
    cacheModule.createHostCredentialCache.mockImplementationOnce(legacyCache);
    const f = await fixture(kind);
    for (let n = 1; n <= 9; n++) {
      await jest.advanceTimersByTimeAsync(60000);
      await f.refresh();
    }
    expect(f.credentials).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(60000);
    expect(f.closed()).toBe(true);
    await f.refresh();
    expect(f.credentials).toHaveBeenCalledTimes(2);
    expect(f.closed()).toBe(true);
  });
  test(`${kind}: actual Host renews 120s before expiry; signed same-revision delivery stays usable through multiple 10min boundaries`, async () => {
    const f = await fixture(kind);
    const observed = [];
    const unsubscribe =
      kind === "upgrade"
        ? f.service.admission.subscribe(() => observed.push(f.closed()))
        : f.service.policy.subscribe(() => observed.push(f.closed()));
    for (let n = 1; n <= 25; n++) {
      await jest.advanceTimersByTimeAsync(60000);
      await f.refresh();
      expect(f.closed()).toBe(false);
    }
    unsubscribe();
    expect(f.credentials).toHaveBeenCalledTimes(4);
    expect(observed).not.toContain(true);
    expect(new Set(f.deliveries.map((p) => p.revision))).toEqual(new Set([1]));
    expect(new Set(f.deliveries.map((p) => p.issuedAt))).toEqual(
      new Set([START]),
    );
    expect(f.deliveries.at(-1).expiresAt).toBeGreaterThan(START + 1500000);
  });
  test(`${kind}: renewal failure preserves valid policy then expires closed; later success does not clear restart`, async () => {
    const f = await fixture(kind);
    const provision = f.credentials.getMockImplementation();
    await jest.advanceTimersByTimeAsync(480000);
    f.credentials.mockRejectedValue(new Error("provider-unavailable"));
    await f.refresh().catch(() => {});
    expect(f.closed()).toBe(false);
    expect(f.network).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(120000);
    expect(f.closed()).toBe(true);
    f.credentials.mockImplementation(provision);
    await f.refresh();
    expect(f.closed()).toBe(true);
    expect(f.deliveries.at(-1).expiresAt).toBeGreaterThan(Date.now());
  });
  test(`${kind}: credential refresh cannot change same-revision issuedAt`, async () => {
    const f = await fixture(kind);
    await jest.advanceTimersByTimeAsync(480000);
    f.badIssuedAt();
    await f.refresh().catch(() => {});
    expect(f.credentials).toHaveBeenCalledTimes(2);
    if (kind === "configuration")
      expect(f.service.client.snapshot().status).toBe("rejected");
    else expect(f.service.client.snapshot().phase).toBe("unavailable");
  });
  test(`${kind}: short-lived valid credential is used once, without a renewal loop`, async () => {
    const f = await fixture(kind, { ttlMs: 30000 });
    expect(f.credentials).toHaveBeenCalledTimes(1);
    expect(f.closed()).toBe(false);
    await jest.advanceTimersByTimeAsync(10000);
    await f.refresh();
    expect(f.credentials).toHaveBeenCalledTimes(2);
    expect(f.closed()).toBe(false);
  });
  test(`${kind}: wrong-audience renewal never reaches policy transport`, async () => {
    const f = await fixture(kind);
    await jest.advanceTimersByTimeAsync(480000);
    f.credentials.mockResolvedValue({
      audienceId: "other",
      token: "a".repeat(40),
      expiresAt: Date.now() + 600000,
    });
    await f.refresh().catch(() => {});
    expect(f.network).toHaveBeenCalledTimes(1);
    expect(f.closed()).toBe(false);
    await jest.advanceTimersByTimeAsync(120000);
    expect(f.closed()).toBe(true);
  });
  test(`${kind}: aborted renewal cannot send a late credential or revive disposed controls`, async () => {
    const f = await fixture(kind);
    await jest.advanceTimersByTimeAsync(480000);
    let resolve;
    f.credentials.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const pending = f.refresh().catch(() => {});
    for (let n = 0; n < 30 && !resolve; n++) await Promise.resolve();
    expect(resolve).toBeDefined();
    f.controller.abort();
    await pending;
    resolve({
      audienceId: "synthetic-audience",
      token: "a".repeat(40),
      expiresAt: Date.now() + 600000,
    });
    for (let n = 0; n < 30; n++) await Promise.resolve();
    expect(f.network).toHaveBeenCalledTimes(1);
    expect(f.network.dispose).toHaveBeenCalledTimes(1);
  });
}

test("cache handles short TTL without recursion, and expired credentials are never sent", async () => {
  const load = jest.fn(async () => ({
    audienceId: "a",
    token: "opaque",
    expiresAt: Date.now() + 1000,
  }));
  const cache = actualCache.createHostCredentialCache({
    audienceId: "a",
    load,
    scopeError: "scope",
  });
  const signal = new AbortController().signal;
  expect(await cache.get(signal)).toBe("opaque");
  expect(load).toHaveBeenCalledTimes(1);
  expect(await cache.get(signal)).toBe("opaque");
  expect(load).toHaveBeenCalledTimes(2);
  load.mockResolvedValue({
    audienceId: "a",
    token: "opaque",
    expiresAt: Date.now(),
  });
  await expect(cache.get(signal)).rejects.toThrow("scope");
  expect(load).toHaveBeenCalledTimes(3);
});
test("cache rejects wrong audience and late provider result after abort or dispose", async () => {
  let resolve;
  const load = jest.fn(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const cache = actualCache.createHostCredentialCache({
    audienceId: "a",
    load,
    scopeError: "scope",
  });
  const controller = new AbortController();
  const pending = cache.get(controller.signal);
  controller.abort();
  resolve({ audienceId: "a", token: "opaque", expiresAt: Date.now() + 600000 });
  await expect(pending).rejects.toThrow("host-credential-cancelled");
  load.mockResolvedValueOnce({
    audienceId: "b",
    token: "opaque",
    expiresAt: Date.now() + 600000,
  });
  await expect(cache.get(new AbortController().signal)).rejects.toThrow(
    "scope",
  );
  expect(load).toHaveBeenCalledTimes(2);
  const pendingDisposed = cache.get(new AbortController().signal);
  cache.dispose();
  resolve({ audienceId: "a", token: "opaque", expiresAt: Date.now() + 600000 });
  await expect(pendingDisposed).rejects.toThrow("host-credential-cancelled");
  await expect(cache.get(new AbortController().signal)).rejects.toThrow(
    "host-credential-cancelled",
  );
  expect(load).toHaveBeenCalledTimes(3);
});
