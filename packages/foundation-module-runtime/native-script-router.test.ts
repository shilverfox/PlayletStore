import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { getNativeScriptRegistry } from "./src/native-script-router.ts";
const require = createRequire(
  new URL("../../apps/mobile/package.json", import.meta.url),
);
// Re.Pack 5.4.2's real load hook uses this exact AsyncSeriesBailHook class.
const { AsyncSeriesBailHook } = require("tapable");
function fixture() {
  const hook = new AsyncSeriesBailHook(["input"]);
  let count = 0,
    fallback = 0;
  const manager = {
    hooks: {
      load(fn: any) {
        hook.tapPromise("native-" + ++count, fn);
      },
    },
  };
  return {
    manager,
    get count() {
      return count;
    },
    get fallback() {
      return fallback;
    },
    load(url: string) {
      return hook.promise({
        script: { locator: { url } },
        loadScript: async () => {
          fallback++;
        },
      });
    },
  };
}
for (const order of [
  ["debug", "release"],
  ["release", "debug"],
])
  test(
    "actual bail hook routes both native owners in registration order " +
      order.join(" then "),
    async () => {
      const f = fixture(),
        seen: string[] = [],
        owners = order.map(() => ({}));
      for (const [i, namespace] of order.entries())
        getNativeScriptRegistry(f.manager).set(
          "file:///data/no_backup/foundation/installed/" +
            namespace +
            "/module/entry.js",
          {
            owner: owners[i]!,
            run: () => {
              seen.push(namespace);
              return true;
            },
          },
        );
      assert.equal(f.count, 1);
      for (const namespace of ["debug", "release"])
        await f.load(
          "file:///data/no_backup/foundation/installed/" +
            namespace +
            "/module/entry.js",
        );
      assert.deepEqual(seen, ["debug", "release"]);
      assert.equal(f.fallback, 0);
      await f.load("https://example.test/ordinary-chunk.js");
      assert.equal(f.fallback, 1);
      for (const namespace of ["debug", "release"])
        await assert.rejects(
          f.load(
            "file:///data/no_backup/foundation/installed/" +
              namespace +
              "/unregistered.js",
          ),
          /E_NATIVE_SCRIPT_UNREGISTERED/,
        );
      assert.equal(f.fallback, 1);
    },
  );
test("a second SDK module instance joins the same manager registry and owner retirement never calls default eval", async () => {
  const f = fixture(),
    registry = getNativeScriptRegistry(f.manager),
    owner = {},
    other = {};
  const second =
    await import("./dist/native-script-router.js?second-sdk-instance");
  assert.equal(second.getNativeScriptRegistry(f.manager), registry);
  assert.equal(f.count, 1);
  const url = "file:///foundation/installed/debug/owner/entry.js";
  registry.set(url, { owner, run: () => true });
  assert.throws(
    () => registry.set(url, { owner: other, run: () => true }),
    /E_NATIVE_SCRIPT_OWNER/,
  );
  registry.releaseOwner(other);
  await f.load(url);
  registry.releaseOwner(owner);
  await assert.rejects(f.load(url), /E_NATIVE_SCRIPT_UNREGISTERED/);
  assert.equal(f.fallback, 0);
});
test("native evaluator refusal and malformed registration cannot fall back", async () => {
  const f = fixture(),
    registry = getNativeScriptRegistry(f.manager),
    owner = {};
  assert.throws(
    () =>
      registry.set("https://example.test/entry.js", { owner, run: () => true }),
    /E_NATIVE_SCRIPT_REGISTRATION/,
  );
  const url = "file:///foundation/installed/release/owner/entry.js";
  registry.set(url, { owner, run: () => false });
  await assert.rejects(f.load(url), /E_NATIVE_SCRIPT_REJECTED/);
  assert.equal(f.fallback, 0);
});
