// Actual private ArkTS orchestration with explicit NAPI/clock/Boot bottom ports.
// These tests do not simulate successful decoding/drawing or prove device readiness.
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const { transpileEts } = require("./ets-test-loader.cjs");
function fixture() {
  let now = 1000,
    configured = 0,
    prepared = 0,
    consumed = 0,
    refreshes = 0,
    valid = true;
  const tokens = new Map(),
    installed = new Map();
  const nativeHealth = {
    install(raw) {
      const value = JSON.parse(raw);
      installed.set(value.planId, value);
    },
    prepare(id) {
      prepared++;
      assert(installed.has(id));
      const token = "native-" + prepared;
      tokens.set(token, id);
      return token;
    },
    consume(token, publish) {
      const id = tokens.get(token);
      tokens.delete(token);
      assert(id && installed.has(id), "revoked or consumed native token");
      consumed++;
      publish();
    },
    revoke(id) {
      installed.delete(id);
    },
    prepareAck(raw) {
      JSON.parse(raw);
      const token = "ack-" + prepared++;
      tokens.set(token, "ack");
      installed.set("ack", {});
      return token;
    },
  };
  const code = transpileEts(
    fs.readFileSync(
      path.join(
        __dirname,
        "../harmony/entry/src/main/ets/foundation/HarmonyNativeReleaseHealth.ets",
      ),
      "utf8",
    ),
  );
  const values = {
    nativeHealth,
    systemDateTime: { TimeType: { STARTUP: 0 }, getUptime: () => now },
    BootCoordinator: {
      configureNativeReleaseHealth() {
        configured++;
      },
    },
    releaseCanonical: JSON.stringify,
  };
  const Owner = Function(
    ...Object.keys(values),
    code + ";return HarmonyNativeReleaseHealth;",
  )(...Object.values(values));
  const input = {
    bootId: "boot",
    scopeKey: "a".repeat(64),
    releaseId: "r-" + "b".repeat(64),
    launchId: "launch",
    generation: 1,
  };
  const plan = {
    ...input,
    planId: "plan",
    ticketId: input.launchId,
    selectionGeneration: 1,
    validUntilMillis: 10000,
  };
  const assertOwner = () => {
    if (!valid) throw Error("private owner revoked");
  };
  return {
    Owner,
    input,
    plan,
    nativeHealth,
    register: () =>
      Owner.register(
        plan,
        async () => {
          refreshes++;
          assertOwner();
        },
        assertOwner,
        assertOwner,
      ),
    setTime: (n) => {
      now = n;
    },
    revokeOwner: () => {
      valid = false;
    },
    counts: () => ({ configured, prepared, consumed, refreshes }),
  };
}
test("private native authority configures once and will not manufacture a proof for an unknown owned plan", async () => {
  const f = fixture();
  f.Owner.configureHost();
  f.Owner.configureHost();
  assert.equal(f.counts().configured, 1);
  await assert.rejects(f.Owner.waitAndStage(f.input), /OWNER/);
  await assert.rejects(new f.Owner().prepare(f.input), /NOT_READY/);
});
test("native observation is staged before Boot publication and cannot be replayed", async () => {
  const f = fixture();
  f.register();
  await f.Owner.waitAndStage(f.input);
  const observed = f.counts();
  const publication = await new f.Owner().prepare(f.input);
  assert.deepEqual(f.counts(), observed);
  let writes = 0;
  publication.consumeAndCommit(() => writes++);
  assert.equal(writes, 1);
  assert.throws(
    () => publication.consumeAndCommit(() => writes++),
    /consumed native token/,
  );
  await assert.rejects(new f.Owner().prepare(f.input), /NOT_READY/);
  assert.equal(writes, 1);
});
test("revocation after staging rejects fixed publication and drops staged owner membership", async () => {
  const f = fixture();
  f.register();
  await f.Owner.waitAndStage(f.input);
  const publication = await new f.Owner().prepare(f.input);
  f.revokeOwner();
  assert.throws(
    () => publication.consumeAndCommit(() => assert.fail("must not publish")),
    /owner revoked/,
  );
  f.Owner.revoke(f.plan.planId);
  await assert.rejects(new f.Owner().prepare(f.input), /NOT_READY/);
});
test("staged native proof has a bounded lifetime and cannot survive expiry", async () => {
  const f = fixture();
  f.register();
  await f.Owner.waitAndStage(f.input);
  f.setTime(6000);
  await assert.rejects(new f.Owner().prepare(f.input), /NOT_READY/);
});
test("ACK binds the complete captured native failure tuple and reads the same sealed shared bytes", async () => {
  const f = fixture(),
    owner = new f.Owner(),
    proof = {
      kind: "failed",
      scopeKey: f.input.scopeKey,
      releaseId: f.input.releaseId,
      id: f.input.launchId,
      generation: 1,
      bootId: "old-boot",
      status: "pending",
    };
  f.Owner.stageAcknowledgement(
    proof,
    "/actual/shared",
    "sealed-shared",
    () => {},
  );
  await assert.rejects(
    owner.acknowledge(f.input, { ...proof, generation: 2 }),
    /SHARED_PROOF/,
  );
  f.Owner.stageAcknowledgement(
    proof,
    "/actual/shared",
    "sealed-shared",
    () => {},
  );
  const publication = await owner.acknowledge(f.input, proof);
  let writes = 0;
  publication.consumeAndCommit(() => writes++);
  assert.equal(writes, 1);
  await assert.rejects(owner.acknowledge(f.input, proof), /SHARED_PROOF/);
});
