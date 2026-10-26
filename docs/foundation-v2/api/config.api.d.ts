// index.d.ts
import type { Declaration, Scope, SignedConfig, Configuration } from "./schema.js";
export { ConfigError, canonical, declaration, configuration, } from "./schema.js";
export type { Scope, Declaration, Configuration, SignedConfig, Payload, Feature, } from "./schema.js";
export type ConfigRecoveryFloor = Readonly<{
    version: number;
    revision: number;
}>;
export type ConfigStore = {
    read(key: string, signal: AbortSignal): Promise<unknown | null>;
    /** Explicit online recovery capability; never derived from the configuration file. */
    readRecoveryFloor?(key: string, signal: AbortSignal): Promise<ConfigRecoveryFloor>;
    recoverTrusted?(key: string, expectedFloor: ConfigRecoveryFloor, next: Readonly<{
        body: string;
        seal: string;
    }>, signal: AbortSignal): Promise<boolean>;
    /** Atomic CAS under an OS/process lock. Record + seal commit together; must be bounded and cancellation-aware. */
    compareAndSwap(key: string, expectedVersion: number, next: Readonly<{
        body: string;
        seal: string;
    }>, signal: AbortSignal): Promise<boolean>;
};
export type ConfigIntegrity = {
    seal(scopeKey: string, body: string): Promise<string>;
    verify(scopeKey: string, body: string, tag: string): Promise<boolean>;
};
export type Snapshot = Readonly<{
    status: "defaults" | "fresh" | "cached" | "expired" | "rejected" | "storage-error";
    revision: number;
    features: Configuration["features"];
    disabledModules: readonly string[];
    scope: Scope;
    expiresAt: number | null;
}>;
export type Options = {
    scope: Scope;
    declaration: Declaration;
    trustedKeyIds: readonly string[];
    digest: (text: string) => Promise<string>;
    verifier: {
        verify(input: Readonly<{
            payload: string;
            signature: SignedConfig["signature"];
        }>): Promise<boolean>;
    };
    integrity: ConfigIntegrity;
    store: ConfigStore;
    transport: (input: Readonly<{
        scope: Scope;
        signal: AbortSignal;
    }>) => Promise<unknown>;
    now?: () => number;
    maxTtlMs?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
};
export declare function createConfigClient(input: Options): Promise<{
    scopeKey: string;
    snapshot: () => Snapshot;
    isModuleEnabled(moduleId: string): boolean;
    subscribe(listener: (value: Snapshot) => void): () => void;
    refresh(options?: {
        signal?: AbortSignal;
    }): Promise<Snapshot>;
    /** Host-initiated only: fetch a fresh independently verified online policy; never auto-repair on refresh. */
    recoverTrusted(options?: {
        signal?: AbortSignal;
    }): Promise<Snapshot>;
    dispose(): void;
}>;

// native-storage.d.ts
import type { ConfigIntegrity, ConfigStore } from "./index.js";
export type NativeConfigFiles = {
    acquireModuleLock(name: string, timeoutMs: number): Promise<string>;
    releaseModuleLock(token: string): Promise<void>;
    readText(path: string): Promise<string | null>;
    writeTextAtomic(path: string, text: string): Promise<void>;
};
/** Trusted secure-store provider; namespace MUST include both full scopeKey and installationId. */
export type ConfigEnrollment = {
    isEnrolled(scopeKey: string, installationId: string): Promise<boolean>;
    enroll(scopeKey: string, installationId: string): Promise<void>;
};
export type ConfigWatermark = Readonly<{
    version: number;
    revision: number;
}>;
/** Secure-store CAS, always called under the configuration OS lock. Never reset/downshift a used floor. */
export type ConfigWatermarkProvider = {
    read(scopeKey: string, installationId: string): Promise<ConfigWatermark | null>;
    advance(scopeKey: string, installationId: string, expected: ConfigWatermark | null, next: ConfigWatermark): Promise<boolean>;
};
export type NativeConfigStoreOptions = {
    integrity: ConfigIntegrity;
    installationId: string;
    enrollment: ConfigEnrollment;
    watermark: ConfigWatermarkProvider;
    /** Optional precomputed full scope/declaration digest; otherwise first operation pins it. */
    scopeKey?: string;
    maxBytes?: number;
    lockTimeoutMs?: number;
    operationTimeoutMs?: number;
    maxConcurrent?: number;
    /** Must use the same trusted wall clock as the client; defaults to Date.now. */
    now?: () => number;
};
/** Host-owned adapter. NativeFiles provides sandboxed atomic writes and process/OS locks. */
export declare class NativeConfigStore implements ConfigStore {
    private key;
    private closed;
    private readonly lifetime;
    private readonly pending;
    private readonly cleanupErrors;
    private readonly maxBytes;
    private readonly lockTimeoutMs;
    private readonly operationTimeoutMs;
    private readonly maxConcurrent;
    private highestVersion;
    private highestRevision;
    private readonly files;
    private readonly options;
    private readonly installationId;
    private readonly enrollment;
    private readonly watermark;
    private readonly now;
    constructor(files: NativeConfigFiles, options: NativeConfigStoreOptions);
    private pin;
    private decode;
    private run;
    private observe;
    private enrolled;
    private floor;
    private consistent;
    read(key: string, signal: AbortSignal): Promise<unknown | null>;
    compareAndSwap(key: string, expectedVersion: number, next: Readonly<{
        body: string;
        seal: string;
    }>, signal: AbortSignal): Promise<boolean>;
    readRecoveryFloor(key: string, signal: AbortSignal): Promise<ConfigWatermark>;
    recoverTrusted(key: string, expectedFloor: ConfigWatermark, next: Readonly<{
        body: string;
        seal: string;
    }>, signal: AbortSignal): Promise<boolean>;
    dispose(): Promise<void>;
}
export declare function createNativeConfigStore(files: NativeConfigFiles, options: NativeConfigStoreOptions): NativeConfigStore;

// schema.d.ts
export type Scope = Readonly<{
    appId: string;
    environment: "development" | "staging" | "production";
    channel: string;
    platform: "android" | "ios" | "harmony";
    runtimeId: string;
    audienceId: string;
}>;
export type Feature = Readonly<{
    type: "boolean";
    default: boolean;
} | {
    type: "number";
    default: number;
    min: number;
    max: number;
} | {
    type: "string";
    default: string;
    values: readonly string[];
}>;
export type Declaration = Readonly<{
    features: Readonly<Record<string, Feature>>;
    modules: readonly string[];
    protectedModules: readonly string[];
}>;
export type Configuration = Readonly<{
    features: Readonly<Record<string, boolean | number | string>>;
    disabledModules: readonly string[];
    disableMode: "new-entry-and-next-restart";
}>;
export type Payload = Scope & Readonly<{
    schemaVersion: 1;
    declarationSha256: string;
    revision: number;
    issuedAt: number;
    expiresAt: number;
    config: Configuration;
}>;
export type SignedConfig = Readonly<{
    payload: Payload;
    signature: Readonly<{
        algorithm: "ecdsa-p256-sha256";
        keyId: string;
        value: string;
    }>;
}>;
export declare class ConfigError extends Error {
    readonly code: string;
    constructor(code: string);
}
export declare function fail(code: string): never;
export declare function record(value: unknown, required: readonly string[], optional?: readonly string[]): Record<string, unknown>;
export declare function identifier(value: unknown): string;
/** Runtime ABI digest IDs use colons; ordinary identifiers remain unchanged. */
export declare function runtimeIdentifier(value: unknown): string;
export declare function integer(value: unknown, min?: number, max?: number): number;
export declare function declaration(value: unknown): Declaration;
export declare function configuration(value: unknown, d: Declaration, fillDefaults?: boolean): Configuration;
export declare function scope(value: unknown): Scope;
export declare function canonical(value: unknown): string;
export declare function envelope(value: unknown, d: Declaration, expected: Scope, declarationSha256: string, maxTtlMs: number, now: number, allowExpired?: boolean): SignedConfig;
