import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash, createHmac, generateKeyPairSync, sign } from "node:crypto";
import { createNativeBoot } from "@foundation/boot";
import type { NativeBootBinding, BootState } from "@foundation/boot";
import {
  createModulePolicyGate,
  ModulePolicyError,
} from "@foundation/module-policy";
import type { Snapshot as ConfigSnapshot } from "@foundation/config";
import { canonical, declaration } from "@foundation/config/schema";
import {
  createArtifactManifest,
  canonicalJson,
} from "../module-contracts/artifact-manifest.mjs";
import {
  NodeModuleStorage,
  nodeSignatureVerifier,
} from "../foundation-module-runtime/src/node.ts";
import type { SignedArtifact } from "@foundation/module-runtime";
import type {
  HealthCommit,
  PolicyCancellation,
  FailureCommit,
} from "./src/index.ts";
import { NativeComboStorage } from "./src/native-storage.ts";
import type { NativeComboFiles } from "./src/native-storage.ts";
import { createReleaseHostController } from "./src/host-controller.ts";
import type {
  ReleaseHostPorts,
  ReleaseHostControllerOptions,
  ReleaseHostLocalRuntime,
} from "./src/host-controller.ts";

const digest = async (text: string) =>
  createHash("sha256").update(text).digest("hex");
const integrity = {
  seal: async (text: string) =>
    createHmac("sha256", "explicit-node-fixture-key")
      .update(text)
      .digest("hex"),
  verify: async (text: string, seal: string) =>
    seal === (await integrity.seal(text)),
};
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

/** Real SDK validator/installer/transactions/policy/crypto with Node filesystem.
 * Native outcome methods below are an explicit model, not device qualification. */
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "release-host-controller-"),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const scope = {
    appId: "fixture-app",
    environment: "staging" as const,
    channel: "stable",
  };
  const host = {
    platform: "android" as const,
    engineId: "hermes-fixture",
    bundleFormat: "metro-js" as const,
    runtimeId: "android:sha256:" + "a".repeat(64),
    runtimeScope: "build-inputs" as const,
    basePackageFingerprint: "b".repeat(64),
    sdkCapabilities: [],
    sdkVersion: "1.0.0",
  };
  const configScope = {
    ...scope,
    platform: host.platform,
    runtimeId: host.runtimeId,
    audienceId: "fixture-audience",
  };
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const signed = (payload: unknown) => ({
    algorithm: "ecdsa-p256-sha256" as const,
    keyId: "fixture-key",
    value: sign(
      "sha256",
      Buffer.from(canonicalJson(payload)),
      keys.privateKey,
    ).toString("base64"),
  });
  const verifier = nodeSignatureVerifier({
    "fixture-key": keys.publicKey
      .export({ type: "spki", format: "pem" })
      .toString(),
  });
  const artifacts: SignedArtifact[] = [];
  const source = new Map<string, Buffer>();
  for (const id of ["demo_a", "demo_b"]) {
    const folder = path.join(root, id);
    await fs.mkdir(folder);
    const bytes = Buffer.from("module " + id);
    await fs.writeFile(path.join(folder, "entry.js"), bytes);
    source.set(id, bytes);
    const { sdkVersion, ...metadata } = host;
    const manifest = createArtifactManifest(folder, {
      ...metadata,
      moduleId: id,
      moduleVersion: "1.0.0",
      buildId: "fixture-build",
      sdkVersionRange: "^1.0.0",
      routes: ["App"],
      entry: "entry.js",
      dependencies: id === "demo_b" ? { demo_a: "1.0.0" } : {},
    });
    artifacts.push({ manifest, signature: signed(manifest) });
  }
  const spec = {
    schemaVersion: 1,
    buildSource: "fixture/1",
    variants: {
      android: {
        runtimeId: host.runtimeId,
        host,
        artifacts: Object.fromEntries(
          artifacts.map((a) => [a.manifest.moduleId, a.manifest.artifactId]),
        ),
      },
    },
  };
  const releaseId = "r-" + (await digest(canonicalJson(spec)));
  const issuedAt = Date.now();
  const payload = {
    schemaVersion: 1,
    ...scope,
    generation: 1,
    releaseId,
    platform: "android",
    runtimeId: host.runtimeId,
    spec,
    releaseSignature: signed({
      schemaVersion: 1,
      appId: scope.appId,
      environment: scope.environment,
      releaseId,
      spec,
    }),
    issuedAt,
    expiresAt: issuedAt + 300_000,
    artifacts: artifacts.map((artifact) => ({
      ...artifact,
      baseUrl:
        "https://release.fixture/v1/blobs/" +
        scope.appId +
        "/" +
        artifact.manifest.artifactId,
      headers: { Authorization: "Bearer fixture-download-secret" },
    })),
  };
  const decision = { payload, signature: signed(payload) };
  const moduleStorage = new NodeModuleStorage(path.join(root, "cache"));
  const held = new Map<string, { release(): void; done: Promise<void> }>();
  let sequence = 0;
  const comboFiles: NativeComboFiles = {
    async acquireModuleLock() {
      const token = "lock-" + ++sequence;
      const ready = deferred<void>(),
        released = deferred<void>();
      const done = moduleStorage.withExclusiveLock(async () => {
        ready.resolve();
        await released.promise;
      });
      held.set(token, { release: () => released.resolve(), done });
      await ready.promise;
      return token;
    },
    async releaseModuleLock(token) {
      const lock = held.get(token);
      assert.ok(lock);
      lock.release();
      await lock.done;
      held.delete(token);
    },
    async readText(relative) {
      const file = await moduleStorage.resolve(relative);
      try {
        return await fs.readFile(file, "utf8");
      } catch (error: any) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },
    async writeTextAtomic(relative, text) {
      const file = await moduleStorage.resolve(relative);
      await fs.mkdir(path.dirname(file), { recursive: true });
      const temporary = file + ".tmp";
      await fs.writeFile(temporary, text);
      await fs.rename(temporary, file);
    },
  };
  const declarationInput = declaration({
    features: {},
    modules: ["demo_a", "demo_b"],
    protectedModules: [],
  });
  let config: ConfigSnapshot = {
    status: "fresh",
    revision: 1,
    features: {},
    disabledModules: [],
    scope: configScope,
    expiresAt: Date.now() + 60_000,
  };
  const policyListeners = new Set<(value: ConfigSnapshot) => void>();
  const parentAbort = new AbortController();
  let clockOffset = 0;
  const policy = await createModulePolicyGate({
    scope: configScope,
    declaration: declarationInput,
    generation: 1,
    signal: parentAbort.signal,
    now: () => Date.now() + clockOffset,
    digest,
    source: {
      scopeKey: await digest(
        canonical({
          domain: "foundation-config-v1",
          scope: configScope,
          declarationSha256: await digest(canonical(declarationInput)),
        }),
      ),
      snapshot: () => config,
      subscribe(fn) {
        policyListeners.add(fn);
        return () => {
          policyListeners.delete(fn);
        };
      },
    },
  });
  t.after(() => policy.dispose());
  const emit = (patch: Partial<ConfigSnapshot>) => {
    config = { ...config, ...patch };
    for (const fn of [...policyListeners]) fn(config);
  };
  const bootState: BootState = {
    schemaVersion: 1,
    revision: 0,
    bootId: "fixture-boot",
    hostFailures: 0,
    hostPending: false,
    recoveryRequired: false,
    blockedReleaseIds: [],
    reason: "normal",
  };
  const scopeKey = await digest(canonicalJson(scope));
  let health: HealthCommit | null = null,
    cancellation: PolicyCancellation | null = null,
    failure: FailureCommit | null = null;
  const calls = {
    realm: 0,
    begin: 0,
    cancel: 0,
    healthPrepare: 0,
    healthAck: 0,
    failurePrepare: 0,
    failureAck: 0,
    downloads: 0,
    reports: 0,
    networkDispose: 0,
    localDispose: 0,
  };
  let online = true,
    current = true,
    unknownBegin = false,
    unknownCancel = false,
    rejectHealth = false,
    rejectReport = false;
  const admissionListeners = new Set<() => void>();
  const bootBinding: NativeBootBinding = {
    getState: async () => ({ ...bootState }),
    markHostReady: async () => ({ ...bootState }),
    beginRelease: async () => ({ ...bootState }),
    beginReleaseScoped: async () => {
      calls.begin++;
      if (unknownBegin) throw Error("reply-lost");
      return { ...bootState };
    },
    getReleaseHealth: async () => health,
    prepareReleaseHealth: async (
      _boot,
      releaseId,
      id,
      generation,
      actualScope,
    ) => {
      calls.healthPrepare++;
      assert.equal(actualScope, scopeKey);
      if (rejectHealth) throw Error("native-proof-rejected");
      health = {
        kind: "healthy",
        scopeKey,
        id,
        releaseId,
        generation,
        bootId: bootState.bootId,
        status: "pending",
      };
      return { ...bootState };
    },
    ackReleaseHealth: async () => {
      calls.healthAck++;
      assert.ok(health);
      health = { ...health, status: "acknowledged" };
      return { ...bootState };
    },
    getPolicyCancellation: async () => cancellation,
    cancelRelease: async (_boot, releaseId, id, generation) => {
      calls.cancel++;
      cancellation = {
        scopeKey,
        releaseId,
        id,
        generation,
        bootId: bootState.bootId,
        status: "pending",
      };
      if (unknownCancel) throw Error("reply-lost");
      return { ...bootState };
    },
    ackPolicyCancellation: async () => {
      assert.ok(cancellation);
      cancellation = { ...cancellation, status: "acknowledged" };
      return { ...bootState };
    },
    markRelease: async () => ({ ...bootState }),
  };
  const network = Object.assign(
    async (request: any, signal: AbortSignal) => {
      if (signal.aborted) throw Error("cancelled");
      assert.match(request.headers.Authorization, /^Bearer a{40}$/);
      if (!online) throw Error("offline");
      if (request.url.endsWith("/resolve"))
        return { status: 200, headers: {}, bodyText: JSON.stringify(decision) };
      assert.ok(request.url.endsWith("/health"));
      calls.reports++;
      if (rejectReport) throw Error("offline-health");
      return {
        status: 200,
        headers: {},
        bodyText: JSON.stringify({ accepted: true, duplicate: false }),
      };
    },
    {
      dispose: async () => {
        calls.networkDispose++;
      },
    },
  );
  const failureCommit = {
    scopeKey,
    read: async () => failure,
    prepare: async (ticket: any) => {
      calls.failurePrepare++;
      failure = {
        kind: "failed",
        scopeKey,
        ...ticket,
        bootId: bootState.bootId,
        status: "pending",
      };
      delete (failure as any).moduleIds;
      delete (failure as any).realmId;
      delete (failure as any).revision;
    },
    ack: async () => {
      calls.failureAck++;
      assert.ok(failure);
      failure = { ...failure, status: "acknowledged" };
    },
  };
  let local: ReleaseHostLocalRuntime<string> = {
    bind: async (manifest, handle) => {
      assert.equal(
        (await moduleStorage.readManifest(handle)).manifest.artifactId,
        manifest.artifactId,
      );
    },
    load: async (specifier) => {
      const id = specifier.split("/")[0]!;
      return {
        default: "component:" + id,
        foundationModuleIdentity: id + ":v1",
      };
    },
    dispose: async () => {
      calls.localDispose++;
    },
  };
  const ports: ReleaseHostPorts<string> = {
    protocolVersion: 3,
    internalHost: false,
    admission: {
      checkpoint() {
        if (!current) throw Error("stale-identity");
      },
      subscribe(fn) {
        admissionListeners.add(fn);
        return () => {
          admissionListeners.delete(fn);
        };
      },
    },
    configuration: {
      scope: () => configScope,
      refresh: async () => {},
      isModuleEnabled: (id) => !config.disabledModules.includes(id),
      policy,
    },
    network,
    credentials: async () => ({
      token: "a".repeat(40),
      expiresAt: Date.now() + 60_000,
    }),
    installationId: "fixture-installation",
    id: () => "fixture-" + ++sequence,
    digest,
    integrity,
    artifactVerifier: verifier,
    releaseVerifier: verifier,
    moduleStorage,
    comboFiles,
    createDownloader: async (context) => ({
      download: async (request) => {
        calls.downloads++;
        assert.equal(request.url, context.grant.url);
        assert.equal(
          context.grant.headers.Authorization,
          "Bearer fixture-download-secret",
        );
        if (request.signal.aborted) throw Error("cancelled");
        const bytes = source.get(context.moduleId)!;
        assert.equal(bytes.length, request.expectedSize);
        const file = await moduleStorage.resolve(request.destinationHandle);
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, bytes);
      },
      dispose: async () => {},
    }),
    boot: createNativeBoot(bootBinding),
    claimFreshRealm: async () => {
      assert.equal(++calls.realm, 1);
      return "fixture-realm";
    },
    failureCommit,
    forLaunch: async () => local,
  };
  const configuration = {
    enabled: true,
    scope,
    origin: "https://release.fixture",
    host,
    declarations: {
      schemaVersion: 1 as const,
      modules: Object.fromEntries(
        ["demo_a", "demo_b"].map((id) => [
          id,
          {
            runtimeIdentity: id + ":v1",
            expose: "./App" as const,
            entryRoute: "App" as const,
            usages: ["release"] as const,
          },
        ]),
      ),
    },
    expectedIdentities: { demo_a: "demo_a:v1", demo_b: "demo_b:v1" },
  };
  const create = (patch: Partial<ReleaseHostControllerOptions<string>> = {}) =>
    createReleaseHostController({ configuration, ports, ...patch });
  const read = async () =>
    (
      await NativeComboStorage.create(comboFiles, { scope, digest, integrity })
    ).read();
  return {
    ports,
    configuration,
    create,
    read,
    calls,
    emit,
    policy,
    advancePolicyClock: (ms: number) => {
      clockOffset += ms;
    },
    local: (value: ReleaseHostLocalRuntime<string>) => {
      local = value;
    },
    invalidate() {
      current = false;
      for (const fn of [...admissionListeners]) fn();
    },
    set(options: {
      online?: boolean;
      unknownBegin?: boolean;
      unknownCancel?: boolean;
      rejectHealth?: boolean;
      rejectReport?: boolean;
    }) {
      if (options.online !== undefined) online = options.online;
      if (options.unknownBegin !== undefined)
        unknownBegin = options.unknownBegin;
      if (options.unknownCancel !== undefined)
        unknownCancel = options.unknownCancel;
      if (options.rejectHealth !== undefined)
        rejectHealth = options.rejectHealth;
      if (options.rejectReport !== undefined)
        rejectReport = options.rejectReport;
    },
  };
}

test("public host controller executes real signed install/combo/policy and only commits after the complete mount set", async (t) => {
  const f = await fixture(t),
    controller = f.create();
  const first = controller.start();
  assert.equal(first, controller.start());
  await first;
  assert.equal(controller.snapshot().status, "rendering");
  assert.equal(controller.canRender(), true);
  assert.equal(f.calls.realm, 1);
  assert.equal(f.calls.downloads, 2);
  assert.equal(f.calls.healthPrepare, 0);
  const [a, b] = controller.snapshot().views;
  assert.ok(a && b);
  await a.handleReady("wrong-identity");
  assert.equal(f.calls.healthPrepare, 0);
  await a.handleReady("demo_a:v1");
  assert.equal(f.calls.healthPrepare, 0);
  await b.handleReady("demo_b:v1");
  assert.equal(controller.snapshot().status, "healthy");
  assert.equal(f.calls.healthPrepare, 1);
  assert.equal(f.calls.healthAck, 1);
  assert.equal((await f.read())!.state.current?.startsWith("r-"), true);
  assert.equal(f.calls.reports, 1);
  await controller.dispose();
  assert.equal(f.calls.cancel, 0);
  assert.equal(f.calls.localDispose, 1);
  assert.equal(f.calls.networkDispose, 1);
});

test("invalidation cancels the exact launch with native proof and rejects late mount callbacks", async (t) => {
  const f = await fixture(t),
    controller = f.create();
  await controller.start();
  const views = controller.snapshot().views;
  f.invalidate();
  await tick();
  await controller.dispose();
  assert.equal(f.calls.cancel, 1);
  assert.equal(f.calls.healthPrepare, 0);
  assert.equal(controller.snapshot().views.length, 0);
  for (const view of views) await view.handleReady(view.moduleId + ":v1");
  assert.equal(f.calls.healthPrepare, 0);
  assert.equal((await f.read())!.state.policyCancellation, null);
});

test("dispose waits for the actual loader after policy cancellation wins its logical race", async (t) => {
  const f = await fixture(t),
    pending = deferred<{ default: string; foundationModuleIdentity: string }>(),
    entered = deferred<void>();
  f.local({
    bind: async () => {},
    load: async () => {
      entered.resolve();
      return pending.promise;
    },
  });
  const controller = f.create(),
    start = controller.start();
  void start.catch(() => {});
  await entered.promise;
  let disposed = false;
  const disposal = controller.dispose().then(() => {
    disposed = true;
  });
  await tick();
  assert.equal(disposed, false);
  pending.resolve({ default: "late", foundationModuleIdentity: "demo_a:v1" });
  await disposal;
  assert.equal(disposed, true);
  assert.equal(f.calls.cancel, 1);
  assert.equal(f.calls.healthPrepare, 0);
});

test("native begin reply loss uses one original ticket cancellation, not another realm or launch", async (t) => {
  const f = await fixture(t);
  f.set({ unknownBegin: true });
  const controller = f.create();
  await assert.rejects(controller.start());
  await controller.dispose();
  assert.equal(f.calls.realm, 1);
  assert.equal(f.calls.begin, 1);
  assert.equal(f.calls.cancel, 1);
  assert.equal(f.calls.healthPrepare, 0);
});

test("native cancellation reply loss remains recovery-required without automatic retry", async (t) => {
  const f = await fixture(t),
    controller = f.create();
  await controller.start();
  f.set({ unknownCancel: true });
  f.invalidate();
  await tick();
  await assert.rejects(controller.dispose(), /recovery-required/);
  assert.equal(f.calls.cancel, 1);
  assert.equal(controller.snapshot().recoveryRequired, true);
});

test("a mounted JS readiness callback cannot substitute for rejected native health evidence", async (t) => {
  const f = await fixture(t),
    controller = f.create();
  await controller.start();
  f.set({ rejectHealth: true });
  for (const view of controller.snapshot().views.slice(0, 1))
    await view.handleReady(view.moduleId + ":v1");
  const last = controller.snapshot().views.at(-1)!;
  await assert.rejects(last.handleReady(last.moduleId + ":v1"));
  assert.equal(f.calls.healthAck, 0);
  assert.equal(controller.snapshot().recoveryRequired, true);
  assert.equal((await f.read())!.state.current, null);
  await assert.rejects(controller.dispose());
  assert.equal(f.calls.begin, 1);
});

test("render failure uses the real configured failed authority and preserves an offline failed outbox fact", async (t) => {
  const f = await fixture(t),
    controller = f.create();
  await controller.start();
  f.set({ rejectReport: true });
  await controller.fail(Error("renderer fault"));
  assert.equal(f.calls.failurePrepare, 1);
  assert.equal(f.calls.failureAck, 1);
  assert.equal(f.calls.healthPrepare, 0);
  const state = (await f.read())!.state;
  assert.equal(state.healthOutbox!.events[0]!.outcome, "failed");
  assert.equal(state.failureCommit, null);
  await controller.dispose();
  assert.equal(f.calls.cancel, 0);
});

test("protocol 3 missing failure ports and noninternal observers or HTTP reject before IO", async (t) => {
  const f = await fixture(t);
  const { failureCommit: _removed, ...withoutFailure } = f.ports;
  assert.throws(
    () => f.create({ ports: withoutFailure }),
    /failure-authority-unavailable/,
  );
  assert.throws(
    () => f.create({ observers: { cancelImmediatelyAfterBegin: true } }),
    /not-internal/,
  );
  assert.throws(
    () =>
      f.create({
        configuration: {
          ...f.configuration,
          origin: "http://localhost",
          allowHttp: true,
        },
      }),
    /origin-rejected/,
  );
  assert.equal(f.calls.begin, 0);
  assert.equal(f.calls.downloads, 0);
});

test("internal cancellation observers run only around an actual native cancellation fact", async (t) => {
  const f = await fixture(t),
    order: string[] = [];
  const controller = f.create({
    ports: { ...f.ports, internalHost: true },
    observers: {
      cancelImmediatelyAfterBegin: true,
      afterNativeCancel: async () => {
        assert.equal(f.calls.cancel, 1);
        order.push("native");
      },
      afterCancelled: async () => {
        assert.equal((await f.read())!.state.launching, null);
        order.push("shared");
      },
    },
  });
  await controller.start();
  assert.deepEqual(order, ["native", "shared"]);
  assert.equal(controller.snapshot().views.length, 0);
  assert.equal(f.calls.healthPrepare, 0);
  await controller.dispose();
  assert.equal(f.calls.cancel, 1);
});

test("a fresh realm can run the previously verified immutable combo while the service is offline", async (t) => {
  const f = await fixture(t),
    first = f.create();
  await first.start();
  for (const view of first.snapshot().views)
    await view.handleReady(view.moduleId + ":v1");
  await first.dispose();
  f.set({ online: false });
  const next = f.create({
    ports: {
      ...f.ports,
      claimFreshRealm: async () => {
        f.calls.realm++;
        return "fixture-fresh-realm-2";
      },
    },
  });
  await next.start();
  assert.equal(next.snapshot().status, "rendering");
  assert.equal(f.calls.downloads, 2);
  assert.equal(f.calls.realm, 2);
  await next.dispose();
  assert.equal(f.calls.cancel, 1);
});

test("policy revocation after a healthy outcome removes views without rewriting the consumed ticket", async (t) => {
  const f = await fixture(t),
    controller = f.create();
  await controller.start();
  for (const view of controller.snapshot().views)
    await view.handleReady(view.moduleId + ":v1");
  f.emit({ revision: 2, disabledModules: ["demo_a"] });
  await tick();
  assert.equal(controller.canRender(), false);
  assert.equal(controller.snapshot().views.length, 0);
  await controller.dispose();
  assert.equal(f.calls.cancel, 0);
  assert.equal(f.calls.healthPrepare, 1);
});

test("mismatched actual configuration scope blocks before native realm or download IO", async (t) => {
  const f = await fixture(t),
    controller = f.create({
      ports: {
        ...f.ports,
        configuration: {
          ...f.ports.configuration,
          scope: () => ({
            ...f.ports.configuration.scope(),
            environment: "production",
          }),
        },
      },
    });
  await assert.rejects(controller.start(), /scope-mismatch/);
  assert.equal(f.calls.realm, 0);
  assert.equal(f.calls.downloads, 0);
  await controller.dispose();
});

test("a policy change during credential acquisition prevents resolve and download dispatch", async (t) => {
  const f = await fixture(t),
    entered = deferred<void>(),
    release = deferred<void>();
  let resolves = 0;
  const original = f.ports.network;
  const network = Object.assign(
    async (...args: Parameters<typeof original>) => {
      if (args[0].url.endsWith("/resolve")) resolves++;
      return original(...args);
    },
    { dispose: () => original.dispose() },
  );
  const controller = f.create({
    ports: {
      ...f.ports,
      network,
      credentials: async () => {
        entered.resolve();
        await release.promise;
        return { token: "a".repeat(40), expiresAt: Date.now() + 60_000 };
      },
    },
  });
  const start = controller.start();
  void start.catch(() => {});
  await entered.promise;
  f.emit({ revision: 2, disabledModules: ["demo_a"] });
  release.resolve();
  await assert.rejects(start);
  await controller.dispose();
  assert.equal(resolves, 0);
  assert.equal(f.calls.downloads, 0);
  assert.equal(f.calls.realm, 0);
});

test("health deadline stops execution after a slow bind and retains the native failed fact", async (t) => {
  const f = await fixture(t),
    entered = deferred<void>(),
    release = deferred<void>();
  let loads = 0;
  f.local({
    bind: async () => {
      entered.resolve();
      await release.promise;
    },
    load: async () => {
      loads++;
      return { default: "late", foundationModuleIdentity: "demo_a:v1" };
    },
  });
  const controller = f.create({ healthTimeoutMs: 25 });
  const start = controller.start();
  void start.catch(() => {});
  t.after(async () => {
    release.resolve();
    await controller.dispose().catch(() => {});
  });
  const reached = await Promise.race([
    entered.promise.then(() => true),
    start.then(
      () => false,
      () => false,
    ),
  ]);
  assert.equal(reached, true);
  await new Promise<void>((resolve) => setTimeout(resolve, 80));
  release.resolve();
  await assert.rejects(start);
  await controller.dispose();
  assert.equal(loads, 0);
  assert.equal(f.calls.failurePrepare, 1);
  assert.equal(f.calls.failureAck, 1);
  assert.equal(
    (await f.read())!.state.healthOutbox!.events[0]!.outcome,
    "failed",
  );
});

test("protocol 2 keeps its explicit legacy failed accounting path without claiming a native failed outbox", async (t) => {
  const f = await fixture(t);
  const { failureCommit: _removed, ...legacyPorts } = f.ports;
  const controller = f.create({
    ports: { ...legacyPorts, protocolVersion: 2 },
  });
  await controller.start();
  await controller.fail(Error("render failed"));
  await controller.dispose();
  assert.equal(f.calls.failurePrepare, 0);
  const state = (await f.read())!.state;
  assert.equal(state.current, null);
  assert.equal(state.candidate, null);
  assert.equal(state.healthOutbox?.events.length ?? 0, 0);
});

test("report transport failure preserves a healthy ready outbox event without changing its accepted native outcome", async (t) => {
  const f = await fixture(t),
    controller = f.create();
  await controller.start();
  f.set({ rejectReport: true });
  for (const view of controller.snapshot().views)
    await view.handleReady(view.moduleId + ":v1");
  assert.equal(controller.snapshot().status, "healthy");
  assert.equal(f.calls.healthAck, 1);
  assert.equal(f.calls.failurePrepare, 0);
  const event = (await f.read())!.state.healthOutbox!.events[0]!;
  assert.equal(event.status, "ready");
  assert.equal(event.outcome ?? "healthy", "healthy");
  await controller.dispose();
  assert.equal(f.calls.cancel, 0);
});

test("a successful cancel RPC without its native fact cannot advance observers or shared cancellation", async (t) => {
  const f = await fixture(t);
  let observed = 0;
  const controller = f.create({
    ports: {
      ...f.ports,
      internalHost: true,
      boot: {
        ...f.ports.boot,
        cancelRelease: async () => f.ports.boot.attach(),
      },
    },
    observers: {
      afterNativeCancel: async () => {
        observed++;
      },
    },
  });
  await controller.start();
  f.invalidate();
  await tick();
  await assert.rejects(controller.dispose(), /recovery-required/);
  assert.equal(observed, 0);
  assert.equal(controller.snapshot().recoveryRequired, true);
  const state = (await f.read())!.state;
  assert.notEqual(state.launching, null);
  assert.equal(state.policyCancellation ?? null, null);
});

test("a correctly signed combo outside the compiled selection is rejected before installation", async (t) => {
  const f = await fixture(t),
    controller = f.create({
      configuration: {
        ...f.configuration,
        expectedIdentities: { demo_a: "demo_a:v1" },
      },
    });
  await assert.rejects(controller.start());
  await controller.dispose();
  assert.equal(f.calls.downloads, 0);
  assert.equal(f.calls.begin, 0);
  assert.equal(f.calls.healthPrepare, 0);
  assert.equal(controller.snapshot().views.length, 0);
});

function holdCachedVerification(f: Awaited<ReturnType<typeof fixture>>) {
  const entered = deferred<void>(),
    release = deferred<void>();
  const verify = f.ports.moduleStorage.verifyInventory.bind(
    f.ports.moduleStorage,
  );
  let held = false;
  f.ports.moduleStorage.verifyInventory = async (handle, artifact) => {
    if (f.calls.realm === 1 && !held) {
      held = true;
      entered.resolve();
      await release.promise;
    }
    await verify(handle, artifact);
  };
  return { entered, release };
}

test(
  "full cached verification precedes the fixed execution permit",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t),
      wait = holdCachedVerification(f);
    const controller = f.create(),
      start = controller.start();
    void start.catch(() => {});
    t.after(async () => {
      wait.release.resolve();
      await controller.dispose().catch(() => {});
    });
    await wait.entered.promise;
    assert.equal(f.policy.snapshot().pending, 0);
    // Actual policy clock, unchanged default 15s permit; no simulated native deadline claim.
    f.advancePolicyClock(20000);
    wait.release.resolve();
    await start;
    assert.equal(controller.snapshot().status, "rendering");
    for (const view of controller.snapshot().views)
      await view.handleReady(view.moduleId + ":v1");
    assert.equal(controller.snapshot().status, "healthy");
    assert.equal(f.calls.healthAck, 1);
  },
);

test(
  "native begin metadata precedes JS permit and health clocks",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t),
      entered = deferred<void>(),
      release = deferred<void>();
    const begin = f.ports.boot.beginReleaseScoped;
    f.ports.boot.beginReleaseScoped = async (ticket, scope) => {
      const result = await begin(ticket, scope);
      entered.resolve();
      await release.promise;
      return result;
    };
    const controller = f.create({ healthTimeoutMs: 200 }),
      start = controller.start();
    void start.catch(() => {});
    t.after(async () => {
      release.resolve();
      await controller.dispose().catch(() => {});
    });
    await entered.promise;
    assert.equal(f.policy.snapshot().pending, 0);
    f.advancePolicyClock(20000);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(f.calls.failurePrepare, 0);
    release.resolve();
    await start;
    for (const view of controller.snapshot().views)
      await view.handleReady(view.moduleId + ":v1");
    assert.equal(controller.snapshot().status, "healthy");
    // NativeBoot's real persisted 15s deadline is independent of this explicit port model.
    assert.equal(f.calls.healthAck, 1);
  },
);

for (const revoked of ["policy", "current"] as const) {
  test(
    `${revoked} revocation during cached preparation never binds or evaluates`,
    { timeout: 10000 },
    async (t) => {
      const f = await fixture(t),
        wait = holdCachedVerification(f);
      let binds = 0,
        loads = 0;
      f.local({
        bind: async () => {
          binds++;
        },
        load: async () => {
          loads++;
          return null;
        },
      });
      const controller = f.create(),
        start = controller.start();
      void start.catch(() => {});
      t.after(async () => {
        wait.release.resolve();
        await controller.dispose().catch(() => {});
      });
      await wait.entered.promise;
      if (revoked === "policy")
        f.emit({ revision: 2, disabledModules: ["demo_a"] });
      else f.invalidate();
      const disposal = controller.dispose();
      wait.release.resolve();
      await start.catch(() => {});
      await disposal;
      assert.equal(binds, 0);
      assert.equal(loads, 0);
      assert.equal(f.calls.healthPrepare, 0);
      assert.equal(f.policy.snapshot().pending, 0);
    },
  );
}

for (const reply of ["resolve", "reject"] as const) {
  test(
    `late native begin ${reply} settles before exact cancellation and owner close`,
    { timeout: 10000 },
    async (t) => {
      const f = await fixture(t),
        entered = deferred<void>(),
        release = deferred<void>();
      const begin = f.ports.boot.beginReleaseScoped;
      f.ports.boot.beginReleaseScoped = async (ticket, scope) => {
        const result = await begin(ticket, scope);
        entered.resolve();
        await release.promise;
        if (reply === "reject") throw Error("model reply lost after begin");
        return result;
      };
      let loads = 0;
      f.local({
        bind: async () => {
          throw Error("late bind");
        },
        load: async () => {
          loads++;
          return null;
        },
      });
      const controller = f.create(),
        start = controller.start();
      void start.catch(() => {});
      t.after(async () => {
        release.resolve();
        await controller.dispose().catch(() => {});
      });
      await entered.promise;
      f.invalidate();
      let settled = false;
      const disposal = controller.dispose().then(() => {
        settled = true;
      });
      await tick();
      assert.equal(settled, false);
      assert.equal(f.calls.cancel, 0);
      assert.equal(f.calls.networkDispose, 0);
      release.resolve();
      await start.catch(() => {});
      await disposal;
      assert.equal(f.calls.begin, 1);
      assert.equal(f.calls.cancel, 1);
      assert.equal(f.calls.healthPrepare, 0);
      assert.equal(loads, 0);
      assert.equal(f.calls.networkDispose, 1);
      assert.equal((await f.read())!.state.launching, null);
    },
  );
}

for (const outcome of ["failed", "cancelled"] as const) {
  test(
    `shared file owner stays open through slow ${outcome} CAS and actual receipt`,
    { timeout: 10000 },
    async (t) => {
      const f = await fixture(t),
        entered = deferred<void>(),
        release = deferred<void>();
      const read = f.ports.comboFiles.readText,
        write = f.ports.comboFiles.writeTextAtomic;
      const networkDispose = f.ports.network.dispose;
      let ownerClosed = false,
        stateAtClose: any,
        lastWrittenState: any;
      f.ports.comboFiles.readText = async (path) => {
        if (ownerClosed) throw Error("shared owner closed during accounting");
        return read(path);
      };
      f.ports.comboFiles.writeTextAtomic = async (path, text) => {
        const state = JSON.parse(text).state;
        if (
          (outcome === "failed" && state.failureCommit) ||
          (outcome === "cancelled" && state.policyCancellation)
        ) {
          entered.resolve();
          await release.promise;
        }
        if (ownerClosed) throw Error("shared owner closed before CAS receipt");
        await write(path, text);
        lastWrittenState = JSON.parse(text);
      };
      f.ports.network.dispose = async () => {
        // Real NativeIO marks closed synchronously, before its physical drain.
        ownerClosed = true;
        stateAtClose = lastWrittenState;
        await networkDispose();
      };
      const controller = f.create();
      t.after(async () => {
        release.resolve();
        await controller.dispose().catch(() => {});
      });
      await controller.start();
      const outcomeJob =
        outcome === "failed"
          ? controller.fail(Error("render failure model"))
          : controller.dispose();
      void outcomeJob.catch(() => {});
      await entered.promise;
      const disposal = controller.dispose();
      await tick();
      assert.equal(f.calls.networkDispose, 0);
      assert.equal(ownerClosed, false);
      release.resolve();
      await outcomeJob;
      await disposal;
      assert.equal(ownerClosed, true);
      assert.equal(f.calls.networkDispose, 1);
      assert.equal(stateAtClose!.state.launching, null);
      if (outcome === "failed") {
        assert.equal(f.calls.failureAck, 1);
        assert.equal(stateAtClose!.state.failureCommit, null);
        assert.equal(
          stateAtClose!.state.healthOutbox!.events[0]!.outcome,
          "failed",
        );
      } else {
        assert.equal(f.calls.cancel, 1);
        assert.equal(stateAtClose!.state.policyCancellation, null);
      }
      assert.equal(f.calls.healthPrepare, 0);
    },
  );
}

test(
  "raw loader rejection and local cleanup drain before shared owner closes",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t),
      entered = deferred<void>(),
      release = deferred<void>();
    const localEntered = deferred<void>(),
      localRelease = deferred<void>();
    f.local({
      bind: async () => {},
      load: async () => {
        entered.resolve();
        await release.promise;
        throw Error("raw late reject");
      },
      dispose: async () => {
        localEntered.resolve();
        await localRelease.promise;
      },
    });
    const controller = f.create(),
      start = controller.start();
    void start.catch(() => {});
    t.after(async () => {
      release.resolve();
      localRelease.resolve();
      await controller.dispose().catch(() => {});
    });
    await entered.promise;
    const disposal = controller.dispose();
    await tick();
    assert.equal(f.calls.networkDispose, 0);
    release.resolve();
    await start.catch(() => {});
    await localEntered.promise;
    assert.equal(f.calls.networkDispose, 0);
    localRelease.resolve();
    await disposal;
    assert.equal(f.calls.networkDispose, 1);
    assert.equal(f.calls.cancel, 1);
    assert.equal(f.calls.healthPrepare, 0);
  },
);

test(
  "first finite policy failure survives secondary disposal errors without leaking raw diagnostics",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t),
      lines: unknown[][] = [];
    t.mock.method(console, "warn", (...args: unknown[]) => {
      lines.push(args);
    });
    f.local({
      bind: async () => {
        const error = new ModulePolicyError("timeout");
        error.message = "raw-url-token-must-not-be-logged";
        throw error;
      },
      load: async () => null,
    });
    const write = f.ports.comboFiles.writeTextAtomic;
    f.ports.comboFiles.writeTextAtomic = async (path, text) => {
      if (JSON.parse(text).state.failureCommit)
        throw Error("another-sensitive-error");
      await write(path, text);
    };
    const controller = f.create();
    await assert.rejects(controller.start());
    await assert.rejects(controller.dispose(), /recovery-required/);
    assert.deepEqual(lines, [
      ["[foundation-release] failure phase=3 cause=timeout"],
    ]);
    assert.equal(f.calls.networkDispose, 1);
  },
);
