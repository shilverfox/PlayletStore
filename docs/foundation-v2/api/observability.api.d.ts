// diagnostics.d.ts
/** Bounded diagnostic metadata. Messages, URLs, registers and memory are excluded. */
export type DiagnosticPlatform = "android" | "ios" | "harmony";
export type NativeFrame = Readonly<{
    assetId: string;
    arch: "arm64" | "arm64e" | "arm" | "x86_64" | "x86";
    nativeBuildId: string;
    relativeAddress: string;
}>;
export type ManagedFrame = Readonly<{
    className: string;
    methodName: string;
    fileName?: string;
    line: number;
}>;
export type JsFrame = Readonly<{
    assetId: string;
    bundleSha256: string;
    line: number;
    column: number;
}>;
export type JsCrashDiagnostic = Readonly<{
    kind: "js-crash";
    platform: DiagnosticPlatform;
    moduleId: string;
    buildId: string;
    frames: readonly JsFrame[];
    errorCode?: string;
}>;
export type NativeDiagnostic = Readonly<{
    kind: "native-crash" | "app-hang" | "anr";
    platform: DiagnosticPlatform;
    moduleId: string;
    buildId: string;
    reportId: string;
    source: "android-exit-info" | "android-java-exception" | "android-ui-watchdog" | "ios-metrickit" | "ios-plcrashreporter" | "harmony-hiappevent";
    frames: readonly NativeFrame[];
    managedFrames?: readonly ManagedFrame[];
    framesUnavailable?: "os-no-stack" | "unsupported-os" | "managed-only";
    durationMs?: number;
    capturedAt?: number;
    exceptionType?: string;
}>;
export type PerformanceDiagnostic = Readonly<{
    kind: "performance";
    metric: string;
    value: number;
    unit: "ms" | "bytes" | "count" | "ratio";
}>;
export type Diagnostic = JsCrashDiagnostic | NativeDiagnostic | PerformanceDiagnostic;
export declare class DiagnosticPayloadError extends Error {
    readonly code = "invalid-diagnostic";
    constructor();
}
/** Copy only data properties; never invoke a caller getter or retain mutable frames. */
export declare function validateDiagnostic(value: unknown): Diagnostic;

// index.d.ts
import type { ModuleScope } from "@foundation/core";
import { type Diagnostic } from "./diagnostics.js";
export * from "./diagnostics.js";
export type Level = "debug" | "info" | "warn" | "error" | "critical";
export type Context = {
    appId: string;
    hostVersion: string;
    runtimeId: string;
    releaseId: string;
    buildId: string;
};
export type EventInput = {
    level: Level;
    event: string;
    moduleId?: string;
    sessionId?: string;
    requestId?: string;
    data?: unknown;
    diagnostic?: Diagnostic;
};
export type Entry = Context & Omit<EventInput, "data"> & {
    id: string;
    time: number;
    data: unknown;
};
export type Batch = {
    schemaVersion: 1;
    id: string;
    entries: Entry[];
};
export interface Storage {
    read(): Promise<string | null>;
    writeAtomic(value: string): Promise<void>;
}
export interface Sink {
    send(batch: Batch, signal: AbortSignal): Promise<{
        ack: string;
    }>;
}
export declare class DiagnosticError extends Error {
    readonly code: string;
    constructor(code: string);
}
/** Free-form strings are deliberately redacted, including URLs and error messages. */
export declare function redact(input: unknown): unknown;
export type Options = {
    context: Context;
    storage: Storage;
    sink: Sink;
    id: () => string;
    owner?: ModuleScope | undefined;
    now?: () => number;
    random?: () => number;
    sampleRate?: number;
    maxEvents?: number;
    maxBytes?: number;
    maxEventBytes?: number;
    batchSize?: number;
    uploadTimeoutMs?: number;
};
export declare class Observability {
    private options;
    private state;
    private queue;
    private flight;
    private controller;
    private epoch;
    private closed;
    private cleaning;
    private producerPending;
    private maxEvents;
    private maxBytes;
    private eventBytes;
    private batchSize;
    private timeout;
    private rate;
    private constructor();
    static create(options: Options): Promise<Observability>;
    private restore;
    private serialize;
    private commit;
    private uniqueId;
    private sizeWithBatch;
    record(input: EventInput): Promise<{
        status: "accepted" | "sampled" | "capacity";
        evicted: number;
    }>;
    flush(): Promise<"acked" | "empty" | "retained">;
    /** Call before starting the next account. Failure rejects and must be retried. */
    clearAccount(): Promise<void>;
    diagnostics(limit?: number): Entry[];
    snapshot(): {
        events: number;
        bytes: number;
        pendingBatch: string | null;
        closed: boolean;
    };
    dispose(): void;
}

// js-errors.d.ts
import { type JsCrashDiagnostic, type DiagnosticPlatform } from "./diagnostics.js";
import type { Observability } from "./index.js";
export type JsErrorHandler = (this: unknown, ...args: unknown[]) => unknown;
export interface JsErrorUtilities {
    getGlobalHandler(): JsErrorHandler;
    setGlobalHandler(handler: JsErrorHandler): void;
}
/** Only host-registered URLs become frame identities. Unknown URLs and messages
 * are discarded; no URL, query, function name or free-form stack is persisted.
 * Hermes bytecode-offset-only stacks need a host-specific resolver instead.
 */
export declare function createJsStackResolver(options: {
    platform: DiagnosticPlatform;
    moduleId: string;
    buildId: string;
    assets: readonly {
        sourceUrl: string;
        assetId: string;
        bundleSha256: string;
    }[];
}): (error: unknown) => JsCrashDiagnostic | null;
/** Explicit host opt-in. Installing this adapter never changes the original outcome. */
export declare function installJsErrorCapture(options: {
    enabled?: boolean;
    utilities: JsErrorUtilities;
    client: Observability;
    resolveDiagnostic: (error: unknown) => JsCrashDiagnostic | null;
}): {
    status: "disabled";
    dispose: () => boolean;
} | {
    status: "installed";
    dispose(): boolean;
};

// native-diagnostics.d.ts
import { type NativeDiagnostic } from "./diagnostics.js";
import { type Context, type Sink } from "./index.js";
export interface NativeDiagnosticsBridge {
    getStatus(): Promise<string>;
    readPending(limit: number): Promise<string>;
    acknowledge(reportId: string): Promise<string>;
    clear(): Promise<string>;
}
export type NativeDiagnosticReport = Readonly<{
    context: Readonly<Context>;
    diagnostic: NativeDiagnostic;
}>;
export type NativeDiagnosticsStatus = Readonly<{
    protocolVersion: 1;
    platform: "android" | "ios" | "harmony";
    enabled: boolean;
    sources: readonly Readonly<{
        source: string;
        available: boolean;
        reason?: string;
    }>[];
    association?: Readonly<{
        rejectedReason: "not-associated";
        rejectedCount: number;
    }>;
}>;
/** Native storage remains the durable outbox until the receiving service acknowledges.
 * Stable batch/entry IDs make a lost HTTP response safe to retry. Original build context
 * is used directly; an old crash is never attributed to the currently running binary.
 */
export declare function createNativeDiagnosticsTransport(options: {
    enabled?: boolean;
    binding: NativeDiagnosticsBridge;
    sink: Sink;
    operationTimeoutMs?: number;
}): {
    getStatus(): Promise<NativeDiagnosticsStatus>;
    drain(limit?: number): Promise<{
        sent: number;
        acknowledged: number;
    }>;
    clear(): Promise<number>;
    dispose(): void;
};

// native-storage.d.ts
import type { ModuleScope } from "@foundation/core";
import { Observability, type Options, type Storage } from "./index.js";
export interface NativeDiagnosticsFiles {
    acquireModuleLock(name: string, timeoutMs: number): Promise<string>;
    releaseModuleLock(token: string): Promise<void>;
    readText(path: string): Promise<string | null>;
    writeTextAtomic(path: string, text: string): Promise<void>;
}
export type NativeStorageOptions = {
    namespace: string;
    maxBytes?: number;
    lockTimeoutMs?: number;
    owner?: ModuleScope | undefined;
    onDisposeError?: (error: unknown) => void;
};
/** Match native UTF-8 encoding; malformed surrogate strings are rejected. */
export declare function utf8Bytes(text: string): number;
export declare class NativeDiagnosticsStorage implements Storage {
    readonly path: string;
    private binding;
    private token;
    private maxBytes;
    private queue;
    private closing;
    private disposal;
    private constructor();
    static open(binding: NativeDiagnosticsFiles, options: NativeStorageOptions): Promise<NativeDiagnosticsStorage>;
    private check;
    private enqueue;
    read(): Promise<string | null>;
    writeAtomic(value: string): Promise<void>;
    dispose(): Promise<void>;
}
/** Factory owns cleanup even when core schema restoration fails after native lock acquisition. */
export declare function createNativeObservability(options: Omit<Options, "storage"> & {
    binding: NativeDiagnosticsFiles;
    storageOptions: NativeStorageOptions;
}): Promise<{
    client: Observability;
    storage: NativeDiagnosticsStorage;
    dispose: () => Promise<void>;
}>;
