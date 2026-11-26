import {
  ALL_GUARDED_CAPABILITIES,
  type ConsentGateOptions,
  type ConsentRecord,
  type ConsentStatus,
  type ConsentStorageAdapter,
  type GuardedCapability,
} from "./types.ts";

function cloneRecord(record: ConsentRecord): ConsentRecord {
  return {
    policyVersion: record.policyVersion,
    status: record.status,
    decidedAt: record.decidedAt,
    allowedCapabilities: [...record.allowedCapabilities],
  };
}

export class ConsentRequiredError extends Error {
  readonly code = "E_CONSENT_REQUIRED" as const;
  readonly capability: GuardedCapability;
  readonly status: ConsentStatus;
  readonly requiredPolicyVersion: string;

  constructor(
    capability: GuardedCapability,
    status: ConsentStatus,
    requiredPolicyVersion: string,
    message?: string,
  ) {
    super(
      message ??
        `Privacy consent (${requiredPolicyVersion}) is required before using capability "${capability}" (current status: ${status}).`,
    );
    this.name = "ConsentRequiredError";
    this.capability = capability;
    this.status = status;
    this.requiredPolicyVersion = requiredPolicyVersion;
  }
}

export class InMemoryConsentStorage implements ConsentStorageAdapter {
  private record: ConsentRecord | null = null;

  constructor(initialRecord?: ConsentRecord | null) {
    if (initialRecord) {
      this.record = cloneRecord(initialRecord);
    }
  }

  read(): ConsentRecord | null {
    return this.record ? cloneRecord(this.record) : null;
  }

  write(record: ConsentRecord): void {
    this.record = cloneRecord(record);
  }

  clear(): void {
    this.record = null;
  }
}

interface DeferredInitializerEntry {
  readonly id: number;
  readonly capability: GuardedCapability;
  readonly initFn: () => void;
}

interface RevokeHookEntry {
  readonly id: number;
  readonly teardownFn: () => void;
}

export class ConsentGate {
  private readonly requiredPolicyVersion: string;
  private readonly storage: ConsentStorageAdapter;
  private readonly now: () => string;
  private nextEntryId = 1;
  private deferredInitializers: DeferredInitializerEntry[] = [];
  private revokeHooks: RevokeHookEntry[] = [];

  constructor(options: ConsentGateOptions) {
    const trimmedPolicy = options.requiredPolicyVersion.trim();
    if (!trimmedPolicy) {
      throw new Error("ConsentGate requires a non-empty requiredPolicyVersion.");
    }
    this.requiredPolicyVersion = trimmedPolicy;
    this.storage = options.storage ?? new InMemoryConsentStorage();
    this.now = options.now ?? (() => new Date().toISOString());
  }

  getRequiredPolicyVersion(): string {
    return this.requiredPolicyVersion;
  }

  getRecord(): ConsentRecord | null {
    const record = this.storage.read();
    return record ? cloneRecord(record) : null;
  }

  getStatus(): ConsentStatus {
    const record = this.storage.read();
    if (!record) {
      return "unknown";
    }
    if (record.policyVersion !== this.requiredPolicyVersion) {
      return "unknown";
    }
    return record.status;
  }

  isGranted(capability?: GuardedCapability): boolean {
    const record = this.storage.read();
    if (!record) {
      return false;
    }
    if (record.policyVersion !== this.requiredPolicyVersion) {
      return false;
    }
    if (record.status !== "granted") {
      return false;
    }
    if (capability !== undefined) {
      return record.allowedCapabilities.includes(capability);
    }
    return true;
  }

  guard<T>(capability: GuardedCapability, work: () => T): T {
    if (!this.isGranted(capability)) {
      throw new ConsentRequiredError(
        capability,
        this.getStatus(),
        this.requiredPolicyVersion,
      );
    }
    return work();
  }

  grant(
    policyVersion: string,
    capabilities?: readonly GuardedCapability[],
  ): ConsentRecord {
    const trimmedVersion = policyVersion.trim();
    if (!trimmedVersion) {
      throw new Error("grant() requires a non-empty policyVersion.");
    }

    const sourceCaps =
      capabilities !== undefined ? capabilities : ALL_GUARDED_CAPABILITIES;
    const dedupedCapabilities: GuardedCapability[] = [];
    for (const cap of sourceCaps) {
      if (!dedupedCapabilities.includes(cap)) {
        dedupedCapabilities.push(cap);
      }
    }

    const record: ConsentRecord = {
      policyVersion: trimmedVersion,
      status: "granted",
      decidedAt: this.now(),
      allowedCapabilities: dedupedCapabilities,
    };
    this.storage.write(record);

    if (trimmedVersion === this.requiredPolicyVersion) {
      const toRun: DeferredInitializerEntry[] = [];
      const remaining: DeferredInitializerEntry[] = [];
      for (const entry of this.deferredInitializers) {
        if (dedupedCapabilities.includes(entry.capability)) {
          toRun.push(entry);
        } else {
          remaining.push(entry);
        }
      }
      this.deferredInitializers = remaining;

      for (const entry of toRun) {
        entry.initFn();
      }
    }

    return cloneRecord(record);
  }

  revoke(): ConsentRecord {
    const record: ConsentRecord = {
      policyVersion: this.requiredPolicyVersion,
      status: "revoked",
      decidedAt: this.now(),
      allowedCapabilities: [],
    };
    this.storage.write(record);

    const hooksSnapshot = [...this.revokeHooks];
    for (const hook of hooksSnapshot) {
      hook.teardownFn();
    }

    return cloneRecord(record);
  }

  reset(): void {
    this.storage.clear();
  }

  deferUntilGranted(
    capability: GuardedCapability,
    initFn: () => void,
  ): () => void {
    if (this.isGranted(capability)) {
      initFn();
      return () => {};
    }

    const entryId = this.nextEntryId++;
    this.deferredInitializers.push({
      id: entryId,
      capability,
      initFn,
    });

    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.deferredInitializers = this.deferredInitializers.filter(
        (entry) => entry.id !== entryId,
      );
    };
  }

  onRevoke(teardownFn: () => void): () => void {
    const entryId = this.nextEntryId++;
    this.revokeHooks.push({
      id: entryId,
      teardownFn,
    });

    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.revokeHooks = this.revokeHooks.filter(
        (entry) => entry.id !== entryId,
      );
    };
  }
}
