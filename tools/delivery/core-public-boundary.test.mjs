import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  validateCoreReferences,
  checkCorePublicBoundary,
} from "./core-public-boundary.mjs";
import { ModuleScope, ScopeError } from "@foundation/core";
import { SessionManager } from "@foundation/session";

test("Core public boundary rejects literal private source/dist references across module syntaxes", () => {
  const filename = "packages/foundation-fixture/src/index.ts";
  for (const statement of [
    'import {ModuleScope} from "../../foundation-core/src/index.ts";',
    'export {ModuleScope} from "../../foundation-core/dist/index.js";',
    'type Scope = import("../../foundation-core/src/index.ts").ModuleScope;',
    'const value = import("@foundation/core/dist/index.js");',
    'const value = require("../../foundation-core/src/index.ts");',
    'const value = require.resolve("../../foundation-core/dist/index.js");',
    'const value = require.resolve("@foundation/core/dist/index.js", {paths: ["/tmp"]});',
    'const value = import("@foundation/core/dist/index.js", {});',
    'import {ModuleScope} from "../../foundation-core/src/../dist/index.js";',
  ])
    assert.throws(
      () => validateCoreReferences(statement, filename),
      /public root/,
    );
  assert.deepEqual(
    validateCoreReferences(
      'import type {ModuleScope} from "@foundation/core"; // ../../foundation-core/src/index.ts\nconst text="../../foundation-core/src/index.ts";',
      filename,
    ),
    ["@foundation/core"],
  );
  assert.deepEqual(
    validateCoreReferences(
      'export {ModuleScope} from "./index.ts";',
      "packages/foundation-core/src/own.ts",
    ),
    [],
  );
});

test("actual Session scopes use the public Core constructor and errors before and after transition", async () => {
  const session = new SessionManager({
    id: "public-core-regression",
    store: { write: async () => {}, clear: async () => {} },
    cleanup: async () => {},
    refresh: async () => ({ accessToken: "fixture" }),
    refreshTimeoutMs: 100,
  });
  const old = session.scope;
  assert.equal(Object.getPrototypeOf(old), ModuleScope.prototype);
  assert.ok(old instanceof ModuleScope);
  let released = 0;
  old.add(() => {
    released++;
  });
  await session.switchAccount("account", { accessToken: "fixture" });
  assert.equal(released, 1);
  assert.ok(old.signal.aborted);
  assert.equal(Object.getPrototypeOf(session.scope), ModuleScope.prototype);
  await assert.rejects(
    old.run(() => 1),
    (error) => error instanceof ScopeError && error.code === "disposed",
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    session.scope.run(() => 1, { signal: controller.signal }),
    (error) => error instanceof ScopeError && error.code === "cancelled",
  );
  session.scope.dispose();
});

test("all current authored Core consumers use the public root", () => {
  const report = checkCorePublicBoundary();
  assert.ok(report.checkedFiles > 0);
  assert.ok(report.consumers.length > 0);
});

test("repository guard covers shallow mobile and Harmony app entry files", (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-core-entry-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.mkdirSync(path.join(base, "packages/foundation-fixture/src"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(base, "packages/foundation-fixture/src/index.ts"),
    'import {ModuleScope} from "@foundation/core";',
  );
  for (const name of [
    "apps/mobile/index.js",
    "apps/mobile/index.production.js",
    "apps/harmony/index.js",
    "apps/harmony/HostServices.js",
  ]) {
    const file = path.join(base, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      'import {ModuleScope} from "../../packages/foundation-core/src/index.ts";',
    );
    assert.throws(() => checkCorePublicBoundary(base), /public root/);
    fs.writeFileSync(file, 'import {ModuleScope} from "@foundation/core";');
    assert.ok(
      checkCorePublicBoundary(base).consumers.some(
        (item) => item.file === name,
      ),
    );
  }
  fs.mkdirSync(path.join(base, "apps/harmony/node_modules/ignored"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(base, "apps/harmony/node_modules/ignored/index.js"),
    'import {ModuleScope} from "../../../packages/foundation-core/src/index.ts";',
  );
  assert.equal(checkCorePublicBoundary(base).status, "passed");
});
