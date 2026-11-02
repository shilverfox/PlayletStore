/** Actual Harmony OS capture -> shipped A HAP ELF + matching debug ELF -> pinned
 * dump_syms -> isolated real HTTP/SQLite. Does not touch an App queue or live DB. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../..",
);
const { createTelemetryService } = await import(
  pathToFileURL(path.join(ROOT, "services/telemetry-api/service.mjs"))
);
const { exportNativeSymbols } = await import(
  pathToFileURL(
    path.join(ROOT, "services/telemetry-api/export-native-symbols.mjs"),
  )
);
const { validateDiagnostic } = await import(
  pathToFileURL(
    path.join(ROOT, "packages/foundation-observability/src/diagnostics.ts"),
  )
);
const [verificationFile, newOutput] = process.argv.slice(2);
assert.ok(
  verificationFile && newOutput,
  "usage: verify-os-symbols.mjs actual-os-verification.json new-output-directory",
);
const input = fs.realpathSync(verificationFile);
const base = path.dirname(input);
const out = path.resolve(newOutput);
assert.equal(fs.existsSync(out), false);
fs.mkdirSync(out, { recursive: true, mode: 0o700 });
const sha = (value) => createHash("sha256").update(value).digest("hex");
const hashFile = (file) => sha(fs.readFileSync(file));
const save = (name, value) =>
  fs.writeFileSync(
    path.join(out, name),
    JSON.stringify(value, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
const actual = JSON.parse(fs.readFileSync(input, "utf8"));
assert.equal(actual.status, "PASS_REAL_HIAPPEVENT_OS_CRASH_AND_FREEZE");
const capture = actual.crash;
assert.deepEqual(validateDiagnostic(capture.diagnostic), capture.diagnostic);
assert.equal(capture.context.buildId, "c32-native-a");
assert.equal(capture.diagnostic.source, "harmony-hiappevent");
const frames = capture.diagnostic.frames.filter(
  (f) => f.assetId === "libc32fault.so",
);
assert.ok(frames.length >= 2);
const hap = actual.products.find((p) => p.variant === "a");
assert.equal(hashFile(hap.file), hap.sha256);
fs.mkdirSync(path.join(out, "shipped"));
fs.mkdirSync(path.join(out, "debug"));
const extracted = spawnSync(
  "/usr/bin/unzip",
  ["-p", hap.file, "libs/arm64-v8a/libc32fault.so"],
  { encoding: null, maxBuffer: 2 * 1024 * 1024 },
);
assert.equal(extracted.status, 0);
const binary = path.join(out, "shipped/libc32fault.so");
fs.writeFileSync(binary, extracted.stdout, { flag: "wx", mode: 0o600 });
const originalDebug = fs.realpathSync(
  path.join(base, "libc32fault.unstripped.so"),
);
const debug = path.join(out, "debug/libc32fault.so");
fs.linkSync(originalDebug, debug);
const tools =
  "/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/native/llvm/bin";
const readelf = fs.realpathSync(path.join(tools, "llvm-readelf"));
const symbolizer = fs.realpathSync(path.join(tools, "llvm-symbolizer"));
const dump = fs.realpathSync(
  path.join(
    os.homedir(),
    ".local/share/foundation/toolchains/dump_syms-v2.3.9-darwin-arm64/dump_syms",
  ),
);
const mapping = exportNativeSymbols({
  binary,
  debugFile: debug,
  platform: "harmony",
  arch: "arm64",
  dumpSyms: dump,
  dumpSymsSha256:
    "177d6d978cb7fef0e5f7e7f7cbafbfb93e540c92c40d619ddac85cbc33b2c6b6",
  identityTool: readelf,
  identityToolSha256: hashFile(readelf),
  output: path.join(out, "symbols"),
});
for (const frame of frames)
  assert.equal(frame.nativeBuildId, mapping.nativeBuildId);
const independent = frames.map((frame) => {
  const result = spawnSync(
    symbolizer,
    ["--obj=" + debug, "--output-style=JSON", "0x" + frame.relativeAddress],
    { encoding: "utf8", timeout: 10000 },
  );
  assert.equal(result.status, 0, result.stderr);
  const value = JSON.parse(result.stdout)[0].Symbol[0];
  assert.ok(value.Line > 0 && path.basename(value.FileName) === "fault.cpp");
  return {
    frame,
    function: value.FunctionName,
    file: path.basename(value.FileName),
    line: value.Line,
  };
});
assert.equal(independent[0].function, "C32KnownNativeCrash");
assert.equal(independent[0].line, 9);
const privateRoot = path.join(
  os.homedir(),
  ".local/share/foundation/native-diagnostics-probe/c32-harmony-telemetry-r1",
);
assert.equal(fs.existsSync(privateRoot), false, "Fresh private SQLite only");
fs.mkdirSync(privateRoot, { recursive: true, mode: 0o700 });
const databasePath = path.join(privateRoot, "telemetry.sqlite");
const ingestToken = randomBytes(32).toString("hex"),
  adminToken = randomBytes(32).toString("hex");
const grant = (permissions) => [
  {
    appId: capture.context.appId,
    environment: "c32-isolated-probe",
    runtimeId: capture.context.runtimeId,
    permissions,
  },
];
const config = {
  databasePath,
  credentials: [
    {
      id: "probe-ingest",
      tokenHash: sha(ingestToken),
      grants: grant(["ingest"]),
    },
    {
      id: "probe-ci-reader",
      tokenHash: sha(adminToken),
      grants: grant(["symbols:write", "symbols:read", "events:read"]),
    },
  ],
};
fs.writeFileSync(
  path.join(privateRoot, "config-hashes.json"),
  JSON.stringify(config, null, 2) + "\n",
  { flag: "wx", mode: 0o600 },
);
const exchanges = [];
let service, origin;
async function start() {
  service = createTelemetryService(config);
  await new Promise((resolve, reject) => {
    service.server.once("error", reject);
    service.server.listen(0, "127.0.0.1", resolve);
  });
  origin = "http://127.0.0.1:" + service.server.address().port;
}
async function request(route, body, token = adminToken) {
  const response = await fetch(origin + route, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + token,
      "x-foundation-app": capture.context.appId,
      "x-foundation-environment": "c32-isolated-probe",
      "x-foundation-runtime": capture.context.runtimeId,
    },
    body: JSON.stringify(body),
  });
  const value = await response.json();
  exchanges.push({
    route,
    status: response.status,
    requestSHA256: sha(JSON.stringify(body)),
    response: value,
  });
  return { status: response.status, body: value };
}
try {
  await start();
  const batch = {
    schemaVersion: 1,
    id: capture.diagnostic.reportId,
    entries: [
      {
        ...capture.context,
        id: capture.diagnostic.reportId,
        time: capture.diagnostic.capturedAt,
        level: "critical",
        event: "diagnostic.native",
        moduleId: capture.diagnostic.moduleId,
        data: null,
        diagnostic: capture.diagnostic,
      },
    ],
  };
  const ingested = await request("/v1/batches", batch, ingestToken);
  assert.equal(ingested.status, 200, JSON.stringify(ingested));
  assert.equal(ingested.body.ack, batch.id);
  const symbols = fs.readFileSync(path.join(out, "symbols/symbols.sym"));
  const uploaded = await request("/v1/artifacts", {
    schemaVersion: 1,
    moduleId: "host",
    buildId: capture.context.buildId,
    platform: "harmony",
    kind: "native-symbols",
    assetId: mapping.assetId,
    sha256: mapping.symbolSha256,
    contentBase64: symbols.toString("base64"),
    symbolFormat: "breakpad",
    nativeBuildId: mapping.nativeBuildId,
    arch: mapping.arch,
    binarySha256: mapping.binarySha256,
  });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded));
  await service.close();
  service = undefined;
  await start();
  const read = await request("/v1/events/read", { batchId: batch.id });
  assert.equal(read.status, 200);
  assert.deepEqual(read.body.entries[0].diagnostic, capture.diagnostic);
  const located = await request("/v1/native-symbolicate", {
    schemaVersion: 1,
    moduleId: "host",
    buildId: capture.context.buildId,
    platform: "harmony",
    frames,
  });
  assert.equal(located.status, 200, JSON.stringify(located));
  for (let i = 0; i < frames.length; i++) {
    const result = located.body.frames[i];
    const expected = independent[i];
    assert.equal(result.status, "mapped");
    assert.equal(result.original.function, expected.function);
    assert.equal(path.basename(result.original.file), expected.file);
    assert.equal(result.original.line, expected.line);
    assert.equal(
      result.original.match,
      "function",
      "PUBLIC-only lookup cannot claim a source line",
    );
  }
  save("http-exchanges.json", exchanges);
  save("verification.json", {
    status:
      "PASS_ACTUAL_HARMONY_OS_CAPTURE_TO_REAL_HTTP_AND_DWARF_SYMBOLICATION",
    originalOSVerification: input,
    originalOSVerificationSHA256: hashFile(input),
    originalReportSHA256: sha(JSON.stringify(capture)),
    originalDiagnosticUnchanged: true,
    shippedAHap: hap,
    mapping,
    independentTool: { file: symbolizer, sha256: hashFile(symbolizer) },
    independent,
    result: located.body,
    ingestHTTPStatus: ingested.status,
    uploadHTTPStatus: uploaded.status,
    readAfterSQLiteRestartHTTPStatus: read.status,
    symbolicateHTTPStatus: located.status,
    rawCredentialsPersisted: false,
    isolatedDatabasePath: databasePath,
    noExistingServiceOrReleaseDBUsed: true,
    debugArtifactIsHardlink:
      fs.statSync(originalDebug).ino === fs.statSync(debug).ino,
    boundary:
      "Actual saved OS report replayed unchanged to isolated HTTP. Native ACK was independently completed earlier; no App queue rewrite or new fault. Only actual producer-owned frames selected for symbol lookup; full actual diagnostic ingested.",
  });
  console.log(
    JSON.stringify({
      status: "PASS",
      platform: "harmony",
      frames: located.body.frames.map((f) => ({
        function: f.original.function,
        file: path.basename(f.original.file),
        line: f.original.line,
      })),
      statuses: exchanges.map((e) => e.status),
    }),
  );
} finally {
  if (service) await service.close();
}
