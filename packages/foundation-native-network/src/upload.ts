import { NetworkError } from "../../foundation-network/src/index.ts";
import type { NetworkOwner } from "./index.ts";
export type TransferProgress = Readonly<{
  requestId: string;
  moduleId: string;
  sessionId: string;
  direction: "upload" | "download";
  transferredBytes: number;
  totalBytes: number;
}>;
export type UploadBody =
  | { kind: "raw"; contentType: string }
  | {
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
export type NativeUploadRequest = Omit<UploadInput, "signal" | "method"> &
  NetworkOwner & {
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
  cancel(input: NetworkOwner & { requestId: string }): Promise<boolean>;
}
let sequence = 0;
const utf8 = (s: string) => {
  let n = 0;
  for (const c of s) {
    const p = c.codePointAt(0)!;
    if (p >= 0xd800 && p <= 0xdfff) throw Error("Invalid Unicode");
    n += p < 128 ? 1 : p < 2048 ? 2 : p < 65536 ? 3 : 4;
  }
  return n;
};
export function createNativeUploader(
  binding: NativeUploadBinding,
  options: {
    owner: () => NetworkOwner;
    headers?: () => Readonly<Record<string, string>>;
    maxBytes?: number;
    maxResponseBytes?: number;
    subscribeProgress?: (
      listener: (event: TransferProgress) => void,
    ) => () => void;
    onProgress?: (event: TransferProgress) => void;
  },
) {
  const maxBytes = options.maxBytes ?? 512 * 1024 * 1024,
    maxResponseBytes = options.maxResponseBytes ?? 1024 * 1024;
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > 512 * 1024 * 1024 ||
    !Number.isSafeInteger(maxResponseBytes) ||
    maxResponseBytes < 1 ||
    maxResponseBytes > 8 * 1024 * 1024 ||
    typeof binding?.upload !== "function" ||
    typeof binding?.cancel !== "function"
  )
    throw Error("Invalid native upload configuration");
  let disposed = false;
  const active = new Map<string, () => Promise<void>>();
  const upload = (input: UploadInput): Promise<NativeUploadResult> => {
    const requestId = `native-upload:${Date.now().toString(36)}:${++sequence}`;
    if (disposed || input.signal.aborted)
      return Promise.reject(new NetworkError("cancelled", requestId));
    let payload: NativeUploadRequest;
    try {
      const owner = Object.freeze({ ...options.owner() });
      if (
        ![owner.moduleId, owner.sessionId].every(
          (v) =>
            typeof v === "string" &&
            v.length > 0 &&
            v.length <= 256 &&
            !/[\x00-\x1f]/.test(v),
        )
      )
        throw Error("owner");
      const url = new URL(input.url);
      if (
        input.url.length > 4096 ||
        url.username ||
        url.password ||
        url.hash ||
        !(
          url.protocol === "https:" ||
          (url.protocol === "http:" &&
            ["localhost", "127.0.0.1"].includes(url.hostname))
        )
      )
        throw Error("url");
      if (
        !input.sourceHandle.startsWith("staging/") ||
        input.sourceHandle.length > 1024 ||
        !input.sourceHandle
          .split("/")
          .every(
            (p) =>
              /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(p) &&
              p !== "." &&
              p !== "..",
          ) ||
        !Number.isSafeInteger(input.expectedSize) ||
        input.expectedSize < 0 ||
        input.expectedSize > maxBytes ||
        !/^[a-f0-9]{64}$/.test(input.expectedSha256)
      )
        throw Error("file");
      const body = JSON.parse(JSON.stringify(input.body)) as UploadBody;
      if (
        !["raw", "multipart"].includes(body.kind) ||
        !/^[-A-Za-z0-9!#$&^_.+]+\/[-A-Za-z0-9!#$&^_.+]+$/.test(
          body.contentType,
        ) ||
        body.contentType.length > 128
      )
        throw Error("body");
      if (body.kind === "multipart") {
        const name = (v: unknown) =>
          typeof v === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(v);
        if (
          !name(body.fieldName) ||
          !name(body.fileName) ||
          !body.fields ||
          typeof body.fields !== "object" ||
          Array.isArray(body.fields) ||
          Object.keys(body.fields).length > 32 ||
          Object.entries(body.fields).some(
            ([k, v]) => !name(k) || typeof v !== "string",
          ) ||
          Object.values(body.fields).reduce((n, v) => n + utf8(v), 0) > 65536
        )
          throw Error("multipart");
      }
      const headers = Object.freeze({ ...options.headers?.() });
      if (Object.keys(headers).length > 100) throw Error("headers");
      for (const [k, v] of Object.entries(headers))
        if (
          !/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,256}$/.test(k) ||
          ["content-type", "content-length", "transfer-encoding"].includes(
            k.toLowerCase(),
          ) ||
          typeof v !== "string" ||
          v.length > 8192 ||
          /[\x00-\x1f\x7f]/.test(v)
        )
          throw Error("header");
      const method = input.method ?? "POST";
      if (!["POST", "PUT", "PATCH"].includes(method)) throw Error("method");
      payload = {
        protocolVersion: 1,
        requestId,
        taskId: requestId,
        ...owner,
        url: input.url,
        method,
        sourceHandle: input.sourceHandle,
        expectedSize: input.expectedSize,
        expectedSha256: input.expectedSha256,
        body,
        headers,
        maxBytes,
        maxResponseBytes,
      };
    } catch {
      return Promise.reject(new NetworkError("invalid-request", requestId));
    }
    return new Promise((resolve, reject) => {
      let terminal = false,
        unsubscribe: (() => void) | undefined,
        lastBytes = -1,
        lastTime = 0;
      const finish = (error: unknown, result?: NativeUploadResult) => {
        if (terminal) return;
        terminal = true;
        input.signal.removeEventListener("abort", abort);
        active.delete(requestId);
        try {
          unsubscribe?.();
        } catch {}
        if (error) reject(error);
        else resolve(result!);
      };
      const cancel = async () => {
        finish(new NetworkError("cancelled", requestId));
        try {
          await binding.cancel({
            requestId,
            moduleId: payload.moduleId,
            sessionId: payload.sessionId,
          });
        } catch {}
      };
      const abort = () => {
        void cancel();
      };
      active.set(requestId, cancel);
      input.signal.addEventListener("abort", abort, { once: true });
      try {
        unsubscribe = options.subscribeProgress?.((event) => {
          if (
            terminal ||
            event.requestId !== requestId ||
            event.moduleId !== payload.moduleId ||
            event.sessionId !== payload.sessionId ||
            event.direction !== "upload" ||
            !Number.isSafeInteger(event.transferredBytes) ||
            !Number.isSafeInteger(event.totalBytes) ||
            event.totalBytes < 0 ||
            event.totalBytes > maxBytes + 131072 ||
            event.transferredBytes < 0 ||
            event.transferredBytes > event.totalBytes ||
            event.transferredBytes <= lastBytes
          )
            return;
          const now = Date.now();
          if (
            event.transferredBytes !== event.totalBytes &&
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
          unsubscribe?.();
          if (!terminal) abort();
          return;
        }
        Promise.resolve(binding.upload(payload)).then(
          (result) => {
            if (terminal) return;
            try {
              if (
                !result ||
                result.requestId !== requestId ||
                result.size !== input.expectedSize ||
                result.sha256 !== input.expectedSha256 ||
                !Number.isInteger(result.status) ||
                result.status < 100 ||
                result.status > 599 ||
                typeof result.bodyText !== "string" ||
                utf8(result.bodyText) > maxResponseBytes ||
                !result.headers ||
                typeof result.headers !== "object" ||
                Array.isArray(result.headers) ||
                Object.values(result.headers).some((v) => typeof v !== "string")
              ) {
                finish(new NetworkError("invalid-request", requestId));
                return;
              }
              finish(null, result);
            } catch {
              finish(new NetworkError("invalid-request", requestId));
            }
          },
          (error) => {
            const code = error?.code;
            finish(
              new NetworkError(
                code === "E_CANCELLED" || code === "E_DISPOSED"
                  ? "cancelled"
                  : code === "E_TLS"
                    ? "tls"
                    : code === "E_TIMEOUT"
                      ? "timeout"
                      : [
                            "E_SIZE",
                            "E_FILE",
                            "E_INVALID_REQUEST",
                            "E_RESPONSE_TOO_LARGE",
                          ].includes(code)
                        ? "invalid-request"
                        : "connection",
                requestId,
              ),
            );
          },
        );
      } catch {
        finish(new NetworkError("connection", requestId));
      }
      if (input.signal.aborted) abort();
    });
  };
  return {
    upload,
    async dispose() {
      disposed = true;
      await Promise.allSettled([...active.values()].map((cancel) => cancel()));
    },
  };
}
