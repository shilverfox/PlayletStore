import fs from "node:fs";
import os from "node:os";
import { spawnSync } from "node:child_process";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const fixture = JSON.parse(
  fs.readFileSync(
    new URL("./fixtures/preservation-format-pairs.json", import.meta.url),
    "utf8",
  ),
);
const hash = (value) => createHash("sha256").update(value).digest("hex");
for (const row of fixture.files) {
  assert.equal(
    hash(row.beforeUTF8),
    row.beforeSHA256,
    "Formatting before-capture hash mismatch",
  );
  assert.match(row.afterSHA256, /^[a-f0-9]{64}$/);
  assert.match(row.proof.semanticSHA256, /^[a-f0-9]{64}$/);
}
/** Exact one-time formatter outputs only. Does not strip whitespace, literals,
 * comments or arbitrary source, and does not replace the original extraction adaptations. */
export function beforeNativeFormatting(
  file,
  source,
  message = "Unexpected native behavior change",
) {
  const name = file.replaceAll("\\", "/");
  const rows = fixture.files.filter(
    (row) =>
      row.path === name ||
      row.path.endsWith("/" + name) ||
      (!name.includes("/") && path.basename(row.path) === name),
  );
  if (!rows.length) return source;
  const digest = hash(source);
  const matching = rows.filter(
    (row) => row.beforeSHA256 === digest || row.afterSHA256 === digest,
  );
  assert.equal(
    matching.length,
    1,
    message + ": source is outside exact formatting allowlist: " + file,
  );
  return matching[0].beforeUTF8;
}
export const formattingPairs = fixture.files;

// These helpers do not extend beforeNativeFormatting's whole-source allowlist.
// They compare explicitly named declarations to the immutable original fixture.
const xcode =
  process.env.NATIVE_FORMAT_XCODE_BIN ??
  "/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin";
let work, java;
function execute(program, args, input) {
  const result = spawnSync(program, args, {
    input,
    encoding: "utf8",
    maxBuffer: 32e6,
  });
  assert.equal(
    result.status,
    0,
    result.stderr || result.stdout || String(result.error),
  );
  return result;
}
function kotlinTool() {
  if (java) return java;
  const jar =
    process.env.KTFMT_JAR ??
    path.join(os.homedir(), ".cache/foundation-native-format/ktfmt-0.64.jar");
  assert.equal(
    hash(fs.readFileSync(jar)),
    "5b3d5286fd2defcc7dc8e28c21ddf156cc6b2d8682bdcd929ce4333e7a6201f2",
  );
  work = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-preservation-regions-"),
  );
  process.once("exit", () => fs.rmSync(work, { recursive: true, force: true }));
  const home =
    process.env.FOUNDATION_NATIVE_TEST_JDK ??
    process.env.JAVA_HOME ??
    "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home";
  execute(path.join(home, "bin/javac"), [
    "-cp",
    jar,
    "-d",
    work,
    new URL("./KotlinFormat.java", import.meta.url).pathname,
  ]);
  return (java = {
    binary: path.join(home, "bin/java"),
    cp: jar + path.delimiter + work,
  });
}
let counter = 0;
export function reviewedFormattingOutput(row) {
  let output;
  if (row.path.endsWith(".kt")) {
    const tool = kotlinTool(),
      input = path.join(work, `before-${++counter}.kt`),
      out = input + ".formatted";
    fs.writeFileSync(input, row.beforeUTF8);
    execute(tool.binary, ["-cp", tool.cp, "KotlinFormat", input, out]);
    output = fs.readFileSync(out, "utf8");
  } else {
    const style =
      "{BasedOnStyle: LLVM, ColumnLimit: 100, IndentWidth: 2, SortIncludes: Never, SortUsingDeclarations: Never, ReflowComments: false, BreakStringLiterals: false, FixNamespaceComments: false, AllowShortFunctionsOnASingleLine: None, AllowShortIfStatementsOnASingleLine: Never, AllowShortLoopsOnASingleLine: false}";
    output = execute(
      path.join(xcode, "clang-format"),
      ["-style=" + style, "--assume-filename=" + row.path],
      row.beforeUTF8,
    ).stdout;
  }
  assert.equal(
    hash(output),
    row.afterSHA256,
    "Pinned formatter does not reproduce historical output: " + row.path,
  );
  return output;
}
function clangTokens(source) {
  const raw = execute(
    path.join(xcode, "clang"),
    ["-cc1", "-x", "objective-c++", "-dump-raw-tokens", "-"],
    source,
  ).stderr;
  const tokens = [];
  for (const match of raw.matchAll(
    /^([a-zA-Z_0-9]+) '(.*?)'\t.*?Loc=<<stdin>:\d+:\d+>\n/gms,
  )) {
    if (match[1] === "comment" || (match[1] === "unknown" && !match[2].trim()))
      continue;
    tokens.push([match[1], match[2]]);
  }
  assert(tokens.length > 0, "Actual Clang lexer produced no source tokens");
  return tokens;
}
function objcDeclarationTokens(source, names) {
  const tokens = clangTokens(source),
    result = {},
    depths = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    depths[i] = depth;
    if (tokens[i][0] === "l_brace") depth++;
    else if (tokens[i][0] === "r_brace") depth--;
    assert(depth >= 0);
  }
  for (const name of names) {
    const matches = [];
    for (let i = 0; i < tokens.length; i++) {
      if (
        depths[i] !== 0 ||
        tokens[i][1] !== name ||
        !["l_paren", "colon", "l_brace"].includes(tokens[i + 1]?.[0])
      )
        continue;
      let start = i;
      // A storage specifier belongs to this declaration only before the nearest
      // top-level semicolon/body boundary. Never absorb an earlier static item
      // into an exported C function's signature.
      while (start > 0) {
        const previous = start - 1;
        if (depths[previous] !== 0 || tokens[previous][0] === "semi") break;
        start = previous;
        if (
          ["static", "+", "-", "RCT_EXPORT_METHOD"].includes(tokens[start][1])
        )
          break;
      }
      if (depths[start] !== 0) continue;
      let open = i + 1;
      while (
        open < tokens.length &&
        tokens[open][0] !== "l_brace" &&
        tokens[open][0] !== "semi"
      )
        open++;
      if (tokens[open]?.[0] !== "l_brace") continue;
      let end = open + 1;
      while (
        end < tokens.length &&
        !(tokens[end][0] === "r_brace" && depths[end] === 1)
      )
        end++;
      assert(end < tokens.length, "Unclosed actual native declaration " + name);
      matches.push(hash(JSON.stringify(tokens.slice(start, end + 1))));
    }
    assert.equal(
      matches.length,
      1,
      "Expected one complete actual native declaration: " + name,
    );
    result[name] = matches[0];
  }
  return result;
}
export function nativeDeclarationSignatures(file, source, names) {
  if (!file.endsWith(".kt")) return objcDeclarationTokens(source, names);
  const tool = kotlinTool(),
    input = path.join(work, `declarations-${++counter}.kt`);
  fs.writeFileSync(input, source);
  const lines = execute(tool.binary, [
    "-cp",
    tool.cp,
    "KotlinFormat",
    "--declarations",
    input,
  ])
    .stdout.trim()
    .split("\n");
  if (!names) return Object.fromEntries(lines.map((line) => line.split("\t")));
  const result = {};
  for (const name of names) {
    const found = lines.filter((line) => line.startsWith(name + "\t"));
    assert.equal(
      found.length,
      1,
      "Expected one actual Kotlin PSI declaration: " + name,
    );
    result[name] = found[0].split("\t")[1];
  }
  return result;
}
export function assertPreservedNativeDeclarations(
  file,
  current,
  original,
  names,
) {
  assert.deepEqual(
    nativeDeclarationSignatures(file, current, names),
    nativeDeclarationSignatures(file, original, names),
    "Native declarations changed; this test preserves only the explicit old behavior list: " +
      file,
  );
}
export function assertPreservedNativeTokens(file, current, original) {
  assert.deepEqual(
    clangTokens(current),
    clangTokens(original),
    "Native token stream changed: " + file,
  );
}
