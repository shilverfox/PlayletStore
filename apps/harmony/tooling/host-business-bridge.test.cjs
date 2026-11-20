const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  PermissionProvider,
} = require("../../../packages/foundation-permissions/src/index.ts");

function loadHarmonyHostServices(options = {}) {
  const events = [];
  const nativePermissions = {
    getStatus: async (input) => {
      events.push(["status", input]);
      return { permission: "camera", status: "unavailable", canRequest: false };
    },
    request: async (input) => {
      events.push(["request", { ...input }]);
      return { permission: "camera", status: "granted", canRequest: false };
    },
    cancel: async (input) => {
      events.push(["cancel", { ...input }]);
      return true;
    },
    openSettings: async () => {
      events.push(["settings"]);
      return { opened: true };
    },
  };
  class LifecycleCoordinator {
    subscribe(listener) {
      events.push(["subscribe", typeof listener]);
      return () => events.push(["unsubscribe"]);
    }
    start() {
      events.push(["start"]);
      return Promise.resolve();
    }
    dispose() {
      events.push(["lifecycle-dispose"]);
    }
  }
  const registry = {
    getEnforcing(name) {
      events.push(["lookup", name]);
      return name === "FoundationPermissions" ? nativePermissions : {};
    },
  };
  const appInfoProvider = {
    getInfo: async () => ({
      appInfo: { platform: "harmony", appId: "com.playletstore.harmony" },
      installationId: "install-harmony-1",
    }),
  };
  const source = fs
    .readFileSync(path.join(__dirname, "../HostServices.js"), "utf8")
    .replace(/^import .*;\n/gm, "")
    .replace("export function", "function");
  const create = new Function(
    "NativeEventEmitter",
    "TurboModuleRegistry",
    "LifecycleCoordinator",
    "createAppInfoProvider",
    "PermissionProvider",
    "startHarmonySession",
    "harmonySession",
    source + "\nreturn createHarmonyHostServices;",
  )(
    class {},
    registry,
    LifecycleCoordinator,
    () => appInfoProvider,
    PermissionProvider,
    options.startHarmonySession ?? (async () => options.getSession?.()),
    options.getSession ?? (() => undefined),
  );
  return { events, create, appInfoProvider };
}

function createMockNativeSession(options = {}) {
  const controller = new AbortController();
  let generation = options.generation ?? 1;
  let realmId = options.realmId ?? "realm-1";
  let status = options.status ?? "ready";
  let accountId = "accountId" in options ? options.accountId : "acct-harmony-1";
  const requests = [];

  const session = {
    snapshot() {
      return Object.freeze({
        status,
        identityKey: `["install-1","playlet","production","${accountId}",${generation}]`,
        session: {
          accountId,
          phase: accountId ? "authenticated" : "anonymous",
          fence: {
            installation: "install-1",
            environment: "production",
            generation,
            bootId: "boot-1",
            realmId,
          },
        },
      });
    },
    resources() {
      if (status === "disposed") throw Error("host-session-disposed");
      if (status !== "ready") throw Error("host-session-admission-closed");
      const capturedGeneration = generation;
      const capturedRealm = realmId;
      return Object.freeze({
        identity: {
          appId: "playlet",
          installation: "install-1",
          environment: "production",
          accountId,
          generation: capturedGeneration,
        },
        identityKey: `["install-1","playlet","production","${accountId}",${capturedGeneration}]`,
        signal: controller.signal,
        captureFence() {
          if (controller.signal.aborted || status === "disposed") {
            throw Error("host-session-stale-resource");
          }
          return {
            installation: "install-1",
            environment: "production",
            generation,
            bootId: "boot-1",
            realmId,
          };
        },
        network: {
          request(input, requestOpts) {
            requests.push({ input, signal: requestOpts?.signal });
            const promise = options.onRequest
              ? options.onRequest(input, requestOpts?.signal)
              : Promise.resolve({
                  requestId: "harmony-net-1",
                  status: 200,
                  headers: { "x-platform": "harmony" },
                  data: {
                    ok: true,
                    method: input.method ?? "GET",
                    path: input.path,
                  },
                  attempts: 1,
                });
            return { requestId: "harmony-net-1", promise, cancel() {} };
          },
        },
      });
    },
  };

  return {
    session,
    requests,
    controller,
    rotateRealm() {
      generation += 1;
      realmId = `realm-${generation}`;
    },
    setStatus(next) {
      status = next;
    },
    setAccountId(next) {
      accountId = next;
    },
  };
}

test("createHarmonyHostServices preserves all existing exports and lifecycle behavior", async () => {
  const activeSession = { id: "s-1" };
  const f = loadHarmonyHostServices({
    getSession: () => activeSession,
    startHarmonySession: async () => activeSession,
  });
  const services = f.create({}, () => {});

  assert.equal(services.appInfo, f.appInfoProvider);
  assert(services.permissions instanceof PermissionProvider);
  assert.equal(services.session, activeSession);
  assert.equal(await services.startSession(), activeSession);
  await services.start();
  assert.equal(typeof services.toBusinessHost, "function");
  assert.deepEqual(
    f.events.filter(([kind]) => kind === "start"),
    [["start"]],
  );

  services.dispose();
  assert.deepEqual(
    f.events.filter(([kind]) => kind === "lifecycle-dispose"),
    [["lifecycle-dispose"]],
  );
  await assert.rejects(services.permissions.getStatus(), /E_DISPOSED/);
});

test("toBusinessHost satisfies BusinessHostView contract for HarmonyOS with metro-js and secret-free identity", () => {
  const mock = createMockNativeSession();
  const f = loadHarmonyHostServices({ getSession: () => mock.session });
  const services = f.create({}, () => {});

  const businessHost = services.toBusinessHost();
  assert.equal(businessHost.platform, "harmony");
  assert.equal(businessHost.bundler, "metro-js");
  assert.equal(businessHost.appInfo, services.appInfo);
  assert.equal(businessHost.lifecycle, services.lifecycle);
  assert.equal(businessHost.permissions, services.permissions);
  assert.equal(businessHost.connectivity, undefined);

  assert.deepEqual(businessHost.identity, {
    authenticated: true,
    environment: "production",
    generation: 1,
    identityKey: '["install-1","playlet","production","acct-harmony-1",1]',
  });
  assert.deepEqual(Object.keys(businessHost.identity).sort(), [
    "authenticated",
    "environment",
    "generation",
    "identityKey",
  ]);

  mock.setAccountId(null);
  assert.equal(businessHost.identity.authenticated, false);
});

test("toBusinessHost api routes through Harmony session network with signal and realm fencing", async () => {
  const mock = createMockNativeSession();
  const f = loadHarmonyHostServices({ getSession: () => mock.session });
  const services = f.create({}, () => {});
  const businessHost = services.toBusinessHost({
    apiOptions: {
      prefixPath: "/api/v1",
      headers: { "X-Client": "playlet-harmony" },
    },
  });

  const data = await businessHost.api
    .get("/episodes", { query: { seriesId: "s-10" } })
    .json();
  assert.deepEqual(data, {
    ok: true,
    method: "GET",
    path: "/api/v1/episodes",
  });
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].input.headers["X-Client"], "playlet-harmony");
  assert.deepEqual(mock.requests[0].input.query, { seriesId: "s-10" });
  assert.equal(mock.requests[0].signal.aborted, false);

  const extended = businessHost.api.extend({ prefixPath: "/api/v2" });
  const postRes = await extended
    .post("/history", { json: { episode: 2 } })
    .networkResponse();
  assert.equal(postRes.status, 200);
  assert.equal(mock.requests[1].input.method, "POST");
  assert.equal(mock.requests[1].input.path, "/api/v2/history");

  const textRes = await businessHost.api.put("/ping").text();
  assert.equal(typeof textRes, "string");
  assert.match(textRes, /\/api\/v1\/ping/);

  // Realm rotation mid-flight fails closed
  const fencedMock = createMockNativeSession({
    onRequest: async (input) => {
      fencedMock.rotateRealm();
      return {
        requestId: "r-2",
        status: 200,
        headers: {},
        data: { path: input.path },
        attempts: 1,
      };
    },
  });
  const fencedHost = services.toBusinessHost({ session: fencedMock.session });
  await assert.rejects(
    fencedHost.api.get("/dramas").json(),
    /host-session-stale-resource/,
  );

  // Aborted session signal cancels request before network send
  const abortMock = createMockNativeSession();
  const abortHost = services.toBusinessHost({ session: abortMock.session });
  abortMock.controller.abort();
  await assert.rejects(
    abortHost.api.delete("/dramas/1"),
    /host-session-cancelled/,
  );
  assert.equal(abortMock.requests.length, 0);
});

test("toBusinessHost api supports direct session.request and injected request port", async () => {
  const calls = [];
  const directSession = {
    snapshot: () => ({
      status: "ready",
      identityKey: "direct-key",
      environment: "staging",
      generation: 3,
      accountId: "acct-9",
    }),
    signal: new AbortController().signal,
    request: async (input, signal) => {
      calls.push({ via: "session.request", input, signal });
      return {
        requestId: "req-1",
        status: 200,
        headers: {},
        data: { ok: true },
        attempts: 1,
      };
    },
  };
  const f = loadHarmonyHostServices();
  const services = f.create({}, () => {});

  const directHost = services.toBusinessHost({ session: directSession });
  assert.deepEqual(directHost.identity, {
    authenticated: true,
    environment: "staging",
    generation: 3,
    identityKey: "direct-key",
  });
  await directHost.api.head("/check").networkResponse();
  assert.equal(calls[0].via, "session.request");
  assert.equal(calls[0].input.method, "HEAD");

  const injectedHost = services.toBusinessHost({
    session: directSession,
    request: async (input, signal) => {
      calls.push({ via: "injected", input, signal });
      return {
        requestId: "req-2",
        status: 200,
        headers: {},
        data: { injected: true },
        attempts: 1,
      };
    },
  });
  assert.deepEqual(await injectedHost.api.patch("/prefs").json(), {
    injected: true,
  });
  assert.equal(calls[1].via, "injected");
  assert.equal(calls[1].input.method, "PATCH");
});

test("toBusinessHost loadModule delegates to metro-js resolvers and rejects unknown modules", async () => {
  const mock = createMockNativeSession();
  const f = loadHarmonyHostServices({ getSession: () => mock.session });
  const services = f.create({}, () => {});

  const hostWithLoader = services.toBusinessHost({
    loadModule: async (moduleId) => ({
      moduleId,
      identity: `${moduleId}:metro-1`,
      exports: { default: `Screen:${moduleId}` },
    }),
  });
  const loaded = await hostWithLoader.loadModule("playlet-feed");
  assert.deepEqual(loaded, {
    moduleId: "playlet-feed",
    identity: "playlet-feed:metro-1",
    exports: { default: "Screen:playlet-feed" },
  });

  const hostWithMap = services.toBusinessHost({
    modules: {
      "short-drama/player": () => ({ Player: "HarmonyPlayer" }),
    },
  });
  assert.deepEqual(await hostWithMap.loadModule("short-drama/player"), {
    moduleId: "short-drama/player",
    exports: { Player: "HarmonyPlayer" },
  });
  await assert.rejects(
    hostWithMap.loadModule("unregistered-module"),
    /host-module-unknown:unregistered-module/,
  );
  await assert.rejects(
    hostWithMap.loadModule("../escape"),
    /host-module-unknown:\.\.\/escape/,
  );
});

test("toBusinessHost fails closed on api and loadModule when session is absent or disposed", async () => {
  const f = loadHarmonyHostServices({ getSession: () => undefined });
  const services = f.create({}, () => {});
  let loaderCalled = false;

  const missingSessionHost = services.toBusinessHost({
    loadModule: async () => {
      loaderCalled = true;
      return { exports: {} };
    },
  });

  assert.deepEqual(missingSessionHost.identity, {
    authenticated: false,
    environment: "",
    generation: null,
    identityKey: "",
  });

  await assert.rejects(
    missingSessionHost.api.get("/dramas"),
    /host-session-required/,
  );
  await assert.rejects(
    missingSessionHost.api.post("/dramas").json(),
    /host-session-required/,
  );
  await assert.rejects(
    missingSessionHost.api.get("/dramas").text(),
    /host-session-required/,
  );
  await assert.rejects(
    missingSessionHost.api.extend({ prefixPath: "/v2" }).get("/dramas"),
    /host-session-required/,
  );
  await assert.rejects(
    missingSessionHost.loadModule("playlet-feed"),
    /host-session-required/,
  );
  assert.equal(loaderCalled, false);

  const disposedMock = createMockNativeSession({ status: "disposed" });
  const disposedHost = services.toBusinessHost({
    session: disposedMock.session,
    modules: { "playlet-feed": () => ({}) },
  });
  assert.equal(disposedHost.identity.authenticated, false);
  await assert.rejects(
    disposedHost.api.get("/dramas").json(),
    /host-session-disposed/,
  );
  await assert.rejects(
    disposedHost.loadModule("playlet-feed"),
    /host-session-disposed/,
  );
});
