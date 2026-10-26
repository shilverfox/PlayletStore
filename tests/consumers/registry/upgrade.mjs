// Registry upgrade of the public JS capability; native build/runtime is a separate gate.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import net from "node:net";
import { isDeepStrictEqual } from "node:util";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { prepare, service } from "../../../tools/registry/config.mjs";
import { createTestState, reuseTestState } from "./test-state.mjs";
const [baseArg, patchArg, regressionArg, outputArg] = process.argv.slice(2);
if (!outputArg)
  throw Error(
    "Usage: upgrade.mjs BASE_PACKAGES PATCH_TGZ REGRESSION_TS EVIDENCE_DIR",
  );
const packages = path.resolve(baseArg),
  patch = path.resolve(patchArg),
  output = path.resolve(outputArg);
fs.mkdirSync(output, { recursive: true });
const require = createRequire(path.join(service, "package.json"));
const password = crypto.randomBytes(32).toString("base64url");
const state = process.env.FOUNDATION_REGISTRY_STATE
  ? reuseTestState(process.env.FOUNDATION_REGISTRY_STATE)
  : createTestState();
fs.chmodSync(state, 0o700);
fs.writeFileSync(
  path.join(state, "htpasswd"),
  `foundation-publisher:${await require("bcryptjs").hash(password, 10)}\n`,
  { mode: 0o600, flag: "wx" },
);
const temp = fs.mkdtempSync(
  path.join(os.tmpdir(), "foundation-registry-upgrade-"),
);
const listener = net.createServer();
await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
const registry = `http://127.0.0.1:${port}`;
const log = fs.openSync(path.join(output, "verdaccio.log"), "w");
const child = spawn(
  process.execPath,
  [
    path.join(service, "node_modules/verdaccio/bin/verdaccio"),
    "--config",
    prepare(state, port),
  ],
  { stdio: ["ignore", log, log] },
);
let token = "";
const report = {
  status: "RUNNING",
  registry,
  state,
  scope:
    "Actual published JS capability repair, one generated app identity; full generated app dependency tree, no native rebuild",
  consumers: [],
  temporaryInputsRemoved: false,
};
const hash = (data) => crypto.createHash("sha256").update(data).digest("hex");
const npmrc = path.join(temp, ".npmrc");
function cmd(name, command, args, cwd = temp, expected = 0) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    timeout: 120000,
    env: {
      ...process.env,
      NPM_CONFIG_USERCONFIG: npmrc,
      NPM_CONFIG_REGISTRY: registry,
      NPM_CONFIG_AUDIT: "false",
      NPM_CONFIG_FUND: "false",
    },
  });
  const text = (result.stdout ?? "") + (result.stderr ?? "");
  fs.writeFileSync(
    path.join(output, name + ".log"),
    token ? text.replaceAll(token, "[REDACTED]") : text,
  );
  if (result.status !== expected)
    throw Error(`${name} exit ${result.status}, expected ${expected}`);
  return text;
}
function sourceHashes(dir) {
  const result = {};
  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (
        ["node_modules", "package.json", "package-lock.json"].includes(
          entry.name,
        )
      )
        continue;
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) walk(file);
      else result[path.relative(dir, file)] = hash(fs.readFileSync(file));
    }
  }
  walk(dir);
  return result;
}
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(registry + "/-/ping")).ok) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const login = await fetch(
    registry + "/-/user/org.couchdb.user:foundation-publisher",
    {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        authorization:
          "Basic " +
          Buffer.from("foundation-publisher:" + password).toString("base64"),
      },
      body: JSON.stringify({ name: "foundation-publisher", password }),
    },
  );
  token = (await login.json()).token;
  if (!login.ok || !token) throw Error("Login failed");
  fs.writeFileSync(
    npmrc,
    `registry=${registry}/\n//127.0.0.1:${port}/:_authToken=${token}\n`,
    { mode: 0o600 },
  );
  for (const file of [
    "foundation-connectivity-0.1.0-next.0.tgz",
    "foundation-native-consumer-0.1.0-next.0.tgz",
  ]) {
    const archive = path.join(packages, file),
      meta = JSON.parse(
        spawnSync("tar", ["-xOf", archive, "package/package.json"], {
          encoding: "utf8",
        }).stdout,
      );
    const existing = await fetch(
      registry + "/" + encodeURIComponent(meta.name) + "/" + meta.version,
      { headers: { authorization: "Bearer " + token } },
    );
    if (existing.ok) {
      const manifest = await existing.json();
      const bytes = Buffer.from(
        await (
          await fetch(manifest.dist.tarball, {
            headers: { authorization: "Bearer " + token },
          })
        ).arrayBuffer(),
      );
      if (hash(bytes) !== hash(fs.readFileSync(archive)))
        throw Error("Existing registry version bytes differ");
    } else
      cmd("publish-" + file, "npm", [
        "publish",
        archive,
        "--tag",
        "next",
        "--ignore-scripts",
      ]);
  }
  const installer = path.join(temp, "installer");
  fs.mkdirSync(installer);
  fs.writeFileSync(
    path.join(installer, "package.json"),
    JSON.stringify({
      private: true,
      dependencies: { "@foundation/native-consumer": "0.1.0-next.0" },
    }),
  );
  cmd("install-generator", "npm", ["install", "--ignore-scripts"], installer);
  const regression = fs
    .readFileSync(path.resolve(regressionArg), "utf8")
    .replace("'./src/index.ts'", "'@foundation/connectivity'");
  if (regression === fs.readFileSync(path.resolve(regressionArg), "utf8"))
    throw Error("Regression import rewrite did not apply");
  report.regressionSourceSha256 = hash(
    fs.readFileSync(path.resolve(regressionArg)),
  );
  report.installedRegressionSha256 = hash(regression);
  const consumers = [];
  for (const suffix of ["A"]) {
    const app = path.join(temp, "UpgradeConsumer" + suffix);
    cmd(
      "generate-" + suffix,
      path.join(installer, "node_modules/.bin/foundation-native-consumer"),
      [
        "--destination",
        app,
        "--name",
        "UpgradeConsumer" + suffix,
        "--application-id",
        "org.example.upgradeconsumer" + suffix.toLowerCase(),
        "--package",
        "0.1.0-next.0",
        "--registry",
        registry,
      ],
    );
    const profile = app;
    fs.writeFileSync(
      path.join(profile, "upgrade-regression.test.ts"),
      regression,
    );
    const before = sourceHashes(app);
    const originalManifest = JSON.parse(
      fs.readFileSync(path.join(app, "package.json")),
    );
    fs.writeFileSync(
      path.join(output, "initial-package.json"),
      JSON.stringify(originalManifest, null, 2),
    );
    cmd(
      "install-base-" + suffix,
      "npm",
      ["install", "--ignore-scripts"],
      profile,
    );
    cmd(
      "red-base-" + suffix,
      process.execPath,
      ["--test", "upgrade-regression.test.ts"],
      profile,
      1,
    );
    fs.copyFileSync(
      path.join(profile, "package-lock.json"),
      path.join(output, "base-" + suffix + "-package-lock.json"),
    );
    consumers.push({ suffix, app, profile, before });
  }
  const existingPatch = await fetch(
    registry + "/@foundation%2fconnectivity/0.1.0-next.1",
    { headers: { authorization: "Bearer " + token } },
  );
  if (existingPatch.ok) {
    const meta = await existingPatch.json();
    const bytes = Buffer.from(
      await (
        await fetch(meta.dist.tarball, {
          headers: { authorization: "Bearer " + token },
        })
      ).arrayBuffer(),
    );
    if (hash(bytes) !== hash(fs.readFileSync(patch)))
      throw Error("Existing patch bytes differ");
  } else
    cmd("publish-patch", "npm", [
      "publish",
      patch,
      "--tag",
      "next",
      "--ignore-scripts",
    ]);
  report.patch = { path: patch, sha256: hash(fs.readFileSync(patch)) };
  for (const { suffix, app, profile, before } of consumers) {
    const phases = [];
    const baseLock = JSON.parse(
      fs.readFileSync(path.join(profile, "package-lock.json")),
    ).packages;
    const initialManifest = JSON.parse(
      fs.readFileSync(path.join(app, "package.json")),
    );
    delete initialManifest.dependencies["@foundation/connectivity"];
    for (const [phase, version, expected] of [
      ["upgrade", "0.1.0-next.1", 0],
      ["rollback", "0.1.0-next.0", 1],
      ["restore", "0.1.0-next.1", 0],
    ]) {
      cmd(
        phase + "-install-" + suffix,
        "npm",
        [
          "install",
          "--save-exact",
          "--ignore-scripts",
          "@foundation/connectivity@" + version,
        ],
        profile,
      );
      cmd(
        phase + "-regression-" + suffix,
        process.execPath,
        ["--test", "upgrade-regression.test.ts"],
        profile,
        expected,
      );
      const currentManifest = JSON.parse(
        fs.readFileSync(path.join(app, "package.json")),
      );
      delete currentManifest.dependencies["@foundation/connectivity"];
      fs.writeFileSync(
        path.join(output, phase + "-manifest-" + suffix + ".json"),
        JSON.stringify(currentManifest, null, 2),
      );
      if (!isDeepStrictEqual(initialManifest, currentManifest)) {
        fs.writeFileSync(
          path.join(output, "unexpected-manifest-diff.json"),
          JSON.stringify({ initialManifest, currentManifest }, null, 2),
        );
        throw Error("Unrelated app manifest changed");
      }
      const lock = JSON.parse(
          fs.readFileSync(path.join(profile, "package-lock.json")),
        ),
        entry = lock.packages["node_modules/@foundation/connectivity"];
      for (const key of new Set([
        ...Object.keys(baseLock),
        ...Object.keys(lock.packages),
      ])) {
        if (
          key !== "" &&
          key !== "node_modules/@foundation/connectivity" &&
          !isDeepStrictEqual(baseLock[key], lock.packages[key])
        )
          throw Error("Unrelated dependency changed: " + key);
      }
      if (
        entry.version !== version ||
        !entry.resolved.startsWith(registry + "/") ||
        entry.link ||
        fs
          .lstatSync(
            path.join(profile, "node_modules/@foundation/connectivity"),
          )
          .isSymbolicLink()
      )
        throw Error("Dependency resolution not actual registry install");
      fs.copyFileSync(
        path.join(profile, "package-lock.json"),
        path.join(output, phase + "-" + suffix + "-package-lock.json"),
      );
      phases.push({
        phase,
        version,
        expectedTestExit: expected,
        lockEntry: entry,
      });
    }
    if (JSON.stringify(before) !== JSON.stringify(sourceHashes(app)))
      throw Error("Generated app source changed");
    report.consumers.push({
      identity: "org.example.upgradeconsumer" + suffix.toLowerCase(),
      appSourceHashes: before,
      appSourceUnchanged: true,
      phases,
      installedProfile:
        "full generated Android/iOS application dependency tree; only Connectivity dependency version and package lock change",
    });
  }
  report.status = "PASSED";
} catch (error) {
  report.status = "FAILED";
  report.error = error.stack;
  process.exitCode = 1;
} finally {
  child.kill("SIGTERM");
  if (child.exitCode === null && child.signalCode === null)
    await new Promise((resolve) => {
      child.once("exit", resolve);
      setTimeout(resolve, 5000).unref();
    });
  if (child.exitCode === null && child.signalCode === null)
    child.kill("SIGKILL");
  fs.closeSync(log);
  fs.rmSync(temp, { recursive: true, force: true });
  fs.rmSync(path.join(state, "htpasswd"), { force: true });
  report.temporaryInputsRemoved = !fs.existsSync(temp);
  report.registryStopped = child.exitCode !== null || child.signalCode !== null;
  fs.writeFileSync(
    path.join(output, "verification.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report, null, 2));
}
