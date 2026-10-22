import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseDebugLink,
  createDebugLink,
  validateDebugSession,
} from "./src/index.ts";
const host = {
  appId: "app",
  platform: "android",
  runtimeId: "runtime",
  sdkVersion: "1.0.0",
  enabled: true,
};
const session = {
  schemaVersion: 1,
  sessionId: "test-1",
  moduleId: "demo",
  mode: "bundle",
  appId: "app",
  platform: "android",
  runtimeId: "runtime",
  sdkVersionRange: "^1.0.0",
  expiresAt: 2000,
  entryRoute: "App",
  artifactManifestUrl: "https://example.com/manifest.json",
};
test("debug link roundtrip and release refusal", () => {
  const url = "https://example.com/session?id=1";
  assert.equal(parseDebugLink(createDebugLink(url), { enabled: true }), url);
  assert.throws(
    () => parseDebugLink(createDebugLink(url), { enabled: false }),
    /disabled/,
  );
  for (const value of [
    "foundation-debug://session?url=https://user:pass@example.com",
    "foundation-debug://session?url=https://example.com&url=https://evil.com",
    "https://example.com",
  ])
    assert.throws(() => parseDebugLink(value, { enabled: true }));
});
test("session schema, expiry and host compatibility checked before activation", () => {
  assert.equal(validateDebugSession(session, host, 1000).sessionId, "test-1");
  for (const change of [
    { expiresAt: 1000 },
    { appId: "other" },
    { runtimeId: "other" },
    { platform: "ios" },
    { schemaVersion: 2 },
    { sdkVersionRange: "^2.0.0" },
    { sessionId: "../escape" },
    { secret: "token" },
    { devServerUrl: "http://localhost:8081" },
  ])
    assert.throws(() =>
      validateDebugSession({ ...session, ...change }, host, 1000),
    );
});
