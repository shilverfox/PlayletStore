// fenced-v2.d.ts
import { ModuleScope } from "@foundation/core";
import { type Options as ScopedStorageOptions, type Json } from "@foundation/scoped-storage";
import type { SessionSecrets, SessionAuthProvider } from "./restoration.js";
export declare const SESSION_V2_ERRORS: readonly ["unsupported", "invalid-protocol", "native-rejected", "outcome-unknown", "timeout", "cancelled", "stale-session", "cleanup-failed", "restart-required", "authentication-failed", "restore-required", "disposed", "busy"];
export type SessionV2Code = (typeof SESSION_V2_ERRORS)[number];
export declare class SessionV2Error extends Error {
    readonly code: SessionV2Code;
    constructor(code: SessionV2Code);
}
export type SessionFence = Readonly<{
    installation: string;
    bootId: string;
    realmId: string;
    environment: string;
    generation: number;
    revision: number;
}>;
export type PublicSessionV2 = Readonly<{
    fence: SessionFence;
    accountId: string | null;
    phase: "anonymous" | "authenticated" | "transitioning" | "blocked";
    cleanupPending: boolean;
    expiresAt: number | null;
}>;
export type CleanupDomain = "network" | "query" | "images" | "debug" | "storage";
export declare const CLEANUP_DOMAINS: readonly CleanupDomain[];
export type SessionReceipt = Readonly<{
    operationId: string;
    status: "pending" | "committed" | "rejected";
    code: "OK" | "STALE_FENCE" | "STORAGE_UNAVAILABLE" | "CLEANUP_REQUIRED" | "EXPIRED" | "CANCELLED";
    state: PublicSessionV2;
    ticket: string | null;
}>;
export type SecretCandidate = Readonly<{
    accountId: string;
    credentials: SessionSecrets;
}>;
export type SessionV2Reply = Readonly<{
    receipt: SessionReceipt;
    restoreCandidate?: SecretCandidate | null;
    cleanupPrevious?: PublicSessionV2;
}>;
export type SessionV2Request = {
    protocolVersion: 2;
    kind: "begin";
    operationId: string;
    fence: SessionFence;
    intent: "restore" | "switch" | "logout" | "expire" | "revoke";
    nextEnvironment: string;
} | {
    protocolVersion: 2;
    kind: "acknowledgeCleanup";
    operationId: string;
    fence: SessionFence;
    ticket: string;
    completed: readonly CleanupDomain[];
} | {
    protocolVersion: 2;
    kind: "commit";
    operationId: string;
    fence: SessionFence;
    ticket: string;
    accountId: string | null;
    credentials: SessionSecrets | null;
} | {
    protocolVersion: 2;
    kind: "beginRefresh";
    operationId: string;
    fence: SessionFence;
} | {
    protocolVersion: 2;
    kind: "commitRefresh";
    operationId: string;
    fence: SessionFence;
    ticket: string;
    credentials: SessionSecrets;
} | {
    protocolVersion: 2;
    kind: "fail";
    operationId: string;
    fence: SessionFence;
    ticket: string;
    reason: "authentication" | "cleanup" | "cancelled" | "expired";
};
/** Proposed native contract; no implementation is implied by this binding. Receipts NEVER persist candidate/token. */
export type NativeSessionV2 = {
    getCapabilities(input: {
        protocolVersion: 2;
    }): Promise<unknown>;
    attach(input: {
        protocolVersion: 2;
        bootId: string;
        environment: string;
    }): Promise<unknown>;
    execute(input: SessionV2Request): Promise<unknown>;
    inspect(input: {
        protocolVersion: 2;
        bootId: string;
        environment: string;
        operationId: string;
    }): Promise<unknown>;
};
export declare function validatePublicSessionV2(raw: unknown): PublicSessionV2;
export type FencedCleanupContext = Readonly<{
    previous: PublicSessionV2;
    next: PublicSessionV2;
    ticket: string;
    accountGeneration: number;
    signal: AbortSignal;
}>;
export type FencedSessionOptions = {
    native: NativeSessionV2;
    bootId: string;
    environment: string;
    operationId: () => string;
    authProvider: SessionAuthProvider;
    cleanup: Record<CleanupDomain, (context: FencedCleanupContext) => Promise<void>>;
    /** Production must opt into durable targets; legacy callers retain historical limitations. */
    requireDurableIdentity?: boolean;
    /** Production host may require retirement in declared CLEANUP_DOMAINS order.
     * Historical callers retain parallel cleanup semantics. */
    cleanupMode?: "parallel" | "sequential";
    preCommitIdentity?: (input: {
        accountId: string;
        fence: SessionFence;
        signal: AbortSignal;
    }) => Promise<void>;
    /** A durable debug/network owner also exists for anonymous generations. */
    preCommitAnonymousIdentity?: (input: {
        fence: SessionFence;
        signal: AbortSignal;
    }) => Promise<void>;
    timeoutMs?: number;
    now?: () => number;
};
/** Host-only coordinator. Native capabilities MUST already supply cross-process CAS and durable tombstones. */
export declare class FencedSessionCoordinator {
    private state;
    private credentials;
    private scopeValue;
    private closed;
    private blocked;
    private ready;
    private busy;
    private serial;
    private refreshFlight;
    private listeners;
    private timer;
    private ids;
    private constructor();
    private readonly options;
    static create(options: FencedSessionOptions): Promise<FencedSessionCoordinator>;
    private newScope;
    snapshot(): Readonly<{
        fence: SessionFence;
        accountId: string | null;
        phase: "anonymous" | "authenticated" | "transitioning" | "blocked";
        cleanupPending: boolean;
        expiresAt: number | null;
    }>;
    get scope(): ModuleScope;
    subscribe(listener: (state: PublicSessionV2) => void): () => void;
    private publish;
    private check;
    private cancelLocal;
    private setState;
    private nextId;
    private execute;
    private clean;
    restore(): Promise<void>;
    switchAccount(accountId: string, credentials: SessionSecrets): Promise<void>;
    logout(): Promise<void>;
    private transition;
    private now;
    private guard;
    isCurrent(fence: SessionFence): boolean;
    getAuthorization(): string | null;
    private arm;
    refresh(): Promise<void>;
    dispose(): void;
}
/** Resume-only hook: host must durably start the target ScopedStorage cleanup under its session ticket.
 * Never open+clear here: replaying an ACK after cleanup succeeded must not clear a new epoch. */
export declare function scopedStorageResumeCleanup<T extends Record<string, Json>>(resolve: (previous: PublicSessionV2) => ScopedStorageOptions<T>): (context: FencedCleanupContext) => Promise<void>;

// image-cleanup.d.ts
import { type ImageIdentityBinding } from "@foundation/image/identity";
import type { FencedCleanupContext } from "./fenced-v2.js";
/** The app ID is a trusted host constant, never a value from a module/link. */
export declare function createNativeIdentityImageCleanup(binding: ImageIdentityBinding, appId: string): (context: FencedCleanupContext) => Promise<void>;

// index.d.ts
import { ModuleScope } from "@foundation/core";
export type Credentials = Readonly<{
    accessToken: string;
}>;
export type SessionSnapshot = Readonly<{
    generation: number;
    accountId: string | null;
    status: "anonymous" | "transitioning" | "authenticated" | "error";
}>;
export type CredentialStore = {
    write(accountId: string, credentials: Credentials): Promise<void>;
    clear(): Promise<void>;
};
export type SessionOptions = {
    id: string;
    store: CredentialStore;
    cleanup: (previous: SessionSnapshot) => Promise<void>;
    refresh: (context: {
        accountId: string;
        signal: AbortSignal;
    }) => Promise<Credentials>;
    refreshTimeoutMs: number;
    onCleanupError?: (error: unknown) => void;
};
export declare class SessionManager {
    private options;
    private state;
    private currentScope;
    private credentials;
    private queue;
    private flight;
    constructor(options: SessionOptions);
    private createScope;
    snapshot(): SessionSnapshot;
    get scope(): ModuleScope;
    isCurrent(generation: number): boolean;
    getAuthorization(): string | null;
    private valid;
    private serial;
    switchAccount(accountId: string, credentials: Credentials): Promise<void>;
    logout(): Promise<void>;
    private transition;
    refresh(): Promise<Credentials>;
}

// restoration.d.ts
import { ModuleScope } from "@foundation/core";
export type SessionIdentity = {
    accountId: string | null;
    environment: string;
    generation: number;
    status: "anonymous" | "transitioning" | "authenticated" | "error" | "disposed";
};
export type SessionSecrets = {
    accessToken: string;
    refreshToken?: string;
    expiresAt: number;
};
export type SecretRecord = {
    formatVersion: 1;
    environment: string;
    generation: number;
    accountId: string | null;
    credentials: SessionSecrets | null;
};
export interface SecretSessionStore {
    readonly coordination: "single-process";
    read(): Promise<unknown>;
    write(value: SecretRecord): Promise<void>;
}
export interface SessionAuthProvider {
    validate(context: {
        accountId: string;
        environment: string;
        credentials: SessionSecrets;
        signal: AbortSignal;
    }): Promise<SessionSecrets | null>;
    refresh(context: {
        accountId: string;
        environment: string;
        credentials: SessionSecrets;
        signal: AbortSignal;
    }): Promise<SessionSecrets>;
}
export type CleanupContext = {
    previous: Readonly<SessionIdentity>;
    next: Readonly<SessionIdentity>;
    accountGeneration: number;
    signal: AbortSignal;
};
export type SessionCleanupHooks = Record<"network" | "query" | "images" | "debug", (context: CleanupContext) => Promise<void>> & {
    storage?: (context: CleanupContext) => Promise<void>;
};
export type RestorationOptions = {
    environment: string;
    store: SecretSessionStore;
    authProvider: SessionAuthProvider;
    cleanup: SessionCleanupHooks;
    timeoutMs?: number;
    now?: () => number;
};
export declare class SessionRestoreError extends Error {
    readonly code: string;
    constructor(code: string);
}
export declare class SecureSessionCoordinator {
    private options;
    private shared;
    private state;
    private resource;
    private credentials;
    private listeners;
    private queue;
    private expiryTimer;
    private hydrated;
    private poisoned;
    private closed;
    private restoring;
    private refreshing;
    constructor(options: RestorationOptions);
    private newScope;
    snapshot(): Readonly<{
        accountId: string | null;
        environment: string;
        generation: number;
        status: "anonymous" | "transitioning" | "authenticated" | "error" | "disposed";
    }>;
    read(): Readonly<{
        accountId: string | null;
        environment: string;
        generation: number;
        status: "anonymous" | "transitioning" | "authenticated" | "error" | "disposed";
    }>;
    get scope(): ModuleScope;
    subscribe(listener: (value: Readonly<SessionIdentity>) => void): () => void;
    private publish;
    private now;
    private available;
    private invalidate;
    isCurrent(generation: number): boolean;
    getAuthorization(): string | null;
    private expire;
    private armExpiry;
    private bounded;
    private serial;
    private clean;
    private guard;
    private persist;
    private terminal;
    restore(): Promise<void>;
    switchAccount(accountId: string, credentials: SessionSecrets): Promise<void>;
    logout(): Promise<void>;
    private transition;
    refresh(): Promise<void>;
    changeEnvironment(environment: string, store: SecretSessionStore): Promise<SecureSessionCoordinator>;
    dispose(): void;
}
export declare function createSecureSessionStore(store: {
    read(key: string): Promise<string | null>;
    write(key: string, value: string): Promise<void>;
}, key?: string): SecretSessionStore;

// storage-cleanup.d.ts
import { type Options, type Json } from "@foundation/scoped-storage";
import type { FencedCleanupContext, PublicSessionV2 } from "./fenced-v2.js";
/** Must be durably resolved from the ORIGINAL identity, never the latest begin ticket. */
export type DurableStorageCleanupTarget<T extends Record<string, Json>> = {
    identity: Pick<PublicSessionV2, "accountId"> & {
        installation: string;
        environment: string;
        generation: number;
    };
    transactionId: string;
    expectedEpoch: string;
    options: Options<T>;
};
/** No fallback to capture-current, resume-only, or legacy clearAccount. */
export declare function createTransactionalStorageCleanup<T extends Record<string, Json>>(resolveDurableTarget: (previous: PublicSessionV2) => Promise<DurableStorageCleanupTarget<T> | null>): (context: FencedCleanupContext) => Promise<void>;
