import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const root = path.resolve(import.meta.dirname, "../../..");
const bom = JSON.parse(
  fs.readFileSync(path.join(root, "foundation.bom.json"), "utf8"),
);
const packages = new Map(bom.packages.map((item) => [item.name, item]));

/** The generator must follow the reviewed current BOM, never this test's old pins. */
export function currentSdkVersion(name) {
  const item = packages.get(name);
  assert.ok(item, "Selected first-party package missing from BOM: " + name);
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, item.directory, "package.json"), "utf8"),
  );
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, item.version, "BOM/manifest drift: " + name);
  return item.version;
}

export function assertCurrentSdkCoordinates(manifest) {
  const selected = [];
  for (const kind of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
  ])
    for (const [name, version] of Object.entries(manifest[kind] ?? {})) {
      if (!name.startsWith("@foundation/")) continue;
      assert.equal(
        version,
        currentSdkVersion(name),
        kind + " exact coordinate: " + name,
      );
      selected.push(name);
    }
  assert.ok(selected.includes("@foundation/session"));
  assert.ok(selected.includes("@foundation/native-session"));
  return selected;
}
