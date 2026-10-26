/** Transport-independent request policy. Does not import native modules or other SDK packages. */
export type NetworkErrorCode = "cancelled" | "timeout" | "tls" | "connection" | "http" | "parse" | "auth" | "invalid-request";
export declare class NetworkError extends Error {
    readonly code: NetworkErrorCode;
    readonly requestId: string;
    readonly status: number | undefined;
    readonly cause: unknown;
    constructor(code: NetworkErrorCode, requestId: string, options?: {
        status?: number;
        cause?: unknown;
    });
}
export type RequestContext = Readonly<{
    baseUrl: string;
    environmentId: string;
    moduleId: string;
    sessionId: string;
}>;
export type AuthSnapshot = Readonly<{
    scopeId: string;
    generation: number;
    authorization?: string;
    /** Credential stays native. Only a fenced native transport may consume this marker. */
    nativeSession?: true;
    signal?: AbortSignal;
}>;
export interface AuthProvider {
    capture(context: RequestContext, signal: AbortSignal): AuthSnapshot | Promise<AuthSnapshot>;
    refresh(snapshot: AuthSnapshot, context: RequestContext, signal: AbortSignal): Promise<AuthSnapshot>;
    isCurrent(snapshot: AuthSnapshot, context: RequestContext): boolean;
}
export type TransportRequest = Readonly<{
    requestId: string;
    url: string;
    method: string;
    headers: Readonly<Record<string, string>>;
    body?: string;
    nativeSession?: true;
}>;
export type TransportResponse = Readonly<{
    status: number;
    headers: Readonly<Record<string, string>>;
    bodyText: string;
}>;
/** Exactly one transport send; retries, auth refresh and timeout belong to NetworkClient. */
export type NetworkTransport = (request: TransportRequest, signal: AbortSignal) => Promise<TransportResponse>;
export type RetryPolicy = Readonly<{
    maxRetries: number;
    baseDelayMs: number;
    maxDelayMs?: number;
    statuses?: readonly number[];
    retryConnectionErrors?: boolean;
}>;
export type NetworkRequest = Readonly<{
    path: string;
    method?: string;
    query?: Readonly<Record<string, string | number | boolean | null | undefined>>;
    headers?: Readonly<Record<string, string>>;
    json?: unknown;
    body?: string;
    responseType?: "json" | "text" | "none";
    auth?: boolean;
    retry?: RetryPolicy;
    idempotencyKey?: string;
}>;
export type NetworkResponse<T> = Readonly<{
    requestId: string;
    status: number;
    headers: Readonly<Record<string, string>>;
    data: T;
    attempts: number;
}>;
export type NetworkTask<T> = Readonly<{
    requestId: string;
    promise: Promise<NetworkResponse<T>>;
    cancel: () => void;
}>;
/** Safe by construction: never emits URL, headers, tokens, cookies or body. */
export type NetworkEvent = Readonly<{
    requestId: string;
    environmentId: string;
    moduleId: string;
    sessionId: string;
    phase: "started" | "retry" | "auth-refresh" | "finished";
    attempts: number;
    durationMs: number;
    outcome?: "success" | NetworkErrorCode;
    status?: number;
}>;
export type NetworkClientOptions = Readonly<{
    transport: NetworkTransport;
    context: () => RequestContext;
    auth?: AuthProvider;
    timeoutMs?: number;
    refreshTimeoutMs?: number;
    allowInsecureHttp?: boolean;
    onEvent?: (event: NetworkEvent) => void;
    /** Once per shared refresh failure. Session provider owns invalidation and secure storage. */
    onAuthFailure?: (snapshot: AuthSnapshot, error: unknown) => void | Promise<void>;
}>;
export declare class NetworkClient {
    private readonly options;
    private readonly id;
    private sequence;
    private disposed;
    private readonly tasks;
    private readonly refreshes;
    constructor(options: NetworkClientOptions);
    request<T = unknown>(request: NetworkRequest, options?: {
        timeoutMs?: number;
        signal?: AbortSignal;
    }): NetworkTask<T>;
    private refresh;
    cancelScope(moduleId: string, sessionId: string): void;
    dispose(): void;
}
export declare function createNetworkClient(options: NetworkClientOptions): NetworkClient;
/** Fetch adapter is a single send with no retries. RN redirect behavior requires device verification. */
export declare function createFetchTransport(fetchImpl?: typeof fetch): NetworkTransport;
/** Future native transport/files contract only; no native bridge or file implementation here. */
export type FileTransfer = Readonly<{
    requestId: string;
    controlledFileUri: string;
    signal: AbortSignal;
    onProgress?: (event: {
        requestId: string;
        transferredBytes: number;
        totalBytes?: number;
    }) => void;
}>;
export interface NativeNetworkAdapter {
    request: NetworkTransport;
    cancel(requestId: string): void | Promise<void>;
    upload(request: TransportRequest, transfer: FileTransfer): Promise<TransportResponse>;
    download(request: TransportRequest, transfer: FileTransfer): Promise<{
        requestId: string;
        stagedFileUri: string;
        bytes: number;
    }>;
}
