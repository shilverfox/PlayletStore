import type {
  DeepLinkInboxContext,
  DeepLinkCurrent,
  NativeDeepLinkInboxBinding,
  DeepLinkClaimReply,
  DeepLinkDeliveryClaim,
  DeepLinkAttempt,
  DeepLinkReference,
  DeepLinkScope,
  DeepLinkHandoff,
  DeepLinkOutcome,
  DeepLinkConsumeReply,
  DeepLinkRegisterReply,
  DeepLinkExecutingReply,
  DeepLinkRegisterHandoffReply,
  DeepLinkConsumeHandoffReply,
  DeepLinkAckReply,
  DeepLinkClearHandoffReply,
  DeepLinkInspectReply,
} from "./deep-link-inbox-types.ts";
import * as codec from "./deep-link-inbox-codec.ts";

export type DeepLinkInboxClientOptions = Readonly<{
  binding?: unknown;
  captureContext: () => DeepLinkInboxContext;
  /** Pure, synchronous allowlist validation; never fetch/log the private URL. */
  validatePrivateLink: (link: string) => unknown;
  /** Actual SHA-256 provider. No fallback or stored token is supplied by SDK. */
  digestPrivateLink: (link: string) => Promise<string>;
  now?: () => number;
  timeoutMs?: number;
}>;
export type DeepLinkCallOptions = Readonly<{ signal?: AbortSignal }>;
type Owned = {
  claim: DeepLinkDeliveryClaim;
  link: string;
  scope?: DeepLinkScope;
  inFlight: boolean;
  initialRequested: boolean;
  initialGrant: boolean;
  executionRequested: boolean;
  executionGrant: boolean;
  handoffPersisted: boolean;
  handoffRequested: boolean;
  terminal: boolean;
  outcome?: DeepLinkOutcome;
};
const METHOD_NAMES = [
  "getCapabilities",
  "claimNext",
  "consume",
  "registerIdentityDeliverySession",
  "markIdentityDeliveryExecuting",
  "registerIdentityDeliveryHandoff",
  "consumeIdentityDeliveryHandoff",
  "clearIdentityDeliveryHandoff",
  "ack",
  "inspect",
] as const;
const CAPABILITY_KEYS = [
  "protocolVersion",
  "nativeDeliveryTokens",
  "durableInbox",
  "sessionFence",
  "durableHandoffBinding",
  "durableExecutionBoundary",
] as const;
const MAX_OWNED = 128;
function bridge(raw: unknown): NativeDeepLinkInboxBinding {
  if (!raw || typeof raw !== "object") return codec.fail("unsupported");
  try {
    for (const method of METHOD_NAMES)
      if (typeof Reflect.get(raw, method) !== "function")
        return codec.fail("unsupported");
  } catch {
    return codec.fail("unsupported");
  }
  return raw as NativeDeepLinkInboxBinding;
}
function nativeError(error: unknown): codec.DeepLinkInboxError {
  if (error instanceof codec.DeepLinkInboxError) return error;
  let code: unknown;
  if (error && typeof error === "object") {
    try {
      code = Object.getOwnPropertyDescriptor(error, "code")?.value;
    } catch {}
  }
  const codes: Record<string, codec.DeepLinkInboxCode> = {
    E_UNSUPPORTED: "unsupported",
    E_STALE_FENCE: "stale-context",
    E_IDENTITY_RETIRED: "identity-retired",
    E_RESTART_REQUIRED: "restart-required",
    E_EXECUTION_BOUNDARY: "execution-boundary",
    E_CAPACITY: "queue-full",
    E_INVALID_REQUEST: "invalid-protocol",
    E_DELIVERY_CONTEXT_REQUIRED: "invalid-protocol",
  };
  return new codec.DeepLinkInboxError(
    typeof code === "string"
      ? (codes[code] ?? "outcome-unknown")
      : "outcome-unknown",
  );
}
function signalValid(value: unknown): value is AbortSignal {
  return (
    value !== null &&
    typeof value === "object" &&
    "aborted" in value &&
    typeof value.aborted === "boolean" &&
    "addEventListener" in value &&
    typeof value.addEventListener === "function" &&
    "removeEventListener" in value &&
    typeof value.removeEventListener === "function"
  );
}
function refOf(claim: DeepLinkDeliveryClaim): DeepLinkAttempt {
  return {
    deliveryToken: claim.deliveryToken,
    claimId: claim.claimId,
    logicalAttemptId: claim.logicalAttemptId,
  };
}

/** Private authorised client. It owns no persistent store; native receipts are
 * authority. Local guards only prevent accidental replay within this JS realm. */
export class DeepLinkInboxClient {
  private readonly binding: NativeDeepLinkInboxBinding;
  private readonly options: DeepLinkInboxClientOptions;
  private readonly baseline: DeepLinkInboxContext;
  private readonly lifetime = new AbortController();
  private readonly owned = new Map<string, Owned>();
  private readonly terminalTokens = new Set<string>();
  private lastRevision: number;
  private closed = false;
  private constructor(
    options: DeepLinkInboxClientOptions,
    binding: NativeDeepLinkInboxBinding,
  ) {
    this.options = options;
    this.binding = binding;
    this.baseline = this.capture();
    this.lastRevision = this.baseline.current.fence.revision;
  }
  static async create(
    options: DeepLinkInboxClientOptions,
  ): Promise<DeepLinkInboxClient> {
    if (
      !codec.isObject(options) ||
      typeof options.captureContext !== "function" ||
      typeof options.validatePrivateLink !== "function" ||
      typeof options.digestPrivateLink !== "function" ||
      (options.now !== undefined && typeof options.now !== "function") ||
      !Number.isSafeInteger(options.timeoutMs ?? 5000) ||
      (options.timeoutMs ?? 5000) < 1 ||
      (options.timeoutMs ?? 5000) > 60000
    )
      return codec.fail("invalid-options");
    const client = new DeepLinkInboxClient(options, bridge(options.binding));
    try {
      await client.call(
        () => ({ protocolVersion: 1 as const }),
        (input) => client.binding.getCapabilities(input),
        (raw) => {
          let value: Record<string, unknown>;
          try {
            value = codec.exact(raw, CAPABILITY_KEYS);
          } catch {
            return codec.fail("unsupported");
          }
          if (
            value.protocolVersion !== 1 ||
            CAPABILITY_KEYS.slice(1).some((key) => value[key] !== true)
          )
            return codec.fail("unsupported");
          return undefined;
        },
      );
      return client;
    } catch (error) {
      client.dispose();
      throw nativeError(error);
    }
  }
  private now(): number {
    try {
      return codec.integer((this.options.now ?? Date.now)());
    } catch {
      return codec.fail("stale-context");
    }
  }
  private capture(): DeepLinkInboxContext {
    let raw: DeepLinkInboxContext;
    try {
      raw = this.options.captureContext();
    } catch {
      return codec.fail("stale-context");
    }
    try {
      const r = codec.exact(raw, [
          "current",
          "ready",
          "cleanupPending",
          "sessionExpiresAt",
          "signal",
        ]),
        c = codec.current(r.current),
        expires =
          r.sessionExpiresAt === null
            ? null
            : codec.integer(r.sessionExpiresAt);
      if (
        r.ready !== true ||
        r.cleanupPending !== false ||
        c.identity.generation < 1 ||
        !signalValid(raw.signal) ||
        (c.identity.accountId === null
          ? expires !== null
          : expires === null || expires <= this.now())
      )
        return codec.fail("stale-context");
      if (raw.signal.aborted) return codec.fail("cancelled");
      return Object.freeze({
        current: c,
        ready: true,
        cleanupPending: false,
        sessionExpiresAt: expires,
        signal: raw.signal,
      });
    } catch (error) {
      if (
        error instanceof codec.DeepLinkInboxError &&
        error.code === "cancelled"
      )
        throw error;
      return codec.fail("stale-context");
    }
  }
  /** Refresh advances only revision. Every subsequent request captures it anew. */
  checkpoint(): DeepLinkCurrent {
    if (this.closed) return codec.fail("disposed");
    const latest = this.capture();
    if (
      !codec.sameStable(latest.current, this.baseline.current) ||
      latest.signal !== this.baseline.signal ||
      latest.current.fence.revision < this.lastRevision
    )
      return codec.fail("stale-context");
    this.lastRevision = latest.current.fence.revision;
    return latest.current;
  }
  private async bounded<T>(
    work: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    this.checkpoint();
    const sources = [
      this.lifetime.signal,
      this.baseline.signal,
      ...(signal ? [signal] : []),
    ];
    if (sources.some((value) => !signalValid(value) || value.aborted))
      return codec.fail("cancelled");
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel: () => void = () => {};
    const cancelled = new Promise<never>((_, reject) => {
      cancel = () => {
        reject(new codec.DeepLinkInboxError("cancelled"));
      };
      for (const source of sources)
        source.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => {
        reject(new codec.DeepLinkInboxError("timeout"));
      }, this.options.timeoutMs ?? 5000);
    });
    try {
      // Promise.resolve().then prevents a synchronous bridge throw escaping cleanup.
      const result = await Promise.race([
        Promise.resolve().then(() => {
          if (sources.some((source) => source.aborted))
            return codec.fail("cancelled");
          this.checkpoint();
          return work();
        }),
        cancelled,
      ]);
      if (sources.some((source) => source.aborted))
        return codec.fail("cancelled");
      this.checkpoint();
      return result;
    } catch (error) {
      throw nativeError(error);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      for (const source of sources) source.removeEventListener("abort", cancel);
    }
  }
  private async call<I, O>(
    input: (c: DeepLinkCurrent) => I,
    run: (request: I) => Promise<unknown>,
    decode: (raw: unknown, c: DeepLinkCurrent) => O,
    options: DeepLinkCallOptions = {},
  ): Promise<O> {
    const c = this.checkpoint(),
      request = Object.freeze(input(c));
    const raw = await this.bounded(() => run(request), options.signal);
    try {
      return decode(raw, c);
    } catch (error) {
      throw nativeError(error);
    }
  }
  private known(raw: DeepLinkAttempt | DeepLinkReference): Owned {
    const ref = codec.reference({
      deliveryToken: raw.deliveryToken,
      claimId: raw.claimId,
    });
    const found = this.owned.get(ref.deliveryToken);
    if (!found || found.claim.claimId !== ref.claimId)
      return codec.fail("invalid-protocol");
    this.checkpoint();
    if (found.claim.expiresAt <= this.now()) return codec.fail("stale-context");
    if (
      Object.hasOwn(raw, "logicalAttemptId") &&
      codec.attempt(raw).logicalAttemptId !== found.claim.logicalAttemptId
    )
      return codec.fail();
    return found;
  }
  private ownedAttempt(raw: DeepLinkAttempt): Owned {
    codec.attempt(raw);
    return this.known(raw);
  }
  private remember(
    claim: DeepLinkDeliveryClaim,
    link: string,
    initialGrant: boolean,
  ): Owned {
    if (
      this.owned.has(claim.deliveryToken) ||
      this.terminalTokens.has(claim.deliveryToken)
    )
      return codec.fail("outcome-unknown");
    if (this.owned.size >= MAX_OWNED) return codec.fail("queue-full");
    const item: Owned = {
      claim,
      link,
      inFlight: false,
      initialRequested: initialGrant,
      initialGrant,
      executionRequested: false,
      executionGrant: false,
      handoffPersisted: false,
      handoffRequested: false,
      terminal: false,
    };
    this.owned.set(claim.deliveryToken, item);
    return item;
  }
  private releaseTerminal(item: Owned): void {
    item.terminal = true;
    item.link = "";
    this.owned.delete(item.claim.deliveryToken);
    this.terminalTokens.add(item.claim.deliveryToken);
    // Only token tombstones, no private links. Native remains durable authority
    // after bounded local GC; an evicted ref alone cannot recreate an Owned item.
    if (this.terminalTokens.size > MAX_OWNED) {
      const oldest = this.terminalTokens.values().next().value;
      if (oldest !== undefined) this.terminalTokens.delete(oldest);
    }
  }
  private pruneExpired(): void {
    if (this.closed) return codec.fail("disposed");
    const now = this.now();
    for (const item of this.owned.values())
      if (item.claim.expiresAt <= now) this.releaseTerminal(item);
    // Local expiry never publishes ACK/clear or changes native expiry authority.
  }
  private requireLive(item: Owned): void {
    if (item.claim.expiresAt <= this.now()) {
      this.releaseTerminal(item);
      return codec.fail("stale-context");
    }
  }
  checkpointDelivery(a: DeepLinkAttempt): DeepLinkCurrent {
    this.ownedAttempt(a);
    return this.checkpoint();
  }
  get signal(): AbortSignal {
    return this.baseline.signal;
  }
  private async exclusive<T>(item: Owned, work: () => Promise<T>): Promise<T> {
    if (item.inFlight) return codec.fail("outcome-unknown");
    item.inFlight = true;
    try {
      return await work();
    } finally {
      item.inFlight = false;
    }
  }
  private requireDispatch(item: Owned): void {
    if (!item.initialGrant || item.terminal || item.handoffRequested)
      return codec.fail("outcome-unknown");
  }
  async claimNext(
    options: DeepLinkCallOptions = {},
  ): Promise<DeepLinkClaimReply> {
    this.pruneExpired();
    if (this.owned.size >= MAX_OWNED) return codec.fail("queue-full");
    const reply = await this.call(
      (c) => c,
      (r) => this.binding.claimNext(r),
      (raw, c) =>
        codec.claimReply(raw, c, this.now(), this.options.validatePrivateLink),
      options,
    );
    if (reply.status === "claimed") {
      this.remember(
        Object.freeze({
          protocolVersion: 1,
          identity: reply.identity,
          fence: reply.fence,
          owner: reply.owner,
          deliveryToken: reply.deliveryToken,
          claimId: reply.claimId,
          logicalAttemptId: reply.deliveryToken,
          receivedAt: reply.receivedAt,
          expiresAt: reply.expiresAt,
        }),
        reply.link,
        false,
      );
    }
    return reply;
  }
  async consume(
    ref: DeepLinkReference,
    options: DeepLinkCallOptions = {},
  ): Promise<DeepLinkConsumeReply> {
    codec.reference(ref);
    const item = this.known(ref),
      a = refOf(item.claim);
    return this.exclusive(item, async () => {
      const wasRequested = item.initialRequested;
      item.initialRequested = true;
      const reply = await this.call(
        (c) => ({ ...c, ...ref }),
        (r) => this.binding.consume(r),
        (raw, c) => codec.consumeReply(raw, c, a),
        options,
      );
      this.requireLive(item);
      if (reply.firstDispatch && (wasRequested || item.initialGrant))
        return codec.fail("outcome-unknown");
      if (reply.firstDispatch) item.initialGrant = true;
      return reply;
    });
  }
  async registerSession(
    a: DeepLinkAttempt,
    rawScope: DeepLinkScope,
    options: DeepLinkCallOptions = {},
  ): Promise<DeepLinkRegisterReply> {
    const item = this.ownedAttempt(a),
      s = codec.scope(rawScope);
    this.requireDispatch(item);
    if (item.executionRequested) return codec.fail("execution-boundary");
    if (
      item.scope &&
      (item.scope.debugSessionId !== s.debugSessionId ||
        item.scope.moduleId !== s.moduleId ||
        item.scope.namespace !== s.namespace)
    )
      return codec.fail();
    return this.exclusive(item, async () => {
      const reply = await this.call(
        (c) => ({ ...c, ...a, ...s }),
        (r) => this.binding.registerIdentityDeliverySession(r),
        (raw, c) => codec.registerReply(raw, c, a, s),
        options,
      );
      item.scope = s;
      return reply;
    });
  }
  async markExecuting(
    a: DeepLinkAttempt,
    rawScope: DeepLinkScope,
    options: DeepLinkCallOptions = {},
  ): Promise<DeepLinkExecutingReply> {
    const item = this.ownedAttempt(a),
      s = codec.scope(rawScope);
    this.requireDispatch(item);
    if (
      !item.scope ||
      item.scope.debugSessionId !== s.debugSessionId ||
      item.scope.moduleId !== s.moduleId ||
      item.scope.namespace !== s.namespace
    )
      return codec.fail();
    return this.exclusive(item, async () => {
      // Reserve before the first await. Unknown native outcome cannot hand off.
      const wasRequested = item.executionRequested;
      item.executionRequested = true;
      try {
        const reply = await this.call(
          (c) => ({ ...c, ...a, ...s }),
          (r) => this.binding.markIdentityDeliveryExecuting(r),
          (raw, c) => codec.executingReply(raw, c, a, s),
          options,
        );
        this.requireLive(item);
        if (reply.firstExecution && (wasRequested || item.executionGrant))
          return codec.fail("outcome-unknown");
        if (reply.firstExecution) item.executionGrant = true;
        return reply;
      } catch (error) {
        if (
          !wasRequested &&
          error instanceof codec.DeepLinkInboxError &&
          error.code === "restart-required"
        )
          item.executionRequested = false;
        throw error;
      }
    });
  }
  private async checkedHandoff(
    item: Owned,
    raw: DeepLinkHandoff,
    options: DeepLinkCallOptions,
  ): Promise<DeepLinkHandoff> {
    const h = codec.handoff(raw, this.now(), this.options.validatePrivateLink);
    if (h.link !== item.link || h.expiresAt > item.claim.expiresAt)
      return codec.fail();
    const actual = await this.bounded(
      () => this.options.digestPrivateLink(h.link),
      options.signal,
    );
    if (codec.digest(actual) !== h.digest) return codec.fail("untrusted-link");
    this.requireLive(item);
    if (h.expiresAt <= this.now()) return codec.fail("stale-context");
    return h;
  }
  async validateHandoff(
    a: DeepLinkAttempt,
    handoff: DeepLinkHandoff,
    options: DeepLinkCallOptions = {},
  ): Promise<DeepLinkHandoff> {
    const item = this.ownedAttempt(a);
    this.requireDispatch(item);
    return this.checkedHandoff(item, handoff, options);
  }
  async registerHandoff(
    a: DeepLinkAttempt,
    handoff: DeepLinkHandoff,
    options: DeepLinkCallOptions = {},
  ): Promise<DeepLinkRegisterHandoffReply> {
    const item = this.ownedAttempt(a);
    this.requireDispatch(item);
    if (item.executionRequested) return codec.fail("execution-boundary");
    return this.exclusive(item, async () => {
      const h = await this.checkedHandoff(item, handoff, options);
      item.handoffRequested = true;
      const reply = await this.call(
        (c) => ({ ...c, ...a, ...h }),
        (r) => this.binding.registerIdentityDeliveryHandoff(r),
        (raw, c) => codec.registerHandoffReply(raw, c, a, h),
        options,
      );
      item.handoffPersisted = true;
      return reply;
    });
  }
  async consumeHandoff(
    options: DeepLinkCallOptions = {},
  ): Promise<DeepLinkConsumeHandoffReply> {
    this.pruneExpired();
    if (this.owned.size >= MAX_OWNED) return codec.fail("queue-full");
    const reply = await this.call(
      (c) => c,
      (r) => this.binding.consumeIdentityDeliveryHandoff(r),
      (raw, c) =>
        codec.consumeHandoffReply(
          raw,
          c,
          this.now(),
          this.options.validatePrivateLink,
        ),
      options,
    );
    if (reply.status === "consumed") {
      const item = this.remember(reply.delivery, reply.handoff.link, true);
      await this.checkedHandoff(item, reply.handoff, options);
    }
    return reply;
  }
  async ack(
    a: DeepLinkAttempt,
    result: DeepLinkOutcome,
    options: DeepLinkCallOptions = {},
  ): Promise<DeepLinkAckReply> {
    const item = this.ownedAttempt(a),
      value = codec.outcome(result);
    if (item.outcome !== undefined && item.outcome !== value)
      return codec.fail("outcome-unknown");
    if (
      value === "module-ready" &&
      (!item.executionGrant || item.handoffRequested)
    )
      return codec.fail("execution-boundary");
    return this.exclusive(item, async () => {
      item.outcome = value;
      const reply = await this.call(
        (c) => ({ ...c, ...a, outcome: value }),
        (r) => this.binding.ack(r),
        (raw, c) => codec.ackReply(raw, c, a, value),
        options,
      );
      this.releaseTerminal(item);
      return reply;
    });
  }
  /** Explicit user cancellation only. dispose/abort never calls this method. */
  async clearHandoff(
    a: DeepLinkAttempt,
    rawDigest: string,
    options: DeepLinkCallOptions = {},
  ): Promise<DeepLinkClearHandoffReply> {
    const item = this.ownedAttempt(a),
      d = codec.digest(rawDigest);
    if (item.outcome !== undefined && item.outcome !== "cancelled")
      return codec.fail("outcome-unknown");
    return this.exclusive(item, async () => {
      item.outcome = "cancelled";
      const reply = await this.call(
        (c) => ({ ...c, ...a, digest: d }),
        (r) => this.binding.clearIdentityDeliveryHandoff(r),
        (raw, c) => codec.clearReply(raw, c, a, d),
        options,
      );
      this.releaseTerminal(item);
      return reply;
    });
  }
  async inspect(
    ref: DeepLinkReference,
    options: DeepLinkCallOptions = {},
  ): Promise<DeepLinkInspectReply> {
    codec.reference(ref);
    this.known(ref);
    return this.call(
      (c) => ({ ...c, ...ref }),
      (r) => this.binding.inspect(r),
      (raw, c) => codec.inspectReply(raw, c, ref),
      options,
    );
  }
  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.lifetime.abort();
    for (const item of this.owned.values()) item.link = "";
    this.owned.clear();
    this.terminalTokens.clear();
    // No native cancel/ack, no secure write, no deletion of durable handoff.
  }
}
export function createDeepLinkInboxClient(
  options: DeepLinkInboxClientOptions,
): Promise<DeepLinkInboxClient> {
  return DeepLinkInboxClient.create(options);
}
export { DeepLinkInboxError } from "./deep-link-inbox-codec.ts";
