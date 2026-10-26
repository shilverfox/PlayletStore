import {
  NetworkError,
  type NetworkTransport,
  type TransportResponse,
} from "@foundation/network";
export type NetworkOwner = Readonly<{ moduleId: string; sessionId: string }>;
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
  request(
    payload: NativeNetworkRequest,
  ): Promise<TransportResponse & { requestId: string }>;
  cancel(payload: NetworkOwner & { requestId: string }): Promise<boolean>;
  cancelScope(payload: NetworkOwner): Promise<number>;
}
export type NativeNetworkTransport = NetworkTransport & {
  cancelScope: (owner: NetworkOwner) => Promise<number>;
  dispose: () => Promise<void>;
};
const maxBytes = 8 * 1024 * 1024;
let adapterSequence = 0;
function ownerValid(owner: NetworkOwner): boolean {
  return [owner.moduleId, owner.sessionId].every(
    (value) =>
      typeof value === "string" &&
      value.length > 0 &&
      value.length <= 256 &&
      !/[\x00-\x1f]/.test(value),
  );
}
function normalizeError(error: unknown, requestId: string): NetworkError {
  const code =
    error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "";
  const kind = [
    "E_CANCELLED",
    "E_DISPOSED",
    "E_STALE_FENCE",
    "E_IDENTITY_RETIRED",
  ].includes(code)
    ? "cancelled"
    : ["E_AUTH_REQUIRED", "E_SESSION_EXPIRED"].includes(code)
      ? "auth"
      : code === "E_TLS"
        ? "tls"
        : code === "E_TIMEOUT"
          ? "timeout"
          : code === "E_DECODE"
            ? "parse"
            : [
                  "E_INVALID_REQUEST",
                  "E_DUPLICATE",
                  "E_OWNER",
                  "E_BUSY",
                  "E_RESPONSE_TOO_LARGE",
                ].includes(code)
              ? "invalid-request"
              : "connection";
  return new NetworkError(kind, requestId, { cause: error });
}
function utf8Size(text: string): number {
  let size = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    size += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return size;
}
/** Inject NativeModules.FoundationNetwork from the host; this module itself never imports RN. */
export function createNativeNetworkTransport(
  binding: NativeNetworkBinding,
  options: {
    owner: () => NetworkOwner;
    maxResponseBytes?: number;
    /** Only the strict v2 fenced facade may enable this; v1 must reject native auth markers. */
    allowNativeSession?: boolean;
  },
): NativeNetworkTransport {
  const limit = options.maxResponseBytes ?? 1024 * 1024;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxBytes)
    throw new Error("Invalid native response byte limit");
  if (
    !binding ||
    !["request", "cancel", "cancelScope"].every(
      (key) => typeof binding[key as keyof NativeNetworkBinding] === "function",
    )
  )
    throw new Error("Native network capability is not installed");
  const adapterId = `${Date.now().toString(36)}:${++adapterSequence}`;
  let sequence = 0,
    disposed = false;
  const active = new Map<
    string,
    { owner: NetworkOwner; stop: () => void; cancel: () => Promise<void> }
  >();
  const transport: NetworkTransport = (request, signal) => {
    if (request.nativeSession && options.allowNativeSession !== true)
      return Promise.reject(new NetworkError("auth", request.requestId));
    const nativeId = `native-network:${adapterId}:${++sequence}`;
    let owner: NetworkOwner;
    try {
      owner = Object.freeze({ ...options.owner() });
      if (!ownerValid(owner)) throw new Error("Invalid native task owner");
    } catch (error) {
      return Promise.reject(
        new NetworkError("invalid-request", request.requestId, {
          cause: error,
        }),
      );
    }
    if (disposed || signal.aborted)
      return Promise.reject(new NetworkError("cancelled", request.requestId));
    const payload: NativeNetworkRequest = {
      ...request,
      requestId: nativeId,
      taskId: request.requestId,
      protocolVersion: 1,
      ...owner,
      maxResponseBytes: limit,
    };
    return new Promise<TransportResponse>((resolve, reject) => {
      let settled = false;
      const finish = (error: unknown, response?: TransportResponse) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", cancel);
        active.delete(nativeId);
        if (error !== null) reject(error);
        else resolve(response as TransportResponse);
      };
      const stop = () =>
        finish(new NetworkError("cancelled", request.requestId));
      const cancelNative = async () => {
        stop();
        // Native request was queued before cancellation; bridge FIFO keeps cancel behind start.
        try {
          await binding.cancel({ ...owner, requestId: nativeId });
        } catch {
          /* JS task already terminated; module invalidation provides final cleanup. */
        }
      };
      const cancel = () => {
        void cancelNative();
      };
      active.set(nativeId, { owner, stop, cancel: cancelNative });
      signal.addEventListener("abort", cancel, { once: true });
      let result: Promise<TransportResponse & { requestId: string }>;
      try {
        result = Promise.resolve(binding.request(payload));
      } catch (error) {
        finish(normalizeError(error, request.requestId));
        return;
      }
      result.then(
        (response) => {
          if (settled) return;
          if (
            !response ||
            typeof response !== "object" ||
            response.requestId !== nativeId ||
            !Number.isInteger(response.status) ||
            response.status < 100 ||
            response.status > 599 ||
            typeof response.bodyText !== "string" ||
            !response.headers ||
            typeof response.headers !== "object" ||
            Array.isArray(response.headers) ||
            Object.values(response.headers).some(
              (value) => typeof value !== "string",
            ) ||
            utf8Size(response.bodyText) > limit
          ) {
            finish(new NetworkError("invalid-request", request.requestId));
            return;
          }
          finish(null, {
            status: response.status,
            headers: response.headers,
            bodyText: response.bodyText,
          });
        },
        (error) => finish(normalizeError(error, request.requestId)),
      );
      if (signal.aborted) cancel();
    });
  };
  const result = transport as NativeNetworkTransport;
  result.cancelScope = async (owner) => {
    if (!ownerValid(owner)) throw new Error("Invalid cancellation owner");
    const cancelled = binding.cancelScope({ ...owner });
    for (const entry of [...active.values()])
      if (
        entry.owner.moduleId === owner.moduleId &&
        entry.owner.sessionId === owner.sessionId
      )
        entry.stop();
    return cancelled;
  };
  result.dispose = async () => {
    disposed = true;
    // Idempotent cleanup; only this adapter's active attempts, never another adapter's scope.
    const pending = [...active.values()].map((entry) => entry.cancel());
    await Promise.allSettled(pending);
  };
  return result;
}
export { createNativeDownloader } from "./download.ts";
export type {
  NativeDownloadBinding,
  NativeDownloadRequest,
  NativeDownloadResult,
  DownloadInput,
  DownloadProgress,
} from "./download.ts";
export { createNativeUploader } from "./upload.ts";
export type {
  TransferProgress,
  UploadBody,
  UploadInput,
  NativeUploadRequest,
  NativeUploadResult,
  NativeUploadBinding,
} from "./upload.ts";

export { networkSessionIdentityKey } from "./session-contract.ts";
export type {
  NetworkSessionFence,
  NetworkSessionIdentity,
  FencedSessionNetworkProvider,
} from "./session-contract.ts";
