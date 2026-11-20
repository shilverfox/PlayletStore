// End-to-end verification of HarmonyOS thin-host Protocol 4 session wiring
// (LiteSessionHost.js + HostServices.js) against the real authored ArkTS
// SessionLite.ets / FoundationSessionLite.ets / FoundationSessionLitePackage.ets.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { transpileEts } = require("./ets-test-loader.cjs");
const {
  PermissionProvider,
} = require("../../../packages/foundation-permissions/src/index.ts");

const repoRoot = path.resolve(__dirname, "../../..");
const etsDir = path.join(
  repoRoot,
  "packages/foundation-native-session/harmony/src/main/ets",
);
const liteSessionHostUrl = pathToFileURL(
  path.join(__dirname, "../LiteSessionHost.js"),
).href;

function loadEts(fileName, exportNames, ports = {}) {
  const fullPath = path.join(etsDir, fileName);
  const raw = fs.readFileSync(fullPath, "utf8");
  const js = transpileEts(raw, { fileName });
  return new Function(
    ...Object.keys(ports),
    `${js}\nreturn { ${exportNames.join(", ")} };`,
  )(...Object.values(ports));
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createHarmonyArkTsEnv(t) {
  const tempRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "harmony-lite-host-e2e-"),
  );
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const openFds = new Map();
  const convertError = (work) => {
    try {
      return work();
    } catch (err) {
      if (err && err.code === "ENOENT") {
        err.code = 13900002;
      }
      throw err;
    }
  };

  const portFs = {
    OpenMode: {
      CREATE: fs.constants.O_CREAT,
      READ_WRITE: fs.constants.O_RDWR,
      READ_ONLY: fs.constants.O_RDONLY,
      WRITE_ONLY: fs.constants.O_WRONLY,
      NOFOLLOW: fs.constants.O_NOFOLLOW,
      DIR: fs.constants.O_DIRECTORY,
      NONBLOCK: fs.constants.O_NONBLOCK,
    },
    lstatSync: (p) => convertError(() => fs.lstatSync(p)),
    listFileSync: (p) => convertError(() => fs.readdirSync(p)),
    mkdirSync: (p) => convertError(() => fs.mkdirSync(p, { mode: 0o700 })),
    openSync: (p, mode) =>
      convertError(() => {
        const fd = fs.openSync(p, mode, 0o600);
        openFds.set(fd, p);
        return { fd };
      }),
    closeSync: (file) => {
      openFds.delete(file.fd);
      fs.closeSync(file.fd);
    },
    readSync: (fd, buf) => fs.readSync(fd, new Uint8Array(buf)),
    writeSync: (fd, buf) => fs.writeSync(fd, new Uint8Array(buf)),
    fsyncSync: (fd) => fs.fsyncSync(fd),
    renameSync: (from, to) => convertError(() => fs.renameSync(from, to)),
    unlinkSync: (p) => convertError(() => fs.unlinkSync(p)),
    rmdirSync: (p) => convertError(() => fs.rmdirSync(p)),
  };

  const portUtil = {
    generateRandomUUID: () => crypto.randomUUID(),
    TextEncoder: class {
      encodeInto(text) {
        return new TextEncoder().encode(text);
      }
    },
    TextDecoder: class {
      constructor(_, options) {
        this.decoder = new TextDecoder("utf-8", {
          ...options,
          ignoreBOM: true,
        });
      }
      decodeToString(bytes) {
        return this.decoder.decode(bytes);
      }
    },
  };

  const portCrypto = {
    createMd() {
      const hash = crypto.createHash("sha256");
      return {
        updateSync({ data }) {
          hash.update(data);
        },
        digestSync() {
          return { data: new Uint8Array(hash.digest()) };
        },
      };
    },
  };

  class BaseUITurboModule {
    constructor(ctx) {
      this.ctx = ctx;
    }
    __onDestroy__() {}
  }

  class BaseRNOHPackage {
    constructor(ctx) {
      this.ctx = ctx;
    }
  }

  const sessionLite = loadEts(
    "SessionLite.ets",
    [
      "LiteError",
      "FileLiteStoragePort",
      "LiteOwner",
      "LiteIdentityAuthority",
      "LiteScopedStoreDomain",
      "HarmonyLiteServices",
      "HarmonyLiteHost",
      "identityNamespace",
      "validateLiteState",
      "encodeLiteState",
      "decodeLiteState",
      "assertExactKeys",
      "assertLiteEnvironment",
    ],
    {
      fs: portFs,
      util: portUtil,
      crypto: portCrypto,
    },
  );

  const turboModule = loadEts(
    "FoundationSessionLite.ets",
    ["FoundationSessionLite"],
    {
      UITurboModule: BaseUITurboModule,
      ...sessionLite,
    },
  );

  const rnohPackage = loadEts(
    "FoundationSessionLitePackage.ets",
    ["FoundationSessionLitePackage"],
    {
      RNOHPackage: BaseRNOHPackage,
      FoundationSessionLite: turboModule.FoundationSessionLite,
    },
  );

  return {
    tempRoot,
    liteDir: path.join(tempRoot, "foundation-session-lite"),
    sessionLite,
    FoundationSessionLite: turboModule.FoundationSessionLite,
    FoundationSessionLitePackage: rnohPackage.FoundationSessionLitePackage,
    assertNoLeakedFds() {
      assert.equal(openFds.size, 0, "Expected all file descriptors closed");
    },
  };
}

function loadHarmonyHostServicesWithLite(
  createHarmonyLiteSession,
  { foundationSessionLite, emitterFactory } = {},
) {
  const nativePermissions = {
    getStatus: async () => ({
      permission: "camera",
      status: "unavailable",
      canRequest: false,
    }),
    request: async () => ({
      permission: "camera",
      status: "granted",
      canRequest: false,
    }),
    cancel: async () => true,
    openSettings: async () => ({ opened: true }),
  };
  class LifecycleCoordinator {
    subscribe() {
      return () => {};
    }
    start() {
      return Promise.resolve();
    }
    dispose() {}
  }
  class MockNativeEventEmitter {
    constructor(nativeModule) {
      this.nativeModule = nativeModule;
      this.delegate = emitterFactory ? emitterFactory(nativeModule) : null;
    }
    addListener(eventName, cb) {
      if (this.delegate) {
        return this.delegate.addListener(eventName, cb);
      }
      return { remove() {} };
    }
  }
  const registry = {
    getEnforcing(name) {
      if (name === "FoundationPermissions") return nativePermissions;
      if (name === "FoundationSessionLite") return foundationSessionLite;
      return {};
    },
  };
  const appInfoProvider = {
    getInfo: async () => ({
      appInfo: { platform: "harmony", appId: "com.playletstore.harmony" },
      installationId: "install-harmony-lite-1",
    }),
  };
  const source = fs
    .readFileSync(path.join(__dirname, "../HostServices.js"), "utf8")
    .replace(/^import .*;\n/gm, "")
    .replace("export function", "function");
  const createHarmonyHostServices = new Function(
    "NativeEventEmitter",
    "TurboModuleRegistry",
    "LifecycleCoordinator",
    "createAppInfoProvider",
    "PermissionProvider",
    "startHarmonySession",
    "harmonySession",
    "createHarmonyLiteSession",
    source + "\nreturn createHarmonyHostServices;",
  )(
    MockNativeEventEmitter,
    registry,
    LifecycleCoordinator,
    () => appInfoProvider,
    PermissionProvider,
    async () => {
      throw Error("legacy-v2-not-used");
    },
    () => undefined,
    createHarmonyLiteSession,
  );
  return { createHarmonyHostServices, appInfoProvider };
}

function createMockNetworkAndAuth({
  onRequest,
  now = () => 1_700_000_000_000,
} = {}) {
  let tokenVersion = 0;
  const observedAuth = [];
  const observedNetwork = [];
  const cleanedNamespaces = [];
  const activeHandles = new Map();

  const provider = {
    async authenticate(request) {
      observedAuth.push({
        intent: request.intent,
        identity: request.identity,
        accountIdHint: request.accountIdHint,
        hadExistingCredentials: request.credentials !== null,
      });
      tokenVersion += 1;
      return {
        accountId: request.accountIdHint ?? "account-default-1",
        credentials: {
          accessToken: `secret-access-v${tokenVersion}`,
          refreshToken: `secret-refresh-v${tokenVersion}`,
        },
        expiresAt: now() + 60_000,
      };
    },
  };

  const network = {
    execute(request) {
      observedNetwork.push({
        namespace: request.namespace,
        url: request.url,
        method: request.method,
        headers: { ...request.headers },
        body: request.body,
        download: request.download,
        requestId: request.requestId,
      });

      if (request.url.includes("/hang")) {
        const responseDeferred = createDeferred();
        const drainedDeferred = createDeferred();
        let cancelled = false;
        let drained = false;
        const handle = {
          response: responseDeferred.promise,
          drained: drainedDeferred.promise,
          get cancelled() {
            return cancelled;
          },
          get isDrained() {
            return drained;
          },
          cancel() {
            if (cancelled) return;
            cancelled = true;
            setTimeout(() => {
              drained = true;
              responseDeferred.reject(new Error("network-cancelled"));
              drainedDeferred.resolve();
            }, 10);
          },
        };
        activeHandles.set(request.requestId || request.url, handle);
        return handle;
      }

      if (onRequest) {
        return onRequest(request, activeHandles);
      }

      const parsed = new URL(request.url);
      const body = JSON.stringify({
        ok: true,
        path: parsed.pathname,
        method: request.method,
        hasAuthorization: Boolean(request.headers.Authorization),
      });
      return {
        response: Promise.resolve({
          status: 200,
          body,
          handle: null,
          bytes: Buffer.byteLength(body),
          headers: { "content-type": "application/json" },
        }),
        drained: Promise.resolve(),
        cancel() {},
      };
    },
    async cleanup(targetNamespace) {
      cleanedNamespaces.push(targetNamespace);
    },
  };

  return {
    provider,
    network,
    observedAuth,
    observedNetwork,
    cleanedNamespaces,
    activeHandles,
  };
}

test("startLiteSession opens FoundationSessionLite via FoundationSessionLitePackage and enforces endpoint TLS policy", async (t) => {
  const { createHarmonyLiteSession } = await import(liteSessionHostUrl);
  const env = createHarmonyArkTsEnv(t);
  const { HarmonyLiteHost, FileLiteStoragePort } = env.sessionLite;
  const mocks = createMockNetworkAndAuth();

  HarmonyLiteHost.install({
    storage: new FileLiteStoragePort(env.liteDir),
    provider: mocks.provider,
    network: mocks.network,
    now: () => 1_700_000_000_000,
  });

  const pkg = new env.FoundationSessionLitePackage({ tag: "harmony-pkg" });
  const factoryMap = pkg.getUITurboModuleFactoryByNameMap();
  assert.deepEqual([...factoryMap.keys()], ["FoundationSessionLite"]);
  const foundationSessionLite = factoryMap.get("FoundationSessionLite")({
    tag: "harmony-module",
  });
  assert.ok(foundationSessionLite instanceof env.FoundationSessionLite);
  assert.deepEqual(await foundationSessionLite.getCapabilities(), {
    protocol: 4,
    platform: "harmony",
    storeSchema: 4,
    singleProcess: true,
  });

  const { createHarmonyHostServices } = loadHarmonyHostServicesWithLite(
    createHarmonyLiteSession,
    { foundationSessionLite },
  );
  const services = createHarmonyHostServices({}, () => {});

  // Insecure non-loopback HTTP and malformed HTTPS endpoints must fail closed
  for (const badUrl of [
    "http://api.example.test/",
    "http://127.0.0.1:8080/",
    "http://localhost:8080/",
    "http://[::1]:8080/",
    "https://user:pass@api.example.test/",
    "https://api.example.test/?debug=1",
    "https://api.example.test/#hash",
    "https://api.example.test/api",
    "not-a-url",
    "",
  ]) {
    await assert.rejects(
      services.startLiteSession({
        environment: "development",
        baseUrl: badUrl,
      }),
      /host-session-https-endpoint-required/,
      `Expected endpoint rejection for ${badUrl}`,
    );
  }

  // Invalid environment fails closed
  await assert.rejects(
    services.startLiteSession({
      environment: "qa",
      baseUrl: "https://api.example.test/",
    }),
    /host-session-trusted-configuration-required/,
  );

  // Pre-aborted AbortSignal fails closed before opening
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    services.startLiteSession(
      { environment: "development", baseUrl: "https://api.example.test/" },
      { signal: preAborted.signal },
    ),
    /host-session-cancelled/,
  );

  // Non-loopback HTTP still rejected even when internalHost === true
  await assert.rejects(
    services.startLiteSession(
      { environment: "development", baseUrl: "http://api.example.test/" },
      { internalHost: true },
    ),
    /host-session-https-endpoint-required/,
  );

  // Loopback HTTP allowed ONLY when internalHost === true
  const loopbackSession = await services.startLiteSession(
    { environment: "development", baseUrl: "http://127.0.0.1:8080/" },
    { internalHost: true },
  );
  const host = services.toBusinessHost();
  const pub = await host.api.get("v1/health", { auth: false }).json();
  assert.equal(pub.ok, true);
  assert.equal(pub.path, "/v1/health");
  assert.equal(
    mocks.observedNetwork[mocks.observedNetwork.length - 1].url,
    "http://127.0.0.1:8080/v1/health",
  );

  await services.dispose();
  assert.equal(loopbackSession.snapshot().status, "disposed");
  foundationSessionLite.__onDestroy__();
  env.assertNoLeakedFds();
});

test("end-to-end Protocol 4 flow: identity, native Bearer injection, scoped CAS storage, realm rotation & disposal", async (t) => {
  const { createHarmonyLiteSession } = await import(liteSessionHostUrl);
  const env = createHarmonyArkTsEnv(t);
  const { HarmonyLiteHost, FileLiteStoragePort } = env.sessionLite;

  const currentTime = 1_700_000_000_000;
  const goodSha256 = crypto
    .createHash("sha256")
    .update("bundle-bytes")
    .digest("hex");
  let transferMode = "valid";

  const mocks = createMockNetworkAndAuth({
    now: () => currentTime,
    onRequest(request) {
      if (request.download) {
        if (transferMode === "bad-sha") {
          return {
            response: Promise.resolve({
              status: 200,
              body: null,
              handle: "file://bundle-bad-sha",
              bytes: 12,
              sha256: "not-hex",
            }),
            drained: Promise.resolve(),
            cancel() {},
          };
        }
        if (transferMode === "bad-size") {
          return {
            response: Promise.resolve({
              status: 200,
              body: null,
              handle: "file://bundle-bad-size",
              bytes: 99,
              sha256: goodSha256,
            }),
            drained: Promise.resolve(),
            cancel() {},
          };
        }
        return {
          response: Promise.resolve({
            status: 200,
            body: null,
            handle: "file://bundle-ok",
            bytes: 12,
            sha256: goodSha256,
          }),
          drained: Promise.resolve(),
          cancel() {},
        };
      }
      const parsed = new URL(request.url);
      const body = JSON.stringify({
        ok: true,
        path: parsed.pathname,
        method: request.method,
        authenticatedOnWire:
          typeof request.headers.Authorization === "string" &&
          request.headers.Authorization.startsWith("Bearer "),
        traceHeader: request.headers["x-trace"] ?? null,
      });
      return {
        response: Promise.resolve({
          status: 200,
          body,
          handle: null,
          bytes: Buffer.byteLength(body),
          headers: { "content-type": "application/json" },
        }),
        drained: Promise.resolve(),
        cancel() {},
      };
    },
  });

  HarmonyLiteHost.install({
    storage: new FileLiteStoragePort(env.liteDir),
    provider: mocks.provider,
    network: mocks.network,
    now: () => currentTime,
  });

  const pkg = new env.FoundationSessionLitePackage({});
  const foundationSessionLite = pkg
    .getUITurboModuleFactoryByNameMap()
    .get("FoundationSessionLite")({});

  const { createHarmonyHostServices } = loadHarmonyHostServicesWithLite(
    createHarmonyLiteSession,
    { foundationSessionLite },
  );
  const services = createHarmonyHostServices({}, () => {});
  const liteSession = await services.startLiteSession({
    environment: "development",
    baseUrl: "https://api.example.test/",
  });

  assert.equal(services.session, liteSession);
  const firstSnap = liteSession.snapshot();
  assert.equal(liteSession.snapshot(), firstSnap);
  assert.equal(firstSnap.status, "ready");
  assert.equal(firstSnap.environment, "development");
  assert.equal(firstSnap.generation, 0);
  assert.equal(firstSnap.accountId, null);
  assert.equal(firstSnap.expiresAt, null);

  const observedSnapshots = [];
  const unsub = liteSession.subscribe((snap) => {
    observedSnapshots.push({
      status: snap.status,
      environment: snap.environment,
      generation: snap.generation,
      accountId: snap.accountId,
    });
  });

  const host = services.toBusinessHost({
    modules: {
      "biz.home": () => ({ Screen: "HarmonyHome" }),
    },
  });
  assert.equal(host.platform, "harmony");
  assert.equal(host.bundler, "metro-js");
  assert.deepEqual(Object.keys(host.identity).sort(), [
    "authenticated",
    "environment",
    "generation",
    "identityKey",
  ]);
  assert.equal(host.identity.authenticated, false);
  assert.equal(host.identity.environment, "development");
  assert.equal(host.identity.generation, 0);
  assert.equal(host.identity.identityKey, firstSnap.identityKey);

  // Load business module via metro-js registry
  assert.deepEqual(await host.loadModule("biz.home"), {
    moduleId: "biz.home",
    exports: { Screen: "HarmonyHome" },
  });

  // Anonymous authenticated request fails closed before network IO
  await assert.rejects(host.api.get("v1/profile").json());
  assert.equal(mocks.observedNetwork.length, 0);

  // Anonymous public request succeeds without Authorization header
  const pubData = await host.api.get("v1/public", { auth: false }).json();
  assert.equal(pubData.ok, true);
  assert.equal(pubData.authenticatedOnWire, false);
  assert.equal(mocks.observedNetwork.length, 1);

  // Login transitions to authenticated without exposing tokens to JS
  const loggedInSnap = await liteSession.login("user-42");
  assert.equal(loggedInSnap.status, "ready");
  assert.equal(loggedInSnap.generation, 1);
  assert.equal(loggedInSnap.accountId, "user-42");
  assert.equal(loggedInSnap.expiresAt, currentTime + 60_000);
  assert.equal(JSON.stringify(loggedInSnap).includes("secret-access"), false);
  assert.equal(JSON.stringify(loggedInSnap).includes("secret-refresh"), false);
  assert.ok(
    observedSnapshots.some((s) => s.status === "cleaning"),
    "Expected cleaning transition during login",
  );

  assert.equal(host.identity.authenticated, true);
  assert.equal(host.identity.environment, "development");
  assert.equal(host.identity.generation, 1);
  assert.equal(JSON.stringify(host.identity).includes("secret-access"), false);
  assert.deepEqual(Object.keys(host.identity).sort(), [
    "authenticated",
    "environment",
    "generation",
    "identityKey",
  ]);

  // Spoofed JS Authorization header is refused by NetworkClient before native network IO
  const netCountBeforeSpoof = mocks.observedNetwork.length;
  await assert.rejects(
    host.api
      .get("v1/profile", {
        headers: { Authorization: "Bearer spoofed-js-token" },
      })
      .json(),
    (err) => err && err.code === "auth",
  );
  assert.equal(mocks.observedNetwork.length, netCountBeforeSpoof);

  // Business API call routes through NetworkClient -> LiteCoordinator -> real ArkTS FoundationSessionLite
  const profile = await host.api
    .get("v1/profile", {
      headers: {
        "X-Trace": "trace-harmony-42",
      },
    })
    .json();
  assert.deepEqual(profile, {
    ok: true,
    path: "/v1/profile",
    method: "GET",
    authenticatedOnWire: true,
    traceHeader: "trace-harmony-42",
  });
  const wireRequest = mocks.observedNetwork[mocks.observedNetwork.length - 1];
  assert.equal(wireRequest.url, "https://api.example.test/v1/profile");
  assert.equal(wireRequest.headers.Authorization, "Bearer secret-access-v1");
  assert.equal(JSON.stringify(profile).includes("secret-access-v1"), false);

  // Scoped storage CAS backed by real Harmony temp directory files
  const devResources = liteSession.resources();
  assert.equal(liteSession.resources(), devResources);
  assert.equal(devResources.resourceProtocol, "lite-1");
  const devTicket = devResources.capture();
  let disposableCleaned = false;
  devResources.ownDisposable({
    dispose() {
      disposableCleaned = true;
    },
  });

  const validateModA = (raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw Error("invalid-mod-a");
    }
    return raw;
  };
  const modA = await devResources.openStorage("mod-a", validateModA);
  assert.deepEqual(await modA.read(), { version: 0, data: {} });
  assert.equal(await modA.compareAndSet(0, { draft: "ep-1", page: 2 }), true);
  assert.equal(await modA.compareAndSet(0, { draft: "stale" }), false);
  assert.deepEqual(await modA.read(), {
    version: 1,
    data: { draft: "ep-1", page: 2 },
  });

  // Transfer validates 64-hex sha256 and exact expectedSize
  const downloadController = new AbortController();
  const transferOk = await devResources.transfer({
    url: "https://cdn.example.test/bundle.hbc",
    expectedSize: 12,
    signal: downloadController.signal,
  });
  assert.equal(transferOk.handle, "file://bundle-ok");
  assert.equal(transferOk.sha256, goodSha256);
  assert.equal(transferOk.size, 12);

  transferMode = "bad-sha";
  await assert.rejects(
    devResources.transfer({
      url: "https://cdn.example.test/bundle.hbc",
      expectedSize: 12,
      signal: downloadController.signal,
    }),
    /host-transfer-integrity-port-required/,
  );

  transferMode = "bad-size";
  await assert.rejects(
    devResources.transfer({
      url: "https://cdn.example.test/bundle.hbc",
      expectedSize: 12,
      signal: downloadController.signal,
    }),
    /host-transfer-size/,
  );
  transferMode = "valid";

  // Switch environment aborts in-flight work, invalidates old ticket & wipes old namespace
  const hangingBeforeSwitch = host.api.get("v1/hang-switch").json();
  const switchRejected = assert.rejects(hangingBeforeSwitch);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(mocks.activeHandles.size, 1);
  const [switchHangHandle] = mocks.activeHandles.values();
  assert.equal(switchHangHandle.isDrained, false);

  const stagingSnap = await liteSession.switchEnvironment("staging");
  await switchRejected;
  assert.equal(devResources.signal.aborted, true);
  assert.equal(disposableCleaned, true);
  assert.equal(switchHangHandle.cancelled, true);
  assert.equal(switchHangHandle.isDrained, true);

  assert.equal(stagingSnap.status, "ready");
  assert.equal(stagingSnap.environment, "staging");
  assert.equal(stagingSnap.generation, 2);
  assert.equal(stagingSnap.accountId, null);
  assert.equal(host.identity.authenticated, false);
  assert.equal(host.identity.environment, "staging");
  assert.equal(host.identity.generation, 2);

  assert.throws(
    () => devResources.assertCurrent(devTicket),
    /session-lite-stale/,
  );
  await assert.rejects(modA.read(), /session-lite-stale/);

  const stagingResources = liteSession.resources();
  assert.notEqual(stagingResources, devResources);
  const stagingModA = await stagingResources.openStorage("mod-a", validateModA);
  assert.deepEqual(await stagingModA.read(), { version: 0, data: {} });

  // Login in staging, write data, start hanging request, then logout
  await liteSession.login("user-staging");
  const stagingAuthResources = liteSession.resources();
  const stagingAuthTicket = stagingAuthResources.capture();
  const stagingAuthModA = await stagingAuthResources.openStorage(
    "mod-a",
    validateModA,
  );
  assert.equal(
    await stagingAuthModA.compareAndSet(0, { tokenFreeState: "saved" }),
    true,
  );

  const hangingBeforeLogout = host.api.get("v1/hang-logout").json();
  const logoutRejected = assert.rejects(hangingBeforeLogout);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const logoutHangHandle = [...mocks.activeHandles.values()].find(
    (h) => h !== switchHangHandle,
  );
  assert.ok(logoutHangHandle);

  const loggedOutSnap = await liteSession.logout();
  await logoutRejected;
  assert.equal(stagingAuthResources.signal.aborted, true);
  assert.equal(logoutHangHandle.cancelled, true);
  assert.equal(logoutHangHandle.isDrained, true);
  assert.equal(loggedOutSnap.status, "ready");
  assert.equal(loggedOutSnap.generation, 4);
  assert.equal(loggedOutSnap.accountId, null);
  assert.equal(host.identity.authenticated, false);

  assert.throws(
    () => stagingAuthResources.assertCurrent(stagingAuthTicket),
    /session-lite-stale/,
  );
  await assert.rejects(stagingAuthModA.read(), /session-lite-stale/);

  const afterLogoutModA = await liteSession
    .resources()
    .openStorage("mod-a", validateModA);
  assert.deepEqual(await afterLogoutModA.read(), { version: 0, data: {} });

  // Confirm old namespaces were physically wiped on disk
  const namespacesDir = path.join(env.liteDir, "namespaces");
  if (fs.existsSync(namespacesDir)) {
    const remaining = fs.readdirSync(namespacesDir);
    assert.ok(
      remaining.length <= 1,
      `Expected old namespaces physically wiped, found: ${remaining.join(",")}`,
    );
  }
  assert.ok(mocks.cleanedNamespaces.length >= 4);

  // Dispose fails closed across LiteSessionHost, HostServices, and toBusinessHost
  unsub();
  await services.dispose();
  assert.equal(liteSession.snapshot().status, "disposed");
  assert.equal(liteSession.snapshot().accountId, null);
  assert.equal(host.identity.authenticated, false);

  await assert.rejects(
    host.api.get("v1/profile").json(),
    /host-session-disposed/,
  );
  await assert.rejects(host.loadModule("biz.home"), /host-session-disposed/);
  assert.throws(() => liteSession.resources(), /host-session-disposed/);
  await assert.rejects(liteSession.login("user-99"), /host-session-disposed/);
  await assert.rejects(liteSession.logout(), /host-session-disposed/);
  await assert.rejects(liteSession.refresh(), /host-session-disposed/);
  await assert.rejects(
    liteSession.switchEnvironment("production"),
    /host-session-disposed/,
  );
  await assert.rejects(
    services.startLiteSession({
      environment: "development",
      baseUrl: "https://api.example.test/",
    }),
    /host-session-disposed/,
  );

  foundationSessionLite.__onDestroy__();
  env.assertNoLeakedFds();
});

test("createHarmonyLiteSession supports createEmitter event bridge, 401 token refresh, and external AbortSignal disposal", async (t) => {
  const { createHarmonyLiteSession } = await import(liteSessionHostUrl);
  const env = createHarmonyArkTsEnv(t);
  const { HarmonyLiteHost, FileLiteStoragePort } = env.sessionLite;

  let profileAttempts = 0;
  const mocks = createMockNetworkAndAuth({
    onRequest(request) {
      const parsed = new URL(request.url);
      if (parsed.pathname === "/v1/refresh-check") {
        profileAttempts += 1;
        if (profileAttempts === 1) {
          return {
            response: Promise.resolve({
              status: 401,
              body: JSON.stringify({ error: "expired" }),
              handle: null,
              bytes: 19,
              headers: { "content-type": "application/json" },
            }),
            drained: Promise.resolve(),
            cancel() {},
          };
        }
        const okBody = JSON.stringify({
          ok: true,
          attempt: profileAttempts,
        });
        return {
          response: Promise.resolve({
            status: 200,
            body: okBody,
            handle: null,
            bytes: Buffer.byteLength(okBody),
            headers: { "content-type": "application/json" },
          }),
          drained: Promise.resolve(),
          cancel() {},
        };
      }
      const body = JSON.stringify({ ok: true });
      return {
        response: Promise.resolve({
          status: 200,
          body,
          handle: null,
          bytes: Buffer.byteLength(body),
          headers: { "content-type": "application/json" },
        }),
        drained: Promise.resolve(),
        cancel() {},
      };
    },
  });

  HarmonyLiteHost.install({
    storage: new FileLiteStoragePort(env.liteDir),
    provider: mocks.provider,
    network: mocks.network,
    now: () => 1_700_000_000_000,
  });

  const pkg = new env.FoundationSessionLitePackage({});
  const realModule = pkg
    .getUITurboModuleFactoryByNameMap()
    .get("FoundationSessionLite")({});

  // Wrap real module without `subscribe` to exercise the createEmitter("FoundationSessionLiteChanged") path
  const emitterListeners = new Set();
  let unsubReal;
  const bridgeWithoutSubscribe = {
    getCapabilities: () => realModule.getCapabilities(),
    open: async (input) => {
      const snap = await realModule.open(input);
      unsubReal = realModule.subscribe((next) => {
        for (const cb of emitterListeners) cb(next);
      });
      return snap;
    },
    createRealm: () => realModule.createRealm(),
    closeRealm: (input) => realModule.closeRealm(input),
    getSnapshot: () => realModule.getSnapshot(),
    login: (input) => realModule.login(input),
    logout: (input) => realModule.logout(input),
    switchEnvironment: (input) => realModule.switchEnvironment(input),
    refresh: (input) => realModule.refresh(input),
    storageGet: (input) => realModule.storageGet(input),
    storageSet: (input) => realModule.storageSet(input),
    readScoped: (input) => realModule.readScoped(input),
    compareAndSetScoped: (input) => realModule.compareAndSetScoped(input),
    networkRequest: (input) => realModule.networkRequest(input),
    cancelNetworkRequest: (input) => realModule.cancelNetworkRequest(input),
  };

  const subscribedEvents = [];
  const externalLifetime = new AbortController();
  const session = await createHarmonyLiteSession({
    configuration: {
      environment: "production",
      baseUrl: "https://api.example.test/",
    },
    getNative: (name) => {
      assert.equal(name, "FoundationSessionLite");
      return bridgeWithoutSubscribe;
    },
    createEmitter: () => ({
      addListener(eventName, cb) {
        assert.equal(eventName, "FoundationSessionLiteChanged");
        emitterListeners.add(cb);
        return {
          remove() {
            emitterListeners.delete(cb);
          },
        };
      },
    }),
    signal: externalLifetime.signal,
  });

  session.subscribe((snap) => subscribedEvents.push(snap.status));
  await session.login("user-refresh");
  assert.ok(subscribedEvents.includes("cleaning"));

  // 401 triggers NetworkClient -> auth.refresh -> coordinator.refresh without rotating generation
  const resources = session.resources();
  const res = await resources.request({
    method: "GET",
    path: "v1/refresh-check",
    responseType: "json",
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data, { ok: true, attempt: 2 });
  assert.equal(session.snapshot().generation, 1);
  assert.equal(
    mocks.observedNetwork[mocks.observedNetwork.length - 2].headers
      .Authorization,
    "Bearer secret-access-v1",
  );
  assert.equal(
    mocks.observedNetwork[mocks.observedNetwork.length - 1].headers
      .Authorization,
    "Bearer secret-access-v2",
  );

  // External AbortSignal disposes session cleanly and removes event listener
  externalLifetime.abort();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(session.snapshot().status, "disposed");
  assert.equal(resources.signal.aborted, true);
  assert.equal(emitterListeners.size, 0);
  assert.throws(() => session.resources(), /host-session-disposed/);

  unsubReal?.();
  realModule.__onDestroy__();
  env.assertNoLeakedFds();
});
