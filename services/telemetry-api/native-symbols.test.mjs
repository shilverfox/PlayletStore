import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createTelemetryService, hash } from "./service.mjs";
import {
  nativeBuildIdentity,
  breakpadDebugIdentifier,
  nativeFrames,
  parseBreakpad,
  lookupNativeSymbol,
} from "./native-symbols.mjs";
const image = "00112233445566778899aabbccddeeff11223344";
const meta = (extra = {}) => ({
  schemaVersion: 1,
  moduleId: "native-host",
  buildId: "build1",
  platform: "android",
  kind: "native-symbols",
  assetId: "libprobe.so",
  symbolFormat: "breakpad",
  nativeBuildId: image,
  arch: "arm64",
  binarySha256: "a".repeat(64),
  ...extra,
});
function sample(m = meta(), start = "20000000000001") {
  return Buffer.from(
    `MODULE ${m.platform === "ios" ? "mac" : "Linux"} ${m.arch} ${breakpadDebugIdentifier(m.platform, m.nativeBuildId)} ${m.assetId}\nINFO CODE_ID ${nativeBuildIdentity(m.platform, m.nativeBuildId)} ${m.assetId}\nFILE 1 src/probe.c\nFUNC ${start} 10 0 known_probe\n${start} 8 42 1\nPUBLIC 100 0 public_probe\n`,
  );
}
const upload = (m = meta(), content = sample(m)) => ({
  ...m,
  sha256: hash(content),
  contentBase64: content.toString("base64"),
});
const frame = (extra = {}) => ({
  assetId: "libprobe.so",
  arch: "arm64",
  nativeBuildId: image,
  relativeAddress: "20000000000002",
  ...extra,
});
const query = (frames = [frame()], extra = {}) => ({
  schemaVersion: 1,
  moduleId: "native-host",
  buildId: "build1",
  platform: "android",
  frames,
  ...extra,
});
async function fixture() {
  const dir = await mkdtemp(path.join(tmpdir(), "native-symbol-http-"));
  const databasePath = path.join(dir, "db.sqlite");
  let service, origin;
  const grants = (permissions) =>
    ["app", "other"].map((appId) => ({
      appId,
      environment: "test",
      runtimeId: "rt",
      permissions,
    }));
  async function start() {
    service = createTelemetryService({
      databasePath,
      credentials: [
        {
          id: "admin",
          tokenHash: hash("admin-test-token"),
          grants: grants(["symbols:write", "symbols:read", "events:read"]),
        },
        {
          id: "client",
          tokenHash: hash("client-test-token"),
          grants: grants(["ingest"]),
        },
      ],
    });
    await new Promise((r) => service.server.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${service.server.address().port}`;
  }
  await start();
  return {
    databasePath,
    async request(
      route,
      value,
      { token = "admin-test-token", app = "app" } = {},
    ) {
      const r = await fetch(origin + route, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
          "x-foundation-app": app,
          "x-foundation-environment": "test",
          "x-foundation-runtime": "rt",
        },
        body: JSON.stringify(value),
      });
      return { status: r.status, body: await r.json() };
    },
    async restart() {
      await service.close();
      await start();
    },
    async close() {
      await service.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
test("native identifiers preserve full ELF identity and official GUID byte order; Mach UUID normalizes", () => {
  assert.equal(
    breakpadDebugIdentifier("android", image),
    "33221100554477668899AABBCCDDEEFF0",
  );
  assert.equal(
    nativeBuildIdentity("ios", "00112233-4455-6677-8899-AABBCCDDEEFF"),
    "00112233445566778899aabbccddeeff",
  );
  assert.equal(
    breakpadDebugIdentifier("ios", "00112233-4455-6677-8899-AABBCCDDEEFF"),
    "00112233445566778899AABBCCDDEEFF0",
  );
  for (const s of ["abc", "0x12345678", "123456789", "g".repeat(40)])
    assert.throws(() => nativeBuildIdentity("android", s));
});
test("actual parser preserves >2^53 PC, function/line bounds and exact PUBLIC without invented ranges", () => {
  const p = parseBreakpad(sample(), meta());
  assert.deepEqual(lookupNativeSymbol(p, "20000000000002"), {
    function: "known_probe",
    file: "src/probe.c",
    line: 42,
    offset: "1",
    match: "function",
  });
  assert.equal(lookupNativeSymbol(p, "20000000000009").line, null);
  assert.equal(lookupNativeSymbol(p, "20000000000011"), null);
  assert.equal(lookupNativeSymbol(p, "100").match, "public");
  assert.equal(lookupNativeSymbol(p, "101"), null);
  assert.equal(
    nativeFrames(
      [frame({ relativeAddress: "0xffffffffffffffff" })],
      "android",
    )[0].relativeAddress,
    "ffffffffffffffff",
  );
  for (const s of ["10000000000000000", "-1", "1.5", "0x"])
    assert.throws(() =>
      nativeFrames([frame({ relativeAddress: s })], "android"),
    );
  assert.throws(() => nativeFrames(Array(65).fill(frame()), "android"));
});
test("Breakpad rejects invalid UTF8, wrong MODULE/INFO binding, duplicate files and malformed ranges", () => {
  const s = sample().toString();
  for (const bad of [
    Buffer.from([0xff]),
    Buffer.from(s.replace("known_probe", "bad\0name")),
    Buffer.from(s.replace("arm64", "x86")),
    Buffer.from(s.replace("libprobe.so", "other.so")),
    Buffer.from(
      s.replace(
        "INFO CODE_ID " + image,
        "INFO CODE_ID " + image.slice(0, -2) + "ff",
      ),
    ),
    Buffer.from(s + "FILE 1 duplicate.c\n"),
    Buffer.from(s.replace("20000000000001 8 42 1", "20000000000001 20 42 1")),
    Buffer.from(s.replace("42 1", "42 999")),
    Buffer.from(s.replace("FUNC 20000000000001 10", "FUNC ffffffffffffffff 2")),
    Buffer.from(s + "FUNC 20000000000002 4 0 overlap\n"),
  ])
    assert.throws(() => parseBreakpad(bad, meta()));
});
test("Breakpad byte, physical line and record limits are bounded", () => {
  assert.throws(
    () => parseBreakpad(Buffer.alloc(8 * 1024 * 1024 + 1), meta()),
    /native-symbols-size/,
  );
  assert.throws(
    () =>
      parseBreakpad(Buffer.from(sample() + "INFO " + "x".repeat(8193)), meta()),
    /native-symbols-capacity/,
  );
  assert.throws(
    () => parseBreakpad(Buffer.from(sample() + "\n".repeat(200002)), meta()),
    /native-symbols-capacity/,
  );
});
test("actual HTTP upload/query survives restart and immutable metadata conflicts; JS route remains distinct", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.request("/v1/artifacts", upload())).status, 201);
    await f.restart();
    const r = await f.request("/v1/native-symbolicate", query());
    assert.equal(r.status, 200);
    assert.equal(r.body.frames[0].original.line, 42);
    assert.equal((await f.request("/v1/artifacts", upload())).status, 201);
    assert.equal(
      (
        await f.request(
          "/v1/artifacts",
          upload(meta({ binarySha256: "b".repeat(64) })),
        )
      ).status,
      409,
    );
    assert.equal(
      (
        await f.request(
          "/v1/native-symbolicate",
          query([frame({ relativeAddress: "f" })]),
        )
      ).body.frames[0].status,
      "unmapped",
    );
  } finally {
    await f.close();
  }
});
test("full native ID defeats short debugIdentifier collisions and mismatched architecture", async () => {
  const f = await fixture();
  try {
    await f.request("/v1/artifacts", upload());
    const collision = image.slice(0, 32) + "aabbccdd";
    assert.equal(
      breakpadDebugIdentifier("android", collision),
      breakpadDebugIdentifier("android", image),
    );
    for (const v of [
      frame({ nativeBuildId: collision }),
      frame({ arch: "x86_64" }),
    ]) {
      const r = await f.request("/v1/native-symbolicate", query([v]));
      assert.equal(r.status, 409);
      assert.equal(r.body.error, "native-image-mismatch");
    }
  } finally {
    await f.close();
  }
});
test("HTTP permissions/tenant/build isolation and malformed schema fail closed", async () => {
  const f = await fixture();
  try {
    await f.request("/v1/artifacts", upload());
    for (const route of ["/v1/native-symbolicate", "/v1/artifacts"])
      assert.equal(
        (
          await f.request(
            route,
            route.endsWith("artifacts") ? upload() : query(),
            { token: "client-test-token" },
          )
        ).status,
        403,
      );
    assert.equal(
      (await f.request("/v1/native-symbolicate", query(), { app: "other" }))
        .body.frames[0].status,
      "missing-symbols",
    );
    assert.equal(
      (
        await f.request(
          "/v1/native-symbolicate",
          query(undefined, { buildId: "other" }),
        )
      ).body.frames[0].status,
      "missing-symbols",
    );
    assert.equal(
      (
        await f.request(
          "/v1/native-symbolicate",
          query([frame({ relativeAddress: 1 })]),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await f.request(
          "/v1/native-symbolicate",
          query([frame({ unknown: true })]),
        )
      ).status,
      400,
    );
    const db = new DatabaseSync(f.databasePath);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM artifacts").get().n, 1);
    db.close();
  } finally {
    await f.close();
  }
});
test("raw dSYM remains archive-only and stored corruption never resolves", async () => {
  const f = await fixture();
  try {
    const m = meta({ symbolFormat: "dsym" });
    delete m.nativeBuildId;
    delete m.arch;
    delete m.binarySha256;
    assert.equal(
      (
        await f.request(
          "/v1/artifacts",
          upload(m, Buffer.from("raw-test-dsym")),
        )
      ).status,
      201,
    );
    assert.equal(
      (await f.request("/v1/native-symbolicate", query())).body.frames[0]
        .status,
      "unsupported-symbol-format",
    );
    const legacy = { ...m, assetId: "old/symbols.dsym" };
    assert.equal(
      (
        await f.request(
          "/v1/artifacts",
          upload(legacy, Buffer.from("legacy-dsym")),
        )
      ).status,
      201,
    );
    assert.equal(
      (
        await f.request("/v1/artifacts/read", {
          moduleId: legacy.moduleId,
          buildId: legacy.buildId,
          platform: legacy.platform,
          kind: legacy.kind,
          assetId: legacy.assetId,
        })
      ).status,
      200,
    );
    await f.request("/v1/artifacts", upload(meta({ assetId: "libsecond.so" })));
    const db = new DatabaseSync(f.databasePath);
    db.prepare(
      "UPDATE artifacts SET content=? WHERE metadata LIKE '%libsecond.so%'",
    ).run(Buffer.from("changed"));
    db.close();
    assert.equal(
      (
        await f.request(
          "/v1/native-symbolicate",
          query([frame({ assetId: "libsecond.so" })]),
        )
      ).status,
      500,
    );
  } finally {
    await f.close();
  }
});
function nativeBatch(id = "native-batch", diagExtra = {}, entryExtra = {}) {
  return {
    schemaVersion: 1,
    id,
    entries: [
      {
        id: "event",
        appId: "app",
        hostVersion: "1",
        runtimeId: "rt",
        releaseId: "unknown",
        buildId: "build1",
        moduleId: "native-host",
        time: 1,
        event: "native.crash",
        level: "critical",
        data: {},
        diagnostic: {
          kind: "native-crash",
          platform: "android",
          moduleId: "native-host",
          buildId: "build1",
          reportId: "os-report-1",
          source: "android-exit-info",
          frames: [frame()],
          ...diagExtra,
        },
        ...entryExtra,
      },
    ],
  };
}
test("HTTP native diagnostic survives ACK/restart with typed frame identity intact; scope/build/unknown fields reject", async () => {
  const f = await fixture();
  try {
    const r = await f.request("/v1/batches", nativeBatch(), {
      token: "client-test-token",
    });
    assert.equal(r.status, 200);
    await f.restart();
    const read = await f.request("/v1/events/read", {
      batchId: "native-batch",
    });
    assert.equal(read.status, 200);
    assert.equal(
      read.body.entries[0].diagnostic.frames[0].nativeBuildId,
      image,
    );
    const bad = [
      nativeBatch("wrong-build", { buildId: "other" }),
      nativeBatch("wrong-module", { moduleId: "other" }),
      nativeBatch("unknown", { registers: "forbidden" }),
      nativeBatch("oversized", { frames: Array(33).fill(frame()) }),
      nativeBatch("wrong-source", { source: "ios-metrickit" }),
      nativeBatch("wrong-scope", {}, { appId: "other" }),
    ];
    for (const v of bad) {
      const r = await f.request("/v1/batches", v, {
        token: "client-test-token",
      });
      assert.equal(r.status, v.id === "wrong-scope" ? 403 : 400);
    }
    const db = new DatabaseSync(f.databasePath);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM batches").get().n, 1);
    db.close();
  } finally {
    await f.close();
  }
});
test("data-only native frame validation rejects accessors without invoking them", () => {
  let reads = 0;
  const value = frame();
  Object.defineProperty(value, "relativeAddress", {
    enumerable: true,
    get() {
      reads++;
      return "10";
    },
  });
  assert.throws(() => nativeFrames([value], "android"));
  assert.equal(reads, 0);
});
test("actual HTTP iOS UUID and C++ image basename normalize without relaxing legacy JS identifiers", async () => {
  const f = await fixture();
  try {
    const m = meta({
      platform: "ios",
      arch: "arm64",
      nativeBuildId: "00112233-4455-6677-8899-AABBCCDDEEFF",
      assetId: "libc++_probe.dylib",
    });
    assert.equal(
      (await f.request("/v1/artifacts", upload(m, sample(m, "100")))).status,
      201,
    );
    const q = query(
      [
        frame({
          assetId: m.assetId,
          nativeBuildId: m.nativeBuildId,
          relativeAddress: "101",
        }),
      ],
      { platform: "ios" },
    );
    const r = await f.request("/v1/native-symbolicate", q);
    assert.equal(r.status, 200);
    assert.equal(
      r.body.frames[0].nativeBuildId,
      "00112233445566778899aabbccddeeff",
    );
    assert.equal(r.body.frames[0].original.line, 42);
    const read = await f.request("/v1/artifacts/read", {
      moduleId: m.moduleId,
      buildId: m.buildId,
      platform: m.platform,
      kind: m.kind,
      assetId: m.assetId,
    });
    assert.equal(read.status, 200);
  } finally {
    await f.close();
  }
});
test(
  "real compiled MachO probe and pinned mature dump_syms resolve actual UUID/relative PC to independent atos source line over HTTP",
  {
    skip:
      process.platform !== "darwin" ||
      process.env.FOUNDATION_NATIVE_SYMBOL_EXPORT_TESTS !== "1",
  },
  async () => {
    const fs = await import("node:fs");
    const { spawnSync } = await import("node:child_process");
    const { exportNativeSymbols } = await import("./export-native-symbols.mjs");
    const work = fs.realpathSync(
      fs.mkdtempSync(path.join(tmpdir(), "native-symbol-real-probe-")),
    );
    let f;
    function run(args) {
      const r = spawnSync("xcrun", args, {
        encoding: "utf8",
        timeout: 30000,
        maxBuffer: 8 * 1024 * 1024,
      });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    }
    try {
      const source = path.join(work, "probe.c"),
        object = path.join(work, "probe.o"),
        binary = path.join(work, "nativeprobe");
      fs.writeFileSync(
        source,
        "__attribute__((noinline,used)) int foundation_native_probe(int value) {\n  volatile int answer = value + 37;\n  return answer;\n}\nint main(void) { return foundation_native_probe(5) == 42 ? 0 : 1; }\n",
      );
      const sdk = run(["--sdk", "iphonesimulator", "--show-sdk-path"]).trim();
      const target = [
        "-target",
        "arm64-apple-ios15.1-simulator",
        "-isysroot",
        sdk,
      ];
      run([
        "clang",
        ...target,
        "-g",
        "-O0",
        "-fno-inline",
        "-fno-omit-frame-pointer",
        "-c",
        source,
        "-o",
        object,
      ]);
      run(["clang", ...target, object, "-o", binary]);
      run(["dsymutil", binary]);
      const identityTool = fs.realpathSync(run(["--find", "dwarfdump"]).trim()),
        dumpSyms = process.env.FOUNDATION_DUMP_SYMS_BIN,
        dumpSymsSha256 = process.env.FOUNDATION_DUMP_SYMS_SHA256;
      assert.ok(
        dumpSyms && dumpSymsSha256,
        "explicit pinned dump_syms required",
      );
      const mapping = exportNativeSymbols({
        binary,
        debugFile: binary + ".dSYM/Contents/Resources/DWARF/nativeprobe",
        platform: "ios",
        arch: "arm64",
        dumpSyms,
        dumpSymsSha256,
        identityTool,
        identityToolSha256: hash(fs.readFileSync(identityTool)),
        output: path.join(work, "export"),
      });
      const nm = run(["nm", "-n", binary]);
      const symbol = /^([a-f\d]+)\s+\S\s+_foundation_native_probe$/im.exec(nm);
      assert.ok(symbol, "actual MachO symbol address required");
      const load = run(["otool", "-l", binary]);
      const textSegment = /segname __TEXT\s+vmaddr (0x[a-f\d]+)/i.exec(load);
      assert.ok(textSegment);
      const pc = BigInt("0x" + symbol[1]),
        relative = (pc - BigInt(textSegment[1])).toString(16);
      const atos = run([
        "atos",
        "-o",
        binary + ".dSYM/Contents/Resources/DWARF/nativeprobe",
        "-arch",
        "arm64",
        "0x" + pc.toString(16),
      ]).trim();
      assert.match(atos, /foundation_native_probe/);
      const location = /probe\.c:(\d+)/.exec(atos);
      assert.ok(location, "independent Apple atos source location required");
      const content = fs.readFileSync(path.join(work, "export/symbols.sym"));
      const m = meta({
        platform: "ios",
        assetId: mapping.assetId,
        arch: mapping.arch,
        nativeBuildId: mapping.nativeBuildId,
        binarySha256: mapping.binarySha256,
      });
      f = await fixture();
      assert.equal(
        (await f.request("/v1/artifacts", upload(m, content))).status,
        201,
      );
      await f.restart();
      const r = await f.request(
        "/v1/native-symbolicate",
        query(
          [
            frame({
              assetId: m.assetId,
              arch: m.arch,
              nativeBuildId: m.nativeBuildId,
              relativeAddress: relative,
            }),
          ],
          { platform: "ios" },
        ),
      );
      assert.equal(r.status, 200);
      const actual = r.body.frames[0];
      assert.equal(actual.status, "mapped");
      assert.match(actual.original.function, /foundation_native_probe/);
      assert.equal(path.basename(actual.original.file), "probe.c");
      assert.equal(actual.original.line, Number(location[1]));
      const report = {
        status:
          "PASS_ACTUAL_NATIVE_PROBE_MATURE_DUMP_SYMS_HTTP_AND_INDEPENDENT_ATOS",
        mapping,
        binaryUUID: mapping.nativeBuildId,
        relativePC: relative,
        actual: actual.original,
        independentAtos: atos,
        sourceSHA256: hash(fs.readFileSync(source)),
        symbolBytes: content.length,
        probeTarget:
          "arm64 iOS15.1 Simulator standalone native probe; not an App build or runtime execution",
        notOSCrashCapture: true,
      };
      if (process.env.FOUNDATION_NATIVE_SYMBOL_EXPORT_REPORT)
        fs.writeFileSync(
          process.env.FOUNDATION_NATIVE_SYMBOL_EXPORT_REPORT,
          JSON.stringify(report, null, 2) + "\n",
          { flag: "wx", mode: 0o600 },
        );
    } finally {
      await f?.close();
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
test(
  "real compiled Android ELF build-id and mature dump_syms resolve PC to independent llvm-symbolizer source line over HTTP",
  {
    skip:
      process.platform !== "darwin" ||
      process.env.FOUNDATION_NATIVE_SYMBOL_EXPORT_TESTS !== "1",
  },
  async () => {
    const fs = await import("node:fs");
    const { spawnSync } = await import("node:child_process");
    const { homedir } = await import("node:os");
    const { exportNativeSymbols } = await import("./export-native-symbols.mjs");
    const work = fs.realpathSync(
      fs.mkdtempSync(path.join(tmpdir(), "native-symbol-elf-probe-")),
    );
    let f;
    function run(tool, args) {
      const r = spawnSync(tool, args, {
        encoding: "utf8",
        timeout: 30000,
        maxBuffer: 8 * 1024 * 1024,
      });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    }
    try {
      const ndk =
        process.env.FOUNDATION_ANDROID_NDK ??
        path.join(homedir(), "Library/Android/sdk/ndk/27.1.12297006");
      const tools = path.join(
        ndk,
        "toolchains/llvm/prebuilt/darwin-x86_64/bin",
      );
      const clang = path.join(tools, "aarch64-linux-android24-clang"),
        readelf = fs.realpathSync(path.join(tools, "llvm-readelf")),
        nm = path.join(tools, "llvm-nm"),
        symbolizer = path.join(tools, "llvm-symbolizer");
      const source = path.join(work, "probe.c"),
        binary = path.join(work, "libnativeprobe.so");
      fs.writeFileSync(
        source,
        "__attribute__((noinline,used)) int foundation_native_probe(int value) {\n  volatile int answer = value + 37;\n  return answer;\n}\n",
      );
      run(clang, [
        "-g",
        "-O0",
        "-shared",
        "-fPIC",
        "-Wl,--build-id=sha1",
        source,
        "-o",
        binary,
      ]);
      const mapping = exportNativeSymbols({
        binary,
        platform: "android",
        arch: "arm64",
        dumpSyms: process.env.FOUNDATION_DUMP_SYMS_BIN,
        dumpSymsSha256: process.env.FOUNDATION_DUMP_SYMS_SHA256,
        identityTool: readelf,
        identityToolSha256: hash(fs.readFileSync(readelf)),
        output: path.join(work, "export"),
      });
      assert.equal(
        mapping.nativeBuildId.length,
        40,
        "actual SHA1 GNU build-id retained in full",
      );
      const options = {
        binary,
        platform: "android",
        arch: "arm64",
        dumpSyms: process.env.FOUNDATION_DUMP_SYMS_BIN,
        dumpSymsSha256: process.env.FOUNDATION_DUMP_SYMS_SHA256,
        identityTool: readelf,
        identityToolSha256: hash(fs.readFileSync(readelf)),
        output: path.join(work, "export"),
      };
      const oldMapping = fs.readFileSync(
        path.join(options.output, "mapping.json"),
      );
      assert.throws(
        () => exportNativeSymbols(options),
        /new-absolute-output-required/,
      );
      assert.deepEqual(
        fs.readFileSync(path.join(options.output, "mapping.json")),
        oldMapping,
      );
      const invalid = {
        ...options,
        output: path.join(work, "wrong-pin"),
        dumpSymsSha256: "0".repeat(64),
      };
      assert.throws(
        () => exportNativeSymbols(invalid),
        /tool-digest-or-mode-mismatch/,
      );
      assert.equal(fs.existsSync(invalid.output), false);
      const cliArgs = [
        path.resolve(import.meta.dirname, "export-native-symbols.mjs"),
        "--binary",
        binary,
        "--platform",
        "android",
        "--arch",
        "arm64",
        "--dump-syms",
        options.dumpSyms,
        "--dump-syms-sha256",
        options.dumpSymsSha256,
        "--identity-tool",
        readelf,
        "--identity-tool-sha256",
        options.identityToolSha256,
        "--output",
        path.join(work, "cli-export"),
      ];
      const cli = JSON.parse(run(process.execPath, cliArgs));
      assert.equal(cli.nativeBuildId, mapping.nativeBuildId);
      assert.equal(cli.binarySha256, mapping.binarySha256);
      assert.equal(cli.symbolSha256, mapping.symbolSha256);

      const native = /^([a-f\d]+)\s+\S\s+foundation_native_probe$/im.exec(
        run(nm, ["--numeric-sort", "--defined-only", binary]),
      );
      assert.ok(native);
      const pc = BigInt("0x" + native[1]).toString(16),
        independent = run(symbolizer, [
          "--obj=" + binary,
          "--inlining=false",
          "0x" + pc,
        ]);
      assert.match(independent, /foundation_native_probe/);
      const location = /probe\.c:(\d+):/.exec(independent);
      assert.ok(location);
      const content = fs.readFileSync(path.join(work, "export/symbols.sym")),
        m = meta({
          assetId: mapping.assetId,
          nativeBuildId: mapping.nativeBuildId,
          binarySha256: mapping.binarySha256,
        });
      f = await fixture();
      assert.equal(
        (await f.request("/v1/artifacts", upload(m, content))).status,
        201,
      );
      await f.restart();
      const result = await f.request(
        "/v1/native-symbolicate",
        query([
          frame({
            assetId: m.assetId,
            nativeBuildId: m.nativeBuildId,
            relativeAddress: pc,
          }),
        ]),
      );
      assert.equal(result.status, 200);
      const actual = result.body.frames[0];
      assert.equal(actual.status, "mapped");
      assert.match(actual.original.function, /foundation_native_probe/);
      assert.equal(path.basename(actual.original.file), "probe.c");
      assert.equal(actual.original.line, Number(location[1]));
      const report = {
        status:
          "PASS_ACTUAL_ANDROID_ELF_MATURE_DUMP_SYMS_HTTP_AND_INDEPENDENT_LLVM_SYMBOLIZER",
        mapping,
        relativePC: pc,
        actual: actual.original,
        independentLLVM: independent.trim(),
        sourceSHA256: hash(fs.readFileSync(source)),
        symbolBytes: content.length,
        notOSCrashCapture: true,
        notAndroidAppBuild: true,
      };
      if (process.env.FOUNDATION_NATIVE_SYMBOL_ELF_REPORT)
        fs.writeFileSync(
          process.env.FOUNDATION_NATIVE_SYMBOL_ELF_REPORT,
          JSON.stringify(report, null, 2) + "\n",
          { flag: "wx", mode: 0o600 },
        );
    } finally {
      await f?.close();
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
