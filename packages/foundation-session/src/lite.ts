import type { Json } from "@foundation/scoped-storage";
export const LITE_AUTH_FAILURE_REASONS = [
  "INVALID_CREDENTIALS",
  "REFRESH_EXPIRED",
  "NETWORK_ERROR",
  "CANCELLED",
  "UNKNOWN",
] as const;

export type LiteAuthFailureReason = (typeof LITE_AUTH_FAILURE_REASONS)[number];

export function extractLiteAuthFailureReason(
  error: unknown,
): LiteAuthFailureReason | null {
  if (!error || typeof error !== "object") return null;
  const record = error as {
    code?: unknown;
    reasonCode?: unknown;
    userInfo?: { reasonCode?: unknown } | null;
    message?: unknown;
  };
  const direct =
    typeof record.reasonCode === "string"
      ? record.reasonCode
      : typeof record.userInfo?.reasonCode === "string"
        ? record.userInfo.reasonCode
        : null;
  if (
    direct &&
    (LITE_AUTH_FAILURE_REASONS as readonly string[]).includes(direct)
  ) {
    return direct as LiteAuthFailureReason;
  }
  if (typeof record.message === "string") {
    const match = /\(([A-Z_]+)\)/.exec(record.message);
    if (
      match?.[1] &&
      (LITE_AUTH_FAILURE_REASONS as readonly string[]).includes(match[1])
    ) {
      return match[1] as LiteAuthFailureReason;
    }
  }
  if (record.code === "E_AUTHENTICATION_REJECTED") {
    return "UNKNOWN";
  }
  return null;
}

export type LiteIdentity = Readonly<{
  installation: string;
  environment: "development" | "staging" | "production";
  generation: number;
}>;
export type Realm = Readonly<{ processNonce: string; realmId: string }>;
export type LiteSnapshot = Readonly<{
  status: "loading" | "cleaning" | "ready" | "blocked";
  installation: string | null;
  environment: LiteIdentity["environment"] | null;
  generation: number | null;
  accountId: string | null;
  expiresAt: number | null;
}>;
export type LiteNetworkResult = Readonly<{
  status: number;
  body: string | null;
  handle: string | null;
  bytes: number;
  headers?: Readonly<Record<string, string>>;
  sha256?: string;
}>;
export interface NativeSessionLite {
  getCapabilities(): Promise<unknown>;
  open(input: { environment: LiteIdentity["environment"] }): Promise<unknown>;
  createRealm(): Promise<unknown>;
  getSnapshot(): Promise<unknown>;
  closeRealm(input: { realm: Realm }): Promise<unknown>;
  login(input: {
    realm: Realm;
    accountIdHint: string | null;
  }): Promise<unknown>;
  logout(input: { realm: Realm }): Promise<unknown>;
  switchEnvironment(input: {
    realm: Realm;
    environment: LiteIdentity["environment"];
  }): Promise<unknown>;
  refresh(input: { realm: Realm }): Promise<unknown>;
  storageGet(input: { realm: Realm; key: string }): Promise<string | null>;
  storageSet(input: {
    realm: Realm;
    key: string;
    value: string | null;
  }): Promise<boolean>;
  networkRequest(input: {
    realm: Realm;
    url: string;
    method: string;
    body: string | null;
    headers?: Readonly<Record<string, string>>;
    authenticated: boolean;
    download: boolean;
    requestId?: string;
  }): Promise<LiteNetworkResult>;
  cancelNetworkRequest?(input: {
    realm: Realm;
    requestId: string;
  }): Promise<boolean>;
  readScoped?(input: {
    realm: Realm;
    moduleId: string;
  }): Promise<{ version: number; data: string | null }>;
  compareAndSetScoped?(input: {
    realm: Realm;
    moduleId: string;
    version: number;
    data: string;
  }): Promise<boolean>;
  subscribe?(listener: (snapshot: unknown) => void): () => void;
}
const fail = (code: string): never => {
  throw Error("session-lite-" + code);
};
function object(raw: unknown, keys: string[]): Record<string, unknown> {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Object.keys(raw).sort().join() !== [...keys].sort().join()
  )
    fail("protocol");
  return raw as Record<string, unknown>;
}
function text(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
export function validateLiteSnapshot(raw: unknown): LiteSnapshot {
  const value = object(raw, [
    "status",
    "installation",
    "environment",
    "generation",
    "accountId",
    "expiresAt",
  ]);
  if (
    !["loading", "cleaning", "ready", "blocked"].includes(
      value.status as string,
    )
  )
    fail("protocol");
  if (value.installation !== null && !text(value.installation))
    fail("protocol");
  if (
    value.environment !== null &&
    !["development", "staging", "production"].includes(
      value.environment as string,
    )
  )
    fail("protocol");
  if (
    value.generation !== null &&
    (!Number.isSafeInteger(value.generation) ||
      (value.generation as number) < 0)
  )
    fail("protocol");
  if (value.accountId !== null && !text(value.accountId)) fail("protocol");
  if (
    value.expiresAt !== null &&
    (!Number.isSafeInteger(value.expiresAt) || (value.expiresAt as number) <= 0)
  )
    fail("protocol");
  if ((value.accountId === null) !== (value.expiresAt === null))
    fail("protocol");
  if (
    value.status === "ready" &&
    (!text(value.installation) ||
      value.environment === null ||
      value.generation === null)
  )
    fail("protocol");
  return Object.freeze(value) as LiteSnapshot;
}
function realm(raw: unknown): Realm {
  const value = object(raw, ["processNonce", "realmId"]);
  if (!text(value.processNonce) || !text(value.realmId)) fail("protocol");
  return Object.freeze(value) as Realm;
}
function identity(snapshot: LiteSnapshot) {
  return JSON.stringify([
    snapshot.installation,
    snapshot.environment,
    snapshot.generation,
  ]);
}
export class LiteCoordinator {
  private value!: LiteSnapshot;
  private currentRealm: Realm | undefined;
  private readonly listeners = new Set<(snapshot: LiteSnapshot) => void>();
  private unsubscribe: (() => void) | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private disposed = false;
  private requestSequence = 0;
  private readonly resourceControllers = new Set<AbortController>();
  private readonly native: NativeSessionLite;
  private constructor(native: NativeSessionLite) {
    this.native = native;
  }
  static async open(
    native: NativeSessionLite,
    environment: LiteIdentity["environment"],
  ): Promise<LiteCoordinator> {
    if (!native || typeof native.getCapabilities !== "function")
      fail("native-protocol");
    for (const name of [
      "open",
      "createRealm",
      "closeRealm",
      "getSnapshot",
      "login",
      "logout",
      "switchEnvironment",
      "refresh",
      "storageGet",
      "storageSet",
      "networkRequest",
    ] as const)
      if (typeof native[name] !== "function") fail("native-protocol");
    const capabilities = await Promise.resolve()
      .then(() => native.getCapabilities())
      .catch(() => fail("native-protocol"));
    const cap = object(capabilities, [
      "protocol",
      "platform",
      "storeSchema",
      "singleProcess",
    ]);
    if (
      cap.protocol !== 4 ||
      !["android", "ios", "harmony"].includes(cap.platform as string) ||
      cap.storeSchema !== 4 ||
      cap.singleProcess !== true
    )
      fail("native-protocol");
    const coordinator = new LiteCoordinator(native);
    try {
      coordinator.apply(await native.open({ environment }));
      if (coordinator.value.environment !== environment) fail("environment");
      await coordinator.activate();
      coordinator.unsubscribe = native.subscribe?.((value) =>
        coordinator.apply(value),
      );
      return coordinator;
    } catch (error) {
      await coordinator.dispose();
      throw error;
    }
  }
  snapshot(): LiteSnapshot {
    return this.value;
  }
  subscribe(listener: (snapshot: LiteSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private apply(raw: unknown) {
    if (this.disposed) return;
    const next = validateLiteSnapshot(raw);
    // Device events may trail Promise delivery; an older generation cannot roll back this process.
    if (
      this.value &&
      next.installation === this.value.installation &&
      next.generation !== null &&
      this.value.generation !== null &&
      next.generation < this.value.generation
    )
      return;
    if (
      next.status !== "ready" ||
      (this.value && identity(next) !== identity(this.value))
    )
      this.currentRealm = undefined;
    this.value = next;
    for (const listener of this.listeners) {
      try {
        listener(next);
      } catch {
        /* Observers cannot corrupt coordinator transitions. */
      }
    }
  }
  private async activate() {
    for (const controller of this.resourceControllers) controller.abort();
    this.resourceControllers.clear();
    if (this.value.status !== "ready") fail("not-ready");
    const before = identity(this.value);
    const nextRealm = realm(await this.native.createRealm());
    this.apply(await this.native.getSnapshot());
    if (this.value.status !== "ready" || identity(this.value) !== before)
      fail("stale");
    this.currentRealm = nextRealm;
    for (const listener of this.listeners) {
      try {
        listener(this.value);
      } catch {
        /* Observer failures cannot undo an activated realm. */
      }
    }
  }
  private captureRealm(): Realm {
    if (this.disposed || this.value.status !== "ready" || !this.currentRealm)
      fail("not-ready");
    return this.currentRealm ?? fail("not-ready");
  }
  capture(): IdentityTicket {
    const realm = this.captureRealm();
    const { installation, environment, generation } = this.value;
    if (installation === null || environment === null || generation === null)
      return fail("not-ready");
    return Object.freeze({
      identity: Object.freeze({ installation, environment, generation }),
      realm,
    });
  }
  assertCurrent(ticket: IdentityTicket): void {
    const current = this.capture();
    if (
      ticket.identity.installation !== current.identity.installation ||
      ticket.identity.environment !== current.identity.environment ||
      ticket.identity.generation !== current.identity.generation ||
      ticket.realm.processNonce !== current.realm.processNonce ||
      ticket.realm.realmId !== current.realm.realmId
    )
      fail("stale");
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const job = this.queue.then(() => {
      if (this.disposed) fail("disposed");
      return work();
    });
    this.queue = job.catch(() => undefined);
    return job;
  }
  private change(
    work: (realm: Realm) => Promise<unknown>,
  ): Promise<LiteSnapshot> {
    return this.serial(async () => {
      const result = await work(this.captureRealm());
      this.apply(result);
      await this.activate();
      return this.value;
    });
  }
  login(accountIdHint: string | null = null) {
    return this.change((realm) => this.native.login({ realm, accountIdHint }));
  }
  logout() {
    return this.change((realm) => this.native.logout({ realm }));
  }
  switchEnvironment(environment: LiteIdentity["environment"]) {
    return this.change((realm) =>
      this.native.switchEnvironment({ realm, environment }),
    );
  }
  refresh() {
    return this.serial(async () => {
      const before = this.captureRealm();
      const raw = await this.native.refresh({ realm: before });
      this.apply(raw);
      this.captureRealm();
      return this.value;
    });
  }
  reload() {
    return this.serial(async () => {
      await this.activate();
      return this.value;
    });
  }
  private async resource<T>(work: (realm: Realm) => Promise<T>): Promise<T> {
    const captured = this.captureRealm(),
      key = identity(this.value);
    const result = await work(captured);
    if (
      this.disposed ||
      this.currentRealm !== captured ||
      key !== identity(this.value)
    )
      fail("stale");
    return result;
  }
  storageGet(key: string) {
    return this.resource((realm) => this.native.storageGet({ realm, key }));
  }
  storageSet(key: string, value: string | null) {
    return this.resource((realm) =>
      this.native.storageSet({ realm, key, value }),
    );
  }
  request(
    url: string,
    input: {
      method?: string;
      body?: string;
      headers?: Readonly<Record<string, string>>;
      authenticated?: boolean;
      download?: boolean;
      requestId?: string;
    } = {},
  ) {
    return this.resource((realm) =>
      this.native.networkRequest({
        realm,
        url,
        method: input.method ?? "GET",
        body: input.body ?? null,
        ...(input.headers ? { headers: input.headers } : {}),
        authenticated: input.authenticated ?? true,
        download: input.download ?? false,
        ...(input.requestId ? { requestId: input.requestId } : {}),
      }),
    );
  }
  resources<Q>(query: Q): HostResources<
    {
      url: string;
      method?: string;
      body?: string;
      headers?: Readonly<Record<string, string>>;
      authenticated?: boolean;
    },
    LiteNetworkResult,
    { url: string; signal?: AbortSignal },
    LiteNetworkResult,
    Q
  > {
    const ticket = this.capture();
    const controller = new AbortController();
    this.resourceControllers.add(controller);
    controller.signal.addEventListener(
      "abort",
      () => this.resourceControllers.delete(controller),
      { once: true },
    );
    const unsubscribe = this.subscribe(() => {
      try {
        this.assertCurrent(ticket);
      } catch {
        controller.abort();
      }
    });
    controller.signal.addEventListener("abort", unsubscribe, { once: true });
    const check = () => {
      this.assertCurrent(ticket);
      if (controller.signal.aborted) fail("stale");
    };
    const run = async <T>(
      signal: AbortSignal | undefined,
      work: (requestId: string) => Promise<T>,
    ) => {
      check();
      let drain: Promise<unknown> = Promise.resolve();
      const id = String(++this.requestSequence) + "-" + ticket.realm.realmId;
      const cancelNative = this.native.cancelNetworkRequest;
      if (!cancelNative) return fail("network-cancel-port-required");
      const cancel = () => {
        drain = cancelNative({ realm: ticket.realm, requestId: id });
        void drain.catch(() => undefined);
      };
      if (signal?.aborted) {
        cancel();
        await drain;
        return fail("cancelled");
      }
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        const value = await work(id);
        check();
        if (signal?.aborted) fail("cancelled");
        return value;
      } finally {
        signal?.removeEventListener("abort", cancel);
        await drain;
      }
    };
    return {
      resourceProtocol: "lite-1",
      identity: ticket.identity,
      identityKey: identity(this.value),
      signal: controller.signal,
      query,
      capture: () => {
        check();
        return this.capture();
      },
      assertCurrent: (value) => {
        check();
        this.assertCurrent(value);
      },
      request: (input, signal) =>
        run(signal, (requestId) =>
          this.request(input.url, {
            authenticated: input.authenticated ?? false,
            ...(input.method ? { method: input.method } : {}),
            ...(input.body !== undefined ? { body: input.body } : {}),
            ...(input.headers ? { headers: input.headers } : {}),
            requestId,
          }),
        ),
      transfer: (input) =>
        run(input.signal, (requestId) =>
          this.request(input.url, {
            download: true,
            authenticated: false,
            requestId,
          }),
        ),
      openStorage: async <T extends Record<string, Json>>(
        moduleId: string,
        validate: (data: unknown) => T,
      ) => {
        check();
        const read = this.native.readScoped,
          write = this.native.compareAndSetScoped;
        if (!read || !write) return fail("storage-port-required");
        let closed = false;
        const current = () => {
          check();
          if (closed) fail("storage-closed");
        };
        return {
          read: async () => {
            current();
            const value = await read({ realm: ticket.realm, moduleId });
            current();
            if (!Number.isSafeInteger(value.version) || value.version < 0)
              fail("protocol");
            return {
              version: value.version,
              data: validate(value.data === null ? {} : JSON.parse(value.data)),
            };
          },
          compareAndSet: async (version, data) => {
            current();
            const encoded = JSON.stringify(validate(data));
            const value = await write({
              realm: ticket.realm,
              moduleId,
              version,
              data: encoded,
            });
            current();
            return value;
          },
          dispose() {
            closed = true;
          },
        };
      },
      ownDisposable: (resource) => {
        check();
        let pending: Promise<void> | undefined;
        const dispose = () =>
          (pending ??= Promise.resolve().then(() => resource.dispose()));
        controller.signal.addEventListener(
          "abort",
          () => {
            void dispose().catch(() => undefined);
          },
          { once: true },
        );
        return { dispose };
      },
    };
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    const realm = this.currentRealm;
    this.disposed = true;
    for (const controller of this.resourceControllers) controller.abort();
    this.resourceControllers.clear();
    this.currentRealm = undefined;
    this.unsubscribe?.();
    this.listeners.clear();
    if (realm) await this.native.closeRealm({ realm });
  }
}

/** The portable resource contract deliberately makes no durable Session claims. */
export type IdentityTicket = Readonly<{ identity: LiteIdentity; realm: Realm }>;
export type HostTransferInput = Readonly<{
  url: string;
  expectedSize: number;
  signal: AbortSignal;
  authentication?: "native-session" | "none";
  headers?: Readonly<Record<string, string>>;
}>;
export type HostStorage<T extends Record<string, Json>> = Readonly<{
  read(): Promise<Readonly<{ version: number; data: T }>>;
  compareAndSet(version: number, data: T): Promise<boolean>;
  dispose(): void;
}>;
export type HostResources<TRequest, TResponse, TDownload, TTransfer, TQuery> =
  Readonly<{
    resourceProtocol: "lite-1";
    identity: LiteIdentity;
    identityKey: string;
    signal: AbortSignal;
    query: TQuery;
    capture(): IdentityTicket;
    assertCurrent(ticket: IdentityTicket): void;
    request(input: TRequest, signal?: AbortSignal): Promise<TResponse>;
    transfer(input: TDownload): Promise<TTransfer>;
    openStorage<T extends Record<string, Json>>(
      moduleId: string,
      validate: (data: unknown) => T,
    ): Promise<HostStorage<T>>;
    ownDisposable(resource: {
      dispose(): void | Promise<void>;
    }): Readonly<{ dispose(): Promise<void> }>;
  }>;
