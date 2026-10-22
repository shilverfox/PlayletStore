import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createNodeFileAdapter } from "./node-adapter.mjs";
import { FileService, validateFilePath } from "./src/index.ts";
const ns = {
  environment: "development",
  moduleId: "a",
  accountId: "user-a",
  area: "business",
};
const limits = {
  business: 10,
  temporary: 10,
  images: 10,
  "debug-artifacts": 10,
  "release-artifacts": 10,
};
async function fixture(t, wrap = (adapter) => adapter) {
  const dir = await mkdtemp(path.join(tmpdir(), "foundation-files-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const adapter = await createNodeFileAdapter(dir);
  return { dir, adapter, service: new FileService(wrap(adapter), limits) };
}
const bytes = (value) => new TextEncoder().encode(value);
test("disk write commits complete replacement and isolates accounts", async (t) => {
  const { service } = await fixture(t);
  await service.writeAtomic(ns, "data/value", bytes("first"));
  await service.writeAtomic(ns, "data/value", bytes("second"));
  assert.equal(
    new TextDecoder().decode(await service.read(ns, "data/value")),
    "second",
  );
  await assert.rejects(
    service.read({ ...ns, accountId: "user-b" }, "data/value"),
    { code: "ENOENT" },
  );
  assert.deepEqual(await service.usage(ns), { bytes: 6, limit: 10 });
});
test("namespace lock prevents concurrent quota oversubscription", async (t) => {
  const { service } = await fixture(t);
  const outcomes = await Promise.allSettled([
    service.writeAtomic(ns, "a", bytes("123456")),
    service.writeAtomic(ns, "b", bytes("123456")),
  ]);
  assert.equal(
    outcomes.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal((await service.usage(ns)).bytes, 6);
});
test("low disk and byte quota preserve previous file", async (t) => {
  const { service } = await fixture(t);
  await service.writeAtomic(ns, "a", bytes("safe"));
  await assert.rejects(service.writeAtomic(ns, "a", bytes("12345678901")), {
    code: "quota",
  });
  assert.equal(new TextDecoder().decode(await service.read(ns, "a")), "safe");
  const low = await fixture(t, (adapter) => ({
    ...adapter,
    freeBytes: async () => 0,
  }));
  await assert.rejects(low.service.writeAtomic(ns, "a", bytes("1")), {
    code: "quota",
  });
});
test("cancel after temporary write removes partial candidate", async (t) => {
  const controller = new AbortController();
  const { service } = await fixture(t, (adapter) => ({
    ...adapter,
    write: async (file, value) => {
      await adapter.write(file, value);
      controller.abort();
    },
  }));
  await assert.rejects(
    service.writeAtomic(ns, "a", bytes("unsafe"), controller.signal),
    { code: "cancelled" },
  );
  assert.equal((await service.usage(ns)).bytes, 0);
});
test("commit failure retains old file and cleans staging", async (t) => {
  const { service, adapter } = await fixture(t);
  await service.writeAtomic(ns, "a", bytes("safe"));
  const broken = new FileService(
    {
      ...adapter,
      commit: async () => {
        throw Error("simulated commit failure");
      },
    },
    limits,
  );
  await assert.rejects(
    broken.writeAtomic(ns, "a", bytes("new")),
    /commit failure/,
  );
  assert.equal(new TextDecoder().decode(await service.read(ns, "a")), "safe");
  assert.equal((await service.usage(ns)).bytes, 4);
});
test("release area denies generic deletion and overwriting immutable target", async (t) => {
  const { service } = await fixture(t);
  const release = { ...ns, area: "release-artifacts" };
  await service.writeAtomic(release, "version-a", bytes("safe"));
  await assert.rejects(service.clear(release), { code: "protected" });
  await assert.rejects(
    service.writeAtomic(release, "version-a", bytes("new")),
    { code: "protected" },
  );
});
test("rejects traversal and symlink crossing", async (t) => {
  for (const value of ["../a", "a//b", "/a", "a/%2e", "a\\b", "a/.."])
    assert.throws(() => validateFilePath(value), { code: "invalid-path" });
  const { dir, service } = await fixture(t);
  const folder = path.join(dir, "development/a/account-user-a/business");
  await mkdir(folder, { recursive: true });
  await symlink(tmpdir(), path.join(folder, "escape"));
  await assert.rejects(
    service.read(ns, "escape/external"),
    /Unsafe file boundary/,
  );
});
test("clear affects only selected namespace and does not follow aliases", async (t) => {
  const { service } = await fixture(t);
  await service.writeAtomic(ns, "a", bytes("one"));
  await service.writeAtomic({ ...ns, moduleId: "b" }, "a", bytes("two"));
  await service.clear(ns);
  assert.equal((await service.usage(ns)).bytes, 0);
  assert.equal(
    new TextDecoder().decode(await service.read({ ...ns, moduleId: "b" }, "a")),
    "two",
  );
});

test("anonymous and a named account never share namespace", async (t) => {
  const { service } = await fixture(t);
  await service.writeAtomic(
    { ...ns, accountId: undefined },
    "a",
    bytes("anon"),
  );
  await service.writeAtomic(
    { ...ns, accountId: "anonymous" },
    "a",
    bytes("user"),
  );
  assert.equal(
    new TextDecoder().decode(
      await service.read({ ...ns, accountId: undefined }, "a"),
    ),
    "anon",
  );
  assert.equal(
    new TextDecoder().decode(
      await service.read({ ...ns, accountId: "anonymous" }, "a"),
    ),
    "user",
  );
});
