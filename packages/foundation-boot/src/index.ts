import {
  validateFailureCommit,
  type FailureCommit,
  type FailureCommitAuthority,
  validateHealthCommit,
  type HealthCommit,
  type HealthCommitAuthority,
} from "@foundation/release-contracts";
import type {
  PolicyCancellation,
  PolicyCancellationAuthority,
} from "@foundation/release-contracts";
export type BootState = {
  schemaVersion: 1;
  revision: number;
  bootId: string;
  hostFailures: number;
  hostPending: boolean;
  recoveryRequired: boolean;
  blockedReleaseIds: string[];
  reason: "normal" | "incomplete-startup" | "storage-unavailable";
};
export type ReleaseAttempt = {
  releaseId: string;
  id: string;
  generation: number;
};
export interface NativeBootBinding {
  prepareReleaseHealth?(
    bootId: string,
    releaseId: string,
    id: string,
    generation: number,
    scopeKey: string,
  ): Promise<BootState>;
  getReleaseHealth?(bootId: string, scopeKey: string): Promise<unknown>;
  ackReleaseHealth?(
    bootId: string,
    scopeKey: string,
    releaseId: string,
    id: string,
    generation: number,
    originBootId: string,
  ): Promise<BootState>;
  prepareReleaseFailure?(
    bootId: string,
    releaseId: string,
    id: string,
    generation: number,
    scopeKey: string,
  ): Promise<BootState>;
  getReleaseFailure?(bootId: string, scopeKey: string): Promise<unknown>;
  ackReleaseFailure?(
    bootId: string,
    scopeKey: string,
    releaseId: string,
    id: string,
    generation: number,
    originBootId: string,
  ): Promise<BootState>;
  getState(): Promise<BootState>;
  markHostReady(bootId: string): Promise<BootState>;
  beginRelease(
    bootId: string,
    releaseId: string,
    launchId: string,
    generation: number,
  ): Promise<BootState>;
  beginReleaseScoped?(
    bootId: string,
    releaseId: string,
    id: string,
    generation: number,
    scopeKey: string,
  ): Promise<BootState>;
  getPolicyCancellation?(bootId: string, scopeKey: string): Promise<unknown>;
  ackPolicyCancellation?(
    bootId: string,
    scopeKey: string,
    releaseId: string,
    id: string,
    generation: number,
    originBootId: string,
  ): Promise<BootState>;
  cancelRelease?(
    bootId: string,
    releaseId: string,
    launchId: string,
    generation: number,
  ): Promise<BootState>;
  markRelease(
    bootId: string,
    releaseId: string,
    launchId: string,
    generation: number,
    healthy: boolean,
  ): Promise<BootState>;
}
export class BootError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`Foundation boot ${code}`);
    this.code = code;
  }
}
function state(value: BootState): BootState {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join("|") !==
      [
        "schemaVersion",
        "revision",
        "bootId",
        "hostFailures",
        "hostPending",
        "recoveryRequired",
        "blockedReleaseIds",
        "reason",
      ]
        .sort()
        .join("|") ||
    value.schemaVersion !== 1 ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    typeof value.bootId !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.bootId) ||
    !Number.isSafeInteger(value.hostFailures) ||
    value.hostFailures < 0 ||
    value.hostFailures > 100 ||
    typeof value.hostPending !== "boolean" ||
    typeof value.recoveryRequired !== "boolean" ||
    !["normal", "incomplete-startup", "storage-unavailable"].includes(
      value.reason,
    ) ||
    !Array.isArray(value.blockedReleaseIds) ||
    value.blockedReleaseIds.length > 16 ||
    new Set(value.blockedReleaseIds).size !== value.blockedReleaseIds.length ||
    value.blockedReleaseIds.some((id) => !/^r-[a-f0-9]{64}$/.test(id))
  )
    throw new BootError("invalid-native-state");
  if (
    (value.hostFailures >= 3 || value.reason === "storage-unavailable") !==
      value.recoveryRequired ||
    (value.recoveryRequired && value.hostPending)
  )
    throw new BootError("invalid-native-state");
  return Object.freeze({
    ...value,
    blockedReleaseIds: [...value.blockedReleaseIds],
  });
}
function attempt(value: ReleaseAttempt) {
  if (
    !value ||
    !/^r-[a-f0-9]{64}$/.test(value.releaseId) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.id) ||
    !Number.isSafeInteger(value.generation) ||
    value.generation < 1
  )
    throw new BootError("invalid-attempt");
}
/** Native ledger is the authority. No JS storage/count fallback on failure. */
export function createNativeBoot(binding: NativeBootBinding) {
  if (
    !binding ||
    ["getState", "markHostReady", "beginRelease", "markRelease"].some(
      (key) => typeof binding[key as keyof NativeBootBinding] !== "function",
    )
  )
    throw new BootError("capability-unavailable");
  let bootId: string | undefined;
  const call = async (work: () => Promise<BootState>) => {
    let result: BootState;
    try {
      result = await work();
    } catch {
      throw new BootError("native-unavailable");
    }
    return state(result);
  };
  const identity = () => {
    if (!bootId) throw new BootError("not-attached");
    return bootId;
  };
  const same = (next: BootState) => {
    if (next.bootId !== identity()) throw new BootError("stale-boot");
    return next;
  };
  return {
    attach: async () => {
      const value = await call(() => binding.getState());
      if (bootId && bootId !== value.bootId) throw new BootError("stale-boot");
      bootId = value.bootId;
      return value;
    },
    markHostReady: async () => {
      const id = identity();
      const value = same(await call(() => binding.markHostReady(id)));
      if (
        value.hostFailures !== 0 ||
        value.hostPending ||
        value.recoveryRequired
      )
        throw new BootError("host-not-healthy");
      return value;
    },
    beginRelease: async (ticket: ReleaseAttempt) => {
      attempt(ticket);
      const id = identity();
      const value = same(
        await call(() =>
          binding.beginRelease(
            id,
            ticket.releaseId,
            ticket.id,
            ticket.generation,
          ),
        ),
      );
      if (
        value.recoveryRequired ||
        value.blockedReleaseIds.includes(ticket.releaseId)
      )
        throw new BootError("release-blocked");
      return value;
    },
    healthAuthority: (scopeKey: string): HealthCommitAuthority => {
      if (
        !/^[a-f0-9]{64}$/.test(scopeKey) ||
        !binding.prepareReleaseHealth ||
        !binding.getReleaseHealth ||
        !binding.ackReleaseHealth
      )
        throw new BootError("capability-unavailable");
      const read = async (): Promise<HealthCommit | null> => {
        let raw: unknown;
        try {
          raw = await binding.getReleaseHealth!(identity(), scopeKey);
        } catch {
          throw new BootError("native-unavailable");
        }
        if (raw === null) return null;
        const proof = raw as HealthCommit;
        try {
          validateHealthCommit(proof);
        } catch {
          throw new BootError("invalid-native-state");
        }
        if (proof.scopeKey !== scopeKey)
          throw new BootError("invalid-native-state");
        return Object.freeze({ ...proof });
      };
      return {
        scopeKey,
        read,
        prepare: async (ticket) => {
          attempt(ticket);
          same(
            await call(() =>
              binding.prepareReleaseHealth!(
                identity(),
                ticket.releaseId,
                ticket.id,
                ticket.generation,
                scopeKey,
              ),
            ),
          );
          const prepared = await read();
          if (
            !prepared ||
            prepared.bootId !== identity() ||
            prepared.id !== ticket.id ||
            prepared.releaseId !== ticket.releaseId ||
            prepared.generation !== ticket.generation
          )
            throw new BootError("invalid-native-state");
        },
        ack: async (proof) => {
          validateHealthCommit(proof);
          if (proof.scopeKey !== scopeKey)
            throw new BootError("invalid-attempt");
          same(
            await call(() =>
              binding.ackReleaseHealth!(
                identity(),
                scopeKey,
                proof.releaseId,
                proof.id,
                proof.generation,
                proof.bootId,
              ),
            ),
          );
          const acknowledged = await read();
          if (
            !acknowledged ||
            acknowledged.status !== "acknowledged" ||
            Object.entries(proof).some(
              ([key, value]) =>
                key !== "status" &&
                acknowledged[key as keyof HealthCommit] !== value,
            )
          )
            throw new BootError("invalid-native-state");
        },
      };
    },
    failureAuthority: (scopeKey: string): FailureCommitAuthority => {
      if (
        !/^[a-f0-9]{64}$/.test(scopeKey) ||
        !binding.prepareReleaseFailure ||
        !binding.getReleaseFailure ||
        !binding.ackReleaseFailure
      )
        throw new BootError("capability-unavailable");
      const read = async (): Promise<FailureCommit | null> => {
        let raw: unknown;
        try {
          raw = await binding.getReleaseFailure!(identity(), scopeKey);
        } catch {
          throw new BootError("native-unavailable");
        }
        if (raw === null) return null;
        const proof = raw as FailureCommit;
        try {
          validateFailureCommit(proof);
        } catch {
          throw new BootError("invalid-native-state");
        }
        if (proof.scopeKey !== scopeKey)
          throw new BootError("invalid-native-state");
        return Object.freeze({ ...proof });
      };
      return {
        scopeKey,
        read,
        prepare: async (ticket) => {
          attempt(ticket);
          same(
            await call(() =>
              binding.prepareReleaseFailure!(
                identity(),
                ticket.releaseId,
                ticket.id,
                ticket.generation,
                scopeKey,
              ),
            ),
          );
          const prepared = await read();
          if (
            !prepared ||
            prepared.bootId !== identity() ||
            prepared.id !== ticket.id ||
            prepared.releaseId !== ticket.releaseId ||
            prepared.generation !== ticket.generation
          )
            throw new BootError("invalid-native-state");
        },
        ack: async (proof) => {
          validateFailureCommit(proof);
          if (proof.scopeKey !== scopeKey)
            throw new BootError("invalid-attempt");
          same(
            await call(() =>
              binding.ackReleaseFailure!(
                identity(),
                scopeKey,
                proof.releaseId,
                proof.id,
                proof.generation,
                proof.bootId,
              ),
            ),
          );
          const acknowledged = await read();
          if (
            !acknowledged ||
            acknowledged.status !== "acknowledged" ||
            Object.entries(proof).some(
              ([key, value]) =>
                key !== "status" &&
                acknowledged[key as keyof FailureCommit] !== value,
            )
          )
            throw new BootError("invalid-native-state");
        },
      };
    },
    policyAuthority: (scopeKey: string): PolicyCancellationAuthority => {
      if (
        !/^[a-f0-9]{64}$/.test(scopeKey) ||
        !binding.beginReleaseScoped ||
        !binding.getPolicyCancellation ||
        !binding.ackPolicyCancellation ||
        !binding.cancelRelease
      )
        throw new BootError("capability-unavailable");
      return {
        scopeKey,
        read: async () => {
          let raw: unknown;
          try {
            raw = await binding.getPolicyCancellation!(identity(), scopeKey);
          } catch {
            throw new BootError("native-unavailable");
          }
          if (raw === null) return null;
          const proof = raw as PolicyCancellation;
          if (
            !proof ||
            typeof proof !== "object" ||
            Array.isArray(proof) ||
            Object.keys(proof).sort().join("|") !==
              ["scopeKey", "releaseId", "id", "generation", "bootId", "status"]
                .sort()
                .join("|") ||
            proof.scopeKey !== scopeKey ||
            !["pending", "acknowledged"].includes(proof.status) ||
            typeof proof.bootId !== "string" ||
            !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(proof.bootId)
          )
            throw new BootError("invalid-native-state");
          attempt(proof);
          return Object.freeze({ ...proof });
        },
        ack: async (proof) => {
          attempt(proof);
          if (proof.scopeKey !== scopeKey)
            throw new BootError("invalid-attempt");
          same(
            await call(() =>
              binding.ackPolicyCancellation!(
                identity(),
                scopeKey,
                proof.releaseId,
                proof.id,
                proof.generation,
                proof.bootId,
              ),
            ),
          );
        },
      };
    },
    beginReleaseScoped: async (ticket: ReleaseAttempt, scopeKey: string) => {
      attempt(ticket);
      if (
        !/^[a-f0-9]{64}$/.test(scopeKey) ||
        !binding.beginReleaseScoped ||
        !binding.getPolicyCancellation ||
        !binding.ackPolicyCancellation ||
        !binding.cancelRelease
      )
        throw new BootError("capability-unavailable");
      const value = same(
        await call(() =>
          binding.beginReleaseScoped!(
            identity(),
            ticket.releaseId,
            ticket.id,
            ticket.generation,
            scopeKey,
          ),
        ),
      );
      if (
        value.recoveryRequired ||
        value.blockedReleaseIds.includes(ticket.releaseId)
      )
        throw new BootError("release-blocked");
      return value;
    },
    cancelRelease: async (ticket: ReleaseAttempt) => {
      attempt(ticket);
      const id = identity();
      if (typeof binding.cancelRelease !== "function")
        throw new BootError("capability-unavailable");
      return same(
        await call(() =>
          binding.cancelRelease!(
            id,
            ticket.releaseId,
            ticket.id,
            ticket.generation,
          ),
        ),
      );
    },
    markRelease: async (ticket: ReleaseAttempt, healthy: boolean) => {
      attempt(ticket);
      if (typeof healthy !== "boolean") throw new BootError("invalid-outcome");
      const id = identity();
      return same(
        await call(() =>
          binding.markRelease(
            id,
            ticket.releaseId,
            ticket.id,
            ticket.generation,
            healthy,
          ),
        ),
      );
    },
  };
}
