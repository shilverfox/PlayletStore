import { test } from "node:test";
import assert from "node:assert/strict";
import { DebugSessionController } from "./src/debug-controller.ts";
import type { DebugControllerOptions } from "./src/debug-controller.ts";
import { createDebugLink } from "./src/index.ts";
import { ModuleScope } from "@foundation/core";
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

test("preparation and durable confirmation do not consume the execution/ready budget", async () => {
  const order: string[] = [];
  const f = fixture({
    requestTimeoutMs: 20,
    prepareExecution: async ({ signal }) => {
      order.push("prepare");
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(signal.aborted, false);
    },
    execute: async ({ signal }) => {
      assert.equal(signal.aborted, false);
      order.push("executed-and-ready");
    },
    confirmExecution: async ({ signal }) => {
      order.push("confirm-start");
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(signal.aborted, false);
      assert.equal(f.controller.snapshot().status, "executing");
      order.push("durable-receipt");
    },
  });
  assert.equal((await f.controller.open(f.link)).status, "active");
  assert.deepEqual(order, [
    "prepare",
    "executed-and-ready",
    "confirm-start",
    "durable-receipt",
  ]);
  await f.controller.close();
});

test("close owns late preparation and never starts execution or reload before code ran", async () => {
  const entered = deferred<void>(),
    prepared = deferred<void>();
  let cancelledSelection = 0,
    executes = 0,
    confirms = 0;
  const f = fixture({
    prepareExecution: async ({ signal }) => {
      entered.resolve();
      await prepared.promise;
      // Models the facade cancelling the actual late beginLaunch selection.
      if (signal.aborted) cancelledSelection++;
    },
    execute: async () => {
      executes++;
    },
    confirmExecution: async () => {
      confirms++;
    },
  });
  const opening = f.controller.open(f.link);
  const rejected = assert.rejects(opening, { code: "cancelled" });
  await entered.promise;
  let closed = false;
  const closing = f.controller.close().then(() => {
    closed = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, false);
  prepared.resolve();
  await Promise.all([closing, rejected]);
  assert.equal(cancelledSelection, 1);
  assert.equal(executes, 0);
  assert.equal(confirms, 0);
  assert.equal(f.counts().reloads, 0);
});

test("execution deadline aborts but retains the real callback until late settlement", async () => {
  const aborted = deferred<void>(),
    lateResult = deferred<void>();
  let confirms = 0,
    settled = false;
  const f = fixture({
    requestTimeoutMs: 20,
    execute: async ({ signal }) => {
      signal.addEventListener("abort", () => aborted.resolve(), { once: true });
      await lateResult.promise;
    },
    confirmExecution: async () => {
      confirms++;
    },
  });
  const opening = f.controller.open(f.link);
  const rejected = assert
    .rejects(opening, {
      code: "debug-session-failed",
      phase: "execute",
      causeCode: "scope-timeout",
    })
    .then(() => {
      settled = true;
    });
  await aborted.promise;
  assert.equal(settled, false);
  assert.equal(confirms, 0);
  lateResult.resolve();
  await rejected;
  assert.equal(confirms, 0);
  await f.controller.close();
  assert.equal(f.counts().reloads, 1);
});

test("close waits for the actual executing callback and never confirms its late ready", async () => {
  const entered = deferred<void>(),
    lateReady = deferred<void>();
  let confirms = 0;
  const f = fixture({
    execute: async () => {
      entered.resolve();
      await lateReady.promise;
    },
    confirmExecution: async () => {
      confirms++;
    },
  });
  const rejected = assert.rejects(f.controller.open(f.link), {
    code: "cancelled",
  });
  await entered.promise;
  let closed = false;
  const closing = f.controller.close().then(() => {
    closed = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, false);
  lateReady.resolve();
  await Promise.all([closing, rejected]);
  assert.equal(confirms, 0);
  assert.equal(f.counts().reloads, 1);
});

test("confirmation cancellation waits for its receipt without publishing active", async () => {
  const entered = deferred<void>(),
    receipt = deferred<void>();
  let confirmationAborted = false;
  const f = fixture({
    confirmExecution: async ({ signal }) => {
      entered.resolve();
      await receipt.promise;
      confirmationAborted = signal.aborted;
    },
  });
  const rejected = assert.rejects(f.controller.open(f.link), {
    code: "cancelled",
  });
  await entered.promise;
  assert.equal(f.controller.snapshot().status, "executing");
  let closed = false;
  const closing = f.controller.close().then(() => {
    closed = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, false);
  receipt.resolve();
  await Promise.all([closing, rejected]);
  assert.equal(confirmationAborted, true);
  assert.equal(f.controller.snapshot().status, "closed");
  assert.equal(f.counts().reloads, 1);
});

test("session expiry during preparation prevents execution and durable health", async () => {
  const entered = deferred<void>(),
    prepared = deferred<void>();
  let now = Date.now(),
    executes = 0,
    confirms = 0;
  const f = fixture({
    now: () => now,
    prepareExecution: async () => {
      entered.resolve();
      await prepared.promise;
    },
    execute: async () => {
      executes++;
    },
    confirmExecution: async () => {
      confirms++;
    },
  });
  const rejected = assert.rejects(f.controller.open(f.link), {
    code: "session-expired",
  });
  await entered.promise;
  now += 120000;
  prepared.resolve();
  await rejected;
  assert.equal(executes, 0);
  assert.equal(confirms, 0);
  await f.controller.close();
  assert.equal(f.counts().reloads, 0);
});

test("public controller failures expose only the first fixed phase and safe cause code", async (t) => {
  const { ScopeError } = await import("@foundation/core");
  const { NetworkError } = await import("@foundation/network");
  const secret = "https://private.invalid/session?token=never-print";
  const hooks = (
    beforeResolve = async () => {},
    beforeInstall = async () => {},
  ) => ({ beforeResolve, beforeInstall, beforeExecute: async () => {} });
  const cases: [string, string | undefined, Partial<DebugControllerOptions>][] =
    [
      [
        "session-prepare",
        "E_DEBUG_RECEIPT",
        {
          identityOwnership: hooks(async () => {
            throw Object.assign(Error(secret), { code: "E_DEBUG_RECEIPT" });
          }),
        },
      ],
      [
        "session-fetch",
        "network-parse",
        {
          fetchJson: async () => {
            throw new NetworkError("parse", secret, {
              cause: { token: secret },
            });
          },
        },
      ],
      [
        "session-fetch",
        "network-v3-response",
        {
          fetchJson: async () => {
            throw Error("network-v3-response");
          },
        },
      ],
      [
        "session-fetch",
        "network-v3-stale-delivery",
        {
          fetchJson: async () => {
            throw new NetworkError("connection", secret, {
              cause: Error("network-v3-stale-delivery"),
            });
          },
        },
      ],
      [
        "session-fetch",
        "network-v3-response",
        {
          fetchJson: async () => {
            throw new NetworkError("connection", secret, {
              cause: { code: "network-v3-response", message: secret },
            });
          },
        },
      ],
      [
        "session-fetch",
        "network-connection",
        {
          fetchJson: async () => {
            throw new NetworkError("connection", secret, {
              cause: {
                code: "E_PRIVATE_TOKEN",
                message: secret,
                cause: Error("network-v3-response"),
              },
            });
          },
        },
      ],
      [
        "module-register",
        "E_DEBUG_MODULE_UNDECLARED",
        {
          identityOwnership: hooks(undefined, async () => {
            throw Error("E_DEBUG_MODULE_UNDECLARED");
          }),
        },
      ],
      [
        "install",
        undefined,
        {
          install: async () => {
            throw Object.assign(Error(secret), {
              code: "E_PRIVATE_TOKEN",
              cause: { token: secret },
            });
          },
        },
      ],
      [
        "prepare",
        "E_DEBUG_NO_LAUNCH",
        {
          prepareExecution: async () => {
            throw Error("E_DEBUG_NO_LAUNCH");
          },
        },
      ],
      [
        "execute",
        "scope-timeout",
        {
          execute: async () => {
            throw new ScopeError("timeout");
          },
        },
      ],
      [
        "confirm",
        "E_DEBUG_RECEIPT",
        {
          confirmExecution: async () => {
            throw Error("E_DEBUG_RECEIPT");
          },
        },
      ],
    ];
  for (const [phase, causeCode, options] of cases) {
    const f = fixture(options);
    t.after(() => f.controller.close());
    await assert.rejects(f.controller.open(f.link), (error: unknown) => {
      assert(error instanceof Error);
      assert.equal((error as any).code, "debug-session-failed");
      assert.equal((error as any).phase, phase);
      assert.equal((error as any).causeCode, causeCode);
      assert.doesNotMatch(
        JSON.stringify(error) + String(error) + error.stack,
        /never-print|private.invalid|E_PRIVATE_TOKEN/,
      );
      assert.equal(Object.hasOwn(error, "cause"), false);
      return true;
    });
    assert.equal(f.controller.snapshot().phase, phase);
    assert.equal(f.controller.snapshot().causeCode, causeCode);
  }
});

test("public diagnostic constructor is optional, whitelist-only, and preserves an earlier SDK phase", async (t) => {
  const { DebugControllerError } = await import("./src/errors.ts");
  const legacy = new DebugControllerError("invalid-session");
  assert.equal(legacy.message, "invalid-session");
  assert.equal(legacy.phase, undefined);
  assert.equal(legacy.causeCode, undefined);
  const denied = new DebugControllerError("invalid-session", {
    phase: "https://private.invalid/token",
    causeCode: "E_DEBUG_SECRET_TOKEN",
  });
  assert.equal(denied.phase, undefined);
  assert.equal(denied.causeCode, undefined);
  const f = fixture({
    confirmExecution: async () => {
      throw new DebugControllerError("invalid-session", {
        phase: "session-validate",
        causeCode: "scope-timeout",
      });
    },
  });
  t.after(() => f.controller.close());
  await assert.rejects(f.controller.open(f.link), {
    code: "invalid-session",
    phase: "session-validate",
    causeCode: "scope-timeout",
  });
});

test("default native debug rejection codes remain finite public diagnostics", async (t) => {
  const { NativeDebugError } =
    await import("../foundation-native-debug/src/index.ts");
  for (const causeCode of ["E_DEBUG_UNAVAILABLE", "E_NATIVE"]) {
    const f = fixture({
      prepareExecution: async () => {
        throw new NativeDebugError(causeCode);
      },
    });
    t.after(() => f.controller.close());
    await assert.rejects(f.controller.open(f.link), {
      code: "debug-session-failed",
      phase: "prepare",
      causeCode,
    });
  }
});
