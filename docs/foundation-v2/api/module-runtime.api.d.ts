// host-acceptance.d.ts
import type { Declaration } from "@foundation/config/schema";
import type { HostModuleDeclarations } from "./host-declarations.js";
/** Public, compiled diagnostic policy. Validation never grants native/internal authority. */
export type AcceptanceScope = Readonly<{
    appId: string;
    environment: "development";
    channel: string;
}>;
export type HostAcceptance = Readonly<{
    schemaVersion: 1;
    enabled: true;
    profile: "diagnostic-services";
    scope: AcceptanceScope;
    expectedIdentities: Readonly<Record<string, string>>;
    platforms: Readonly<Record<"android" | "ios", Readonly<{
        binaryAppId: string;
        baseline: "build-inputs";
        sdkVersion: string;
        sdkCapabilities: readonly [];
        modules: Readonly<Record<string, never>>;
        osApi: number;
    }>>>;
    release: Readonly<{
        origin: string;
        provisionOrigin: string;
        releasePublicKeys: Readonly<Record<string, string>>;
        artifactPublicKeys: Readonly<Record<string, string>>;
    }>;
    configuration: Readonly<{
        origin: string;
        provisionOrigin: string;
        audienceId: string;
        publicKeys: Readonly<Record<string, string>>;
        declaration: Declaration;
    }>;
}>;
export declare function acceptanceOrigin(value: unknown): string;
export declare function validateHostAcceptance(input: unknown, declarations: HostModuleDeclarations): HostAcceptance | undefined;

// host-declarations.d.ts
/** Compiled Host allowlist, independent of build descriptors or signed combo authorization. */
export type HostModuleDeclaration = Readonly<{
    runtimeIdentity: string;
    expose: "./App";
    entryRoute: "App";
    usages: readonly ["release"];
}>;
export type HostModuleDeclarations = Readonly<{
    schemaVersion: 1;
    modules: Readonly<Record<string, HostModuleDeclaration>>;
}>;
export type ReleaseHostSelection = Readonly<{
    moduleIds: readonly string[];
    identities: Readonly<Record<string, string>>;
}>;
export declare function validateHostModuleDeclarations(value: unknown): HostModuleDeclarations;
/** Selection is explicit compiled configuration, never every discovered descriptor. */
export declare function selectReleaseHostModules(declarations: HostModuleDeclarations, expectedIdentities: unknown): ReleaseHostSelection;
/** Runs in addition to cryptographic manifest/combo verification, before local binding. */
export declare function assertReleaseHostArtifact(declarations: HostModuleDeclarations, selection: ReleaseHostSelection, manifest: unknown): HostModuleDeclaration;
export declare function assertReleaseHostModuleSet(selection: ReleaseHostSelection, ids: unknown): void;

// index.d.ts
import type { ArtifactManifest, HostCompatibility } from "@foundation/module-contracts";
export type { ArtifactManifest, HostCompatibility };
export type Signature = {
    algorithm: "ecdsa-p256-sha256";
    keyId: string;
    value: string;
};
export type SignedArtifact = {
    manifest: ArtifactManifest;
    signature: Signature;
};
export type Pointer = {
    generation: number;
    current: string | null;
    previous: string | null;
    candidate: string | null;
    launching: string | null;
    failures?: Record<string, number>;
    blocked?: string[];
    launchStartedAt?: number | undefined;
};
export declare function validatePointer(input: unknown): Pointer;
export interface ModuleStorage {
    withExclusiveLock<T>(work: () => Promise<T>): Promise<T>;
    recoverTransactions(): Promise<void>;
    createStage(namespace: string, artifactId: string): Promise<string>;
    fileHandle(stage: string, path: string): Promise<string>;
    inspectFile(handle: string): Promise<{
        size: number;
        sha256: string;
    }>;
    verifyInventory(handle: string, artifact: SignedArtifact): Promise<void>;
    writeManifest(stage: string, artifact: SignedArtifact): Promise<void>;
    commitStage(stage: string, namespace: string, artifactId: string): Promise<string>;
    removeStage(stage: string): Promise<void>;
    readManifest(installed: string): Promise<SignedArtifact>;
    installedHandle(namespace: string, artifactId: string): Promise<string>;
    readPointer(namespace: string): Promise<Pointer | null>;
    writePointerAtomic(namespace: string, pointer: Pointer): Promise<void>;
}
export interface Downloader {
    download(request: {
        url: string;
        destinationHandle: string;
        expectedSize: number;
        signal: AbortSignal;
    }): Promise<void>;
}
export interface SignatureVerifier {
    verify(request: {
        payload: string;
        signature: Signature;
    }): Promise<boolean>;
}
export declare function canonicalJson(value: unknown): string;
export declare function safePath(path: string): string;
export declare function moduleNamespace(moduleId: string, debugSessionId?: string): string;
/** Validation is injected from the shared contract adapter, not bypassed on native. */
export type ManifestValidator = (manifest: unknown, host: HostCompatibility) => ArtifactManifest | Promise<ArtifactManifest>;
export declare class ModuleInstaller {
    private storage;
    private downloader;
    private verifier;
    private host;
    private validate;
    private crashThreshold;
    private queue;
    constructor(options: {
        storage: ModuleStorage;
        downloader: Downloader;
        verifier: SignatureVerifier;
        host: HostCompatibility;
        validate: ManifestValidator;
        crashThreshold?: number;
    });
    private serial;
    private verified;
    private pointer;
    install(artifact: SignedArtifact, baseUrl: string, options: {
        signal: AbortSignal;
        debugSessionId?: string;
    }): Promise<string>;
    /** Install immutable shared content without reading or updating module activation pointers. */
    installDetached(artifact: SignedArtifact, baseUrl: string, options: {
        signal: AbortSignal;
    }): Promise<{
        namespace: string;
        handle: string;
        artifact: SignedArtifact;
    }>;
    private installContent;
    private local;
    private failed;
    /** Persist intent for every launch. No pointer failure may fall through to code execution. */
    beginLaunch(namespace: string): Promise<{
        artifactId: string;
        entryHandle: string;
        manifest: ArtifactManifest;
        launchGeneration: number;
    } | null>;
    markHealthy(namespace: string, artifactId: string, launchGeneration: number, options?: {
        signal?: AbortSignal;
    }): Promise<void>;
    /** Cancel a module-only pending launch without recording artifact failure or health. */
    cancelLaunch(namespace: string, artifactId: string, launchGeneration: number): Promise<void>;
    recordLaunchFailure(namespace: string, artifactId: string, launchGeneration: number): Promise<void>;
    resetFailure(namespace: string, artifactId: string): Promise<void>;
    rollback(namespace: string): Promise<void>;
}

// native-script-router.d.ts
/** One Re.Pack AsyncSeriesBailHook dispatcher for every managed namespace. */
export type NativeScriptManager = {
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
export type NativeScriptRegistration = Readonly<{
    owner: object;
    run(): boolean;
}>;
export type NativeScriptRegistry = Readonly<{
    protocolVersion: 1;
    set(url: string, registration: NativeScriptRegistration): void;
    releaseOwner(owner: object): void;
}>;
/** Registration supplies a real native evaluator. This does not grant authority;
 * that evaluator must recheck Current, signed bytes and its actual lifetime. */
export declare function getNativeScriptRegistry(manager: NativeScriptManager): NativeScriptRegistry;

// native-storage.d.ts
import { type RepairRegistration } from "./repair-transactions.js";
import type { ModuleStorage, Pointer, SignedArtifact } from "./index.js";
/** All paths are native-controlled relative handles; text APIs are bounded to small JSON. */
export interface NativeModuleFileBinding {
    listChildren(path: string): Promise<{
        name: string;
        isDirectory: boolean;
    }[]>;
    acquireModuleLock(name: string, timeoutMs: number): Promise<string>;
    releaseModuleLock(token: string): Promise<void>;
    mkdir(path: string): Promise<void>;
    removeTree(path: string): Promise<void>;
    moveDirectory(source: string, target: string): Promise<void>;
    readText(path: string): Promise<string | null>;
    writeTextAtomic(path: string, text: string): Promise<void>;
    inspectFile(path: string): Promise<{
        size: number;
        sha256: string;
    }>;
}
export declare class NativeModuleStorage implements ModuleStorage {
    private binding;
    private createId;
    private beforeCreateStage;
    private beforeCreateRepair;
    constructor(binding: NativeModuleFileBinding, createId: () => string, options?: {
        beforeCreateStage?: (namespace: string, stage: string) => Promise<void>;
        beforeCreateRepair?: (namespace: string, registration: RepairRegistration) => Promise<void>;
    });
    private installed;
    createStage(namespace: string, _id: string): Promise<string>;
    fileHandle(stage: string, file: string): Promise<string>;
    inspectFile(handle: string): Promise<{
        size: number;
        sha256: string;
    }>;
    verifyInventory(handle: string, artifact: SignedArtifact): Promise<void>;
    writeManifest(stage: string, artifact: SignedArtifact): Promise<void>;
    commitStage(stage: string, namespace: string, id: string): Promise<string>;
    recoverTransactions(): Promise<void>;
    withExclusiveLock<T>(work: () => Promise<T>): Promise<T>;
    removeStage(stage: string): Promise<void>;
    readManifest(installed: string): Promise<SignedArtifact>;
    installedHandle(namespace: string, id: string): Promise<string>;
    readPointer(namespace: string): Promise<Pointer | null>;
    writePointerAtomic(namespace: string, pointer: Pointer): Promise<void>;
}

// node.d.ts
import type { ModuleStorage, Downloader, SignatureVerifier, SignedArtifact, Pointer, ManifestValidator } from "./index.js";
export declare const nodeManifestValidator: ManifestValidator;
export declare class NodeModuleStorage implements ModuleStorage {
    readonly root: string;
    constructor(root: string);
    resolve(handle: string): Promise<string>;
    private installed;
    createStage(namespace: string, _id: string): Promise<string>;
    fileHandle(stage: string, file: string): Promise<string>;
    inspectFile(handle: string): Promise<{
        size: number;
        sha256: string;
    }>;
    verifyInventory(handle: string, artifact: SignedArtifact): Promise<void>;
    writeManifest(stage: string, artifact: SignedArtifact): Promise<void>;
    commitStage(stage: string, namespace: string, id: string): Promise<string>;
    listChildren(handle: string): Promise<{
        name: string;
        isDirectory: boolean;
    }[]>;
    readText(handle: string): Promise<string | null>;
    writeTextAtomic(handle: string, text: string): Promise<void>;
    moveDirectory(source: string, target: string): Promise<void>;
    removeTree(handle: string): Promise<void>;
    recoverTransactions(): Promise<void>;
    withExclusiveLock<T>(work: () => Promise<T>): Promise<T>;
    removeStage(stage: string): Promise<void>;
    readManifest(installed: string): Promise<SignedArtifact>;
    installedHandle(namespace: string, id: string): Promise<string>;
    readPointer(namespace: string): Promise<Pointer | null>;
    writePointerAtomic(namespace: string, pointer: Pointer): Promise<void>;
}
export declare class NodeDownloader implements Downloader {
    private storage;
    constructor(storage: NodeModuleStorage);
    download({ url, destinationHandle, expectedSize, signal, }: Parameters<Downloader["download"]>[0]): Promise<void>;
}
export declare function nodeSignatureVerifier(keys: Readonly<Record<string, string>>): SignatureVerifier;

// portable-validator.d.ts
import type { ManifestValidator } from "./index.js";
export declare function satisfiesPortableRange(actual: string, range: string): boolean;
/** Digest implementation must be trusted native SHA-256 over UTF-8, not a remote server. */
export declare function createPortableManifestValidator(sha256Text: (text: string) => Promise<string>): ManifestValidator;

// repack-local.d.ts
import type { ArtifactManifest } from "./index.js";
export type LocalScriptLocator = {
    url: string;
    absolute: true;
    cache: false;
};
export type LocalResolver = (scriptId: string, caller?: string, referenceUrl?: string) => Promise<LocalScriptLocator | undefined>;
export interface RepackLocalBindings {
    scriptManager: {
        addResolver(resolver: LocalResolver, options: {
            key: string;
            priority: number;
        }): void;
    };
    federation: {
        registerPlugins(plugins: {
            name: string;
            fetch: (url: string, options?: RequestInit) => Promise<Response>;
        }[]): void;
        registerRemotes(remotes: {
            name: string;
            entry: string;
        }[], options: {
            force: boolean;
        }): void;
    };
    files: {
        readText(handle: string): Promise<string | null>;
        fileUrl(handle: string): Promise<string>;
    };
    hasExecutedRemote: (moduleId: string) => boolean;
    makeResponse?: (text: string) => Response;
    fetchRemote?: (url: string, options?: RequestInit) => Promise<Response>;
}
/** Bind only artifacts returned by verified beginLaunch. Changing executed JS requires a fresh RN runtime. */
export declare class RepackLocalRuntime {
    private bindings;
    private modules;
    private installed;
    constructor(bindings: RepackLocalBindings);
    private installHooks;
    bind(manifest: ArtifactManifest, installedDirectory: string): Promise<void>;
    fetchManifest(url: string): Promise<Response | undefined>;
    resolve(scriptId: string, caller?: string, referenceUrl?: string): Promise<LocalScriptLocator | undefined>;
}

// repair-transactions.d.ts
import type { SignedArtifact } from "./index.js";
export interface TransactionFiles {
    listChildren(path: string): Promise<{
        name: string;
        isDirectory: boolean;
    }[]>;
    readText(path: string): Promise<string | null>;
    writeTextAtomic(path: string, text: string): Promise<void>;
    inspectFile(path: string): Promise<{
        size: number;
        sha256: string;
    }>;
    moveDirectory(source: string, target: string): Promise<void>;
    removeTree(path: string): Promise<void>;
}
export type RepairRegistration = {
    journal: string;
    stage: string;
    target: string;
    quarantine: string;
};
export declare function matchesInventory(files: TransactionFiles, handle: string, artifact: SignedArtifact): Promise<boolean>;
/** Caller must hold the global module-store OS lock, and validate the incoming signature first. */
export declare function commitRepair(files: TransactionFiles, stage: string, target: string, createId: () => string, beforeCreateRepair?: (registration: RepairRegistration) => Promise<void>): Promise<void>;
/** Recovery never promotes a stage. Existing pointer selection is verified separately before execution. */
export declare function recoverRepairs(files: TransactionFiles): Promise<void>;
