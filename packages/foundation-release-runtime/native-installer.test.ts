import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { generateKeyPairSync, sign, createHash } from "node:crypto";
import {
  createArtifactManifest,
  canonicalJson,
} from "../module-contracts/artifact-manifest.mjs";
import {
  NodeModuleStorage,
  nodeManifestValidator,
  nodeSignatureVerifier,
} from "../foundation-module-runtime/src/node.ts";
import { createNativeReleaseInstaller } from "./src/native-installer.ts";
import type {
  ReleaseFileDownloader,
  ReleaseDownloaderFactory,
} from "./src/native-installer.ts";
import type { SignedArtifact } from "../foundation-module-runtime/src/index.ts";
import type { NativeDownloadBinding } from "../foundation-native-network/src/download.ts";
import { createReleaseNativeIOV3 } from "./src/native-io-v3.ts";

// Actual IO/provider/NetworkClient code with explicit native component ports;
// this fixture does not claim native Current, transfer or OS qualification.
function releaseIOFixture(controlTimeoutMs?: number) {
  type Options = Parameters<typeof createReleaseNativeIOV3>[0];
  const current = {
    protocolVersion: 3 as const,
    identity: {
      installation: "component-installation",
      appId: "org.component.release",
      environment: "development" as const,
      accountId: null,
      generation: 1,
    },
    fence: {
      installation: "component-installation",
      bootId: "component-boot",
      realmId: "component-realm",
      environment: "development" as const,
      generation: 1,
      revision: 1,
    },
  };
  const signal = new AbortController();
  const calls: { kind: string; value?: unknown }[] = [];
  const requestOptions: unknown[] = [];
  const unused = async () => {
    throw Error("Unused native component port");
  };
  let request = async (input: { requestId: string }) => ({
    requestId: input.requestId,
    status: 200,
    headers: {},
    bodyText: "metadata",
  });
  const options: Options = {
    resources: {
      identity: current.identity,
      signal: signal.signal,
      captureCurrent: () => current,
      async ownNetwork(provider) {
        const runtime = await provider.create({
          identity: current.identity,
          fence: current.fence,
          captureCurrent: () => current,
          signal: signal.signal,
          auth: {
            capture: unused,
            refresh: unused,
            isCurrent: () => false,
          },
        });
        const original = runtime.client.request.bind(runtime.client);
        runtime.client.request = ((...args: Parameters<typeof original>) => {
          requestOptions.push(args[1]);
          return original(...args);
        }) as typeof runtime.client.request;
        return runtime;
      },
    },
    native: {
      async openReleaseRuntimeV3() {
        calls.push({ kind: "open" });
        return {
          protocolVersion: 3,
          runtimeToken: "rel3:00000000-0000-4000-8000-000000000001",
          sessionId: "00000000-0000-4000-8000-000000000002",
        };
      },
      async closeReleaseRuntimeV3(input) {
        calls.push({ kind: "close" });
        return { ...input, status: "closed" };
      },
      releaseModuleFileV3: unused,
      async receiveReleaseTransferV3(input) {
        calls.push({ kind: "receive", value: input });
        return { protocolVersion: 3, size: 12, sha256: "a".repeat(64) };
      },
      evaluateReleaseScriptV3: unused,
    },
    network: {
      getLifecycleCapabilitiesV3: async () => ({
        protocolVersion: 3,
        domain: "network",
        coverageRetirement: 1,
        recoverableCommit: 1,
        nativeProducerGate: true,
      }),
      admitIdentityV3: unused,
      beginIdentityCleanupV3: unused,
      completeIdentityCleanupV3: unused,
      inspectRetiredIdentityV3: unused,
      compactIdentityMetadataV3: unused,
      async requestV3(input) {
        calls.push({ kind: "request", value: input });
        return request(input);
      },
      downloadV3: unused,
      pickUploadV3: unused,
      uploadV3: unused,
      releaseTransferV3: unused,
      async cancel(input) {
        calls.push({ kind: "cancel", value: input });
        return true;
      },
      async cancelScope(input) {
        calls.push({ kind: "cancelScope", value: input });
        return 0;
      },
      async downloadReleaseV3(input) {
        calls.push({ kind: "download", value: input });
        return {
          requestId: input.requestId,
          handle: "net3:00000000-0000-4000-8000-000000000003",
          size: 12,
          sha256: "a".repeat(64),
        };
      },
      async cancelAndDrainReleaseTaskV3(input) {
        calls.push({ kind: "drain", value: input });
        return {
          protocolVersion: 3,
          taskId: input.taskId,
          status: "settled",
        };
      },
    },
    locks: {
      acquireModuleLock: async () => "component-lock",
      releaseModuleLock: async () => {},
    },
    scriptManager: { hooks: { load: () => {} } },
    digest: async (value) => createHash("sha256").update(value).digest("hex"),
    scopeKey: "component-scope",
    origin: "https://component.test",
    internalHost: false,
    signal: signal.signal,
    ...(controlTimeoutMs === undefined ? {} : { controlTimeoutMs }),
  };
  return {
    options,
    calls,
    requestOptions,
    setRequest: (next: typeof request) => {
      request = next;
    },
  };
}

test("Release NativeIO control timeout preserves defaults and captures explicit provider/client budget", async (t) => {
  const delays: number[] = [];
  const originalTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", ((
    callback: (...args: unknown[]) => void,
    delay?: number,
    ...args: unknown[]
  ) => {
    if (delay !== undefined) delays.push(delay);
    return originalTimeout(callback, delay, ...args);
  }) as typeof setTimeout);
  for (const value of [undefined, 15_000]) {
    delays.length = 0;
    const f = releaseIOFixture(value);
    const io = await createReleaseNativeIOV3(f.options);
    // The later lazy provider must use the initial scalar, not a mutable option.
    f.options.controlTimeoutMs = 1;
    const abort = new AbortController();
    const reply = await io.network(
      {
        requestId: "control",
        url: "https://component.test/metadata",
        method: "GET",
        headers: {},
      },
      abort.signal,
    );
    assert.equal(reply.bodyText, "metadata");
    assert.deepEqual(f.requestOptions, [
      value === undefined
        ? { signal: abort.signal }
        : { signal: abort.signal, timeoutMs: value },
    ]);
    // The real V3 capability bounded call and real NetworkClient request timer.
    assert.deepEqual(delays, [value ?? 5_000, value ?? 5_000]);
    await io.network.dispose();
  }
});

test("Release NativeIO rejects invalid control timeout before opening native runtime", async () => {
  for (const value of [0, -1, 1.5, 60_001, NaN, Infinity, null, "15000"]) {
    const f = releaseIOFixture();
    f.options.controlTimeoutMs = value as number;
    await assert.rejects(
      createReleaseNativeIOV3(f.options),
      /release-control-timeout/,
    );
    assert.deepEqual(f.calls, []);
  }
  for (const value of [1, 60_000]) {
    const f = releaseIOFixture(value);
    const io = await createReleaseNativeIOV3(f.options);
    await io.network.dispose();
  }
});

test("Release NativeIO explicit control budget retains raw cancellation drain and separate transfer shape", async () => {
  const f = releaseIOFixture(15_000);
  let entered!: () => void,
    finish!: (value: {
      requestId: string;
      status: number;
      headers: {};
      bodyText: string;
    }) => void;
  const started = new Promise<void>((resolve) => (entered = resolve));
  f.setRequest((input) => {
    entered();
    return new Promise((resolve) => {
      finish = (value) => resolve({ ...value, requestId: input.requestId });
    });
  });
  const io = await createReleaseNativeIOV3(f.options);
  const abort = new AbortController();
  const pending = io.network(
    {
      requestId: "cancel-control",
      url: "https://component.test/metadata",
      method: "GET",
      headers: {},
    },
    abort.signal,
  );
  const rejected = assert.rejects(
    pending,
    (error: unknown) => (error as { code?: string }).code === "cancelled",
  );
  await started;
  abort.abort();
  await rejected;
  let disposed = false;
  const closing = io.network.dispose().then(() => {
    disposed = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(disposed, false);
  assert.ok(f.calls.some((call) => call.kind === "cancel"));
  finish({
    requestId: "replaced-by-native-port",
    status: 200,
    headers: {},
    bodyText: "late",
  });
  await closing;
  assert.equal(disposed, true);

  const transferFixture = releaseIOFixture(15_000);
  const transferIO = await createReleaseNativeIOV3(transferFixture.options);
  const token = await transferIO.files.acquireModuleLock(
    "foundation-modules",
    1000,
  );
  const transferSignal = new AbortController().signal;
  const context: Parameters<typeof transferIO.createDownloader>[0] = {
    moduleId: "demo",
    artifactId: "artifact",
    signedArtifact: {} as SignedArtifact,
    file: { path: "entry.js", size: 12, sha256: "a".repeat(64) },
    grant: {
      url: "https://component.test/blob",
      headers: { Authorization: "Bearer public-component-fixture" },
    },
    signal: transferSignal,
  };
  const downloader = await transferIO.createDownloader(context);
  await downloader.download({
    url: context.grant.url,
    destinationHandle: "staging/modules-release-v3-component/entry.js",
    expectedSize: 12,
    signal: transferSignal,
  });
  await downloader.dispose();
  const transfer = transferFixture.calls.find(
    (call) => call.kind === "download",
  )!.value as Record<string, unknown>;
  assert.equal(Object.hasOwn(transfer, "timeoutMs"), false);
  assert.equal(Object.hasOwn(transfer, "controlTimeoutMs"), false);
  assert.deepEqual(Object.keys(transfer).sort(), [
    "artifact",
    "current",
    "filePath",
    "grant",
    "protocolVersion",
    "requestId",
    "runtimeToken",
    "taskId",
  ]);
  assert.ok(transferFixture.calls.some((call) => call.kind === "receive"));
  assert.ok(transferFixture.calls.some((call) => call.kind === "drain"));
  await transferIO.files.releaseModuleLock(token);
  await transferIO.network.dispose();
});
async function fixture(t: any) {
  const root = await fs.mkdtemp(path.join(tmpdir(), "release-installer-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const host = {
    platform: "android" as const,
    engineId: "hermes",
    bundleFormat: "metro-js" as const,
    runtimeId: "android:sha256:" + "a".repeat(64),
    runtimeScope: "build-inputs" as const,
    basePackageFingerprint: "b".repeat(64),
    sdkVersion: "1.0.0",
    sdkCapabilities: [],
  };
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const artifacts: SignedArtifact[] = [];
  for (const moduleId of ["a", "b"]) {
    const dir = path.join(root, moduleId);
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "entry.js"), `module ${moduleId}`);
    const { sdkVersion, ...metadata } = host;
    const manifest = createArtifactManifest(dir, {
      ...metadata,
      moduleId,
      moduleVersion: "1.0.0",
      buildId: "1",
      sdkVersionRange: "*",
      entry: "entry.js",
      routes: ["App"],
      dependencies: {},
    });
    artifacts.push({
      manifest,
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "key",
        value: sign(
          "sha256",
          Buffer.from(canonicalJson(manifest)),
          keys.privateKey,
        ).toString("base64"),
      },
    });
  }
  const storage = new NodeModuleStorage(path.join(root, "cache"));
  storage.readPointer = async () => {
    throw Error("Pointer read forbidden");
  };
  storage.writePointerAtomic = async () => {
    throw Error("Pointer write forbidden");
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    const id = url.pathname.slice(1);
    if (
      req.headers.authorization !== `Bearer ${id}-secret` ||
      url.searchParams.get("path") !== "entry.js"
    ) {
      res.writeHead(403).end();
      return;
    }
    res.end(await fs.readFile(path.join(root, id, "entry.js")));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  const address = server.address() as { port: number };
  const running = new Map<string, AbortController>();
  const binding: NativeDownloadBinding = {
    async download(req) {
      const c = new AbortController();
      running.set(req.requestId, c);
      try {
        const response = await fetch(req.url, {
          headers: req.headers,
          signal: c.signal,
        });
        assert.equal(response.status, 200);
        const bytes = Buffer.from(await response.arrayBuffer());
        const target = await storage.resolve(req.destinationHandle);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, bytes);
        return {
          requestId: req.requestId,
          handle: req.destinationHandle,
          size: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        };
      } finally {
        running.delete(req.requestId);
      }
    },
    async cancel(req) {
      running.get(req.requestId)?.abort();
      return true;
    },
  };
  const options = {
    host,
    storage,
    verifier: nodeSignatureVerifier({
      key: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
    }),
    validate: nodeManifestValidator,
    nativeDownloadBinding: binding,
    owner: () => ({ moduleId: "host", sessionId: "release" }),
  };
  let requests = 0;
  const context = (id: string, signal = new AbortController().signal) => ({
    signal,
    request(file: string) {
      requests++;
      assert.equal(file, "entry.js");
      return {
        url: `http://127.0.0.1:${address.port}/${id}?path=${encodeURIComponent(file)}`,
        headers: { Authorization: `Bearer ${id}-secret` },
      };
    },
  });
  return {
    root,
    artifacts,
    storage,
    options,
    context,
    get requests() {
      return requests;
    },
  };
}
test("real HTTP query grants install two modules without pointers or persisted credentials", async (t) => {
  const f = await fixture(t),
    adapter = createNativeReleaseInstaller(f.options);
  await Promise.all(
    f.artifacts.map((a) =>
      adapter.installArtifact(a, f.context(a.manifest.moduleId)),
    ),
  );
  for (const a of f.artifacts) {
    await adapter.verifyInstalled(a);
    const handle = await f.storage.installedHandle(
      "release/" + a.manifest.moduleId,
      a.manifest.artifactId,
    );
    const text = await f.storage.readText(handle + "/signed-artifact.json");
    assert.ok(!text!.includes("secret"));
    assert.ok(!text!.includes("Authorization"));
  }
  assert.equal(f.requests, 2);
  await adapter.dispose();
  assert.throws(
    () => adapter.installArtifact(f.artifacts[0], f.context("a")),
    /disposed/,
  );
});
test("pre-cancel creates no download and corrupted inventory cannot verify", async (t) => {
  const f = await fixture(t),
    adapter = createNativeReleaseInstaller(f.options);
  const c = new AbortController();
  c.abort();
  await assert.rejects(
    adapter.installArtifact(f.artifacts[0], f.context("a", c.signal)),
  );
  assert.equal(f.requests, 0);
  await adapter.installArtifact(f.artifacts[0], f.context("a"));
  const handle = await f.storage.installedHandle(
    "release/a",
    f.artifacts[0].manifest.artifactId,
  );
  await fs.writeFile(await f.storage.resolve(handle + "/extra"), "pollution");
  await assert.rejects(adapter.verifyInstalled(f.artifacts[0]), /inventory/);
  await adapter.dispose();
});
test("unexpected validator inventory cannot acquire a grant outside original signed paths", async (t) => {
  const f = await fixture(t);
  const adapter = createNativeReleaseInstaller({
    ...f.options,
    verifier: { verify: async () => true },
    validate: async (manifest) => {
      const m = structuredClone(manifest) as SignedArtifact["manifest"];
      m.files[0].path = "foreign.js";
      return m;
    },
  });
  await assert.rejects(
    adapter.installArtifact(f.artifacts[0], f.context("a")),
    /outside signed inventory/,
  );
  assert.equal(f.requests, 0);
  assert.equal((await f.storage.listChildren("staging")).length, 0);
  await adapter.dispose();
});
test("dispose aborts in-flight native transfer and waits for stage cleanup", async (t) => {
  const f = await fixture(t);
  let started!: () => void, reject!: (e: Error) => void;
  const ready = new Promise<void>((r) => (started = r));
  let cancelled = 0;
  const adapter = createNativeReleaseInstaller({
    ...f.options,
    nativeDownloadBinding: {
      download: async () => {
        started();
        return new Promise((_r, j) => (reject = j));
      },
      cancel: async () => {
        cancelled++;
        reject(Error("native cancelled"));
        return true;
      },
    },
  });
  const job = adapter.installArtifact(f.artifacts[0], f.context("a"));
  const rejected = assert.rejects(job);
  await ready;
  await adapter.dispose();
  await rejected;
  assert.equal(cancelled, 1);
  assert.equal((await f.storage.listChildren("staging")).length, 0);
});

test("controlled transfer ports install verified files with isolated grants and no legacy binding", async (t) => {
  const f = await fixture(t);
  const { nativeDownloadBinding, owner, ...base } = f.options;
  const contexts: Parameters<ReleaseDownloaderFactory>[0][] = [];
  let disposed = 0;
  const adapter = createNativeReleaseInstaller({
    ...base,
    createDownloader: async (context) => {
      contexts.push(context);
      assert(Object.isFrozen(context));
      assert(Object.isFrozen(context.grant.headers));
      assert(Object.isFrozen(context.file));
      assert(Object.isFrozen(context.signedArtifact));
      assert(Object.isFrozen(context.signedArtifact.manifest.files));
      assert.equal(
        context.signedArtifact.manifest.artifactId,
        context.artifactId,
      );
      return {
        async download(request) {
          assert.equal(request.url, context.grant.url);
          const response = await fetch(request.url, {
            headers: context.grant.headers,
            signal: request.signal,
          });
          assert.equal(response.status, 200);
          const target = await f.storage.resolve(request.destinationHandle);
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.writeFile(target, Buffer.from(await response.arrayBuffer()));
        },
        async dispose() {
          disposed++;
        },
      };
    },
  });
  t.after(() => adapter.dispose());
  for (const artifact of f.artifacts) {
    await adapter.installArtifact(
      artifact,
      f.context(artifact.manifest.moduleId),
    );
    await adapter.verifyInstalled(artifact);
  }
  assert.equal(contexts.length, 2);
  assert.equal(disposed, 2);
  assert.notEqual(
    contexts[0].grant.headers.Authorization,
    contexts[1].grant.headers.Authorization,
  );
  assert.deepEqual(
    contexts.map((c) => c.file.sha256),
    f.artifacts.map((a) => a.manifest.files[0].sha256),
  );
});

test("controlled factory rejection never retries a legacy download or publishes a stage", async (t) => {
  const f = await fixture(t);
  const { nativeDownloadBinding, owner, ...base } = f.options;
  let calls = 0;
  const adapter = createNativeReleaseInstaller({
    ...base,
    createDownloader: async () => {
      calls++;
      throw Error("current-native-owner-rejected");
    },
  });
  await assert.rejects(
    adapter.installArtifact(f.artifacts[0], f.context("a")),
    /current-native-owner-rejected/,
  );
  assert.equal(calls, 1);
  assert.equal((await f.storage.listChildren("staging")).length, 0);
  await assert.rejects(adapter.verifyInstalled(f.artifacts[0]));
  await adapter.dispose();
  assert.throws(
    () =>
      createNativeReleaseInstaller({
        ...f.options,
        createDownloader: async () => {
          throw Error("unused");
        },
      } as never),
    /configuration invalid/,
  );
});

test("dispose waits for a late controlled factory and closes it before any transfer", async (t) => {
  const f = await fixture(t);
  const { nativeDownloadBinding, owner, ...base } = f.options;
  let entered!: () => void, finish!: (value: ReleaseFileDownloader) => void;
  const started = new Promise<void>((r) => (entered = r));
  const pending = new Promise<ReleaseFileDownloader>((r) => (finish = r));
  const adapter = createNativeReleaseInstaller({
    ...base,
    createDownloader: () => {
      entered();
      return pending;
    },
  });
  const job = adapter.installArtifact(f.artifacts[0], f.context("a"));
  const rejected = assert.rejects(job, /disposed|cancelled/);
  await started;
  let settled = false,
    downloads = 0,
    closed = 0;
  const disposing = adapter.dispose().then(() => {
    settled = true;
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(settled, false);
  finish({
    async download() {
      downloads++;
    },
    async dispose() {
      closed++;
    },
  });
  await Promise.all([disposing, rejected]);
  assert.equal(downloads, 0);
  assert.equal(closed, 1);
  assert.equal(settled, true);
  assert.equal((await f.storage.listChildren("staging")).length, 0);
});
