import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
const [pid, output] = process.argv.slice(2);
if (!/^[1-9][0-9]*$/.test(pid ?? "") || !path.isAbsolute(output ?? ""))
  throw Error("Explicit owned service PID and report path required");
const command = execFileSync("ps", ["-p", pid, "-o", "command="], {
  encoding: "utf8",
}).trim();
if (
  command !==
  "node tools/runtime-acceptance/debug-v3/services.mjs artifacts/foundation-v2/debug-v3-qualification/android-r3 android"
)
  throw Error("This audit only owns the pre-cleanup R3 test issuer");
const names = execFileSync("lsof", ["-a", "-p", pid, "-Fn"], {
  encoding: "utf8",
}).split("\n");
const roots = [
  ...new Set(
    names.flatMap((name) => {
      const m =
        /^n(.*\/foundation-debug-v3-services-[^/]+)\/config\/data\/config\.sqlite$/.exec(
          name,
        );
      return m ? [m[1]] : [];
    }),
  ),
];
if (roots.length !== 1)
  throw Error("Unique live private issuer database required");
const directory = path.join(roots[0], "config");
for (const base of [directory, path.join(directory, "data")]) {
  const stat = fs.lstatSync(base);
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== process.getuid() ||
    stat.mode & 0o077
  )
    throw Error("Private issuer ancestor rejected");
}
const inventory = [
  "bootstrap-token",
  "signing-key.pem",
  "access.json",
  "data/config.sqlite",
  "data/config.sqlite-wal",
].map((name) => {
  const file = path.join(directory, name),
    s = fs.lstatSync(file);
  if (
    !s.isFile() ||
    s.isSymbolicLink() ||
    s.uid !== process.getuid() ||
    s.nlink !== 1 ||
    (!name.startsWith("data/") && s.mode & 0o077)
  )
    throw Error("Private issuer file missing, unlinked or permissions changed");
  return {
    name,
    exists: true,
    bytes: s.size,
    uid: s.uid,
    mode: (s.mode & 0o777).toString(8),
    links: s.nlink,
  };
});
const token = fs.readFileSync(path.join(directory, "bootstrap-token"), "utf8");
const access = JSON.parse(
  fs.readFileSync(path.join(directory, "access.json"), "utf8"),
);
if (
  access.origin !== "http://127.0.0.1:9800" ||
  access.appId !== "foundation-diagnostic"
)
  throw Error("Unexpected issuer scope");
const db = new DatabaseSync(path.join(directory, "data/config.sqlite"), {
  readOnly: true,
});
const targets = db
  .prepare(
    "SELECT platform,runtime FROM targets WHERE app=? ORDER BY platform,runtime",
  )
  .all(access.appId);
db.close();
const publicTargets = [];
for (const t of targets) {
  const query = new URLSearchParams({
    platform: t.platform,
    runtimeId: t.runtime,
  });
  const response = await fetch(
    access.origin + "/v1/apps/" + access.appId + "/targets?" + query,
    {
      headers: { authorization: "Bearer " + token },
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!response.ok) throw Error("Live target management API failed");
  const target = await response.json();
  const base =
    "/v1/apps/" +
    access.appId +
    "/environments/" +
    access.environment +
    "/channels/" +
    access.channel;
  const history = await fetch(
    access.origin + base + "/configs/history?" + query,
    {
      headers: { authorization: "Bearer " + access.token },
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!history.ok) throw Error("Live signed-config management API failed");
  publicTargets.push({ target, publicHistory: await history.json() });
}
fs.writeFileSync(
  output,
  JSON.stringify(
    {
      formatVersion: 1,
      purpose:
        "new read-only audit of surviving pre-cleanup owned issuer; not historical build evidence",
      servicePID: Number(pid),
      privatePathHash: createHash("sha256").update(directory).digest("hex"),
      inventory,
      targets: publicTargets,
      privateKeyReadOrExported: false,
      candidateKeysTouched: false,
      oldArtifactOutputDirectoryMissing: true,
      artifactAndModuleEndpointsNotClaimedHealthy: true,
    },
    null,
    2,
  ) + "\n",
  { flag: "wx" },
);
console.log(output);
