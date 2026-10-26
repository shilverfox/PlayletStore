import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { canonicalJson } from "./src/canonical.ts";
import { canonicalJson as legacyCanonical } from "../foundation-module-runtime/src/index.ts";
import { ScopedStorage, type Options, type Json } from "./src/index.ts";
import { createNodeStorageBinding } from "./src/node.ts";

const legacy = JSON.parse(
  readFileSync(
    new URL("./test-fixtures/legacy-identity.json", import.meta.url),
    "utf8",
  ),
);
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
function assertSnapshot(
  actual: { revision: number; data: unknown },
  expected: { revision: number; data: Record<string, Json> },
) {
  assert.equal(Object.getPrototypeOf(actual.data), null);
  assert.deepEqual(actual, {
    revision: expected.revision,
    data: Object.assign(Object.create(null), expected.data),
  });
}

test("internal encoder is the exact old function body and preserves byte/digest vectors", () => {
  const oldSource = readFileSync(
    new URL("../foundation-module-runtime/src/index.ts", import.meta.url),
    "utf8",
  );
  const expected = oldSource.slice(
    oldSource.indexOf("export function canonicalJson"),
    oldSource.indexOf("export function safePath"),
  );
  const actual = readFileSync(
    new URL("./src/canonical.ts", import.meta.url),
    "utf8",
  );
  assert.equal(
    actual.slice(actual.indexOf("export function canonicalJson")),
    expected,
  );
  const ownProto = Object.create(null);
  ownProto["__proto__"] = "stored-key";
  const cases: unknown[] = [
    null,
    true,
    false,
    0,
    -0,
    1e-7,
    1e21,
    Number.MAX_SAFE_INTEGER,
    "\ufeff中文\u0000\u0001\u007f/e\u0301é",
    [],
    {},
    { z: [3, { b: 2, a: 1 }], a: "\n" },
    { "😀": 1, "\uffff": 2, "10": 3, "2": 4 },
    ownProto,
  ];
  for (const value of cases) {
    assert.equal(canonicalJson(value), legacyCanonical(value));
    assert.equal(hash(canonicalJson(value)), hash(legacyCanonical(value)));
  }
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.equal(canonicalJson("\ufeff中文\0"), '"\ufeff中文\\u0000"');
  assert.equal(
    hash(canonicalJson(legacy.identity)),
    legacy.active.target.transactionId,
  );
  // Preserve legacy scalar behavior without expanding Storage's valid Json inputs.
  for (const value of [undefined, [undefined], { a: undefined }, NaN, Infinity])
    assert.equal(canonicalJson(value), legacyCanonical(value));
  assert.throws(() => canonicalJson(1n), TypeError);
});

async function fixture(t: any, records: Record<string, string>) {
  const root = await fs.mkdtemp(
    path.join(tmpdir(), "scoped-storage-old-records-"),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(records)) {
    const destination = path.join(root, file);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, text);
  }
  let epoch = 1;
  const options: Options<Record<string, Json>> = {
    binding: createNodeStorageBinding(root),
    scope: legacy.scope,
    schema: {
      version: 1,
      dataClassification: "non-sensitive",
      validate: (v) => v as Record<string, Json>,
    },
    digest: async (value) => hash(value),
    id: () => `legacy-epoch-${++epoch}`,
  };
  const inventory = async () => {
    const rows: Record<string, string> = {};
    for (const file of Object.keys(records))
      rows[file] = await fs.readFile(path.join(root, file), "utf8");
    return rows;
  };
  return { options, inventory };
}

test("actual pre-extraction records open unchanged, then the original identity cleanup commits identical bytes", async (t) => {
  const f = await fixture(t, legacy.active.files);
  const store = await ScopedStorage.open(f.options);
  assertSnapshot(await store.snapshot(), legacy.active.snapshot);
  assert.equal(await store.get("payload"), legacy.payload);
  const target = await ScopedStorage.lookupSessionIdentity(
    f.options,
    legacy.identity,
  );
  assert.deepEqual(target, legacy.active.target);
  assert.deepEqual(await f.inventory(), legacy.active.files);
  assert.deepEqual(
    await ScopedStorage.clearAccountTransaction(f.options, target),
    legacy.completed.receipt,
  );
  await assert.rejects(store.get("payload"), /stale-account/);
  const fresh = await ScopedStorage.open(f.options);
  await fresh.set("payload", "new-epoch-value");
  assertSnapshot(await fresh.snapshot(), legacy.completed.snapshot);
  assert.deepEqual(await f.inventory(), legacy.completed.files);
});

test("old completed receipts stay idempotent after fresh attachment and cannot erase a later epoch", async (t) => {
  const f = await fixture(t, legacy.completed.files);
  const store = await ScopedStorage.open(f.options);
  assertSnapshot(await store.snapshot(), legacy.completed.snapshot);
  assert.deepEqual(
    await ScopedStorage.clearAccountTransaction(
      f.options,
      legacy.active.target,
    ),
    legacy.completed.receipt,
  );
  assert.deepEqual(await f.inventory(), legacy.completed.files);
  await assert.rejects(
    store.prepareSessionIdentity(legacy.identity),
    /identity-already-retired/,
  );
  await assert.rejects(
    ScopedStorage.lookupSessionIdentity(f.options, {
      ...legacy.identity,
      generation: 8,
    }),
    /identity-target-missing-migration-required/,
  );
  await assert.rejects(
    ScopedStorage.clearAccountTransaction(f.options, {
      ...legacy.active.target,
      expectedEpoch: "other-epoch",
    }),
    /cleanup-transaction-conflict/,
  );
  assert.deepEqual(await f.inventory(), legacy.completed.files);
});
