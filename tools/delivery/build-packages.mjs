import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { directInvocation, readCatalog, root } from "./catalog.mjs";

export function sourceImports(source, filename = "input.ts") {
  const ast = ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const items = [];
  function visit(node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    )
      items.push(node.moduleSpecifier);
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    )
      items.push(node.argument.literal);
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === "require"))
    ) {
      if (node.arguments.length !== 1 || !ts.isStringLiteral(node.arguments[0]))
        throw Error(
          "Computed module imports are not supported by the SDK delivery boundary",
        );
      items.push(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return { ast, items };
}

/** Temporary compatibility bridge for unchanged legacy source entrypoints.
 * Only explicitly catalogued sibling imports may become package dependencies.
 * Existing hosts keep their original class identity and source imports until migrated.
 */
export function deliverySource(
  source,
  mappings = {},
  dependencies = {},
  context,
) {
  const { ast, items } = sourceImports(source, context?.filename);
  for (const node of items.reverse()) {
    let replacement = mappings[node.text];
    if (replacement) {
      if (!Object.hasOwn(dependencies, replacement))
        throw Error("Undeclared package dependency: " + replacement);
    } else if (context && node.text.startsWith(".")) {
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(context.filename), node.text),
      );
      if (!context.sourceFiles.includes(resolved))
        throw Error("Unregistered local delivery import: " + node.text);
      replacement = node.text.replace(/\.tsx?$/, ".js");
    } else if (node.text.startsWith("../") || node.text.startsWith("/")) {
      throw Error("Unmapped source escape in delivery entry: " + node.text);
    }
    if (replacement) {
      source =
        source.slice(0, node.getStart(ast)) +
        JSON.stringify(replacement) +
        source.slice(node.end);
    }
  }
  return source;
}

export function packageBuildLayout(item) {
  if (item.nativeOnly || !/\.tsx?$/.test(item.entry)) return null;
  const sourceRoot = path.posix.dirname(item.entry);
  const sources = item.sourceFiles ?? [item.entry];
  if (
    !Array.isArray(sources) ||
    !sources.length ||
    new Set(sources).size !== sources.length ||
    !sources.includes(item.entry)
  )
    throw Error("Invalid explicit source graph: " + item.name);
  for (const file of sources) {
    if (
      typeof file !== "string" ||
      file.includes("\\") ||
      file.split("/").some((p) => !p || p === "." || p === "..") ||
      (sourceRoot !== "." && !file.startsWith(sourceRoot + "/")) ||
      !/\.tsx?$/.test(file) ||
      file.endsWith(".d.ts")
    )
      throw Error("Invalid delivery source path: " + file);
  }
  const outputs = sources.flatMap((file) => {
    const base = path.posix.relative(sourceRoot, file).replace(/\.tsx?$/, "");
    return [base + ".js", base + ".d.ts"];
  });
  if (new Set(outputs).size !== outputs.length)
    throw Error("Delivery sources have colliding output names: " + item.name);
  return { sourceRoot, sources, outputs };
}

/** Resolve only declared public dependency entries to their emitted types.
 * A root-only alias cannot typecheck a real consumer of package/schema, and
 * a wildcard alias would expose private implementation files instead.
 */
export function dependencyTypePaths(item) {
  if (item.nativeOnly) {
    // Native source packages may expose reviewed type-only wire subpaths.
    // readCatalog validates their exact exports/files/API registration.
    const result = {};
    for (const [entry, conditions] of Object.entries(
      item.manifest.exports ?? {},
    )) {
      if (entry === "./package.json") continue;
      const file = item.nativeTypeExports?.[entry];
      if (
        !/^\.\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(entry) ||
        typeof file !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]*\.d\.ts$/.test(file) ||
        !item.nativeFiles?.includes(file) ||
        !item.nativeApiFiles?.includes(file) ||
        !item.manifest.files?.includes(file) ||
        JSON.stringify(conditions) !== JSON.stringify({ types: "./" + file })
      )
        throw Error("Unregistered native dependency declaration: " + entry);
      result[item.name + entry.slice(1)] = [
        path.join(item.absoluteDirectory, file),
      ];
    }
    return result;
  }
  const layout = packageBuildLayout(item);
  if (!layout) {
    const result = {};
    for (const [entry, conditions] of Object.entries(
      item.manifest.exports ?? {},
    )) {
      if (entry === "./package.json") continue;
      const declaration = conditions?.types;
      if (
        !(entry === "." || /^\.\/[\w/-]+$/.test(entry)) ||
        typeof declaration !== "string" ||
        !declaration.startsWith("./") ||
        !/\.d\.(?:ts|mts|cts)$/.test(declaration) ||
        declaration.split("/").includes("..") ||
        !item.manifest.files?.includes(declaration.slice(2))
      )
        throw Error("Unregistered public dependency declaration: " + item.name);
      result[item.name + (entry === "." ? "" : entry.slice(1))] = [
        path.join(item.absoluteDirectory, declaration),
      ];
    }
    if (!result[item.name])
      throw Error("Dependency has no public declarations: " + item.name);
    return result;
  }
  const result = {
    [item.name]: [path.join(item.absoluteDirectory, "dist/index.d.ts")],
  };
  for (const [entry, conditions] of Object.entries(
    item.manifest.exports ?? {},
  )) {
    if (entry === "." || entry === "./package.json") continue;
    if (
      !entry.startsWith("./") ||
      entry.includes("\\") ||
      entry.includes("*") ||
      entry
        .slice(2)
        .split("/")
        .some((part) => !part || part === "." || part === "..")
    )
      throw Error("Invalid public declaration subpath: " + entry);
    const types =
      conditions && typeof conditions === "object"
        ? conditions.types
        : undefined;
    if (
      typeof types !== "string" ||
      !types.startsWith("./dist/") ||
      !types.endsWith(".d.ts") ||
      !layout.outputs.includes(types.slice("./dist/".length))
    )
      throw Error(
        "Public dependency subpath has no registered declaration: " + entry,
      );
    result[item.name + entry.slice(1)] = [
      path.join(item.absoluteDirectory, types),
    ];
  }
  return result;
}

export function buildPackages(base = root) {
  const catalog = readCatalog(base);
  const built = [];
  for (const item of catalog.packages) {
    const layout = packageBuildLayout(item);
    if (!layout) {
      if (!item.nativeOnly && item.manifest.types) built.push(item);
      continue;
    }
    const temporary = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-sdk-build-"),
    );
    try {
      for (const filename of layout.sources) {
        const original = path.join(item.absoluteDirectory, filename);
        if (
          fs.lstatSync(original).isSymbolicLink() ||
          !fs
            .realpathSync(original)
            .startsWith(fs.realpathSync(item.absoluteDirectory) + path.sep)
        )
          throw Error(
            "Delivery sources cannot escape through symbolic links: " +
              filename,
          );
        const destination = path.join(temporary, filename);
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.writeFileSync(
          destination,
          deliverySource(
            fs.readFileSync(original, "utf8"),
            item.legacyImports,
            item.manifest.dependencies,
            {
              filename,
              sourceFiles: layout.sources,
            },
          ),
        );
      }
      const paths = {};
      for (const dependency of Object.keys(item.manifest.dependencies ?? {})) {
        const earlier = built.find((row) => row.name === dependency);
        const registered = catalog.packages.find(
          (row) => row.name === dependency,
        );
        if (!earlier && registered?.nativeOnly) {
          Object.assign(paths, dependencyTypePaths(registered));
          continue;
        }
        if (!earlier && item.externalDependencies?.[dependency]) {
          const directory = path.join(base, "node_modules", dependency);
          const metadata = JSON.parse(
            fs.readFileSync(path.join(directory, "package.json"), "utf8"),
          );
          const types = metadata.types ?? metadata.typings;
          if (
            metadata.version !== item.externalDependencies[dependency] ||
            !types ||
            !fs
              .realpathSync(path.resolve(directory, types))
              .startsWith(fs.realpathSync(directory) + path.sep)
          )
            throw Error(
              "External dependency toolchain mismatch: " + dependency,
            );
          paths[dependency] = [path.resolve(directory, types)];
          continue;
        }
        if (!earlier)
          throw Error("Dependency must be built first: " + dependency);
        Object.assign(paths, dependencyTypePaths(earlier));
      }
      for (const peer of item.typecheckPeers ?? []) {
        if (!Object.hasOwn(item.manifest.peerDependencies ?? {}, peer))
          throw Error("Undeclared typechecking peer: " + peer);
        const peerDirectory = path.join(
          base,
          "node_modules",
          peer === "react" ? "@types/react" : peer,
        );
        const metadata = JSON.parse(
          fs.readFileSync(path.join(peerDirectory, "package.json"), "utf8"),
        );
        const types = metadata.types ?? metadata.typings;
        if (!types)
          throw Error("Typechecking peer has no declaration entry: " + peer);
        paths[peer] = [path.resolve(peerDirectory, types)];
      }
      const options = {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ES2022,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        strict: true,
        noEmitOnError: true,
        declaration: true,
        jsx: ts.JsxEmit.React,
        // Peer declarations follow RN's normal external-lib policy; own staged
        // implementation remains strict and noEmitOnError.
        skipLibCheck: (item.typecheckPeers ?? []).length > 0,
        noUnusedLocals: true,
        noUnusedParameters: true,
        exactOptionalPropertyTypes: true,
        noUncheckedIndexedAccess: true,
        types: item.nodeTypes === true ? ["node"] : [],
        typeRoots: [path.join(base, "node_modules/@types")],
        lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
        rootDir: path.join(temporary, layout.sourceRoot),
        outDir: path.join(temporary, "dist"),
        baseUrl: base,
        paths,
      };
      const program = ts.createProgram(
        layout.sources.map((file) => path.join(temporary, file)),
        options,
      );
      const diagnostics = ts.getPreEmitDiagnostics(program);
      const emitted = program.emit();
      diagnostics.push(...emitted.diagnostics);
      if (diagnostics.length || emitted.emitSkipped) {
        throw Error(
          ts.formatDiagnosticsWithColorAndContext(diagnostics, {
            getCanonicalFileName: (file) => file,
            getCurrentDirectory: () => base,
            getNewLine: () => "\n",
          }),
        );
      }
      const destination = path.join(item.absoluteDirectory, "dist");
      fs.rmSync(destination, { recursive: true, force: true });
      fs.mkdirSync(destination, { recursive: true });
      for (const name of layout.outputs) {
        fs.mkdirSync(path.dirname(path.join(destination, name)), {
          recursive: true,
        });
        fs.copyFileSync(
          path.join(temporary, "dist", name),
          path.join(destination, name),
        );
      }
      built.push(item);
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
  }
  return built.map((item) => item.name);
}

if (directInvocation(import.meta.url))
  console.log("Built: " + buildPackages().join(", "));
