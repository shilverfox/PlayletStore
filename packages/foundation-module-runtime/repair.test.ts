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
import { NativeModuleStorage } from "./src/native-storage.ts";
import {
  recoverRepairs,
  type RepairRegistration,
} from "./src/repair-transactions.ts";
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
test("same content signed by a rotated trusted key replaces metadata through quarantine", async (t) => {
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
  const isolated = await f.storage.listChildren("quarantine");
  assert.equal(isolated.length, 1);
  assert.deepEqual(
    await f.storage.readManifest(`quarantine/${isolated[0]!.name}`),
    a,
  );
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
test("failed replacement journal write keeps old metadata and healthy pointer", async (t) => {
  const f = await fixture(t);
  const manager = f.installer();
  const a = await f.create();
  await f.install(manager, a);
  await f.healthy(manager);
  f.rotate();
  const renewed = f.signArtifact(a.manifest);
  const write = f.storage.writeTextAtomic.bind(f.storage);
  f.storage.writeTextAtomic = async (handle, text) => {
    if (handle.startsWith("installed/"))
      throw Error("installed write forbidden");
    if (handle.startsWith("journals/"))
      throw Error("replacement journal write failed");
    await write(handle, text);
  };
  await assert.rejects(
    f.install(f.installer(), renewed),
    /replacement journal/,
  );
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
    f.installer().installDetached(a, "https://artifact.example/", {
      signal: new AbortController().signal,
    }),
    /ENOENT/,
  );
  assert.equal((await f.storage.listChildren("staging")).length, 0);
  assert.equal(await f.storage.readPointer("release/demo"), null);
});

/** Real FS and ModuleInstaller signature checks, with the Source3 immutable-write contract. */
function strictInstalledPort(
  f: Awaited<ReturnType<typeof fixture>>,
  admit: (registration: RepairRegistration) => Promise<void> = async () => {},
) {
  const registrations: RepairRegistration[] = [];
  const events: string[] = [];
  let id = 0;
  const write = f.storage.writeTextAtomic.bind(f.storage);
  f.storage.writeTextAtomic = async (handle, text) => {
    events.push(`write:${handle}`);
    if (handle.startsWith("installed/")) throw Error("E_RELEASE_IMMUTABLE");
    await write(handle, text);
  };
  const port = new NativeModuleStorage(
    {
      listChildren: f.storage.listChildren.bind(f.storage),
      readText: f.storage.readText.bind(f.storage),
      writeTextAtomic: (handle, text) =>
        f.storage.writeTextAtomic(handle, text),
      inspectFile: f.storage.inspectFile.bind(f.storage),
      mkdir: async () => {
        throw Error("unused mkdir");
      },
      removeTree: f.storage.removeTree.bind(f.storage),
      moveDirectory: async (from, to) => {
        events.push(`move:${from}->${to}`);
        await f.storage.moveDirectory(from, to);
      },
      acquireModuleLock: async () => {
        throw Error("outer real OS lock required");
      },
      releaseModuleLock: async () => {
        throw Error("outer real OS lock required");
      },
    },
    () => `release-v3-test-${++id}`,
    {
      async beforeCreateRepair(namespace, registration) {
        assert.equal(namespace, "release/demo");
        assert.equal(
          registration.target.split("/").slice(0, 3).join("/"),
          "installed/release/demo",
        );
        assert.equal(
          registration.journal,
          `journals/${registration.quarantine.slice("quarantine/".length)}.json`,
        );
        events.push(`register:${registration.journal}`);
        await admit(registration);
        registrations.push(registration);
      },
    },
  );
  f.storage.commitStage = port.commitStage.bind(port);
  return { registrations, events };
}

test("identical detached reinstallation is a no-op under strict installed immutability", async (t) => {
  const f = await fixture(t);
  const artifact = await f.create();
  const port = strictInstalledPort(f);
  const options = { signal: new AbortController().signal };
  const handle = (
    await f
      .installer()
      .installDetached(artifact, "https://artifact.example/", options)
  ).handle;
  const metadata = await fs.stat(
    await f.storage.resolve(`${handle}/signed-artifact.json`),
  );
  port.events.length = 0;
  await f
    .installer()
    .installDetached(artifact, "https://artifact.example/", options);
  assert.equal(port.registrations.length, 0);
  assert.equal(
    port.events.some(
      (event) =>
        event.startsWith("write:installed/") || event.startsWith("move:"),
    ),
    false,
  );
  assert.equal(
    (await fs.stat(await f.storage.resolve(`${handle}/signed-artifact.json`)))
      .mtimeMs,
    metadata.mtimeMs,
  );
  assert.deepEqual(await f.storage.readManifest(handle), artifact);
  assert.equal((await f.storage.listChildren("staging")).length, 0);
  assert.equal((await f.storage.listChildren("journals")).length, 0);
  assert.equal((await f.storage.listChildren("quarantine")).length, 0);
});

test("valid changed envelope uses registered replacement without installed writes", async (t) => {
  const f = await fixture(t);
  const artifact = await f.create();
  const port = strictInstalledPort(f);
  await f.install(f.installer(), artifact);
  const renewed = f.signArtifact(artifact.manifest);
  assert.notEqual(renewed.signature.value, artifact.signature.value);
  port.events.length = 0;
  await f.install(f.installer(), renewed);
  assert.equal(port.registrations.length, 1);
  const registration = port.registrations[0]!;
  assert.equal(port.events[0], `register:${registration.journal}`);
  assert.ok(
    port.events.indexOf(`write:${registration.journal}`) <
      port.events.indexOf(
        `move:${registration.target}->${registration.quarantine}`,
      ),
  );
  assert.deepEqual(await f.storage.readManifest(registration.target), renewed);
  assert.deepEqual(
    await f.storage.readManifest(registration.quarantine),
    artifact,
  );
  assert.equal(
    port.events.some((event) => event.startsWith("write:installed/")),
    false,
  );
});

test("JSON-equivalent but byte-different envelope is replaced rather than treated as a no-op", async (t) => {
  const f = await fixture(t);
  const artifact = await f.create();
  const port = strictInstalledPort(f);
  await f.install(f.installer(), artifact);
  const handle = await f.storage.installedHandle(
    "release/demo",
    artifact.manifest.artifactId,
  );
  const oldText = JSON.stringify(artifact, null, 2);
  await fs.writeFile(
    await f.storage.resolve(`${handle}/signed-artifact.json`),
    oldText,
  );
  await f.install(f.installer(), artifact);
  assert.equal(port.registrations.length, 1);
  assert.equal(
    await f.storage.readText(`${handle}/signed-artifact.json`),
    JSON.stringify(artifact),
  );
  assert.equal(
    await f.storage.readText(
      `${port.registrations[0]!.quarantine}/signed-artifact.json`,
    ),
    oldText,
  );
});

for (const damage of [
  "missing-content",
  "corrupt-content",
  "missing-metadata",
] as const) {
  test(`identical metadata never conceals ${damage} under the strict port`, async (t) => {
    const f = await fixture(t);
    const artifact = await f.create();
    const port = strictInstalledPort(f);
    await f.install(f.installer(), artifact);
    const handle = await f.storage.installedHandle(
      "release/demo",
      artifact.manifest.artifactId,
    );
    const file = await f.storage.resolve(
      `${handle}/${damage === "missing-metadata" ? "signed-artifact.json" : "entry.bundle"}`,
    );
    if (damage === "corrupt-content") await fs.writeFile(file, "corrupt");
    else await fs.unlink(file);
    await f.install(f.installer(), artifact);
    assert.equal(port.registrations.length, 1);
    await f.storage.verifyInventory(handle, artifact);
    assert.deepEqual(await f.storage.readManifest(handle), artifact);
  });
}

test("invalid signature cannot use identical-content idempotency", async (t) => {
  const f = await fixture(t);
  const artifact = await f.create();
  const port = strictInstalledPort(f);
  await f.install(f.installer(), artifact);
  port.events.length = 0;
  const invalid = structuredClone(artifact);
  invalid.signature.value = Buffer.alloc(64).toString("base64");
  await assert.rejects(f.install(f.installer(), invalid), /signature/i);
  assert.deepEqual(port.events, []);
  assert.equal(port.registrations.length, 0);
});

test("repair registration rejection precedes journal and directory publication", async (t) => {
  const f = await fixture(t);
  const artifact = await f.create();
  const port = strictInstalledPort(f, async () => {
    throw Error("wrong repair owner");
  });
  await f.install(f.installer(), artifact);
  const before = await f.storage.readPointer("release/demo");
  port.events.length = 0;
  await assert.rejects(
    f.install(f.installer(), f.signArtifact(artifact.manifest)),
    /wrong repair owner/,
  );
  assert.equal(port.events.length, 1);
  assert.match(port.events[0]!, /^register:journal/);
  assert.equal(port.registrations.length, 0);
  assert.equal((await f.storage.listChildren("journals")).length, 0);
  assert.equal((await f.storage.listChildren("quarantine")).length, 0);
  assert.deepEqual(await f.storage.readPointer("release/demo"), before);
});

for (const cut of ["prepared", "isolated", "published", "committed"] as const) {
  test(`changed-envelope cold recovery after ${cut} preserves exact old/new signed bytes`, async (t) => {
    const f = await fixture(t);
    const artifact = await f.create();
    const port = strictInstalledPort(f);
    await f.install(f.installer(), artifact);
    await f.healthy(f.installer());
    const before = await f.storage.readPointer("release/demo");
    const renewed = f.signArtifact(artifact.manifest);
    const write = f.storage.writeTextAtomic.bind(f.storage);
    const move = f.storage.moveDirectory.bind(f.storage);
    f.storage.writeTextAtomic = async (handle, text) => {
      await write(handle, text);
      if (handle.startsWith("journals/") && JSON.parse(text).phase === cut)
        throw Error(`cut-${cut}`);
    };
    f.storage.moveDirectory = async (from, to) => {
      await move(from, to);
      if (
        (cut === "isolated" && to.startsWith("quarantine/")) ||
        (cut === "published" && from.startsWith("staging/"))
      )
        throw Error(`cut-${cut}`);
    };
    await assert.rejects(
      f.install(f.installer(), renewed),
      new RegExp(`cut-${cut}`),
    );
    assert.equal(port.registrations.length, 1);
    f.storage.writeTextAtomic = write;
    f.storage.moveDirectory = move;
    const cold = new NodeModuleStorage(f.storage.root);
    await cold.withExclusiveLock(() => recoverRepairs(cold));
    const target = await cold.installedHandle(
      "release/demo",
      artifact.manifest.artifactId,
    );
    assert.deepEqual(
      await cold.readManifest(target),
      cut === "prepared" || cut === "isolated" ? artifact : renewed,
    );
    await cold.verifyInventory(target, renewed);
    assert.deepEqual(await cold.readPointer("release/demo"), before);
    assert.equal((await cold.listChildren("journals")).length, 0);
    assert.equal((await cold.listChildren("staging")).length, 0);
    await cold.withExclusiveLock(() => recoverRepairs(cold));
    assert.deepEqual(await cold.readPointer("release/demo"), before);
  });
}

for (const damage of ["missing", "corrupt"] as const) {
  test(`${damage} staged content is rejected before an identical target can hide it`, async (t) => {
    const f = await fixture(t);
    const artifact = await f.create();
    const port = strictInstalledPort(f);
    await f.install(f.installer(), artifact);
    const target = await f.storage.installedHandle(
      "release/demo",
      artifact.manifest.artifactId,
    );
    const stage = await f.storage.createStage(
      "release/demo",
      artifact.manifest.artifactId,
    );
    const file = await f.storage.resolve(`${stage}/entry.bundle`);
    await fs.copyFile(path.join(f.source, "entry.bundle"), file);
    await f.storage.writeManifest(stage, artifact);
    if (damage === "missing") await fs.unlink(file);
    else await fs.writeFile(file, "invalid staged bytes");
    port.events.length = 0;
    await f.storage.withExclusiveLock(async () => {
      await assert.rejects(
        f.storage.commitStage(
          stage,
          "release/demo",
          artifact.manifest.artifactId,
        ),
        /Staged inventory invalid/,
      );
    });
    assert.deepEqual(port.events, []);
    assert.equal(port.registrations.length, 0);
    assert.deepEqual(await f.storage.readManifest(target), artifact);
    assert.equal((await f.storage.listChildren("quarantine")).length, 0);
  });
}
