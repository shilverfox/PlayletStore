import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  sign,
  verify,
  randomUUID,
} from "node:crypto";
import { NodeModuleStorage } from "../foundation-module-runtime/src/node.ts";
import { canonicalJson } from "../foundation-module-runtime/src/index.ts";
import {
  NativeComboStorage,
  type NativeComboFiles,
} from "./src/native-storage.ts";
import {
  ReleaseRuntime,
  createReleaseValidator,
  createHttpHealthReporter,
  HEALTH_OUTBOX_CAPACITY,
  type ComboState,
  type RuntimeOptions,
  type HealthReporting,
} from "./src/index.ts";
import type {
  HealthCommit,
  HealthCommitAuthority,
} from "./src/health-commit.ts";
import {
  createArtifactManifest,
  validateArtifactManifest,
  assertHostCompatibility,
} from "../module-contracts/artifact-manifest.mjs";
const digest = async (s: string) =>
  createHash("sha256").update(s).digest("hex");
const integrity = {
  seal: async (s: string) =>
    createHmac("sha256", "test-secret").update(s).digest("hex"),
  verify: async (s: string, seal: string) => seal === (await integrity.seal(s)),
};
const scope = {
  appId: "app",
  environment: "production" as const,
  channel: "stable",
};
async function value(revision: number) {
  const state: ComboState = {
    schemaVersion: 1,
    revision,
    maxGeneration: 0,
    decisionReleaseId: null,
    current: null,
    previous: null,
    candidate: null,
    launching: null,
    records: {},
  };
  return { state, seal: await integrity.seal(canonicalJson(state)) };
}
async function fixture(t: any) {
  const root = await mkdtemp(path.join(tmpdir(), "combo-storage-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fs = new NodeModuleStorage(root);
  let seq = 0;
  const held = new Map<string, { release: () => void; done: Promise<void> }>();
  const binding: NativeComboFiles = {
    async acquireModuleLock(name, timeout) {
      assert.ok(name.length <= 64);
      assert.equal(timeout, 30000);
      const token = String(++seq);
      let acquired!: () => void, release!: () => void;
      const ready = new Promise<void>((r) => (acquired = r)),
        wait = new Promise<void>((r) => (release = r));
      const done = fs.withExclusiveLock(async () => {
        acquired();
        await wait;
      });
      held.set(token, { release, done });
      await Promise.race([
        ready,
        done.then(() => {
          throw Error("lock ended");
        }),
      ]);
      return token;
    },
    async releaseModuleLock(token) {
      const lock = held.get(token)!;
      lock.release();
      await lock.done;
      held.delete(token);
    },
    readText: (p) => fs.readText(p),
    writeTextAtomic: (p, v) => fs.writeTextAtomic(p, v),
  };
  const create = () =>
    NativeComboStorage.create(binding, { scope, digest, integrity });
  return { fs, binding, create, held };
}
test("real OS lock/FS: independent adapters race, one CAS wins, restart reads persistent revision", async (t) => {
  const f = await fixture(t);
  const [a, b] = await Promise.all([f.create(), f.create()]);
  assert.match(a.path, /^pointers\/release-combos\/[a-f0-9]{64}\.json$/);
  assert.equal(await a.read(), null);
  const results = await Promise.all([
    a.compareAndSwap(0, await value(1)),
    b.compareAndSwap(0, await value(1)),
  ]);
  assert.deepEqual(results.sort(), [false, true]);
  assert.equal((await (await f.create()).read())?.state.revision, 1);
  assert.equal(f.held.size, 0);
});
test("atomic write failure keeps old bytes and releases lock; retry succeeds", async (t) => {
  const f = await fixture(t),
    a = await f.create();
  await a.compareAndSwap(0, await value(1));
  const before = await f.fs.readText(a.path);
  const write = f.binding.writeTextAtomic;
  f.binding.writeTextAtomic = async () => {
    throw Error("disk full");
  };
  await assert.rejects(a.compareAndSwap(1, await value(2)), /disk full/);
  assert.equal(await f.fs.readText(a.path), before);
  assert.equal(f.held.size, 0);
  f.binding.writeTextAtomic = write;
  assert.equal(await a.compareAndSwap(1, await value(2)), true);
});
test("corrupt JSON and tampered seal fail closed even on revision mismatch", async (t) => {
  const f = await fixture(t),
    a = await f.create();
  for (const text of [
    "garbage",
    JSON.stringify({ ...(await value(1)), seal: "tampered" }),
  ]) {
    await f.fs.writeTextAtomic(a.path, text);
    await assert.rejects(a.read());
    await assert.rejects(a.compareAndSwap(7, await value(8)));
    assert.equal(await f.fs.readText(a.path), text);
    assert.equal(f.held.size, 0);
  }
});
test("scope paths isolate queues; invalid next revision/shape/UTF8 bytes never write", async (t) => {
  const f = await fixture(t),
    a = await f.create();
  const b = await NativeComboStorage.create(f.binding, {
    scope: { ...scope, channel: "beta" },
    digest,
    integrity,
  });
  assert.notEqual(a.path, b.path);
  await a.compareAndSwap(0, await value(1));
  assert.equal(await b.read(), null);
  await assert.rejects(b.compareAndSwap(0, await value(2)));
  const malformed: any = await value(1);
  malformed.state.unexpected = "Bearer secret";
  await assert.rejects(b.compareAndSwap(0, malformed));
  const small = await NativeComboStorage.create(f.binding, {
    scope,
    digest,
    integrity,
    maxBytes: 10,
  });
  await assert.rejects(small.read(), /byte limit/);
  assert.equal(await b.read(), null);
});
test("native read and release protocol errors propagate rather than reporting success", async (t) => {
  const f = await fixture(t),
    a = await f.create();
  f.binding.readText = async () => {
    throw Error("invalidated");
  };
  await assert.rejects(a.read(), /invalidated/);
  assert.equal(f.held.size, 0);
  const release = f.binding.releaseModuleLock;
  f.binding.readText = async () => null;
  f.binding.releaseModuleLock = async (token) => {
    await release(token);
    throw Error("release failed");
  };
  await assert.rejects(a.read(), /release failed/);
});

// These tests use the production NativeComboStorage adapter, actual fsync/rename
// and Python flock bridge. The native health producer is an explicit FS fixture,
// not evidence of device Boot/Keychain implementation.
async function healthFixture(t: any, cut: string, reporting = false) {
  const f = await fixture(t),
    storage = await f.create();
  const host = {
    platform: "android" as const,
    engineId: "hermes-test",
    bundleFormat: "metro-js" as const,
    runtimeId: `android:sha256:${"a".repeat(64)}`,
    runtimeScope: "build-inputs" as const,
    basePackageFingerprint: "b".repeat(64),
    sdkCapabilities: [],
    sdkVersion: "1.0.0",
    osApi: 34,
  };
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const signature = (payload: unknown) => ({
    algorithm: "ecdsa-p256-sha256" as const,
    keyId: "trusted",
    value: sign(
      "sha256",
      Buffer.from(canonicalJson(payload)),
      keys.privateKey,
    ).toString("base64"),
  });
  const verifier = {
    verify: async ({ payload, signature: s }: any) =>
      s.keyId === "trusted" &&
      verify(
        "sha256",
        Buffer.from(payload),
        keys.publicKey,
        Buffer.from(s.value, "base64"),
      ),
  };
  const envelopes: import("../foundation-module-runtime/src/index.ts").SignedArtifact[] =
    [];
  for (const moduleId of ["a", "b"]) {
    const dir = path.join(f.fs.root, `source-${moduleId}`);
    await mkdir(dir);
    await writeFile(
      path.join(dir, "entry.js"),
      `export const module='${moduleId}';`,
    );
    const { sdkVersion, osApi, ...metadata } = host;
    const manifest = createArtifactManifest(dir, {
      ...metadata,
      moduleId,
      moduleVersion: "1.0.0",
      buildId: "build",
      sdkVersionRange: "^1.0.0",
      routes: ["App"],
      entry: "entry.js",
      dependencies: moduleId === "b" ? { a: "1.0.0" } : {},
    });
    envelopes.push({ manifest, signature: signature(manifest) });
  }
  const validator = createReleaseValidator({
    scope,
    host,
    digest,
    releaseVerifier: verifier,
    artifactVerifier: verifier,
    trustedOrigins: ["https://release.example"],
    validateManifest: (m, h) => {
      const result = validateArtifactManifest(m);
      assertHostCompatibility(result, h);
      return result;
    },
  });
  async function decision(generation: number, buildSource: string) {
    const spec = {
      schemaVersion: 1,
      buildSource,
      variants: {
        android: {
          runtimeId: host.runtimeId,
          host,
          artifacts: Object.fromEntries(
            envelopes.map((a) => [a.manifest.moduleId, a.manifest.artifactId]),
          ),
        },
      },
    };
    const releaseId = `r-${await digest(canonicalJson(spec))}`;
    const issuedAt = Date.now();
    const payload = {
      schemaVersion: 1,
      ...scope,
      generation,
      releaseId,
      platform: "android",
      runtimeId: host.runtimeId,
      spec,
      releaseSignature: signature({
        schemaVersion: 1,
        appId: scope.appId,
        environment: scope.environment,
        releaseId,
        spec,
      }),
      issuedAt,
      expiresAt: issuedAt + 300000,
      artifacts: envelopes.map((a) => ({
        ...a,
        baseUrl: `https://release.example/v1/blobs/app/${a.manifest.artifactId}`,
        headers: { Authorization: "Bearer fixture-download-only" },
      })),
    };
    return { payload, signature: signature(payload) };
  }
  let realmClaims = 0,
    nativePrepares = 0;
  const options: RuntimeOptions = {
    validator,
    storage,
    integrity,
    id: randomUUID,
    claimFreshRealm: async () => {
      realmClaims++;
      return randomUUID();
    },
    installArtifact: async (a) =>
      f.fs.withExclusiveLock(async () => {
        const stage = await f.fs.createStage(
          `release/${a.manifest.moduleId}`,
          a.manifest.artifactId,
        );
        for (const file of a.manifest.files) {
          const destination = await f.fs.resolve(
            await f.fs.fileHandle(stage, file.path),
          );
          await mkdir(path.dirname(destination), { recursive: true });
          await writeFile(
            destination,
            await readFile(
              path.join(f.fs.root, `source-${a.manifest.moduleId}`, file.path),
            ),
          );
        }
        await f.fs.writeManifest(stage, a);
        await f.fs.commitStage(
          stage,
          `release/${a.manifest.moduleId}`,
          a.manifest.artifactId,
        );
      }),
    verifyInstalled: async (a) =>
      f.fs.withExclusiveLock(async () => {
        const handle = await f.fs.installedHandle(
          `release/${a.manifest.moduleId}`,
          a.manifest.artifactId,
        );
        assert.equal(
          canonicalJson(await f.fs.readManifest(handle)),
          canonicalJson(a),
        );
        await f.fs.verifyInventory(handle, a);
      }),
  };
  const baseline = new ReleaseRuntime(options);
  await baseline.prepare(
    await decision(4, "ci/baseline"),
    new AbortController().signal,
  );
  const old = (await baseline.beginLaunch())!;
  await baseline.markHealthy(old.ticket, ["a", "b"]);
  let inject = true;
  const journal = "pointers/native-health-fixture.json";
  const readProof = async (): Promise<HealthCommit | null> => {
    const raw = await f.fs.readText(journal);
    return raw === null ? null : JSON.parse(raw);
  };
  const authority: HealthCommitAuthority = {
    scopeKey: await digest(canonicalJson(scope)),
    read: readProof,
    prepare: async (ticket) => {
      nativePrepares++;
      await f.fs.writeTextAtomic(
        journal,
        JSON.stringify({
          kind: "healthy",
          scopeKey: authority.scopeKey,
          id: ticket.id,
          releaseId: ticket.releaseId,
          generation: ticket.generation,
          bootId: "native-origin-boot",
          status: "pending",
        }),
      );
      if (inject && cut === "native-first")
        throw Error("cut-after-native-prepare");
    },
    ack: async (proof) => {
      const state = (await (await f.create()).read())!.state;
      assert.equal(state.current, proof.releaseId);
      assert.equal(state.launching, null);
      assert.equal(state.healthCommit?.id, proof.id);
      assert.equal(state.healthCommit?.status, "pending");
      if (inject && cut === "shared-marker")
        throw Error("cut-before-native-ack");
      await f.fs.writeTextAtomic(
        journal,
        JSON.stringify({ ...proof, status: "acknowledged" }),
      );
    },
  };
  const write = f.binding.writeTextAtomic;
  f.binding.writeTextAtomic = async (p, raw) => {
    if (
      inject &&
      cut === "native-ack" &&
      p === storage.path &&
      JSON.parse(raw).state.healthCommit === null
    )
      throw Error("cut-after-native-ack");
    await write(p, raw);
  };
  const healthReporting: HealthReporting = {
    scope,
    installationId: "fixture-installation",
  };
  const runtimeOptions = {
    ...options,
    healthCommit: authority,
    ...(reporting ? { healthReporting } : {}),
  };
  const runtime = new ReleaseRuntime(runtimeOptions);
  await runtime.prepare(
    await decision(5, "ci/candidate"),
    new AbortController().signal,
  );
  const launch = (await runtime.beginLaunch())!;
  return {
    ...f,
    storage,
    runtime,
    launch,
    old,
    authority,
    readProof,
    runtimeOptions,
    healthReporting,
    envelopes,
    host,
    keys,
    decision,
    counts: () => ({ realmClaims, nativePrepares }),
    fresh: async () =>
      new ReleaseRuntime({
        ...runtimeOptions,
        storage: await f.create(),
      }),
    disableFault: () => {
      inject = false;
    },
  };
}

for (const cut of ["none", "native-first", "shared-marker", "native-ack"]) {
  test(`NativeComboStorage real FS complete two-module health transaction recovers ${cut}`, async (t) => {
    const f = await healthFixture(t, cut);
    if (cut === "none")
      await f.runtime.markHealthy(f.launch.ticket, ["a", "b"]);
    else
      await assert.rejects(
        f.runtime.markHealthy(f.launch.ticket, ["a", "b"]),
        /cut-/,
      );
    const before = (await f.storage.read())!.state;
    if (cut === "native-first") {
      assert.equal(before.launching?.id, f.launch.ticket.id);
      assert.equal(before.current, f.old.ticket.releaseId);
    }
    if (cut === "shared-marker" || cut === "native-ack")
      assert.equal(before.healthCommit?.id, f.launch.ticket.id);
    if (cut === "native-ack")
      assert.equal((await f.readProof())?.status, "acknowledged");
    f.disableFault();
    const fresh = await f.fresh();
    await fresh.reconcileHealthCommitNow();
    const state = (await (await f.create()).read())!.state;
    assert.equal(state.current, f.launch.ticket.releaseId);
    assert.equal(state.previous, f.old.ticket.releaseId);
    assert.equal(state.maxGeneration, 5);
    assert.equal(state.launching, null);
    assert.equal(state.candidate, null);
    assert.equal(state.healthCommit, null);
    assert.deepEqual(await f.readProof(), {
      kind: "healthy",
      scopeKey: f.authority.scopeKey,
      releaseId: f.launch.ticket.releaseId,
      id: f.launch.ticket.id,
      generation: 5,
      bootId: "native-origin-boot",
      status: "acknowledged",
    });
    const next = (await fresh.beginLaunch())!;
    assert.deepEqual(next.ticket.moduleIds, ["a", "b"]);
    assert.equal(next.ticket.generation, 5);
    await fresh.reconcileHealthCommitNow();
    assert.equal((await f.storage.read())!.state.launching?.id, next.ticket.id);
    assert.equal(f.held.size, 0);
    assert.ok(
      !(await f.fs.readText(f.storage.path))!.includes("fixture-download-only"),
    );
  });
}

test("NativeComboStorage rejects authenticated but mismatched health proofs without touching stored bytes", async (t) => {
  const f = await healthFixture(t, "shared-marker");
  await assert.rejects(
    f.runtime.markHealthy(f.launch.ticket, ["a", "b"]),
    /cut-before/,
  );
  const persisted = await f.fs.readText(f.storage.path),
    base = (await f.storage.read())!.state;
  const patches: Array<[string, (s: any) => void]> = [
    ["scope", (s) => (s.healthCommit.scopeKey = "f".repeat(64))],
    ["release", (s) => (s.healthCommit.releaseId = f.old.ticket.releaseId)],
    ["generation", (s) => (s.healthCommit.generation = 4)],
    ["current", (s) => (s.current = f.old.ticket.releaseId)],
    [
      "launching",
      (s) => (s.launching = { ...f.launch.ticket, revision: s.revision }),
    ],
    [
      "cancellation",
      (s) => {
        const { kind, ...cancellation } = s.healthCommit;
        s.policyCancellation = cancellation;
      },
    ],
    ["kind", (s) => (s.healthCommit.kind = "cancelled")],
    ["status", (s) => (s.healthCommit.status = "discarded")],
    [
      "unsafe generation",
      (s) => (s.healthCommit.generation = Number.MAX_SAFE_INTEGER + 1),
    ],
    ["empty boot", (s) => (s.healthCommit.bootId = "")],
    ["unknown proof", (s) => (s.healthCommit.unexpected = "x")],
    ["unknown state", (s) => (s.unexpected = "x")],
  ];
  for (const [label, patch] of patches) {
    const state = structuredClone(base);
    state.revision++;
    patch(state);
    const next = { state, seal: await integrity.seal(canonicalJson(state)) };
    await assert.rejects(
      f.storage.compareAndSwap(base.revision, next),
      undefined,
      label,
    );
    assert.equal(await f.fs.readText(f.storage.path), persisted, label);
    assert.equal(f.held.size, 0);
    // Reject the same authenticated malformed state on read, not only outgoing CAS.
    await f.fs.writeTextAtomic(f.storage.path, JSON.stringify(next));
    await assert.rejects((await f.create()).read(), undefined, label);
    await f.fs.writeTextAtomic(f.storage.path, persisted!);
  }
});

test("legacy absent health field is byte-preserving on restart; explicit null is compatible", async (t) => {
  const f = await fixture(t),
    storage = await f.create(),
    legacy = await value(1);
  assert.equal(Object.hasOwn(legacy.state, "healthCommit"), false);
  await storage.compareAndSwap(0, legacy);
  const bytes = await f.fs.readText(storage.path);
  assert.deepEqual(await (await f.create()).read(), legacy);
  assert.equal(await f.fs.readText(storage.path), bytes);
  const state = { ...legacy.state, revision: 2, healthCommit: null };
  assert.equal(
    await storage.compareAndSwap(1, {
      state,
      seal: await integrity.seal(canonicalJson(state)),
    }),
    true,
  );
  assert.equal((await (await f.create()).read())?.state.healthCommit, null);
});

for (const cut of ["none", "native-first", "shared-marker", "native-ack"]) {
  test(`durable outbox exact native ACK barrier and restart: ${cut}`, async (t) => {
    const f = await healthFixture(t, cut, true);
    let sends = 0;
    f.healthReporting.send = async () => {
      sends++;
      return { accepted: true, duplicate: false };
    };
    if (cut === "none")
      await f.runtime.markHealthy(f.launch.ticket, ["a", "b"]);
    else
      await assert.rejects(
        f.runtime.markHealthy(f.launch.ticket, ["a", "b"]),
        /cut-/,
      );
    const before = await f.runtime.snapshot();
    if (cut === "native-first") assert.equal(before.healthOutbox, undefined);
    if (cut === "shared-marker" || cut === "native-ack")
      assert.equal(before.healthOutbox?.events[0].status, "awaiting-native");
    if (cut !== "none") {
      assert.equal((await f.runtime.flushHealthReports()).deferred, true);
      assert.equal(sends, 0);
    }
    f.disableFault();
    const cold = await f.fresh();
    await cold.reconcileHealthCommitNow();
    const ready = await cold.snapshot(),
      event = ready.healthOutbox!.events[0];
    assert.equal(ready.healthCommit, null);
    assert.equal(event.status, "ready");
    assert.equal(event.launchId, f.launch.ticket.id);
    assert.equal(event.releaseId, f.launch.ticket.releaseId);
    assert.equal(event.generation, 5);
    assert.equal(event.bootId, "native-origin-boot");
    assert.equal(ready.healthOutbox!.scopeKey, f.authority.scopeKey);
    assert.equal(ready.healthOutbox!.installationId, "fixture-installation");
    const flushed = await cold.flushHealthReports();
    assert.equal(flushed.acknowledged, 1);
    assert.equal(flushed.pending, 0);
    assert.equal(sends, 1);
    assert.deepEqual(
      (await (await f.fresh()).snapshot()).healthOutbox?.events,
      [],
    );
  });
}

test("legacy pending native/shared journals gain the same durable event when reporting is enabled after upgrade", async (t) => {
  for (const cut of ["native-first", "shared-marker", "native-ack"]) {
    const f = await healthFixture(t, cut);
    await assert.rejects(f.runtime.markHealthy(f.launch.ticket, ["a", "b"]));
    f.disableFault();
    const upgraded = new ReleaseRuntime({
      ...f.runtimeOptions,
      storage: await f.create(),
      healthReporting: f.healthReporting,
    });
    await upgraded.reconcileHealthCommitNow();
    const snapshot = await upgraded.snapshot();
    assert.equal(snapshot.healthCommit, null);
    assert.equal(snapshot.healthOutbox?.events[0].status, "ready");
    assert.equal(snapshot.healthOutbox?.events[0].launchId, f.launch.ticket.id);
    assert.deepEqual(await upgraded.flushHealthReports(), {
      acknowledged: 0,
      pending: 1,
      configured: false,
      deferred: false,
    });
  }
});

test("outbox capacity fails before native acceptance; pending combinations survive prune and identity changes fail closed", async (t) => {
  const f = await healthFixture(t, "none", true);
  await f.runtime.markHealthy(f.launch.ticket, ["a", "b"]);
  // Seed authenticated public fixtures to exercise the actual sealed storage quota
  // without executing 32 synthetic launches. No native acceptance is fabricated.
  let saved = (await f.storage.read())!;
  const state = structuredClone(saved.state);
  const sample = state.healthOutbox!.events[0];
  state.healthOutbox!.events = Array.from(
    { length: HEALTH_OUTBOX_CAPACITY },
    (_, i) => ({ ...sample, launchId: `retained-${i}` }),
  );
  state.revision++;
  await f.storage.compareAndSwap(saved.state.revision, {
    state,
    seal: await integrity.seal(canonicalJson(state)),
  });
  const oldProof = await f.readProof(),
    bytes = await f.fs.readText(f.storage.path);
  const counts = f.counts();
  const cold = await f.fresh();
  await assert.rejects(cold.beginLaunch(), { code: "health-outbox-full" });
  await assert.rejects(
    cold.prepare(await f.decision(6, "ci/full"), new AbortController().signal),
    { code: "health-outbox-full" },
  );
  assert.deepEqual(await f.readProof(), oldProof);
  assert.equal(await f.fs.readText(f.storage.path), bytes);
  assert.deepEqual(
    f.counts(),
    counts,
    "full queue consumes zero realms and invokes zero native prepare",
  );
  for (const context of [
    undefined,
    { ...f.healthReporting, installationId: "another-installation" },
    { ...f.healthReporting, scope: { ...scope, channel: "beta" } },
  ]) {
    await assert.rejects(
      new ReleaseRuntime({
        ...f.runtimeOptions,
        healthReporting: context,
      }).snapshot(),
      { code: "health-outbox-context-mismatch" },
    );
  }
  // A new combination must not prune an older unreported combination, even after
  // both current and previous have advanced past it.
  saved = (await f.storage.read())!;
  saved.state.healthOutbox!.events = [sample];
  saved.state.revision++;
  await f.storage.compareAndSwap(saved.state.revision - 1, {
    state: saved.state,
    seal: await integrity.seal(canonicalJson(saved.state)),
  });
  for (let gen = 6; gen <= 8; gen++) {
    const next = await f.fresh();
    await next.prepare(
      await f.decision(gen, `ci/${gen}`),
      new AbortController().signal,
    );
    const launch = (await next.beginLaunch())!;
    await next.markHealthy(launch.ticket, ["a", "b"]);
  }
  const retained = await (await f.fresh()).snapshot();
  assert.ok(retained.records[f.launch.ticket.releaseId]);
  assert.equal(retained.healthOutbox!.events.length, 4);
  assert.notEqual(retained.current, f.launch.ticket.releaseId);
  assert.notEqual(retained.previous, f.launch.ticket.releaseId);
  f.healthReporting.send = async () => ({ accepted: true, duplicate: false });
  await (await f.fresh()).flushHealthReports();
  assert.equal(
    (await (await f.fresh()).snapshot()).records[f.launch.ticket.releaseId],
    undefined,
  );
});

test("outbox refuses malformed ACK, missing credential provider and corrupted authenticated queue without deleting events", async (t) => {
  const f = await healthFixture(t, "none", true);
  await f.runtime.markHealthy(f.launch.ticket, ["a", "b"]);
  const original = await f.fs.readText(f.storage.path);
  for (const ack of [
    { accepted: false, duplicate: false },
    { accepted: true },
    { accepted: true, duplicate: false, secret: "x" },
    undefined,
  ]) {
    f.healthReporting.send = async () => ack as any;
    await assert.rejects(f.runtime.flushHealthReports());
    assert.equal(await f.fs.readText(f.storage.path), original);
  }
  f.healthReporting.send = createHttpHealthReporter({
    origin: "https://release.example",
    credentialProvider: async () => null,
  });
  await assert.rejects(f.runtime.flushHealthReports(), {
    code: "health-report-credential-unavailable",
  });
  assert.equal(await f.fs.readText(f.storage.path), original);
  const base = (await f.storage.read())!.state;
  for (const patch of [
    (s: any) => (s.healthOutbox.installationId = ""),
    (s: any) => (s.healthOutbox.scopeKey = "f".repeat(64)),
    (s: any) => (s.healthOutbox.events[0].status = "awaiting-native"),
    (s: any) => (s.healthOutbox.events[0].secret = "Bearer x"),
    (s: any) => s.healthOutbox.events.push(s.healthOutbox.events[0]),
    (s: any) => delete s.records[s.healthOutbox.events[0].releaseId],
  ]) {
    const state = structuredClone(base);
    state.revision++;
    patch(state);
    await assert.rejects(
      f.storage.compareAndSwap(base.revision, {
        state,
        seal: await integrity.seal(canonicalJson(state)),
      }),
    );
    assert.equal(await f.fs.readText(f.storage.path), original);
  }
});

test("native ACK returning without an exact durable acknowledged readback cannot release an event", async (t) => {
  const f = await healthFixture(t, "none", true),
    ack = f.authority.ack;
  let sends = 0;
  f.healthReporting.send = async () => {
    sends++;
    return { accepted: true, duplicate: false };
  };
  f.authority.ack = async () => {};
  await assert.rejects(f.runtime.markHealthy(f.launch.ticket, ["a", "b"]), {
    code: "health-native-ack-unconfirmed",
  });
  const pending = await f.runtime.snapshot();
  assert.equal(pending.healthCommit?.id, f.launch.ticket.id);
  assert.equal(pending.healthOutbox!.events[0].status, "awaiting-native");
  assert.equal((await f.runtime.flushHealthReports()).deferred, true);
  assert.equal(sends, 0);
  f.authority.ack = ack;
  const cold = await f.fresh();
  await cold.reconcileHealthCommitNow();
  assert.equal((await cold.flushHealthReports()).acknowledged, 1);
  assert.equal(sends, 1);
});

test("an already accepted native-first fact with a full legacy backlog remains blocked and is never discarded", async (t) => {
  const f = await healthFixture(t, "native-first", true);
  await assert.rejects(
    f.runtime.markHealthy(f.launch.ticket, ["a", "b"]),
    /cut-after-native/,
  );
  f.disableFault();
  const saved = (await f.storage.read())!,
    state = structuredClone(saved.state);
  state.healthOutbox = {
    scope,
    scopeKey: f.authority.scopeKey,
    installationId: "fixture-installation",
    events: Array.from({ length: HEALTH_OUTBOX_CAPACITY }, (_, i) => ({
      launchId: `old-accepted-${i}`,
      releaseId: f.old.ticket.releaseId,
      generation: 4,
      platform: "android",
      bootId: "old-boot",
      status: "ready",
    })),
  };
  state.revision++;
  state.launching!.revision = state.revision;
  await f.storage.compareAndSwap(saved.state.revision, {
    state,
    seal: await integrity.seal(canonicalJson(state)),
  });
  const bytes = await f.fs.readText(f.storage.path),
    proof = await f.readProof(),
    counts = f.counts();
  const cold = await f.fresh();
  await assert.rejects(cold.reconcileHealthCommitNow(), {
    code: "health-outbox-full",
  });
  assert.equal(await f.fs.readText(f.storage.path), bytes);
  assert.deepEqual(await f.readProof(), proof);
  assert.deepEqual(f.counts(), counts);
  const retained = await cold.snapshot();
  assert.equal(retained.launching?.id, f.launch.ticket.id);
  assert.ok(retained.records[f.old.ticket.releaseId]);
  assert.ok(retained.records[f.launch.ticket.releaseId]);
  assert.equal(retained.healthOutbox!.events.length, HEALTH_OUTBOX_CAPACITY);
});

test("full queue still finalizes its already reserved 32nd native fact before rejecting new realm admission", async (t) => {
  const f = await healthFixture(t, "shared-marker", true);
  await assert.rejects(f.runtime.markHealthy(f.launch.ticket, ["a", "b"]));
  f.disableFault();
  const saved = (await f.storage.read())!,
    state = structuredClone(saved.state);
  state.healthOutbox!.events = [
    ...Array.from({ length: HEALTH_OUTBOX_CAPACITY - 1 }, (_, i) => ({
      launchId: `prior-ready-${i}`,
      releaseId: f.old.ticket.releaseId,
      generation: 4,
      platform: "android" as const,
      bootId: "old-boot",
      status: "ready" as const,
    })),
    state.healthOutbox!.events[0],
  ];
  state.revision++;
  await f.storage.compareAndSwap(saved.state.revision, {
    state,
    seal: await integrity.seal(canonicalJson(state)),
  });
  const counts = f.counts(),
    cold = await f.fresh();
  await assert.rejects(cold.beginLaunch(), { code: "health-outbox-full" });
  assert.deepEqual(f.counts(), counts);
  assert.equal((await f.readProof())?.status, "acknowledged");
  const final = await cold.snapshot();
  assert.equal(final.healthCommit, null);
  assert.equal(final.launching, null);
  assert.equal(final.healthOutbox!.events.length, HEALTH_OUTBOX_CAPACITY);
  assert.ok(
    final.healthOutbox!.events.every((event) => event.status === "ready"),
  );
  f.healthReporting.send = async () => ({ accepted: true, duplicate: false });
  assert.equal((await cold.flushHealthReports()).pending, 0);
});

test("real HTTP/SQLite outbox retry survives server restart, lost response, failed local removal and competing launch", async (t) => {
  const f = await healthFixture(t, "none", true);
  const http = await import("node:http"),
    { createReleaseService } =
      await import("../../services/release-api/service.mjs");
  const { DatabaseSync } = await import("node:sqlite");
  const probe = http.createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const port = (probe.address() as import("node:net").AddressInfo).port;
  await new Promise<void>((r) => probe.close(() => r()));
  const origin = `http://127.0.0.1:${port}`,
    prefix = "/v1/apps/app/environments/production";
  const bootstrap = randomUUID() + randomUUID(),
    config = {
      dataDirectory: path.join(f.fs.root, "service-data"),
      bootstrapToken: bootstrap,
      publicOrigin: origin,
      allowHttp: true,
      artifactKeys: {
        app: {
          trusted: f.keys.publicKey.export({ type: "spki", format: "pem" }),
        },
      },
      signingPrivateKey: f.keys.privateKey.export({
        type: "pkcs8",
        format: "pem",
      }),
      signingKeyId: "trusted",
    };
  let service = await createReleaseService(config);
  await new Promise<void>((r) => service.server.listen(port, "127.0.0.1", r));
  t.after(async () => service.close());
  async function request(route: string, value: unknown, method = "POST") {
    const response = await fetch(origin + route, {
      method,
      headers: {
        Authorization: `Bearer ${bootstrap}`,
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
      },
      body: JSON.stringify(value),
    });
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result as any;
  }
  await request("/v1/apps", {
    appId: "app",
    displayName: "Synthetic outbox integration",
  });
  for (const artifact of f.envelopes) {
    await request(prefix + "/modules", {
      moduleId: artifact.manifest.moduleId,
      displayName: artifact.manifest.moduleId,
    });
    const { uploadId } = await request(prefix + "/uploads", artifact);
    for (const file of artifact.manifest.files) {
      const response = await fetch(
        origin + prefix + `/uploads/${uploadId}/file`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${bootstrap}`,
            "Content-Type": "application/octet-stream",
            "X-Artifact-Path": file.path,
          },
          body: await readFile(
            path.join(
              f.fs.root,
              `source-${artifact.manifest.moduleId}`,
              file.path,
            ),
          ),
        },
      );
      assert.equal(response.status, 200, await response.text());
    }
    await request(prefix + `/uploads/${uploadId}/complete`, {});
    for (const kind of ["simulator", "device"])
      await request(
        prefix + `/artifacts/${artifact.manifest.artifactId}/gate`,
        {
          kind,
          status: "passed",
          evidence: "synthetic-http-only-not-device-evidence",
          buildId: artifact.manifest.buildId,
        },
        "PUT",
      );
  }
  const spec = (await f.decision(5, "ci/candidate")).payload.spec;
  const published = await request(prefix + "/releases", spec);
  assert.equal(published.releaseId, f.launch.ticket.releaseId);
  await request(prefix + `/releases/${published.releaseId}/publish`, {});
  for (let expectedGeneration = 0; expectedGeneration < 5; expectedGeneration++)
    await request(prefix + "/channels/stable/promote", {
      expectedGeneration,
      releaseId: published.releaseId,
      rolloutBps: 10000,
    });
  let credential = (
    await request(prefix + "/credentials", {
      label: "test-only",
      role: "client",
      ttlMs: 3600000,
    })
  ).token;
  let providerCalls = 0,
    loseResponse = true;
  const replies: boolean[] = [];
  f.healthReporting.send = createHttpHealthReporter({
    origin,
    allowLoopbackHttp: true,
    credentialProvider: async (context) => {
      providerCalls++;
      assert.equal(context.installationId, "fixture-installation");
      return credential;
    },
    fetch: async (...args: Parameters<typeof fetch>) => {
      const response = await fetch(...args);
      if (loseResponse) {
        await response.arrayBuffer();
        throw Error("lost-after-server-commit");
      }
      const data = await response.clone().json();
      if (response.ok) replies.push((data as any).duplicate);
      return response;
    },
  });
  await f.runtime.markHealthy(f.launch.ticket, ["a", "b"]);
  const { spawn } = await import("node:child_process"),
    { fileURLToPath } = await import("node:url");
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(
        new URL("./test-fixtures/health-outbox-crash.mjs", import.meta.url),
      ),
    ],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  let childOutput = "",
    childError = "";
  const childTimeout = setTimeout(() => child.kill("SIGKILL"), 10000);
  t.after(() => {
    clearTimeout(childTimeout);
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
  });
  child.stdout.on("data", (b) => (childOutput += b));
  child.stderr.on("data", (b) => (childError += b));
  const killed = new Promise<{ code: number | null; signal: string | null }>(
    (resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code, signal) => {
        clearTimeout(childTimeout);
        resolve({ code, signal });
      });
    },
  );
  child.stdin.end(
    JSON.stringify({
      directory: f.fs.root,
      origin,
      credential,
      scope,
      scopeKey: f.authority.scopeKey,
      installationId: "fixture-installation",
    }),
  );
  assert.deepEqual(await killed, { code: null, signal: "SIGKILL" }, childError);
  assert.equal(childOutput, "server-ack-received\n");
  assert.equal(
    (await (await f.fresh()).snapshot()).healthOutbox!.events.length,
    1,
  );
  await assert.rejects(
    f.runtime.flushHealthReports(),
    /lost-after-server-commit/,
  );
  assert.equal((await f.runtime.snapshot()).healthOutbox!.events.length, 1);
  await service.close();
  await assert.rejects(f.runtime.flushHealthReports());
  assert.equal(
    (await f.runtime.snapshot()).healthOutbox!.events.length,
    1,
    "offline transport preserves the pending event",
  );
  service = await createReleaseService(config);
  await new Promise<void>((r) => service.server.listen(port, "127.0.0.1", r));
  credential = (
    await request(prefix + "/credentials", {
      label: "fresh-after-restart",
      role: "client",
      ttlMs: 3600000,
    })
  ).token;
  loseResponse = false;
  const freshCredential = credential;
  credential = "invalid-test-credential";
  await assert.rejects(f.runtime.flushHealthReports(), {
    code: "health-report-http-rejected",
  });
  assert.equal((await f.runtime.snapshot()).healthOutbox!.events.length, 1);
  credential = freshCredential;
  const write = f.binding.writeTextAtomic;
  let failRemove = true;
  f.binding.writeTextAtomic = async (p, raw) => {
    if (
      p === f.storage.path &&
      failRemove &&
      JSON.parse(raw).state.healthOutbox?.events.length === 0
    )
      throw Error("local-ack-write-failed");
    await write(p, raw);
  };
  const cold = await f.fresh();
  await assert.rejects(cold.flushHealthReports(), /local-ack-write-failed/);
  assert.equal((await cold.snapshot()).healthOutbox!.events.length, 1);
  failRemove = false;
  assert.equal((await cold.flushHealthReports()).acknowledged, 1);
  assert.deepEqual(replies, [true, true]);
  const db = new DatabaseSync(
    path.join(config.dataDirectory, "release.sqlite"),
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM health").get()!.n, 1);
  db.close();
  assert.equal(providerCalls, 5);
  const next = await f.fresh(),
    launch = (await next.beginLaunch())!;
  await next.markHealthy(launch.ticket, ["a", "b"]);
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>((r) => (entered = r)),
    blocked = new Promise<void>((r) => (release = r));
  const send = f.healthReporting.send!;
  f.healthReporting.send = async (report) => {
    const result = await send(report);
    entered();
    await blocked;
    return result;
  };
  const sending = (await f.fresh()).flushHealthReports();
  await started;
  const competing = await f.fresh(),
    newer = (await competing.beginLaunch())!;
  release();
  assert.equal((await sending).deferred, true);
  assert.equal((await competing.snapshot()).launching?.id, newer.ticket.id);
  assert.equal(
    (await competing.snapshot()).healthOutbox!.events[0].launchId,
    launch.ticket.id,
  );
  await competing.markHealthy(newer.ticket, ["a", "b"]);
  f.healthReporting.send = send;
  const final = await (await f.fresh()).flushHealthReports();
  assert.equal(final.acknowledged, 2);
  assert.equal(final.pending, 0);
  const raw = (await f.fs.readText(f.storage.path))!;
  assert.ok(!raw.includes(credential));
  assert.ok(!raw.includes(bootstrap));
});

async function failureFixture(t: any, cut = "none") {
  const f = await healthFixture(t, "none");
  await f.runtime.markFailed(f.launch.ticket);
  const journal = "pointers/native-failure-fixture.json";
  let inject = true;
  const readProof = async (): Promise<
    import("./src/index.ts").FailureCommit | null
  > => {
    const raw = await f.fs.readText(journal);
    return raw === null ? null : JSON.parse(raw);
  };
  const authority: import("./src/index.ts").FailureCommitAuthority = {
    scopeKey: f.authority.scopeKey,
    read: readProof,
    prepare: async (ticket) => {
      await f.fs.writeTextAtomic(
        journal,
        JSON.stringify({
          kind: "failed",
          scopeKey: f.authority.scopeKey,
          id: ticket.id,
          releaseId: ticket.releaseId,
          generation: ticket.generation,
          bootId: "native-failure-boot",
          status: "pending",
        }),
      );
      if (inject && cut === "native-first")
        throw Error("cut-after-failure-prepare");
    },
    ack: async (proof) => {
      const state = (await f.storage.read())!.state;
      assert.equal(state.current, f.old.ticket.releaseId);
      assert.equal(state.launching, null);
      assert.equal(state.failureCommit?.id, proof.id);
      assert.equal(state.healthOutbox?.events[0]?.status, "awaiting-native");
      if (inject && cut === "shared-marker")
        throw Error("cut-before-failure-ack");
      await f.fs.writeTextAtomic(
        journal,
        JSON.stringify({ ...proof, status: "acknowledged" }),
      );
    },
  };
  const write = f.binding.writeTextAtomic;
  f.binding.writeTextAtomic = async (p, text) => {
    if (
      inject &&
      cut === "native-ack" &&
      p === f.storage.path &&
      JSON.parse(text).state.failureCommit === null
    )
      throw Error("cut-after-failure-ack");
    await write(p, text);
  };
  const options = {
    ...f.runtimeOptions,
    failureCommit: authority,
    healthReporting: f.healthReporting,
  };
  const runtime = new ReleaseRuntime(options);
  await runtime.prepare(
    await f.decision(6, "ci/failed-candidate"),
    new AbortController().signal,
  );
  const launch = (await runtime.beginLaunch())!;
  return {
    ...f,
    runtime,
    launch,
    authority,
    readProof,
    options,
    disableFault: () => {
      inject = false;
    },
    fresh: async () =>
      new ReleaseRuntime({ ...options, storage: await f.create() }),
  };
}

for (const cut of ["none", "native-first", "shared-marker", "native-ack"]) {
  test(`NativeComboStorage durable failed outcome survives ${cut} without executing failed bytes`, async (t) => {
    const f = await failureFixture(t, cut);
    if (cut === "none") await f.runtime.markFailed(f.launch.ticket);
    else await assert.rejects(f.runtime.markFailed(f.launch.ticket), /cut-/);
    const before = (await f.storage.read())!.state;
    if (cut === "native-first")
      assert.equal(before.launching?.id, f.launch.ticket.id);
    if (cut === "shared-marker" || cut === "native-ack")
      assert.equal(before.failureCommit?.id, f.launch.ticket.id);
    f.disableFault();
    const fresh = new ReleaseRuntime({
      ...f.options,
      storage: await f.create(),
      verifyInstalled: async () => {
        throw Error("failed bytes are not executable");
      },
    });
    await fresh.reconcileHealthCommitNow();
    const state = (await f.storage.read())!.state;
    assert.equal(state.current, f.old.ticket.releaseId);
    assert.equal(state.candidate, null);
    assert.equal(state.launching, null);
    assert.equal(state.failureCommit, null);
    assert.equal((await f.readProof())?.status, "acknowledged");
    assert.equal(state.healthOutbox?.events.length, 1);
    assert.equal(state.healthOutbox?.events[0]?.outcome, "failed");
    assert.equal(state.healthOutbox?.events[0]?.status, "ready");
    const raw = await f.fs.readText(f.storage.path);
    await fresh.reconcileHealthCommitNow();
    assert.equal(
      await f.fs.readText(f.storage.path),
      raw,
      "retained ACK must be a byte-preserving no-op",
    );
    assert.equal(
      (await fresh.flushHealthReports()).pending,
      1,
      "offline transport must retain failed event",
    );
  });
}

test("native failure recorded before markFailed does not consume its own launch ticket", async (t) => {
  const f = await failureFixture(t);
  await f.authority.prepare(f.launch.ticket);
  await f.runtime.markFailed(f.launch.ticket);
  assert.equal((await f.storage.read())!.state.launching, null);
  await assert.rejects(
    f.runtime.markHealthy(f.launch.ticket, ["a", "b"]),
    /stale-health|outcome-in-progress/,
  );
});

test("no-op native failure prepare cannot claim success or emit telemetry", async (t) => {
  const f = await failureFixture(t);
  f.authority.prepare = async () => {};
  await assert.rejects(
    f.runtime.markFailed(f.launch.ticket),
    /failure-journal-missing/,
  );
  const state = (await f.storage.read())!.state;
  assert.equal(state.launching?.id, f.launch.ticket.id);
  assert.equal(state.current, f.old.ticket.releaseId);
  assert.equal(state.healthOutbox, undefined);
});

test("native failure wrong attempt cannot roll back or publish an event", async (t) => {
  const f = await failureFixture(t);
  const prepare = f.authority.prepare;
  f.authority.prepare = async (ticket) =>
    prepare({ ...ticket, id: "different-attempt" });
  await assert.rejects(
    f.runtime.markFailed(f.launch.ticket),
    /failure-journal-mismatch/,
  );
  assert.equal(
    (await f.storage.read())!.state.launching?.id,
    f.launch.ticket.id,
  );
});

test("retained positive ACK cannot block failed marker cold recovery", async (t) => {
  const f = await failureFixture(t, "shared-marker");
  // This is an earlier native-positive attempt; it must neither promote its
  // release again nor conflict with the new attempt's negative journal.
  await f.fs.writeTextAtomic(
    "pointers/native-health-fixture.json",
    JSON.stringify({
      kind: "healthy",
      scopeKey: f.authority.scopeKey,
      id: f.old.ticket.id,
      releaseId: f.old.ticket.releaseId,
      generation: f.old.ticket.generation,
      bootId: "old-native-boot",
      status: "acknowledged",
    }),
  );
  await assert.rejects(f.runtime.markFailed(f.launch.ticket), /cut-/);
  f.disableFault();
  await (await f.fresh()).reconcileHealthCommitNow();
  assert.equal(
    (await f.storage.read())!.state.healthOutbox?.events[0]?.outcome,
    "failed",
  );
});
