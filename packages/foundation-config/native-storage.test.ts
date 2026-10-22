import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHmac } from "node:crypto";
import { spawn } from "node:child_process";
import { TestFiles } from "./test-files.mjs";
import {
  createNativeConfigStore,
  type NativeConfigFiles,
} from "./src/native-storage.ts";
const installationId = "c".repeat(32);
const key = "a".repeat(64),
  other = "b".repeat(64);
const signal = () => new AbortController().signal;
const integrity = {
  seal: async (scope: string, body: string) =>
    createHmac("sha256", "test-only-host-key")
      .update(scope + "\n" + body)
      .digest("base64"),
  verify: async (scope: string, body: string, seal: string) =>
    seal === (await integrity.seal(scope, body)),
};
async function value(version = 1, revision = version) {
  const body = JSON.stringify({
    schemaVersion: 1,
    scopeKey: key,
    version,
    maxRevision: revision,
    kills: [],
    last: {
      payload: {
        schemaVersion: 1,
        appId: "a",
        environment: "development",
        channel: "internal",
        platform: "android",
        runtimeId: "android:sha256:" + key,
        audienceId: "synthetic",
        declarationSha256: key,
        revision,
        issuedAt: 1,
        expiresAt: 100,
        config: {
          features: {},
          disabledModules: [],
          disableMode: "new-entry-and-next-restart",
        },
      },
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "test",
        value: "test-origin-signature-core-revalidates",
      },
    },
  });
  return { body, seal: await integrity.seal(key, body) };
}
async function fixture(t: test.TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "native-config-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fs = new TestFiles(root),
    held = new Map<string, { release: () => void; done: Promise<void> }>();
  let n = 0;
  const files: NativeConfigFiles = {
    async acquireModuleLock(name, timeout) {
      assert.equal(name, "cfg-" + key.slice(0, 60));
      assert.equal(timeout, 10000);
      let acquired!: () => void, release!: () => void;
      const ready = new Promise<void>((r) => {
          acquired = r;
        }),
        stop = new Promise<void>((r) => {
          release = r;
        }),
        token = String(++n);
      const done = fs.withExclusiveLock(async () => {
        acquired();
        await stop;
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
      const lock = held.get(token);
      assert.ok(lock);
      lock.release();
      await lock.done;
      held.delete(token);
    },
    readText: (p) => fs.readText(p),
    writeTextAtomic: (p, s) => fs.writeTextAtomic(p, s),
  };
  const create = () =>
    createNativeConfigStore(files, {
      integrity,
      installationId,
      enrollment: fs,
      watermark: fs.watermark,
    });
  return {
    root,
    fs,
    held,
    files,
    create,
    path: `pointers/configs/${key}.json`,
  };
}
test("real filesystem / OS lock: CAS race, new adapter restart, corrupt old seal fails even stale CAS", async (t) => {
  const f = await fixture(t),
    a = f.create(),
    b = f.create();
  assert.equal(await a.read(key, signal()), null);
  assert.deepEqual(
    (
      await Promise.all([
        a.compareAndSwap(key, 0, await value(), signal()),
        b.compareAndSwap(key, 0, await value(), signal()),
      ])
    ).sort(),
    [false, true],
  );
  assert.deepEqual(await f.create().read(key, signal()), await value());
  const bad = { ...(await value()), seal: "tampered" };
  await f.fs.writeTextAtomic(f.path, JSON.stringify(bad));
  await assert.rejects(
    a.compareAndSwap(key, 99, await value(100), signal()),
    /storage-invalid-seal/,
  );
  assert.deepEqual(JSON.parse((await f.fs.readText(f.path))!), bad);
  assert.equal(f.held.size, 0);
});
test("real cross-process Node adapters share Python flock and only one zero-version CAS commits", async (t) => {
  const f = await fixture(t);
  const module = new URL("./src/native-storage.ts", import.meta.url).href,
    nodeModule = new URL("./test-files.mjs", import.meta.url).href;
  const code = `import {TestFiles} from ${JSON.stringify(nodeModule)};import {createNativeConfigStore} from ${JSON.stringify(module)};import {createHmac} from 'node:crypto';const fs=new TestFiles(process.argv[1]);let release,done;const files={acquireModuleLock:async()=>{let ready;const p=new Promise(r=>ready=r),s=new Promise(r=>release=r);done=fs.withExclusiveLock(async()=>{ready();await s});await p;return 'held'},releaseModuleLock:async()=>{release();await done},readText:p=>fs.readText(p),writeTextAtomic:(p,s)=>fs.writeTextAtomic(p,s)};const integrity={verify:async(k,b,s)=>createHmac('sha256','test-only-host-key').update(k+'\\n'+b).digest('base64')===s};const store=createNativeConfigStore(files,{integrity,installationId:"cccccccccccccccccccccccccccccccc",enrollment:fs,watermark:fs.watermark});console.log(await store.compareAndSwap(process.argv[2],0,JSON.parse(process.argv[3]),new AbortController().signal));await store.dispose();`;
  const run = () =>
    new Promise<string>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          code,
          f.root,
          key,
          JSON.stringify(valueRecord),
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let out = "",
        err = "";
      child.stdout.on("data", (d) => {
        out += String(d);
      });
      child.stderr.on("data", (d) => {
        err += String(d);
      });
      child.on("error", reject);
      child.on("close", (c) =>
        c === 0 ? resolve(out.trim()) : reject(Error(err)),
      );
    });
  const valueRecord = await value();
  assert.deepEqual((await Promise.all([run(), run()])).sort(), [
    "false",
    "true",
  ]);
});
test("cancel while native acquire resolves late: prompt rejection, release token, dispose waits", async (t) => {
  const f = await fixture(t),
    acquire = f.files.acquireModuleLock;
  let unlock!: () => void;
  const wait = new Promise<void>((r) => {
    unlock = r;
  });
  f.files.acquireModuleLock = async (n, ms) => {
    await wait;
    return acquire(n, ms);
  };
  const a = f.create(),
    controller = new AbortController(),
    read = a.read(key, controller.signal);
  controller.abort();
  await assert.rejects(read, /cancelled/);
  let disposed = false;
  const done = a.dispose().then(() => {
    disposed = true;
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(disposed, false);
  unlock();
  await done;
  assert.equal(f.held.size, 0);
  assert.equal(await f.fs.readText(f.path), null);
});
test("cancel during native write retains OS lock until physical commit and prevents overlapping CAS", async (t) => {
  const f = await fixture(t),
    write = f.files.writeTextAtomic;
  let entered!: () => void, finish!: () => void;
  const ready = new Promise<void>((r) => {
      entered = r;
    }),
    wait = new Promise<void>((r) => {
      finish = r;
    });
  f.files.writeTextAtomic = async (p, s) => {
    entered();
    await wait;
    await write(p, s);
  };
  const a = f.create(),
    controller = new AbortController(),
    cas = a.compareAndSwap(key, 0, await value(), controller.signal);
  await ready;
  controller.abort();
  await assert.rejects(cas, /cancelled/);
  let nextDone = false;
  const b = f.create(),
    next = b.compareAndSwap(key, 0, await value(), signal()).then((v) => {
      nextDone = true;
      return v;
    });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(nextDone, false);
  finish();
  assert.equal(await next, false);
  await a.dispose();
  assert.equal(f.held.size, 0);
});
test("invalid version/scope/size/UTF8 and failed write leave last trusted bytes intact", async (t) => {
  const f = await fixture(t),
    a = f.create();
  await a.compareAndSwap(key, 0, await value(), signal());
  const before = await f.fs.readText(f.path);
  await assert.rejects(
    a.compareAndSwap(key, 1, await value(3), signal()),
    /storage-invalid-version/,
  );
  await assert.rejects(a.compareAndSwap(key, 1, await value(2, 0), signal()));
  assert.throws(() => a.read(other, signal()), /storage-scope-mismatch/);
  const small = createNativeConfigStore(f.files, {
    integrity,
    installationId,
    enrollment: f.fs,
    watermark: f.fs.watermark,
    maxBytes: 10,
  });
  await assert.rejects(small.read(key, signal()), /storage-byte-limit/);
  const invalid = { body: "\ud800", seal: "valid" };
  await assert.rejects(
    a.compareAndSwap(key, 1, invalid, signal()),
    /storage-invalid-utf8/,
  );
  f.files.writeTextAtomic = async () => {
    throw Error("disk full");
  };
  await assert.rejects(
    a.compareAndSwap(key, 1, await value(2), signal()),
    /disk full/,
  );
  assert.equal(await f.fs.readText(f.path), before);
  assert.equal(f.held.size, 0);
});
test("logical IO timeout is bounded and a late-acquired native token still releases", async (t) => {
  const f = await fixture(t),
    acquire = f.files.acquireModuleLock;
  let proceed!: () => void;
  const wait = new Promise<void>((r) => {
    proceed = r;
  });
  f.files.acquireModuleLock = async (n, ms) => {
    await wait;
    return acquire(n, ms);
  };
  const a = createNativeConfigStore(f.files, {
    integrity,
    installationId,
    enrollment: f.fs,
    watermark: f.fs.watermark,
    operationTimeoutMs: 10,
  });
  await assert.rejects(a.read(key, signal()), /storage-timeout/);
  proceed();
  await a.dispose();
  assert.equal(f.held.size, 0);
});
test("same instance refuses a removed or rolled back previously trusted file", async (t) => {
  const f = await fixture(t),
    a = f.create(),
    old = await value(1);
  await a.compareAndSwap(key, 0, old, signal());
  await a.compareAndSwap(key, 1, await value(2), signal());
  await f.fs.writeTextAtomic(f.path, JSON.stringify(old));
  await assert.rejects(a.read(key, signal()), /storage-watermark-mismatch/);
  await rm(path.join(f.root, f.path));
  await assert.rejects(
    a.read(key, signal()),
    /storage-(record|watermark)-missing/,
  );
});
test("secure enrollment boundary: deletion stays fail closed after adapter restart; first-write crash is enrolled before any file exists", async (t) => {
  const f = await fixture(t),
    a = f.create();
  assert.equal(await a.read(key, signal()), null);
  await a.compareAndSwap(key, 0, await value(), signal());
  await a.dispose();
  assert.equal(await f.fs.isEnrolled(key, installationId), true);
  await rm(path.join(f.root, f.path));
  await assert.rejects(
    f.create().read(key, signal()),
    /storage-(record|watermark)-missing/,
  );
  const g = await fixture(t);
  g.files.writeTextAtomic = async () => {
    assert.equal(await g.fs.isEnrolled(key, installationId), true);
    throw Error("crash before rename");
  };
  await assert.rejects(
    g.create().compareAndSwap(key, 0, await value(), signal()),
    /crash before rename/,
  );
  assert.equal(await g.fs.readText(g.path), null);
  await assert.rejects(
    g.create().read(key, signal()),
    /storage-(record|watermark)-missing/,
  );
  assert.equal(g.held.size, 0);
});
test("installation-scoped enrollment: simulated iOS keychain residue never marks a new app install enrolled", async (t) => {
  const f = await fixture(t);
  await f.fs.enroll(key, installationId);
  // Reinstall has a new AppInfo installationId and an empty sandbox; same secure provider survives.
  const fresh = createNativeConfigStore(f.files, {
    integrity,
    installationId: "d".repeat(32),
    enrollment: f.fs,
    watermark: f.fs.watermark,
  });
  assert.equal(await fresh.read(key, signal()), null);
  await fresh.compareAndSwap(key, 0, await value(), signal());
  assert.equal(await f.fs.isEnrolled(key, "d".repeat(32)), true);
  const invalid = createNativeConfigStore(f.files, {
    integrity,
    installationId,
    enrollment: {
      isEnrolled: async () => "false" as unknown as boolean,
      enroll: async () => {},
    },
    watermark: f.fs.watermark,
  });
  await assert.rejects(invalid.read(key, signal()), /enrollment-protocol/);
});
test("enrollment cancellation cannot write afterward and unfinished first enrollment remains closed for recovery", async (t) => {
  const f = await fixture(t),
    controller = new AbortController();
  let started!: () => void, finish!: () => void;
  const ready = new Promise<void>((r) => {
      started = r;
    }),
    wait = new Promise<void>((r) => {
      finish = r;
    });
  const enrollment = {
    isEnrolled: (k: string, id: string) => f.fs.isEnrolled(k, id),
    enroll: async (k: string, id: string) => {
      started();
      await wait;
      await f.fs.enroll(k, id);
    },
  };
  const a = createNativeConfigStore(f.files, {
      integrity,
      installationId,
      enrollment,
      watermark: f.fs.watermark,
    }),
    cas = a.compareAndSwap(key, 0, await value(), controller.signal);
  await ready;
  controller.abort();
  await assert.rejects(cas, /cancelled/);
  finish();
  await a.dispose();
  assert.equal(await f.fs.readText(f.path), null);
  await assert.rejects(
    f.create().read(key, signal()),
    /storage-(record|watermark)-missing/,
  );
});
test("fresh independent OS process rejects whole old authentic record against secure floor", async (t) => {
  const f = await fixture(t),
    a = f.create(),
    old = await value(1);
  await a.compareAndSwap(key, 0, old, signal());
  await a.compareAndSwap(key, 1, await value(2), signal());
  await a.dispose();
  await f.fs.writeTextAtomic(f.path, JSON.stringify(old));
  const module = new URL("./src/native-storage.ts", import.meta.url).href,
    helper = new URL("./test-files.mjs", import.meta.url).href;
  const code = `import {TestFiles} from ${JSON.stringify(helper)};import {createNativeConfigStore} from ${JSON.stringify(module)};import {createHmac} from 'node:crypto';const fs=new TestFiles(process.argv[1]);let release,done;const files={acquireModuleLock:async()=>{let ready;const p=new Promise(r=>ready=r),s=new Promise(r=>release=r);done=fs.withExclusiveLock(async()=>{ready();await s});await p;return 'held'},releaseModuleLock:async()=>{release();await done},readText:p=>fs.readText(p),writeTextAtomic:(p,s)=>fs.writeTextAtomic(p,s)};const integrity={verify:async(k,b,s)=>createHmac('sha256','test-only-host-key').update(k+'\\n'+b).digest('base64')===s};const store=createNativeConfigStore(files,{integrity,installationId:${JSON.stringify(installationId)},enrollment:fs,watermark:fs.watermark});try {await store.read(process.argv[2],new AbortController().signal);throw Error('Replay accepted')}catch(e){if(e.code!=='storage-watermark-mismatch')throw e;console.log(e.code)}finally{await store.dispose()}`;
  const out = await new Promise<string>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", code, f.root, key],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", reject);
    child.on("close", (n) =>
      n === 0 ? resolve(stdout) : reject(Error(stderr)),
    );
  });
  assert.equal(out.trim(), "storage-watermark-mismatch");
});
test("secure floor advances before file; first/next write failure preserves an irreversible closed recovery gap", async (t) => {
  const f = await fixture(t),
    a = f.create();
  await a.compareAndSwap(key, 0, await value(1), signal());
  const old = await f.fs.readText(f.path);
  f.files.writeTextAtomic = async () => {
    assert.deepEqual(await f.fs.watermark.read(key, installationId), {
      version: 2,
      revision: 2,
    });
    throw Error("disk unavailable after floor advance");
  };
  await assert.rejects(
    a.compareAndSwap(key, 1, await value(2), signal()),
    /disk unavailable/,
  );
  assert.equal(await f.fs.readText(f.path), old);
  const restarted = f.create();
  await assert.rejects(
    restarted.read(key, signal()),
    /storage-watermark-mismatch/,
  );
  await assert.rejects(
    restarted.compareAndSwap(key, 1, await value(2), signal()),
    /storage-watermark-mismatch/,
  );
  assert.deepEqual(await f.fs.watermark.read(key, installationId), {
    version: 2,
    revision: 2,
  });
  assert.equal(f.held.size, 0);
});
test("floor absence/shape/extra fields/no-op advance cannot activate or overwrite config", async (t) => {
  const f = await fixture(t),
    a = f.create();
  await a.compareAndSwap(key, 0, await value(1), signal());
  const missing = createNativeConfigStore(f.files, {
    integrity,
    installationId,
    enrollment: f.fs,
    watermark: { read: async () => null, advance: async () => true },
  });
  await assert.rejects(
    missing.read(key, signal()),
    /storage-watermark-missing/,
  );
  for (const raw of [
    { version: 0, revision: 1 },
    { version: 1, revision: 1, extra: true },
    "1",
  ]) {
    const wrong = createNativeConfigStore(f.files, {
      integrity,
      installationId,
      enrollment: f.fs,
      watermark: {
        read: async () =>
          raw as unknown as { version: number; revision: number },
        advance: async () => true,
      },
    });
    await assert.rejects(wrong.read(key, signal()));
  }
  const noOp = createNativeConfigStore(f.files, {
    integrity,
    installationId,
    enrollment: f.fs,
    watermark: {
      read: (k, id) => f.fs.watermark.read(k, id),
      advance: async () => true,
    },
  });
  await assert.rejects(
    noOp.compareAndSwap(key, 1, await value(2), signal()),
    /storage-watermark-protocol/,
  );
  assert.deepEqual(await f.create().read(key, signal()), await value(1));
});
test("same policy revision renewal has a higher secure version; replaying its earlier delivery record is rejected", async (t) => {
  const f = await fixture(t),
    a = f.create(),
    old = await value(1, 1);
  await a.compareAndSwap(key, 0, old, signal());
  await a.compareAndSwap(key, 1, await value(2, 1), signal());
  await f.fs.writeTextAtomic(f.path, JSON.stringify(old));
  await assert.rejects(
    f.create().read(key, signal()),
    /storage-watermark-mismatch/,
  );
});
test("cancellation during secure floor advance retains OS lock and leaves old file closed without late writeback", async (t) => {
  const f = await fixture(t);
  await f.create().compareAndSwap(key, 0, await value(1), signal());
  const old = await f.fs.readText(f.path);
  let started!: () => void, finish!: () => void;
  const ready = new Promise<void>((r) => {
      started = r;
    }),
    wait = new Promise<void>((r) => {
      finish = r;
    });
  const real = f.fs.watermark;
  const watermark = {
    read: real.read,
    advance: async (
      k: string,
      id: string,
      expected: { version: number; revision: number } | null,
      next: { version: number; revision: number },
    ) => {
      started();
      await wait;
      return real.advance(k, id, expected, next);
    },
  };
  const a = createNativeConfigStore(f.files, {
      integrity,
      installationId,
      enrollment: f.fs,
      watermark,
    }),
    controller = new AbortController(),
    cas = a.compareAndSwap(key, 1, await value(2), controller.signal);
  await ready;
  controller.abort();
  await assert.rejects(cas, /cancelled/);
  assert.equal(f.held.size, 1);
  finish();
  await a.dispose();
  assert.equal(f.held.size, 0);
  assert.equal(await f.fs.readText(f.path), old);
  assert.deepEqual(await real.read(key, installationId), {
    version: 2,
    revision: 2,
  });
  await assert.rejects(
    f.create().read(key, signal()),
    /storage-watermark-mismatch/,
  );
});
