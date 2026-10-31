import {
  createHarmonyReleaseContext,
  type PreparationOptions,
} from "./HarmonyReleaseContext.ts";
import { parseHarmonyReleasePolicy, need } from "./HarmonyReleasePolicy.ts";
import type {
  LaunchTicket,
  PolicyCancellation,
  HealthCommit,
  FailureCommit,
} from "@foundation/release-runtime";
export interface ReleaseNative {
  status(): Promise<{ phase: string }>;
  acceptPolicy?(signedCandidate: unknown): Promise<{ phase: string }>;
  prepareHealth(input: {
    ticket: LaunchTicket;
    scopeKey: string;
  }): Promise<void>;
  readHealth(input: { scopeKey: string }): Promise<HealthCommit | null>;
  ackHealth(input: { scopeKey: string; proof: HealthCommit }): Promise<void>;
  prepareFailure(input: {
    ticket: LaunchTicket;
    scopeKey: string;
  }): Promise<void>;
  readFailure(input: { scopeKey: string }): Promise<FailureCommit | null>;
  ackFailure(input: { scopeKey: string; proof: FailureCommit }): Promise<void>;
  finishAttempt(input: {
    ticket: LaunchTicket;
    scopeKey: string;
    outcome: "cancel" | "failed";
  }): Promise<void>;
  readCancellation(input: {
    scopeKey: string;
  }): Promise<PolicyCancellation | null>;
  ackCancellation(input: {
    scopeKey: string;
    proof: PolicyCancellation;
  }): Promise<void>;
  claimRealm(): Promise<{ realmId: string; bootId: string }>;
  bindAndExecute(input: { ticket: LaunchTicket; scopeKey: string }): Promise<{
    realmId: string;
    releaseId: string;
    generation: number;
    phase: string;
  }>;
  resolveResource(input: {
    ticketId: string;
    releaseId: string;
    generation: number;
    moduleId: string;
    artifactId: string;
    path: string;
    kind: "image" | "font";
  }): Promise<unknown>;
  revoke(input: {
    ticketId: string;
    reason: "exit" | "failure" | "policy";
  }): Promise<{ phase: string }>;
  retire(input: {
    ticketId: string;
    reason: "exit" | "failure" | "policy";
  }): Promise<{ phase: string }>;
}
/** Trusted embedded bootstrap. Health requests require an already existing native proof; no caller-supplied ready flag or script path. */
export async function createHarmonyReleaseExecution(
  options: PreparationOptions & { native?: ReleaseNative },
) {
  const policy = parseHarmonyReleasePolicy(
    options.policy,
    options.testOnlyLoopback === true,
  );
  if (!policy.enabled)
    return Object.freeze({
      launch: async () => null,
      resource: async () => {
        throw Error("release-disabled");
      },
      retire: async () => {},
      dispose: async () => {},
      snapshot: () => ({ phase: "disabled" }),
    });
  const source = options.native!;
  need(
    source &&
      [
        "status",
        "prepareHealth",
        "readHealth",
        "ackHealth",
        "prepareFailure",
        "readFailure",
        "ackFailure",
        "finishAttempt",
        "readCancellation",
        "ackCancellation",
        "claimRealm",
        "bindAndExecute",
        "resolveResource",
        "revoke",
        "retire",
      ].every((k) => typeof (source as any)[k] === "function"),
    "release-native-capability",
  );
  const native = Object.freeze({
    status: source.status.bind(source),
    acceptPolicy:
      typeof source.acceptPolicy === "function"
        ? source.acceptPolicy.bind(source)
        : undefined,
    prepareHealth: source.prepareHealth.bind(source),
    readHealth: source.readHealth.bind(source),
    ackHealth: source.ackHealth.bind(source),
    prepareFailure: source.prepareFailure.bind(source),
    readFailure: source.readFailure.bind(source),
    ackFailure: source.ackFailure.bind(source),
    finish: source.finishAttempt.bind(source),
    readCancellation: source.readCancellation.bind(source),
    ackCancellation: source.ackCancellation.bind(source),
    claim: source.claimRealm.bind(source),
    execute: source.bindAndExecute.bind(source),
    resource: source.resolveResource.bind(source),
    revoke: source.revoke.bind(source),
    retire: source.retire.bind(source),
  });
  let requestedReason: "exit" | "failure" | "policy" = "policy";
  let nativeClaimed = false,
    cancellationRequested = false,
    revocation: Promise<unknown> | undefined,
    retirement: Promise<unknown> | undefined;
  // Capture all producers/bindings through the same H17 context before any await.
  const context = await createHarmonyReleaseContext(
    {
      ...options,
      executionAdmission: async () => {
        const status = await native.status();
        need(status.phase === "valid", "release-native-admission-blocked");
      },
    },
    async () => {
      const claim = await native.claim();
      need(
        typeof claim?.realmId === "string" && typeof claim?.bootId === "string",
        "release-native-realm",
      );
      nativeClaimed = true;
      if (cancellationRequested || closed) {
        requestRevoke("policy");
        throw Error("release-operation-cancelled");
      }
      return claim.realmId;
    },
    (scopeKey) => ({
      scopeKey,
      read: () => native.readCancellation({ scopeKey }),
      ack: (proof) => native.ackCancellation({ scopeKey, proof }),
    }),
    (scopeKey) => ({
      scopeKey,
      prepare: (ticket) => native.prepareHealth({ scopeKey, ticket }),
      read: () => native.readHealth({ scopeKey }),
      ack: (proof) => native.ackHealth({ scopeKey, proof }),
    }),
    (scopeKey) => ({
      scopeKey,
      prepare: (ticket) => native.prepareFailure({ scopeKey, ticket }),
      read: () => native.readFailure({ scopeKey }),
      ack: (proof) => native.ackFailure({ scopeKey, proof }),
    }),
  );
  const runtime = context.execution!.runtime,
    scopeKey = context.execution!.scopeHash;
  let healthRequested = false;
  let closed = false,
    running = false,
    consumed = false,
    phase = "idle",
    ticket: LaunchTicket | undefined,
    artifacts: Record<string, string> = Object.create(null);
  let flight: Promise<any> | undefined, disposal: Promise<void> | undefined;
  const live = () => need(!closed, "release-execution-disposed");
  function requestRevoke(
    reason: "exit" | "failure" | "policy",
    ticketId = ticket?.id,
  ) {
    cancellationRequested = true;
    requestedReason = reason;
    if (nativeClaimed && !revocation) {
      phase = "retiring";
      try {
        revocation = native.revoke({
          ticketId: ticketId ?? "claim-pending",
          reason,
        });
      } catch (error) {
        revocation = Promise.reject(error);
      }
      void revocation.catch(() => {});
    }
    return revocation;
  }
  function retireNative(
    ticketId: string,
    reason: "exit" | "failure" | "policy",
  ) {
    retirement ??= native.retire({ ticketId, reason }).then((receipt) => {
      if (receipt.phase !== "retiring") {
        phase = "recovery-required";
        throw Error("release-retirement-recovery");
      }
      return receipt;
    });
    return retirement;
  }
  async function retireClaimedWithoutTicket() {
    if (nativeClaimed) {
      try {
        await requestRevoke("policy");
      } finally {
        await retireNative("claim-pending", "policy");
      }
    }
  }
  async function settle(reason: "exit" | "failure" | "policy") {
    if (!ticket) return;
    const selected = ticket;
    ticket = undefined;
    phase = "retiring";
    // Accounting must durably settle before the JS realm is destroyed. Failure
    // preserves recovery-required and never authorizes another execution.
    try {
      await requestRevoke(reason, selected.id);
      if (healthRequested) return; // native intent may already exist; never overwrite unknown health with failure
      await native.finish({
        ticket: selected,
        scopeKey,
        outcome: reason === "failure" ? "failed" : "cancel",
      });
      if (reason === "failure") await runtime.markFailed(selected);
      else await runtime.cancelLaunch(selected);
    } catch (error) {
      phase = "recovery-required";
      throw error;
    } finally {
      await retireNative(selected.id, reason);
    }
  }
  return Object.freeze({
    snapshot: () => Object.freeze({ phase }),
    acceptPolicy: (signedCandidate: unknown) => {
      live();
      need(
        !running && !consumed && !ticket && native.acceptPolicy,
        "release-policy-owner",
      );
      running = true;
      const work = (async () => {
        try {
          const snapshot = await native.acceptPolicy!(signedCandidate);
          live();
          need(snapshot.phase === "valid", "release-native-admission-blocked");
        } finally {
          running = false;
        }
      })();
      flight = work;
      void work.catch(() => {});
      return work;
    },
    synchronize: (signal: AbortSignal) => {
      live();
      need(!running && !consumed && !ticket, "release-busy");
      running = true;
      const work = (async () => {
        try {
          return await context.synchronize(signal);
        } finally {
          running = false;
        }
      })();
      flight = work;
      void work.catch(() => {});
      return work;
    },
    commitNativeHealth: async () => {
      live();
      need(
        !running && ticket && phase === "executed-unhealthy",
        "release-health-owner",
      );
      const selected = ticket!;
      // The module set comes from the owned launch, not from a caller's ready
      // list. Native Boot still requires the private compiled health authority.
      healthRequested = true;
      try {
        await runtime.markHealthy(selected, selected.moduleIds.slice());
      } catch (error) {
        phase = "recovery-required";
        throw error;
      }
      live();
      need(ticket === selected, "release-health-retired");
      phase = "healthy";
    },
    reconcileNativeHealth: async () => {
      live();
      need(!running && !ticket, "release-health-owner");
      await runtime.reconcileHealthCommitNow();
    },
    flushHealthReports: async () => {
      live();
      need(!running, "release-busy");
      return runtime.flushHealthReports();
    },
    launch: (signal: AbortSignal) => {
      if (running || consumed)
        return Promise.reject(Error("release-fresh-realm-required"));
      const work = (async () => {
        live();
        need(!running && !consumed, "release-fresh-realm-required");
        need(!signal.aborted, "release-operation-cancelled");
        running = true;
        consumed = true;
        const abort = () => {
          requestRevoke("policy");
        };
        signal.addEventListener("abort", abort, { once: true });
        try {
          const admission = await native.status();
          live();
          need(
            !signal.aborted && !cancellationRequested,
            "release-operation-cancelled",
          );
          need(admission.phase === "valid", "release-native-admission-blocked");
          phase = "claiming";
          const selected = await runtime.beginLaunch();
          if (selected) ticket = selected.ticket;
          live();
          if (!selected) {
            phase = "empty";
            return null;
          }
          artifacts = Object.fromEntries(
            selected.combo.artifacts.map((a) => [
              a.manifest.moduleId,
              a.manifest.artifactId,
            ]),
          );
          need(
            !signal.aborted && !cancellationRequested,
            "release-operation-cancelled",
          );
          phase = "executing";
          const bound = selected.ticket;
          const result = await native.execute({ ticket: bound, scopeKey });
          live();
          need(
            !signal.aborted && !cancellationRequested,
            "release-operation-cancelled",
          );
          need(
            result.phase === "executed-unhealthy" &&
              result.realmId === bound.realmId &&
              result.releaseId === bound.releaseId &&
              result.generation === bound.generation,
            "release-execution-receipt",
          );
          phase = "executed-unhealthy";
          return Object.freeze({
            ticket: Object.freeze({
              ...bound,
              moduleIds: Object.freeze([...bound.moduleIds]),
            }),
            artifacts: Object.freeze({ ...artifacts }),
          });
        } catch (error) {
          if (ticket)
            await settle(cancellationRequested ? requestedReason : "failure");
          else if (cancellationRequested) await retireClaimedWithoutTicket();
          throw error;
        } finally {
          signal.removeEventListener("abort", abort);
          running = false;
        }
      })();
      flight = work;
      void work
        .finally(() => {
          if (flight === work) flight = undefined;
        })
        .catch(() => {});
      return work;
    },
    resource: async (
      moduleId: string,
      path: string,
      kind: "image" | "font",
    ) => {
      live();
      need(
        phase === "executed-unhealthy" &&
          ticket &&
          Object.hasOwn(artifacts, moduleId),
        "release-resource-owner",
      );
      const selected = ticket!;
      const result = await native.resource({
        ticketId: selected.id,
        releaseId: selected.releaseId,
        generation: selected.generation,
        moduleId,
        artifactId: artifacts[moduleId],
        path,
        kind,
      });
      live();
      need(
        ticket === selected && phase === "executed-unhealthy",
        "release-resource-retired",
      );
      return result;
    },
    retire: async (reason: "exit" | "failure" | "policy" = "exit") => {
      live();
      if (running) {
        requestRevoke(reason);
        await Promise.allSettled(flight ? [flight] : []);
      }
      if (ticket) await settle(reason);
    },
    dispose: () => {
      if (!disposal) {
        closed = true;
        requestRevoke("policy");
        disposal = (async () => {
          await Promise.allSettled(flight ? [flight] : []);
          try {
            if (ticket) await settle("policy");
            else await retireClaimedWithoutTicket();
          } finally {
            await context.dispose();
            phase = "disposed";
          }
        })();
      }
      return disposal;
    },
  });
}
