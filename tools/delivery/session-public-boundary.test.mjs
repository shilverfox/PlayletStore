import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  checkSessionPublicBoundary,
  validateSessionReferences,
} from "./session-public-boundary.mjs";
test("Session public entries accept their reviewed subpaths and reject private exports", () => {
  for (const entry of [
    "@foundation/session",
    "@foundation/session/fenced-v2",
    "@foundation/session/restoration",
    "@foundation/session/storage-cleanup",
    "@foundation/session/image-cleanup",
    "@foundation/session/host-v3",
    "@foundation/scoped-storage",
    "@foundation/scoped-storage/v3",
  ])
    assert.deepEqual(
      validateSessionReferences(
        `import ${JSON.stringify(entry)}`,
        "apps/mobile/index.js",
      ),
      [entry],
    );
  for (const entry of [
    "@foundation/session/src/index.ts",
    "@foundation/session/dist/index.js",
    "@foundation/scoped-storage/node",
    "@foundation/scoped-storage/dist/canonical.js",
  ])
    assert.throws(
      () =>
        validateSessionReferences(
          `require.resolve(${JSON.stringify(entry)})`,
          "apps/mobile/index.js",
        ),
      /Unpublished/,
    );
});
test("Boot and shared release contracts accept only reviewed public entries", () => {
  for (const entry of [
    "@foundation/boot",
    "@foundation/release-contracts",
    "@foundation/release-contracts/validation",
  ])
    assert.deepEqual(
      validateSessionReferences(
        `export * from ${JSON.stringify(entry)}`,
        "apps/mobile/index.js",
      ),
      [entry],
    );
  for (const entry of [
    "@foundation/boot/src/index.ts",
    "@foundation/boot/dist/index.js",
    "@foundation/release-contracts/node",
    "@foundation/release-contracts/dist/validation.js",
  ])
    assert.throws(
      () =>
        validateSessionReferences(
          `require(${JSON.stringify(entry)})`,
          "apps/mobile/index.js",
        ),
      /Unpublished Boot\/Release contracts entry/,
    );
  for (const text of [
    'import "../../packages/foundation-boot/src/index.ts";',
    'type T=import("../../packages/foundation-release-contracts/src/index.ts");',
    'export * from "../../packages/foundation-release-contracts/dist/validation.js";',
    'import("../../packages/foundation-boot/dist/index.js");',
  ])
    assert.throws(
      () => validateSessionReferences(text, "apps/mobile/index.js"),
      /Boot\/Release contracts consumer must use a public entry/,
    );
  assert.doesNotThrow(() =>
    validateSessionReferences(
      'import "./validation.ts";',
      "packages/foundation-release-contracts/src/index.ts",
    ),
  );
  assert.throws(
    () =>
      validateSessionReferences(
        'import "../foundation-release-contracts/src/index.ts";',
        "packages/foundation-boot/index.ts",
      ),
    /public entry/,
  );
});
test("Session source escapes are rejected in runtime and type imports including dynamic options", () => {
  for (const source of [
    'import "../../packages/foundation-session/src/fenced-v2.ts";',
    'export * from "../../packages/foundation-storage/dist/index.js";',
    'type T=import("../../packages/foundation-session/src/restoration.ts");',
    'import("../../packages/foundation-session/src/index.ts",{with:{type:"json"}});',
  ])
    assert.throws(
      () => validateSessionReferences(source, "apps/mobile/index.js"),
      /public entry/,
    );
  assert.doesNotThrow(() =>
    validateSessionReferences(
      'import "./index.ts";',
      "packages/foundation-storage/src/node.ts",
    ),
  );
  assert.throws(
    () =>
      validateSessionReferences(
        'import "../../foundation-storage/src/index.ts";',
        "packages/foundation-session/src/fenced-v2.ts",
      ),
    /public entry/,
  );
});
test("Current authored consumers use public Session and ScopedStorage entries", () => {
  const result = checkSessionPublicBoundary();
  assert.equal(result.status, "passed");
  assert.ok(result.consumers.length > 0);
});
test("Shallow mobile and Harmony runtime entries cannot escape through private sources", (t) => {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-session-boundary-"),
  );
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  for (const directory of ["apps/mobile", "apps/harmony"]) {
    const app = path.join(base, directory);
    fs.mkdirSync(app, { recursive: true });
    const entry = path.join(app, "index.production.js");
    fs.writeFileSync(
      entry,
      'import "../../packages/foundation-session/src/fenced-v2.ts";',
    );
    assert.throws(() => checkSessionPublicBoundary(base), /public entry/);
    fs.writeFileSync(entry, 'import "@foundation/session/fenced-v2";');
    assert.equal(checkSessionPublicBoundary(base).status, "passed");
  }
});
