import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { verifyFederation } from "./verify-federation.mjs";
function fixture(work) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-federation-check-test-"),
  );
  try {
    work(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
test("acceptance refuses existing evidence without reading a ledger", () =>
  fixture((directory) => {
    const outputDirectory = path.join(directory, "existing");
    fs.mkdirSync(outputDirectory);
    fs.writeFileSync(path.join(outputDirectory, "sentinel"), "original");
    assert.throws(
      () =>
        verifyFederation({
          ledgerPath: path.join(directory, "missing.json"),
          outputDirectory,
        }),
      /already exists/,
    );
    assert.equal(
      fs.readFileSync(path.join(outputDirectory, "sentinel"), "utf8"),
      "original",
    );
  }));
test("tampered supplied archive fails integrity before installing or creating evidence", () =>
  fixture((directory) => {
    const archive = path.join(directory, "core.tgz"),
      ledgerPath = path.join(directory, "ledger.json"),
      outputDirectory = path.join(directory, "out");
    const original = Buffer.from("original");
    fs.writeFileSync(archive, "tampered");
    fs.writeFileSync(
      ledgerPath,
      JSON.stringify([
        {
          name: "@foundation/core",
          version: "0.1.0-next.0",
          path: archive,
          bytes: original.length,
          integrity:
            "sha512-" + createHash("sha512").update(original).digest("base64"),
        },
      ]),
    );
    assert.throws(
      () => verifyFederation({ ledgerPath, outputDirectory }),
      /integrity differ/,
    );
    assert.equal(fs.existsSync(outputDirectory), false);
  }));
test("supplied archive symlink is rejected rather than trusting its target", () =>
  fixture((directory) => {
    const original = path.join(directory, "actual.tgz"),
      archive = path.join(directory, "linked.tgz"),
      ledgerPath = path.join(directory, "ledger.json"),
      outputDirectory = path.join(directory, "out");
    fs.writeFileSync(original, "original");
    fs.symlinkSync(original, archive);
    const data = fs.readFileSync(original);
    fs.writeFileSync(
      ledgerPath,
      JSON.stringify([
        {
          name: "@foundation/core",
          version: "0.1.0-next.0",
          path: archive,
          bytes: data.length,
          integrity:
            "sha512-" + createHash("sha512").update(data).digest("base64"),
        },
      ]),
    );
    assert.throws(
      () => verifyFederation({ ledgerPath, outputDirectory }),
      /not a symlink/,
    );
    assert.equal(fs.existsSync(outputDirectory), false);
  }));
test("acceptance CLI requires explicit ledger and fresh output parameters", () => {
  const result = spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, "verify-federation.mjs"), "--ledger"],
    { encoding: "utf8" },
  );
  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /Usage: node tests\/consumers\/native-consumer\/verify-federation.mjs/,
  );
});

test("compiler stats reject errors even when a CLI exited zero, including child compilations", async () => {
  const { assertCompilerStats } = await import("./verify-federation.mjs");
  assert.doesNotThrow(() =>
    assertCompilerStats({
      errorsCount: 0,
      errors: [],
      children: [{ errorsCount: 0 }],
    }),
  );
  assert.throws(
    () => assertCompilerStats({ errorsCount: 1, errors: [] }),
    /contain errors/,
  );
  assert.throws(
    () =>
      assertCompilerStats({
        errorsCount: 0,
        errors: [{ message: "real compiler failure" }],
      }),
    /contain errors/,
  );
  assert.throws(
    () =>
      assertCompilerStats({ errorsCount: 0, children: [{ errorsCount: 1 }] }),
    /contain errors/,
  );
});
