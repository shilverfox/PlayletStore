import { isOwnedScopeDirectory } from "./scope.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { readNativeRuntimeCompatibility } from "@foundation/app-info";
import { diagnosticDeclaration } from "../../../packages/tooling/config-diagnostic-server.mjs";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const directory = fs.realpathSync(process.argv[2] ?? "");
const pid = process.argv[3];
if (!isOwnedScopeDirectory(root, directory) || !/^[1-9][0-9]*$/.test(pid ?? ""))
  throw Error("Owned directory and service PID required");
const command = execFileSync("ps", ["-p", pid, "-o", "command="], {
  encoding: "utf8",
});
const cwd = execFileSync("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"], {
  encoding: "utf8",
});
if (
  !cwd.split("\n").includes("n" + root) ||
  ![directory, path.relative(root, directory)].some(
    (value) =>
      command.trim() ===
      "node tools/runtime-acceptance/debug-v3/services.mjs " +
        value +
        " android",
  )
)
  throw Error("Service process is not this owned Android scope");
const names = execFileSync("lsof", ["-a", "-p", pid, "-Fn"], {
  encoding: "utf8",
}).split("\n");
const roots = [
  ...new Set(
    names.flatMap((name) => {
      const match =
        /^n(.*\/foundation-debug-v3-services-[^/]+)\/config\/data\/config\.sqlite$/.exec(
          name,
        );
      return match ? [match[1]] : [];
    }),
  ),
];
if (roots.length !== 1)
  throw Error("Unique live owned config database required");
const privateDirectory = path.join(roots[0], "config");
const stat = fs.lstatSync(privateDirectory);
if (
  !stat.isDirectory() ||
  stat.isSymbolicLink() ||
  stat.uid !== process.getuid() ||
  stat.mode & 0o077
)
  throw Error("Private service directory rejected");
function privateRead(name) {
  const file = path.join(privateDirectory, name),
    s = fs.lstatSync(file);
  if (
    !s.isFile() ||
    s.isSymbolicLink() ||
    s.uid !== process.getuid() ||
    s.mode & 0o077 ||
    s.size > 65536
  )
    throw Error("Private service input rejected");
  return fs.readFileSync(file, "utf8");
}
const access = JSON.parse(privateRead("access.json"));
const fixture = JSON.parse(
  fs.readFileSync(path.join(directory, "policy/configFixture.json"), "utf8"),
);
if (
  access.origin !== "http://127.0.0.1:9800" ||
  ["appId", "environment", "channel"].some(
    (k) => access[k] !== fixture.scope[k],
  )
)
  throw Error("Owned config scope differs");
const descriptor = await readNativeRuntimeCompatibility(
  {
    getRuntimeCompatibility: async () =>
      JSON.parse(
        fs.readFileSync(
          path.join(directory, "native-runtime-fullreply.json"),
          "utf8",
        ),
      ),
  },
  "android",
);
const report = path.join(
  directory,
  "config-target-" + descriptor.runtimeId.split(":").at(-1) + ".json",
);
if (fs.existsSync(report))
  throw Error(
    "Target report already exists; inspect it instead of republishing",
  );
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
    },
    null,
    2,
  ) + "\n",
  { flag: "wx" },
);
console.log(report);
