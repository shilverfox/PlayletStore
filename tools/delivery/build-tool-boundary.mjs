import fs from "node:fs";
import path from "node:path";
import { isBuiltin } from "node:module";
import { sourceImports } from "./build-packages.mjs";

const exactVersion = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const development =
  /(^|\/)(?:node_modules|artifacts|test|tests|__tests__|build)(?:\/|$)|\.test\./;

/** Reviewed static file/import and declaration boundary, not a code sandbox.
 * Contextual peer loading is additionally checked by the installed-tool tests.
 */
export function validateBuildToolBoundary(item) {
  const { manifest, absoluteDirectory } = item;
  const runtime = item.runtimeFiles;
  const declarations = item.declarationApiFiles;
  function list(files, pattern) {
    if (
      !Array.isArray(files) ||
      !files.length ||
      new Set(files).size !== files.length
    )
      throw Error("Invalid registered build-tool file list: " + item.name);
    for (const file of files) {
      if (
        typeof file !== "string" ||
        file.includes("\\") ||
        file.split("/").some((v) => !v || v === "." || v === "..") ||
        !pattern.test(file) ||
        development.test(file) ||
        !manifest.files?.includes(file)
      )
        throw Error("Invalid registered build-tool publication file: " + file);
    }
  }
  list(runtime, /\.(?:mjs|cjs|js)$/);
  list(declarations, /\.d\.(?:ts|mts|cts)$/);
  if (!runtime.includes(item.entry))
    throw Error("Build-tool entry must be registered");
  const all = new Set([...runtime, ...declarations]);
  for (const file of manifest.files) {
    if (/\.(?:mjs|cjs|js|[cm]?ts)$/.test(file) && !all.has(file))
      throw Error("Unregistered build-tool code file: " + file);
  }
  for (const [name, version] of Object.entries(
    manifest.peerDependencies ?? {},
  )) {
    if (!exactVersion.test(version))
      throw Error("Build-tool peer must use an exact version: " + name);
  }
  const contextual = manifest.foundationBuildPeers ?? {};
  if (
    !contextual ||
    typeof contextual !== "object" ||
    Array.isArray(contextual)
  )
    throw Error("Invalid contextual build peers");
  for (const [name, version] of Object.entries(contextual)) {
    if (
      name.startsWith("@foundation/") ||
      !exactVersion.test(version) ||
      Object.hasOwn(manifest.dependencies ?? {}, name) ||
      Object.hasOwn(manifest.peerDependencies ?? {}, name)
    )
      throw Error(
        "Contextual build peers must be external, exact and unambiguous: " +
          name,
      );
  }
  // Context-loaded build requirements are explicitly installed by the consumer
  // and guarded by the factory, rather than resolved as npm runtime auto-peers.
  const declared = {
    ...manifest.dependencies,
    ...manifest.peerDependencies,
    ...contextual,
  };
  const texts = new Map();
  const realDirectory = fs.realpathSync(absoluteDirectory);
  for (const file of all) {
    const absolute = path.join(absoluteDirectory, file);
    if (
      fs.lstatSync(absolute).isSymbolicLink() ||
      !fs.realpathSync(absolute).startsWith(realDirectory + path.sep)
    )
      throw Error(
        "Build-tool files cannot be symbolic links or escape the package: " +
          file,
      );
    const text = fs.readFileSync(absolute, "utf8");
    texts.set(file, text);
    for (const node of sourceImports(text, file).items) {
      const specifier = node.text;
      if (specifier.startsWith(".")) {
        const target = path.posix.normalize(
          path.posix.join(path.posix.dirname(file), specifier),
        );
        const declarationFile = declarations.includes(file);
        const declarationTarget = /\.d\.[cm]?ts$/.test(target)
          ? target
          : target
              .replace(/\.mjs$/, ".d.mts")
              .replace(/\.cjs$/, ".d.cts")
              .replace(/\.js$/, ".d.ts");
        if (
          !(declarationFile
            ? declarations.includes(declarationTarget)
            : runtime.includes(target))
        )
          throw Error(
            "Build-tool local import is not registered or escapes: " +
              specifier,
          );
      } else if (!isBuiltin(specifier)) {
        const dependency = specifier.startsWith("@")
          ? specifier.split("/").slice(0, 2).join("/")
          : specifier.split("/")[0];
        if (!Object.hasOwn(declared, dependency))
          throw Error("Undeclared build-tool dependency: " + specifier);
      }
    }
  }
  const normalize = (file) =>
    typeof file === "string" ? file.replace(/^\.\//, "") : undefined;
  if (!declarations.includes(normalize(manifest.types)))
    throw Error("Build-tool root types must be registered");
  if (
    !manifest.exports ||
    typeof manifest.exports !== "object" ||
    Array.isArray(manifest.exports)
  )
    throw Error("Build-tool public exports must be explicit");
  for (const [entry, conditions] of Object.entries(manifest.exports)) {
    if (entry === "./package.json" && conditions === "./package.json") continue;
    if (
      !(entry === "." || /^\.\/[\w/-]+$/.test(entry)) ||
      !conditions ||
      typeof conditions !== "object" ||
      Array.isArray(conditions)
    )
      throw Error(
        "Build-tool exports require registered runtime and types conditions: " +
          entry,
      );
    if (!declarations.includes(normalize(conditions.types)))
      throw Error("Build-tool exported types must be registered: " + entry);
    const targets = Object.entries(conditions).filter(
      ([key]) => key !== "types",
    );
    if (
      !targets.length ||
      targets.some(([, target]) => !runtime.includes(normalize(target)))
    )
      throw Error("Build-tool exported runtime must be registered: " + entry);
  }
  if (!Object.values(manifest.exports["."] ?? {}).includes("./" + item.entry))
    throw Error("Build-tool root export must use its registered entry");
  return declarations
    .map((file) => `// ${file}\n${texts.get(file).trimEnd()}\n`)
    .join("\n");
}
