import { NetworkError } from "../../foundation-network/src/index.ts";
import type { NetworkOwner } from "./index.ts";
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
  cancel(input: NetworkOwner & { requestId: string }): Promise<boolean>;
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
let instances = 0;
function validHandle(handle: string): boolean {
  return (
    typeof handle === "string" &&
    handle.length <= 1024 &&
    handle.startsWith("staging/") &&
    handle
      .split("/")
      .every(
        (part) =>
          /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part) &&
          part !== "." &&
          part !== "..",
      )
  );
}
export function createNativeDownloader(
  binding: NativeDownloadBinding,
  options: {
    owner: () => NetworkOwner;
    maxBytes?: number;
    headers?: () => Readonly<Record<string, string>>;
    subscribeProgress?: (
      listener: (event: DownloadProgress) => void,
    ) => () => void;
    onProgress?: (event: DownloadProgress) => void;
  },
) {
  if (
    typeof binding?.download !== "function" ||
    typeof binding?.cancel !== "function"
  )
    throw new Error("Native download capability is not installed");
  const maxBytes = options.maxBytes ?? 512 * 1024 * 1024;
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > 512 * 1024 * 1024
  )
    throw new Error("Invalid native download byte limit");
  const id = `${Date.now().toString(36)}:${++instances}`;
  let sequence = 0,
    disposed = false;
  const active = new Map<string, () => Promise<void>>();
  const downloadWithResult = (
    input: DownloadInput,
  ): Promise<NativeDownloadResult> => {
    const requestId = `native-download:${id}:${++sequence}`;
    if (disposed || input.signal.aborted)
      return Promise.reject(new NetworkError("cancelled", requestId));
    let owner: NetworkOwner, headers: Readonly<Record<string, string>>;
    try {
      if (
        !validHandle(input.destinationHandle) ||
        !Number.isSafeInteger(input.expectedSize) ||
        input.expectedSize < 0 ||
        input.expectedSize > maxBytes
      )
        throw new Error("Invalid staging handle or download size");
      const url = new URL(input.url);
      if (
        url.username ||
        url.password ||
        url.hash ||
        !(
          url.protocol === "https:" ||
          (url.protocol === "http:" &&
            ["localhost", "127.0.0.1"].includes(url.hostname))
        )
      )
        throw new Error("Invalid download URL");
      owner = Object.freeze({ ...options.owner() });
      if (
        ![owner.moduleId, owner.sessionId].every(
          (value) =>
            typeof value === "string" &&
            value.length > 0 &&
            value.length <= 256 &&
            !/[\x00-\x1f]/.test(value),
        )
      )
        throw new Error("Invalid download owner");
      headers = Object.freeze({ ...options.headers?.() });
      for (const [key, value] of Object.entries(headers))
        if (
          !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) ||
          typeof value !== "string" ||
          /[\r\n\x00]/.test(value)
        )
          throw new Error("Invalid download header");
    } catch (error) {
      return Promise.reject(
        new NetworkError("invalid-request", requestId, { cause: error }),
      );
    }
    return new Promise((resolve, reject) => {
      let terminal = false;
      let lastBytes = -1,
        lastTime = 0;
      let releaseProgress: (() => void) | undefined;
      const finish = (error: unknown, result?: NativeDownloadResult) => {
        if (terminal) return;
        terminal = true;
        input.signal.removeEventListener("abort", cancel);
        active.delete(requestId);
        try {
          releaseProgress?.();
        } catch {}
        if (error !== null) reject(error);
        else resolve(result!);
      };
      const cancelNative = async () => {
        finish(new NetworkError("cancelled", requestId));
        try {
          await binding.cancel({ ...owner, requestId });
        } catch {}
      };
      const cancel = () => {
        void cancelNative();
      };
      active.set(requestId, cancelNative);
      input.signal.addEventListener("abort", cancel, { once: true });
      try {
        releaseProgress = options.subscribeProgress?.((event) => {
          if (
            terminal ||
            event.requestId !== requestId ||
            event.moduleId !== owner.moduleId ||
            event.sessionId !== owner.sessionId ||
            event.direction !== "download" ||
            event.totalBytes !== input.expectedSize ||
            event.transferredBytes <= lastBytes ||
            !Number.isSafeInteger(event.transferredBytes) ||
            event.transferredBytes < 0 ||
            event.transferredBytes > input.expectedSize
          )
            return;
          const now = Date.now();
          if (
            event.transferredBytes !== input.expectedSize &&
            now - lastTime < 100
          )
            return;
          lastTime = now;
          lastBytes = event.transferredBytes;
          try {
            options.onProgress?.({ ...event });
          } catch {}
        });
        if (terminal || input.signal.aborted) {
          try {
            releaseProgress?.();
          } catch {}
          if (!terminal) cancel();
          return;
        }
        Promise.resolve(
          binding.download({
            protocolVersion: 1,
            requestId,
            taskId: requestId,
            ...owner,
            url: input.url,
            destinationHandle: input.destinationHandle,
            expectedSize: input.expectedSize,
            maxBytes,
            headers,
          }),
        ).then(
          (result) => {
            if (terminal) return;
            if (
              !result ||
              result.requestId !== requestId ||
              result.handle !== input.destinationHandle ||
              result.size !== input.expectedSize ||
              !/^[a-f0-9]{64}$/.test(result.sha256)
            ) {
              finish(new NetworkError("invalid-request", requestId));
              return;
            }
            finish(null, result);
          },
          (error) => {
            const code =
              error && typeof error === "object" && "code" in error
                ? String(error.code)
                : "";
            finish(
              new NetworkError(
                code === "E_CANCELLED" || code === "E_DISPOSED"
                  ? "cancelled"
                  : code === "E_TLS"
                    ? "tls"
                    : code === "E_TIMEOUT"
                      ? "timeout"
                      : code === "E_HTTP"
                        ? "http"
                        : [
                              "E_INVALID_REQUEST",
                              "E_DUPLICATE",
                              "E_OWNER",
                              "E_SIZE",
                              "E_FILE",
                              "E_RESPONSE_TOO_LARGE",
                              "E_BUSY",
                            ].includes(code)
                          ? "invalid-request"
                          : "connection",
                requestId,
                { cause: error },
              ),
            );
          },
        );
      } catch (error) {
        finish(new NetworkError("connection", requestId, { cause: error }));
      }
      if (input.signal.aborted) cancel();
    });
  };
  return {
    download: async (input: DownloadInput): Promise<void> => {
      await downloadWithResult(input);
    },
    downloadWithResult,
    dispose: async () => {
      disposed = true;
      await Promise.allSettled([...active.values()].map((cancel) => cancel()));
    },
  };
}
