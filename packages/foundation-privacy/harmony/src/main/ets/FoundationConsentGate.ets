export type ConsentStatus = 'unknown' | 'granted' | 'revoked';

export type GuardedCapability =
  | 'analytics'
  | 'push'
  | 'crash_reporting'
  | 'device_id'
  | 'network_telemetry'
  | 'advertising';

export const ALL_GUARDED_CAPABILITIES: readonly GuardedCapability[] = [
  'analytics',
  'push',
  'crash_reporting',
  'device_id',
  'network_telemetry',
  'advertising',
];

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

export class ConsentRequiredError extends Error {
  readonly code: string = 'E_CONSENT_REQUIRED';
  readonly capability: GuardedCapability;
  readonly status: ConsentStatus;
  readonly requiredPolicyVersion: string;

  constructor(
    capability: GuardedCapability,
    status: ConsentStatus,
    requiredPolicyVersion: string,
  ) {
    super(
      `Privacy consent (${requiredPolicyVersion}) is required before using capability "${capability}" (current status: ${status}).`,
    );
    this.name = 'ConsentRequiredError';
    this.capability = capability;
    this.status = status;
    this.requiredPolicyVersion = requiredPolicyVersion;
  }
}

function cloneConsentRecord(record: ConsentRecord): ConsentRecord {
  return {
    policyVersion: record.policyVersion,
    status: record.status,
    decidedAt: record.decidedAt,
    allowedCapabilities: [...record.allowedCapabilities],
  };
}

export class InMemoryConsentStorage implements ConsentStorageAdapter {
  private record: ConsentRecord | null = null;

  constructor(initialRecord?: ConsentRecord | null) {
    if (initialRecord) {
      this.record = cloneConsentRecord(initialRecord);
    }
  }

  read(): ConsentRecord | null {
    return this.record ? cloneConsentRecord(this.record) : null;
  }

  write(record: ConsentRecord): void {
    this.record = cloneConsentRecord(record);
  }

  clear(): void {
    this.record = null;
  }
}

interface DeferredEntry {
  id: number;
  capability: GuardedCapability;
  initFn: () => void;
}

interface RevokeEntry {
  id: number;
  teardownFn: () => void;
}

/**
 * HarmonyOS P0 Privacy Consent Gate.
 * Blocks guarded SDK capabilities until the required privacy policy version is granted,
 * queues deferred SDK initializers in FIFO order, invalidates old grants on policy upgrade,
 * and triggers immediate teardown hooks on revoke().
 */
export class FoundationConsentGate {
  static readonly ERROR_CONSENT_REQUIRED: string = 'E_CONSENT_REQUIRED';

  private readonly requiredPolicyVersion: string;
  private readonly storage: ConsentStorageAdapter;
  private nextEntryId: number = 1;
  private deferredEntries: DeferredEntry[] = [];
  private revokeEntries: RevokeEntry[] = [];

  constructor(
    requiredPolicyVersion: string,
    storage: ConsentStorageAdapter = new InMemoryConsentStorage(),
  ) {
    const trimmed = requiredPolicyVersion.trim();
    if (!trimmed) {
      throw new Error('FoundationConsentGate requires a non-empty requiredPolicyVersion.');
    }
    this.requiredPolicyVersion = trimmed;
    this.storage = storage;
  }

  getRequiredPolicyVersion(): string {
    return this.requiredPolicyVersion;
  }

  getStatus(): ConsentStatus {
    const record = this.storage.read();
    if (!record || record.policyVersion !== this.requiredPolicyVersion) {
      return 'unknown';
    }
    return record.status;
  }

  isGranted(capability?: GuardedCapability): boolean {
    const record = this.storage.read();
    if (!record || record.policyVersion !== this.requiredPolicyVersion || record.status !== 'granted') {
      return false;
    }
    if (capability !== undefined) {
      return record.allowedCapabilities.includes(capability);
    }
    return true;
  }

  guard<T>(capability: GuardedCapability, work: () => T): T {
    if (!this.isGranted(capability)) {
      throw new ConsentRequiredError(capability, this.getStatus(), this.requiredPolicyVersion);
    }
    return work();
  }

  grant(
    policyVersion: string,
    capabilities: readonly GuardedCapability[] = ALL_GUARDED_CAPABILITIES,
  ): ConsentRecord {
    const trimmed = policyVersion.trim();
    if (!trimmed) {
      throw new Error('grant() requires a non-empty policyVersion.');
    }
    const deduped: GuardedCapability[] = [];
    for (const cap of capabilities) {
      if (!deduped.includes(cap)) {
        deduped.push(cap);
      }
    }

    const record: ConsentRecord = {
      policyVersion: trimmed,
      status: 'granted',
      decidedAt: new Date().toISOString(),
      allowedCapabilities: deduped,
    };
    this.storage.write(record);

    if (trimmed === this.requiredPolicyVersion) {
      const toRun: DeferredEntry[] = [];
      const remaining: DeferredEntry[] = [];
      for (const entry of this.deferredEntries) {
        if (deduped.includes(entry.capability)) {
          toRun.push(entry);
        } else {
          remaining.push(entry);
        }
      }
      this.deferredEntries = remaining;
      for (const entry of toRun) {
        entry.initFn();
      }
    }

    return cloneConsentRecord(record);
  }

  revoke(): ConsentRecord {
    const record: ConsentRecord = {
      policyVersion: this.requiredPolicyVersion,
      status: 'revoked',
      decidedAt: new Date().toISOString(),
      allowedCapabilities: [],
    };
    this.storage.write(record);

    const hooks = [...this.revokeEntries];
    for (const hook of hooks) {
      hook.teardownFn();
    }
    return cloneConsentRecord(record);
  }

  deferUntilGranted(capability: GuardedCapability, initFn: () => void): () => void {
    if (this.isGranted(capability)) {
      initFn();
      return () => {};
    }
    const id = this.nextEntryId++;
    this.deferredEntries.push({ id, capability, initFn });
    return () => {
      this.deferredEntries = this.deferredEntries.filter((entry) => entry.id !== id);
    };
  }

  onRevoke(teardownFn: () => void): () => void {
    const id = this.nextEntryId++;
    this.revokeEntries.push({ id, teardownFn });
    return () => {
      this.revokeEntries = this.revokeEntries.filter((entry) => entry.id !== id);
    };
  }
}
