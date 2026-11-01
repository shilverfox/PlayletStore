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
    phase?: DebugFailurePhase;
    causeCode?: DebugFailureCauseCode;
};
export { DebugControllerError } from "./errors.js";
import type { DebugFailurePhase, DebugFailureCauseCode } from "./errors.js";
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
declare const phases: readonly ["session-prepare", "session-fetch", "session-validate", "cleanup", "module-register", "artifact-fetch", "artifact-validate", "install", "prepare", "execute", "confirm"];
declare const causes: readonly ["scope-timeout", "scope-cancelled", "scope-disposed", "network-cancelled", "network-timeout", "network-tls", "network-connection", "network-http", "network-parse", "network-auth", "network-invalid-request", "network-v3-busy", "network-v3-cancellation-backlog", "network-v3-cancelled", "network-v3-capability-timeout", "network-v3-control-session-forbidden", "network-v3-credential-mode", "network-v3-digest", "network-v3-disposed", "network-v3-download-reply", "network-v3-headers", "network-v3-limits", "network-v3-multipart", "network-v3-native", "network-v3-owner-session", "network-v3-picker-options", "network-v3-picker-reply", "network-v3-response", "network-v3-scope", "network-v3-stale-delivery", "network-v3-stale-runtime", "network-v3-transfer-handle", "network-v3-transfer-size", "network-v3-unavailable", "network-v3-unicode", "network-v3-upload-reply", "network-v3-url", "E_DEBUG_CALLER_REALM", "E_DEBUG_CONFIGURATION", "E_DEBUG_MODULE_IDENTITY", "E_DEBUG_MODULE_UNDECLARED", "E_DEBUG_NAMESPACE", "E_DEBUG_NO_EXECUTION", "E_DEBUG_NO_LAUNCH", "E_DEBUG_ORIGIN", "E_DEBUG_RECEIPT", "E_DEBUG_RENDER_FAILED", "E_DEBUG_RESPONSE", "E_DEBUG_SCRIPT_OWNER", "E_DEBUG_SESSION", "E_DEBUG_TRANSFER_OWNER", "E_DEBUG_TRANSFER_RECEIPT", "E_DEBUG_UNREGISTERED_FETCH", "E_DEBUG_V3_REQUIRED", "E_DEBUG_UNAVAILABLE", "E_NATIVE", "E_SESSION_UNAVAILABLE", "E_STALE_FENCE", "E_IDENTITY_RETIRED", "E_RESOURCE_RETIRED", "E_CANCELLED", "E_DISPOSED", "E_INVALID_REQUEST", "E_BUSY", "E_DUPLICATE", "E_NOT_INTERNAL"];
export type DebugFailurePhase = (typeof phases)[number];
export type DebugFailureCauseCode = (typeof causes)[number];
export declare class DebugControllerError extends Error {
    readonly code: string;
    readonly phase?: DebugFailurePhase;
    readonly causeCode?: DebugFailureCauseCode;
    constructor(code: string, diagnostic?: {
        phase?: string | undefined;
        causeCode?: string | undefined;
    });
}
export {};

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
