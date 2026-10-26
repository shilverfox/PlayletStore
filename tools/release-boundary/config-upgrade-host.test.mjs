import test from "node:test";
import assert from "node:assert/strict";
import { createConfigClient, ConfigError } from "@foundation/config";
import * as configSchema from "@foundation/config/schema";
import { NativeConfigStore } from "@foundation/config/native-storage";
import { createUpgradeController, UpgradeError } from "@foundation/app-upgrade";
import * as upgradeSchema from "@foundation/app-upgrade/schema";
import { createNativeAppStoreOpener } from "@foundation/app-upgrade/native";

const scope = Object.freeze({
  appId: "policy-host",
  environment: "development",
  channel: "internal",
  platform: "ios",
  runtimeId: "ios:sha256:" + "a".repeat(64),
  audienceId: "test",
});

test("public Config entries share Error identity and preserve provider classification", async () => {
  assert.equal(ConfigError, configSchema.ConfigError);
  assert.throws(
    () => new NativeConfigStore({}, {}),
    (error) =>
      error instanceof ConfigError &&
      error.code === "native-storage-unavailable",
  );
  const failure = new configSchema.ConfigError("host-digest-failed");
  await assert.rejects(
    createConfigClient({
      scope,
      declaration: {
        features: {},
        modules: ["recovery"],
        protectedModules: ["recovery"],
      },
      trustedKeyIds: ["test"],
      digest: async () => {
        throw failure;
      },
      verifier: { verify: async () => false },
      integrity: {},
      store: {},
      transport: async () => null,
    }),
    (error) => error === failure,
  );
});

test("public Upgrade native/controller entries keep exact error classes and cancellation action", async (t) => {
  assert.equal(UpgradeError, upgradeSchema.UpgradeError);
  const catalog = upgradeSchema.catalog({
    targets: [
      {
        id: "internal",
        appId: scope.appId,
        binaryAppId: "org.example.policy",
        environment: scope.environment,
        channel: scope.channel,
        platform: scope.platform,
        distribution: "internal",
        uri: "https://example.invalid/app",
        label: "Test",
      },
    ],
    reasons: { compatibility: "Test" },
  });
  const target = catalog.targets[0];
  const opener = createNativeAppStoreOpener(
    {
      openAppStore: async () => {
        throw Object.assign(new Error("untrusted native detail"), {
          code: "E_UNSUPPORTED",
        });
      },
    },
    catalog,
  );
  await assert.rejects(
    opener({ target, signal: new AbortController().signal }),
    (error) =>
      error instanceof UpgradeError &&
      error.code === "upgrade-native-unsupported",
  );

  const state = Object.freeze({
    scope,
    status: "fresh",
    revision: 1,
    expiresAt: 100000,
    disabledModules: [],
    features: upgradeSchema.policyFeatures(
      upgradeSchema.policy(
        {
          minimumVersion: "1",
          recommendedVersion: "2",
          minimumBuild: 1,
          recommendedBuild: 2,
          targetId: target.id,
          reasonId: "compatibility",
        },
        catalog,
        scope,
      ),
    ),
  });
  const source = {
    scopeKey: "b".repeat(64),
    snapshot: () => state,
    subscribe: () => () => {},
    refresh: async () => state,
  };
  const client = createUpgradeController({
    scope,
    source,
    expectedScopeKey: source.scopeKey,
    catalog,
    expectedHostAppId: target.binaryAppId,
    host: {
      appId: target.binaryAppId,
      platform: scope.platform,
      hostVersion: "1",
      buildId: "1",
    },
    now: () => 100,
    openAppStore: async () => {
      throw new upgradeSchema.UpgradeError("upgrade-opening-cancelled");
    },
  });
  t.after(() => client.dispose());
  const result = await client.open();
  assert.equal(result.action, "cancelled");
  assert.equal(result.errorCode, "upgrade-opening-cancelled");
});
