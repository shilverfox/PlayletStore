import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  validatePublishedFiles,
  validateVendoredInputs,
} from "./pack-packages.mjs";

function fixture(t) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-pinned-vendor-"),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.mkdirSync(path.join(directory, "vendor/licenses"), { recursive: true });
  fs.mkdirSync(path.join(directory, "vendor/archives"));
  const bytes = Buffer.from(
    "test source bytes, not an actual third-party archive",
  );
  fs.writeFileSync(
    path.join(directory, "vendor/archives/source.tar.xz"),
    bytes,
  );
  fs.writeFileSync(
    path.join(directory, "vendor/licenses/LICENSE.txt"),
    "fixture license",
  );
  const sources = {
    schemaVersion: 1,
    sources: [
      {
        file: "archives/source.tar.xz",
        size: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      },
    ],
  };
  fs.writeFileSync(
    path.join(directory, "vendor/sources.json"),
    JSON.stringify(sources),
  );
  const vendorFiles = [
    "vendor/sources.json",
    "vendor/archives/source.tar.xz",
    "vendor/licenses/LICENSE.txt",
  ];
  return {
    directory,
    sources,
    item: {
      name: "@foundation/test",
      absoluteDirectory: directory,
      vendorFiles,
      manifest: { files: vendorFiles },
    },
  };
}

test("source-vendor publication verifies actual pinned bytes and fails changed content", (t) => {
  const { directory, item } = fixture(t);
  validateVendoredInputs(item);
  fs.appendFileSync(
    path.join(directory, "vendor/archives/source.tar.xz"),
    "altered",
  );
  assert.throws(
    () => validateVendoredInputs(item),
    /Pinned source bytes changed/,
  );
});

test("source-vendor publication rejects escaping, duplicate, missing-license and symlink inputs", (t) => {
  const { directory, item, sources } = fixture(t);
  assert.throws(
    () =>
      validateVendoredInputs({
        ...item,
        vendorFiles: item.vendorFiles.filter(
          (f) => !f.startsWith("vendor/licenses/"),
        ),
      }),
    /license/,
  );
  const save = () =>
    fs.writeFileSync(
      path.join(directory, "vendor/sources.json"),
      JSON.stringify(sources),
    );
  sources.sources.push(sources.sources[0]);
  save();
  assert.throws(() => validateVendoredInputs(item), /duplicate/);
  sources.sources.pop();
  sources.sources[0].file = "../outside";
  save();
  assert.throws(() => validateVendoredInputs(item), /Unregistered/);
  sources.sources[0].file = "archives/source.tar.xz";
  save();
  fs.rmSync(path.join(directory, "vendor/archives/source.tar.xz"));
  fs.symlinkSync(
    path.join(directory, "vendor/licenses/LICENSE.txt"),
    path.join(directory, "vendor/archives/source.tar.xz"),
  );
  assert.throws(() => validateVendoredInputs(item), /escapes package/);
});

test("large source distributions require a bounded documented per-package exception", (t) => {
  const { item } = fixture(t);
  const archive = {
    size: 2 * 1024 * 1024,
    unpackedSize: 3 * 1024 * 1024,
    files: [...item.vendorFiles, "package.json"].map((path) => ({ path })),
  };
  assert.throws(() => validatePublishedFiles(item, archive), /size budget/);
  const reviewed = {
    ...item,
    sizeBudget: {
      archiveBytes: 4 * 1024 * 1024,
      unpackedBytes: 5 * 1024 * 1024,
      reason: "Pinned source distributions for offline builds",
    },
  };
  validatePublishedFiles(reviewed, archive);
  for (const change of [
    { reason: "" },
    { archiveBytes: 100 * 1024 * 1024 },
    { archiveBytes: NaN },
  ])
    assert.throws(
      () =>
        validatePublishedFiles(
          { ...reviewed, sizeBudget: { ...reviewed.sizeBudget, ...change } },
          archive,
        ),
      /Invalid reviewed/,
    );
  assert.throws(
    () => validatePublishedFiles({ ...reviewed, vendorFiles: [] }, archive),
    /Unregistered vendored/,
  );
  assert.throws(
    () =>
      validatePublishedFiles(reviewed, {
        ...archive,
        files: [...archive.files, { path: "vendor/unreviewed.dat" }],
      }),
    /whitelist/,
  );
});
