import assert from "node:assert/strict";
import test from "node:test";
import {
  ExperimentEngine,
  compareVersions,
  computeBucket,
} from "../../packages/foundation-experiments/dist/index.js";

test("Deterministic bucketing across 10,000 synthetic users has uniform 50/50 split (±3%) and orthogonal layer independence", () => {
  const expLayerA = {
    key: "exp_player_ui",
    layerKey: "layer_player",
    salt: "salt_2026_q4",
    enabled: true,
    trafficPercent: 100,
    variants: [
      { key: "control", weight: 5000, payload: { layout: "classic" } },
      { key: "treatment", weight: 5000, payload: { layout: "immersive" } },
    ],
    defaultVariantKey: "control",
  };

  const expLayerB = {
    key: "exp_paywall_copy",
    layerKey: "layer_paywall",
    salt: "salt_2026_q4",
    enabled: true,
    trafficPercent: 100,
    variants: [
      { key: "control", weight: 5000, payload: { cta: "Unlock Now" } },
      { key: "treatment", weight: 5000, payload: { cta: "Watch All Episodes" } },
    ],
    defaultVariantKey: "control",
  };

  const engine = new ExperimentEngine({
    definitions: [expLayerA, expLayerB],
  });

  const N = 10000;
  let layerATreatment = 0;
  let layerBTreatment = 0;
  // 2x2 contingency table for orthogonality check across the two layers
  const cells = { cc: 0, ct: 0, tc: 0, tt: 0 };

  for (let i = 0; i < N; i += 1) {
    const unitId = `device_${i.toString().padStart(5, "0")}`;
    const bucketA1 = computeBucket(expLayerA.salt, expLayerA.layerKey, unitId);
    const bucketA2 = computeBucket(expLayerA.salt, expLayerA.layerKey, unitId);
    assert.equal(bucketA1, bucketA2, "computeBucket must be deterministic");
    assert.ok(bucketA1 >= 0 && bucketA1 <= 9999, "bucket must be within [0, 9999]");

    const resA = engine.evaluate("exp_player_ui", { unitId, sessionEpoch: 1 });
    const resB = engine.evaluate("exp_paywall_copy", { unitId, sessionEpoch: 1 });

    assert.equal(resA.source, "bucket");
    assert.equal(resA.inExperiment, true);
    assert.equal(resB.source, "bucket");
    assert.equal(resB.inExperiment, true);

    const aIsT = resA.variantKey === "treatment";
    const bIsT = resB.variantKey === "treatment";
    if (aIsT) layerATreatment += 1;
    if (bIsT) layerBTreatment += 1;

    if (!aIsT && !bIsT) cells.cc += 1;
    else if (!aIsT && bIsT) cells.ct += 1;
    else if (aIsT && !bIsT) cells.tc += 1;
    else cells.tt += 1;
  }

  const ratioA = layerATreatment / N;
  const ratioB = layerBTreatment / N;
  assert.ok(
    Math.abs(ratioA - 0.5) <= 0.03,
    `Expected Layer A treatment ratio within 0.50 ± 0.03, got ${ratioA.toFixed(4)}`,
  );
  assert.ok(
    Math.abs(ratioB - 0.5) <= 0.03,
    `Expected Layer B treatment ratio within 0.50 ± 0.03, got ${ratioB.toFixed(4)}`,
  );

  // Orthogonal independence: each of the 4 joint cells should be ~25% (±3%)
  for (const [cellName, count] of Object.entries(cells)) {
    const cellRatio = count / N;
    assert.ok(
      Math.abs(cellRatio - 0.25) <= 0.03,
      `Expected orthogonal cell ${cellName} within 0.25 ± 0.03, got ${cellRatio.toFixed(4)}`,
    );
  }
});

test("Audience targeting enforces tiers, platforms, and minAppVersion semver comparator", () => {
  assert.equal(compareVersions("1.2.0", "1.2.0"), 0);
  assert.equal(compareVersions("1.2.1", "1.2.0"), 1);
  assert.equal(compareVersions("1.1.9", "1.2.0"), -1);
  assert.equal(compareVersions("1.10.0", "1.2.0"), 1);
  assert.equal(compareVersions("v1.2.0-beta.1", "1.2.0"), -1);
  assert.equal(compareVersions("1.2.0-beta.2", "1.2.0-beta.1"), 1);

  const exposures = [];
  const engine = new ExperimentEngine({
    definitions: [
      {
        key: "exp_harmony_vip_hdr",
        layerKey: "layer_playback",
        salt: "hdr_salt",
        enabled: true,
        trafficPercent: 100,
        audience: {
          tiers: ["vip"],
          platforms: ["harmony"],
          minAppVersion: "1.2.0",
        },
        variants: [
          { key: "sdr", weight: 5000, payload: { hdrEnabled: false } },
          { key: "hdr", weight: 5000, payload: { hdrEnabled: true } },
        ],
        defaultVariantKey: "sdr",
      },
    ],
    onExposure: (event) => exposures.push(event),
  });

  // Wrong tier
  const wrongTier = engine.evaluate("exp_harmony_vip_hdr", {
    unitId: "u_1",
    sessionEpoch: 1,
    tier: "free",
    platform: "harmony",
    appVersion: "1.3.0",
  });
  assert.equal(wrongTier.source, "audience_mismatch");
  assert.equal(wrongTier.inExperiment, false);
  assert.equal(wrongTier.variantKey, "sdr");

  // Wrong platform
  const wrongPlatform = engine.evaluate("exp_harmony_vip_hdr", {
    unitId: "u_1",
    sessionEpoch: 1,
    tier: "vip",
    platform: "ios",
    appVersion: "1.3.0",
  });
  assert.equal(wrongPlatform.source, "audience_mismatch");
  assert.equal(wrongPlatform.inExperiment, false);

  // App version below minAppVersion
  const oldVersion = engine.evaluate("exp_harmony_vip_hdr", {
    unitId: "u_1",
    sessionEpoch: 1,
    tier: "vip",
    platform: "harmony",
    appVersion: "1.1.9",
  });
  assert.equal(oldVersion.source, "audience_mismatch");
  assert.equal(oldVersion.inExperiment, false);

  // None of the audience mismatches should have triggered exposure
  assert.equal(exposures.length, 0);

  // Exact match: tier=vip, platform=harmony, appVersion >= 1.2.0
  const matched = engine.evaluate("exp_harmony_vip_hdr", {
    unitId: "u_1",
    userId: "user_vip_1",
    sessionEpoch: 1,
    tier: "vip",
    platform: "harmony",
    appVersion: "1.2.0",
  });
  assert.equal(matched.source, "bucket");
  assert.equal(matched.inExperiment, true);
  assert.ok(matched.variantKey === "sdr" || matched.variantKey === "hdr");
  assert.equal(exposures.length, 1);
  assert.equal(exposures[0].userId, "user_vip_1");
});

test("Exposure deduplication fires once per (sessionEpoch, experimentKey) and resets cleanly on resetForUserSwitch", () => {
  const exposures = [];
  const engine = new ExperimentEngine({
    initialSessionEpoch: 1,
    now: () => "2026-11-27T00:05:00.000Z",
    definitions: [
      {
        key: "exp_feed_ranker",
        layerKey: "layer_feed",
        salt: "rank_salt",
        enabled: true,
        trafficPercent: 100,
        variants: [
          { key: "v1", weight: 5000, payload: { model: "v1" } },
          { key: "v2", weight: 5000, payload: { model: "v2" } },
        ],
        defaultVariantKey: "v1",
      },
    ],
    onExposure: (event) => exposures.push(event),
  });

  // Evaluate 5 times in sessionEpoch 1 -> exactly 1 exposure
  for (let i = 0; i < 5; i += 1) {
    const assignment = engine.evaluate("exp_feed_ranker", {
      unitId: "device_abc",
      userId: "user_alice",
      sessionEpoch: 1,
    });
    assert.equal(assignment.source, "bucket");
    assert.equal(assignment.inExperiment, true);
  }
  assert.equal(exposures.length, 1);
  assert.equal(exposures[0].experimentKey, "exp_feed_ranker");
  assert.equal(exposures[0].userId, "user_alice");
  assert.equal(exposures[0].sessionEpoch, 1);
  assert.equal(exposures[0].timestamp, "2026-11-27T00:05:00.000Z");

  // Switch user to epoch 2 -> exposure deduplication resets cleanly
  engine.resetForUserSwitch(2);
  assert.equal(engine.getSessionEpoch(), 2);

  for (let i = 0; i < 3; i += 1) {
    engine.evaluate("exp_feed_ranker", {
      unitId: "device_abc",
      userId: "user_bob",
      sessionEpoch: 2,
    });
  }
  assert.equal(exposures.length, 2);
  assert.equal(exposures[1].userId, "user_bob");
  assert.equal(exposures[1].sessionEpoch, 2);
});

test("QA overrides take precedence over disabled/audience and clearOverrides restores normal evaluation; updateDefinitions hot-reloads", () => {
  const engine = new ExperimentEngine({
    definitions: [
      {
        key: "exp_checkout_banner",
        layerKey: "layer_checkout",
        salt: "checkout_v1",
        enabled: false,
        trafficPercent: 0,
        audience: { tiers: ["vip"] },
        variants: [
          { key: "control", weight: 5000, payload: { banner: "none" } },
          { key: "promo", weight: 5000, payload: { banner: "50_off" } },
        ],
        defaultVariantKey: "control",
      },
    ],
  });

  const ctx = {
    unitId: "device_qa_1",
    sessionEpoch: 1,
    tier: "free",
  };

  // Initially disabled
  const disabledResult = engine.evaluate("exp_checkout_banner", ctx);
  assert.equal(disabledResult.source, "disabled");
  assert.equal(disabledResult.inExperiment, false);
  assert.equal(disabledResult.variantKey, "control");
  assert.deepEqual(disabledResult.payload, { banner: "none" });

  // QA override bypasses enabled=false and audience mismatch
  engine.setOverride("exp_checkout_banner", "promo");
  const overrideResult = engine.evaluate("exp_checkout_banner", ctx);
  assert.equal(overrideResult.source, "override");
  assert.equal(overrideResult.inExperiment, true);
  assert.equal(overrideResult.variantKey, "promo");
  assert.deepEqual(overrideResult.payload, { banner: "50_off" });

  // clearOverrides restores disabled state
  engine.clearOverrides();
  const afterClear = engine.evaluate("exp_checkout_banner", ctx);
  assert.equal(afterClear.source, "disabled");
  assert.equal(afterClear.inExperiment, false);

  // Hot-reload via updateDefinitions enables experiment at 100% with new variant payload
  engine.updateDefinitions([
    {
      key: "exp_checkout_banner",
      layerKey: "layer_checkout",
      salt: "checkout_v2",
      enabled: true,
      trafficPercent: 100,
      variants: [
        { key: "control", weight: 0, payload: { banner: "none" } },
        { key: "promo_v2", weight: 10000, payload: { banner: "flash_sale" } },
      ],
      defaultVariantKey: "control",
    },
  ]);

  const reloaded = engine.evaluate("exp_checkout_banner", ctx);
  assert.equal(reloaded.source, "bucket");
  assert.equal(reloaded.inExperiment, true);
  assert.equal(reloaded.variantKey, "promo_v2");
  assert.deepEqual(reloaded.payload, { banner: "flash_sale" });
});

test("Partial trafficPercent rollout respects traffic percentage and rejects invalid weights", () => {
  const engine = new ExperimentEngine({
    definitions: [
      {
        key: "exp_gradual_rollout",
        layerKey: "layer_rollout",
        salt: "rollout_salt",
        enabled: true,
        trafficPercent: 20,
        variants: [
          { key: "a", weight: 5000 },
          { key: "b", weight: 5000 },
        ],
        defaultVariantKey: "a",
      },
    ],
  });

  let inExp = 0;
  let variantA = 0;
  let variantB = 0;
  for (let i = 0; i < 5000; i += 1) {
    const res = engine.evaluate("exp_gradual_rollout", {
      unitId: `rollout_user_${i}`,
      sessionEpoch: 1,
    });
    if (res.inExperiment) {
      inExp += 1;
      assert.equal(res.source, "bucket");
      if (res.variantKey === "a") variantA += 1;
      if (res.variantKey === "b") variantB += 1;
    } else {
      assert.equal(res.source, "default");
      assert.equal(res.variantKey, "a");
    }
  }

  const inExpRatio = inExp / 5000;
  assert.ok(
    Math.abs(inExpRatio - 0.2) <= 0.03,
    `Expected ~20% traffic in experiment, got ${(inExpRatio * 100).toFixed(2)}%`,
  );
  const splitRatio = variantA / inExp;
  assert.ok(
    Math.abs(splitRatio - 0.5) <= 0.05,
    `Expected ~50/50 split within 20% traffic, got ${(splitRatio * 100).toFixed(2)}%`,
  );
  assert.equal(variantA + variantB, inExp);

  // Invalid total weight > 10000 throws
  assert.throws(() => {
    engine.updateDefinitions([
      {
        key: "exp_invalid",
        layerKey: "layer_x",
        salt: "s",
        enabled: true,
        trafficPercent: 100,
        variants: [
          { key: "a", weight: 6000 },
          { key: "b", weight: 5000 },
        ],
        defaultVariantKey: "a",
      },
    ]);
  }, /exceeding maximum 10000/);
});
