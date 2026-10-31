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
