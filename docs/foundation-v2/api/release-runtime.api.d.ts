// health-commit.d.ts
/** Legacy source entry forwards to the one public journal contract implementation. */
export { validateHealthCommit, type HealthCommit, type HealthCommitAuthority } from "@foundation/release-contracts";

// health-outbox.d.ts
import { type Scope } from "./validator.js";
import { type HealthCommit } from "./health-commit.js";
import { type FailureCommit } from "@foundation/release-contracts";
import type { ComboState } from "./index.js";
export declare const HEALTH_OUTBOX_CAPACITY = 32;
export declare const COMBO_RECORD_CAPACITY: number;
export type HealthEvent = {
    /** Absent in retained healthy-only queues; absence means healthy. */
    outcome?: "healthy" | "failed";
    launchId: string;
    releaseId: string;
    generation: number;
    platform: "android" | "ios" | "harmony";
    bootId: string;
    status: "awaiting-native" | "ready";
};
export type HealthOutbox = {
    scope: Scope;
    scopeKey: string;
    installationId: string;
    events: HealthEvent[];
};
export type HealthReport = Omit<HealthOutbox, "events"> & {
    event: HealthEvent;
};
export type HealthReportAck = {
    accepted: true;
    duplicate: boolean;
};
export type HealthReporting = {
    scope: Scope;
    installationId: string;
    /** Injection owns fresh credentials and transport. No credentials are stored. */
    send?: (report: HealthReport) => Promise<HealthReportAck>;
};
export declare function validateReportingContext(value: HealthReporting): void;
export declare function validateHealthOutbox(state: ComboState, scope?: Scope): void;
export declare function sameEvent(event: HealthEvent, proof: HealthCommit | FailureCommit, platform: string): boolean;
export declare function validateHealthReportAck(value: unknown): asserts value is HealthReportAck;
/** HTTPS by default; loopback HTTP is an explicit test/internal-host option. */
export declare function createHttpHealthReporter(options: {
    origin: string;
    credentialProvider: (context: {
        scope: Scope;
        installationId: string;
    }) => Promise<string | null>;
    allowLoopbackHttp?: boolean;
    fetch?: typeof globalThis.fetch;
    timeoutMs?: number;
}): NonNullable<HealthReporting["send"]>;

// host-controller.d.ts
import type { createNativeBoot } from "@foundation/boot";
import type { ModulePolicyGate, MountLease } from "@foundation/module-policy";
import type { NetworkTransport } from "@foundation/network";
import type { ArtifactManifest, HostCompatibility, ModuleStorage, SignatureVerifier } from "@foundation/module-runtime";
import type { HostModuleDeclarations } from "@foundation/module-runtime/host-declarations";
import { ReleaseRuntime } from "./index.js";
import type { CacheIntegrity, HealthCommitAuthority, PolicyCancellationAuthority, FailureCommitAuthority, LaunchTicket } from "./index.js";
import type { NativeComboFiles } from "./native-storage.js";
import type { ReleaseDownloaderFactory } from "./native-installer.js";
import type { Scope } from "./validator.js";
export type ReleaseHostLaunch = NonNullable<Awaited<ReturnType<ReleaseRuntime["beginLaunch"]>>>;
export type ReleaseHostConfiguration = Readonly<{
    enabled: boolean;
    scope: Scope;
    origin: string;
    host: HostCompatibility;
    declarations: HostModuleDeclarations;
    expectedIdentities: Readonly<Record<string, string>>;
    /** Explicit internal development only; production remains HTTPS. */
    allowHttp?: boolean;
}>;
export type ReleaseHostAdmission = Readonly<{
    checkpoint(): void;
    subscribe(onInvalidated: () => void): () => void;
    signal?: AbortSignal;
}>;
export type ReleaseHostLocalRuntime<Component> = Readonly<{
    /** Bind only the verified beginLaunch artifact and its actual installed handle. */
    bind(manifest: ArtifactManifest, installedHandle: string): Promise<void>;
    load(specifier: string): Promise<{
        default: Component;
        foundationModuleIdentity: string;
    } | null>;
    dispose?(): void | Promise<void>;
}>;
export type ReleaseHostBoot = ReturnType<typeof createNativeBoot>;
export type ReleaseHostPorts<Component> = Readonly<{
    /** Exact installed binary protocol; V3 never selects any legacy transport. */
    protocolVersion: 2 | 3;
    /** Actual native capability, used only to permit internal observers/HTTP. */
    internalHost: boolean;
    admission: ReleaseHostAdmission;
    configuration: {
        scope(): Readonly<{
            appId: string;
            environment: string;
            channel: string;
            platform?: string;
            runtimeId?: string;
        }>;
        refresh(): Promise<unknown>;
        isModuleEnabled(moduleId: string): boolean;
        policy: ModulePolicyGate;
    };
    upgrade?: {
        canEnterModules(): boolean;
        subscribe(listener: () => void): () => void;
    };
    /** Dedicated owned transport: disposing must settle only this consumer's work. */
    network: NetworkTransport & {
        dispose(): Promise<void>;
    };
    credentials(signal: AbortSignal): Promise<{
        token: string;
        expiresAt: number;
    }>;
    /** Actual installation identity; the controller creates no identities or credentials. */
    installationId: string;
    id(): string;
    digest(text: string): Promise<string>;
    integrity: CacheIntegrity;
    artifactVerifier: SignatureVerifier;
    releaseVerifier: SignatureVerifier;
    moduleStorage: ModuleStorage;
    comboFiles: NativeComboFiles;
    createDownloader: ReleaseDownloaderFactory;
    boot: ReleaseHostBoot;
    /** Native single-realm claim; invoked once by ReleaseRuntime, never probed a second time. */
    claimFreshRealm(): Promise<string>;
    failureCommit?: FailureCommitAuthority;
    /** Actual native file/script ports for this ticket. No Debug privilege or remote fallback. */
    forLaunch(launch: ReleaseHostLaunch, context: Readonly<{
        signal: AbortSignal;
        checkpoint(): void;
    }>): ReleaseHostLocalRuntime<Component> | Promise<ReleaseHostLocalRuntime<Component>>;
}>;
/** Optional internal observation only. The host checks actual native internalHost
 * before injecting these; production neither imports nor supplies probe code. */
export type ReleaseHostObservers = Readonly<{
    wrapHealthAuthority?(authority: HealthCommitAuthority): HealthCommitAuthority;
    wrapCancellationAuthority?(authority: PolicyCancellationAuthority): PolicyCancellationAuthority;
    cancelImmediatelyAfterBegin?: boolean;
    afterNativeCancel?(ticket: LaunchTicket): Promise<void>;
    afterCancelled?(ticket: LaunchTicket): Promise<void>;
    afterHealthCommitted?(ticket: LaunchTicket): Promise<void>;
}>;
export type ReleaseHostView<Component> = Readonly<{
    moduleId: string;
    Component: Component;
    handleReady(identity: string): Promise<void>;
}>;
export type ReleaseHostSnapshot<Component> = Readonly<{
    status: "idle" | "disabled" | "preparing" | "rendering" | "healthy" | "blocked" | "failed" | "disposed";
    message: string;
    views: readonly ReleaseHostView<Component>[];
    lease?: MountLease | undefined;
    restartRequired: boolean;
    recoveryRequired: boolean;
}>;
export type ReleaseHostController<Component> = Readonly<{
    start(): Promise<void>;
    snapshot(): ReleaseHostSnapshot<Component>;
    subscribe(listener: (snapshot: ReleaseHostSnapshot<Component>) => void): () => void;
    fail(error?: unknown): Promise<void>;
    canRender(): boolean;
    /** Abort, cancel the exact original ticket if unconsumed, and await physical work. */
    dispose(): Promise<void>;
}>;
export type ReleaseHostControllerOptions<Component> = Readonly<{
    configuration: ReleaseHostConfiguration;
    ports: ReleaseHostPorts<Component>;
    observers?: ReleaseHostObservers;
    healthTimeoutMs?: number;
    reportTimeoutMs?: number;
    reportRetryMs?: number;
}>;
/** Orchestration only: signed decisions, installation transactions and durable
 * native outcome journals remain implemented by the existing SDKs. */
export declare function createReleaseHostController<Component>(options: ReleaseHostControllerOptions<Component>): ReleaseHostController<Component>;

// index.d.ts
import { type FailureCommit, type FailureCommitAuthority } from "@foundation/release-contracts";
export { validateFailureCommit, type FailureCommit, type FailureCommitAuthority, } from "@foundation/release-contracts";
import type { LaunchTicket, PolicyCancellation, PolicyCancellationAuthority } from "@foundation/release-contracts";
export type { LaunchTicket, PolicyCancellation, PolicyCancellationAuthority, } from "@foundation/release-contracts";
import { type HealthCommit, type HealthCommitAuthority } from "./health-commit.js";
export * from "./health-commit.js";
import { type HealthReporting, type HealthOutbox } from "./health-outbox.js";
export * from "./health-outbox.js";
import type { SignedArtifact } from "@foundation/module-runtime";
import { type CachedCombo, type ReleaseValidator } from "./validator.js";
export * from "./validator.js";
export type ComboState = {
    healthOutbox?: HealthOutbox;
    healthCommit?: HealthCommit | null;
    failureCommit?: FailureCommit | null;
    policyCancellation?: PolicyCancellation | null;
    schemaVersion: 1;
    revision: number;
    maxGeneration: number;
    decisionReleaseId: string | null;
    current: string | null;
    previous: string | null;
    candidate: string | null;
    launching: LaunchTicket | null;
    records: Record<string, CachedCombo>;
};
export type SealedState = {
    state: ComboState;
    seal: string;
};
export interface ComboStorage {
    read(): Promise<SealedState | null>;
    compareAndSwap(expectedRevision: number, next: SealedState): Promise<boolean>;
}
export interface CacheIntegrity {
    seal(payload: string): Promise<string>;
    verify(payload: string, seal: string): Promise<boolean>;
}
export type RuntimeOptions = {
    /** Configure installation/scope even offline; missing send preserves durable events. */
    healthReporting?: HealthReporting;
    /** Accounting recovery only: verify prior signed host/inventory without making it executable in the current host. */
    verifyHistoricalHealth?: (combo: CachedCombo) => Promise<void>;
    healthCommit?: HealthCommitAuthority;
    failureCommit?: FailureCommitAuthority;
    policyCancellation?: PolicyCancellationAuthority;
    validator: ReleaseValidator;
    storage: ComboStorage;
    integrity: CacheIntegrity;
    id: () => string;
    claimFreshRealm: () => Promise<string>;
    verifyInstalled: (artifact: SignedArtifact) => Promise<void>;
    installArtifact: (artifact: SignedArtifact, context: {
        signal: AbortSignal;
        request: (path: string) => {
            url: string;
            headers: {
                Authorization: string;
            };
        };
    }) => Promise<void>;
};
export declare function validatePolicyCancellation(value: PolicyCancellation): void;
export declare class ReleaseRuntime {
    private options;
    private realmConsumed;
    private activeTicket;
    private outcome;
    private outcomeInFlight;
    private claimOutcome;
    constructor(options: RuntimeOptions);
    private read;
    private commit;
    snapshot(): Promise<ComboState>;
    /** Detached content installation only. The sole activation authority is the sealed combo pointer. */
    prepare(envelope: unknown, signal: AbortSignal): Promise<{
        releaseId: string;
        generation: number;
    }>;
    private failedState;
    /** Call once in a native-proven fresh JS realm, before any remote is executed. */
    beginLaunch(): Promise<{
        ticket: LaunchTicket;
        combo: CachedCombo;
    } | null>;
    private checkTicket;
    markHealthy(ticket: LaunchTicket, moduleIds: string[]): Promise<void>;
    private healthyState;
    private reconcileHealthCommit;
    private reconcileFailureCommit;
    private enqueueFailure;
    private checkHealthCapacity;
    private enqueueHealth;
    /** Explicit retry point; never turns transport/offline failure into failed local health. */
    flushHealthReports(): Promise<{
        acknowledged: number;
        pending: number;
        configured: boolean;
        deferred: boolean;
    }>;
    /** Reconcile native-proven prior health BEFORE online prepare or interrupted-launch failure handling. */
    reconcileHealthCommitNow(): Promise<void>;
    private reconcilePolicyCancellation;
    /** Use only after native durable cancel. Reads native authority; accepts no JS proof. */
    reconcilePolicyCancellationNow(): Promise<void>;
    /** Policy deferral is not an artifact failure or a health acknowledgement. */
    cancelLaunch(ticket: LaunchTicket): Promise<void>;
    markFailed(ticket: LaunchTicket): Promise<void>;
}

// native-installer.d.ts
import type { ModuleStorage, SignatureVerifier, ManifestValidator, HostCompatibility, SignedArtifact, Downloader } from "@foundation/module-runtime";
import type { NativeDownloadBinding } from "@foundation/native-network";
import type { NetworkOwner } from "@foundation/native-network";
export type ReleaseDownloadContext = Readonly<{
    moduleId: string;
    artifactId: string;
    /** Full signed inventory for native authorization before an artifact exists on disk. */
    signedArtifact: SignedArtifact;
    file: Readonly<SignedArtifact["manifest"]["files"][number]>;
    grant: Readonly<{
        url: string;
        headers: Readonly<{
            Authorization: string;
        }>;
    }>;
    signal: AbortSignal;
}>;
export type ReleaseFileDownloader = Downloader & {
    dispose(): Promise<void>;
};
export type ReleaseDownloaderFactory = (context: ReleaseDownloadContext) => ReleaseFileDownloader | Promise<ReleaseFileDownloader>;
export type NativeReleaseInstallerOptions = {
    host: HostCompatibility;
    storage: ModuleStorage;
    verifier: SignatureVerifier;
    validate: ManifestValidator;
} & ({
    nativeDownloadBinding: NativeDownloadBinding;
    owner: () => NetworkOwner;
    createDownloader?: never;
} | {
    /** A controlled native transfer/stage adapter owned by the actual Host.
     * No legacy transport is used if this factory rejects or is cancelled. */
    createDownloader: ReleaseDownloaderFactory;
    nativeDownloadBinding?: never;
    owner?: never;
});
export declare function createNativeReleaseInstaller(options: NativeReleaseInstallerOptions): {
    installArtifact: (artifact: SignedArtifact, context: {
        signal: AbortSignal;
        request: (path: string) => {
            url: string;
            headers: {
                Authorization: string;
            };
        };
    }) => Promise<void>;
    verifyInstalled: (artifact: SignedArtifact) => Promise<void>;
    dispose(): Promise<void>;
};

// native-io-v3.d.ts
import type { NativeReleaseSessionBindingV3, NativeReleaseNetworkBindingV3 } from "@foundation/native-session/release-v3";
import type { NativeModuleFileBinding } from "@foundation/module-runtime/native-storage";
import type { NetworkTransport } from "@foundation/network";
import type { NativeNetworkBindingV3 } from "@foundation/native-network/v3";
import type { ReleaseDownloaderFactory } from "./native-installer.js";
import type { ReleaseHostLaunch } from "./host-controller.js";
import type { NetworkCurrentV3, NetworkRuntimeV3, FencedNativeSessionNetworkProviderV3 } from "@foundation/native-network/v3";
export type ReleaseNativeFiles = NativeModuleFileBinding & {
    fileUrl(path: string): Promise<string>;
};
export type ReleaseNativeIO = Readonly<{
    protocolVersion: 2 | 3;
    files: ReleaseNativeFiles;
    network: NetworkTransport & {
        dispose(): Promise<void>;
    };
    createDownloader: ReleaseDownloaderFactory;
    stageId(): string;
    executionFiles(launch: ReleaseHostLaunch, context: {
        signal: AbortSignal;
        checkpoint(): void;
    }): Pick<ReleaseNativeFiles, "fileUrl" | "readText">;
}>;
export type ReleaseNativeResourcesV3 = Readonly<{
    identity: NetworkCurrentV3["identity"];
    signal: AbortSignal;
    captureCurrent(): NetworkCurrentV3;
    ownNetwork(provider: FencedNativeSessionNetworkProviderV3): Promise<NetworkRuntimeV3>;
}>;
export type ReleaseNativeScriptManager = {
    hooks: {
        load(hook: (input: {
            script: {
                locator: {
                    url: string;
                };
            };
            loadScript(): Promise<unknown>;
        }) => Promise<boolean>): void;
    };
};
/** Production code is public immutable cache; identity-owned IO still requires
 * fresh native Current and the same opaque runtime on every dispatch. */
export declare function createReleaseNativeIOV3(options: {
    resources: ReleaseNativeResourcesV3;
    native: NativeReleaseSessionBindingV3;
    network: NativeNetworkBindingV3 & NativeReleaseNetworkBindingV3;
    locks: Pick<NativeModuleFileBinding, "acquireModuleLock" | "releaseModuleLock">;
    scriptManager: ReleaseNativeScriptManager;
    digest(text: string): Promise<string>;
    scopeKey: string;
    origin: string;
    internalHost: boolean;
    signal: AbortSignal;
    /** Optional control-plane metadata request budget; transfers are unchanged. */
    controlTimeoutMs?: number;
}): Promise<ReleaseNativeIO>;

// native-storage.d.ts
import type { CacheIntegrity, ComboStorage, SealedState } from "./index.js";
import type { Scope } from "./validator.js";
export interface NativeComboFiles {
    acquireModuleLock(name: string, timeoutMs: number): Promise<string>;
    releaseModuleLock(token: string): Promise<void>;
    readText(path: string): Promise<string | null>;
    writeTextAtomic(path: string, text: string): Promise<void>;
}
export type NativeComboOptions = {
    scope: Scope;
    digest: (text: string) => Promise<string>;
    integrity: CacheIntegrity;
    maxBytes?: number;
    lockTimeoutMs?: number;
};
/** Native binding must implement atomic rename and cross-process OS locks. No JS mutex fallback. */
export declare class NativeComboStorage implements ComboStorage {
    readonly path: string;
    readonly lockName: string;
    private binding;
    private options;
    private constructor();
    static create(binding: NativeComboFiles, options: NativeComboOptions): Promise<NativeComboStorage>;
    private locked;
    private decode;
    private readUnlocked;
    read(): Promise<SealedState | null>;
    compareAndSwap(expectedRevision: number, next: SealedState): Promise<boolean>;
}

// validator.d.ts
export { ReleaseError, object, fail } from "@foundation/release-contracts/validation";
import type { SignedArtifact, Signature, HostCompatibility, ArtifactManifest } from "@foundation/module-runtime";
export type Scope = {
    appId: string;
    environment: "development" | "staging" | "production";
    channel: string;
};
export type Spec = {
    schemaVersion: 1;
    buildSource: string;
    variants: Record<string, {
        runtimeId: string;
        host: HostCompatibility;
        artifacts: Record<string, string>;
    }>;
};
export type DownloadArtifact = SignedArtifact & {
    baseUrl: string;
    headers: {
        Authorization: string;
    };
};
export type Decision = {
    schemaVersion: 1;
    appId: string;
    environment: string;
    channel: string;
    generation: number;
    releaseId: string;
    platform: string;
    runtimeId: string;
    spec: Spec;
    releaseSignature: Signature;
    issuedAt: number;
    expiresAt: number;
    artifacts: DownloadArtifact[];
};
export type CachedCombo = {
    schemaVersion: 1;
    appId: string;
    environment: string;
    channel: string;
    generation: number;
    releaseId: string;
    platform: string;
    runtimeId: string;
    spec: Spec;
    releaseSignature: Signature;
    artifacts: SignedArtifact[];
};
export type Verifier = {
    verify(input: {
        payload: string;
        signature: Signature;
    }): Promise<boolean>;
};
export type ValidationOptions = {
    scope: Scope;
    host: HostCompatibility;
    releaseVerifier: Verifier;
    artifactVerifier: Verifier;
    validateManifest: (input: unknown, host: HostCompatibility) => ArtifactManifest | Promise<ArtifactManifest>;
    digest: (text: string) => Promise<string>;
    trustedOrigins: string[];
    allowHttp?: boolean;
    now?: () => number;
    maxTtlMs?: number;
};
export declare function createReleaseValidator(options: ValidationOptions): {
    validate: (input: unknown, minimumGeneration?: number) => Promise<{
        combo: CachedCombo;
        decision: Decision;
    }>;
    verifyCached: (combo: CachedCombo) => Promise<CachedCombo>;
    downloadRequest(decision: Decision, artifact: DownloadArtifact, filePath: string): {
        url: string;
        headers: {
            Authorization: string;
        };
    };
};
export type ReleaseValidator = ReturnType<typeof createReleaseValidator>;
