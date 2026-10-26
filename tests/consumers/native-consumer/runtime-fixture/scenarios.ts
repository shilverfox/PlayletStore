import {
  ConnectivityObserver,
  type Observation,
} from "@foundation/connectivity";

const initial = {
  schemaVersion: 1,
  realmId: "runtime-adapter",
  sequence: 0,
  connection: "unknown",
  type: "unknown",
  validated: "unknown",
  expensive: null,
  constrained: null,
};
function check(value: unknown, expected: unknown) {
  if (JSON.stringify(value) !== JSON.stringify(expected))
    throw Error(
      `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(value)}`,
    );
}
function adapter() {
  const listeners = new Set<(value: unknown) => void>();
  let removed = 0;
  const observer = new ConnectivityObserver(
    { getSnapshot: async () => initial },
    {
      addListener(_name, listener) {
        listeners.add(listener);
        return {
          remove() {
            removed++;
            listeners.delete(listener);
          },
        };
      },
    },
  );
  return {
    observer,
    emit(sequence: number) {
      for (const listener of [...listeners]) listener({ ...initial, sequence });
    },
    released() {
      check(removed, 1);
      check(listeners.size, 0);
      return { removed, listeners: listeners.size };
    },
  };
}
export async function runScenarios() {
  const fifo = adapter();
  const first: number[] = [],
    second: number[] = [];
  fifo.observer.subscribe((value) => {
    if (value.kind === "state") {
      first.push(value.state.sequence);
      if (value.state.sequence === 0) fifo.emit(1);
    }
  });
  fifo.observer.subscribe((value) => {
    if (value.kind === "state") second.push(value.state.sequence);
  });
  await fifo.observer.start();
  check(first, [0, 1]);
  check(second, [0, 1]);
  fifo.observer.dispose();
  const fifoResult = { pass: true, first, second, ...fifo.released() };

  const dispose = adapter();
  const disposing: Observation[] = [],
    terminal: Observation[] = [];
  dispose.observer.subscribe((value) => {
    disposing.push(value);
    if (value.kind === "state") {
      dispose.emit(1);
      dispose.observer.dispose();
    }
  });
  dispose.observer.subscribe((value) => terminal.push(value));
  let rejected = false;
  try {
    await dispose.observer.start();
  } catch (error) {
    rejected = String(error).includes("disposed");
  }
  check(rejected, true);
  dispose.observer.dispose();
  dispose.emit(2);
  check(disposing.length, 2);
  check(disposing[0]?.kind, "state");
  check(disposing[1], { kind: "closed", reason: "disposed" });
  check(terminal, [{ kind: "closed", reason: "disposed" }]);
  const disposeResult = {
    pass: true,
    first: disposing.map((v) => v.kind),
    second: terminal.map((v) => v.kind),
    reason: "disposed",
    rejected,
    ...dispose.released(),
  };

  const cancel = adapter();
  const cancelled: Observation[] = [],
    surviving: number[] = [];
  let unsubscribe = () => {};
  cancel.observer.subscribe((value) => {
    if (value.kind === "state" && value.state.sequence === 0) {
      cancel.emit(1);
      unsubscribe();
    }
  });
  unsubscribe = cancel.observer.subscribe((value) => cancelled.push(value));
  cancel.observer.subscribe((value) => {
    if (value.kind === "state") surviving.push(value.state.sequence);
  });
  await cancel.observer.start();
  cancel.emit(2);
  check(cancelled, []);
  check(surviving, [0, 1, 2]);
  cancel.observer.dispose();
  cancel.observer.dispose();
  check(cancelled, []);
  return {
    fifo: fifoResult,
    dispose: disposeResult,
    unsubscribe: {
      pass: true,
      cancelled: cancelled.length,
      surviving,
      ...cancel.released(),
    },
  };
}
