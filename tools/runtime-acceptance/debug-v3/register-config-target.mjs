import { isOwnedScopeDirectory } from "./scope.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import { canonical, envelope } from "@foundation/config/schema";
import { diagnosticDeclaration } from "../../../packages/tooling/config-diagnostic-server.mjs";
import {
  loadQualificationIssuer,
  readQualificationNativeResources,
  qualificationModuleSelection,
} from "./issuer.mjs";
import { runDirectory } from "./run.mjs";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const [rawDirectory, pid, rawPrivateDirectory, rawNativeArtifact, ...flags] =
  process.argv.slice(2);
if (
  !rawDirectory ||
  !rawPrivateDirectory ||
  !rawNativeArtifact ||
  !/^[1-9][0-9]*$/.test(pid ?? "") ||
  (flags.length !== 0 && (flags.length !== 2 || flags[0] !== "--run"))
)
  throw Error(
    "Use register-config-target scope service-pid existing-private-issuer final.apk [--run id]",
  );
const directory = fs.realpathSync(rawDirectory),
  privateRoot = fs.realpathSync(rawPrivateDirectory);
if (!isOwnedScopeDirectory(root, directory))
  throw Error("Owned Android scope required");
const platform = "android",
  runId = flags[1];
const output = runId === undefined ? directory : runDirectory(directory, runId);
const issuer = loadQualificationIssuer({
  root,
  directory,
  privateDirectory: privateRoot,
  platform,
});
const command = execFileSync("ps", ["-p", pid, "-o", "command="], {
  encoding: "utf8",
})
  .trim()
  .split(/\s+/);
const cwd = execFileSync("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"], {
  encoding: "utf8",
});
const selectedCommand = command.slice(1);
if (
  !cwd.split("\n").includes("n" + root) ||
  path.basename(command[0]) !== "node" ||
  path.resolve(root, selectedCommand[0] ?? "") !==
    path.join(root, "tools/runtime-acceptance/debug-v3/services.mjs") ||
  selectedCommand[1] !== "serve" ||
  path.resolve(root, selectedCommand[2] ?? "") !== directory ||
  selectedCommand[3] !== platform ||
  path.resolve(root, selectedCommand[4] ?? "") !== privateRoot
)
  throw Error(
    "Service process is not the exact owned scope/issuer serve phase",
  );
const rest = selectedCommand.slice(5);
const selection =
  rest[0] && rest[0] !== "--run"
    ? qualificationModuleSelection(rest.shift())
    : ["demo_a"];
if (canonical(rest) !== canonical(runId === undefined ? [] : ["--run", runId]))
  throw Error("Service run selection differs");
const privateDirectory = path.join(privateRoot, "config");
const names = execFileSync("lsof", ["-a", "-p", pid, "-Fn"], {
  encoding: "utf8",
}).split("\n");
if (!names.includes("n" + path.join(privateDirectory, "data/config.sqlite")))
  throw Error("Exact live owned persistent config database required");
function privateRead(name) {
  const file = path.join(privateDirectory, name),
    stat = fs.lstatSync(file);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.uid !== process.getuid() ||
    stat.nlink !== 1 ||
    (stat.mode & 0o777) !== 0o600 ||
    stat.size > 65536
  )
    throw Error("Private service input rejected");
  return fs.readFileSync(file, "utf8");
}
const access = JSON.parse(privateRead("access.json"));
const fixture = JSON.parse(
  fs.readFileSync(path.join(directory, "policy/configFixture.json"), "utf8"),
);
if (
  fixture.enabled !== true ||
  access.origin !== "http://127.0.0.1:9800" ||
  ["appId", "environment", "channel"].some(
    (k) => access[k] !== fixture.scope[k],
  )
)
  throw Error("Actual compiled configuration scope/gate differs");
const nativeArtifact = path.resolve(rawNativeArtifact),
  actual = readQualificationNativeResources(platform, nativeArtifact);
const buildResult = JSON.parse(
  fs.readFileSync(path.join(directory, "apk-build-result.json"), "utf8"),
);
const descriptor = JSON.parse(
  actual.resources["native-runtime-compatibility.json"],
);
if (
  actual.identity.apkSHA256 !== buildResult.apk.sha256 ||
  canonical(descriptor) !== canonical(buildResult.runtime) ||
  Object.entries(issuer.binding.policy).some(
    ([name, sha]) =>
      createHash("sha256").update(actual.resources[name]).digest("hex") !== sha,
  )
)
  throw Error(
    "Final APK resources differ from actual verified build and prepared policies",
  );
const report = path.join(
  output,
  "config-target-" + descriptor.runtimeId.split(":").at(-1) + ".json",
);
if (fs.existsSync(report))
  throw Error("Target report exists; inspect instead of silently republishing");
async function request(token, route, body) {
  const response = await fetch(access.origin + route, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10000),
  });
  const value = await response.json();
  if (!response.ok)
    throw Object.assign(Error("Owned config API rejected operation"), {
      code: value.error,
      status: response.status,
    });
  return value;
}
const app = encodeURIComponent(access.appId),
  base = `/v1/apps/${app}/environments/${encodeURIComponent(access.environment)}/channels/${encodeURIComponent(access.channel)}`;
const query = new URLSearchParams({
  platform: "android",
  runtimeId: descriptor.runtimeId,
});
const bootstrap = privateRead("bootstrap-token");
let target;
try {
  target = await request(bootstrap, `/v1/apps/${app}/targets?${query}`);
} catch (e) {
  if (e.status !== 404) throw e;
  await request(bootstrap, `/v1/apps/${app}/targets`, {
    platform: "android",
    runtimeId: descriptor.runtimeId,
    declaration: diagnosticDeclaration,
  });
  target = await request(bootstrap, `/v1/apps/${app}/targets?${query}`);
}
// The service declaration is immutable; never adopt a conflicting target.
if (
  JSON.stringify(target.declaration) !==
  JSON.stringify(JSON.parse(JSON.stringify(diagnosticDeclaration)))
) {
  const deep = (v) =>
    Array.isArray(v)
      ? v.map(deep)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, deep(v[k])]),
          )
        : v;
  if (
    JSON.stringify(deep(target.declaration)) !==
    JSON.stringify(deep(diagnosticDeclaration))
  )
    throw Error("Immutable declaration differs");
}
const history = await request(access.token, base + "/configs/history?" + query),
  last = history.configs[0];
let revision = last?.revision;
if (!last || last.expires <= Date.now()) {
  const created = await request(access.token, base + "/configs", {
    platform: "android",
    runtimeId: descriptor.runtimeId,
    expectedRevision: revision ?? 0,
    ttlMs: 3600000,
    features: { diagnosticBanner: true, density: "normal" },
    disabledModules: [],
  });
  revision = created.revision;
}
// Provision a real audience client credential and verify the actual served
// envelope without printing or persisting its bearer credential.
const provision = await fetch(fixture.provisionUrl, {
  signal: AbortSignal.timeout(10000),
});
if (!provision.ok) throw Error("Actual client provision endpoint refused");
const credential = await provision.json();
if (
  credential.audienceId !== fixture.audienceId ||
  typeof credential.token !== "string"
)
  throw Error("Client audience differs");
const signedRaw = await request(
  credential.token,
  base + "/configs/current?" + query,
);
const declarationSha256 = createHash("sha256")
  .update(canonical(diagnosticDeclaration))
  .digest("hex");
const signed = envelope(
  signedRaw,
  diagnosticDeclaration,
  {
    ...fixture.scope,
    audienceId: fixture.audienceId,
    platform,
    runtimeId: descriptor.runtimeId,
  },
  declarationSha256,
  86400000,
  Date.now(),
);
const publicKey = fixture.publicKeys[signed.signature.keyId];
if (
  !publicKey ||
  !verify(
    "sha256",
    Buffer.from(canonical(signed.payload)),
    createPublicKey({
      key: Buffer.from(publicKey, "base64"),
      type: "spki",
      format: "der",
    }),
    Buffer.from(signed.signature.value, "base64"),
  )
)
  throw Error("Actual served configuration signature rejected");
fs.writeFileSync(
  report,
  JSON.stringify(
    {
      formatVersion: 1,
      purpose:
        "owned dev config target using installed APK descriptor and existing signing service; no SDK qualification",
      runtimeId: descriptor.runtimeId,
      platform: "android",
      scope: fixture.scope,
      revision,
      compiledPublicKeysUnchanged: true,
      privateKeyExported: false,
      runId: runId ?? null,
      modules: selection,
      finalApkSHA256: actual.identity.apkSHA256,
      actualSignedEnvelopeVerified: true,
      signedEnvelope: signed,
      clientCredentialPrintedOrPersisted: false,
    },
    null,
    2,
  ) + "\n",
  { flag: "wx" },
);
console.log(report);
