import { test } from "node:test";
import assert from "node:assert/strict";
import {
  initialize,
  ModuleScope,
  ScopeError,
  TypedEventBus,
} from "./src/index.ts";
const scope = () => new ModuleScope({ moduleId: "a", sessionId: "s1" });
test("validates graph before any side effects", async () => {
  let called = false;
  const task = {
    id: "a",
    required: true,
    timeoutMs: 50,
    run: () => {
      called = true;
    },
  };
  await assert.rejects(
    initialize(
      [task, { ...task, id: "b", dependencies: ["missing"] }],
      scope(),
    ),
    /Missing/,
  );
  await assert.rejects(
    initialize(
      [
        { ...task, dependencies: ["b"] },
        { ...task, id: "b", dependencies: ["a"] },
      ],
      scope(),
    ),
    /cycle/,
  );
  assert.equal(called, false);
});
test("optional failures degrade; required dependent blocks; independent recovery runs", async () => {
  let recovered = false;
  const tasks = [
    {
      id: "optional",
      required: false,
      timeoutMs: 50,
      run: () => {
        throw Error("offline");
      },
    },
    {
      id: "dependent",
      dependencies: ["optional"],
      required: true,
      timeoutMs: 50,
      run: () => assert.fail("must skip"),
    },
    {
      id: "recovery",
      required: false,
      timeoutMs: 50,
      run: () => {
        recovered = true;
      },
    },
  ];
  const result = await initialize(tasks, scope());
  assert.equal(result.status, "blocked");
  assert.equal(result.tasks.dependent.status, "skipped");
  assert.equal(recovered, true);
  assert.equal(
    (await initialize(tasks.slice(0, 1), scope())).status,
    "degraded",
  );
});
test("timeout aborts producer and ignores late completion", async () => {
  const owner = scope();
  let aborted = false;
  let finish!: (n: number) => void;
  let success = 0;
  const result = owner.run(
    (signal) =>
      new Promise<number>((resolve) => {
        finish = resolve;
        signal.addEventListener("abort", () => {
          aborted = true;
        });
      }),
    { timeoutMs: 5 },
  );
  const watched = result.then(() => {
    success++;
  });
  await assert.rejects(
    watched,
    (error: unknown) => error instanceof ScopeError && error.code === "timeout",
  );
  finish(42);
  await Promise.resolve();
  assert.equal(aborted, true);
  assert.equal(success, 0);
});
test("already aborted caller never starts work", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    scope().run(() => assert.fail("must not start"), {
      signal: controller.signal,
    }),
    { code: "cancelled" },
  );
});
test("dispose cancels pending work and releases all resources once despite errors", async () => {
  const owner = scope();
  let released = 0;
  owner.add(() => {
    throw Error("release");
  });
  owner.add(() => {
    released++;
  });
  const work = owner.run(() => new Promise(() => {}));
  assert.equal(owner.dispose().length, 1);
  assert.deepEqual(owner.dispose(), []);
  assert.equal(released, 1);
  await assert.rejects(work, { code: "cancelled" });
  owner.add(() => {
    released++;
  });
  assert.equal(released, 2);
  await assert.rejects(
    owner.run(() => 0),
    { code: "disposed" },
  );
});
test("module events isolate failures and disposed sessions", () => {
  const bus = new TypedEventBus<{ change: number }>();
  const a = scope();
  const b = scope();
  let sum = 0;
  bus.subscribe(a, "change", () => {
    throw Error("listener");
  });
  bus.subscribe(b, "change", (n) => {
    sum += n;
  });
  assert.equal(bus.emit("change", 2).length, 1);
  a.dispose();
  assert.equal(bus.emit("change", 3).length, 0);
  assert.equal(sum, 5);
  b.dispose();
  bus.emit("change", 10);
  assert.equal(sum, 5);
});
test("caller cancellation after producer starts aborts it and tolerates late rejection", async () => {
  const owner = scope();
  const controller = new AbortController();
  let rejectLate!: (error: Error) => void;
  let producerAborted = false;
  const result = owner.run(
    (signal) =>
      new Promise<number>((_resolve, reject) => {
        rejectLate = reject;
        signal.addEventListener("abort", () => {
          producerAborted = true;
        });
      }),
    { signal: controller.signal },
  );
  await Promise.resolve();
  controller.abort();
  await assert.rejects(result, { code: "cancelled" });
  assert.equal(producerAborted, true);
  rejectLate(Error("producer failed after cancellation"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(owner.signal.aborted, false);
  assert.equal(await owner.run(() => 7), 7);
});
