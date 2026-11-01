import { z } from "zod";
import { NetworkClient, type AuthProvider } from "@foundation/network";
import {
  createNativeNetworkTransport,
  type NativeNetworkBinding,
  type NativeNetworkRequest,
  type NetworkOwner,
} from "./index.ts";
import type {
  NetworkSessionIdentity,
  NetworkSessionFence,
} from "./session-contract.ts";
import { networkSessionIdentityKey } from "./session-contract.ts";
import type { UploadBody, NativeUploadResult } from "./upload.ts";
import type { NativeDownloadResult } from "./download.ts";

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value));
const uint = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const environment = z.enum(["development", "staging", "production"]);
const identitySchema = z
  .object({
    installation: id,
    appId: id,
    environment,
    accountId: id.nullable(),
    generation: uint,
  })
  .strict();
const fenceSchema = z
  .object({
    installation: id,
    bootId: id,
    realmId: id,
    environment,
    generation: uint,
    revision: uint,
  })
  .strict();
const currentSchema = z
  .object({
    protocolVersion: z.literal(3),
    identity: identitySchema,
    fence: fenceSchema,
  })
  .strict();
const responseSchema = z
  .object({
    requestId: id,
    status: z.number().int().min(100).max(599),
    headers: z.record(z.string(), z.string()),
    bodyText: z.string(),
  })
  .strict();
const transferSchema = z
  .object({
    requestId: id,
    handle: z.string().regex(/^net3:[0-9a-f-]{36}$/),
    size: uint,
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
const uploadSchema = responseSchema
  .extend({ size: uint, sha256: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict();
const capabilitySchema = z
  .object({
    protocolVersion: z.literal(3),
    domain: z.literal("network"),
    coverageRetirement: z.literal(1),
    recoverableCommit: z.literal(1),
    nativeProducerGate: z.literal(true),
  })
  .strict();
const bodySchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("raw"),
      contentType: z
        .string()
        .max(128)
        .regex(/^[-A-Za-z0-9!#$&^_.+]+\/[-A-Za-z0-9!#$&^_.+]+$/),
    })
    .strict(),
  z
    .object({
      kind: z.literal("multipart"),
      contentType: z
        .string()
        .max(128)
        .regex(/^[-A-Za-z0-9!#$&^_.+]+\/[-A-Za-z0-9!#$&^_.+]+$/),
      fieldName: z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/),
      fileName: z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/),
      fields: z.record(z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/), z.string()),
    })
    .strict(),
]);
export type NetworkCurrentV3 = Readonly<{
  protocolVersion: 3;
  identity: NetworkSessionIdentity;
  fence: NetworkSessionFence;
}>;
export type NativeNetworkRequestV3 = Omit<
  NativeNetworkRequest,
  "protocolVersion"
> & {
  protocolVersion: 3;
  current: NetworkCurrentV3;
  authentication: "native-session" | "none" | "host-control";
};
export type NativeNetworkDownloadV3 = Omit<
  NativeNetworkRequestV3,
  "method" | "body" | "maxResponseBytes" | "authentication"
> & {
  expectedSize: number;
  maxBytes: number;
  authentication: "native-session" | "none";
};
export type NativeNetworkUploadV3 = Omit<
  NativeNetworkRequestV3,
  "body" | "authentication"
> & {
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
  getLifecycleCapabilitiesV3(input: { protocolVersion: 3 }): Promise<unknown>;
  admitIdentityV3(input: unknown): Promise<unknown>;
  beginIdentityCleanupV3(input: unknown): Promise<unknown>;
  completeIdentityCleanupV3(input: unknown): Promise<unknown>;
  inspectRetiredIdentityV3(input: unknown): Promise<unknown>;
  compactIdentityMetadataV3(input: unknown): Promise<unknown>;
}
export type NativeNetworkBindingV3 = NativeNetworkLifecycleV3 &
  Pick<NativeNetworkBinding, "cancel" | "cancelScope"> & {
    requestV3(input: NativeNetworkRequestV3): Promise<unknown>;
    downloadV3(input: NativeNetworkDownloadV3): Promise<unknown>;
    pickUploadV3(
      input: NetworkOwner & {
        protocolVersion: 3;
        current: NetworkCurrentV3;
        requestId: string;
        taskId: string;
        maxBytes: number;
        mimeTypes: readonly string[];
      },
    ): Promise<unknown>;
    uploadV3(input: NativeNetworkUploadV3): Promise<unknown>;
    releaseTransferV3(
      input: NetworkOwner & {
        protocolVersion: 3;
        current: NetworkCurrentV3;
        handle: string;
      },
    ): Promise<unknown>;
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
    downloadWithResult(
      input: NetworkDownloadInputV3,
    ): Promise<NativeDownloadResult>;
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
let instances = 0;
function exactFence(a: NetworkSessionFence, b: NetworkSessionFence) {
  return Object.keys(a).every(
    (key) =>
      a[key as keyof NetworkSessionFence] ===
      b[key as keyof NetworkSessionFence],
  );
}
function checkHeaders(
  input: Readonly<Record<string, string>>,
  allowControl = false,
) {
  const entries = Object.entries(input);
  const names = entries.map(([key]) => key.toLowerCase());
  if (
    entries.length > 100 ||
    new Set(names).size !== entries.length ||
    entries.some(
      ([key, value]) =>
        !/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,256}$/.test(key) ||
        (allowControl
          ? ["cookie", "proxy-authorization"]
          : ["authorization", "cookie", "proxy-authorization"]
        ).includes(key.toLowerCase()) ||
        typeof value !== "string" ||
        value.length > 8192 ||
        /[\r\n\x00]/.test(value),
    )
  )
    throw Error("network-v3-headers");
  return Object.freeze({ ...input });
}
function signalCheck(signal: AbortSignal) {
  if (signal.aborted) throw Error("network-v3-cancelled");
}
function utf8Length(value: string) {
  let size = 0;
  for (const c of value) {
    const code = c.codePointAt(0)!;
    if (code >= 0xd800 && code <= 0xdfff) throw Error("network-v3-unicode");
    size += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
  }
  return size;
}
function codeError(error: unknown): Error {
  return error instanceof Error
    ? error
    : Error("network-v3-native", { cause: error });
}
async function bounded<T>(work: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(Error("network-v3-capability-timeout")),
          milliseconds,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Full Current is captured per operation; creating the runtime never calls the
 * getter. Native does the authoritative check at enqueue and publication. */
export async function createFencedNativeSessionNetworkProviderV3(
  binding: NativeNetworkBindingV3,
  options: NetworkProviderOptionsV3,
): Promise<FencedNativeSessionNetworkProviderV3> {
  for (const method of [
    "getLifecycleCapabilitiesV3",
    "admitIdentityV3",
    "beginIdentityCleanupV3",
    "completeIdentityCleanupV3",
    "inspectRetiredIdentityV3",
    "compactIdentityMetadataV3",
    "requestV3",
    "downloadV3",
    "pickUploadV3",
    "uploadV3",
    "releaseTransferV3",
    "cancel",
    "cancelScope",
  ] as const)
    if (typeof binding?.[method] !== "function")
      throw Error("network-v3-unavailable");
  id.parse(options.appId);
  id.parse(options.moduleId);
  const fixedSessionId = options.sessionId;
  if (
    fixedSessionId !== undefined &&
    !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(fixedSessionId)
  )
    throw Error("network-v3-owner-session");
  environment.parse(options.environment);
  if (
    options.credentialMode !== undefined &&
    !["session", "host-control"].includes(options.credentialMode)
  )
    throw Error("network-v3-credential-mode");
  const timeoutMs = options.timeoutMs ?? 5000;
  const limit = options.maxResponseBytes ?? 1048576;
  const transferLimit = options.maxTransferBytes ?? 536870912;
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 60000 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 8388608 ||
    !Number.isSafeInteger(transferLimit) ||
    transferLimit < 1 ||
    transferLimit > 536870912
  )
    throw Error("network-v3-limits");
  const urlCheck = (value: string) => {
    const url = new URL(value);
    if (
      value.length > 4096 ||
      url.username ||
      url.password ||
      url.hash ||
      !(
        url.protocol === "https:" ||
        (options.allowInsecureHttp === true && url.protocol === "http:")
      )
    )
      throw Error("network-v3-url");
    return url;
  };
  urlCheck(options.baseUrl);
  capabilitySchema.parse(
    await bounded(
      binding.getLifecycleCapabilitiesV3({ protocolVersion: 3 }),
      timeoutMs,
    ),
  );
  return {
    lifecycle: binding,
    capabilities: {
      nativeRequestFence: 1,
      durableIdentityRetirement: 1,
      controlledTransfers: 1,
    },
    async create(input) {
      const identity = identitySchema.parse(input.identity);
      const initial = fenceSchema.parse(input.fence);
      if (
        identity.appId !== options.appId ||
        identity.environment !== options.environment ||
        initial.installation !== identity.installation ||
        initial.environment !== identity.environment ||
        initial.generation !== identity.generation
      )
        throw Error("network-v3-scope");
      signalCheck(input.signal);
      const hash = await options.digest(networkSessionIdentityKey(identity));
      if (!/^[0-9a-f]{64}$/.test(hash)) throw Error("network-v3-digest");
      const runtimeInstance = ++instances;
      const owner: NetworkOwner = Object.freeze({
        moduleId: options.moduleId,
        sessionId: fixedSessionId ?? `identity-v3:${hash}:${runtimeInstance}`,
      });
      let disposed = false;
      let sequence = 0;
      let disposeFlight: Promise<void> | undefined;
      const cancellations = new Set<Promise<unknown>>();
      const track = <T>(pending: Promise<T>) => {
        cancellations.add(pending);
        const done = () => {
          cancellations.delete(pending);
        };
        void pending.then(done, done);
        return pending;
      };
      const active = new Map<string, () => Promise<void>>();
      const fresh = () => {
        if (disposed) throw Error("network-v3-disposed");
        if (cancellations.size >= 64)
          throw Error("network-v3-cancellation-backlog");
        signalCheck(input.signal);
        const current = currentSchema.parse(input.captureCurrent());
        if (
          networkSessionIdentityKey(current.identity) !==
            networkSessionIdentityKey(identity) ||
          current.fence.installation !== identity.installation ||
          current.fence.environment !== identity.environment ||
          current.fence.generation !== identity.generation ||
          current.fence.bootId !== initial.bootId ||
          current.fence.realmId !== initial.realmId
        )
          throw Error("network-v3-stale-runtime");
        return current;
      };
      const delivered = (captured: NetworkCurrentV3) => {
        if (!exactFence(fresh().fence, captured.fence))
          throw Error("network-v3-stale-delivery");
      };
      const facade: NativeNetworkBinding = {
        cancel: (payload) => track(binding.cancel(payload)),
        cancelScope: (payload) => track(binding.cancelScope(payload)),
        async request(raw) {
          const { nativeSession, ...request } = raw as NativeNetworkRequest & {
            nativeSession?: true;
          };
          const current = fresh();
          const control = options.credentialMode === "host-control";
          if (control && nativeSession)
            throw Error("network-v3-control-session-forbidden");
          checkHeaders(request.headers, control);
          const response = responseSchema.parse(
            await track(
              binding.requestV3({
                ...request,
                protocolVersion: 3,
                current,
                authentication: control
                  ? "host-control"
                  : nativeSession
                    ? "native-session"
                    : "none",
              }),
            ),
          );
          delivered(current);
          if (response.requestId !== request.requestId)
            throw Error("network-v3-response");
          return response;
        },
      };
      const transport = createNativeNetworkTransport(facade, {
        owner: () => owner,
        maxResponseBytes: limit,
        allowNativeSession: true,
      });
      const client = new NetworkClient({
        auth: input.auth,
        context: () => ({
          baseUrl: options.baseUrl,
          environmentId: identity.environment,
          ...owner,
        }),
        timeoutMs,
        transport,
        ...(options.allowInsecureHttp === undefined
          ? {}
          : { allowInsecureHttp: options.allowInsecureHttp }),
      });
      const transfer = async <T>(
        value: {
          signal: AbortSignal;
          url?: string;
          expectedSize?: number;
          headers?: Readonly<Record<string, string>>;
        },
        kind: "download" | "upload" | "pick",
        send: (
          current: NetworkCurrentV3,
          requestId: string,
          headers: Readonly<Record<string, string>>,
        ) => Promise<unknown>,
        parse: (value: unknown, requestId: string) => T,
      ): Promise<T> => {
        const requestId = `network-v3-${kind}:${Date.now().toString(36)}:${runtimeInstance}:${++sequence}`;
        signalCheck(value.signal);
        if (kind !== "pick") {
          urlCheck(value.url ?? "");
          if (
            typeof value.expectedSize !== "number" ||
            !Number.isSafeInteger(value.expectedSize) ||
            value.expectedSize < 0 ||
            value.expectedSize > transferLimit
          )
            throw Error("network-v3-transfer-size");
        }
        if (active.size >= 64) throw Error("network-v3-busy");
        const headers = checkHeaders(value.headers ?? {});
        const current = fresh();
        return new Promise<T>((resolve, reject) => {
          let settled = false;
          const finish = (error: unknown, result?: T) => {
            if (settled) return;
            settled = true;
            value.signal.removeEventListener("abort", stop);
            active.delete(requestId);
            if (error !== null) reject(codeError(error));
            else resolve(result as T);
          };
          const cancel = () => {
            finish(Error("network-v3-cancelled"));
            return track(binding.cancel({ ...owner, requestId })).then(
              () => {},
              () => {},
            );
          };
          const stop = () => {
            void cancel();
          };
          active.set(requestId, cancel);
          value.signal.addEventListener("abort", stop, { once: true });
          let pending: Promise<unknown>;
          try {
            pending = Promise.resolve(send(current, requestId, headers));
          } catch (error) {
            finish(error);
            return;
          }
          const releaseDiscarded = (reply: unknown) => {
            if (kind === "upload") return;
            const result = transferSchema.safeParse(reply);
            if (!result.success || result.data.requestId !== requestId) return;
            try {
              // Negative cleanup of an unconsumed result may outlive JS dispose;
              // native still validates an actual fresh Current for the original
              // identity/module/boot/realm. Identity changes leave cleanup to Session.
              const now = currentSchema.parse(input.captureCurrent());
              if (
                networkSessionIdentityKey(now.identity) !==
                  networkSessionIdentityKey(identity) ||
                now.fence.bootId !== initial.bootId ||
                now.fence.realmId !== initial.realmId
              )
                return;
              void track(
                Promise.resolve(
                  binding.releaseTransferV3({
                    protocolVersion: 3,
                    current: now,
                    ...owner,
                    handle: result.data.handle,
                  }),
                ),
              ).catch(() => {});
            } catch {
              /* Durable native owner still retains the real file. */
            }
          };
          void pending.then(
            (reply) => {
              if (settled) {
                releaseDiscarded(reply);
                return;
              }
              try {
                delivered(current);
                finish(null, parse(reply, requestId));
              } catch (error) {
                releaseDiscarded(reply);
                finish(error);
              }
            },
            (error) => finish(error),
          );
          if (value.signal.aborted) stop();
        });
      };
      const downloadWithResult = (value: NetworkDownloadInputV3) =>
        transfer(
          value,
          "download",
          (current, requestId, headers) =>
            binding.downloadV3({
              protocolVersion: 3,
              current,
              authentication: value.authentication ?? "none",
              ...owner,
              requestId,
              taskId: requestId,
              url: value.url,
              headers,
              expectedSize: value.expectedSize,
              maxBytes: transferLimit,
            }),
          (reply, requestId) => {
            const result = transferSchema.parse(reply);
            if (
              result.requestId !== requestId ||
              result.size !== value.expectedSize
            )
              throw Error("network-v3-download-reply");
            return result;
          },
        );
      const pickFile = (value: NetworkFilePickerInputV3) =>
        transfer(
          value,
          "pick",
          (current, requestId) => {
            const maxBytes = value.maxBytes ?? transferLimit;
            const mimeTypes = [...(value.mimeTypes ?? ["*/*"])];
            if (
              !Number.isSafeInteger(maxBytes) ||
              maxBytes < 1 ||
              maxBytes > transferLimit ||
              mimeTypes.length < 1 ||
              mimeTypes.length > 8 ||
              mimeTypes.some(
                (mime) =>
                  mime.length > 128 ||
                  !/^([A-Za-z0-9!#$&^_.+-]+\/([A-Za-z0-9!#$&^_.+-]+|\*)|\*\/\*)$/.test(
                    mime,
                  ),
              )
            )
              throw Error("network-v3-picker-options");
            return binding.pickUploadV3({
              protocolVersion: 3,
              current,
              ...owner,
              requestId,
              taskId: requestId,
              maxBytes,
              mimeTypes,
            });
          },
          (reply, requestId) => {
            const result = transferSchema.parse(reply);
            if (
              result.requestId !== requestId ||
              result.size > (value.maxBytes ?? transferLimit)
            )
              throw Error("network-v3-picker-reply");
            return result;
          },
        );
      const upload = (value: NetworkUploadInputV3) =>
        transfer(
          value,
          "upload",
          (current, requestId, headers) => {
            if (
              !/^net3:[0-9a-f-]{36}$/.test(value.sourceHandle) ||
              !/^[0-9a-f]{64}$/.test(value.expectedSha256)
            )
              throw Error("network-v3-transfer-handle");
            const body = bodySchema.parse(value.body);
            if (
              body.kind === "multipart" &&
              (Object.keys(body.fields).length > 32 ||
                Object.values(body.fields).reduce(
                  (total, value) => total + utf8Length(value),
                  0,
                ) > 65536)
            )
              throw Error("network-v3-multipart");
            return binding.uploadV3({
              protocolVersion: 3,
              current,
              authentication: value.authentication ?? "none",
              ...owner,
              requestId,
              taskId: requestId,
              url: value.url,
              headers,
              method: value.method ?? "POST",
              sourceHandle: value.sourceHandle,
              expectedSize: value.expectedSize,
              expectedSha256: value.expectedSha256,
              body,
              maxBytes: transferLimit,
              maxResponseBytes: limit,
            });
          },
          (reply, requestId) => {
            const result = uploadSchema.parse(reply);
            if (
              result.requestId !== requestId ||
              result.size !== value.expectedSize ||
              result.sha256 !== value.expectedSha256 ||
              utf8Length(result.bodyText) > limit
            )
              throw Error("network-v3-upload-reply");
            return result;
          },
        );
      const dispose = (): Promise<void> => {
        disposeFlight ??= (async () => {
          disposed = true;
          input.signal.removeEventListener("abort", stop);
          client.dispose();
          await Promise.allSettled(
            [...active.values()].map((cancel) => cancel()),
          );
          await transport.dispose();
          await Promise.allSettled([...cancellations]);
        })();
        return disposeFlight;
      };
      const stop = () => {
        void dispose().catch(() => {});
      };
      input.signal.addEventListener("abort", stop, { once: true });
      if (input.signal.aborted) stop();
      return {
        client,
        downloader: {
          download: async (value) => (await downloadWithResult(value)).handle,
          downloadWithResult,
        },
        uploader: { upload, pickFile },
        async releaseTransfer(handle) {
          if (!/^net3:[0-9a-f-]{36}$/.test(handle))
            throw Error("network-v3-transfer-handle");
          const current = fresh();
          await binding.releaseTransferV3({
            protocolVersion: 3,
            current,
            ...owner,
            handle,
          });
          delivered(current);
        },
        dispose,
      };
    },
  };
}
