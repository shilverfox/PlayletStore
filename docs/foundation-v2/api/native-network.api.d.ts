// download.d.ts
import type { NetworkOwner } from "./index.js";
export type NativeDownloadRequest = Readonly<{
    protocolVersion: 1;
    requestId: string;
    taskId: string;
    moduleId: string;
    sessionId: string;
    url: string;
    destinationHandle: string;
    expectedSize: number;
    maxBytes: number;
    headers: Readonly<Record<string, string>>;
}>;
export type NativeDownloadResult = Readonly<{
    requestId: string;
    handle: string;
    size: number;
    sha256: string;
}>;
export interface NativeDownloadBinding {
    download(input: NativeDownloadRequest): Promise<NativeDownloadResult>;
    cancel(input: NetworkOwner & {
        requestId: string;
    }): Promise<boolean>;
}
export type DownloadInput = Readonly<{
    url: string;
    destinationHandle: string;
    expectedSize: number;
    signal: AbortSignal;
}>;
export type DownloadProgress = Readonly<{
    requestId: string;
    moduleId: string;
    sessionId: string;
    direction: "download";
    transferredBytes: number;
    totalBytes?: number;
}>;
export declare function createNativeDownloader(binding: NativeDownloadBinding, options: {
    owner: () => NetworkOwner;
    maxBytes?: number;
    headers?: () => Readonly<Record<string, string>>;
    subscribeProgress?: (listener: (event: DownloadProgress) => void) => () => void;
    onProgress?: (event: DownloadProgress) => void;
}): {
    download: (input: DownloadInput) => Promise<void>;
    downloadWithResult: (input: DownloadInput) => Promise<NativeDownloadResult>;
    dispose: () => Promise<void>;
};

// fenced.d.ts
import type { NativeNetworkBinding, NativeNetworkRequest } from "./index.js";
import type { NetworkSessionIdentity, NetworkSessionFence, FencedSessionNetworkProvider } from "./session-contract.js";
/** Native must check this exact public fence and identity while holding the same
 * session lock at dispatch AND result publication. 'native-session' credentials
 * come only from native secure session storage. Authorization in JS headers is
 * forbidden. 'none' still requires a live exact fence and a nonretired identity. */
export type FencedNativeNetworkRequest = {
    authentication: "native-session" | "none";
    fence: NetworkSessionFence;
    identity: NetworkSessionIdentity;
    protocolVersion: 2;
} & Omit<NativeNetworkRequest, "protocolVersion">;
export type NativeFencedNetworkBinding = {
    getCapabilities(input: {
        protocolVersion: 2;
    }): Promise<unknown>;
    requestFenced(input: FencedNativeNetworkRequest): Promise<unknown>;
    /** Under the session lock: persist exact retired identity before cancellation;
     * block all future dispatch/publication, cancel matching owners, then receipt.
     * Replays are idempotent. Retiring an old identity cannot retire a newer one. */
    retireIdentity(input: {
        identity: NetworkSessionIdentity;
        protocolVersion: 2;
    }): Promise<unknown>;
} & Pick<NativeNetworkBinding, "cancel" | "cancelScope">;
export type FencedNativeNetworkOptions = {
    appId: string;
    baseUrl: string;
    environment: NetworkSessionIdentity["environment"];
    /** Hash only public identity metadata, never a token. Result must be SHA-256 hex. */
    allowInsecureHttp?: boolean;
    digest(value: string): Promise<string>;
    maxResponseBytes?: number;
    timeoutMs?: number;
};
export declare function createFencedNativeSessionNetworkProvider(binding: NativeFencedNetworkBinding, options: FencedNativeNetworkOptions): Promise<FencedSessionNetworkProvider>;

// index.d.ts
import { type NetworkTransport, type TransportResponse } from "@foundation/network";
export type NetworkOwner = Readonly<{
    moduleId: string;
    sessionId: string;
}>;
export type NativeNetworkRequest = Readonly<{
    protocolVersion: 1;
    requestId: string;
    taskId: string;
    moduleId: string;
    sessionId: string;
    url: string;
    method: string;
    headers: Readonly<Record<string, string>>;
    body?: string;
    maxResponseBytes: number;
}>;
export interface NativeNetworkBinding {
    request(payload: NativeNetworkRequest): Promise<TransportResponse & {
        requestId: string;
    }>;
    cancel(payload: NetworkOwner & {
        requestId: string;
    }): Promise<boolean>;
    cancelScope(payload: NetworkOwner): Promise<number>;
}
export type NativeNetworkTransport = NetworkTransport & {
    cancelScope: (owner: NetworkOwner) => Promise<number>;
    dispose: () => Promise<void>;
};
/** Inject NativeModules.FoundationNetwork from the host; this module itself never imports RN. */
export declare function createNativeNetworkTransport(binding: NativeNetworkBinding, options: {
    owner: () => NetworkOwner;
    maxResponseBytes?: number;
    /** Only the strict v2 fenced facade may enable this; v1 must reject native auth markers. */
    allowNativeSession?: boolean;
}): NativeNetworkTransport;
export { createNativeDownloader } from "./download.js";
export type { NativeDownloadBinding, NativeDownloadRequest, NativeDownloadResult, DownloadInput, DownloadProgress, } from "./download.js";
export { createNativeUploader } from "./upload.js";
export type { TransferProgress, UploadBody, UploadInput, NativeUploadRequest, NativeUploadResult, NativeUploadBinding, } from "./upload.js";
export { networkSessionIdentityKey } from "./session-contract.js";
export type { NetworkSessionFence, NetworkSessionIdentity, FencedSessionNetworkProvider, } from "./session-contract.js";

// session-contract.d.ts
import type { AuthProvider, NetworkClient } from "@foundation/network";
/** Public native Session metadata. Credentials never enter this contract. */
export type NetworkSessionFence = Readonly<{
    installation: string;
    bootId: string;
    realmId: string;
    environment: string;
    generation: number;
    revision: number;
}>;
export type NetworkSessionIdentity = Readonly<{
    accountId: null | string;
    appId: string;
    environment: "development" | "staging" | "production";
    generation: number;
    installation: string;
}>;
/** Durable identity intentionally excludes boot, realm and revision. */
export declare function networkSessionIdentityKey(identity: NetworkSessionIdentity): string;
export type FencedSessionNetworkProvider = {
    readonly capabilities: {
        durableIdentityRetirement: 1;
        nativeRequestFence: 1;
    };
    create(input: {
        auth: AuthProvider;
        captureFence(): NetworkSessionFence;
        fence: NetworkSessionFence;
        identity: NetworkSessionIdentity;
        signal: AbortSignal;
    }): Promise<{
        client: NetworkClient;
        dispose(): Promise<void>;
    }>;
    retireIdentity(identity: NetworkSessionIdentity, signal: AbortSignal): Promise<void>;
};

// upload.d.ts
import type { NetworkOwner } from "./index.js";
export type TransferProgress = Readonly<{
    requestId: string;
    moduleId: string;
    sessionId: string;
    direction: "upload" | "download";
    transferredBytes: number;
    totalBytes: number;
}>;
export type UploadBody = {
    kind: "raw";
    contentType: string;
} | {
    kind: "multipart";
    contentType: string;
    fieldName: string;
    fileName: string;
    fields: Readonly<Record<string, string>>;
};
export type UploadInput = {
    url: string;
    method?: "POST" | "PUT" | "PATCH";
    sourceHandle: string;
    expectedSize: number;
    expectedSha256: string;
    body: UploadBody;
    signal: AbortSignal;
};
export type NativeUploadRequest = Omit<UploadInput, "signal" | "method"> & NetworkOwner & {
    protocolVersion: 1;
    requestId: string;
    taskId: string;
    method: "POST" | "PUT" | "PATCH";
    maxBytes: number;
    maxResponseBytes: number;
    headers: Readonly<Record<string, string>>;
};
export type NativeUploadResult = {
    requestId: string;
    status: number;
    headers: Record<string, string>;
    bodyText: string;
    size: number;
    sha256: string;
};
export interface NativeUploadBinding {
    upload(input: NativeUploadRequest): Promise<NativeUploadResult>;
    cancel(input: NetworkOwner & {
        requestId: string;
    }): Promise<boolean>;
}
export declare function createNativeUploader(binding: NativeUploadBinding, options: {
    owner: () => NetworkOwner;
    headers?: () => Readonly<Record<string, string>>;
    maxBytes?: number;
    maxResponseBytes?: number;
    subscribeProgress?: (listener: (event: TransferProgress) => void) => () => void;
    onProgress?: (event: TransferProgress) => void;
}): {
    upload: (input: UploadInput) => Promise<NativeUploadResult>;
    dispose(): Promise<void>;
};

// v3.d.ts
import { NetworkClient, type AuthProvider } from "@foundation/network";
import { type NativeNetworkBinding, type NativeNetworkRequest, type NetworkOwner } from "./index.js";
import type { NetworkSessionIdentity, NetworkSessionFence } from "./session-contract.js";
import type { UploadBody, NativeUploadResult } from "./upload.js";
import type { NativeDownloadResult } from "./download.js";
export type NetworkCurrentV3 = Readonly<{
    protocolVersion: 3;
    identity: NetworkSessionIdentity;
    fence: NetworkSessionFence;
}>;
export type NativeNetworkRequestV3 = Omit<NativeNetworkRequest, "protocolVersion"> & {
    protocolVersion: 3;
    current: NetworkCurrentV3;
    authentication: "native-session" | "none" | "host-control";
};
export type NativeNetworkDownloadV3 = Omit<NativeNetworkRequestV3, "method" | "body" | "maxResponseBytes" | "authentication"> & {
    expectedSize: number;
    maxBytes: number;
    authentication: "native-session" | "none";
};
export type NativeNetworkUploadV3 = Omit<NativeNetworkRequestV3, "body" | "authentication"> & {
    method: "POST" | "PUT" | "PATCH";
    authentication: "native-session" | "none";
    sourceHandle: string;
    expectedSize: number;
    expectedSha256: string;
    body: UploadBody;
    maxBytes: number;
};
/** These are lifecycle commands, never alternative request/token authority. Pass
 * the actual native binding to Session's domain coordinator for validated replies. */
export interface NativeNetworkLifecycleV3 {
    getLifecycleCapabilitiesV3(input: {
        protocolVersion: 3;
    }): Promise<unknown>;
    admitIdentityV3(input: unknown): Promise<unknown>;
    beginIdentityCleanupV3(input: unknown): Promise<unknown>;
    completeIdentityCleanupV3(input: unknown): Promise<unknown>;
    inspectRetiredIdentityV3(input: unknown): Promise<unknown>;
    compactIdentityMetadataV3(input: unknown): Promise<unknown>;
}
export type NativeNetworkBindingV3 = NativeNetworkLifecycleV3 & Pick<NativeNetworkBinding, "cancel" | "cancelScope"> & {
    requestV3(input: NativeNetworkRequestV3): Promise<unknown>;
    downloadV3(input: NativeNetworkDownloadV3): Promise<unknown>;
    pickUploadV3(input: NetworkOwner & {
        protocolVersion: 3;
        current: NetworkCurrentV3;
        requestId: string;
        taskId: string;
        maxBytes: number;
        mimeTypes: readonly string[];
    }): Promise<unknown>;
    uploadV3(input: NativeNetworkUploadV3): Promise<unknown>;
    releaseTransferV3(input: NetworkOwner & {
        protocolVersion: 3;
        current: NetworkCurrentV3;
        handle: string;
    }): Promise<unknown>;
};
export type NetworkDownloadInputV3 = {
    url: string;
    expectedSize: number;
    signal: AbortSignal;
    authentication?: "native-session" | "none";
    headers?: Readonly<Record<string, string>>;
};
export type NetworkFilePickerInputV3 = {
    signal: AbortSignal;
    maxBytes?: number;
    mimeTypes?: readonly string[];
};
export type NetworkUploadInputV3 = NetworkDownloadInputV3 & {
    sourceHandle: string;
    expectedSha256: string;
    method?: "POST" | "PUT" | "PATCH";
    body: UploadBody;
};
export type NetworkProviderOptionsV3 = {
    appId: string;
    environment: NetworkSessionIdentity["environment"];
    baseUrl: string;
    moduleId: string;
    /** Exact native Debug/ModuleScope owner correlation; not identity authority.
     * Captured once per provider. Use a unique scope lifetime. */
    sessionId?: string;
    credentialMode?: "session" | "host-control";
    digest(value: string): Promise<string>;
    allowInsecureHttp?: boolean;
    timeoutMs?: number;
    maxResponseBytes?: number;
    maxTransferBytes?: number;
};
export type NetworkRuntimeInputV3 = {
    identity: NetworkSessionIdentity;
    fence: NetworkSessionFence;
    captureCurrent(): NetworkCurrentV3;
    auth: AuthProvider;
    signal: AbortSignal;
};
export type NetworkRuntimeV3 = {
    client: NetworkClient;
    downloader: {
        download(input: NetworkDownloadInputV3): Promise<string>;
        downloadWithResult(input: NetworkDownloadInputV3): Promise<NativeDownloadResult>;
    };
    uploader: {
        pickFile(input: NetworkFilePickerInputV3): Promise<NativeDownloadResult>;
        upload(input: NetworkUploadInputV3): Promise<NativeUploadResult>;
    };
    releaseTransfer(handle: string): Promise<void>;
    dispose(): Promise<void>;
};
export type FencedNativeSessionNetworkProviderV3 = {
    readonly lifecycle: NativeNetworkLifecycleV3;
    readonly capabilities: {
        nativeRequestFence: 1;
        durableIdentityRetirement: 1;
        controlledTransfers: 1;
    };
    create(input: NetworkRuntimeInputV3): Promise<NetworkRuntimeV3>;
};
/** Full Current is captured per operation; creating the runtime never calls the
 * getter. Native does the authoritative check at enqueue and publication. */
export declare function createFencedNativeSessionNetworkProviderV3(binding: NativeNetworkBindingV3, options: NetworkProviderOptionsV3): Promise<FencedNativeSessionNetworkProviderV3>;
