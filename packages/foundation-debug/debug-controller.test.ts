import { test } from "node:test";
import assert from "node:assert/strict";
import { DebugSessionController } from "./src/debug-controller.ts";
import type { DebugControllerOptions } from "./src/debug-controller.ts";
import { createDebugLink } from "./src/index.ts";
import { ModuleScope } from "../foundation-core/src/index.ts";
const host = {
  appId: "app",
  platform: "android",
  runtimeId: "runtime",
  sdkVersion: "1.0.0",
  enabled: true,
};
const session = () => ({
  schemaVersion: 1,
  sessionId: "s1",
  moduleId: "demo",
  mode: "bundle",
  ...host,
  enabled: undefined,
  sdkVersion: undefined,
  sdkVersionRange: "^1.0.0",
  expiresAt: Date.now() + 60000,
  entryRoute: "App",
  artifactManifestUrl: "https://artifacts.example/envelope.json",
});
function descriptor(id = "s1", ttl = 60000) {
  const value = session();
  delete (value as any).enabled;
  delete (value as any).sdkVersion;
  return { ...value, sessionId: id, expiresAt: Date.now() + ttl };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function fixture(extra: Partial<DebugControllerOptions> = {}) {
  let installs = 0;
  let executes = 0;
  let reloads = 0;
  const cleaned: string[] = [];
  const owner = new ModuleScope({ moduleId: "host", sessionId: "host" });
  const current = descriptor();
  const controller = new DebugSessionController({
    host,
    trustedSessionOrigins: ["https://debug.example"],
    trustedArtifactOrigins: ["https://artifacts.example"],
    owner,
    fetchJson: async (url) => ({
      url,
      value: url.includes("envelope")
        ? { manifest: { moduleId: "demo", routes: ["App"] }, signature: {} }
        : current,
    }),
    artifactBaseUrl: () => "https://artifacts.example/demo/",
    install: async (_artifact, _base, options) => {
      installs++;
      return `debug/${options.debugSessionId}/demo`;
    },
    execute: async () => {
      executes++;
    },
    cleanup: async (namespace) => {
      cleaned.push(namespace);
    },
    reload: async () => {
      reloads++;
    },
    ...extra,
  });
  return {
    controller,
    owner,
    cleaned,
    counts: () => ({ installs, executes, reloads }),
    link: createDebugLink("https://debug.example/session?token=secret"),
  };
}
test("same QR/paste link shares pending and active session; close releases and reloads", async () => {
  const f = fixture();
  const a = f.controller.open(f.link);
  const b = f.controller.open(f.link);
  assert.equal(a, b);
  assert.equal((await a).status, "active");
  await f.controller.open(f.link);
  assert.deepEqual(f.counts(), { installs: 1, executes: 1, reloads: 0 });
  assert.doesNotMatch(JSON.stringify(f.controller.snapshot()), /secret|https/);
  await f.controller.close();
  assert.deepEqual(f.cleaned, ["debug/s1/demo"]);
  assert.equal(f.counts().reloads, 1);
});
test("close waits for an in-flight install before namespace assignment and its late exact cleanup", async () => {
  const installed = deferred<string>(),
    entered = deferred<void>();
  const f = fixture({
    install: async () => {
      entered.resolve();
      return installed.promise;
    },
  });
  const opening = f.controller.open(f.link);
  const rejected = assert.rejects(opening, { code: "cancelled" });
  await entered.promise;
  let settled = false;
  const closing = f.controller.close().then(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  installed.resolve("debug/s1/demo");
  await closing;
  await rejected;
  assert.deepEqual(f.cleaned, ["debug/s1/demo"]);
  assert.equal(f.counts().reloads, 0);
});
test("release and untrusted origins never fetch", async () => {
  const f = fixture({
    host: { ...host, enabled: false },
    fetchJson: async () => assert.fail("must not fetch"),
  });
  await assert.rejects(f.controller.open(f.link), { code: "debug-disabled" });
  const other = fixture({
    fetchJson: async () => assert.fail("must not fetch"),
  });
  await assert.rejects(
    other.controller.open(createDebugLink("https://evil.example/session")),
    { code: "untrusted-origin" },
  );
});
test("late cancelled session reply cannot start installation", async () => {
  const pending = deferred<{ url: string; value: unknown }>();
  const f = fixture({ fetchJson: () => pending.promise });
  const result = f.controller.open(f.link);
  await Promise.resolve();
  await f.controller.close();
  pending.resolve({
    url: "https://debug.example/session?token=secret",
    value: descriptor(),
  });
  await assert.rejects(result, { code: "cancelled" });
  assert.equal(f.counts().installs, 0);
});
test("route/module mismatches reject before install and diagnostics sanitize transport details", async () => {
  for (const value of [
    { moduleId: "other", routes: ["App"] },
    { moduleId: "demo", routes: ["Other"] },
  ]) {
    const f = fixture({
      fetchJson: async (url) => ({
        url,
        value: url.includes("envelope")
          ? { manifest: value, signature: {} }
          : descriptor(),
      }),
    });
    await assert.rejects(f.controller.open(f.link), {
      code: "module-route-mismatch",
    });
    assert.equal(f.counts().installs, 0);
  }
  const f = fixture({
    fetchJson: async () => {
      throw Error("https://debug.example?token=verysecret");
    },
  });
  await assert.rejects(f.controller.open(f.link), (error) => {
    assert.doesNotMatch(String(error), /verysecret|https/);
    return true;
  });
});
test("expiry cancels active session, cleans private namespace and requires reload", async () => {
  const current = descriptor("s1", 30);
  const f = fixture({
    fetchJson: async (url) => ({
      url,
      value: url.includes("envelope")
        ? { manifest: { moduleId: "demo", routes: ["App"] }, signature: {} }
        : current,
    }),
  });
  await f.controller.open(f.link);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(f.controller.snapshot().status, "expired");
  assert.deepEqual(f.cleaned, ["debug/s1/demo"]);
  assert.equal(f.counts().reloads, 1);
});
test("another session cannot replace executed code without reload", async () => {
  let current = descriptor();
  const f = fixture({
    fetchJson: async (url) => ({
      url,
      value: url.includes("envelope")
        ? { manifest: { moduleId: "demo", routes: ["App"] }, signature: {} }
        : current,
    }),
  });
  await f.controller.open(f.link);
  current = descriptor("s2");
  await assert.rejects(
    f.controller.open(createDebugLink("https://debug.example/other")),
    { code: "reload-required" },
  );
  assert.equal(f.counts().installs, 1);
  await f.controller.close();
});
test("duplicate close coalesces cleanup and reload; owner disposal cancels request", async () => {
  const pending = deferred<void>();
  let cleaned = 0;
  let reloads = 0;
  const f = fixture({
    cleanup: async () => {
      cleaned++;
      await pending.promise;
    },
    reload: async () => {
      reloads++;
    },
  });
  await f.controller.open(f.link);
  const a = f.controller.close();
  const b = f.controller.close();
  assert.equal(a, b);
  pending.resolve();
  await a;
  assert.equal(cleaned, 1);
  assert.equal(reloads, 1);
  const request = deferred<{ url: string; value: unknown }>();
  const other = fixture({ fetchJson: () => request.promise });
  const result = other.controller.open(other.link);
  other.owner.dispose();
  await assert.rejects(result, { code: "cancelled" });
  assert.equal(other.counts().installs, 0);
});
test("post-fetch redirect is rejected and no artifact is installed", async () => {
  const f = fixture({
    fetchJson: async () => ({
      url: "https://evil.example?token=secret",
      value: descriptor(),
    }),
  });
  await assert.rejects(f.controller.open(f.link), {
    code: "redirect-rejected",
  });
  assert.equal(f.counts().installs, 0);
});
