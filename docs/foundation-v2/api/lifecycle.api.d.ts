import { ModuleScope, type ScopeIdentity } from "@foundation/core";
export type LifecycleState = Readonly<{
    schemaVersion: 1;
    processId: string;
    realmId: string;
    sequence: number;
    appState: "foreground" | "background" | "inactive";
    event: "snapshot" | "foreground" | "background" | "inactive" | "lowMemory" | "reload";
    timestamp: number;
}>;
export type NativeLifecycleBinding = {
    getSnapshot(input: {
        protocolVersion: 1;
    }): Promise<unknown>;
};
export type LifecycleEvents = {
    addListener(name: "FoundationLifecycle", listener: (event: unknown) => void): {
        remove(): void;
    };
};
export type LifecycleObservation = Readonly<{
    kind: "state";
    state: LifecycleState;
} | {
    kind: "terminal";
    reason: "disposed" | "invalid-event" | "buffer-overflow" | "startup-failed" | "reload";
}>;
export type ResourcePolicy = Partial<Record<"background" | "lowMemory" | "hidden", boolean>>;
export declare class LifecycleCoordinator {
    private observers;
    private terminal?;
    subscribe(listener: (value: LifecycleObservation) => void): () => void;
    private publish;
    private subscription;
    private startPromise?;
    private closed;
    private state?;
    private buffered;
    private pendingEvents;
    private processing;
    private scopes;
    private readonly snapshot;
    private readonly events;
    constructor(binding: NativeLifecycleBinding, events: LifecycleEvents);
    get current(): Readonly<{
        schemaVersion: 1;
        processId: string;
        realmId: string;
        sequence: number;
        appState: "foreground" | "background" | "inactive";
        event: "snapshot" | "foreground" | "background" | "inactive" | "lowMemory" | "reload";
        timestamp: number;
    }> | undefined;
    start(): Promise<void>;
    private publishInitial;
    private accept;
    private drainEvents;
    private acceptOne;
    createScope(identity: ScopeIdentity, pageId?: string): Readonly<{
        scope: ModuleScope;
        setVisible: (visible: boolean) => void;
        register: (release: () => void, policy?: ResourcePolicy) => () => void;
        dispose: () => unknown[];
    }>;
    dispose(): void;
    private finish;
}
