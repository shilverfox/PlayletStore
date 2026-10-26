import test from "node:test";
import assert from "node:assert/strict";
import { LifecycleCoordinator } from "./src/index.ts";
const initial = {
  schemaVersion: 1,
  processId: "process-a",
  realmId: "realm-a",
  sequence: 0,
  appState: "foreground",
  event: "snapshot",
  timestamp: 1,
};
function fixture(snapshot: () => Promise<unknown> = async () => initial) {
  let listener = (_: unknown) => {};
  const coordinator = new LifecycleCoordinator(
    { getSnapshot: snapshot },
    {
      addListener: (_name, fn) => {
        listener = fn;
        return { remove() {} };
      },
    },
  );
  return {
    coordinator,
    emit: (patch: object) => listener({ ...initial, ...patch }),
  };
}
test("reentrant native events reach every observer in sequence order", async () => {
  const f = fixture();
  const seen: number[] = [];
  f.coordinator.subscribe((value) => {
    if (value.kind === "state" && value.state.sequence === 1)
      f.emit({ sequence: 2, appState: "foreground", event: "foreground" });
  });
  f.coordinator.subscribe((value) => {
    if (value.kind === "state") seen.push(value.state.sequence);
  });
  await f.coordinator.start();
  f.emit({ sequence: 1, appState: "background", event: "background" });
  assert.deepEqual(seen, [0, 1, 2]);
  f.coordinator.dispose();
});
test("an earlier background event cannot release a resource created by a later foreground event", async () => {
  const f = fixture();
  let released = 0;
  const scope = f.coordinator.createScope({ moduleId: "m", sessionId: "s" });
  f.coordinator.subscribe((value) => {
    if (value.kind === "state" && value.state.sequence === 1)
      f.emit({ sequence: 2, appState: "foreground", event: "foreground" });
  });
  f.coordinator.subscribe((value) => {
    if (value.kind === "state" && value.state.sequence === 2)
      scope.register(() => released++, { background: true });
  });
  await f.coordinator.start();
  f.emit({ sequence: 1, appState: "background", event: "background" });
  assert.equal(released, 0);
  f.coordinator.dispose();
  assert.equal(released, 1);
});
test("startup buffered events precede newer events reentered while initial snapshot is published", async () => {
  let finish!: (value: unknown) => void;
  const f = fixture(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  let released = 0;
  const seen: number[] = [];
  f.coordinator
    .createScope({ moduleId: "m", sessionId: "s" })
    .register(() => released++, { background: true });
  f.coordinator.subscribe((value) => {
    if (value.kind === "state" && value.state.sequence === 0)
      f.emit({ sequence: 2, appState: "foreground", event: "foreground" });
  });
  f.coordinator.subscribe((value) => {
    if (value.kind === "state") seen.push(value.state.sequence);
  });
  const starting = f.coordinator.start();
  f.emit({ sequence: 1, appState: "background", event: "background" });
  finish(initial);
  await starting;
  assert.deepEqual(seen, [0, 1, 2]);
  assert.equal(released, 1);
  f.coordinator.dispose();
});
test("a synchronous reentrant event chain is bounded and closes scopes once", async () => {
  const f = fixture();
  let releases = 0;
  const terminals: unknown[] = [];
  f.coordinator
    .createScope({ moduleId: "m", sessionId: "s" })
    .register(() => releases++);
  f.coordinator.subscribe((value) => {
    if (
      value.kind === "state" &&
      value.state.sequence > 0 &&
      value.state.sequence < 10000
    )
      f.emit({ sequence: value.state.sequence + 1, event: "lowMemory" });
    if (value.kind === "terminal") terminals.push(value);
  });
  await f.coordinator.start();
  f.emit({ sequence: 1, event: "lowMemory" });
  assert.deepEqual(terminals, [
    { kind: "terminal", reason: "buffer-overflow" },
  ]);
  assert.equal(releases, 1);
  assert.ok((f.coordinator.current?.sequence ?? 10000) < 10000);
  f.coordinator.dispose();
  assert.equal(releases, 1);
});
