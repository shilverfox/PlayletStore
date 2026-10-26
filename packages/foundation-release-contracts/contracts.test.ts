import { test } from "node:test";
import assert from "node:assert/strict";
import { validateHealthCommit, ReleaseError, type HealthCommit } from "@foundation/release-contracts";
import { object, fail, ReleaseError as ValidationError } from "@foundation/release-contracts/validation";

const valid: HealthCommit = { kind: "healthy", scopeKey: "a".repeat(64), releaseId: "r-" + "b".repeat(64), id: "launch-1", generation: 1, bootId: "boot-1", status: "pending" };

test("journal contract retains exact fields, health domain and safe numeric validation", () => {
  validateHealthCommit(valid);
  for (const patch of [{ extra: true }, { generation: true }, { generation: 0 }, { generation: Number.MAX_SAFE_INTEGER + 1 }, { kind: "policy-cancelled" }, { status: "healthy" }, { scopeKey: "other" }, { bootId: "../boot" }]) {
    assert.throws(() => validateHealthCommit({ ...valid, ...patch } as unknown as HealthCommit), error => error instanceof ReleaseError);
  }
  const { kind: _, ...cancellation } = valid;
  assert.throws(() => validateHealthCommit(cancellation as HealthCommit), error => error instanceof ReleaseError && error.code === "invalid-schema");
});

test("shared validation keeps exact own-field rules and original error identity", () => {
  assert.strictEqual(ReleaseError, ValidationError);
  object({ required: 1, optional: false }, ["required"], ["optional"]);
  for (const value of [null, [], {}, { required: 1, extra: 2 }, Object.create({ required: 1 })])
    assert.throws(() => object(value, ["required"]), error => error instanceof ReleaseError && error.code === "invalid-schema");
  assert.throws(() => fail("original-code"), error => error instanceof ReleaseError && error.name === "ReleaseError" && error.message === "original-code" && error.code === "original-code");
});
