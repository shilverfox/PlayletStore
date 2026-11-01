// debug-controller.d.ts
import { ModuleScope } from "@foundation/core";
import { validateDebugSession } from "./index.js";
import type { DebugSession } from "./index.js";
import type { SignedArtifact, ArtifactManifest } from "@foundation/module-runtime";
export type DebugState = {
    generation: number;
    status: "idle" | "resolving" | "installing" | "executing" | "active" | "expired" | "closed" | "error" | "reload-required";
    sessionId?: string;
    moduleId?: string;
    expiresAt?: number;
    errorCode?: string;
};
export { DebugControllerError } from "./errors.js";
type DebugExecutionContext = {
    session: DebugSession;
    namespace: string;
    manifest: ArtifactManifest;
    signal: AbortSignal;
};
export interface DebugControllerOptions {
    /** Host-owned durable metadata hooks. No session/artifact bytes may be fetched
     * or executed until the corresponding exact identity binding is durable. */
    identityOwnership?: {
        beforeResolve(signal: AbortSignal): Promise<void>;
        beforeInstall(session: DebugSession, namespace: string, signal: AbortSignal): Promise<void>;
        beforeExecute(session: DebugSession, namespace: string, signal: AbortSignal): Promise<void>;
    };
    host: Parameters<typeof validateDebugSession>[1];
    trustedSessionOrigins: readonly string[];
    trustedArtifactOrigins: readonly string[];
    allowHttp?: boolean;
    owner: ModuleScope;
    scheme?: string;
    requestTimeoutMs?: number;
    /** Must refuse redirects before transmitting credentials to another origin. */
    fetchJson: (url: string, signal: AbortSignal) => Promise<{
        url: string;
        value: unknown;
    }>;
    artifactBaseUrl: (session: DebugSession, manifest: ArtifactManifest) => string;
    install: (artifact: SignedArtifact, baseUrl: string, options: {
        signal: AbortSignal;
        debugSessionId: string;
    }) => Promise<string>;
    /** Prepare verified local content without executing module code. Cancellation
     * must settle any real pending preparation before this callback returns. */
    prepareExecution?: (context: DebugExecutionContext) => Promise<void>;
    /** Only script execution and its actual ready acknowledgement use the execution budget. */
    execute: (context: DebugExecutionContext) => Promise<void>;
    /** Persist health only after the real execution acknowledgement. */
    confirmExecution?: (context: DebugExecutionContext) => Promise<void>;
    cleanup: (namespace: string) => Promise<void>;
    reload: (reason: "exit" | "expired" | "failed") => Promise<void>;
    now?: () => number;
}
/** Shared scan/paste controller. No URLs, token values or underlying transport errors escape diagnostics. */
export declare class DebugSessionController {
    private options;
    private state;
    private pending;
    private active;
    private session;
    private namespace;
    private executed;
    private flight;
    private flightLink;
    private activeLink;
    private closing;
    private expiry;
    private mutationQueue;
    constructor(options: DebugControllerOptions);
    snapshot(): Readonly<DebugState>;
    private mutate;
    private now;
    private url;
    private assertCurrent;
    private fetch;
    open(link: string): Promise<Readonly<DebugState>>;
    private run;
    close(reason?: "exit" | "expired" | "failed"): Promise<void>;
    private performClose;
}

// errors.d.ts
export declare class DebugControllerError extends Error {
    readonly code: string;
    constructor(code: string);
}

// index.d.ts
export type DebugSession = {
    schemaVersion: 1;
    sessionId: string;
    mode: "bundle" | "dev-server";
    appId: string;
    moduleId: string;
    platform: "android" | "ios" | "harmony";
    runtimeId: string;
    sdkVersionRange: string;
    expiresAt: number;
    entryRoute: string;
    artifactManifestUrl?: string;
    devServerUrl?: string;
};
export declare function parseDebugLink(value: string, options: {
    enabled: boolean;
    scheme?: string | undefined;
}): string;
export declare function createDebugLink(sessionUrl: string, scheme?: string): string;
export declare function validateDebugSession(input: unknown, host: {
    appId: string;
    platform: string;
    runtimeId: string;
    sdkVersion: string;
    enabled: boolean;
}, now?: number): DebugSession;
