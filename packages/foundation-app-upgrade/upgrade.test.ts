import test from "node:test";
import assert from "node:assert/strict";
import { createUpgradeController, UpgradeError } from "./src/index.ts";
import type { TrustedSource } from "./src/index.ts";
import type { Snapshot } from "../foundation-config/src/index.ts";
import {
  catalog,
  policy,
  policyFeatures,
  version,
  buildNumber,
  upgradeDeclaration,
} from "./src/schema.ts";
import { createNativeAppStoreOpener } from "./src/native.ts";
import { createUpgradeTransport } from "./src/transport.ts";
const scope = {
  appId: "app",
  environment: "development",
  platform: "ios",
  channel: "internal",
  runtimeId: "ios:sha256:" + "b".repeat(64),
  audienceId: "synthetic-account",
} as const;
const compiled = catalog({
  targets: [
    {
      id: "ios-internal",
      appId: "app",
      binaryAppId: "com.boilerplate",
      environment: "development",
      channel: "internal",
      platform: "ios",
      distribution: "internal",
      uri: "https://releases.example.invalid/ios",
      label: "内部安装",
    },
    {
      id: "android-internal",
      appId: "app",
      binaryAppId: "com.boilerplate",
      environment: "development",
      channel: "internal",
      platform: "android",
      distribution: "internal",
      uri: "https://releases.example.invalid/android",
      label: "内部安装",
    },
  ],
  reasons: { compatibility: "需要新的宿主原生能力" },
});
const base = {
  minimumVersion: "1.0",
  recommendedVersion: "2",
  minimumBuild: 1,
  recommendedBuild: 2,
  targetId: "ios-internal",
  reasonId: "compatibility",
};
const sleep = (ms = 1) => new Promise((r) => setTimeout(r, ms));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function fixture(t: test.TestContext, initial = base) {
  let now = 100,
    state: Snapshot = {
      scope,
      status: "fresh",
      revision: 1,
      expiresAt: 100000,
      disabledModules: [],
      features: policyFeatures(policy(initial, compiled, scope)),
    };
  const listeners = new Set<(state: Snapshot) => void>();
  const source: TrustedSource = {
    scopeKey: "a".repeat(64),
    snapshot: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async refresh() {
      return state;
    },
  };
  const options = {
    source,
    scope,
    catalog: compiled,
    expectedScopeKey: source.scopeKey,
    expectedHostAppId: "com.boilerplate",
    host: {
      appId: "com.boilerplate",
      platform: "ios",
      hostVersion: "1.0",
      buildId: "1",
    } as const,
    now: () => now,
  };
  const create = (
    extra: Partial<Parameters<typeof createUpgradeController>[0]> = {},
  ) => {
    const client = createUpgradeController({ ...options, ...extra });
    t.after(() => client.dispose());
    return client;
  };
  return {
    options,
    create,
    set(next: Partial<Snapshot>) {
      state = { ...state, ...next };
      for (const fn of listeners) fn(state);
    },
    time(value: number) {
      now = value;
    },
    state: () => state,
  };
}
test("successful refresh clears its previous transport error while preserving unrelated action errors", async (t) => {
  const f = fixture(t);
  let unavailable = true;
  const source: TrustedSource = {
    ...f.options.source,
    async refresh() {
      if (unavailable) throw new Error("offline");
      return f.state();
    },
  };
  const client = f.create({ source });
  const failed = await client.refresh();
  assert.equal(failed.errorCode, "upgrade-refresh-unavailable");
  assert.equal(failed.canEnterModules, true);
  unavailable = false;
  const recovered = await client.refresh();
  assert.equal(recovered.errorCode, null);
  assert.equal(recovered.phase, "optional");
  await client.open();
  assert.equal(client.snapshot().errorCode, "upgrade-native-unsupported");
  await client.refresh();
  assert.equal(client.snapshot().errorCode, "upgrade-native-unsupported");
});

test("actual iOS short versions 1 / 1.0 normalize to 1.0.0; build strings are canonical safe integers", () => {
  assert.deepEqual(version("1.0"), [1, 0, 0]);
  assert.deepEqual(version("1"), [1, 0, 0]);
  assert.equal(buildNumber("1"), 1);
  for (const raw of [
    "1.0.0.1",
    "01.0",
    "1.0-beta",
    "1..0",
    " 1.0",
    "9999999",
    "1.0\n",
  ])
    assert.throws(() => version(raw));
  for (const raw of ["01", "1.0", "-1", "9007199254740992", "1\n"])
    assert.throws(() => buildNumber(raw));
});
test("compiled target is scope-bound and only primary-documented public store formats are accepted", () => {
  const target = compiled.targets[0]!;
  for (const uri of [
    "https://evil.example/x?token=secret",
    "https://user:secret@example.org/x",
    "javascript:run()",
    "https://example.org/%2e%2e/x",
  ])
    assert.throws(() =>
      catalog({ ...compiled, targets: [{ ...target, uri }] }),
    );
  assert.throws(
    () => policy({ ...base, targetId: "android-internal" }, compiled, scope),
    /scope-mismatch/,
  );
  assert.throws(
    () => policy(base, compiled, { ...scope, channel: "production" }),
    /scope-mismatch/,
  );
  assert.doesNotThrow(() =>
    catalog({
      ...compiled,
      targets: [
        {
          ...target,
          distribution: "public",
          uri: "https://itunes.apple.com/app/id123",
        },
      ],
    }),
  );
  assert.throws(
    () =>
      catalog({
        ...compiled,
        targets: [
          {
            ...target,
            distribution: "public",
            uri: "https://play.google.com/store/apps/details?id=com.app",
          },
        ],
      }),
    /unsupported/,
  );
  assert.ok(
    upgradeDeclaration(compiled).protectedModules.includes("host-recovery"),
  );
});
test("mandatory compares both version and build; ordinary AppInfo 1.0/1 remains valid", (t) => {
  const f = fixture(t);
  assert.equal(f.create().snapshot().phase, "optional");
  assert.equal(
    f.create({ host: { ...f.options.host, hostVersion: "0.9" } }).snapshot()
      .phase,
    "mandatory",
  );
  assert.equal(
    f.create({ host: { ...f.options.host, buildId: "0" } }).snapshot().phase,
    "mandatory",
  );
  assert.equal(
    f
      .create({ host: { ...f.options.host, hostVersion: "2.0", buildId: "2" } })
      .snapshot().phase,
    "current",
  );
  assert.throws(
    () => f.create({ expectedHostAppId: "other.app" }),
    /host-scope/,
  );
});
test("optional defer/dismiss is same-revision session-local; higher revision prompts and mandatory cannot dismiss", (t) => {
  const f = fixture(t),
    client = f.create({ deferMs: 20 });
  client.defer();
  assert.equal(client.snapshot().promptVisible, false);
  assert.equal(client.canEnterModules(), true);
  f.time(121);
  assert.equal(client.snapshot().promptVisible, true);
  client.dismiss();
  assert.equal(client.snapshot().promptVisible, false);
  f.set({ revision: 2 });
  assert.equal(client.snapshot().promptVisible, true);
  f.set({
    revision: 3,
    features: policyFeatures(
      policy({ ...base, minimumVersion: "2" }, compiled, scope),
    ),
  });
  assert.throws(() => client.defer(), /forbidden/);
  assert.throws(() => client.dismiss(), /forbidden/);
  assert.equal(client.canEnterModules(), false);
});
test("bad scope, expired/offline and storage errors block admission without enabling it on refresh/open failure", async (t) => {
  const f = fixture(t),
    client = f.create();
  f.set({ status: "storage-error" });
  assert.equal(client.snapshot().errorCode, "upgrade-storage-error");
  assert.equal(client.canEnterModules(), false);
  await client.refresh();
  assert.equal(client.canEnterModules(), false);
  await assert.rejects(client.open(), /forbidden/);
  f.set({ status: "cached", expiresAt: 100 });
  assert.equal(client.canEnterModules(), false);
  f.set({
    status: "fresh",
    expiresAt: 200,
    scope: { ...scope, audienceId: "other-account" },
  });
  assert.equal(client.snapshot().errorCode, "upgrade-source-mismatch");
});
test("same revision changed policy and lower revision are rejected rather than downgrade a mandatory gate", (t) => {
  const f = fixture(t, { ...base, minimumVersion: "2" }),
    client = f.create();
  f.set({ features: policyFeatures(policy(base, compiled, scope)) });
  assert.equal(client.snapshot().errorCode, "upgrade-policy-equivocation");
  assert.equal(client.canEnterModules(), false);
  f.set({ revision: 0 });
  assert.equal(client.snapshot().errorCode, "upgrade-source-mismatch");
});
test("old host never invokes bundle work or automatic retry; recovery remains outside the gate", async (t) => {
  const f = fixture(t, { ...base, minimumVersion: "2" }),
    client = f.create();
  let requests = 0;
  for (let i = 0; i < 4; i++)
    await assert.rejects(
      client.runModuleEntry(async () => {
        requests++;
      }),
      /entry-blocked/,
    );
  assert.equal(requests, 0);
  assert.equal(client.snapshot().phase, "mandatory");
});
test("mandatory arrives during download: owned signal aborts, physical late success cannot become eligible mount", async (t) => {
  const f = fixture(t),
    client = f.create(),
    physical = deferred<string>();
  let active: AbortSignal | undefined;
  const logical = client.runModuleEntry(async (signal) => {
    active = signal;
    return physical.promise;
  });
  await sleep();
  f.set({
    revision: 2,
    features: policyFeatures(
      policy({ ...base, minimumVersion: "2" }, compiled, scope),
    ),
  });
  await assert.rejects(logical, /entry-cancelled/);
  assert.equal(active?.aborted, true);
  physical.resolve("late module");
  await sleep();
  assert.equal(client.canEnterModules(), false);
});
test("expiry or new optional revision between admission and dispatch invokes no physical bundle work", async (t) => {
  const f = fixture(t),
    client = f.create();
  let work = 0;
  f.set({ expiresAt: 110 });
  const expired = client.runModuleEntry(async () => {
    work++;
  });
  f.time(111);
  await assert.rejects(expired, /entry-(blocked|cancelled)/);
  assert.equal(work, 0);
  f.time(100);
  f.set({ revision: 2, expiresAt: 120 });
  const stale = client.runModuleEntry(async () => {
    work++;
  });
  f.set({ revision: 3 });
  await assert.rejects(stale, /entry-(blocked|cancelled)/);
  assert.equal(work, 0);
});
test("entry physical work quota survives logical timeout and disposal", async (t) => {
  const f = fixture(t),
    client = f.create({ entryTimeoutMs: 2 }),
    pending = Array.from({ length: 8 }, () => deferred<number>());
  const tasks = pending.map((item) =>
    client.runModuleEntry(async () => item.promise),
  );
  await Promise.all(
    tasks.map((task) => assert.rejects(task, /entry-cancelled/)),
  );
  await assert.rejects(
    client.runModuleEntry(async () => 9),
    /entry-busy/,
  );
  client.dispose();
  pending.forEach((item) => item.resolve(1));
  await sleep();
  assert.equal(client.snapshot().phase, "disposed");
});
test("no native capability is truthful unsupported, opened response never proves host upgraded", async (t) => {
  const f = fixture(t, { ...base, minimumVersion: "2" }),
    unavailable = f.create();
  await unavailable.open();
  assert.equal(unavailable.snapshot().action, "unsupported");
  assert.equal(unavailable.canEnterModules(), false);
  const accepted = f.create({ openAppStore: async () => ({ opened: true }) });
  await accepted.open();
  assert.equal(accepted.snapshot().action, "opened");
  assert.equal(accepted.snapshot().phase, "mandatory");
});
test("cancelled opening retains physical quota and late success cannot rewrite cancelled state", async (t) => {
  const f = fixture(t),
    physical = deferred<{ opened: boolean }>(),
    client = f.create({ openAppStore: async () => physical.promise });
  const opening = client.open();
  await sleep();
  client.cancelOpening();
  await opening;
  assert.equal(client.snapshot().action, "cancelled");
  await assert.rejects(client.open(), /busy/);
  assert.equal(client.snapshot().errorCode, "upgrade-opening-busy");
  physical.resolve({ opened: true });
  await sleep();
  assert.equal(client.snapshot().action, "cancelled");
});
test("clock expiry independently notifies and aborts opening; raw provider error and false-open are redacted", async (t) => {
  const f = fixture(t),
    physical = deferred<{ opened: boolean }>();
  f.set({ expiresAt: 120 });
  const client = f.create({ openAppStore: async () => physical.promise });
  let changed = 0;
  client.subscribe(() => changed++);
  const opening = client.open();
  await sleep();
  f.time(121);
  await sleep(25);
  await opening;
  assert.ok(changed > 0);
  assert.equal(client.canEnterModules(), false);
  physical.resolve({ opened: true });
  await sleep();
  assert.notEqual(client.snapshot().action, "opened");
  const other = fixture(t),
    broken = other.create({
      openAppStore: async () => {
        throw Error("Bearer REAL_SECRET");
      },
    });
  await broken.open();
  assert.equal(broken.snapshot().errorCode, "upgrade-opening-failed");
  assert.ok(!JSON.stringify(broken.snapshot()).includes("REAL_SECRET"));
  const falseOpen = other.create({
    openAppStore: async () => ({ opened: false }),
  });
  await falseOpen.open();
  assert.equal(falseOpen.snapshot().action, "failed");
  const wrongError = other.create({
    openAppStore: async () => {
      throw new UpgradeError("REAL_SECRET");
    },
  });
  await wrongError.open();
  assert.equal(wrongError.snapshot().errorCode, "upgrade-opening-failed");
  assert.ok(!JSON.stringify(wrongError.snapshot()).includes("REAL_SECRET"));
});
test("native adapter enforces exact compiled target and OS acknowledgement identity", async () => {
  assert.equal(createNativeAppStoreOpener(undefined, compiled), undefined);
  const target = compiled.targets[0]!,
    signal = new AbortController().signal;
  const opener = createNativeAppStoreOpener(
    {
      async openAppStore(request) {
        return {
          schemaVersion: 1,
          opened: true,
          platform: request.platform,
          channel: "wrong",
          targetId: request.targetId,
        };
      },
    },
    compiled,
  )!;
  await assert.rejects(
    opener({ protocolVersion: 1, target, signal }),
    /opening-failed/,
  );
  await assert.rejects(
    opener({
      protocolVersion: 1,
      target: { ...target, uri: "https://evil.invalid/x" },
      signal,
    }),
    /scope-mismatch/,
  );
  const unsupported = createNativeAppStoreOpener(
    {
      async openAppStore() {
        throw { code: "E_UNSUPPORTED", secret: "hidden" };
      },
    },
    compiled,
  )!;
  await assert.rejects(
    unsupported({ protocolVersion: 1, target, signal }),
    /native-unsupported/,
  );
});
test("transport binds full scope and keeps fresh credential solely in headers; late credential cancellation never sends", async () => {
  let requests = 0;
  const signal = new AbortController();
  const transport = createUpgradeTransport({
    endpoint: "https://upgrades.example.invalid",
    async credentialProvider() {
      return "s".repeat(48);
    },
    async request(input) {
      requests++;
      assert.ok(!input.uri.includes("s".repeat(48)));
      assert.match(input.uri, /runtimeId=ios%3Asha256%3A/);
      assert.equal(input.headers.Authorization, "Bearer " + "s".repeat(48));
      return { status: 200, body: "signed" };
    },
  });
  assert.equal(await transport({ scope, signal: signal.signal }), "signed");
  const deferredCredential = deferred<string>(),
    late = createUpgradeTransport({
      endpoint: "https://upgrades.example.invalid",
      credentialProvider: async () => deferredCredential.promise,
      request: async () => {
        requests++;
        return { status: 200, body: {} };
      },
    });
  const result = late({ scope, signal: signal.signal });
  signal.abort();
  deferredCredential.resolve("s".repeat(48));
  await assert.rejects(result, /cancelled/);
  assert.equal(requests, 1);
  for (const endpoint of [
    "http://public.invalid",
    "https://user:secret@example.org",
    "https://example.org/x?token=secret",
  ])
    assert.throws(() =>
      createUpgradeTransport({
        endpoint,
        credentialProvider: async () => "",
        request: async () => ({ status: 200, body: {} }),
      }),
    );
});
