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

// validation.d.ts
export declare class ReleaseError extends Error {
    readonly code: string;
    constructor(code: string);
}
export declare function fail(code: string): never;
export declare function object(value: any, required: string[], optional?: string[]): void;
