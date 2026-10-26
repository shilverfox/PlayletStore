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
