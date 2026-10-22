const mockCalls = [];
let mockConfigOptions;
jest.mock("../../../packages/foundation-native-network/src/index.ts", () => ({
  createNativeNetworkTransport: () =>
    Object.assign(
      jest.fn(async (request) => {
        mockCalls.push(request);
        return {
          status: 200,
          bodyText: JSON.stringify(
            request.url.endsWith("/provision")
              ? {
                  audienceId: "config-test",
                  expiresAt: Date.now() + 60000,
                  token: "opaque-credential",
                }
              : {},
          ),
        };
      }),
      { dispose: jest.fn(async () => {}) },
    ),
}));
jest.mock("../../../packages/foundation-security/src/index.ts", () => ({
  createNativeSignatureVerifier: jest.fn(() => ({ verify: jest.fn() })),
}));
jest.mock("../src/foundation/native-policy-store", () => ({
  createNativePolicyPersistence: () => ({
    digest: jest.fn(),
    integrity: {},
    store: { dispose: jest.fn(async () => {}) },
  }),
}));
jest.mock("../../../packages/foundation-config/src/index.ts", () => ({
  createConfigClient: jest.fn(async (options) => {
    mockConfigOptions = options;
    await options.transport({ signal: options.signal });
    return {
      snapshot: () => ({ status: "fresh", scope: options.scope }),
      dispose: jest.fn(),
    };
  }),
}));
jest.mock("../../../packages/foundation-module-policy/src/index.ts", () => ({
  createModulePolicyGate: jest.fn(async () => ({ dispose: jest.fn() })),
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
  acceptanceControlConfiguration,
} = require("../src/foundation/host-acceptance");
const acceptance = getCompiledHostAcceptance();

const {
  createNativeHostConfiguration,
} = require("../src/foundation/host-configuration");
const trees = [];
afterEach(async () => {
  await Promise.all(trees.splice(0).map((t) => t.dispose()));
});
beforeEach(() => {
  mockCalls.length = 0;
  mockConfigOptions = undefined;
});
function options(
  configuration = acceptanceControlConfiguration(acceptance),
  extra = {},
) {
  return {
    acceptance,
    configuration,
    credentials: (signal, get) =>
      get(acceptance.configuration.provisionOrigin + "/provision", signal),
    files: {},
    generation: 0,
    installationId: "a".repeat(32),
    internalHost: true,
    network: {},
    platform: "android",
    runtimeId: acceptance.host.runtimeId,
    security: {},
    signal: new AbortController().signal,
    ...extra,
  };
}
test("actual configuration caller pins custom loopback request/provision to compiled shared scope and build runtime", async () => {
  const c = await createNativeHostConfiguration(options());
  trees.push(c);
  expect(mockCalls).toHaveLength(2);
  expect(mockCalls[0].url).toBe("http://127.0.0.1:19801/provision");
  expect(mockCalls[1].url).toMatch(
    /^http:\/\/127\.0\.0\.1:19800\/v1\/apps\/foundation-diagnostic\/environments\/development\/channels\/internal\/configs\/current\?/,
  );
  expect(mockCalls[1].headers.Authorization).toBe("Bearer opaque-credential");
  expect(mockConfigOptions.scope.runtimeId).toBe(acceptance.host.runtimeId);
  expect(mockConfigOptions.scope.audienceId).toBe(
    acceptance.configuration.audienceId,
  );
});
test.each([
  "http://127.0.0.1:19802/provision",
  "http://127.0.0.1:19801/provision?x",
  "http://user@127.0.0.1:19801/provision",
  "http://127.0.0.1:19801/other",
  "http://localhost:19801/provision",
])(
  "actual provision callback rejects non-exact endpoint %s before network IO",
  async (url) => {
    await expect(
      createNativeHostConfiguration(
        options(undefined, { credentials: (signal, get) => get(url, signal) }),
      ),
    ).rejects.toThrow("host-config-credential-provider-required");
    expect(mockCalls).toHaveLength(0);
  },
);
test.each([
  "origin",
  "scope",
  "publicKeys",
  "declaration",
  "runtimeIds",
  "audienceId",
])(
  "compiled configuration %s drift is rejected before transport",
  async (key) => {
    const value = structuredClone(acceptanceControlConfiguration(acceptance));
    if (key === "origin") value.origin = "http://127.0.0.1:19802";
    if (key === "scope") value.scope.channel = "other";
    if (key === "publicKeys")
      value.publicKeys = { wrong: Object.values(value.publicKeys)[0] };
    if (key === "declaration") value.declaration.modules = ["demo_a", "other"];
    if (key === "runtimeIds") value.runtimeIds.ios = "other";
    if (key === "audienceId") value.audienceId = "wrong";
    await expect(createNativeHostConfiguration(options(value))).rejects.toThrow(
      "host-acceptance-scope-rejected",
    );
    expect(mockCalls).toHaveLength(0);
  },
);
test("custom HTTP has no authority through ordinary configuration path", async () => {
  await expect(
    createNativeHostConfiguration(
      options(undefined, { acceptance: undefined }),
    ),
  ).rejects.toThrow("host-config-origin-rejected");
  expect(mockCalls).toHaveLength(0);
});
test.each(["http://127.0.0.1:9800", "https://api.example"])(
  "ordinary default/business origin remains allowed: %s",
  async (origin) => {
    const configuration = {
      ...acceptanceControlConfiguration(acceptance),
      origin,
    };
    const c = await createNativeHostConfiguration(
      options(configuration, {
        acceptance: undefined,
        internalHost: origin.startsWith("http:"),
        credentials: (signal, get) =>
          get("http://127.0.0.1:19801/provision", signal),
      }),
    );
    trees.push(c);
    expect(mockCalls).toHaveLength(2);
  },
);
