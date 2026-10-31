"use strict";

const methods = new Set([
  "consumeIdentityHandoff",
  "prepareIdentity",
  "scan",
  "registerIdentitySession",
  "registerIdentityStage",
  "registerIdentityRepair",
  "markIdentityExecuting",
]);
const networkMethods = new Set(["requestV3", "request"]);
const replyKeys = new Set([
  "protocolVersion",
  "identity",
  "status",
  "handoff",
  "debugSessionId",
  "namespace",
  "stage",
  "journal",
  "target",
  "quarantine",
]);
const statuses = new Set([
  "ready",
  "empty",
  "consumed",
  "prepared",
  "registered",
  "executing",
  "completed",
  "pending",
  "restart-required",
]);
const codes = new Set([
  "E_SCAN",
  "E_CANCELLED",
  "E_INVALID_REQUEST",
  "E_STALE_FENCE",
  "E_UNAVAILABLE",
  "E_BACKGROUND",
  "E_NO_CAMERA",
  "E_PERMISSION_DENIED",
  "E_NOT_INTERNAL",
  "E_BUSY",
  "E_OWNER",
  "E_DEBUG_OWNER",
  "E_DEBUG_TASK_RETIRED",
  "E_DEBUG_TASK_CONSUMED",
  "E_DEBUG_DRAIN_PENDING",
  "E_RESOURCE_RETIRED",
  "E_LIFECYCLE_NOT_READY",
  "E_DEBUG_IDENTITY_UNAVAILABLE",
  "E_SESSION",
  "E_SESSION_UNAVAILABLE",
  "timeout",
  "outcome-unknown",
  "cancelled",
  "disposed",
]);
function own(value, key) {
  if (!value || typeof value !== "object") return undefined;
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}
function networkCategory(input) {
  try {
    const url = new URL(own(input, "url"));
    if (
      url.protocol !== "http:" ||
      !["127.0.0.1", "localhost"].includes(url.hostname)
    )
      return "other";
    if (url.pathname === "/provision") return "provision";
    return (
      {
        9300: "debug-session",
        9800: "configuration",
        9801: "upgrade",
        9200: "artifact",
        9100: "module",
      }[url.port] ?? "other"
    );
  } catch {
    return "other";
  }
}
function observeBinding(
  binding,
  emit,
  clock = () => performance.now(),
  domain = "debug",
) {
  const wrappers = new Map();
  let sequence = 0;
  function event(value) {
    try {
      emit(value);
    } catch {}
  }
  const read = (key) => {
    const value = Reflect.get(binding, key, binding);
    if (typeof value !== "function") return value;
    if (wrappers.get(key)?.original === value) return wrappers.get(key).wrapped;
    const wrapped = (...args) => {
      if (!(domain === "network" ? networkMethods : methods).has(key))
        return Reflect.apply(value, binding, args);
      let start;
      try {
        start = clock();
      } catch {
        return Reflect.apply(value, binding, args);
      }
      const id = ++sequence;
      const category =
        domain === "network" ? networkCategory(args[0]) : undefined;
      event({
        sequence: id,
        domain,
        method: key,
        phase: "start",
        atMs: start,
        ...(category ? { category } : {}),
      });
      function end(outcome, result, error) {
        try {
          const atMs = clock();
          const status = own(result, "status"),
            protocol = own(result, "protocolVersion");
          const code = own(error, "code");
          event({
            sequence: id,
            domain,
            method: key,
            phase: "end",
            atMs,
            durationMs: atMs - start,
            outcome,
            ...(statuses.has(status) ? { status } : {}),
            ...(category ? { category } : {}),
            ...(domain === "network" &&
            Number.isInteger(status) &&
            status >= 100 &&
            status <= 599
              ? { httpStatus: status }
              : {}),
            ...(domain === "debug" && result && typeof result === "object"
              ? {
                  replyKeys: Object.keys(result)
                    .filter((x) => replyKeys.has(x))
                    .sort(),
                  unexpectedKeyCount: Object.keys(result).filter(
                    (x) => !replyKeys.has(x),
                  ).length,
                }
              : {}),
            ...(protocol === 2 || protocol === 3
              ? { protocolVersion: protocol }
              : {}),
            ...(error ? { code: codes.has(code) ? code : "other" } : {}),
            ...(key === "scan" && typeof result === "string"
              ? {
                  debugPrefix: result.startsWith("foundation-debug://"),
                  stringLength: result.length,
                }
              : {}),
          });
        } catch {}
      }
      let result;
      try {
        result = Reflect.apply(value, binding, args);
      } catch (error) {
        end("threw", undefined, error);
        throw error;
      }
      try {
        if (result && typeof result.then === "function")
          result.then(
            (v) => end("resolved", v),
            (e) => end("rejected", undefined, e),
          );
        else end("returned", result);
      } catch {}
      return result;
    };
    wrappers.set(key, { original: value, wrapped });
    return wrapped;
  };
  const facade = Object.create(Object.getPrototypeOf(binding));
  for (const key of Reflect.ownKeys(binding))
    Object.defineProperty(facade, key, {
      configurable: true,
      enumerable:
        Object.getOwnPropertyDescriptor(binding, key)?.enumerable ?? true,
      get: () => read(key),
    });
  return new Proxy(facade, {
    get: (_target, key) => read(key),
    has: (_target, key) => Reflect.has(binding, key),
  });
}
function facadeValues(source, read) {
  return new Proxy(Object.create(Object.getPrototypeOf(source)), {
    get: (_target, key) => read(key),
    has: (_target, key) => Reflect.has(source, key),
    ownKeys: () => Reflect.ownKeys(source),
    getOwnPropertyDescriptor: (_target, key) => {
      const descriptor = Reflect.getOwnPropertyDescriptor(source, key);
      return descriptor
        ? {
            configurable: true,
            enumerable: descriptor.enumerable,
            get: () => read(key),
          }
        : undefined;
    },
  });
}
module.exports = { observeBinding, facadeValues };
