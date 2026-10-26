import { ModuleScope } from "@foundation/core";
export type CallEnvelope<T> = {
    protocolVersion: 1;
    requestId: string;
    moduleId: string;
    sessionId: string;
    capability: string;
    payload: T;
};
export type Capability = {
    name: string;
    protocolVersions: readonly number[];
};
export declare class FoundationClient {
    readonly scope: ModuleScope;
    private capabilities;
    constructor(scope: ModuleScope, capabilities: readonly Capability[]);
    supports(capability: string, protocolVersion?: number): boolean;
    call<Input, Output>(capability: string, payload: Input, transport: (request: CallEnvelope<Input>, signal: AbortSignal) => Promise<Output>, options: {
        timeoutMs: number;
        signal?: AbortSignal;
    }): Promise<Output>;
}
