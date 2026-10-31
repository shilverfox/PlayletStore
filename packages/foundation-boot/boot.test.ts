import { test } from "node:test";
import assert from "node:assert/strict";
import type {
  HealthCommit,
  FailureCommit,
} from "@foundation/release-contracts";
import {
  BootError,
  createNativeBoot,
  type BootState,
  type NativeBootBinding,
} from "./src/index.ts";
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
const ticket = {
  releaseId: "r-" + "a".repeat(64),
  id: "launch-1",
  generation: 1,
};
function binding() {
  let value = structuredClone(initial);
  const calls: unknown[][] = [];
  const native: NativeBootBinding = {
    getState: async () => structuredClone(value),
    markHostReady: async (id) => {
      calls.push(["host", id]);
      value = {
        ...value,
        hostPending: false,
        hostFailures: 0,
        revision: value.revision + 1,
      };
      return structuredClone(value);
    },
    beginRelease: async (...args) => {
      calls.push(["begin", ...args]);
      return structuredClone(value);
    },
    markRelease: async (...args) => {
      calls.push(["health", ...args]);
      return structuredClone(value);
    },
  };
  return {
    native,
    calls,
    set: (next: BootState) => {
      value = next;
    },
  };
}
test("host and complete release health bind to the native attempt identity", async () => {
  const f = binding(),
    client = createNativeBoot(f.native);
  await assert.rejects(
    client.beginRelease(ticket),
    (e) => e instanceof BootError && e.code === "not-attached",
  );
  assert.equal((await client.attach()).bootId, "boot-1");
  assert.equal((await client.markHostReady()).hostPending, false);
  await client.beginRelease(ticket);
  await client.markRelease(ticket, true);
  assert.deepEqual(f.calls, [
    ["host", "boot-1"],
    ["begin", "boot-1", ticket.releaseId, ticket.id, 1],
    ["health", "boot-1", ticket.releaseId, ticket.id, 1, true],
  ]);
});
test("new native realm rejects old callbacks instead of relabeling them as current", async () => {
  const f = binding(),
    client = createNativeBoot(f.native);
  await client.attach();
  f.set({ ...initial, bootId: "boot-2" });
  await assert.rejects(
    client.attach(),
    (e) => e instanceof BootError && e.code === "stale-boot",
  );
  await assert.rejects(
    client.markRelease(ticket, true),
    (e) => e instanceof BootError && e.code === "stale-boot",
  );
});
test("inconsistent counters, booleans, schema, release identities and duplicate blocks fail closed", async () => {
  const f = binding();
  for (const patch of [
    { hostFailures: -1 },
    { hostFailures: 3, recoveryRequired: false },
    { hostPending: "false" },
    { blockedReleaseIds: ["r-x"] },
    { blockedReleaseIds: [ticket.releaseId, ticket.releaseId] },
    { reason: "unknown" },
    { revision: Number.MAX_SAFE_INTEGER + 1 },
    { extra: "field" },
  ]) {
    f.set({ ...initial, ...patch } as unknown as BootState);
    await assert.rejects(
      createNativeBoot(f.native).attach(),
      (e) => e instanceof BootError && e.code === "invalid-native-state",
    );
  }
});
test("native blocked release and incomplete host cannot be acknowledged as healthy", async () => {
  const f = binding(),
    client = createNativeBoot(f.native);
  await client.attach();
  f.native.markHostReady = async () => ({ ...initial, hostPending: true });
  await assert.rejects(
    client.markHostReady(),
    (e) => e instanceof BootError && e.code === "host-not-healthy",
  );
  f.set({ ...initial, blockedReleaseIds: [ticket.releaseId] });
  await assert.rejects(
    client.beginRelease(ticket),
    (e) => e instanceof BootError && e.code === "release-blocked",
  );
  for (const invalid of [
    { ...ticket, generation: 0 },
    { ...ticket, releaseId: "../release" },
    { ...ticket, id: "url?secret" },
  ])
    await assert.rejects(client.beginRelease(invalid));
  assert.equal(f.calls.length, 1);
});
test("native storage failure is sanitized and never uses an in-memory success fallback", async () => {
  const f = binding(),
    client = createNativeBoot(f.native);
  await client.attach();
  f.native.getState = async () => {
    throw Error("private-native-detail");
  };
  await assert.rejects(
    client.attach(),
    (e) =>
      e instanceof BootError &&
      e.code === "native-unavailable" &&
      !String(e).includes("private"),
  );
  assert.throws(() => createNativeBoot({} as NativeBootBinding));
});
test("cancel is an explicit capability and never falls back to healthy or failed ACK", async () => {
  const f = binding(),
    client = createNativeBoot(f.native);
  await client.attach();
  await assert.rejects(client.cancelRelease(ticket), {
    code: "capability-unavailable",
  });
  f.native.cancelRelease = async (...args) => {
    f.calls.push(["cancel", ...args]);
    return { ...initial, revision: 2 };
  };
  await client.cancelRelease(ticket);
  assert.deepEqual(f.calls, [
    ["cancel", "boot-1", ticket.releaseId, ticket.id, 1],
  ]);
  f.native.cancelRelease = async () => {
    throw Error("disk-failure");
  };
  await assert.rejects(client.cancelRelease(ticket), {
    code: "native-unavailable",
  });
});
test("journal authority requires full scoped native capability and parses old-boot proof strictly", async () => {
  const f = binding(),
    client = createNativeBoot(f.native);
  await client.attach();
  const scope = "a".repeat(64);
  assert.throws(() => client.policyAuthority(scope), {
    code: "capability-unavailable",
  });
  let proof: unknown = {
    scopeKey: scope,
    ...ticket,
    bootId: "previous-boot",
    status: "pending",
  };
  f.native.beginReleaseScoped = async () => initial;
  f.native.cancelRelease = async () => initial;
  f.native.getPolicyCancellation = async () => proof;
  f.native.ackPolicyCancellation = async (...args) => {
    f.calls.push(args);
    return initial;
  };
  const authority = client.policyAuthority(scope);
  const read = (await authority.read())!;
  await authority.ack(read);
  assert.deepEqual(f.calls, [
    ["boot-1", scope, ticket.releaseId, ticket.id, 1, "previous-boot"],
  ]);
  proof = { ...read, scopeKey: "b".repeat(64) };
  await assert.rejects(authority.read(), { code: "invalid-native-state" });
  proof = { ...read, generation: true };
  await assert.rejects(authority.read(), { code: "invalid-attempt" });
  proof = { ...read, extra: "claim" };
  await assert.rejects(authority.read(), { code: "invalid-native-state" });
});

test("health authority is mandatory as a complete capability and cannot fall back to legacy markRelease", async () => {
  const f = binding(),
    client = createNativeBoot(f.native);
  await client.attach();
  const scope = "c".repeat(64);
  assert.throws(() => client.healthAuthority(scope), {
    code: "capability-unavailable",
  });
  f.native.prepareReleaseHealth = async () => initial;
  f.native.getReleaseHealth = async () => null;
  assert.throws(() => client.healthAuthority(scope), {
    code: "capability-unavailable",
  });
  f.native.ackReleaseHealth = async () => initial;
  assert.throws(() => client.healthAuthority("wrong-scope"), {
    code: "capability-unavailable",
  });
  const authority = client.healthAuthority(scope);
  await assert.rejects(authority.prepare(ticket), {
    code: "invalid-native-state",
  });
  assert.deepEqual(f.calls, []);
});

test("health native producer requires current boot prepare and exact old-boot ACK, re-reading durable acknowledgement", async () => {
  const f = binding(),
    client = createNativeBoot(f.native),
    scope = "c".repeat(64);
  await client.attach();
  let proof: unknown = {
    kind: "healthy",
    scopeKey: scope,
    ...ticket,
    bootId: "boot-1",
    status: "pending",
  };
  f.native.prepareReleaseHealth = async (...args) => {
    f.calls.push(["prepare-health", ...args]);
    return initial;
  };
  f.native.getReleaseHealth = async () => structuredClone(proof);
  f.native.ackReleaseHealth = async (...args) => {
    f.calls.push(["ack-health", ...args]);
    proof = { ...(proof as object), status: "acknowledged" };
    return initial;
  };
  const authority = client.healthAuthority(scope);
  await authority.prepare(ticket);
  assert.deepEqual(f.calls[0], [
    "prepare-health",
    "boot-1",
    ticket.releaseId,
    ticket.id,
    ticket.generation,
    scope,
  ]);
  proof = { ...(proof as object), bootId: "prior-boot" };
  const prior = (await authority.read())!;
  await authority.ack(prior);
  assert.deepEqual(f.calls[1], [
    "ack-health",
    "boot-1",
    scope,
    ticket.releaseId,
    ticket.id,
    ticket.generation,
    "prior-boot",
  ]);
  assert.equal((await authority.read())?.status, "acknowledged");
  assert.ok(Object.isFrozen(await authority.read()));
  await assert.rejects(authority.prepare(ticket), {
    code: "invalid-native-state",
  }); // accepted old readiness cannot impersonate this boot's callback.
});

test("health bridge rejects foreign proof, cancellation shape, malformed counters and unconfirmed or replaced ACK", async () => {
  const f = binding(),
    client = createNativeBoot(f.native),
    scope = "c".repeat(64);
  await client.attach();
  const valid = {
    kind: "healthy",
    scopeKey: scope,
    ...ticket,
    bootId: "boot-1",
    status: "pending",
  };
  let proof: unknown = valid;
  f.native.prepareReleaseHealth = async () => initial;
  f.native.getReleaseHealth = async () => structuredClone(proof);
  f.native.ackReleaseHealth = async () => initial;
  const authority = client.healthAuthority(scope);
  for (const patch of [
    { scopeKey: "d".repeat(64) },
    { kind: "policy-cancelled" },
    { generation: true },
    { generation: Number.MAX_SAFE_INTEGER + 1 },
    { status: "success" },
    { extra: "untrusted" },
    { bootId: "url?secret" },
  ]) {
    proof = { ...valid, ...patch };
    await assert.rejects(authority.read(), { code: "invalid-native-state" });
  }
  const { kind: _kind, ...cancellation } = valid;
  proof = cancellation;
  await assert.rejects(authority.read(), { code: "invalid-native-state" });
  proof = valid;
  await assert.rejects(authority.ack(valid as HealthCommit), {
    code: "invalid-native-state",
  }); // native promise alone is not a durable ACK.
  proof = { ...valid, status: "acknowledged", id: "other-launch" };
  await assert.rejects(authority.ack(valid as HealthCommit), {
    code: "invalid-native-state",
  });
  assert.deepEqual(f.calls, []);
});

test("health native IO failure is sanitized and stale boot response never mutates the client identity", async () => {
  const f = binding(),
    client = createNativeBoot(f.native),
    scope = "c".repeat(64);
  await client.attach();
  f.native.prepareReleaseHealth = async () => ({
    ...initial,
    bootId: "new-boot",
  });
  f.native.getReleaseHealth = async () => {
    throw Error("private-native-ledger-path");
  };
  f.native.ackReleaseHealth = async () => initial;
  const authority = client.healthAuthority(scope);
  await assert.rejects(authority.prepare(ticket), { code: "stale-boot" });
  await assert.rejects(
    authority.read(),
    (e) =>
      e instanceof BootError &&
      e.code === "native-unavailable" &&
      !String(e).includes("private"),
  );
});

test("failure authority requires native tuple facts and retains failed outcome through ACK", async () => {
  const f = binding(),
    client = createNativeBoot(f.native),
    scope = "d".repeat(64);
  let fact: FailureCommit | null = null;
  f.native.prepareReleaseFailure = async (
    bootId,
    releaseId,
    id,
    generation,
    scopeKey,
  ) => {
    fact = {
      kind: "failed",
      scopeKey,
      releaseId,
      id,
      generation,
      bootId,
      status: "pending",
    };
    return structuredClone(initial);
  };
  f.native.getReleaseFailure = async () => fact;
  f.native.ackReleaseFailure = async (
    _bootId,
    scopeKey,
    releaseId,
    id,
    generation,
    originBootId,
  ) => {
    assert(fact);
    assert.deepEqual(
      { scopeKey, releaseId, id, generation, originBootId },
      {
        scopeKey: fact.scopeKey,
        releaseId: fact.releaseId,
        id: fact.id,
        generation: fact.generation,
        originBootId: fact.bootId,
      },
    );
    fact = { ...fact, status: "acknowledged" };
    return structuredClone(initial);
  };
  await client.attach();
  const authority = client.failureAuthority(scope);
  await authority.prepare(ticket);
  const pending = await authority.read();
  assert(pending);
  assert.equal(pending.kind, "failed");
  assert(Object.isFrozen(pending));
  await authority.ack(pending);
  assert.equal((await authority.read())?.status, "acknowledged");
  assert.equal((await authority.read())?.kind, "failed");
});

test("failure cannot be inferred from health, aggregate counts or an ACK without matching native facts", async () => {
  const f = binding(),
    client = createNativeBoot(f.native),
    scope = "e".repeat(64);
  await client.attach();
  assert.throws(() => client.failureAuthority(scope), {
    code: "capability-unavailable",
  });
  f.native.prepareReleaseFailure = async () => initial;
  let raw: unknown = null;
  f.native.getReleaseFailure = async () => raw;
  f.native.ackReleaseFailure = async () => initial;
  const authority = client.failureAuthority(scope);
  await assert.rejects(authority.prepare(ticket), {
    code: "invalid-native-state",
  });
  const valid = {
    kind: "failed",
    scopeKey: scope,
    releaseId: ticket.releaseId,
    id: ticket.id,
    generation: ticket.generation,
    bootId: initial.bootId,
    status: "pending",
  };
  for (const fact of [
    { ...valid, kind: "healthy" },
    { ...valid, scopeKey: "a".repeat(64) },
    { count: 3 },
    { ...valid, extra: true },
  ]) {
    raw = fact;
    await assert.rejects(authority.read(), { code: "invalid-native-state" });
  }
  raw = valid;
  await assert.rejects(authority.ack(valid as FailureCommit), {
    code: "invalid-native-state",
  });
  f.native.getReleaseFailure = async () => {
    throw Error("private-file-path");
  };
  await assert.rejects(authority.read(), {
    code: "native-unavailable",
    message: "Foundation boot native-unavailable",
  });
});
