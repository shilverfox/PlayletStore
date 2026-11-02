import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BootError,
  createNativeBoot,
  type BootState,
  type NativeBootBinding,
} from "@foundation/boot";
import {
  ReleaseError,
  validateHealthCommit,
  type HealthCommit,
  type FailureCommit,
  type LaunchTicket,
} from "@foundation/release-contracts";
import {
  ReleaseError as ValidationError,
  object,
  fail,
} from "@foundation/release-contracts/validation";
import {
  ReleaseError as LegacyValidationError,
  object as legacyObject,
  fail as legacyFail,
} from "../foundation-release-runtime/src/validator.ts";
import { validateHealthCommit as legacyHealthValidator } from "../foundation-release-runtime/src/health-commit.ts";
import {
  ReleaseError as LegacyRootError,
  validatePolicyCancellation,
} from "../foundation-release-runtime/src/index.ts";

const initial: BootState = {
  schemaVersion: 1,
  revision: 1,
  bootId: "boot-1",
  hostFailures: 0,
  hostPending: true,
  recoveryRequired: false,
  blockedReleaseIds: [],
  reason: "normal",
};
const scopeKey = "a".repeat(64);
const ticket: LaunchTicket = {
  releaseId: "r-" + "b".repeat(64),
  id: "launch-1",
  generation: 1,
  revision: 1,
  realmId: "realm-1",
  moduleIds: ["a", "b"],
};
const proof: HealthCommit = {
  kind: "healthy",
  scopeKey,
  releaseId: ticket.releaseId,
  id: ticket.id,
  generation: ticket.generation,
  bootId: initial.bootId,
  status: "pending",
};

function binding() {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  let health = structuredClone(proof);
  let failure: FailureCommit = { ...structuredClone(proof), kind: "failed" };
  const call = (method: string, args: unknown[]) => {
    calls.push({ method, args });
    return structuredClone(initial);
  };
  const native: NativeBootBinding = {
    getState: async () => call("getState", []),
    markHostReady: async (...args) => ({
      ...call("markHostReady", args),
      hostPending: false,
    }),
    beginRelease: async (...args) => call("beginRelease", args),
    markRelease: async (...args) => call("markRelease", args),
    beginReleaseScoped: async (...args) => call("beginReleaseScoped", args),
    cancelRelease: async (...args) => call("cancelRelease", args),
    getPolicyCancellation: async (...args) => {
      call("getPolicyCancellation", args);
      return {
        scopeKey,
        releaseId: ticket.releaseId,
        id: ticket.id,
        generation: ticket.generation,
        bootId: "old-boot",
        status: "pending",
      };
    },
    ackPolicyCancellation: async (...args) =>
      call("ackPolicyCancellation", args),
    prepareReleaseHealth: async (...args) => call("prepareReleaseHealth", args),
    getReleaseHealth: async (...args) => {
      call("getReleaseHealth", args);
      return structuredClone(health);
    },
    prepareReleaseFailure: async (...args) =>
      call("prepareReleaseFailure", args),
    getReleaseFailure: async (...args) => {
      call("getReleaseFailure", args);
      return structuredClone(failure);
    },
    ackReleaseFailure: async (...args) => {
      failure = { ...failure, status: "acknowledged" };
      return call("ackReleaseFailure", args);
    },
    ackReleaseHealth: async (...args) => {
      health = { ...health, status: "acknowledged" };
      return call("ackReleaseHealth", args);
    },
  };
  return { native, calls };
}

test("legacy release entries and public validation retain one constructor and validator identity", () => {
  assert.strictEqual(ReleaseError, ValidationError);
  assert.strictEqual(ReleaseError, LegacyValidationError);
  assert.strictEqual(ReleaseError, LegacyRootError);
  assert.strictEqual(object, legacyObject);
  assert.strictEqual(fail, legacyFail);
  assert.strictEqual(validateHealthCommit, legacyHealthValidator);
  assert.throws(
    () => validatePolicyCancellation({}),
    (error) => error instanceof ReleaseError && error.code === "invalid-schema",
  );
});

test("public Boot retains all nine entries and dispatches all fourteen native methods including journal rereads", async () => {
  const f = binding(),
    boot = createNativeBoot(f.native);
  assert.deepEqual(
    Object.keys(boot).sort(),
    [
      "attach",
      "beginRelease",
      "beginReleaseScoped",
      "cancelRelease",
      "failureAuthority",
      "healthAuthority",
      "markHostReady",
      "markRelease",
      "policyAuthority",
    ].sort(),
  );
  await boot.attach();
  await boot.markHostReady();
  await boot.beginRelease(ticket);
  await boot.markRelease(ticket, false);
  await boot.beginReleaseScoped(ticket, scopeKey);
  await boot.cancelRelease(ticket);
  const cancellation = boot.policyAuthority(scopeKey);
  const old = await cancellation.read();
  assert.equal(old?.bootId, "old-boot");
  await cancellation.ack(old!);
  const health = boot.healthAuthority(scopeKey);
  await health.prepare(ticket);
  const pending = await health.read();
  await health.ack(pending!);
  const failure = boot.failureAuthority(scopeKey);
  await failure.prepare(ticket);
  const failed = await failure.read();
  assert.equal(failed?.kind, "failed");
  await failure.ack(failed!);
  assert.deepEqual(
    [...new Set(f.calls.map((c) => c.method))].sort(),
    [
      "getState",
      "markHostReady",
      "beginRelease",
      "markRelease",
      "beginReleaseScoped",
      "cancelRelease",
      "getPolicyCancellation",
      "ackPolicyCancellation",
      "prepareReleaseHealth",
      "getReleaseHealth",
      "ackReleaseHealth",
      "prepareReleaseFailure",
      "getReleaseFailure",
      "ackReleaseFailure",
    ].sort(),
  );
  assert.equal(
    f.calls.filter((c) => c.method === "getReleaseHealth").length,
    3,
  );
  assert.equal(
    f.calls.filter((c) => c.method === "getReleaseFailure").length,
    3,
  );
  assert.deepEqual(
    f.calls.find((c) => c.method === "prepareReleaseFailure")?.args,
    ["boot-1", ticket.releaseId, ticket.id, 1, scopeKey],
  );
  assert.deepEqual(
    f.calls.find((c) => c.method === "ackReleaseFailure")?.args,
    ["boot-1", scopeKey, ticket.releaseId, ticket.id, 1, "boot-1"],
  );
  assert.deepEqual(
    f.calls.find((c) => c.method === "ackPolicyCancellation")?.args,
    ["boot-1", scopeKey, ticket.releaseId, ticket.id, 1, "old-boot"],
  );
  assert.deepEqual(f.calls.find((c) => c.method === "ackReleaseHealth")?.args, [
    "boot-1",
    scopeKey,
    ticket.releaseId,
    ticket.id,
    1,
    "boot-1",
  ]);
});

test("direct malformed health acknowledgement preserves ReleaseError while invalid native read is BootError", async () => {
  const f = binding(),
    boot = createNativeBoot(f.native);
  await boot.attach();
  const authority = boot.healthAuthority(scopeKey);
  const malformed = { ...proof, kind: "cancelled" } as unknown as HealthCommit;
  await assert.rejects(
    authority.ack(malformed),
    (error) =>
      error instanceof ReleaseError &&
      !(error instanceof BootError) &&
      error.code === "invalid-health-commit",
  );
  assert.equal(
    f.calls.filter((c) => c.method === "ackReleaseHealth").length,
    0,
  );
  f.native.getReleaseHealth = async () => malformed;
  await assert.rejects(
    authority.read(),
    (error) =>
      error instanceof BootError && error.code === "invalid-native-state",
  );
});

test("public failure authority preserves validation errors and rejects malformed native outcomes", async () => {
  const f = binding(),
    boot = createNativeBoot(f.native);
  await boot.attach();
  const authority = boot.failureAuthority(scopeKey);
  const malformed = { ...proof } as unknown as FailureCommit;
  await assert.rejects(
    authority.ack(malformed),
    (error) =>
      error instanceof ReleaseError &&
      !(error instanceof BootError) &&
      error.code === "invalid-failure-commit",
  );
  assert.equal(
    f.calls.filter((c) => c.method === "ackReleaseFailure").length,
    0,
  );
  f.native.getReleaseFailure = async () => malformed;
  await assert.rejects(
    authority.read(),
    (error) =>
      error instanceof BootError && error.code === "invalid-native-state",
  );
});
