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
