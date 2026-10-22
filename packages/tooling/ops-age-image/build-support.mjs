import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rootCertificates } from "node:tls";
import { createHash, X509Certificate } from "node:crypto";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const inputs = JSON.parse(
  fs.readFileSync(path.join(here, "inputs.json"), "utf8"),
);
export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export function validateRelative(p) {
  assert.ok(
    typeof p === "string" &&
      p.length < 512 &&
      !path.isAbsolute(p) &&
      !p.includes("\\") &&
      !p.split("/").some((x) => !x || x === "." || x === "..") &&
      !/[\x00-\x1f\x7f]/.test(p),
    "unsafe-context-path",
  );
  return p;
}
export function tree(root) {
  const out = [];
  function walk(dir, prefix = "") {
    for (const name of fs.readdirSync(dir).sort()) {
      const rel = prefix + name;
      validateRelative(rel);
      const full = path.join(dir, name),
        s = fs.lstatSync(full);
      assert.ok(!s.isSymbolicLink(), "context-symlink");
      if (s.isDirectory()) walk(full, rel + "/");
      else {
        assert.ok(
          s.isFile() && s.nlink === 1 && s.size <= 32 * 1024 * 1024,
          "context-file-type-or-size",
        );
        out.push({
          path: rel,
          size: s.size,
          sha256: hash(fs.readFileSync(full)),
        });
      }
      assert.ok(out.length <= 128, "context-file-limit");
    }
  }
  walk(root);
  return out;
}
export function validateContext(root, expected) {
  assert.equal(
    fs.realpathSync(root),
    path.resolve(root),
    "canonical-context-required",
  );
  const bytes = fs.readFileSync(path.join(root, "context-manifest.json"));
  assert.ok(bytes.length <= 65536, "context-manifest-size");
  if (expected)
    assert.equal(hash(bytes), expected, "context-manifest-digest-mismatch");
  const m = JSON.parse(bytes);
  assert.equal(m.schemaVersion, 1);
  assert.ok(Array.isArray(m.files) && m.files.length <= 127);
  const actual = tree(root).filter((x) => x.path !== "context-manifest.json");
  assert.deepEqual(actual, m.files, "context-file-digest-or-set-mismatch");
  return { manifestSHA256: hash(bytes), files: actual };
}
export function verifyPackageLock(bytes) {
  const lock = JSON.parse(bytes);
  assert.equal(lock.lockfileVersion, 3, "npm-lock-version");
  assert.ok(lock.packages && typeof lock.packages === "object");
  for (const [p, v] of Object.entries(lock.packages)) {
    if (p === "") continue;
    assert.ok(p.startsWith("node_modules/"), "npm-lock-path");
    validateRelative(p);
    assert.equal(
      new URL(v.resolved).origin,
      "https://registry.npmjs.org",
      "npm-lock-registry",
    );
    assert.ok(
      /^sha512-[A-Za-z0-9+/]+={0,2}$/.test(v.integrity),
      "npm-lock-integrity",
    );
    assert.ok(!v.hasInstallScript && !v.link, "npm-script-or-link-disallowed");
  }
  return lock;
}
function command(exe, args) {
  const r = spawnSync(exe, args, {
    encoding: "utf8",
    timeout: 60000,
    killSignal: "SIGKILL",
    maxBuffer: 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  assert.equal(r.status, 0, "image-build-tool-failed");
  return r.stdout;
}
function ca() {
  assert.equal(process.versions.node, inputs.nodeVersion);
  assert.ok(rootCertificates.length >= 100 && rootCertificates.length <= 500);
  for (const pem of rootCertificates)
    assert.equal(new X509Certificate(pem).ca, true);
  const bytes = Buffer.from(rootCertificates.join("\n") + "\n");
  assert.ok(bytes.length <= 2 * 1024 * 1024);
  fs.mkdirSync("/etc/ssl/certs", { recursive: true });
  fs.mkdirSync("/opt/provenance", { recursive: true });
  fs.writeFileSync("/etc/ssl/certs/ca-certificates.crt", bytes, {
    flag: "wx",
    mode: 0o644,
  });
  const p = {
    source: "fixed Node bundled Mozilla public rootCertificates",
    node: process.versions.node,
    count: rootCertificates.length,
    bytes: bytes.length,
    sha256: hash(bytes),
    path: "/etc/ssl/certs/ca-certificates.crt",
    hostOrExtraCAImported: false,
  };
  fs.writeFileSync(
    "/opt/provenance/bootstrap-ca.json",
    JSON.stringify(p, null, 2) + "\n",
  );
  console.log(JSON.stringify(p));
}
function verifyPython() {
  for (const p of inputs.pythonPackages)
    assert.equal(
      hash(
        fs.readFileSync("/var/cache/apt/archives/" + path.basename(p.Filename)),
      ),
      p.SHA256,
      "python-deb-digest",
    );
  console.log("seven-Python-deb-SHA256-pins-verified");
}
function age() {
  const archive = path.join(here, "upstream/age.tar.gz");
  assert.equal(hash(fs.readFileSync(archive)), inputs.age.archiveSHA256);
  assert.equal(
    hash(fs.readFileSync(path.join(here, "upstream/LICENSE"))),
    inputs.age.licenseSHA256,
  );
  const names = command("tar", ["-tzf", archive]).trim().split("\n").sort();
  assert.deepEqual(
    names,
    [
      "age/",
      "age/LICENSE",
      "age/age",
      "age/age-inspect",
      "age/age-keygen",
      "age/age-plugin-batchpass",
      "age/age-plugin-pq",
      "age/age-plugin-tag",
      "age/age-plugin-tagpq",
    ],
    "pinned-age-archive-file-set",
  );
  fs.mkdirSync("/opt/upstream-age", { recursive: true });
  command("tar", [
    "-xzf",
    archive,
    "--no-same-owner",
    "--no-same-permissions",
    "-C",
    "/opt/upstream-age",
    "age/age",
    "age/age-keygen",
  ]);
  fs.mkdirSync("/opt/age", { recursive: true });
  for (const [name, digest] of Object.entries(inputs.age.binaries)) {
    const src = "/opt/upstream-age/age/" + name;
    assert.equal(hash(fs.readFileSync(src)), digest, "official-age-binary-pin");
    fs.copyFileSync(src, "/opt/age/" + name);
    fs.chmodSync("/opt/age/" + name, 0o555);
  }
  fs.copyFileSync(path.join(here, "upstream/LICENSE"), "/opt/age/LICENSE");
}
function provenance() {
  for (const name of inputs.npmServices)
    verifyPackageLock(
      fs.readFileSync("/opt/candidate/services/" + name + "/package-lock.json"),
    );
  fs.writeFileSync(
    "/opt/provenance/dpkg-packages.txt",
    command("dpkg-query", ["-W"]),
  );
  fs.copyFileSync("/etc/os-release", "/opt/provenance/os-release");
  fs.writeFileSync(
    "/opt/provenance/python-ldd.txt",
    command("ldd", ["/usr/bin/python3.11"]),
  );
  command("/usr/bin/python3.11", ["-c", "import ctypes,tarfile,sqlite3,ssl"]);
  fs.writeFileSync(
    "/opt/provenance/source-context.json",
    JSON.stringify(
      {
        schemaVersion: 1,
        manifestSHA256: hash(
          fs.readFileSync(path.join(here, "context-manifest.json")),
        ),
        sourceInputs: inputs.sourceFiles,
        node: process.versions.node,
        python: command("/usr/bin/python3.11", ["--version"]).trim(),
        age: command("/opt/age/age", ["--version"]).trim(),
        sigsumVerified: false,
      },
      null,
      2,
    ) + "\n",
  );
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const action = process.argv[2];
    if (action === "verify-context") {
      assert.match(
        process.argv[3] ?? "",
        /^[0-9a-f]{64}$/,
        "expected-context-digest-required",
      );
      validateContext(here, process.argv[3]);
      for (const name of inputs.npmServices)
        verifyPackageLock(
          fs.readFileSync(
            path.join(here, "source/services", name, "package-lock.json"),
          ),
        );
    } else if (action === "bootstrap-ca") ca();
    else if (action === "verify-python") verifyPython();
    else if (action === "install-age") age();
    else if (action === "provenance") provenance();
    else throw Error("unknown-build-action");
  } catch {
    console.error("ops-age-image-build-validation-failed");
    process.exitCode = 1;
  }
}
