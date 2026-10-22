import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import {
  ScopedStorage,
  type Scope,
  type Schema,
  type Json,
} from "./src/index.ts";
import { createNodeStorageBinding } from "./src/node.ts";
const scope: Scope = {
  appId: "app",
  environment: "development",
  accountId: "account-a",
  moduleId: "module-a",
};
const digest = async (s: string) =>
  createHash("sha256").update(s).digest("hex");
type Data = Record<string, Json>;
const schema: Schema<Data> = {
  version: 1,
  dataClassification: "non-sensitive",
  validate(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw Error("schema");
    return value as Data;
  },
};
async function fixture(t: any) {
  const root = await fs.mkdtemp(path.join(tmpdir(), "scoped-storage-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const binding = createNodeStorageBinding(root);
  const options = { binding, scope, schema, digest, id: randomUUID };
  return { root, binding, options, open: () => ScopedStorage.open(options) };
}
test("real file restart, typed KV, independent adapters CAS one winner, scope isolation", async (t) => {
  const f = await fixture(t),
    a = await f.open();
  await a.set("theme", "dark");
  const b = await f.open();
  assert.equal(await b.get("theme"), "dark");
  const snapshot = await a.snapshot();
  const results = await Promise.all([
    a.compareAndSwap(snapshot.revision, { theme: "light" }),
    b.compareAndSwap(snapshot.revision, { theme: "system" }),
  ]);
  assert.deepEqual(results.sort(), [false, true]);
  const other = await ScopedStorage.open({
    ...f.options,
    scope: { ...scope, moduleId: "module-b" },
  });
  assert.equal(await other.get("theme"), undefined);
  await other.set("theme", "other");
  await a.remove("theme");
  assert.equal(await other.get("theme"), "other");
});
test("migration atomic backup, older reader rejects new schema, explicit compatible backup restore", async (t) => {
  const f = await fixture(t),
    a = await f.open();
  await a.set("layout", "old");
  const newer: Schema<Data> = {
    ...schema,
    version: 2,
    migrations: { 1: (data) => ({ ...data, layout: "new" }) },
  };
  const b = await ScopedStorage.open({ ...f.options, schema: newer });
  assert.equal(await b.get("layout"), "new");
  await assert.rejects(f.open(), /newer-schema/);
  const restored = await ScopedStorage.open({
    ...f.options,
    restoreBackupOnOpen: true,
  });
  assert.equal(await restored.get("layout"), "old");
  await assert.rejects(b.snapshot(), /migration-required/);
});
test("migration exceptions and atomic write failure preserve exact old bytes", async (t) => {
  const f = await fixture(t),
    a = await f.open();
  await a.set("n", 2);
  const before = await f.binding.readText(a.path);
  await assert.rejects(
    ScopedStorage.open({
      ...f.options,
      schema: {
        ...schema,
        version: 2,
        migrations: {
          1: () => {
            throw Error("fault");
          },
        },
      },
    }),
    /migration-failed/,
  );
  assert.equal(await f.binding.readText(a.path), before);
  const write = f.binding.writeTextAtomic;
  f.binding.writeTextAtomic = async (p, v) => {
    if (p === a.path) throw Error("disk full");
    await write(p, v);
  };
  await assert.rejects(a.set("n", 3), /disk full/);
  f.binding.writeTextAtomic = write;
  assert.equal(await f.binding.readText(a.path), before);
  assert.equal(await a.get("n"), 2);
});
test("corrupt current restored only from independently checked backup; corrupt JSON fails closed", async (t) => {
  const f = await fixture(t),
    a = await f.open();
  await a.set("n", 1);
  const b = await ScopedStorage.open({
    ...f.options,
    schema: {
      ...schema,
      version: 2,
      migrations: { 1: (d) => ({ ...d, n: 2 }) },
    },
  });
  const value = JSON.parse((await f.binding.readText(b.path))!);
  value.current.data.n = 99;
  await f.binding.writeTextAtomic(b.path, JSON.stringify(value));
  await assert.rejects(b.get("n"), /corrupt-record/);
  const restored = await ScopedStorage.open({
    ...f.options,
    restoreBackupOnOpen: true,
  });
  assert.equal(await restored.get("n"), 1);
  await f.binding.writeTextAtomic(a.path, "broken");
  await assert.rejects(f.open(), /corrupt-storage/);
  assert.equal(await f.binding.readText(a.path), "broken");
});
test("account cleanup invalidates all old module sessions, preserves other account, no data remains in backups", async (t) => {
  const f = await fixture(t),
    a = await f.open();
  const b = await ScopedStorage.open({
    ...f.options,
    scope: { ...scope, moduleId: "module-b" },
  });
  const other = await ScopedStorage.open({
    ...f.options,
    scope: { ...scope, accountId: "account-b" },
  });
  await a.set("note", "remove-a");
  await b.set("note", "remove-b");
  await other.set("note", "keep");
  await a.clearAccount();
  await assert.rejects(a.set("note", "late"), /stale-account/);
  await assert.rejects(b.set("note", "late"), /stale-account/);
  assert.equal(await other.get("note"), "keep");
  const restarted = await f.open();
  assert.equal(await restarted.get("note"), undefined);
  assert.ok(!(await f.binding.readText(b.path))!.includes("remove-b"));
});
test("cleanup write interruption still fences all prior sessions; new-account data is unaffected", async (t) => {
  const f = await fixture(t),
    a = await f.open(),
    b = await f.open();
  await a.set("value", "old");
  const write = f.binding.writeTextAtomic;
  f.binding.writeTextAtomic = async (p, v) => {
    if (p === a.path) throw Error("cleanup disk full");
    await write(p, v);
  };
  await assert.rejects(a.clearAccount(), /disk full/);
  await assert.rejects(b.get("value"), /cleanup-pending/);
  f.binding.writeTextAtomic = write;
  await ScopedStorage.resumeAccountCleanup(f.options);
  const reopened = await f.open();
  assert.equal(await reopened.get("value"), undefined);
  await reopened.clearAccount();
});
test("quota, nested credentials, cyclic/accessor data and malformed namespace reject without mutating persisted bytes", async (t) => {
  const f = await fixture(t);
  const a = await ScopedStorage.open({ ...f.options, maxBytes: 1024 });
  const before = await f.binding.readText(a.path);
  await assert.rejects(a.set("large", "x".repeat(2000)), /quota/);
  await assert.rejects(
    a.set("nested", { accessToken: "sensitive" }),
    /sensitive/,
  );
  const cyclic: any = {};
  cyclic.self = cyclic;
  await assert.rejects(a.set("cyclic", cyclic), /invalid-json/);
  const getter = Object.defineProperty({}, "bad", {
    enumerable: true,
    get() {
      throw Error("must not run");
    },
  });
  await assert.rejects(a.set("getter", getter), /sensitive-or-invalid/);
  await assert.rejects(
    ScopedStorage.open({
      ...f.options,
      scope: { ...scope, accountId: "../account" },
    }),
    /identity/,
  );
  assert.equal(await f.binding.readText(a.path), before);
});
test("stale account cannot clear data created after logout; other module schema resets from clean defaults", async (t) => {
  const f = await fixture(t),
    a = await f.open(),
    stale = await f.open();
  await ScopedStorage.open({
    ...f.options,
    scope: { ...scope, moduleId: "module-b" },
    schema: { ...schema, version: 3 },
  });
  await a.clearAccount();
  const fresh = await f.open();
  await fresh.set("new", "keep");
  await assert.rejects(stale.clearAccount(), /stale-account/);
  assert.equal(await fresh.get("new"), "keep");
  const downgraded = await ScopedStorage.open({
    ...f.options,
    scope: { ...scope, moduleId: "module-b" },
    schema,
  });
  assert.deepEqual({ ...(await downgraded.snapshot()).data }, {});
});
test("two independent Node processes share OS lock and exactly one revision CAS wins", async (t) => {
  const f = await fixture(t);
  await f.open();
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const run = promisify(execFile);
  const script = `import {ScopedStorage} from ${JSON.stringify(new URL("./src/index.ts", import.meta.url).href)};import {createNodeStorageBinding} from ${JSON.stringify(new URL("./src/node.ts", import.meta.url).href)};import {createHash,randomUUID} from 'node:crypto';const s=await ScopedStorage.open({binding:createNodeStorageBinding(${JSON.stringify(f.root)}),scope:${JSON.stringify(scope)},schema:{version:1,dataClassification:'non-sensitive',validate:v=>v},digest:async s=>createHash('sha256').update(s).digest('hex'),id:randomUUID});console.log(await s.compareAndSwap(0,{value:process.pid}));`;
  const results = await Promise.all([
    run(process.execPath, ["--input-type=module", "-e", script]),
    run(process.execPath, ["--input-type=module", "-e", script]),
  ]);
  assert.deepEqual(results.map((r) => r.stdout.trim()).sort(), [
    "false",
    "true",
  ]);
});
test("cleanup failure resumes fixed old epoch and blocks opens; unrelated corrupt account ignored", async (t) => {
  const f = await fixture(t),
    a = await f.open();
  await a.set("theme", "old");
  const other = await ScopedStorage.open({
    ...f.options,
    scope: { ...scope, accountId: "other" },
  });
  await fs.writeFile(path.join(f.root, other.path), "{broken");
  const original = f.binding.writeTextAtomic;
  let fault = true;
  f.binding.writeTextAtomic = async (p, s) => {
    if (p === a.path && fault) throw Error("cleanup-fault");
    return original(p, s);
  };
  await assert.rejects(a.clearAccount(), /cleanup-fault/);
  await assert.rejects(f.open(), /cleanup-pending/);
  fault = false;
  await a.resumeAccountCleanup();
  await a.resumeAccountCleanup();
  const fresh = await f.open();
  await fresh.set("theme", "new");
  await a.resumeAccountCleanup();
  assert.equal(await fresh.get("theme"), "new");
});
test("missing indexed file cannot reset CAS revision; overflow preserves bytes; timeout native bound", async (t) => {
  const f = await fixture(t),
    a = await f.open();
  const snap = await a.snapshot();
  await fs.unlink(path.join(f.root, a.path));
  await assert.rejects(
    a.compareAndSwap(snap.revision, { n: 1 }),
    /storage-file-missing/,
  );
  await assert.rejects(f.open(), /storage-file-missing/);
  await assert.rejects(
    ScopedStorage.open({ ...f.options, lockTimeoutMs: 60001 }),
    /invalid-options/,
  );
  const b = await ScopedStorage.open({
    ...f.options,
    scope: { ...scope, moduleId: "overflow" },
  });
  const v = JSON.parse((await f.binding.readText(b.path))!);
  v.revision = Number.MAX_SAFE_INTEGER;
  await f.binding.writeTextAtomic(b.path, JSON.stringify(v));
  const before = await f.binding.readText(b.path);
  await assert.rejects(b.set("n", 1), /revision-exhausted/);
  assert.equal(await f.binding.readText(b.path), before);
});
test("restart resumes persisted cleanup after final ledger failure; concurrent resumes do not erase later writes", async (t) => {
  const f = await fixture(t),
    a = await f.open();
  await a.set("note", "old");
  const original = f.binding.writeTextAtomic;
  let failCommit = true;
  f.binding.writeTextAtomic = async (p, s) => {
    if (
      p.includes("storage-accounts/") &&
      JSON.parse(s).pendingCleanup === null &&
      failCommit
    )
      throw Error("ledger-fault");
    return original(p, s);
  };
  await assert.rejects(a.clearAccount(), /ledger-fault/);
  await assert.rejects(f.open(), /cleanup-pending/);
  failCommit = false;
  await Promise.all([
    ScopedStorage.resumeAccountCleanup({
      ...f.options,
      binding: createNodeStorageBinding(f.root),
    }),
    ScopedStorage.resumeAccountCleanup({
      ...f.options,
      binding: createNodeStorageBinding(f.root),
    }),
  ]);
  const fresh = await f.open();
  await fresh.set("note", "new");
  await ScopedStorage.resumeAccountCleanup(f.options);
  assert.equal(await fresh.get("note"), "new");
  await assert.rejects(a.clearAccount(), /stale-account/);
});
test("reserved creation failure never becomes fresh on restart; v1 account format rejects", async (t) => {
  const f = await fixture(t),
    original = f.binding.writeTextAtomic;
  f.binding.writeTextAtomic = async (p, s) => {
    if (p.startsWith("pointers/storage/")) throw Error("create-fault");
    return original(p, s);
  };
  await assert.rejects(f.open(), /create-fault/);
  f.binding.writeTextAtomic = original;
  await assert.rejects(f.open(), /storage-file-missing/);
  const files = await f.binding.listChildren("pointers/storage-accounts");
  await original(
    `pointers/storage-accounts/${files[0].name}`,
    JSON.stringify({ formatVersion: 1, epoch: "old" }),
  );
  await assert.rejects(f.open(), /invalid-format|unsupported-account-format/);
});

test("cleanup transaction replay cannot erase a later epoch", async (t) => {
  const f = await fixture(t);
  const old = await f.open();
  await old.set("value", "old");
  const target = await old.accountCleanupTarget();
  const input = {
    transactionId: "session-generation-1",
    expectedEpoch: target.expectedEpoch,
  };
  const receipt = await ScopedStorage.clearAccountTransaction(f.options, input);
  assert.equal(receipt.status, "completed");
  const current = await f.open();
  await current.set("value", "new");
  assert.deepEqual(
    await ScopedStorage.clearAccountTransaction(f.options, input),
    receipt,
  );
  assert.equal(await current.get("value"), "new");
  await assert.rejects(
    ScopedStorage.clearAccountTransaction(f.options, {
      ...input,
      transactionId: "another",
    }),
    /stale-account/,
  );
  await assert.rejects(
    ScopedStorage.clearAccountTransaction(f.options, {
      ...input,
      expectedEpoch: receipt.nextEpoch,
    }),
    /cleanup-transaction-conflict/,
  );
});

test("pending cleanup resumes across adapters without selecting current epoch", async (t) => {
  const f = await fixture(t);
  const old = await f.open();
  await old.set("value", "old");
  const { expectedEpoch } = await old.accountCleanupTarget();
  const input = { transactionId: "session-generation-2", expectedEpoch };
  let failed = false;
  const binding = {
    ...f.binding,
    async writeTextAtomic(handle: string, value: string) {
      if (handle === old.path && !failed) {
        failed = true;
        throw Error("disk-fault");
      }
      return f.binding.writeTextAtomic(handle, value);
    },
  };
  await assert.rejects(
    ScopedStorage.clearAccountTransaction({ ...f.options, binding }, input),
    /disk-fault/,
  );
  await assert.rejects(f.open(), /cleanup-pending/);
  const receipt = await ScopedStorage.clearAccountTransaction(
    { ...f.options, binding: createNodeStorageBinding(f.root) },
    input,
  );
  assert.equal(receipt.status, "completed");
  const fresh = await f.open();
  await fresh.set("value", "new");
  await ScopedStorage.clearAccountTransaction(f.options, input);
  assert.equal(await fresh.get("value"), "new");
});

test("completion ledger failure retains pending receipt and resumes idempotently", async (t) => {
  const f = await fixture(t),
    old = await f.open();
  await old.set("value", "old");
  const { expectedEpoch } = await old.accountCleanupTarget();
  const input = { transactionId: "session-generation-3", expectedEpoch };
  const binding = {
    ...f.binding,
    async writeTextAtomic(handle: string, value: string) {
      if (
        handle.startsWith("pointers/storage-accounts/") &&
        JSON.parse(value).cleanupReceipts?.[input.transactionId]?.status ===
          "completed"
      )
        throw Error("completion-fault");
      return f.binding.writeTextAtomic(handle, value);
    },
  };
  await assert.rejects(
    ScopedStorage.clearAccountTransaction({ ...f.options, binding }, input),
    /completion-fault/,
  );
  await assert.rejects(f.open(), /cleanup-pending/);
  const receipt = await ScopedStorage.clearAccountTransaction(f.options, input);
  assert.equal(receipt.status, "completed");
  assert.equal(await (await f.open()).get("value"), undefined);
});

test("independent processes replay one cleanup receipt without double epoch advance", async (t) => {
  const f = await fixture(t),
    old = await f.open();
  await old.set("v", 1);
  const { expectedEpoch } = await old.accountCleanupTarget();
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const run = promisify(execFile);
  const script = `import {ScopedStorage} from ${JSON.stringify(new URL("./src/index.ts", import.meta.url).href)};import {createNodeStorageBinding} from ${JSON.stringify(new URL("./src/node.ts", import.meta.url).href)};import {createHash,randomUUID} from 'node:crypto';console.log(JSON.stringify(await ScopedStorage.clearAccountTransaction({binding:createNodeStorageBinding(${JSON.stringify(f.root)}),scope:${JSON.stringify(scope)},schema:{version:1,dataClassification:'non-sensitive',validate:v=>v},digest:async s=>createHash('sha256').update(s).digest('hex'),id:randomUUID},{transactionId:'cross-process',expectedEpoch:${JSON.stringify(expectedEpoch)}})));`;
  const results = await Promise.all([
    run(process.execPath, ["--input-type=module", "-e", script]),
    run(process.execPath, ["--input-type=module", "-e", script]),
  ]);
  assert.deepEqual(
    JSON.parse(results[0].stdout),
    JSON.parse(results[1].stdout),
  );
  assert.equal(JSON.parse(results[0].stdout).status, "completed");
});

test("identity target survives restart and old identity lookup never captures new epoch", async (t) => {
  const f = await fixture(t),
    store = await f.open();
  const identity = {
    installation: "install-one",
    environment: scope.environment,
    accountId: scope.accountId,
    generation: 7,
  };
  const target = await store.prepareSessionIdentity(identity);
  assert.deepEqual(
    await ScopedStorage.lookupSessionIdentity(f.options, identity),
    target,
  );
  await ScopedStorage.clearAccountTransaction(f.options, target);
  const fresh = await f.open();
  await fresh.set("v", "new");
  assert.deepEqual(
    await ScopedStorage.lookupSessionIdentity(
      { ...f.options, binding: createNodeStorageBinding(f.root) },
      identity,
    ),
    target,
  );
  await ScopedStorage.clearAccountTransaction(
    f.options,
    await ScopedStorage.lookupSessionIdentity(f.options, identity),
  );
  assert.equal(await fresh.get("v"), "new");
  await assert.rejects(
    fresh.prepareSessionIdentity(identity),
    /identity-already-retired/,
  );
  await assert.rejects(
    ScopedStorage.lookupSessionIdentity(f.options, {
      ...identity,
      generation: 8,
    }),
    /identity-target-missing-migration-required/,
  );
});
test("precommit registration failure cannot manufacture durable identity; orphan registration is stable", async (t) => {
  const f = await fixture(t);
  await f.open();
  const identity = {
    installation: "install-one",
    environment: scope.environment,
    accountId: scope.accountId,
    generation: 9,
  };
  let failWrite = true;
  const binding = {
    ...f.binding,
    async writeTextAtomic(p: string, s: string) {
      if (failWrite && p.startsWith("pointers/storage-accounts/"))
        throw Error("prepare-fault");
      return f.binding.writeTextAtomic(p, s);
    },
  };
  const store = await ScopedStorage.open({ ...f.options, binding });
  await assert.rejects(store.prepareSessionIdentity(identity), /prepare-fault/);
  await assert.rejects(
    ScopedStorage.lookupSessionIdentity(f.options, identity),
    /identity-target-missing/,
  );
  failWrite = false;
  const target = await store.prepareSessionIdentity(identity);
  assert.deepEqual(
    await (await f.open()).prepareSessionIdentity(identity),
    target,
  );
  await assert.rejects(
    ScopedStorage.lookupSessionIdentity(f.options, {
      ...identity,
      accountId: "other",
    }),
    /identity-target-mismatch/,
  );
});
