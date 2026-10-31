// canonical.d.ts
/** Legacy storage wire encoding. Preserve byte semantics; not a JCS encoder. */
export declare function canonicalJson(value: unknown): string;

// index.d.ts
export type Scope = {
    appId: string;
    environment: "development" | "staging" | "production";
    accountId: string;
    moduleId: string;
};
export interface NativeStorageBinding {
    acquireModuleLock(name: string, timeoutMs: number): Promise<string>;
    releaseModuleLock(token: string): Promise<void>;
    readText(path: string): Promise<string | null>;
    writeTextAtomic(path: string, text: string): Promise<void>;
    listChildren(path: string): Promise<{
        name: string;
        isDirectory: boolean;
    }[]>;
}
export type Json = null | boolean | number | string | Json[] | {
    [key: string]: Json;
};
export type Schema<T extends Record<string, Json>> = {
    dataClassification: "non-sensitive";
    version: number;
    validate: (data: unknown) => T;
    migrations?: Record<number, (previous: Record<string, Json>) => Record<string, Json>>;
};
export type AccountCleanupReceipt = Readonly<{
    transactionId: string;
    oldEpoch: string;
    nextEpoch: string;
    status: "pending" | "completed";
}>;
export type StorageSessionIdentity = {
    installation: string;
    environment: Scope["environment"];
    accountId: string;
    generation: number;
};
export type IdentityCleanupTarget = {
    identity: StorageSessionIdentity;
    transactionId: string;
    expectedEpoch: string;
};
export type Options<T extends Record<string, Json>> = {
    binding: NativeStorageBinding;
    scope: Scope;
    schema: Schema<T>;
    digest: (value: string) => Promise<string>;
    id: () => string;
    maxBytes?: number;
    maxEntries?: number;
    lockTimeoutMs?: number;
    restoreBackupOnOpen?: boolean;
};
export declare class StorageError extends Error {
    readonly code: string;
    constructor(code: string);
}
export declare class ScopedStorage<T extends Record<string, Json>> {
    readonly path: string;
    private options;
    private accountPath;
    private epoch;
    private disposed;
    private constructor();
    static open<T extends Record<string, Json>>(input: Options<T>): Promise<ScopedStorage<T>>;
    private check;
    private lock;
    private newEpoch;
    private accountState;
    private writeAccount;
    private accountEpoch;
    private increment;
    private record;
    private checkedRecord;
    private readEnvelope;
    private write;
    private load;
    snapshot(): Promise<{
        revision: number;
        data: T;
    }>;
    get<K extends keyof T>(key: K): Promise<T[K] | undefined>;
    compareAndSwap(revision: number, data: T): Promise<boolean>;
    set<K extends keyof T & string>(key: K, value: T[K]): Promise<void>;
    remove(key: keyof T & string): Promise<void>;
    private restoreUnlocked;
    restoreBackup(): Promise<void>;
    clearAccount(): Promise<void>;
    /** Resume the persisted transaction only; never begins a new logout transaction. */
    resumeAccountCleanup(): Promise<void>;
    /** Recovery after process restart, before normal open is permitted. */
    static resumeAccountCleanup<T extends Record<string, Json>>(options: Options<T>): Promise<void>;
    private static cleanupHelper;
    private identity;
    /** Explicit pre-publication registration; never call to repair a missing cold target. */
    prepareSessionIdentity(identity: StorageSessionIdentity): Promise<IdentityCleanupTarget>;
    static lookupSessionIdentity<T extends Record<string, Json>>(options: Options<T>, identity: StorageSessionIdentity): Promise<IdentityCleanupTarget>;
    /** Capture BEFORE starting the native session transition; persist this target with its cleanup ticket. */
    accountCleanupTarget(): Promise<Readonly<{
        expectedEpoch: string;
        scope: Scope;
    }>>;
    /** Atomically records ticket+fixed old epoch with pendingCleanup in the SAME account ledger. */
    static clearAccountTransaction<T extends Record<string, Json>>(options: Options<T>, input: {
        transactionId: string;
        expectedEpoch: string;
    }): Promise<AccountCleanupReceipt>;
    private cleanupUnlocked;
    dispose(): void;
}

// v3.d.ts
import type { Json, Schema } from "./index.js";
export type { Json, Schema } from "./index.js";
export type StorageIdentityV3 = Readonly<{
    installation: string;
    appId: string;
    environment: "development" | "staging" | "production";
    accountId: string | null;
    generation: number;
}>;
export type StorageFenceV3 = Readonly<{
    installation: string;
    bootId: string;
    realmId: string;
    environment: StorageIdentityV3["environment"];
    generation: number;
    revision: number;
}>;
/** Structural public wire type; this package does not depend on NativeSession. */
export type StorageCurrentV3 = Readonly<{
    protocolVersion: 3;
    identity: StorageIdentityV3;
    fence: StorageFenceV3;
}>;
export type StorageLeaseV3 = Readonly<{
    leaseId: string;
    identity: StorageIdentityV3;
    moduleId: string;
    accountEpoch: string;
}>;
export type StorageOperationV3 = StorageCurrentV3 & Readonly<{
    leaseId: string;
}>;
export type StorageOpenReplyV3 = StorageCurrentV3 & StorageLeaseV3 & Readonly<{
    status: "opened";
    coverageId: string;
    headRevision: number;
}>;
export type StorageReadReplyV3 = StorageOperationV3 & Readonly<{
    status: "read";
    revision: number;
    data: string | null;
}>;
export type StorageWriteRequestV3 = StorageOperationV3 & Readonly<{
    operationId: string;
    expectedRevision: number;
    data: string;
}>;
export type StorageWriteReplyV3 = StorageOperationV3 & Readonly<{
    operationId: string;
    status: "committed";
    revision: number;
}>;
export type StorageWriteQueryV3 = StorageOperationV3 & Readonly<{
    operationId: string;
}>;
export type StorageWriteInspectionV3 = StorageWriteQueryV3 & (Readonly<{
    status: "committed";
    revision: number;
}> | Readonly<{
    status: "unknown";
    revision: null;
}>);
/** Exactly the native transaction APIs. No generic path, file or flock adapter. */
export interface NativeStorageBindingV3 {
    openStorageLeaseV3(input: StorageCurrentV3 & Readonly<{
        moduleId: string;
    }>): Promise<StorageOpenReplyV3>;
    readStorageV3(input: StorageOperationV3): Promise<StorageReadReplyV3>;
    writeStorageAtomicV3(input: StorageWriteRequestV3): Promise<StorageWriteReplyV3>;
    inspectStorageWriteV3(input: StorageWriteQueryV3): Promise<StorageWriteInspectionV3>;
}
export type StorageWriteScopeV3 = Readonly<{
    identity: StorageIdentityV3;
    moduleId: string;
    accountEpoch: string;
}>;
export type StorageWriteDiagnosticV3 = Readonly<{
    scope: StorageWriteScopeV3;
    operationId: string;
    expectedRevision: number;
    purpose: "write" | "migration" | "restore-backup";
    status: "in-flight" | "unknown" | "inspection-unavailable" | "invalid-reply";
}>;
export declare class StorageV3Error extends Error {
    readonly code: string;
    readonly pendingWrite: StorageWriteDiagnosticV3 | null;
    constructor(code: string, pendingWrite?: StorageWriteDiagnosticV3 | null);
}
export type StorageSnapshotV3<T> = Readonly<{
    revision: number;
    data: T;
}>;
export type StorageReconciledSnapshotV3<T> = Readonly<{
    revision: number;
}> & (Readonly<{
    schemaStatus: "current";
    schemaVersion: number;
    data: T;
}> | Readonly<{
    schemaStatus: "migration-required" | "newer-schema";
    schemaVersion: number;
    data: Record<string, Json>;
}> | Readonly<{
    schemaStatus: "corrupt";
    schemaVersion: null;
    data: null;
}>);
export type StorageReconciliationV3<T> = Readonly<{
    status: "current" | "committed" | "unknown" | "accepted-current";
    operationId: string | null;
    /** Native inspection only. Accepting current never manufactures a commit. */
    writeOutcome: "committed" | "unknown" | null;
    committedRevision: number | null;
    snapshot: StorageReconciledSnapshotV3<T>;
    matchesAttemptedData: boolean | null;
    blocked: boolean;
}>;
export type StorageV3Options<T extends Record<string, Json>> = Readonly<{
    binding: NativeStorageBindingV3;
    current: () => StorageCurrentV3;
    moduleId: string;
    schema: Schema<T>;
    digest: (canonical: string) => Promise<string>;
    /** Must generate fresh globally unique IDs. The local duplicate window is bounded. */
    operationId: () => string;
    maxBytes?: number;
    maxEntries?: number;
}>;
/** A per-identity schema adapter. Native owns transaction locking and durability. */
export declare class ScopedStorageV3<T extends Record<string, Json>> {
    readonly lease: StorageLeaseV3;
    private readonly options;
    private readonly initial;
    private readonly maxBytes;
    private readonly maxEntries;
    private pending;
    private readonly recentIds;
    private tail;
    private queued;
    private disposed;
    private constructor();
    /** Acquires a native lease only. Default values remain virtual until a write. */
    static open<T extends Record<string, Json>>(options: StorageV3Options<T>): Promise<ScopedStorageV3<T>>;
    get pendingWrite(): StorageWriteDiagnosticV3 | null;
    dispose(): void;
    private capture;
    private request;
    private serial;
    private ready;
    private record;
    private checkedRecord;
    private readRaw;
    private decodeEnvelope;
    private read;
    private reconciledSnapshot;
    private load;
    private encode;
    private nextId;
    private inspect;
    private commit;
    snapshot(): Promise<StorageSnapshotV3<T>>;
    get<K extends keyof T>(key: K): Promise<T[K] | undefined>;
    compareAndSwap(revision: number, data: T): Promise<boolean>;
    set<K extends keyof T & string>(key: K, value: T[K]): Promise<void>;
    remove(key: keyof T & string): Promise<void>;
    restoreBackup(): Promise<void>;
    /** Query the original UUID, then read native current state without migration.
     * Unknown stays blocked unless the caller explicitly accepts a re-read revision.
     * Acceptance abandons outcome inference; it never retries the old business write.
     */
    /** Import a saved scope-bound diagnostic for query only, never for replay. */
    resumeWrite(diagnostic: StorageWriteDiagnosticV3): Promise<StorageReconciliationV3<T>>;
    reconcileCurrent(options?: Readonly<{
        acceptCurrent: Readonly<{
            operationId: string;
            revision: number;
        }>;
    }>): Promise<StorageReconciliationV3<T>>;
    private reconcile;
}
export declare function createScopedStorageV3<T extends Record<string, Json>>(options: StorageV3Options<T>): Promise<ScopedStorageV3<T>>;
