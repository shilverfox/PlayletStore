import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readCatalog, root, directInvocation } from "./catalog.mjs";

// This is an intentionally narrow source-declaration parser, not an ObjC compiler.
// Macro bodies, DTO semantics, non-macro overrides and preprocessing/SDK expansion
// remain separate review surfaces. Unknown RN declaration macros fail closed.
export const limitations = [
  "Source declarations only; does not compile, preprocess, expand wrapper macros or select active conditional branches.",
  "Does not cover supportedEvents/event payloads, constantsToExport, methodQueue, requiresMainQueueSetup, availability or implementation behavior.",
  "Does not infer NSDictionary/JSON DTO fields, promise results, error codes or lifecycle semantics from method bodies.",
  "Variants are keyed by package/source/implementation; matching module names in separate variant sources are not runtime-registration proof.",
];
export const baselinePath = path.join(
  root,
  "docs/foundation-v2/api/native-bridges.contract.json",
);
const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
const methods = new Set([
  "RCT_EXPORT_METHOD",
  "RCT_REMAP_METHOD",
  "RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD",
  "RCT_REMAP_BLOCKING_SYNCHRONOUS_METHOD",
]);
const properties = new Set([
  "RCT_EXPORT_VIEW_PROPERTY",
  "RCT_REMAP_VIEW_PROPERTY",
  "RCT_CUSTOM_VIEW_PROPERTY",
  "RCT_EXPORT_SHADOW_PROPERTY",
  "RCT_REMAP_SHADOW_PROPERTY",
  "RCT_CUSTOM_SHADOW_PROPERTY",
]);
const supported = new Set(["RCT_EXPORT_MODULE", ...methods, ...properties]);
const declarationLike = /^RCT_(?:EXPORT|REMAP|CUSTOM|EXTERN)(?:_|$)/;
function fail(message) {
  throw Error("Native bridge contract: " + message);
}
function canonical(tokens) {
  return tokens.map((t) => t.value).join(" ");
}
function singleIdentifier(tokens, label) {
  if (tokens.length !== 1 || !identifier.test(tokens[0].value))
    fail("Invalid " + label);
  return tokens[0].value;
}

// C translation phase 2 joins escaped newlines before comments/strings are read.
// Literal tokens retain their contents but never participate in macro discovery.
export function tokenize(source) {
  source = source.replace(/\\\r?\n/g, "");
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const start = i,
      char = source[i];
    if (/\s/.test(char)) {
      i++;
      continue;
    }
    if (source.startsWith("//", i)) {
      i = source.indexOf("\n", i);
      if (i < 0) break;
      continue;
    }
    if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      if (end < 0) fail("Unterminated comment");
      i = end + 2;
      continue;
    }
    if (
      char === "#" &&
      /^\s*$/.test(source.slice(source.lastIndexOf("\n", i - 1) + 1, i))
    ) {
      let end = source.indexOf("\n", i);
      if (end < 0) end = source.length;
      const directive = source.slice(i + 1, end);
      if (
        tokenize(directive).some(
          (t) => !t.literal && declarationLike.test(t.value),
        )
      )
        fail("RN declaration in preprocessor directive is unsupported");
      i = end;
      continue;
    }
    const raw = source.slice(i).match(/^(?:u8|u|U|L)?R"([^\s()\\]{0,16})\(/);
    if (raw) {
      const end = source.indexOf(")" + raw[1] + '"', i + raw[0].length);
      if (end < 0) fail("Unterminated raw string");
      i = end + raw[1].length + 2;
      tokens.push({ value: source.slice(start, i), literal: true });
      continue;
    }
    if (/^(?:u8|u|U|L)?R"/.test(source.slice(i)))
      fail("Malformed raw string delimiter");
    if (char === '"' || char === "'") {
      i++;
      let closed = false;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === char) {
          i++;
          closed = true;
          break;
        }
        if (source[i] === "\n" || source[i] === "\r")
          fail("Newline in literal");
        i++;
      }
      if (!closed) fail("Unterminated literal");
      tokens.push({ value: source.slice(start, i), literal: true });
      continue;
    }
    const word = source.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (word) {
      i += word[0].length;
      tokens.push({ value: word[0] });
      continue;
    }
    i++;
    tokens.push({ value: char });
  }
  return tokens;
}

// Balanced groups are required even when malformed macros occur before EOF.
function group(tokens, open) {
  if (tokens[open]?.value !== "(")
    fail("Missing macro/type opening parenthesis");
  const stack = [")"],
    closeFor = { "(": ")", "[": "]", "{": "}" };
  for (let i = open + 1; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.literal) continue;
    const v = token.value;
    if (closeFor[v]) stack.push(closeFor[v]);
    else if ([")", "]", "}"].includes(v)) {
      if (stack.pop() !== v) fail("Unbalanced macro/type delimiters");
      if (!stack.length) return { contents: tokens.slice(open + 1, i), end: i };
    }
  }
  fail("Incomplete macro/type parentheses");
}
function splitArguments(tokens) {
  if (!tokens.length) return [];
  const result = [],
    stack = [],
    closeFor = { "(": ")", "[": "]", "{": "}", "<": ">" };
  let start = 0;
  for (let i = 0; i < tokens.length; i++) {
    const { value: v, literal } = tokens[i];
    if (literal) continue;
    if (closeFor[v]) stack.push(closeFor[v]);
    else if ([")", "]", "}", ">"].includes(v)) {
      if (stack.pop() !== v) fail("Unbalanced macro argument");
    } else if (v === "," && !stack.length) {
      result.push(tokens.slice(start, i));
      start = i + 1;
    }
  }
  if (stack.length) fail("Unbalanced macro argument");
  result.push(tokens.slice(start));
  if (result.some((a) => !a.length)) fail("Empty macro argument");
  return result;
}
function methodSignature(tokens) {
  if (!tokens.length || tokens.some((t) => t.literal))
    fail("Invalid method signature");
  if (tokens.length === 1)
    return { selector: singleIdentifier(tokens, "selector"), parameters: [] };
  const parameters = [];
  let i = 0,
    selector = "";
  while (i < tokens.length) {
    const label = singleIdentifier(
      tokens.slice(i, i + 1),
      "selector component",
    );
    if (tokens[i + 1]?.value !== ":" || tokens[i + 2]?.value !== "(")
      fail("Malformed method signature");
    const type = group(tokens, i + 2);
    if (
      !type.contents.length ||
      type.contents.some((t) => t.literal || [";", "{"].includes(t.value))
    )
      fail("Invalid parameter type");
    // Ensure type generic groups are balanced as well as its parentheses.
    if (splitArguments(type.contents).length !== 1)
      fail("Invalid parameter type argument list");
    singleIdentifier(
      tokens.slice(type.end + 1, type.end + 2),
      "parameter name",
    );
    parameters.push({ type: canonical(type.contents) });
    selector += label + ":";
    i = type.end + 2;
  }
  return { selector, parameters };
}
function declaration(macro, args) {
  if (macro === "RCT_EXPORT_MODULE") {
    if (args.length > 1) fail("Invalid module argument count");
    return {
      kind: "module",
      macro,
      name: args.length ? singleIdentifier(args[0], "module name") : null,
    };
  }
  if (methods.has(macro)) {
    const remap = macro.startsWith("RCT_REMAP_");
    if (args.length !== (remap ? 2 : 1)) fail("Invalid method argument count");
    const signature = methodSignature(args[remap ? 1 : 0]);
    return {
      kind: "method",
      macro,
      jsName: remap
        ? singleIdentifier(args[0], "remapped JS name")
        : signature.selector.split(":")[0],
      ...signature,
      synchronous: macro.includes("BLOCKING_SYNCHRONOUS"),
    };
  }
  const remap = macro.startsWith("RCT_REMAP_"),
    custom = macro.startsWith("RCT_CUSTOM_");
  if (args.length !== (remap || custom ? 3 : 2))
    fail("Invalid property argument count");
  const name = singleIdentifier(args[0], "property name"),
    type = args[remap ? 2 : 1];
  if (
    type.some(
      (t) =>
        t.literal || !/^(?:[A-Za-z_][A-Za-z0-9_]*|[*<>.,^():])$/.test(t.value),
    )
  )
    fail("Invalid property type");
  const result = {
    kind: "property",
    macro,
    target: macro.includes("SHADOW") ? "shadow" : "view",
    jsName: name,
    type: canonical(type),
  };
  if (remap) {
    const keyPath = canonical(args[1]).replace(/ /g, "");
    if (!/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(keyPath))
      fail("Invalid property key path");
    result.keyPath = keyPath;
  }
  if (custom)
    result.viewClass = singleIdentifier(args[2], "custom property class");
  return result;
}

export function extractObjCBridges(source) {
  const tokens = tokenize(source),
    implementations = [],
    classNames = new Set();
  let current = null;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].literal) continue;
    const v = tokens[i].value;
    if (v === "@" && tokens[i + 1]?.value === "implementation") {
      if (current) fail("Nested implementation");
      const className = singleIdentifier(
        tokens.slice(i + 2, i + 3),
        "implementation name",
      );
      let identity = className;
      const category = tokens[i + 3]?.value === "(";
      let end = i + 2;
      if (category) {
        const name = group(tokens, i + 3);
        identity +=
          "(" + singleIdentifier(name.contents, "category name") + ")";
        end = name.end;
      }
      if (classNames.has(identity))
        fail("Duplicate implementation " + identity);
      classNames.add(identity);
      current = { implementation: className, declarations: [] };
      if (category) current.category = identity;
      i = end;
      continue;
    }
    if (v === "@" && tokens[i + 1]?.value === "end") {
      if (current) {
        if (current.declarations.length) implementations.push(current);
        current = null;
      }
      i++;
      continue;
    }
    if (!declarationLike.test(v)) continue;
    if (!supported.has(v)) fail("Unsupported RN declaration macro " + v);
    if (!current) fail("RN declaration outside implementation: " + v);
    if (current.category)
      fail(
        "RN declarations in categories are unsupported: " + current.category,
      );
    const body = group(tokens, i + 1);
    current.declarations.push(declaration(v, splitArguments(body.contents)));
    i = body.end;
  }
  if (current) fail("Unterminated implementation " + current.implementation);
  for (const item of implementations) {
    const modules = item.declarations.filter((d) => d.kind === "module");
    if (modules.length !== 1)
      fail("Expected exactly one module declaration in " + item.implementation);
    item.module = modules[0].name ?? item.implementation;
    const seen = new Set();
    for (const d of item.declarations) {
      const key =
        d.kind === "property"
          ? `${d.target}:${d.jsName}`
          : d.kind === "method"
            ? `method:${d.jsName}`
            : "module";
      if (seen.has(key))
        fail(
          "Duplicate bridge declaration " + key + " in " + item.implementation,
        );
      seen.add(key);
    }
    item.declarations.sort((a, b) =>
      JSON.stringify(a).localeCompare(JSON.stringify(b), "en"),
    );
  }
  const modules = new Set();
  for (const item of implementations) {
    if (modules.has(item.module))
      fail("Duplicate module registration in source: " + item.module);
    modules.add(item.module);
  }
  return implementations.sort((a, b) =>
    a.implementation.localeCompare(b.implementation, "en"),
  );
}

export function collectNativeBridgeContract({
  catalog = readCatalog(),
  readSource = (file) => fs.readFileSync(path.join(root, file), "utf8"),
} = {}) {
  const sources = [],
    seen = new Set();
  for (const pkg of catalog.packages) {
    for (const file of pkg.nativeFiles ?? []) {
      if (!file.startsWith("ios/") || !/\.(?:h|m|mm)$/.test(file)) continue;
      const source = path.posix.join(pkg.directory, file);
      if (seen.has(source)) fail("Duplicate catalog native source: " + source);
      seen.add(source);
      const implementations = extractObjCBridges(readSource(source));
      if (implementations.length)
        sources.push({ package: pkg.name, source, implementations });
    }
  }
  sources.sort((a, b) => a.source.localeCompare(b.source, "en"));
  return {
    schemaVersion: 1,
    platform: "ios",
    scope: "React Native Objective-C source export declarations",
    limitations,
    sources,
  };
}
export function assertNativeBridgeContract(actual, expected) {
  if (!isDeepStrictEqual(actual, expected)) {
    const a = new Map(actual.sources?.map((s) => [s.source, s]) ?? []);
    const b = new Map(expected.sources?.map((s) => [s.source, s]) ?? []);
    const paths = [...new Set([...a.keys(), ...b.keys()])].filter(
      (key) => !isDeepStrictEqual(a.get(key), b.get(key)),
    );
    fail(
      "Public RN declarations changed: " +
        (paths.join(", ") || "schema/scope/limitations"),
    );
  }
}
if (directInvocation(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length && !(args.length === 1 && args[0] === "--create-baseline"))
      fail(
        "Usage: node tools/delivery/native-bridge-contract.mjs [--create-baseline]",
      );
    const actual = collectNativeBridgeContract();
    if (args[0] === "--create-baseline") {
      fs.writeFileSync(baselinePath, JSON.stringify(actual, null, 2) + "\n", {
        flag: "wx",
      });
      console.log("Created independent iOS bridge contract: " + baselinePath);
    } else {
      assertNativeBridgeContract(
        actual,
        JSON.parse(fs.readFileSync(baselinePath, "utf8")),
      );
      console.log(
        "PASS iOS bridge contract: " + actual.sources.length + " source files",
      );
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
