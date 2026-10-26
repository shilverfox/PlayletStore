import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { copyPublicPolicyRuntimeInputs } from "./runtime-fixture-inputs.mjs";

const source = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
function fixture(t) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-core-fixture-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("controlled fixture executes canonical compiled Core identity without authored source", (t) => {
  const root = fixture(t);
  copyPublicPolicyRuntimeInputs(root, source);
  assert.equal(
    fs.existsSync(path.join(root, "packages/foundation-core/src")),
    false,
  );
  const probe = `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import {pathToFileURL} from 'node:url';
    import {ModuleScope, ScopeError} from '@foundation/core';
    const target = fs.realpathSync('node_modules/@foundation/core');
    const direct = await import(pathToFileURL(target+'/dist/index.js').href);
    assert.equal(ModuleScope, direct.ModuleScope);
    assert.equal(ScopeError, direct.ScopeError);
    assert.throws(()=>import.meta.resolve('@foundation/core/src/index.ts'),{code:'ERR_PACKAGE_PATH_NOT_EXPORTED'});
    const scope = new ModuleScope({moduleId:'fixture',sessionId:'one'});
    const pending = scope.run(()=>new Promise(()=>{}));
    scope.dispose();
    await assert.rejects(pending,error=>error instanceof ScopeError && error.code==='cancelled');
    console.log('PASS_CANONICAL_CORE_COMPILED_LIFETIME');
  `;
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", probe],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS_CANONICAL_CORE_COMPILED_LIFETIME/);
});

test("controlled fixture refuses an existing Core binding to a different physical package", (t) => {
  const root = fixture(t);
  const link = path.join(root, "node_modules/@foundation/core");
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(path.join(source, "packages/foundation-core"), link, "dir");
  assert.throws(
    () => copyPublicPolicyRuntimeInputs(root, source),
    /fixture package identity mismatch: core/,
  );
});
