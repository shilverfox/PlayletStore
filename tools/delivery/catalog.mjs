import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateExternalNativeRegistry } from "./native-declarations.mjs";

export const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

/** Native API snapshots apply to native-only and JS/native hybrid packages. */
export function validateNativeApiFiles(item, directory, manifest) {
  if (
    !Array.isArray(item.nativeApiFiles) ||
    !item.nativeApiFiles.length ||
    new Set(item.nativeApiFiles).size !== item.nativeApiFiles.length
  )
    throw Error("Invalid native API files: " + item.name);
  for (const file of item.nativeApiFiles) {
    const typeEntry = Object.entries(item.nativeTypeExports ?? {}).find(
      ([, value]) => value === file,
    );
    const nativeType =
      item.nativeOnly === true &&
      typeEntry &&
      /^[A-Za-z0-9][A-Za-z0-9._-]*\.d\.ts$/.test(file) &&
      JSON.stringify(manifest.exports?.[typeEntry[0]]) ===
        JSON.stringify({ types: "./" + file });
    if (
      typeof file !== "string" ||
      file.includes("\\") ||
      file.split("/").some((part) => !part || part === "." || part === "..") ||
      (!nativeType &&
        !/^(?:(?:android|ios|harmony)\/|[^/]+\.podspec$|react-native\.config\.(?:js|cjs)$)/.test(
          file,
        )) ||
      !Array.isArray(item.nativeFiles) ||
      !item.nativeFiles.includes(file) ||
      !Array.isArray(manifest.files) ||
      !manifest.files.includes(file)
    )
      throw Error("Unregistered native API file: " + file);
    const absolute = path.join(directory, file);
    if (
      fs.lstatSync(absolute).isSymbolicLink() ||
      !fs.statSync(absolute).isFile() ||
      fs.realpathSync(absolute) !== path.join(fs.realpathSync(directory), file)
    )
      throw Error("Native API files cannot be symbolic links: " + file);
  }
}

export function readCatalog(base = root) {
  const catalog = JSON.parse(
    fs.readFileSync(path.join(base, "foundation.packages.json"), "utf8"),
  );
  if (
    catalog.schemaVersion !== 1 ||
    !Array.isArray(catalog.packages) ||
    !catalog.packages.length
  )
    throw Error("Invalid delivery catalog");
  const names = new Set();
  for (const item of catalog.packages) {
    const directory = path.resolve(base, item.directory);
    if (!directory.startsWith(base + path.sep) || names.has(item.name))
      throw Error("Invalid or duplicate package directory/name");
    names.add(item.name);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(directory, "package.json"), "utf8"),
    );
    if (
      manifest.name !== item.name ||
      manifest.version !== (item.version ?? catalog.release) ||
      manifest.private === true
    )
      throw Error("Package identity/release mismatch: " + item.name);
    if (item.nativeOnly === true) {
      const nativeExports = { "./package.json": "./package.json" };
      const typeExports = item.nativeTypeExports ?? {};
      if (
        !typeExports ||
        typeof typeExports !== "object" ||
        Array.isArray(typeExports)
      )
        throw Error("Invalid native type exports: " + item.name);
      for (const [subpath, file] of Object.entries(typeExports)) {
        if (
          !/^\.\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(subpath) ||
          subpath === "./package.json" ||
          typeof file !== "string" ||
          !/^[A-Za-z0-9][A-Za-z0-9._-]*\.d\.ts$/.test(file) ||
          !(item.nativeFiles ?? []).includes(file) ||
          !(item.nativeApiFiles ?? []).includes(file) ||
          !(manifest.files ?? []).includes(file)
        )
          throw Error("Unregistered native type export: " + item.name);
        nativeExports[subpath] = { types: "./" + file };
      }
      if (
        item.entry !== undefined ||
        manifest.main ||
        manifest.types ||
        manifest.bin ||
        JSON.stringify(manifest.exports) !== JSON.stringify(nativeExports)
      )
        throw Error(
          "Native-only package must not advertise a JavaScript entry: " +
            item.name,
        );
      if (!Array.isArray(item.nativeApiFiles) || !item.nativeApiFiles.length)
        throw Error(
          "Native-only package requires reviewed native API files: " +
            item.name,
        );
    } else if (typeof item.entry !== "string") {
      throw Error("JavaScript delivery entry is required: " + item.name);
    }
    if (item.nativeApiFiles !== undefined)
      validateNativeApiFiles(item, directory, manifest);
    const external = item.externalDependencies ?? {};
    if (!external || typeof external !== "object" || Array.isArray(external))
      throw Error("Invalid external dependency registry: " + item.name);
    for (const [name, version] of Object.entries(external)) {
      if (
        name.startsWith("@foundation/") ||
        typeof version !== "string" ||
        !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) ||
        manifest.dependencies?.[name] !== version
      )
        throw Error("External dependencies must be explicitly pinned: " + name);
    }
    validateExternalNativeRegistry(item, manifest);
    item.manifest = manifest;
    item.absoluteDirectory = directory;
  }
  return catalog;
}

export function directInvocation(url) {
  // Imports from `node --input-type=module -` have argv[1] === "-".
  // Importing a reusable delivery helper must not attempt to resolve stdin.
  if (!process.argv[1] || process.argv[1] === "-") return false;
  return fs.realpathSync(process.argv[1]) === fileURLToPath(url);
}
