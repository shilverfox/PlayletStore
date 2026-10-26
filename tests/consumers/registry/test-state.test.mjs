import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTestState, reuseTestState } from "./test-state.mjs";
test("ordinary provisioned registry cannot be reused or have auth modified", () => {
  const parent = fs.mkdtempSync(
    path.join(os.tmpdir(), "registry-state-guard-"),
  );
  try {
    const auth = path.join(parent, "htpasswd");
    fs.writeFileSync(auth, "existing-real-publisher:hash\n");
    assert.throws(() => reuseTestState(parent), /non-test/);
    assert.equal(
      fs.readFileSync(auth, "utf8"),
      "existing-real-publisher:hash\n",
    );
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
test("marked but active test state cannot have auth overwritten", () => {
  const parent = fs.mkdtempSync(
    path.join(os.tmpdir(), "registry-state-guard-"),
  );
  try {
    const state = createTestState(parent),
      auth = path.join(state, "htpasswd");
    fs.writeFileSync(auth, "test-publisher:original\n");
    assert.throws(() => reuseTestState(state), /auth exists/);
    assert.equal(fs.readFileSync(auth, "utf8"), "test-publisher:original\n");
    fs.rmSync(auth);
    assert.equal(reuseTestState(state), fs.realpathSync(state));
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
test("copied marker cannot authorize a different directory", () => {
  const parent = fs.mkdtempSync(
    path.join(os.tmpdir(), "registry-state-guard-"),
  );
  try {
    const a = createTestState(parent),
      b = createTestState(parent);
    fs.copyFileSync(
      path.join(a, ".foundation-registry-test-state.json"),
      path.join(b, ".foundation-registry-test-state.json"),
    );
    assert.throws(() => reuseTestState(b), /identity/);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
