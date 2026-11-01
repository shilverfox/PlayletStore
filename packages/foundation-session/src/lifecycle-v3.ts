import type {
  FencedCleanupContext,
  PublicSessionV2,
  SessionFence,
  SessionV2Code,
  LifecycleV3Options,
  LifecycleDomainV3,
  LifecycleIdentityV3,
  LifecycleEnvironmentV3,
  LifecycleCurrentV3,
  LifecycleCandidateV3,
  LifecycleCleanupV3,
  QuerySettlementV3,
  NativeSessionLifecycleV3,
} from "./fenced-v2.ts";
import type { SessionSecrets } from "./restoration.ts";

export const LIFECYCLE_DOMAINS_V3 = [
  "debug",
  "image",
  "storage",
  "network",
] as const;

type Fail = (code: SessionV2Code) => never;
type RecordValue = Record<string, unknown>;
function object(
  value: unknown,
  keys: readonly string[],
  fail: Fail,
  optionalKeys: readonly string[] = [],
): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail("invalid-protocol");
  const raw = value as RecordValue;
  if (
    keys.some((k) => !Object.hasOwn(raw, k)) ||
    Object.keys(raw).some((k) => !keys.includes(k) && !optionalKeys.includes(k))
  )
    return fail("invalid-protocol");
  return raw;
}
function integer(value: unknown, fail: Fail) {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    return fail("invalid-protocol");
  return value as number;
}
function identifier(value: unknown, fail: Fail) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(value)
  )
    return fail("invalid-protocol");
  return value;
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (k) => `${JSON.stringify(k)}:${canonical((value as RecordValue)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value);
}
function associated(raw: RecordValue, context: RecordValue, fail: Fail) {
  for (const key of Object.keys(context))
    if (canonical(raw[key]) !== canonical(context[key]))
      fail("invalid-protocol");
}
async function bounded<T>(
  work: Promise<T>,
  timeout: number,
  fail: Fail,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          try {
            fail("timeout");
          } catch (error) {
            reject(error);
          }
        }, timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Prevent retrying a failed post-attach initialization by attaching the same
// native bridge a second time in this JS realm. This is an SDK lifecycle guard;
// the native fence remains the authority even if a caller wraps the bridge.
const attached = new WeakSet<object>();
export function claimLifecycleAttachV3(native: object, fail: Fail): void {
  if (attached.has(native)) fail("restore-required");
  attached.add(native);
}

/** Internal driver used by the existing coordinator. It never opens a business
 * resource for a candidate and never substitutes JS receipts for native facts. */
export class SessionLifecycleDriverV3 {
  private readonly options: LifecycleV3Options;
  private readonly native: NativeSessionLifecycleV3;
  private readonly timeoutBudget: () => number;
  private readonly bootstrapTimeout: number;
  private readonly nextId: () => string;
  private readonly fail: Fail;
  private readonly publicState: (raw: unknown) => PublicSessionV2;
  constructor(
    native: NativeSessionLifecycleV3,
    options: LifecycleV3Options,
    timeout: number | (() => number),
    nextId: () => string,
    fail: Fail,
    publicState: (raw: unknown) => PublicSessionV2,
    bootstrapTimeout = 60000,
  ) {
    this.native = native;
    this.timeoutBudget = typeof timeout === "number" ? () => timeout : timeout;
    this.bootstrapTimeout = bootstrapTimeout;
    this.nextId = nextId;
    this.fail = fail;
    this.publicState = publicState;
    identifier(options.appId, fail);
    object(options.domains, LIFECYCLE_DOMAINS_V3, fail);
    if (typeof options.settleQuery !== "function") fail("unsupported");
    this.options = Object.freeze({
      ...options,
      domains: Object.freeze({ ...options.domains }),
    });
  }
  private timeoutMs() {
    return this.timeoutBudget();
  }
  private async call<T>(
    work: Promise<T>,
    timeout = this.timeoutMs(),
  ): Promise<T> {
    return bounded(work, timeout, this.fail);
  }
  private async settledCall<T>(invoke: () => Promise<T>): Promise<T> {
    let actual: Promise<T> | undefined;
    try {
      actual = invoke();
      return await this.call(actual);
    } catch (failure) {
      // A deadline rejects only the observer. The next domain must not be
      // dispatched until this actual native operation has really settled.
      await actual?.then(
        () => {},
        () => {},
      );
      throw failure;
    }
  }
  private guard(signal?: AbortSignal) {
    if (signal?.aborted) this.fail("cancelled");
  }
  async negotiate(): Promise<void> {
    for (const key of [
      "getLifecycleCapabilitiesV3",
      "ensureLifecycleV3",
      "prepareCandidateV3",
      "acknowledgeCleanupV3",
      "inspectLifecycleOperationV3",
      "inspectSessionOperationV3",
    ] as const)
      if (typeof this.native[key] !== "function") this.fail("unsupported");
    for (const domain of LIFECYCLE_DOMAINS_V3)
      for (const key of [
        "getLifecycleCapabilitiesV3",
        "admitIdentityV3",
        "beginIdentityCleanupV3",
        "completeIdentityCleanupV3",
        "inspectRetiredIdentityV3",
        "compactIdentityMetadataV3",
      ] as const)
        if (typeof this.options.domains[domain]?.[key] !== "function")
          this.fail("unsupported");
    const session = object(
      await this.call(
        this.native.getLifecycleCapabilitiesV3({ protocolVersion: 3 }),
        this.bootstrapTimeout,
      ),
      [
        "protocolVersion",
        "coverageRetirement",
        "recoverableCommit",
        "nativeProducerGate",
        "nativeCandidateBinding",
        "nativeCleanupConfirmation",
        "storageNativeLease",
        "publicSessionProtocol",
      ],
      this.fail,
    );
    if (
      session.protocolVersion !== 3 ||
      session.coverageRetirement !== 1 ||
      session.recoverableCommit !== 1 ||
      session.nativeProducerGate !== true ||
      session.nativeCandidateBinding !== true ||
      session.nativeCleanupConfirmation !== true ||
      session.storageNativeLease !== true ||
      session.publicSessionProtocol !== 2
    )
      this.fail("unsupported");
    await Promise.all(
      LIFECYCLE_DOMAINS_V3.map(async (domain) => {
        const caps = object(
          await this.call(
            this.options.domains[domain].getLifecycleCapabilitiesV3({
              protocolVersion: 3,
            }),
            this.bootstrapTimeout,
          ),
          [
            "protocolVersion",
            "domain",
            "coverageRetirement",
            "recoverableCommit",
            "nativeProducerGate",
          ],
          this.fail,
        );
        if (
          caps.protocolVersion !== 3 ||
          caps.domain !== domain ||
          caps.coverageRetirement !== 1 ||
          caps.recoverableCommit !== 1 ||
          caps.nativeProducerGate !== true
        )
          this.fail("unsupported");
      }),
    );
  }
  async inspectBusiness(
    bootId: string,
    environment: string,
    operationId: string,
  ): Promise<unknown> {
    const raw = object(
      await this.call(
        this.native.inspectSessionOperationV3({
          protocolVersion: 3,
          bootId,
          environment,
          operationId,
        }),
      ),
      ["protocolVersion", "operationId", "status", "result"],
      this.fail,
    );
    associated(raw, { protocolVersion: 3, operationId }, this.fail);
    if (raw.status !== "recorded" || raw.result === null)
      return this.fail("outcome-unknown");
    // Durable business receipts cannot recover a transient restore credential.
    // The coordinator validates the complete receipt and previous state below.
    object(raw.result, ["receipt"], this.fail, ["cleanupPrevious"]);
    return raw.result;
  }
  identity(
    state: PublicSessionV2,
    accountId = state.accountId,
  ): LifecycleIdentityV3 {
    if (
      !["development", "staging", "production"].includes(
        state.fence.environment,
      )
    )
      this.fail("invalid-protocol");
    return Object.freeze({
      installation: state.fence.installation,
      appId: this.options.appId,
      environment: state.fence.environment as LifecycleEnvironmentV3,
      accountId,
      generation: state.fence.generation,
    });
  }
  current(state: PublicSessionV2): LifecycleCurrentV3 {
    const identity = this.identity(state);
    return Object.freeze({
      protocolVersion: 3,
      identity,
      fence: Object.freeze({
        ...state.fence,
        environment: identity.environment,
      }),
    });
  }
  private async mutation(
    request: RecordValue & { operationId: string },
    invoke: () => Promise<unknown>,
    timeout = this.timeoutMs(),
  ): Promise<RecordValue> {
    try {
      const raw = await this.call(invoke(), timeout);
      if (!raw || typeof raw !== "object" || Array.isArray(raw))
        this.fail("invalid-protocol");
      return raw as RecordValue;
    } catch (failure) {
      // This exact native prepare error is specified before its business WAL
      // (both platforms check retained receipts first). Other errors can still
      // be post-commit; external provider effects are not retried here.
      if (
        Object.hasOwn(request, "credentials") &&
        failure &&
        typeof failure === "object" &&
        (failure as { code?: unknown }).code === "E_AUTHENTICATION_REJECTED"
      )
        return this.fail("authentication-failed");
      // Read the SAME operation only. Missing/pruned UUID is unknown, never
      // permission to resend this mutation or choose a replacement UUID.
      let raw: unknown;
      const fence = (request.fence ?? request.currentFence) as SessionFence;
      try {
        raw = await this.call(
          this.native.inspectLifecycleOperationV3({
            protocolVersion: 3,
            bootId: fence.bootId,
            environment: fence.environment,
            operationId: request.operationId,
          }),
          timeout,
        );
      } catch {
        return this.fail("outcome-unknown");
      }
      const query = object(
        raw,
        [
          "protocolVersion",
          "bootId",
          "environment",
          "operationId",
          "status",
          "result",
        ],
        this.fail,
      );
      associated(
        query,
        {
          protocolVersion: 3,
          bootId: fence.bootId,
          environment: fence.environment,
          operationId: request.operationId,
        },
        this.fail,
      );
      if (query.status !== "recorded" || query.result === null)
        return this.fail("outcome-unknown");
      if (
        !query.result ||
        typeof query.result !== "object" ||
        Array.isArray(query.result)
      )
        return this.fail("invalid-protocol");
      return query.result as RecordValue;
    }
  }
  async ensure(state: PublicSessionV2): Promise<void> {
    const request = {
      protocolVersion: 3 as const,
      operationId: this.nextId(),
      fence: state.fence,
    };
    const raw = await this.mutation(
      request,
      () => this.native.ensureLifecycleV3(request),
      this.bootstrapTimeout,
    );
    if (raw.status === "blocked") {
      object(
        raw,
        [
          "protocolVersion",
          "operationId",
          "fence",
          "state",
          "status",
          "reason",
          "domains",
        ],
        this.fail,
      );
      associated(raw, request, this.fail);
      if (canonical(this.publicState(raw.state)) !== canonical(state))
        this.fail("invalid-protocol");
      if (
        typeof raw.reason !== "string" ||
        !["migration-required", "recovery-required", "capacity"].includes(
          raw.reason,
        ) ||
        !Array.isArray(raw.domains) ||
        raw.domains.length < 1 ||
        raw.domains.length > 4 ||
        new Set(raw.domains).size !== raw.domains.length ||
        raw.domains.some(
          (d) => !LIFECYCLE_DOMAINS_V3.includes(d as LifecycleDomainV3),
        )
      )
        this.fail("invalid-protocol");
      this.fail("restore-required");
    }
    object(
      raw,
      [
        "protocolVersion",
        "operationId",
        "fence",
        "state",
        "status",
        "enrollment",
      ],
      this.fail,
    );
    associated(raw, request, this.fail);
    if (
      raw.status !== "ready" ||
      canonical(this.publicState(raw.state)) !== canonical(state)
    )
      this.fail("invalid-protocol");
    const enrollments = object(raw.enrollment, LIFECYCLE_DOMAINS_V3, this.fail);
    for (const domain of LIFECYCLE_DOMAINS_V3) {
      const slot = object(
        enrollments[domain],
        ["coverageId", "environment", "startGeneration"],
        this.fail,
      );
      identifier(slot.coverageId, this.fail);
      if (
        slot.environment !== state.fence.environment ||
        integer(slot.startGeneration, this.fail) > state.fence.generation
      )
        this.fail("invalid-protocol");
    }
  }
  private cleanupReply(
    raw: unknown,
    request: LifecycleCleanupV3 & { domain: LifecycleDomainV3 },
  ): boolean {
    const reply = object(
      raw,
      [
        "protocolVersion",
        "domain",
        "previousIdentity",
        "currentFence",
        "cleanupTicket",
        "coverageId",
        "headRevision",
        "status",
        "basis",
      ],
      this.fail,
    );
    associated(reply, request, this.fail);
    identifier(reply.coverageId, this.fail);
    integer(reply.headRevision, this.fail);
    if (reply.status === "completed") {
      if (
        typeof reply.basis !== "string" ||
        !["physical", "covered-empty", "retired-range"].includes(reply.basis)
      )
        this.fail("invalid-protocol");
      return true;
    }
    if (
      reply.basis !== null ||
      typeof reply.status !== "string" ||
      !["pending", "restart-required"].includes(reply.status)
    )
      this.fail("invalid-protocol");
    if (reply.status === "restart-required") this.fail("restart-required");
    return false;
  }
  async cleanup(context: FencedCleanupContext): Promise<PublicSessionV2> {
    const cleanup: LifecycleCleanupV3 = {
      protocolVersion: 3,
      previousIdentity: this.identity(context.previous),
      currentFence: this.current(context.next).fence,
      cleanupTicket: context.ticket,
    };
    this.guard(context.signal);
    // Every domain enters the same native Session authority. Dispatch only
    // after the previous attempt settles so its budget measures its own work,
    // rather than time queued behind another domain's durable transaction.
    const begun: PromiseSettledResult<boolean>[] = [];
    for (const domain of LIFECYCLE_DOMAINS_V3) {
      this.guard(context.signal);
      const request = { ...cleanup, domain };
      try {
        begun.push({
          status: "fulfilled",
          value: this.cleanupReply(
            await this.settledCall(() =>
              this.options.domains[domain].beginIdentityCleanupV3(request),
            ),
            request,
          ),
        });
      } catch (reason) {
        begun.push({ status: "rejected", reason });
      }
      this.guard(context.signal);
    }
    if (begun.some((r) => r.status === "rejected")) {
      const restart = begun.find(
        (r) =>
          r.status === "rejected" &&
          (r.reason as { code?: string })?.code === "restart-required",
      );
      return this.fail(restart ? "restart-required" : "cleanup-failed");
    }
    this.guard(context.signal);
    let query: QuerySettlementV3;
    try {
      query = await this.call(this.options.settleQuery(context));
    } catch {
      return this.fail("cleanup-failed");
    }
    object(
      query,
      ["realmId", "cleanupTicket", "previousIdentity", "status", "mode"],
      this.fail,
    );
    associated(
      query as unknown as RecordValue,
      {
        realmId: context.next.fence.realmId,
        cleanupTicket: context.ticket,
        previousIdentity: cleanup.previousIdentity,
      },
      this.fail,
    );
    if (
      query.status !== "settled" ||
      !["old-realm-settled", "cold-realm-absent"].includes(query.mode)
    )
      this.fail("invalid-protocol");
    const deadline =
      (globalThis.performance?.now() ?? Date.now()) + this.timeoutMs();
    const pending = new Set(LIFECYCLE_DOMAINS_V3);
    for (
      let attempt = 0;
      pending.size && attempt <= Math.ceil(this.timeoutMs() / 25);
      attempt++
    ) {
      this.guard(context.signal);
      const results: PromiseSettledResult<void>[] = [];
      for (const domain of [...pending]) {
        this.guard(context.signal);
        const request = { ...cleanup, domain };
        try {
          if (
            this.cleanupReply(
              await this.settledCall(() =>
                this.options.domains[domain].completeIdentityCleanupV3(request),
              ),
              request,
            )
          )
            pending.delete(domain);
          results.push({ status: "fulfilled", value: undefined });
        } catch (reason) {
          results.push({ status: "rejected", reason });
        }
        this.guard(context.signal);
      }
      const failure = results.find((r) => r.status === "rejected");
      if (failure?.status === "rejected") throw failure.reason;
      if (!pending.size) break;
      if ((globalThis.performance?.now() ?? Date.now()) >= deadline)
        this.fail("cleanup-failed");
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (pending.size) this.fail("cleanup-failed");
    this.guard(context.signal);
    const request = { ...cleanup, operationId: this.nextId(), query };
    const reply = await this.mutation(request, () =>
      this.native.acknowledgeCleanupV3(request),
    );
    object(
      reply,
      [
        "protocolVersion",
        "previousIdentity",
        "currentFence",
        "cleanupTicket",
        "operationId",
        "status",
        "state",
        "confirmations",
      ],
      this.fail,
    );
    associated(
      reply,
      { ...cleanup, operationId: request.operationId },
      this.fail,
    );
    if (reply.status !== "acknowledged") this.fail("invalid-protocol");
    const confirmations = object(
      reply.confirmations,
      LIFECYCLE_DOMAINS_V3,
      this.fail,
    );
    for (const domain of LIFECYCLE_DOMAINS_V3) {
      const proof = object(
        confirmations[domain],
        ["coverageId", "headRevision", "basis"],
        this.fail,
      );
      identifier(proof.coverageId, this.fail);
      integer(proof.headRevision, this.fail);
      if (
        typeof proof.basis !== "string" ||
        !["physical", "covered-empty", "retired-range"].includes(proof.basis)
      )
        this.fail("invalid-protocol");
    }
    const state = this.publicState(reply.state);
    if (
      state.phase !== "transitioning" ||
      state.cleanupPending ||
      state.fence.generation !== context.next.fence.generation ||
      state.fence.revision !== context.next.fence.revision + 1
    )
      this.fail("invalid-protocol");
    return state;
  }
  async prepare(
    state: PublicSessionV2,
    ticket: string,
    accountId: string | null,
    credentials: SessionSecrets | null,
    signal: AbortSignal,
  ): Promise<void> {
    this.guard(signal);
    const context: LifecycleCandidateV3 = {
      protocolVersion: 3,
      identity: this.identity(state, accountId),
      currentFence: this.current(state).fence,
      transitionTicket: ticket,
    };
    const operationId = this.nextId();
    const request = { ...context, operationId, credentials };
    const reply = await this.mutation(request, () =>
      this.native.prepareCandidateV3(request),
    );
    object(
      reply,
      [
        "protocolVersion",
        "identity",
        "currentFence",
        "transitionTicket",
        "operationId",
        "status",
      ],
      this.fail,
    );
    associated(reply, { ...context, operationId }, this.fail);
    if (reply.status !== "prepared") this.fail("invalid-protocol");
    this.guard(signal);
    const failures: unknown[] = [];
    for (const domain of LIFECYCLE_DOMAINS_V3) {
      this.guard(signal);
      try {
        const request = {
          protocolVersion: 3 as const,
          domain,
          target: "candidate" as const,
          candidate: context,
        };
        const admitted = object(
          await this.settledCall(() =>
            this.options.domains[domain].admitIdentityV3(request),
          ),
          [
            "protocolVersion",
            "domain",
            "target",
            "candidate",
            "status",
            "coverageId",
            "headRevision",
          ],
          this.fail,
        );
        associated(admitted, request, this.fail);
        identifier(admitted.coverageId, this.fail);
        integer(admitted.headRevision, this.fail);
        if (admitted.status !== "admitted") this.fail("invalid-protocol");
      } catch (failure) {
        failures.push(failure);
      }
      this.guard(signal);
    }
    if (failures.length) throw failures[0];
    this.guard(signal);
  }
}
