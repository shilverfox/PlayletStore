import assert from "node:assert/strict";
import { test } from "node:test";
import { assertRegistrationJava } from "./verify-federation-native.mjs";
const full =
  "new com.callstack.repack.ScriptManagerPackage(), new org.foundation.connectivity.FoundationConnectivityPackage()";
test("actual autolinker fully-qualified constructors count as unique registrations", () =>
  assert.doesNotThrow(() => assertRegistrationJava(full)));
test("short names require the exact corresponding Java imports", () => {
  const calls =
    "new ScriptManagerPackage(), new FoundationConnectivityPackage()";
  assert.doesNotThrow(() =>
    assertRegistrationJava(
      "import com.callstack.repack.ScriptManagerPackage; import org.foundation.connectivity.FoundationConnectivityPackage; " +
        calls,
    ),
  );
  assert.throws(() => assertRegistrationJava(calls), /Exactly one/);
  assert.throws(
    () =>
      assertRegistrationJava(
        "import wrong.ScriptManagerPackage; import wrong.FoundationConnectivityPackage; " +
          calls,
      ),
    /Exactly one/,
  );
});
test("comment-only and quoted-constructor text cannot prove registration", () => {
  for (const value of [
    "// " + full,
    "/* " + full + " */",
    'String fake="' + full + '";',
    'String fake="escaped \\" // ' + full + '";',
  ])
    assert.throws(() => assertRegistrationJava(value), /Exactly one/);
  assert.doesNotThrow(() =>
    assertRegistrationJava(
      "// constructors are below\n" + full + "; /* duplicate " + full + " */",
    ),
  );
});
test("duplicate or foreign qualified registrations are rejected", () => {
  assert.throws(
    () =>
      assertRegistrationJava(
        full + ", new com.callstack.repack.ScriptManagerPackage()",
      ),
    /Exactly one/,
  );
  assert.throws(
    () =>
      assertRegistrationJava(
        full.replace("com.callstack.repack", "another.namespace"),
      ),
    /Exactly one/,
  );
});

test("native stats require actual error fields instead of treating absent fields as zero", async () => {
  const { assertNativeStats } =
    await import("./verify-federation-native-postflight.mjs");
  assert.doesNotThrow(() =>
    assertNativeStats({
      errorsCount: 0,
      errors: [],
      children: [{ errorsCount: 0, errors: [] }],
    }),
  );
  for (const value of [
    {},
    { errors: [] },
    { errorsCount: 0 },
    { errorsCount: false, errors: [] },
    { errorsCount: 1, errors: [] },
    { errorsCount: 0, errors: [{}] },
    { errorsCount: 0, errors: [], children: [{}] },
  ])
    assert.throws(() => assertNativeStats(value));
});

test("native driver itself rejects missing stats fields after the followup", async () => {
  const { assertNativeStats } = await import("./verify-federation-native.mjs");
  assert.doesNotThrow(() => assertNativeStats({ errorsCount: 0, errors: [] }));
  for (const value of [
    {},
    { errorsCount: 0 },
    { errors: [] },
    { errorsCount: 0, errors: [], children: [{}] },
  ])
    assert.throws(() => assertNativeStats(value));
});
test("tracked input deletion is rejected instead of skipped", async () => {
  const { assertTrackedInput } = await import("./verify-federation-native.mjs");
  assert.doesNotThrow(() => assertTrackedInput(import.meta.filename));
  assert.throws(
    () => assertTrackedInput(import.meta.filename + ".missing"),
    /removed/,
  );
  assert.throws(() => assertTrackedInput(import.meta.dirname), /not a file/);
});
