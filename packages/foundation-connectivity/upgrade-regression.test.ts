import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ConnectivityObserver, type Observation } from './src/index.ts';

// The public adapter contract permits an ordinary synchronous event source,
// including use outside RN. A consumer callback may synchronously cause another
// state event; every subscriber must still observe the increasing sequence.
test('reentrant adapter events cannot deliver an older state after a newer one', async () => {
  const initial = {
    schemaVersion: 1,
    realmId: 'adapter-realm',
    sequence: 0,
    connection: 'unknown',
    type: 'unknown',
    validated: 'unknown',
    expensive: null,
    constrained: null,
  };
  const emitter = new EventEmitter();
  const observer = new ConnectivityObserver(
    { getSnapshot: async () => initial },
    {
      addListener(name, listener) {
        emitter.on(name, listener);
        return { remove: () => { emitter.off(name, listener); } };
      },
    },
  );
  const first: number[] = [];
  const second: number[] = [];
  const record = (target: number[], observation: Observation) => {
    if (observation.kind === 'state') target.push(observation.state.sequence);
  };
  observer.subscribe(observation => {
    record(first, observation);
    if (observation.kind === 'state' && observation.state.sequence === 0) {
      emitter.emit('FoundationConnectivity', {
        ...initial,
        sequence: 1,
        connection: 'connected',
        type: 'wifi',
        validated: 'yes',
        expensive: false,
        constrained: false,
      });
    }
  });
  observer.subscribe(observation => record(second, observation));
  try {
    await observer.start();
    assert.deepEqual(first, [0, 1]);
    assert.deepEqual(second, [0, 1]);
  } finally {
    observer.dispose();
    assert.equal(emitter.listenerCount('FoundationConnectivity'), 0);
  }
});

function synchronousAdapter() {
  const initial = {
    schemaVersion: 1, realmId: 'lifecycle-realm', sequence: 0,
    connection: 'unknown', type: 'unknown', validated: 'unknown',
    expensive: null, constrained: null,
  };
  const emitter = new EventEmitter();
  let removed = 0;
  const observer = new ConnectivityObserver(
    { getSnapshot: async () => initial },
    { addListener(name, fn) {
      emitter.on(name, fn);
      return { remove() { removed++; emitter.off(name, fn); } };
    } },
  );
  return {
    observer,
    emit(sequence: number) { emitter.emit('FoundationConnectivity', { ...initial, sequence }); },
    assertReleased() {
      assert.equal(removed, 1);
      assert.equal(emitter.listenerCount('FoundationConnectivity'), 0);
    },
  };
}

test('reentrant dispose drops queued states but delivers the terminal to every active subscriber once', async () => {
  const adapter = synchronousAdapter();
  const first: Observation[] = [], second: Observation[] = [];
  adapter.observer.subscribe(value => {
    first.push(value);
    if (value.kind === 'state') {
      adapter.emit(1);
      adapter.observer.dispose();
    }
  });
  adapter.observer.subscribe(value => second.push(value));
  await assert.rejects(adapter.observer.start(), /disposed/);
  adapter.observer.dispose();
  adapter.emit(2);
  assert.equal(first.length, 2);
  assert.equal(first[0]?.kind, 'state');
  assert.deepEqual(first[1], { kind: 'closed', reason: 'disposed' });
  assert.deepEqual(second, [{ kind: 'closed', reason: 'disposed' }]);
  adapter.assertReleased();
});

test('unsubscribe fences notifications already queued before cancellation', async () => {
  const adapter = synchronousAdapter();
  const cancelled: Observation[] = [], surviving: number[] = [];
  let unsubscribe = () => {};
  adapter.observer.subscribe(value => {
    if (value.kind === 'state' && value.state.sequence === 0) {
      adapter.emit(1); // Captures the soon-to-be-cancelled listener in its batch.
      unsubscribe();
    }
  });
  unsubscribe = adapter.observer.subscribe(value => cancelled.push(value));
  adapter.observer.subscribe(value => {
    if (value.kind === 'state') surviving.push(value.state.sequence);
  });
  try {
    await adapter.observer.start();
    adapter.emit(2);
    assert.deepEqual(cancelled, []);
    assert.deepEqual(surviving, [0, 1, 2]);
  } finally {
    adapter.observer.dispose();
    adapter.observer.dispose();
  }
  assert.deepEqual(cancelled, []);
  adapter.assertReleased();
});
