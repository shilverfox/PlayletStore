import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { observeBinding, facadeValues } = createRequire(import.meta.url)(
  "./debug-flow-observer.cjs",
);
test("private observer preserves frozen native receiver, exact promise/rejection and excludes arguments/results", async () => {
  const rows = [],
    calls = [];
  const secret = "foundation-debug://session?url=private-capability";
  const error = Object.assign(new Error("private-message"), {
    code: "E_CANCELLED",
  });
  const success = Promise.resolve(secret),
    rejection = Promise.reject(error);
  const binding = Object.freeze({
    scan(arg) {
      assert.equal(this, binding);
      calls.push(arg);
      return success;
    },
    consumeIdentityHandoff(arg) {
      assert.equal(this, binding);
      calls.push(arg);
      return rejection;
    },
    prepareIdentity() {
      assert.equal(this, binding);
      throw error;
    },
    untouched() {
      assert.equal(this, binding);
      return 7;
    },
  });
  let now = 0;
  const facade = observeBinding(
    binding,
    (x) => rows.push(x),
    () => ++now,
  );
  assert.equal(facade.scan({ secret }), success);
  assert.equal(facade.consumeIdentityHandoff({ secret }), rejection);
  assert.throws(
    () => facade.prepareIdentity(),
    (x) => x === error,
  );
  assert.equal(facade.untouched(), 7);
  assert.equal(await success, secret);
  await assert.rejects(rejection, (x) => x === error);
  assert.equal(calls.length, 2);
  assert.equal(binding.scan === facade.scan, false);
  assert.equal(JSON.stringify(rows).includes(secret), false);
  assert.equal(JSON.stringify(rows).includes("private-message"), false);
  assert.equal(
    rows.find((x) => x.method === "scan" && x.phase === "end").debugPrefix,
    true,
  );
  assert.equal(rows.find((x) => x.outcome === "rejected").code, "E_CANCELLED");
  const hostile = observeBinding(
    binding,
    () => {
      throw Error("observer");
    },
    () => 1,
  );
  assert.equal(hostile.scan(), success);
  const networkRows = [];
  const response = Promise.resolve({
    status: 401,
    headers: { authorization: secret },
    bodyText: secret,
  });
  const network = Object.freeze({
    requestV3(input) {
      assert.equal(this, network);
      assert.equal(input.headers.authorization, secret);
      return response;
    },
  });
  const observedNetwork = observeBinding(
    network,
    (x) => networkRows.push(x),
    () => ++now,
    "network",
  );
  assert.equal(
    observedNetwork.requestV3({
      url: "http://127.0.0.1:9300/sessions/private?token=" + secret,
      headers: { authorization: secret },
    }),
    response,
  );
  await response;
  const nativeModules = Object.freeze({
    FoundationDebug: binding,
    FoundationNetwork: network,
    constant: 3,
  });
  const nativeFacade = facadeValues(nativeModules, (key) => nativeModules[key]);
  assert.deepEqual(Object.keys(nativeFacade), Object.keys(nativeModules));
  assert.deepEqual(
    Reflect.ownKeys(nativeFacade),
    Reflect.ownKeys(nativeModules),
  );
  assert.equal(nativeFacade.FoundationDebug, binding);
  assert.equal(nativeFacade.constant, 3);
  assert.equal("FoundationNetwork" in nativeFacade, true);
  assert.equal(
    Object.getOwnPropertyDescriptor(nativeFacade, "constant").get(),
    3,
  );
  assert.equal(networkRows[0].category, "debug-session");
  assert.equal(networkRows[1].httpStatus, 401);
  assert.equal(JSON.stringify(networkRows).includes(secret), false);
  assert.equal(
    JSON.stringify(networkRows).includes("/sessions/private"),
    false,
  );
});
