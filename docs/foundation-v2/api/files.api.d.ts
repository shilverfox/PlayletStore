// index.d.ts
export type FileArea = "business" | "temporary" | "images" | "debug-artifacts" | "release-artifacts";
export type FileNamespace = {
    environment: string;
    moduleId: string;
    accountId?: string;
    area: FileArea;
};
export type FileRecord = {
    path: string;
    size: number;
};
export interface FileAdapter {
    write(path: string, bytes: Uint8Array): Promise<void>;
    read(path: string): Promise<Uint8Array>;
    list(prefix: string): Promise<FileRecord[]>;
    remove(path: string): Promise<void>;
    /** Replace within one filesystem; partial target must never be visible. */
    commit(tempPath: string, targetPath: string): Promise<void>;
    freeBytes(): Promise<number>;
}
export declare class FileServiceError extends Error {
    readonly code: "invalid-path" | "quota" | "cancelled" | "protected";
    constructor(code: FileServiceError["code"]);
}
export declare function validateFilePath(path: string): string;
export declare function namespacePath(namespace: FileNamespace): string;
/** Serializes accounting and commits per namespace in this service instance. */
export declare class FileService {
    private locks;
    private sequence;
    constructor(privateAdapter: FileAdapter, limits: Record<FileArea, number>);
    private readonly adapter;
    private readonly limits;
    private locked;
    writeAtomic(namespace: FileNamespace, relativePath: string, value: Uint8Array, signal?: AbortSignal): Promise<void>;
    read(namespace: FileNamespace, relativePath: string): Promise<Uint8Array>;
    usage(namespace: FileNamespace): Promise<{
        bytes: number;
        limit: number;
    }>;
    clear(namespace: FileNamespace): Promise<void>;
}

// native.d.ts
import type { FileAdapter, FileRecord } from "./index.js";
export interface NativeFileBinding {
    writeBase64(path: string, value: string): Promise<void>;
    readBase64(path: string): Promise<string>;
    remove(path: string): Promise<void>;
    commit(temp: string, target: string): Promise<void>;
    list(prefix: string): Promise<FileRecord[]>;
    freeBytes(): Promise<number>;
}
/** Common existing installer/OS-lock bridge, separate from FileService's
 * bounded small-file adapter. Internal cleanup remains native-policy guarded. */
export interface NativeInstallationFileBinding extends NativeFileBinding {
    clearDebugNamespace(namespace: string): Promise<void>;
    listChildren(path: string): Promise<NativeFileChildRecord[]>;
    acquireModuleLock(name: string, timeoutMs: number): Promise<string>;
    releaseModuleLock(token: string): Promise<void>;
    mkdir(path: string): Promise<void>;
    removeTree(path: string): Promise<void>;
    moveDirectory(source: string, destination: string): Promise<void>;
    readText(path: string): Promise<string | null>;
    writeTextAtomic(path: string, text: string): Promise<void>;
    fileUrl(path: string): Promise<string>;
}
export type NativeFileChildRecord = {
    name: string;
    isDirectory: boolean;
};
export type NativeFileInfo = {
    size: number;
    sha256: string;
};
/** Harmony provides this on Files; Android/iOS currently provide it through
 * FoundationSecurity. Compose the actual inspector instead of claiming parity. */
export interface NativeFileInspectionBinding {
    inspectFile(path: string): Promise<NativeFileInfo>;
}
export declare function encodeBytes(bytes: Uint8Array): string;
export declare function decodeBytes(value: string): Uint8Array;
/** Bounded small-file bridge. Large transfers need controlled URI/native task APIs. */
export declare function createNativeFileAdapter(binding: NativeFileBinding): FileAdapter;
