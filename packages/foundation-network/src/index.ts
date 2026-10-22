/** Transport-independent request policy. Does not import native modules or other SDK packages. */
export type NetworkErrorCode =
  | "cancelled"
  | "timeout"
  | "tls"
  | "connection"
  | "http"
  | "parse"
  | "auth"
  | "invalid-request";
export class NetworkError extends Error {
  readonly code: NetworkErrorCode;
  readonly requestId: string;
  readonly status: number | undefined;
  readonly cause: unknown;
  constructor(
    code: NetworkErrorCode,
    requestId: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(`Network request ${code}`);
    this.cause = options.cause;
    this.name = "NetworkError";
    this.code = code;
    this.requestId = requestId;
    this.status = options.status;
  }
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
  capture(
    context: RequestContext,
    signal: AbortSignal,
  ): AuthSnapshot | Promise<AuthSnapshot>;
  refresh(
    snapshot: AuthSnapshot,
    context: RequestContext,
    signal: AbortSignal,
  ): Promise<AuthSnapshot>;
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
export type NetworkTransport = (
  request: TransportRequest,
  signal: AbortSignal,
) => Promise<TransportResponse>;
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
  query?: Readonly<
    Record<string, string | number | boolean | null | undefined>
  >;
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
  onAuthFailure?: (
    snapshot: AuthSnapshot,
    error: unknown,
  ) => void | Promise<void>;
}>;
const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const defaultRetryStatuses = [408, 429, 500, 502, 503, 504];
let clientSequence = 0;
const terminalErrors = new WeakMap<AbortSignal, NetworkError>();
function abortTask(controller: AbortController, error: NetworkError): void {
  if (controller.signal.aborted) return;
  terminalErrors.set(controller.signal, error);
  controller.abort();
}
function abortError(signal: AbortSignal, requestId: string): NetworkError {
  const stored = terminalErrors.get(signal);
  if (stored) return stored;
  return new NetworkError("cancelled", requestId);
}
function duration(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
}
function checkAbort(signal: AbortSignal, requestId: string): void {
  if (signal.aborted) throw abortError(signal, requestId);
}
function wait<T>(
  work: Promise<T>,
  signal: AbortSignal,
  requestId: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancelled = () => {
      cleanup();
      reject(abortError(signal, requestId));
    };
    const cleanup = () => signal.removeEventListener("abort", cancelled);
    signal.addEventListener("abort", cancelled, { once: true });
    // Always observe work even when cancellation already occurred, preventing orphan rejections.
    work.then(
      (value) => {
        cleanup();
        if (!signal.aborted) resolve(value);
      },
      (error) => {
        cleanup();
        if (!signal.aborted) reject(error);
      },
    );
    if (signal.aborted) cancelled();
  });
}
function sleep(
  ms: number,
  signal: AbortSignal,
  requestId: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    const cancel = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      reject(abortError(signal, requestId));
    };
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
  });
}
function normalizeHeaders(
  input: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const output: Record<string, string> = Object.create(null) as Record<
    string,
    string
  >;
  for (const [key, value] of Object.entries(input)) {
    if (
      !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) ||
      typeof value !== "string" ||
      /[\r\n\x00]/.test(value)
    )
      throw new Error("Invalid HTTP header");
    const name = key.toLowerCase();
    if (Object.hasOwn(output, name))
      throw new Error("Duplicate case-insensitive header");
    output[name] = value;
  }
  return output;
}
function checkSnapshot(snapshot: AuthSnapshot): void {
  if (
    !snapshot.scopeId ||
    !Number.isSafeInteger(snapshot.generation) ||
    snapshot.generation < 0 ||
    (snapshot.nativeSession !== undefined && snapshot.nativeSession !== true) ||
    (snapshot.nativeSession === true && snapshot.authorization !== undefined) ||
    (snapshot.authorization !== undefined &&
      (typeof snapshot.authorization !== "string" ||
        /[\r\n\x00]/.test(snapshot.authorization)))
  )
    throw new Error("Invalid auth snapshot");
}
function retryPolicy(policy: RetryPolicy | undefined): RetryPolicy {
  const result = policy ?? { maxRetries: 0, baseDelayMs: 100 };
  if (
    !Number.isSafeInteger(result.maxRetries) ||
    result.maxRetries < 0 ||
    result.maxRetries > 10 ||
    !Number.isSafeInteger(result.baseDelayMs) ||
    result.baseDelayMs < 0 ||
    result.baseDelayMs > 2_147_483_647 ||
    (result.maxDelayMs !== undefined &&
      (!Number.isSafeInteger(result.maxDelayMs) ||
        result.maxDelayMs < 0 ||
        result.maxDelayMs > 2_147_483_647)) ||
    result.statuses?.some(
      (status) => !Number.isInteger(status) || status < 400 || status > 599,
    )
  )
    throw new Error("Invalid retry policy");
  return {
    ...result,
    ...(result.statuses ? { statuses: [...result.statuses] } : {}),
  };
}
export class NetworkClient {
  private readonly options: NetworkClientOptions;
  private readonly id = ++clientSequence;
  private sequence = 0;
  private disposed = false;
  private readonly tasks = new Map<
    string,
    { context: RequestContext; controller: AbortController }
  >();
  private readonly refreshes = new Map<
    string,
    { controller: AbortController; promise: Promise<AuthSnapshot> }
  >();
  constructor(options: NetworkClientOptions) {
    if (
      !duration(options.timeoutMs ?? 10_000) ||
      !duration(options.refreshTimeoutMs ?? 15_000)
    )
      throw new Error("Invalid network timeout");
    this.options = options;
  }
  request<T = unknown>(
    request: NetworkRequest,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): NetworkTask<T> {
    const requestId = `network:${this.id}:${++this.sequence}`;
    const controller = new AbortController();
    const cancel = () =>
      abortTask(controller, new NetworkError("cancelled", requestId));
    const started = Date.now();
    let context: RequestContext;
    try {
      context = Object.freeze({ ...this.options.context() });
    } catch (error) {
      return {
        requestId,
        cancel,
        promise: Promise.reject(
          new NetworkError("invalid-request", requestId, { cause: error }),
        ),
      };
    }
    this.tasks.set(requestId, { context, controller });
    const detach: (() => void)[] = [];
    const link = (signal: AbortSignal | undefined) => {
      if (!signal) return;
      signal.addEventListener("abort", cancel, { once: true });
      detach.push(() => signal.removeEventListener("abort", cancel));
      if (signal.aborted) cancel();
    };
    link(options.signal);
    if (this.disposed) cancel();
    const timeoutMs = options.timeoutMs ?? this.options.timeoutMs ?? 10_000;
    let attempts = 0;
    const emit = (
      phase: NetworkEvent["phase"],
      extra: Partial<NetworkEvent> = {},
    ) => {
      try {
        this.options.onEvent?.({
          requestId,
          environmentId: context.environmentId,
          moduleId: context.moduleId,
          sessionId: context.sessionId,
          phase,
          attempts,
          durationMs: Date.now() - started,
          ...extra,
        });
      } catch {
        /* Observability must not change request outcome. */
      }
    };
    const timer = duration(timeoutMs)
      ? setTimeout(
          () => abortTask(controller, new NetworkError("timeout", requestId)),
          timeoutMs,
        )
      : undefined;
    const execute = async (): Promise<NetworkResponse<T>> => {
      const signal = controller.signal;
      checkAbort(signal, requestId);
      let base: URL,
        url: URL,
        method: string,
        headers: Record<string, string>,
        body: string | undefined,
        policy: RetryPolicy;
      try {
        if (!duration(timeoutMs)) throw new Error("Invalid request timeout");
        if (
          ![context.environmentId, context.moduleId, context.sessionId].every(
            (value) => typeof value === "string" && value.length > 0,
          )
        )
          throw new Error("Invalid context identity");
        base = new URL(context.baseUrl);
        if (
          base.username ||
          base.password ||
          !["https:", "http:"].includes(base.protocol) ||
          (!this.options.allowInsecureHttp && base.protocol !== "https:")
        )
          throw new Error("Invalid base URL");
        if (
          typeof request.path !== "string" ||
          !request.path ||
          /[\r\n\x00]/.test(request.path)
        )
          throw new Error("Invalid request path");
        url = new URL(request.path, base);
        if (
          url.origin !== base.origin ||
          url.username ||
          url.password ||
          url.hash
        )
          throw new Error("Request must remain on configured origin");
        for (const [key, value] of Object.entries(request.query ?? {}))
          if (value !== null && value !== undefined) {
            if (typeof value === "number" && !Number.isFinite(value))
              throw new Error("Invalid query number");
            url.searchParams.set(key, String(value));
          }
        method = (request.method ?? "GET").toUpperCase();
        if (
          ![
            "GET",
            "HEAD",
            "OPTIONS",
            "POST",
            "PUT",
            "PATCH",
            "DELETE",
          ].includes(method)
        )
          throw new Error("Unsupported method");
        headers = normalizeHeaders(request.headers);
        if (request.body !== undefined && request.json !== undefined)
          throw new Error("Only one body representation is allowed");
        if (
          (method === "GET" || method === "HEAD") &&
          (request.body !== undefined || request.json !== undefined)
        )
          throw new Error("GET/HEAD body is invalid");
        body = request.body;
        if (body !== undefined && typeof body !== "string")
          throw new Error("Only text or JSON body is supported");
        if (request.json !== undefined) {
          body = JSON.stringify(request.json);
          if (body === undefined)
            throw new Error("JSON body must be serializable");
          headers["content-type"] ??= "application/json";
        }
        if (request.idempotencyKey !== undefined) {
          if (
            !request.idempotencyKey ||
            /[\r\n\x00]/.test(request.idempotencyKey)
          )
            throw new Error("Invalid idempotency key");
          headers["idempotency-key"] = request.idempotencyKey;
        }
        if (
          request.responseType !== undefined &&
          !["json", "text", "none"].includes(request.responseType)
        )
          throw new Error("Invalid responseType");
        policy = retryPolicy(request.retry);
      } catch (error) {
        throw new NetworkError("invalid-request", requestId, { cause: error });
      }
      const auth = request.auth === false ? undefined : this.options.auth;
      let snapshot: AuthSnapshot | undefined;
      if (auth) {
        try {
          snapshot = await wait(
            Promise.resolve(auth.capture(context, signal)),
            signal,
            requestId,
          );
          checkSnapshot(snapshot);
          snapshot = Object.freeze({ ...snapshot });
        } catch (error) {
          checkAbort(signal, requestId);
          throw new NetworkError("auth", requestId, { cause: error });
        }
        link(snapshot.signal);
        checkAbort(signal, requestId);
        if (!snapshot.authorization && snapshot.nativeSession !== true)
          throw new NetworkError("auth", requestId);
      }
      const guard = () => {
        checkAbort(signal, requestId);
        if (auth && snapshot && !auth.isCurrent(snapshot, context)) {
          cancel();
          checkAbort(signal, requestId);
        }
      };
      let retryCount = 0,
        refreshed = false;
      emit("started");
      while (true) {
        guard();
        const sendingHeaders = { ...headers };
        if (auth && snapshot) {
          if (
            snapshot.nativeSession &&
            Object.hasOwn(sendingHeaders, "authorization")
          )
            throw new NetworkError("auth", requestId);
          delete sendingHeaders.authorization;
          if (snapshot.authorization !== undefined)
            sendingHeaders.authorization = snapshot.authorization;
        }
        attempts++;
        let response: TransportResponse;
        try {
          response = await wait(
            this.options.transport(
              {
                requestId,
                url: url.href,
                method,
                headers: sendingHeaders,
                ...(snapshot?.nativeSession
                  ? { nativeSession: true as const }
                  : {}),
                ...(body === undefined ? {} : { body }),
              },
              signal,
            ),
            signal,
            requestId,
          );
          guard();
          if (
            !Number.isInteger(response.status) ||
            response.status < 100 ||
            response.status > 599 ||
            typeof response.bodyText !== "string"
          )
            throw new Error("Invalid transport response");
        } catch (error) {
          guard();
          if (error instanceof NetworkError && error.code !== "connection")
            throw error;
          const retry =
            (safeMethods.has(method) || !!request.idempotencyKey) &&
            retryCount < policy.maxRetries &&
            policy.retryConnectionErrors !== false;
          if (!retry)
            throw new NetworkError("connection", requestId, { cause: error });
          emit("retry", { outcome: "connection" });
          await sleep(
            Math.min(
              policy.maxDelayMs ?? 30_000,
              policy.baseDelayMs * 2 ** retryCount++,
            ),
            signal,
            requestId,
          );
          continue;
        }
        if (
          response.status === 401 &&
          auth &&
          snapshot &&
          !refreshed &&
          (safeMethods.has(method) || !!request.idempotencyKey)
        ) {
          refreshed = true;
          const previous = snapshot;
          try {
            // Another request may already have refreshed while this 401 was in flight.
            const current = await wait(
              Promise.resolve(auth.capture(context, signal)),
              signal,
              requestId,
            );
            checkSnapshot(current);
            if (
              current.scopeId !== previous.scopeId ||
              current.generation !== previous.generation
            ) {
              cancel();
              checkAbort(signal, requestId);
            }
            if (
              current.authorization &&
              current.authorization !== previous.authorization
            )
              snapshot = current;
            else {
              emit("auth-refresh", { status: 401 });
              snapshot = await wait(
                this.refresh(previous, context, requestId),
                signal,
                requestId,
              );
            }
            checkSnapshot(snapshot);
            snapshot = Object.freeze({ ...snapshot });
          } catch (error) {
            guard();
            throw new NetworkError("auth", requestId, {
              status: 401,
              cause: error,
            });
          }
          if (
            snapshot.scopeId !== previous.scopeId ||
            snapshot.generation !== previous.generation
          ) {
            cancel();
            checkAbort(signal, requestId);
          }
          link(snapshot.signal);
          guard();
          continue;
        }
        if (response.status < 200 || response.status >= 300) {
          const retry =
            (safeMethods.has(method) || !!request.idempotencyKey) &&
            retryCount < policy.maxRetries &&
            (policy.statuses ?? defaultRetryStatuses).includes(response.status);
          if (!retry)
            throw new NetworkError("http", requestId, {
              status: response.status,
            });
          emit("retry", { outcome: "http", status: response.status });
          await sleep(
            Math.min(
              policy.maxDelayMs ?? 30_000,
              policy.baseDelayMs * 2 ** retryCount++,
            ),
            signal,
            requestId,
          );
          continue;
        }
        let data: unknown;
        try {
          data =
            request.responseType === "none" ||
            response.status === 204 ||
            method === "HEAD"
              ? undefined
              : request.responseType === "text"
                ? response.bodyText
                : JSON.parse(response.bodyText);
        } catch (error) {
          throw new NetworkError("parse", requestId, {
            status: response.status,
            cause: error,
          });
        }
        guard();
        return {
          requestId,
          status: response.status,
          headers: response.headers,
          data: data as T,
          attempts,
        };
      }
    };
    const promise = wait(
      Promise.resolve().then(execute),
      controller.signal,
      requestId,
    )
      .then(
        (value) => {
          emit("finished", { outcome: "success", status: value.status });
          return value;
        },
        (error) => {
          const normalized =
            error instanceof NetworkError
              ? error
              : new NetworkError("connection", requestId, { cause: error });
          emit("finished", {
            outcome: normalized.code,
            ...(normalized.status === undefined
              ? {}
              : { status: normalized.status }),
          });
          throw normalized;
        },
      )
      .finally(() => {
        if (timer !== undefined) clearTimeout(timer);
        detach.forEach((release) => release());
        this.tasks.delete(requestId);
      });
    return { requestId, promise, cancel };
  }
  private refresh(
    snapshot: AuthSnapshot,
    context: RequestContext,
    requestId: string,
  ): Promise<AuthSnapshot> {
    const key = JSON.stringify([
      context.environmentId,
      snapshot.scopeId,
      snapshot.generation,
    ]);
    const existing = this.refreshes.get(key);
    if (existing) return existing.promise;
    const auth = this.options.auth;
    if (!auth) return Promise.reject(new Error("No auth provider"));
    const controller = new AbortController();
    const cancel = () => controller.abort();
    snapshot.signal?.addEventListener("abort", cancel, { once: true });
    if (snapshot.signal?.aborted || this.disposed) cancel();
    const timer = setTimeout(
      () => controller.abort(),
      this.options.refreshTimeoutMs ?? 15_000,
    );
    const promise = wait(
      Promise.resolve().then(() => {
        if (controller.signal.aborted) throw new Error("Auth refresh aborted");
        return auth.refresh(snapshot, context, controller.signal);
      }),
      controller.signal,
      requestId,
    )
      .catch((error) => {
        if (auth.isCurrent(snapshot, context)) {
          try {
            Promise.resolve(
              this.options.onAuthFailure?.(snapshot, error),
            ).catch(() => {});
          } catch {
            /* Provider owns auth invalidation. */
          }
        }
        throw error;
      })
      .finally(() => {
        clearTimeout(timer);
        snapshot.signal?.removeEventListener("abort", cancel);
        if (this.refreshes.get(key)?.controller === controller)
          this.refreshes.delete(key);
      });
    this.refreshes.set(key, { controller, promise });
    return promise;
  }
  cancelScope(moduleId: string, sessionId: string): void {
    for (const [requestId, task] of this.tasks)
      if (
        task.context.moduleId === moduleId &&
        task.context.sessionId === sessionId
      )
        abortTask(task.controller, new NetworkError("cancelled", requestId));
  }
  dispose(): void {
    this.disposed = true;
    for (const [requestId, task] of this.tasks)
      abortTask(task.controller, new NetworkError("cancelled", requestId));
    for (const flight of this.refreshes.values()) flight.controller.abort();
  }
}
export function createNetworkClient(
  options: NetworkClientOptions,
): NetworkClient {
  return new NetworkClient(options);
}
/** Fetch adapter is a single send with no retries. RN redirect behavior requires device verification. */
export function createFetchTransport(
  fetchImpl: typeof fetch = globalThis.fetch,
): NetworkTransport {
  return async (request, signal) => {
    if (request.nativeSession)
      throw new NetworkError("auth", request.requestId);
    const response = await fetchImpl(request.url, {
      method: request.method,
      headers: request.headers,
      ...(request.body === undefined ? {} : { body: request.body }),
      signal,
      redirect: "error",
      credentials: "omit",
    });
    const headers: Record<string, string> = Object.create(null) as Record<
      string,
      string
    >;
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return {
      status: response.status,
      headers,
      bodyText: await response.text(),
    };
  };
}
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
  upload(
    request: TransportRequest,
    transfer: FileTransfer,
  ): Promise<TransportResponse>;
  download(
    request: TransportRequest,
    transfer: FileTransfer,
  ): Promise<{ requestId: string; stagedFileUri: string; bytes: number }>;
}
