import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { directInvocation, root } from "./catalog.mjs";

// Repository regression guard for trusted authored consumers. This checks
// literal module references; it is not a resolver sandbox or a bundle proof.
export function validateCoreReferences(source, filename, base = root) {
  const core = path.join(base, "packages/foundation-core");
  const file = path.resolve(base, filename);
  if (file.startsWith(core + path.sep)) return [];
  const ast = ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const publicReferences = [];
  function reference(value) {
    if (value === "@foundation/core") {
      publicReferences.push(value);
      return;
    }
    const resolved = value.startsWith(".")
      ? path.resolve(path.dirname(file), value)
      : path.isAbsolute(value)
        ? value
        : null;
    if (
      value.startsWith("@foundation/core/") ||
      resolved === core ||
      resolved?.startsWith(core + path.sep)
    )
      throw Error(
        "Core consumer must use public root: " + filename + " -> " + value,
      );
  }
  function visit(node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    )
      reference(node.moduleSpecifier.text);
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    )
      reference(node.argument.literal.text);
    if (
      ts.isCallExpression(node) &&
      node.arguments.length >= 1 &&
      ts.isStringLiteral(node.arguments[0]) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === "require") ||
        (ts.isPropertyAccessExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) &&
          node.expression.expression.text === "require" &&
          node.expression.name.text === "resolve"))
    )
      reference(node.arguments[0].text);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return publicReferences;
}

function sources(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (
      ["node_modules", "dist", "build", "__tests__", "test", "tests"].includes(
        entry.name,
      )
    )
      return [];
    const file = path.join(directory, entry.name);
    return entry.isDirectory()
      ? sources(file)
      : entry.isFile() &&
          /\.[cm]?[jt]sx?$/.test(entry.name) &&
          !/\.(test|spec)\.[cm]?[jt]sx?$/.test(entry.name)
        ? [file]
        : [];
  });
}

export function checkCorePublicBoundary(base = root) {
  const packageRoots = fs
    .readdirSync(path.join(base, "packages"), { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name.startsWith("foundation-") &&
        entry.name !== "foundation-core",
    )
    .map((entry) => path.join(base, "packages", entry.name, "src"));
  const roots = [
    ...packageRoots,
    "apps/mobile/src",
    "apps/harmony/modules",
    "apps/harmony/harmony/entry/src/main/js",
    "modules",
  ].map((directory) =>
    path.isAbsolute(directory) ? directory : path.join(base, directory),
  );
  const consumers = [];
  let checkedFiles = 0;
  // Top-level entry/Boot/HostServices files are real runtime roots too.
  // Scan only files here, never recurse into native projects or dependencies.
  const entries = ["apps/mobile", "apps/harmony"].flatMap((directory) => {
    const absolute = path.join(base, directory);
    if (!fs.existsSync(absolute)) return [];
    return fs
      .readdirSync(absolute, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() &&
          /\.[cm]?[jt]sx?$/.test(entry.name) &&
          !/\.(test|spec)\.[cm]?[jt]sx?$/.test(entry.name),
      )
      .map((entry) => path.join(absolute, entry.name));
  });
  for (const file of [...roots.flatMap(sources), ...entries]) {
    const relative = path.relative(base, file);
    const refs = validateCoreReferences(
      fs.readFileSync(file, "utf8"),
      relative,
      base,
    );
    checkedFiles++;
    if (refs.length)
      consumers.push({ file: relative, publicReferences: refs.length });
  }
  return {
    status: "passed",
    checkedFiles,
    consumers,
    scope:
      "Authored Foundation src, host/module trees and shallow app entry/config literal imports; Core own implementation/tests excluded. Actual emitted graph and runtime identity require separate acceptance.",
  };
}

if (directInvocation(import.meta.url))
  console.log(JSON.stringify(checkCorePublicBoundary(), null, 2));
