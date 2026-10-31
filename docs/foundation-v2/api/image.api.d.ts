// FoundationImage.d.ts
import React from "react";
import type { ReactNode } from "react";
import type { ViewProps } from "react-native";
import type { ImageResizeMode } from "react-native";
import type { ImageState, ResourceScope } from "./index.js";
import type { ControlledImageSource, ImageBinding, ScopedImageLoader } from "./controlled.js";
export type FoundationImageProps = {
    source: number | {
        uri: string;
    } | ControlledImageSource;
    loader?: ScopedImageLoader;
    privacy?: "public" | "private";
    cachePolicy?: "default" | "refresh" | "cache-only" | "memory-only";
    maxRetries?: number;
    borderRadius?: number;
    width: number;
    height: number;
    resizeMode?: ImageResizeMode;
    placeholder?: ReactNode;
    failure?: (retry: () => void) => ReactNode;
    scope?: ResourceScope;
    onState?: (state: ImageState) => void;
    accessibilityLabel?: string;
};
export declare function FoundationImage(props: FoundationImageProps): React.JSX.Element;
/** Single shared registration: consumers must reuse this component. */
export declare const FoundationImageTokenView: import("react-native").HostComponent<ViewProps & {
    binding: ImageBinding | null;
    resizeMode: string;
}>;

// controlled.d.ts
import { type ImageSessionIdentity } from "./identity-cleanup.js";
import type { ResourceScope } from "./index.js";
export type ImageAccount = {
    appId: string;
    environment: string;
    accountId: string | null;
    generation: number;
};
export type ControlledImageSource = {
    kind: "remote";
    uri: string;
    headers?: Record<string, string>;
    authorizationIdentity?: string;
} | {
    kind: "asset";
    name: string;
} | {
    kind: "file";
    handle: string;
};
export type ImageRequest = {
    source: ControlledImageSource;
    privacy: "public" | "private";
    width: number;
    height: number;
    cachePolicy?: "default" | "refresh" | "cache-only" | "memory-only";
};
export type ImageOwner = {
    moduleId: string;
    sessionId: string;
};
export type ImageToken = {
    token: string;
    width: number;
    height: number;
    cache: "memory" | "disk" | "network" | "local";
    durationMs: number;
};
export type ImageBinding = ImageOwner & {
    token: string;
    appId: string;
    environment: string;
    accountId: string | null;
    accountGeneration: number;
};
export type NativeImageBridge = {
    capabilities: Readonly<Record<string, unknown>>;
    setAccount(input: ImageAccount): Promise<unknown>;
    selectIdentity?(input: {
        protocolVersion: 2;
        identity: ImageSessionIdentity;
    }): Promise<unknown>;
    load(input: Record<string, unknown>): Promise<ImageToken>;
    cancel(input: ImageOwner & {
        requestId: string;
    }): Promise<boolean>;
    query(input: Record<string, unknown>): Promise<{
        cache: "memory" | "disk" | "none";
    }>;
    clear(input: Record<string, unknown>): Promise<unknown>;
    release(input: ImageOwner & {
        token: string;
    }): Promise<unknown>;
};
export declare function validateImageRequest(input: ImageRequest): ImageRequest;
/** Native cache + token views. Host supplies session account generations; no account credentials are persisted. */
export declare class ScopedImageLoader {
    private account;
    private configured;
    private configurationRevision;
    private selectedIdentity;
    selectIdentity(value: ImageSessionIdentity): Promise<void>;
    private serial;
    private listeners;
    private bridge;
    readonly owner: ImageOwner;
    constructor(bridge: NativeImageBridge, owner: ImageOwner, initialAccountV3?: ImageAccount);
    get capabilities(): Readonly<Record<string, unknown>>;
    get currentAccount(): {
        appId: string;
        environment: string;
        accountId: string | null;
        generation: number;
    };
    subscribe(listener: (scope: "account" | "public") => void): () => void;
    setAccount(next: ImageAccount): Promise<void>;
    private descriptor;
    load(input: ImageRequest, scope?: ResourceScope): {
        promise: Promise<{
            binding: ImageBinding;
            token: string;
            width: number;
            height: number;
            cache: "memory" | "disk" | "network" | "local";
            durationMs: number;
        }>;
        cancel: () => void;
    };
    query(input: ImageRequest): Promise<{
        cache: "memory" | "disk" | "none";
    }>;
    clearAccount(): Promise<unknown>;
    clearPublic(): Promise<unknown>;
    preload(input: ImageRequest, scope?: ResourceScope): {
        cancel: () => void;
        promise: Promise<boolean>;
    };
    release(token: string): Promise<unknown>;
}

// identity-cleanup.d.ts
/** Native capabilities must explicitly advertise this contract. Legacy clear(account)
 * is not a safe fallback: its target is the current process account. */
export type ImageSessionIdentity = Readonly<{
    installation: string;
    appId: string;
    environment: "development" | "staging" | "production";
    accountId: string;
    generation: number;
}>;
export type ImageCleanupReceipt = Readonly<{
    protocolVersion: 2;
    identity: ImageSessionIdentity;
    status: "prepared" | "completed";
}>;
export type ImageIdentityBinding = {
    capabilities: Readonly<Record<string, unknown>>;
    prepareIdentity?(input: {
        protocolVersion: 2;
        identity: ImageSessionIdentity;
    }): Promise<unknown>;
    cleanupIdentity?(input: {
        protocolVersion: 2;
        identity: ImageSessionIdentity;
    }): Promise<unknown>;
};
export declare function validateImageIdentity(value: unknown): ImageSessionIdentity;
export declare function imageIdentityKey(value: ImageSessionIdentity): string;
export declare function validateImageCleanupReceipt(value: unknown, identity: ImageSessionIdentity, status: ImageCleanupReceipt["status"]): ImageCleanupReceipt;
export declare function createImageIdentityCleanup(binding: ImageIdentityBinding): {
    prepareIdentity: (identity: ImageSessionIdentity, signal?: AbortSignal) => Promise<Readonly<{
        protocolVersion: 2;
        identity: ImageSessionIdentity;
        status: "prepared" | "completed";
    }>>;
    cleanupIdentity: (identity: ImageSessionIdentity, signal?: AbortSignal) => Promise<Readonly<{
        protocolVersion: 2;
        identity: ImageSessionIdentity;
        status: "prepared" | "completed";
    }>>;
};

// index.d.ts
export type ImageState = "idle" | "loading" | "loaded" | "error" | "disposed";
export { ScopedImageLoader, validateImageRequest } from "./controlled.js";
export type { ImageAccount, ControlledImageSource, ImageRequest, ImageOwner, ImageToken, ImageBinding, NativeImageBridge, } from "./controlled.js";
export type ResourceScope = {
    signal: AbortSignal;
    add(release: () => void): () => void;
};
export declare class ImageLoadController {
    private generation;
    private status;
    private notify;
    constructor(notify?: (state: ImageState) => void);
    get state(): ImageState;
    begin(): number;
    complete(generation: number, success: boolean): boolean;
    dispose(): void;
}
export type CacheLocation = "memory" | "disk" | "disk/memory";
export type ImageCacheAdapter = {
    capabilities: Readonly<{
        cancelPreload: boolean;
        queryCache: boolean;
        clearCache: boolean;
        privateCache: false;
    }>;
    preload: (uri: string) => {
        promise: Promise<boolean>;
        cancel?: () => void;
    };
    queryCache?: (uris: string[]) => Promise<Record<string, CacheLocation>>;
    clearCache?: () => Promise<void>;
};
/** Public remote images only; file access requires the future controlled-file adapter. */
export declare function validatePublicImageUri(uri: unknown): string;
export declare class ImageService {
    private adapter;
    constructor(adapter: ImageCacheAdapter);
    get capabilities(): Readonly<{
        cancelPreload: boolean;
        queryCache: boolean;
        clearCache: boolean;
        privateCache: false;
    }>;
    preload(uri: string, scope: ResourceScope): Promise<boolean>;
    queryCache(uris: string[]): Promise<Record<string, CacheLocation>>;
    clearCache(): Promise<void>;
}

// native.d.ts
import { ImageService } from "./index.js";
import { ScopedImageLoader } from "./controlled.js";
import type { ImageOwner } from "./controlled.js";
export declare function createScopedNativeImageLoader(owner: ImageOwner): ScopedImageLoader;
/** Public-image adapter only. Native HTTP caches are not isolated by account. */
export declare function createNativeImageService(): ImageService;
/** Fails closed on pre-B12/Harmony bindings without the complete v2 provider. */
export declare function createNativeImageIdentityService(): {
    prepareIdentity: (identity: import("./identity-cleanup.js").ImageSessionIdentity, signal?: AbortSignal) => Promise<Readonly<{
        protocolVersion: 2;
        identity: import("./identity-cleanup.js").ImageSessionIdentity;
        status: "prepared" | "completed";
    }>>;
    cleanupIdentity: (identity: import("./identity-cleanup.js").ImageSessionIdentity, signal?: AbortSignal) => Promise<Readonly<{
        protocolVersion: 2;
        identity: import("./identity-cleanup.js").ImageSessionIdentity;
        status: "prepared" | "completed";
    }>>;
};
/** Public context only. NativeSession independently authorizes every producer;
 * returning an object from this callback never grants resource authority. */
export type NativeImageCurrentV3 = Readonly<{
    protocolVersion: 3;
    identity: Readonly<{
        installation: string;
        appId: string;
        environment: "development" | "staging" | "production";
        accountId: string | null;
        generation: number;
    }>;
    fence: Readonly<{
        installation: string;
        bootId: string;
        realmId: string;
        environment: "development" | "staging" | "production";
        generation: number;
        revision: number;
    }>;
}>;
/** Create one loader per coordinator identity. The callback must read its live
 * Current snapshot; stale loaders reject new-account requests before transport.
 * Ordinary account clearing remains cache clearing, not lifecycle retirement. */
export declare function createScopedNativeImageLoaderV3(owner: ImageOwner, readCurrent: () => NativeImageCurrentV3): Promise<ScopedImageLoader>;
