// Executes the actual authored HarmonyOS Session Lite ArkTS files after
// TypeScript erasure using real host temp directories and explicit ports.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { transpileEts } = require("./ets-test-loader.cjs");

const repoRoot = path.resolve(__dirname, "../../..");
const etsDir = path.join(
  repoRoot,
  "packages/foundation-native-session/harmony/src/main/ets",
);
const liteTsUrl = pathToFileURL(
  path.join(repoRoot, "packages/foundation-session/src/lite.ts"),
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

function createHarmonyPorts(t) {
  const tempRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "harmony-session-lite-"),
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
    openFds,
    sessionLite,
    FoundationSessionLite: turboModule.FoundationSessionLite,
    FoundationSessionLitePackage: rnohPackage.FoundationSessionLitePackage,
    assertNoLeakedFds() {
      assert.equal(openFds.size, 0, "Expected all file descriptors closed");
    },
  };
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

function bindRnohTurboModule(instance) {
  return {
    getCapabilities: () => instance.getCapabilities(),
    open: (input) => instance.open(input),
    createRealm: () => instance.createRealm(),
    closeRealm: (input) => instance.closeRealm(input),
    getSnapshot: () => instance.getSnapshot(),
    login: (input) => instance.login(input),
    logout: (input) => instance.logout(input),
    switchEnvironment: (input) => instance.switchEnvironment(input),
    refresh: (input) => instance.refresh(input),
    storageGet: (input) => instance.storageGet(input),
    storageSet: (input) => instance.storageSet(input),
    readScoped: (input) => instance.readScoped(input),
    compareAndSetScoped: (input) => instance.compareAndSetScoped(input),
    networkRequest: (input) => instance.networkRequest(input),
    cancelNetworkRequest: (input) => instance.cancelNetworkRequest(input),
    subscribe: (listener) => instance.subscribe(listener),
    __onDestroy__: () => instance.__onDestroy__(),
  };
}

test("FoundationSessionLitePackage registers FoundationSessionLite and returns an instance", (t) => {
  const env = createHarmonyPorts(t);
  const pkg = new env.FoundationSessionLitePackage({ tag: "ctx" });
  const map = pkg.getUITurboModuleFactoryByNameMap();
  assert.deepEqual([...map.keys()], ["FoundationSessionLite"]);
  const instance = map.get("FoundationSessionLite")({ tag: "module-ctx" });
  assert.ok(instance instanceof env.FoundationSessionLite);
  env.assertNoLeakedFds();
});

test("HarmonyLiteHost.install is immutable and rejects double installation", (t) => {
  const env = createHarmonyPorts(t);
  const { HarmonyLiteHost, FileLiteStoragePort } = env.sessionLite;
  assert.equal(HarmonyLiteHost.isInstalled(), false);
  const storage = new FileLiteStoragePort(env.liteDir);
  HarmonyLiteHost.install({ storage, provider: null, network: null });
  assert.equal(HarmonyLiteHost.isInstalled(), true);
  assert.throws(
    () => HarmonyLiteHost.install({ storage, provider: null, network: null }),
    (err) => err && err.code === "E_LITE_PROTOCOL",
  );
  env.assertNoLeakedFds();
});

test("end-to-end LiteCoordinator protocol 4 integration on HarmonyOS", async (t) => {
  const { LiteCoordinator, validateLiteSnapshot } = await import(liteTsUrl);
  const env = createHarmonyPorts(t);
  const { HarmonyLiteHost, FileLiteStoragePort } = env.sessionLite;

  let currentTime = 1_700_000_000_000;
  let tokenVersion = 0;
  const observedAuthRequests = [];
  const observedNetworkRequests = [];
  const cleanedNetworkNamespaces = [];
  const activeHandles = new Map();

  const provider = {
    async authenticate(request) {
      observedAuthRequests.push({
        intent: request.intent,
        identity: request.identity,
        accountIdHint: request.accountIdHint,
        hadExistingCredentials: request.credentials !== null,
      });
      tokenVersion++;
      return {
        accountId: request.accountIdHint ?? "account-harmony-1",
        credentials: {
          accessToken: `secret-access-v${tokenVersion}`,
          refreshToken: `secret-refresh-v${tokenVersion}`,
        },
        expiresAt: currentTime + 60_000,
      };
    },
  };

  const network = {
    execute(request) {
      observedNetworkRequests.push({
        namespace: request.namespace,
        url: request.url,
        method: request.method,
        headers: { ...request.headers },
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
            }, 15);
          },
        };
        activeHandles.set(request.requestId || request.url, handle);
        return handle;
      }

      const body = JSON.stringify({
        ok: true,
        url: request.url,
        hasAuth: Boolean(request.headers.Authorization),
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
      cleanedNetworkNamespaces.push(targetNamespace);
    },
  };

  const storage = new FileLiteStoragePort(env.liteDir);
  HarmonyLiteHost.install({
    storage,
    provider,
    network,
    now: () => currentTime,
  });

  const pkg = new env.FoundationSessionLitePackage({});
  const moduleInstance = pkg
    .getUITurboModuleFactoryByNameMap()
    .get("FoundationSessionLite")({});
  const bridge = bindRnohTurboModule(moduleInstance);

  // 1. Capabilities check
  const capabilities = await bridge.getCapabilities();
  assert.deepEqual(capabilities, {
    protocol: 4,
    platform: "harmony",
    storeSchema: 4,
    singleProcess: true,
  });

  // 2. Anonymous open via LiteCoordinator
  const coordinator = await LiteCoordinator.open(bridge, "development");
  const transitions = [];
  coordinator.subscribe((snap) => {
    validateLiteSnapshot(snap);
    transitions.push({
      status: snap.status,
      generation: snap.generation,
      accountId: snap.accountId,
    });
  });

  const anonSnap = coordinator.snapshot();
  assert.equal(anonSnap.status, "ready");
  assert.equal(anonSnap.environment, "development");
  assert.equal(anonSnap.generation, 0);
  assert.equal(anonSnap.accountId, null);
  assert.equal(anonSnap.expiresAt, null);

  // Anonymous KV & scoped storage writes
  const anonTicket = coordinator.capture();
  await coordinator.storageSet("theme", "dark");
  assert.equal(await coordinator.storageGet("theme"), "dark");
  const anonResources = coordinator.resources({ scope: "anon" });
  const anonScoped = await anonResources.openStorage("prefs", (raw) => raw);
  assert.deepEqual(await anonScoped.read(), { version: 0, data: {} });
  assert.equal(await anonScoped.compareAndSet(0, { flag: true }), true);
  assert.equal(await anonScoped.compareAndSet(0, { flag: false }), false);
  assert.deepEqual(await anonScoped.read(), {
    version: 1,
    data: { flag: true },
  });

  // Anonymous authenticated network request rejected before network IO
  const beforeCount = observedNetworkRequests.length;
  await assert.rejects(
    bridge.networkRequest({
      realm: anonTicket.realm,
      url: "https://api.example.test/me",
      method: "GET",
      body: null,
      authenticated: true,
      download: false,
    }),
    (err) => err && err.code === "E_AUTHENTICATION_REQUIRED",
  );
  assert.equal(observedNetworkRequests.length, beforeCount);

  // Start an in-flight anonymous request to verify login drains it during cleanup
  const hangingBeforeLogin = bridge.networkRequest({
    realm: anonTicket.realm,
    url: "https://api.example.test/hang-login",
    method: "GET",
    body: null,
    authenticated: false,
    download: false,
    requestId: "req-before-login",
  });
  const loginHangHandle = activeHandles.get("req-before-login");
  assert.ok(loginHangHandle);

  // 3. Login: bumps generation, drains active leases, wipes anon namespace, never exposes tokens
  const authSnap = await coordinator.login("user-42");
  await assert.rejects(hangingBeforeLogin, /network-cancelled|E_LITE_STALE/);
  assert.equal(loginHangHandle.cancelled, true);
  assert.equal(loginHangHandle.isDrained, true);

  assert.equal(authSnap.status, "ready");
  assert.equal(authSnap.generation, 1);
  assert.equal(authSnap.accountId, "user-42");
  assert.equal(authSnap.expiresAt, currentTime + 60_000);
  assert.equal(JSON.stringify(authSnap).includes("secret-access"), false);
  assert.equal(JSON.stringify(authSnap).includes("secret-refresh"), false);
  assert.ok(
    transitions.some((item) => item.status === "cleaning"),
    "Expected cleaning snapshot during transition",
  );

  // Old anonymous data wiped and old ticket rejected as stale
  assert.equal(await coordinator.storageGet("theme"), null);
  assert.throws(
    () => coordinator.assertCurrent(anonTicket),
    /session-lite-stale/,
  );
  await assert.rejects(anonScoped.read(), /session-lite-stale/);
  await assert.rejects(
    bridge.storageGet({ realm: anonTicket.realm, key: "theme" }),
    (err) => err && err.code === "E_LITE_STALE",
  );
  const netCountBeforeStale = observedNetworkRequests.length;
  await assert.rejects(
    bridge.networkRequest({
      realm: anonTicket.realm,
      url: "https://api.example.test/stale",
      method: "GET",
      body: null,
      authenticated: true,
      download: false,
    }),
    (err) => err && err.code === "E_LITE_STALE",
  );
  assert.equal(observedNetworkRequests.length, netCountBeforeStale);

  // 4. Authenticated storage & scoped CAS
  await coordinator.storageSet("draft", "episode-7");
  assert.equal(await coordinator.storageGet("draft"), "episode-7");
  const authResources = coordinator.resources({ scope: "auth" });
  const authScoped = await authResources.openStorage("history", (raw) => raw);
  assert.equal(await authScoped.compareAndSet(0, { lastId: "ep-7" }), true);
  assert.deepEqual(await authScoped.read(), {
    version: 1,
    data: { lastId: "ep-7" },
  });

  // 5. Authenticated network request injects native Bearer token and strips caller auth header
  const authResult = await coordinator.request(
    "https://api.example.test/profile",
    {
      authenticated: true,
      headers: {
        Authorization: "Bearer spoofed-js-token",
        "X-Trace": "trace-1",
      },
    },
  );
  assert.equal(authResult.status, 200);
  const lastNet = observedNetworkRequests[observedNetworkRequests.length - 1];
  assert.equal(lastNet.headers.Authorization, "Bearer secret-access-v1");
  assert.equal(lastNet.headers["X-Trace"], "trace-1");
  assert.equal(JSON.stringify(authResult).includes("secret-access-v1"), false);

  // 6. cancelNetworkRequest waits for drain (via AbortSignal and direct bridge call)
  const abortController = new AbortController();
  const cancelledRequestPromise = authResources.request(
    { url: "https://api.example.test/hang-cancel-abort", authenticated: true },
    abortController.signal,
  );
  await Promise.resolve();
  await Promise.resolve();
  const abortEntry = [...activeHandles.entries()].find(
    ([key]) => key !== "req-before-login",
  );
  assert.ok(abortEntry, "Expected hanging abort request to be active");
  const [, abortHandle] = abortEntry;
  assert.equal(abortHandle.isDrained, false);
  abortController.abort();
  await assert.rejects(cancelledRequestPromise);
  assert.equal(abortHandle.cancelled, true);
  assert.equal(abortHandle.isDrained, true);

  const authTicket = coordinator.capture();
  const directHangPromise = bridge.networkRequest({
    realm: authTicket.realm,
    url: "https://api.example.test/hang-cancel-direct",
    method: "GET",
    body: null,
    authenticated: true,
    download: false,
    requestId: "req-cancel-direct",
  });
  const directCancelHandle = activeHandles.get("req-cancel-direct");
  assert.ok(directCancelHandle);
  assert.equal(directCancelHandle.isDrained, false);
  const cancelResult = await bridge.cancelNetworkRequest({
    realm: authTicket.realm,
    requestId: "req-cancel-direct",
  });
  assert.equal(cancelResult, true);
  assert.equal(directCancelHandle.cancelled, true);
  assert.equal(directCancelHandle.isDrained, true);
  await assert.rejects(directHangPromise);

  // 7. Expired token rejected BEFORE network IO
  currentTime += 60_001;
  const countBeforeExpired = observedNetworkRequests.length;
  await assert.rejects(
    coordinator.request("https://api.example.test/expired", {
      authenticated: true,
    }),
    (err) => err && err.code === "E_AUTHENTICATION_EXPIRED",
  );
  assert.equal(observedNetworkRequests.length, countBeforeExpired);

  // 8. Refresh updates credentials without bumping generation or revoking realm
  const refreshedSnap = await coordinator.refresh();
  assert.equal(refreshedSnap.generation, 1);
  assert.equal(refreshedSnap.accountId, "user-42");
  assert.equal(refreshedSnap.expiresAt, currentTime + 60_000);
  assert.equal(
    observedAuthRequests[observedAuthRequests.length - 1].intent,
    "refresh",
  );
  assert.equal(
    observedAuthRequests[observedAuthRequests.length - 1]
      .hadExistingCredentials,
    true,
  );
  await coordinator.request("https://api.example.test/after-refresh", {
    authenticated: true,
  });
  assert.equal(
    observedNetworkRequests[observedNetworkRequests.length - 1].headers
      .Authorization,
    "Bearer secret-access-v2",
  );

  // 9. Switch environment bumps generation, clears auth, wipes previous namespace
  const stagingSnap = await coordinator.switchEnvironment("staging");
  assert.equal(stagingSnap.status, "ready");
  assert.equal(stagingSnap.environment, "staging");
  assert.equal(stagingSnap.generation, 2);
  assert.equal(stagingSnap.accountId, null);
  assert.equal(stagingSnap.expiresAt, null);
  assert.equal(await coordinator.storageGet("draft"), null);
  assert.throws(
    () => coordinator.assertCurrent(authTicket),
    /session-lite-stale/,
  );

  // Log in again in staging, store KV/scoped data, then logout and verify physical wipe
  await coordinator.login("user-staging");
  const stagingAuthTicket = coordinator.capture();
  await coordinator.storageSet("secret-note", "only-in-staging-auth");
  const stagingResources = coordinator.resources({ scope: "staging-auth" });
  const stagingScoped = await stagingResources.openStorage(
    "cart",
    (raw) => raw,
  );
  assert.equal(await stagingScoped.compareAndSet(0, { count: 3 }), true);

  // 10. Logout wipes KV & scoped data physically and invalidates old realm/tickets
  const loggedOutSnap = await coordinator.logout();
  assert.equal(loggedOutSnap.status, "ready");
  assert.equal(loggedOutSnap.generation, 4);
  assert.equal(loggedOutSnap.accountId, null);
  assert.equal(loggedOutSnap.expiresAt, null);
  assert.equal(await coordinator.storageGet("secret-note"), null);
  const afterLogoutResources = coordinator.resources({ scope: "after-logout" });
  const afterLogoutScoped = await afterLogoutResources.openStorage(
    "cart",
    (raw) => raw,
  );
  assert.deepEqual(await afterLogoutScoped.read(), { version: 0, data: {} });
  assert.throws(
    () => coordinator.assertCurrent(stagingAuthTicket),
    /session-lite-stale/,
  );
  await assert.rejects(
    bridge.storageGet({ realm: stagingAuthTicket.realm, key: "secret-note" }),
    (err) => err && err.code === "E_LITE_STALE",
  );

  // Verify only at most one namespace directory exists on disk (all prior wiped)
  const namespacesDir = path.join(env.liteDir, "namespaces");
  if (fs.existsSync(namespacesDir)) {
    const remaining = fs.readdirSync(namespacesDir);
    assert.ok(
      remaining.length <= 1,
      `Expected old namespaces physically removed, found: ${remaining.join(",")}`,
    );
  }
  assert.ok(cleanedNetworkNamespaces.length >= 4);

  // 11. __onDestroy__ revokes active realm, drains in-flight work, and blocks further module calls
  const finalTicket = coordinator.capture();
  const destroyHang = bridge.networkRequest({
    realm: finalTicket.realm,
    url: "https://api.example.test/hang-destroy",
    method: "GET",
    body: null,
    authenticated: false,
    download: false,
    requestId: "req-before-destroy",
  });
  const destroyHandle = activeHandles.get("req-before-destroy");
  assert.ok(destroyHandle);

  bridge.__onDestroy__();
  assert.equal(destroyHandle.cancelled, true);
  await assert.rejects(destroyHang);
  await destroyHandle.drained;
  assert.equal(destroyHandle.isDrained, true);

  await assert.rejects(
    bridge.getSnapshot(),
    (err) => err && err.code === "E_LITE_UNAVAILABLE",
  );
  // Active realm in owner was revoked by __onDestroy__
  const hostServices = HarmonyLiteHost.services("development");
  assert.throws(
    () => hostServices.authority.capture(finalTicket.realm),
    (err) => err && err.code === "E_LITE_STALE",
  );

  env.assertNoLeakedFds();
});

test("domain registration closes permanently at first open including failed first open", async (t) => {
  const env = createHarmonyPorts(t);
  const { LiteOwner, FileLiteStoragePort, LiteError } = env.sessionLite;

  // Case 1: Successful open closes registration
  const storage = new FileLiteStoragePort(env.liteDir);
  const owner = new LiteOwner(storage, "development", []);
  owner.register({ name: "first", async cleanup() {} });
  const snap = await owner.open();
  assert.equal(snap.status, "ready");
  assert.throws(
    () => owner.register({ name: "late", async cleanup() {} }),
    (err) => err && err.code === "E_LITE_REGISTRATION_CLOSED",
  );

  // Case 2: Failed first open also permanently closes registration
  const failingStorage = {
    async loadState() {
      throw new LiteError("E_LITE_UNAVAILABLE", "disk-offline");
    },
    async saveState() {},
    async removeTemps() {},
    async confirmDurability() {},
    async readNamespaceFile() {
      return null;
    },
    async writeNamespaceFile() {},
    async deleteNamespaceFile() {},
    async listNamespaces() {
      return [];
    },
    async removeNamespace() {},
  };
  const failedOwner = new LiteOwner(failingStorage, "production", []);
  failedOwner.register({ name: "authority", async cleanup() {} });
  const blockedSnap = await failedOwner.open();
  assert.equal(blockedSnap.status, "blocked");
  assert.equal(blockedSnap.accountId, null);
  assert.equal(blockedSnap.expiresAt, null);
  assert.throws(
    () => failedOwner.register({ name: "after-fail", async cleanup() {} }),
    (err) => err && err.code === "E_LITE_REGISTRATION_CLOSED",
  );

  env.assertNoLeakedFds();
});

test("corruption recovery on fresh open removes temps and wipes orphaned namespaces", async (t) => {
  const env = createHarmonyPorts(t);
  const { HarmonyLiteServices, FileLiteStoragePort } = env.sessionLite;

  // Seed corrupt state.json, orphaned temp file, and stale namespace on disk
  fs.mkdirSync(path.join(env.liteDir, "namespaces", "a".repeat(64)), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(env.liteDir, "state.json"),
    "{corrupted-not-valid-json",
    "utf8",
  );
  const tempFile = path.join(
    env.liteDir,
    `state.json.${crypto.randomUUID()}.tmp`,
  );
  fs.writeFileSync(tempFile, "partial-temp-bytes", "utf8");
  fs.writeFileSync(
    path.join(env.liteDir, "namespaces", "a".repeat(64), "kv.json"),
    JSON.stringify({ leaked: "secret" }),
    "utf8",
  );

  const storage = new FileLiteStoragePort(env.liteDir);
  const services = new HarmonyLiteServices(
    { storage, provider: null, network: null },
    "production",
  );

  const snap = await services.open();
  assert.equal(snap.status, "ready");
  assert.equal(snap.environment, "production");
  assert.equal(snap.generation, 0);
  assert.equal(snap.accountId, null);
  assert.equal(snap.expiresAt, null);

  assert.equal(
    fs.existsSync(tempFile),
    false,
    "Expected orphaned temp removed",
  );
  assert.deepEqual(
    fs.readdirSync(path.join(env.liteDir, "namespaces")),
    [],
    "Expected orphaned namespace wiped during recovery cleanup",
  );

  // Persisted state is now valid and reloadable
  const persisted = await storage.loadState();
  assert.ok(persisted);
  assert.equal(persisted.identity.installation, snap.installation);
  assert.equal(persisted.pendingCleanup, null);

  env.assertNoLeakedFds();
});

test("blocked state hides accountId and expiresAt even after authenticated session fails cleanup", async (t) => {
  const { validateLiteSnapshot } = await import(liteTsUrl);
  const env = createHarmonyPorts(t);
  const { HarmonyLiteServices, FileLiteStoragePort } = env.sessionLite;

  let failCleanup = false;
  const observed = [];
  const storage = new FileLiteStoragePort(env.liteDir);
  const services = new HarmonyLiteServices(
    {
      storage,
      provider: {
        async authenticate() {
          return {
            accountId: "sensitive-account-99",
            credentials: {
              accessToken: "top-secret-token",
              refreshToken: "top-secret-refresh",
            },
            expiresAt: Date.now() + 120_000,
          };
        },
      },
      network: null,
      extraDomains: [
        {
          name: "fault-domain",
          async cleanup() {
            if (failCleanup) {
              throw new Error("simulated-cleanup-failure");
            }
          },
        },
      ],
    },
    "development",
  );

  services.subscribe((snap) => {
    validateLiteSnapshot(snap);
    observed.push(snap);
  });

  await services.open();
  const realm0 = await services.createRealm();
  const authSnap = await services.login(realm0, "sensitive-account-99");
  assert.equal(authSnap.status, "ready");
  assert.equal(authSnap.accountId, "sensitive-account-99");
  assert.ok(authSnap.expiresAt > 0);

  const realm1 = await services.createRealm();
  failCleanup = true;
  const blockedSnap = await services.logout(realm1);

  assert.equal(blockedSnap.status, "blocked");
  assert.equal(blockedSnap.accountId, null);
  assert.equal(blockedSnap.expiresAt, null);
  validateLiteSnapshot(blockedSnap);
  assert.equal(
    JSON.stringify(blockedSnap).includes("sensitive-account-99"),
    false,
  );
  assert.equal(JSON.stringify(blockedSnap).includes("top-secret"), false);
  assert.equal(observed[observed.length - 1].status, "blocked");
  assert.equal(observed[observed.length - 1].accountId, null);
  assert.equal(observed[observed.length - 1].expiresAt, null);

  // Recovery: once fault clears, re-opening finishes pending cleanup and transitions to ready
  failCleanup = false;
  const recoveredSnap = await services.open();
  assert.equal(recoveredSnap.status, "ready");
  assert.equal(recoveredSnap.generation, 2);
  assert.equal(recoveredSnap.accountId, null);

  env.assertNoLeakedFds();
});
