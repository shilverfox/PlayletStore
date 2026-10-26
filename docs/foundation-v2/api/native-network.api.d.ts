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
