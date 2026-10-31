import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createAppInfoProvider,
  readNativeRuntimeCompatibility,
} from "./src/index.ts";
const info = {
  schemaVersion: 1,
  appId: "example.app",
  hostVersion: "1.2",
  buildId: "7",
  platform: "ios",
  systemVersion: "26.5",
  apiVersion: "26.5",
  language: "en-US",
  timeZone: "Asia/Shanghai",
  screen: { width: 390, height: 844, scale: 3 },
  installationId: "a".repeat(32),
};
const trusted = {
  runtimeId: "ios:sha256:trusted",
  capabilities: ["app-info.v1"],
};
test("validated native data maps to existing strict AppInfo with separate installation identity", async () => {
  let request: unknown;
  const binding = {
    getInfo: async (input: unknown) => {
      request = input;
      return info;
    },
  };
  const provider = createAppInfoProvider(binding, trusted);
  binding.getInfo = async () => {
    throw Error();
  };
  const value = await provider.getInfo();
  assert.deepEqual(request, { protocolVersion: 1 });
  assert.equal(value.appInfo.runtimeId, trusted.runtimeId);
  assert.equal(value.installationId, info.installationId);
  assert.ok(Object.isFrozen(value.appInfo.screen));
  assert.equal("installationId" in value.appInfo, false);
});
test("malformed native values and undeclared fields fail closed", async () => {
  for (const patch of [
    { schemaVersion: 2 },
    { extra: true },
    { installationId: "hardware-id" },
    { platform: "web" },
    { screen: { width: NaN, height: 10, scale: 1 } },
    { screen: { width: 10, height: 10, scale: 100 } },
    { language: "en\nsecret" },
  ])
    await assert.rejects(
      createAppInfoProvider(
        { getInfo: async () => ({ ...info, ...patch }) },
        trusted,
      ).getInfo(),
      { code: "invalid-native-info" },
    );
});
test("unsupported and platform failures are sanitized", async () => {
  await assert.rejects(
    createAppInfoProvider(
      {
        getInfo: async () => {
          throw { code: "E_UNSUPPORTED" };
        },
      },
      trusted,
    ).getInfo(),
    { code: "unsupported" },
  );
  await assert.rejects(
    createAppInfoProvider(
      {
        getInfo: async () => {
          throw Error("private-path");
        },
      },
      trusted,
    ).getInfo(),
    { code: "native-unavailable" },
  );
});

const descriptor = {
  schemaVersion: 1,
  platform: "ios",
  engineId: "hermes",
  bundleFormat: "repack-federation-js",
  runtimeId: "ios:sha256:" + "a".repeat(64),
  basePackageFingerprint: "b".repeat(64),
  profile: "production",
  runtimeScope: "build-inputs",
};
test("installed runtime descriptor is copied and frozen without reading or minting installation identity", async () => {
  let request: unknown;
  let reads = 0;
  const value = await readNativeRuntimeCompatibility(
    {
      getRuntimeCompatibility: async (input) => {
        request = input;
        reads++;
        return descriptor;
      },
    },
    "ios",
  );
  assert.deepEqual(request, { protocolVersion: 1 });
  assert.equal(reads, 1);
  assert.deepEqual(value, descriptor);
  assert.notEqual(value, descriptor);
  assert.ok(Object.isFrozen(value));
});
test("runtime reader rejects wrong platform, malformed descriptors and ABI qualification claims", async () => {
  for (const patch of [
    { schemaVersion: true },
    { platform: "android" },
    { runtimeId: descriptor.runtimeId + "\n" },
    { basePackageFingerprint: "b".repeat(64) + "\n" },
    { engineId: "private\nvalue" },
    { bundleFormat: "" },
    { profile: "debug" },
    { runtimeScope: "abi" },
    { extra: true },
  ]) {
    await assert.rejects(
      readNativeRuntimeCompatibility(
        { getRuntimeCompatibility: async () => ({ ...descriptor, ...patch }) },
        "ios",
      ),
      { code: "invalid-native-info" },
    );
  }
  for (const raw of [null, [], {}, true])
    await assert.rejects(
      readNativeRuntimeCompatibility(
        { getRuntimeCompatibility: async () => raw },
        "ios",
      ),
      { code: "invalid-native-info" },
    );
});
test("runtime read failures do not fall back to JS identity or leak native details", async () => {
  await assert.rejects(readNativeRuntimeCompatibility({}, "ios"), {
    code: "unsupported",
  });
  await assert.rejects(
    readNativeRuntimeCompatibility(
      {
        getRuntimeCompatibility: async () => {
          throw { code: "E_UNSUPPORTED" };
        },
      },
      "ios",
    ),
    { code: "unsupported" },
  );
  await assert.rejects(
    readNativeRuntimeCompatibility(
      {
        getRuntimeCompatibility: async () => {
          throw Error("private-path");
        },
      },
      "ios",
    ),
    { code: "native-unavailable", message: "native-unavailable" },
  );
});
