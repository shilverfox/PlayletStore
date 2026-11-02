/** Actual Foundation model + shared TS interop. OS capture is a separate qualification. */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const enabled = process.env.FOUNDATION_IOS_DIAGNOSTICS_TESTS === "1";
test(
  "iOS actual Foundation diagnostics storage and shared transport contracts",
  { skip: !enabled || process.platform !== "darwin", timeout: 65000 },
  (t) => {
    const run = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("diagnostics-interop.mjs", import.meta.url))],
      { encoding: "utf8", timeout: 60000, maxBuffer: 1024 * 1024 },
    );
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr);
    const result = JSON.parse(run.stdout.trim());
    assert.equal(result.status, "PASS");
    assert.equal(result.nativeAssertions, 128);
    assert.equal(result.sharedValidatedReports, 32);
    assert.equal(result.transported, 32);
    assert.equal(result.actualOSCapture, false);
    t.diagnostic(JSON.stringify(result));
  },
);
