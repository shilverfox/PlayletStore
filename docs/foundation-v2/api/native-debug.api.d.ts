// devtools.d.ts
import type { DebugState } from "@foundation/debug/controller";
import { type HostCompatibility } from "@foundation/module-runtime";
import { type NativeModuleFileBinding } from "@foundation/module-runtime/native-storage";
import { type RepackLocalBindings } from "@foundation/module-runtime/repack-local";
import { type NativeNetworkBindingV3, type NetworkCurrentV3, type NetworkRuntimeV3, type FencedNativeSessionNetworkProviderV3 } from "@foundation/native-network/v3";
import { type NativeSecurityBinding } from "@foundation/security";
import { type NativeDebugBinding } from "./index.js";
export type NativeDevtoolsConfiguration = Readonly<{
    schemaVersion: 1;
    appId: string;
    sdkVersion: string;
    sdkCapabilities: string[];
    trustedSessionOrigins: string[];
    trustedArtifactOrigins: string[];
    artifactBaseUrls: Record<string, string>;
    identities: Record<string, {
        expose: string;
        identity: string;
    }>;
    allowLoopbackHttp: boolean;
    artifactPublicKeys: Record<string, string>;
    host: HostCompatibility;
}>;
export interface NativeDevtoolsBinding extends NativeDebugBinding {
    getDevtoolsConfiguration(): Promise<NativeDevtoolsConfiguration>;
    commandV3(operation: string, input: Record<string, unknown>): Promise<unknown>;
    moduleFileV3(input: Record<string, unknown>): Promise<unknown>;
    receiveTransferV3(input: Record<string, unknown>): Promise<unknown>;
    evaluateScriptV3(input: Record<string, unknown>): boolean;
}
export type DevtoolsResources = Readonly<{
    resourceProtocol: 3;
    identity: NetworkCurrentV3["identity"];
    signal: AbortSignal;
    captureCurrent(): NetworkCurrentV3;
    ownNetwork(provider: FencedNativeSessionNetworkProviderV3): Promise<NetworkRuntimeV3>;
    ownDisposable(resource: {
        dispose(): void | Promise<void>;
    }): {
        dispose(): Promise<void>;
    };
}>;
export type DevtoolsScriptManager = RepackLocalBindings["scriptManager"] & {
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
export type DevtoolsSnapshot<C> = Readonly<{
    status: DebugState["status"] | "initializing" | "disposed";
    errorCode?: string;
    phase?: DebugState["phase"];
    causeCode?: DebugState["causeCode"];
    component?: C;
    expectedIdentity?: string;
}>;
export type DevtoolsOptions<C> = {
    native: NativeDevtoolsBinding;
    network: NativeNetworkBindingV3;
    security: NativeSecurityBinding;
    files: Pick<NativeModuleFileBinding, "acquireModuleLock" | "releaseModuleLock">;
    resources: DevtoolsResources;
    scriptManager: DevtoolsScriptManager;
    federation: RepackLocalBindings["federation"];
    loadRemote(expose: string): Promise<{
        default: C;
        foundationModuleIdentity: string;
    } | null>;
};
/** The public controller owns real native V3 IO. It contains no diagnostic fixtures or keys. */
export declare function createDevtoolsController<C>(options: DevtoolsOptions<C>): Promise<Readonly<{
    snapshot: () => Readonly<{
        status: DebugState["status"] | "initializing" | "disposed";
        errorCode?: string;
        phase?: DebugState["phase"];
        causeCode?: DebugState["causeCode"];
        component?: C;
        expectedIdentity?: string;
    }>;
    subscribe(listener: () => void): () => boolean;
    open(link: string): Promise<Readonly<DebugState>>;
    scan(): Promise<Readonly<DebugState>>;
    close(): Promise<void>;
    ready(identity: string): void;
    fail(): void;
    canRender(): boolean;
    dispose: () => Promise<void>;
}>>;

// index.d.ts
import { ModuleScope, type ScopeIdentity } from "@foundation/core";
export type DebugOwnerRequest = ScopeIdentity & {
    requestId: string;
};
export type DebugCapabilities = {
    internalHost: boolean;
    scan: boolean;
    reload: boolean;
    cameraPermission: string;
};
export interface NativeDebugBinding {
    getCapabilities(): Promise<DebugCapabilities>;
    scan(request: DebugOwnerRequest): Promise<string>;
    reload(request: DebugOwnerRequest): Promise<{
        accepted: true;
    }>;
    cancel(request: DebugOwnerRequest): Promise<boolean>;
    cancelScope(owner: ScopeIdentity): Promise<number>;
}
export declare class NativeDebugError extends Error {
    readonly code: string;
    constructor(code: string);
}
/** Native QR data is untrusted. Pass it directly to DebugSessionController.open. */
export declare function createNativeDebug(binding: NativeDebugBinding, owner: ModuleScope): {
    capabilities: () => Promise<DebugCapabilities>;
    scan(options?: {
        signal?: AbortSignal;
        timeoutMs?: number;
    }): Promise<string>;
    reload(options?: {
        signal?: AbortSignal;
        timeoutMs?: number;
    }): Promise<{
        accepted: true;
    }>;
    dispose: () => void;
};
