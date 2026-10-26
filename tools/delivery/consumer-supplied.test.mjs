import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  validateSuppliedArchives,
  resolveConsumerArchives,
  parseConsumerSmokeArguments,
} from "./consumer-smoke.mjs";
function fixture(work) {
  const bytes = Buffer.from("portable frozen archive validator fixture");
  const file = path.join(work, "fixture.tgz");
  fs.writeFileSync(file, bytes);
  return {
    catalog: {
      packages: [{ name: "@fixture/only", manifest: { version: "1.0.0" } }],
    },
    archives: [
      {
        name: "@fixture/only",
        version: "1.0.0",
        path: file,
        bytes: bytes.length,
        integrity:
          "sha512-" + createHash("sha512").update(bytes).digest("base64"),
      },
    ],
  };
}
function owned(fn) {
  const work = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-supplied-test-"),
  );
  try {
    fn(work);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
test("supplied receipts validate frozen identity and never invoke pack/rebuild", () =>
  owned((work) => {
    const f = fixture(work);
    let packed = false;
    const result = resolveConsumerArchives(
      {
        ...f,
        pack: () => {
          packed = true;
          throw Error("unexpected pack");
        },
      },
      path.join(work, "unused"),
    );
    assert.equal(packed, false);
    assert.equal(result.length, 1);
    assert.match(result[0].sha256, /^[0-9a-f]{64}$/);
    assert(!fs.existsSync(path.join(work, "unused")));
  }));
test("missing, duplicate and wrong-version receipts reject against injectable catalog", () =>
  owned((work) => {
    const f = fixture(work);
    assert.throws(() => validateSuppliedArchives([], f.catalog), /nonempty/);
    assert.throws(
      () => validateSuppliedArchives([...f.archives, ...f.archives], f.catalog),
      /duplicate/,
    );
    assert.throws(
      () =>
        validateSuppliedArchives(f.archives, {
          packages: [
            ...f.catalog.packages,
            { name: "@fixture/missing", manifest: { version: "1.0.0" } },
          ],
        }),
      /exactly match/,
    );
    assert.throws(
      () =>
        validateSuppliedArchives(
          [{ ...f.archives[0], version: "1.0.1" }],
          f.catalog,
        ),
      /exactly match/,
    );
  }));
test("tampered bytes, bytes count, SRI and optional sha256 reject", () =>
  owned((work) => {
    const f = fixture(work);
    for (const delta of [
      { bytes: 1 },
      { integrity: "sha512-wrong" },
      { sha256: "0".repeat(64) },
    ])
      assert.throws(
        () =>
          validateSuppliedArchives([{ ...f.archives[0], ...delta }], f.catalog),
        /bytes\/integrity differ/,
      );
    fs.appendFileSync(f.archives[0].path, "tamper");
    assert.throws(
      () => validateSuppliedArchives(f.archives, f.catalog),
      /bytes\/integrity differ/,
    );
  }));
test("symlink and directory archives reject before consumption", () =>
  owned((work) => {
    const f = fixture(work);
    let alias = path.join(work, "alias.tgz");
    fs.symlinkSync(f.archives[0].path, alias);
    assert.throws(
      () =>
        validateSuppliedArchives(
          [{ ...f.archives[0], path: alias }],
          f.catalog,
        ),
      /regular file/,
    );
    assert.throws(
      () =>
        validateSuppliedArchives([{ ...f.archives[0], path: work }], f.catalog),
      /regular file/,
    );
  }));
test("default archive resolution still invokes existing pack path", () => {
  let seen;
  const expected = [{ existing: true }];
  assert.equal(
    resolveConsumerArchives(
      {
        pack: (p) => {
          seen = p;
          return expected;
        },
      },
      "/example/archives",
    ),
    expected,
  );
  assert.equal(seen, "/example/archives");
});
test("CLI rejects unknown, duplicate, missing and unpaired options", () => {
  assert.deepEqual(parseConsumerSmokeArguments([]), {});
  for (const args of [
    ["--unknown"],
    ["--report"],
    ["--archives-ledger", "--report", "x"],
    ["--report", "x"],
    ["--archives-ledger", "x"],
    ["--report", "x", "--report", "y"],
    ["x"],
  ])
    assert.throws(() => parseConsumerSmokeArguments(args));
  const parsed = parseConsumerSmokeArguments([
    "--archives-ledger",
    "candidate.json",
    "--report",
    "new.json",
  ]);
  assert(path.isAbsolute(parsed["--report"]));
  assert(path.isAbsolute(parsed["--archives-ledger"]));
});
