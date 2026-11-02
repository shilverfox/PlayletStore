import test from "node:test";
import assert from "node:assert/strict";
import { Observability, validateDiagnostic } from "./src/index.ts";

const context = {
  appId: "app",
  hostVersion: "1",
  runtimeId: "runtime",
  releaseId: "release",
  buildId: "build",
};
const report = () => ({
  kind: "native-crash" as const,
  platform: "android" as const,
  moduleId: "host",
  buildId: "build",
  reportId: "native-report-1",
  source: "android-exit-info" as const,
  capturedAt: 1234567890123,
  frames: [
    {
      assetId: "libexample.so",
      arch: "arm64" as const,
      nativeBuildId: "00112233445566778899aabbccddeeff11223344",
      relativeAddress: "ffffffffffffffff",
    },
  ],
});
function fixture() {
  let raw: string | null = null;
  let writes = 0;
  let sequence = 0;
  const storage = {
    read: async () => raw,
    writeAtomic: async (value: string) => {
      raw = value;
      writes++;
    },
  };
  const options = {
    context,
    storage,
    id: () => "event-" + ++sequence,
    sink: { send: async (batch: { id: string }) => ({ ack: batch.id }) },
  };
  return { options, storage, writes: () => writes };
}

test("typed native frames survive durable restore without preserving free form strings", async () => {
  const f = fixture();
  const client = await Observability.create(f.options);
  const input = report();
  const accepted = client.record({
    level: "critical",
    event: "diagnostic.native-crash",
    moduleId: "host",
    diagnostic: input,
    data: {
      message: "private-token",
      url: "https://user:secret@example.invalid/",
    },
  });
  input.frames[0]!.nativeBuildId = "a".repeat(40);
  await accepted;
  const raw = (await f.storage.read())!;
  assert.ok(!raw.includes("private-token") && !raw.includes("secret"));
  const restored = await Observability.create(f.options);
  const diagnostic = restored.diagnostics()[0]!.diagnostic!;
  assert.equal(diagnostic.kind, "native-crash");
  if (diagnostic.kind !== "native-crash") throw Error("unexpected-kind");
  assert.equal(
    diagnostic.frames[0]!.nativeBuildId,
    "00112233445566778899aabbccddeeff11223344",
  );
  assert.equal(diagnostic.frames[0]!.relativeAddress, "ffffffffffffffff");
  assert.equal(await restored.flush(), "acked");
});

test("diagnostic getters and unapproved sensitive fields reject before persistence", async () => {
  const f = fixture();
  const client = await Observability.create(f.options);
  const before = f.writes();
  let calls = 0;
  const accessor = {
    ...report(),
    get message() {
      calls++;
      return "private";
    },
  };
  for (const diagnostic of [
    accessor,
    { ...report(), threadName: "secret-url" },
    { ...report(), registers: [1] },
    { ...report(), source: "ios-metrickit" },
  ]) {
    await assert.rejects(
      client.record({
        level: "critical",
        event: "native",
        diagnostic: diagnostic as never,
      }),
      { code: "invalid-diagnostic" },
    );
  }
  assert.equal(calls, 0);
  assert.equal(f.writes(), before);
});

test("native identity and 64-bit addresses remain exact and bounded", () => {
  for (const frame of [
    { ...report().frames[0], relativeAddress: "1" + "0".repeat(16) },
    { ...report().frames[0], relativeAddress: 123 },
    { ...report().frames[0], nativeBuildId: "abc" },
    { ...report().frames[0], assetId: "../lib.so" },
  ])
    assert.throws(() => validateDiagnostic({ ...report(), frames: [frame] }), {
      code: "invalid-diagnostic",
    });
  const ios = validateDiagnostic({
    ...report(),
    platform: "ios",
    source: "ios-plcrashreporter",
    frames: [
      {
        ...report().frames[0],
        nativeBuildId: "00112233-4455-6677-8899-aabbccddeeff",
        relativeAddress: "0x10",
      },
    ],
  });
  if (ios.kind !== "native-crash") throw Error("unexpected-kind");
  assert.equal(
    ios.frames[0]!.nativeBuildId,
    "00112233445566778899aabbccddeeff",
  );
  assert.equal(ios.frames[0]!.relativeAddress, "10");
  assert.throws(() => validateDiagnostic({ ...report(), capturedAt: -1 }), {
    code: "invalid-diagnostic",
  });
  assert.throws(() => validateDiagnostic({ ...report(), frames: [] }), {
    code: "invalid-diagnostic",
  });
  assert.equal(
    validateDiagnostic({
      ...report(),
      frames: [],
      framesUnavailable: "os-no-stack",
    }).kind,
    "native-crash",
  );
});

test("build and module mismatches cannot be persisted or replayed as valid diagnostics", async () => {
  const f = fixture();
  const client = await Observability.create(f.options);
  await assert.rejects(
    client.record({
      level: "critical",
      event: "native",
      diagnostic: { ...report(), buildId: "other" },
    }),
    { code: "diagnostic-build-mismatch" },
  );
  await assert.rejects(
    client.record({
      level: "critical",
      event: "native",
      moduleId: "different",
      diagnostic: report(),
    }),
    { code: "diagnostic-build-mismatch" },
  );
  await client.record({
    level: "critical",
    event: "native",
    moduleId: "host",
    diagnostic: report(),
  });
  const state = JSON.parse((await f.storage.read())!);
  state.entries[0].diagnostic.buildId = "other";
  await f.storage.writeAtomic(JSON.stringify(state));
  await assert.rejects(Observability.create(f.options), {
    code: "diagnostic-build-mismatch",
  });
});
