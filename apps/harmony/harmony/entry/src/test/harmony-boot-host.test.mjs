import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url);
const nativeBoot = pathToFileURL(require.resolve("@foundation/boot")).href;
const raw = fs.readFileSync(
  new URL("../../../../BootHost.js", import.meta.url),
  "utf8",
);
async function host(t, configuration, createSession) {
  const symbol = "__harmonyBoot_" + crypto.randomUUID().replaceAll("-", "");
  globalThis[symbol] = { configuration, createSession };
  t.after(() => delete globalThis[symbol]);
  const uri = (source) =>
    "data:text/javascript;base64," + Buffer.from(source).toString("base64");
  const session = uri(
      `export const createHarmonyNativeSession=globalThis[${JSON.stringify(symbol)}].createSession;`,
    ),
    config = uri(
      `export const productionHostConfiguration=globalThis[${JSON.stringify(symbol)}].configuration;`,
    );
  return import(
    uri(
      raw
        .replaceAll('"@foundation/boot"', JSON.stringify(nativeBoot))
        .replaceAll('"./NativeSessionHost.js"', JSON.stringify(session))
        .replaceAll('"./production-host-config.js"', JSON.stringify(config)),
    )
  );
}
function fixture() {
  const state = {
      schemaVersion: 1,
      revision: 1,
      bootId: "boot-1",
      hostFailures: 0,
      hostPending: true,
      recoveryRequired: false,
      blockedReleaseIds: [],
      reason: "normal",
    },
    events = [];
  const native = {
    FoundationBoot: {
      getState: async () => {
        events.push("boot");
        return state;
      },
      markHostReady: async (id) => {
        assert.equal(id, state.bootId);
        events.push("healthy");
        return { ...state, revision: 2, hostPending: false };
      },
      beginRelease: async () => assert.fail("no fabricated release"),
      markRelease: async () => assert.fail("no fabricated release"),
    },
    FoundationSecurity: {
      sha256: async () => {
        events.push("digest");
        return "a".repeat(64);
      },
    },
    FoundationFiles: {
      listChildren: async () => {
        events.push("files");
        return [];
      },
    },
    FoundationNetwork: {
      cancelScope: async () => {
        events.push("network");
        return 0;
      },
    },
  };
  return { native, events, get: (name) => native[name] };
}
test("actual BootHost waits for required Session recovery, attaches once and ACKs once", async (t) => {
  const f = fixture();
  let resolveSession;
  const restored = new Promise((resolve) => (resolveSession = resolve));
  const h = await host(
    t,
    { session: { appId: "org.test" } },
    async (options) => {
      assert.equal(options.bootId, "boot-1");
      f.events.push("session-start");
      await restored;
      f.events.push("session-restored");
      return { dispose: async () => {} };
    },
  );
  const ready = h.markHarmonyHostReady(f.get);
  for (let i = 0; i < 20 && !f.events.includes("session-start"); i++)
    await Promise.resolve();
  assert(!f.events.includes("healthy"));
  resolveSession();
  assert.equal((await ready).hostPending, false);
  await h.markHarmonyHostReady(f.get);
  assert.deepEqual(f.events, [
    "boot",
    "digest",
    "files",
    "network",
    "session-start",
    "session-restored",
    "healthy",
  ]);
});
test("missing trusted Session config leaves health pending without inventing anonymous auth", async (t) => {
  const f = fixture();
  const h = await host(t, undefined, async () =>
    assert.fail("no fake Session"),
  );
  await assert.rejects(
    h.markHarmonyHostReady(f.get),
    /trusted-configuration-required/,
  );
  assert(!f.events.includes("healthy"));
});
test("failed native initialization or Session cleanup cannot ACK Boot health", async (t) => {
  for (const fail of ["native", "session"]) {
    const f = fixture();
    if (fail === "native")
      f.native.FoundationFiles.listChildren = async () => {
        throw Error("native-init-failure");
      };
    const h = await host(t, { session: { appId: "org.test" } }, async () => {
      throw Error("cleanup-failure");
    });
    await assert.rejects(
      h.markHarmonyHostReady(f.get),
      fail === "native" ? /native-init-failure/ : /cleanup-failure/,
    );
    assert(!f.events.includes("healthy"));
  }
});
test("disposed pending Session result is disposed and cannot make Boot healthy", async (t) => {
  const f = fixture();
  let finish,
    started,
    disposed = 0;
  const wait = new Promise((resolve) => (finish = resolve)),
    entered = new Promise((resolve) => (started = resolve));
  const h = await host(t, { session: { appId: "org.test" } }, async () => {
    started();
    await wait;
    return {
      dispose: async () => {
        disposed++;
      },
    };
  });
  const ready = h.markHarmonyHostReady(f.get);
  const rejected = assert.rejects(ready, /disposed/);
  await entered;
  await h.disposeHarmonySession();
  finish();
  await rejected;
  assert.equal(disposed, 1);
  assert(!f.events.includes("healthy"));
});
