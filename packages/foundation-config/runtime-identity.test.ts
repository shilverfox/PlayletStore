import test from "node:test";
import assert from "node:assert/strict";
import { runtimeIdentifier, identifier } from "./src/schema.ts";
test("ABI runtime IDs accept exactly current platform SHA forms; ordinary scope identifiers never inherit colon/URL/control permission", () => {
  const hash = "a".repeat(64);
  for (const platform of ["android", "ios", "harmony"])
    assert.equal(
      runtimeIdentifier(`${platform}:sha256:${hash}`),
      `${platform}:sha256:${hash}`,
    );
  assert.equal(runtimeIdentifier("legacy-test-runtime"), "legacy-test-runtime");
  for (const raw of [
    "android:sha256:" + hash.toUpperCase(),
    "android:sha256:" + hash + "x",
    "other:sha256:" + hash,
    "http://server/key",
    "javascript:1",
    "ios:sha256:" + hash + "\n",
    "a".repeat(129),
  ])
    assert.throws(() => runtimeIdentifier(raw));
  assert.throws(() => identifier("android:sha256:" + hash));
});
