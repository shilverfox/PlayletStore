import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { checkBom } from "./bom.mjs";
import { sourceImports, packageBuildLayout } from "./build-packages.mjs";
import { directInvocation, readCatalog, root } from "./catalog.mjs";
import { validateVersionedDocuments } from "./versioned-documents.mjs";
import { checkCorePublicBoundary } from "./core-public-boundary.mjs";
import { validateBuildToolBoundary } from "./build-tool-boundary.mjs";
import { checkSessionPublicBoundary } from "./session-public-boundary.mjs";
import {
  collectNativeBridgeContract,
  assertNativeBridgeContract,
  baselinePath as nativeBridgeBaseline,
} from "./native-bridge-contract.mjs";

/** Explicit public re-exports must include their declarations, not merely the
 * Index export line. Native implementation files remain separately registered. */
export function validateNativeApiClosure(item) {
  for (const file of item.nativeApiFiles ?? []) {
    if (!file.endsWith(".ets")) continue;
    const source = fs.readFileSync(
      path.join(item.absoluteDirectory, file),
      "utf8",
    );
    for (const node of sourceImports(source, file).items) {
      if (!ts.isExportDeclaration(node.parent) || !node.text.startsWith("."))
        continue;
      const target = path.posix.normalize(
        path.posix.join(path.posix.dirname(file), node.text),
      );
      const resolved = target.endsWith(".ets") ? target : target + ".ets";
      if (!item.nativeApiFiles.includes(resolved))
        throw Error(
          "Public native re-export is absent from API baseline: " + resolved,
        );
    }
  }
}

export function checkPackages({ updateApi = false } = {}) {
  checkBom(
    JSON.parse(fs.readFileSync(path.join(root, "foundation.bom.json"), "utf8")),
  );
  checkCorePublicBoundary();
  checkSessionPublicBoundary();
  const catalog = readCatalog();
  assertNativeBridgeContract(
    collectNativeBridgeContract({ catalog }),
    JSON.parse(fs.readFileSync(nativeBridgeBaseline, "utf8")),
  );
  const results = [];
  for (const item of catalog.packages) {
    const manifest = item.manifest;
    for (const [dependency, version] of Object.entries(
      manifest.dependencies ?? {},
    )) {
      if (
        !catalog.packages.some(
          (row) => row.name === dependency && row.manifest.version === version,
        ) &&
        item.externalDependencies?.[dependency] !== version
      )
        throw Error("Unversioned/unregistered dependency: " + dependency);
    }
    if (!fs.existsSync(path.join(item.absoluteDirectory, "README.md")))
      throw Error("Missing package README: " + item.name);
    validateVersionedDocuments(item, catalog);
    if (item.nativeOnly) {
      validateNativeApiClosure(item);
      const declaration = item.nativeApiFiles
        .map((file) => {
          const absolute = path.join(item.absoluteDirectory, file);
          if (
            fs.lstatSync(absolute).isSymbolicLink() ||
            !fs
              .realpathSync(absolute)
              .startsWith(fs.realpathSync(item.absoluteDirectory) + path.sep)
          )
            throw Error("Native API files cannot be symbolic links: " + file);
          return `// ${file}\n${fs.readFileSync(absolute, "utf8").trimEnd()}\n`;
        })
        .join("\n");
      const api = path.join(
        root,
        "docs/foundation-v2/api",
        item.name.split("/")[1] + ".native-api.txt",
      );
      if (updateApi) {
        fs.mkdirSync(path.dirname(api), { recursive: true });
        fs.writeFileSync(api, declaration);
      }
      if (!fs.existsSync(api) || fs.readFileSync(api, "utf8") !== declaration)
        throw Error(
          "Native API baseline changed; review compatibility and CHANGELOG before --update-api: " +
            item.name,
        );
    } else if (item.buildTool === true) {
      const declaration = validateBuildToolBoundary(item);
      const api = path.join(
        root,
        "docs/foundation-v2/api",
        item.name.split("/")[1] + ".api.d.ts",
      );
      if (updateApi) {
        fs.mkdirSync(path.dirname(api), { recursive: true });
        fs.writeFileSync(api, declaration);
      }
      if (!fs.existsSync(api) || fs.readFileSync(api, "utf8") !== declaration)
        throw Error(
          "Build-tool API baseline changed; review compatibility and CHANGELOG before --update-api: " +
            item.name,
        );
    } else if (packageBuildLayout(item)) {
      const layout = packageBuildLayout(item);
      for (const name of layout.outputs) {
        const source = fs.readFileSync(
          path.join(item.absoluteDirectory, "dist", name),
          "utf8",
        );
        for (const node of sourceImports(source).items) {
          const specifier = node.text;
          if (
            specifier.startsWith("node:") &&
            (item.nodeEntryFiles ?? []).includes(name)
          )
            continue;
          if (specifier.startsWith(".")) {
            const target = path.posix.normalize(
              path.posix.join(path.posix.dirname(name), specifier),
            );
            if (!layout.outputs.includes(target))
              throw Error(
                "Published local import escapes explicit graph: " + specifier,
              );
            continue;
          }
          const packageName = specifier.startsWith("@")
            ? specifier.split("/").slice(0, 2).join("/")
            : specifier.split("/")[0];
          if (
            specifier.startsWith("/") ||
            !(
              Object.hasOwn(manifest.dependencies ?? {}, packageName) ||
              Object.hasOwn(manifest.peerDependencies ?? {}, packageName)
            )
          )
            throw Error(
              "Published dependency escapes or is undeclared: " + specifier,
            );
        }
      }
      const declarations = layout.outputs
        .filter((file) => file.endsWith(".d.ts"))
        .sort();
      const declaration = declarations
        .map((file) => {
          const content = fs.readFileSync(
            path.join(item.absoluteDirectory, "dist", file),
            "utf8",
          );
          return declarations.length === 1
            ? content
            : `// ${file}\n${content.trimEnd()}\n`;
        })
        .join(declarations.length === 1 ? "" : "\n");
      const api = path.join(
        root,
        "docs/foundation-v2/api",
        item.name.split("/")[1] + ".api.d.ts",
      );
      if (updateApi) {
        fs.mkdirSync(path.dirname(api), { recursive: true });
        fs.writeFileSync(api, declaration);
      }
      if (!fs.existsSync(api) || fs.readFileSync(api, "utf8") !== declaration)
        throw Error(
          "API baseline changed; review compatibility and CHANGELOG before --update-api: " +
            item.name,
        );
    }
    results.push({
      name: item.name,
      version: manifest.version,
      status: "passed",
    });
  }
  return results;
}

if (directInvocation(import.meta.url))
  console.log(
    JSON.stringify(
      checkPackages({ updateApi: process.argv.includes("--update-api") }),
      null,
      2,
    ),
  );
