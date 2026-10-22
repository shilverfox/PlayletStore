import {
  canonical,
  declaration,
  identifier,
  integer,
  scope,
} from "../../foundation-config/src/schema.ts";
import type { Declaration, Scope } from "../../foundation-config/src/schema.ts";
import type { Snapshot as ConfigSnapshot } from "../../foundation-config/src/index.ts";

/** A trusted ConfigClient, never an unsigned remote policy adapter. */
export type PolicySource = Readonly<{
  scopeKey: string;
  snapshot(): ConfigSnapshot;
  subscribe(listener: (snapshot: ConfigSnapshot) => void): () => void;
}>;
declare const permitBrand: unique symbol;
declare const leaseBrand: unique symbol;
export type EntryPermit = Readonly<{ [permitBrand]: true }>;
export type MountLease = Readonly<{ [leaseBrand]: true }>;
export type EntryKind = "route" | "release" | "debug" | "static";
export type Reason =
  | "enabled"
  | "policy-disabled"
  | "policy-unavailable"
  | "scope-mismatch"
  | "policy-regression"
  | "cancelled"
  | "timeout"
  | "disposed"
  | "released";
export type LeaseSnapshot = Readonly<{
  phase: "reserved" | "running" | "restart-required" | "revoked" | "released";
  reason: Reason;
  moduleIds: readonly string[];
  kind: EntryKind;
  generation: number;
  admittedRevision: number;
  currentRevision: number;
}>;
export type GateSnapshot = Readonly<{
  scopeKey: string;
  generation: number;
  epoch: number;
  closed: boolean;
  reason: Reason;
  revision: number;
  disabledModules: readonly string[];
  protectedModules: readonly string[];
  restartRequiredModules: readonly string[];
  pending: number;
  leased: number;
  inFlightWork: number;
}>;
export type Options = Readonly<{
  scope: Scope;
  declaration: Declaration;
  source: PolicySource;
  /** Host session/account/environment generation; immutable for this gate. */
  generation: number;
  signal: AbortSignal;
  digest: (text: string) => Promise<string>;
  now?: () => number;
  initTimeoutMs?: number;
  entryTimeoutMs?: number;
  maxPending?: number;
  maxLeases?: number;
  maxWork?: number;
}>;
export class ModulePolicyError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "ModulePolicyError";
    this.code = code;
  }
}
function fail(code: string): never {
  throw new ModulePolicyError(code);
}
type Admission = {
  modules: readonly string[];
  kind: EntryKind;
  revision: number;
  controller: AbortController;
  reason: Reason;
  deadline: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  detach: () => void;
  runningWork: boolean;
};
type Lease = { admission: Admission; phase: LeaseSnapshot["phase"] };
type Policy = { reason: Reason; revision: number; disabled: readonly string[] };

/**
 * Policy admission only. The host must guard its actual render/health boundary,
 * release resources and reload a realm whose remote JavaScript already ran.
 */
export async function createModulePolicyGate(input: Options) {
  const fixedScope = scope(input.scope),
    decl = declaration(input.declaration),
    generation = integer(input.generation),
    initMs = integer(input.initTimeoutMs ?? 10_000, 1, 60_000),
    entryMs = integer(input.entryTimeoutMs ?? 15_000, 1, 60_000),
    maxPending = integer(input.maxPending ?? 32, 1, 128),
    maxLeases = integer(input.maxLeases ?? 32, 1, 128),
    maxWork = integer(input.maxWork ?? 32, 1, 128),
    now = input.now ?? Date.now;
  const modules = new Set(decl.modules),
    protectedIds = new Set(decl.protectedModules),
    managed = Object.freeze(decl.modules.filter((id) => !protectedIds.has(id)));
  if (new TextEncoder().encode(canonical(decl)).length > 65_536)
    fail("declaration-too-large");
  let rejectInit: (error: Error) => void = () => {};
  const initStop = new Promise<never>((_, reject) => {
    rejectInit = reject;
  });
  void initStop.catch(() => {});
  const initAbort = () => rejectInit(new ModulePolicyError("cancelled"));
  input.signal.addEventListener("abort", initAbort, { once: true });
  const initTimer = setTimeout(
    () => rejectInit(new ModulePolicyError("timeout")),
    initMs,
  );
  let scopeKey: string;
  try {
    if (input.signal.aborted) fail("cancelled");
    const declHash = await Promise.race([
      input.digest(canonical(decl)),
      initStop,
    ]);
    if (!/^[a-f0-9]{64}$/.test(declHash)) fail("invalid-digest");
    if (input.signal.aborted) fail("cancelled");
    scopeKey = await Promise.race([
      input.digest(
        canonical({
          domain: "foundation-config-v1",
          scope: fixedScope,
          declarationSha256: declHash,
        }),
      ),
      initStop,
    ]);
    if (!/^[a-f0-9]{64}$/.test(scopeKey)) fail("invalid-digest");
    if (input.signal.aborted) fail("cancelled");
    if (scopeKey !== input.source.scopeKey) fail("scope-binding-mismatch");
  } catch (error) {
    throw error instanceof ModulePolicyError
      ? error
      : new ModulePolicyError("initialization-failed");
  } finally {
    clearTimeout(initTimer);
    input.signal.removeEventListener("abort", initAbort);
  }
  const pending = new Map<EntryPermit, Admission>(),
    leases = new Map<MountLease, Lease>(),
    observers = new Set<(state: GateSnapshot) => void>();
  let disposed = false,
    reconciling = false,
    expiryTimer: ReturnType<typeof setTimeout> | undefined,
    unsubscribe: () => void = () => {},
    highRevision = 0,
    inFlightWork = 0,
    policy: Policy = {
      reason: "policy-unavailable",
      revision: 0,
      disabled: managed,
    },
    state: GateSnapshot | undefined;
  function clock(): number {
    const t = now();
    if (!Number.isSafeInteger(t) || t < 0) fail("invalid-clock");
    return t;
  }
  function publish() {
    const restarts = Object.freeze(
      [
        ...new Set(
          [...leases.values()]
            .filter((l) => l.phase === "restart-required")
            .flatMap((l) => l.admission.modules),
        ),
      ].sort(),
    );
    const next = {
      scopeKey,
      generation,
      closed: disposed,
      reason: disposed ? ("disposed" as const) : policy.reason,
      revision: policy.revision,
      disabledModules: policy.disabled,
      protectedModules: decl.protectedModules,
      restartRequiredModules: restarts,
      pending: pending.size,
      leased: leases.size,
      inFlightWork,
    };
    if (
      state &&
      canonical({ ...state, epoch: 0 }) === canonical({ ...next, epoch: 0 })
    )
      return;
    state = Object.freeze({ ...next, epoch: (state?.epoch ?? 0) + 1 });
    for (const listener of [...observers]) {
      try {
        listener(state);
      } catch {
        /* Observers do not change admission. */
      }
    }
  }
  function stop(admission: Admission, reason: Reason) {
    if (admission.controller.signal.aborted) return;
    admission.reason = reason;
    if (admission.timer !== undefined) clearTimeout(admission.timer);
    admission.timer = undefined;
    admission.detach();
    admission.controller.abort();
  }
  function denied(ids: readonly string[]): Reason | null {
    if (disposed) return "disposed";
    if (
      policy.reason === "scope-mismatch" ||
      policy.reason === "policy-regression"
    )
      return policy.reason;
    if (!ids.some((id) => policy.disabled.includes(id))) return null;
    return policy.reason === "enabled" ? "policy-disabled" : policy.reason;
  }
  function invalidate(admission: Admission, reason: Reason) {
    for (const [permit, a] of pending)
      if (a === admission) pending.delete(permit);
    for (const l of leases.values())
      if (l.admission === admission) l.phase = "revoked";
    stop(admission, reason);
  }
  function reconcile() {
    if (disposed || reconciling) return;
    reconciling = true;
    if (expiryTimer !== undefined) clearTimeout(expiryTimer);
    expiryTimer = undefined;
    try {
      let next: Policy = {
        reason: "policy-unavailable",
        revision: highRevision,
        disabled: managed,
      };
      try {
        const raw = input.source.snapshot();
        if (
          input.source.scopeKey !== scopeKey ||
          canonical(scope(raw.scope)) !== canonical(fixedScope)
        ) {
          next.reason = "scope-mismatch";
        } else {
          const revision = integer(raw.revision);
          if (revision < highRevision) next.reason = "policy-regression";
          else {
            highRevision = revision;
            next.revision = revision;
            const usable =
              ["fresh", "cached", "rejected"].includes(raw.status) &&
              revision > 0 &&
              raw.expiresAt !== null &&
              integer(raw.expiresAt) > clock();
            if (usable) {
              if (
                !Array.isArray(raw.disabledModules) ||
                raw.disabledModules.length > decl.modules.length ||
                new Set(raw.disabledModules).size !==
                  raw.disabledModules.length ||
                raw.disabledModules.some(
                  (id) => !modules.has(identifier(id)) || protectedIds.has(id),
                )
              )
                fail("invalid-policy");
              next = {
                reason: "enabled",
                revision,
                disabled: Object.freeze([...raw.disabledModules].sort()),
              };
              expiryTimer = setTimeout(
                () => {
                  reconcile();
                },
                Math.min(2_147_483_647, Math.max(1, raw.expiresAt! - clock())),
              );
            }
          }
        }
      } catch {
        /* Invalid/unavailable snapshots fail closed; no provider errors escape. */
      }
      policy = next;
      for (const a of [...pending.values()]) {
        const reason = denied(a.modules);
        if (reason) invalidate(a, reason);
      }
      for (const l of leases.values()) {
        const reason = denied(l.admission.modules);
        if (!reason || l.phase === "revoked" || l.phase === "released")
          continue;
        if (
          l.phase === "reserved" ||
          reason === "scope-mismatch" ||
          reason === "policy-regression"
        )
          invalidate(l.admission, reason);
        else {
          l.phase = "restart-required";
          l.admission.reason = reason;
        }
      }
      publish();
    } finally {
      reconciling = false;
    }
  }
  function requirePermit(permit: EntryPermit): Admission {
    reconcile();
    const a = pending.get(permit);
    if (!a) fail("invalid-permit");
    if (clock() >= a.deadline) {
      invalidate(a, "timeout");
      publish();
      fail("timeout");
    }
    const reason = denied(a.modules);
    if (reason) {
      invalidate(a, reason);
      publish();
      fail(reason);
    }
    if (a.controller.signal.aborted) fail(a.reason);
    return a;
  }
  function requireLease(lease: MountLease): Lease {
    reconcile();
    return leases.get(lease) ?? fail("invalid-lease");
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (expiryTimer !== undefined) clearTimeout(expiryTimer);
    expiryTimer = undefined;
    input.signal.removeEventListener("abort", dispose);
    try {
      unsubscribe();
    } catch {
      /* Trusted source cleanup cannot revive permits. */
    }
    for (const a of [...pending.values()]) invalidate(a, "disposed");
    for (const l of leases.values()) {
      if (l.phase !== "released") {
        l.phase = "revoked";
        stop(l.admission, "disposed");
      }
    }
    publish();
    observers.clear();
  }
  input.signal.addEventListener("abort", dispose, { once: true });
  if (input.signal.aborted) dispose();
  else {
    reconcile();
    try {
      unsubscribe = input.source.subscribe(() => reconcile());
    } catch {
      dispose();
      fail("subscription-failed");
    }
    // A subscribe implementation may synchronously abort the owner.
    if (disposed) {
      try {
        unsubscribe();
      } catch {
        /* Already closed. */
      }
    }
  }
  return Object.freeze({
    scopeKey,
    generation,
    begin(
      ids: readonly string[],
      options: Readonly<{
        kind: EntryKind;
        generation: number;
        signal?: AbortSignal;
      }>,
    ): EntryPermit {
      reconcile();
      if (disposed) fail("disposed");
      if (options.generation !== generation) fail("generation-mismatch");
      if (!["route", "release", "debug", "static"].includes(options.kind))
        fail("invalid-entry-kind");
      if (
        !Array.isArray(ids) ||
        !ids.length ||
        ids.length > 128 ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !modules.has(identifier(id)))
      )
        fail("unknown-module");
      const selected = Object.freeze([...ids].sort()),
        reason = denied(selected);
      if (reason) fail(reason);
      if (options.signal?.aborted) fail("cancelled");
      if (pending.size >= maxPending) fail("pending-limit");
      const a: Admission = {
        modules: selected,
        kind: options.kind,
        revision: policy.revision,
        controller: new AbortController(),
        reason: "enabled",
        deadline: clock() + entryMs,
        timer: undefined,
        detach: () => {},
        runningWork: false,
      };
      const permit = Object.freeze({}) as EntryPermit;
      const abort = () => {
        invalidate(a, "cancelled");
        publish();
      };
      a.detach = () => options.signal?.removeEventListener("abort", abort);
      options.signal?.addEventListener("abort", abort, { once: true });
      a.timer = setTimeout(() => {
        invalidate(a, "timeout");
        publish();
      }, entryMs);
      pending.set(permit, a);
      publish();
      return permit;
    },
    checkpoint(permit: EntryPermit): void {
      requirePermit(permit);
    },
    async run<T>(
      permit: EntryPermit,
      work: (signal: AbortSignal) => Promise<T>,
    ): Promise<T> {
      const a = requirePermit(permit);
      if (a.runningWork) fail("entry-work-in-progress");
      if (inFlightWork >= maxWork) fail("work-limit");
      a.runningWork = true;
      inFlightWork++;
      let rejectStop: (error: Error) => void = () => {};
      const stopped = new Promise<never>((_, reject) => {
        rejectStop = reject;
      });
      const abort = () => rejectStop(new ModulePolicyError(a.reason));
      a.controller.signal.addEventListener("abort", abort, { once: true });
      try {
        if (a.controller.signal.aborted) fail(a.reason);
        const physical = Promise.resolve().then(() => {
          requirePermit(permit);
          return work(a.controller.signal);
        });
        // Keep the physical concurrency slot until work actually settles even
        // after logical cancellation. No worker rejection escapes unhandled.
        void physical.then(
          () => {
            inFlightWork--;
            publish();
          },
          () => {
            inFlightWork--;
            publish();
          },
        );
        publish();
        const value = await Promise.race([physical, stopped]);
        requirePermit(permit);
        return value;
      } catch (error) {
        // Work can contain credentials in an Error; expose only stable policy codes.
        if (a.controller.signal.aborted) fail(a.reason);
        if (
          error instanceof ModulePolicyError &&
          [
            "invalid-permit",
            "invalid-clock",
            "timeout",
            "disposed",
            "policy-disabled",
            "policy-unavailable",
            "scope-mismatch",
            "policy-regression",
          ].includes(error.code)
        )
          throw error;
        invalidate(a, "cancelled");
        publish();
        fail("entry-work-failed");
      } finally {
        a.controller.signal.removeEventListener("abort", abort);
        a.runningWork = false;
      }
    },
    cancel(permit: EntryPermit): void {
      const a = pending.get(permit);
      if (!a) fail("invalid-permit");
      invalidate(a, "cancelled");
      publish();
    },
    reserveMount(permit: EntryPermit): MountLease {
      const a = requirePermit(permit);
      if (a.runningWork) fail("entry-work-in-progress");
      // Revoked handles remain until release, and count toward the memory cap.
      if (leases.size >= maxLeases) fail("lease-limit");
      pending.delete(permit);
      const lease = Object.freeze({}) as MountLease;
      leases.set(lease, { admission: a, phase: "reserved" });
      publish();
      return lease;
    },
    canRender(lease: MountLease): boolean {
      const l = requireLease(lease);
      if (l.phase === "reserved" && clock() >= l.admission.deadline) {
        invalidate(l.admission, "timeout");
        publish();
      }
      return (
        !disposed &&
        ["reserved", "running", "restart-required"].includes(l.phase)
      );
    },
    confirmMounted(lease: MountLease): void {
      const l = requireLease(lease);
      if (l.phase !== "reserved") fail("lease-not-reserved");
      if (clock() >= l.admission.deadline) {
        invalidate(l.admission, "timeout");
        publish();
        fail("timeout");
      }
      l.phase = "running";
      if (l.admission.timer !== undefined) clearTimeout(l.admission.timer);
      l.admission.timer = undefined;
      publish();
    },
    leaseSnapshot(lease: MountLease): LeaseSnapshot {
      const l = requireLease(lease);
      return Object.freeze({
        phase: l.phase,
        reason: l.admission.reason,
        moduleIds: l.admission.modules,
        kind: l.admission.kind,
        generation,
        admittedRevision: l.admission.revision,
        currentRevision: policy.revision,
      });
    },
    release(lease: MountLease): void {
      const l = requireLease(lease);
      l.phase = "released";
      stop(l.admission, "released");
      // Delete the lease to bound memory; the host may retain its immutable snapshot.
      leases.delete(lease);
      publish();
    },
    snapshot(): GateSnapshot {
      reconcile();
      publish();
      return state!;
    },
    subscribe(listener: (value: GateSnapshot) => void): () => void {
      if (disposed) fail("disposed");
      observers.add(listener);
      return () => {
        observers.delete(listener);
      };
    },
    dispose,
  });
}
export type ModulePolicyGate = Awaited<
  ReturnType<typeof createModulePolicyGate>
>;
