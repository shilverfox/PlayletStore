import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { generateKeyPairSync, sign } from "node:crypto";
import { spawn } from "node:child_process";
import {
  createArtifactManifest,
  sha256,
} from "../module-contracts/artifact-manifest.mjs";
import { ModuleInstaller, canonicalJson } from "./src/index.ts";
import type { SignedArtifact } from "./src/index.ts";
import {
  NodeModuleStorage,
  nodeManifestValidator,
  nodeSignatureVerifier,
} from "./src/node.ts";
async function fixture(t: any) {
  const root = await fs.mkdtemp(path.join(tmpdir(), "module-repair-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  await fs.mkdir(source);
  const storage = new NodeModuleStorage(path.join(root, "cache"));
  const hash = sha256("runtime");
  let keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const host = {
    platform: "android" as const,
    engineId: "hermes",
    bundleFormat: "metro-js" as const,
    runtimeId: `android:sha256:${hash}`,
    runtimeScope: "build-inputs" as const,
    basePackageFingerprint: hash,
    sdkVersion: "1.0.0",
    sdkCapabilities: [],
  };
  const installer = () =>
    new ModuleInstaller({
      storage,
      host,
      verifier: nodeSignatureVerifier({
        test: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
      }),
      validate: nodeManifestValidator,
      downloader: {
        async download({ destinationHandle }) {
          const target = await storage.resolve(destinationHandle);
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.copyFile(path.join(source, "entry.bundle"), target);
        },
      },
    });
  const signArtifact = (
    manifest: SignedArtifact["manifest"],
  ): SignedArtifact => ({
    manifest,
    signature: {
      algorithm: "ecdsa-p256-sha256",
      keyId: "test",
      value: sign(
        "sha256",
        Buffer.from(canonicalJson(manifest)),
        keys.privateKey,
      ).toString("base64"),
    },
  });
  async function create(version = "1.0.0", moduleId = "demo") {
    await fs.writeFile(path.join(source, "entry.bundle"), `version ${version}`);
    return signArtifact(
      createArtifactManifest(source, {
        platform: host.platform,
        engineId: host.engineId,
        bundleFormat: host.bundleFormat,
        runtimeId: host.runtimeId,
        runtimeScope: host.runtimeScope,
        basePackageFingerprint: hash,
        moduleId,
        moduleVersion: version,
        buildId: version,
        entry: "entry.bundle",
        sdkVersionRange: "*",
        routes: ["App"],
        sdkCapabilities: [],
        dependencies: {},
      }),
    );
  }
  const install = async (manager: ModuleInstaller, artifact: SignedArtifact) =>
    manager.install(artifact, "https://artifact.example/", {
      signal: new AbortController().signal,
    });
  const healthy = async (manager: ModuleInstaller) => {
    const launch = await manager.beginLaunch("release/demo");
    assert.ok(launch);
    await manager.markHealthy(
      "release/demo",
      launch.artifactId,
      launch.launchGeneration,
    );
  };
  return {
    root,
    source,
    storage,
    installer,
    create,
    install,
    healthy,
    rotate: () => {
      keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    },
    signArtifact,
  };
}
test("same content signed by a rotated trusted key atomically refreshes metadata", async (t) => {
  const f = await fixture(t);
  const a = await f.create();
  const first = f.installer();
  await f.install(first, a);
  await f.healthy(first);
  f.rotate();
  const renewed = f.signArtifact(a.manifest);
  const next = f.installer();
  await f.install(next, renewed);
  const installed = await f.storage.installedHandle(
    "release/demo",
    a.manifest.artifactId,
  );
  assert.equal(
    (await f.storage.readManifest(installed)).signature.value,
    renewed.signature.value,
  );
  await f.healthy(next);
  assert.equal((await f.storage.listChildren("quarantine")).length, 0);
});
test("corrupt content and extra inventory are quarantined and repaired without losing previous healthy", async (t) => {
  const f = await fixture(t);
  const manager = f.installer();
  const a = await f.create();
  await f.install(manager, a);
  await f.healthy(manager);
  const b = await f.create("2.0.0");
  await f.install(manager, b);
  await f.healthy(manager);
  const installed = await f.storage.installedHandle(
    "release/demo",
    b.manifest.artifactId,
  );
  await fs.writeFile(
    await f.storage.resolve(installed + "/entry.bundle"),
    "bad",
  );
  await fs.writeFile(
    await f.storage.resolve(installed + "/extra.bundle"),
    "extra",
  );
  await f.install(manager, b);
  assert.equal((await f.storage.listChildren("quarantine")).length, 1);
  assert.equal(
    (await f.storage.readPointer("release/demo"))?.previous,
    a.manifest.artifactId,
  );
  await f.healthy(manager);
  await assert.rejects(
    fs.stat(await f.storage.resolve(installed + "/extra.bundle")),
    { code: "ENOENT" },
  );
});
test("interruption after quarantine restores old directory and retains previous healthy fallback", async (t) => {
  const f = await fixture(t);
  const manager = f.installer();
  const a = await f.create();
  await f.install(manager, a);
  await f.healthy(manager);
  const b = await f.create("2.0.0");
  await f.install(manager, b);
  await f.healthy(manager);
  const target = await f.storage.installedHandle(
    "release/demo",
    b.manifest.artifactId,
  );
  await fs.writeFile(await f.storage.resolve(target + "/entry.bundle"), "bad");
  const move = f.storage.moveDirectory.bind(f.storage);
  f.storage.moveDirectory = async (from, to) => {
    await move(from, to);
    if (from === target) throw Error("simulated process interruption");
  };
  await assert.rejects(f.install(manager, b), /interruption/);
  f.storage.moveDirectory = move;
  assert.equal((await f.storage.listChildren("journals")).length, 1);
  const launch = await f.installer().beginLaunch("release/demo");
  assert.equal(launch?.artifactId, a.manifest.artifactId);
  assert.equal((await f.storage.listChildren("journals")).length, 0);
});
test("interruption after new directory rename recovers verified replacement", async (t) => {
  const f = await fixture(t);
  const manager = f.installer();
  const a = await f.create();
  await f.install(manager, a);
  await f.healthy(manager);
  const target = await f.storage.installedHandle(
    "release/demo",
    a.manifest.artifactId,
  );
  await fs.writeFile(await f.storage.resolve(target + "/entry.bundle"), "bad");
  const move = f.storage.moveDirectory.bind(f.storage);
  f.storage.moveDirectory = async (from, to) => {
    await move(from, to);
    if (from.startsWith("staging/")) throw Error("after commit interruption");
  };
  await assert.rejects(f.install(manager, a), /interruption/);
  f.storage.moveDirectory = move;
  assert.equal(
    (await f.installer().beginLaunch("release/demo"))?.artifactId,
    a.manifest.artifactId,
  );
  assert.equal((await f.storage.listChildren("journals")).length, 0);
});
test("launch pointer persistence failure never falls back and executes another version", async (t) => {
  const f = await fixture(t);
  const manager = f.installer();
  const a = await f.create();
  await f.install(manager, a);
  await f.healthy(manager);
  const b = await f.create("2.0.0");
  await f.install(manager, b);
  const write = f.storage.writePointerAtomic.bind(f.storage);
  f.storage.writePointerAtomic = async () => {
    throw Error("disk full");
  };
  await assert.rejects(manager.beginLaunch("release/demo"), /disk full/);
  f.storage.writePointerAtomic = write;
  assert.equal(
    (await f.storage.readPointer("release/demo"))?.candidate,
    b.manifest.artifactId,
  );
});
test("three unconfirmed current launches block it and select previous; stale health rejected", async (t) => {
  const f = await fixture(t);
  const manager = f.installer();
  const a = await f.create();
  await f.install(manager, a);
  await f.healthy(manager);
  const b = await f.create("2.0.0");
  await f.install(manager, b);
  await f.healthy(manager);
  const first = await manager.beginLaunch("release/demo");
  for (let count = 0; count < 2; count++)
    assert.equal(
      (await f.installer().beginLaunch("release/demo"))?.artifactId,
      b.manifest.artifactId,
    );
  const recovered = await f.installer().beginLaunch("release/demo");
  assert.equal(recovered?.artifactId, a.manifest.artifactId);
  await assert.rejects(
    manager.markHealthy(
      "release/demo",
      b.manifest.artifactId,
      first!.launchGeneration,
    ),
    /Stale/,
  );
  assert.ok(
    (await f.storage.readPointer("release/demo"))?.blocked?.includes(
      b.manifest.artifactId,
    ),
  );
});
test("startup removes only module-owned abandoned stages", async (t) => {
  const f = await fixture(t);
  const abandoned = await f.storage.createStage("release/demo", "unused");
  await fs.mkdir(await f.storage.resolve("staging/other-download"), {
    recursive: true,
  });
  await f.storage.withExclusiveLock(() => f.storage.recoverTransactions());
  await assert.rejects(fs.stat(await f.storage.resolve(abandoned)), {
    code: "ENOENT",
  });
  assert.ok(
    (
      await fs.stat(await f.storage.resolve("staging/other-download"))
    ).isDirectory(),
  );
});
test("OS flock prevents another process entering until release", async (t) => {
  const f = await fixture(t);
  const script = `import {NodeModuleStorage} from ${JSON.stringify(new URL("./src/node.ts", import.meta.url).href)};const s=new NodeModuleStorage(process.argv[1]);await s.withExclusiveLock(async()=>{console.log('entered');});`;
  let output = "";
  let child: ReturnType<typeof spawn> | undefined;
  await f.storage.withExclusiveLock(async () => {
    child = spawn(
      process.execPath,
      ["--input-type=module", "-e", script, f.storage.root],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stdout!.on("data", (data) => {
      output += data;
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(output, "");
  });
  await new Promise<void>((resolve, reject) => {
    child!.once("exit", (code) =>
      code === 0 ? resolve() : reject(Error("lock child failed")),
    );
  });
  assert.match(output, /entered/);
});
test("health generation prevents an old callback confirming a new launch of the same artifact", async (t) => {
  const f = await fixture(t);
  const manager = f.installer();
  const a = await f.create();
  await f.install(manager, a);
  await f.healthy(manager);
  const first = await manager.beginLaunch("release/demo");
  await manager.recordLaunchFailure(
    "release/demo",
    first!.artifactId,
    first!.launchGeneration,
  );
  const second = await manager.beginLaunch("release/demo");
  await assert.rejects(
    manager.markHealthy(
      "release/demo",
      a.manifest.artifactId,
      first!.launchGeneration,
    ),
    /Stale/,
  );
  await manager.markHealthy(
    "release/demo",
    a.manifest.artifactId,
    second!.launchGeneration,
  );
  assert.equal(
    (await f.storage.readPointer("release/demo"))?.failures?.[
      a.manifest.artifactId
    ],
    0,
  );
});
test("OS lock releases when its owning Node process is terminated", async (t) => {
  const f = await fixture(t);
  const script = `import {NodeModuleStorage} from ${JSON.stringify(new URL("./src/node.ts", import.meta.url).href)};await new NodeModuleStorage(process.argv[1]).withExclusiveLock(async()=>{console.log('entered');await new Promise(()=>{});});`;
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", script, f.storage.root],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  t.after(() => child.kill("SIGKILL"));
  await new Promise<void>((resolve, reject) => {
    child.stdout!.once("data", () => resolve());
    child.once("error", reject);
  });
  child.kill("SIGKILL");
  let entered = false;
  await f.storage.withExclusiveLock(async () => {
    entered = true;
  });
  assert.equal(entered, true);
});
test("failed atomic signature metadata update keeps old metadata and healthy pointer", async (t) => {
  const f = await fixture(t);
  const manager = f.installer();
  const a = await f.create();
  await f.install(manager, a);
  await f.healthy(manager);
  f.rotate();
  const renewed = f.signArtifact(a.manifest);
  const write = f.storage.writeTextAtomic.bind(f.storage);
  f.storage.writeTextAtomic = async (handle, text) => {
    if (
      handle.startsWith("installed/") &&
      handle.endsWith("/signed-artifact.json")
    )
      throw Error("metadata atomic write failed");
    await write(handle, text);
  };
  await assert.rejects(f.install(f.installer(), renewed), /metadata atomic/);
  f.storage.writeTextAtomic = write;
  const installed = await f.storage.installedHandle(
    "release/demo",
    a.manifest.artifactId,
  );
  assert.equal(
    (await f.storage.readManifest(installed)).signature.value,
    a.signature.value,
  );
  assert.equal(
    (await f.storage.readPointer("release/demo"))?.current,
    a.manifest.artifactId,
  );
});

test("detached two-module installs never read or mutate legacy launching pointers", async (t) => {
  const f = await fixture(t);
  const a = await f.create();
  const manager = f.installer();
  await f.install(manager, a);
  await manager.beginLaunch("release/demo");
  const before = await f.storage.readPointer("release/demo");
  const read = f.storage.readPointer.bind(f.storage);
  const write = f.storage.writePointerAtomic.bind(f.storage);
  f.storage.readPointer = async () => {
    throw Error("detached read pointer");
  };
  f.storage.writePointerAtomic = async () => {
    throw Error("detached wrote pointer");
  };
  const options = { signal: new AbortController().signal };
  const first = await manager.installDetached(
    a,
    "https://artifact.example/",
    options,
  );
  assert.equal(first.namespace, "release/demo");
  await f.storage.verifyInventory(first.handle, a);
  const b = await f.create("1.0.0", "second");
  const second = await manager.installDetached(
    b,
    "https://artifact.example/",
    options,
  );
  assert.equal(second.namespace, "release/second");
  await f.storage.verifyInventory(second.handle, b);
  f.storage.readPointer = read;
  f.storage.writePointerAtomic = write;
  assert.deepEqual(await read("release/demo"), before);
  assert.equal(await read("release/second"), null);
});
test("detached metadata rotation and corrupt repair preserve healthy selection", async (t) => {
  const f = await fixture(t);
  const a = await f.create();
  const first = f.installer();
  await f.install(first, a);
  await f.healthy(first);
  const before = await f.storage.readPointer("release/demo");
  f.rotate();
  const renewed = f.signArtifact(a.manifest);
  const manager = f.installer();
  const options = { signal: new AbortController().signal };
  const installed = await manager.installDetached(
    renewed,
    "https://artifact.example/",
    options,
  );
  assert.deepEqual(await f.storage.readManifest(installed.handle), renewed);
  await fs.writeFile(
    await f.storage.resolve(installed.handle + "/entry.bundle"),
    "corrupt",
  );
  await fs.writeFile(
    await f.storage.resolve(installed.handle + "/extra.txt"),
    "extra",
  );
  await manager.installDetached(renewed, "https://artifact.example/", options);
  await f.storage.verifyInventory(installed.handle, renewed);
  assert.ok((await f.storage.listChildren("quarantine")).length > 0);
  assert.deepEqual(await f.storage.readPointer("release/demo"), before);
});
test("launch rejects extra-only inventory although all declared hashes match", async (t) => {
  const f = await fixture(t);
  const a = await f.create();
  const manager = f.installer();
  await f.install(manager, a);
  const handle = await f.storage.installedHandle(
    "release/demo",
    a.manifest.artifactId,
  );
  await fs.mkdir(await f.storage.resolve(handle + "/rogue"));
  await assert.rejects(
    manager.beginLaunch("release/demo"),
    /inventory corrupted/,
  );
  assert.equal((await f.storage.readPointer("release/demo"))?.launching, null);
});
test("failed detached file transfer cleans stage and leaves no selection", async (t) => {
  const f = await fixture(t);
  const a = await f.create();
  await fs.rm(path.join(f.source, "entry.bundle"));
  await assert.rejects(
    f
      .installer()
      .installDetached(a, "https://artifact.example/", {
        signal: new AbortController().signal,
      }),
    /ENOENT/,
  );
  assert.equal((await f.storage.listChildren("staging")).length, 0);
  assert.equal(await f.storage.readPointer("release/demo"), null);
});
