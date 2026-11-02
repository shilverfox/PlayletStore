import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateDiagnostic } from "../../../foundation-observability/src/diagnostics.ts";
import { createNativeDiagnosticsTransport } from "../../../foundation-observability/src/native-diagnostics.ts";

const ios = resolve(fileURLToPath(new URL("..", import.meta.url)));
const temporary = await mkdtemp(join(tmpdir(), "foundation-ios-diagnostics-"));
try {
  const binary = join(temporary, "model");
  const compiled = spawnSync(
    "xcrun",
    [
      "clang++",
      "-std=c++20",
      "-fobjc-arc",
      "-fblocks",
      "-framework",
      "Foundation",
      join(ios, "FDDiagnosticsModel.mm"),
      join(ios, "tests/diagnostics-model.mm"),
      "-o",
      binary,
    ],
    { encoding: "utf8" },
  );
  assert.equal(compiled.status, 0, compiled.stderr);
  const executed = spawnSync(binary, [join(temporary, "state")], {
    encoding: "utf8",
  });
  assert.equal(executed.status, 0, executed.stderr);
  const model = JSON.parse(executed.stdout);
  assert.match(model.status, /^PASS_NATIVE_FOUNDATION/);
  for (const report of model.reports) {
    validateDiagnostic(report.diagnostic);
    assert.ok(Buffer.byteLength(JSON.stringify(report)) <= 15360);
  }
  const acknowledged = [];
  const batches = [];
  const transport = createNativeDiagnosticsTransport({
    enabled: true,
    binding: {
      getStatus: async () =>
        JSON.stringify({
          protocolVersion: 1,
          platform: "ios",
          enabled: true,
          sources: [{ source: "ios-metrickit", available: true }],
        }),
      readPending: async () =>
        JSON.stringify({ protocolVersion: 1, reports: model.reports }),
      acknowledge: async (id) => {
        acknowledged.push(id);
        return JSON.stringify({
          protocolVersion: 1,
          acknowledged: true,
        });
      },
      clear: async () => JSON.stringify({ protocolVersion: 1, cleared: 0 }),
    },
    sink: {
      send: async (batch) => {
        batches.push(batch);
        return { ack: batch.id };
      },
    },
  });
  assert.equal((await transport.getStatus()).platform, "ios");
  assert.deepEqual(await transport.drain(), {
    sent: model.reports.length,
    acknowledged: model.reports.length,
  });
  assert.equal(acknowledged.length, model.reports.length);
  for (const batch of batches)
    assert.equal(batch.entries[0].buildId, "original");
  transport.dispose();
  console.log(
    JSON.stringify({
      status: "PASS",
      nativeAssertions: model.checks,
      sharedValidatedReports: model.reports.length,
      transported: batches.length,
      actualOSCapture: false,
    }),
  );
} finally {
  await rm(temporary, { recursive: true, force: true });
}
