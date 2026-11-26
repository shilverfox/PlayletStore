export type ConsentStatus = "unknown" | "granted" | "revoked";

export type GuardedCapability =
  | "analytics"
  | "push"
  | "crash_reporting"
  | "device_id"
  | "network_telemetry"
  | "advertising";

export const ALL_GUARDED_CAPABILITIES: readonly GuardedCapability[] = Object.freeze([
  "analytics",
  "push",
  "crash_reporting",
  "device_id",
  "network_telemetry",
  "advertising",
]);

export interface ConsentRecord {
  policyVersion: string;
  status: ConsentStatus;
  decidedAt: string | null;
  allowedCapabilities: GuardedCapability[];
}

export interface ConsentStorageAdapter {
  read(): ConsentRecord | null;
  write(record: ConsentRecord): void;
  clear(): void;
}

export interface ConsentGateOptions {
  requiredPolicyVersion: string;
  storage?: ConsentStorageAdapter;
  now?: () => string;
}
