import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { buildFixture } from "./test-tools/module-host-acceptance-fixture.mjs";
import { copyPublicPolicyRuntimeInputs } from "./runtime-fixture-inputs.mjs";
import {
  prepareAcceptance,
  controlAcceptance,
  captureAcceptanceManagerInputs,
} from "./module-host-acceptance-lifecycle.mjs";
import { canonicalJson } from "../module-contracts/artifact-manifest.mjs";
import { generateProject } from "./create-project.mjs";
import { installGeneratedConfigDependency } from "./test-tools/generated-public-dependencies.mjs";
import { parseAcceptanceArguments } from "./module-host-acceptance-cli.mjs";
import { bytes, digest } from "./module-host-acceptance-files.mjs";
import { DatabaseSync } from "node:sqlite";
import { compileHostAcceptance } from "./compile-host-acceptance.mjs";
const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
const stop = (server) =>
  new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections?.();
  });
function fixture(t) {
  const project = buildFixture(t),
    base = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "fhc-"));
  fs.writeFileSync(
    path.join(project, "foundation-project.json"),
    JSON.stringify({ schemaVersion: 1, internalHost: false }),
  );
  const registry = path.join(project, "apps/mobile/host-modules.json"),
    raw = JSON.parse(fs.readFileSync(registry));
  raw.modules.receipt_probe = {
    runtimeIdentity: "receipt_probe:v1",
    expose: "./App",
    entryRoute: "App",
    usages: ["release"],
  };
  fs.writeFileSync(registry, JSON.stringify(raw));
  const options = {
    project,
    publicConfigPath: path.join(
      project,
      "apps/mobile/module-host-acceptance.json",
    ),
    privateDirectory: path.join(base, "state"),
    scope: {
      appId: "foundation-acceptance-test",
      environment: "development",
      channel: "internal",
    },
    expectedIdentities: { receipt_probe: "receipt_probe:v1" },
    platforms: {
      android: {
        binaryAppId: "com.boilerplate",
        baseline: "build-inputs",
        sdkVersion: "1.0.0",
        sdkCapabilities: [],
        modules: {},
        osApi: 34,
      },
      ios: {
        binaryAppId: "org.reactjs.native.example.Boilerplate",
        baseline: "build-inputs",
        sdkVersion: "1.0.0",
        sdkCapabilities: [],
        modules: {},
        osApi: 26,
      },
    },
    configuration: {
      audienceId: "acceptance-test",
      declaration: {
        features: {},
        modules: ["receipt_probe", "host-recovery"],
        protectedModules: ["host-recovery"],
      },
    },
    ports: {
      releaseApi: 0,
      releaseProvision: 0,
      configurationApi: 0,
      configurationProvision: 0,
    },
  };
  const f = { project, options, base };
  t.after(async () => {
    await f.controller?.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  return f;
}
async function prepared(t) {
  const f = fixture(t);
  f.controller = await prepareAcceptance(f.options);
  return f;
}
function build(f) {
  for (const platform of ["android", "ios"])
    for (const tool of [
      "build-modules",
      "generate-module-manifests",
      "check-module-manifests",
    ]) {
      const r = spawnSync(
        process.execPath,
        [
          path.join(f.project, "packages/tooling", tool + ".mjs"),
          "--module",
          "receipt_probe",
          "--platform",
          platform,
        ],
        { encoding: "utf8" },
      );
      assert.equal(r.status, 0, r.stderr + "\n" + r.stdout);
    }
}
async function get(url) {
  const r = await fetch(url);
  return { status: r.status, body: await r.json() };
}

test("actual four listeners stay bound; public keys/ports frozen before build; private material never appears in public config", async (t) => {
  const f = await prepared(t),
    state = f.controller.inspect(),
    raw = bytes(f.options.publicConfigPath);
  assert.equal(state.status, "prepared");
  assert.equal(new Set(Object.values(state.origins)).size, 4);
  for (const origin of Object.values(state.origins)) {
    const probe = http.createServer();
    await assert.rejects(
      new Promise((resolve, reject) => {
        probe.once("error", reject);
        probe.listen(Number(new URL(origin).port), "127.0.0.1", resolve);
      }),
      /EADDRINUSE/,
    );
  }
  for (const name of [
    "release-key.pem",
    "config-key.pem",
    "release-bootstrap",
    "config-bootstrap",
    "control-nonce",
  ]) {
    const value = bytes(
      path.join(f.options.privateDirectory, name),
      16384,
      true,
    );
    assert.equal(raw.includes(value), false);
    assert.equal(
      fs.statSync(path.join(f.options.privateDirectory, name)).mode & 0o777,
      0o600,
    );
  }
  assert.equal(
    (await get(state.origins.releaseProvision + "/provision")).status,
    503,
  );
  assert.equal(
    (await get(state.origins.configurationProvision + "/provision")).status,
    503,
  );
  assert.equal(
    (await controlAcceptance(f.options.privateDirectory, "inspect"))
      .publicConfigHash,
    digest(raw),
  );
  assert.deepEqual(bytes(f.options.publicConfigPath), raw);
});
test("actual HTTP/SQLite upload defaults to awaiting gate without promote or credential provision", async (t) => {
  const f = await prepared(t);
  build(f);
  const result = await f.controller.publish();
  assert.equal(result.promoted, false);
  assert.equal(result.status, "awaiting-gate");
  assert.equal(result.productionReady, false);
  assert.equal(
    (await get(result.origins.releaseProvision + "/provision")).status,
    503,
  );
  const token = bytes(
    path.join(f.options.privateDirectory, "release-bootstrap"),
    128,
    true,
  ).toString();
  const r = await fetch(
    result.origins.releaseApi +
      "/v1/apps/" +
      f.options.scope.appId +
      "/environments/development/channels/internal",
    { headers: { Authorization: "Bearer " + token } },
  );
  const channel = await r.json();
  assert.equal(channel.current, null);
  assert.equal(channel.generation, 0);
});
test("explicit simulator fixture publishes full signed combo via normal CAS and exact HTTP bytes; not production/device evidence", async (t) => {
  const f = await prepared(t);
  build(f);
  const before = bytes(f.options.publicConfigPath),
    result = await f.controller.publish({ internalSimulatorFixture: true });
  assert.equal(result.promoted, true);
  assert.equal(result.generation, 1);
  assert.equal(result.internalSimulatorFixture, true);
  assert.equal(result.productionReady, false);
  assert.equal(result.clientConsumptionVerified, false);
  const evidence = JSON.parse(
    bytes(
      path.join(f.options.privateDirectory, "publication.json"),
      131072,
      true,
    ),
  );
  assert.deepEqual(evidence.managerInputs, captureAcceptanceManagerInputs());
  assert.equal(
    evidence.managerInputsHash,
    digest(Buffer.from(canonicalJson(evidence.managerInputs))),
  );
  assert.equal(evidence.projectInputs.length, 2);
  assert.equal(
    result.projectInputsHash,
    digest(Buffer.from(canonicalJson(evidence.projectInputs))),
  );
  for (const item of evidence.projectInputs) {
    assert.ok(item.receipt.buildId);
    assert.ok(item.manifestHash);
    assert.equal(item.moduleId, "receipt_probe");
  }
  assert.deepEqual(bytes(f.options.publicConfigPath), before);
  const release = await get(result.origins.releaseProvision + "/provision"),
    config = await get(result.origins.configurationProvision + "/provision");
  assert.equal(release.status, 200);
  assert.equal(config.status, 200);
  assert.equal(config.body.audienceId, "acceptance-test");
  assert.ok(release.body.token);
  assert.ok(!release.body.grants);
  assert.equal(f.controller.inspect().internalSimulatorFixture, true);
  await assert.rejects(
    f.controller.publish({ unexpected: true }),
    /options-rejected/,
  );
  assert.equal(f.controller.inspect().status, "published");
  assert.equal(f.controller.inspect().internalSimulatorFixture, true);
  await f.controller.close();
  assert.equal(f.controller.inspect().status, "stopped");
  assert.equal(f.controller.inspect().internalSimulatorFixture, false);
});
test("source drift or missing receipts cannot be repaired by preparing new keys/ports or publishing old output", async (t) => {
  const f = await prepared(t),
    before = bytes(f.options.publicConfigPath),
    key = bytes(
      path.join(f.options.privateDirectory, "release-key.pem"),
      16384,
      true,
    );
  await assert.rejects(
    f.controller.publish({ internalSimulatorFixture: true }),
    /receipt missing/,
  );
  build(f);
  fs.appendFileSync(
    path.join(f.project, "modules/receipt_probe/index.tsx"),
    "\n// drift",
  );
  await assert.rejects(
    f.controller.publish({ internalSimulatorFixture: true }),
    /receipt does not match/,
  );
  await assert.rejects(
    prepareAcceptance({
      ...f.options,
      ports: { ...f.options.ports, releaseApi: 19999 },
    }),
    /locked/,
  );
  assert.deepEqual(bytes(f.options.publicConfigPath), before);
  assert.equal(
    digest(
      bytes(
        path.join(f.options.privateDirectory, "release-key.pem"),
        16384,
        true,
      ),
    ),
    digest(key),
  );
});
test("control nonce/strict command/size are enforced and stop closes only owned sockets", async (t) => {
  const f = await prepared(t);
  await assert.rejects(
    controlAcceptance(f.options.privateDirectory, "arbitrary"),
    /control-rejected/,
  );
  await assert.rejects(
    controlAcceptance(f.options.privateDirectory, "publish", {
      internalSimulatorFixture: true,
      arbitrary: true,
    }),
    /control-rejected/,
  );
  const socketPath = path.join(f.options.privateDirectory, "control.sock");
  assert.equal(fs.statSync(socketPath).mode & 0o777, 0o600);
  const unauthorized = await new Promise((resolve, reject) => {
    const s = net.createConnection(socketPath),
      chunks = [];
    s.on("error", reject);
    s.on("connect", () =>
      s.write(
        JSON.stringify({
          formatVersion: 1,
          nonce: "x".repeat(43),
          command: "inspect",
          options: {},
        }) + "\n",
      ),
    );
    s.on("data", (b) => chunks.push(b));
    s.on("end", () => resolve(JSON.parse(Buffer.concat(chunks))));
  });
  assert.equal(unauthorized.ok, false);
  const unrelated = http.createServer((_q, r) => r.end("unrelated"));
  await listen(unrelated);
  t.after(() => stop(unrelated));
  const address = unrelated.address();
  await controlAcceptance(f.options.privateDirectory, "stop");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(
    await (await fetch("http://127.0.0.1:" + address.port)).text(),
    "unrelated",
  );
  assert.equal(
    fs.existsSync(path.join(f.options.privateDirectory, "controller.lock")),
    false,
  );
});
test("partial bind failure retains private identity, closes owned listeners, does not replace disabled raw or stop foreign listener", async (t) => {
  const f = fixture(t),
    foreign = http.createServer((_q, r) => r.end("foreign"));
  await listen(foreign);
  t.after(() => stop(foreign));
  f.options.ports.configurationApi = foreign.address().port;
  const before = bytes(f.options.publicConfigPath);
  await assert.rejects(prepareAcceptance(f.options), /EADDRINUSE/);
  assert.deepEqual(bytes(f.options.publicConfigPath), before);
  assert.ok(
    fs.existsSync(path.join(f.options.privateDirectory, "identity.json")),
  );
  assert.equal(
    fs.existsSync(path.join(f.options.privateDirectory, "controller.lock")),
    false,
  );
  assert.equal(
    await (await fetch("http://127.0.0.1:" + foreign.address().port)).text(),
    "foreign",
  );
  await assert.rejects(prepareAcceptance(f.options), /incomplete-prepare/);
});
test("public path aliases, enabled foreign config and private-source overlap are rejected without overwriting source/keys", async (t) => {
  const f = fixture(t),
    before = bytes(f.options.publicConfigPath);
  await assert.rejects(
    prepareAcceptance({
      ...f.options,
      publicConfigPath: path.join(f.project, "other.json"),
    }),
    /isolated-path/,
  );
  await assert.rejects(
    prepareAcceptance({
      ...f.options,
      privateDirectory: path.join(f.project, "secrets"),
    }),
    /isolated-path/,
  );
  assert.deepEqual(bytes(f.options.publicConfigPath), before);
  assert.equal(fs.existsSync(f.options.privateDirectory), false);
  const out = await prepareAcceptance(f.options);
  const enabled = bytes(f.options.publicConfigPath);
  await out.close();
  fs.unlinkSync(path.join(f.options.privateDirectory, "release-key.pem"));
  await assert.rejects(prepareAcceptance(f.options), /ENOENT/);
  assert.deepEqual(bytes(f.options.publicConfigPath), enabled);
  assert.equal(
    fs.existsSync(path.join(f.options.privateDirectory, "release-key.pem")),
    false,
  );
});
test("graceful restart reloads exact keys/raw and exact ports without generating replacements; receipts need no new identity", async (t) => {
  const f = await prepared(t),
    before = bytes(f.options.publicConfigPath),
    key = bytes(
      path.join(f.options.privateDirectory, "release-key.pem"),
      16384,
      true,
    ),
    ports = f.controller.inspect().origins;
  await f.controller.close();
  const next = await prepareAcceptance(f.options);
  f.controller = next;
  assert.deepEqual(next.inspect().origins, ports);
  assert.deepEqual(bytes(f.options.publicConfigPath), before);
  assert.equal(
    digest(
      bytes(
        path.join(f.options.privateDirectory, "release-key.pem"),
        16384,
        true,
      ),
    ),
    digest(key),
  );
});

test("existing simulator attestation is not silently reused by a later default publish request", async (t) => {
  const f = await prepared(t);
  build(f);
  await f.controller.publish({ internalSimulatorFixture: true });
  const result = await f.controller.publish();
  assert.equal(result.promoted, false);
  assert.equal(result.reason, "actual-gate-required");
  assert.equal(
    (await get(result.origins.releaseProvision + "/provision")).status,
    503,
  );
});
test("actual service CAS conflict is returned; controller never retries with a fabricated newer generation", async (t) => {
  const f = await prepared(t);
  build(f);
  const original = globalThis.fetch;
  let injected = false;
  globalThis.fetch = async (url, options) => {
    if (!injected && String(url).endsWith("/channels/internal/promote")) {
      injected = true;
      const r = await original(url, {
        ...options,
        headers: {
          ...options.headers,
          "Idempotency-Key": "external-concurrent-cas",
        },
      });
      assert.equal(r.status, 200);
    }
    return original(url, options);
  };
  try {
    await assert.rejects(
      f.controller.publish({ internalSimulatorFixture: true }),
      /generation/,
    );
    assert.equal(injected, true);
    assert.equal(
      (
        await get(
          f.controller.inspect().origins.releaseProvision + "/provision",
        )
      ).status,
      503,
    );
  } finally {
    globalThis.fetch = original;
  }
});
test("actual source change during HTTP upload is detected by complete post-publication input recapture before CAS", async (t) => {
  const f = await prepared(t);
  build(f);
  const original = globalThis.fetch;
  let changed = false;
  globalThis.fetch = async (url, options) => {
    const result = await original(url, options);
    if (
      !changed &&
      options?.method === "PUT" &&
      String(url).includes("/uploads/")
    ) {
      changed = true;
      fs.appendFileSync(
        path.join(f.project, "modules/receipt_probe/index.tsx"),
        "\n// changed while HTTP was live",
      );
    }
    return result;
  };
  try {
    await assert.rejects(
      f.controller.publish({ internalSimulatorFixture: true }),
      /receipt does not match/,
    );
    assert.equal(changed, true);
  } finally {
    globalThis.fetch = original;
  }
});
test("CLI rejects unknown/duplicate and unsafe command options before lifecycle actions", () => {
  for (const args of [
    [],
    ["unknown"],
    ["prepare"],
    ["inspect", "--private-dir", "/a", "--private-dir", "/b"],
    ["publish", "--private-dir", "/a", "--internal-simulator-fixture", "false"],
    ["stop", "--private-dir", "/a", "--pid", "1"],
  ])
    assert.throws(() => parseAcceptanceArguments(args));
});
async function launchCli(
  t,
  f,
  cli = path.resolve(import.meta.dirname, "module-host-acceptance-cli.mjs"),
) {
  const input = path.join(f.base, "spec.json");
  fs.writeFileSync(
    input,
    JSON.stringify({
      scope: f.options.scope,
      expectedIdentities: f.options.expectedIdentities,
      platforms: f.options.platforms,
      configuration: f.options.configuration,
      ports: f.options.ports,
    }),
  );
  const child = spawn(
    process.execPath,
    [
      cli,
      "prepare",
      "--project",
      f.project,
      "--private-dir",
      f.options.privateDirectory,
      "--public-config",
      f.options.publicConfigPath,
      "--input",
      input,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
  });
  let output = "",
    stderr = "";
  child.stderr.on("data", (b) => (stderr += b));
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("CLI startup timeout")), 10000);
    child.stdout.on("data", (b) => {
      output += b;
      const newline = output.indexOf("\n");
      if (newline >= 0) {
        clearTimeout(timer);
        try {
          resolve(JSON.parse(output.slice(0, newline)));
        } catch (e) {
          reject(e);
        }
      }
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      reject(
        Error("CLI exited before ready " + code + " " + signal + " " + stderr),
      );
    });
  });
  return {
    child,
    ready,
    exit: () =>
      new Promise((resolve) =>
        child.once("exit", (code, signal) => resolve({ code, signal })),
      ),
  };
}
test("actual child CLI SIGTERM closes owned listeners and durable lock, preserving exact public config and private keys", async (t) => {
  const f = fixture(t),
    run = await launchCli(t, f),
    before = digest(bytes(f.options.publicConfigPath));
  const done = run.exit();
  run.child.kill("SIGTERM");
  assert.equal((await done).code, 0);
  assert.equal(
    fs.existsSync(path.join(f.options.privateDirectory, "controller.lock")),
    false,
  );
  assert.equal(digest(bytes(f.options.publicConfigPath)), before);
  assert.ok(
    fs.existsSync(path.join(f.options.privateDirectory, "release-key.pem")),
  );
});
test("actual child CLI SIGKILL leaves lock requiring owner inspection and never recreates lost identity or keys", async (t) => {
  const f = fixture(t),
    run = await launchCli(t, f),
    before = digest(bytes(f.options.publicConfigPath)),
    key = digest(
      bytes(
        path.join(f.options.privateDirectory, "release-key.pem"),
        16384,
        true,
      ),
    );
  const done = run.exit();
  run.child.kill("SIGKILL");
  assert.equal((await done).signal, "SIGKILL");
  await assert.rejects(prepareAcceptance(f.options), /locked/);
  assert.equal(digest(bytes(f.options.publicConfigPath)), before);
  assert.equal(
    digest(
      bytes(
        path.join(f.options.privateDirectory, "release-key.pem"),
        16384,
        true,
      ),
    ),
    key,
  );
});

test("fresh generated App excludes platform service managers; real parent CLI explicitly targets that new App", async (t) => {
  const base = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "fhg-"));
  let controller;
  let child;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const done = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      await done;
    }
    await controller?.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  const source = path.resolve(import.meta.dirname, "../..");
  const out = await generateProject({
    source,
    target: path.join(base, "generated"),
    name: "acceptance-closure",
    androidId: "com.foundation.acceptanceclosure",
    iosId: "com.foundation.acceptanceclosure",
    harmonyId: "com.foundation.acceptanceclosure",
    environment: "development",
  });
  const installed = installGeneratedConfigDependency(out.directory, source);
  t.diagnostic(JSON.stringify(installed));
  for (const relative of [
    "packages/tooling/module-host-acceptance-files.mjs",
    "packages/tooling/module-host-acceptance-lifecycle.mjs",
    "packages/tooling/module-host-acceptance-cli.mjs",
    "services",
    "private",
  ])
    assert.equal(
      fs.existsSync(path.join(out.directory, relative)),
      false,
      relative,
    );
  assert.deepEqual(
    JSON.parse(
      bytes(
        path.join(out.directory, "apps/mobile/module-host-acceptance.json"),
      ),
    ),
    { schemaVersion: 1, enabled: false },
  );
  const opts = {
    scope: {
      appId: "foundation-closure",
      environment: "development",
      channel: "internal",
    },
    expectedIdentities: { demo_a: "demo_a:v1" },
    platforms: {
      android: {
        binaryAppId: "com.foundation.acceptanceclosure",
        baseline: "build-inputs",
        sdkVersion: "1.0.0",
        sdkCapabilities: [],
        modules: {},
        osApi: 34,
      },
      ios: {
        binaryAppId: "com.foundation.acceptanceclosure",
        baseline: "build-inputs",
        sdkVersion: "1.0.0",
        sdkCapabilities: [],
        modules: {},
        osApi: 26,
      },
    },
    configuration: {
      audienceId: "closure",
      declaration: {
        features: {},
        modules: ["demo_a", "host-recovery"],
        protectedModules: ["host-recovery"],
      },
    },
    ports: {
      releaseApi: 0,
      releaseProvision: 0,
      configurationApi: 0,
      configurationProvision: 0,
    },
  };
  const spec = path.join(base, "spec.json");
  fs.writeFileSync(spec, JSON.stringify(opts));
  const privateDirectory = path.join(base, "state");
  child = spawn(
    process.execPath,
    [
      path.join(source, "packages/tooling/module-host-acceptance-cli.mjs"),
      "prepare",
      "--project",
      out.directory,
      "--private-dir",
      privateDirectory,
      "--public-config",
      path.join(out.directory, "apps/mobile/module-host-acceptance.json"),
      "--input",
      spec,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const ready = await new Promise((resolve, reject) => {
    let output = "",
      error = "";
    const timer = setTimeout(() => reject(Error("parent CLI timeout")), 10000);
    child.stderr.on("data", (v) => (error += v));
    child.stdout.on("data", (v) => {
      output += v;
      const i = output.indexOf("\n");
      if (i >= 0) {
        clearTimeout(timer);
        resolve(JSON.parse(output.slice(0, i)));
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(Error("parent CLI exited " + code + " " + error));
    });
  });
  assert.equal(ready.project, out.directory);
  assert.equal(ready.status, "prepared");
  assert.ok(ready.managerInputsHash);
  const inspector = spawnSync(
    process.execPath,
    [
      path.join(source, "packages/tooling/module-host-acceptance-cli.mjs"),
      "inspect",
      "--private-dir",
      privateDirectory,
    ],
    { encoding: "utf8" },
  );
  assert.equal(inspector.status, 0, inspector.stderr);
  assert.equal(
    JSON.parse(inspector.stdout).managerInputsHash,
    ready.managerInputsHash,
  );
});

test("manager provenance binds actual platform source independently of project receipts and rejects exact-load source drift", async (t) => {
  const f = fixture(t);
  const platform = path.join(f.base, "platform");
  const source = path.resolve(import.meta.dirname, "../..");
  const snapshot = captureAcceptanceManagerInputs();
  for (const item of snapshot.files) {
    const target = path.join(platform, item.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(source, item.path), target);
  }
  copyPublicPolicyRuntimeInputs(platform, source);
  const cli = path.join(
    platform,
    "packages/tooling/module-host-acceptance-cli.mjs",
  );
  const run = await launchCli(t, f, cli);
  const key = digest(
    bytes(
      path.join(f.options.privateDirectory, "release-key.pem"),
      16384,
      true,
    ),
  );
  const identity = JSON.parse(
    bytes(path.join(f.options.privateDirectory, "identity.json"), 131072, true),
  );
  assert.deepEqual(identity.managerInputs, snapshot);
  assert.equal(
    run.ready.managerInputsHash,
    digest(Buffer.from(canonicalJson(snapshot))),
  );
  fs.appendFileSync(
    path.join(platform, "services/config-api/service.mjs"),
    "\n// platform implementation changed\n",
  );
  await assert.rejects(
    controlAcceptance(f.options.privateDirectory, "publish", {
      internalSimulatorFixture: false,
    }),
    /control-rejected/,
  );
  assert.equal(
    (await controlAcceptance(f.options.privateDirectory, "inspect")).status,
    "failed",
  );
  const done = run.exit();
  run.child.kill("SIGTERM");
  assert.equal((await done).code, 0);
  await assert.rejects(launchCli(t, f, cli), /exited before ready/);
  assert.equal(
    digest(
      bytes(
        path.join(f.options.privateDirectory, "release-key.pem"),
        16384,
        true,
      ),
    ),
    key,
  );
  assert.equal(
    fs.existsSync(path.join(f.options.privateDirectory, "controller.lock")),
    false,
  );
});

test("close retries phase durability without closing transports twice after rename response is unknown", async (t) => {
  const f = await prepared(t);
  const original = fs.renameSync;
  let injected = false;
  fs.renameSync = (from, to) => {
    const result = original(from, to);
    if (
      !injected &&
      to === path.join(f.options.privateDirectory, "phase.json")
    ) {
      injected = true;
      throw Error("phase-rename-response-unknown");
    }
    return result;
  };
  try {
    await assert.rejects(f.controller.close(), /phase-rename-response-unknown/);
  } finally {
    fs.renameSync = original;
  }
  assert.equal(injected, true);
  assert.equal(
    fs.existsSync(path.join(f.options.privateDirectory, "controller.lock")),
    true,
  );
  await f.controller.close();
  assert.equal(
    fs.existsSync(path.join(f.options.privateDirectory, "controller.lock")),
    false,
  );
  assert.equal(
    JSON.parse(
      bytes(path.join(f.options.privateDirectory, "phase.json"), 65536, true),
    ).status,
    "stopped",
  );
});

test("close retries directory durability after lock unlink without deleting a subsequent owner lock or phase", async (t) => {
  const f = await prepared(t);
  const original = fs.fsyncSync;
  let injected = false;
  fs.fsyncSync = (fd) => {
    if (
      !injected &&
      fs.fstatSync(fd).isDirectory() &&
      !fs.existsSync(path.join(f.options.privateDirectory, "controller.lock"))
    ) {
      injected = true;
      throw Error("lock-unlink-sync-unknown");
    }
    return original(fd);
  };
  try {
    await assert.rejects(f.controller.close(), /lock-unlink-sync-unknown/);
  } finally {
    fs.fsyncSync = original;
  }
  assert.equal(injected, true);
  const lock = path.join(f.options.privateDirectory, "controller.lock"),
    phase = path.join(f.options.privateDirectory, "phase.json");
  fs.writeFileSync(lock, "new-owner", { mode: 0o600 });
  fs.writeFileSync(phase, "new-owner-phase", { mode: 0o600 });
  await f.controller.close();
  assert.equal(fs.readFileSync(lock, "utf8"), "new-owner");
  assert.equal(fs.readFileSync(phase, "utf8"), "new-owner-phase");
});

test("lock write or fsync errors close the acquired descriptor and retain an explicit interrupted lock without creating keys", async (t) => {
  for (const cut of ["write", "fsync"]) {
    const f = fixture(t);
    const open = fs.openSync,
      write = fs.writeFileSync,
      sync = fs.fsyncSync;
    let acquired;
    fs.openSync = (file, flags, mode) => {
      const fd = open(file, flags, mode);
      if (file === path.join(f.options.privateDirectory, "controller.lock"))
        acquired = fd;
      return fd;
    };
    fs.writeFileSync = (fd, ...args) => {
      if (cut === "write" && fd === acquired) throw Error("lock-write-failed");
      return write(fd, ...args);
    };
    fs.fsyncSync = (fd) => {
      if (cut === "fsync" && fd === acquired) throw Error("lock-fsync-failed");
      return sync(fd);
    };
    try {
      await assert.rejects(
        prepareAcceptance(f.options),
        new RegExp("lock-" + cut + "-failed"),
      );
    } finally {
      fs.openSync = open;
      fs.writeFileSync = write;
      fs.fsyncSync = sync;
    }
    assert.ok(Number.isInteger(acquired));
    assert.throws(() => fs.fstatSync(acquired), { code: "EBADF" });
    assert.equal(
      fs.existsSync(path.join(f.options.privateDirectory, "controller.lock")),
      true,
    );
    assert.equal(
      fs.existsSync(path.join(f.options.privateDirectory, "release-key.pem")),
      false,
    );
    await assert.rejects(prepareAcceptance(f.options), /controller-locked/);
  }
});

test("four queued publications are bounded and a busy stop never becomes a false accepted shutdown", async (t) => {
  const f = await prepared(t);
  build(f);
  const original = globalThis.fetch;
  let unblock, entered;
  const blocked = new Promise((resolve) => (unblock = resolve)),
    started = new Promise((resolve) => (entered = resolve));
  let held = false;
  globalThis.fetch = async (url, options) => {
    if (!held && String(url).endsWith("/v1/apps")) {
      held = true;
      entered();
      await blocked;
    }
    return original(url, options);
  };
  const first = f.controller.publish();
  try {
    await started;
    const queued = [
      f.controller.publish(),
      f.controller.publish(),
      f.controller.publish(),
    ];
    await assert.rejects(f.controller.publish(), /control-busy/);
    await assert.rejects(
      controlAcceptance(f.options.privateDirectory, "stop"),
      /control-rejected/,
    );
    assert.equal(
      (await controlAcceptance(f.options.privateDirectory, "inspect")).status,
      "publishing",
    );
    unblock();
    for (const result of await Promise.all([first, ...queued]))
      assert.equal(result.status, "awaiting-gate");
  } finally {
    unblock();
    globalThis.fetch = original;
    await first.catch(() => {});
  }
  assert.equal(
    (await controlAcceptance(f.options.privateDirectory, "inspect")).status,
    "awaiting-gate",
  );
});

test("actual CLI inspect reports only current completed publication mode across refusal, failure, stop and exact-identity restart", async (t) => {
  const f = fixture(t);
  const cli = path.resolve(
    import.meta.dirname,
    "module-host-acceptance-cli.mjs",
  );
  const command = (name, extra = [], expectedStatus = 0) => {
    const result = spawnSync(
      process.execPath,
      [cli, name, "--private-dir", f.options.privateDirectory, ...extra],
      { encoding: "utf8", timeout: 15000 },
    );
    assert.equal(result.status, expectedStatus, result.stderr + result.stdout);
    return expectedStatus === 0 ? JSON.parse(result.stdout) : result;
  };
  const assertMode = (state, status, fixtureMode) => {
    assert.equal(state.status, status);
    assert.equal(state.internalSimulatorFixture, fixtureMode);
    assert.equal(state.productionReady, false);
  };
  const first = await launchCli(t, f);
  assertMode(first.ready, "prepared", false);
  build(f);
  const key = digest(
    bytes(
      path.join(f.options.privateDirectory, "release-key.pem"),
      16384,
      true,
    ),
  );
  const raw = bytes(f.options.publicConfigPath);
  const flag = ["--internal-simulator-fixture", "true"];
  assertMode(command("publish", flag), "published", true);
  assertMode(command("inspect"), "published", true);
  assert.equal(
    (await get(first.ready.origins.releaseProvision + "/provision")).status,
    200,
  );

  const repeated = command("publish", flag);
  assertMode(repeated, "published", true);
  assert.equal(repeated.generation, 1);
  assertMode(command("inspect"), "published", true);
  const source = path.join(f.project, "modules/receipt_probe/index.tsx");
  const original = bytes(source);
  fs.appendFileSync(source, "\n// stale build input");
  command("publish", flag, 1);
  assertMode(command("inspect"), "failed", false);
  // This diagnostic fix preserves the original preflight-failure admission:
  // capture fails before the existing published flag is reset. No CAS rollback.
  assert.equal(
    (await get(first.ready.origins.releaseProvision + "/provision")).status,
    200,
  );
  fs.writeFileSync(source, original);
  // Persisted simulator gates do not make a new default attempt device-backed.
  const refusal = command("publish");
  assertMode(refusal, "awaiting-gate", false);
  assert.equal(refusal.promoted, false);
  assertMode(command("inspect"), "awaiting-gate", false);
  assert.equal(
    (await get(first.ready.origins.releaseProvision + "/provision")).status,
    503,
  );

  const afterRefusal = command("publish", flag);
  assertMode(afterRefusal, "published", true);
  assert.equal(afterRefusal.generation, 1);
  assertMode(command("inspect"), "published", true);
  const firstExit = first.exit();
  assertMode(command("stop"), "stopping", false);
  assert.equal((await firstExit).code, 0);
  assert.equal(
    JSON.parse(
      bytes(path.join(f.options.privateDirectory, "phase.json"), 65536, true),
    ).status,
    "stopped",
  );
  const second = await launchCli(t, f);
  assertMode(second.ready, "prepared", false);
  assertMode(command("inspect"), "prepared", false);
  assert.equal(
    (await get(second.ready.origins.releaseProvision + "/provision")).status,
    503,
  );
  assertMode(command("publish"), "awaiting-gate", false);
  assertMode(command("inspect"), "awaiting-gate", false);
  const resumed = command("publish", flag);
  assertMode(resumed, "published", true);
  assert.equal(resumed.generation, 1);
  assertMode(command("inspect"), "published", true);
  assert.equal(
    (await get(second.ready.origins.releaseProvision + "/provision")).status,
    200,
  );
  assert.deepEqual(bytes(f.options.publicConfigPath), raw);
  assert.equal(
    digest(
      bytes(
        path.join(f.options.privateDirectory, "release-key.pem"),
        16384,
        true,
      ),
    ),
    key,
  );
  const [releaseRows, configRows] = databaseSnapshot(f);
  const channels = releaseRows.find((table) => table.name === "channels").rows;
  assert.equal(channels.length, 1);
  assert.equal(channels[0].generation, 1);
  assert.equal(
    configRows.find((table) => table.name === "targets").rows.length,
    2,
  );
  const policies = configRows.find((table) => table.name === "policies").rows;
  for (const platform of ["android", "ios"]) {
    assert.deepEqual(
      policies
        .filter((row) => row.platform === platform)
        .map((row) => row.revision),
      [1, 2, 3, 4],
    );
  }
  const secondExit = second.exit();
  assertMode(command("stop"), "stopping", false);
  assert.equal((await secondExit).code, 0);
});

test("publication receipt rename unknown reports failed without changing existing post-CAS provisioning or granting a mode", async (t) => {
  const f = await prepared(t);
  build(f);
  const original = fs.renameSync;
  let injected = false;
  fs.renameSync = (from, to) => {
    original(from, to);
    if (to === path.join(f.options.privateDirectory, "publication.json")) {
      injected = true;
      throw Error("injected-publication-rename-unknown");
    }
  };
  try {
    await assert.rejects(
      f.controller.publish({ internalSimulatorFixture: true }),
      /injected-publication-rename-unknown/,
    );
  } finally {
    fs.renameSync = original;
  }
  assert.equal(injected, true);
  assert.equal(f.controller.inspect().status, "failed");
  assert.equal(f.controller.inspect().internalSimulatorFixture, false);
  assert.equal(f.controller.inspect().productionReady, false);
  assert.equal(
    (await get(f.controller.inspect().origins.releaseProvision + "/provision"))
      .status,
    200,
  );
  assert.equal(
    JSON.parse(
      bytes(
        path.join(f.options.privateDirectory, "publication.json"),
        131072,
        true,
      ),
    ).promoted,
    true,
  );
});

async function configAdmin(f, route, method = "GET", body) {
  const token = bytes(
    path.join(f.options.privateDirectory, "config-bootstrap"),
    128,
    true,
  ).toString();
  const result = await fetch(
    f.controller.inspect().origins.configurationApi + route,
    {
      method,
      headers: {
        authorization: "Bearer " + token,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
  );
  return { status: result.status, body: await result.json() };
}
function databaseSnapshot(f) {
  return ["release-data/release.sqlite", "config-data/config.sqlite"].map(
    (relative) => {
      const db = new DatabaseSync(
        path.join(f.options.privateDirectory, relative),
        { readOnly: true },
      );
      try {
        return db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
          )
          .all()
          .map(({ name }) => {
            assert.match(name, /^[A-Za-z_]+$/);
            return {
              name,
              rows: db
                .prepare('SELECT * FROM "' + name + '" ORDER BY rowid')
                .all(),
            };
          });
      } finally {
        db.close();
      }
    },
  );
}
function targetFor(
  f,
  platform,
  declaration = f.options.configuration.declaration,
) {
  return {
    platform,
    runtimeId: compileHostAcceptance(platform, f.project).host.runtimeId,
    declaration,
  };
}
test("mismatched immutable target preflight changes neither database nor a missing earlier target", async (t) => {
  const f = await prepared(t);
  build(f);
  const wrong = {
    ...f.options.configuration.declaration,
    features: { other: { type: "boolean", default: false } },
  };
  assert.equal(
    (
      await configAdmin(f, "/v1/apps", "POST", {
        appId: f.options.scope.appId,
        channels: ["internal"],
        targets: [targetFor(f, "ios", wrong)],
      })
    ).status,
    201,
  );
  const before = databaseSnapshot(f);
  await assert.rejects(
    f.controller.publish({ internalSimulatorFixture: true }),
    /configuration-target-mismatch/,
  );
  assert.deepEqual(databaseSnapshot(f), before);
  assert.equal(f.controller.inspect().status, "failed");
  assert.equal(f.controller.inspect().internalSimulatorFixture, false);
});
test("existing App missing an exact target creates it only after actual gate succeeds", async (t) => {
  const f = await prepared(t);
  build(f);
  assert.equal(
    (
      await configAdmin(f, "/v1/apps", "POST", {
        appId: f.options.scope.appId,
        channels: ["internal"],
        targets: [targetFor(f, "android")],
      })
    ).status,
    201,
  );
  const ios = targetFor(f, "ios");
  const route =
    "/v1/apps/" +
    f.options.scope.appId +
    "/targets?" +
    new URLSearchParams({ platform: ios.platform, runtimeId: ios.runtimeId });
  assert.equal((await f.controller.publish()).status, "awaiting-gate");
  assert.deepEqual(await configAdmin(f, route), {
    status: 404,
    body: { error: "target-not-found" },
  });
  assert.equal(
    (await f.controller.publish({ internalSimulatorFixture: true })).status,
    "published",
  );
  assert.equal((await configAdmin(f, route)).status, 200);
});
test("manager rejects malformed 200 target scope/declaration and non-target 404/auth/server errors before service writes", async (t) => {
  const f = await prepared(t);
  build(f);
  assert.equal(
    (
      await configAdmin(f, "/v1/apps", "POST", {
        appId: f.options.scope.appId,
        channels: ["internal"],
        targets: [targetFor(f, "android"), targetFor(f, "ios")],
      })
    ).status,
    201,
  );
  const before = databaseSnapshot(f),
    original = globalThis.fetch;
  const mutants = [
    () => null,
    () => [],
    (x) => ({ ...x, extra: true }),
    (x) => ({ ...x, appId: 1 }),
    (x) => ({ ...x, appId: "other" }),
    (x) => ({ ...x, platform: "ios" }),
    (x) => ({ ...x, runtimeId: "wrong-runtime" }),
    (x) => ({ ...x, declaration: null }),
    (x) => ({ ...x, declaration: { ...x.declaration, extra: true } }),
    (x) => ({
      ...x,
      declaration: {
        ...x.declaration,
        features: { bad: { type: "boolean", default: "false" } },
      },
    }),
    (x) => ({
      ...x,
      declaration: {
        ...x.declaration,
        modules: ["different", "host-recovery"],
      },
    }),
  ];
  try {
    for (const mutate of mutants) {
      let intercepted = false;
      globalThis.fetch = async (url, options) => {
        const response = await original(url, options);
        if (String(url).includes("/targets?") && !intercepted) {
          intercepted = true;
          return new Response(JSON.stringify(mutate(await response.json())), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return response;
      };
      await assert.rejects(
        f.controller.publish({ internalSimulatorFixture: true }),
      );
      assert.equal(intercepted, true);
      assert.deepEqual(databaseSnapshot(f), before);
    }
    for (const [status, error] of [
      [404, "app-not-found"],
      [404, "not-found"],
      [401, "unauthorized"],
      [403, "bootstrap-required"],
      [500, "unavailable"],
    ]) {
      globalThis.fetch = async (url, options) =>
        String(url).includes("/targets?")
          ? new Response(JSON.stringify({ error }), { status })
          : original(url, options);
      await assert.rejects(
        f.controller.publish({ internalSimulatorFixture: true }),
        new RegExp(error),
      );
      assert.deepEqual(databaseSnapshot(f), before);
    }
  } finally {
    globalThis.fetch = original;
  }
});

test("concurrent immutable target creator still produces 409 and never becomes manager publication evidence", async (t) => {
  const f = await prepared(t);
  build(f);
  assert.equal(
    (
      await configAdmin(f, "/v1/apps", "POST", {
        appId: f.options.scope.appId,
        channels: ["internal"],
        targets: [targetFor(f, "android")],
      })
    ).status,
    201,
  );
  const original = globalThis.fetch;
  let raced = false;
  globalThis.fetch = async (url, options) => {
    if (
      !raced &&
      String(url).endsWith("/targets") &&
      options?.method === "POST"
    ) {
      raced = true;
      const created = await original(url, options);
      assert.equal(created.status, 201);
      await created.arrayBuffer();
    }
    return original(url, options);
  };
  try {
    await assert.rejects(
      f.controller.publish({ internalSimulatorFixture: true }),
      /immutable-target/,
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(raced, true);
  assert.equal(f.controller.inspect().status, "failed");
  assert.equal(f.controller.inspect().internalSimulatorFixture, false);
  assert.equal(
    (await get(f.controller.inspect().origins.releaseProvision + "/provision"))
      .status,
    503,
  );
  const snapshots = databaseSnapshot(f);
  assert.equal(snapshots[0].find((t) => t.name === "channels").rows.length, 0);
  assert.equal(snapshots[1].find((t) => t.name === "policies").rows.length, 0);
  assert.equal(snapshots[1].find((t) => t.name === "targets").rows.length, 2);
});
