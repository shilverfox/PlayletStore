/** Actual OS frame -> exact shipped ELF/debug ELF -> dump_syms -> scoped HTTP lookup.
 * Uses only a new synthetic SQLite database, no running service or user data.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createTelemetryService } from "../../../../services/telemetry-api/service.mjs";
import { exportNativeSymbols } from "../../../../services/telemetry-api/export-native-symbols.mjs";
import { validateDiagnostic } from "../../../foundation-observability/src/diagnostics.ts";
import { createNativeDiagnosticsTransport } from "../../../foundation-observability/src/native-diagnostics.ts";
const [reportFile, binaryFile, debugFile, outDirectory] = process.argv.slice(2);
assert.ok(
  reportFile && binaryFile && debugFile && outDirectory,
  "usage: verify-probe-symbols.mjs actual-device-report shipped-elf debug-elf new-output-directory",
);
const out = path.resolve(outDirectory);
assert.ok(!fs.existsSync(out));
fs.mkdirSync(out, { mode: 0o700 });
const sha = (v) => createHash("sha256").update(v).digest("hex");
const sdk =
  process.env.ANDROID_HOME ?? path.join(os.homedir(), "Library/Android/sdk");
const llvm = path.join(
  sdk,
  "ndk/27.1.12297006/toolchains/llvm/prebuilt/darwin-x86_64/bin",
);
const dump = path.join(
  os.homedir(),
  ".local/share/foundation/toolchains/dump_syms-v2.3.9-darwin-arm64/dump_syms",
);
const identity = fs.realpathSync(path.join(llvm, "llvm-readelf"));
const symbolizer = fs.realpathSync(path.join(llvm, "llvm-symbolizer"));
const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
for (const r of report.pending.reports) validateDiagnostic(r.diagnostic);
const native = report.pending.reports.find(
  (r) => r.diagnostic.source === "android-exit-info",
);
assert.ok(native);
const frames = native.diagnostic.frames.filter(
  (f) => f.assetId === "libfoundation_diagnostics_probe.so",
);
assert.ok(frames.length >= 2, "actual OS crash must contain probe frames");
const mapping = exportNativeSymbols({
  binary: fs.realpathSync(binaryFile),
  debugFile: fs.realpathSync(debugFile),
  platform: "android",
  arch: "arm64",
  dumpSyms: dump,
  dumpSymsSha256:
    "177d6d978cb7fef0e5f7e7f7cbafbfb93e540c92c40d619ddac85cbc33b2c6b6",
  identityTool: identity,
  identityToolSha256: sha(fs.readFileSync(identity)),
  output: path.join(out, "symbols"),
});
for (const frame of frames)
  assert.equal(frame.nativeBuildId, mapping.nativeBuildId);
const temporary = fs.mkdtempSync(
  path.join(os.tmpdir(), "android-os-symbol-http-"),
);
const token = randomBytes(32).toString("hex");
const service = createTelemetryService({
  databasePath: path.join(temporary, "synthetic.sqlite"),
  credentials: [
    {
      id: "probe",
      tokenHash: sha(token),
      grants: [
        {
          appId: native.context.appId,
          environment: "test",
          runtimeId: native.context.runtimeId,
          permissions: ["symbols:write", "symbols:read", "ingest"],
        },
      ],
    },
  ],
});
try {
  await new Promise((r) => service.server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${service.server.address().port}`;
  async function request(route, body) {
    const response = await fetch(origin + route, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + token,
        "x-foundation-app": native.context.appId,
        "x-foundation-environment": "test",
        "x-foundation-runtime": native.context.runtimeId,
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  const symbols = fs.readFileSync(path.join(out, "symbols/symbols.sym"));
  const upload = await request("/v1/artifacts", {
    schemaVersion: 1,
    moduleId: native.diagnostic.moduleId,
    buildId: native.context.buildId,
    platform: "android",
    kind: "native-symbols",
    assetId: mapping.assetId,
    symbolFormat: "breakpad",
    nativeBuildId: mapping.nativeBuildId,
    arch: "arm64",
    binarySha256: mapping.binarySha256,
    sha256: sha(symbols),
    contentBase64: symbols.toString("base64"),
  });
  assert.equal(upload.status, 201, JSON.stringify(upload.body));
  const ingest = await request("/v1/batches", {
    schemaVersion: 1,
    id: native.diagnostic.reportId,
    entries: [
      {
        ...native.context,
        id: native.diagnostic.reportId,
        time: native.diagnostic.capturedAt,
        level: "critical",
        event: "diagnostic.native",
        moduleId: native.diagnostic.moduleId,
        data: null,
        diagnostic: native.diagnostic,
      },
    ],
  });
  assert.equal(ingest.status, 200, JSON.stringify(ingest.body));
  assert.equal(ingest.body.ack, native.diagnostic.reportId);
  const result = await request("/v1/native-symbolicate", {
    schemaVersion: 1,
    moduleId: native.diagnostic.moduleId,
    buildId: native.context.buildId,
    platform: "android",
    frames,
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const independent = [];
  for (let i = 0; i < frames.length; i++) {
    const raw = spawnSync(
      symbolizer,
      [
        "--obj=" + fs.realpathSync(debugFile),
        "--output-style=JSON",
        "0x" + frames[i].relativeAddress,
      ],
      { encoding: "utf8", timeout: 10000 },
    );
    assert.equal(raw.status, 0, raw.stderr);
    const records = JSON.parse(raw.stdout);
    assert.ok(Array.isArray(records) && records.length === 1);
    const record = records[0];
    const symbol = record.Symbol[0];
    assert.equal(result.body.frames[i].status, "mapped");
    const resolved = result.body.frames[i].original;
    assert.ok(resolved, JSON.stringify(result.body.frames[i]));
    assert.equal(resolved.function, symbol.FunctionName);
    assert.equal(path.basename(resolved.file), path.basename(symbol.FileName));
    assert.equal(resolved.line, symbol.Line);
    assert.equal(path.basename(resolved.file), "probe.c");
    independent.push({
      relativeAddress: frames[i].relativeAddress,
      function: symbol.FunctionName,
      file: path.basename(symbol.FileName),
      line: symbol.Line,
    });
  }
  // Actual native status/pending output passes the same public JS consumer boundary.
  const transport = createNativeDiagnosticsTransport({
    binding: { getStatus: async () => JSON.stringify(report.status) },
    sink: {
      send: async () => {
        throw Error("shape-check-only");
      },
    },
  });
  await transport.getStatus();
  const runtimeDirectory = path.dirname(path.resolve(reportFile));
  const nativeAcks = JSON.parse(
    fs.readFileSync(
      path.join(runtimeDirectory, "device-final-acks.json"),
      "utf8",
    ),
  );
  const nativeClear = JSON.parse(
    fs.readFileSync(
      path.join(runtimeDirectory, "device-final-disabled-clear.json"),
      "utf8",
    ),
  );
  let ackIndex = 0;
  const shapes = createNativeDiagnosticsTransport({
    enabled: true,
    binding: {
      getStatus: async () => JSON.stringify(report.status),
      readPending: async () => JSON.stringify(report.pending),
      acknowledge: async () => JSON.stringify(nativeAcks[ackIndex++]),
      clear: async () => JSON.stringify(nativeClear.clear),
    },
    sink: { send: async (batch) => ({ ack: batch.id }) },
  });
  // Only consumer shape validation of already-recorded native outputs. These are not live ACKs.
  assert.deepEqual(await shapes.drain(), {
    sent: report.pending.reports.length,
    acknowledged: report.pending.reports.length,
  });
  assert.equal(await shapes.clear(), nativeClear.clear.cleared);
  fs.writeFileSync(
    path.join(out, "report.json"),
    JSON.stringify(
      {
        status: "passed",
        actualOsReportSha256: sha(fs.readFileSync(reportFile)),
        source: "android-exit-info",
        originalContext: native.context,
        mapping,
        uploadStatus: upload.status,
        actualDiagnosticIngest: ingest,
        query: result,
        independentTool: {
          path: symbolizer,
          sha256: sha(fs.readFileSync(symbolizer)),
        },
        independent,
        noRunningServiceUsed: true,
        noNativeAckClaim: true,
        recordedProducerOutputThroughSharedAdapter: [
          "getStatus",
          "readPending",
          "acknowledge",
          "clear",
        ],
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    JSON.stringify({
      status: "passed",
      actualOsFrames: frames.length,
      independent,
    }),
  );
} finally {
  await service.close();
  fs.rmSync(temporary, { recursive: true, force: true });
}
