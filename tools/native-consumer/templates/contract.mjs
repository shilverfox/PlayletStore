import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ConnectivityObserver,
  validateConnectivity,
  permitsPrefetch,
} from "@foundation/connectivity";
// Mock bridge: package contract coverage only, never native runtime evidence.
const initial = {
  schemaVersion: 1,
  realmId: "consumer",
  sequence: 0,
  connection: "unknown",
  type: "unknown",
  validated: "unknown",
  expensive: null,
  constrained: null,
};
test("installed package observes mock snapshot, increasing events and disposal", async () => {
  let emit;
  let removed = 0;
  const observer = new ConnectivityObserver(
    {
      getSnapshot: async (request) => {
        assert.deepEqual(request, { protocolVersion: 1 });
        return initial;
      },
    },
    {
      addListener: (name, fn) => {
        assert.equal(name, "FoundationConnectivity");
        emit = fn;
        return { remove: () => removed++ };
      },
    },
  );
  const seen = [];
  observer.subscribe((value) => seen.push(value));
  await observer.start();
  assert.equal(permitsPrefetch(validateConnectivity(initial)), false);
  emit({
    ...initial,
    sequence: 1,
    connection: "connected",
    type: "wifi",
    validated: "yes",
    expensive: false,
    constrained: false,
  });
  assert.equal(permitsPrefetch(seen.at(-1).state), true);
  emit({ ...initial, sequence: 0 });
  assert.equal(seen.length, 2);
  observer.dispose();
  emit({ ...initial, sequence: 2 });
  assert.deepEqual(seen.at(-1), { kind: "closed", reason: "disposed" });
  assert.equal(seen.length, 3);
  assert.equal(removed, 1);
});
