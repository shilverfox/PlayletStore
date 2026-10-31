import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { directInvocation, readCatalog, root } from "./catalog.mjs";
import { checkPackages } from "./check-packages.mjs";
import { buildPackages } from "./build-packages.mjs";

export function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error || result.status !== 0)
    throw Error(
      `${command} ${args.join(" ")}\n${result.error?.message ?? ""}\n${result.stdout}\n${result.stderr}`,
    );
  return result.stdout;
}

/** Archive paths are immutable. In particular, never let npm truncate a file
 * that may be hard-linked to another retained verification artifact. */
export function publishArchive(candidate, target) {
  const regular = (file) => {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink())
      throw Error("Archive must be a regular file: " + file);
  };
  const digest = (file) =>
    createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  regular(candidate);
  try {
    fs.linkSync(candidate, target);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    regular(target);
    if (digest(candidate) !== digest(target))
      throw Error(
        "Refusing to overwrite immutable archive; use a new version/output: " +
          target,
      );
  }
}

/** Native source is published only when each file is registered explicitly.
 * Development and generated build trees stay forbidden for every package.
 */
export function validatePublishedFiles(item, archive) {
  const nativeFiles = item.nativeFiles ?? [];
  const vendorFiles = item.vendorFiles ?? [];
  const nativeTypes = new Set();
  for (const [entry, file] of Object.entries(item.nativeTypeExports ?? {})) {
    if (
      !item.nativeOnly ||
      !/^\.\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(entry) ||
      typeof file !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]*\.d\.ts$/.test(file) ||
      !nativeFiles.includes(file) ||
      !item.nativeApiFiles?.includes(file) ||
      JSON.stringify(item.manifest.exports?.[entry]) !==
        JSON.stringify({ types: "./" + file })
    )
      throw Error("Invalid native type publication: " + entry);
    nativeTypes.add(file);
  }
  if (
    !Array.isArray(nativeFiles) ||
    new Set(nativeFiles).size !== nativeFiles.length
  )
    throw Error("Invalid native publication boundary: " + item.name);
  const development =
    /(^|\/)(?:node_modules|artifacts|test|tests|__tests__|build|\.gradle|\.hvigor|oh_modules)(?:\/|$)|\.test\.|^harmony\/(?:BuildProfile\.ets|oh-package-lock\.json5)$/;
  for (const file of nativeFiles) {
    if (
      typeof file !== "string" ||
      file.includes("\\") ||
      file.split("/").some((part) => !part || part === "." || part === "..") ||
      (!nativeTypes.has(file) &&
        !/^(?:(?:android|ios|harmony)\/|[^/]+\.podspec$|react-native\.config\.(?:js|cjs)$)/.test(
          file,
        )) ||
      development.test(file) ||
      !item.manifest.files.includes(file)
    )
      throw Error("Invalid native publication file: " + file);
  }
  if (
    !Array.isArray(vendorFiles) ||
    new Set(vendorFiles).size !== vendorFiles.length
  )
    throw Error("Invalid vendored publication boundary: " + item.name);
  for (const file of vendorFiles) {
    if (
      typeof file !== "string" ||
      !file.startsWith("vendor/") ||
      file.includes("\\") ||
      file.split("/").some((p) => !p || p === "." || p === "..") ||
      development.test(file) ||
      !item.manifest.files.includes(file)
    )
      throw Error("Invalid vendored publication file: " + file);
  }
  const expected = [...item.manifest.files, "package.json"].sort();
  const actual = archive.files.map((file) => file.path).sort();
  if (JSON.stringify(expected) !== JSON.stringify(actual))
    throw Error(
      "Published file list differs from explicit whitelist: " + item.name,
    );
  for (const file of actual) {
    if (development.test(file))
      throw Error("Development files leaked into package: " + file);
    if (file.startsWith("vendor/") && !vendorFiles.includes(file))
      throw Error("Unregistered vendored file: " + file);
    if (
      /^(?:android|ios|harmony)\//.test(file) ||
      /\.podspec$|^react-native\.config\./.test(file)
    ) {
      if (!nativeFiles.includes(file))
        throw Error("Unregistered native file: " + file);
    }
  }
  const budget = item.sizeBudget ?? {
    archiveBytes: 256 * 1024,
    unpackedBytes: 1024 * 1024,
  };
  const nativeSourceBudget =
    item.nativeOnly === true &&
    nativeFiles.length > 0 &&
    vendorFiles.length === 0;
  if (
    item.sizeBudget &&
    (!Number.isSafeInteger(budget.archiveBytes) ||
      !Number.isSafeInteger(budget.unpackedBytes) ||
      budget.archiveBytes < 1 ||
      budget.unpackedBytes < 1 ||
      budget.archiveBytes >
        (nativeSourceBudget ? 1024 * 1024 : 32 * 1024 * 1024) ||
      budget.unpackedBytes >
        (nativeSourceBudget ? 4 * 1024 * 1024 : 64 * 1024 * 1024) ||
      typeof budget.reason !== "string" ||
      !budget.reason.trim() ||
      (!vendorFiles.length && !nativeSourceBudget))
  )
    throw Error("Invalid reviewed publication size budget: " + item.name);
  if (
    archive.size > budget.archiveBytes ||
    archive.unpackedSize > budget.unpackedBytes
  )
    throw Error("Package exceeded its delivery size budget: " + item.name);
}

/** Validate pinned source archives/CA before publication, without extracting a
 * third-party source tree or copying its build cache into the npm package. */
export function validateVendoredInputs(item) {
  if (!item.vendorFiles?.length) return;
  if (
    !item.vendorFiles.includes("vendor/sources.json") ||
    !item.vendorFiles.some((file) => file.startsWith("vendor/licenses/"))
  )
    throw Error("Vendored inputs require source hashes and license files");
  const manifest = JSON.parse(
    fs.readFileSync(
      path.join(item.absoluteDirectory, "vendor/sources.json"),
      "utf8",
    ),
  );
  if (
    manifest.schemaVersion !== 1 ||
    !Array.isArray(manifest.sources) ||
    !manifest.sources.length
  )
    throw Error("Invalid vendored source manifest");
  const seen = new Set();
  for (const input of manifest.sources) {
    const file = "vendor/" + input.file;
    if (
      typeof input.file !== "string" ||
      input.file.includes("\\") ||
      input.file.split("/").some((p) => !p || p === "." || p === "..") ||
      !item.vendorFiles.includes(file) ||
      seen.has(file)
    )
      throw Error("Unregistered or duplicate pinned input: " + file);
    seen.add(file);
    const absolute = path.join(item.absoluteDirectory, file);
    if (
      fs.lstatSync(absolute).isSymbolicLink() ||
      !fs
        .realpathSync(absolute)
        .startsWith(fs.realpathSync(item.absoluteDirectory) + path.sep)
    )
      throw Error("Vendored input escapes package: " + file);
    const bytes = fs.readFileSync(absolute);
    if (
      bytes.length !== input.size ||
      createHash("sha256").update(bytes).digest("hex") !== input.sha256
    )
      throw Error("Pinned source bytes changed: " + file);
  }
}

export function packPackages(
  destination = path.join(root, "artifacts/foundation-v2/packages"),
) {
  // npm pack runs in each package directory; resolve the caller's path first.
  destination = path.resolve(destination);
  // Packing is also a public entrypoint: never ship a stale dist after a source edit.
  buildPackages();
  checkPackages();
  fs.mkdirSync(destination, { recursive: true });
  const staging = fs.mkdtempSync(path.join(destination, ".pack-"));
  try {
    return readCatalog().packages.map((item) => {
      validateVendoredInputs(item);
      const output = JSON.parse(
        run(
          "npm",
          ["pack", "--json", "--ignore-scripts", "--pack-destination", staging],
          item.absoluteDirectory,
        ),
      );
      const archive = output[0];
      validatePublishedFiles(item, archive);
      if (
        typeof archive.filename !== "string" ||
        path.basename(archive.filename) !== archive.filename
      )
        throw Error("npm returned an invalid archive filename");
      publishArchive(
        path.join(staging, archive.filename),
        path.join(destination, archive.filename),
      );
      return {
        name: item.name,
        version: item.manifest.version,
        path: path.join(destination, archive.filename),
        bytes: archive.size,
        unpackedBytes: archive.unpackedSize,
        integrity: archive.integrity,
        files: archive.files.map((file) => file.path),
      };
    });
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

if (directInvocation(import.meta.url))
  console.log(JSON.stringify(packPackages(process.argv[2]), null, 2));
