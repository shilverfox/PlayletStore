import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { service, prepare } from "../../../tools/registry/config.mjs";
import { createTestState } from "./test-state.mjs";
import {
  verifyNodeConsumers,
  parseConsumerProfile,
} from "./node-consumers.mjs";
import { readCatalog } from "../../../tools/delivery/catalog.mjs";
const require = createRequire(path.join(service, "package.json"));
const bcrypt = require("bcryptjs");
const [packagesArg, outputArg, ...profileArgs] = process.argv.slice(2);
const { nodeConsumers, minimalSession, minimalBoot } =
  parseConsumerProfile(profileArgs);
if (!packagesArg || !outputArg)
  throw Error(
    "Usage: node tests/consumers/registry/verify.mjs PACKAGES_DIR EVIDENCE_DIR [--node-consumers | --minimal-session-consumers | --minimal-boot-consumers]",
  );
const packages = path.resolve(packagesArg),
  output = path.resolve(outputArg);
fs.mkdirSync(output, { recursive: true });
const scratch = fs.mkdtempSync(
  path.join(os.tmpdir(), "foundation-registry-consumers-"),
);
const state = createTestState();
fs.chmodSync(state, 0o700);
const password = crypto.randomBytes(32).toString("base64url");
fs.writeFileSync(
  path.join(state, "htpasswd"),
  `foundation-publisher:${await bcrypt.hash(password, 10)}\n`,
  { mode: 0o600 },
);
const server = net.createServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
await new Promise((resolve) => server.close(resolve));
const registry = `http://127.0.0.1:${port}`;
const config = prepare(state, port);
const log = fs.openSync(path.join(output, "verdaccio.log"), "w");
const child = spawn(
  process.execPath,
  [
    path.join(service, "node_modules/verdaccio/bin/verdaccio"),
    "--config",
    config,
  ],
  { stdio: ["ignore", log, log] },
);
const report = {
  status: "RUNNING",
  registry,
  verdaccio: "6.10.7",
  node: process.version,
  state,
  packages: [],
  consumers: [],
  http: [],
  limitations: [
    "Local loopback only; no production TLS, remote runner, native rebuild or device runtime acceptance",
  ],
  temporaryConsumersRemoved: false,
};
let token;
const npmrc = path.join(scratch, ".npmrc");
async function request(method, route, body, authorized = false) {
  const response = await fetch(registry + route, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(authorized ? { authorization: `Bearer ${token}` } : {}),
      ...(route === "/-/user/org.couchdb.user:foundation-publisher"
        ? {
            authorization:
              "Basic " +
              Buffer.from("foundation-publisher:" + password).toString(
                "base64",
              ),
          }
        : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  // Log status and public errors only. Successful authentication body contains a token.
  report.http.push({
    method,
    route,
    status: response.status,
    ...(!response.ok ? { body: text } : {}),
  });
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { response, data };
}
function run(name, args, cwd = scratch, { auth = true } = {}) {
  const result = spawnSync("npm", args, {
    cwd,
    encoding: "utf8",
    timeout: 600000,
    env: {
      ...process.env,
      NPM_CONFIG_USERCONFIG: auth
        ? npmrc
        : path.join(scratch, "anonymous.npmrc"),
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
  if (result.status !== 0)
    throw Error(`${name} failed (${result.status}): ${text.slice(-1500)}`);
  return result.stdout;
}
try {
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw Error("Verdaccio exited during startup");
    try {
      if ((await fetch(registry + "/-/ping")).ok) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const anon = await request("PUT", "/@foundation%2fanonymous-denial", {
    name: "@foundation/anonymous-denial",
    versions: {},
  });
  if (![401, 403].includes(anon.response.status))
    throw Error("Anonymous write was not rejected");
  const login = await request(
    "PUT",
    "/-/user/org.couchdb.user:foundation-publisher",
    { name: "foundation-publisher", password },
  );
  if (!login.response.ok || !login.data.token)
    throw Error("Publisher authentication failed");
  token = login.data.token;
  fs.writeFileSync(
    npmrc,
    `registry=${registry}/\n//127.0.0.1:${port}/:_authToken=${token}\n`,
    { mode: 0o600 },
  );
  const signup = await request(
    "PUT",
    "/-/user/org.couchdb.user:unexpected-user",
    { name: "unexpected-user", password },
  );
  if (![401, 403, 409].includes(signup.response.status))
    throw Error("Self registration was not rejected");
  const tooLarge = await request(
    "PUT",
    "/@foundation%2foversize-denial",
    { padding: "x".repeat(21 * 1024 * 1024) },
    true,
  );
  if (tooLarge.response.status !== 413)
    throw Error("Oversized authenticated request was not bounded");
  const missingInternal = await request(
    "GET",
    "/@foundation%2fmissing-internal-verification-package",
    undefined,
    true,
  );
  if (missingInternal.response.status !== 404)
    throw Error("Missing internal package did not fail closed");
  const names = fs
    .readdirSync(packages)
    .filter((name) => name.endsWith(".tgz"))
    .sort();
  for (const [index, name] of names.entries()) {
    const archive = path.join(packages, name);
    const packed = spawnSync("tar", ["-xOf", archive, "package/package.json"], {
      encoding: "utf8",
    });
    if (packed.status !== 0) throw Error("Cannot read package metadata");
    const metadata = JSON.parse(packed.stdout);
    run(`publish-${index}`, [
      "publish",
      archive,
      "--registry",
      registry,
      "--tag",
      "next",
      "--ignore-scripts",
    ]);
    const result = await request(
      "GET",
      "/" + encodeURIComponent(metadata.name),
      undefined,
      true,
    );
    const version = result.data?.versions?.[metadata.version];
    if (!version || !result.response.ok)
      throw Error("Published version absent");
    const downloaded = await fetch(version.dist.tarball, {
      headers: { authorization: `Bearer ${token}` },
    });
    const buffer = Buffer.from(await downloaded.arrayBuffer());
    const hash = (data) =>
      crypto.createHash("sha256").update(data).digest("hex");
    const expected = hash(fs.readFileSync(archive));
    if (!downloaded.ok || hash(buffer) !== expected)
      throw Error("Registry readback bytes differ");
    report.packages.push({
      name: metadata.name,
      version: metadata.version,
      sha256: expected,
      integrity:
        "sha512-" + crypto.createHash("sha512").update(buffer).digest("base64"),
      readbackStatus: downloaded.status,
      bytes: buffer.length,
      source: archive,
    });
  }
  const expectedIdentities = readCatalog()
    .packages.map((item) => `${item.name}@${item.manifest.version}`)
    .sort();
  if (
    JSON.stringify(
      report.packages.map((item) => `${item.name}@${item.version}`).sort(),
    ) !== JSON.stringify(expectedIdentities)
  )
    throw Error(
      "Registry packages must exactly match the versioned delivery catalog",
    );
  if (nodeConsumers) {
    report.consumers = verifyNodeConsumers({
      scratch,
      output,
      registry,
      packages: report.packages,
      minimalSession,
      minimalBoot,
      run,
    });
  } else {
    const version = report.packages.find(
      (p) => p.name === "@foundation/native-consumer",
    )?.version;
    if (!version) throw Error("Native consumer generator package required");
    const installer = path.join(scratch, "installer");
    fs.mkdirSync(installer);
    fs.writeFileSync(
      path.join(installer, "package.json"),
      JSON.stringify({
        name: "registry-generator-installer",
        private: true,
        dependencies: { "@foundation/native-consumer": version },
      }),
    );
    run(
      "generator-install",
      ["install", "--ignore-scripts", "--no-audit", "--no-fund"],
      installer,
    );
    for (const suffix of ["A", "B"]) {
      const destination = path.join(scratch, "Consumer" + suffix);
      const generated = spawnSync(
        path.join(installer, "node_modules/.bin/foundation-native-consumer"),
        [
          "--destination",
          destination,
          "--name",
          "Consumer" + suffix,
          "--application-id",
          "org.example.registryconsumer" + suffix.toLowerCase(),
          "--package",
          report.packages.find((p) => p.name === "@foundation/connectivity")
            .version,
          "--registry",
          registry,
        ],
        { encoding: "utf8" },
      );
      fs.writeFileSync(
        path.join(output, "generate-" + suffix + ".log"),
        (generated.stdout ?? "") + (generated.stderr ?? ""),
      );
      if (generated.status !== 0) throw Error("Installed generator failed");
      // Exercise every frozen package, including native-network's public runtime dependency.
      const appManifestPath = path.join(destination, "package.json");
      const appManifest = JSON.parse(fs.readFileSync(appManifestPath));
      for (const item of report.packages)
        appManifest.dependencies[item.name] = item.version;
      fs.writeFileSync(
        appManifestPath,
        JSON.stringify(appManifest, null, 2) + "\n",
      );
      run(
        "consumer-install-" + suffix,
        ["install", "--ignore-scripts", "--no-audit", "--no-fund"],
        destination,
      );
      const lock = JSON.parse(
        fs.readFileSync(path.join(destination, "package-lock.json")),
      );
      const entry = lock.packages["node_modules/@foundation/connectivity"];
      if (!entry?.resolved?.startsWith(registry + "/") || entry.link)
        throw Error("Consumer did not install Connectivity from registry");
      const installedPackages = {};
      for (const item of report.packages) {
        const installed = lock.packages["node_modules/" + item.name];
        if (
          !installed ||
          installed.version !== item.version ||
          !installed.resolved?.startsWith(registry + "/") ||
          installed.link ||
          fs
            .lstatSync(path.join(destination, "node_modules", item.name))
            .isSymbolicLink()
        )
          throw Error(
            "Not an exact installed registry dependency: " + item.name,
          );
        installedPackages[item.name] = installed;
      }
      const needsZod = report.packages.some(
        (item) => item.name === "@foundation/native-network",
      );
      const zod = lock.packages["node_modules/zod"];
      if (
        needsZod &&
        (zod?.version !== "4.3.6" ||
          !zod.resolved?.startsWith(registry + "/zod/-/"))
      )
        throw Error(
          "Zod must be installed through this registry public npmjs uplink",
        );
      for (const [name, entry] of Object.entries(lock.packages))
        if (entry.link) throw Error("Unexpected workspace link: " + name);
      for (const name of ["@foundation/connectivity"])
        if (
          fs
            .lstatSync(path.join(destination, "node_modules", name))
            .isSymbolicLink()
        )
          throw Error("Unexpected symlink");
      run("consumer-contract-" + suffix, ["run", "test:contract"], destination);
      fs.copyFileSync(
        path.join(destination, "package-lock.json"),
        path.join(output, "consumer-" + suffix + "-package-lock.json"),
      );
      report.consumers.push({
        identity: "org.example.registryconsumer" + suffix.toLowerCase(),
        platforms: ["android", "ios"],
        connectivity: entry,
        installedPackages,
        ...(needsZod
          ? {
              publicRuntimeDependency: {
                name: "zod",
                ...zod,
                providedBy: "Verdaccio npmjs uplink",
              },
            }
          : {}),
        workspaceLinks: false,
        generatedByInstalledRegistryBin: true,
        dependenciesInstalled: true,
        mockContractPassed: true,
        nativeRebuilt: false,
      });
    }
  }
  report.status = "PASSED";
} catch (error) {
  report.status = "FAILED";
  report.error = error.stack;
  process.exitCode = 1;
} finally {
  child.kill("SIGTERM");
  if (child.exitCode === null)
    await new Promise((resolve) => {
      child.once("exit", resolve);
      setTimeout(resolve, 5000).unref();
    });
  if (child.exitCode === null) child.kill("SIGKILL");
  fs.closeSync(log);
  fs.rmSync(scratch, { recursive: true, force: true });
  report.temporaryConsumersRemoved = !fs.existsSync(scratch);
  report.registryStopped = child.exitCode !== null || child.signalCode !== null;
  // Remove this isolated publisher and the fresh test state; operator services are never used.
  fs.rmSync(path.join(state, "htpasswd"), { force: true });
  report.testPublisherRemoved = true;
  // This verification owns a fresh test-only state, never an operator's persistent service.
  fs.rmSync(state, { recursive: true, force: true });
  report.temporaryStateRemoved = !fs.existsSync(state);
  fs.writeFileSync(
    path.join(output, "verification.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report, null, 2));
}
