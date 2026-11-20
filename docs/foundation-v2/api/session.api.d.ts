// fenced-v2.d.ts
export declare const LIFECYCLE_DOMAINS_V3: readonly [
    "debug",
    "image",
    "storage",
    "network"
];
export type LifecycleDomainV3 = (typeof LIFECYCLE_DOMAINS_V3)[number];
export type LifecycleEnvironmentV3 = "development" | "staging" | "production";
export type LifecycleFenceV3 = Readonly<Omit<SessionFence, "environment"> & {
    environment: LifecycleEnvironmentV3;
}>;
export type LifecycleIdentityV3 = Readonly<{
    installation: string;
    appId: string;
    environment: LifecycleEnvironmentV3;
    accountId: string | null;
    generation: number;
}>;
export type LifecycleCurrentV3 = Readonly<{
    protocolVersion: 3;
    identity: LifecycleIdentityV3;
    fence: LifecycleFenceV3;
}>;
export type LifecycleCandidateV3 = Readonly<{
    protocolVersion: 3;
    identity: LifecycleIdentityV3;
    currentFence: LifecycleFenceV3;
    transitionTicket: string;
}>;
export type LifecycleCleanupV3 = Readonly<{
    protocolVersion: 3;
    previousIdentity: LifecycleIdentityV3;
    currentFence: LifecycleFenceV3;
    cleanupTicket: string;
}>;
export type QuerySettlementV3 = Readonly<{
    realmId: string;
    cleanupTicket: string;
    previousIdentity: LifecycleIdentityV3;
    status: "settled";
    mode: "old-realm-settled" | "cold-realm-absent";
}>;
/** Raw bridge replies stay unknown until the coordinator validates exact keys,
 * request association and the complete public state. No TS cast grants authority. */
export interface NativeSessionLifecycleV3 {
    getLifecycleCapabilitiesV3(input: {
        protocolVersion: 3;
    }): Promise<unknown>;
    ensureLifecycleV3(input: {
        protocolVersion: 3;
        operationId: string;
        fence: SessionFence;
    }): Promise<unknown>;
    prepareCandidateV3(input: LifecycleCandidateV3 & {
        operationId: string;
        credentials: SessionSecrets | null;
    }): Promise<unknown>;
    acknowledgeCleanupV3(input: LifecycleCleanupV3 & {
        operationId: string;
        query: QuerySettlementV3;
    }): Promise<unknown>;
    inspectLifecycleOperationV3(input: {
        protocolVersion: 3;
        bootId: string;
        environment: string;
        operationId: string;
    }): Promise<unknown>;
    /** Exact retained business reply, including cleanupPrevious but never secrets.
     * Missing/pruned operations are unknown, not proof that a mutation did not run. */
    inspectSessionOperationV3(input: {
        protocolVersion: 3;
        bootId: string;
        environment: string;
        operationId: string;
    }): Promise<unknown>;
}
export interface NativeDomainLifecycleV3 {
    getLifecycleCapabilitiesV3(input: {
        protocolVersion: 3;
    }): Promise<unknown>;
    admitIdentityV3(input: {
        protocolVersion: 3;
        domain: LifecycleDomainV3;
        target: "candidate";
        candidate: LifecycleCandidateV3;
    }): Promise<unknown>;
    beginIdentityCleanupV3(input: LifecycleCleanupV3 & {
        domain: LifecycleDomainV3;
    }): Promise<unknown>;
    completeIdentityCleanupV3(input: LifecycleCleanupV3 & {
        domain: LifecycleDomainV3;
    }): Promise<unknown>;
    inspectRetiredIdentityV3(input: {
        protocolVersion: 3;
        domain: LifecycleDomainV3;
        fence: SessionFence;
        generation: number;
    }): Promise<unknown>;
    compactIdentityMetadataV3(input: {
        protocolVersion: 3;
        domain: LifecycleDomainV3;
        fence: SessionFence;
    }): Promise<unknown>;
}
export type LifecycleV3Options = Readonly<{
    appId: string;
    domains: Readonly<Record<LifecycleDomainV3, NativeDomainLifecycleV3>>;
    /** Host must really cancel/clear/settle its Query heap. A timeout is not a
     * settlement, and different realm IDs alone do not prove a fresh heap. */
    settleQuery(context: FencedCleanupContext): Promise<QuerySettlementV3>;
}>;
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
    /** Read-only installed-binary configuration, never a JavaScript authorization grant. */
    readonly resourceProtocol?: 2 | 3;
    readonly authenticationMode?: "anonymous-only" | "trusted-provider" | "unconfigured";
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
/** Explicit V3 opt-in. The four legacy cleanup hooks/preCommit producers are
 * replaced by native domain confirmations and candidate-only admission. */
export type FencedSessionV3Options = Omit<FencedSessionOptions, "native" | "cleanup" | "cleanupMode" | "requireDurableIdentity" | "preCommitIdentity" | "preCommitAnonymousIdentity"> & {
    native: NativeSessionV2 & NativeSessionLifecycleV3;
    lifecycleV3: LifecycleV3Options;
    /** Bounded per-call budget for capability negotiation, initial attach and
     * lifecycle enrollment. Native key recovery can exceed ordinary RPC latency.
     * Defaults to 60000 ms; ordinary mutations retain timeoutMs. */
    bootstrapTimeoutMs?: number;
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
    private lifecycle;
    private bootstrapRestorePending;
    private transitionTimeoutMs;
    private constructor();
    private readonly options;
    static create(options: FencedSessionOptions): Promise<FencedSessionCoordinator>;
    static createV3(options: FencedSessionV3Options): Promise<FencedSessionCoordinator>;
    private static createResolved;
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
    private timeoutMs;
    private now;
    private guard;
    isCurrent(fence: SessionFence): boolean;
    /** A local dispatch snapshot only. Every native resource operation still
     * authorizes this full fence against its real Session ledger. */
    currentV3(): LifecycleCurrentV3;
    getAuthorization(): string | null;
    private arm;
    refresh(): Promise<void>;
    dispose(): void;
}
/** Resume-only hook: host must durably start the target ScopedStorage cleanup under its session ticket.
 * Never open+clear here: replaying an ACK after cleanup succeeded must not clear a new epoch. */
export declare function scopedStorageResumeCleanup<T extends Record<string, Json>>(resolve: (previous: PublicSessionV2) => ScopedStorageOptions<T>): (context: FencedCleanupContext) => Promise<void>;

// host-v3.d.ts
import type { FencedSessionV3Options, LifecycleCurrentV3, LifecycleIdentityV3, NativeDomainLifecycleV3, PublicSessionV2 } from "./fenced-v2.js";
import type { SessionSecrets } from "./restoration.js";
import type { NetworkClient } from "@foundation/network";
import type { FencedNativeSessionNetworkProviderV3, NetworkRuntimeV3 } from "@foundation/native-network/v3";
import { ScopedStorageV3 } from "@foundation/scoped-storage/v3";
import type { Json, NativeStorageBindingV3, Schema } from "@foundation/scoped-storage/v3";
/** The host supplies a new, empty Query client, not a global account-independent cache. */
export interface HostQueryClientV3 {
    cancelQueries(): Promise<unknown>;
    clear(): void;
    getQueryCache(): {
        getAll(): readonly unknown[];
    };
    getMutationCache(): {
        getAll(): readonly unknown[];
    };
}
export type HostSessionSnapshotV3 = Readonly<{
    error?: string;
    identityKey: string;
    session: PublicSessionV2;
    status: "blocked" | "disposed" | "ready" | "restoring" | "transitioning";
}>;
export type HostStorageOptionsV3<T extends Record<string, Json>> = Readonly<{
    moduleId: string;
    schema: Schema<T>;
    maxBytes?: number;
    maxEntries?: number;
}>;
export type HostOwnedDisposableV3 = Readonly<{
    dispose(): Promise<void>;
}>;
export type HostResourcesV3<Q extends HostQueryClientV3> = Readonly<{
    resourceProtocol: 3;
    identity: LifecycleIdentityV3;
    identityKey: string;
    signal: AbortSignal;
    query: Q;
    network: NetworkClient;
    transfers: Pick<NetworkRuntimeV3, "downloader" | "uploader" | "releaseTransfer">;
    captureFence(): LifecycleCurrentV3["fence"];
    captureCurrent(): LifecycleCurrentV3;
    ownNetwork(provider: FencedNativeSessionNetworkProviderV3): Promise<NetworkRuntimeV3>;
    /** Register a real controller/job; retirement waits for its actual drain.
     * The returned idempotent handle unregisters only after disposal succeeds. */
    ownDisposable(resource: {
        dispose(): void | Promise<void>;
    }): HostOwnedDisposableV3;
    openStorage<T extends Record<string, Json>>(options: HostStorageOptionsV3<T>): Promise<ScopedStorageV3<T>>;
}>;
export type HostSessionV3<Q extends HostQueryClientV3> = Readonly<{
    resourceProtocol: 3;
    snapshot(): HostSessionSnapshotV3;
    subscribe(listener: () => void): () => void;
    resources(): HostResourcesV3<Q>;
    restore(): Promise<void>;
    logout(): Promise<void>;
    refresh(): Promise<void>;
    switchAccount(accountId: string, credentials: SessionSecrets): Promise<void>;
    runMutation<T>(work: (input: {
        network: NetworkClient;
        query: Q;
        signal: AbortSignal;
    }) => Promise<T>): Promise<T>;
    dispose(): Promise<void>;
}>;
export type HostSessionOptionsV3<Q extends HostQueryClientV3> = Omit<FencedSessionV3Options, "lifecycleV3"> & Readonly<{
    appId: string;
    signal?: AbortSignal;
    domains: Readonly<Record<"debug" | "image" | "storage" | "network", NativeDomainLifecycleV3>>;
    network: FencedNativeSessionNetworkProviderV3;
    storage: NativeStorageBindingV3;
    digest(value: string): Promise<string>;
    createQuery(): Q;
    /** Close the actual JS Debug controllers. Native lifecycle cleanup remains independent. */
    settleDebug(identity: LifecycleIdentityV3, signal: AbortSignal): Promise<void>;
    beforeRestore?(state: PublicSessionV2): void | Promise<void>;
}>;
/** Shared runtime kernel. Native V3 admission is mandatory; no V2 cleanup adapter or fallback. */
export declare function createHostSessionV3<Q extends HostQueryClientV3>(options: HostSessionOptionsV3<Q>): Promise<HostSessionV3<Q>>;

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

// lifecycle-v3.d.ts
import type { FencedCleanupContext, PublicSessionV2, SessionV2Code, LifecycleV3Options, LifecycleIdentityV3, LifecycleCurrentV3, NativeSessionLifecycleV3 } from "./fenced-v2.js";
import type { SessionSecrets } from "./restoration.js";
export declare const LIFECYCLE_DOMAINS_V3: readonly ["debug", "image", "storage", "network"];
type Fail = (code: SessionV2Code) => never;
export declare function claimLifecycleAttachV3(native: object, fail: Fail): void;
/** Internal driver used by the existing coordinator. It never opens a business
 * resource for a candidate and never substitutes JS receipts for native facts. */
export declare class SessionLifecycleDriverV3 {
    private readonly options;
    private readonly native;
    private readonly timeoutBudget;
    private readonly bootstrapTimeout;
    private readonly nextId;
    private readonly fail;
    private readonly publicState;
    constructor(native: NativeSessionLifecycleV3, options: LifecycleV3Options, timeout: number | (() => number), nextId: () => string, fail: Fail, publicState: (raw: unknown) => PublicSessionV2, bootstrapTimeout?: number);
    private timeoutMs;
    private call;
    private settledCall;
    private guard;
    negotiate(): Promise<void>;
    inspectBusiness(bootId: string, environment: string, operationId: string): Promise<unknown>;
    identity(state: PublicSessionV2, accountId?: string | null): LifecycleIdentityV3;
    current(state: PublicSessionV2): LifecycleCurrentV3;
    private mutation;
    ensure(state: PublicSessionV2): Promise<void>;
    private cleanupReply;
    cleanup(context: FencedCleanupContext): Promise<PublicSessionV2>;
    prepare(state: PublicSessionV2, ticket: string, accountId: string | null, credentials: SessionSecrets | null, signal: AbortSignal): Promise<void>;
}
export {};

// lite.d.ts
import type { Json } from "@foundation/scoped-storage";
export type LiteIdentity = Readonly<{
    installation: string;
    environment: "development" | "staging" | "production";
    generation: number;
}>;
export type Realm = Readonly<{
    processNonce: string;
    realmId: string;
}>;
export type LiteSnapshot = Readonly<{
    status: "loading" | "cleaning" | "ready" | "blocked";
    installation: string | null;
    environment: LiteIdentity["environment"] | null;
    generation: number | null;
    accountId: string | null;
    expiresAt: number | null;
}>;
export type LiteNetworkResult = Readonly<{
    status: number;
    body: string | null;
    handle: string | null;
    bytes: number;
    headers?: Readonly<Record<string, string>>;
    sha256?: string;
}>;
export interface NativeSessionLite {
    getCapabilities(): Promise<unknown>;
    open(input: {
        environment: LiteIdentity["environment"];
    }): Promise<unknown>;
    createRealm(): Promise<unknown>;
    getSnapshot(): Promise<unknown>;
    closeRealm(input: {
        realm: Realm;
    }): Promise<unknown>;
    login(input: {
        realm: Realm;
        accountIdHint: string | null;
    }): Promise<unknown>;
    logout(input: {
        realm: Realm;
    }): Promise<unknown>;
    switchEnvironment(input: {
        realm: Realm;
        environment: LiteIdentity["environment"];
    }): Promise<unknown>;
    refresh(input: {
        realm: Realm;
    }): Promise<unknown>;
    storageGet(input: {
        realm: Realm;
        key: string;
    }): Promise<string | null>;
    storageSet(input: {
        realm: Realm;
        key: string;
        value: string | null;
    }): Promise<boolean>;
    networkRequest(input: {
        realm: Realm;
        url: string;
        method: string;
        body: string | null;
        headers?: Readonly<Record<string, string>>;
        authenticated: boolean;
        download: boolean;
        requestId?: string;
    }): Promise<LiteNetworkResult>;
    cancelNetworkRequest?(input: {
        realm: Realm;
        requestId: string;
    }): Promise<boolean>;
    readScoped?(input: {
        realm: Realm;
        moduleId: string;
    }): Promise<{
        version: number;
        data: string | null;
    }>;
    compareAndSetScoped?(input: {
        realm: Realm;
        moduleId: string;
        version: number;
        data: string;
    }): Promise<boolean>;
    subscribe?(listener: (snapshot: unknown) => void): () => void;
}
export declare function validateLiteSnapshot(raw: unknown): LiteSnapshot;
export declare class LiteCoordinator {
    private value;
    private currentRealm;
    private readonly listeners;
    private unsubscribe;
    private queue;
    private disposed;
    private requestSequence;
    private readonly resourceControllers;
    private readonly native;
    private constructor();
    static open(native: NativeSessionLite, environment: LiteIdentity["environment"]): Promise<LiteCoordinator>;
    snapshot(): LiteSnapshot;
    subscribe(listener: (snapshot: LiteSnapshot) => void): () => void;
    private apply;
    private activate;
    private captureRealm;
    capture(): IdentityTicket;
    assertCurrent(ticket: IdentityTicket): void;
    private serial;
    private change;
    login(accountIdHint?: string | null): Promise<Readonly<{
        status: "loading" | "cleaning" | "ready" | "blocked";
        installation: string | null;
        environment: LiteIdentity["environment"] | null;
        generation: number | null;
        accountId: string | null;
        expiresAt: number | null;
    }>>;
    logout(): Promise<Readonly<{
        status: "loading" | "cleaning" | "ready" | "blocked";
        installation: string | null;
        environment: LiteIdentity["environment"] | null;
        generation: number | null;
        accountId: string | null;
        expiresAt: number | null;
    }>>;
    switchEnvironment(environment: LiteIdentity["environment"]): Promise<Readonly<{
        status: "loading" | "cleaning" | "ready" | "blocked";
        installation: string | null;
        environment: LiteIdentity["environment"] | null;
        generation: number | null;
        accountId: string | null;
        expiresAt: number | null;
    }>>;
    refresh(): Promise<Readonly<{
        status: "loading" | "cleaning" | "ready" | "blocked";
        installation: string | null;
        environment: LiteIdentity["environment"] | null;
        generation: number | null;
        accountId: string | null;
        expiresAt: number | null;
    }>>;
    reload(): Promise<Readonly<{
        status: "loading" | "cleaning" | "ready" | "blocked";
        installation: string | null;
        environment: LiteIdentity["environment"] | null;
        generation: number | null;
        accountId: string | null;
        expiresAt: number | null;
    }>>;
    private resource;
    storageGet(key: string): Promise<string | null>;
    storageSet(key: string, value: string | null): Promise<boolean>;
    request(url: string, input?: {
        method?: string;
        body?: string;
        headers?: Readonly<Record<string, string>>;
        authenticated?: boolean;
        download?: boolean;
        requestId?: string;
    }): Promise<Readonly<{
        status: number;
        body: string | null;
        handle: string | null;
        bytes: number;
        headers?: Readonly<Record<string, string>>;
        sha256?: string;
    }>>;
    resources<Q>(query: Q): HostResources<{
        url: string;
        method?: string;
        body?: string;
        headers?: Readonly<Record<string, string>>;
        authenticated?: boolean;
    }, LiteNetworkResult, {
        url: string;
        signal?: AbortSignal;
    }, LiteNetworkResult, Q>;
    dispose(): Promise<void>;
}
/** The portable resource contract deliberately makes no durable Session claims. */
export type IdentityTicket = Readonly<{
    identity: LiteIdentity;
    realm: Realm;
}>;
export type HostTransferInput = Readonly<{
    url: string;
    expectedSize: number;
    signal: AbortSignal;
    authentication?: "native-session" | "none";
    headers?: Readonly<Record<string, string>>;
}>;
export type HostStorage<T extends Record<string, Json>> = Readonly<{
    read(): Promise<Readonly<{
        version: number;
        data: T;
    }>>;
    compareAndSet(version: number, data: T): Promise<boolean>;
    dispose(): void;
}>;
export type HostResources<TRequest, TResponse, TDownload, TTransfer, TQuery> = Readonly<{
    resourceProtocol: "lite-1";
    identity: LiteIdentity;
    identityKey: string;
    signal: AbortSignal;
    query: TQuery;
    capture(): IdentityTicket;
    assertCurrent(ticket: IdentityTicket): void;
    request(input: TRequest, signal?: AbortSignal): Promise<TResponse>;
    transfer(input: TDownload): Promise<TTransfer>;
    openStorage<T extends Record<string, Json>>(moduleId: string, validate: (data: unknown) => T): Promise<HostStorage<T>>;
    ownDisposable(resource: {
        dispose(): void | Promise<void>;
    }): Readonly<{
        dispose(): Promise<void>;
    }>;
}>;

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
