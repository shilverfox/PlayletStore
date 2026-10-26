import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
const source = fs.readFileSync(
  new URL(
    "../../packages/foundation-native-http/harmony/src/main/ets/TransportUrlPolicy.ets",
    import.meta.url,
  ),
  "utf8",
);
// Execute the entire real platform policy implementation, not a rewritten JS predicate.
const policy = await import(
  "data:text/javascript;base64," +
    Buffer.from(stripTypeScriptTypes(source)).toString("base64")
);
const allowed = policy.isFoundationTransportUrlAllowed;
test("host policy shim forwards to the single native HTTP implementation", () => {
  const shim = fs.readFileSync(
    new URL(
      "../../apps/harmony/harmony/entry/src/main/ets/foundation/TransportUrlPolicy.ets",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    shim,
    /^export \{ isFoundationTransportUrlAllowed \} from ['"]@foundation\/native-http['"];\s*$/,
  );
});
test("production accepts HTTPS and rejects HTTP both on loopback and external hosts", () => {
  for (const value of [
    "https://example.com/api",
    "https://example.com:8443/a?b=1",
    "https://127.0.0.1/data",
    "https://localhost/",
  ])
    assert.equal(allowed(value, true), true, value);
  for (const value of [
    "http://127.0.0.1/data",
    "http://localhost:8080/data",
    "http://[::1]/data",
    "http://example.com/api",
  ])
    assert.equal(allowed(value, true), false, value);
});
test("default retains HTTP and HTTPS admission; malformed or other schemes remain rejected", () => {
  for (const value of [
    "http://127.0.0.1/data",
    "http://localhost:8080/data",
    "http://example.com/api",
    "https://example.com/api",
  ])
    assert.equal(allowed(value, false), true, value);
  for (const value of [
    "",
    "example.com",
    "ftp://example.com/a",
    "https:///missing-host",
    "https://user@example.com/a",
    "https://example.com /a",
    undefined,
    null,
    42,
  ]) {
    assert.equal(allowed(value, false), false, String(value));
    assert.equal(allowed(value, true), false, String(value));
  }
});
test("all generated build profiles define production flag with an explicit safe default", () => {
  const profile = JSON.parse(
    fs.readFileSync(
      new URL(
        "../../apps/harmony/harmony/entry/build-profile.json5",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.equal(
    profile.buildOption.arkOptions.buildProfileFields.FOUNDATION_PRODUCTION,
    false,
  );
  assert.equal(
    profile.targets.find((t) => t.name === "production").config.buildOption
      .arkOptions.buildProfileFields.FOUNDATION_PRODUCTION,
    true,
  );
});
