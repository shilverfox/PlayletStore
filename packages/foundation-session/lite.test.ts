import test from "node:test";
import assert from "node:assert/strict";
import {
  LiteCoordinator,
  validateLiteSnapshot,
  type NativeSessionLite,
  type LiteSnapshot,
  type Realm,
} from "./src/lite.ts";
import { FencedSessionCoordinator } from "./src/fenced-v2.ts";

function fixture() {
  let state: LiteSnapshot = {
    status: "ready",
    installation: "installation",
    environment: "development",
    generation: 0,
    accountId: null,
    expiresAt: null,
  };
  let serial = 0,
    writes = 0,
    cleanups = 0;
  const listeners = new Set<(value: unknown) => void>();
  const emit = () => {
    for (const listener of listeners) listener(state);
  };
  let current: Realm | undefined;
  const check = (realm: Realm) => assert.deepEqual(realm, current);
  const change = async (
    input: { realm: Realm },
    accountId: string | null,
    environment = state.environment,
  ) => {
    check(input.realm);
    state = { ...state, status: "cleaning" };
    emit();
    writes += 2;
    cleanups++;
    state = {
      ...state,
      status: "ready",
      accountId,
      environment,
      generation: state.generation! + 1,
      expiresAt: accountId ? 9000000000000 : null,
    };
    current = undefined;
    emit();
    return state;
  };
  const binding: NativeSessionLite = {
    async getCapabilities() {
      return {
        protocol: 4,
        platform: "android",
        storeSchema: 4,
        singleProcess: true,
      };
    },
    async open() {
      return state;
    },
    async createRealm() {
      current = { processNonce: "process", realmId: String(++serial) };
      return current;
    },
    async getSnapshot() {
      return state;
    },
    async closeRealm({ realm }) {
      if (current?.realmId === realm.realmId) current = undefined;
    },
    async login(input) {
      return change(input, input.accountIdHint ?? "native-account");
    },
    async logout(input) {
      return change(input, null);
    },
    async switchEnvironment(input) {
      return change(input, null, input.environment);
    },
    async refresh({ realm }) {
      check(realm);
      writes++;
      return state;
    },
    async storageGet({ realm }) {
      check(realm);
      return "value";
    },
    async storageSet({ realm }) {
      check(realm);
      return true;
    },
    async networkRequest({ realm }) {
      check(realm);
      return { status: 200, body: "ok", handle: null, bytes: 2 };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    binding,
    stats: () => ({ writes, cleanups }),
    emit: (raw: unknown) => {
      for (const l of listeners) l(raw);
    },
  };
}
test("Lite coordinator creates/reloads realms without identity writes, and preserves serial identity actions", async () => {
  const f = fixture(),
    o = await LiteCoordinator.open(f.binding, "development");
  await o.reload();
  assert.deepEqual(f.stats(), { writes: 0, cleanups: 0 });
  await o.login();
  await o.refresh();
  assert.equal(o.snapshot().generation, 1);
  await Promise.all([o.logout(), o.login("second")]);
  assert.equal(o.snapshot().generation, 3);
  assert.equal(o.snapshot().accountId, "second");
  f.emit({
    status: "ready",
    installation: "installation",
    environment: "development",
    generation: 0,
    accountId: null,
    expiresAt: null,
  });
  assert.equal(o.snapshot().generation, 3);
  assert.equal(o.snapshot().accountId, "second");
  assert.deepEqual(await o.request("https://example.test"), {
    status: 200,
    body: "ok",
    handle: null,
    bytes: 2,
  });
  assert.equal(await o.storageGet("key"), "value");
  assert.equal(await o.storageSet("key", "data"), true);
  await o.dispose();
  await assert.rejects(o.storageGet("key"), /not-ready/);
});
test("Lite JS rejects V2/V3 native rather than falling back", async () => {
  const f = fixture();
  f.binding.getCapabilities = async () => ({
    protocolVersion: 2,
    atomicFence: true,
    secureTombstone: true,
    operationReceipts: true,
  });
  await assert.rejects(
    LiteCoordinator.open(f.binding, "development"),
    /session-lite-(protocol|native-protocol)/,
  );
});
test("existing V2 JS rejects a protocol-4-only bridge", async () => {
  const f = fixture();
  await assert.rejects(
    FencedSessionCoordinator.create({
      bootId: "boot",
      environment: "development",
      native: f.binding as never,
      cleanup: Object.fromEntries(
        ["network", "query", "images", "debug", "storage"].map((x) => [
          x,
          async () => {},
        ]),
      ) as never,
    }),
    /unsupported/,
  );
});
test("Lite public snapshot rejects credential fields and inconsistent anonymous state", () => {
  const state = {
    status: "ready",
    installation: "i",
    environment: "production",
    generation: 0,
    accountId: null,
    expiresAt: null,
  };
  assert.throws(
    () =>
      validateLiteSnapshot({
        ...state,
        credentials: { accessToken: "secret" },
      }),
    /protocol/,
  );
  assert.throws(
    () => validateLiteSnapshot({ ...state, accountId: "a" }),
    /protocol/,
  );
  assert.throws(
    () => validateLiteSnapshot({ ...state, generation: NaN }),
    /protocol/,
  );
});
test("Lite late resource results reject after reload and subscriptions stop on disposal", async () => {
  const f = fixture(),
    o = await LiteCoordinator.open(f.binding, "development");
  let finish!: (s: string | null) => void;
  f.binding.storageGet = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const pending = o.storageGet("key");
  await o.reload();
  finish("old");
  await assert.rejects(pending, /stale/);
  let observed = 0;
  const remove = o.subscribe(() => observed++);
  await o.login();
  assert.ok(observed > 0);
  remove();
  const count = observed;
  await o.logout();
  assert.equal(observed, count);
  await o.dispose();
});

test("Lite host selection supports Debug/Release/Production builds while preventing legacy V3 mixing", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const root = path.resolve(import.meta.dirname, "../..");
  const gradle = fs.readFileSync(
    path.join(root, "apps/mobile/android/app/build.gradle"),
    "utf8",
  );
  assert.match(gradle, /foundationSessionLite.*"false"/);
  assert.match(gradle, /liteEnabled && candidateEnabledText != "false"/);
  assert.match(
    gradle,
    /productionRequested && internalHostInput != "false"/,
  );
  assert.match(
    gradle,
    /buildConfigField "boolean", "FOUNDATION_SESSION_LITE", liteEnabled\.toString\(\)/,
  );
  const application = fs.readFileSync(
    path.join(
      root,
      "apps/mobile/android/app/src/main/java/com/boilerplate/MainApplication.kt",
    ),
    "utf8",
  );
  assert.match(
    application,
    /if \(BuildConfig.FOUNDATION_SESSION_LITE\) \{\s+startLiteHost\(\)\s+return\s+\}/,
  );
  assert.match(application, /check\(!BuildConfig\.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED\)/);
  assert.match(application, /FoundationSessionLitePackage/);
  const old = application.slice(
    application.indexOf("FoundationSessionHost.configure(sessionConfiguration"),
  );
  assert.match(old, /FoundationSessionHost.initializeResourceOwners\(this\)/);
  const bridge = fs.readFileSync(
    path.join(
      root,
      "packages/foundation-native-session/android/src/main/java/org/foundation/session/lite/android/FoundationSessionLitePackage.kt",
    ),
    "utf8",
  );
  assert.match(bridge, /exact\(input, "realm", "accountIdHint"\)/);
  assert.equal(bridge.includes('putString("accessToken"'), false);
});

test("Lite portable identity tickets reject reload and identity replacement", async () => {
  const f = fixture();
  const owner = await LiteCoordinator.open(f.binding, "development");
  const before = owner.capture();
  owner.assertCurrent(before);
  await owner.reload();
  assert.throws(() => owner.assertCurrent(before), /stale/);
  const next = owner.capture();
  await owner.login();
  assert.throws(() => owner.assertCurrent(next), /stale/);
  assert.deepEqual(Object.keys(owner.capture().identity).sort(), [
    "environment",
    "generation",
    "installation",
  ]);
  await owner.dispose();
  assert.throws(() => owner.capture(), /not-ready/);
});

test("portable Lite resources use scoped native CAS and revoke on reload", async () => {
  const f = fixture();
  const documents = new Map<string, { version: number; data: string | null }>();
  f.binding.cancelNetworkRequest = async () => true;
  f.binding.readScoped = async ({ moduleId }) =>
    documents.get(moduleId) ?? { version: 0, data: null };
  f.binding.compareAndSetScoped = async ({ moduleId, version, data }) => {
    const old = documents.get(moduleId) ?? { version: 0, data: null };
    if (old.version !== version) return false;
    documents.set(moduleId, { version: version + 1, data });
    return true;
  };
  const owner = await LiteCoordinator.open(f.binding, "development");
  const resource = owner.resources(undefined);
  const store = await resource.openStorage("module", (raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw Error("invalid");
    return Object.fromEntries(
      Object.entries(raw).map(([key, value]) => [key, String(value)]),
    );
  });
  assert.deepEqual(await store.read(), { version: 0, data: {} });
  assert.equal(await store.compareAndSet(0, { value: "one" }), true);
  assert.equal(await store.compareAndSet(0, { value: "lost" }), false);
  assert.deepEqual(await store.read(), { version: 1, data: { value: "one" } });
  assert.equal(
    (await resource.request({ url: "https://example.test" })).status,
    200,
  );
  await owner.reload();
  assert.equal(resource.signal.aborted, true);
  await assert.rejects(store.read(), /stale/);
  await owner.dispose();
});

test("LiteCoordinator.open accepts android, ios, and harmony protocol 4 capabilities", async () => {
  for (const platform of ["android", "ios", "harmony"] as const) {
    const f = fixture();
    f.binding.getCapabilities = async () => ({
      protocol: 4,
      platform,
      storeSchema: 4,
      singleProcess: true,
    });
    const coordinator = await LiteCoordinator.open(f.binding, "development");
    assert.equal(coordinator.snapshot().status, "ready");
    assert.equal(coordinator.snapshot().environment, "development");
    assert.equal(await coordinator.storageGet("key"), "value");
    await coordinator.dispose();
  }
});

test("LiteCoordinator.open rejects invalid platforms and mismatched protocol 4 capabilities", async () => {
  for (const platform of ["web", "", null, undefined, "macos", 42]) {
    const f = fixture();
    f.binding.getCapabilities = async () => ({
      protocol: 4,
      platform,
      storeSchema: 4,
      singleProcess: true,
    });
    await assert.rejects(
      LiteCoordinator.open(f.binding, "development"),
      /session-lite-native-protocol/,
    );
  }
  for (const invalid of [
    { protocol: 3, platform: "ios", storeSchema: 4, singleProcess: true },
    { protocol: 4, platform: "harmony", storeSchema: 3, singleProcess: true },
    { protocol: 4, platform: "android", storeSchema: 4, singleProcess: false },
  ]) {
    const f = fixture();
    f.binding.getCapabilities = async () => invalid;
    await assert.rejects(
      LiteCoordinator.open(f.binding, "development"),
      /session-lite-native-protocol/,
    );
  }
});
