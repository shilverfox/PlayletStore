import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  createScopedStorageV3,
  StorageV3Error,
  type NativeStorageBindingV3,
  type StorageCurrentV3,
  type StorageWriteDiagnosticV3,
} from "./src/v3.ts";
import type { Json, Schema } from "./src/index.ts";

type Data = Record<string, Json>;
const digest = async (text: string) =>
  createHash("sha256").update(text).digest("hex");
const schema: Schema<Data> = {
  dataClassification: "non-sensitive",
  version: 1,
  validate(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw Error("schema");
    return value as Data;
  },
};
const code = (expected: string) => (error: unknown) =>
  error instanceof StorageV3Error && error.code === expected;
function wire<T>(input: T): T {
  // Native JSON dictionaries have no guaranteed JS insertion order.
  function sort(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sort);
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, value]) => [key, sort(value)]),
      );
    return value;
  }
  return sort(input) as T;
}
function fixture() {
  let state: StorageCurrentV3 = {
    protocolVersion: 3,
    identity: {
      installation: "install",
      appId: "app",
      environment: "production",
      accountId: "account-a",
      generation: 1,
    },
    fence: {
      installation: "install",
      bootId: "boot",
      realmId: "realm",
      environment: "production",
      generation: 1,
      revision: 1,
    },
  };
  let revision = 0,
    raw: string | null = null;
  let epoch = "epoch";
  const receipts = new Map<
    string,
    { revision: number; expected: number; data: string }
  >();
  const requests: { method: string; input: any }[] = [];
  let loss: "none" | "before" | "after" | "pruned-after" = "none";
  let inspectUnavailable = false;
  let readGate: null | (() => Promise<void>) = null;
  let readMutant: null | ((reply: any) => any) = null;
  const leaseId = "s3." + "a".repeat(64) + "." + "b".repeat(64);
  const capture = (method: string, input: StorageCurrentV3) => {
    requests.push({ method, input: structuredClone(input) });
    assert.deepEqual(
      input.identity,
      state.identity,
      "native fixture admits the captured current identity only",
    );
    assert.deepEqual(
      input.fence,
      state.fence,
      "every RPC supplies fresh fence including revision",
    );
  };
  const ioError = () =>
    Object.assign(Error("transport unavailable"), { code: "E_LINK_LOST" });
  const binding: NativeStorageBindingV3 = {
    async openStorageLeaseV3(input) {
      capture("open", input);
      return wire({
        ...input,
        status: "opened",
        leaseId,
        accountEpoch: epoch,
        coverageId: "coverage",
        headRevision: 1,
      });
    },
    async readStorageV3(input) {
      capture("read", input);
      const result = wire({
        ...input,
        status: "read" as const,
        revision,
        data: raw,
      });
      if (readGate) await readGate();
      return readMutant ? readMutant(result) : result;
    },
    async writeStorageAtomicV3(input) {
      capture("write", input);
      assert.equal(input.leaseId, leaseId);
      assert.equal(
        Object.keys(input).sort().join(","),
        "data,expectedRevision,fence,identity,leaseId,operationId,protocolVersion",
      );
      const failure = loss;
      loss = "none";
      if (failure === "before") throw ioError();
      const known = receipts.get(input.operationId);
      if (known) {
        if (
          known.expected !== input.expectedRevision ||
          known.data !== input.data
        )
          throw Object.assign(Error("conflict"), {
            code: "E_STORAGE_OPERATION_CONFLICT",
          });
      } else {
        if (input.expectedRevision !== revision)
          throw Object.assign(Error("CAS conflict"), {
            code: "E_STORAGE_CAS_CONFLICT",
          });
        revision++;
        raw = input.data;
        receipts.set(input.operationId, {
          revision,
          expected: input.expectedRevision,
          data: input.data,
        });
        while (receipts.size > 128)
          receipts.delete(receipts.keys().next().value!);
      }
      if (failure === "pruned-after") receipts.delete(input.operationId);
      if (failure !== "none") throw ioError();
      const {
        data: ignored,
        expectedRevision: ignoredRevision,
        ...echo
      } = input;
      return wire({
        ...echo,
        status: "committed",
        revision: receipts.get(input.operationId)!.revision,
      });
    },
    async inspectStorageWriteV3(input) {
      capture("inspect", input);
      if (inspectUnavailable) throw ioError();
      const known = receipts.get(input.operationId);
      return known
        ? wire({ ...input, status: "committed", revision: known.revision })
        : wire({ ...input, status: "unknown", revision: null });
    },
  };
  return {
    binding,
    requests,
    receipts,
    get state() {
      return state;
    },
    change(update: Partial<StorageCurrentV3>) {
      state = { ...state, ...update };
    },
    advanceFence() {
      state = {
        ...state,
        fence: { ...state.fence, revision: state.fence.revision + 1 },
      };
    },
    rotateEpoch() {
      epoch = "different-epoch";
    },
    get revision() {
      return revision;
    },
    get raw() {
      return raw;
    },
    overwrite(value: string) {
      raw = value;
    },
    lose(next: typeof loss) {
      loss = next;
    },
    unavailable(next: boolean) {
      inspectUnavailable = next;
    },
    gate(next: typeof readGate) {
      readGate = next;
    },
    mutant(next: typeof readMutant) {
      readMutant = next;
    },
    options(extra = {}) {
      return {
        binding,
        current: () => state,
        moduleId: "module",
        schema,
        digest,
        operationId: randomUUID,
        ...extra,
      };
    },
  };
}

test("V3 uses only native leases/CAS with fresh full fences and no initial business write", async () => {
  const f = fixture(),
    store = await createScopedStorageV3(f.options());
  assert.deepEqual(
    f.requests.map((r) => r.method),
    ["open"],
  );
  assert.deepEqual({ ...(await store.snapshot()).data }, {});
  assert.equal(f.revision, 0);
  f.advanceFence();
  await store.set("theme", "dark");
  f.advanceFence();
  assert.equal(await store.get("theme"), "dark");
  assert.equal(f.requests.filter((r) => r.method === "open").length, 1);
  assert.equal(f.requests.at(-1)!.input.fence.revision, 3);
  const copy = await store.snapshot();
  copy.data.theme = "mutated";
  assert.equal(await store.get("theme"), "dark");
});

test("independent clients have one CAS winner, with no changed-revision retry", async () => {
  const f = fixture(),
    a = await createScopedStorageV3(f.options()),
    b = await createScopedStorageV3(f.options());
  const results = await Promise.all([
    a.compareAndSwap(0, { value: "a" }),
    b.compareAndSwap(0, { value: "b" }),
  ]);
  assert.deepEqual(results.sort(), [false, true]);
  const writes = f.requests.filter((r) => r.method === "write");
  assert.equal(writes.length, 2);
  assert.ok(writes.every((r) => r.input.expectedRevision === 0));
  assert.equal(a.pendingWrite, null);
  assert.equal(b.pendingWrite, null);
});

test("lost commit reply inspects its original UUID, never resends or invents another", async () => {
  const f = fixture(),
    store = await createScopedStorageV3(f.options());
  f.lose("after");
  await store.set("value", "committed");
  const write = f.requests.find((r) => r.method === "write")!,
    inspect = f.requests.find((r) => r.method === "inspect")!;
  assert.equal(write.input.operationId, inspect.input.operationId);
  assert.equal(f.requests.filter((r) => r.method === "write").length, 1);
  assert.equal(store.pendingWrite, null);
  assert.equal(await store.get("value"), "committed");
});

test("unknown missing UUID blocks all business operations until explicit current reconciliation", async () => {
  const f = fixture(),
    store = await createScopedStorageV3(f.options());
  f.lose("before");
  await assert.rejects(
    store.set("value", "wanted"),
    code("E_STORAGE_V3_RECONCILE_REQUIRED"),
  );
  const pending = store.pendingWrite!;
  assert.equal(pending.status, "unknown");
  await assert.rejects(
    store.set("other", "new"),
    code("E_STORAGE_V3_RECONCILE_REQUIRED"),
  );
  assert.equal(f.requests.filter((r) => r.method === "write").length, 1);
  const result = await store.reconcileCurrent();
  assert.equal(result.status, "unknown");
  assert.equal(result.writeOutcome, "unknown");
  assert.equal(result.blocked, true);
  assert.equal(result.matchesAttemptedData, false);
  assert.equal(result.snapshot.revision, 0);
  await assert.rejects(
    store.reconcileCurrent({
      acceptCurrent: { operationId: pending.operationId, revision: 1 },
    }),
    code("E_STORAGE_V3_RECONCILIATION_MISMATCH"),
  );
  const accepted = await store.reconcileCurrent({
    acceptCurrent: { operationId: pending.operationId, revision: 0 },
  });
  assert.equal(accepted.status, "accepted-current");
  assert.equal(accepted.writeOutcome, "unknown");
  assert.equal(
    f.requests.filter((r) => r.method === "write").length,
    1,
    "acceptance performs zero writes",
  );
  await store.set("value", "explicit new decision");
  assert.notEqual(
    f.requests.filter((r) => r.method === "write")[1]!.input.operationId,
    pending.operationId,
  );
});

test("equal current content with a pruned UUID cannot manufacture commit evidence", async () => {
  const f = fixture(),
    store = await createScopedStorageV3(f.options());
  f.lose("pruned-after");
  await assert.rejects(
    store.set("value", "same"),
    code("E_STORAGE_V3_RECONCILE_REQUIRED"),
  );
  const result = await store.reconcileCurrent();
  assert.equal(result.matchesAttemptedData, true);
  assert.equal(result.snapshot.revision, 1);
  assert.equal(result.status, "unknown");
  assert.equal(result.committedRevision, null);
  assert.equal(result.blocked, true);
  assert.equal(f.requests.filter((r) => r.method === "write").length, 1);
});

test("inspection unavailable stays diagnosable, then restores actual native commit result", async () => {
  const f = fixture(),
    store = await createScopedStorageV3(f.options());
  f.lose("after");
  f.unavailable(true);
  await assert.rejects(
    store.set("value", 1),
    code("E_STORAGE_V3_RECONCILE_REQUIRED"),
  );
  const original = store.pendingWrite!;
  await assert.rejects(
    store.reconcileCurrent(),
    code("E_STORAGE_V3_RECONCILE_REQUIRED"),
  );
  assert.equal(store.pendingWrite!.operationId, original.operationId);
  f.unavailable(false);
  f.advanceFence();
  const result = await store.reconcileCurrent();
  assert.equal(result.status, "committed");
  assert.equal(result.committedRevision, 1);
  assert.equal(result.blocked, false);
  assert.equal(store.pendingWrite, null);
});

test("schema migration and backup restore publish only one native CAS apiece", async () => {
  const f = fixture(),
    original = await createScopedStorageV3(f.options());
  await original.set("name", "original");
  const v2: Schema<Data> = {
    ...schema,
    version: 2,
    migrations: { 1: (data) => ({ ...data, upgraded: true }) },
  };
  const upgraded = await createScopedStorageV3(f.options({ schema: v2 }));
  const migrated = await upgraded.snapshot();
  assert.equal(migrated.data.upgraded, true);
  assert.equal(migrated.revision, 2);
  await assert.rejects(original.snapshot(), code("E_STORAGE_V3_NEWER_SCHEMA"));
  await original.restoreBackup();
  assert.equal(await original.get("name"), "original");
  assert.equal(f.revision, 3);
  await assert.rejects(
    original.restoreBackup(),
    code("E_STORAGE_V3_BACKUP_UNAVAILABLE"),
  );
  assert.deepEqual(
    f.requests
      .filter((r) => r.method === "write")
      .map((r) => r.input.expectedRevision),
    [0, 1, 2],
  );
});

test("failed migration preserves source and unknown migration remains explicitly recoverable", async () => {
  const f = fixture(),
    original = await createScopedStorageV3(f.options());
  await original.set("count", 1);
  const raw = f.raw,
    writes = f.requests.filter((r) => r.method === "write").length;
  const bad = await createScopedStorageV3(
    f.options({
      schema: {
        ...schema,
        version: 2,
        migrations: {
          1() {
            throw Error("broken");
          },
        },
      },
    }),
  );
  await assert.rejects(bad.snapshot(), code("E_STORAGE_V3_MIGRATION_FAILED"));
  assert.equal(f.raw, raw);
  assert.equal(f.requests.filter((r) => r.method === "write").length, writes);
  const v2 = await createScopedStorageV3(
    f.options({
      schema: {
        ...schema,
        version: 2,
        migrations: { 1: (data: Data) => ({ ...data, migrated: true }) },
      },
    }),
  );
  f.lose("before");
  await assert.rejects(v2.snapshot(), code("E_STORAGE_V3_RECONCILE_REQUIRED"));
  const pending = v2.pendingWrite!;
  assert.equal(pending.purpose, "migration");
  const reconciliation = await v2.reconcileCurrent();
  assert.equal(reconciliation.snapshot.schemaStatus, "migration-required");
  await v2.reconcileCurrent({
    acceptCurrent: { operationId: pending.operationId, revision: 1 },
  });
  assert.equal((await v2.snapshot()).data.migrated, true);
});

test("backup can recover a corrupt current record while ordinary reads remain closed", async () => {
  const f = fixture(),
    original = await createScopedStorageV3(f.options());
  await original.set("value", "backup");
  const migrated = await createScopedStorageV3(
    f.options({
      schema: {
        ...schema,
        version: 2,
        migrations: { 1: (data: Data) => data },
      },
    }),
  );
  await migrated.snapshot();
  const bad = JSON.parse(f.raw!);
  bad.current.digest = "0".repeat(64);
  f.overwrite(JSON.stringify(bad));
  await assert.rejects(
    migrated.snapshot(),
    code("E_STORAGE_V3_CORRUPT_RECORD"),
  );
  await original.restoreBackup();
  assert.equal(await original.get("value"), "backup");
});

test("identity, boot or realm changes reject old instances with zero replacement opens", async () => {
  for (const kind of ["identity", "boot", "realm"] as const) {
    const f = fixture(),
      store = await createScopedStorageV3(f.options());
    const before = f.requests.length;
    if (kind === "identity")
      f.change({
        identity: { ...f.state.identity, accountId: "other", generation: 2 },
        fence: { ...f.state.fence, generation: 2 },
      });
    else
      f.change({
        fence: {
          ...f.state.fence,
          [kind === "boot" ? "bootId" : "realmId"]: "other",
        },
      });
    await assert.rejects(store.snapshot(), code("E_STORAGE_V3_STALE_INSTANCE"));
    assert.equal(f.requests.length, before);
  }
});

test("identity change during a read cannot return the previous identity's data", async () => {
  const f = fixture(),
    store = await createScopedStorageV3(f.options());
  await store.set("value", "previous");
  f.gate(async () => {
    f.change({
      identity: { ...f.state.identity, accountId: "other", generation: 2 },
      fence: { ...f.state.fence, generation: 2 },
    });
  });
  await assert.rejects(store.snapshot(), code("E_STORAGE_V3_STALE_INSTANCE"));
});

test("cross-scope replies, sensitive fields, accessors, cycles and invalid Unicode are rejected", async () => {
  const f = fixture(),
    store = await createScopedStorageV3(f.options());
  f.mutant((reply) => ({
    ...reply,
    identity: { ...reply.identity, accountId: "wrong" },
  }));
  await assert.rejects(store.snapshot(), code("E_STORAGE_V3_PROTOCOL"));
  f.mutant(null);
  const before = f.requests.filter((r) => r.method === "write").length;
  await assert.rejects(
    store.set("accessToken", "sensitive"),
    code("E_STORAGE_V3_SENSITIVE_OR_INVALID_FIELD"),
  );
  let getter = 0;
  const accessor = Object.defineProperty({}, "field", {
    enumerable: true,
    get() {
      getter++;
      return 1;
    },
  });
  await assert.rejects(
    store.set("object", accessor),
    code("E_STORAGE_V3_SENSITIVE_OR_INVALID_FIELD"),
  );
  assert.equal(getter, 0);
  const circular: any = {};
  circular.next = circular;
  await assert.rejects(
    store.set("object", circular),
    code("E_STORAGE_V3_JSON"),
  );
  await assert.rejects(
    store.set("value", "\ud800"),
    code("E_STORAGE_V3_UNICODE"),
  );
  await assert.rejects(
    store.set("value", [1, , 2] as any),
    code("E_STORAGE_V3_JSON"),
  );
  assert.equal(f.requests.filter((r) => r.method === "write").length, before);
});

test("wire3 canonical numbers and strings match native plain-decimal encoding", async () => {
  const f = fixture(),
    store = await createScopedStorageV3(f.options());
  await store.set("values", [1e21, 1e-7, -0, "</\u2028\u2029\u0001", "😀"]);
  const data = f.requests.find((r) => r.method === "write")!.input
    .data as string;
  assert.ok(data.includes("1000000000000000000000"));
  assert.ok(data.includes("0.0000001"));
  assert.ok(!data.includes("1e+21"));
  assert.ok(data.includes("</\u2028\u2029\\u0001"));
  assert.deepEqual(await store.get("values"), [
    1e21,
    1e-7,
    0,
    "</\u2028\u2029\u0001",
    "😀",
  ]);
});

test("recent duplicate operation IDs fail before native write and disposed handles do not reopen", async () => {
  const f = fixture(),
    store = await createScopedStorageV3(
      f.options({ operationId: () => "fixed-id" }),
    );
  await store.set("value", 1);
  await assert.rejects(
    store.set("value", 2),
    code("E_STORAGE_V3_OPERATION_ID_REUSED"),
  );
  assert.equal(f.requests.filter((r) => r.method === "write").length, 1);
  store.dispose();
  const before = f.requests.length;
  await assert.rejects(store.snapshot(), code("E_STORAGE_V3_DISPOSED"));
  assert.equal(f.requests.length, before);
});

test("recreated handle queries saved scope/UUID using a fresh Boot and returns historical commit separately", async () => {
  const f = fixture(),
    old = await createScopedStorageV3(f.options());
  f.lose("after");
  f.unavailable(true);
  await assert.rejects(
    old.set("value", "old commit"),
    code("E_STORAGE_V3_RECONCILE_REQUIRED"),
  );
  const saved: StorageWriteDiagnosticV3 = JSON.parse(
    JSON.stringify(old.pendingWrite),
  );
  old.dispose();
  f.unavailable(false);
  f.change({
    fence: { ...f.state.fence, bootId: "new-boot", realmId: "new-realm" },
  });
  const writer = await createScopedStorageV3(f.options());
  await writer.set("value", "later writer");
  const restored = await createScopedStorageV3(f.options()),
    before = f.requests.filter((r) => r.method === "write").length;
  const result = await restored.resumeWrite(saved);
  assert.equal(result.status, "committed");
  assert.equal(result.committedRevision, 1);
  assert.equal(result.snapshot.revision, 2);
  assert.equal(result.snapshot.data!.value, "later writer");
  assert.equal(result.matchesAttemptedData, null);
  assert.equal(f.requests.filter((r) => r.method === "write").length, before);
  assert.equal(
    f.requests.findLast((r) => r.method === "inspect")!.input.operationId,
    saved.operationId,
  );
});

test("reconstructed unknown stays blocked with no inferred data match", async () => {
  const f = fixture(),
    old = await createScopedStorageV3(f.options());
  f.lose("pruned-after");
  await assert.rejects(
    old.set("value", "same"),
    code("E_STORAGE_V3_RECONCILE_REQUIRED"),
  );
  const saved: StorageWriteDiagnosticV3 = JSON.parse(
    JSON.stringify(old.pendingWrite),
  );
  old.dispose();
  const restored = await createScopedStorageV3(f.options());
  const result = await restored.resumeWrite(saved);
  assert.equal(result.status, "unknown");
  assert.equal(result.matchesAttemptedData, null);
  assert.equal(result.blocked, true);
  await assert.rejects(
    restored.set("value", "retry"),
    code("E_STORAGE_V3_RECONCILE_REQUIRED"),
  );
  assert.equal(f.requests.filter((r) => r.method === "write").length, 1);
});

test("saved UUID is never queried in a different identity, module or actual epoch", async () => {
  for (const mismatch of ["identity", "module", "epoch"] as const) {
    const f = fixture(),
      old = await createScopedStorageV3(f.options());
    f.lose("before");
    await assert.rejects(
      old.set("value", 1),
      code("E_STORAGE_V3_RECONCILE_REQUIRED"),
    );
    const saved: StorageWriteDiagnosticV3 = JSON.parse(
      JSON.stringify(old.pendingWrite),
    );
    old.dispose();
    if (mismatch === "identity")
      f.change({
        identity: { ...f.state.identity, accountId: "other", generation: 2 },
        fence: { ...f.state.fence, generation: 2 },
      });
    if (mismatch === "epoch") f.rotateEpoch();
    const fresh = await createScopedStorageV3(
      f.options(mismatch === "module" ? { moduleId: "other-module" } : {}),
    );
    const before = f.requests.length;
    await assert.rejects(
      fresh.resumeWrite(saved),
      code("E_STORAGE_V3_STALE_RECOVERY"),
    );
    assert.equal(f.requests.length, before);
    assert.equal(fresh.pendingWrite, null);
  }
});

test("anonymous native generation zero is supported without legacy account paths", async () => {
  const f = fixture();
  f.change({
    identity: { ...f.state.identity, accountId: null, generation: 0 },
    fence: { ...f.state.fence, generation: 0 },
  });
  const store = await createScopedStorageV3(f.options());
  await store.set("theme", "system");
  assert.equal(await store.get("theme"), "system");
  assert.equal(
    f.requests.find((r) => r.method === "write")!.input.identity.accountId,
    null,
  );
});

test("local work queue applies backpressure without changing native transaction semantics", async () => {
  const f = fixture(),
    store = await createScopedStorageV3(f.options());
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.gate(() => held);
  const accepted = Array.from({ length: 32 }, () => store.snapshot());
  await assert.rejects(store.snapshot(), code("E_STORAGE_V3_BUSY"));
  release();
  await Promise.all(accepted);
  assert.equal(f.requests.filter((r) => r.method === "write").length, 0);
  assert.equal(f.requests.filter((r) => r.method === "read").length, 32);
});

test("business byte and entry limits reject before native publication", async () => {
  const f = fixture(),
    small = await createScopedStorageV3(f.options({ maxBytes: 256 }));
  await assert.rejects(
    small.set("value", "字".repeat(100)),
    code("E_STORAGE_V3_QUOTA"),
  );
  assert.equal(f.revision, 0);
  assert.equal(small.pendingWrite, null);
  const limited = await createScopedStorageV3(f.options({ maxEntries: 1 }));
  await limited.set("first", 1);
  await assert.rejects(
    limited.set("second", 2),
    code("E_STORAGE_V3_ENTRY_LIMIT"),
  );
  assert.equal(f.revision, 1);
  assert.equal(limited.pendingWrite, null);
});
