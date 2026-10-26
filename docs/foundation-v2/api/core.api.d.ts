export type ScopeErrorCode = "cancelled" | "timeout" | "disposed";
export declare class ScopeError extends Error {
    readonly code: ScopeErrorCode;
    constructor(code: ScopeErrorCode);
}
export type ScopeIdentity = {
    moduleId: string;
    sessionId: string;
};
export declare class ModuleScope {
    readonly identity: Readonly<ScopeIdentity>;
    private readonly controller;
    private resources;
    get signal(): AbortSignal;
    constructor(identity: ScopeIdentity);
    /** Register an idempotent release function. Registration after disposal releases immediately. */
    add(release: () => void): () => void;
    dispose(): unknown[];
    run<T>(work: (signal: AbortSignal) => T | Promise<T>, options?: {
        timeoutMs?: number;
        signal?: AbortSignal;
    }): Promise<T>;
}
export declare class TypedEventBus<Events extends object> {
    private listeners;
    subscribe<K extends keyof Events>(scope: ModuleScope, event: K, listener: (payload: Events[K]) => void): () => void;
    /** Delivery isolates listener errors so one module cannot prevent other deliveries. */
    emit<K extends keyof Events>(event: K, payload: Events[K]): unknown[];
}
export type InitializationTask = {
    id: string;
    dependencies?: readonly string[];
    required: boolean;
    timeoutMs: number;
    run: (signal: AbortSignal) => void | Promise<void>;
};
export type InitializationResult = {
    status: "ready" | "degraded" | "blocked";
    tasks: Record<string, {
        status: "succeeded" | "failed" | "skipped";
        error?: unknown;
    }>;
};
/** Validate whole graph before effects; sequential execution keeps initialization ordering deterministic. */
export declare function initialize(tasks: readonly InitializationTask[], scope: ModuleScope): Promise<InitializationResult>;
