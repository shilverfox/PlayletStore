import {
  SessionLifecycleDriverV3,
  claimLifecycleAttachV3,
  LIFECYCLE_DOMAINS_V3 as lifecycleDomains,
} from "./lifecycle-v3.ts";
export const LIFECYCLE_DOMAINS_V3: readonly [
  "debug",
  "image",
  "storage",
  "network",
] = lifecycleDomains;
export type LifecycleDomainV3 = (typeof LIFECYCLE_DOMAINS_V3)[number];
export type LifecycleEnvironmentV3 = "development" | "staging" | "production";
export type LifecycleFenceV3 = Readonly<
  Omit<SessionFence, "environment"> & { environment: LifecycleEnvironmentV3 }
>;
export type LifecycleIdentityV3 = Readonly<{
  installation: string;
  appId: string;
  environment: LifecycleEnvironmentV3;
  accountId: string | null;
  generation: number;
}>;
export type LifecycleCurrentV3 = Readonly<{
  protocolVersion: 3;
  identity: LifecycleIdentityV3;
  fence: LifecycleFenceV3;
}>;
export type LifecycleCandidateV3 = Readonly<{
  protocolVersion: 3;
  identity: LifecycleIdentityV3;
  currentFence: LifecycleFenceV3;
  transitionTicket: string;
}>;
export type LifecycleCleanupV3 = Readonly<{
  protocolVersion: 3;
  previousIdentity: LifecycleIdentityV3;
  currentFence: LifecycleFenceV3;
  cleanupTicket: string;
}>;
export type QuerySettlementV3 = Readonly<{
  realmId: string;
  cleanupTicket: string;
  previousIdentity: LifecycleIdentityV3;
  status: "settled";
  mode: "old-realm-settled" | "cold-realm-absent";
}>;
/** Raw bridge replies stay unknown until the coordinator validates exact keys,
 * request association and the complete public state. No TS cast grants authority. */
export interface NativeSessionLifecycleV3 {
  getLifecycleCapabilitiesV3(input: { protocolVersion: 3 }): Promise<unknown>;
  ensureLifecycleV3(input: {
    protocolVersion: 3;
    operationId: string;
    fence: SessionFence;
  }): Promise<unknown>;
  prepareCandidateV3(
    input: LifecycleCandidateV3 & {
      operationId: string;
      credentials: SessionSecrets | null;
    },
  ): Promise<unknown>;
  acknowledgeCleanupV3(
    input: LifecycleCleanupV3 & {
      operationId: string;
      query: QuerySettlementV3;
    },
  ): Promise<unknown>;
  inspectLifecycleOperationV3(input: {
    protocolVersion: 3;
    bootId: string;
    environment: string;
    operationId: string;
  }): Promise<unknown>;
  /** Exact retained business reply, including cleanupPrevious but never secrets.
   * Missing/pruned operations are unknown, not proof that a mutation did not run. */
  inspectSessionOperationV3(input: {
    protocolVersion: 3;
    bootId: string;
    environment: string;
    operationId: string;
  }): Promise<unknown>;
}
export interface NativeDomainLifecycleV3 {
  getLifecycleCapabilitiesV3(input: { protocolVersion: 3 }): Promise<unknown>;
  admitIdentityV3(input: {
    protocolVersion: 3;
    domain: LifecycleDomainV3;
    target: "candidate";
    candidate: LifecycleCandidateV3;
  }): Promise<unknown>;
  beginIdentityCleanupV3(
    input: LifecycleCleanupV3 & { domain: LifecycleDomainV3 },
  ): Promise<unknown>;
  completeIdentityCleanupV3(
    input: LifecycleCleanupV3 & { domain: LifecycleDomainV3 },
  ): Promise<unknown>;
  inspectRetiredIdentityV3(input: {
    protocolVersion: 3;
    domain: LifecycleDomainV3;
    fence: SessionFence;
    generation: number;
  }): Promise<unknown>;
  compactIdentityMetadataV3(input: {
    protocolVersion: 3;
    domain: LifecycleDomainV3;
    fence: SessionFence;
  }): Promise<unknown>;
}
export type LifecycleV3Options = Readonly<{
  appId: string;
  domains: Readonly<Record<LifecycleDomainV3, NativeDomainLifecycleV3>>;
  /** Host must really cancel/clear/settle its Query heap. A timeout is not a
   * settlement, and different realm IDs alone do not prove a fresh heap. */
  settleQuery(context: FencedCleanupContext): Promise<QuerySettlementV3>;
}>;

import { ModuleScope } from "@foundation/core";
import {
  ScopedStorage,
  type Options as ScopedStorageOptions,
  type Json,
} from "@foundation/scoped-storage";
import type { SessionSecrets, SessionAuthProvider } from "./restoration.ts";
export const SESSION_V2_ERRORS = [
  "unsupported",
  "invalid-protocol",
  "native-rejected",
  "outcome-unknown",
  "timeout",
  "cancelled",
  "stale-session",
  "cleanup-failed",
  "restart-required",
  "authentication-failed",
  "restore-required",
  "disposed",
  "busy",
] as const;
export type SessionV2Code = (typeof SESSION_V2_ERRORS)[number];
export class SessionV2Error extends Error {
  readonly code: SessionV2Code;
  constructor(code: SessionV2Code) {
    super(code);
    this.code = code;
  }
}
export type SessionFence = Readonly<{
  installation: string;
  bootId: string;
  realmId: string;
  environment: string;
  generation: number;
  revision: number;
}>;
export type PublicSessionV2 = Readonly<{
  fence: SessionFence;
  accountId: string | null;
  phase: "anonymous" | "authenticated" | "transitioning" | "blocked";
  cleanupPending: boolean;
  expiresAt: number | null;
}>;
export type CleanupDomain =
  | "network"
  | "query"
  | "images"
  | "debug"
  | "storage";
export const CLEANUP_DOMAINS: readonly CleanupDomain[] = [
  "network",
  "query",
  "images",
  "debug",
  "storage",
];
export type SessionReceipt = Readonly<{
  operationId: string;
  status: "pending" | "committed" | "rejected";
  code:
    | "OK"
    | "STALE_FENCE"
    | "STORAGE_UNAVAILABLE"
    | "CLEANUP_REQUIRED"
    | "EXPIRED"
    | "CANCELLED";
  state: PublicSessionV2;
  ticket: string | null;
}>;
export type SecretCandidate = Readonly<{
  accountId: string;
  credentials: SessionSecrets;
}>;
export type SessionV2Reply = Readonly<{
  receipt: SessionReceipt;
  restoreCandidate?: SecretCandidate | null;
  cleanupPrevious?: PublicSessionV2;
}>;
export type SessionV2Request =
  | {
      protocolVersion: 2;
      kind: "begin";
      operationId: string;
      fence: SessionFence;
      intent: "restore" | "switch" | "logout" | "expire" | "revoke";
      nextEnvironment: string;
    }
  | {
      protocolVersion: 2;
      kind: "acknowledgeCleanup";
      operationId: string;
      fence: SessionFence;
      ticket: string;
      completed: readonly CleanupDomain[];
    }
  | {
      protocolVersion: 2;
      kind: "commit";
      operationId: string;
      fence: SessionFence;
      ticket: string;
      accountId: string | null;
      credentials: SessionSecrets | null;
    }
  | {
      protocolVersion: 2;
      kind: "beginRefresh";
      operationId: string;
      fence: SessionFence;
    }
  | {
      protocolVersion: 2;
      kind: "commitRefresh";
      operationId: string;
      fence: SessionFence;
      ticket: string;
      credentials: SessionSecrets;
    }
  | {
      protocolVersion: 2;
      kind: "fail";
      operationId: string;
      fence: SessionFence;
      ticket: string;
      reason: "authentication" | "cleanup" | "cancelled" | "expired";
    };
/** Proposed native contract; no implementation is implied by this binding. Receipts NEVER persist candidate/token. */
export type NativeSessionV2 = {
  /** Read-only installed-binary configuration, never a JavaScript authorization grant. */
  readonly resourceProtocol?: 2 | 3;
  readonly authenticationMode?:
    | "anonymous-only"
    | "trusted-provider"
    | "unconfigured";
  getCapabilities(input: { protocolVersion: 2 }): Promise<unknown>;
  attach(input: {
    protocolVersion: 2;
    bootId: string;
    environment: string;
  }): Promise<unknown>;
  execute(input: SessionV2Request): Promise<unknown>;
  inspect(input: {
    protocolVersion: 2;
    bootId: string;
    environment: string;
    operationId: string;
  }): Promise<unknown>;
};
const error = (code: SessionV2Code): never => {
  throw new SessionV2Error(code);
};
function object(
  value: unknown,
  keys: readonly string[],
  optional: readonly string[] = [],
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return error("invalid-protocol");
  const v = value as Record<string, unknown>;
  if (
    keys.some((k) => !Object.hasOwn(v, k)) ||
    Object.keys(v).some((k) => !keys.includes(k) && !optional.includes(k))
  )
    return error("invalid-protocol");
  return v;
}
function id(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(value)
  )
    return error("invalid-protocol");
  return value;
}
function number(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    return error("invalid-protocol");
  return value as number;
}
export function validatePublicSessionV2(raw: unknown): PublicSessionV2 {
  const v = object(raw, [
    "fence",
    "accountId",
    "phase",
    "cleanupPending",
    "expiresAt",
  ]);
  const f = object(v.fence, [
    "installation",
    "bootId",
    "realmId",
    "environment",
    "generation",
    "revision",
  ]);
  const fence = Object.freeze({
    installation: id(f.installation),
    bootId: id(f.bootId),
    realmId: id(f.realmId),
    environment: id(f.environment),
    generation: number(f.generation),
    revision: number(f.revision),
  });
  if (
    !["anonymous", "authenticated", "transitioning", "blocked"].includes(
      String(v.phase),
    ) ||
    typeof v.cleanupPending !== "boolean"
  )
    return error("invalid-protocol");
  const accountId = v.accountId === null ? null : id(v.accountId),
    expiresAt = v.expiresAt === null ? null : number(v.expiresAt);
  if (
    v.phase === "authenticated" &&
    (!accountId || expiresAt === null || v.cleanupPending)
  )
    return error("invalid-protocol");
  if (v.phase !== "authenticated" && (expiresAt !== null || accountId !== null))
    return error("invalid-protocol");
  if (v.phase === "anonymous" && v.cleanupPending)
    return error("invalid-protocol");
  return Object.freeze({
    fence,
    accountId,
    expiresAt,
    phase: v.phase as PublicSessionV2["phase"],
    cleanupPending: v.cleanupPending,
  });
}
function candidate(raw: unknown): SecretCandidate {
  const v = object(raw, ["accountId", "credentials"]);
  const c = object(
    v.credentials,
    ["accessToken", "expiresAt"],
    ["refreshToken"],
  );
  if (typeof c.accessToken !== "string") return error("invalid-protocol");
  for (const key of ["accessToken", "refreshToken"])
    if (
      c[key] !== undefined &&
      (typeof c[key] !== "string" ||
        !/^[\x21-\x7e]{1,16384}$/.test(c[key] as string))
    )
      return error("invalid-protocol");
  return {
    accountId: id(v.accountId),
    credentials: {
      accessToken: c.accessToken as string,
      expiresAt: number(c.expiresAt),
      ...(c.refreshToken === undefined
        ? {}
        : { refreshToken: c.refreshToken as string }),
    },
  };
}
function receipt(raw: unknown, operationId: string): SessionReceipt {
  const r = object(raw, ["operationId", "status", "code", "state", "ticket"]);
  if (
    r.operationId !== operationId ||
    !["pending", "committed", "rejected"].includes(String(r.status)) ||
    ![
      "OK",
      "STALE_FENCE",
      "STORAGE_UNAVAILABLE",
      "CLEANUP_REQUIRED",
      "EXPIRED",
      "CANCELLED",
    ].includes(String(r.code))
  )
    return error("invalid-protocol");
  if ((r.status === "committed") !== (r.code === "OK")) {
    if (r.status !== "pending") return error("invalid-protocol");
  }
  return Object.freeze({
    operationId,
    status: r.status as SessionReceipt["status"],
    code: r.code as SessionReceipt["code"],
    state: validatePublicSessionV2(r.state),
    ticket: r.ticket === null ? null : id(r.ticket),
  });
}
export type FencedCleanupContext = Readonly<{
  previous: PublicSessionV2;
  next: PublicSessionV2;
  ticket: string;
  accountGeneration: number;
  signal: AbortSignal;
}>;
export type FencedSessionOptions = {
  native: NativeSessionV2;
  bootId: string;
  environment: string;
  operationId: () => string;
  authProvider: SessionAuthProvider;
  cleanup: Record<
    CleanupDomain,
    (context: FencedCleanupContext) => Promise<void>
  >;
  /** Production must opt into durable targets; legacy callers retain historical limitations. */
  requireDurableIdentity?: boolean;
  /** Production host may require retirement in declared CLEANUP_DOMAINS order.
   * Historical callers retain parallel cleanup semantics. */
  cleanupMode?: "parallel" | "sequential";
  preCommitIdentity?: (input: {
    accountId: string;
    fence: SessionFence;
    signal: AbortSignal;
  }) => Promise<void>;
  /** A durable debug/network owner also exists for anonymous generations. */
  preCommitAnonymousIdentity?: (input: {
    fence: SessionFence;
    signal: AbortSignal;
  }) => Promise<void>;
  timeoutMs?: number;
  now?: () => number;
};
/** Explicit V3 opt-in. The four legacy cleanup hooks/preCommit producers are
 * replaced by native domain confirmations and candidate-only admission. */
export type FencedSessionV3Options = Omit<
  FencedSessionOptions,
  | "native"
  | "cleanup"
  | "cleanupMode"
  | "requireDurableIdentity"
  | "preCommitIdentity"
  | "preCommitAnonymousIdentity"
> & {
  native: NativeSessionV2 & NativeSessionLifecycleV3;
  lifecycleV3: LifecycleV3Options;
  /** Bounded per-call budget for capability negotiation, initial attach and
   * lifecycle enrollment. Native key recovery can exceed ordinary RPC latency.
   * Defaults to 60000 ms; ordinary mutations retain timeoutMs. */
  bootstrapTimeoutMs?: number;
};
type ResolvedSessionOptions = Omit<FencedSessionOptions, "cleanup"> & {
  cleanup?: FencedSessionOptions["cleanup"];
  lifecycleV3?: LifecycleV3Options;
  bootstrapTimeoutMs?: number;
};
/** Host-only coordinator. Native capabilities MUST already supply cross-process CAS and durable tombstones. */
export class FencedSessionCoordinator {
  private state: PublicSessionV2;
  private credentials: SessionSecrets | null = null;
  private scopeValue: ModuleScope;
  private closed = false;
  private blocked = false;
  private ready = false;
  private busy = false;
  private serial = 0;
  private refreshFlight: Promise<void> | undefined;
  private listeners = new Set<(state: PublicSessionV2) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private ids = new Set<string>();
  private lifecycle: SessionLifecycleDriverV3 | undefined;
  private bootstrapRestorePending = true;
  private transitionTimeoutMs: number | undefined;
  private constructor(
    privateOptions: ResolvedSessionOptions & { timeoutMs: number },
    state: PublicSessionV2,
  ) {
    this.options = privateOptions;
    this.state = state;
    this.scopeValue = this.newScope();
    this.lifecycle = privateOptions.lifecycleV3
      ? new SessionLifecycleDriverV3(
          privateOptions.native as NativeSessionV2 & NativeSessionLifecycleV3,
          privateOptions.lifecycleV3,
          () => this.timeoutMs(),
          () => this.nextId(),
          (code) => {
            if (code === "outcome-unknown") {
              this.blocked = true;
              this.cancelLocal();
            }
            return error(code);
          },
          validatePublicSessionV2,
          privateOptions.bootstrapTimeoutMs,
        )
      : undefined;
  }
  private readonly options: ResolvedSessionOptions & { timeoutMs: number };
  static async create(options: FencedSessionOptions) {
    const legacy: ResolvedSessionOptions = { ...options };
    delete legacy.lifecycleV3;
    delete legacy.bootstrapTimeoutMs;
    return this.createResolved(legacy);
  }
  static async createV3(options: FencedSessionV3Options) {
    if (!options.lifecycleV3) error("unsupported");
    for (const name of [
      "cleanup",
      "cleanupMode",
      "requireDurableIdentity",
      "preCommitIdentity",
      "preCommitAnonymousIdentity",
    ])
      if (Object.hasOwn(options, name)) error("invalid-protocol");
    return this.createResolved({
      ...options,
      lifecycleV3: Object.freeze({
        ...options.lifecycleV3,
        domains: Object.freeze({ ...options.lifecycleV3.domains }),
      }),
    });
  }
  private static async createResolved(options: ResolvedSessionOptions) {
    if (
      !options.lifecycleV3 &&
      options.requireDurableIdentity &&
      !options.preCommitIdentity
    )
      error("unsupported");
    id(options.bootId);
    id(options.environment);
    const timeout = options.timeoutMs ?? 5000;
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 60000)
      error("invalid-protocol");
    const bootstrapTimeout = options.lifecycleV3
      ? (options.bootstrapTimeoutMs ?? 60000)
      : timeout;
    if (
      !Number.isSafeInteger(bootstrapTimeout) ||
      bootstrapTimeout < 1 ||
      bootstrapTimeout > 180000
    )
      error("invalid-protocol");
    for (const name of [
      "getCapabilities",
      "attach",
      "execute",
      "inspect",
    ] as const)
      if (typeof options.native?.[name] !== "function") error("unsupported");
    if (!options.lifecycleV3)
      for (const name of CLEANUP_DOMAINS)
        if (typeof options.cleanup?.[name] !== "function") error("unsupported");
    if (
      options.lifecycleV3 &&
      !["development", "staging", "production"].includes(options.environment)
    )
      error("invalid-protocol");
    const caps = object(
      await bounded(
        options.native.getCapabilities({ protocolVersion: 2 }),
        bootstrapTimeout,
      ),
      [
        "protocolVersion",
        "atomicFence",
        "secureTombstone",
        "operationReceipts",
      ],
    );
    if (
      caps.protocolVersion !== 2 ||
      caps.atomicFence !== true ||
      caps.secureTombstone !== true ||
      caps.operationReceipts !== true
    )
      error("unsupported");
    if (options.lifecycleV3) {
      const preflight = new SessionLifecycleDriverV3(
        options.native as NativeSessionV2 & NativeSessionLifecycleV3,
        options.lifecycleV3,
        timeout,
        () => error("restore-required"),
        error,
        validatePublicSessionV2,
        bootstrapTimeout,
      );
      await preflight.negotiate();
      claimLifecycleAttachV3(options.native, error);
    }
    const state = validatePublicSessionV2(
      await bounded(
        options.native.attach({
          protocolVersion: 2,
          bootId: options.bootId,
          environment: options.environment,
        }),
        bootstrapTimeout,
      ),
    );
    if (
      state.fence.bootId !== options.bootId ||
      state.fence.environment !== options.environment
    )
      error("invalid-protocol");
    const coordinator = new FencedSessionCoordinator(
      { ...options, timeoutMs: timeout, bootstrapTimeoutMs: bootstrapTimeout },
      state,
    );
    try {
      if (coordinator.lifecycle) await coordinator.lifecycle.ensure(state);
      return coordinator;
    } catch (failure) {
      coordinator.dispose();
      throw failure;
    }
  }
  private newScope() {
    return new ModuleScope({
      moduleId: this.options.lifecycleV3 ? "session-v3" : "session-v2",
      sessionId: `${this.state.fence.realmId}:${this.state.fence.generation}`,
    });
  }
  snapshot() {
    return this.state;
  }
  get scope() {
    return this.scopeValue;
  }
  subscribe(listener: (state: PublicSessionV2) => void) {
    this.check();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private publish() {
    for (const fn of this.listeners)
      try {
        fn(this.state);
      } catch {
        /* Observer cannot mutate identity. */
      }
  }
  private check() {
    if (this.closed) error("disposed");
    if (this.blocked) error("outcome-unknown");
  }
  private cancelLocal() {
    clearTimeout(this.timer);
    this.credentials = null;
    this.ready = false;
    this.scopeValue.dispose();
  }
  private setState(next: PublicSessionV2) {
    const old = this.state.fence,
      f = next.fence;
    if (
      f.bootId !== old.bootId ||
      f.realmId !== old.realmId ||
      f.installation !== old.installation ||
      f.environment !== old.environment ||
      f.generation < old.generation ||
      f.revision < old.revision
    )
      error("invalid-protocol");
    this.state = next;
    // A V3 ready-state observer may immediately capture Current for resource
    // creation. Publish it after the transition has installed local credentials
    // and released busy; intermediate negative states still publish at once.
    if (
      !(
        this.lifecycle &&
        this.busy &&
        !next.cleanupPending &&
        ["anonymous", "authenticated"].includes(next.phase)
      )
    )
      this.publish();
  }
  private nextId() {
    const value = id(this.options.operationId());
    if (this.ids.has(value)) error("invalid-protocol");
    if (this.lifecycle) {
      // Bounded diagnostics, never a permanent UUID history. Unknown outcomes
      // block this coordinator before another ID can authorize a mutation.
      if (this.ids.size >= 256)
        this.ids.delete(this.ids.values().next().value!);
    } else if (this.ids.size >= 4096) error("invalid-protocol");
    this.ids.add(value);
    return value;
  }
  private async execute(
    request: Omit<SessionV2Request, "operationId" | "protocolVersion"> &
      Record<string, unknown>,
  ): Promise<SessionV2Reply> {
    this.check();
    const operationId = this.nextId();
    let raw: unknown;
    try {
      raw = await bounded(
        this.options.native.execute({
          ...request,
          operationId,
          protocolVersion: 2,
        } as SessionV2Request),
        this.timeoutMs(),
      );
    } catch (cause) {
      // The V3 native service checks this exact authentication result before
      // starting commitRefresh's WAL, after looking up a retained receipt.
      // A known rejection can therefore enter the ordinary revoke lifecycle.
      // Transport failures and other errors still require original-ID inspection.
      if (
        this.lifecycle &&
        request.kind === "commitRefresh" &&
        cause &&
        typeof cause === "object" &&
        "code" in cause &&
        cause.code === "E_AUTHENTICATION_REJECTED"
      )
        return error("authentication-failed");
      // Never resend a mutation after timeout: native may already have committed.
      try {
        raw = this.lifecycle
          ? await this.lifecycle.inspectBusiness(
              this.options.bootId,
              this.state.fence.environment,
              operationId,
            )
          : {
              receipt: await bounded(
                this.options.native.inspect({
                  protocolVersion: 2,
                  bootId: this.options.bootId,
                  environment: this.state.fence.environment,
                  operationId,
                }),
                this.timeoutMs(),
              ),
            };
      } catch {
        this.blocked = true;
        this.cancelLocal();
        return error("outcome-unknown");
      }
    }
    if (this.closed) error("disposed");
    const value = object(
      raw,
      ["receipt"],
      ["restoreCandidate", "cleanupPrevious"],
    );
    const r = receipt(value.receipt, operationId);
    if (r.status === "pending") {
      this.blocked = true;
      this.cancelLocal();
      return error("outcome-unknown");
    }
    if (r.status === "rejected") {
      this.cancelLocal();
      return error("native-rejected");
    }
    this.setState(r.state);
    return {
      receipt: r,
      ...(value.cleanupPrevious === undefined
        ? {}
        : { cleanupPrevious: validatePublicSessionV2(value.cleanupPrevious) }),
      ...(value.restoreCandidate === undefined
        ? {}
        : {
            restoreCandidate:
              value.restoreCandidate === null
                ? null
                : candidate(value.restoreCandidate),
          }),
    };
  }
  private async clean(previous: PublicSessionV2, ticket: string) {
    const context = {
      previous,
      next: this.state,
      ticket,
      accountGeneration: this.state.fence.generation,
      signal: this.scopeValue.signal,
    };
    if (this.lifecycle) {
      const next = await this.lifecycle.cleanup(context);
      this.guard(this.serial);
      this.setState(next);
      return;
    }
    const cleanup = this.options.cleanup;
    if (!cleanup) return error("unsupported");
    if (this.options.cleanupMode === "sequential") {
      for (const domain of CLEANUP_DOMAINS) {
        try {
          await bounded(cleanup[domain](context), this.timeoutMs());
        } catch (failure) {
          if (
            failure instanceof SessionV2Error &&
            failure.code === "restart-required"
          )
            throw failure;
          error("cleanup-failed");
        }
        if (context.signal.aborted) error("cleanup-failed");
      }
      return;
    }
    const results = await Promise.allSettled(
      CLEANUP_DOMAINS.map((domain) =>
        bounded(cleanup[domain](context), this.timeoutMs()),
      ),
    );
    if (
      results.some(
        (r) =>
          r.status === "rejected" &&
          r.reason instanceof SessionV2Error &&
          r.reason.code === "restart-required",
      )
    )
      error("restart-required");
    if (results.some((r) => r.status === "rejected")) error("cleanup-failed");
  }
  async restore() {
    return this.transition("restore");
  }
  async switchAccount(accountId: string, credentials: SessionSecrets) {
    if (
      this.lifecycle &&
      this.options.native.authenticationMode === "anonymous-only"
    ) {
      this.check();
      error("unsupported");
    }
    if (!this.ready && !this.lifecycle) error("restore-required");
    return this.transition("switch", candidate({ accountId, credentials }));
  }
  async logout() {
    if (!this.ready && !this.lifecycle) error("restore-required");
    return this.transition("logout");
  }
  private async transition(
    intent: "restore" | "switch" | "logout" | "expire" | "revoke",
    supplied?: SecretCandidate,
  ) {
    this.check();
    if (this.busy) error("busy");
    this.busy = true;
    this.transitionTimeoutMs =
      this.lifecycle && this.bootstrapRestorePending && intent === "restore"
        ? this.options.bootstrapTimeoutMs
        : undefined;
    this.bootstrapRestorePending = false;
    const previous = this.state;
    this.cancelLocal();
    const serial = ++this.serial;
    let ticket: string | undefined;
    try {
      const begun = await this.execute({
        kind: "begin",
        fence: this.state.fence,
        intent,
        nextEnvironment: this.state.fence.environment,
      });
      ticket = begun.receipt.ticket ?? undefined;
      if (
        !ticket ||
        this.state.phase !== "transitioning" ||
        !this.state.cleanupPending ||
        this.state.fence.generation <= previous.fence.generation
      )
        error("invalid-protocol");
      if (!begun.cleanupPrevious) error("invalid-protocol");
      this.scopeValue = this.newScope();
      await this.clean(begun.cleanupPrevious!, ticket!);
      this.guard(serial);
      if (!this.lifecycle)
        await this.execute({
          kind: "acknowledgeCleanup",
          fence: this.state.fence,
          ticket,
          completed: CLEANUP_DOMAINS,
        });
      this.guard(serial);
      if (this.state.cleanupPending || this.state.phase !== "transitioning")
        error("invalid-protocol");
      const input =
        supplied ?? (intent === "restore" ? begun.restoreCandidate : undefined);
      // A retained/missing reply cannot recreate a transient restore secret.
      // Explicit V3 login/logout remains available after a known failure, while
      // an unknown native outcome stays blocked and cannot be retried as logout.
      if (
        this.lifecycle &&
        intent === "restore" &&
        !input &&
        !(
          this.options.native.authenticationMode === "anonymous-only" &&
          previous.accountId === null &&
          previous.expiresAt === null &&
          begun.cleanupPrevious!.accountId === null &&
          begun.cleanupPrevious!.expiresAt === null
        ) &&
        (previous.phase !== "anonymous" ||
          begun.cleanupPrevious!.phase !== "anonymous")
      )
        error("restore-required");
      let authorized: SecretCandidate | undefined;
      if (input) {
        const next = await this.scopeValue.run(
          (signal) =>
            this.options.authProvider.validate({
              accountId: input.accountId,
              environment: this.state.fence.environment,
              credentials: input.credentials,
              signal,
            }),
          { timeoutMs: this.timeoutMs() },
        );
        this.guard(serial);
        if (!next) error("authentication-failed");
        authorized = candidate({
          accountId: input.accountId,
          credentials: next,
        });
        if (authorized.credentials.expiresAt <= this.now())
          error("authentication-failed");
      }
      if (this.lifecycle) {
        await this.lifecycle.prepare(
          this.state,
          ticket!,
          authorized?.accountId ?? null,
          authorized?.credentials ?? null,
          this.scopeValue.signal,
        );
        this.guard(serial);
      }
      if (!this.lifecycle && authorized && this.options.preCommitIdentity) {
        const prepare = this.options.preCommitIdentity;
        const accountId = authorized.accountId;
        const fence = { ...this.state.fence };
        await this.scopeValue.run(
          (signal) => prepare({ accountId, fence, signal }),
          { timeoutMs: this.timeoutMs() },
        );
        this.guard(serial);
      }
      if (
        !this.lifecycle &&
        !authorized &&
        this.options.preCommitAnonymousIdentity
      ) {
        const prepare = this.options.preCommitAnonymousIdentity;
        const fence = { ...this.state.fence };
        await this.scopeValue.run((signal) => prepare({ fence, signal }), {
          timeoutMs: this.timeoutMs(),
        });
        this.guard(serial);
      }
      await this.execute({
        kind: "commit",
        fence: this.state.fence,
        ticket,
        accountId: authorized?.accountId ?? null,
        credentials: authorized?.credentials ?? null,
      });
      this.guard(serial);
      if (
        this.state.phase !== (authorized ? "authenticated" : "anonymous") ||
        this.state.accountId !== (authorized?.accountId ?? null) ||
        this.state.expiresAt !== (authorized?.credentials.expiresAt ?? null)
      )
        error("invalid-protocol");
      this.credentials = authorized?.credentials ?? null;
      this.ready = true;
      this.arm();
    } catch (failure) {
      this.cancelLocal();
      if (ticket && !this.closed && !this.blocked) {
        try {
          await this.execute({
            kind: "fail",
            fence: this.state.fence,
            ticket,
            reason:
              failure instanceof SessionV2Error &&
              ["cleanup-failed", "restart-required"].includes(failure.code)
                ? "cleanup"
                : "authentication",
          });
        } catch {
          this.blocked = true;
        }
      }
      throw failure instanceof SessionV2Error
        ? failure
        : new SessionV2Error("authentication-failed");
    } finally {
      this.transitionTimeoutMs = undefined;
      this.busy = false;
      if (this.lifecycle && this.ready && !this.blocked && !this.closed)
        this.publish();
    }
  }
  private timeoutMs() {
    return this.transitionTimeoutMs ?? this.options.timeoutMs;
  }
  private now() {
    return this.options.now?.() ?? Date.now();
  }
  private guard(serial: number) {
    this.check();
    if (serial !== this.serial || this.scopeValue.signal.aborted)
      error("stale-session");
  }
  isCurrent(fence: SessionFence) {
    return (
      !this.closed &&
      !this.blocked &&
      this.ready &&
      this.state.phase === "authenticated" &&
      !!this.credentials &&
      this.credentials.expiresAt > this.now() &&
      !this.scopeValue.signal.aborted &&
      Object.entries(this.state.fence).every(
        ([key, value]) => fence[key as keyof SessionFence] === value,
      )
    );
  }
  /** A local dispatch snapshot only. Every native resource operation still
   * authorizes this full fence against its real Session ledger. */
  currentV3(): LifecycleCurrentV3 {
    this.check();
    if (!this.lifecycle) return error("unsupported");
    if (
      !this.ready ||
      this.busy ||
      this.state.cleanupPending ||
      this.scopeValue.signal.aborted ||
      !["anonymous", "authenticated"].includes(this.state.phase) ||
      (this.state.expiresAt !== null && this.state.expiresAt <= this.now())
    )
      return error("stale-session");
    return this.lifecycle.current(this.state);
  }
  getAuthorization() {
    if (this.credentials && this.credentials.expiresAt <= this.now()) {
      this.cancelLocal();
      void this.transition("expire").catch(() => {});
      return null;
    }
    return this.isCurrent(this.state.fence)
      ? `Bearer ${this.credentials!.accessToken}`
      : null;
  }
  private arm() {
    clearTimeout(this.timer);
    if (!this.credentials) return;
    this.timer = setTimeout(
      () => {
        if (this.closed) return;
        if (this.credentials && this.credentials.expiresAt > this.now()) {
          this.arm();
          return;
        }
        void this.transition("expire").catch(() => {});
      },
      Math.min(
        2147483647,
        Math.max(1, this.credentials.expiresAt - this.now()),
      ),
    );
  }
  refresh(): Promise<void> {
    if (this.refreshFlight) return this.refreshFlight;
    this.check();
    if (this.busy || !this.isCurrent(this.state.fence))
      return Promise.reject(new SessionV2Error("busy"));
    const serial = this.serial;
    const credentials = this.credentials!;
    const accountId = this.state.accountId!;
    let ticket: string | undefined;
    const job = (async () => {
      const begun = await this.execute({
        kind: "beginRefresh",
        fence: this.state.fence,
      });
      ticket = begun.receipt.ticket ?? undefined;
      if (!ticket) error("invalid-protocol");
      this.guard(serial);
      const next = await this.scopeValue.run(
        (signal) =>
          this.options.authProvider.refresh({
            accountId,
            environment: this.state.fence.environment,
            credentials,
            signal,
          }),
        { timeoutMs: this.timeoutMs() },
      );
      this.guard(serial);
      const valid = candidate({ accountId, credentials: next });
      if (valid.credentials.expiresAt <= this.now())
        error("authentication-failed");
      await this.execute({
        kind: "commitRefresh",
        fence: this.state.fence,
        ticket,
        credentials: valid.credentials,
      });
      this.guard(serial);
      this.credentials = valid.credentials;
      this.arm();
    })().catch(async () => {
      if (serial === this.serial && !this.closed) {
        this.cancelLocal();
        if (!this.blocked) await this.transition("revoke");
      }
      throw new SessionV2Error("authentication-failed");
    });
    this.refreshFlight = job;
    void job
      .finally(() => {
        if (this.refreshFlight === job) this.refreshFlight = undefined;
      })
      .catch(() => {});
    return job;
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    ++this.serial;
    this.cancelLocal();
    this.listeners.clear();
  }
}
async function bounded<T>(promise: Promise<T>, timeout: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new SessionV2Error("timeout")),
          timeout,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Resume-only hook: host must durably start the target ScopedStorage cleanup under its session ticket.
 * Never open+clear here: replaying an ACK after cleanup succeeded must not clear a new epoch. */
export function scopedStorageResumeCleanup<T extends Record<string, Json>>(
  resolve: (previous: PublicSessionV2) => ScopedStorageOptions<T>,
) {
  return async (context: FencedCleanupContext): Promise<void> => {
    if (context.signal.aborted) error("cancelled");
    if (context.previous.accountId === null) return;
    const options = resolve(context.previous);
    if (
      options.scope.accountId !== context.previous.accountId ||
      options.scope.environment !== context.previous.fence.environment
    )
      error("invalid-protocol");
    await ScopedStorage.resumeAccountCleanup(options);
    if (context.signal.aborted) error("cancelled");
  };
}
