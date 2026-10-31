"use strict";
// Private qualification-only import shim; the real JSI NativeModules is never changed.
const original = require("../../../apps/mobile/node_modules/react-native/index.js");
const { observeBinding, facadeValues } = require("./debug-flow-observer.cjs");
const cache = new WeakMap();
const native = facadeValues(original.NativeModules, (key) => {
  const value = original.NativeModules[key];
  if (
    !["FoundationDebug", "FoundationNetwork"].includes(key) ||
    !value ||
    typeof value !== "object"
  )
    return value;
  if (!cache.has(value))
    cache.set(
      value,
      observeBinding(
        value,
        (event) =>
          console.log("qualification-debug-flow", JSON.stringify(event)),
        undefined,
        key === "FoundationNetwork" ? "network" : "debug",
      ),
    );
  return cache.get(value);
});
const facade = Object.create(Object.getPrototypeOf(original));
for (const key of Reflect.ownKeys(original))
  Object.defineProperty(facade, key, {
    enumerable:
      Object.getOwnPropertyDescriptor(original, key)?.enumerable ?? true,
    get: () => (key === "NativeModules" ? native : original[key]),
  });
module.exports = facade;
