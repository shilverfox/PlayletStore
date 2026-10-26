export type PermissionStatus = {
    permission: "camera";
    status: "granted" | "not-determined" | "denied" | "blocked" | "restricted" | "limited" | "unavailable";
    canRequest: boolean;
};
export type Owner = {
    requestId: string;
    moduleId: string;
    sessionId: string;
};
export type Request = Owner & {
    protocolVersion: 1;
    permission: "camera";
    scene: "qr-scan";
};
export interface NativePermissions {
    getStatus(input: {
        protocolVersion: 1;
        permission: "camera";
    }): Promise<unknown>;
    request(input: Request): Promise<unknown>;
    cancel(input: Owner): Promise<boolean>;
    openSettings(input: Owner): Promise<{
        opened: true;
    }>;
}
export declare function validateStatus(raw: unknown): Readonly<PermissionStatus>;
/** One instance per host realm. Native broker retains the physical OS-flight gate. */
export declare class PermissionProvider {
    private native;
    private timeoutMs;
    private closed;
    private serial;
    private active;
    constructor(native: NativePermissions, timeoutMs?: number);
    private cancelNative;
    private operation;
    getStatus(input?: Owner): Promise<Readonly<PermissionStatus>>;
    request(input: Request): Promise<Readonly<PermissionStatus>>;
    cancel(input: Owner): Promise<boolean>;
    openSettings(input: Owner): Promise<{
        opened: true;
    }>;
    dispose(): void;
}
