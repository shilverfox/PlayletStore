import { ModuleScope } from "../../foundation-core/src/index.ts";
export type Credentials = Readonly<{ accessToken: string }>;
export type SessionSnapshot = Readonly<{
  generation: number;
  accountId: string | null;
  status: "anonymous" | "transitioning" | "authenticated" | "error";
}>;
export type CredentialStore = {
  write(accountId: string, credentials: Credentials): Promise<void>;
  clear(): Promise<void>;
};
export type SessionOptions = {
  id: string;
  store: CredentialStore;
  cleanup: (previous: SessionSnapshot) => Promise<void>;
  refresh: (context: {
    accountId: string;
    signal: AbortSignal;
  }) => Promise<Credentials>;
  refreshTimeoutMs: number;
  onCleanupError?: (error: unknown) => void;
};
export class SessionManager {
  private options: SessionOptions;
  private state: SessionSnapshot = {
    generation: 0,
    accountId: null,
    status: "anonymous",
  };
  private currentScope: ModuleScope;
  private credentials: Credentials | null = null;
  private queue: Promise<void> = Promise.resolve();
  private flight: Promise<Credentials> | null = null;
  constructor(options: SessionOptions) {
    if (
      !options.id ||
      !Number.isFinite(options.refreshTimeoutMs) ||
      options.refreshTimeoutMs <= 0
    )
      throw Error("Invalid session options");
    this.options = options;
    this.currentScope = this.createScope();
  }
  private createScope() {
    return new ModuleScope({
      moduleId: "session",
      sessionId: `${this.options.id}:${this.state.generation}`,
    });
  }
  snapshot(): SessionSnapshot {
    return Object.freeze({ ...this.state });
  }
  get scope(): ModuleScope {
    return this.currentScope;
  }
  isCurrent(generation: number) {
    return (
      generation === this.state.generation &&
      this.state.status === "authenticated" &&
      !this.currentScope.signal.aborted
    );
  }
  getAuthorization(): string | null {
    return this.state.status === "authenticated" && this.credentials
      ? `Bearer ${this.credentials.accessToken}`
      : null;
  }
  private valid(credentials: Credentials) {
    if (
      !credentials ||
      typeof credentials.accessToken !== "string" ||
      !credentials.accessToken.trim() ||
      /[\r\n]/.test(credentials.accessToken)
    )
      throw Error("Invalid credentials");
    return Object.freeze({ accessToken: credentials.accessToken });
  }
  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  switchAccount(accountId: string, credentials: Credentials): Promise<void> {
    if (
      typeof accountId !== "string" ||
      !accountId.trim() ||
      accountId !== accountId.trim()
    )
      return Promise.reject(Error("Invalid account"));
    let valid: Credentials;
    try {
      valid = this.valid(credentials);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.transition(accountId, valid);
  }
  logout(): Promise<void> {
    return this.transition(null, null);
  }
  private transition(
    accountId: string | null,
    credentials: Credentials | null,
  ): Promise<void> {
    const previous = this.snapshot();
    this.currentScope.dispose();
    this.credentials = null;
    this.flight = null;
    this.state = {
      generation: this.state.generation + 1,
      accountId,
      status: "transitioning",
    };
    const generation = this.state.generation;
    this.currentScope = this.createScope();
    return this.serial(async () => {
      const errors: unknown[] = [];
      try {
        await this.options.cleanup(previous);
      } catch (error) {
        errors.push(error);
      }
      try {
        await this.options.store.clear();
      } catch (error) {
        errors.push(error);
      }
      if (errors.length) {
        if (generation === this.state.generation)
          this.state = { ...this.state, status: "error" };
        throw new AggregateError(errors, "Session cleanup failed");
      }
      if (generation !== this.state.generation) return;
      try {
        if (accountId && credentials)
          await this.options.store.write(accountId, credentials);
        if (generation !== this.state.generation) return;
        this.credentials = credentials;
        this.state = {
          generation,
          accountId,
          status: accountId ? "authenticated" : "anonymous",
        };
      } catch (error) {
        if (generation === this.state.generation)
          this.state = { ...this.state, status: "error" };
        throw error;
      }
    });
  }
  refresh(): Promise<Credentials> {
    if (this.flight) return this.flight;
    const { accountId, generation, status } = this.state;
    const scope = this.currentScope;
    if (!accountId || status !== "authenticated" || scope.signal.aborted)
      return Promise.reject(Error("No active session"));
    const operation = scope
      .run(
        async (signal) => {
          const credentials = this.valid(
            await this.options.refresh({ accountId, signal }),
          );
          return this.serial(async () => {
            if (!this.isCurrent(generation) || signal.aborted)
              throw Error("Stale refresh");
            await this.options.store.write(accountId, credentials);
            if (!this.isCurrent(generation) || signal.aborted)
              throw Error("Stale refresh");
            this.credentials = credentials;
            return credentials;
          });
        },
        { timeoutMs: this.options.refreshTimeoutMs },
      )
      .catch((error: unknown) => {
        if (
          generation === this.state.generation &&
          this.state.status === "authenticated"
        ) {
          this.credentials = null;
          this.state = {
            ...this.state,
            generation: generation + 1,
            status: "error",
          };
          scope.dispose();
          const invalidGeneration = this.state.generation;
          // Queue before a new account transition; never clear credentials of a later generation.
          void this.serial(async () => {
            if (this.state.generation === invalidGeneration)
              await this.options.store.clear();
          }).catch((cleanupError: unknown) => {
            try {
              this.options.onCleanupError?.(cleanupError);
            } catch {
              /* Diagnostics must not create unhandled rejections. */
            }
          });
        }
        throw error;
      });
    this.flight = operation;
    void operation.then(
      () => {
        if (this.flight === operation) this.flight = null;
      },
      () => {
        if (this.flight === operation) this.flight = null;
      },
    );
    return operation;
  }
}
