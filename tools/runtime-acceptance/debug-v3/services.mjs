import { isOwnedScopeDirectory } from "./scope.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { randomBytes, createHash } from "node:crypto";
import { canonicalJson } from "@foundation/module-contracts";
import { startConfigDiagnostic } from "../../../packages/tooling/config-diagnostic-server.mjs";
import { createDebugService } from "../../../services/debug-api/service.mjs";
import {
  prepareQualificationIssuer,
  signQualificationArtifact,
  readQualificationArtifact,
  qualificationModuleSelection,
} from "./issuer.mjs";
import { prepareRuntimeRun, loadRuntimeRun } from "./run.mjs";
import { observeSessionHttp } from "./session-http-observer.mjs";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const [phase, rawDirectory, platform, privateDirectory, ...args] =
  process.argv.slice(2);
let runId, snapshotNamespace;
for (const [flag, assign] of [
  [
    "--run",
    (value) => {
      runId = value;
    },
  ],
  [
    "--snapshot-namespace",
    (value) => {
      snapshotNamespace = value;
    },
  ],
]) {
  const at = args.indexOf(flag);
  if (at >= 0) {
    if (at !== args.length - 2 || !args[at + 1])
      throw Error("Qualification option must be one explicit trailing pair");
    assign(args[at + 1]);
    args.splice(at, 2);
  }
}
if (
  !["prepare", "prepare-run", "sign", "serve"].includes(phase) ||
  !rawDirectory ||
  !privateDirectory ||
  (phase === "prepare" && args.length !== 0) ||
  (phase === "sign" && (args.length < 1 || args.length > 2)) ||
  (["prepare-run", "serve"].includes(phase) && args.length > 1) ||
  (runId !== undefined && !["prepare-run", "serve"].includes(phase)) ||
  (phase === "prepare-run" && runId === undefined) ||
  (snapshotNamespace !== undefined && phase !== "prepare")
)
  throw Error(
    "Use prepare scope platform private-dir [--snapshot-namespace same-scope-id] | sign scope platform private-dir actual.apk-or-final.app [moduleIds] | prepare-run scope platform private-dir [moduleIds] --run id | serve scope platform private-dir [moduleIds] [--run id]; moduleIds defaults demo_a or may be demo_a,demo_b",
  );
const directory = fs.realpathSync(rawDirectory);
if (!isOwnedScopeDirectory(root, directory))
  throw Error("Owned qualification directory required");
if (!["android", "ios"].includes(platform))
  throw Error("Explicit platform required");
const policy = path.join(directory, "policy");
const pinned = JSON.parse(
  fs.readFileSync(path.join(directory, "pinned-policy.json"), "utf8"),
);
const appId = pinned[platform].appId;
const issuerOptions = {
  root,
  directory,
  privateDirectory,
  platform,
  ...(snapshotNamespace ? { snapshotNamespace } : {}),
};
if (phase === "prepare") {
  console.log(
    JSON.stringify(prepareQualificationIssuer(issuerOptions), null, 2),
  );
  process.exit(0);
}
if (phase === "sign") {
  console.log(
    JSON.stringify(
      qualificationModuleSelection(args[1]).map((moduleId) =>
        signQualificationArtifact(
          issuerOptions,
          path.resolve(args[0]),
          moduleId,
        ),
      ),
      null,
      2,
    ),
  );
  process.exit(0);
}
// serve only reads the frozen policies, existing issuer and signed snapshot.
// Restart never creates a new signing key or rewrites compiled public trust.
const moduleIds = qualificationModuleSelection(args[0]);
const snapshots = new Map(
  moduleIds.map((id) => [id, readQualificationArtifact(issuerOptions, id)]),
);
if (phase === "prepare-run") {
  const run = prepareRuntimeRun(
    directory,
    platform,
    runId,
    moduleIds,
    snapshots,
  );
  console.log(
    JSON.stringify(
      {
        directory: run.directory,
        fixture: run.fixture,
        runId,
        runtimeId: run.value.runtimeId,
        moduleIds,
      },
      null,
      2,
    ),
  );
  process.exit(0);
}
const selectedRun =
  runId === undefined
    ? undefined
    : loadRuntimeRun(directory, platform, runId, moduleIds, snapshots);
const outputDirectory = selectedRun?.directory ?? directory;
if (
  !selectedRun &&
  fs.existsSync(path.join(directory, "qualification.json")) &&
  JSON.parse(
    fs.readFileSync(path.join(directory, "qualification.json"), "utf8"),
  ).timingOnly === true
)
  throw Error(
    "Timing fixture is immutable; prepare and explicitly select a named service run",
  );
const primary = snapshots.get("demo_a") ?? snapshots.get(moduleIds[0]);
const { manifest, descriptor, publicKey } = primary;
for (const snapshot of snapshots.values())
  if (canonicalJson(snapshot.descriptor) !== canonicalJson(descriptor))
    throw Error("Served modules must match one final APK descriptor");
const envelopeUrl = (moduleId) =>
  `http://127.0.0.1:9200/artifact/${platform}/${moduleId}`;
const moduleUrl = (moduleId) =>
  `http://127.0.0.1:9100/${platform}/${moduleId}/`;
function immutableOutput(file, bytes) {
  if (fs.existsSync(file)) {
    const stat = fs.lstatSync(file);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.uid !== process.getuid() ||
      stat.nlink !== 1 ||
      (stat.mode & 0o777) !== 0o600 ||
      stat.size > 4 * 1024 * 1024
    )
      throw Error("Qualification output permissions/shape differ");
    if (!fs.readFileSync(file).equals(Buffer.from(bytes)))
      throw Error(
        "Existing qualification output differs; inspect it, do not overwrite",
      );
  } else fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
}
const installation = JSON.parse(
  fs.readFileSync(path.join(policy, "installationFixture.json"), "utf8"),
);
installation[platform] = {
  ...installation[platform],
  host: {
    ...installation[platform].host,
    ...descriptor,
    sdkVersion: "1.0.0",
    sdkCapabilities: [],
    modules: {},
  },
};

const requests = [];
const note = (value) => {
  if (selectedRun) {
    const file = path.join(outputDirectory, "requests.ndjson");
    const fd = fs.openSync(
      file,
      fs.constants.O_WRONLY |
        fs.constants.O_APPEND |
        fs.constants.O_CREAT |
        fs.constants.O_NOFOLLOW,
      0o600,
    );
    try {
      const stat = fs.fstatSync(fd);
      if (
        !stat.isFile() ||
        stat.uid !== process.getuid() ||
        stat.nlink !== 1 ||
        (stat.mode & 0o777) !== 0o600
      )
        throw Error("Owned append-only run observation file required");
      fs.writeSync(fd, JSON.stringify({ ...value, at: Date.now() }) + "\n");
    } finally {
      fs.closeSync(fd);
    }
    return;
  }
  requests.push({ ...value, at: Date.now() });
  fs.writeFileSync(
    path.join(outputDirectory, "requests.json"),
    JSON.stringify(requests, null, 2) + "\n",
  );
};
const listen = (server, port) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
let config, debug;
const artifact = createServer((req, res) => {
  note({
    service: "artifact",
    method: req.method,
    path: new URL(req.url, "http://127.0.0.1:9200").pathname,
  });
  const moduleId =
    req.url === "/artifact/" + platform
      ? primary.manifest.moduleId
      : moduleIds.find((id) => req.url === `/artifact/${platform}/${id}`);
  const selected = moduleId ? snapshots.get(moduleId) : undefined;
  if (req.method !== "GET" || !selected) {
    res.writeHead(404);
    res.end();
    return;
  }
  const bytes = Buffer.from(JSON.stringify(selected.envelope));
  res.writeHead(200, {
    "content-type": "application/json",
    "content-length": bytes.length,
    "cache-control": "no-store",
  });
  res.end(bytes);
});
const modules = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1:9100");
    note({ service: "module", method: req.method, path: url.pathname });
    if (url.pathname === "/slow.bin") {
      const timer = setTimeout(() => {
        if (!res.destroyed) {
          res.writeHead(200, { "content-length": 16384 });
          res.end(Buffer.alloc(16384, 37));
        }
      }, 5000);
      res.once("close", () => {
        clearTimeout(timer);
        note({ service: "module", path: "/slow.bin", closed: true });
      });
      return;
    }
    const parts = url.pathname.slice(1).split("/").map(decodeURIComponent);
    if (
      req.method !== "GET" ||
      parts.some(
        (p) =>
          !/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(p) || p === "." || p === "..",
      ) ||
      parts.length < 3 ||
      parts[0] !== platform ||
      !snapshots.has(parts[1])
    )
      throw Error("route");
    const selected = snapshots.get(parts[1]);
    if (
      !selected.manifest.files.some(
        (file) => file.path === parts.slice(2).join("/"),
      )
    )
      throw Error("unsigned file");
    const base = selected.moduleRoot;
    const file = fs.realpathSync(path.join(base, ...parts.slice(2)));
    if (!file.startsWith(base + path.sep)) throw Error("root");
    const stat = fs.statSync(file);
    if (!stat.isFile()) throw Error("file");
    res.writeHead(200, {
      "content-length": stat.size,
      "cache-control": "no-store",
    });
    await pipeline(createReadStream(file), res);
  } catch {
    if (!res.headersSent) {
      res.writeHead(404);
      res.end();
    } else res.destroy();
  }
});
try {
  config = await startConfigDiagnostic({
    directory: path.join(privateDirectory, "config"),
    fixturePath: path.join(policy, "configFixture.json"),
    installations: { [platform]: installation[platform] },
    readOnlyFixture: true,
  });
  await listen(artifact, 9200);
  await listen(modules, 9100);
  const adminToken = randomBytes(32).toString("hex");
  debug = createDebugService({
    adminToken,
    publicOrigin: "http://127.0.0.1:9300",
    allowHttp: true,
    allowedOrigins: ["http://127.0.0.1:9200", "http://127.0.0.1:9100"],
    hosts: [
      { appId, platform, runtimeId: manifest.runtimeId, sdkVersion: "1.0.0" },
    ],
    databasePath: path.join(privateDirectory, "sessions.sqlite"),
  });
  if (selectedRun?.value.debugFlowObserver === true)
    observeSessionHttp(debug.server, { enabled: true, record: note });
  await listen(debug.server, 9300);
  const ready = [];
  for (const moduleId of moduleIds) {
    const snapshot = snapshots.get(moduleId),
      manifest = snapshot.manifest;
    const sessionFile = path.join(outputDirectory, `session-${moduleId}.json`);
    let session;
    if (fs.existsSync(sessionFile)) {
      session = JSON.parse(fs.readFileSync(sessionFile, "utf8"));
      const saved = session.session;
      if (
        saved.appId !== appId ||
        saved.platform !== platform ||
        saved.runtimeId !== manifest.runtimeId ||
        saved.moduleId !== moduleId ||
        saved.artifactManifestUrl !== envelopeUrl(moduleId) ||
        saved.expiresAt <= Date.now()
      )
        throw Error(
          "Saved qualification session is stale; never replace an unknown/expired session silently",
        );
      const url = new URL(session.sessionUrl);
      if (
        url.origin !== "http://127.0.0.1:9300" ||
        url.pathname !== "/v1/sessions/" + saved.sessionId
      )
        throw Error("Saved session endpoint mismatch");
      const response = await fetch(session.sessionUrl, {
        signal: AbortSignal.timeout(10000),
      });
      if (
        !response.ok ||
        canonicalJson(await response.json()) !== canonicalJson(saved)
      )
        throw Error(
          "Saved session no longer exists in the private debug database",
        );
    } else {
      const response = await fetch("http://127.0.0.1:9300/v1/sessions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + adminToken,
        },
        body: JSON.stringify({
          mode: "bundle",
          appId,
          platform,
          runtimeId: manifest.runtimeId,
          moduleId,
          sdkVersionRange: "^1.0.0",
          entryRoute: "App",
          artifactManifestUrl: envelopeUrl(moduleId),
          ttlMs: 3600000,
        }),
      });
      if (!response.ok)
        throw Error("Debug fixture session HTTP " + response.status);
      session = await response.json();
      immutableOutput(sessionFile, JSON.stringify(session, null, 2) + "\n");
    }
    const qrFile = path.join(outputDirectory, `qr-${moduleId}.png`);
    immutableOutput(qrFile, Buffer.from(session.qrPngBase64, "base64"));
    const qualificationFile = path.join(
      outputDirectory,
      `qualification-${moduleId}.json`,
    );
    const previous = fs.existsSync(qualificationFile)
      ? JSON.parse(fs.readFileSync(qualificationFile, "utf8"))
      : null;
    const fixture = {
      formatVersion: 1,
      appId,
      platform,
      runId:
        selectedRun?.value.runId ?? previous?.runId ?? Date.now().toString(36),
      sessionId: session.session.sessionId,
      moduleId,
      artifactId: manifest.artifactId,
      entry: manifest.entry,
      slowUrl: "http://127.0.0.1:9100/slow.bin",
      runtimeId: manifest.runtimeId,
    };
    immutableOutput(qualificationFile, JSON.stringify(fixture, null, 2) + "\n");
    if (moduleId === primary.manifest.moduleId) {
      // Retain the existing default-A UI/probe files without erasing prior runs.
      immutableOutput(
        path.join(outputDirectory, "session.json"),
        JSON.stringify(session, null, 2) + "\n",
      );
      immutableOutput(
        path.join(outputDirectory, "qr.png"),
        Buffer.from(session.qrPngBase64, "base64"),
      );
      immutableOutput(
        path.join(outputDirectory, "qualification.json"),
        JSON.stringify(fixture, null, 2) + "\n",
      );
    }
    ready.push({
      ...fixture,
      envelopeUrl: envelopeUrl(moduleId),
      baseUrl: moduleUrl(moduleId),
      sessionFile: path.basename(sessionFile),
      qrFile: path.basename(qrFile),
    });
  }
  immutableOutput(
    path.join(outputDirectory, "services-ready.json"),
    JSON.stringify(
      {
        ready: true,
        entryFixture: selectedRun
          ? `runs/${runId}/entry.json`
          : "qualification.json",
        ...ready.find((item) => item.moduleId === primary.manifest.moduleId),
        modules: ready,
        publicKeySHA256: createHash("sha256").update(publicKey).digest("hex"),
        artifactPublicSpkiSHA256: primary.binding.artifactPublicSpkiSHA256,
      },
      null,
      2,
    ) + "\n",
  );
  console.log("Debug V3 qualification loopback services ready");
} catch (error) {
  await config?.close();
  await debug?.close();
  artifact.close();
  modules.close();
  throw error;
}
let closing = false;
const close = async () => {
  if (closing) return;
  closing = true;
  await Promise.allSettled([
    config.close(),
    debug.close(),
    new Promise((r) => artifact.close(r)),
    new Promise((r) => modules.close(r)),
  ]);
  process.exit(0);
};
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => void close());
