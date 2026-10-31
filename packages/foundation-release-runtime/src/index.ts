import {
  validateFailureCommit,
  type FailureCommit,
  type FailureCommitAuthority,
} from "@foundation/release-contracts";
export {
  validateFailureCommit,
  type FailureCommit,
  type FailureCommitAuthority,
} from "@foundation/release-contracts";
import type {
  LaunchTicket,
  PolicyCancellation,
  PolicyCancellationAuthority,
} from "@foundation/release-contracts";
export type {
  LaunchTicket,
  PolicyCancellation,
  PolicyCancellationAuthority,
} from "@foundation/release-contracts";
import {
  validateHealthCommit,
  type HealthCommit,
  type HealthCommitAuthority,
} from "./health-commit.ts";
export * from "./health-commit.ts";
import {
  HEALTH_OUTBOX_CAPACITY,
  COMBO_RECORD_CAPACITY,
  validateHealthOutbox,
  validateReportingContext,
  validateHealthReportAck,
  sameEvent,
  type HealthReporting,
  type HealthOutbox,
} from "./health-outbox.ts";
export * from "./health-outbox.ts";
import { canonicalJson } from "@foundation/module-runtime";
import type { SignedArtifact } from "@foundation/module-runtime";
import {
  fail,
  object,
  type CachedCombo,
  type ReleaseValidator,
} from "./validator.ts";
export * from "./validator.ts";

export type ComboState = {
  healthOutbox?: HealthOutbox;
  healthCommit?: HealthCommit | null;
  failureCommit?: FailureCommit | null;
  policyCancellation?: PolicyCancellation | null;
  schemaVersion: 1;
  revision: number;
  maxGeneration: number;
  decisionReleaseId: string | null;
  current: string | null;
  previous: string | null;
  candidate: string | null;
  launching: LaunchTicket | null;
  records: Record<string, CachedCombo>;
};
export type SealedState = { state: ComboState; seal: string };
export interface ComboStorage {
  read(): Promise<SealedState | null>;
  compareAndSwap(expectedRevision: number, next: SealedState): Promise<boolean>;
}
export interface CacheIntegrity {
  seal(payload: string): Promise<string>;
  verify(payload: string, seal: string): Promise<boolean>;
}
export type RuntimeOptions = {
  /** Configure installation/scope even offline; missing send preserves durable events. */
  healthReporting?: HealthReporting;
  /** Accounting recovery only: verify prior signed host/inventory without making it executable in the current host. */
  verifyHistoricalHealth?: (combo: CachedCombo) => Promise<void>;
  healthCommit?: HealthCommitAuthority;
  failureCommit?: FailureCommitAuthority;
  policyCancellation?: PolicyCancellationAuthority;
  validator: ReleaseValidator;
  storage: ComboStorage;
  integrity: CacheIntegrity;
  id: () => string;
  claimFreshRealm: () => Promise<string>;
  verifyInstalled: (artifact: SignedArtifact) => Promise<void>;
  installArtifact: (
    artifact: SignedArtifact,
    context: {
      signal: AbortSignal;
      request: (path: string) => {
        url: string;
        headers: { Authorization: string };
      };
    },
  ) => Promise<void>;
};
const empty = (): ComboState => ({
  schemaVersion: 1,
  revision: 0,
  maxGeneration: 0,
  decisionReleaseId: null,
  current: null,
  previous: null,
  candidate: null,
  launching: null,
  records: {},
});
function bytes(text: string) {
  let n = 0;
  for (const c of text) {
    const cp = c.codePointAt(0)!;
    n += cp <= 127 ? 1 : cp <= 2047 ? 2 : cp <= 65535 ? 3 : 4;
  }
  return n;
}
export function validatePolicyCancellation(value: PolicyCancellation) {
  object(value, [
    "scopeKey",
    "releaseId",
    "id",
    "generation",
    "bootId",
    "status",
  ]);
  if (
    !/^[a-f0-9]{64}$/.test(value.scopeKey) ||
    !/^r-[a-f0-9]{64}$/.test(value.releaseId) ||
    ![value.id, value.bootId].every(
      (v) =>
        typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v),
    ) ||
    !Number.isSafeInteger(value.generation) ||
    value.generation < 1 ||
    !["pending", "acknowledged"].includes(value.status)
  )
    fail("invalid-policy-cancellation");
}
function shape(state: ComboState) {
  validateHealthOutbox(state);
  if (Object.hasOwn(state, "healthCommit") && state.healthCommit !== null) {
    validateHealthCommit(state.healthCommit!);
    if (
      state.launching ||
      state.policyCancellation ||
      state.failureCommit ||
      state.current !== state.healthCommit!.releaseId ||
      state.records[state.healthCommit!.releaseId]?.generation !==
        state.healthCommit!.generation
    )
      fail("health-journal-mismatch");
  }
  if (Object.hasOwn(state, "failureCommit") && state.failureCommit !== null) {
    validateFailureCommit(state.failureCommit!);
    if (
      state.launching ||
      state.healthCommit ||
      state.policyCancellation ||
      state.records[state.failureCommit!.releaseId]?.generation !==
        state.failureCommit!.generation ||
      state.candidate === state.failureCommit!.releaseId ||
      state.current === state.failureCommit!.releaseId
    )
      fail("failure-journal-mismatch");
  }
  if (
    Object.hasOwn(state, "policyCancellation") &&
    state.policyCancellation !== null
  ) {
    validatePolicyCancellation(state.policyCancellation!);
    if (state.launching) fail("policy-journal-mismatch");
  }
  object(state, [
    ...(Object.hasOwn(state, "healthOutbox") ? ["healthOutbox"] : []),
    ...(Object.hasOwn(state, "healthCommit") ? ["healthCommit"] : []),
    ...(Object.hasOwn(state, "failureCommit") ? ["failureCommit"] : []),
    ...(Object.hasOwn(state, "policyCancellation")
      ? ["policyCancellation"]
      : []),
    "schemaVersion",
    "revision",
    "maxGeneration",
    "decisionReleaseId",
    "current",
    "previous",
    "candidate",
    "launching",
    "records",
  ]);
  if (
    state.schemaVersion !== 1 ||
    !Number.isSafeInteger(state.revision) ||
    state.revision < 0 ||
    !Number.isSafeInteger(state.maxGeneration) ||
    state.maxGeneration < 0 ||
    !state.records ||
    typeof state.records !== "object" ||
    Array.isArray(state.records) ||
    Object.keys(state.records).length >
      (state.healthOutbox ? COMBO_RECORD_CAPACITY : 4)
  )
    fail("invalid-combo-state");
  for (const key of [
    "decisionReleaseId",
    "current",
    "previous",
    "candidate",
  ] as const)
    if (
      state[key] !== null &&
      (typeof state[key] !== "string" || !/^r-[a-f0-9]{64}$/.test(state[key]))
    )
      fail("invalid-combo-pointer");
  for (const id of [
    state.current,
    state.previous,
    state.candidate,
    state.launching?.releaseId,
    state.failureCommit?.releaseId,
  ])
    if (id && !Object.hasOwn(state.records, id)) fail("missing-combo-record");
  if (state.launching) {
    object(state.launching, [
      "id",
      "releaseId",
      "generation",
      "revision",
      "realmId",
      "moduleIds",
    ]);
    if (
      typeof state.launching.id !== "string" ||
      !state.launching.id ||
      typeof state.launching.realmId !== "string" ||
      !state.launching.realmId ||
      !Number.isSafeInteger(state.launching.generation) ||
      state.launching.generation < 1 ||
      state.launching.revision !== state.revision ||
      !Array.isArray(state.launching.moduleIds) ||
      new Set(state.launching.moduleIds).size !==
        state.launching.moduleIds.length
    )
      fail("invalid-launch-ticket");
  }
  for (const [id, record] of Object.entries(state.records))
    if (id !== record.releaseId || record.generation > state.maxGeneration)
      fail("invalid-combo-record");
}
function prune(state: ComboState) {
  const keep = new Set([
    state.current,
    state.previous,
    state.candidate,
    state.launching?.releaseId,
    state.failureCommit?.releaseId,
    ...(state.healthOutbox?.events.map((event) => event.releaseId) ?? []),
  ]);
  state.records = Object.fromEntries(
    Object.entries(state.records).filter(([id]) => keep.has(id)),
  );
}
export class ReleaseRuntime {
  private options: RuntimeOptions;
  private realmConsumed = false;
  private activeTicket: string | null = null;
  private outcome: {
    id: string;
    kind: "healthy" | "failed" | "cancelled";
  } | null = null;
  private outcomeInFlight = false;
  private claimOutcome(
    ticket: LaunchTicket,
    kind: "healthy" | "failed" | "cancelled",
  ) {
    if (
      this.outcomeInFlight ||
      (this.outcome &&
        (this.outcome.id !== ticket.id || this.outcome.kind !== kind))
    )
      fail("outcome-in-progress");
    this.outcome = { id: ticket.id, kind };
    this.outcomeInFlight = true;
    return () => {
      this.outcomeInFlight = false;
    };
  }
  constructor(options: RuntimeOptions) {
    if (options.healthReporting) {
      validateReportingContext(options.healthReporting);
      if (!options.healthCommit)
        fail("health-report-native-authority-required");
    }
    if (
      options.failureCommit &&
      options.healthCommit &&
      options.failureCommit.scopeKey !== options.healthCommit.scopeKey
    )
      fail("failure-scope-mismatch");
    this.options = options;
  }
  private async read() {
    const saved = await this.options.storage.read();
    if (saved === null) return empty();
    object(saved, ["state", "seal"]);
    if (typeof saved.seal !== "string" || saved.seal.length > 1024)
      fail("invalid-cache-seal");
    const text = canonicalJson(saved.state);
    if (bytes(text) > 1000000) fail("cache-too-large");
    if ((await this.options.integrity.verify(text, saved.seal)) !== true)
      fail("cache-integrity");
    const state = JSON.parse(text) as ComboState;
    shape(state);
    if (state.healthOutbox) {
      const config = this.options.healthReporting;
      if (
        !config ||
        canonicalJson(state.healthOutbox.scope) !==
          canonicalJson(config.scope) ||
        state.healthOutbox.installationId !== config.installationId ||
        state.healthOutbox.scopeKey !== this.options.healthCommit?.scopeKey
      )
        fail("health-outbox-context-mismatch");
    }
    return state;
  }
  private async commit(before: ComboState, next: ComboState) {
    next.revision = before.revision + 1;
    if (next.launching) next.launching.revision = next.revision;
    prune(next);
    shape(next);
    const text = canonicalJson(next);
    if (bytes(text) > 1000000) fail("cache-too-large");
    const seal = await this.options.integrity.seal(text);
    if (typeof seal !== "string" || !seal || seal.length > 1024)
      fail("invalid-cache-seal");
    const swapped = await this.options.storage.compareAndSwap(before.revision, {
      state: JSON.parse(text),
      seal,
    });
    if (typeof swapped !== "boolean") fail("invalid-storage-result");
    if (!swapped) fail("combo-conflict");
    return next;
  }
  async snapshot(): Promise<ComboState> {
    return this.read();
  }
  /** Detached content installation only. The sole activation authority is the sealed combo pointer. */
  async prepare(
    envelope: unknown,
    signal: AbortSignal,
  ): Promise<{ releaseId: string; generation: number }> {
    if (signal.aborted) fail("cancelled");
    let state = await this.read();
    this.checkHealthCapacity(state);
    if (state.policyCancellation) fail("policy-recovery-required");
    if (state.healthCommit || state.failureCommit)
      fail("health-recovery-required");
    if (state.launching) fail("launch-in-progress");
    const validated = await this.options.validator.validate(
        envelope,
        state.maxGeneration,
      ),
      combo = validated.combo,
      decision = validated.decision;
    if (signal.aborted) fail("cancelled");
    state = await this.read();
    if (state.policyCancellation) fail("policy-recovery-required");
    if (state.healthCommit || state.failureCommit)
      fail("health-recovery-required");
    if (state.launching) fail("launch-in-progress");
    if (combo.generation < state.maxGeneration) fail("stale-generation");
    if (
      combo.generation === state.maxGeneration &&
      state.decisionReleaseId !== null &&
      state.decisionReleaseId !== combo.releaseId
    )
      fail("generation-conflict");
    if (combo.generation > state.maxGeneration) {
      state = await this.commit(state, {
        ...state,
        maxGeneration: combo.generation,
        decisionReleaseId: combo.releaseId,
        candidate: null,
      });
    }
    for (const artifact of decision.artifacts) {
      if (signal.aborted) fail("cancelled");
      const signed = {
        manifest: artifact.manifest,
        signature: artifact.signature,
      };
      await this.options.installArtifact(signed, {
        signal,
        request: (path) =>
          this.options.validator.downloadRequest(decision, artifact, path),
      });
      await this.options.verifyInstalled(signed);
    }
    if (signal.aborted) fail("cancelled");
    state = await this.read();
    if (state.policyCancellation) fail("policy-recovery-required");
    if (state.healthCommit || state.failureCommit)
      fail("health-recovery-required");
    if (state.launching) fail("launch-in-progress");
    if (
      state.maxGeneration !== combo.generation ||
      state.decisionReleaseId !== combo.releaseId
    )
      fail("stale-generation");
    await this.commit(state, {
      ...state,
      candidate: combo.releaseId,
      records: { ...state.records, [combo.releaseId]: combo },
    });
    return { releaseId: combo.releaseId, generation: combo.generation };
  }
  private failedState(state: ComboState) {
    const next = JSON.parse(JSON.stringify(state)) as ComboState;
    const failed = next.launching?.releaseId;
    if (failed) {
      if (next.candidate === failed) next.candidate = null;
      if (next.current === failed) {
        next.current = next.previous;
        next.previous = null;
      }
    }
    next.launching = null;
    return next;
  }
  /** Call once in a native-proven fresh JS realm, before any remote is executed. */
  async beginLaunch(): Promise<{
    ticket: LaunchTicket;
    combo: CachedCombo;
  } | null> {
    if (this.realmConsumed) fail("reload-required");
    // Capacity is an admission decision: do not consume a realm or allow the
    // caller to native-begin/render a launch that cannot retain its health.
    // Finishing an already accepted fact consumes no new capacity/realm. In
    // particular, the 32nd awaiting-native event must still become ready so it
    // can be drained, even though admission of the next launch is blocked.
    this.checkHealthCapacity(
      await this.reconcileFailureCommit(
        await this.reconcileHealthCommit(await this.read()),
      ),
    );
    const realm = await this.options.claimFreshRealm();
    if (typeof realm !== "string" || !realm || realm.length > 200)
      fail("fresh-realm-required");
    this.realmConsumed = true;
    let state = await this.reconcileFailureCommit(
      await this.reconcileHealthCommit(
        await this.reconcilePolicyCancellation(await this.read()),
      ),
    );
    this.checkHealthCapacity(state);
    if (state.launching)
      state = await this.commit(state, this.failedState(state));
    // Local validation failure can discard a candidate, but persistence failure never falls through into execution.
    for (const chosen of [
      ...new Set(
        [state.candidate, state.current, state.previous].filter(
          (v): v is string => v !== null,
        ),
      ),
    ]) {
      const combo = state.records[chosen]!;
      let valid = true;
      try {
        await this.options.validator.verifyCached(combo);
        for (const artifact of combo.artifacts)
          await this.options.verifyInstalled(artifact);
      } catch {
        valid = false;
      }
      if (!valid) {
        const next = {
          ...state,
          candidate: state.candidate === chosen ? null : state.candidate,
          current: state.current === chosen ? state.previous : state.current,
          previous:
            state.previous === chosen || state.current === chosen
              ? null
              : state.previous,
        };
        state = await this.commit(state, next);
        continue;
      }
      const id = this.options.id();
      if (typeof id !== "string" || !id || id.length > 200)
        fail("invalid-launch-id");
      const ticket: LaunchTicket = {
        id,
        releaseId: chosen,
        generation: combo.generation,
        revision: state.revision + 1,
        realmId: realm,
        moduleIds: combo.artifacts.map((a) => a.manifest.moduleId).sort(),
      };
      const committed = await this.commit(state, {
        ...state,
        launching: ticket,
      });
      this.activeTicket = ticket.id;
      return {
        ticket: committed.launching!,
        combo: JSON.parse(JSON.stringify(combo)),
      };
    }
    return null;
  }
  private checkTicket(state: ComboState, ticket: LaunchTicket) {
    if (
      this.activeTicket !== ticket.id ||
      !state.launching ||
      canonicalJson(state.launching) !== canonicalJson(ticket)
    )
      fail("stale-health");
  }
  async markHealthy(ticket: LaunchTicket, moduleIds: string[]): Promise<void> {
    const state = await this.read();
    this.checkTicket(state, ticket);
    if (
      !Array.isArray(moduleIds) ||
      canonicalJson([...moduleIds].sort()) !== canonicalJson(ticket.moduleIds)
    )
      fail("incomplete-combo-health");
    const releaseOutcome = this.claimOutcome(ticket, "healthy");
    try {
      if (this.options.healthCommit) {
        const authority = this.options.healthCommit;
        this.checkHealthCapacity(state);
        // Reject a full/oversized queue BEFORE accepting a native health fact.
        // The native-first crash cut can then safely add this reserved event.
        if (this.options.healthReporting) {
          const proof: HealthCommit = {
            kind: "healthy",
            scopeKey: authority.scopeKey,
            id: ticket.id,
            releaseId: ticket.releaseId,
            generation: ticket.generation,
            bootId: "b".repeat(128),
            status: "pending",
          };
          const projected = this.enqueueHealth(
            {
              ...this.healthyState(state, ticket.releaseId),
              healthCommit: proof,
            },
            proof,
          );
          if (bytes(canonicalJson(projected)) > 995000)
            fail("health-outbox-storage-full");
          shape(projected);
        }
        await authority.prepare(ticket);
        const prepared = await authority.read();
        if (!prepared) fail("health-journal-missing");
        validateHealthCommit(prepared);
        if (
          prepared.status !== "pending" ||
          prepared.scopeKey !== authority.scopeKey ||
          prepared.id !== ticket.id ||
          prepared.releaseId !== ticket.releaseId ||
          prepared.generation !== ticket.generation
        )
          fail("health-journal-mismatch");
        await this.reconcileHealthCommit(state);
      } else {
        await this.commit(state, this.healthyState(state, ticket.releaseId));
      }
      this.activeTicket = null;
    } finally {
      releaseOutcome();
    }
  }
  private healthyState(state: ComboState, releaseId: string): ComboState {
    return {
      ...state,
      previous:
        state.current && state.current !== releaseId
          ? state.current
          : state.previous,
      current: releaseId,
      candidate: null,
      launching: null,
    };
  }
  private async reconcileHealthCommit(state: ComboState): Promise<ComboState> {
    const authority = this.options.healthCommit;
    if (!authority) {
      if (state.healthCommit) fail("health-authority-required");
      return state;
    }
    if (!/^[a-f0-9]{64}$/.test(authority.scopeKey))
      fail("invalid-health-scope");
    const proof = await authority.read();
    if (!proof) {
      if (state.healthCommit) fail("health-journal-missing");
      return state;
    }
    validateHealthCommit(proof);
    if (proof.scopeKey !== authority.scopeKey) fail("health-journal-mismatch");
    const marker = state.healthCommit;
    if (marker) {
      if (
        canonicalJson({ ...marker, status: "pending" }) !==
          canonicalJson({ ...proof, status: "pending" }) ||
        state.launching ||
        state.current !== proof.releaseId
      )
        fail("health-journal-mismatch");
    } else if (proof.status === "pending") {
      const ticket = state.launching;
      if (
        !ticket ||
        ticket.id !== proof.id ||
        ticket.releaseId !== proof.releaseId ||
        ticket.generation !== proof.generation
      )
        fail("health-journal-mismatch");
    } else {
      // A retained native ACK cannot erase a later launch or promote another candidate.
      if (state.launching?.id === proof.id) fail("health-journal-mismatch");
      return state;
    }
    if (state.policyCancellation || state.failureCommit)
      fail("health-journal-mismatch");
    const combo = state.records[proof.releaseId];
    if (
      !combo ||
      combo.generation !== proof.generation ||
      proof.generation > state.maxGeneration
    )
      fail("health-journal-mismatch");
    if (this.options.verifyHistoricalHealth)
      await this.options.verifyHistoricalHealth(combo);
    else {
      await this.options.validator.verifyCached(combo);
      for (const artifact of combo.artifacts)
        await this.options.verifyInstalled(artifact);
    }
    if (!marker)
      state = await this.commit(state, {
        ...this.enqueueHealth(
          {
            ...this.healthyState(state, proof.releaseId),
            healthCommit: { ...proof, status: "pending" },
          },
          proof,
        ),
      });
    else if (
      this.options.healthReporting &&
      !state.healthOutbox?.events.some((event) => event.launchId === proof.id)
    )
      state = await this.commit(state, this.enqueueHealth(state, proof));
    await authority.ack(proof);
    const acknowledged = await authority.read();
    if (
      !acknowledged ||
      acknowledged.status !== "acknowledged" ||
      canonicalJson({ ...acknowledged, status: "pending" }) !==
        canonicalJson({ ...proof, status: "pending" })
    )
      fail("health-native-ack-unconfirmed");
    return this.commit(state, {
      ...state,
      healthCommit: null,
      ...(state.healthOutbox
        ? {
            healthOutbox: {
              ...state.healthOutbox,
              events: state.healthOutbox.events.map((event) =>
                event.launchId === proof.id
                  ? { ...event, status: "ready" as const }
                  : event,
              ),
            },
          }
        : {}),
    });
  }

  private async reconcileFailureCommit(state: ComboState): Promise<ComboState> {
    const authority = this.options.failureCommit;
    if (!authority) {
      if (state.failureCommit) fail("failure-authority-required");
      return state;
    }
    if (!/^[a-f0-9]{64}$/.test(authority.scopeKey))
      fail("invalid-failure-scope");
    const proof = await authority.read();
    if (!proof) {
      if (state.failureCommit) fail("failure-journal-missing");
      return state;
    }
    validateFailureCommit(proof);
    if (proof.scopeKey !== authority.scopeKey) fail("failure-journal-mismatch");
    const marker = state.failureCommit;
    if (marker) {
      if (
        canonicalJson({ ...marker, status: "pending" }) !==
          canonicalJson({ ...proof, status: "pending" }) ||
        state.launching
      )
        fail("failure-journal-mismatch");
    } else if (proof.status === "pending") {
      const ticket = state.launching;
      if (
        !ticket ||
        ticket.id !== proof.id ||
        ticket.releaseId !== proof.releaseId ||
        ticket.generation !== proof.generation
      )
        fail("failure-journal-mismatch");
    } else {
      if (state.launching?.id === proof.id) fail("failure-journal-mismatch");
      return state;
    }
    if (state.healthCommit || state.policyCancellation)
      fail("failure-journal-mismatch");
    const combo = state.records[proof.releaseId];
    if (
      !combo ||
      combo.generation !== proof.generation ||
      proof.generation > state.maxGeneration
    )
      fail("failure-journal-mismatch");
    if (this.options.verifyHistoricalHealth)
      await this.options.verifyHistoricalHealth(combo);
    else await this.options.validator.verifyCached(combo);
    // Failed bytes may be missing/corrupt: do not require them to become
    // executable to account for an authenticated native failure fact.
    if (!marker)
      state = await this.commit(
        state,
        this.enqueueFailure(
          {
            ...this.failedState(state),
            failureCommit: { ...proof, status: "pending" },
          },
          proof,
        ),
      );
    else if (
      this.options.healthReporting &&
      !state.healthOutbox?.events.some((event) => event.launchId === proof.id)
    )
      state = await this.commit(state, this.enqueueFailure(state, proof));
    await authority.ack(proof);
    const acknowledged = await authority.read();
    if (
      !acknowledged ||
      acknowledged.status !== "acknowledged" ||
      canonicalJson({ ...acknowledged, status: "pending" }) !==
        canonicalJson({ ...proof, status: "pending" })
    )
      fail("failure-native-ack-unconfirmed");
    return this.commit(state, {
      ...state,
      failureCommit: null,
      ...(state.healthOutbox
        ? {
            healthOutbox: {
              ...state.healthOutbox,
              events: state.healthOutbox.events.map((event) =>
                event.launchId === proof.id
                  ? { ...event, status: "ready" as const }
                  : event,
              ),
            },
          }
        : {}),
    });
  }
  private enqueueFailure(state: ComboState, proof: FailureCommit): ComboState {
    const config = this.options.healthReporting;
    if (!config) return state;
    const combo = state.records[proof.releaseId];
    if (
      !combo ||
      combo.appId !== config.scope.appId ||
      combo.environment !== config.scope.environment ||
      combo.channel !== config.scope.channel ||
      proof.scopeKey !== this.options.failureCommit?.scopeKey
    )
      fail("health-outbox-context-mismatch");
    const outbox: HealthOutbox = state.healthOutbox ?? {
      scope: { ...config.scope },
      scopeKey: proof.scopeKey,
      installationId: config.installationId,
      events: [],
    };
    const existing = outbox.events.find((event) => event.launchId === proof.id);
    if (existing) {
      if (
        !sameEvent(existing, proof, combo.platform) ||
        existing.status !== "awaiting-native"
      )
        fail("health-outbox-event-conflict");
      return state;
    }
    this.checkHealthCapacity(state);
    return {
      ...state,
      healthOutbox: {
        ...outbox,
        events: [
          ...outbox.events,
          {
            outcome: "failed",
            launchId: proof.id,
            releaseId: proof.releaseId,
            generation: proof.generation,
            platform: combo.platform as "android" | "ios" | "harmony",
            bootId: proof.bootId,
            status: "awaiting-native",
          },
        ],
      },
    };
  }
  private checkHealthCapacity(state: ComboState) {
    if (
      this.options.healthReporting &&
      (state.healthOutbox?.events.length ?? 0) >= HEALTH_OUTBOX_CAPACITY
    )
      fail("health-outbox-full");
  }
  private enqueueHealth(state: ComboState, proof: HealthCommit): ComboState {
    const config = this.options.healthReporting;
    if (!config) return state;
    const combo = state.records[proof.releaseId];
    if (
      !combo ||
      combo.appId !== config.scope.appId ||
      combo.environment !== config.scope.environment ||
      combo.channel !== config.scope.channel ||
      proof.scopeKey !== this.options.healthCommit?.scopeKey
    )
      fail("health-outbox-context-mismatch");
    const outbox: HealthOutbox = state.healthOutbox ?? {
      scope: { ...config.scope },
      scopeKey: proof.scopeKey,
      installationId: config.installationId,
      events: [],
    };
    const existing = outbox.events.find((event) => event.launchId === proof.id);
    if (existing) {
      if (
        !sameEvent(existing, proof, combo.platform) ||
        existing.status !== "awaiting-native"
      )
        fail("health-outbox-event-conflict");
      return state;
    }
    this.checkHealthCapacity(state);
    const event = {
      launchId: proof.id,
      releaseId: proof.releaseId,
      generation: proof.generation,
      platform: combo.platform as "android" | "ios" | "harmony",
      bootId: proof.bootId,
      status: "awaiting-native" as const,
    };
    return {
      ...state,
      healthOutbox: { ...outbox, events: [...outbox.events, event] },
    };
  }
  /** Explicit retry point; never turns transport/offline failure into failed local health. */
  async flushHealthReports(): Promise<{
    acknowledged: number;
    pending: number;
    configured: boolean;
    deferred: boolean;
  }> {
    let state = await this.read();
    const send = this.options.healthReporting?.send;
    const result = {
      acknowledged: 0,
      pending: state.healthOutbox?.events.length ?? 0,
      configured: !!send,
      deferred: false,
    };
    if (!send) return result;
    if (
      this.outcomeInFlight ||
      state.launching ||
      state.healthCommit ||
      state.failureCommit
    )
      return { ...result, deferred: true };
    for (const event of [...(state.healthOutbox?.events ?? [])]) {
      if (event.status !== "ready") fail("health-outbox-native-ack-pending");
      const context = state.healthOutbox!;
      const ack = await send(
        JSON.parse(
          canonicalJson({
            scope: context.scope,
            scopeKey: context.scopeKey,
            installationId: context.installationId,
            event,
          }),
        ),
      );
      validateHealthReportAck(ack);
      state = await this.read();
      if (
        state.launching ||
        state.healthCommit ||
        state.failureCommit ||
        this.outcomeInFlight
      )
        return {
          ...result,
          pending: state.healthOutbox?.events.length ?? 0,
          deferred: true,
        };
      const saved = state.healthOutbox?.events.find(
        (item) => item.launchId === event.launchId,
      );
      if (!saved) continue; // Another successful sender already removed this exact event.
      if (canonicalJson(saved) !== canonicalJson(event))
        fail("health-outbox-event-conflict");
      state = await this.commit(state, {
        ...state,
        healthOutbox: {
          ...state.healthOutbox!,
          events: state.healthOutbox!.events.filter(
            (item) => item.launchId !== event.launchId,
          ),
        },
      });
      result.acknowledged++;
    }
    return { ...result, pending: state.healthOutbox?.events.length ?? 0 };
  }
  /** Reconcile native-proven prior health BEFORE online prepare or interrupted-launch failure handling. */
  async reconcileHealthCommitNow(): Promise<void> {
    if (this.outcomeInFlight) fail("outcome-in-progress");
    this.outcomeInFlight = true;
    try {
      await this.reconcileFailureCommit(
        await this.reconcileHealthCommit(await this.read()),
      );
    } finally {
      this.outcomeInFlight = false;
    }
  }
  private async reconcilePolicyCancellation(
    state: ComboState,
  ): Promise<ComboState> {
    const authority = this.options.policyCancellation;
    if (!authority) {
      if (state.policyCancellation) fail("policy-authority-required");
      return state;
    }
    if (!/^[a-f0-9]{64}$/.test(authority.scopeKey))
      fail("invalid-policy-scope");
    const proof = await authority.read();
    if (!proof) {
      if (state.policyCancellation) fail("policy-journal-missing");
      return state;
    }
    validatePolicyCancellation(proof);
    if (proof.scopeKey !== authority.scopeKey) fail("policy-scope-mismatch");
    const marker = state.policyCancellation;
    const same = (a: PolicyCancellation, b: PolicyCancellation) =>
      canonicalJson({ ...a, status: "pending" }) ===
      canonicalJson({ ...b, status: "pending" });
    if (marker) {
      if (!same(marker, proof) || state.launching)
        fail("policy-journal-mismatch");
    } else if (proof.status === "pending") {
      const ticket = state.launching;
      if (
        !ticket ||
        ticket.id !== proof.id ||
        ticket.releaseId !== proof.releaseId ||
        ticket.generation !== proof.generation
      )
        fail("policy-journal-mismatch");
      state = await this.commit(state, {
        ...state,
        launching: null,
        policyCancellation: { ...proof },
      });
    } else {
      // ACKed proof may outlive its cleared shared marker. It cannot erase any launch.
      if (state.launching?.id === proof.id) fail("policy-journal-mismatch");
      return state;
    }
    await authority.ack(proof);
    state = await this.commit(state, { ...state, policyCancellation: null });
    return state;
  }
  /** Use only after native durable cancel. Reads native authority; accepts no JS proof. */
  async reconcilePolicyCancellationNow(): Promise<void> {
    const next = await this.reconcilePolicyCancellation(await this.read());
    if (next.launching) fail("policy-journal-missing");
    this.activeTicket = null;
  }
  /** Policy deferral is not an artifact failure or a health acknowledgement. */
  async cancelLaunch(ticket: LaunchTicket): Promise<void> {
    const state = await this.read();
    this.checkTicket(state, ticket);
    const releaseOutcome = this.claimOutcome(ticket, "cancelled");
    try {
      if (this.options.policyCancellation) {
        const next = await this.reconcilePolicyCancellation(state);
        if (next.launching) fail("policy-journal-missing");
        this.activeTicket = null;
        return;
      }
      await this.commit(state, { ...state, launching: null });
      this.activeTicket = null;
    } finally {
      releaseOutcome();
    }
  }
  async markFailed(ticket: LaunchTicket): Promise<void> {
    const state = await this.reconcileHealthCommit(await this.read());
    this.checkTicket(state, ticket);
    const releaseOutcome = this.claimOutcome(ticket, "failed");
    try {
      if (this.options.failureCommit) {
        this.checkHealthCapacity(state);
        const authority = this.options.failureCommit;
        if (this.options.healthReporting) {
          const projectedProof: FailureCommit = {
            kind: "failed",
            scopeKey: authority.scopeKey,
            id: ticket.id,
            releaseId: ticket.releaseId,
            generation: ticket.generation,
            bootId: "b".repeat(128),
            status: "pending",
          };
          const projected = this.enqueueFailure(
            { ...this.failedState(state), failureCommit: projectedProof },
            projectedProof,
          );
          if (bytes(canonicalJson(projected)) > 995000)
            fail("health-outbox-storage-full");
          shape(projected);
        }
        await authority.prepare(ticket);
        const prepared = await authority.read();
        if (!prepared) fail("failure-journal-missing");
        validateFailureCommit(prepared);
        if (
          prepared.status !== "pending" ||
          prepared.scopeKey !== authority.scopeKey ||
          prepared.id !== ticket.id ||
          prepared.releaseId !== ticket.releaseId ||
          prepared.generation !== ticket.generation
        )
          fail("failure-journal-mismatch");
        await this.reconcileFailureCommit(state);
      } else await this.commit(state, this.failedState(state));
      this.activeTicket = null;
    } finally {
      releaseOutcome();
    }
  }
}
