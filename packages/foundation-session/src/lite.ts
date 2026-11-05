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
    authenticated: boolean;
    download: boolean;
  }): Promise<LiteNetworkResult>;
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
      cap.platform !== "android" ||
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
    for (const listener of this.listeners) listener(next);
  }
  private async activate() {
    if (this.value.status !== "ready") fail("not-ready");
    const before = identity(this.value);
    const nextRealm = realm(await this.native.createRealm());
    this.apply(await this.native.getSnapshot());
    if (this.value.status !== "ready" || identity(this.value) !== before)
      fail("stale");
    this.currentRealm = nextRealm;
  }
  private capture(): Realm {
    if (this.disposed || this.value.status !== "ready" || !this.currentRealm)
      fail("not-ready");
    return this.currentRealm ?? fail("not-ready");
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
      const result = await work(this.capture());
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
      const before = this.capture();
      const raw = await this.native.refresh({ realm: before });
      this.apply(raw);
      this.capture();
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
    const captured = this.capture(),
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
      authenticated?: boolean;
      download?: boolean;
    } = {},
  ) {
    return this.resource((realm) =>
      this.native.networkRequest({
        realm,
        url,
        method: input.method ?? "GET",
        body: input.body ?? null,
        authenticated: input.authenticated ?? true,
        download: input.download ?? false,
      }),
    );
  }
  async dispose(): Promise<void> {
    if (this.disposed) return;
    const realm = this.currentRealm;
    this.disposed = true;
    this.currentRealm = undefined;
    this.unsubscribe?.();
    this.listeners.clear();
    if (realm) await this.native.closeRealm({ realm });
  }
}
