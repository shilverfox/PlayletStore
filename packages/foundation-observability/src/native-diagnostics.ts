import { validateDiagnostic, type NativeDiagnostic } from "./diagnostics.ts";
import {
  DiagnosticError,
  type Batch,
  type Context,
  type Sink,
} from "./index.ts";
import { utf8Bytes } from "./native-storage.ts";

export interface NativeDiagnosticsBridge {
  getStatus(): Promise<string>;
  readPending(limit: number): Promise<string>;
  acknowledge(reportId: string): Promise<string>;
  clear(): Promise<string>;
}
export type NativeDiagnosticReport = Readonly<{
  context: Readonly<Context>;
  diagnostic: NativeDiagnostic;
}>;
export type NativeDiagnosticsStatus = Readonly<{
  protocolVersion: 1;
  platform: "android" | "ios" | "harmony";
  enabled: boolean;
  sources: readonly Readonly<{
    source: string;
    available: boolean;
    reason?: string;
  }>[];
  association?: Readonly<{
    rejectedReason: "not-associated";
    rejectedCount: number;
  }>;
}>;
const invalid = (): never => {
  throw new DiagnosticError("invalid-native-diagnostics");
};
function object(value: unknown, keys: string[], optional: string[] = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const v = value as Record<string, unknown>;
  if (
    keys.some((k) => !Object.hasOwn(v, k)) ||
    Object.keys(v).some((k) => !keys.includes(k) && !optional.includes(k))
  )
    invalid();
  return v;
}
function decode(text: unknown, limit: number) {
  if (
    typeof text !== "string" ||
    text.length > limit ||
    utf8Bytes(text) > limit
  )
    invalid();
  let value: unknown;
  try {
    value = JSON.parse(text as string);
  } catch {
    return invalid();
  }
  return value;
}
function envelope(text: unknown, keys: string[], limit = 1048576) {
  const v = object(decode(text, limit), ["protocolVersion", ...keys]);
  if (v.protocolVersion !== 1) invalid();
  return v;
}
function parseReport(value: unknown): NativeDiagnosticReport {
  if (utf8Bytes(JSON.stringify(value)) > 16384) invalid();
  const report = object(value, ["context", "diagnostic"]);
  const context = object(report.context, [
    "appId",
    "hostVersion",
    "runtimeId",
    "releaseId",
    "buildId",
  ]);
  for (const field of Object.values(context))
    if (
      typeof field !== "string" ||
      field.length > 200 ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:@/-]*$/.test(field)
    )
      invalid();
  const diagnostic = validateDiagnostic(report.diagnostic);
  if (diagnostic.kind === "performance" || diagnostic.kind === "js-crash")
    return invalid();
  if (diagnostic.buildId !== context.buildId) invalid();
  return Object.freeze({
    context: Object.freeze({ ...context }) as Context,
    diagnostic,
  });
}

/** Native storage remains the durable outbox until the receiving service acknowledges.
 * Stable batch/entry IDs make a lost HTTP response safe to retry. Original build context
 * is used directly; an old crash is never attributed to the currently running binary.
 */
export function createNativeDiagnosticsTransport(options: {
  enabled?: boolean;
  binding: NativeDiagnosticsBridge;
  sink: Sink;
  operationTimeoutMs?: number;
}) {
  const timeout = options.operationTimeoutMs ?? 30000;
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 60000)
    throw new DiagnosticError("invalid-upload-timeout");
  let flight: Promise<{ sent: number; acknowledged: number }> | undefined;
  let producer: Promise<unknown> | undefined;
  let controller: AbortController | undefined;
  let disposed = false;
  let clearing: Promise<number> | undefined;
  function check(requireEnabled = true) {
    if (disposed) throw new DiagnosticError("disposed");
    if (clearing) throw new DiagnosticError("account-clearing");
    if (requireEnabled && options.enabled !== true)
      throw new DiagnosticError("native-diagnostics-disabled");
  }
  return {
    async getStatus(): Promise<NativeDiagnosticsStatus> {
      if (disposed) throw new DiagnosticError("disposed");
      // Platform status is diagnostic information, never authorization to enable capture.
      const status = object(
        decode(await options.binding.getStatus(), 16384),
        ["protocolVersion", "platform", "enabled", "sources"],
        ["association"],
      );
      if (
        status.protocolVersion !== 1 ||
        !["android", "ios", "harmony"].includes(status.platform as string) ||
        typeof status.enabled !== "boolean" ||
        !Array.isArray(status.sources) ||
        status.sources.length > 8
      )
        invalid();
      for (const source of status.sources as unknown[]) {
        const s = object(source, ["source", "available"], ["reason"]);
        if (
          typeof s.source !== "string" ||
          s.source.length > 64 ||
          !/^[a-z][a-z0-9-]*$/.test(s.source) ||
          typeof s.available !== "boolean" ||
          (s.reason !== undefined &&
            (typeof s.reason !== "string" ||
              s.reason.length > 64 ||
              !/^[a-z][a-z0-9-]*$/.test(s.reason)))
        )
          invalid();
      }
      if (status.association !== undefined) {
        const a = object(status.association, [
          "rejectedReason",
          "rejectedCount",
        ]);
        if (
          a.rejectedReason !== "not-associated" ||
          !Number.isSafeInteger(a.rejectedCount) ||
          (a.rejectedCount as number) < 0
        )
          invalid();
      }
      return status as NativeDiagnosticsStatus;
    },
    drain(limit = 32): Promise<{ sent: number; acknowledged: number }> {
      try {
        check();
        if (!Number.isInteger(limit) || limit < 1 || limit > 32) invalid();
      } catch (error) {
        return Promise.reject(error);
      }
      if (flight) return flight;
      if (producer)
        return Promise.reject(new DiagnosticError("upload-in-flight"));
      const abort = new AbortController();
      controller = abort;
      let timedOut = false;
      const aborted = () =>
        new DiagnosticError(timedOut ? "upload-timeout" : "disposed");
      let rejectAbort!: () => void;
      const interrupted = new Promise<never>((_, reject) => {
        rejectAbort = () => reject(aborted());
        abort.signal.addEventListener("abort", rejectAbort, { once: true });
      });
      const timer = setTimeout(() => {
        timedOut = true;
        abort.abort();
      }, timeout);
      const pending = (async () => {
        const v = envelope(await options.binding.readPending(limit), [
          "reports",
        ]);
        if (!Array.isArray(v.reports) || v.reports.length > limit) invalid();
        const reports = (v.reports as unknown[]).map(parseReport);
        if (
          new Set(reports.map((r) => r.diagnostic.reportId)).size !==
          reports.length
        )
          invalid();
        let sent = 0,
          acknowledged = 0;
        for (const { context, diagnostic } of reports) {
          if (abort.signal.aborted) throw aborted();
          const id = diagnostic.reportId;
          const batch: Batch = {
            schemaVersion: 1,
            id,
            entries: [
              {
                ...context,
                id,
                time: diagnostic.capturedAt ?? 0,
                level: "critical",
                event: "diagnostic.native",
                moduleId: diagnostic.moduleId,
                data: null,
                diagnostic,
              },
            ],
          };
          const result = await options.sink.send(batch, abort.signal);
          if (abort.signal.aborted) throw aborted();
          if (result?.ack !== id) throw new DiagnosticError("invalid-ack");
          sent++;
          const ack = envelope(
            await options.binding.acknowledge(diagnostic.reportId),
            ["acknowledged"],
            1024,
          );
          if (typeof ack.acknowledged !== "boolean") invalid();
          if (ack.acknowledged) acknowledged++;
        }
        return { sent, acknowledged };
      })();
      producer = pending;
      void pending
        .finally(() => {
          if (producer === pending) producer = undefined;
        })
        .catch(() => {});
      const result = Promise.race([pending, interrupted]);
      flight = result;
      void result
        .finally(() => {
          clearTimeout(timer);
          abort.signal.removeEventListener("abort", rejectAbort);
        })
        .catch(() => {});
      void result
        .finally(() => {
          if (flight === result) {
            flight = undefined;
            controller = undefined;
          }
        })
        .catch(() => {});
      return result;
    },
    clear(): Promise<number> {
      if (clearing) return clearing;
      try {
        check(false);
      } catch (error) {
        return Promise.reject(error);
      }
      controller?.abort();
      const pending = (async () => {
        // Drain must settle before a new drain may start; native clear also rotates its epoch.
        if (flight) await flight.catch(() => {});
        const result = envelope(
          await options.binding.clear(),
          ["cleared"],
          1024,
        );
        if (
          !Number.isInteger(result.cleared) ||
          (result.cleared as number) < 0 ||
          (result.cleared as number) > 32
        )
          invalid();
        return result.cleared as number;
      })();
      clearing = pending;
      void pending
        .finally(() => {
          if (clearing === pending) clearing = undefined;
        })
        .catch(() => {});
      return pending;
    },
    dispose() {
      disposed = true;
      controller?.abort();
    },
  };
}
