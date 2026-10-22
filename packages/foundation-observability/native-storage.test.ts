import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { NodeModuleStorage } from "../foundation-module-runtime/src/node.ts";
import { ModuleScope } from "../foundation-core/src/index.ts";
import {
  NativeDiagnosticsStorage,
  createNativeObservability,
  utf8Bytes,
  type NativeDiagnosticsFiles,
} from "./src/native-storage.ts";
function binding(extra: Partial<NativeDiagnosticsFiles> = {}) {
  let releases = 0;
  return {
    get releases() {
      return releases;
    },
    files: {
      acquireModuleLock: async () => "token",
      releaseModuleLock: async () => {
        releases++;
      },
      readText: async () => null,
      writeTextAtomic: async () => {},
      ...extra,
    } satisfies NativeDiagnosticsFiles,
  };
}
test("controlled namespace, native capabilities and UTF8 byte cap", async () => {
  const b = binding();
  await assert.rejects(
    NativeDiagnosticsStorage.open(b.files, { namespace: "../bad" }),
  );
  const s = await NativeDiagnosticsStorage.open(b.files, {
    namespace: "host",
    maxBytes: 5,
  });
  assert.equal(s.path, "pointers/observability/host.json");
  assert.equal(utf8Bytes("中😀"), 7);
  await assert.rejects(s.writeAtomic("中😀"), { code: "storage-byte-limit" });
  await assert.rejects(s.writeAtomic("\ud800"), { code: "invalid-unicode" });
  await s.writeAtomic("😀");
  await s.dispose();
  assert.equal(b.releases, 1);
});
test("initial read failure and invalid core schema release native lock", async () => {
  const b = binding({
    readText: async () => {
      throw Error("native invalidated");
    },
  });
  await assert.rejects(
    NativeDiagnosticsStorage.open(b.files, { namespace: "host" }),
  );
  assert.equal(b.releases, 1);
  const c = binding({ readText: async () => "bad-json" });
  await assert.rejects(
    createNativeObservability({
      binding: c.files,
      storageOptions: { namespace: "host" },
      context: {
        appId: "app",
        hostVersion: "1",
        runtimeId: "r",
        releaseId: "r",
        buildId: "b",
      },
      id: () => "id",
      sink: { send: async (b) => ({ ack: b.id }) },
    }),
  );
  assert.equal(c.releases, 1);
});
test("dispose waits queued writes, rejects new work, releases once after failed writer", async () => {
  let finish!: () => void;
  const order: string[] = [];
  const b = binding({
    writeTextAtomic: async () => {
      order.push("write");
      await new Promise<void>((r) => (finish = r));
      throw Error("write invalidated");
    },
    releaseModuleLock: async () => {
      order.push("release");
    },
  });
  const s = await NativeDiagnosticsStorage.open(b.files, { namespace: "host" });
  const write = s.writeAtomic("{}");
  await new Promise((r) => setImmediate(r));
  const dispose = s.dispose();
  assert.equal(s.dispose(), dispose);
  await assert.rejects(s.writeAtomic("{}"), { code: "disposed" });
  assert.deepEqual(order, ["write"]);
  finish();
  await assert.rejects(write);
  await dispose;
  assert.deepEqual(order, ["write", "release"]);
});
test("native protocol and invalidate failures never report release success", async () => {
  const b = binding({
    releaseModuleLock: async () => {
      throw Error("provider invalidated");
    },
  });
  const s = await NativeDiagnosticsStorage.open(b.files, { namespace: "host" });
  await assert.rejects(s.dispose(), /invalidated/);
  await assert.rejects(s.dispose(), /invalidated/);
  const c = binding({ writeTextAtomic: async () => true as never });
  const writer = await NativeDiagnosticsStorage.open(c.files, {
    namespace: "host",
  });
  await assert.rejects(writer.writeAtomic("{}"), {
    code: "invalid-native-write-result",
  });
  await writer.dispose();
});
test("scope closure cancels ownership and reports asynchronous release failure", async () => {
  const owner = new ModuleScope({ moduleId: "host", sessionId: "session" });
  const b = binding({
    releaseModuleLock: async () => {
      throw Error("failed release");
    },
  });
  let error: unknown;
  const s = await NativeDiagnosticsStorage.open(b.files, {
    namespace: "host",
    owner,
    onDisposeError: (e) => {
      error = e;
    },
  });
  owner.dispose();
  await assert.rejects(s.dispose());
  await new Promise((r) => setImmediate(r));
  assert.ok(error instanceof Error);
  await assert.rejects(s.read(), { code: "disposed" });
});
test("owner disposed while acquiring lock releases once before initialization returns", async () => {
  const owner = new ModuleScope({ moduleId: "host", sessionId: "session" });
  let done!: (t: string) => void;
  const b = binding({
    acquireModuleLock: () => new Promise((r) => (done = r)),
  });
  const opening = NativeDiagnosticsStorage.open(b.files, {
    namespace: "host",
    owner,
    onDisposeError: () => {},
  });
  owner.dispose();
  done("token");
  await assert.rejects(opening, { code: "disposed" });
  assert.equal(b.releases, 1);
});
/** Uses the existing Python fcntl OS lock and real filesystem implementation, not a native claim. */
test("real filesystem and OS exclusive lock block second live adapter until disposal", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "native-diagnostics-"));
  const files = new NodeModuleStorage(root);
  let seq = 0;
  const held = new Map<string, { release: () => void; done: Promise<void> }>();
  const native: NativeDiagnosticsFiles = {
    acquireModuleLock: async () => {
      const token = `token-${++seq}`;
      let acquired!: () => void;
      const ready = new Promise<void>((r) => (acquired = r));
      let release!: () => void;
      const wait = new Promise<void>((r) => (release = r));
      const done = files.withExclusiveLock(async () => {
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
    releaseModuleLock: async (token) => {
      const lock = held.get(token);
      if (!lock) throw Error("invalid token");
      lock.release();
      await lock.done;
      held.delete(token);
    },
    readText: (p) => files.readText(p),
    writeTextAtomic: (p, v) => files.writeTextAtomic(p, v),
  };
  try {
    const first = await NativeDiagnosticsStorage.open(native, {
      namespace: "host",
    });
    await first.writeAtomic('{"counter":1}');
    let opened = false;
    const secondPromise = NativeDiagnosticsStorage.open(native, {
      namespace: "host",
    }).then((s) => {
      opened = true;
      return s;
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(opened, false);
    await first.dispose();
    const second = await secondPromise;
    assert.equal(await second.read(), '{"counter":1}');
    await second.dispose();
    assert.equal(held.size, 0);
  } finally {
    for (const lock of held.values()) lock.release();
    await Promise.allSettled([...held.values()].map((l) => l.done));
    await rm(root, { recursive: true, force: true });
  }
});
