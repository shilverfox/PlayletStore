/** Compile-only registry entry. Device execution requires the separate explicit Python CLI. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

test(
  "actual Android native-copy probe builds without any device action",
  {
    skip: process.env.FOUNDATION_NATIVE_FILES_COPY_BUILD_TESTS !== "1",
  },
  () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "native-files-copy-build-"),
    );
    try {
      const result = spawnSync(
        "python3",
        [
          path.join(import.meta.dirname, "android-copy-runtime.py"),
          "--build-only",
          "--output",
          path.join(work, "output"),
        ],
        { encoding: "utf8", timeout: 300000 },
      );
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const receipt = JSON.parse(
        fs.readFileSync(path.join(work, "output/build-result.json")),
      );
      assert.equal(receipt.buildOnly, true);
      assert.equal(receipt.deviceActions, false);
      assert.equal(receipt.passed, true);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
