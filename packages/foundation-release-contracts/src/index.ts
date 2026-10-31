import { object, fail } from "./validation.ts";
export { ReleaseError } from "./validation.ts";

/** Pure release journal contracts shared by native Boot and release orchestration. */
export type LaunchTicket = {
  id: string;
  releaseId: string;
  generation: number;
  revision: number;
  realmId: string;
  moduleIds: string[];
};

export type PolicyCancellation = {
  scopeKey: string;
  releaseId: string;
  id: string;
  generation: number;
  bootId: string;
  status: "pending" | "acknowledged";
};

export type PolicyCancellationAuthority = {
  scopeKey: string;
  read(): Promise<PolicyCancellation | null>;
  ack(proof: PolicyCancellation): Promise<void>;
};

export type HealthCommit = {
  kind: "healthy";
  scopeKey: string;
  releaseId: string;
  id: string;
  generation: number;
  bootId: string;
  status: "pending" | "acknowledged";
};

export type HealthCommitAuthority = {
  scopeKey: string;
  prepare(ticket: LaunchTicket): Promise<void>;
  read(): Promise<HealthCommit | null>;
  ack(proof: HealthCommit): Promise<void>;
};

export function validateHealthCommit(value: HealthCommit): void {
  object(value, [
    "kind",
    "scopeKey",
    "releaseId",
    "id",
    "generation",
    "bootId",
    "status",
  ]);
  if (
    value.kind !== "healthy" ||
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
    fail("invalid-health-commit");
}

/** A native, durable outcome for one exact attempt. Never inferred from a
 * release's aggregate failure count or a caller's negative boolean. */
export type FailureCommit = Omit<HealthCommit, "kind"> & { kind: "failed" };
export type FailureCommitAuthority = {
  scopeKey: string;
  prepare(ticket: LaunchTicket): Promise<void>;
  read(): Promise<FailureCommit | null>;
  ack(proof: FailureCommit): Promise<void>;
};
export function validateFailureCommit(value: FailureCommit): void {
  object(value, [
    "kind",
    "scopeKey",
    "releaseId",
    "id",
    "generation",
    "bootId",
    "status",
  ]);
  if (value.kind !== "failed") fail("invalid-failure-commit");
  // Share only tuple syntax validation, never positive health authorization.
  validateHealthCommit({ ...value, kind: "healthy" });
}
