/** Offline CI helper: pinned mature tools inspect an operator-selected binary.
 * No SDK install, server-side execution of uploads, or online symbol servers. */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  parseBreakpad,
  nativeBuildIdentity,
  nativeArchitectures,
} from "./native-symbols.mjs";
const hash = (b) => createHash("sha256").update(b).digest("hex");
function regular(file, max = 256 * 1024 * 1024) {
  if (!path.isAbsolute(file) || fs.realpathSync(file) !== path.resolve(file))
    throw Error("canonical-file-required");
  const s = fs.lstatSync(file);
  if (!s.isFile() || s.isSymbolicLink() || s.size > max)
    throw Error("ordinary-bounded-file-required");
  return fs.readFileSync(file);
}
export function exportNativeSymbols(o) {
  const required = [
    "binary",
    "platform",
    "arch",
    "dumpSyms",
    "dumpSymsSha256",
    "identityTool",
    "identityToolSha256",
    "output",
  ];
  if (
    !o ||
    required.some((k) => typeof o[k] !== "string") ||
    Object.keys(o).some((k) => ![...required, "debugFile"].includes(k)) ||
    (o.debugFile !== undefined && typeof o.debugFile !== "string")
  )
    throw Error("invalid-export-options");
  if (
    !["android", "ios", "harmony"].includes(o.platform) ||
    !nativeArchitectures.includes(o.arch)
  )
    throw Error("invalid-platform-arch");
  if (!path.isAbsolute(o.output) || fs.existsSync(o.output))
    throw Error("new-absolute-output-required");
  const parent = path.dirname(o.output);
  if (fs.realpathSync(parent) !== parent)
    throw Error("canonical-output-parent-required");
  const binary = regular(o.binary),
    tools = [
      [o.dumpSyms, o.dumpSymsSha256],
      [o.identityTool, o.identityToolSha256],
    ];
  for (const [tool, pin] of tools)
    if (
      !/^[a-f\d]{64}$/.test(pin) ||
      hash(regular(tool)) !== pin ||
      fs.statSync(tool).mode & 0o022
    )
      throw Error("tool-digest-or-mode-mismatch");
  function run(tool, args, maxBuffer = 8 * 1024 * 1024) {
    const r = spawnSync(tool, args, {
      encoding: null,
      timeout: 30000,
      maxBuffer,
      env: { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" },
    });
    if (r.status !== 0 || r.error) throw Error("native-symbol-tool-failed");
    return r.stdout;
  }
  function imageIdentity(file) {
    const ids = new TextDecoder("utf-8", { fatal: true }).decode(
      run(
        o.identityTool,
        o.platform === "ios" ? ["--uuid", file] : ["--notes", file],
        1024 * 1024,
      ),
    );
    if (o.platform === "ios") {
      const matches = [
        ...ids.matchAll(/^UUID: ([a-f\d-]+) \(([^)]+)\)/gim),
      ].filter((m) => m[2] === o.arch);
      if (matches.length !== 1) throw Error("unique-native-image-id-required");
      return nativeBuildIdentity(o.platform, matches[0][1]);
    }
    const matches = [...ids.matchAll(/Build ID:\s*([a-f\d]+)/gi)];
    if (matches.length !== 1) throw Error("unique-native-image-id-required");
    return nativeBuildIdentity(o.platform, matches[0][1]);
  }
  const nativeId = imageIdentity(o.binary);
  const debugBytes =
    o.debugFile === undefined ? undefined : regular(o.debugFile);
  if (o.debugFile && imageIdentity(o.debugFile) !== nativeId)
    throw Error("debug-binary-image-mismatch");
  const content = Buffer.from(
    run(o.dumpSyms, ["--arch", o.arch, o.debugFile ?? o.binary]),
  );
  const metadata = {
    platform: o.platform,
    arch: o.arch,
    assetId: path.basename(o.binary),
    nativeBuildId: nativeId,
    binarySha256: hash(binary),
  };
  const symbols = parseBreakpad(content, metadata);
  if (hash(regular(o.binary)) !== metadata.binarySha256)
    throw Error("binary-changed-during-export");
  if (o.debugFile && hash(regular(o.debugFile)) !== hash(debugBytes))
    throw Error("debug-file-changed-during-export");
  for (const [tool, pin] of tools)
    if (hash(regular(tool)) !== pin) throw Error("tool-changed-during-export");
  const mapping = {
    schemaVersion: 1,
    ...metadata,
    debugIdentifier: symbols.debugIdentifier,
    symbolFormat: "breakpad",
    symbolSha256: hash(content),
    symbolsFile: "symbols.sym",
    ...(debugBytes ? { debugFileSha256: hash(debugBytes) } : {}),
    tools: tools.map(([file, sha256]) => ({ file, sha256 })),
  };
  fs.mkdirSync(o.output, { mode: 0o700 });
  fs.writeFileSync(path.join(o.output, "symbols.sym"), content, {
    flag: "wx",
    mode: 0o600,
  });
  fs.writeFileSync(
    path.join(o.output, "mapping.json"),
    JSON.stringify(mapping, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  return mapping;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const names = {
      "--binary": "binary",
      "--debug-file": "debugFile",
      "--platform": "platform",
      "--arch": "arch",
      "--dump-syms": "dumpSyms",
      "--dump-syms-sha256": "dumpSymsSha256",
      "--identity-tool": "identityTool",
      "--identity-tool-sha256": "identityToolSha256",
      "--output": "output",
    },
    o = {};
  try {
    for (let i = 2; i < process.argv.length; i += 2) {
      const key = names[process.argv[i]];
      if (!key || o[key] !== undefined || !process.argv[i + 1])
        throw Error("invalid-arguments");
      o[key] = process.argv[i + 1];
    }
    console.log(JSON.stringify(exportNativeSymbols(o)));
  } catch (error) {
    console.error(
      ["invalid-export-options", "invalid-arguments"].includes(error.message)
        ? error.message
        : "native-symbol-export-failed",
    );
    process.exitCode = 1;
  }
}
