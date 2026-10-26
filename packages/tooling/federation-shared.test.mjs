import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CORE_SHARED_VERSION,
  createFederationShared,
  readCoreShareIdentity,
} from "./federation-shared.mjs";

const context = path.resolve(import.meta.dirname, "../../apps/mobile");
function fixture(
  t,
  { name = "@foundation/core", version = "0.2.0", missingEntry = false } = {},
) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-core-share-"),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const module = path.join(directory, "node_modules/@foundation/core");
  fs.mkdirSync(module, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"private":true}');
  fs.writeFileSync(
    path.join(module, "package.json"),
    JSON.stringify({ name, version, type: "module", exports: "./index.js" }),
  );
  // Only package resolution is exercised; this fixture module is never loaded.
  if (!missingEntry)
    fs.writeFileSync(path.join(module, "index.js"), "export {};\n");
  return directory;
}

test("host provides pinned eager Core; remote consumes without a fallback and React/RN policy stays unchanged", () => {
  for (const remote of [false, true]) {
    const shared = createFederationShared({ remote, context });
    assert.deepEqual(shared.react, {
      singleton: true,
      eager: !remote,
      requiredVersion: "19.2.3",
    });
    assert.deepEqual(shared["react-native"], {
      singleton: true,
      eager: !remote,
      requiredVersion: "0.84.0",
    });
    assert.deepEqual(shared["@foundation/core"], {
      singleton: true,
      strictVersion: true,
      requiredVersion: CORE_SHARED_VERSION,
      eager: !remote,
      import: remote ? false : "@foundation/core",
      ...(remote ? {} : { version: CORE_SHARED_VERSION }),
    });
  }
  assert.match(
    readCoreShareIdentity(context).entry,
    /foundation-core\/dist\/index\.js$/,
  );
});

test("trusted build rejects an actually resolved Core version or package identity mismatch", (t) => {
  assert.throws(
    () => createFederationShared({ remote: false, context: fixture(t) }),
    /identity\/version mismatch/,
  );
  assert.throws(
    () =>
      readCoreShareIdentity(
        fixture(t, { name: "other-core", version: CORE_SHARED_VERSION }),
      ),
    /identity\/version mismatch/,
  );
});

test("sharing role and resolution root must be explicit; helper outputs do not retain caller mutations", () => {
  assert.throws(() => createFederationShared({ context }), /explicit boolean/);
  assert.throws(() => readCoreShareIdentity("./relative"), /absolute/);
  const first = createFederationShared({ remote: true, context });
  first["@foundation/core"].requiredVersion = "0.2.0";
  assert.equal(
    createFederationShared({ remote: true, context })["@foundation/core"]
      .requiredVersion,
    CORE_SHARED_VERSION,
  );
});

test("missing public entry is rejected without reading a repository source fallback", (t) => {
  const isolated = fixture(t, {
    version: CORE_SHARED_VERSION,
    missingEntry: true,
  });
  assert.throws(() => readCoreShareIdentity(isolated), {
    code: "MODULE_NOT_FOUND",
  });
});
