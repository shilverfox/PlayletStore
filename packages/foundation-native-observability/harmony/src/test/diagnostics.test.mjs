/** These execute the actual ArkTS policy/adapter source through TS transpilation
 * with explicit test ports. They are NOT evidence of an OS event or HAR build. */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
const require = createRequire(import.meta.url);
const ts = require("typescript");
const here = path.dirname(fileURLToPath(import.meta.url));
const sourceDir = path.resolve(here, "../main/ets");
const read = (name) =>
  fs.readFileSync(path.join(sourceDir, name + ".ets"), "utf8");
const dataModule = (code) =>
  "data:text/javascript;base64," + Buffer.from(code).toString("base64");
function compile(code, replacements = {}) {
  for (const [from, to] of Object.entries(replacements))
    code = code
      .replaceAll("'" + from + "'", JSON.stringify(to))
      .replaceAll(JSON.stringify(from), JSON.stringify(to));
  const result = ts.transpileModule(code, {
    fileName: "Source.ts",
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  });
  assert.equal(result.diagnostics.length, 0);
  return dataModule(result.outputText);
}
const modelUrl = compile(read("DiagnosticsModel"));
const { DiagnosticsQueue, relativeFrames } = await import(modelUrl);
const hash = (value) => createHash("sha256").update(value).digest("hex");
const context = (build = "native-a") => ({
  appId: "org.example.app",
  hostVersion: "1.0.0",
  runtimeId: "runtime-" + build,
  releaseId: "release-" + build,
  buildId: build,
});
const frame = (overrides = {}) => ({
  file: "/data/storage/el1/bundle/libs/arm64/libknown.so",
  buildId: "aabbccddeeff00112233445566778899",
  pc: "ffffffffffffffff",
  symbol: "secret_function",
  ...overrides,
});
const event = (time = 200, overrides = {}) => ({
  time,
  pid: 11,
  bundle_name: "org.example.app",
  crash_type: "NativeCrash",
  uuid: "0123456789abcdef",
  exception: { frames: [frame()], message: "secret https://private" },
  hilog: ["session-secret"],
  external_log: ["/data/private.log"],
  ...overrides,
});
class MemoryStore {
  raw = null;
  commits = 0;
  fail = false;
  read() {
    return this.raw;
  }
  commit(raw) {
    if (this.fail) throw new Error("private-path");
    this.raw = raw;
    this.commits++;
  }
}
const makeQueue = (storage = new MemoryStore(), arch = "arm64") => {
  const queue = new DiagnosticsQueue(storage, hash, "org.example.app", arch);
  return { queue, storage };
};
const reports = (queue) => JSON.parse(queue.read(32)).reports;

test("actual pure model passes strict TS typecheck", () => {
  const virtual = path.join(sourceDir, "DiagnosticsModel.typecheck.ts");
  const options = {
    noEmit: true,
    strict: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    skipLibCheck: true,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (file, version, onError, create) =>
    file === virtual
      ? ts.createSourceFile(file, read("DiagnosticsModel"), version, true)
      : getSourceFile(file, version, onError, create);
  const program = ts.createProgram([virtual], options, host);
  assert.deepEqual(
    ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")),
    [],
  );
});

test("official object[] frames retain exact uint64-relative PC and full BuildId only", () => {
  assert.deepEqual(relativeFrames([frame()], "arm64"), [
    {
      assetId: "libknown.so",
      arch: "arm64",
      nativeBuildId: "aabbccddeeff00112233445566778899",
      relativeAddress: "ffffffffffffffff",
    },
  ]);
  assert.equal(
    relativeFrames("#00 pc 123 /private/lib.so (BuildId: aabbccdd)", "arm64")
      .length,
    0,
  );
  assert.equal(
    relativeFrames(
      [
        frame({ pc: 123 }),
        frame({ buildId: "" }),
        frame({ pc: "10000000000000000" }),
      ],
      "arm64",
    ).length,
    0,
  );
  assert.equal(
    relativeFrames(
      Array.from({ length: 200 }, () => frame()),
      "arm64",
    ).length,
    32,
  );
  assert.equal(
    relativeFrames([frame({ pc: "0xABCDEF" })], "arm64")[0].relativeAddress,
    "abcdef",
  );
});

test("previous process context/architecture survive new binary import; unknown PID is not-associated", () => {
  const first = makeQueue();
  first.queue.begin(context("old-build"), 11, 100);
  const second = makeQueue(first.storage, "x86_64");
  second.queue.begin(context("new-build"), 22, 300);
  assert.equal(second.queue.receive("APP_CRASH", event()), true);
  assert.equal(reports(second.queue)[0].context.buildId, "old-build");
  assert.equal(reports(second.queue)[0].diagnostic.frames[0].arch, "arm64");
  assert.equal(
    second.queue.receive("APP_CRASH", event(250, { pid: 99 })),
    false,
  );
  assert.equal(second.queue.unassociated, 1);
  assert.equal(
    second.queue.receive("APP_CRASH", event(250, { pid: 22 })),
    false,
  );
  assert.equal(second.queue.unassociated, 2);
});

test("only OS NativeCrash/APP_FREEZE metadata is projected; no raw logs/messages/paths", () => {
  const { queue, storage } = makeQueue();
  queue.begin(context(), 11, 100);
  assert.equal(queue.receive("APP_CRASH", event()), true);
  assert.equal(
    queue.receive("APP_CRASH", event(201, { crash_type: "JsError" })),
    false,
  );
  assert.equal(queue.receive("OTHER", event()), false);
  assert.equal(
    queue.receive("APP_CRASH", event(202, { bundle_name: "another.app" })),
    false,
  );
  assert.equal(
    queue.receive(
      "APP_FREEZE",
      event(203, {
        exception: { message: "private" },
        threads: [
          {
            thread_name: "secret-main",
            frames: [frame({ pc: "000000001234abcd" })],
          },
        ],
      }),
    ),
    true,
  );
  assert.equal(reports(queue)[1].diagnostic.kind, "app-hang");
  assert.equal(
    reports(queue)[1].diagnostic.frames[0].relativeAddress,
    "000000001234abcd",
  );
  for (const forbidden of [
    "secret",
    "https:",
    "/data/",
    "symbol",
    "message",
    "thread_name",
    "hilog",
    "external_log",
  ])
    assert.equal(storage.raw.includes(forbidden), false, forbidden);
  const d = reports(queue)[0].diagnostic;
  assert.equal(d.capturedAt, 200);
  assert.equal(d.source, "harmony-hiappevent");
});

test("unknown or absent stack is honest os-no-stack, with original OS timestamp", () => {
  const { queue } = makeQueue();
  queue.begin(context(), 11, 100);
  queue.receive(
    "APP_CRASH",
    event(500, { exception: { frames: "unknown-schema" } }),
  );
  const d = reports(queue)[0].diagnostic;
  assert.deepEqual(d.frames, []);
  assert.equal(d.framesUnavailable, "os-no-stack");
  assert.equal(d.capturedAt, 500);
});

test("dedup survives ACK/restart; ACK count and bounded offline FIFO queue", () => {
  const { queue, storage } = makeQueue();
  queue.begin(context(), 11, 100);
  queue.receive("APP_CRASH", event());
  const id = reports(queue)[0].diagnostic.reportId;
  assert.equal(queue.acknowledge(id), true);
  assert.equal(queue.acknowledge(id), false);
  const next = makeQueue(storage).queue;
  assert.equal(next.receive("APP_CRASH", event()), false);
  for (let i = 0; i < 70; i++) next.receive("APP_CRASH", event(300 + i));
  assert.equal(reports(next).length, 32);
  assert.equal(reports(next)[0].diagnostic.capturedAt, 338);
  assert.ok(Buffer.byteLength(storage.raw) <= 524288);
  for (const r of reports(next))
    assert.ok(Buffer.byteLength(JSON.stringify(r)) <= 15360);
  for (const n of [0, 33, 1.5, NaN])
    assert.throws(() => next.read(n), /E_INVALID_REQUEST/);
});

test("clear resets own queue/counters, persists monotonic cutoff and keeps only current context", () => {
  const { queue, storage } = makeQueue();
  queue.begin(context(), 11, 100);
  queue.receive("APP_CRASH", event());
  queue.receive("APP_CRASH", event(250, { pid: 99 }));
  assert.equal(queue.clear(250), 1);
  assert.equal(queue.unassociated, 0);
  assert.deepEqual(reports(queue), []);
  assert.equal(makeQueue(storage).queue.receive("APP_CRASH", event()), false);
  assert.equal(queue.clear(100), 0);
  assert.equal(queue.receive("APP_CRASH", event(249)), false);
  assert.equal(queue.receive("APP_CRASH", event(251)), true);
});

test("persisted unknown fields / malformed frame / wrong context association fail closed", () => {
  const { queue, storage } = makeQueue();
  queue.begin(context(), 11, 100);
  queue.receive("APP_CRASH", event());
  for (const mutate of [
    (s) => {
      s.secret = "/private/path";
    },
    (s) => {
      s.reports[0].diagnostic.message = "secret";
    },
    (s) => {
      s.reports[0].context.secret = "secret";
    },
    (s) => {
      s.reports[0].diagnostic.frames[0].path = "/secret";
    },
    (s) => {
      s.reports[0].diagnostic.buildId = "new-build";
    },
    (s) => {
      s.history[0].arch = "guess";
    },
  ]) {
    const corrupted = JSON.parse(storage.raw);
    mutate(corrupted);
    const bad = new MemoryStore();
    bad.raw = JSON.stringify(corrupted);
    assert.throws(() => makeQueue(bad), /E_DIAGNOSTICS_STORAGE/);
  }
});

test("ambiguous persistence failure prevents subsequent stale memory overwriting durable data", () => {
  const { queue, storage } = makeQueue();
  queue.begin(context(), 11, 100);
  const baseline = storage.raw;
  storage.fail = true;
  assert.throws(
    () => queue.receive("APP_CRASH", event()),
    /E_DIAGNOSTICS_STORAGE/,
  );
  storage.fail = false;
  assert.throws(
    () => queue.receive("APP_CRASH", event(201)),
    /E_DIAGNOSTICS_STORAGE/,
  );
  assert.throws(() => queue.read(1), /E_DIAGNOSTICS_STORAGE/);
  assert.equal(storage.raw, baseline);
});

async function adapterFixture(failAdd = false, initial = null) {
  const store = new MemoryStore();
  store.raw = initial;
  const unrelated = { name: "businessWatcher" };
  const watchers = new Set([unrelated]);
  const removed = [];
  const port = {
    domain: { OS: "OS" },
    event: { APP_CRASH: "APP_CRASH", APP_FREEZE: "APP_FREEZE" },
    failRemove: false,
    addWatcher(watcher) {
      if (failAdd) throw new Error("private");
      watchers.add(watcher);
      return {};
    },
    removeWatcher(watcher) {
      if (port.failRemove) throw new Error("private");
      removed.push(watcher);
      watchers.delete(watcher);
    },
  };
  const key = "__diagnostics_test_" + randomUUID().replaceAll("-", "");
  globalThis[key] = {
    port,
    store,
    crypto: {
      createMd() {
        const h = createHash("sha256");
        return {
          updateSync(v) {
            h.update(v.data);
          },
          digestSync() {
            return { data: h.digest() };
          },
        };
      },
    },
    util: {
      TextEncoder: class {
        encodeInto(v) {
          return new TextEncoder().encode(v);
        }
      },
      generateRandomUUID: () => randomUUID(),
    },
    process: { pid: 11, uid: process.getuid() },
  };
  const pointer = (property, exportName = "default") =>
    dataModule(
      `export ${exportName === "default" ? "default" : "const " + exportName + " ="} globalThis[${JSON.stringify(key)}].${property};`,
    );
  const fileStore = dataModule(
    `export class DiagnosticsFileStore { constructor() { return globalThis[${JSON.stringify(key)}].store; } }`,
  );
  const replacements = {
    "./DiagnosticsModel": modelUrl,
    "./DiagnosticsFileStore": fileStore,
    "@rnoh/react-native-openharmony": dataModule(
      "export class UITurboModule {}",
    ),
    "@ohos.hiviewdfx.hiAppEvent": pointer("port"),
    "@ohos.security.cryptoFramework": pointer("crypto"),
    "@ohos.util": pointer("util"),
    "@ohos.process": pointer("process"),
  };
  const hostUrl = compile(read("FoundationDiagnosticsHost"), replacements);
  replacements["./FoundationDiagnosticsHost"] = hostUrl;
  const {
    FoundationDiagnosticsHost: host,
    FoundationNativeDiagnostics: Module,
  } = await import(compile(read("FoundationNativeDiagnostics"), replacements));
  const config = {
    enabled: true,
    filesDir: "/trusted/host/files",
    bundleName: "org.example.app",
    arch: "arm64",
    context: context(),
  };
  const own = () => [...watchers].find((v) => v !== unrelated);
  const deliver = (watcher, params) =>
    watcher.onReceive("OS", [
      {
        name: "APP_CRASH",
        appEventInfos: [{ domain: "OS", name: "APP_CRASH", params }],
      },
    ]);
  return {
    host,
    Module,
    config,
    store,
    port,
    watchers,
    removed,
    unrelated,
    own,
    deliver,
  };
}

test("real adapter uses watcher callback, defaults disabled and exposes exactly four RN Promise JSON methods", async () => {
  const f = await adapterFixture();
  assert.equal(JSON.parse(f.host.getStatus()).enabled, false);
  assert.equal(f.watchers.size, 1);
  f.host.configure(f.config);
  const watcher = f.own();
  assert.match(watcher.name, /^foundationDiag_[a-f0-9]{16}$/);
  assert.deepEqual(watcher.appEventFilters, [
    { domain: "OS", names: ["APP_CRASH", "APP_FREEZE"] },
  ]);
  f.deliver(watcher, event(Date.now()));
  const module = new f.Module({});
  assert.deepEqual(Object.getOwnPropertyNames(f.Module.prototype).sort(), [
    "acknowledge",
    "clear",
    "constructor",
    "getStatus",
    "readPending",
  ]);
  assert.equal(JSON.parse(await module.getStatus()).sources[0].available, true);
  const pending = JSON.parse(await module.readPending(32));
  assert.equal(pending.reports.length, 1);
  assert.deepEqual(
    JSON.parse(
      await module.acknowledge(pending.reports[0].diagnostic.reportId),
    ),
    { protocolVersion: 1, acknowledged: true },
  );
  assert.deepEqual(
    JSON.parse(
      await module.acknowledge(pending.reports[0].diagnostic.reportId),
    ),
    { protocolVersion: 1, acknowledged: false },
  );
  assert.deepEqual(JSON.parse(await module.clear()), {
    protocolVersion: 1,
    cleared: 0,
  });
  f.host.dispose();
  assert.deepEqual([...f.watchers], [f.unrelated]);
});

test("clear/dispose epochs ignore late callbacks and remove only the SDK watcher", async () => {
  const f = await adapterFixture();
  f.host.configure(f.config);
  const old = f.own();
  f.deliver(old, event(Date.now()));
  assert.equal(JSON.parse(f.host.clear()).cleared, 1);
  f.deliver(old, event(Date.now() + 100));
  assert.equal(JSON.parse(f.host.readPending(32)).reports.length, 0);
  assert.equal(f.removed[0], old);
  assert.equal(f.watchers.has(f.unrelated), true);
  const current = f.own();
  f.host.dispose();
  f.deliver(current, event(Date.now() + 100));
  assert.equal(JSON.parse(f.host.readPending(32)).reports.length, 0);
});

test("registration/removal failures never replace business watcher and are explicit", async () => {
  const failed = await adapterFixture(true);
  failed.host.configure(failed.config);
  assert.equal(
    JSON.parse(failed.host.getStatus()).sources[0].reason,
    "watcher-unavailable",
  );
  assert.deepEqual([...failed.watchers], [failed.unrelated]);
  failed.host.dispose();
  const f = await adapterFixture();
  f.host.configure(f.config);
  const old = f.own();
  f.deliver(old, event(Date.now()));
  f.port.failRemove = true;
  assert.throws(() => f.host.clear(), /E_DIAGNOSTICS_WATCHER/);
  assert.equal(JSON.parse(f.host.readPending(32)).reports.length, 0);
  assert.equal(
    JSON.parse(f.host.getStatus()).sources[0].reason,
    "watcher-removal-failed",
  );
  f.deliver(old, event(Date.now() + 100));
  assert.equal(JSON.parse(f.host.readPending(32)).reports.length, 0);
  f.port.failRemove = false;
  f.host.dispose();
  assert.deepEqual([...f.watchers], [f.unrelated]);
});

test("SDK API/source boundary: no OS write/clearData or RN configure; four C++ async methods", () => {
  const host = read("FoundationDiagnosticsHost");
  const store = read("DiagnosticsFileStore");
  assert.doesNotMatch(
    host,
    /hiAppEvent\.(write|clearData|setEventConfig|setEventParam)\s*\(/,
  );
  const sdk =
    "/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/ets/api/";
  const sdkFS = fs.readFileSync(sdk + "@ohos.file.fs.d.ts", "utf8");
  for (const name of ["READ_ONLY", "WRITE_ONLY", "CREATE", "NOFOLLOW", "DIR"])
    assert.ok(sdkFS.includes("const " + name + " ="), name);
  assert.doesNotMatch(store, /OpenMode\.EXCL/);
  for (const name of ["uid", "mode"])
    assert.ok(sdkFS.includes("readonly " + name + ": number"));
  const sdkEvent = fs.readFileSync(
    sdk + "@ohos.hiviewdfx.hiAppEvent.d.ts",
    "utf8",
  );
  for (const api of ["addWatcher", "removeWatcher", "APP_CRASH", "APP_FREEZE"])
    assert.ok(sdkEvent.includes(api));
  const cpp = fs.readFileSync(
    path.resolve(sourceDir, "../cpp/FoundationNativeDiagnosticsPackage.h"),
    "utf8",
  );
  assert.equal((cpp.match(/ARK_ASYNC_METHOD_METADATA/g) ?? []).length, 4);
  assert.doesNotMatch(cpp, /METADATA\(configure/);
});

async function fileStoreFixture() {
  const filesDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-diag-policy-"),
  );
  const key = "__diagnostics_fs_" + randomUUID().replaceAll("-", "");
  const port = {
    privateAppGroup: false,
    wrongOwner: false,
    OpenMode: {
      READ_ONLY: fs.constants.O_RDONLY,
      WRITE_ONLY: fs.constants.O_WRONLY,
      CREATE: fs.constants.O_CREAT,
      NOFOLLOW: fs.constants.O_NOFOLLOW,
      DIR: fs.constants.O_DIRECTORY,
    },
    lstatSync(p) {
      try {
        const value = fs.lstatSync(p);
        if (port.privateAppGroup) value.gid = process.getuid();
        if (port.wrongOwner) value.uid = process.getuid() + 1;
        return value;
      } catch (e) {
        if (e.code === "ENOENT") throw { code: 13900002 };
        throw e;
      }
    },
    mkdirSync: (p) => fs.mkdirSync(p),
    listFileSync: (p) => fs.readdirSync(p),
    openSync: (p, mode) => ({ fd: fs.openSync(p, mode) }),
    closeSync: (f) => fs.closeSync(f.fd),
    statSync: (fd) => {
      const value = fs.fstatSync(fd);
      if (port.privateAppGroup) value.gid = process.getuid();
      if (port.wrongOwner) value.uid = process.getuid() + 1;
      return value;
    },
    readSync: (fd, buf) =>
      fs.readSync(fd, Buffer.from(buf), 0, Math.min(7, buf.byteLength), null),
    writeSync: (fd, buf) =>
      fs.writeSync(fd, Buffer.from(buf), 0, Math.min(9, buf.byteLength), null),
    fsyncSync: (fd) => fs.fsyncSync(fd),
    renameSync: (a, b) => fs.renameSync(a, b),
    unlinkSync: (p) => fs.unlinkSync(p),
  };
  globalThis[key] = {
    port,
    process: { uid: process.getuid() },
    util: {
      TextEncoder: class {
        encodeInto(value) {
          return new TextEncoder().encode(value);
        }
      },
      TextDecoder: class {
        constructor(enc, opts) {
          this.decoder = new TextDecoder(enc, opts);
        }
        decodeToString(value) {
          return this.decoder.decode(value);
        }
      },
      generateRandomUUID: () => randomUUID(),
    },
  };
  const pointer = (property) =>
    dataModule(
      `export default globalThis[${JSON.stringify(key)}].${property};`,
    );
  const url = compile(read("DiagnosticsFileStore"), {
    "@ohos.file.fs": pointer("port"),
    "@ohos.util": pointer("util"),
    "@ohos.process": pointer("process"),
    "./DiagnosticsModel": modelUrl,
  });
  const { DiagnosticsFileStore } = await import(url);
  return {
    filesDir,
    port,
    DiagnosticsFileStore,
    close() {
      fs.rmSync(filesDir, { recursive: true });
      delete globalThis[key];
    },
  };
}

test("actual store source atomically persists through partial IO; ACK deletes report; only own interrupted writes cleaned", async () => {
  const f = await fileStoreFixture();
  try {
    const root = path.join(f.filesDir, "foundation-native-diagnostics");
    const store = new f.DiagnosticsFileStore(f.filesDir);
    const partial = path.join(root, "queue-" + randomUUID() + ".part");
    fs.writeFileSync(partial, "interrupted");
    fs.writeFileSync(path.join(root, "other-owner-file"), "leave");
    const queue = new DiagnosticsQueue(store, hash, "org.example.app", "arm64");
    queue.begin(context(), 11, 100);
    queue.receive("APP_CRASH", event());
    assert.equal(fs.existsSync(partial), false);
    assert.equal(
      fs.readFileSync(path.join(root, "other-owner-file"), "utf8"),
      "leave",
    );
    const second = new DiagnosticsQueue(
      new f.DiagnosticsFileStore(f.filesDir),
      hash,
      "org.example.app",
      "arm64",
    );
    assert.equal(reports(second).length, 1);
    const id = reports(second)[0].diagnostic.reportId;
    assert.equal(second.acknowledge(id), true);
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(root, "queue.json"), "utf8")).reports
        .length,
      0,
    );
    assert.equal(
      fs.readdirSync(root).some((name) => name.endsWith(".part")),
      false,
    );
    assert.throws(
      () => store.commit("a".repeat(524289)),
      /E_DIAGNOSTICS_CAPACITY/,
    );
    assert.ok(fs.statSync(path.join(root, "queue.json")).size <= 524288);
  } finally {
    f.close();
  }
});

test("actual store rejects links, group-write files, escaped host root, invalid UTF8 and non-files", async () => {
  const f = await fileStoreFixture();
  try {
    assert.throws(
      () => new f.DiagnosticsFileStore(f.filesDir + "/../else"),
      /E_DIAGNOSTICS_STORAGE/,
    );
    const store = new f.DiagnosticsFileStore(f.filesDir);
    const target = path.join(
      f.filesDir,
      "foundation-native-diagnostics/queue.json",
    );
    const business = path.join(f.filesDir, "business.json");
    fs.writeFileSync(business, "do-not-touch");
    fs.symlinkSync(business, target);
    assert.throws(() => store.read(), /E_DIAGNOSTICS_STORAGE/);
    assert.throws(() => store.commit("{}"), /E_DIAGNOSTICS_STORAGE/);
    assert.equal(fs.readFileSync(business, "utf8"), "do-not-touch");
    fs.unlinkSync(target);
    fs.writeFileSync(target, "{}");
    fs.chmodSync(target, 0o660);
    assert.throws(() => store.read(), /E_DIAGNOSTICS_STORAGE/);
    fs.chmodSync(target, 0o600);
    fs.writeFileSync(target, Buffer.from([0xff, 0xff]));
    assert.throws(() => store.read());
    fs.unlinkSync(target);
    fs.mkdirSync(target);
    assert.throws(() => store.read(), /E_DIAGNOSTICS_STORAGE/);
  } finally {
    f.close();
  }
});

test("actual store post-rename fsync fault stops queue from overwriting uncertain committed state", async () => {
  const f = await fileStoreFixture();
  try {
    const queue = new DiagnosticsQueue(
      new f.DiagnosticsFileStore(f.filesDir),
      hash,
      "org.example.app",
      "arm64",
    );
    queue.begin(context(), 11, 100);
    const normal = f.port.fsyncSync;
    f.port.fsyncSync = (fd) => {
      if (fs.fstatSync(fd).isDirectory())
        throw new Error("test-directory-fsync");
      normal(fd);
    };
    assert.throws(
      () => queue.receive("APP_CRASH", event()),
      /E_DIAGNOSTICS_STORAGE/,
    );
    const target = path.join(
      f.filesDir,
      "foundation-native-diagnostics/queue.json",
    );
    const committed = fs.readFileSync(target, "utf8");
    assert.equal(JSON.parse(committed).reports.length, 1);
    f.port.fsyncSync = normal;
    assert.throws(() => queue.clear(300), /E_DIAGNOSTICS_STORAGE/);
    assert.equal(fs.readFileSync(target, "utf8"), committed);
  } finally {
    f.close();
  }
});

test("actual projected output passes shared NativeDiagnostic schema", async () => {
  const shared = fs.readFileSync(
    path.resolve(
      here,
      "../../../../foundation-observability/src/diagnostics.ts",
    ),
    "utf8",
  );
  const { validateDiagnostic } = await import(compile(shared));
  const { queue } = makeQueue();
  queue.begin(context(), 11, 100);
  queue.receive("APP_CRASH", event());
  queue.receive("APP_FREEZE", event(250, { exception: {} }));
  for (const report of reports(queue))
    assert.deepEqual(validateDiagnostic(report.diagnostic), report.diagnostic);
});

test("explicit disabled native configuration can clear old owned data without installing a watcher", async () => {
  const initial = makeQueue();
  initial.queue.begin(context(), 11, 100);
  initial.queue.receive("APP_CRASH", event());
  const f = await adapterFixture(false, initial.storage.raw);
  f.host.configure({ ...f.config, enabled: false });
  assert.equal(f.watchers.size, 1);
  assert.equal(JSON.parse(f.host.getStatus()).enabled, false);
  assert.equal(JSON.parse(f.host.clear()).cleared, 1);
  assert.equal(JSON.parse(f.store.raw).reports.length, 0);
  assert.equal(f.watchers.size, 1);
  f.host.dispose();
});

test("explicit clear after corrupt queue replaces only SDK state without claiming capture is available", async () => {
  const f = await adapterFixture(false, "{invalid-queue");
  assert.throws(() => f.host.configure(f.config), /E_DIAGNOSTICS_STORAGE/);
  assert.equal(JSON.parse(f.host.getStatus()).sources[0].available, false);
  assert.equal(JSON.parse(f.host.clear()).cleared, 0);
  assert.deepEqual(JSON.parse(f.store.raw).reports, []);
  assert.equal(f.watchers.size, 1);
  assert.equal(JSON.parse(f.host.getStatus()).sources[0].available, false);
  f.host.dispose();
});

test("maximum-length allowed metadata stays below service envelope budget", () => {
  const { queue } = makeQueue();
  const longContext = Object.fromEntries(
    Object.keys(context()).map((key) => [key, "a".repeat(200)]),
  );
  queue.begin(longContext, 11, 100);
  queue.receive(
    "APP_CRASH",
    event(200, {
      exception: {
        frames: Array.from({ length: 128 }, () =>
          frame({
            file: "/private/" + "x".repeat(197) + ".so",
            buildId: "aa".repeat(64),
            pc: "f".repeat(16),
          }),
        ),
      },
    }),
  );
  const report = reports(queue)[0];
  assert.ok(report);
  assert.ok(Buffer.byteLength(JSON.stringify(report)) <= 15360);
  assert.ok(report.diagnostic.frames.length <= 32);
});

test("reused historical PID after a later native startup is never associated with an old build", () => {
  const first = makeQueue();
  first.queue.begin(context("old-build"), 11, 100);
  const second = makeQueue(first.storage).queue;
  second.begin(context("current-build"), 22, 300);
  assert.equal(second.receive("APP_CRASH", event(200)), true);
  assert.equal(second.receive("APP_CRASH", event(400)), false);
  assert.equal(second.unassociated, 1);
  assert.equal(reports(second)[0].context.buildId, "old-build");
});

test("permission contract accepts OS-private app group 0770, refuses shared-group/other-user writes and wrong owner", async () => {
  const f = await fileStoreFixture();
  try {
    f.port.privateAppGroup = true;
    fs.chmodSync(f.filesDir, 0o770);
    const store = new f.DiagnosticsFileStore(f.filesDir);
    const root = path.join(f.filesDir, "foundation-native-diagnostics");
    fs.chmodSync(root, 0o770);
    store.commit("{}");
    const file = path.join(root, "queue.json");
    fs.chmodSync(file, 0o660);
    assert.equal(store.read(), "{}");
    // Explicit fake-stat port models the API23 UID/GID tuple; actual OS proof is
    // the separate HAP run, not this Node contract vector.
    f.port.privateAppGroup = false;
    assert.throws(() => store.read(), /E_DIAGNOSTICS_STORAGE/);
    f.port.privateAppGroup = true;
    fs.chmodSync(file, 0o662);
    assert.throws(() => store.read(), /E_DIAGNOSTICS_STORAGE/);
    fs.chmodSync(file, 0o660);
    f.port.wrongOwner = true;
    assert.throws(() => store.read(), /E_DIAGNOSTICS_STORAGE/);
  } finally {
    f.close();
  }
});


test("owned watcher identity is private, stable across restart/clear and migrates old queue metadata", () => {
  const { queue, storage } = makeQueue();
  assert.equal(queue.ensureWatcherName("foundationDiag_0123456789abcdef"), "foundationDiag_0123456789abcdef");
  queue.begin(context(), 11, 100);
  const restarted = makeQueue(storage).queue;
  assert.equal(restarted.ensureWatcherName("foundationDiag_fedcba9876543210"), "foundationDiag_0123456789abcdef");
  restarted.clear(300); assert.equal(makeQueue(storage).queue.watcherName(), "foundationDiag_0123456789abcdef");
  assert.throws(() => restarted.ensureWatcherName("businessWatcher"), /E_DIAGNOSTICS_CONFIG/);
  const old = new MemoryStore(); old.raw = JSON.stringify({schemaVersion: 1, history: [], reports: [], seen: [], clearedThrough: 0});
  assert.equal(makeQueue(old).queue.ensureWatcherName("foundationDiag_1111111111111111"), "foundationDiag_1111111111111111");
});
