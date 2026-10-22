import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateEnvironmentConfig,
  validateAppInfo,
  namespace,
} from "./src/index.ts";
const policy = {
  mode: "release" as const,
  releaseEnvironmentId: "production",
  allowed: {
    production: { api: "https://api.example.com/" },
    test: { api: "http://localhost:8080/" },
  },
};
test("release fixes environment and exact endpoints", () => {
  assert.equal(
    validateEnvironmentConfig(
      {
        environmentId: "production",
        endpoints: { api: "https://api.example.com" },
      },
      policy,
    ).environmentId,
    "production",
  );
  assert.throws(
    () =>
      validateEnvironmentConfig(
        { environmentId: "test", endpoints: policy.allowed.test },
        policy,
      ),
    /fixed/,
  );
  assert.throws(
    () =>
      validateEnvironmentConfig(
        {
          environmentId: "production",
          endpoints: { api: "https://evil.example.com" },
        },
        policy,
      ),
    /match/,
  );
});
test("public schema rejects sensitive and unknown fields and embedded credentials", () => {
  assert.throws(
    () =>
      validateEnvironmentConfig(
        {
          environmentId: "production",
          endpoints: policy.allowed.production,
          accessToken: "secret",
        },
        policy,
      ),
    /Unknown/,
  );
  for (const api of [
    "https://user:password@api.example.com/",
    "https://api.example.com/?token=secret",
    "http://api.example.com/",
  ])
    assert.throws(() =>
      validateEnvironmentConfig(
        { environmentId: "production", endpoints: { api } },
        { ...policy, allowed: { production: { api } } },
      ),
    );
});
test("internal environment allowed explicitly and config deeply frozen", () => {
  const config = validateEnvironmentConfig(
    { environmentId: "test", endpoints: policy.allowed.test },
    { ...policy, mode: "internal" },
  );
  assert.equal(Object.isFrozen(config.endpoints), true);
  assert.equal(Object.isFrozen(config), true);
  assert.notEqual(namespace("test", "ab", "c"), namespace("test", "a", "bc"));
  assert.notEqual(namespace("test", "a", null), namespace("test", "a", "null"));
});
test("app information validates all three platforms and rejects fabricated capabilities", () => {
  const info = {
    appId: "app",
    hostVersion: "1",
    buildId: "b",
    runtimeId: "r",
    systemVersion: "1",
    apiVersion: "1",
    language: "zh",
    timeZone: "Asia/Shanghai",
    screen: { width: 1, height: 1, scale: 1 },
    capabilities: ["network"],
  };
  for (const platform of ["android", "ios", "harmony"])
    assert.equal(validateAppInfo({ ...info, platform }).platform, platform);
  assert.throws(() => validateAppInfo({ ...info, platform: "web" }));
  assert.throws(() =>
    validateAppInfo({ ...info, platform: "ios", capabilities: ["a", "a"] }),
  );
  assert.throws(() =>
    validateAppInfo({
      ...info,
      platform: "ios",
      screen: { width: 0, height: 1, scale: 1 },
    }),
  );
});
