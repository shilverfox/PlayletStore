const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  fsp = require("node:fs/promises"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  { pathToFileURL } = require("node:url"),
  { stripTypeScriptTypes } = require("node:module");
const app = path.resolve(__dirname, ".."),
  nativePath = path.join(app, "harmony/entry/src/main/ets/foundation");
/** Host executes the ACTUAL authored ArkTS methods with explicit OS/RNOH/HUKS
 * doubles. This proves code contracts, never a Harmony device/realm effect. */
function loadEts(name, exports, bindings = {}) {
  let code = fs
    .readFileSync(
      path.join(
        name === "BootPolicy"
          ? path.resolve(
              app,
              "../../packages/foundation-native-boot/harmony/src/main/ets",
            )
          : nativePath,
        name + ".ets",
      ),
      "utf8",
    )
    .replace(/^import[^;]+;\s*/gm, "")
    .replace(/\bexport\s+/g, "");
  code = stripTypeScriptTypes(code, { mode: "transform" });
  return Function(
    ...Object.keys(bindings),
    code + "\nreturn {" + exports.join(",") + "};",
  )(...Object.values(bindings));
}
const plan = loadEts("HarmonyReleasePlan", [
  "releaseCanonical",
  "validateReleaseTicket",
  "validateReleaseLayout",
  "selectReleaseCombo",
]);
const { verifySignedReleaseContent } = loadEts(
  "HarmonyReleaseSignedContent",
  ["verifySignedReleaseContent"],
  {
    ...plan,
    releasePath: loadEts("HarmonyReleasePlan", ["releasePath"]).releasePath,
  },
);

function planFixture() {
  const hash = "a".repeat(64),
    fingerprint = "b".repeat(64),
    ids = ["a", "b"];
  const config = {
    enabled: true,
    scope: { appId: "app", environment: "production", channel: "stable" },
    host: {
      runtimeId: "harmony:sha256:" + hash,
      basePackageFingerprint: fingerprint,
    },
  };
  const layout = {
    schemaVersion: 1,
    base: "release/base.bundle.js",
    modules: ids.map((id, i) => ({
      moduleId: id,
      entry: "entry.js",
      dependsOn: i ? ["a"] : [],
      imagePath: "resource.png",
      fontPath: "font.ttf",
    })),
  };
  const ticket = {
    id: "launch",
    releaseId: "r-" + hash,
    generation: 1,
    revision: 2,
    realmId: "native-epoch",
    moduleIds: ids,
  };
  const combo = {
    ...config.scope,
    platform: "harmony",
    runtimeId: config.host.runtimeId,
    releaseId: ticket.releaseId,
    generation: 1,
    artifacts: ids.map((id) => ({
      manifest: {
        ...config.host,
        moduleId: id,
        moduleVersion: "1.0.0",
        artifactId: "sha256:" + hash,
        entry: "entry.js",
        bundleFormat: "metro-js",
        files: ["entry.js", "resource.png", "font.ttf"].map((p) => ({
          path: p,
          size: 4,
          sha256: hash,
        })),
      },
      signature: {},
    })),
  };
  return {
    config,
    layout,
    ticket,
    input: { ticket, scopeKey: hash },
    combo,
    envelope: {
      state: {
        revision: 2,
        launching: ticket,
        current: null,
        previous: null,
        records: { [ticket.releaseId]: combo },
      },
      seal: "x",
    },
  };
}
test("actual ArkTS canonical JSON agrees with shared canonical contract including unicode/null/arrays", async () => {
  const { canonicalJson } =
    await import("../../../packages/module-contracts/artifact-manifest.mjs");
  for (const v of [
    null,
    { z: 1, a: [false, "中文", null, { b: 2, a: 1 }] },
    { scope: { environment: "production", appId: "a", channel: "s" } },
    planFixture().envelope,
  ])
    assert.equal(plan.releaseCanonical(v), canonicalJson(v));
});
test("actual formal projection accepts exact launching/current ownership but never arbitrary candidate/previous", () => {
  const f = planFixture();
  assert.equal(
    plan.selectReleaseCombo(f.envelope, f.input, f.config, f.layout),
    f.combo,
  );
  f.envelope.state.launching = null;
  assert.throws(() =>
    plan.selectReleaseCombo(f.envelope, f.input, f.config, f.layout, true),
  );
  f.envelope.state.current = f.ticket.releaseId;
  assert.equal(
    plan.selectReleaseCombo(f.envelope, f.input, f.config, f.layout, true),
    f.combo,
  );
  assert.throws(() =>
    plan.selectReleaseCombo(f.envelope, f.input, f.config, f.layout),
  );
});
for (const [name, mutate] of Object.entries({
  "stale revision": (f) => f.envelope.state.revision++,
  "wrong ticket": (f) => (f.input.ticket = { ...f.ticket, id: "other" }),
  "wrong scope": (f) => (f.combo.channel = "other"),
  "wrong runtime": (f) =>
    (f.combo.runtimeId = "harmony:sha256:" + "c".repeat(64)),
  "wrong generation": (f) => f.combo.generation++,
  "missing module": (f) => f.combo.artifacts.pop(),
  "duplicate module": (f) => (f.combo.artifacts[1] = f.combo.artifacts[0]),
  "wrong base": (f) =>
    (f.combo.artifacts[0].manifest.basePackageFingerprint = "c".repeat(64)),
  "arbitrary script entry": (f) =>
    (f.combo.artifacts[0].manifest.entry = "other.js"),
  "second base": (f) =>
    f.combo.artifacts[0].manifest.files.push({
      path: "base.js",
      size: 4,
      sha256: "a".repeat(64),
    }),
  traversal: (f) =>
    (f.combo.artifacts[0].manifest.files[0].path = "../entry.js"),
  "file parent conflict": (f) =>
    f.combo.artifacts[0].manifest.files.push({
      path: "font.ttf/child",
      size: 1,
      sha256: "a".repeat(64),
    }),
  "duplicate path": (f) =>
    f.combo.artifacts[0].manifest.files.push(
      f.combo.artifacts[0].manifest.files[0],
    ),
  "oversized bytes": (f) =>
    (f.combo.artifacts[0].manifest.files[0].size = 536870913),
  "invalid hash": (f) =>
    (f.combo.artifacts[0].manifest.files[0].sha256 = "bad"),
  "missing font": (f) => f.combo.artifacts[0].manifest.files.pop(),
  "cyclic dependency": (f) => (f.layout.modules[0].dependsOn = ["b"]),
  "repeated claim identity": (f) => (f.ticket.realmId = "bad/id"),
  "unknown ticket field": (f) => (f.ticket.extra = true),
}))
  test("actual ArkTS rejects " + name, () => {
    const f = planFixture();
    mutate(f);
    assert.throws(() =>
      plan.selectReleaseCombo(f.envelope, f.input, f.config, f.layout),
    );
  });
const utilHost = {
  generateRandomUUID: () => crypto.randomUUID(),
  TextEncoder: class {
    encodeInto(s) {
      return new TextEncoder().encode(s);
    }
  },
  TextDecoder: class {
    decodeWithStream(s) {
      return new TextDecoder("utf8", { fatal: true }).decode(s);
    }
  },
};
function realmClass() {
  return loadEts("HarmonyReleaseRealm", ["HarmonyReleaseRealm"], {
    // Earlier H18 isolated realm unit contracts use an explicit always-active OS
    // port. H19 actual HostLifecycle tests live in release-control.test.cjs.
    HostLifecycle: { capture: (context) => ({ context }), assert: () => {} },
    util: utilHost,
    ResourceJSBundleProvider: class {
      constructor(manager, url) {
        this.url = url;
      }
    },
  }).HarmonyReleaseRealm;
}
function fakeInstance(
  trace,
  boot = { bootId: "boot-1", recoveryRequired: false, blockedReleaseIds: [] },
) {
  return {
    getId: () => 7,
    getTurboModule: () => ({ getState: async () => boot }),
    runJSBundle: async (provider) => trace.push("bootstrap:" + provider.url),
    getSurfaceHandleByAppKey: () => ({
      isDestroyed: () => false,
      isRunning: () => true,
      stop: async () => trace.push("surface-stop"),
      destroy: () => trace.push("surface-destroy"),
    }),
  };
}
test("actual native realm class binds object not recycled ID; single claim and started fence", async () => {
  const Realm = realmClass(),
    trace = [],
    old = fakeInstance(trace),
    other = fakeInstance(trace);
  const owner = new Realm(
    {
      uiAbilityContext: { resourceManager: {} },
      destroyAndUnregisterRNInstance: async () => {},
    },
    () => {},
  );
  await owner.start(async () => old);
  assert.throws(() => Realm.record(other), /STALE/);
  const claim = await Realm.claim(old);
  await assert.rejects(Realm.claim(old), /CONSUMED/);
  Realm.assert(old, claim.realmId);
  Realm.begin(old, claim.realmId);
  assert.throws(() => Realm.begin(old, claim.realmId), /CONSUMED/);
  await owner.close();
  assert.throws(() => Realm.record(old));
});
test("actual owner revokes before drain then awaits surface stop/destroy and native replacement; numeric ID reuse stays safe", async () => {
  const Realm = realmClass(),
    trace = [],
    old = fakeInstance(trace),
    next = fakeInstance(trace),
    mounted = [];
  let unblock;
  const blocked = new Promise((r) => (unblock = r));
  const owner = new Realm(
    {
      uiAbilityContext: { resourceManager: {} },
      reloadRNInstance: async (got) => {
        assert.equal(got, old);
        trace.push("native-reload-worker-ACK");
        return next;
      },
      destroyAndUnregisterRNInstance: async () => {},
    },
    (i) => mounted.push(i),
  );
  await owner.start(async () => old);
  const claim = await Realm.claim(old);
  Realm.drainOnRetire(old, async () => {
    trace.push("drain-start");
    await blocked;
    trace.push("drain-end");
  });
  Realm.retire(old);
  assert.throws(() => Realm.assert(old, claim.realmId), /STALE/);
  await Promise.resolve();
  assert(!trace.includes("surface-stop"));
  unblock();
  await owner.queue;
  assert.deepEqual(trace.slice(1), [
    "drain-start",
    "drain-end",
    "surface-stop",
    "surface-destroy",
    "native-reload-worker-ACK",
    "bootstrap:release/base.bundle.js",
  ]);
  assert.equal(mounted.at(-1), next);
  const newClaim = await Realm.claim(next);
  assert.notEqual(newClaim.realmId, claim.realmId);
  assert.throws(() => Realm.assert(next, claim.realmId));
  await owner.close();
});
test("native boot rotation between claim awaits refuses claim, with no remote", async () => {
  const Realm = realmClass(),
    trace = [],
    boot = { bootId: "boot-1", recoveryRequired: false, blockedReleaseIds: [] },
    instance = fakeInstance(trace, boot);
  const owner = new Realm(
    {
      uiAbilityContext: { resourceManager: {} },
      destroyAndUnregisterRNInstance: async () => {},
    },
    () => {},
  );
  await owner.start(async () => instance);
  boot.bootId = "boot-2";
  await assert.rejects(Realm.claim(instance), /BOOT/);
  assert.equal(trace.length, 1);
  await owner.close();
});
// Reuse H17's actual signed HTTP + temp FS + Python fcntl fixture, without
// duplicating tests or modifying that frozen fixture author file.
function signedFixture() {
  const original = path.join(__dirname, "release-preparation.test.cjs");
  let prefix = fs.readFileSync(original, "utf8").split("\ntest(")[0];
  prefix = prefix.replace(
    /import\("([^"]+)"\)/g,
    (_, rel) =>
      "import(" +
      JSON.stringify(pathToFileURL(path.resolve(__dirname, rel)).href) +
      ")",
  );
  prefix = prefix.replaceAll("resource.txt", "resource.png");
  prefix = prefix.replace(
    "    const { sdkVersion, osApi, ...metadata } = host;",
    `    await fs.writeFile(path.join(dir,'font.ttf'),Buffer.from([0,1,0,0,1]));\n    const { sdkVersion, osApi, ...metadata } = host;`,
  );
  return Function(
    "require",
    "__dirname",
    prefix + "\nreturn fixture;",
  )(require, __dirname);
}
const fixture = signedFixture();
const execution = () =>
  import("../harmony/entry/src/main/js/HarmonyReleaseExecution.ts");
function nativeDouble() {
  let journal = null,
    failureJournal = null;
  const calls = { claim: 0, execute: 0, retire: 0 },
    native = {
      status: async () => ({ phase: "valid" }), // explicit existing execution-contract port
      prepareHealth: async () => {
        throw Error("native-health-proof-not-ported");
      },
      // Explicit bottom failure-journal port for JS lifecycle tests. Actual
      // durable native bodies are exercised by actualNativeFixture below.
      readFailure: async () => (failureJournal ? { ...failureJournal } : null),
      prepareFailure: async ({ ticket }) => {
        assert(failureJournal && failureJournal.id === ticket.id);
      },
      ackFailure: async ({ proof }) => {
        assert(failureJournal && failureJournal.id === proof.id);
        failureJournal.status = "acknowledged";
      },
      readHealth: async () => null,
      ackHealth: async () => {
        throw Error("native-health-proof-not-ported");
      },
      finishAttempt: async ({ ticket, scopeKey, outcome }) => {
        if (outcome === "failed")
          failureJournal = {
            kind: "failed",
            scopeKey,
            releaseId: ticket.releaseId,
            id: ticket.id,
            generation: ticket.generation,
            bootId: "native-boot",
            status: "pending",
          };
        if (outcome === "cancel")
          journal = {
            scopeKey,
            releaseId: ticket.releaseId,
            id: ticket.id,
            generation: ticket.generation,
            bootId: "native-boot",
            status: "pending",
          };
      },
      readCancellation: async () => (journal ? { ...journal } : null),
      ackCancellation: async ({ proof }) => {
        assert(journal && journal.id === proof.id);
        journal.status = "acknowledged";
      },
      claimRealm: async () => {
        calls.claim++;
        if (calls.claim > 1) throw Error("consumed");
        return { realmId: "native-object-epoch", bootId: "native-boot" };
      },
      bindAndExecute: async ({ ticket }) => {
        calls.execute++;
        return { ...ticket, phase: "executed-unhealthy" };
      },
      resolveResource: async (input) => ({ input }),
      revoke: async () => ({ phase: "revoked" }),
      retire: async () => {
        calls.retire++;
        return { phase: "retiring" };
      },
    };
  return { calls, native };
}
test("disabled execution captures no native/provider and has no healthy API", async () => {
  const { createHarmonyReleaseExecution } = await execution();
  const service = await createHarmonyReleaseExecution({
    policy: JSON.parse(
      fs.readFileSync(path.join(app, "release/release-host-config.json")),
    ),
    get native() {
      throw Error("must not access");
    },
  });
  assert.equal(service.snapshot().phase, "disabled");
  assert.equal(await service.launch(), null);
  assert.equal(service.markHealthy, undefined);
});
test("real signed HTTP/files -> reconstructed execution context chooses combo once then exact native receipt; retirement settles shared state", async (t) => {
  const f = await fixture(t),
    prep = await f.create();
  await prep.synchronize(new AbortController().signal);
  await prep.dispose();
  const { createHarmonyReleaseExecution } = await execution(),
    n = nativeDouble(),
    service = await createHarmonyReleaseExecution({
      ...f.options,
      native: n.native,
    });
  const loaded = await service.launch(new AbortController().signal);
  assert.equal(loaded.ticket.realmId, "native-object-epoch");
  assert.deepEqual(loaded.ticket.moduleIds, ["a", "b"]);
  assert.deepEqual(n.calls, { claim: 1, execute: 1, retire: 0 });
  assert.equal(service.markHealthy, undefined);
  await assert.rejects(service.launch(new AbortController().signal), /fresh/);
  await service.retire("exit");
  assert.equal(n.calls.retire, 1);
  const saved = JSON.parse(await fsp.readFile(await f.comboPath(), "utf8"));
  assert.equal(saved.state.launching, null);
  await service.dispose();
});
for (const mode of [
  "native-fail",
  "wrong-receipt",
  "abort-during-native",
  "dispose-during-native",
])
  test("real persisted ticket settles safely for " + mode, async (t) => {
    const f = await fixture(t),
      prep = await f.create();
    await prep.synchronize(new AbortController().signal);
    await prep.dispose();
    const { createHarmonyReleaseExecution } = await execution(),
      n = nativeDouble(),
      controller = new AbortController();
    let release;
    const wait = new Promise((r) => (release = r)),
      entered = new Promise((resolve) => {
        n.native.bindAndExecute = async ({ ticket }) => {
          n.calls.execute++;
          resolve();
          await wait;
          if (mode === "native-fail") throw Error("native fail");
          return {
            ...ticket,
            realmId: mode === "wrong-receipt" ? "other" : ticket.realmId,
            phase: "executed-unhealthy",
          };
        };
      });
    const service = await createHarmonyReleaseExecution({
      ...f.options,
      native: n.native,
    });
    const launched = service.launch(controller.signal);
    await entered;
    let disposal;
    if (mode === "abort-during-native") controller.abort();
    if (mode === "dispose-during-native") disposal = service.dispose();
    release();
    await assert.rejects(launched);
    await disposal;
    assert.equal(n.calls.retire, 1);
    const saved = JSON.parse(await fsp.readFile(await f.comboPath(), "utf8"));
    assert.equal(saved.state.launching, null);
    await service.dispose();
  });
test("actual built release graph: one owner per ID, B imports A without copying it; artifacts complete and config disabled", (t) => {
  const build = path.join(app, ".release-build");
  if (!fs.existsSync(path.join(build, "layout-evidence.json"))) {
    t.skip("Actual Metro build output not present in source-only extraction");
    return;
  }
  const seen = new Set();
  for (const owner of ["base", "module-a", "module-b"]) {
    const graph = JSON.parse(
      fs.readFileSync(path.join(build, owner + ".graph.json")),
    );
    for (const [name, id] of Object.entries(graph)) {
      assert(!seen.has(id), name);
      seen.add(id);
    }
    if (owner === "module-b")
      assert(!Object.hasOwn(graph, "release/module-a.js"));
  }
  const result = JSON.parse(
    fs.readFileSync(path.join(build, "layout-evidence.json")),
  );
  assert.equal(result.artifacts.length, 2);
  for (const artifact of result.artifacts)
    for (const file of artifact.files) {
      const bytes = fs.readFileSync(
        path.join(build, "artifacts", artifact.moduleId, file.path),
      );
      assert.equal(bytes.length, file.size);
      assert.equal(
        crypto.createHash("sha256").update(bytes).digest("hex"),
        file.sha256,
      );
    }
  assert.equal(
    JSON.parse(
      fs.readFileSync(path.join(app, "release/release-host-config.json")),
    ).enabled,
    false,
  );
});
async function actualNativeFixture(t, mutate, previous) {
  const f = previous ?? (await fixture(t));
  if (!previous) {
    const prep = await f.create();
    await prep.synchronize(new AbortController().signal);
    await prep.dispose();
  }
  const Realm = realmClass(),
    trace = [],
    bootState = {
      bootId: "native-boot",
      recoveryRequired: false,
      blockedReleaseIds: [],
    };
  // Explicit H18 isolated observation port. These legacy loader/FS cases do
  // not assert B1 native capability; actual producer/channel races are covered
  // with the real Realm class in release-control.test.cjs and C++ core separately.
  Realm.reserveNativeRender = async () => {
    trace.push("native-render-reserved-port");
  };
  Realm.armNativeRender = async () => {
    trace.push("native-render-armed-port");
  };
  const bp = loadEts("BootPolicy", [
    "startScopedRelease",
    "cancelRelease",
    "ackCancellation",
    "ackFailure",
    "finishRelease",
    "rotate",
    "publicState",
    "assertBoot",
  ]);
  let ledger = previous?.ledger ?? {
    schemaVersion: 1,
    revision: 0,
    binaryId: "h18-test",
    bootId: bootState.bootId,
    hostPending: false,
    hostFailures: 0,
    releasePending: null,
    releaseFailures: {},
    startedAt: 1,
    policyCancellation: null,
    healthCommit: null,
  };
  if (previous) bootState.bootId = ledger.bootId;
  const bootKeyPath = path.join(f.secureRoot, "boot-host-key");
  if (!previous)
    await fsp.writeFile(bootKeyPath, crypto.randomBytes(32), { mode: 0o600 });
  if (previous) {
    const record = JSON.parse(
      await f.files.readText("pointers/boot-host-test/ledger.json"),
    );
    assert.equal(
      crypto
        .createHmac("sha256", await fsp.readFile(bootKeyPath))
        .update(record.payload)
        .digest("base64"),
      record.seal,
    );
    ledger = JSON.parse(record.payload);
  }
  const persistBoot = async () => {
    const payload = plan.releaseCanonical(ledger),
      seal = crypto
        .createHmac("sha256", await fsp.readFile(bootKeyPath))
        .update(payload)
        .digest("base64");
    await f.files.writeTextAtomic(
      "pointers/boot-host-test/ledger.json",
      JSON.stringify({ payload, seal }),
    );
  };
  const bootTransaction = async (work) => {
    const before = JSON.stringify(ledger);
    try {
      work();
      await persistBoot();
    } catch (error) {
      for (const k of Object.keys(ledger)) delete ledger[k];
      Object.assign(ledger, JSON.parse(before));
      throw error;
    }
  };
  let needsAttach = !!previous;

  const boot = {
    getState: async () => {
      if (needsAttach) {
        const next = "reconstructed-" + crypto.randomUUID();
        await bootTransaction(() =>
          bp.rotate(ledger, ledger.binaryId, next, 400),
        );
        bootState.bootId = next;
        needsAttach = false;
      }
      return { ...bp.publicState(ledger), ...bootState };
    },
    beginReleaseScoped: async (
      id,
      releaseId,
      launchId,
      generation,
      scopeKey,
    ) => {
      await bootTransaction(() =>
        bp.startScopedRelease(
          ledger,
          id,
          { releaseId, launchId, generation },
          scopeKey,
          100,
        ),
      );
      trace.push("native-begin");
    },
    cancelRelease: async (id, releaseId, launchId, generation) => {
      await bootTransaction(() =>
        bp.cancelRelease(ledger, id, { releaseId, launchId, generation }),
      );
      trace.push("native-cancel");
    },
    getReleaseHealth: async (id, scopeKey) => {
      bp.assertBoot(ledger, id);
      return ledger.healthCommit
        ? JSON.parse(JSON.stringify(ledger.healthCommit))
        : null;
    },
    getReleaseFailure: async (id, scopeKey) => {
      bp.assertBoot(ledger, id);
      if (ledger.failureCommit && ledger.failureCommit.scopeKey !== scopeKey)
        throw Error("scope");
      return ledger.failureCommit
        ? JSON.parse(JSON.stringify(ledger.failureCommit))
        : null;
    },
    ackReleaseFailure: async (
      id,
      scopeKey,
      releaseId,
      launchId,
      generation,
      originBootId,
    ) => {
      await bootTransaction(() =>
        bp.ackFailure(
          ledger,
          id,
          scopeKey,
          { releaseId, launchId, generation },
          originBootId,
        ),
      );
      trace.push("native-failure-ack");
    },
    getPolicyCancellation: async (id, scopeKey) => {
      bp.assertBoot(ledger, id);
      if (
        ledger.policyCancellation &&
        ledger.policyCancellation.scopeKey !== scopeKey
      )
        throw Error("scope");
      return ledger.policyCancellation
        ? JSON.parse(JSON.stringify(ledger.policyCancellation))
        : null;
    },
    ackPolicyCancellation: async (
      id,
      scopeKey,
      releaseId,
      launchId,
      generation,
      originBootId,
    ) => {
      await bootTransaction(() =>
        bp.ackCancellation(
          ledger,
          id,
          scopeKey,
          { releaseId, launchId, generation },
          originBootId,
        ),
      );
      trace.push("native-cancel-ack");
    },
    markRelease: async (id, releaseId, launchId, generation, healthy) => {
      assert.equal(healthy, false);
      await bootTransaction(() =>
        bp.finishRelease(
          ledger,
          id,
          { releaseId, launchId, generation },
          false,
          200,
          200,
        ),
      );
      trace.push("native-failed");
    },
  };
  const layout = planFixture().layout;
  const files = {
    ...f.files,
    target: (handle) => path.join(f.cache.root, handle),
    fileUrl: async (handle) =>
      pathToFileURL(await f.cache.resolve(handle)).href,
    list: async (handle) => {
      const base = await f.cache.resolve(handle),
        physicalRoot = await fsp.realpath(f.cache.root),
        result = [];
      async function walk(dir) {
        for (const name of await fsp.readdir(dir)) {
          const full = path.join(dir, name),
            st = await fsp.lstat(full);
          if (st.isSymbolicLink()) throw Error("symlink");
          if (st.isDirectory()) await walk(full);
          else
            result.push({
              path: path.relative(physicalRoot, full).split(path.sep).join("/"),
              size: st.size,
            });
        }
      }
      await walk(base);
      trace.push(
        "inventory:" +
          result
            .map((x) => path.basename(x.path))
            .sort()
            .join(","),
      );
      return result;
    },
  };
  const instance = fakeInstance(trace, bootState);
  let runtime;
  instance.getTurboModule = (name) =>
    ({
      FoundationBoot: boot,
      FoundationFiles: files,
      FoundationSecurity: f.security,
      FoundationAppInfo: {
        getInfo: async () => ({ installationId: f.options.installationId }),
      },
      FoundationNetwork: f.network,
      FoundationImage: { cancelScope: async () => 0 },
    })[name];
  instance.registerFont = (family, file) => trace.push("font:" + family);
  instance.runJSBundle = async (provider) =>
    trace.push(
      provider.url ? "bootstrap" : "remote:" + path.basename(provider.file),
    );
  const Native = loadEts(
    "FoundationReleaseRuntime",
    ["FoundationReleaseRuntime"],
    {
      ...plan,
      BootCoordinator: boot,
      // Explicit native resource/ACK ports; no native draw or health producer is asserted by these host fixtures.
      HarmonyNativeReleaseHealth: {
        register() {},
        revoke() {},
        resource: () => "resource-host-port",
        imageUri: () => "file:///host-port.png",
        stageAcknowledgement() {},
        waitAndStage: async () => {
          throw Error("native-health-not-ported");
        },
      },
      verifySignedReleaseContent,
      deviceInfo: { sdkApiVersion: 24 }, // explicit host OS port, not compiler/device evidence
      systemDateTime: { TimeType: { STARTUP: 1 }, getUptime: () => 100 }, // isolated native monotonic host port
      // Explicit legacy H18 isolated execution port, NOT production authorization.
      // New H19 A gate is independently tested with its real false native constant.
      HARMONY_RELEASE_EXECUTION_READY: true,
      HarmonyReleaseRealm: Realm,
      UITurboModule: class {
        constructor(ctx) {
          this.ctx = ctx;
        }
      },
      util: utilHost,
      FileJSBundleProvider: class {
        constructor(file) {
          this.file = file;
        }
      },
      fs: {
        OpenMode: {
          READ_ONLY: fs.constants.O_RDONLY,
          NOFOLLOW: fs.constants.O_NOFOLLOW,
        },
        openSync: (p, flags) => ({ fd: fs.openSync(p, flags) }),
        readSync: (fd, buffer) =>
          fs.readSync(fd, Buffer.from(buffer), 0, buffer.byteLength, null),
        closeSync: (file) => fs.closeSync(file.fd),
      },
      image: {
        createImageSource: () => ({
          getImageInfo: async () => ({ size: { width: 1, height: 1 } }),
          release: async () => {},
        }),
      },
    },
  ).FoundationReleaseRuntime;
  const ctx = {
    rnInstance: instance,
    uiAbilityContext: {
      resourceManager: {
        getRawFileContentSync: (name) =>
          new TextEncoder().encode(
            JSON.stringify(
              name === "harmony-release-config.json" ? f.policy : layout,
            ),
          ),
      },
    },
  };
  runtime = new Native(ctx);
  // H18 integration fixtures lack an OS policy store. Explicit host port only;
  // real A admission/floor and B2b revocation tests execute their own sources.
  runtime.nativePolicy = async () => ({
    snapshot: () => ({ status: "valid", revision: 1, disabledModules: [] }),
    nativeRenderLease: async () => ({
      policyEpoch: 1,
      sampledAtMillis: 100,
      validUntilMillis: 15100,
      clockDomain: "ohos-startup-boottime-ms-v1",
    }),
  });
  const owner = new Realm(
    {
      uiAbilityContext: { resourceManager: {} },
      reloadRNInstance: async () => {
        trace.push("native-reload-worker-ACK");
        const next = fakeInstance(trace);
        let attached = false;
        next.getTurboModule = () => ({
          getState: async () => {
            if (!attached) {
              await bootTransaction(() =>
                bp.rotate(
                  ledger,
                  ledger.binaryId,
                  "next-" + crypto.randomUUID(),
                  300,
                ),
              );
              bootState.bootId = ledger.bootId;
              attached = true;
            }
            return { ...bp.publicState(ledger), ...bootState };
          },
        });
        return next;
      },
      destroyAndUnregisterRNInstance: async () => {
        runtime.__onDestroy__();
      },
    },
    () => {},
  );
  await owner.start(async () => instance);
  const native = {
    status: async () => ({ phase: "valid" }), // isolated H18 native-contract port
    prepareHealth: runtime.prepareHealth.bind(runtime),
    readHealth: runtime.readHealth.bind(runtime),
    ackHealth: runtime.ackHealth.bind(runtime),
    prepareFailure: runtime.prepareFailure.bind(runtime),
    readFailure: runtime.readFailure.bind(runtime),
    ackFailure: runtime.ackFailure.bind(runtime),
    finishAttempt: runtime.finishAttempt.bind(runtime),
    readCancellation: runtime.readCancellation.bind(runtime),
    ackCancellation: runtime.ackCancellation.bind(runtime),
    claimRealm: runtime.claimRealm.bind(runtime),
    bindAndExecute: async (input) => {
      if (mutate)
        await mutate({ f, runtime, files, instance, bootState, input, trace });
      return runtime.bindAndExecute(input);
    },
    resolveResource: runtime.resolveResource.bind(runtime),
    revoke: runtime.revoke.bind(runtime),
    retire: runtime.retire.bind(runtime),
  };
  const { createHarmonyReleaseExecution } = await execution();
  const service = await createHarmonyReleaseExecution({ ...f.options, native });
  return {
    ...f,
    service,
    owner,
    runtime,
    trace,
    files,
    bootState,
    ledger,
    boot,
    native,
    close: async () => {
      await service.dispose().catch(() => {});
      await owner.close();
    },
  };
}
test("ACTUAL ArkTS formal loader: real signed HTTP/FS/state-MAC/enrollment recheck before ordered runJSBundle; actual font bridge contract", async (t) => {
  const f = await actualNativeFixture(t);
  try {
    const loaded = await f.service.launch(new AbortController().signal);
    assert.deepEqual(loaded.ticket.moduleIds, ["a", "b"]);
    assert.deepEqual(
      f.trace.filter((x) => !x.startsWith("inventory:")),
      [
        "bootstrap",
        "native-render-reserved-port",
        "native-begin",
        "remote:entry.js",
        "remote:entry.js",
        "native-render-armed-port",
      ],
    );
    const receipt = await f.service.resource("a", "font.ttf", "font");
    assert.match(
      receipt.fontFamily,
      /^FoundationRelease_[a-f0-9]{64}_[a-f0-9]{64}$/,
    );
    assert.equal(f.trace.filter((v) => v.startsWith("font:")).length, 1);
    assert.equal(f.service.markHealthy, undefined);
  } catch (error) {
    error.message += " " + JSON.stringify(f.trace);
    throw error;
  } finally {
    await f.close();
  }
});
for (const [name, mutate] of Object.entries({
  "wrong state MAC": async ({ f }) => {
    const p = await f.comboPath(),
      e = JSON.parse(await fsp.readFile(p, "utf8"));
    e.seal = Buffer.alloc(32).toString("base64");
    await fsp.writeFile(p, JSON.stringify(e));
  },
  "extra physical file": async ({ f }) => {
    const a = f.artifacts[0].manifest;
    await fsp.writeFile(
      await f.cache.resolve(
        `installed/release/a/${a.artifactId.slice(7)}/unexpected.txt`,
      ),
      "extra",
    );
  },
  "changed script bytes": async ({ f }) => {
    const a = f.artifacts[0].manifest;
    await fsp.writeFile(
      await f.cache.resolve(
        `installed/release/a/${a.artifactId.slice(7)}/entry.js`,
      ),
      "changed",
    );
  },
  "missing font": async ({ f }) => {
    const a = f.artifacts[0].manifest;
    await fsp.unlink(
      await f.cache.resolve(
        `installed/release/a/${a.artifactId.slice(7)}/font.ttf`,
      ),
    );
  },
  "symlink script": async ({ f }) => {
    const a = f.artifacts[0].manifest,
      p = await f.cache.resolve(
        `installed/release/a/${a.artifactId.slice(7)}/entry.js`,
      );
    await fsp.unlink(p);
    await fsp.symlink(path.join(f.root, "a/entry.js"), p);
  },
  "boot rotated": async ({ bootState }) => {
    bootState.bootId = "other-boot";
  },
  "blocked release": async ({ bootState, input }) => {
    bootState.blockedReleaseIds = [input.ticket.releaseId];
  },
  "enrollment missing": async ({ f }) => {
    await f.security.delete(
      "harmony-release-enroll-v1",
      crypto
        .createHash("sha256")
        .update(f.m.canonicalJson(f.policy.scope))
        .digest("hex"),
    );
  },
  "start persistence failed": async ({ f }) => {
    const original = f.security.write;
    f.security.write = async (ns, ...args) => {
      if (ns === "harmony-release-start-v1")
        throw Error("failed physical persistence");
      return original(ns, ...args);
    };
  },
}))
  test(
    "ACTUAL ArkTS loader rejects " + name + " with zero remote execution",
    async (t) => {
      const f = await actualNativeFixture(t, mutate);
      try {
        await assert.rejects(f.service.launch(new AbortController().signal));
        assert.equal(f.trace.filter((v) => v.startsWith("remote:")).length, 0);
      } finally {
        await f.close();
      }
    },
  );
test("ACTUAL native revoke wins an in-flight font resolution; no late register/URI, drain before replacement", async (t) => {
  const f = await actualNativeFixture(t);
  let release;
  try {
    await f.service.launch(new AbortController().signal);
    const original = f.files.inspectFile;
    let entered;
    const entry = new Promise((r) => (entered = r)),
      blocked = new Promise((r) => (release = r));
    let once = true;
    f.files.inspectFile = async (handle) => {
      if (once && handle.endsWith("font.ttf")) {
        once = false;
        entered();
        await blocked;
      }
      return original(handle);
    };
    const resolving = f.service.resource("a", "font.ttf", "font");
    await entry;
    const exit = f.service.retire("exit");
    await Promise.resolve();
    assert.equal(f.runtime.draining, true);
    release();
    await assert.rejects(resolving);
    await exit;
    await f.owner.queue;
    assert.equal(f.trace.filter((x) => x.startsWith("font:")).length, 0);
    assert(
      f.trace.indexOf("surface-stop") <
        f.trace.indexOf("native-reload-worker-ACK"),
    );
  } finally {
    release?.();
    await f.close();
  }
});
test("ACTUAL native resource rehash rejects mutation during async URI resolution", async (t) => {
  const f = await actualNativeFixture(t);
  try {
    await f.service.launch(new AbortController().signal);
    const original = f.files.fileUrl;
    f.files.fileUrl = async (handle) => {
      await fsp.writeFile(
        await f.cache.resolve(handle),
        "changed-after-first-sha",
      );
      return original(handle);
    };
    await assert.rejects(f.service.resource("a", "font.ttf", "font"));
    assert.equal(f.trace.filter((x) => x.startsWith("font:")).length, 0);
  } finally {
    await f.close();
  }
});
test("real MAC key missing after launch selection never creates/reseals a replacement or executes", async (t) => {
  let seals;
  const f = await actualNativeFixture(t, async ({ f }) => {
    seals = f.state.seals;
    await fsp.unlink(path.join(f.secureRoot, "mac-key"));
  });
  try {
    await assert.rejects(f.service.launch(new AbortController().signal));
    assert.equal(f.state.seals, seals);
    assert.equal(fs.existsSync(path.join(f.secureRoot, "mac-key")), false);
    assert.equal(f.trace.filter((x) => x.startsWith("remote:")).length, 0);
  } finally {
    await f.close();
  }
});
test("actual owner close awaits delayed creation and destroys late object exactly once without bootstrap JS", async () => {
  const Realm = realmClass(),
    trace = [],
    instance = fakeInstance(trace);
  let release,
    closed = false;
  const pending = new Promise((r) => (release = r));
  let destroys = 0;
  const owner = new Realm(
    {
      uiAbilityContext: { resourceManager: {} },
      destroyAndUnregisterRNInstance: async (got) => {
        assert.equal(got, instance);
        destroys++;
      },
    },
    () => {},
  );
  const starting = owner.start(() => pending);
  const closing = owner.close().then(() => (closed = true));
  await Promise.resolve();
  assert.equal(closed, false);
  release(instance);
  await assert.rejects(starting, /CLOSED/);
  await closing;
  assert.equal(destroys, 1);
  assert.deepEqual(trace, []);
  assert.throws(() => Realm.record(instance));
});
test("actual owner repeated retire while reload pending and stale late retire never queue a second replacement or close new realm", async () => {
  const Realm = realmClass(),
    trace = [],
    old = fakeInstance(trace),
    next = fakeInstance(trace);
  let release,
    reloads = 0;
  const pending = new Promise((r) => (release = r)),
    owner = new Realm(
      {
        uiAbilityContext: { resourceManager: {} },
        reloadRNInstance: async () => {
          reloads++;
          await pending;
          return next;
        },
        destroyAndUnregisterRNInstance: async () => {},
      },
      () => {},
    );
  await owner.start(async () => old);
  Realm.retire(old);
  Realm.retire(old);
  await Promise.resolve();
  release();
  await owner.queue;
  assert.equal(reloads, 1);
  assert.equal(owner.closed, false);
  assert.throws(() => Realm.retire(old), /OWNER/);
  assert.equal(owner.closed, false);
  await Realm.claim(next);
  await owner.close();
});
for (const mode of ["abort", "dispose", "retire", "direct-native-retire"])
  test(
    "ACTUAL native A runJSBundle hanging: " +
      mode +
      " revokes now, holds execution lease, prevents B and drains before native replacement",
    async (t) => {
      const f = await actualNativeFixture(t);
      let release;
      const controller = new AbortController();
      let entered;
      const reached = new Promise((r) => (entered = r)),
        pending = new Promise((r) => (release = r));
      const original = f.runtime.ctx.rnInstance.runJSBundle;
      f.runtime.ctx.rnInstance.runJSBundle = async (provider) => {
        if (provider.file) {
          f.trace.push("A-physical-enter");
          entered();
          await pending;
          f.trace.push("A-physical-settle");
          return;
        }
        return original(provider);
      };
      let cleanup;
      try {
        const launched = f.service.launch(controller.signal);
        await reached;
        assert.equal(f.runtime.executionFlights.size, 1);
        assert(f.held.size >= 2);
        if (mode === "abort") controller.abort();
        else if (mode === "dispose") cleanup = f.service.dispose();
        else if (mode === "retire") cleanup = f.service.retire("exit");
        else
          await assert.rejects(
            f.runtime.retire({
              ticketId: f.runtime.active.ticket.id,
              reason: "policy",
            }),
            /PHYSICAL_FLIGHT_PENDING/,
          );
        assert.equal(f.runtime.draining, true);
        assert.throws(() => f.runtime.guard(), /RETIRED/);
        assert(!f.trace.includes("native-reload-worker-ACK"));
        assert(f.held.size >= 2);
        await assert.rejects(
          f.runtime.resolveResource({
            ticketId: f.runtime.active.ticket.id,
            releaseId: f.runtime.active.ticket.releaseId,
            generation: 1,
            moduleId: "a",
            artifactId: f.artifacts[0].manifest.artifactId,
            path: "font.ttf",
            kind: "font",
          }),
        );
        release();
        await assert.rejects(launched);
        await cleanup;
        await f.owner.queue;
        assert.equal(f.trace.filter((x) => x === "A-physical-enter").length, 1);
        assert(!f.trace.some((x) => x.startsWith("remote:")));
        assert.equal(f.trace.filter((x) => x.startsWith("font:")).length, 0);
        assert.equal(f.runtime.executionFlights.size, 0);
        assert(
          f.trace.indexOf("A-physical-settle") <
            f.trace.indexOf("native-reload-worker-ACK"),
        );
      } finally {
        release?.();
        await f.close();
      }
    },
  );
test("normal exit: actual BootPolicy cancellation journal -> shared CAS -> native ACK -> cleared shared marker -> full replacement, zero artifact failures", async (t) => {
  const f = await actualNativeFixture(t);
  try {
    const loaded = await f.service.launch(new AbortController().signal);
    await f.service.retire("exit");
    await f.owner.queue;
    const sealed = JSON.parse(
      await f.files.readText(
        "pointers/release-combos/" +
          crypto
            .createHash("sha256")
            .update(f.m.canonicalJson(f.policy.scope))
            .digest("hex") +
          ".json",
      ),
    );
    assert.equal(sealed.state.launching, null);
    assert.equal(sealed.state.policyCancellation, null);
    assert.equal(f.ledger.releasePending, null);
    assert.equal(f.ledger.policyCancellation.status, "acknowledged");
    assert.equal(f.ledger.policyCancellation.id, loaded.ticket.id);
    assert.deepEqual(f.ledger.releaseFailures, {});
    assert(
      f.trace.indexOf("native-cancel") < f.trace.indexOf("native-cancel-ack"),
    );
    assert(
      f.trace.indexOf("native-cancel-ack") <
        f.trace.indexOf("native-reload-worker-ACK"),
    );
    assert.equal(f.trace.filter((x) => x === "bootstrap").length, 1);
    assert.equal(
      f.trace.filter((x) => x === "bootstrap:release/base.bundle.js").length,
      1,
    );
  } finally {
    await f.close();
  }
});
for (const cut of [
  "first-shared-CAS",
  "native-ACK",
  "final-shared-CAS",
  "native-cancel-response",
  "native-ACK-response",
])
  test(
    "actual cancellation journal cut " +
      cut +
      ": native Recovery then sealed-FS reconstruction reconciles/ACK replays and permits fresh execution without artifact failure",
    async (t) => {
      const f = await actualNativeFixture(t);
      let next, restore;
      try {
        await f.service.launch(new AbortController().signal);
        if (cut === "native-cancel-response" || cut === "native-ACK-response") {
          const method =
              cut === "native-cancel-response"
                ? "cancelRelease"
                : "ackPolicyCancellation",
            original = f.boot[method];
          f.boot[method] = async (...args) => {
            await original(...args);
            throw Error("native committed response lost");
          };
          restore = () => (f.boot[method] = original);
        } else if (cut === "native-ACK") {
          const original = f.boot.ackPolicyCancellation;
          f.boot.ackPolicyCancellation = async () => {
            throw Error("simulated native ACK unavailable");
          };
          restore = () => (f.boot.ackPolicyCancellation = original);
        } else {
          const original = f.cache.writeTextAtomic;
          let n = 0;
          f.cache.writeTextAtomic = async (p, bytes) => {
            if (
              p.startsWith("pointers/release-combos/") &&
              ++n === (cut === "first-shared-CAS" ? 1 : 2)
            )
              throw Error("simulated combo commit failure");
            return original.call(f.cache, p, bytes);
          };
          restore = () => (f.cache.writeTextAtomic = original);
        }
        await assert.rejects(f.service.retire("exit"));
        await f.owner.queue;
        restore();
        assert.equal(f.owner.closed, true);
        assert.equal(
          f.trace.filter((x) => x === "bootstrap:release/base.bundle.js")
            .length,
          0,
        );
        assert.deepEqual(f.ledger.releaseFailures, {});
        assert.equal(f.ledger.releasePending, null);
        assert.equal(
          f.ledger.policyCancellation.status,
          ["final-shared-CAS", "native-ACK-response"].includes(cut)
            ? "acknowledged"
            : "pending",
        );
        await f.close();
        next = await actualNativeFixture(t, undefined, f);
        const loaded = await next.service.launch(new AbortController().signal);
        assert(loaded);
        assert.deepEqual(next.ledger.releaseFailures, {});
        const snapshot = JSON.parse(
          await fsp.readFile(await next.comboPath(), "utf8"),
        );
        assert.equal(snapshot.state.policyCancellation, null);
        assert.equal(snapshot.state.launching.realmId, loaded.ticket.realmId);
        await next.service.retire("exit");
        await next.owner.queue;
        assert.deepEqual(next.ledger.releaseFailures, {});
      } finally {
        restore?.();
        await next?.close();
        await f.close();
      }
    },
  );
test("actual native ACK requires sealed shared marker; reconstruction commits it, then ACK replay is idempotent and forged proof rejected", async (t) => {
  const f = await actualNativeFixture(t);
  let recovery;
  try {
    const loaded = await f.service.launch(new AbortController().signal);
    await f.runtime.revoke({ ticketId: loaded.ticket.id, reason: "exit" });
    const scopeKey = crypto
      .createHash("sha256")
      .update(f.m.canonicalJson(f.policy.scope))
      .digest("hex");
    await f.runtime.finishAttempt({
      ticket: loaded.ticket,
      scopeKey,
      outcome: "cancel",
    });
    const proof = await f.runtime.readCancellation({ scopeKey }),
      revision = f.ledger.revision;
    await assert.rejects(
      f.runtime.ackCancellation({
        scopeKey,
        proof: { ...proof, id: "forged" },
      }),
    );
    await assert.rejects(
      f.runtime.ackCancellation({ scopeKey, proof }),
      /SHARED_PROOF/,
    );
    assert.equal(f.ledger.revision, revision);
    const { createHarmonyReleaseContext } =
      await import("../harmony/entry/src/main/js/HarmonyReleaseContext.ts");
    recovery = await createHarmonyReleaseContext(
      f.options,
      async () => {
        throw Error("accounting recovery cannot claim");
      },
      (scopeKey) => ({
        scopeKey,
        read: () => f.runtime.readCancellation({ scopeKey }),
        ack: (proof) => f.runtime.ackCancellation({ scopeKey, proof }),
      }),
    );
    await recovery.execution.runtime.reconcilePolicyCancellationNow();
    const ackRevision = f.ledger.revision;
    await f.runtime.ackCancellation({ scopeKey, proof });
    await f.runtime.ackCancellation({ scopeKey, proof });
    assert.equal(f.ledger.revision, ackRevision);
  } finally {
    await recovery?.dispose();
    await f.close();
  }
});
test("native direct retire after execution but before actual shared CAS cannot bootstrap another realm", async (t) => {
  const f = await actualNativeFixture(t);
  try {
    const loaded = await f.service.launch(new AbortController().signal);
    const result = await f.runtime.retire({
      ticketId: loaded.ticket.id,
      reason: "exit",
    });
    assert.equal(result.phase, "recovery-required");
    await f.owner.queue;
    assert.equal(f.owner.closed, true);
    assert.equal(
      f.trace.filter((x) => x === "bootstrap:release/base.bundle.js").length,
      0,
    );
    const saved = JSON.parse(await fsp.readFile(await f.comboPath(), "utf8"));
    assert.equal(saved.state.launching.id, loaded.ticket.id);
  } finally {
    await f.close();
  }
});
test("native cancellation ledger write failure preserves pending evidence; reconstruction fails old launch once and does not reexecute it", async (t) => {
  const f = await actualNativeFixture(t);
  let next, restore;
  try {
    const loaded = await f.service.launch(new AbortController().signal),
      original = f.cache.writeTextAtomic;
    f.cache.writeTextAtomic = async (p, bytes) => {
      if (
        p === "pointers/boot-host-test/ledger.json" &&
        JSON.parse(JSON.parse(bytes).payload).policyCancellation?.status ===
          "pending"
      )
        throw Error("native journal write failed");
      return original.call(f.cache, p, bytes);
    };
    restore = () => (f.cache.writeTextAtomic = original);
    await assert.rejects(f.service.retire("exit"));
    await f.owner.queue;
    restore();
    assert.equal(f.owner.closed, true);
    assert(f.ledger.releasePending);
    assert.equal(f.ledger.policyCancellation, null);
    assert.deepEqual(f.ledger.releaseFailures, {});
    await f.close();
    next = await actualNativeFixture(t, undefined, f);
    const result = await next.service.launch(new AbortController().signal);
    assert.equal(result, null);
    assert.equal(next.trace.filter((x) => x.startsWith("remote:")).length, 0);
    assert.equal(next.ledger.releaseFailures[loaded.ticket.releaseId].count, 1);
  } finally {
    restore?.();
    await next?.close();
    await f.close();
  }
});
test("native resources remain bound to the exact initially verified combo, even if another app-privileged writer reseals changed metadata", async (t) => {
  const f = await actualNativeFixture(t);
  try {
    await f.service.launch(new AbortController().signal);
    const p = await f.comboPath(),
      e = JSON.parse(await fsp.readFile(p, "utf8")),
      record = e.state.records[e.state.launching.releaseId],
      artifact = record.artifacts[0];
    artifact.manifest.files[0].sha256 = "f".repeat(64);
    const scope = await f.security.sha256(
      f.m.canonicalJson({
        domain: "harmony-release-combo-v1",
        scope: f.policy.scope,
      }),
    );
    e.seal = await f.security.seal(scope, f.m.canonicalJson(e.state));
    await fsp.writeFile(p, JSON.stringify(e));
    await assert.rejects(
      f.service.resource("a", "font.ttf", "font"),
      /SIGNED_CONTENT_ARTIFACT_ID/, // rejected by P256 content identity before reuse
    );
    assert.equal(f.trace.filter((x) => x.startsWith("font:")).length, 0);
  } finally {
    await f.close();
  }
});
test("release builder refuses traversal/arbitrary files/dependency topology before filesystem mutation", () => {
  const { validateReleaseBuildLayout } = require("./build-release-modules.cjs"),
    valid = JSON.parse(
      fs.readFileSync(path.join(app, "release/metro-layout.json")),
    );
  assert.equal(validateReleaseBuildLayout(valid), valid);
  for (const mutate of [
    (v) => (v.modules[0].moduleId = "../outside"),
    (v) => (v.modules[0].entry = "../../outside.js"),
    (v) => (v.modules[0].fontPath = "/tmp/font.ttf"),
    (v) => (v.modules[1].dependsOn = []),
    (v) => v.modules.reverse(),
    (v) => (v.modules[0].extra = "x"),
    (v) => (v.base = "another-base.js"),
  ]) {
    const v = structuredClone(valid);
    mutate(v);
    assert.throws(() => validateReleaseBuildLayout(v));
  }
});
for (const stage of ["start", "replace"])
  test(
    "actual owner close during bootstrap state await: " +
      stage +
      " never begins base JS and destroys late instance once",
    async () => {
      const Realm = realmClass(),
        oldTrace = [],
        nextTrace = [];
      const old = fakeInstance(oldTrace),
        next = fakeInstance(nextTrace);
      let release,
        entered,
        destroys = 0,
        closed = false;
      const pending = new Promise((r) => (release = r)),
        reached = new Promise((r) => (entered = r));
      const target = stage === "start" ? old : next;
      target.getTurboModule = () => ({
        getState: () => {
          entered();
          return pending;
        },
      });
      const owner = new Realm(
        {
          uiAbilityContext: { resourceManager: {} },
          reloadRNInstance: async (instance) => {
            assert.equal(instance, old);
            return next;
          },
          destroyAndUnregisterRNInstance: async (instance) => {
            assert.equal(instance, target);
            destroys++;
          },
        },
        () => {},
      );
      let starting;
      if (stage === "start") starting = owner.start(async () => old);
      else {
        await owner.start(async () => old);
        Realm.retire(old);
      }
      await reached;
      const closing = owner.close().then(() => (closed = true));
      await Promise.resolve();
      assert.equal(closed, false);
      release({
        bootId: "boot-1",
        recoveryRequired: false,
        blockedReleaseIds: [],
      });
      if (starting) await starting.catch(() => {});
      await closing;
      assert.deepEqual(stage === "start" ? oldTrace : nextTrace, []);
      assert.equal(destroys, 1);
      assert.equal(owner.current, undefined);
      assert.throws(() => Realm.record(target));
    },
  );
for (const stage of [
  "current",
  "create",
  "initial-boot",
  "reload",
  "replace-boot",
])
  test(
    "actual concurrent close single flight: " +
      stage +
      " drains and destroys at most once",
    async () => {
      const Realm = realmClass(),
        oldTrace = [],
        nextTrace = [],
        old = fakeInstance(oldTrace),
        next = fakeInstance(nextTrace);
      let release,
        reached,
        destroyRelease,
        destroys = 0,
        drains = 0;
      const gate = new Promise((r) => (release = r)),
        entered = new Promise((r) => (reached = r)),
        destroying = new Promise((r) => (destroyRelease = r));
      const boot = {
        bootId: "boot-1",
        recoveryRequired: false,
        blockedReleaseIds: [],
      };
      if (stage === "initial-boot")
        old.getTurboModule = () => ({
          getState: () => {
            reached();
            return gate.then(() => boot);
          },
        });
      if (stage === "replace-boot")
        next.getTurboModule = () => ({
          getState: () => {
            reached();
            return gate.then(() => boot);
          },
        });
      const owner = new Realm(
        {
          uiAbilityContext: { resourceManager: {} },
          reloadRNInstance: async () => {
            if (stage === "reload") {
              reached();
              await gate;
            }
            return next;
          },
          destroyAndUnregisterRNInstance: async () => {
            destroys++;
            await destroying;
          },
        },
        () => {},
      );
      let starting, first, second;
      try {
        starting = owner.start(async () => {
          if (stage === "create") {
            reached();
            await gate;
          }
          return old;
        });
        if (
          stage === "current" ||
          stage === "reload" ||
          stage === "replace-boot"
        ) {
          await starting;
          Realm.drainOnRetire(old, async () => {
            drains++;
          });
          if (stage !== "current") Realm.retire(old);
        }
        if (stage !== "current") await entered;
        first = owner.close();
        second = owner.close();
        assert.equal(first, second);
        release();
        destroyRelease();
        await Promise.allSettled([starting, first, second]);
        assert.equal(destroys, 1);
        assert.equal(
          drains,
          ["current", "reload", "replace-boot"].includes(stage) ? 1 : 0,
        );
        assert.equal(owner.current, undefined);
        assert.equal(nextTrace.length, 0);
        if (["create", "initial-boot"].includes(stage))
          assert.equal(oldTrace.length, 0);
        const later = new Realm(
          {
            uiAbilityContext: {},
            destroyAndUnregisterRNInstance: async () => {},
          },
          () => {},
        );
        await later.close();
      } finally {
        release();
        destroyRelease();
        await Promise.allSettled([starting, first, second]);
      }
    },
  );
for (const failure of ["destroy", "drain"])
  test(
    "actual concurrent close rejects once on " +
      failure +
      " failure and never releases unsafe owner",
    async () => {
      const Realm = realmClass(),
        instance = fakeInstance([]);
      let destroys = 0,
        drains = 0;
      const owner = new Realm(
        {
          uiAbilityContext: { resourceManager: {} },
          destroyAndUnregisterRNInstance: async () => {
            destroys++;
            if (failure === "destroy") throw Error("destroy-failed");
          },
        },
        () => {},
      );
      await owner.start(async () => instance);
      Realm.drainOnRetire(instance, async () => {
        drains++;
        if (failure === "drain") throw Error("drain-failed");
      });
      const first = owner.close(),
        second = owner.close();
      const results = await Promise.allSettled([first, second]);
      assert.equal(first, second);
      assert(results.every((r) => r.status === "rejected"));
      assert.equal(drains, 1);
      assert.equal(destroys, failure === "destroy" ? 1 : 0);
      assert.equal(owner.close(), first);
      assert.throws(
        () => new Realm({ uiAbilityContext: {} }, () => {}),
        /OWNER/,
      );
    },
  );
test("actual close drains every registered physical flight before rejecting a failed drain", async () => {
  const Realm = realmClass(),
    instance = fakeInstance([]);
  let release,
    first = 0,
    second = 0,
    destroys = 0,
    settled = false;
  const pending = new Promise((r) => (release = r));
  const owner = new Realm(
    {
      uiAbilityContext: { resourceManager: {} },
      destroyAndUnregisterRNInstance: async () => {
        destroys++;
      },
    },
    () => {},
  );
  await owner.start(async () => instance);
  Realm.drainOnRetire(instance, async () => {
    first++;
    throw Error("drain-failed");
  });
  Realm.drainOnRetire(instance, async () => {
    second++;
    await pending;
  });
  const closing = owner.close();
  closing.then(
    () => (settled = true),
    () => (settled = true),
  );
  await new Promise((r) => setImmediate(r));
  assert.equal(settled, false);
  assert.equal(first, 1);
  assert.equal(second, 1);
  assert.equal(destroys, 0);
  assert.equal(owner.close(), closing);
  release();
  await assert.rejects(closing, /drain-failed/);
  assert.equal(destroys, 0);
  assert.throws(() => new Realm({ uiAbilityContext: {} }, () => {}), /OWNER/);
});
test("native presentation epochs remain pure UI keys after proxy wrapping, retire and close without weakening native identity", async () => {
  const Realm = realmClass(),
    events = [],
    old = fakeInstance([]),
    next = fakeInstance([]);
  const owner = new Realm(
    {
      uiAbilityContext: { resourceManager: {} },
      reloadRNInstance: async () => next,
      destroyAndUnregisterRNInstance: async () => {},
    },
    (instance, epoch) => events.push({ instance, epoch }),
  );
  try {
    await owner.start(async () => old);
    const first = events.find((e) => e.instance === old);
    assert.equal(typeof first.epoch, "string");
    assert(first.epoch.length > 0);
    assert.equal(first.epoch, Realm.record(old).epoch);
    const { releasePresentationKey } = loadEts("HarmonyReleaseRealm", [
      "releasePresentationKey",
    ]);
    const wrapped = new Proxy(old, {});
    assert.equal(wrapped.getId(), old.getId());
    assert.throws(() => Realm.record(wrapped), /STALE/);
    assert.throws(() => Realm.record(Object.create(old)), /STALE/);
    assert.equal(releasePresentationKey(first.epoch), first.epoch);
    Realm.retire(old);
    assert.throws(() => Realm.record(old), /STALE/);
    assert.equal(releasePresentationKey(first.epoch), first.epoch);
    await owner.queue;
    const second = events.find((e) => e.instance === next);
    assert.equal(typeof second.epoch, "string");
    assert.notEqual(first.epoch, second.epoch);
    assert.equal(old.getId(), next.getId());
    await owner.close();
    assert.throws(() => Realm.record(next), /STALE/);
    assert.equal(releasePresentationKey(first.epoch), first.epoch);
    assert.equal(releasePresentationKey(second.epoch), second.epoch);
    assert(events.filter((e) => !e.instance).every((e) => e.epoch === ""));
  } finally {
    await owner.close();
  }
});

// Actual signed storage/shared journal/outbox orchestration. Native health is a
// deliberately explicit bottom authority port, not a Harmony render proof.
for (const lostReply of [false, true])
  test(`native-health intent/shared CAS/ACK/outbox survives ${lostReply ? "lost prepare reply" : "offline send"} and cold retry`, async (t) => {
    const f = await fixture(t),
      prep = await f.create();
    await prep.synchronize(new AbortController().signal);
    await prep.dispose();
    const { createHarmonyReleaseExecution } = await execution();
    let journal = null,
      failedFinishes = 0,
      sends = 0;
    function authority() {
      const n = nativeDouble();
      n.native.readHealth = async () => (journal ? { ...journal } : null);
      n.native.prepareHealth = async ({ ticket, scopeKey }) => {
        journal = {
          kind: "healthy",
          scopeKey,
          releaseId: ticket.releaseId,
          id: ticket.id,
          generation: ticket.generation,
          bootId: "native-boot",
          status: "pending",
        };
        if (lostReply) throw Error("native-response-lost-after-intent");
      };
      n.native.ackHealth = async ({ proof }) => {
        assert.equal(proof.id, journal.id);
        journal.status = "acknowledged";
      };
      n.native.finishAttempt = async () => {
        failedFinishes++;
        throw Error("must-not-overwrite-native-health");
      };
      return n.native;
    }
    const service = await createHarmonyReleaseExecution({
      ...f.options,
      native: authority(),
      healthReportSender: async () => {
        sends++;
        throw Error("offline");
      },
    });
    await service.launch(new AbortController().signal);
    if (lostReply)
      await assert.rejects(
        service.commitNativeHealth(),
        /native-response-lost/,
      );
    else {
      await service.commitNativeHealth();
      assert.equal(service.snapshot().phase, "healthy");
      const queued = JSON.parse(
        await fsp.readFile(await f.comboPath(), "utf8"),
      );
      assert.equal(queued.state.healthOutbox.events.length, 1);
      assert.equal(queued.state.healthOutbox.events[0].status, "ready");
      await assert.rejects(service.flushHealthReports(), /offline/);
      const stillQueued = JSON.parse(
        await fsp.readFile(await f.comboPath(), "utf8"),
      );
      assert.equal(stillQueued.state.healthOutbox.events.length, 1);
      assert.equal(sends, 1);
    }
    await service.dispose().catch(() => {});
    assert.equal(failedFinishes, 0);
    const reports = [];
    const cold = await createHarmonyReleaseExecution({
      ...f.options,
      native: authority(),
      healthReportSender: async (report) => {
        reports.push(report);
        return { accepted: true, duplicate: true };
      },
    });
    await cold.reconcileNativeHealth();
    await cold.flushHealthReports();
    const final = JSON.parse(await fsp.readFile(await f.comboPath(), "utf8"));
    assert.equal(final.state.launching, null);
    assert.equal(final.state.healthCommit, null);
    assert.equal(final.state.healthOutbox.events.length, 0);
    assert.equal(journal.status, "acknowledged");
    assert.equal(reports.length, 1);
    assert.equal(reports[0].event.bootId, "native-boot");
    assert.equal(failedFinishes, 0);
    await cold.dispose();
  });

test("Harmony default health sender uses fresh credentials, bounded native transport and only removes an ACKed outbox item", async (t) => {
  const f = await fixture(t),
    prep = await f.create();
  await prep.synchronize(new AbortController().signal);
  await prep.dispose();
  const { createHarmonyReleaseExecution } = await execution();
  const n = nativeDouble();
  let journal = null,
    credentials = 0;
  const requests = [];
  n.native.prepareHealth = async ({ ticket, scopeKey }) => {
    journal = {
      kind: "healthy",
      scopeKey,
      releaseId: ticket.releaseId,
      id: ticket.id,
      generation: ticket.generation,
      bootId: "native-boot",
      status: "pending",
    };
  };
  n.native.readHealth = async () => (journal ? { ...journal } : null);
  n.native.ackHealth = async () => {
    journal.status = "acknowledged";
  };
  const original = f.options.network;
  const service = await createHarmonyReleaseExecution({
    ...f.options,
    native: n.native,
    credentials: async (context) => {
      if (context.purpose !== "health") return f.options.credentials(context);
      credentials++;
      return {
        audienceId: context.audienceId,
        expiresAt: Date.now() + 60000,
        token: "fresh-health-token-" + credentials,
      };
    },
    network: {
      ...original,
      request: async (request) => {
        if (!request.url.endsWith("/health")) return original.request(request);
        requests.push(request);
        return {
          requestId: request.requestId,
          status: 200,
          headers: { "content-type": "application/json" },
          bodyText: JSON.stringify({
            accepted: requests.length > 1,
            duplicate: false,
          }),
        };
      },
    },
  });
  await service.launch(new AbortController().signal);
  await service.commitNativeHealth();
  await assert.rejects(
    service.flushHealthReports(),
    /health-report-not-acknowledged/,
  );
  assert.equal(
    JSON.parse(await fsp.readFile(await f.comboPath(), "utf8")).state
      .healthOutbox.events.length,
    1,
  );
  await service.flushHealthReports();
  assert.equal(credentials, 2);
  assert.equal(requests.length, 2);
  assert.equal(
    requests[0].headers.Authorization,
    "Bearer fresh-health-token-1",
  );
  assert.equal(
    requests[1].headers.Authorization,
    "Bearer fresh-health-token-2",
  );
  const payload = JSON.parse(requests[1].body);
  assert.equal(payload.outcome, "healthy");
  assert.equal(payload.platform, "harmony");
  assert.equal(requests[1].moduleId, "harmony-release-preparation");
  const final = await fsp.readFile(await f.comboPath(), "utf8");
  assert.equal(JSON.parse(final).state.healthOutbox.events.length, 0);
  assert(!final.includes("fresh-health-token"));
  await service.dispose();
});

test("actual Harmony failed journal settles shared CAS and durable failed event before native realm retirement", async (t) => {
  const f = await actualNativeFixture(t);
  try {
    const loaded = await f.service.launch(new AbortController().signal);
    try {
      await f.service.retire("failure");
    } catch (error) {
      error.message +=
        " diagnostics " +
        JSON.stringify({
          trace: f.trace,
          ledger: f.ledger,
          envelope: JSON.parse(await fsp.readFile(await f.comboPath(), "utf8")),
        });
      throw error;
    }
    const envelope = JSON.parse(
      await fsp.readFile(await f.comboPath(), "utf8"),
    );
    assert.equal(envelope.state.launching, null);
    assert.equal(envelope.state.failureCommit, null);
    assert.equal(f.ledger.failureCommit.id, loaded.ticket.id);
    assert.equal(f.ledger.failureCommit.status, "acknowledged");
    assert.equal(f.ledger.releaseFailures[loaded.ticket.releaseId].count, 1);
    const event = envelope.state.healthOutbox.events.find(
      (event) => event.launchId === loaded.ticket.id,
    );
    assert.equal(event.outcome, "failed");
    assert.equal(event.status, "ready");
    assert(
      f.trace.indexOf("native-failure-ack") <
        f.trace.indexOf("native-reload-worker-ACK"),
    );
  } finally {
    await f.close();
  }
});

test("trusted execution preparation can resolve/install before claim and policy ingress serializes against launch", async (t) => {
  const f = await fixture(t),
    n = nativeDouble(),
    { createHarmonyReleaseExecution } = await execution();
  let resolve;
  n.native.acceptPolicy = async () => {
    await new Promise((r) => {
      resolve = r;
    });
    return { phase: "valid" };
  };
  const service = await createHarmonyReleaseExecution({
    ...f.options,
    native: n.native,
  });
  const accepting = service.acceptPolicy({ signed: "candidate-port" });
  await assert.rejects(
    service.launch(new AbortController().signal),
    /fresh-realm/,
  );
  assert.equal(n.calls.claim, 0);
  resolve();
  await accepting;
  const prepared = await service.synchronize(new AbortController().signal);
  assert.equal(prepared.status, "prepared");
  assert.equal(n.calls.claim, 0);
  const selected = await service.launch(new AbortController().signal);
  assert(selected);
  assert.equal(n.calls.claim, 1);
  await assert.rejects(
    Promise.resolve().then(() => service.acceptPolicy({ signed: "late" })),
    /policy-owner/,
  );
  await service.dispose();
});

test("binary upgrade reconciles a native-proven failure under its signed historical host without executing old incompatible artifacts", async (t) => {
  const f = await fixture(t),
    prep = await f.create();
  await prep.synchronize(new AbortController().signal);
  await prep.dispose();
  const { createHarmonyReleaseExecution } = await execution(),
    n = nativeDouble();
  const old = await createHarmonyReleaseExecution({
    ...f.options,
    native: n.native,
  });
  const loaded = await old.launch(new AbortController().signal);
  await old.dispose().catch(() => {});
  // Preserve a real interrupted shared ticket rather than cancelling it.
  const p = await f.comboPath(),
    saved = JSON.parse(await fsp.readFile(p, "utf8"));
  saved.state.launching = loaded.ticket;
  saved.state.revision=loaded.ticket.revision;
  saved.state.candidate = loaded.ticket.releaseId;
  const domain = await f.security.sha256(
    f.m.canonicalJson({
      domain: "harmony-release-combo-v1",
      scope: f.policy.scope,
    }),
  );
  saved.seal = await f.security.seal(domain, f.m.canonicalJson(saved.state));
  await fsp.writeFile(p, JSON.stringify(saved));
  const native = nativeDouble(),
    proof = {
      kind: "failed",
      scopeKey: await f.security.sha256(f.m.canonicalJson(f.policy.scope)),
      releaseId: loaded.ticket.releaseId,
      id: loaded.ticket.id,
      generation: loaded.ticket.generation,
      bootId: "old-native-boot",
      status: "pending",
    };
  native.native.readFailure = async () => ({ ...proof });
  native.native.ackFailure = async () => {
    proof.status = "acknowledged";
  };
  const changed = structuredClone(f.policy);
  changed.host.runtimeId = "harmony:sha256:" + "e".repeat(64);
  changed.host.basePackageFingerprint = "f".repeat(64);
  const cold = await createHarmonyReleaseExecution({
    ...f.options,
    policy: changed,
    native: native.native,
  });
  await cold.reconcileNativeHealth();
  const settled = JSON.parse(await fsp.readFile(p, "utf8"));
  assert.equal(settled.state.launching, null);
  assert.equal(settled.state.failureCommit, null);
  assert.equal(settled.state.healthOutbox.events[0].outcome, "failed");
  assert.equal(proof.status, "acknowledged");
  assert.equal(await cold.launch(new AbortController().signal), null);
  assert.equal(native.calls.execute, 0);
  await cold.dispose();
});
