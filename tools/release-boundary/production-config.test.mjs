import test from "node:test";
import assert from "node:assert/strict";
import { validateProductionHostConfiguration } from "../../apps/mobile/src/production/host-configuration.ts";

function config() {
  return {
    site: {
      environment: "production",
      baseUrl: "https://service.example/",
      authProvider: {
        validate() {
          throw Error("No auth request expected");
        },
        refresh() {
          throw Error("No auth request expected");
        },
      },
    },
    runtimeIds: {
      android: "android:sha256:" + "a".repeat(64),
      ios: "ios:sha256:" + "b".repeat(64),
    },
  };
}
test("production configuration requires approved HTTPS and actual platform runtime identity", () => {
  const c = config();
  assert.equal(
    validateProductionHostConfiguration(c, "android"),
    c.runtimeIds.android,
  );
  assert.equal(validateProductionHostConfiguration(c, "ios"), c.runtimeIds.ios);
  c.site.environment = "staging";
  assert.equal(validateProductionHostConfiguration(c, "ios"), c.runtimeIds.ios);
});
test("production consumes installed descriptor and treats configured runtime as an optional pin", () => {
  const c = config();
  const installed = {
    schemaVersion: 1,
    platform: "android",
    engineId: "hermes",
    bundleFormat: "repack-federation-js",
    runtimeId: c.runtimeIds.android,
    basePackageFingerprint: "a".repeat(64),
    profile: "production",
    runtimeScope: "build-inputs",
  };
  assert.equal(
    validateProductionHostConfiguration({ site: c.site }, "android", installed),
    installed.runtimeId,
  );
  assert.equal(
    validateProductionHostConfiguration(c, "android", installed),
    installed.runtimeId,
  );
  for (const patch of [
    { platform: "ios" },
    { profile: "module-acceptance" },
    { runtimeScope: "abi" },
    { runtimeId: "android:sha256:" + "c".repeat(64) },
  ])
    assert.throws(
      () =>
        validateProductionHostConfiguration(c, "android", {
          ...installed,
          ...patch,
        }),
      /production-host-runtime/,
    );
  assert.throws(
    () => validateProductionHostConfiguration({ site: c.site }, "android"),
    /production-host-runtime/,
  );
  c.runtimeIds.android += "\n";
  assert.throws(
    () => validateProductionHostConfiguration(c, "android"),
    /production-host-runtime/,
  );
});
for (const endpoint of [
  "http://127.0.0.1:9200/",
  "https://user:secret@service.example/",
  "https://service.example/?token=x",
  "https://service.example/#internal",
])
  test(
    "production configuration rejects unsafe endpoint " +
      new URL(endpoint).protocol +
      ":" +
      new URL(endpoint).hostname +
      ":" +
      (endpoint.includes("?")
        ? "query"
        : endpoint.includes("#")
          ? "fragment"
          : endpoint.includes("@")
            ? "credentials"
            : "cleartext"),
    () => {
      const c = config();
      c.site.baseUrl = endpoint;
      assert.throws(
        () => validateProductionHostConfiguration(c, "android"),
        /production-host-endpoint/,
      );
    },
  );
test("production rejects development identity, mismatched runtime and missing auth before bootstrap", () => {
  const c = config();
  c.site.environment = "development";
  assert.throws(
    () => validateProductionHostConfiguration(c, "android"),
    /production-host-environment/,
  );
  c.site.environment = "production";
  c.runtimeIds.android = c.runtimeIds.ios;
  assert.throws(
    () => validateProductionHostConfiguration(c, "android"),
    /production-host-runtime/,
  );
  c.site.authProvider = undefined;
  assert.throws(
    () => validateProductionHostConfiguration(c, "android"),
    /host-site-unconfigured/,
  );
});
