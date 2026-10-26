// index.d.ts
import type { ModuleScope } from "@foundation/core";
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
