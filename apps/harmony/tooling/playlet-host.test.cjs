// Comprehensive HarmonyOS PlayletStore thin-host test suite:
// - PlayletAuthProvider.ets (login/refresh, alice/bob, OhosHttpTransport, zero plaintext token logging)
// - PlayletWantDeepLink.ets (cold/warm launch, single-consumption, episode clamping, invalid URI rejection)
// - module.json5 playletstore:// skill registration & FoundationBaseAbility.ets onCreate/onNewWant wiring
// - End-to-end integration with FoundationSessionLitePackage + LiteSessionHost.js + HostServices.js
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
const playletEtsDir = path.join(
  repoRoot,
  "apps/harmony/harmony/entry/src/main/ets/playlet",
);
const sessionLiteEtsDir = path.join(
  repoRoot,
  "packages/foundation-native-session/harmony/src/main/ets",
);
const moduleJsonPath = path.join(
  repoRoot,
  "apps/harmony/harmony/entry/src/main/module.json5",
);
const baseAbilityPath = path.join(
  repoRoot,
  "apps/harmony/harmony/entry/src/main/ets/entryability/FoundationBaseAbility.ets",
);
const liteSessionHostUrl = pathToFileURL(
  path.join(__dirname, "../LiteSessionHost.js"),
).href;

function loadEtsFrom(dir, fileName, exportNames, ports = {}) {
  const fullPath = path.join(dir, fileName);
  const raw = fs.readFileSync(fullPath, "utf8");
  const js = transpileEts(raw, { fileName });
  return new Function(
    ...Object.keys(ports),
    `${js}\nreturn { ${exportNames.join(", ")} };`,
  )(...Object.values(ports));
}

function createHarmonyArkTsEnv(t) {
  const tempRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "harmony-playlet-host-e2e-"),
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

  const sessionLite = loadEtsFrom(
    sessionLiteEtsDir,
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
      "assertExactKeys",
      "assertLiteEnvironment",
    ],
    {
      fs: portFs,
      util: portUtil,
      crypto: portCrypto,
    },
  );

  const turboModule = loadEtsFrom(
    sessionLiteEtsDir,
    "FoundationSessionLite.ets",
    ["FoundationSessionLite"],
    {
      UITurboModule: BaseUITurboModule,
      ...sessionLite,
    },
  );

  const rnohPackage = loadEtsFrom(
    sessionLiteEtsDir,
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
  { foundationSessionLite } = {},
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
    addListener() {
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
      installationId: "install-playlet-harmony-1",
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
  return { createHarmonyHostServices };
}

function loadPlayletAuthProvider(httpPort = null) {
  const defaultHttpPort = httpPort || {
    RequestMethod: { POST: "POST" },
    HttpDataType: { STRING: 0 },
    createHttp() {
      throw new Error("unexpected-default-http-in-unit-test");
    },
  };
  return loadEtsFrom(
    playletEtsDir,
    "PlayletAuthProvider.ets",
    ["PlayletAuthProvider", "DEFAULT_PLAYLET_BASE_URL"],
    { http: defaultHttpPort },
  );
}

function loadPlayletDeepLink() {
  return loadEtsFrom(playletEtsDir, "PlayletWantDeepLink.ets", [
    "PLAYLET_DEEPLINK_SCHEME",
    "PLAYLET_DEEPLINK_HOST",
    "PLAYLET_DEFAULT_MAX_EPISODES",
    "parsePlayletDeepLinkUri",
    "PlayletWantDeepLinkInbox",
    "PlayletWantDeepLink",
  ]);
}

function createFakePlayletAuthBackend() {
  let seq = 0;
  const activeRefreshTokens = new Map();
  const requests = [];

  return {
    requests,
    expireRefreshToken(refreshToken) {
      activeRefreshTokens.delete(refreshToken);
    },
    transport: {
      async postJson(url, body) {
        const parsedBody = JSON.parse(body);
        requests.push({ url, body: parsedBody });

        if (url.endsWith("/api/v1/auth/login")) {
          const { username, password } = parsedBody;
          if (
            (username === "alice" || username === "bob") &&
            password === "playlet123"
          ) {
            seq += 1;
            const accessToken = `at_${username}_v${seq}`;
            const refreshToken = `rt_${username}_v${seq}`;
            const userId = `u_${username}`;
            activeRefreshTokens.set(refreshToken, { username, userId });
            return {
              statusCode: 200,
              body: JSON.stringify({
                accessToken,
                refreshToken,
                expiresInSec: 3600,
                user: {
                  userId,
                  username,
                  nickname: username === "alice" ? "爱丽丝（VIP）" : "鲍勃",
                  tier: username === "alice" ? "vip" : "standard",
                },
              }),
            };
          }
          return {
            statusCode: 401,
            body: JSON.stringify({
              error: {
                code: "INVALID_CREDENTIALS",
                message: "账号或密码错误",
              },
            }),
          };
        }

        if (url.endsWith("/api/v1/auth/refresh")) {
          const entry = activeRefreshTokens.get(parsedBody.refreshToken);
          if (!entry) {
            return {
              statusCode: 401,
              body: JSON.stringify({
                error: {
                  code: "REFRESH_EXPIRED",
                  message: "刷新令牌已失效",
                },
              }),
            };
          }
          activeRefreshTokens.delete(parsedBody.refreshToken);
          seq += 1;
          const accessToken = `at_${entry.username}_v${seq}`;
          const refreshToken = `rt_${entry.username}_v${seq}`;
          activeRefreshTokens.set(refreshToken, entry);
          return {
            statusCode: 200,
            body: JSON.stringify({
              accessToken,
              refreshToken,
              expiresInSec: 3600,
              user: {
                userId: entry.userId,
                username: entry.username,
                tier: entry.username === "alice" ? "vip" : "standard",
              },
            }),
          };
        }

        return { statusCode: 404, body: "{}" };
      },
    },
  };
}

test("PlayletAuthProvider handles alice/bob login, refresh, errors, and zero plaintext token logging", async () => {
  const { PlayletAuthProvider, DEFAULT_PLAYLET_BASE_URL } =
    loadPlayletAuthProvider();
  assert.equal(DEFAULT_PLAYLET_BASE_URL, "http://127.0.0.1:18080");

  const backend = createFakePlayletAuthBackend();
  const fixedNow = 1_750_000_000_000;
  const provider = new PlayletAuthProvider({
    baseUrl: "http://127.0.0.1:18080/",
    transport: backend.transport,
    now: () => fixedNow,
  });

  const logged = [];
  const origLog = console.log;
  const origInfo = console.info;
  const origWarn = console.warn;
  const origError = console.error;
  console.log = (...args) => logged.push(args.join(" "));
  console.info = (...args) => logged.push(args.join(" "));
  console.warn = (...args) => logged.push(args.join(" "));
  console.error = (...args) => logged.push(args.join(" "));

  try {
    const dummyIdentity = {
      installation: "00000000-0000-4000-8000-000000000001",
      environment: "development",
      generation: 0,
    };

    // 1. Login as alice
    const alice = await provider.authenticate({
      intent: "login",
      identity: dummyIdentity,
      accountIdHint: "alice",
      credentials: null,
    });
    assert.ok(alice);
    assert.equal(alice.accountId, "u_alice");
    assert.equal(alice.credentials.accessToken, "at_alice_v1");
    assert.equal(alice.credentials.refreshToken, "rt_alice_v1");
    assert.equal(alice.expiresAt, fixedNow + 3_600_000);
    assert.equal(
      backend.requests[0].url,
      "http://127.0.0.1:18080/api/v1/auth/login",
    );
    assert.deepEqual(backend.requests[0].body, {
      username: "alice",
      password: "playlet123",
    });

    // 2. Refresh alice token
    const refreshed = await provider.authenticate({
      intent: "refresh",
      identity: dummyIdentity,
      accountIdHint: "u_alice",
      credentials: alice.credentials,
    });
    assert.ok(refreshed);
    assert.equal(refreshed.accountId, "u_alice");
    assert.equal(refreshed.credentials.accessToken, "at_alice_v2");
    assert.equal(refreshed.credentials.refreshToken, "rt_alice_v2");
    assert.equal(
      backend.requests[1].url,
      "http://127.0.0.1:18080/api/v1/auth/refresh",
    );

    // 3. Expired refresh token returns null
    backend.expireRefreshToken(refreshed.credentials.refreshToken);
    const expiredRefresh = await provider.authenticate({
      intent: "refresh",
      identity: dummyIdentity,
      accountIdHint: "u_alice",
      credentials: refreshed.credentials,
    });
    assert.equal(expiredRefresh, null);

    // 4. Refresh with missing credentials returns null without network call
    const reqCountBeforeMissing = backend.requests.length;
    const missingCreds = await provider.authenticate({
      intent: "refresh",
      identity: dummyIdentity,
      accountIdHint: "u_alice",
      credentials: null,
    });
    assert.equal(missingCreds, null);
    assert.equal(backend.requests.length, reqCountBeforeMissing);

    // 5. Login as bob (and u_bob alias)
    const bob = await provider.authenticate({
      intent: "login",
      identity: dummyIdentity,
      accountIdHint: "u_bob",
      credentials: null,
    });
    assert.ok(bob);
    assert.equal(bob.accountId, "u_bob");
    assert.equal(bob.credentials.accessToken, "at_bob_v3");

    // 6. Unknown user returns null (401)
    const unknown = await provider.authenticate({
      intent: "login",
      identity: dummyIdentity,
      accountIdHint: "mallory",
      credentials: null,
    });
    assert.equal(unknown, null);

    // 7. Transport error and malformed JSON return null cleanly
    const throwingProvider = new PlayletAuthProvider({
      transport: {
        async postJson() {
          throw new Error("network-down");
        },
      },
    });
    assert.equal(
      await throwingProvider.authenticate({
        intent: "login",
        identity: dummyIdentity,
        accountIdHint: "alice",
        credentials: null,
      }),
      null,
    );

    const malformedProvider = new PlayletAuthProvider({
      transport: {
        async postJson() {
          return { statusCode: 200, body: "{not-json" };
        },
      },
    });
    assert.equal(
      await malformedProvider.authenticate({
        intent: "login",
        identity: dummyIdentity,
        accountIdHint: "alice",
        credentials: null,
      }),
      null,
    );
  } finally {
    console.log = origLog;
    console.info = origInfo;
    console.warn = origWarn;
    console.error = origError;
  }

  // Zero plaintext token/password logging
  const joinedLogs = logged.join("\n");
  assert.equal(joinedLogs.includes("at_alice"), false);
  assert.equal(joinedLogs.includes("rt_alice"), false);
  assert.equal(joinedLogs.includes("at_bob"), false);
  assert.equal(joinedLogs.includes("playlet123"), false);

  const authSource = fs.readFileSync(
    path.join(playletEtsDir, "PlayletAuthProvider.ets"),
    "utf8",
  );
  assert.equal(/\bconsole\.(log|info|warn|error|debug)\b/.test(authSource), false);
  assert.equal(/\bhilog\./.test(authSource), false);
});

test("PlayletAuthProvider default @ohos.net.http transport sends POST JSON and destroys client", async () => {
  let destroyed = false;
  let capturedUrl = null;
  let capturedOptions = null;

  const mockHttp = {
    RequestMethod: { POST: "POST" },
    HttpDataType: { STRING: 0 },
    createHttp() {
      return {
        async request(url, options) {
          capturedUrl = url;
          capturedOptions = options;
          return {
            responseCode: 200,
            result: JSON.stringify({
              accessToken: "at_alice_ohos",
              refreshToken: "rt_alice_ohos",
              expiresInSec: 1800,
              user: { userId: "u_alice", username: "alice" },
            }),
          };
        },
        destroy() {
          destroyed = true;
        },
      };
    },
  };

  const { PlayletAuthProvider } = loadPlayletAuthProvider(mockHttp);
  const provider = new PlayletAuthProvider({
    baseUrl: "http://127.0.0.1:18080",
    now: () => 1_750_000_000_000,
  });
  const res = await provider.authenticate({
    intent: "login",
    identity: {
      installation: "00000000-0000-4000-8000-000000000001",
      environment: "development",
      generation: 0,
    },
    accountIdHint: "alice",
    credentials: null,
  });

  assert.equal(destroyed, true);
  assert.equal(capturedUrl, "http://127.0.0.1:18080/api/v1/auth/login");
  assert.equal(capturedOptions.method, "POST");
  assert.equal(capturedOptions.header["Content-Type"], "application/json");
  assert.ok(res);
  assert.equal(res.accountId, "u_alice");
  assert.equal(res.credentials.accessToken, "at_alice_ohos");
});

test("PlayletWantDeepLink supports cold/warm launch, single-consumption, episode clamping, and invalid URI rejection", () => {
  const {
    parsePlayletDeepLinkUri,
    PlayletWantDeepLinkInbox,
    PlayletWantDeepLink,
  } = loadPlayletDeepLink();

  let clock = 1_750_000_000_000;
  const inbox = new PlayletWantDeepLinkInbox(() => ++clock);

  // 1. Cold launch capture + single-consumption semantics
  const cold = inbox.captureWant(
    { uri: "playletstore://playlet/pl-1001?episode=4" },
    "cold",
  );
  assert.deepEqual(cold, {
    rawUri: "playletstore://playlet/pl-1001?episode=4",
    playletId: "pl-1001",
    episode: 4,
    episodeClamped: false,
    launchMode: "cold",
    receivedAt: 1_750_000_000_001,
  });
  assert.deepEqual(inbox.peekPendingDeepLink(), cold);
  assert.deepEqual(inbox.consumePendingDeepLink(), cold);
  // Second consumption (e.g. background -> foreground resume) MUST return null
  assert.equal(inbox.consumePendingDeepLink(), null);
  assert.equal(inbox.peekPendingDeepLink(), null);

  // 2. Warm launch notifies subscribers and remains single-consumption
  const observed = [];
  const unsub = inbox.subscribe((target) => observed.push(target));
  const warm = inbox.captureWant(
    { uri: "PLAYLETSTORE://PLAYLET/pl-1002?episode=12&utm=share" },
    "warm",
  );
  assert.ok(warm);
  assert.equal(warm.playletId, "pl-1002");
  assert.equal(warm.episode, 12);
  assert.equal(warm.episodeClamped, false);
  assert.equal(warm.launchMode, "warm");
  assert.equal(observed.length, 1);
  assert.deepEqual(inbox.consumePendingDeepLink(), warm);
  assert.equal(inbox.consumePendingDeepLink(), null);
  unsub();

  // 3. Default episode when omitted
  const defaultEp = parsePlayletDeepLinkUri(
    "playletstore://playlet/pl-1003",
    "cold",
    100,
  );
  assert.ok(defaultEp);
  assert.equal(defaultEp.episode, 1);
  assert.equal(defaultEp.episodeClamped, false);

  // 4. Episode clamping for out-of-range / non-integer values
  for (const clampedUri of [
    "playletstore://playlet/pl-1001?episode=0",
    "playletstore://playlet/pl-1001?episode=-5",
    "playletstore://playlet/pl-1001?episode=21",
    "playletstore://playlet/pl-1001?episode=999",
    "playletstore://playlet/pl-1001?episode=abc",
    "playletstore://playlet/pl-1001?episode=2.5",
    "playletstore://playlet/pl-1001?episode=",
  ]) {
    const parsed = parsePlayletDeepLinkUri(clampedUri, "warm", 200);
    assert.ok(parsed, `Expected clamped target for ${clampedUri}`);
    assert.equal(parsed.episode, 1, `Expected episode=1 for ${clampedUri}`);
    assert.equal(
      parsed.episodeClamped,
      true,
      `Expected episodeClamped=true for ${clampedUri}`,
    );
  }

  // 5. Invalid URIs are rejected and do not overwrite an existing valid pending deep link
  const validPending = inbox.captureWant(
    { uri: "playletstore://playlet/pl-1009?episode=3" },
    "cold",
  );
  assert.ok(validPending);

  for (const invalidUri of [
    null,
    undefined,
    "",
    "   ",
    "http://playlet/pl-1001",
    "https://playletstore.app/playlet/pl-1001",
    "javascript:alert(1)",
    "playletstore://other/pl-1001",
    "playletstore://playlet",
    "playletstore://playlet/",
    "playletstore://playlet/..",
    "playletstore://playlet/.",
    "playletstore://playlet/pl-1001/extra",
    "playletstore://playlet/pl-1001\nInjected",
  ]) {
    assert.equal(
      inbox.captureWant({ uri: invalidUri }, "warm"),
      null,
      `Expected null for invalid URI: ${String(invalidUri)}`,
    );
  }
  assert.deepEqual(inbox.consumePendingDeepLink(), validPending);

  // 6. Static facade works and clears cleanly
  PlayletWantDeepLink.clear();
  PlayletWantDeepLink.captureWant(
    { uri: "playletstore://playlet/pl-2001?episode=5" },
    "cold",
  );
  assert.equal(PlayletWantDeepLink.consumePendingDeepLink()?.playletId, "pl-2001");
  assert.equal(PlayletWantDeepLink.consumePendingDeepLink(), null);
});

test("module.json5 preserves existing skills/permissions and registers playletstore:// URI skill; FoundationBaseAbility wires onCreate/onNewWant", () => {
  const moduleJson = JSON.parse(fs.readFileSync(moduleJsonPath, "utf8"));
  const mod = moduleJson.module;

  // Existing permissions preserved
  const permissionNames = mod.requestPermissions.map((p) => p.name);
  assert.ok(permissionNames.includes("ohos.permission.INTERNET"));
  assert.ok(permissionNames.includes("ohos.permission.GET_NETWORK_INFO"));
  assert.ok(permissionNames.includes("ohos.permission.VIBRATE"));

  // Existing extensionAbilities preserved
  assert.ok(
    mod.extensionAbilities.some((ext) => ext.name === "FoundationBackup"),
  );

  // EntryAbility skills: home skill preserved + playletstore URI skill added
  const entryAbility = mod.abilities.find((a) => a.name === "EntryAbility");
  assert.ok(entryAbility);
  const homeSkill = entryAbility.skills.find(
    (s) =>
      Array.isArray(s.actions) && s.actions.includes("action.system.home"),
  );
  assert.ok(homeSkill, "Expected existing action.system.home skill preserved");

  const deepLinkSkill = entryAbility.skills.find(
    (s) =>
      Array.isArray(s.uris) &&
      s.uris.some(
        (u) => u.scheme === "playletstore" && u.host === "playlet",
      ),
  );
  assert.ok(
    deepLinkSkill,
    "Expected playletstore://playlet URI skill registered on EntryAbility",
  );
  assert.ok(deepLinkSkill.actions.includes("ohos.want.action.viewData"));
  assert.ok(deepLinkSkill.entities.includes("entity.system.browsable"));

  // FoundationBaseAbility wires cold (onCreate) and warm (onNewWant) Want capture
  const abilitySource = fs.readFileSync(baseAbilityPath, "utf8");
  assert.match(abilitySource, /import\s+\{\s*PlayletWantDeepLink\s*\}\s+from\s+'\.\.\/playlet\/PlayletWantDeepLink'/);
  assert.match(abilitySource, /override\s+onCreate\s*\(/);
  assert.match(abilitySource, /PlayletWantDeepLink\.captureWant\(\s*want\s*,\s*'cold'\s*\)/);
  assert.match(abilitySource, /override\s+onNewWant\s*\(/);
  assert.match(abilitySource, /PlayletWantDeepLink\.captureWant\(\s*want\s*,\s*'warm'\s*\)/);
});

test("end-to-end PlayletAuthProvider + FoundationSessionLitePackage + LiteSessionHost.js login, refresh, and alice->bob isolation", async (t) => {
  const { createHarmonyLiteSession } = await import(liteSessionHostUrl);
  const env = createHarmonyArkTsEnv(t);
  const { HarmonyLiteHost, FileLiteStoragePort } = env.sessionLite;
  const { PlayletAuthProvider } = loadPlayletAuthProvider();

  let currentTime = 1_750_000_000_000;
  const authBackend = createFakePlayletAuthBackend();
  const playletProvider = new PlayletAuthProvider({
    baseUrl: "http://127.0.0.1:18080",
    transport: authBackend.transport,
    now: () => currentTime,
  });

  const observedNetwork = [];
  const mockNetwork = {
    execute(request) {
      observedNetwork.push({
        url: request.url,
        method: request.method,
        headers: { ...request.headers },
      });
      const body = JSON.stringify({
        ok: true,
        url: request.url,
        hasBearer:
          typeof request.headers.Authorization === "string" &&
          request.headers.Authorization.startsWith("Bearer "),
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
    async cleanup() {},
  };

  HarmonyLiteHost.install({
    storage: new FileLiteStoragePort(env.liteDir),
    provider: playletProvider,
    network: mockNetwork,
    now: () => currentTime,
  });

  const pkg = new env.FoundationSessionLitePackage({ tag: "playlet-pkg" });
  const foundationSessionLite = pkg
    .getUITurboModuleFactoryByNameMap()
    .get("FoundationSessionLite")({ tag: "playlet-module" });

  const { createHarmonyHostServices } = loadHarmonyHostServicesWithLite(
    createHarmonyLiteSession,
    { foundationSessionLite },
  );
  const services = createHarmonyHostServices({}, () => {});
  const liteSession = await services.startLiteSession(
    { environment: "development", baseUrl: "http://127.0.0.1:18080/" },
    { internalHost: true },
  );
  const host = services.toBusinessHost();

  // 1. Login as alice -> native Bearer injection + zero token leakage to JS
  const aliceSnap = await liteSession.login("alice");
  assert.equal(aliceSnap.status, "ready");
  assert.equal(aliceSnap.accountId, "u_alice");
  assert.equal(aliceSnap.generation, 1);
  assert.equal(JSON.stringify(aliceSnap).includes("at_alice"), false);
  assert.equal(JSON.stringify(aliceSnap).includes("rt_alice"), false);

  const favRes1 = await host.api.get("api/v1/me/favorites").json();
  assert.equal(favRes1.ok, true);
  assert.equal(favRes1.hasBearer, true);
  assert.equal(
    observedNetwork[observedNetwork.length - 1].headers.Authorization,
    "Bearer at_alice_v1",
  );

  // Persist alice's watch progress in scoped storage
  const aliceStorage = await liteSession
    .resources()
    .openStorage("watch-progress", (raw) => raw);
  assert.equal(
    await aliceStorage.compareAndSet(0, {
      "pl-1001": { episodeNumber: 8, positionSec: 30 },
    }),
    true,
  );

  // 2. Refresh alice token without bumping generation
  const refreshedSnap = await liteSession.refresh();
  assert.equal(refreshedSnap.accountId, "u_alice");
  assert.equal(refreshedSnap.generation, 1);

  await host.api.get("api/v1/me/favorites").json();
  assert.equal(
    observedNetwork[observedNetwork.length - 1].headers.Authorization,
    "Bearer at_alice_v2",
  );

  // 3. Switch account (logout alice -> login bob): zero cross-account leakage
  await liteSession.logout();
  const bobSnap = await liteSession.login("bob");
  assert.equal(bobSnap.accountId, "u_bob");
  assert.equal(bobSnap.generation, 3);

  const bobStorage = await liteSession
    .resources()
    .openStorage("watch-progress", (raw) => raw);
  assert.deepEqual(await bobStorage.read(), { version: 0, data: {} });

  await host.api.get("api/v1/me/favorites").json();
  assert.equal(
    observedNetwork[observedNetwork.length - 1].headers.Authorization,
    "Bearer at_bob_v3",
  );

  await services.dispose();
  foundationSessionLite.__onDestroy__();
  env.assertNoLeakedFds();
});
