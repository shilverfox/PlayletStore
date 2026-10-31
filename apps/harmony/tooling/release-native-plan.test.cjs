"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  { stripTypeScriptTypes } = require("node:module");
const native = path.join(__dirname, "../harmony/entry/src/main/ets/foundation");
function load(name, names, bindings = {}) {
  const source = fs
    .readFileSync(path.join(native, name + ".ets"), "utf8")
    .replace(/^import[^;]+;\s*/gm, "")
    .replace(/\bexport\s+/g, "");
  return Function(
    ...Object.keys(bindings),
    stripTypeScriptTypes(source, { mode: "transform" }) +
      "\nreturn {" +
      names.join(",") +
      "};",
  )(...Object.values(bindings));
}
const P = load("HarmonyReleasePlan", [
  "releaseCanonical",
  "validateReleaseTicket",
]);
const { NativeExecutionPlan: Plan } = load(
  "FoundationReleaseRuntime",
  ["NativeExecutionPlan"],
  {
    ...P,
    HarmonyNativeReleaseHealth: { revoke() {} },
    UITurboModule: class {},
    util: { generateRandomUUID: () => crypto.randomUUID() },
  },
);
const clone = (v) => JSON.parse(JSON.stringify(v));
function fixture() {
  const input = {
      scopeKey: "a".repeat(64),
      ticket: {
        id: "launch",
        releaseId: "r-" + "b".repeat(64),
        generation: 1,
        revision: 2,
        realmId: "epoch",
        moduleIds: ["a", "b"],
      },
    },
    combo = { releaseId: input.ticket.releaseId, artifacts: [] },
    owner = {},
    lease = {
      scopeKey: input.scopeKey,
      policyEpoch: 1,
      sampledAtMillis: 1000,
      validUntilMillis: 10000,
      clockDomain: "ohos-startup-boottime-ms-v1",
      mode: "formal",
    };
  return {
    input,
    combo,
    owner,
    lease,
    plan: new Plan(
      owner,
      input,
      combo,
      ["a", "b"],
      lease,
      "boot",
      "d".repeat(64),
    ),
  };
}
function check(f, now = 1001, epoch = 1) {
  f.plan.assert(f.owner, f.input, f.combo, epoch, now);
}
function armed(f) {
  check(f);
  f.plan.begin();
  f.plan.beginModule("a");
  f.plan.completeModule("a");
  f.plan.beginModule("b");
  f.plan.completeModule("b");
  f.plan.arm();
}
test("TU-private actual plan is not exported or registered; qualified implementation gates are enabled and observation fixture stays disabled", () => {
  const code = fs.readFileSync(
    path.join(native, "FoundationReleaseRuntime.ets"),
    "utf8",
  );
  assert.match(code, /\nclass NativeExecutionPlan/);
  assert.doesNotMatch(code, /export class NativeExecutionPlan/);
  assert.match(
    fs.readFileSync(path.join(native, "HarmonyReleasePlan.ets"), "utf8"),
    /HARMONY_RELEASE_EXECUTION_READY: boolean = true/,
  );
  const cpp = fs.readFileSync(
    path.join(native, "../../cpp/FoundationReleaseRender.cpp"),
    "utf8",
  );
  assert.match(cpp, /kFormalRenderAuthorityReady\s*=\s*true/);
  assert.match(cpp, /kNativeObservationFixture\s*=\s*false/);
});
test("actual plan exact A+B order arms only after physical completion, never grants health", () => {
  const f = fixture();
  armed(f);
  f.plan.resource();
  assert.equal(typeof f.plan.markHealthy, "undefined");
  assert.throws(() => f.plan.begin(), /CONSUMED/);
});
for (const [name, mutate, error] of [
  [
    "record object replaced with same-looking owner",
    (f) => (f.owner = {}),
    /OWNER_OR_CONTENT/,
  ],
  [
    "ticket generation changed",
    (f) => f.input.ticket.generation++,
    /OWNER_OR_CONTENT/,
  ],
  [
    "signed content changed",
    (f) => f.combo.artifacts.push({ forged: true }),
    /OWNER_OR_CONTENT/,
  ],
  ["clock rollback", (f) => (f.now = 999), /EXPIRED_OR_CLOCK/],
  ["deadline equality", (f) => (f.now = 10000), /EXPIRED_OR_CLOCK/],
  [
    "new policy revision requires fresh plan",
    (f) => (f.epoch = 2),
    /POLICY_CHANGED/,
  ],
])
  test("actual plan permanently refuses " + name, () => {
    const f = fixture();
    mutate(f);
    assert.throws(() => check(f, f.now ?? 1001, f.epoch ?? 1), error);
    assert.throws(() => f.plan.lease(f.lease), /REVOKED/);
  });
test("capture is defensive; caller mutations do not change accepted immutable identity/order", () => {
  const f = fixture(),
    oldInput = clone(f.input),
    oldCombo = clone(f.combo);
  f.input.ticket.moduleIds.reverse();
  f.combo.releaseId = "changed";
  f.plan.assert(f.owner, oldInput, oldCombo, 1, 1001);
  f.plan.begin();
  assert.throws(() => f.plan.beginModule("b"), /ORDER/);
});
for (const [name, action] of [
  [
    "partial modules cannot arm",
    (p) => {
      p.begin();
      p.beginModule("a");
      p.completeModule("a");
      p.arm();
    },
  ],
  [
    "uncompleted A cannot evaluate B",
    (p) => {
      p.begin();
      p.beginModule("a");
      p.beginModule("b");
    },
  ],
  [
    "duplicate A is not another evaluation",
    (p) => {
      p.begin();
      p.beginModule("a");
      p.completeModule("a");
      p.beginModule("a");
    },
  ],
  ["before armed cannot return resources", (p) => p.resource()],
])
  test("actual state machine: " + name, () => {
    const f = fixture();
    assert.throws(() => action(f.plan), /PLAN_/);
    assert.throws(() => check(f), /REVOKED/);
  });
test("same-policy lease refresh cannot extend initial evaluation deadline", () => {
  const f = fixture();
  const l = f.plan.lease({
    ...f.lease,
    sampledAtMillis: 9999,
    validUntilMillis: 20000,
  });
  assert.equal(l.validUntilMillis, 10000);
  assert.throws(() => check(f, 10000), /EXPIRED/);
});
test("armed resources obtain fresh same-policy lease without reopening any evaluation", () => {
  const f = fixture();
  armed(f);
  const l = f.plan.lease({
    ...f.lease,
    sampledAtMillis: 20000,
    validUntilMillis: 25000,
  });
  assert.equal(l.validUntilMillis, 25000);
  check(f, 20001);
  f.plan.resource();
  assert.throws(() => f.plan.beginModule("a"), /ORDER/);
});
test("revocation while physical work is late cannot be undone by its completion", () => {
  const f = fixture();
  f.plan.begin();
  f.plan.beginModule("a");
  f.plan.revoke();
  assert.throws(() => f.plan.completeModule("a"), /ORDER/);
  assert.throws(() => check(f), /REVOKED/);
});
for (const patch of [
  { policyEpoch: 0 },
  { clockDomain: "wall-ms" },
  { sampledAtMillis: NaN },
  { validUntilMillis: 1000 },
  { validUntilMillis: 40001 },
  { mode: "fixture" },
  { scopeKey: "c".repeat(64) },
])
  test("invalid initial native lease rejected " + JSON.stringify(patch), () => {
    const f = fixture();
    assert.throws(
      () =>
        new Plan(
          f.owner,
          f.input,
          f.combo,
          ["a", "b"],
          { ...f.lease, ...patch },
          "boot",
          "d".repeat(64),
        ),
      /LEASE/,
    );
  });
/** ACTUAL Runtime and Realm methods; only OS/RNOH/crypto/storage edges are host
 * ports. Upstream B2a signature tests remain separate. No HTTP/SDK/device, no
 * generated draw event, no pixel/health evidence and no production gate change. */
async function runtimeFixture(hooks = {}) {
  let now = 1000,
    revision = 1,
    status = "valid",
    disabled = [],
    bootId = "boot";
  const trace = [],
    calls = { begin: 0, remote: [], arm: 0, reserve: 0, health: 0 };
  const instance = { getId: () => 7 };
  const boot = {
    getState: async () => ({
      bootId,
      recoveryRequired: false,
      blockedReleaseIds: [],
    }),
    beginReleaseScoped: async () => {
      calls.begin++;
      await hooks.boot?.(api);
    },
  };
  const Realm = load("HarmonyReleaseRealm", ["HarmonyReleaseRealm"], {
    HostLifecycle: { capture: () => ({ generation: 1 }), assert: () => {} },
    util: { generateRandomUUID: () => crypto.randomUUID() },
    ResourceJSBundleProvider: class {},
  }).HarmonyReleaseRealm;
  const lease = () => ({
    policyEpoch: revision,
    sampledAtMillis: now,
    validUntilMillis: now + 9000,
    clockDomain: "ohos-startup-boottime-ms-v1",
  });
  const policy = {
    snapshot: () => ({ status, revision, disabledModules: disabled }),
    nativeRenderLease: async () => {
      await hooks.policy?.(api);
      if (status !== "valid" || disabled.length)
        throw Error("E_POLICY_AUTHORITY");
      return lease();
    },
  };
  const files = {
    acquireModuleLock: async (n) => n,
    releaseModuleLock: async (n) => {
      trace.push("unlock:" + n);
      await hooks.unlock?.(api, n);
    },
    target: (n) => {
      hooks.target?.(api, n);
      return "/owned/" + n;
    },
    inspectFile: async () => ({ size: 4, sha256: "d".repeat(64) }),
    fileUrl: async (n) => "file:///owned/" + n,
  };
  instance.getTurboModule = (n) =>
    ({
      FoundationBoot: boot,
      FoundationFiles: files,
      FoundationSecurity: {
        sha256: async (text) =>
          crypto.createHash("sha256").update(text).digest("hex"),
        write: async () => {
          await hooks.write?.(api);
        },
      },
      FoundationNetwork: { cancelScope: async () => {} },
      FoundationImage: { cancelScope: async () => {} },
    })[n];
  instance.runJSBundle = async (provider) => {
    if (!provider.file) return;
    calls.remote.push(provider.file);
    await hooks.remote?.(api, provider.file);
  };
  instance.registerFont = () => {};
  const cfg = {
      enabled: true,
      scope: { appId: "app", environment: "production", channel: "stable" },
      host: {
        runtimeId: "harmony:sha256:" + "a".repeat(64),
        basePackageFingerprint: "b".repeat(64),
      },
      releasePublicKeys: { k: "public-port" },
      artifactPublicKeys: { k: "public-port" },
    },
    layout = {
      schemaVersion: 1,
      base: "release/base.bundle.js",
      modules: ["a", "b"].map((id) => ({
        moduleId: id,
        entry: "entry.js",
        imagePath: "image.png",
        fontPath: "font.ttf",
        dependsOn: id === "b" ? ["a"] : [],
      })),
    };
  const Runtime = load(
    "FoundationReleaseRuntime",
    ["FoundationReleaseRuntime"],
    {
      ...P,
      HarmonyNativeReleaseHealth: {
        register() {},
        revoke() {},
        resource: () => "native-resource-host-port",
        imageUri: () => "file:///owned/image.png",
      },
      HARMONY_RELEASE_EXECUTION_READY: true,
      HarmonyReleaseRealm: Realm,
      UITurboModule: class {
        constructor(ctx) {
          this.ctx = ctx;
        }
      },
      util: {
        generateRandomUUID: () => crypto.randomUUID(),
        TextDecoder: class {
          decodeWithStream(b) {
            return new TextDecoder().decode(b);
          }
        },
      },
      systemDateTime: { TimeType: { STARTUP: 1 }, getUptime: () => now },
      FileJSBundleProvider: class {
        constructor(file) {
          this.file = file;
        }
      },
      image: {
        createImageSource: () => ({
          getImageInfo: async () => ({ size: { width: 1, height: 1 } }),
          release: async () => {},
        }),
      },
    },
  ).FoundationReleaseRuntime;
  const runtime = new Runtime({
    rnInstance: instance,
    uiAbilityContext: {
      resourceManager: {
        getRawFileContentSync: (n) =>
          new TextEncoder().encode(
            JSON.stringify(n === "harmony-release-config.json" ? cfg : layout),
          ),
      },
    },
  });
  const owner = new Realm(
    { uiAbilityContext: {}, destroyAndUnregisterRNInstance: async () => {} },
    () => {},
  );
  await owner.start(async () => instance);
  const claim = await runtime.claimRealm();
  const input = {
    scopeKey: "a".repeat(64),
    ticket: {
      id: "launch",
      releaseId: "r-" + "b".repeat(64),
      generation: 1,
      revision: 2,
      realmId: claim.realmId,
      moduleIds: ["a", "b"],
    },
  };
  const combo = {
    releaseId: input.ticket.releaseId,
    artifacts: ["a", "b"].map((id) => ({
      manifest: {
        moduleId: id,
        artifactId: "sha256:" + "c".repeat(64),
        entry: "entry.js",
        moduleVersion: "1.0.0",
        files: [
          { path: "image.png", size: 4, sha256: "d".repeat(64) },
          { path: "font.ttf", size: 4, sha256: "d".repeat(64) },
        ],
      },
    })),
  };
  runtime.authority = async () => {
    await hooks.authority?.(api);
    return clone(combo);
  };
  runtime.inventory = async () => {};
  runtime.nativePolicy = async () => policy;
  Realm.reserveNativeRender = async (_i, read) => {
    calls.reserve++;
    await read();
    await hooks.reserve?.(api);
  };
  Realm.armNativeRender = async () => {
    calls.arm++;
    await hooks.arm?.(api);
  };
  const api = {
    runtime,
    owner,
    Realm,
    instance,
    input,
    combo,
    calls,
    trace,
    policy,
    setTime: (v) => {
      now = v;
    },
    setRevision: (v) => {
      revision = v;
    },
    rotateBoot: () => {
      bootId = "boot-rotated";
    },
    disable: () => {
      disabled = ["a"];
    },
    expire: () => {
      status = "expired";
    },
    run: () => runtime.bindAndExecute(input),
    resource: () =>
      runtime.resolveResource({
        ticketId: input.ticket.id,
        releaseId: input.ticket.releaseId,
        generation: 1,
        moduleId: "a",
        artifactId: "sha256:" + "c".repeat(64),
        path: "image.png",
        kind: "image",
      }),
    close: async () => {
      runtime.__onDestroy__();
      await owner.close();
    },
  };
  return api;
}
test("actual Runtime ordered A+B execution returns unhealthy only; resources do not force restart after handshake window", async () => {
  const f = await runtimeFixture();
  try {
    const r = await f.run();
    assert.equal(r.phase, "executed-unhealthy");
    assert.deepEqual(
      f.calls.remote.map((p) => p.split("/")[4]),
      ["a", "b"],
    );
    assert.equal(f.calls.begin, 1);
    assert.equal(f.calls.arm, 1);
    f.setTime(20000);
    assert.equal((await f.resource()).moduleId, "a");
    assert.equal(f.calls.health, 0);
    await assert.rejects(f.run(), /CONSUMED/);
  } finally {
    await f.close();
  }
});
for (const [name, hooks, expectedRemote, expectedBegin] of [
  ["reserve expiry", { reserve: (f) => f.setTime(10000) }, 0, 0],
  ["Boot rotates during policy lease", { policy: (f) => f.rotateBoot() }, 0, 0],
  ["Boot rotates during first eval", { remote: (f) => f.rotateBoot() }, 1, 1],
  ["durable fact await expiry", { write: (f) => f.setTime(10000) }, 0, 0],
  [
    "Boot physical success then expiry",
    { boot: (f) => f.setTime(10000) },
    0,
    1,
  ],
  [
    "last provider path query expiry",
    { target: (f) => f.setTime(10000) },
    0,
    1,
  ],
  [
    "late first physical bundle expiry",
    { remote: (f) => f.setTime(10000) },
    1,
    1,
  ],
  [
    "policy changes while first bundle awaits",
    { remote: (f) => f.setRevision(2) },
    1,
    1,
  ],
  [
    "disabled during first physical bundle",
    { remote: (f) => f.disable() },
    1,
    1,
  ],
  [
    "concrete Realm revoked while bundle awaits",
    { remote: (f) => f.Realm.revoke(f.instance) },
    1,
    1,
  ],
])
  test(
    "actual Runtime refuses " + name + " before later side effects",
    async () => {
      const f = await runtimeFixture(hooks);
      try {
        await assert.rejects(f.run());
        assert.equal(f.calls.remote.length, expectedRemote);
        assert.equal(f.calls.begin, expectedBegin);
        assert.equal(f.calls.arm, 0);
        assert.equal(f.calls.health, 0);
        if (expectedBegin) assert.equal(f.runtime.nativeBegan, true);
      } finally {
        await f.close();
      }
    },
  );
test("actual resource after unlock policy expiry cannot publish stale URI", async () => {
  let resource = false;
  const f = await runtimeFixture({
    unlock: (api) => {
      if (resource) api.expire();
    },
  });
  try {
    await f.run();
    resource = true;
    await assert.rejects(f.resource(), /PLAN_POLICY/);
  } finally {
    await f.close();
  }
});
test("actual arm await expiry does not return an executed receipt or enable resources", async () => {
  const f = await runtimeFixture({ arm: (api) => api.setTime(10000) });
  try {
    await assert.rejects(f.run(), /PLAN_EXPIRED/);
    assert.equal(f.calls.arm, 1);
    assert.equal(f.calls.health, 0);
    await assert.rejects(f.resource());
  } finally {
    await f.close();
  }
});

test("B2c actual Plan owns immutable fresh descriptor and complete content digest, not JS ticket alone", () => {
  const f = fixture(),
    l = f.plan.lease(f.lease),
    second = fixture();
  assert.equal(l.planBinding.contentDigest, "d".repeat(64));
  assert.equal(l.planBinding.scopeKey, f.input.scopeKey);
  assert.equal(l.planBinding.selectionGeneration, f.input.ticket.generation);
  assert.equal(l.planBinding.bootId, "boot");
  assert.equal(l.planBinding.moduleA, "a");
  assert.equal(l.planBinding.moduleB, "b");
  assert(
    l.planBinding.planEpoch <
      second.plan.lease(second.lease).planBinding.planEpoch,
  );
  l.planBinding.contentDigest = "e".repeat(64);
  assert.equal(f.plan.lease(f.lease).planBinding.contentDigest, "d".repeat(64));
});

test("B2c observed native render failure terminally revokes Plan before resource echo/publication", async () => {
  const f = await runtimeFixture();
  try {
    await f.run();
    f.Realm.nativeRenderPhase = () => "render-revoked";
    await assert.rejects(f.resource(), /PLAN_RENDER_REVOKED/);
    f.Realm.nativeRenderPhase = () => "render-drawn";
    await assert.rejects(f.resource(), /PLAN_REVOKED/);
  } finally {
    await f.close();
  }
});
