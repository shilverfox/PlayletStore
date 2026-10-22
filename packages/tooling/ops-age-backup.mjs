#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { restoreSnapshot, inventory, digest } from "./ops-deployment.mjs";
import { canonicalJson } from "../module-contracts/artifact-manifest.mjs";
const helper = fileURLToPath(new URL("./ops-age-archive.py", import.meta.url));
const need = (ok, code) => {
  if (!ok) throw Error(code);
};
const sha = (b) => createHash("sha256").update(b).digest("hex");
function fileDigest(file) {
  const h = createHash("sha256"),
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW),
    buffer = Buffer.alloc(1024 * 1024);
  try {
    for (;;) {
      const n = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (!n) break;
      h.update(buffer.subarray(0, n));
    }
    return h.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}
const code = (e) =>
  /^[a-z0-9-]{1,96}$/.test(e?.message ?? "")
    ? e.message
    : "ops-encrypted-operation-failed";
const exists = (p) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
};
function privateDirectory(p) {
  need(path.isAbsolute(p), "absolute-private-directory-required");
  const s = fs.lstatSync(p);
  need(
    s.isDirectory() &&
      !s.isSymbolicLink() &&
      s.uid === process.getuid() &&
      (s.mode & 0o077) === 0,
    "private-directory-required",
  );
  need(fs.realpathSync(p) === path.resolve(p), "canonical-directory-required");
  return p;
}
function executable(p, expected) {
  need(
    path.isAbsolute(p) && fs.realpathSync(p) === path.resolve(p),
    "canonical-executable-required",
  );
  const s = fs.lstatSync(p);
  need(
    s.isFile() && !s.isSymbolicLink() && (s.mode & 0o022) === 0,
    "trusted-executable-required",
  );
  if (expected !== undefined)
    need(
      /^[a-f0-9]{64}$/.test(expected) && sha(fs.readFileSync(p)) === expected,
      "age-binary-digest-mismatch",
    );
  return p;
}
function checkAbort(signal) {
  need(!signal?.aborted, "operation-cancelled");
}
function options(o, destination) {
  need(Number(process.versions.node.split(".")[0]) === 24, "node-24-required");
  const age = executable(o.ageExecutable, o.ageExecutableSHA256);
  need(typeof o.ageExecutableSHA256 === "string", "age-binary-digest-required");
  need(
    typeof o.pythonExecutable === "string" &&
      path.isAbsolute(o.pythonExecutable),
    "python-executable-required",
  );
  let python;
  try {
    python = executable(o.pythonExecutable);
  } catch {
    throw Error("python-executable-unavailable");
  }
  privateDirectory(o.workDirectory);
  const parent = privateDirectory(path.dirname(destination));
  need(
    path.isAbsolute(destination) &&
      path.basename(destination) !== "." &&
      !exists(destination),
    "destination-must-be-new",
  );
  need(
    fs.statSync(parent).dev === fs.statSync(o.workDirectory).dev,
    "same-filesystem-work-required",
  );
  const limits = {
    maxBytes: o.maxBytes ?? 1024 * 1024 * 1024,
    maxFileBytes: o.maxFileBytes ?? 256 * 1024 * 1024,
    maxFiles: o.maxFiles ?? 50000,
    timeoutMs: o.timeoutMs ?? 120000,
  };
  for (const [k, v] of Object.entries(limits))
    need(
      Number.isSafeInteger(v) &&
        v > 0 &&
        v <=
          {
            maxBytes: 16 * 1024 ** 3,
            maxFileBytes: 1024 ** 3,
            maxFiles: 100000,
            timeoutMs: 600000,
          }[k],
      "invalid-operation-limit",
    );
  return {
    age,
    python,
    ...limits,
    signal: o.signal,
    workDirectory: o.workDirectory,
  };
}
/** Never forwards child stderr or an inherited credential environment; waits for physical close after kill. */
async function child(exe, args, o, output) {
  checkAbort(o.signal);
  let fd;
  if (output)
    fd = fs.openSync(
      output,
      fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        fs.constants.O_WRONLY |
        fs.constants.O_NOFOLLOW,
      0o600,
    );
  return new Promise((resolve, reject) => {
    let failure,
      bytes = 0,
      stderrBytes = 0,
      settled = false;
    const p = spawn(exe, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" },
    });
    const fail = (c) => {
      if (!failure) failure = c;
      p.kill("SIGKILL");
    };
    const abort = () => fail("operation-cancelled");
    o.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => fail("child-timeout"), o.timeoutMs);
    p.stdout.on("data", (b) => {
      bytes += b.length;
      if (bytes > (output ? o.maxBytes : 65536)) {
        fail("child-output-limit");
        return;
      }
      if (fd !== undefined && !failure)
        try {
          let offset = 0;
          while (offset < b.length) {
            const n = fs.writeSync(fd, b, offset, b.length - offset);
            need(n > 0, "private-spool-write-failed");
            offset += n;
          }
        } catch {
          fail("private-spool-write-failed");
        }
    });
    p.stderr.on("data", (b) => {
      stderrBytes += b.length;
      if (stderrBytes > 65536) fail("child-error-output-limit");
    });
    p.on("error", () => {
      failure ??= "child-start-failed";
    });
    p.on("close", (status) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", abort);
      if (fd !== undefined) {
        try {
          fs.fsyncSync(fd);
        } catch {
          failure ??= "private-spool-write-failed";
        } finally {
          try {
            fs.closeSync(fd);
          } catch {
            failure ??= "private-spool-write-failed";
          }
          fd = undefined;
        }
      }
      if (failure || status !== 0)
        reject(Error(failure ?? "child-operation-failed"));
      else resolve({ bytes, closed: true });
    });
    if (o.signal?.aborted) abort();
  });
}
function boundedTree(root, o) {
  let total = 0,
    count = 0;
  const walk = (p) => {
    const s = fs.lstatSync(p);
    need(
      !s.isSymbolicLink() && (s.isDirectory() || s.isFile()),
      "snapshot-entry-rejected",
    );
    if (s.isDirectory()) {
      for (const n of fs.readdirSync(p)) walk(path.join(p, n));
    } else {
      count++;
      total += s.size;
      need(
        s.size <= o.maxFileBytes && total <= o.maxBytes && count <= o.maxFiles,
        "snapshot-size-limit",
      );
    }
  };
  for (const n of [
    "deployment.json",
    "config",
    "secrets",
    "data",
    "snapshot.json",
  ])
    walk(path.join(root, n));
}
function manifest(snapshot, expected) {
  need(/^[a-f0-9]{64}$/.test(expected ?? ""), "out-of-band-digest-required");
  const f = path.join(snapshot, "snapshot.json");
  const s = fs.lstatSync(f);
  need(
    s.isFile() && !s.isSymbolicLink() && s.size <= 16 * 1024 * 1024,
    "snapshot-manifest-rejected",
  );
  const raw = fs.readFileSync(f),
    m = JSON.parse(raw);
  need(
    m.schemaVersion === 1 &&
      m.quiesced === true &&
      m.digest === expected &&
      Array.isArray(m.files) &&
      digest(canonicalJson(m.files)) === expected,
    "snapshot-manifest-rejected",
  );
  return raw;
}
async function operation(kind, source, destination, o, work) {
  let workspace;
  const commit = { state: "not-started" };
  try {
    const cfg = options(o, destination);
    checkAbort(cfg.signal);
    workspace = fs.mkdtempSync(
      path.join(cfg.workDirectory, "ops-age-" + kind + "-"),
    );
    fs.chmodSync(workspace, 0o700);
    const result = await work(cfg, workspace, commit);
    let spoolCleanup = "removed";
    try {
      fs.rmSync(workspace, { recursive: true, force: true });
    } catch {
      spoolCleanup = "retained-private";
    }
    return {
      ...result,
      commitState: commit.state,
      spoolCleanup,
      ...(spoolCleanup === "retained-private"
        ? { privateWorkspace: workspace }
        : {}),
    };
  } catch (error) {
    if (workspace) {
      try {
        fs.writeFileSync(
          path.join(workspace, "failure.json"),
          JSON.stringify({
            schemaVersion: 1,
            operation: kind,
            code: code(error),
            commitState: commit.state,
            formalTargetMayExist: commit.state !== "not-started",
          }) + "\n",
          { flag: "wx", mode: 0o600 },
        );
      } catch {}
    }
    const e = Error(code(error));
    e.commitState = commit.state;
    if (workspace) e.privateWorkspace = workspace;
    throw e;
  }
}
function syncParent(destination) {
  const fd = fs.openSync(path.dirname(destination), "r");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
async function archiveCommand(o, action, src, dest) {
  await child(
    o.python,
    [
      helper,
      action,
      src,
      dest,
      String(o.maxBytes),
      String(o.maxFileBytes),
      String(o.maxFiles),
    ],
    o,
  );
}
export async function doctor(o) {
  const cfg = {
    ...options(o, path.join(o.workDirectory, ".doctor-target-" + process.pid)),
    timeoutMs: o.timeoutMs ?? 10000,
  };
  const workspace = fs.mkdtempSync(
    path.join(o.workDirectory, "ops-age-doctor-"),
  );
  try {
    await child(cfg.age, ["--version"], cfg);
    await child(cfg.python, [helper, "doctor", workspace], cfg);
    return {
      node24: true,
      ageBinaryDigestVerified: true,
      python39AndStrictArchive: true,
      exclusivePublishSupported: true,
      serviceImageContainsDependencies: false,
    };
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}
export async function exportEncryptedSnapshot(snapshot, destination, o) {
  return operation(
    "export",
    snapshot,
    destination,
    o,
    async (cfg, workspace, commit) => {
      privateDirectory(snapshot);
      boundedTree(snapshot, cfg);
      const originalManifest = manifest(snapshot, o.expectedDigest);
      const validated = path.join(workspace, "validated");
      restoreSnapshot(snapshot, validated, {
        expectedDigest: o.expectedDigest,
      });
      need(
        sha(fs.readFileSync(path.join(snapshot, "snapshot.json"))) ===
          sha(originalManifest),
        "source-manifest-changed",
      );
      fs.writeFileSync(
        path.join(validated, "snapshot.json"),
        originalManifest,
        { flag: "wx", mode: 0o600 },
      );
      need(
        digest(canonicalJson(inventory(validated))) === o.expectedDigest,
        "source-snapshot-digest-mismatch",
      );
      const tar = path.join(workspace, "snapshot.tar");
      await archiveCommand(cfg, "pack", validated, tar);
      checkAbort(cfg.signal);
      need(
        /^age1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}$/.test(o.recipient ?? ""),
        "native-x25519-recipient-required",
      );
      const encrypted = path.join(workspace, "snapshot.tar.age.part");
      await child(
        cfg.age,
        ["--encrypt", "--recipient", o.recipient, tar],
        cfg,
        encrypted,
      );
      checkAbort(cfg.signal);
      const result = {
        destination,
        digest: o.expectedDigest,
        encrypted: true,
        format: "standard-tar+age-v1",
        bytes: fs.statSync(encrypted).size,
        ciphertextSHA256: fileDigest(encrypted),
        plaintextSourcePreserved: true,
      };
      commit.state = "unknown";
      fs.linkSync(encrypted, destination);
      syncParent(destination);
      commit.state = "committed";
      return result;
    },
  );
}
export async function restoreEncryptedSnapshot(encrypted, destination, o) {
  return operation(
    "restore",
    encrypted,
    destination,
    o,
    async (cfg, workspace, commit) => {
      need(
        /^[a-f0-9]{64}$/.test(o.expectedDigest ?? ""),
        "out-of-band-digest-required",
      );
      const identity = path.resolve(o.identityFile ?? "");
      privateDirectory(path.dirname(identity));
      const s = fs.lstatSync(identity);
      need(
        s.isFile() &&
          !s.isSymbolicLink() &&
          s.nlink === 1 &&
          s.uid === process.getuid() &&
          (s.mode & 0o777) === 0o600 &&
          s.size < 65536,
        "private-identity-required",
      );
      const lines = fs
        .readFileSync(identity, "utf8")
        .split(/\r?\n/)
        .filter((x) => x && !x.startsWith("#"));
      need(
        lines.length > 0 &&
          lines.length <= 16 &&
          lines.every((x) =>
            /^AGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L]{58}$/.test(x),
          ),
        "native-x25519-identity-required",
      );
      const st = fs.lstatSync(encrypted);
      need(
        st.isFile() && !st.isSymbolicLink() && st.size <= cfg.maxBytes,
        "encrypted-input-rejected",
      );
      const tar = path.join(workspace, "snapshot.tar.part");
      await child(
        cfg.age,
        ["--decrypt", "--identity", identity, encrypted],
        cfg,
        tar,
      );
      /* Parse only after authenticated complete EOF and child close. */ checkAbort(
        cfg.signal,
      );
      const snapshot = path.join(workspace, "snapshot");
      fs.mkdirSync(snapshot, { mode: 0o700 });
      await archiveCommand(cfg, "extract", tar, snapshot);
      boundedTree(snapshot, cfg);
      manifest(snapshot, o.expectedDigest);
      const restored = path.join(workspace, "restored");
      const verified = restoreSnapshot(snapshot, restored, {
        expectedDigest: o.expectedDigest,
      });
      checkAbort(cfg.signal);
      const result = {
        destination,
        digest: verified.digest,
        files: verified.files,
        databases: verified.databases,
        isolated: true,
        decryptedAndAuthenticated: true,
        originalRestoreSnapshotGate: true,
      };
      commit.state = "unknown";
      await child(cfg.python, [helper, "publish", restored, destination], cfg);
      syncParent(destination);
      commit.state = "committed";
      return result;
    },
  );
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const [command, source, destination, ...rest] = process.argv.slice(2);
    const args = {};
    for (let i = 0; i < rest.length; i += 2) {
      need(
        [
          "--expected-digest",
          "--recipient",
          "--identity-file",
          "--age-bin",
          "--age-sha256",
          "--python-bin",
          "--work-root",
          "--max-bytes",
          "--max-file-bytes",
          "--max-files",
          "--timeout-ms",
        ].includes(rest[i]) &&
          rest[i + 1] &&
          !args[rest[i]],
        "invalid-cli-arguments",
      );
      args[rest[i]] = rest[i + 1];
    }
    const o = {
      expectedDigest: args["--expected-digest"],
      recipient: args["--recipient"],
      identityFile: args["--identity-file"],
      ageExecutable: args["--age-bin"],
      ageExecutableSHA256: args["--age-sha256"],
      pythonExecutable: args["--python-bin"],
      workDirectory: args["--work-root"],
      ...Object.fromEntries(
        [
          ["--max-bytes", "maxBytes"],
          ["--max-file-bytes", "maxFileBytes"],
          ["--max-files", "maxFiles"],
          ["--timeout-ms", "timeoutMs"],
        ]
          .filter(([k]) => args[k] !== undefined)
          .map(([k, v]) => [v, Number(args[k])]),
      ),
    };
    const result =
      command === "export"
        ? await exportEncryptedSnapshot(source, destination, o)
        : command === "restore"
          ? await restoreEncryptedSnapshot(source, destination, o)
          : command === "doctor"
            ? await doctor({
                ...o,
                workDirectory: source,
                ageExecutable: destination,
              })
            : (() => {
                throw Error("invalid-command");
              })();
    console.log(JSON.stringify(result));
  } catch (e) {
    console.error(code(e));
    if (e.privateWorkspace) console.error("private-workspace-retained");
    if (e.commitState === "unknown")
      console.error("formal-target-commit-state-unknown");
    process.exitCode = 1;
  }
}
