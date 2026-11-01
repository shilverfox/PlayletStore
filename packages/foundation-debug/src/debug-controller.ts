import { canonicalJson } from "@foundation/module-runtime";
import { ModuleScope } from "@foundation/core";
import { parseDebugLink, validateDebugSession } from "./index.ts";
import type { DebugSession } from "./index.ts";
import type {
  SignedArtifact,
  ArtifactManifest,
} from "@foundation/module-runtime";
export type DebugState = {
  generation: number;
  status:
    | "idle"
    | "resolving"
    | "installing"
    | "executing"
    | "active"
    | "expired"
    | "closed"
    | "error"
    | "reload-required";
  sessionId?: string;
  moduleId?: string;
  expiresAt?: number;
  errorCode?: string;
  phase?: DebugFailurePhase;
  causeCode?: DebugFailureCauseCode;
};
export { DebugControllerError } from "./errors.ts";
import { DebugControllerError } from "./errors.ts";
import type { DebugFailurePhase, DebugFailureCauseCode } from "./errors.ts";
function diagnostic(error: unknown, phase: DebugFailurePhase) {
  let causeCode: string | undefined;
  try {
    if (error && typeof error === "object") {
      const value = error as {
        name?: unknown;
        code?: unknown;
        message?: unknown;
        cause?: unknown;
      };
      if (error instanceof DebugControllerError && error.phase)
        return { phase: error.phase, causeCode: error.causeCode };
      if (
        value.name === "ScopeError" &&
        ["timeout", "cancelled", "disposed"].includes(value.code as string)
      )
        causeCode = `scope-${value.code}`;
      else if (
        value.name === "NetworkError" &&
        [
          "cancelled",
          "timeout",
          "tls",
          "connection",
          "http",
          "parse",
          "auth",
          "invalid-request",
        ].includes(value.code as string)
      ) {
        causeCode = `network-${value.code}`;
        // Only this recognized NetworkError may expose one nested fixed code.
        // Never retain the nested object, traverse further, or reflect its text.
        if (
          error instanceof Error &&
          value.cause &&
          typeof value.cause === "object"
        ) {
          const nested = value.cause as { code?: unknown; message?: unknown };
          for (const candidate of [nested.code, nested.message]) {
            if (typeof candidate !== "string") continue;
            const safe = new DebugControllerError("debug-session-failed", {
              causeCode: candidate,
            }).causeCode;
            if (safe) {
              causeCode = safe;
              break;
            }
          }
        }
      } else if (typeof value.code === "string") causeCode = value.code;
      else if (error instanceof Error && typeof value.message === "string")
        causeCode = value.message;
    }
  } catch {
    /* Untrusted diagnostic access cannot replace the original failure. */
  }
  // The constructor filters exact known codes; messages/causes are never retained.
  const safe = new DebugControllerError("debug-session-failed", {
    phase,
    causeCode,
  });
  return { phase: safe.phase, causeCode: safe.causeCode };
}
type DebugExecutionContext = {
  session: DebugSession;
  namespace: string;
  manifest: ArtifactManifest;
  signal: AbortSignal;
};
export interface DebugControllerOptions {
  /** Host-owned durable metadata hooks. No session/artifact bytes may be fetched
   * or executed until the corresponding exact identity binding is durable. */
  identityOwnership?: {
    beforeResolve(signal: AbortSignal): Promise<void>;
    beforeInstall(
      session: DebugSession,
      namespace: string,
      signal: AbortSignal,
    ): Promise<void>;
    beforeExecute(
      session: DebugSession,
      namespace: string,
      signal: AbortSignal,
    ): Promise<void>;
  };
  host: Parameters<typeof validateDebugSession>[1];
  trustedSessionOrigins: readonly string[];
  trustedArtifactOrigins: readonly string[];
  allowHttp?: boolean;
  owner: ModuleScope;
  scheme?: string;
  requestTimeoutMs?: number;
  /** Must refuse redirects before transmitting credentials to another origin. */
  fetchJson: (
    url: string,
    signal: AbortSignal,
  ) => Promise<{ url: string; value: unknown }>;
  artifactBaseUrl: (
    session: DebugSession,
    manifest: ArtifactManifest,
  ) => string;
  install: (
    artifact: SignedArtifact,
    baseUrl: string,
    options: { signal: AbortSignal; debugSessionId: string },
  ) => Promise<string>;
  /** Prepare verified local content without executing module code. Cancellation
   * must settle any real pending preparation before this callback returns. */
  prepareExecution?: (context: DebugExecutionContext) => Promise<void>;
  /** Only script execution and its actual ready acknowledgement use the execution budget. */
  execute: (context: DebugExecutionContext) => Promise<void>;
  /** Persist health only after the real execution acknowledgement. */
  confirmExecution?: (context: DebugExecutionContext) => Promise<void>;
  cleanup: (namespace: string) => Promise<void>;
  reload: (reason: "exit" | "expired" | "failed") => Promise<void>;
  now?: () => number;
}
/** Shared scan/paste controller. No URLs, token values or underlying transport errors escape diagnostics. */
export class DebugSessionController {
  private options: DebugControllerOptions;
  private state: DebugState = { generation: 0, status: "idle" };
  private pending: ModuleScope | null = null;
  private active: ModuleScope | null = null;
  private session: DebugSession | null = null;
  private namespace: string | null = null;
  private executed = false;
  private flight: Promise<Readonly<DebugState>> | null = null;
  private flightLink: string | null = null;
  private activeLink: string | null = null;
  private closing: Promise<void> | null = null;
  private expiry: ReturnType<typeof setTimeout> | null = null;
  private mutationQueue: Promise<unknown> = Promise.resolve();
  constructor(options: DebugControllerOptions) {
    this.options = options;
    if (
      !options.trustedSessionOrigins.length ||
      !options.trustedArtifactOrigins.length
    )
      throw new DebugControllerError("trusted-origins-required");
    for (const origin of [
      ...options.trustedSessionOrigins,
      ...options.trustedArtifactOrigins,
    ]) {
      const url = new URL(origin);
      if (
        url.origin !== origin ||
        (!options.allowHttp && url.protocol !== "https:") ||
        !["https:", "http:"].includes(url.protocol)
      )
        throw new DebugControllerError("invalid-trusted-origin");
    }
    options.owner.add(() => {
      void this.close().catch(() => {});
    });
  }
  snapshot(): Readonly<DebugState> {
    return Object.freeze({ ...this.state });
  }
  private mutate<T>(work: () => Promise<T>): Promise<T> {
    const result = this.mutationQueue.then(work);
    this.mutationQueue = result.catch(() => {});
    return result;
  }
  private now() {
    return this.options.now?.() ?? Date.now();
  }
  private url(value: string, origins: readonly string[]): string {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new DebugControllerError("invalid-url");
    }
    if (
      !origins.includes(url.origin) ||
      url.username ||
      url.password ||
      url.hash ||
      (!this.options.allowHttp && url.protocol !== "https:")
    )
      throw new DebugControllerError("untrusted-origin");
    return url.href;
  }
  private assertCurrent(generation: number, scope: ModuleScope) {
    if (
      generation !== this.state.generation ||
      scope.signal.aborted ||
      this.options.owner.signal.aborted
    )
      throw new DebugControllerError("cancelled");
  }
  private async fetch(
    url: string,
    origins: readonly string[],
    scope: ModuleScope,
  ) {
    const permitted = this.url(url, origins);
    const response = await scope.run(
      (signal) => this.options.fetchJson(permitted, signal),
      { timeoutMs: this.options.requestTimeoutMs ?? 15000 },
    );
    if (response.url !== permitted)
      throw new DebugControllerError("redirect-rejected");
    return response.value;
  }
  open(link: string): Promise<Readonly<DebugState>> {
    if (!this.options.host.enabled)
      return Promise.reject(new DebugControllerError("debug-disabled"));
    if (this.options.owner.signal.aborted)
      return Promise.reject(new DebugControllerError("cancelled"));
    if (this.flight && this.flightLink === link) return this.flight;
    if (
      this.activeLink === link &&
      this.state.status === "active" &&
      this.session &&
      this.session.expiresAt > this.now()
    )
      return Promise.resolve(this.snapshot());
    this.pending?.dispose();
    const generation = this.state.generation + 1;
    this.state = { generation, status: "resolving" };
    const scope = new ModuleScope({
      moduleId: "debug",
      sessionId: `debug-controller-${generation}`,
    });
    this.pending = scope;
    this.flightLink = link;
    const operation = this.run(link, generation, scope).catch(
      async (error: unknown) => {
        scope.dispose();
        if (generation !== this.state.generation)
          throw new DebugControllerError("cancelled");
        const code =
          error instanceof DebugControllerError
            ? error.code
            : "debug-session-failed";
        if (!this.active && this.expiry) {
          clearTimeout(this.expiry);
          this.expiry = null;
        }
        this.state = {
          ...this.state,
          status:
            code === "reload-required"
              ? "reload-required"
              : this.state.status === "expired"
                ? "expired"
                : "error",
          errorCode: code,
          ...(error instanceof DebugControllerError
            ? { phase: error.phase, causeCode: error.causeCode }
            : {}),
        };
        throw new DebugControllerError(
          code,
          error instanceof DebugControllerError
            ? { phase: error.phase, causeCode: error.causeCode }
            : {},
        );
      },
    );
    this.flight = operation;
    void operation.then(
      () => {
        if (this.flight === operation) {
          this.flight = null;
          this.flightLink = null;
        }
      },
      () => {
        if (this.flight === operation) {
          this.flight = null;
          this.flightLink = null;
        }
      },
    );
    return operation;
  }
  private async run(
    link: string,
    generation: number,
    scope: ModuleScope,
  ): Promise<Readonly<DebugState>> {
    let phase: DebugFailurePhase = "session-prepare";
    try {
      await this.options.identityOwnership?.beforeResolve(scope.signal);
      this.assertCurrent(generation, scope);
      let sessionUrl: string;
      try {
        sessionUrl = parseDebugLink(link, {
          enabled: this.options.host.enabled,
          scheme: this.options.scheme,
        });
      } catch {
        throw new DebugControllerError("invalid-link");
      }
      phase = "session-fetch";
      const raw = await this.fetch(
        sessionUrl,
        this.options.trustedSessionOrigins,
        scope,
      );
      this.assertCurrent(generation, scope);
      phase = "session-validate";
      let session: DebugSession;
      try {
        session = validateDebugSession(raw, this.options.host, this.now());
      } catch {
        throw new DebugControllerError("invalid-session");
      }
      if (this.session?.sessionId === session.sessionId) {
        if (canonicalJson(this.session) !== canonicalJson(session))
          throw new DebugControllerError("session-identity-conflict");
        if (this.active && !this.active.signal.aborted) {
          scope.dispose();
          this.pending = null;
          this.state = {
            generation,
            status: "active",
            sessionId: session.sessionId,
            moduleId: session.moduleId,
            expiresAt: session.expiresAt,
          };
          this.activeLink = link;
          return this.snapshot();
        }
      }
      if (this.executed) throw new DebugControllerError("reload-required");
      if (session.mode !== "bundle")
        throw new DebugControllerError("dev-server-not-supported");
      if (this.namespace) {
        const oldNamespace = this.namespace;
        phase = "cleanup";
        await this.mutate(() => this.options.cleanup(oldNamespace));
        this.namespace = null;
        this.assertCurrent(generation, scope);
      }
      this.session = session;
      this.state = {
        generation,
        status: "installing",
        sessionId: session.sessionId,
        moduleId: session.moduleId,
        expiresAt: session.expiresAt,
      };
      if (this.expiry) clearTimeout(this.expiry);
      this.expiry = setTimeout(
        () => {
          if (this.session?.sessionId === session.sessionId) {
            void this.close("expired").catch(() => {});
          }
        },
        Math.min(2147483647, Math.max(1, session.expiresAt - this.now())),
      );
      phase = "module-register";
      await this.options.identityOwnership?.beforeInstall(
        session,
        `debug/${session.sessionId}/${session.moduleId}`,
        scope.signal,
      );
      this.assertCurrent(generation, scope);
      phase = "artifact-fetch";
      const envelope = (await this.fetch(
        session.artifactManifestUrl!,
        this.options.trustedArtifactOrigins,
        scope,
      )) as SignedArtifact;
      this.assertCurrent(generation, scope);
      phase = "artifact-validate";
      if (
        !envelope?.manifest ||
        envelope.manifest.moduleId !== session.moduleId ||
        !Array.isArray(envelope.manifest.routes) ||
        !envelope.manifest.routes.includes(session.entryRoute)
      )
        throw new DebugControllerError("module-route-mismatch");
      const base = this.url(
        this.options.artifactBaseUrl(session, envelope.manifest),
        this.options.trustedArtifactOrigins,
      );
      phase = "install";
      const namespace = await this.mutate(async () => {
        this.assertCurrent(generation, scope);
        const installed = await this.options.install(envelope, base, {
          signal: scope.signal,
          debugSessionId: session.sessionId,
        });
        if (installed !== `debug/${session.sessionId}/${session.moduleId}`)
          throw new DebugControllerError("invalid-debug-namespace");
        if (generation !== this.state.generation || scope.signal.aborted) {
          await this.options.cleanup(installed);
          throw new DebugControllerError("cancelled");
        }
        return installed;
      });
      if (generation !== this.state.generation || scope.signal.aborted) {
        await this.mutate(() => this.options.cleanup(namespace));
        throw new DebugControllerError("cancelled");
      }
      this.namespace = namespace;
      if (session.expiresAt <= this.now())
        throw new DebugControllerError("session-expired");
      const check = () => {
        this.assertCurrent(generation, scope);
        if (session.expiresAt <= this.now())
          throw new DebugControllerError("session-expired");
      };
      const context = {
        session,
        namespace,
        manifest: envelope.manifest,
        signal: scope.signal,
      };
      await this.mutate(async () => {
        check();
        phase = "prepare";
        await this.options.prepareExecution?.(context);
        check();
        await this.options.identityOwnership?.beforeExecute(
          session,
          namespace,
          scope.signal,
        );
        check();
        this.state = { ...this.state, status: "executing" };
        phase = "execute";
        let execution: Promise<void> | undefined;
        try {
          await scope.run(
            (signal) => {
              check();
              if (signal.aborted) throw new DebugControllerError("cancelled");
              // Calling execute is the first point that may run module code.
              this.executed = true;
              execution = Promise.resolve(
                this.options.execute({ ...context, signal }),
              );
              return execution;
            },
            { timeoutMs: this.options.requestTimeoutMs ?? 15000 },
          );
        } catch (error) {
          // A JS deadline cancels its signal, not an already dispatched native
          // callback. Keep this mutation owned until its actual result settles.
          await execution?.catch(() => {});
          throw error;
        }
        check();
        phase = "confirm";
        await this.options.confirmExecution?.(context);
        check();
      });
      this.assertCurrent(generation, scope);
      this.active = scope;
      this.pending = null;
      this.activeLink = link;
      this.state = { ...this.state, status: "active" };
      return this.snapshot();
    } catch (failure) {
      throw new DebugControllerError(
        failure instanceof DebugControllerError
          ? failure.code
          : "debug-session-failed",
        diagnostic(failure, phase),
      );
    }
  }
  close(reason: "exit" | "expired" | "failed" = "exit"): Promise<void> {
    if (this.closing) return this.closing;
    const operation = this.performClose(reason);
    this.closing = operation;
    void operation.then(
      () => {
        if (this.closing === operation) this.closing = null;
      },
      () => {
        if (this.closing === operation) this.closing = null;
      },
    );
    return operation;
  }
  private async performClose(
    reason: "exit" | "expired" | "failed",
  ): Promise<void> {
    const namespace = this.namespace;
    const requiresReload = this.executed;
    this.namespace = null;
    this.session = null;
    this.activeLink = null;
    this.pending?.dispose();
    this.active?.dispose();
    this.pending = null;
    this.active = null;
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = null;
    const generation = this.state.generation + 1;
    this.state = {
      generation,
      status: reason === "expired" ? "expired" : "closed",
    };
    let failed = false;
    try {
      // Even before namespace assignment, an installer may own this queue. Wait
      // for its cancelled late completion and exact cleanup before closing.
      await this.mutate(async () => {
        if (namespace) await this.options.cleanup(namespace);
      });
    } catch {
      failed = true;
    }
    try {
      if (requiresReload) await this.options.reload(reason);
      if (this.state.generation === generation) this.executed = false;
    } catch {
      failed = true;
    }
    if (failed) {
      if (this.state.generation === generation)
        this.state = {
          generation,
          status: "reload-required",
          errorCode: "debug-cleanup-failed",
        };
      throw new DebugControllerError("debug-cleanup-failed");
    }
  }
}
