import type { Declaration, Scope } from "@foundation/config/schema";
import type { Snapshot as ConfigSnapshot } from "@foundation/config";
/** A trusted ConfigClient, never an unsigned remote policy adapter. */
export type PolicySource = Readonly<{
    scopeKey: string;
    snapshot(): ConfigSnapshot;
    subscribe(listener: (snapshot: ConfigSnapshot) => void): () => void;
}>;
declare const permitBrand: unique symbol;
declare const leaseBrand: unique symbol;
export type EntryPermit = Readonly<{
    [permitBrand]: true;
}>;
export type MountLease = Readonly<{
    [leaseBrand]: true;
}>;
export type EntryKind = "route" | "release" | "debug" | "static";
export type Reason = "enabled" | "policy-disabled" | "policy-unavailable" | "scope-mismatch" | "policy-regression" | "cancelled" | "timeout" | "disposed" | "released";
export type LeaseSnapshot = Readonly<{
    phase: "reserved" | "running" | "restart-required" | "revoked" | "released";
    reason: Reason;
    moduleIds: readonly string[];
    kind: EntryKind;
    generation: number;
    admittedRevision: number;
    currentRevision: number;
}>;
export type GateSnapshot = Readonly<{
    scopeKey: string;
    generation: number;
    epoch: number;
    closed: boolean;
    reason: Reason;
    revision: number;
    disabledModules: readonly string[];
    protectedModules: readonly string[];
    restartRequiredModules: readonly string[];
    pending: number;
    leased: number;
    inFlightWork: number;
}>;
export type Options = Readonly<{
    scope: Scope;
    declaration: Declaration;
    source: PolicySource;
    /** Host session/account/environment generation; immutable for this gate. */
    generation: number;
    signal: AbortSignal;
    digest: (text: string) => Promise<string>;
    now?: () => number;
    initTimeoutMs?: number;
    entryTimeoutMs?: number;
    maxPending?: number;
    maxLeases?: number;
    maxWork?: number;
}>;
export declare class ModulePolicyError extends Error {
    readonly code: string;
    constructor(code: string);
}
/**
 * Policy admission only. The host must guard its actual render/health boundary,
 * release resources and reload a realm whose remote JavaScript already ran.
 */
export declare function createModulePolicyGate(input: Options): Promise<Readonly<{
    scopeKey: string;
    generation: number;
    begin(ids: readonly string[], options: Readonly<{
        kind: EntryKind;
        generation: number;
        signal?: AbortSignal;
    }>): EntryPermit;
    checkpoint(permit: EntryPermit): void;
    run<T>(permit: EntryPermit, work: (signal: AbortSignal) => Promise<T>): Promise<T>;
    cancel(permit: EntryPermit): void;
    reserveMount(permit: EntryPermit): MountLease;
    canRender(lease: MountLease): boolean;
    confirmMounted(lease: MountLease): void;
    leaseSnapshot(lease: MountLease): LeaseSnapshot;
    release(lease: MountLease): void;
    snapshot(): GateSnapshot;
    subscribe(listener: (value: GateSnapshot) => void): () => void;
    dispose: () => void;
}>>;
export type ModulePolicyGate = Awaited<ReturnType<typeof createModulePolicyGate>>;
export {};
