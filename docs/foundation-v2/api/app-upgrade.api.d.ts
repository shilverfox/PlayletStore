// UpgradeGuide.d.ts
import React from "react";
import type { UpgradeController } from "./index.js";
/** Guidance only. Host must consult admission before download/import/mount; recovery is supplied by the host. */
export declare function UpgradeGuide({ client, onRecovery, }: {
    client: UpgradeController;
    onRecovery: () => void;
}): React.JSX.Element | null;

// index.d.ts
import type { Options as ConfigOptions, Snapshot as ConfigSnapshot } from "@foundation/config";
import type { Scope } from "@foundation/config/schema";
import type { Catalog, Policy, Target } from "./schema.js";
export { UpgradeError, catalog, upgradeDeclaration } from "./schema.js";
export type { Catalog, Target, Policy } from "./schema.js";
export type UpgradeSnapshot = Readonly<{
    phase: "checking" | "current" | "optional" | "mandatory" | "unavailable" | "disposed";
    revision: number;
    canEnterModules: boolean;
    promptVisible: boolean;
    policy: Policy | null;
    target: Target | null;
    reason: string | null;
    deferUntil: number | null;
    action: "idle" | "opening" | "opened" | "unsupported" | "failed" | "cancelled";
    errorCode: string | null;
}>;
/** Trusted native bridge resolves only after OS accepts the exact compiled target. It cannot attest installation. */
export type OpenAppStore = (request: Readonly<{
    protocolVersion: 1;
    target: Target;
    signal: AbortSignal;
}>) => Promise<Readonly<{
    opened: boolean;
}>>;
export type TrustedSource = Readonly<{
    scopeKey: string;
    snapshot(): ConfigSnapshot;
    subscribe(listener: (snapshot: ConfigSnapshot) => void): () => void;
    refresh(): Promise<ConfigSnapshot>;
}>;
export type ControllerOptions = {
    scope: Scope;
    source: TrustedSource;
    expectedScopeKey: string;
    catalog: Catalog;
    expectedHostAppId: string;
    host: Readonly<{
        appId: string;
        platform: Scope["platform"];
        hostVersion: string;
        buildId: string;
    }>;
    openAppStore?: OpenAppStore;
    now?: () => number;
    openTimeoutMs?: number;
    entryTimeoutMs?: number;
    deferMs?: number;
    signal?: AbortSignal;
};
export declare function createUpgradeController(input: ControllerOptions): Readonly<{
    snapshot: () => UpgradeSnapshot;
    subscribe(listener: () => void): () => boolean;
    canEnterModules(): boolean;
    dismiss(): void;
    defer(): void;
    cancelOpening: () => void;
    refresh(): Promise<Readonly<{
        phase: "checking" | "current" | "optional" | "mandatory" | "unavailable" | "disposed";
        revision: number;
        canEnterModules: boolean;
        promptVisible: boolean;
        policy: Policy | null;
        target: Target | null;
        reason: string | null;
        deferUntil: number | null;
        action: "idle" | "opening" | "opened" | "unsupported" | "failed" | "cancelled";
        errorCode: string | null;
    }>>;
    open(): Promise<Readonly<{
        phase: "checking" | "current" | "optional" | "mandatory" | "unavailable" | "disposed";
        revision: number;
        canEnterModules: boolean;
        promptVisible: boolean;
        policy: Policy | null;
        target: Target | null;
        reason: string | null;
        deferUntil: number | null;
        action: "idle" | "opening" | "opened" | "unsupported" | "failed" | "cancelled";
        errorCode: string | null;
    }>>;
    /** One dispatch, no automatic retry; caller must guard actual mount/healthy separately. Late physical results are discarded. */
    runModuleEntry<T>(work: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T>;
    dispose: () => void;
}>;
export type UpgradeController = ReturnType<typeof createUpgradeController>;
/** Normal production entry point: signed verifier and sealed native floor remain mandatory ConfigOptions injections. */
export declare function createAppUpgradeClient(input: Omit<ConfigOptions, "declaration"> & Omit<ControllerOptions, "scope" | "source" | "expectedScopeKey">): Promise<Readonly<{
    scopeKey: string;
    recoverTrusted(): Promise<Readonly<{
        phase: "checking" | "current" | "optional" | "mandatory" | "unavailable" | "disposed";
        revision: number;
        canEnterModules: boolean;
        promptVisible: boolean;
        policy: Policy | null;
        target: Target | null;
        reason: string | null;
        deferUntil: number | null;
        action: "idle" | "opening" | "opened" | "unsupported" | "failed" | "cancelled";
        errorCode: string | null;
    }>>;
    dispose(): void;
    snapshot: () => UpgradeSnapshot;
    subscribe: (listener: () => void) => () => boolean;
    canEnterModules: () => boolean;
    dismiss: () => void;
    defer: () => void;
    cancelOpening: () => void;
    refresh: () => Promise<Readonly<{
        phase: "checking" | "current" | "optional" | "mandatory" | "unavailable" | "disposed";
        revision: number;
        canEnterModules: boolean;
        promptVisible: boolean;
        policy: Policy | null;
        target: Target | null;
        reason: string | null;
        deferUntil: number | null;
        action: "idle" | "opening" | "opened" | "unsupported" | "failed" | "cancelled";
        errorCode: string | null;
    }>>;
    open: () => Promise<Readonly<{
        phase: "checking" | "current" | "optional" | "mandatory" | "unavailable" | "disposed";
        revision: number;
        canEnterModules: boolean;
        promptVisible: boolean;
        policy: Policy | null;
        target: Target | null;
        reason: string | null;
        deferUntil: number | null;
        action: "idle" | "opening" | "opened" | "unsupported" | "failed" | "cancelled";
        errorCode: string | null;
    }>>;
    runModuleEntry: <T>(work: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal) => Promise<T>;
}>>;

// native.d.ts
import type { Catalog } from "./schema.js";
import type { OpenAppStore } from "./index.js";
export type NativeAppStoreBinding = Readonly<{
    openAppStore(request: Readonly<{
        protocolVersion: 1;
        appId: string;
        binaryAppId: string;
        environment: string;
        platform: string;
        channel: string;
        targetId: string;
        uri: string;
    }>): Promise<unknown>;
}>;
/** Missing bridge stays unsupported. Host registers native compiled allowlist separately; this is not a Linking fallback. */
export declare function createNativeAppStoreOpener(binding: NativeAppStoreBinding | undefined, compiled: Catalog): OpenAppStore | undefined;

// schema.d.ts
import type { Declaration, Scope } from "@foundation/config/schema";
export declare class UpgradeError extends Error {
    readonly code: string;
    constructor(code: string);
}
export declare function fail(code: string): never;
export declare function checkCancellation(signal: AbortSignal, code: string): void;
export type Version = readonly [number, number, number];
export type Target = Readonly<{
    id: string;
    appId: string;
    binaryAppId: string;
    environment: Scope["environment"];
    channel: string;
    platform: Scope["platform"];
    distribution: "public" | "internal";
    label: string;
    uri: string;
}>;
export type Catalog = Readonly<{
    targets: readonly Target[];
    reasons: Readonly<Record<string, string>>;
}>;
export type Policy = Readonly<{
    minimumVersion: string;
    recommendedVersion: string;
    minimumBuild: number;
    recommendedBuild: number;
    targetId: string;
    reasonId: string;
}>;
export declare const version: (raw: unknown) => Version;
export declare function compareVersion(a: Version, b: Version): number;
export declare function buildNumber(raw: unknown): number;
export declare function catalog(raw: unknown): Catalog;
export declare function upgradeDeclaration(c: Catalog): Declaration;
export declare function policy(raw: unknown, c: Catalog, s: Pick<Scope, "appId" | "environment" | "channel" | "platform">): Policy;
export declare function policyFeatures(p: Policy): Readonly<Record<string, number | string>>;
export declare function featuresPolicy(f: Readonly<Record<string, unknown>>, c: Catalog, s: Pick<Scope, "appId" | "environment" | "channel" | "platform">): Policy;

// transport.d.ts
import type { Scope } from "@foundation/config/schema";
export type UpgradeHttp = (request: Readonly<{
    uri: string;
    headers: Readonly<Record<string, string>>;
    signal: AbortSignal;
}>) => Promise<Readonly<{
    status: number;
    body: unknown;
}>>;
export declare function createUpgradeTransport(options: {
    endpoint: string;
    credentialProvider: (scope: Scope, signal: AbortSignal) => Promise<string>;
    request: UpgradeHttp;
    allowLoopbackHttp?: boolean;
}): (input: {
    scope: Scope;
    signal: AbortSignal;
}) => Promise<unknown>;
