import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  createArtifactManifest,
  sha256,
} from "../module-contracts/artifact-manifest.mjs";
import {
  ModuleInstaller,
  canonicalJson,
  moduleNamespace,
} from "./src/index.ts";
import type {
  ArtifactManifest,
  HostCompatibility,
  SignedArtifact,
} from "./src/index.ts";
import {
  NodeModuleStorage,
  NodeDownloader,
  nodeSignatureVerifier,
  nodeManifestValidator,
} from "./src/node.ts";
async function fixture(t: any) {
  const root = await fs.mkdtemp(path.join(tmpdir(), "foundation-runtime-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  await fs.mkdir(source);
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const key = publicKey.export({ type: "spki", format: "pem" }).toString();
  const hash = sha256("runtime");
  let corrupt = false;
  const server = createServer(async (req, res) => {
    try {
      const file = path.join(
        source,
        decodeURIComponent((req.url ?? "/").slice(1)),
      );
      res.end(corrupt ? Buffer.from("x") : await fs.readFile(file));
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${(server.address() as any).port}/`;
  const storage = new NodeModuleStorage(path.join(root, "cache"));
  const host: HostCompatibility = {
    platform: "android",
    engineId: "hermes",
    bundleFormat: "metro-js",
    runtimeId: `android:sha256:${hash}`,
    runtimeScope: "build-inputs",
    basePackageFingerprint: hash,
    sdkVersion: "1.0.0",
    sdkCapabilities: ["network"],
  };
  const makeInstaller = () =>
    new ModuleInstaller({
      storage,
      host,
      downloader: new NodeDownloader(storage),
      verifier: nodeSignatureVerifier({ test: key }),
      validate: nodeManifestValidator,
    });
  async function artifact(version: string): Promise<SignedArtifact> {
    await fs.writeFile(
      path.join(source, "entry.bundle"),
      `module.exports = '${version}';`,
    );
    await fs.mkdir(path.join(source, "assets"), { recursive: true });
    await fs.writeFile(
      path.join(source, "assets/image.png"),
      Buffer.from([0, 1, 2, 3]),
    );
    const manifest = createArtifactManifest(source, {
      moduleId: "demo",
      moduleVersion: version,
      buildId: `build-${version}`,
      platform: host.platform,
      engineId: host.engineId,
      bundleFormat: host.bundleFormat,
      runtimeId: host.runtimeId,
      runtimeScope: host.runtimeScope,
      basePackageFingerprint: hash,
      sdkVersionRange: "^1.0.0",
      sdkCapabilities: ["network"],
      routes: ["App"],
      entry: "entry.bundle",
      dependencies: {},
    });
    return {
      manifest,
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "test",
        value: sign(
          "sha256",
          Buffer.from(canonicalJson(manifest)),
          privateKey,
        ).toString("base64"),
      },
    };
  }
  return {
    artifact,
    storage,
    installer: makeInstaller(),
    makeInstaller,
    key,
    url,
    corrupt: () => {
      corrupt = true;
    },
    namespace: moduleNamespace("demo"),
  };
}
const signal = () => new AbortController().signal;
test("real HTTP complete download, health commit, offline relaunch and rollback", async (t) => {
  const f = await fixture(t);
  const a = await f.artifact("1.0.0");
  await f.installer.install(a, f.url, { signal: signal() });
  const launch = await f.installer.beginLaunch(f.namespace);
  assert.equal(launch?.artifactId, a.manifest.artifactId);
  assert.match(
    await fs.readFile(await f.storage.resolve(launch!.entryHandle), "utf8"),
    /1.0.0/,
  );
  await f.installer.markHealthy(
    f.namespace,
    a.manifest.artifactId,
    (await f.storage.readPointer(f.namespace))!.generation,
  );
  const b = await f.artifact("2.0.0");
  await f.installer.install(b, f.url, { signal: signal() });
  await f.installer.beginLaunch(f.namespace);
  await f.installer.markHealthy(
    f.namespace,
    b.manifest.artifactId,
    (await f.storage.readPointer(f.namespace))!.generation,
  );
  await f.installer.rollback(f.namespace);
  assert.equal(
    (await f.makeInstaller().beginLaunch(f.namespace))?.artifactId,
    a.manifest.artifactId,
  );
});
test("unconfirmed launch recovers previous healthy artifact after new process", async (t) => {
  const f = await fixture(t);
  const a = await f.artifact("1.0.0");
  await f.installer.install(a, f.url, { signal: signal() });
  await f.installer.beginLaunch(f.namespace);
  await f.installer.markHealthy(
    f.namespace,
    a.manifest.artifactId,
    (await f.storage.readPointer(f.namespace))!.generation,
  );
  const b = await f.artifact("2.0.0");
  await f.installer.install(b, f.url, { signal: signal() });
  await f.installer.beginLaunch(f.namespace);
  assert.equal(
    (await f.makeInstaller().beginLaunch(f.namespace))?.artifactId,
    a.manifest.artifactId,
  );
  await assert.rejects(
    f.installer.markHealthy(
      f.namespace,
      b.manifest.artifactId,
      (await f.storage.readPointer(f.namespace))!.generation,
    ),
    /Stale/,
  );
});
test("corrupt download preserves healthy pointer and cleans staging", async (t) => {
  const f = await fixture(t);
  const a = await f.artifact("1.0.0");
  await f.installer.install(a, f.url, { signal: signal() });
  await f.installer.beginLaunch(f.namespace);
  await f.installer.markHealthy(
    f.namespace,
    a.manifest.artifactId,
    (await f.storage.readPointer(f.namespace))!.generation,
  );
  const b = await f.artifact("2.0.0");
  f.corrupt();
  await assert.rejects(f.installer.install(b, f.url, { signal: signal() }));
  assert.equal(
    (await f.storage.readPointer(f.namespace))?.current,
    a.manifest.artifactId,
  );
  assert.deepEqual(await fs.readdir(path.join(f.storage.root, "staging")), []);
});
test("signature, compatibility and cancellation fail before staging", async (t) => {
  const f = await fixture(t);
  const a = await f.artifact("1.0.0");
  await assert.rejects(
    f.installer.install(
      { ...a, signature: { ...a.signature, value: "bad" } },
      f.url,
      { signal: signal() },
    ),
    /signature/,
  );
  await assert.rejects(
    f.installer.install(
      { ...a, manifest: { ...a.manifest, platform: "ios" } },
      f.url,
      { signal: signal() },
    ),
  );
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(
    f.installer.install(a, f.url, { signal: cancelled.signal }),
    /cancelled/,
  );
  assert.equal(await f.storage.readPointer(f.namespace), null);
});
test("debug artifact pointer is isolated from release pointer", async (t) => {
  const f = await fixture(t);
  const a = await f.artifact("1.0.0");
  const namespace = await f.installer.install(a, f.url, {
    signal: signal(),
    debugSessionId: "debug-1",
  });
  assert.equal(await f.storage.readPointer(f.namespace), null);
  assert.equal(
    (await f.installer.beginLaunch(namespace))?.artifactId,
    a.manifest.artifactId,
  );
});
test("local corruption refuses offline execution", async (t) => {
  const f = await fixture(t);
  const a = await f.artifact("1.0.0");
  await f.installer.install(a, f.url, { signal: signal() });
  const installed = await f.storage.installedHandle(
    f.namespace,
    a.manifest.artifactId,
  );
  await fs.writeFile(
    await f.storage.resolve(
      await f.storage.fileHandle(installed, "entry.bundle"),
    ),
    "tampered",
  );
  await assert.rejects(f.installer.beginLaunch(f.namespace), /corrupt/);
});
test("atomic pointer failure leaves healthy selection unchanged", async (t) => {
  const f = await fixture(t);
  const a = await f.artifact("1.0.0");
  await f.installer.install(a, f.url, { signal: signal() });
  await f.installer.beginLaunch(f.namespace);
  await f.installer.markHealthy(
    f.namespace,
    a.manifest.artifactId,
    (await f.storage.readPointer(f.namespace))!.generation,
  );
  const b = await f.artifact("2.0.0");
  const original = f.storage.writePointerAtomic.bind(f.storage);
  f.storage.writePointerAtomic = async () => {
    throw Error("injected disk failure");
  };
  await assert.rejects(
    f.installer.install(b, f.url, { signal: signal() }),
    /disk failure/,
  );
  f.storage.writePointerAtomic = original;
  assert.equal(
    (await f.storage.readPointer(f.namespace))?.current,
    a.manifest.artifactId,
  );
  assert.equal(
    (await f.installer.beginLaunch(f.namespace))?.artifactId,
    a.manifest.artifactId,
  );
});
test("HTTP stream cancellation removes partial staging download", async (t) => {
  const f = await fixture(t);
  const server = createServer((_req, res) => {
    res.writeHead(200);
    res.write(Buffer.alloc(1024));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const stage = await f.storage.createStage(f.namespace, "unused");
  const file = await f.storage.fileHandle(stage, "partial.bundle");
  const controller = new AbortController();
  const pending = new NodeDownloader(f.storage).download({
    url: `http://127.0.0.1:${(server.address() as any).port}/large`,
    destinationHandle: file,
    expectedSize: 100000,
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(pending);
  await assert.rejects(fs.stat(await f.storage.resolve(file)), {
    code: "ENOENT",
  });
});
test("portable validator matches real manifest and rejects capability, digest and path tampering", async (t) => {
  const f = await fixture(t);
  const artifact = await f.artifact("1.0.0");
  const { createPortableManifestValidator } =
    await import("./src/portable-validator.ts");
  const validate = createPortableManifestValidator(async (text) =>
    sha256(text),
  );
  const host = { ...artifact.manifest, sdkVersion: "1.0.0" };
  assert.equal(
    (await validate(artifact.manifest, host)).artifactId,
    artifact.manifest.artifactId,
  );
  await assert.rejects(async () =>
    validate(artifact.manifest, { ...host, sdkCapabilities: [] }),
  );
  await assert.rejects(async () =>
    validate(
      { ...artifact.manifest, artifactId: "sha256:" + "0".repeat(64) },
      host,
    ),
  );
  await assert.rejects(async () =>
    validate(
      {
        ...artifact.manifest,
        files: [{ ...artifact.manifest.files[0], path: "../escape" }],
      },
      host,
    ),
  );
});
test("native storage facade works against real file bindings without JS bundle bytes", async (t) => {
  const f = await fixture(t);
  const artifact = await f.artifact("1.0.0");
  const { NativeModuleStorage } = await import("./src/native-storage.ts");
  const { createPortableManifestValidator } =
    await import("./src/portable-validator.ts");
  let sequence = 0;
  const storage = new NativeModuleStorage(
    {
      listChildren: (handle) => f.storage.listChildren(handle),
      acquireModuleLock: async () => "native-facade-test-only",
      releaseModuleLock: async () => {},
      async mkdir(handle) {
        await fs.mkdir(path.dirname(await f.storage.resolve(handle)), {
          recursive: true,
        });
        await fs.mkdir(await f.storage.resolve(handle));
      },
      async removeTree(handle) {
        await fs.rm(await f.storage.resolve(handle), {
          recursive: true,
          force: true,
        });
      },
      async moveDirectory(source, target) {
        const resolved = await f.storage.resolve(target);
        await fs.mkdir(path.dirname(resolved), { recursive: true });
        await fs.rename(await f.storage.resolve(source), resolved);
      },
      async readText(handle) {
        try {
          return await fs.readFile(await f.storage.resolve(handle), "utf8");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
          throw error;
        }
      },
      async writeTextAtomic(handle, text) {
        const resolved = await f.storage.resolve(handle);
        await fs.mkdir(path.dirname(resolved), { recursive: true });
        await fs.writeFile(resolved + ".tmp", text);
        await fs.rename(resolved + ".tmp", resolved);
      },
      inspectFile: (handle) => f.storage.inspectFile(handle),
    },
    () => `native-stage-${++sequence}`,
  );
  const installer = new ModuleInstaller({
    storage,
    downloader: new NodeDownloader(f.storage),
    verifier: nodeSignatureVerifier({ test: f.key }),
    host: { ...artifact.manifest, sdkVersion: "1.0.0" },
    validate: createPortableManifestValidator(async (text) => sha256(text)),
  });
  await installer.install(artifact, f.url, { signal: signal() });
  await installer.beginLaunch(f.namespace);
  await installer.markHealthy(
    f.namespace,
    artifact.manifest.artifactId,
    (await storage.readPointer(f.namespace))!.generation,
  );
  assert.equal(
    (await installer.beginLaunch(f.namespace))?.artifactId,
    artifact.manifest.artifactId,
  );
});

test("module policy cancellation preserves selection/history and cold relaunch does not count crash", async (t) => {
  const f = await fixture(t);
  const a = await f.artifact("1.0.0");
  await f.installer.install(a, f.url, { signal: signal() });
  const launch = (await f.installer.beginLaunch(f.namespace))!;
  const before = (await f.storage.readPointer(f.namespace))!;
  await assert.rejects(
    f.installer.cancelLaunch(
      f.namespace,
      a.manifest.artifactId,
      launch.launchGeneration + 1,
    ),
    /Stale/,
  );
  await f.installer.cancelLaunch(
    f.namespace,
    a.manifest.artifactId,
    launch.launchGeneration,
  );
  const after = (await f.storage.readPointer(f.namespace))!;
  assert.deepEqual(
    after,
    JSON.parse(
      JSON.stringify({
        ...before,
        generation: before.generation + 1,
        launching: null,
        launchStartedAt: undefined,
      }),
    ),
  );
  await assert.rejects(
    f.installer.cancelLaunch(
      f.namespace,
      a.manifest.artifactId,
      launch.launchGeneration,
    ),
    /Stale/,
  );
  const cold = f.makeInstaller();
  const retried = (await cold.beginLaunch(f.namespace))!;
  assert.equal(retried.artifactId, a.manifest.artifactId);
  assert.deepEqual(
    (await f.storage.readPointer(f.namespace))!.failures,
    before.failures,
  );
  await cold.markHealthy(
    f.namespace,
    retried.artifactId,
    retried.launchGeneration,
  );
  await assert.rejects(
    cold.cancelLaunch(
      f.namespace,
      retried.artifactId,
      retried.launchGeneration,
    ),
    /Stale/,
  );
  const failed = (await cold.beginLaunch(f.namespace))!;
  await cold.recordLaunchFailure(
    f.namespace,
    failed.artifactId,
    failed.launchGeneration,
  );
  await assert.rejects(
    cold.cancelLaunch(f.namespace, failed.artifactId, failed.launchGeneration),
    /Stale/,
  );
});
test("module cancellation OS lock race has one winner; write failure and overflow preserve pointer", async (t) => {
  const f = await fixture(t),
    a = await f.artifact("1.0.0");
  await f.installer.install(a, f.url, { signal: signal() });
  const launch = (await f.installer.beginLaunch(f.namespace))!,
    before = await f.storage.readPointer(f.namespace);
  const write = f.storage.writePointerAtomic.bind(f.storage);
  f.storage.writePointerAtomic = async () => {
    throw Error("cancel-write-fault");
  };
  await assert.rejects(
    f.installer.cancelLaunch(
      f.namespace,
      launch.artifactId,
      launch.launchGeneration,
    ),
    /cancel-write-fault/,
  );
  assert.deepEqual(await f.storage.readPointer(f.namespace), before);
  f.storage.writePointerAtomic = write;
  const outcomes = await Promise.allSettled([
    f.installer.cancelLaunch(
      f.namespace,
      launch.artifactId,
      launch.launchGeneration,
    ),
    f
      .makeInstaller()
      .cancelLaunch(f.namespace, launch.artifactId, launch.launchGeneration),
  ]);
  assert.equal(outcomes.filter((v) => v.status === "fulfilled").length, 1);
  const next = (await f.installer.beginLaunch(f.namespace))!;
  await write(f.namespace, {
    ...(await f.storage.readPointer(f.namespace))!,
    generation: Number.MAX_SAFE_INTEGER,
  });
  const saturated = await f.storage.readPointer(f.namespace);
  await assert.rejects(
    f.installer.cancelLaunch(
      f.namespace,
      next.artifactId,
      Number.MAX_SAFE_INTEGER,
    ),
    /exhausted/,
  );
  assert.deepEqual(await f.storage.readPointer(f.namespace), saturated);
});

test("health cancellation before or during verification never dispatches a pointer write", async (t) => {
  for (const phase of ["before", "pointer-read", "inventory"] as const) {
    const f = await fixture(t),
      artifact = await f.artifact("1.0.0");
    await f.installer.install(artifact, f.url, { signal: signal() });
    const launch = (await f.installer.beginLaunch(f.namespace))!;
    const read = f.storage.readPointer.bind(f.storage);
    const verify = f.storage.verifyInventory.bind(f.storage);
    const write = f.storage.writePointerAtomic.bind(f.storage);
    const before = await read(f.namespace);
    const cancelled = new AbortController();
    let verifications = 0,
      writes = 0;
    f.storage.readPointer = async (namespace) => {
      const result = await read(namespace);
      if (phase === "pointer-read") cancelled.abort();
      return result;
    };
    f.storage.verifyInventory = async (handle, envelope) => {
      verifications++;
      await verify(handle, envelope);
      if (phase === "inventory") cancelled.abort();
    };
    f.storage.writePointerAtomic = async (namespace, pointer) => {
      writes++;
      await write(namespace, pointer);
    };
    if (phase === "before") cancelled.abort();
    await assert.rejects(
      f.installer.markHealthy(
        f.namespace,
        launch.artifactId,
        launch.launchGeneration,
        { signal: cancelled.signal },
      ),
      /cancelled/,
    );
    assert.equal(writes, 0, phase);
    assert.equal(verifications, phase === "inventory" ? 1 : 0, phase);
    assert.deepEqual(await read(f.namespace), before, phase);
  }
});

test("health write already dispatched waits for the real receipt even if cancelled", async (t) => {
  const f = await fixture(t),
    artifact = await f.artifact("1.0.0");
  await f.installer.install(artifact, f.url, { signal: signal() });
  const launch = (await f.installer.beginLaunch(f.namespace))!;
  const write = f.storage.writePointerAtomic.bind(f.storage);
  let entered!: () => void, release!: () => void;
  const writing = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const receipt = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.storage.writePointerAtomic = async (namespace, pointer) => {
    entered();
    await receipt;
    await write(namespace, pointer);
  };
  const cancelled = new AbortController();
  let settled = false;
  const confirming = f.installer
    .markHealthy(f.namespace, launch.artifactId, launch.launchGeneration, {
      signal: cancelled.signal,
    })
    .then(() => {
      settled = true;
    });
  await writing;
  cancelled.abort();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  release();
  await confirming;
  const pointer = (await f.storage.readPointer(f.namespace))!;
  assert.equal(pointer.current, launch.artifactId);
  assert.equal(pointer.launching, null);
});

test("health confirmation retains inventory validation, exact ticket and write failure behavior", async (t) => {
  const f = await fixture(t),
    artifact = await f.artifact("1.0.0");
  await f.installer.install(artifact, f.url, { signal: signal() });
  const launch = (await f.installer.beginLaunch(f.namespace))!;
  const before = await f.storage.readPointer(f.namespace);
  await assert.rejects(
    f.installer.markHealthy(
      f.namespace,
      launch.artifactId,
      launch.launchGeneration + 1,
      { signal: signal() },
    ),
    /Stale/,
  );
  const write = f.storage.writePointerAtomic.bind(f.storage);
  f.storage.writePointerAtomic = async () => {
    throw Error("health-write-fault");
  };
  await assert.rejects(
    f.installer.markHealthy(
      f.namespace,
      launch.artifactId,
      launch.launchGeneration,
      { signal: signal() },
    ),
    /health-write-fault/,
  );
  f.storage.writePointerAtomic = write;
  await fs.writeFile(
    await f.storage.resolve(launch.entryHandle),
    "tampered-after-launch",
  );
  await assert.rejects(
    f.installer.markHealthy(
      f.namespace,
      launch.artifactId,
      launch.launchGeneration,
      { signal: signal() },
    ),
    /corrupt/,
  );
  assert.deepEqual(await f.storage.readPointer(f.namespace), before);
});
