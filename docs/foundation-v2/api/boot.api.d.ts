import { type FailureCommitAuthority, type HealthCommitAuthority } from "@foundation/release-contracts";
import type { PolicyCancellationAuthority } from "@foundation/release-contracts";
export type BootState = {
    schemaVersion: 1;
    revision: number;
    bootId: string;
    hostFailures: number;
    hostPending: boolean;
    recoveryRequired: boolean;
    blockedReleaseIds: string[];
    reason: "normal" | "incomplete-startup" | "storage-unavailable";
};
export type ReleaseAttempt = {
    releaseId: string;
    id: string;
    generation: number;
};
export interface NativeBootBinding {
    prepareReleaseHealth?(bootId: string, releaseId: string, id: string, generation: number, scopeKey: string): Promise<BootState>;
    getReleaseHealth?(bootId: string, scopeKey: string): Promise<unknown>;
    ackReleaseHealth?(bootId: string, scopeKey: string, releaseId: string, id: string, generation: number, originBootId: string): Promise<BootState>;
    prepareReleaseFailure?(bootId: string, releaseId: string, id: string, generation: number, scopeKey: string): Promise<BootState>;
    getReleaseFailure?(bootId: string, scopeKey: string): Promise<unknown>;
    ackReleaseFailure?(bootId: string, scopeKey: string, releaseId: string, id: string, generation: number, originBootId: string): Promise<BootState>;
    getState(): Promise<BootState>;
    markHostReady(bootId: string): Promise<BootState>;
    beginRelease(bootId: string, releaseId: string, launchId: string, generation: number): Promise<BootState>;
    beginReleaseScoped?(bootId: string, releaseId: string, id: string, generation: number, scopeKey: string): Promise<BootState>;
    getPolicyCancellation?(bootId: string, scopeKey: string): Promise<unknown>;
    ackPolicyCancellation?(bootId: string, scopeKey: string, releaseId: string, id: string, generation: number, originBootId: string): Promise<BootState>;
    cancelRelease?(bootId: string, releaseId: string, launchId: string, generation: number): Promise<BootState>;
    markRelease(bootId: string, releaseId: string, launchId: string, generation: number, healthy: boolean): Promise<BootState>;
}
export declare class BootError extends Error {
    readonly code: string;
    constructor(code: string);
}
/** Native ledger is the authority. No JS storage/count fallback on failure. */
export declare function createNativeBoot(binding: NativeBootBinding): {
    attach: () => Promise<BootState>;
    markHostReady: () => Promise<BootState>;
    beginRelease: (ticket: ReleaseAttempt) => Promise<BootState>;
    healthAuthority: (scopeKey: string) => HealthCommitAuthority;
    failureAuthority: (scopeKey: string) => FailureCommitAuthority;
    policyAuthority: (scopeKey: string) => PolicyCancellationAuthority;
    beginReleaseScoped: (ticket: ReleaseAttempt, scopeKey: string) => Promise<BootState>;
    cancelRelease: (ticket: ReleaseAttempt) => Promise<BootState>;
    markRelease: (ticket: ReleaseAttempt, healthy: boolean) => Promise<BootState>;
};
