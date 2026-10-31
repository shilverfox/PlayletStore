import { canonicalJson } from "@foundation/module-runtime";
import { fail, object, type Scope } from "./validator.ts";
import { validateHealthCommit, type HealthCommit } from "./health-commit.ts";
import {
  validateFailureCommit,
  type FailureCommit,
} from "@foundation/release-contracts";
import type { ComboState } from "./index.ts";

export const HEALTH_OUTBOX_CAPACITY = 32;
export const COMBO_RECORD_CAPACITY = HEALTH_OUTBOX_CAPACITY + 4;
export type HealthEvent = {
  /** Absent in retained healthy-only queues; absence means healthy. */
  outcome?: "healthy" | "failed";
  launchId: string;
  releaseId: string;
  generation: number;
  platform: "android" | "ios" | "harmony";
  bootId: string;
  status: "awaiting-native" | "ready";
};
export type HealthOutbox = {
  scope: Scope;
  scopeKey: string;
  installationId: string;
  events: HealthEvent[];
};
export type HealthReport = Omit<HealthOutbox, "events"> & {
  event: HealthEvent;
};
export type HealthReportAck = { accepted: true; duplicate: boolean };
export type HealthReporting = {
  scope: Scope;
  installationId: string;
  /** Injection owns fresh credentials and transport. No credentials are stored. */
  send?: (report: HealthReport) => Promise<HealthReportAck>;
};
export function validateReportingContext(value: HealthReporting) {
  object(value, ["scope", "installationId"], ["send"]);
  object(value.scope, ["appId", "environment", "channel"]);
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.scope.appId) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.scope.channel) ||
    !["development", "staging", "production"].includes(
      value.scope.environment,
    ) ||
    typeof value.installationId !== "string" ||
    !value.installationId ||
    value.installationId.length > 128 ||
    /[\u0000-\u001f\u007f]/.test(value.installationId) ||
    (value.send !== undefined && typeof value.send !== "function")
  )
    fail("invalid-health-reporting-context");
}
export function validateHealthOutbox(state: ComboState, scope?: Scope) {
  if (!Object.hasOwn(state, "healthOutbox")) return;
  const outbox = state.healthOutbox!;
  object(outbox, ["scope", "scopeKey", "installationId", "events"]);
  validateReportingContext({
    scope: outbox.scope,
    installationId: outbox.installationId,
  });
  if (
    !/^[a-f0-9]{64}$/.test(outbox.scopeKey) ||
    (scope && canonicalJson(scope) !== canonicalJson(outbox.scope)) ||
    !Array.isArray(outbox.events) ||
    outbox.events.length > HEALTH_OUTBOX_CAPACITY
  )
    fail("invalid-health-outbox");
  const launches = new Set<string>();
  for (const event of outbox.events) {
    object(
      event,
      ["launchId", "releaseId", "generation", "platform", "bootId", "status"],
      ["outcome"],
    );
    if (
      Object.hasOwn(event, "outcome") &&
      !["healthy", "failed"].includes(event.outcome!)
    )
      fail("invalid-health-outbox-event");
    const eventProof = {
      kind: event.outcome === "failed" ? "failed" : "healthy",
      scopeKey: outbox.scopeKey,
      releaseId: event.releaseId,
      id: event.launchId,
      generation: event.generation,
      bootId: event.bootId,
      status: "pending" as const,
    };
    if (event.outcome === "failed")
      validateFailureCommit({ ...eventProof, kind: "failed" });
    else validateHealthCommit({ ...eventProof, kind: "healthy" });
    const marker =
      event.outcome === "failed" ? state.failureCommit : state.healthCommit;
    const combo = state.records[event.releaseId];
    if (
      launches.has(event.launchId) ||
      !["awaiting-native", "ready"].includes(event.status) ||
      !["android", "ios", "harmony"].includes(event.platform) ||
      !combo ||
      combo.platform !== event.platform ||
      combo.appId !== outbox.scope.appId ||
      combo.environment !== outbox.scope.environment ||
      combo.channel !== outbox.scope.channel ||
      event.generation > state.maxGeneration ||
      event.generation > combo.generation
    )
      fail("invalid-health-outbox-event");
    launches.add(event.launchId);
    if (
      event.status === "awaiting-native" &&
      (!marker ||
        !sameEvent(event, marker, combo.platform) ||
        outbox.scopeKey !== marker.scopeKey)
    )
      fail("health-outbox-native-proof-missing");
    if (
      event.status === "ready" &&
      (state.healthCommit?.id === event.launchId ||
        state.failureCommit?.id === event.launchId)
    )
      fail("health-outbox-native-ack-pending");
  }
}
export function sameEvent(
  event: HealthEvent,
  proof: HealthCommit | FailureCommit,
  platform: string,
) {
  return (
    (event.outcome ?? "healthy") === proof.kind &&
    event.launchId === proof.id &&
    event.releaseId === proof.releaseId &&
    event.generation === proof.generation &&
    event.bootId === proof.bootId &&
    event.platform === platform
  );
}
export function validateHealthReportAck(
  value: unknown,
): asserts value is HealthReportAck {
  object(value, ["accepted", "duplicate"]);
  const ack = value as HealthReportAck;
  if (ack.accepted !== true || typeof ack.duplicate !== "boolean")
    fail("health-report-not-acknowledged");
}

/** HTTPS by default; loopback HTTP is an explicit test/internal-host option. */
export function createHttpHealthReporter(options: {
  origin: string;
  credentialProvider: (context: {
    scope: Scope;
    installationId: string;
  }) => Promise<string | null>;
  allowLoopbackHttp?: boolean;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}): NonNullable<HealthReporting["send"]> {
  const origin = new URL(options.origin),
    timeout = options.timeoutMs ?? 15000;
  if (
    origin.origin !== options.origin ||
    origin.username ||
    origin.password ||
    (origin.protocol !== "https:" &&
      !(
        options.allowLoopbackHttp &&
        origin.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)
      )) ||
    typeof options.credentialProvider !== "function" ||
    !Number.isSafeInteger(timeout) ||
    timeout < 1 ||
    timeout > 60000
  )
    fail("invalid-health-report-transport");
  const transport = options.fetch ?? globalThis.fetch;
  if (typeof transport !== "function") fail("health-report-transport-missing");
  return async (report) => {
    validateReportingContext({
      scope: report.scope,
      installationId: report.installationId,
    });
    if (report.event.status !== "ready")
      fail("health-outbox-native-ack-pending");
    const token = await options.credentialProvider({
      scope: { ...report.scope },
      installationId: report.installationId,
    });
    if (typeof token !== "string" || !token || /[\r\n]/.test(token))
      fail("health-report-credential-unavailable");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await transport(
        `${origin.origin}/v1/apps/${report.scope.appId}/environments/${report.scope.environment}/health`,
        {
          method: "POST",
          redirect: "error",
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            channel: report.scope.channel,
            releaseId: report.event.releaseId,
            platform: report.event.platform,
            generation: report.event.generation,
            installationId: report.installationId,
            launchId: report.event.launchId,
            outcome: report.event.outcome ?? "healthy",
          }),
        },
      );
      if (response.status !== 200) {
        await response.body?.cancel();
        fail("health-report-http-rejected");
      }
      const reader = response.body?.getReader();
      if (!reader) fail("health-report-invalid-response");
      const parts: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 4096) fail("health-report-response-too-large");
          parts.push(value);
        }
      } finally {
        await reader.cancel();
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const part of parts) {
        bytes.set(part, offset);
        offset += part.byteLength;
      }
      // The exact ACK protocol consists entirely of ASCII keys/booleans. Avoid
      // relying on a TextDecoder global that may be absent in a mobile realm.
      if (bytes.some((byte) => byte > 127))
        fail("health-report-invalid-response");
      const result: unknown = JSON.parse(String.fromCharCode(...bytes));
      validateHealthReportAck(result);
      return result;
    } finally {
      clearTimeout(timer);
    }
  };
}
