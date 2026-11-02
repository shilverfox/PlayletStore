#!/usr/bin/env node
/** Dedicated C32 production-host HAP build and OS receipt controls. Never clears
 * an App/AVD, installs over another identity, manufactures an event or rebuilds RN. */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import { fileURLToPath } from "node:url";
const SOURCE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const ROOT = path.resolve(SOURCE, "../../..");
const DE = "/Applications/DevEco-Studio.app/Contents";
const argv = process.argv.slice(2);
const command = argv.shift();
const options = {};
while (argv.length) {
  const name = argv.shift();
  if (!name?.startsWith("--") || !argv.length)
    throw Error("Named options required");
  options[name.slice(2)] = argv.shift();
}
const required = (name) => {
  if (!options[name]) throw Error("Missing --" + name);
  return options[name];
};
const out = path.resolve(required("out"));
const appId = options["app-id"] ?? "org.foundation.nativec32probe.r1";
if (!/^org\.foundation\.nativec32probe\.r[0-9]+$/.test(appId))
  throw Error("Dedicated owned probe identity only");
const sha = (file) =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
};
const json = (file, value) =>
  write(file, JSON.stringify(value, null, 2) + "\n");
const commands = [];
function run(
  name,
  program,
  args,
  cwd = ROOT,
  env = process.env,
  timeout = 120000,
) {
  if (options["run-name"]) name = options["run-name"] + "-" + name;
  const started = Date.now();
  const result = spawnSync(program, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  });
  const log = path.join(out, name + ".log");
  fs.writeFileSync(
    log,
    (result.stdout ?? "") + "\nSTDERR:\n" + (result.stderr ?? ""),
    { flag: "wx" },
  );
  commands.push({
    name,
    program,
    args,
    cwd,
    code: result.status,
    durationMs: Date.now() - started,
    log,
  });
  json(
    path.join(
      out,
      "commands-" +
        command +
        (options["run-name"] ? "-" + options["run-name"] : "") +
        ".json",
    ),
    commands,
  );
  if (result.status !== 0)
    throw Error(name + " failed: " + String(result.stderr ?? "").slice(-1000));
  return result.stdout;
}
if (command === "build") {
  const work = path.resolve(required("work"));
  if (fs.existsSync(work)) throw Error("New private work required");
  fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(out, { recursive: true });
  const production = path.join(work, "production");
  fs.cpSync(SOURCE, production, {
    recursive: true,
    filter: (file) =>
      !["build", "oh_modules", ".hvigor"].includes(path.basename(file)),
  });
  fs.rmSync(path.join(production, "src/test"), {
    recursive: true,
    force: true,
  });
  const project = path.join(work, "project");
  fs.mkdirSync(project);
  const rnoh = path.join(
    ROOT,
    "apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har",
  );
  json(path.join(project, "oh-package.json5"), {
    name: "c32-native-os-probe",
    version: "1.0.0",
    modelVersion: "5.0.0",
    dependencies: {
      "@foundation/native-observability": "file:" + production,
      "@rnoh/react-native-openharmony": "file:" + rnoh,
    },
    overrides: { "@rnoh/react-native-openharmony": "file:" + rnoh },
  });
  json(path.join(project, "build-profile.json5"), {
    app: {
      products: [
        {
          name: "default",
          compatibleSdkVersion: "5.0.0(12)",
          targetSdkVersion: "6.1.1(24)",
          compileSdkVersion: "6.1.1(24)",
          runtimeOS: "HarmonyOS",
        },
      ],
      buildModeSet: [{ name: "release" }],
      signingConfigs: [],
    },
    modules: [
      {
        name: "entry",
        srcPath: "./entry",
        targets: [{ name: "default", applyToProducts: ["default"] }],
      },
      {
        name: "foundation_native_observability",
        srcPath: "../production",
        targets: [{ name: "default", applyToProducts: ["default"] }],
      },
    ],
  });
  json(path.join(project, "hvigor/hvigor-config.json5"), {
    modelVersion: "5.0.0",
    dependencies: {},
  });
  write(
    path.join(project, "hvigorfile.ts"),
    "export { appTasks } from '@ohos/hvigor-ohos-plugin';\n",
  );
  write(
    path.join(project, "entry/hvigorfile.ts"),
    "export { hapTasks } from '@ohos/hvigor-ohos-plugin';\n",
  );
  json(path.join(project, "entry/oh-package.json5"), {
    name: "entry",
    version: "1.0.0",
    dependencies: {
      "@foundation/native-observability": "file:" + production,
      "libc32fault.so": "file:./src/main/cpp/types/libc32fault",
    },
  });
  json(path.join(project, "entry/build-profile.json5"), {
    apiType: "stageMode",
    buildOption: {
      externalNativeOptions: {
        path: "./src/main/cpp/CMakeLists.txt",
        arguments: "",
        abiFilters: ["arm64-v8a"],
      },
    },
    targets: [{ name: "default", runtimeOS: "HarmonyOS" }],
  });
  json(path.join(project, "entry/src/main/module.json5"), {
    module: {
      name: "entry",
      type: "entry",
      mainElement: "EntryAbility",
      deviceTypes: ["default"],
      requestPermissions: [{ name: "ohos.permission.INTERNET" }],
      deliveryWithInstall: true,
      installationFree: false,
      pages: "$profile:main_pages",
      abilities: [
        {
          name: "EntryAbility",
          srcEntry: "./ets/EntryAbility.ets",
          label: "$string:app_name",
          icon: "$media:app_icon",
          startWindowIcon: "$media:app_icon",
          startWindowBackground: "$color:start_background",
          exported: true,
          skills: [
            {
              entities: ["entity.system.home"],
              actions: ["action.system.home"],
            },
          ],
        },
      ],
    },
  });
  json(
    path.join(project, "entry/src/main/resources/base/profile/main_pages.json"),
    { src: ["pages/Index"] },
  );
  for (const scope of ["AppScope", "entry/src/main"]) {
    json(path.join(project, scope, "resources/base/element/string.json"), {
      string: [{ name: "app_name", value: "C32 Native Diagnostics Probe" }],
    });
    json(path.join(project, scope, "resources/base/element/color.json"), {
      color: [{ name: "start_background", value: "#FFFFFF" }],
    });
    write(
      path.join(project, scope, "resources/base/media/app_icon.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#0057aa"/></svg>',
    );
  }
  for (const [from, to] of [
    ["EntryAbility.ets", "ets/EntryAbility.ets"],
    ["Index.ets", "ets/pages/Index.ets"],
    ["fault.cpp", "cpp/fault.cpp"],
  ])
    write(
      path.join(project, "entry/src/main", to),
      fs.readFileSync(path.join(SOURCE, "src/test/os-probe", from)),
    );
  write(
    path.join(project, "entry/src/main/cpp/CMakeLists.txt"),
    "cmake_minimum_required(VERSION 3.11)\nproject(c32fault)\nadd_library(c32fault SHARED fault.cpp)\ntarget_compile_options(c32fault PRIVATE -g -O0 -fno-omit-frame-pointer)\ntarget_link_options(c32fault PRIVATE -Wl,--build-id=sha1)\ntarget_link_libraries(c32fault PUBLIC libace_napi.z.so)\n",
  );
  json(
    path.join(project, "entry/src/main/cpp/types/libc32fault/oh-package.json5"),
    { name: "libc32fault.so", version: "1.0.0", types: "./index.d.ts" },
  );
  write(
    path.join(project, "entry/src/main/cpp/types/libc32fault/index.d.ts"),
    "export const crash: () => void;\nexport interface ProcessIDs { uid: number; gid: number; }\nexport const identity: () => ProcessIDs;\n",
  );
  const env = {
    ...process.env,
    DEVECO_SDK_HOME: path.join(DE, "sdk"),
    JAVA_HOME: path.join(DE, "jbr/Contents/Home"),
    NODE_HOME: path.join(DE, "tools/node"),
    RNOH_C_API_ARCH: "1",
  };
  env.PATH =
    env.JAVA_HOME +
    "/bin:" +
    env.NODE_HOME +
    "/bin:" +
    path.join(DE, "tools/ohpm/bin") +
    ":" +
    env.PATH;
  run("ohpm", path.join(DE, "tools/ohpm/bin/ohpm"), ["install"], project, env);
  const products = [];
  const probeToken = randomBytes(32).toString("hex");
  const tokenFile = path.join(work, "probe-token");
  fs.writeFileSync(tokenFile, probeToken, { mode: 0o600, flag: "wx" });
  for (const [variant, version] of [
    ["a", 1],
    ["b", 2],
  ]) {
    json(path.join(project, "AppScope/app.json5"), {
      app: {
        bundleName: appId,
        vendor: "foundation-owned-probe",
        versionCode: version,
        versionName: "1.0." + (version - 1),
        icon: "$media:app_icon",
        label: "$string:app_name",
      },
    });
    write(
      path.join(project, "entry/src/main/ets/Metadata.ets"),
      `export const APP_ID = '${appId}';\nexport const HOST_VERSION = '1.0.${version - 1}';\nexport const BUILD_ID = 'c32-native-${variant}';\nexport const PROBE_TOKEN = '${probeToken}';\n`,
    );
    run(
      "hap-" + variant,
      path.join(DE, "tools/node/bin/node"),
      [
        path.join(DE, "tools/hvigor/bin/hvigorw.js"),
        "--mode",
        "module",
        "-p",
        "product=default",
        "-p",
        "module=entry@default",
        "-p",
        "buildMode=release",
        "assembleHap",
        "--no-daemon",
        "--no-parallel",
        "--optimization-strategy",
        "memory",
      ],
      project,
      env,
      180000,
    );
    const built = path.join(
      project,
      "entry/build/default/outputs/default/entry-default-unsigned.hap",
    );
    const dest = path.join(out, "probe-" + variant + ".hap");
    fs.copyFileSync(built, dest, fs.constants.COPYFILE_EXCL);
    products.push({
      variant,
      version,
      file: dest,
      bytes: fs.statSync(dest).size,
      sha256: sha(dest),
    });
  }
  json(path.join(out, "products.json"), {
    appId,
    work,
    tokenFile,
    products,
    sdk: JSON.parse(
      fs.readFileSync(
        path.join(DE, "sdk/default/openharmony/ets/oh-uni-package.json"),
      ),
    ),
    productionFiles: fs
      .readdirSync(path.join(SOURCE, "src/main/ets"))
      .filter((n) => n.endsWith(".ets"))
      .map((n) => ({
        file: n,
        sha256: sha(path.join(SOURCE, "src/main/ets", n)),
      })),
    noReactNativeCppBuild: true,
    actualOSCapture: false,
  });
  console.log(JSON.stringify(products));
} else if (command === "runtime") {
  const manifest = JSON.parse(fs.readFileSync(path.join(out, "products.json")));
  if (manifest.appId !== appId) throw Error("Probe identity mismatch");
  const target = options.target ?? "127.0.0.1:12084";
  const hdc = path.join(DE, "sdk/default/openharmony/toolchains/hdc");
  const device = (label, args) => run(label, hdc, ["-t", target, ...args]);
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let serial = 0;
  const resume = options["resume-after-ack"] === "true";
  if (resume && !/^[a-z0-9-]+$/.test(options["run-name"] ?? ""))
    throw Error("Resume requires unique --run-name");
  const snapshots = resume
    ? fs
        .readdirSync(out)
        .filter((n) => /^native-http-receipts.*\.jsonl$/.test(n))
        .flatMap((n) =>
          fs
            .readFileSync(path.join(out, n), "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line)),
        )
    : [];
  const probeToken = fs.readFileSync(manifest.tokenFile, "utf8");
  const receiptsFile = path.join(
    out,
    "native-http-receipts" +
      (options["run-name"] ? "-" + options["run-name"] : "") +
      ".jsonl",
  );
  fs.writeFileSync(receiptsFile, "", { flag: "wx" });
  const server = http.createServer((request, response) => {
    if (
      request.method !== "POST" ||
      request.url !== "/c32" ||
      request.headers["x-c32-probe"] !== probeToken
    ) {
      response.writeHead(403).end();
      return;
    }
    let raw = "";
    request.on("data", (bytes) => {
      raw += bytes;
      if (raw.length > 1048576) request.destroy();
    });
    request.on("end", () => {
      try {
        const v = JSON.parse(raw);
        v.status = JSON.parse(v.status);
        v.pending = JSON.parse(v.pending);
        if (
          !Number.isSafeInteger(v.pid) ||
          !["c32-native-a", "c32-native-b"].includes(v.hostBuild) ||
          typeof v.seq !== "string"
        )
          throw Error("Unexpected dedicated probe receipt");
        if (v.reply) v.reply = JSON.parse(v.reply);
        if (!snapshots.some((s) => s.seq === v.seq)) {
          snapshots.push(v);
          fs.appendFileSync(receiptsFile, JSON.stringify(v) + "\n");
        }
        response.writeHead(200).end("{}");
      } catch {
        response.writeHead(400).end();
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(38133, "127.0.0.1", resolve);
  });
  server.unref();
  device("owned-probe-reverse", ["rport", "tcp:38133", "tcp:38133"]);
  function parse(text) {
    const groups = new Map();
    for (const line of text.split("\n")) {
      const m = /C32JSON (\S+) (\d+)\/(\d+) (.*)$/.exec(line);
      if (!m) continue;
      const value = groups.get(m[1]) ?? { count: Number(m[3]), chunks: [] };
      value.chunks[Number(m[2])] = m[4];
      groups.set(m[1], value);
    }
    const values = [];
    for (const value of groups.values())
      if (value.chunks.filter((v) => v !== undefined).length === value.count) {
        try {
          const v = JSON.parse(value.chunks.join(""));
          v.status = JSON.parse(v.status);
          v.pending = JSON.parse(v.pending);
          if (v.reply) v.reply = JSON.parse(v.reply);
          values.push(v);
        } catch {}
      }
    return values.sort((a, b) => a.at - b.at);
  }
  function capture(label) {
    const text = device(label, [
      "shell",
      "hilog",
      "-x",
      "-T",
      "C32NativeProbe",
    ]);
    const values = parse(text);
    for (const value of values)
      if (!snapshots.some((s) => s.seq === value.seq)) snapshots.push(value);
    json(path.join(out, "snapshots.json"), snapshots);
    const configFailure = text
      .split("\n")
      .find((l) => l.includes("C32CONFIG "));
    if (configFailure)
      throw Error(
        "Production host unavailable: " + configFailure.split("C32CONFIG ")[1],
      );
    const failure = snapshots.find((v) => v.action === "configuration-failed");
    if (failure)
      throw Error(
        "Actual native host configuration failed: " +
          JSON.stringify(failure.status),
      );
    return snapshots.slice().sort((a, b) => a.at - b.at);
  }
  const start = (label, action) => {
    const text = device(label, [
      "shell",
      "aa",
      "start",
      "-a",
      "EntryAbility",
      "-b",
      appId,
      "--ps",
      "probeAction",
      action,
    ]);
    if (!/start ability successfully/i.test(text))
      throw Error("Probe start was not accepted: " + text);
  };
  async function waitSnapshot(
    label,
    predicate,
    after = 0,
    maxMs = 25000,
    passive = false,
  ) {
    const end = Date.now() + maxMs;
    while (Date.now() < end) {
      const values = capture(label + "-" + ++serial);
      const found = values.filter((v) => v.at >= after).findLast(predicate);
      if (found) return found;
      await pause(500);
      // A fault-armed marker must never be observed by enqueueing another Want:
      // that would turn a UI hang into an unrelated lifecycle timeout.
      const arrived = snapshots
        .filter((v) => v.at >= after)
        .findLast(predicate);
      if (arrived) return arrived;
      if (!passive) {
        start(label + "-poll-" + ++serial, "snapshot");
        await pause(300);
      }
    }
    throw Error(label + " expected real snapshot unavailable");
  }
  async function waitExit(label, pid) {
    const end = Date.now() + 30000;
    while (Date.now() < end) {
      const text = device(label + "-" + ++serial, ["shell", "pidof", appId]);
      if (!text.trim().split(/\s+/).includes(String(pid))) return true;
      await pause(1000);
    }
    return false;
  }
  const before = resume
    ? fs.readFileSync(path.join(out, "bundles-before.log"), "utf8")
    : device("bundles-before", ["shell", "bm", "dump", "-a"]);
  if (!resume && before.split("\n").some((v) => v.trim() === appId))
    throw Error(
      "Fresh independent appId required; no uninstall/reset is allowed",
    );
  const userAppsBefore = before
    .split("\n")
    .map((v) => v.trim())
    .filter((v) => /^(org\.foundation\.|com\.boilerplate)/.test(v));
  const api = device("actual-api", [
    "shell",
    "param",
    "get",
    "const.ohos.apiversion",
  ]).trim();
  const systemVersion = device("actual-system", [
    "shell",
    "param",
    "get",
    "const.ohos.fullname",
  ]).trim();
  if (api !== "23") throw Error("Expected existing owned API23 instance");
  for (const product of manifest.products)
    if (sha(product.file) !== product.sha256)
      throw Error("Immutable HAP changed");
  let baseline, scheduledCrash, crash, crashReport, ack, repeatedAck;
  if (!resume) {
    console.log("Installing dedicated A", appId);
    const installA = device("install-a", [
      "install",
      manifest.products[0].file,
    ]);
    if (!/success/i.test(installA)) throw Error("A install failed");
    start("start-a-baseline", "snapshot");
    baseline = await waitSnapshot(
      "a-baseline",
      (v) =>
        v.hostBuild === "c32-native-a" &&
        v.status.sources[0].available &&
        v.pending.reports.length === 0,
    );
    console.log(
      "Production native watcher available, baseline PID",
      baseline.pid,
    );
    const crashRequested = Date.now();
    start("a-real-crash", "crash");
    scheduledCrash = await waitSnapshot(
      "a-crash-scheduled",
      (v) => v.action === "crash-scheduled",
      crashRequested - 3000,
      25000,
      true,
    );
    if (!(await waitExit("a-crash-exit", scheduledCrash.pid)))
      throw Error("Actual dedicated crash did not exit");
    console.log("Actual A SIGSEGV exited; allowing system collection");
    await pause(8000);
    const installB = device("normal-upgrade-b", [
      "install",
      manifest.products[1].file,
    ]);
    if (!/success/i.test(installB)) throw Error("B normal upgrade failed");
    const bRequested = Date.now();
    start("start-b-after-upgrade", "snapshot");
    crash = await waitSnapshot(
      "b-import-original-crash",
      (v) =>
        v.hostBuild === "c32-native-b" &&
        v.pending.reports.some((r) => r.diagnostic.kind === "native-crash"),
      bRequested - 3000,
      45000,
    );
    crashReport = crash.pending.reports.find(
      (r) => r.diagnostic.kind === "native-crash",
    );
    if (
      crashReport.context.buildId !== "c32-native-a" ||
      crashReport.context.runtimeId !== "runtime-c32-native-a" ||
      crashReport.context.hostVersion !== "1.0.0"
    )
      throw Error(
        "Old native crash was mis-associated with the importing binary",
      );
    if (
      !crash.business.some(
        (e) =>
          e.name === "APP_CRASH" &&
          e.pid === scheduledCrash.pid &&
          e.time === crashReport.diagnostic.capturedAt,
      )
    )
      throw Error(
        "Independent real OS watcher did not corroborate original crash",
      );
    if (
      !scheduledCrash.registration?.exists ||
      scheduledCrash.registration.watcherName !==
        crash.registration?.watcherName
    )
      throw Error("Original durable SDK watcher identity was not reused by B");
    console.log(
      "Real OS crash imported with original A context",
      crashReport.diagnostic.reportId,
    );
    start("ack-original-crash", "ack-first");
    ack = await waitSnapshot(
      "ack-result",
      (v) =>
        v.action === "ack-first" &&
        v.reply?.acknowledged === true &&
        v.pending.reports.length === 0,
      crash.at,
    );
    start("ack-repeat", "ack-again");
    repeatedAck = await waitSnapshot(
      "ack-repeat-result",
      (v) => v.action === "ack-again" && v.reply?.acknowledged === false,
      ack.at,
    );
  } else {
    scheduledCrash = snapshots.find(
      (v) => v.hostBuild === "c32-native-a" && v.action === "crash-scheduled",
    );
    crash = snapshots.find(
      (v) =>
        v.hostBuild === "c32-native-b" &&
        v.pending.reports.some(
          (r) =>
            r.diagnostic.kind === "native-crash" &&
            r.context.buildId === "c32-native-a",
        ),
    );
    crashReport = crash?.pending.reports.find(
      (r) =>
        r.diagnostic.kind === "native-crash" &&
        r.context.buildId === "c32-native-a",
    );
    ack = snapshots.find(
      (v) => v.action === "ack-first" && v.reply?.acknowledged === true,
    );
    repeatedAck = snapshots.find(
      (v) => v.action === "ack-again" && v.reply?.acknowledged === false,
    );
    if (!scheduledCrash || !crashReport || !ack || !repeatedAck)
      throw Error(
        "Resume requires actual completed A crash/B import/ACK evidence",
      );
    start("resume-b-existing-state", "snapshot");
    await pause(3000);
    console.log(
      "Resuming existing B with actual A crash/ACK evidence; no install/reset",
    );
  }
  const freezeRequested = Date.now();
  start("b-real-freeze", "freeze");
  const scheduledFreeze = await waitSnapshot(
    "freeze-scheduled",
    (v) => v.action === "freeze-scheduled",
    freezeRequested - 1000,
    25000,
    true,
  );
  const freezeExited = await waitExit("freeze-exit", scheduledFreeze.pid);
  await pause(5000);
  start("start-b-after-freeze", "snapshot");
  const freeze = await waitSnapshot(
    "real-freeze-report",
    (v) => v.pending.reports.some((r) => r.diagnostic.kind === "app-hang"),
    scheduledFreeze.at,
    50000,
  );
  const freezeReport = freeze.pending.reports.find(
    (r) => r.diagnostic.kind === "app-hang",
  );
  if (
    freezeReport.context.buildId !== "c32-native-b" ||
    !freeze.business.some(
      (e) =>
        e.name === "APP_FREEZE" &&
        e.pid === scheduledFreeze.pid &&
        e.time === freezeReport.diagnostic.capturedAt,
    )
  )
    throw Error(
      "Freeze original process context / independent watcher mismatch",
    );
  console.log("Real UI freeze received, process exited:", freezeExited);
  start("clear-owned-diagnostics", "clear");
  const cleared = await waitSnapshot(
    "clear-result",
    (v) =>
      v.action === "clear" &&
      v.reply?.cleared >= 1 &&
      v.pending.reports.length === 0 &&
      v.status.sources[0].available,
    freeze.at,
  );
  await pause(3000);
  start("snapshot-after-clear-delay", "snapshot");
  const afterClear = await waitSnapshot(
    "after-clear",
    (v) => v.action === "snapshot" && v.pending.reports.length === 0,
    cleared.at + 1000,
  );
  if (
    cleared.registration.watcherName !==
      scheduledCrash.registration.watcherName ||
    cleared.registration.historyDepth > 1 ||
    cleared.registration.seenDepth !== 0 ||
    cleared.registration.reportCount !== 0
  )
    throw Error(
      "Clear did not preserve only owned technical watcher identity and active context",
    );
  // Another actual fault after clear verifies future OS delivery is still enabled.
  start("b-real-crash-after-clear", "crash");
  const secondScheduled = await waitSnapshot(
    "second-crash-scheduled",
    (v) => v.action === "crash-scheduled",
    afterClear.at,
    25000,
    true,
  );
  if (!(await waitExit("second-crash-exit", secondScheduled.pid)))
    throw Error("Second actual crash did not exit");
  await pause(8000);
  const lastStart = Date.now();
  start("start-b-final", "snapshot");
  const final = await waitSnapshot(
    "final-real-crash",
    (v) =>
      v.pending.reports.some(
        (r) =>
          r.diagnostic.kind === "native-crash" &&
          r.diagnostic.capturedAt > cleared.at,
      ),
    lastStart - 3000,
    45000,
  );
  const secondReport = final.pending.reports.find(
    (r) =>
      r.diagnostic.kind === "native-crash" &&
      r.diagnostic.capturedAt > cleared.at,
  );
  const require = createRequire(import.meta.url);
  const ts = require("typescript");
  const source = fs.readFileSync(
    path.join(ROOT, "packages/foundation-observability/src/diagnostics.ts"),
    "utf8",
  );
  const emitted = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText;
  const { validateDiagnostic } = await import(
    "data:text/javascript;base64," + Buffer.from(emitted).toString("base64")
  );
  for (const report of [crashReport, freezeReport, secondReport])
    validateDiagnostic(report.diagnostic);
  const nativeFrame = crashReport.diagnostic.frames.find(
    (f) => f.assetId === "libc32fault.so",
  );
  if (!nativeFrame)
    throw Error(
      "Actual dedicated crash lacked BuildId+relative-PC fault-library frame",
    );
  function files(directory) {
    return fs
      .readdirSync(directory, { withFileTypes: true })
      .flatMap((v) =>
        v.isDirectory()
          ? files(path.join(directory, v.name))
          : [path.join(directory, v.name)],
      );
  }
  const binary = files(path.join(manifest.work, "project/entry/build")).find(
    (p) => p.endsWith("/obj/arm64-v8a/libc32fault.so"),
  );
  if (!binary) throw Error("Retained actual native fault ELF missing");
  const llvm = path.join(DE, "sdk/default/openharmony/native/llvm/bin");
  const elf = run("exact-elf-build-id", path.join(llvm, "llvm-readelf"), [
    "-n",
    binary,
  ]);
  if (!elf.toLowerCase().includes(nativeFrame.nativeBuildId.toLowerCase()))
    throw Error("Actual OS frame BuildId does not match actual ELF");
  const symbols = run(
    "actual-relative-pc-symbol",
    path.join(llvm, "llvm-addr2line"),
    ["-f", "-C", "-e", binary, "0x" + nativeFrame.relativeAddress],
  );
  if (!symbols.includes("C32KnownNativeCrash"))
    throw Error("Exact relative PC did not resolve to known native fault");
  const symbolArtifact = path.join(out, "libc32fault.unstripped.so");
  fs.copyFileSync(binary, symbolArtifact, fs.constants.COPYFILE_EXCL);
  const after = device("bundles-after", ["shell", "bm", "dump", "-a"]);
  if (
    !userAppsBefore.every((v) =>
      after.split("\n").some((line) => line.trim() === v),
    )
  )
    throw Error("Pre-existing owned App missing");
  const receipt = {
    status: "PASS_REAL_HIAPPEVENT_OS_CRASH_AND_FREEZE",
    appId,
    api,
    systemVersion,
    snapshots: snapshots.length,
    crash: crashReport,
    freeze: freezeReport,
    afterClearCrash: secondReport,
    independentBusinessWatcher: true,
    originalContextSurvivedNormalUpgrade: true,
    durableWatcherIdentity: {
      beforeFault: scheduledCrash.registration,
      afterUpgrade: crash.registration,
      afterClear: cleared.registration,
      afterSecondFault: final.registration,
    },
    ack: ack.reply,
    repeatedAck: repeatedAck.reply,
    clear: cleared.reply,
    postClearStayedEmpty: true,
    nativeSymbolication: {
      frame: nativeFrame,
      elfSHA256: sha(symbolArtifact),
      output: symbols.trim(),
    },
    products: manifest.products,
    oldAppsRetained: userAppsBefore,
    emulatorAndAppDataReset: false,
    didNotUseHiAppEventWrite: true,
    productionSource: manifest.productionFiles,
    note: "Production native host; no RN instance is needed for OS capture. API24 compile/API23 actual runtime.",
  };
  server.close();
  json(path.join(out, "verification.json"), receipt);
  console.log(
    JSON.stringify({
      status: receipt.status,
      appId,
      source: "harmony-hiappevent",
    }),
  );
} else if (command === "snapshot") {
  fs.mkdirSync(out, { recursive: true });
  const label = required("label");
  const target = options.target ?? "127.0.0.1:12084";
  const text = run(
    label,
    path.join(DE, "sdk/default/openharmony/toolchains/hdc"),
    ["-t", target, "shell", "hilog", "-x", "-T", "C32NativeProbe"],
  );
  const groups = new Map();
  for (const line of text.split("\n")) {
    const m = /C32JSON (\S+) (\d+)\/(\d+) (.*)$/.exec(line);
    if (!m) continue;
    const value = groups.get(m[1]) ?? { count: Number(m[3]), chunks: [] };
    value.chunks[Number(m[2])] = m[4];
    groups.set(m[1], value);
  }
  const snapshots = [];
  for (const value of groups.values())
    if (value.chunks.filter((s) => s !== undefined).length === value.count) {
      try {
        const v = JSON.parse(value.chunks.join(""));
        v.status = JSON.parse(v.status);
        v.pending = JSON.parse(v.pending);
        if (v.reply) v.reply = JSON.parse(v.reply);
        snapshots.push(v);
      } catch {}
    }
  snapshots.sort((a, b) => a.at - b.at);
  json(path.join(out, label + ".json"), snapshots);
  console.log(JSON.stringify(snapshots.at(-1) ?? { snapshots: 0 }));
} else throw Error("Expected build, runtime or snapshot");
