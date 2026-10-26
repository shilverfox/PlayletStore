import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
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
      if (
        item.entry !== undefined ||
        manifest.main ||
        manifest.types ||
        manifest.bin ||
        JSON.stringify(manifest.exports) !==
          JSON.stringify({ "./package.json": "./package.json" })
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
      for (const file of item.nativeApiFiles) {
        if (
          typeof file !== "string" ||
          file.includes("\\") ||
          file
            .split("/")
            .some((part) => !part || part === "." || part === "..") ||
          !(item.nativeFiles ?? []).includes(file)
        )
          throw Error("Unregistered native API file: " + file);
      }
    } else if (typeof item.entry !== "string") {
      throw Error("JavaScript delivery entry is required: " + item.name);
    }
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
