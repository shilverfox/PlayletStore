import fs from "node:fs";
import path from "node:path";
import { parseNativeManifest } from "./bom.mjs";

export const CURRENT_PACKAGES_START =
  "<!-- foundation-current-packages:start -->";
export const CURRENT_PACKAGES_END = "<!-- foundation-current-packages:end -->";

const firstParty = /^@foundation\/[a-z0-9][a-z0-9._-]*$/;

function fail(item, file, message) {
  throw Error(`Versioned documents: ${item.name}/${file}: ${message}`);
}

function currentSection(item, file, text) {
  const markers = [
    ...text.matchAll(/<!--\s*foundation-current-packages:([^\s]+)\s*-->/g),
  ];
  if (
    markers.length !== 2 ||
    markers[0][1] !== "start" ||
    markers[1][1] !== "end"
  )
    fail(
      item,
      file,
      "exactly one ordered current-packages marker pair required",
    );
  return text.slice(markers[0].index + markers[0][0].length, markers[1].index);
}

/**
 * Validate only explicitly registered, shipped current-install/identity sections.
 * npm coordinates are the default. Explicit coordinate:'harmony' sections use
 * registered HAR manifests and their exact HAR dependencies, independently of npm.
 * Historical prose outside those sections is intentionally not rewritten or
 * interpreted. External ecosystem versions (for example RNOH) are not validated
 * by this first-party package coordinate contract.
 */
export function validateVersionedDocuments(item, catalog) {
  if (item.versionedDocuments === undefined) return [];
  if (
    !Array.isArray(item.versionedDocuments) ||
    !item.versionedDocuments.length
  )
    fail(item, "catalog", "nonempty versionedDocuments array required");
  const members = new Map(catalog.packages.map((entry) => [entry.name, entry]));
  const documents = new Set();
  const harmonyManifests = new Map();
  function harmonyManifest(target, document) {
    if (harmonyManifests.has(target.name))
      return harmonyManifests.get(target.name);
    const relative = "harmony/oh-package.json5";
    if (
      !target.nativeFiles?.includes(relative) ||
      !target.manifest.files?.includes(relative)
    )
      fail(item, document, `unregistered Harmony manifest for ${target.name}`);
    let absolute = target.absoluteDirectory;
    for (const component of relative.split("/")) {
      absolute = path.join(absolute, component);
      if (fs.lstatSync(absolute).isSymbolicLink())
        fail(item, document, "Harmony manifest cannot use symbolic links");
    }
    if (
      !fs.statSync(absolute).isFile() ||
      !fs
        .realpathSync(absolute)
        .startsWith(fs.realpathSync(target.absoluteDirectory) + path.sep)
    )
      fail(item, document, "Harmony manifest must remain inside its package");
    const manifest = parseNativeManifest(
      fs.readFileSync(absolute, "utf8"),
      absolute,
    );
    if (
      manifest.name !== target.name ||
      !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(manifest.version ?? "")
    )
      fail(item, document, `invalid Harmony coordinate for ${target.name}`);
    harmonyManifests.set(target.name, manifest);
    return manifest;
  }
  return item.versionedDocuments.map((entry) => {
    const file = entry?.file;
    if (
      !entry ||
      typeof entry !== "object" ||
      Array.isArray(entry) ||
      Object.keys(entry).some(
        (key) => !["file", "packages", "coordinate"].includes(key),
      ) ||
      (entry.coordinate !== undefined &&
        !["npm", "harmony"].includes(entry.coordinate)) ||
      typeof file !== "string" ||
      !file.endsWith(".md") ||
      path.isAbsolute(file) ||
      file.includes("\\") ||
      file.split("/").some((part) => !part || part === "." || part === "..") ||
      documents.has(file)
    )
      fail(
        item,
        String(file),
        "invalid or duplicate current document registration",
      );
    documents.add(file);
    if (!item.manifest.files?.includes(file))
      fail(item, file, "current document must be an explicit published file");
    if (
      !Array.isArray(entry.packages) ||
      !entry.packages.length ||
      new Set(entry.packages).size !== entry.packages.length ||
      !entry.packages.every(
        (name) => typeof name === "string" && firstParty.test(name),
      ) ||
      !entry.packages.includes(item.name)
    )
      fail(
        item,
        file,
        "unique first-party references including package identity required",
      );

    const expected = new Map();
    const harmony = entry.coordinate === "harmony";
    const ownerManifest = harmony ? harmonyManifest(item, file) : item.manifest;
    for (const name of entry.packages) {
      const target = members.get(name);
      if (!target?.manifest?.version)
        fail(item, file, `unknown catalog package ${name}`);
      const selectedManifest = harmony
        ? harmonyManifest(target, file)
        : target.manifest;
      if (name === item.name) {
        if (selectedManifest.version !== ownerManifest.version)
          fail(item, file, "package identity disagrees with catalog manifest");
      } else {
        const pins = (
          harmony
            ? [ownerManifest.dependencies?.[name]]
            : [
                item.manifest.dependencies?.[name],
                item.manifest.peerDependencies?.[name],
              ]
        ).filter((value) => value !== undefined);
        if (
          !pins.length ||
          pins.some((pin) => pin !== selectedManifest.version)
        )
          fail(
            item,
            file,
            `reference ${name} must match an exact declared ${harmony ? "HAR dependency and HAR" : "dependency/peer and catalog"} version`,
          );
      }
      expected.set(name, selectedManifest.version);
    }

    let absolute = item.absoluteDirectory;
    for (const component of file.split("/")) {
      absolute = path.join(absolute, component);
      if (fs.lstatSync(absolute).isSymbolicLink())
        fail(item, file, "current document cannot use symbolic links");
    }
    const realRoot = fs.realpathSync(item.absoluteDirectory);
    if (
      !fs.realpathSync(absolute).startsWith(realRoot + path.sep) ||
      !fs.statSync(absolute).isFile()
    )
      fail(item, file, "current document must remain inside its package");
    const section = currentSection(
      item,
      file,
      fs.readFileSync(absolute, "utf8"),
    );
    const seen = new Map(entry.packages.map((name) => [name, 0]));
    for (const match of section.matchAll(
      /(@foundation\/[A-Za-z0-9._-]+)(?:@([^\s`"'<>()[\]{},;]*))?/g,
    )) {
      const name = match[1];
      // A prose terminal full stop is not part of an npm version coordinate.
      const version = match[2]?.replace(/[.!?]$/, "");
      if (!expected.has(name))
        fail(item, file, `unregistered current package reference ${name}`);
      if (version !== expected.get(name))
        fail(
          item,
          file,
          `current package version mismatch for ${name}: expected ${expected.get(name)}, found ${version || "unversioned"}`,
        );
      seen.set(name, seen.get(name) + 1);
    }
    for (const [name, references] of seen)
      if (!references)
        fail(
          item,
          file,
          `missing current package coordinate ${name}@${expected.get(name)}`,
        );
    return {
      file,
      packages: [...seen].map(([name, references]) => ({
        name,
        version: expected.get(name),
        references,
      })),
    };
  });
}
