import {
  validateImageIdentity,
  validateImageCleanupReceipt,
  type ImageSessionIdentity,
} from "./identity-cleanup.ts";
import type { ResourceScope } from "./index.ts";
export type ImageAccount = {
  appId: string;
  environment: string;
  accountId: string | null;
  generation: number;
};
export type ControlledImageSource =
  | {
      kind: "remote";
      uri: string;
      headers?: Record<string, string>;
      authorizationIdentity?: string;
    }
  | { kind: "asset"; name: string }
  | { kind: "file"; handle: string };
export type ImageRequest = {
  source: ControlledImageSource;
  privacy: "public" | "private";
  width: number;
  height: number;
  cachePolicy?: "default" | "refresh" | "cache-only" | "memory-only";
};
export type ImageOwner = { moduleId: string; sessionId: string };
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
  cancel(input: ImageOwner & { requestId: string }): Promise<boolean>;
  query(
    input: Record<string, unknown>,
  ): Promise<{ cache: "memory" | "disk" | "none" }>;
  clear(input: Record<string, unknown>): Promise<unknown>;
  release(input: ImageOwner & { token: string }): Promise<unknown>;
};
const identity = (value: unknown) =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 256 &&
  !/[\x00-\x1f]/.test(value);
export function validateImageRequest(input: ImageRequest): ImageRequest {
  if (
    !input ||
    !["public", "private"].includes(input.privacy) ||
    !Number.isInteger(input.width) ||
    !Number.isInteger(input.height) ||
    input.width < 1 ||
    input.height < 1 ||
    input.width > 2048 ||
    input.height > 2048 ||
    input.width * input.height > 4_194_304 ||
    !["default", "refresh", "cache-only", "memory-only"].includes(
      input.cachePolicy ?? "default",
    )
  )
    throw Error("E_IMAGE_REQUEST");
  const source = input.source;
  if (source?.kind === "remote") {
    let url: URL;
    try {
      url = new URL(source.uri);
    } catch {
      throw Error("E_IMAGE_URL");
    }
    if (
      source.uri.length > 4096 ||
      /[\x00-\x20\x7f]/.test(source.uri) ||
      url.username ||
      url.password ||
      url.hash ||
      !(
        url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(url.hostname))
      )
    )
      throw Error("E_IMAGE_URL");
    const headers = source.headers ?? {};
    if (
      Object.keys(headers).length > 32 ||
      new Set(Object.keys(headers).map((key) => key.toLowerCase())).size !==
        Object.keys(headers).length ||
      Object.entries(headers).some(
        ([key, value]) =>
          !/^[A-Za-z0-9-]{1,128}$/.test(key) ||
          typeof value !== "string" ||
          value.length > 8192 ||
          /[\x00-\x1f\x7f]/.test(value),
      )
    )
      throw Error("E_IMAGE_HEADERS");
    if (input.privacy === "private" && !identity(source.authorizationIdentity))
      throw Error("E_IMAGE_AUTH_IDENTITY");
    if (
      input.privacy === "public" &&
      (source.authorizationIdentity ||
        Object.keys(headers).some((key) =>
          /^(authorization|cookie|proxy-authorization)$/i.test(key),
        ))
    )
      throw Error("E_IMAGE_PRIVATE_REQUIRED");
  } else if (source?.kind === "asset") {
    if (
      input.privacy !== "public" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(source.name)
    )
      throw Error("E_IMAGE_ASSET");
  } else if (source?.kind === "file") {
    if (
      input.privacy !== "public" ||
      typeof source.handle !== "string" ||
      source.handle.length > 1024 ||
      !source.handle.startsWith("staging/") ||
      source.handle
        .split("/")
        .some(
          (part) =>
            !/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part) ||
            part === "." ||
            part === "..",
        )
    )
      throw Error("E_IMAGE_FILE");
  } else throw Error("E_IMAGE_SOURCE");
  return input;
}
/** Native cache + token views. Host supplies session account generations; no account credentials are persisted. */
export class ScopedImageLoader {
  private account: ImageAccount = {
    appId: "unconfigured",
    environment: "unconfigured",
    accountId: null,
    generation: 0,
  };
  private configured = false;
  private configurationRevision = 0;
  private selectedIdentity: ImageSessionIdentity | null = null;
  async selectIdentity(value: ImageSessionIdentity) {
    const identity = validateImageIdentity(value);
    if (
      this.bridge.capabilities.durableIdentityCleanup !== 2 ||
      !this.bridge.selectIdentity
    )
      throw Error("E_IMAGE_IDENTITY_UNSUPPORTED");
    this.configurationRevision++;
    this.configured = false;
    this.selectedIdentity = identity;
    this.account = {
      appId: identity.appId,
      environment: identity.environment,
      accountId: identity.accountId,
      generation: identity.generation,
    };
    for (const listener of this.listeners) listener("account");
    const response = await this.bridge.selectIdentity({
      protocolVersion: 2,
      identity,
    });
    validateImageCleanupReceipt(response, identity, "prepared");
    if (this.selectedIdentity !== identity) throw Error("E_IMAGE_CANCELLED");
    this.configured = true;
  }
  private serial = 0;
  private listeners = new Set<(scope: "account" | "public") => void>();
  private bridge: NativeImageBridge;
  readonly owner: ImageOwner;
  constructor(
    bridge: NativeImageBridge,
    owner: ImageOwner,
    initialAccountV3?: ImageAccount,
  ) {
    this.bridge = bridge;
    this.owner = { ...owner };
    if (!identity(owner.moduleId) || !identity(owner.sessionId))
      throw Error("E_IMAGE_OWNER");
    if (initialAccountV3) {
      if (
        bridge.capabilities.protocolVersion !== 3 ||
        bridge.capabilities.nativeProducerGate !== true ||
        !identity(initialAccountV3.appId) ||
        !identity(initialAccountV3.environment) ||
        (initialAccountV3.accountId !== null &&
          !identity(initialAccountV3.accountId)) ||
        !Number.isSafeInteger(initialAccountV3.generation) ||
        initialAccountV3.generation < 0
      )
        throw Error("E_IMAGE_V3_CURRENT");
      // Controller metadata only. The v3 adapter still attaches a fresh public
      // context; native Scope is the authority on every IO/publication.
      this.account = { ...initialAccountV3 };
      this.configured = true;
    }
  }
  get capabilities() {
    return this.bridge.capabilities;
  }
  get currentAccount() {
    return { ...this.account };
  }
  subscribe(listener: (scope: "account" | "public") => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  async setAccount(next: ImageAccount) {
    if (
      this.configured &&
      next.generation === this.account.generation &&
      next.appId === this.account.appId &&
      next.environment === this.account.environment &&
      next.accountId === this.account.accountId
    )
      return;
    if (
      !identity(next.appId) ||
      !identity(next.environment) ||
      (next.accountId !== null && !identity(next.accountId)) ||
      !Number.isSafeInteger(next.generation) ||
      next.generation <= this.account.generation
    )
      throw Error("E_IMAGE_ACCOUNT_GENERATION");
    if (this.selectedIdentity) throw Error("E_IMAGE_IDENTITY_REQUIRED");
    this.account = { ...next };
    this.configurationRevision++;
    this.configured = false;
    for (const listener of this.listeners) listener("account");
    await this.bridge.setAccount(next);
    if (this.account.generation === next.generation) this.configured = true;
  }
  private descriptor(input: ImageRequest) {
    validateImageRequest(input);
    if (
      input.privacy === "private" &&
      (!this.configured || !this.account.accountId)
    )
      throw Error("E_IMAGE_ACCOUNT");
    return {
      protocolVersion: 1,
      ...(this.selectedIdentity ? { identity: this.selectedIdentity } : {}),
      ...this.owner,
      ...input,
      source: {
        ...input.source,
        ...(input.source.kind === "remote" && input.source.headers
          ? { headers: { ...input.source.headers } }
          : {}),
      },
      cachePolicy: input.cachePolicy ?? "default",
      appId: this.account.appId,
      environment: this.account.environment,
      accountId: this.account.accountId,
      accountGeneration: this.account.generation,
    };
  }
  load(input: ImageRequest, scope?: ResourceScope) {
    const descriptor = this.descriptor(input),
      isPrivate = descriptor.privacy === "private",
      generation = this.account.generation,
      configurationRevision = this.configurationRevision,
      requestId = `image-${++this.serial}-${Math.random().toString(36).slice(2)}`;
    let cancelled = false,
      finished = false,
      started = false,
      rejectCancel: (error: Error) => void = () => {},
      releaseScope: (() => void) | undefined;
    const cancelledPromise = new Promise<never>((_, reject) => {
      rejectCancel = reject;
    });
    const cancel = () => {
      if (finished || cancelled) return;
      cancelled = true;
      rejectCancel(Error("E_IMAGE_CANCELLED"));
      if (started)
        void this.bridge.cancel({ ...this.owner, requestId }).catch(() => {});
    };
    const off = this.subscribe((scope) => {
      if (isPrivate === (scope === "account")) cancel();
    });
    const promise = (async () => {
      try {
        if (scope?.signal.aborted) throw Error("E_IMAGE_CANCELLED");
        scope?.signal.addEventListener("abort", cancel, { once: true });
        releaseScope = scope?.add(cancel);
        if (cancelled) throw Error("E_IMAGE_CANCELLED");
        started = true;
        const native = this.bridge
          .load({ ...descriptor, requestId })
          .then(async (token) => {
            if (
              cancelled ||
              (isPrivate &&
                (generation !== this.account.generation ||
                  configurationRevision !== this.configurationRevision ||
                  !this.configured))
            ) {
              await this.bridge.release({ ...this.owner, token: token.token });
              throw Error("E_IMAGE_CANCELLED");
            }
            if (!/^[A-Za-z0-9-]{16,128}$/.test(token.token)) {
              await this.bridge.release({ ...this.owner, token: token.token });
              throw Error("E_IMAGE_TOKEN");
            }
            return {
              ...token,
              binding: {
                ...this.owner,
                token: token.token,
                appId: descriptor.appId,
                environment: descriptor.environment,
                accountId: descriptor.accountId,
                accountGeneration: descriptor.accountGeneration,
              } as ImageBinding,
            };
          });
        return await Promise.race([native, cancelledPromise]);
      } finally {
        finished = true;
        off();
        scope?.signal.removeEventListener("abort", cancel);
        releaseScope?.();
      }
    })();
    cancelledPromise.catch(() => {});
    return { promise, cancel };
  }
  async query(input: ImageRequest) {
    const gen = this.account.generation,
      revision = this.configurationRevision;
    const descriptor = this.descriptor(input);
    const value = await this.bridge.query(descriptor);
    if (
      descriptor.privacy === "private" &&
      (gen !== this.account.generation ||
        revision !== this.configurationRevision)
    )
      throw Error("E_IMAGE_CANCELLED");
    return value;
  }
  async clearAccount() {
    for (const listener of this.listeners) listener("account");
    return this.bridge.clear({
      scope: "account",
      ...this.account,
      accountGeneration: this.account.generation,
      ...this.owner,
    });
  }
  clearPublic() {
    for (const listener of this.listeners) listener("public");
    return this.bridge.clear({ scope: "public", ...this.owner });
  }
  preload(input: ImageRequest, scope?: ResourceScope) {
    const task = this.load(input, scope);
    return {
      cancel: task.cancel,
      promise: task.promise.then(async (result) => {
        await this.release(result.token);
        return true;
      }),
    };
  }
  release(token: string) {
    return this.bridge.release({ ...this.owner, token });
  }
}
