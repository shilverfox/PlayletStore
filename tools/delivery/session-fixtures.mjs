import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { root } from "./catalog.mjs";
import { sourceImports } from "./build-packages.mjs";

const entries = [
  ["session.test.ts", "@foundation/session"],
  ["restoration.test.ts", "@foundation/session/restoration"],
  ["fenced-v2.test.ts", "@foundation/session/fenced-v2"],
];

/** Reuse coordinator behavior tests against installed public implementations.
 * NativeSession/credential stores in these tests are explicit JS test ports.
 * No native persistence, real credential vault or OS Session support is implied.
 */
export function rewriteSessionFixture(source, entry) {
  const selected = entries.find(([name]) => name === entry);
  if (!selected) throw Error("Unknown Session fixture: " + entry);
  const expected = {
    "session.test.ts": "./src/index.ts",
    "restoration.test.ts": "./src/restoration.ts",
    "fenced-v2.test.ts": "./src/fenced-v2.ts",
  }[entry];
  const { ast, items } = sourceImports(source, entry);
  let replacements = 0;
  for (const item of items.reverse()) {
    if (item.text !== expected) continue;
    source =
      source.slice(0, item.getStart(ast)) +
      JSON.stringify(selected[1]) +
      source.slice(item.end);
    replacements++;
  }
  if (!replacements)
    throw Error("Session fixture has no expected product import");
  for (const item of sourceImports(source, entry).items)
    if (!item.text.startsWith("node:") && item.text !== selected[1])
      throw Error("Unmapped Session fixture dependency: " + item.text);
  return { source, replacements, publicEntry: selected[1] };
}

export function captureSessionFixtures(base = root) {
  return [...entries.map(([name]) => name), "delivery-contract.test.ts"].map(
    (name) => {
      const sourcePath = "packages/foundation-session/" + name;
      const bytes = fs.readFileSync(path.join(base, sourcePath));
      return {
        sourcePath,
        destination: "installed-session-" + name,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        bytes: bytes.length,
        source: bytes.toString("utf8"),
        name,
      };
    },
  );
}

export function stageSessionFixtures(consumer, fixtures) {
  const regressionFiles = [],
    inputs = {},
    transformations = {};
  for (const fixture of fixtures) {
    // This authored contract test already uses public entries. Its computed
    // imports intentionally test package-exports refusal; preserve them intact.
    const transformed =
      fixture.name === "delivery-contract.test.ts"
        ? {
            source: fixture.source,
            replacements: 0,
            publicEntry: "authored public-entry contract test; no rewrite",
          }
        : rewriteSessionFixture(fixture.source, fixture.name);
    const target = path.join(consumer, fixture.destination);
    fs.writeFileSync(target, transformed.source);
    regressionFiles.push(target);
    inputs[fixture.sourcePath] = fixture.sha256;
    transformations[fixture.sourcePath] = {
      publicEntry: transformed.publicEntry,
      replacements: transformed.replacements,
      installedFixtureSHA256: createHash("sha256")
        .update(transformed.source)
        .digest("hex"),
    };
  }
  return { regressionFiles, inputs, transformations };
}
