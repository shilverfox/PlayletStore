export {
  ALL_GUARDED_CAPABILITIES,
  type ConsentGateOptions,
  type ConsentRecord,
  type ConsentStatus,
  type ConsentStorageAdapter,
  type GuardedCapability,
} from "./types.ts";

export {
  ConsentGate,
  ConsentRequiredError,
  InMemoryConsentStorage,
} from "./consent-gate.ts";
