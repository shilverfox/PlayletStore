// deep-link-inbox-client.d.ts
import type { DeepLinkInboxContext, DeepLinkCurrent, DeepLinkClaimReply, DeepLinkAttempt, DeepLinkReference, DeepLinkScope, DeepLinkHandoff, DeepLinkOutcome, DeepLinkConsumeReply, DeepLinkRegisterReply, DeepLinkExecutingReply, DeepLinkRegisterHandoffReply, DeepLinkConsumeHandoffReply, DeepLinkAckReply, DeepLinkClearHandoffReply, DeepLinkInspectReply } from "./deep-link-inbox-types.js";
export type DeepLinkInboxClientOptions = Readonly<{
    binding?: unknown;
    captureContext: () => DeepLinkInboxContext;
    /** Pure, synchronous allowlist validation; never fetch/log the private URL. */
    validatePrivateLink: (link: string) => unknown;
    /** Actual SHA-256 provider. No fallback or stored token is supplied by SDK. */
    digestPrivateLink: (link: string) => Promise<string>;
    now?: () => number;
    timeoutMs?: number;
}>;
export type DeepLinkCallOptions = Readonly<{
    signal?: AbortSignal;
}>;
/** Private authorised client. It owns no persistent store; native receipts are
 * authority. Local guards only prevent accidental replay within this JS realm. */
export declare class DeepLinkInboxClient {
    private readonly binding;
    private readonly options;
    private readonly baseline;
    private readonly lifetime;
    private readonly owned;
    private readonly terminalTokens;
    private lastRevision;
    private closed;
    private constructor();
    static create(options: DeepLinkInboxClientOptions): Promise<DeepLinkInboxClient>;
    private now;
    private capture;
    /** Refresh advances only revision. Every subsequent request captures it anew. */
    checkpoint(): DeepLinkCurrent;
    private bounded;
    private call;
    private known;
    private ownedAttempt;
    private remember;
    private releaseTerminal;
    private pruneExpired;
    private requireLive;
    checkpointDelivery(a: DeepLinkAttempt): DeepLinkCurrent;
    get signal(): AbortSignal;
    private exclusive;
    private requireDispatch;
    claimNext(options?: DeepLinkCallOptions): Promise<DeepLinkClaimReply>;
    consume(ref: DeepLinkReference, options?: DeepLinkCallOptions): Promise<DeepLinkConsumeReply>;
    registerSession(a: DeepLinkAttempt, rawScope: DeepLinkScope, options?: DeepLinkCallOptions): Promise<DeepLinkRegisterReply>;
    markExecuting(a: DeepLinkAttempt, rawScope: DeepLinkScope, options?: DeepLinkCallOptions): Promise<DeepLinkExecutingReply>;
    private checkedHandoff;
    validateHandoff(a: DeepLinkAttempt, handoff: DeepLinkHandoff, options?: DeepLinkCallOptions): Promise<DeepLinkHandoff>;
    registerHandoff(a: DeepLinkAttempt, handoff: DeepLinkHandoff, options?: DeepLinkCallOptions): Promise<DeepLinkRegisterHandoffReply>;
    consumeHandoff(options?: DeepLinkCallOptions): Promise<DeepLinkConsumeHandoffReply>;
    ack(a: DeepLinkAttempt, result: DeepLinkOutcome, options?: DeepLinkCallOptions): Promise<DeepLinkAckReply>;
    /** Explicit user cancellation only. dispose/abort never calls this method. */
    clearHandoff(a: DeepLinkAttempt, rawDigest: string, options?: DeepLinkCallOptions): Promise<DeepLinkClearHandoffReply>;
    inspect(ref: DeepLinkReference, options?: DeepLinkCallOptions): Promise<DeepLinkInspectReply>;
    dispose(): void;
}
export declare function createDeepLinkInboxClient(options: DeepLinkInboxClientOptions): Promise<DeepLinkInboxClient>;
export { DeepLinkInboxError } from "./deep-link-inbox-codec.js";

// deep-link-inbox-codec.d.ts
import type { DeepLinkCurrent, DeepLinkIdentity, DeepLinkFence, DeepLinkOwner, DeepLinkReference, DeepLinkAttempt, DeepLinkScope, DeepLinkHandoff, DeepLinkClaimReply, DeepLinkConsumeReply, DeepLinkRegisterReply, DeepLinkExecutingReply, DeepLinkRegisterHandoffReply, DeepLinkConsumeHandoffReply, DeepLinkAckReply, DeepLinkClearHandoffReply, DeepLinkInspectReply, DeepLinkOutcome } from "./deep-link-inbox-types.js";
export type DeepLinkInboxCode = "unsupported" | "invalid-options" | "invalid-protocol" | "stale-context" | "cancelled" | "timeout" | "outcome-unknown" | "restart-required" | "identity-retired" | "execution-boundary" | "queue-full" | "untrusted-link" | "disposed";
/** Stable public code only: never wrap native errors, private links or payloads. */
export declare class DeepLinkInboxError extends Error {
    readonly code: DeepLinkInboxCode;
    constructor(code: DeepLinkInboxCode);
}
export declare const CURRENT_KEYS: readonly ["protocolVersion", "identity", "fence", "owner"];
export declare const REF_KEYS: readonly ["deliveryToken", "claimId"];
export declare const ATTEMPT_KEYS: readonly ["deliveryToken", "claimId", "logicalAttemptId"];
export declare const SCOPE_KEYS: readonly ["debugSessionId", "moduleId", "namespace"];
export declare const MAX_DELIVERY_TTL: number;
export declare function fail(code?: DeepLinkInboxCode): never;
export declare function isObject(value: unknown): value is object;
export declare function record(raw: unknown): Record<string, unknown>;
export declare function exact(raw: unknown, keys: readonly string[]): Record<string, unknown>;
export declare function id(raw: unknown): string;
export declare function integer(raw: unknown): number;
export declare function digest(raw: unknown): string;
export declare function identity(raw: unknown): DeepLinkIdentity;
export declare function fence(raw: unknown): DeepLinkFence;
export declare function owner(raw: unknown): DeepLinkOwner;
export declare function currentFields(r: Record<string, unknown>): DeepLinkCurrent;
export declare function current(raw: unknown): DeepLinkCurrent;
export declare function sameIdentity(a: DeepLinkIdentity, b: DeepLinkIdentity): boolean;
export declare function sameOwner(a: DeepLinkOwner, b: DeepLinkOwner): boolean;
export declare function sameStable(a: DeepLinkCurrent, b: DeepLinkCurrent): boolean;
export declare function echo(r: Record<string, unknown>, expected: DeepLinkCurrent): DeepLinkCurrent;
export declare function reference(raw: unknown): DeepLinkReference;
export declare function attempt(raw: unknown): DeepLinkAttempt;
export declare function scope(raw: unknown): DeepLinkScope;
export declare function privateLink(raw: unknown, validate: (link: string) => unknown): string;
export declare function times(r: Record<string, unknown>, now: number): {
    receivedAt: number;
    expiresAt: number;
};
export declare function handoff(raw: unknown, now: number, validate: (link: string) => unknown): DeepLinkHandoff;
export declare function claimReply(raw: unknown, c: DeepLinkCurrent, now: number, validate: (link: string) => unknown): DeepLinkClaimReply;
export declare function consumeReply(raw: unknown, c: DeepLinkCurrent, ref: DeepLinkAttempt): DeepLinkConsumeReply;
export declare function registerReply(raw: unknown, c: DeepLinkCurrent, a: DeepLinkAttempt, s: DeepLinkScope): DeepLinkRegisterReply;
export declare function executingReply(raw: unknown, c: DeepLinkCurrent, a: DeepLinkAttempt, s: DeepLinkScope): DeepLinkExecutingReply;
export declare function registerHandoffReply(raw: unknown, c: DeepLinkCurrent, a: DeepLinkAttempt, h: DeepLinkHandoff): DeepLinkRegisterHandoffReply;
export declare function consumeHandoffReply(raw: unknown, c: DeepLinkCurrent, now: number, validate: (link: string) => unknown): DeepLinkConsumeHandoffReply;
export declare function outcome(raw: unknown): DeepLinkOutcome;
export declare function ackReply(raw: unknown, c: DeepLinkCurrent, a: DeepLinkAttempt, expected: DeepLinkOutcome): DeepLinkAckReply;
export declare function clearReply(raw: unknown, c: DeepLinkCurrent, a: DeepLinkAttempt, expectedDigest: string): DeepLinkClearHandoffReply;
export declare function inspectReply(raw: unknown, c: DeepLinkCurrent, ref: DeepLinkReference): DeepLinkInspectReply;

// deep-link-inbox-coordinator.d.ts
import type { DeepLinkCurrent, DeepLinkDeliveryClaim, DeepLinkHandoff, DeepLinkRegisterHandoffReply } from "./deep-link-inbox-types.js";
import { DeepLinkInboxClient } from "./deep-link-inbox-client.js";
import { type DeepLinkInboxCode } from "./deep-link-inbox-codec.js";
export type DeepLinkDelivery = Readonly<{
    source: "initial" | "handoff-resume";
    claim: DeepLinkDeliveryClaim;
    /** Private: pass only to the actual validator/installer, never diagnostics. */
    link: string;
}>;
export type DeepLinkHostControls = Readonly<{
    signal: AbortSignal;
    /** Always capture this for new native work; claim.fence is historical receipt. */
    checkpoint: () => DeepLinkCurrent;
}>;
export type DeepLinkPrepared<T> = Readonly<{
    mode: "execute" | "handoff";
    handoff: DeepLinkHandoff;
    value: T;
}>;
export type DeepLinkCoordinatorSnapshot = Readonly<{
    status: "idle" | "draining" | "waiting-reload" | "blocked" | "disposed";
    code: DeepLinkInboxCode | null;
    initialDispatched: number;
    resumed: number;
    ready: number;
    unknown: number;
    more: boolean;
}>;
export type DeepLinkCoordinatorOptions<T> = Readonly<{
    client: DeepLinkInboxClient;
    /** Resolve/validate session and manifest. Initial consume precedes any fetch.
     * Must not execute code or install; installation is the separate callback. */
    prepare: (delivery: DeepLinkDelivery, controls: DeepLinkHostControls) => Promise<DeepLinkPrepared<T>>;
    /** Called only after exact native registerIdentityDeliverySession receipt. */
    install: (prepared: DeepLinkPrepared<T>, delivery: DeepLinkDelivery, controls: DeepLinkHostControls) => Promise<void>;
    /** Called once only after a first execution grant. Must await actual onReady. */
    execute: (prepared: DeepLinkPrepared<T>, delivery: DeepLinkDelivery, controls: DeepLinkHostControls) => Promise<Readonly<{
        status: "module-ready";
    }>>;
    /** Must request actual native reload; no callback or handoff implies Ready. */
    requestReload: (receipt: DeepLinkRegisterHandoffReply, controls: DeepLinkHostControls) => Promise<Readonly<{
        status: "reload-requested";
    }>>;
    subscribeWake?: (wake: () => void) => () => void;
    signal?: AbortSignal;
    callbackTimeoutMs?: number;
    maxPerWake?: number;
    /** Only public counts/codes. It never receives links, claims or raw errors. */
    onState?: (snapshot: DeepLinkCoordinatorSnapshot) => void;
}>;
/** Shared orchestration only. Actual OS delivery, native journals and rendering
 * remain injected native/Host responsibilities; no URL or secure-store fallback. */
export declare class DeepLinkInboxCoordinator<T> {
    private readonly options;
    private readonly lifetime;
    private readonly detach;
    private running;
    private runningOwner;
    private requested;
    private handoffChecked;
    private closed;
    private state;
    constructor(options: DeepLinkCoordinatorOptions<T>);
    snapshot(): DeepLinkCoordinatorSnapshot;
    private publish;
    private checkpoint;
    private host;
    private prepare;
    private acknowledgeUnknown;
    private reload;
    private runDelivery;
    private batch;
    private cycle;
    private hasRequestedWake;
    /** Wake is a hint, never a JS slot for a URL. All queued events stay native. */
    wake(): Promise<DeepLinkCoordinatorSnapshot>;
    dispose(): void;
}
export declare function createDeepLinkInboxCoordinator<T>(options: DeepLinkCoordinatorOptions<T>): DeepLinkInboxCoordinator<T>;

// deep-link-inbox-types.d.ts
/** C05 v1 wire. This describes a required native provider, not an implementation.
 * Private links and delivery receipts must never be sent to public diagnostics. */
export type DeepLinkIdentity = Readonly<{
    installation: string;
    appId: string;
    environment: "development" | "staging" | "production";
    accountId: string | null;
    generation: number;
}>;
export type DeepLinkFence = Readonly<{
    installation: string;
    bootId: string;
    realmId: string;
    environment: string;
    generation: number;
    revision: number;
}>;
export type DeepLinkOwner = Readonly<{
    moduleId: string;
    sessionId: string;
}>;
export type DeepLinkCurrent = Readonly<{
    protocolVersion: 1;
    identity: DeepLinkIdentity;
    fence: DeepLinkFence;
    owner: DeepLinkOwner;
}>;
export type DeepLinkCapabilities = Readonly<{
    protocolVersion: 1;
    nativeDeliveryTokens: true;
    durableInbox: true;
    sessionFence: true;
    durableHandoffBinding: true;
    durableExecutionBoundary: true;
}>;
export type DeepLinkReference = Readonly<{
    deliveryToken: string;
    claimId: string;
}>;
/** logicalAttemptId is exactly deliveryToken, not an additional attempt index. */
export type DeepLinkAttempt = DeepLinkReference & Readonly<{
    logicalAttemptId: string;
}>;
export type DeepLinkClaim = DeepLinkCurrent & DeepLinkReference & Readonly<{
    receivedAt: number;
    expiresAt: number;
    link: string;
}>;
export type DeepLinkDeliveryClaim = DeepLinkCurrent & DeepLinkAttempt & Readonly<{
    receivedAt: number;
    expiresAt: number;
}>;
export type DeepLinkScope = Readonly<{
    debugSessionId: string;
    moduleId: string;
    namespace: string;
}>;
export type DeepLinkHandoff = DeepLinkScope & Readonly<{
    link: string;
    digest: string;
    expiresAt: number;
}>;
export type DeepLinkExecutionBoundary = DeepLinkCurrent & DeepLinkAttempt & DeepLinkScope & Readonly<{
    boundaryId: string;
}>;
export type DeepLinkOutcome = "module-ready" | "rejected" | "cancelled" | "outcome-unknown";
export type DeepLinkClaimReply = DeepLinkCurrent & (Readonly<{
    status: "empty";
}> | (DeepLinkReference & Readonly<{
    status: "claimed";
    receivedAt: number;
    expiresAt: number;
    link: string;
}>));
export type DeepLinkConsumeRequest = DeepLinkCurrent & DeepLinkReference;
export type DeepLinkConsumeReply = DeepLinkCurrent & DeepLinkAttempt & (Readonly<{
    status: "dispatch-granted";
    firstDispatch: true;
}> | Readonly<{
    status: "already-dispatched";
    firstDispatch: false;
}>);
export type DeepLinkRegisterRequest = DeepLinkCurrent & DeepLinkAttempt & DeepLinkScope;
export type DeepLinkRegisterReply = DeepLinkRegisterRequest & Readonly<{
    status: "registered";
}>;
export type DeepLinkExecutingReply = DeepLinkRegisterRequest & Readonly<{
    boundaryId: string;
}> & (Readonly<{
    status: "execution-granted";
    firstExecution: true;
}> | Readonly<{
    status: "already-execution-boundary";
    firstExecution: false;
}>);
export type DeepLinkRegisterHandoffRequest = DeepLinkCurrent & DeepLinkAttempt & DeepLinkHandoff;
/** The private link is not echoed in acknowledgement receipts. */
export type DeepLinkRegisterHandoffReply = DeepLinkRegisterRequest & Readonly<{
    status: "handoff-persisted";
    digest: string;
    expiresAt: number;
}>;
export type DeepLinkConsumeHandoffReply = DeepLinkCurrent & (Readonly<{
    status: "empty";
}> | Readonly<{
    status: "already-consumed";
    deliveryToken: string;
    logicalAttemptId: string;
}> | Readonly<{
    status: "consumed";
    delivery: DeepLinkDeliveryClaim;
    handoff: DeepLinkHandoff;
}>);
export type DeepLinkAckRequest = DeepLinkCurrent & DeepLinkAttempt & Readonly<{
    outcome: DeepLinkOutcome;
}>;
export type DeepLinkAckReply = DeepLinkAckRequest & Readonly<{
    status: "acknowledged";
}>;
export type DeepLinkClearHandoffRequest = DeepLinkCurrent & DeepLinkAttempt & Readonly<{
    digest: string;
}>;
export type DeepLinkClearHandoffReply = DeepLinkCurrent & DeepLinkAttempt & Readonly<{
    status: "cleared";
    digest: string;
    outcome: "cancelled";
}>;
export type DeepLinkInspectReply = DeepLinkCurrent & DeepLinkReference & Readonly<{
    status: "inspected";
    logicalAttemptId: string | null;
    state: "claimed" | "dispatched" | "handoff-persisted" | "handoff-consumed" | "execution-boundary" | "acknowledged";
    outcome: DeepLinkOutcome | null;
    executionBoundary: DeepLinkExecutionBoundary | null;
}>;
/** Exact native I/O. Every authorised receipt echoes this request's Current;
 * a concurrent refresh may advance the live revision after that native reply. */
export interface DeepLinkInboxProtocol {
    getCapabilities(input: Readonly<{
        protocolVersion: 1;
    }>): Promise<DeepLinkCapabilities>;
    claimNext(input: DeepLinkCurrent): Promise<DeepLinkClaimReply>;
    consume(input: DeepLinkConsumeRequest): Promise<DeepLinkConsumeReply>;
    registerIdentityDeliverySession(input: DeepLinkRegisterRequest): Promise<DeepLinkRegisterReply>;
    markIdentityDeliveryExecuting(input: DeepLinkRegisterRequest): Promise<DeepLinkExecutingReply>;
    registerIdentityDeliveryHandoff(input: DeepLinkRegisterHandoffRequest): Promise<DeepLinkRegisterHandoffReply>;
    consumeIdentityDeliveryHandoff(input: DeepLinkCurrent): Promise<DeepLinkConsumeHandoffReply>;
    clearIdentityDeliveryHandoff(input: DeepLinkClearHandoffRequest): Promise<DeepLinkClearHandoffReply>;
    ack(input: DeepLinkAckRequest): Promise<DeepLinkAckReply>;
    inspect(input: DeepLinkCurrent & DeepLinkReference): Promise<DeepLinkInspectReply>;
}
/** RN bridge responses are untrusted until decoded by the client. */
export type NativeDeepLinkInboxBinding = {
    [K in keyof DeepLinkInboxProtocol]: (input: Parameters<DeepLinkInboxProtocol[K]>[0]) => Promise<unknown>;
};
export type DeepLinkInboxContext = Readonly<{
    current: DeepLinkCurrent;
    ready: boolean;
    cleanupPending: boolean;
    sessionExpiresAt: number | null;
    signal: AbortSignal;
}>;

// deep-link-inbox.d.ts
/** Shared C05 protocol/client only. Native provider and Host wiring are separate. */
export type * from "./deep-link-inbox-types.js";
export { createDeepLinkInboxClient, DeepLinkInboxClient, DeepLinkInboxError, } from "./deep-link-inbox-client.js";
export type { DeepLinkInboxClientOptions, DeepLinkCallOptions, } from "./deep-link-inbox-client.js";
export { createDeepLinkInboxCoordinator, DeepLinkInboxCoordinator, } from "./deep-link-inbox-coordinator.js";
export type { DeepLinkDelivery, DeepLinkHostControls, DeepLinkPrepared, DeepLinkCoordinatorOptions, DeepLinkCoordinatorSnapshot, } from "./deep-link-inbox-coordinator.js";
export type { DeepLinkInboxCode } from "./deep-link-inbox-codec.js";

// index.d.ts
export type RouteOwner = Readonly<{
    moduleId: string;
    sessionId: string;
}>;
export type RouteSchema<T = unknown> = Readonly<{
    parse: (value: unknown) => T;
}>;
export type RouteTarget = Readonly<{
    kind: "native";
    screen: string;
}> | Readonly<{
    kind: "rn";
    screen: string;
    moduleId: string;
}>;
export type RouteDefinition = Readonly<{
    routeId: string;
    target: RouteTarget;
    paramsSchema: RouteSchema;
    resultSchema: RouteSchema;
    requiresLogin?: boolean;
    allowedApps?: readonly string[];
    allowedEnvironments?: readonly string[];
    requiredCapabilities?: readonly string[];
}>;
export type RoutingSnapshot = Readonly<{
    appId: string;
    environmentId: string;
    environmentGeneration: number;
    sessionGeneration: number;
    authenticated: boolean;
    ready: boolean;
    capabilities: readonly string[];
    modules: Readonly<Record<string, Readonly<{
        installed: boolean;
        enabled: boolean;
        compatible: boolean;
        sessionId?: string;
    }>>>;
}>;
export type BlockReason = "host-not-ready" | "login-required" | "module-not-installed" | "module-disabled" | "module-not-ready";
export type RoutingFailure = "invalid-parameters" | "invalid-result" | "route-missing" | "registry-changed" | "invalid-owner" | "invalid-host-state" | "app-incompatible" | "environment-incompatible" | "capability-unavailable" | "module-incompatible" | "module-unavailable" | "stale-generation" | "timeout" | "queue-full" | "host-navigation";
export type RoutingOutcome<T = unknown> = Readonly<{
    kind: "success";
    value: T;
}> | Readonly<{
    kind: "cancelled";
    reason: string;
}> | Readonly<{
    kind: "failed";
    code: RoutingFailure;
}>;
export type RouteTask<T = unknown> = Readonly<{
    requestId: string;
    result: Promise<RoutingOutcome<T>>;
    cancel: () => void;
}>;
export type NavigationEntry = Readonly<{
    requestId: string;
    routeId: string;
    target: RouteTarget;
    params: unknown;
    owner: RouteOwner;
    recipient: RouteOwner;
    appId: string;
    environmentId: string;
    environmentGeneration: number;
    sessionGeneration: number;
}>;
export interface HostNavigationAdapter {
    open(entry: NavigationEntry, options: {
        signal: AbortSignal;
    }): void | Promise<void>;
    close(entry: NavigationEntry, options: {
        reason: string;
        signal: AbortSignal;
    }): void | Promise<void>;
}
export type DeepLinkPolicy = Readonly<{
    origins: readonly string[];
    allowedSources: readonly string[];
    pathPrefix?: string;
}>;
export declare class RoutingError extends Error {
    readonly code: string;
    constructor(code: string);
}
export declare class RouteRegistry {
    private readonly routes;
    private readonly listeners;
    register(definition: RouteDefinition): () => void;
    get(routeId: string): RouteDefinition | undefined;
    subscribe(listener: () => void): () => void;
    private emit;
}
export declare function parseDeepLink(urlValue: string, source: string, policy: DeepLinkPolicy): {
    routeId: string;
    params: Readonly<Record<string, string>>;
};
export type MixedRouterOptions = Readonly<{
    appId: string;
    registry: RouteRegistry;
    snapshot: () => RoutingSnapshot;
    nativeOwner: () => RouteOwner;
    isOwnerCurrent: (owner: RouteOwner, snapshot: RoutingSnapshot) => boolean;
    adapter: HostNavigationAdapter;
    deepLinks?: DeepLinkPolicy;
    maxPending?: number;
    timeoutMs?: number;
    closeTimeoutMs?: number;
    receiptLimit?: number;
    onBlocked?: (requestId: string, reason: BlockReason) => void;
    onHostError?: (error: unknown) => void;
}>;
export declare class MixedRouter {
    private readonly options;
    private readonly id;
    private sequence;
    private closed;
    private readonly pending;
    private readonly stack;
    private readonly receipts;
    private operations;
    private readonly releaseRegistry;
    constructor(options: MixedRouterOptions);
    private snapshot;
    navigate<T = unknown>(routeId: string, params: unknown, options: {
        owner: RouteOwner;
        signal?: AbortSignal;
        timeoutMs?: number;
    }): RouteTask<T>;
    fromDeepLink(event: {
        url: string;
        eventId: string;
        source: string;
    }, options: {
        owner: RouteOwner;
        signal?: AbortSignal;
        timeoutMs?: number;
    }): RouteTask;
    private sameGeneration;
    private gate;
    private evaluate;
    private enqueue;
    private settle;
    private end;
    resumePending(): void;
    resumeAfterLogin(requestId: string, previousGeneration: number): boolean;
    reply(requestId: string, sender: RouteOwner, value: unknown): boolean;
    /** Omitting sender is reserved for trusted host hardware-back dispatch. */
    back(sender?: RouteOwner): boolean;
    cancelOwner(owner: RouteOwner): void;
    inspect(): Readonly<{
        pending: readonly {
            requestId: string;
            routeId: string;
            state: string;
            blocked?: BlockReason;
        }[];
        stack: readonly string[];
    }>;
    flush(): Promise<void>;
    dispose(): void;
}
export declare function createMixedRouter(options: MixedRouterOptions): MixedRouter;
