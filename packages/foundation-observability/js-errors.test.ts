import test from "node:test";
import assert from "node:assert/strict";
import {
  createJsStackResolver,
  installJsErrorCapture,
  type JsErrorHandler,
} from "./src/js-errors.ts";
import { Observability } from "./src/index.ts";

async function fixture(previous: JsErrorHandler) {
  let current = previous;
  let raw: string | null = null;
  let id = 0;
  const client = await Observability.create({
    context: {
      appId: "app",
      hostVersion: "1",
      runtimeId: "runtime",
      releaseId: "release",
      buildId: "build",
    },
    id: () => "id-" + ++id,
    storage: {
      read: async () => raw,
      writeAtomic: async (value) => {
        raw = value;
      },
    },
    sink: { send: async (batch) => ({ ack: batch.id }) },
  });
  return {
    client,
    raw: () => raw,
    utilities: {
      getGlobalHandler: () => current,
      setGlobalHandler: (handler: JsErrorHandler) => {
        current = handler;
      },
    },
  };
}
const resolveDiagnostic = () => ({
  kind: "js-crash" as const,
  platform: "android" as const,
  moduleId: "host",
  buildId: "build",
  frames: [
    {
      assetId: "main.bundle",
      bundleSha256: "a".repeat(64),
      line: 7,
      column: 3,
    },
  ],
});

test("capture preserves exact original this, arguments, returned Promise and thrown value", async () => {
  const returned = Promise.resolve(1);
  const receiver = {};
  const error = Error("private-message");
  const f = await fixture(function (...args) {
    assert.equal(this, receiver);
    assert.deepEqual(args, [error, true]);
    return returned;
  });
  const capture = installJsErrorCapture({
    enabled: true,
    ...f,
    resolveDiagnostic,
  });
  assert.equal(
    Reflect.apply(f.utilities.getGlobalHandler(), receiver, [error, true]),
    returned,
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(f.client.diagnostics()[0]!.diagnostic!.kind, "js-crash");
  assert.ok(!f.raw()!.includes("private-message"));
  assert.equal(capture.dispose(), true);
  const thrown = { original: true };
  const g = await fixture(() => {
    throw thrown;
  });
  installJsErrorCapture({
    enabled: true,
    ...g,
    resolveDiagnostic: () => {
      throw Error("reporter-secret");
    },
  });
  assert.throws(
    () => g.utilities.getGlobalHandler()(),
    (value) => value === thrown,
  );
});

test("disabled capture touches no global handler; disposal leaves a later owner intact", async () => {
  let touched = 0;
  const f = await fixture(() => ++touched);
  const disabled = installJsErrorCapture({ ...f, resolveDiagnostic });
  assert.equal(disabled.status, "disabled");
  assert.equal(touched, 0);
  const installed = installJsErrorCapture({
    enabled: true,
    ...f,
    resolveDiagnostic,
  });
  const ours = f.utilities.getGlobalHandler();
  const later: JsErrorHandler = function (...args) {
    return Reflect.apply(ours, this, args);
  };
  f.utilities.setGlobalHandler(later);
  assert.equal(installed.dispose(), false);
  assert.equal(f.utilities.getGlobalHandler(), later);
  assert.equal(later(), 1);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(f.client.diagnostics().length, 0);
});

test("unavailable frame mapping records only bounded booleans and still chains fatal handling", async () => {
  const f = await fixture(() => "original");
  installJsErrorCapture({ enabled: true, ...f, resolveDiagnostic: () => null });
  assert.equal(
    f.utilities.getGlobalHandler()(Error("token=secret"), true),
    "original",
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(f.client.diagnostics()[0]!.data, {
    fatal: true,
    framesAvailable: false,
  });
  assert.ok(!f.raw()!.includes("secret"));
});

test("registered stack locations resolve JSC and Hermes/V8 without retaining URLs", () => {
  const url = "https://example.invalid/main.bundle?token=private";
  const assets = [
    { sourceUrl: url, assetId: "main.bundle", bundleSha256: "a".repeat(64) },
  ];
  const resolve = createJsStackResolver({
    platform: "ios",
    moduleId: "host",
    buildId: "build",
    assets,
  });
  assets[0]!.assetId = "mutated";
  const result = resolve({
    stack: `Error: secret\n at fn (${url}:9:4)\nfoo@${url}:10:1\n at https://unknown.invalid/file:1:2`,
  });
  assert.deepEqual(
    result?.frames.map((f) => [f.assetId, f.line, f.column]),
    [
      ["main.bundle", 9, 3],
      ["main.bundle", 10, 0],
    ],
  );
  assert.ok(!JSON.stringify(result).includes("private"));
  let calls = 0;
  assert.equal(
    resolve({
      get stack() {
        calls++;
        return url + ":1:1";
      },
    }),
    null,
  );
  assert.equal(calls, 0);
  assert.equal(resolve({ stack: "x".repeat(65537) }), null);
  assert.equal(resolve({ stack: "at unknown:1:1" }), null);
});

test("actual runtime Error stack accessor resolves without calling a custom stack getter", () => {
  const error = new Error("private-runtime-error");
  // Register this test asset exactly as the real runtime reports it; no fake stack.
  const match = /at .*?\((.*):([0-9]+):([0-9]+)\)/.exec(error.stack!);
  assert.ok(match);
  const resolve = createJsStackResolver({
    platform: "android",
    moduleId: "host",
    buildId: "build",
    assets: [
      {
        sourceUrl: match[1]!,
        assetId: "test.bundle",
        bundleSha256: "b".repeat(64),
      },
    ],
  });
  const diagnostic = resolve(error);
  assert.ok(diagnostic?.frames.length);
  assert.equal(diagnostic.frames[0]!.line, Number(match[2]));
  assert.equal(diagnostic.frames[0]!.column, Number(match[3]) - 1);
  assert.ok(!JSON.stringify(diagnostic).includes("private-runtime-error"));
  let calls = 0;
  Object.defineProperty(error, "stack", {
    get() {
      calls++;
      return "secret";
    },
  });
  assert.equal(resolve(error), null);
  assert.equal(calls, 0);
});
