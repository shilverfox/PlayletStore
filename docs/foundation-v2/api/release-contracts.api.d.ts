// index.d.ts
export { ReleaseError } from "./validation.js";
/** Pure release journal contracts shared by native Boot and release orchestration. */
export type LaunchTicket = {
    id: string;
    releaseId: string;
    generation: number;
    revision: number;
    realmId: string;
    moduleIds: string[];
};
export type PolicyCancellation = {
    scopeKey: string;
    releaseId: string;
    id: string;
    generation: number;
    bootId: string;
    status: "pending" | "acknowledged";
};
export type PolicyCancellationAuthority = {
    scopeKey: string;
    read(): Promise<PolicyCancellation | null>;
    ack(proof: PolicyCancellation): Promise<void>;
};
export type HealthCommit = {
    kind: "healthy";
    scopeKey: string;
    releaseId: string;
    id: string;
    generation: number;
    bootId: string;
    status: "pending" | "acknowledged";
};
export type HealthCommitAuthority = {
    scopeKey: string;
    prepare(ticket: LaunchTicket): Promise<void>;
    read(): Promise<HealthCommit | null>;
    ack(proof: HealthCommit): Promise<void>;
};
export declare function validateHealthCommit(value: HealthCommit): void;
/** A native, durable outcome for one exact attempt. Never inferred from a
 * release's aggregate failure count or a caller's negative boolean. */
export type FailureCommit = Omit<HealthCommit, "kind"> & {
    kind: "failed";
};
export type FailureCommitAuthority = {
    scopeKey: string;
    prepare(ticket: LaunchTicket): Promise<void>;
    read(): Promise<FailureCommit | null>;
    ack(proof: FailureCommit): Promise<void>;
};
export declare function validateFailureCommit(value: FailureCommit): void;

// validation.d.ts
export declare class ReleaseError extends Error {
    readonly code: string;
    constructor(code: string);
}
export declare function fail(code: string): never;
export declare function object(value: any, required: string[], optional?: string[]): void;
