import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { root } from "./catalog.mjs";

const packages = [
  {
    directory: "foundation-session",
    name: "@foundation/session",
    family: "Session/Storage",
    entries: [
      "",
      "/restoration",
      "/fenced-v2",
      "/image-cleanup",
      "/storage-cleanup",
      "/host-v3",
      "/lite",
    ],
  },
  {
    directory: "foundation-storage",
    name: "@foundation/scoped-storage",
    family: "Session/Storage",
    entries: ["", "/v3"],
  },
  {
    directory: "foundation-boot",
    name: "@foundation/boot",
    family: "Boot/Release contracts",
    entries: [""],
  },
  {
    directory: "foundation-release-contracts",
    name: "@foundation/release-contracts",
    family: "Boot/Release contracts",
    entries: ["", "/validation"],
  },
];

/** Literal-reference guard for authored consumers, not a dynamic import sandbox. */
export function validateSessionReferences(source, filename, base = root) {
  const file = path.resolve(base, filename),
    references = [];
  const ast = ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  function reference(value) {
    for (const pkg of packages) {
      const own = path.join(base, "packages", pkg.directory);
      if (value === pkg.name || value.startsWith(pkg.name + "/")) {
        if (!pkg.entries.some((entry) => value === pkg.name + entry))
          throw Error(
            "Unpublished " +
              pkg.family +
              " entry: " +
              filename +
              " -> " +
              value,
          );
        references.push(value);
      }
      const resolved = value.startsWith(".")
        ? path.resolve(path.dirname(file), value)
        : path.isAbsolute(value)
          ? value
          : null;
      if (
        resolved &&
        (resolved === own || resolved.startsWith(own + path.sep)) &&
        !file.startsWith(own + path.sep)
      )
        throw Error(
          pkg.family +
            " consumer must use a public entry: " +
            filename +
            " -> " +
            value,
        );
    }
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
  return references;
}

function sources(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (
      [
        "node_modules",
        "dist",
        "build",
        ".gradle",
        ".cxx",
        "Pods",
        "artifacts",
        "tests",
        "test",
        "__tests__",
      ].includes(entry.name)
    )
      return [];
    const full = path.join(directory, entry.name);
    return entry.isDirectory()
      ? sources(full)
      : entry.isFile() &&
          /\.[cm]?[jt]sx?$/.test(entry.name) &&
          !/\.(test|spec)\.[cm]?[jt]sx?$/.test(entry.name)
        ? [full]
        : [];
  });
}

export function checkSessionPublicBoundary(base = root) {
  const files = [
    "apps/mobile/src",
    "apps/harmony/modules",
    "apps/harmony/harmony/entry/src/main/js",
    "modules",
    "services",
    "packages",
  ].flatMap((directory) => sources(path.join(base, directory)));
  // Boot and platform entry files are runtime roots outside src/. Only inspect
  // shallow authored files here; native/vendor projects are not JS consumers.
  for (const directory of ["apps/mobile", "apps/harmony"]) {
    const absolute = path.join(base, directory);
    if (!fs.existsSync(absolute)) continue;
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true }))
      if (
        entry.isFile() &&
        /\.[cm]?[jt]sx?$/.test(entry.name) &&
        !/\.(test|spec)\.[cm]?[jt]sx?$/.test(entry.name)
      )
        files.push(path.join(absolute, entry.name));
  }
  const consumers = [];
  for (const file of files) {
    const relative = path.relative(base, file);
    const references = validateSessionReferences(
      fs.readFileSync(file, "utf8"),
      relative,
      base,
    );
    if (references.length)
      consumers.push({ file: relative, publicReferences: references.length });
  }
  return {
    status: "passed",
    checkedFiles: files.length,
    consumers,
    scope:
      "Literal public Session/ScopedStorage/Boot/Release contract entry references in authored runtime trees. Own implementations and private Node test adapters may use local sources. Emitted graphs, native authorities and OS behavior require separate verification.",
  };
}
