import type {
  DeepLinkCurrent,
  DeepLinkIdentity,
  DeepLinkFence,
  DeepLinkOwner,
  DeepLinkReference,
  DeepLinkAttempt,
  DeepLinkScope,
  DeepLinkHandoff,
  DeepLinkClaimReply,
  DeepLinkConsumeReply,
  DeepLinkRegisterReply,
  DeepLinkExecutingReply,
  DeepLinkRegisterHandoffReply,
  DeepLinkConsumeHandoffReply,
  DeepLinkAckReply,
  DeepLinkClearHandoffReply,
  DeepLinkInspectReply,
  DeepLinkExecutionBoundary,
  DeepLinkOutcome,
} from "./deep-link-inbox-types.ts";

export type DeepLinkInboxCode =
  | "unsupported"
  | "invalid-options"
  | "invalid-protocol"
  | "stale-context"
  | "cancelled"
  | "timeout"
  | "outcome-unknown"
  | "restart-required"
  | "identity-retired"
  | "execution-boundary"
  | "queue-full"
  | "untrusted-link"
  | "disposed";
/** Stable public code only: never wrap native errors, private links or payloads. */
export class DeepLinkInboxError extends Error {
  readonly code: DeepLinkInboxCode;
  constructor(code: DeepLinkInboxCode) {
    super(`deep-link-inbox:${code}`);
    this.name = "DeepLinkInboxError";
    this.code = code;
  }
}
export const CURRENT_KEYS = [
  "protocolVersion",
  "identity",
  "fence",
  "owner",
] as const;
export const REF_KEYS = ["deliveryToken", "claimId"] as const;
export const ATTEMPT_KEYS = [...REF_KEYS, "logicalAttemptId"] as const;
export const SCOPE_KEYS = ["debugSessionId", "moduleId", "namespace"] as const;
export const MAX_DELIVERY_TTL = 15 * 60 * 1000;
export function fail(code: DeepLinkInboxCode = "invalid-protocol"): never {
  throw new DeepLinkInboxError(code);
}
export function isObject(value: unknown): value is object {
  return value !== null && typeof value === "object";
}
export function record(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail();
  const prototype: unknown = Object.getPrototypeOf(raw);
  if (prototype !== Object.prototype && prototype !== null) return fail();
  const entries = Object.getOwnPropertyDescriptors(raw);
  if (
    Object.keys(entries).length > 32 ||
    Reflect.ownKeys(raw).length !== Object.keys(entries).length
  )
    return fail();
  for (const value of Object.values(entries))
    if (!Object.hasOwn(value, "value") || !value.enumerable) return fail();
  return raw as Record<string, unknown>;
}
export function exact(
  raw: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  const value = record(raw),
    actual = Object.keys(value);
  if (
    actual.length !== keys.length ||
    actual.some((key) => !keys.includes(key))
  )
    return fail();
  return value;
}
export function id(raw: unknown): string {
  if (
    typeof raw !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(raw)
  )
    return fail();
  return raw;
}
export function integer(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0)
    return fail();
  return raw;
}
export function digest(raw: unknown): string {
  if (typeof raw !== "string" || !/^[a-f0-9]{64}$/.test(raw)) return fail();
  return raw;
}
export function identity(raw: unknown): DeepLinkIdentity {
  const r = exact(raw, [
    "installation",
    "appId",
    "environment",
    "accountId",
    "generation",
  ]);
  if (
    r.environment !== "development" &&
    r.environment !== "staging" &&
    r.environment !== "production"
  )
    return fail();
  return Object.freeze({
    installation: id(r.installation),
    appId: id(r.appId),
    environment: r.environment,
    accountId: r.accountId === null ? null : id(r.accountId),
    generation: integer(r.generation),
  });
}
export function fence(raw: unknown): DeepLinkFence {
  const r = exact(raw, [
    "installation",
    "bootId",
    "realmId",
    "environment",
    "generation",
    "revision",
  ]);
  if (
    r.environment !== "development" &&
    r.environment !== "staging" &&
    r.environment !== "production"
  )
    return fail();
  return Object.freeze({
    installation: id(r.installation),
    bootId: id(r.bootId),
    realmId: id(r.realmId),
    environment: r.environment,
    generation: integer(r.generation),
    revision: integer(r.revision),
  });
}
export function owner(raw: unknown): DeepLinkOwner {
  const r = exact(raw, ["moduleId", "sessionId"]);
  return Object.freeze({
    moduleId: id(r.moduleId),
    sessionId: id(r.sessionId),
  });
}
export function currentFields(r: Record<string, unknown>): DeepLinkCurrent {
  if (r.protocolVersion !== 1) return fail();
  const i = identity(r.identity),
    f = fence(r.fence),
    o = owner(r.owner);
  if (
    i.installation !== f.installation ||
    i.environment !== f.environment ||
    i.generation !== f.generation
  )
    return fail();
  return Object.freeze({ protocolVersion: 1, identity: i, fence: f, owner: o });
}
export function current(raw: unknown): DeepLinkCurrent {
  return currentFields(exact(raw, CURRENT_KEYS));
}
export function sameIdentity(
  a: DeepLinkIdentity,
  b: DeepLinkIdentity,
): boolean {
  return (
    a.installation === b.installation &&
    a.appId === b.appId &&
    a.environment === b.environment &&
    a.accountId === b.accountId &&
    a.generation === b.generation
  );
}
export function sameOwner(a: DeepLinkOwner, b: DeepLinkOwner): boolean {
  return a.moduleId === b.moduleId && a.sessionId === b.sessionId;
}
export function sameStable(a: DeepLinkCurrent, b: DeepLinkCurrent): boolean {
  return (
    sameIdentity(a.identity, b.identity) &&
    sameOwner(a.owner, b.owner) &&
    a.fence.bootId === b.fence.bootId &&
    a.fence.realmId === b.fence.realmId
  );
}
export function echo(
  r: Record<string, unknown>,
  expected: DeepLinkCurrent,
): DeepLinkCurrent {
  const c = currentFields(r);
  if (!sameStable(c, expected) || c.fence.revision !== expected.fence.revision)
    return fail();
  return c;
}
export function reference(raw: unknown): DeepLinkReference {
  const r = exact(raw, REF_KEYS);
  return Object.freeze({
    deliveryToken: id(r.deliveryToken),
    claimId: id(r.claimId),
  });
}
export function attempt(raw: unknown): DeepLinkAttempt {
  const r = exact(raw, ATTEMPT_KEYS),
    ref = reference({ deliveryToken: r.deliveryToken, claimId: r.claimId });
  if (id(r.logicalAttemptId) !== ref.deliveryToken) return fail();
  return Object.freeze({ ...ref, logicalAttemptId: ref.deliveryToken });
}
function refFields(
  r: Record<string, unknown>,
  expected: DeepLinkReference,
): DeepLinkReference {
  const ref = reference({ deliveryToken: r.deliveryToken, claimId: r.claimId });
  if (
    ref.deliveryToken !== expected.deliveryToken ||
    ref.claimId !== expected.claimId
  )
    return fail();
  return ref;
}
function attemptFields(
  r: Record<string, unknown>,
  expected: DeepLinkAttempt,
): DeepLinkAttempt {
  const a = attempt({
    deliveryToken: r.deliveryToken,
    claimId: r.claimId,
    logicalAttemptId: r.logicalAttemptId,
  });
  refFields(r, expected);
  if (a.logicalAttemptId !== expected.logicalAttemptId) return fail();
  return a;
}
export function scope(raw: unknown): DeepLinkScope {
  const r = exact(raw, SCOPE_KEYS),
    s = {
      debugSessionId: id(r.debugSessionId),
      moduleId: id(r.moduleId),
      namespace: r.namespace,
    };
  if (s.namespace !== `debug/${s.debugSessionId}/${s.moduleId}`) return fail();
  return Object.freeze({ ...s, namespace: s.namespace });
}
function scopeFields(
  r: Record<string, unknown>,
  expected: DeepLinkScope,
): DeepLinkScope {
  const s = scope({
    debugSessionId: r.debugSessionId,
    moduleId: r.moduleId,
    namespace: r.namespace,
  });
  if (
    s.debugSessionId !== expected.debugSessionId ||
    s.moduleId !== expected.moduleId ||
    s.namespace !== expected.namespace
  )
    return fail();
  return s;
}
export function privateLink(
  raw: unknown,
  validate: (link: string) => unknown,
): string {
  if (
    typeof raw !== "string" ||
    raw.length > 16384 ||
    !raw.startsWith("foundation-debug://session?url=") ||
    /[^\x21-\x7e]/.test(raw)
  )
    return fail("untrusted-link");
  try {
    const url = new URL(raw);
    let parameterCount = 0;
    url.searchParams.forEach(() => ++parameterCount);
    if (
      url.protocol !== "foundation-debug:" ||
      url.hostname !== "session" ||
      url.port ||
      url.username ||
      url.password ||
      url.hash ||
      url.pathname ||
      parameterCount !== 1 ||
      !url.searchParams.get("url")
    )
      return fail("untrusted-link");
    if (validate(raw) !== undefined) return fail("untrusted-link");
  } catch {
    return fail("untrusted-link");
  }
  return raw;
}
export function times(
  r: Record<string, unknown>,
  now: number,
): { receivedAt: number; expiresAt: number } {
  const receivedAt = integer(r.receivedAt),
    expiresAt = integer(r.expiresAt);
  if (
    receivedAt > now ||
    expiresAt <= now ||
    expiresAt <= receivedAt ||
    expiresAt - receivedAt > MAX_DELIVERY_TTL
  )
    return fail();
  return { receivedAt, expiresAt };
}
export function handoff(
  raw: unknown,
  now: number,
  validate: (link: string) => unknown,
): DeepLinkHandoff {
  const r = exact(raw, [...SCOPE_KEYS, "link", "digest", "expiresAt"]),
    s = scope({
      debugSessionId: r.debugSessionId,
      moduleId: r.moduleId,
      namespace: r.namespace,
    });
  const expiresAt = integer(r.expiresAt);
  if (expiresAt <= now || expiresAt - now > MAX_DELIVERY_TTL) return fail();
  return Object.freeze({
    ...s,
    link: privateLink(r.link, validate),
    digest: digest(r.digest),
    expiresAt,
  });
}
export function claimReply(
  raw: unknown,
  c: DeepLinkCurrent,
  now: number,
  validate: (link: string) => unknown,
): DeepLinkClaimReply {
  const status = record(raw).status;
  const r = exact(
      raw,
      status === "empty"
        ? [...CURRENT_KEYS, "status"]
        : [
            ...CURRENT_KEYS,
            ...REF_KEYS,
            "status",
            "receivedAt",
            "expiresAt",
            "link",
          ],
    ),
    e = echo(r, c);
  if (status === "empty") return Object.freeze({ ...e, status });
  if (status !== "claimed") return fail();
  return Object.freeze({
    ...e,
    status,
    deliveryToken: id(r.deliveryToken),
    claimId: id(r.claimId),
    ...times(r, now),
    link: privateLink(r.link, validate),
  });
}
export function consumeReply(
  raw: unknown,
  c: DeepLinkCurrent,
  ref: DeepLinkAttempt,
): DeepLinkConsumeReply {
  const r = exact(raw, [
      ...CURRENT_KEYS,
      ...ATTEMPT_KEYS,
      "status",
      "firstDispatch",
    ]),
    e = echo(r, c),
    a = attemptFields(r, ref);
  if (r.status === "dispatch-granted" && r.firstDispatch === true)
    return Object.freeze({ ...e, ...a, status: r.status, firstDispatch: true });
  if (r.status === "already-dispatched" && r.firstDispatch === false)
    return Object.freeze({
      ...e,
      ...a,
      status: r.status,
      firstDispatch: false,
    });
  return fail();
}
export function registerReply(
  raw: unknown,
  c: DeepLinkCurrent,
  a: DeepLinkAttempt,
  s: DeepLinkScope,
): DeepLinkRegisterReply {
  const r = exact(raw, [
    ...CURRENT_KEYS,
    ...ATTEMPT_KEYS,
    ...SCOPE_KEYS,
    "status",
  ]);
  if (r.status !== "registered") return fail();
  return Object.freeze({
    ...echo(r, c),
    ...attemptFields(r, a),
    ...scopeFields(r, s),
    status: "registered",
  });
}
export function executingReply(
  raw: unknown,
  c: DeepLinkCurrent,
  a: DeepLinkAttempt,
  s: DeepLinkScope,
): DeepLinkExecutingReply {
  const r = exact(raw, [
      ...CURRENT_KEYS,
      ...ATTEMPT_KEYS,
      ...SCOPE_KEYS,
      "status",
      "boundaryId",
      "firstExecution",
    ]),
    base = {
      ...echo(r, c),
      ...attemptFields(r, a),
      ...scopeFields(r, s),
      boundaryId: id(r.boundaryId),
    };
  if (r.status === "execution-granted" && r.firstExecution === true)
    return Object.freeze({ ...base, status: r.status, firstExecution: true });
  if (r.status === "already-execution-boundary" && r.firstExecution === false)
    return Object.freeze({ ...base, status: r.status, firstExecution: false });
  return fail();
}
export function registerHandoffReply(
  raw: unknown,
  c: DeepLinkCurrent,
  a: DeepLinkAttempt,
  h: DeepLinkHandoff,
): DeepLinkRegisterHandoffReply {
  const r = exact(raw, [
    ...CURRENT_KEYS,
    ...ATTEMPT_KEYS,
    ...SCOPE_KEYS,
    "status",
    "digest",
    "expiresAt",
  ]);
  if (
    r.status !== "handoff-persisted" ||
    digest(r.digest) !== h.digest ||
    integer(r.expiresAt) !== h.expiresAt
  )
    return fail();
  return Object.freeze({
    ...echo(r, c),
    ...attemptFields(r, a),
    ...scopeFields(r, h),
    status: "handoff-persisted",
    digest: h.digest,
    expiresAt: h.expiresAt,
  });
}
export function consumeHandoffReply(
  raw: unknown,
  c: DeepLinkCurrent,
  now: number,
  validate: (link: string) => unknown,
): DeepLinkConsumeHandoffReply {
  const status = record(raw).status,
    r = exact(
      raw,
      status === "empty"
        ? [...CURRENT_KEYS, "status"]
        : status === "already-consumed"
          ? [...CURRENT_KEYS, "status", "deliveryToken", "logicalAttemptId"]
          : [...CURRENT_KEYS, "status", "delivery", "handoff"],
    ),
    e = echo(r, c);
  if (status === "empty") return Object.freeze({ ...e, status });
  if (status === "already-consumed") {
    const token = id(r.deliveryToken);
    if (id(r.logicalAttemptId) !== token) return fail();
    return Object.freeze({
      ...e,
      status,
      deliveryToken: token,
      logicalAttemptId: token,
    });
  }
  if (status !== "consumed") return fail();
  const d = exact(r.delivery, [
      ...CURRENT_KEYS,
      ...ATTEMPT_KEYS,
      "receivedAt",
      "expiresAt",
    ]),
    dc = echo(d, c),
    a = attempt({
      deliveryToken: d.deliveryToken,
      claimId: d.claimId,
      logicalAttemptId: d.logicalAttemptId,
    }),
    t = times(d, now),
    h = handoff(r.handoff, now, validate);
  if (h.expiresAt > t.expiresAt) return fail();
  return Object.freeze({
    ...e,
    status,
    delivery: Object.freeze({ ...dc, ...a, ...t }),
    handoff: h,
  });
}
export function outcome(raw: unknown): DeepLinkOutcome {
  if (
    raw !== "module-ready" &&
    raw !== "rejected" &&
    raw !== "cancelled" &&
    raw !== "outcome-unknown"
  )
    return fail();
  return raw;
}
export function ackReply(
  raw: unknown,
  c: DeepLinkCurrent,
  a: DeepLinkAttempt,
  expected: DeepLinkOutcome,
): DeepLinkAckReply {
  const r = exact(raw, [...CURRENT_KEYS, ...ATTEMPT_KEYS, "status", "outcome"]);
  if (r.status !== "acknowledged" || outcome(r.outcome) !== expected)
    return fail();
  return Object.freeze({
    ...echo(r, c),
    ...attemptFields(r, a),
    status: "acknowledged",
    outcome: expected,
  });
}
export function clearReply(
  raw: unknown,
  c: DeepLinkCurrent,
  a: DeepLinkAttempt,
  expectedDigest: string,
): DeepLinkClearHandoffReply {
  const r = exact(raw, [
    ...CURRENT_KEYS,
    ...ATTEMPT_KEYS,
    "status",
    "digest",
    "outcome",
  ]);
  if (
    r.status !== "cleared" ||
    r.outcome !== "cancelled" ||
    digest(r.digest) !== expectedDigest
  )
    return fail();
  return Object.freeze({
    ...echo(r, c),
    ...attemptFields(r, a),
    status: "cleared",
    digest: expectedDigest,
    outcome: "cancelled",
  });
}
export function inspectReply(
  raw: unknown,
  c: DeepLinkCurrent,
  ref: DeepLinkReference,
): DeepLinkInspectReply {
  const r = exact(raw, [
      ...CURRENT_KEYS,
      ...REF_KEYS,
      "status",
      "logicalAttemptId",
      "state",
      "outcome",
      "executionBoundary",
    ]),
    e = echo(r, c),
    a = refFields(r, ref);
  if (
    r.status !== "inspected" ||
    ![
      "claimed",
      "dispatched",
      "handoff-persisted",
      "handoff-consumed",
      "execution-boundary",
      "acknowledged",
    ].includes(String(r.state))
  )
    return fail();
  const logicalAttemptId =
      r.logicalAttemptId === null ? null : id(r.logicalAttemptId),
    result = r.outcome === null ? null : outcome(r.outcome);
  if (
    (r.state === "claimed") !== (logicalAttemptId === null) ||
    (logicalAttemptId !== null && logicalAttemptId !== a.deliveryToken) ||
    (r.state === "acknowledged") !== (result !== null)
  )
    return fail();
  let boundary: DeepLinkExecutionBoundary | null = null;
  if (r.executionBoundary !== null) {
    const b = exact(r.executionBoundary, [
        ...CURRENT_KEYS,
        ...ATTEMPT_KEYS,
        ...SCOPE_KEYS,
        "boundaryId",
      ]),
      bc = currentFields(b);
    if (
      !sameStable(bc, c) ||
      bc.fence.revision > c.fence.revision ||
      (r.state !== "execution-boundary" && r.state !== "acknowledged")
    )
      return fail();
    boundary = Object.freeze({
      ...bc,
      ...attemptFields(b, { ...a, logicalAttemptId: a.deliveryToken }),
      ...scope({
        debugSessionId: b.debugSessionId,
        moduleId: b.moduleId,
        namespace: b.namespace,
      }),
      boundaryId: id(b.boundaryId),
    });
  }
  if (
    (r.state === "execution-boundary" || result === "module-ready") &&
    boundary === null
  )
    return fail();
  return Object.freeze({
    ...e,
    ...a,
    status: "inspected",
    logicalAttemptId,
    state: r.state as DeepLinkInspectReply["state"],
    outcome: result,
    executionBoundary: boundary,
  });
}
