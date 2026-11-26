import { redactSensitiveFields } from "./index.ts";
import type { OtlpKeyValue } from "./metrics.ts";

export type W3CTraceparent = {
  version: string;
  traceId: string;
  spanId: string;
  flags: string;
  sampled: boolean;
  raw: string;
};

export type BreadcrumbLevel = "debug" | "info" | "warn" | "error";

export type BreadcrumbInput = {
  category: string;
  message: string;
  data?: Record<string, unknown>;
  level?: BreadcrumbLevel;
  timestamp?: number;
};

export type BreadcrumbEntry = {
  category: string;
  message: string;
  data?: Record<string, unknown>;
  level: BreadcrumbLevel;
  timestamp: number;
  sessionEpoch: number;
};

export type CrashKind =
  | "js_exception"
  | "native_crash"
  | "anr"
  | "harmony_freeze";

export type CrashPlatform = "ios" | "android" | "harmony" | "web" | "unknown";

export type CrashEnvelopeInput = {
  kind: CrashKind;
  platform: CrashPlatform;
  sessionEpoch: number;
  traceparent?: string;
  signal?: string | null;
  message?: string;
  stack?: string;
  breadcrumbs?: BreadcrumbEntry[];
  metadata?: Record<string, unknown>;
  timestampMs?: number;
};

export type CrashEnvelope = {
  kind: CrashKind;
  platform: CrashPlatform;
  sessionEpoch: number;
  traceparent: string;
  signal: string | null;
  message: string;
  stack: string;
  breadcrumbs: BreadcrumbEntry[];
  scrubbedMetadata: Record<string, unknown>;
  timestampMs: number;
};

export type OtlpLogRecord = {
  timeUnixNano: string;
  severityNumber: number;
  severityText: string;
  traceId: string;
  spanId: string;
  flags: number;
  body: { stringValue: string };
  attributes: OtlpKeyValue[];
};

export type OtlpLogsPayload = {
  resourceLogs: Array<{
    resource: {
      attributes: OtlpKeyValue[];
    };
    scopeLogs: Array<{
      scope: {
        name: string;
        version: string;
      };
      logRecords: OtlpLogRecord[];
    }>;
  }>;
};

export type FrameClassification = "normal" | "jank" | "frozen";

export type FrameJankSummary = {
  totalFrames: number;
  normalFrames: number;
  jankFrames: number;
  frozenFrames: number;
  estimatedFps: number;
  jankRatePercent: number;
  maxStallMs: number;
  averageFrameMs: number;
};

const TRACEPARENT_REGEX =
  /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ZERO_TRACE_ID = "0".repeat(32);
const ZERO_SPAN_ID = "0".repeat(16);

const INLINE_SECRET_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /\b(?:at|rt)_[A-Za-z0-9._-]+\b/gi,
  /((?:password|passwd|pwd|token|secret|api[_-]?key|authorization|cookie|credential)\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}\]]+)/gi,
];

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.getRandomValues === "function"
  ) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

function nonZeroRandomHex(byteLength: number, zeroValue: string): string {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = randomHex(byteLength);
    if (candidate !== zeroValue) {
      return candidate;
    }
  }
  return zeroValue.slice(0, -1) + "1";
}

/**
 * Generates a W3C Trace Context Level 1 `traceparent` header:
 * `00-<32hex-traceId>-<16hex-spanId>-<01|00>`.
 */
export function createTraceparent(sampled = true): string {
  const traceId = nonZeroRandomHex(16, ZERO_TRACE_ID);
  const spanId = nonZeroRandomHex(8, ZERO_SPAN_ID);
  const flags = sampled ? "01" : "00";
  return `00-${traceId}-${spanId}-${flags}`;
}

/**
 * Parses and validates a W3C `traceparent` header.
 * Returns `null` for malformed headers, version `ff`, or all-zero trace/span IDs.
 */
export function parseTraceparent(header: string): W3CTraceparent | null {
  if (typeof header !== "string") {
    return null;
  }
  const trimmed = header.trim();
  const match = TRACEPARENT_REGEX.exec(trimmed);
  if (!match) {
    return null;
  }
  const version = match[1]!;
  const traceId = match[2]!;
  const spanId = match[3]!;
  const flags = match[4]!;
  if (
    version === "ff" ||
    traceId === ZERO_TRACE_ID ||
    spanId === ZERO_SPAN_ID
  ) {
    return null;
  }
  const flagsInt = Number.parseInt(flags, 16);
  return {
    version,
    traceId,
    spanId,
    flags,
    sampled: (flagsInt & 0x01) === 1,
    raw: trimmed,
  };
}

/**
 * Scrubs inline secret patterns (Bearer tokens, at_/rt_ tokens, key=value secrets)
 * from free-form strings such as messages and stack traces.
 */
export function scrubInlineSecrets(text: string): string {
  let result = text;
  result = result.replace(INLINE_SECRET_PATTERNS[0]!, "Bearer [REDACTED]");
  result = result.replace(INLINE_SECRET_PATTERNS[1]!, "[REDACTED]");
  result = result.replace(INLINE_SECRET_PATTERNS[2]!, "$1[REDACTED]");
  return result;
}

function deepScrubValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return scrubInlineSecrets(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 128).map((item) => deepScrubValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = deepScrubValue(v, depth + 1);
    }
    return out;
  }
  return "[REDACTED]";
}

function scrubRecord(
  input?: Record<string, unknown>,
): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return {};
  }
  const keyRedacted = redactSensitiveFields(input);
  const fullyScrubbed = deepScrubValue(keyRedacted);
  if (
    !fullyScrubbed ||
    typeof fullyScrubbed !== "object" ||
    Array.isArray(fullyScrubbed)
  ) {
    return {};
  }
  return fullyScrubbed as Record<string, unknown>;
}

function toOtlpAttributes(attrs: Record<string, unknown>): OtlpKeyValue[] {
  const scrubbed = scrubRecord(attrs);
  const out: OtlpKeyValue[] = [];
  for (const [key, value] of Object.entries(scrubbed)) {
    if (value === undefined || value === null) {
      continue;
    }
    if (typeof value === "boolean") {
      out.push({ key, value: { boolValue: value } });
    } else if (typeof value === "number" && Number.isFinite(value)) {
      if (Number.isInteger(value)) {
        out.push({ key, value: { intValue: String(value) } });
      } else {
        out.push({ key, value: { doubleValue: value } });
      }
    } else if (typeof value === "string") {
      out.push({ key, value: { stringValue: value } });
    } else {
      out.push({ key, value: { stringValue: JSON.stringify(value) } });
    }
  }
  return out;
}

/**
 * Fixed-capacity breadcrumb ring buffer with automatic secret redaction
 * and strict cross-account isolation via `clearForUserSwitch()`.
 */
export class BreadcrumbRingBuffer {
  private readonly maxSize: number;
  private entries: BreadcrumbEntry[] = [];
  private currentEpoch: number;

  constructor(maxSize = 50, sessionEpoch = 0) {
    this.maxSize =
      Number.isSafeInteger(maxSize) && maxSize > 0 ? maxSize : 50;
    this.currentEpoch =
      Number.isSafeInteger(sessionEpoch) && sessionEpoch >= 0
        ? sessionEpoch
        : 0;
  }

  get capacity(): number {
    return this.maxSize;
  }

  get size(): number {
    return this.entries.length;
  }

  get sessionEpoch(): number {
    return this.currentEpoch;
  }

  add(input: BreadcrumbInput): BreadcrumbEntry {
    const entry: BreadcrumbEntry = {
      category: scrubInlineSecrets(String(input.category ?? "general")),
      message: scrubInlineSecrets(String(input.message ?? "")),
      level: input.level ?? "info",
      timestamp:
        typeof input.timestamp === "number" && Number.isFinite(input.timestamp)
          ? input.timestamp
          : Date.now(),
      sessionEpoch: this.currentEpoch,
      ...(input.data !== undefined ? { data: scrubRecord(input.data) } : {}),
    };

    if (this.entries.length >= this.maxSize) {
      this.entries.splice(0, this.entries.length - this.maxSize + 1);
    }
    this.entries.push(entry);
    return JSON.parse(JSON.stringify(entry)) as BreadcrumbEntry;
  }

  snapshot(): BreadcrumbEntry[] {
    return JSON.parse(JSON.stringify(this.entries)) as BreadcrumbEntry[];
  }

  list(): BreadcrumbEntry[] {
    return this.snapshot();
  }

  clear(): void {
    this.entries = [];
  }

  /**
   * Wipes all previous user breadcrumbs and advances sessionEpoch so zero
   * cross-account crash context can leak across account switches.
   */
  clearForUserSwitch(nextEpoch?: number): void {
    this.entries = [];
    if (
      typeof nextEpoch === "number" &&
      Number.isSafeInteger(nextEpoch) &&
      nextEpoch >= 0
    ) {
      this.currentEpoch = nextEpoch;
    } else {
      this.currentEpoch += 1;
    }
  }
}

export type CrashAndAnrReporterOptions = {
  serviceName?: string;
  breadcrumbs?: BreadcrumbRingBuffer;
};

/**
 * Builds scrubbed crash / ANR / HarmonyOS freeze envelopes and formats
 * OTLP `/v1/logs` payloads guaranteed free of plaintext tokens or passwords.
 */
export class CrashAndAnrReporter {
  private readonly serviceName: string;
  private readonly breadcrumbs?: BreadcrumbRingBuffer;

  constructor(options: CrashAndAnrReporterOptions = {}) {
    this.serviceName = options.serviceName ?? "playlet-store";
    this.breadcrumbs = options.breadcrumbs;
  }

  buildEnvelope(input: CrashEnvelopeInput): CrashEnvelope {
    const parsedTrace = input.traceparent
      ? parseTraceparent(input.traceparent)
      : null;
    const traceparent = parsedTrace
      ? parsedTrace.raw
      : createTraceparent(true);

    const rawBreadcrumbs =
      input.breadcrumbs ?? this.breadcrumbs?.snapshot() ?? [];
    const scrubbedBreadcrumbs: BreadcrumbEntry[] = rawBreadcrumbs.map((b) => ({
      category: scrubInlineSecrets(String(b.category ?? "general")),
      message: scrubInlineSecrets(String(b.message ?? "")),
      level: b.level ?? "info",
      timestamp:
        typeof b.timestamp === "number" && Number.isFinite(b.timestamp)
          ? b.timestamp
          : Date.now(),
      sessionEpoch:
        typeof b.sessionEpoch === "number" && Number.isSafeInteger(b.sessionEpoch)
          ? b.sessionEpoch
          : input.sessionEpoch,
      ...(b.data !== undefined ? { data: scrubRecord(b.data) } : {}),
    }));

    return {
      kind: input.kind,
      platform: input.platform,
      sessionEpoch: input.sessionEpoch,
      traceparent,
      signal: input.signal ?? null,
      message: scrubInlineSecrets(String(input.message ?? "")),
      stack: scrubInlineSecrets(String(input.stack ?? "")),
      breadcrumbs: scrubbedBreadcrumbs,
      scrubbedMetadata: scrubRecord(input.metadata),
      timestampMs:
        typeof input.timestampMs === "number" &&
        Number.isFinite(input.timestampMs)
          ? input.timestampMs
          : Date.now(),
    };
  }

  formatOtlpLogsPayload(
    envelope: CrashEnvelope,
    extraResourceAttrs?: Record<string, unknown>,
  ): OtlpLogsPayload {
    const parsed =
      parseTraceparent(envelope.traceparent) ??
      parseTraceparent(createTraceparent(true))!;
    const isFatal =
      envelope.kind === "native_crash" || envelope.kind === "js_exception";
    const severityNumber = isFatal ? 21 : 17; // FATAL=21, ERROR=17
    const severityText = isFatal ? "FATAL" : "ERROR";
    const timeUnixNano = `${Math.trunc(envelope.timestampMs)}000000`;

    const resourceAttrs = toOtlpAttributes({
      "service.name": this.serviceName,
      "os.type": envelope.platform,
      ...(extraResourceAttrs ?? {}),
    });

    const recordAttrs = toOtlpAttributes({
      "crash.kind": envelope.kind,
      "crash.platform": envelope.platform,
      "crash.session_epoch": envelope.sessionEpoch,
      "crash.traceparent": envelope.traceparent,
      "crash.signal": envelope.signal ?? "NONE",
      "crash.stack": envelope.stack,
      "crash.breadcrumb_count": envelope.breadcrumbs.length,
      "crash.breadcrumbs": JSON.stringify(envelope.breadcrumbs),
      "crash.metadata": JSON.stringify(envelope.scrubbedMetadata),
    });

    return {
      resourceLogs: [
        {
          resource: {
            attributes: resourceAttrs,
          },
          scopeLogs: [
            {
              scope: {
                name: "@foundation/observability.crash-apm",
                version: "0.1.0",
              },
              logRecords: [
                {
                  timeUnixNano,
                  severityNumber,
                  severityText,
                  traceId: parsed.traceId,
                  spanId: parsed.spanId,
                  flags: parsed.sampled ? 1 : 0,
                  body: {
                    stringValue:
                      envelope.message ||
                      `${envelope.kind}:${envelope.signal ?? "unknown"}`,
                  },
                  attributes: recordAttrs,
                },
              ],
            },
          ],
        },
      ],
    };
  }

  buildOtlpCrashPayload(
    input: CrashEnvelopeInput,
    extraResourceAttrs?: Record<string, unknown>,
  ): { envelope: CrashEnvelope; payload: OtlpLogsPayload } {
    const envelope = this.buildEnvelope(input);
    const payload = this.formatOtlpLogsPayload(envelope, extraResourceAttrs);
    return { envelope, payload };
  }

  clearForUserSwitch(nextEpoch?: number): void {
    this.breadcrumbs?.clearForUserSwitch(nextEpoch);
  }
}

export const FRAME_NORMAL_MAX_MS = 16.7;
export const FRAME_JANK_THRESHOLD_MS = 33.4;
export const FRAME_FROZEN_THRESHOLD_MS = 700;

/**
 * System APM frame-jank and JS event-loop stall monitor.
 * Classifies frame durations into:
 * - `normal` (< 16.7ms, and sub-jank <= 33.4ms)
 * - `jank` (> 33.4ms and <= 700ms)
 * - `frozen` (> 700ms)
 */
export class FrameJankMonitor {
  private totalFrames = 0;
  private normalFrames = 0;
  private jankFrames = 0;
  private frozenFrames = 0;
  private totalDurationMs = 0;
  private maxStallMs = 0;

  recordFrameDurationMs(ms: number): FrameClassification {
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) {
      return "normal";
    }
    this.totalFrames += 1;
    this.totalDurationMs += ms;
    if (ms > this.maxStallMs) {
      this.maxStallMs = ms;
    }

    if (ms > FRAME_FROZEN_THRESHOLD_MS) {
      this.frozenFrames += 1;
      return "frozen";
    }
    if (ms > FRAME_JANK_THRESHOLD_MS) {
      this.jankFrames += 1;
      return "jank";
    }
    this.normalFrames += 1;
    return "normal";
  }

  getSummary(): FrameJankSummary {
    const averageFrameMs =
      this.totalFrames > 0 ? this.totalDurationMs / this.totalFrames : 0;
    const estimatedFps =
      averageFrameMs > 0
        ? Number(Math.min(120, 1000 / averageFrameMs).toFixed(2))
        : 0;
    const jankyCount = this.jankFrames + this.frozenFrames;
    const jankRatePercent =
      this.totalFrames > 0
        ? Number(((jankyCount / this.totalFrames) * 100).toFixed(2))
        : 0;

    return {
      totalFrames: this.totalFrames,
      normalFrames: this.normalFrames,
      jankFrames: this.jankFrames,
      frozenFrames: this.frozenFrames,
      estimatedFps,
      jankRatePercent,
      maxStallMs: this.maxStallMs,
      averageFrameMs: Number(averageFrameMs.toFixed(2)),
    };
  }

  reset(): void {
    this.totalFrames = 0;
    this.normalFrames = 0;
    this.jankFrames = 0;
    this.frozenFrames = 0;
    this.totalDurationMs = 0;
    this.maxStallMs = 0;
  }
}
