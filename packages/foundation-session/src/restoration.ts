import { ModuleScope } from "@foundation/core";
export type SessionIdentity = {
  accountId: string | null;
  environment: string;
  generation: number;
  status:
    | "anonymous"
    | "transitioning"
    | "authenticated"
    | "error"
    | "disposed";
};
export type SessionSecrets = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
};
export type SecretRecord = {
  formatVersion: 1;
  environment: string;
  generation: number;
  accountId: string | null;
  credentials: SessionSecrets | null;
};
export interface SecretSessionStore {
  readonly coordination: "single-process";
  read(): Promise<unknown>;
  write(value: SecretRecord): Promise<void>;
}
export interface SessionAuthProvider {
  validate(context: {
    accountId: string;
    environment: string;
    credentials: SessionSecrets;
    signal: AbortSignal;
  }): Promise<SessionSecrets | null>;
  refresh(context: {
    accountId: string;
    environment: string;
    credentials: SessionSecrets;
    signal: AbortSignal;
  }): Promise<SessionSecrets>;
}
export type CleanupContext = {
  previous: Readonly<SessionIdentity>;
  next: Readonly<SessionIdentity>;
  accountGeneration: number;
  signal: AbortSignal;
};
export type SessionCleanupHooks = Record<
  "network" | "query" | "images" | "debug",
  (context: CleanupContext) => Promise<void>
> & { storage?: (context: CleanupContext) => Promise<void> };
export type RestorationOptions = {
  environment: string;
  store: SecretSessionStore;
  authProvider: SessionAuthProvider;
  cleanup: SessionCleanupHooks;
  timeoutMs?: number;
  now?: () => number;
};
export class SessionRestoreError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
const failure = (code: string) => new SessionRestoreError(code);
function identity(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)
  )
    throw failure("invalid-identity");
}
function secrets(input: unknown): SessionSecrets {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw failure("invalid-secret-record");
  const v = input as Record<string, unknown>;
  if (
    Object.keys(v).some(
      (k) => !["accessToken", "refreshToken", "expiresAt"].includes(k),
    ) ||
    typeof v.accessToken !== "string" ||
    !/^[\x21-\x7e]{1,16384}$/.test(v.accessToken) ||
    (v.refreshToken !== undefined &&
      (typeof v.refreshToken !== "string" ||
        !/^[\x21-\x7e]{1,16384}$/.test(v.refreshToken))) ||
    !Number.isSafeInteger(v.expiresAt) ||
    (v.expiresAt as number) < 1
  )
    throw failure("invalid-secret-record");
  return { ...v } as SessionSecrets;
}
/** One controller per secure key. Timeouts poison writes; no concurrent fallback writes are issued. */
const storeGuards = new WeakMap<
  SecretSessionStore,
  {
    owner: object | null;
    poisoned: boolean;
    pending: number;
    generation: number;
  }
>();
export class SecureSessionCoordinator {
  private options: RestorationOptions & { timeoutMs: number };
  private shared: {
    owner: object | null;
    poisoned: boolean;
    pending: number;
    generation: number;
  };
  private state: SessionIdentity;
  private resource: ModuleScope;
  private credentials: SessionSecrets | null = null;
  private listeners = new Set<(value: Readonly<SessionIdentity>) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;
  private hydrated = false;
  private poisoned = false;
  private closed = false;
  private restoring: Promise<void> | null = null;
  private refreshing: Promise<void> | null = null;
  constructor(options: RestorationOptions) {
    identity(options.environment);
    const timeout = options.timeoutMs ?? 5000;
    if (
      !Number.isSafeInteger(timeout) ||
      timeout < 1 ||
      timeout > 120000 ||
      !options.authProvider ||
      typeof options.authProvider.validate !== "function" ||
      typeof options.authProvider.refresh !== "function"
    )
      throw failure("invalid-options");
    for (const key of ["network", "query", "images", "debug"] as const)
      if (typeof options.cleanup[key] !== "function")
        throw failure("missing-cleanup-hook");
    if (options.store.coordination !== "single-process")
      throw failure("unsupported-store-coordination");
    if (
      typeof options.store?.read !== "function" ||
      typeof options.store.write !== "function"
    )
      throw failure("restore-unsupported");
    const shared = storeGuards.get(options.store) ?? {
      owner: null,
      poisoned: false,
      pending: 0,
      generation: 0,
    };
    if (shared.poisoned || shared.pending)
      throw failure("secure-store-unavailable");
    if (shared.owner) throw failure("store-already-owned");
    shared.owner = this;
    storeGuards.set(options.store, shared);
    this.shared = shared;
    this.options = { ...options, timeoutMs: timeout };
    this.state = {
      environment: options.environment,
      accountId: null,
      generation: this.shared.generation,
      status: "anonymous",
    };
    this.resource = this.newScope();
  }
  private newScope() {
    return new ModuleScope({
      moduleId: "session",
      sessionId: `${this.state.environment}:${this.state.generation}`,
    });
  }
  snapshot() {
    return Object.freeze({ ...this.state });
  }
  read() {
    return this.snapshot();
  }
  get scope() {
    return this.resource;
  }
  subscribe(listener: (value: Readonly<SessionIdentity>) => void) {
    if (this.closed) throw failure("disposed");
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private publish() {
    for (const listener of this.listeners)
      try {
        listener(this.snapshot());
      } catch {
        /* observers cannot change identity */
      }
  }
  private now() {
    return this.options.now?.() ?? Date.now();
  }
  private available() {
    if (this.closed) throw failure("disposed");
    if (this.poisoned || this.shared.poisoned)
      throw failure("secure-store-unavailable");
  }
  private invalidate(
    status: SessionIdentity["status"],
    accountId: string | null = this.state.accountId,
  ) {
    clearTimeout(this.expiryTimer);
    this.resource.dispose();
    this.credentials = null;
    this.refreshing = null;
    if (!Number.isSafeInteger(this.state.generation + 1))
      throw failure("generation-overflow");
    this.state = {
      ...this.state,
      generation: this.state.generation + 1,
      accountId,
      status,
    };
    this.shared.generation = this.state.generation;
    this.resource = this.newScope();
    this.publish();
  }
  isCurrent(generation: number) {
    return (
      generation === this.state.generation &&
      this.state.status === "authenticated" &&
      !!this.credentials &&
      this.credentials.expiresAt > this.now() &&
      !this.resource.signal.aborted
    );
  }
  getAuthorization() {
    if (
      this.state.status === "authenticated" &&
      this.credentials &&
      this.credentials.expiresAt <= this.now()
    ) {
      this.expire();
      return null;
    }
    return this.isCurrent(this.state.generation)
      ? `Bearer ${this.credentials!.accessToken}`
      : null;
  }
  private expire() {
    const previous = this.snapshot();
    this.invalidate("error");
    const generation = this.state.generation;
    void this.serial(async () => {
      this.guard(generation);
      await this.clean(previous, generation);
      await this.persist(generation, null, null);
    }).catch(() => {});
  }
  private armExpiry() {
    clearTimeout(this.expiryTimer);
    if (!this.credentials || this.state.status !== "authenticated") return;
    const generation = this.state.generation;
    this.expiryTimer = setTimeout(
      () => {
        if (this.closed || generation !== this.state.generation) return;
        if (this.credentials && this.credentials.expiresAt > this.now())
          this.armExpiry();
        else this.expire();
      },
      Math.min(
        2147483647,
        Math.max(1, this.credentials.expiresAt - this.now()),
      ),
    );
  }
  private bounded<T>(operation: () => Promise<T>, poison = false): Promise<T> {
    const timeout = this.options.timeoutMs!;
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        if (poison) {
          this.poisoned = true;
          this.shared.poisoned = true;
        }
        reject(failure(poison ? "secure-store-timeout" : "operation-timeout"));
      }, timeout);
      this.shared.pending++;
      Promise.resolve()
        .then(operation)
        .finally(() => {
          this.shared.pending--;
        })
        .then(
          (value) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve(value);
          },
          () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (poison) {
              this.poisoned = true;
              this.shared.poisoned = true;
            }
            reject(
              failure(poison ? "secure-store-failed" : "operation-failed"),
            );
          },
        );
    });
  }
  private serial<T>(work: () => Promise<T>) {
    const result = this.queue.then(() => {
      this.available();
      return work();
    });
    this.queue = result.catch(() => {});
    return result;
  }
  private async clean(previous: Readonly<SessionIdentity>, generation: number) {
    const scope = this.resource;
    const context: CleanupContext = {
      previous,
      next: this.snapshot(),
      accountGeneration: generation,
      signal: scope.signal,
    };
    const results = await Promise.allSettled(
      Object.values(this.options.cleanup).map((hook) =>
        this.bounded(() => hook(context)),
      ),
    );
    if (results.some((r) => r.status === "rejected")) {
      this.poisoned = true;
      this.shared.poisoned = true;
      throw failure("scope-cleanup-failed");
    }
    this.guard(generation);
  }
  private guard(generation: number) {
    this.available();
    if (generation !== this.state.generation || this.resource.signal.aborted)
      throw failure("stale-session");
  }
  private async persist(
    generation: number,
    accountId: string | null,
    credentials: SessionSecrets | null,
  ) {
    this.guard(generation);
    await this.bounded(
      () =>
        this.options.store.write({
          formatVersion: 1,
          environment: this.state.environment,
          generation,
          accountId,
          credentials,
        }),
      true,
    );
    this.guard(generation);
  }
  private terminal(generation: number) {
    if (generation === this.state.generation && !this.closed)
      this.invalidate("error");
  }
  restore(): Promise<void> {
    if (this.restoring) return this.restoring;
    this.available();
    const previous = this.snapshot();
    this.invalidate("transitioning", null);
    let generation = this.state.generation;
    const job = this.serial(async () => {
      const raw = await this.bounded(() => this.options.store.read(), true);
      this.guard(generation);
      if (raw === null) {
        await this.clean(previous, generation);
        this.hydrated = true;
        await this.persist(generation, null, null);
        this.state = { ...this.state, status: "anonymous" };
        this.publish();
        return;
      }
      if (!raw || typeof raw !== "object" || Array.isArray(raw))
        throw failure("invalid-secret-record");
      const r = raw as SecretRecord;
      if (
        Object.keys(r).sort().join("|") !==
          [
            "formatVersion",
            "environment",
            "generation",
            "accountId",
            "credentials",
          ]
            .sort()
            .join("|") ||
        r.formatVersion !== 1 ||
        r.environment !== this.state.environment ||
        !Number.isSafeInteger(r.generation) ||
        r.generation < 0
      )
        throw failure("invalid-secret-record");
      if (r.generation >= Number.MAX_SAFE_INTEGER)
        throw failure("generation-overflow");
      if (r.generation >= generation) {
        this.state = { ...this.state, generation: r.generation + 1 };
        generation = this.state.generation;
        this.shared.generation = this.state.generation;
        this.resource.dispose();
        this.resource = this.newScope();
        this.publish();
      }
      await this.clean(previous, generation);
      if (r.accountId === null) {
        this.hydrated = true;
        if (r.credentials !== null) throw failure("invalid-secret-record");
        await this.persist(generation, null, null);
        this.state = { ...this.state, status: "anonymous" };
        this.publish();
        return;
      }
      this.hydrated = true;
      identity(r.accountId);
      const stored = secrets(r.credentials);
      const signal = this.resource.signal;
      const validated = await this.resource.run(
        (abort) =>
          this.options.authProvider.validate({
            accountId: r.accountId!,
            environment: this.state.environment,
            credentials: stored,
            signal: abort,
          }),
        { timeoutMs: this.options.timeoutMs },
      );
      this.guard(generation);
      if (!validated) {
        await this.persist(generation, null, null);
        throw failure("revoked-session");
      }
      const next = secrets(validated);
      if (next.expiresAt <= this.now()) {
        await this.persist(generation, null, null);
        throw failure("expired-session");
      }
      if (signal.aborted) throw failure("stale-session");
      await this.persist(generation, r.accountId, next);
      this.credentials = next;
      this.state = {
        ...this.state,
        accountId: r.accountId,
        status: "authenticated",
      };
      this.armExpiry();
      this.publish();
    }).catch((error) => {
      this.terminal(generation);
      throw error instanceof SessionRestoreError
        ? error
        : failure("operation-failed");
    });
    this.restoring = job;
    void job.then(
      () => {
        if (this.restoring === job) this.restoring = null;
      },
      () => {
        if (this.restoring === job) this.restoring = null;
      },
    );
    return job;
  }
  switchAccount(accountId: string, credentials: SessionSecrets): Promise<void> {
    identity(accountId);
    const value = secrets(credentials);
    if (value.expiresAt <= this.now())
      return Promise.reject(failure("expired-session"));
    return this.transition(accountId, value);
  }
  logout() {
    return this.transition(null, null);
  }
  private transition(accountId: string | null, value: SessionSecrets | null) {
    this.available();
    if (!this.hydrated) return Promise.reject(failure("restore-required"));
    const previous = this.snapshot();
    this.invalidate("transitioning", accountId);
    const generation = this.state.generation;
    return this.serial(async () => {
      await this.clean(previous, generation);
      await this.persist(generation, null, null);
      if (accountId && value) {
        const validated = await this.resource.run(
          (signal) =>
            this.options.authProvider.validate({
              accountId,
              environment: this.state.environment,
              credentials: value,
              signal,
            }),
          { timeoutMs: this.options.timeoutMs },
        );
        this.guard(generation);
        if (!validated) throw failure("revoked-session");
        const next = secrets(validated);
        if (next.expiresAt <= this.now()) throw failure("expired-session");
        await this.persist(generation, accountId, next);
        this.credentials = next;
      }
      this.state = {
        ...this.state,
        status: accountId ? "authenticated" : "anonymous",
      };
      this.armExpiry();
      this.publish();
    }).catch((error) => {
      this.terminal(generation);
      throw error instanceof SessionRestoreError
        ? error
        : failure("operation-failed");
    });
  }
  refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    this.available();
    if (!this.isCurrent(this.state.generation))
      return Promise.reject(failure("no-active-session"));
    const generation = this.state.generation,
      accountId = this.state.accountId!,
      credentials = this.credentials!;
    const scope = this.resource;
    const job = scope
      .run(
        (signal) =>
          this.options.authProvider.refresh({
            accountId,
            environment: this.state.environment,
            credentials,
            signal,
          }),
        { timeoutMs: this.options.timeoutMs },
      )
      .then((value) =>
        this.serial(async () => {
          this.guard(generation);
          const next = secrets(value);
          if (next.expiresAt <= this.now()) throw failure("expired-session");
          await this.persist(generation, accountId, next);
          this.credentials = next;
          this.armExpiry();
        }),
      )
      .catch(async (error) => {
        if (generation === this.state.generation && !this.closed) {
          const previous = this.snapshot();
          this.invalidate("error");
          const invalid = this.state.generation;
          try {
            await this.serial(async () => {
              await this.clean(previous, invalid);
              await this.persist(invalid, null, null);
            });
          } catch {
            /* fail closed; public error state remains */
          }
        }
        throw error instanceof SessionRestoreError
          ? error
          : failure("operation-failed");
      });
    this.refreshing = job;
    void job.then(
      () => {
        if (this.refreshing === job) this.refreshing = null;
      },
      () => {
        if (this.refreshing === job) this.refreshing = null;
      },
    );
    return job;
  }
  async changeEnvironment(
    environment: string,
    store: SecretSessionStore,
  ): Promise<SecureSessionCoordinator> {
    identity(environment);
    await this.logout();
    this.dispose();
    return new SecureSessionCoordinator({
      ...this.options,
      environment,
      store,
    });
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.expiryTimer);
    this.resource.dispose();
    this.credentials = null;
    this.state = {
      ...this.state,
      generation: this.state.generation + 1,
      status: "disposed",
    };
    this.shared.generation = this.state.generation;
    this.publish();
    this.listeners.clear();
    this.shared.owner = null;
  }
}
const secureAdapters = new WeakMap<object, Map<string, SecretSessionStore>>();
export function createSecureSessionStore(
  store: {
    read(key: string): Promise<string | null>;
    write(key: string, value: string): Promise<void>;
  },
  key = "session",
): SecretSessionStore {
  identity(key);
  let adapters = secureAdapters.get(store);
  if (!adapters) {
    adapters = new Map();
    secureAdapters.set(store, adapters);
  }
  const existing = adapters.get(key);
  if (existing) return existing;
  const adapter: SecretSessionStore = {
    coordination: "single-process",
    async read() {
      const value = await store.read(key);
      if (value === null) return null;
      if (value.length > 65536) throw failure("secret-record-limit");
      try {
        return JSON.parse(value) as unknown;
      } catch {
        throw failure("invalid-secret-record");
      }
    },
    async write(value) {
      const text = JSON.stringify(value);
      if (text.length > 65536) throw failure("secret-record-limit");
      await store.write(key, text);
    },
  };
  adapters.set(key, adapter);
  return adapter;
}
