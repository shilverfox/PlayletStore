import test from "node:test";
import assert from "node:assert/strict";
import { LifecycleCoordinator } from "../../packages/foundation-lifecycle/src/index.ts";

const initial = Object.freeze({
  schemaVersion: 1,
  processId: "process-a",
  realmId: "realm-a",
  sequence: 0,
  appState: "foreground",
  event: "snapshot",
  timestamp: 1,
});
function fixture() {
  let listener = () => {};
  let removes = 0;
  const lifecycle = new LifecycleCoordinator(
    { getSnapshot: async () => initial },
    {
      addListener: (_name, fn) => {
        listener = fn;
        return {
          remove: () => {
            removes++;
          },
        };
      },
    },
  );
  return {
    lifecycle,
    emit: (patch) => listener({ ...initial, ...patch }),
    removes: () => removes,
  };
}

test("actual Lifecycle coordinator fences subscription replay during resource disposal", async () => {
  const f = fixture();
  await f.lifecycle.start();
  const scope = f.lifecycle.createScope({ moduleId: "a", sessionId: "s" });
  const seen = [];
  scope.register(() => {
    f.lifecycle.subscribe((value) => seen.push(value));
  });
  f.lifecycle.dispose();
  assert.deepEqual(
    seen,
    [{ kind: "terminal", reason: "disposed" }],
    "a new cleanup-time subscriber must never replay pre-close state",
  );
  assert.equal(f.removes(), 1);
});

test("actual Lifecycle terminal exists before external native removal and cleanup; late native work is fenced", async () => {
  let emit = () => {};
  let removes = 0;
  const cleanupSubscribers = [];
  const order = [];
  let lifecycle;
  lifecycle = new LifecycleCoordinator(
    { getSnapshot: async () => initial },
    {
      addListener: (_name, listener) => {
        emit = listener;
        return {
          remove: () => {
            removes++;
            order.push("remove");
            lifecycle.subscribe((value) => cleanupSubscribers.push(value));
            emit({ ...initial, sequence: 99, event: "lowMemory" });
            lifecycle.dispose();
          },
        };
      },
    },
  );
  lifecycle.subscribe((value) => {
    if (value.kind === "terminal") order.push("old-observer-terminal");
  });
  await lifecycle.start();
  const scope = lifecycle.createScope({ moduleId: "a", sessionId: "s" });
  scope.register(() => order.push("release"));
  lifecycle.dispose();
  assert.deepEqual(cleanupSubscribers, [
    { kind: "terminal", reason: "disposed" },
  ]);
  assert.deepEqual(order, ["remove", "release", "old-observer-terminal"]);
  assert.equal(removes, 1);
  assert.equal(lifecycle.current?.sequence, 0);
});

test("actual Lifecycle removal failure cannot skip terminal or resource cleanup", async () => {
  const lifecycle = new LifecycleCoordinator(
    { getSnapshot: async () => initial },
    {
      addListener: () => ({
        remove: () => {
          throw Error("port remove failure");
        },
      }),
    },
  );
  await lifecycle.start();
  const scope = lifecycle.createScope({ moduleId: "a", sessionId: "s" });
  let released = 0;
  scope.register(() => released++);
  // An adapter removal error may propagate; the authority fence and cleanup may not.
  try {
    lifecycle.dispose();
  } catch (error) {
    assert.match(error.message, /port remove failure/);
  }
  assert.equal(released, 1);
  assert.equal(scope.scope.signal.aborted, true);
  const late = [];
  lifecycle.subscribe((value) => late.push(value));
  assert.deepEqual(late, [{ kind: "terminal", reason: "disposed" }]);
});

test("actual Lifecycle unsubscribe during event dispatch fences captured observers and queued work", async () => {
  const f = fixture();
  let removeSecond = () => {};
  const seen = [];
  f.lifecycle.subscribe((value) => {
    if (value.kind === "state" && value.state.sequence === 1) {
      removeSecond();
      f.emit({ sequence: 2, event: "lowMemory" });
    }
  });
  removeSecond = f.lifecycle.subscribe((value) => {
    if (value.kind === "state") seen.push(value.state.sequence);
  });
  await f.lifecycle.start();
  f.emit({ sequence: 1, event: "lowMemory" });
  assert.deepEqual(seen, [0]);
  assert.equal(f.lifecycle.current?.sequence, 2);
  f.lifecycle.dispose();
});

test("actual Lifecycle disposal from policy release drains sibling resources once before terminal", async () => {
  const f = fixture();
  await f.lifecycle.start();
  const scope = f.lifecycle.createScope({ moduleId: "a", sessionId: "s" });
  const order = [];
  scope.register(
    () => {
      order.push("policy-release");
      f.lifecycle.dispose();
    },
    { background: true },
  );
  scope.register(() => order.push("sibling-release"));
  f.lifecycle.subscribe((value) => {
    if (value.kind === "terminal") order.push("terminal");
  });
  f.emit({ sequence: 1, event: "background", appState: "background" });
  f.emit({ sequence: 2, event: "lowMemory" });
  f.lifecycle.dispose();
  assert.deepEqual(order, ["policy-release", "sibling-release", "terminal"]);
  assert.equal(f.removes(), 1);
});
