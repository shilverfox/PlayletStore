import { redactSensitiveFields } from "./index.ts";

export type PerformanceMetricsSummary = {
  ttiMs: number | null;
  ttffMs: number | null;
  ttffSamples: number;
  apiSampleCount: number;
  apiP50Ms: number;
  apiP95Ms: number;
  apiP99Ms: number;
  maxApiMs: number;
};

export type OtlpAttributeValue =
  | { stringValue: string }
  | { intValue: string }
  | { doubleValue: number }
  | { boolValue: boolean };

export type OtlpKeyValue = {
  key: string;
  value: OtlpAttributeValue;
};

export type OtlpMetricDataPoint = {
  timeUnixNano: string;
  asDouble: number;
  attributes: OtlpKeyValue[];
};

export type OtlpMetric = {
  name: string;
  description: string;
  unit: string;
  gauge: {
    dataPoints: OtlpMetricDataPoint[];
  };
};

export type OtlpMetricsPayload = {
  resourceMetrics: Array<{
    resource: {
      attributes: OtlpKeyValue[];
    };
    scopeMetrics: Array<{
      scope: {
        name: string;
        version: string;
      };
      metrics: OtlpMetric[];
    }>;
  }>;
};

type ApiLatencySample = {
  endpoint: string;
  durationMs: number;
  statusCode: number;
  timestamp: number;
};

const MAX_SAMPLES = 512;
const SENSITIVE_VALUE_PATTERN =
  /(Bearer\s+\S+|\bat_[A-Za-z0-9_]+\b|\brt_[A-Za-z0-9_]+\b)/i;

/**
 * Computes the nearest-rank percentile (0–100) for a list of numeric samples.
 * Returns 0 when the sample list has no finite numbers.
 */
export function calculatePercentile(
  samples: number[],
  percentile: number,
): number {
  if (!Array.isArray(samples) || samples.length === 0) {
    return 0;
  }
  const finite = samples
    .filter((v) => typeof v === "number" && Number.isFinite(v))
    .sort((a, b) => a - b);
  if (finite.length === 0) {
    return 0;
  }
  const clamped = Math.min(100, Math.max(0, Number.isFinite(percentile) ? percentile : 0));
  if (clamped === 0) {
    return finite[0]!;
  }
  const rank = Math.ceil((clamped / 100) * finite.length);
  const index = Math.min(finite.length - 1, Math.max(0, rank - 1));
  return finite[index]!;
}

function sanitizeAttributeRecord(
  attrs?: Record<string, unknown>,
): Record<string, unknown> {
  if (!attrs || typeof attrs !== "object") {
    return {};
  }
  const redacted = redactSensitiveFields(attrs);
  if (!redacted || typeof redacted !== "object" || Array.isArray(redacted)) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(redacted as Record<string, unknown>)) {
    if (typeof v === "string" && SENSITIVE_VALUE_PATTERN.test(v)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = v;
    }
  }
  return out;
}

function toOtlpAttributes(attrs?: Record<string, unknown>): OtlpKeyValue[] {
  const sanitized = sanitizeAttributeRecord(attrs);
  const out: OtlpKeyValue[] = [];
  for (const [key, value] of Object.entries(sanitized)) {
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

export class PerformanceMetricsCollector {
  private ttiMs: number | null = null;
  private ttiAttributes: Record<string, unknown> = {};
  private ttffSamples: number[] = [];
  private ttffAttributes: Record<string, unknown> = {};
  private apiSamples: ApiLatencySample[] = [];

  recordTti(durationMs: number, attributes?: Record<string, unknown>): void {
    if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) {
      return;
    }
    this.ttiMs = durationMs;
    if (attributes) {
      this.ttiAttributes = sanitizeAttributeRecord(attributes);
    }
  }

  recordTtff(durationMs: number, attributes?: Record<string, unknown>): void {
    if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) {
      return;
    }
    this.ttffSamples.push(durationMs);
    if (this.ttffSamples.length > MAX_SAMPLES) {
      this.ttffSamples.splice(0, this.ttffSamples.length - MAX_SAMPLES);
    }
    if (attributes) {
      this.ttffAttributes = sanitizeAttributeRecord(attributes);
    }
  }

  recordApiLatency(
    endpoint: string,
    durationMs: number,
    statusCode: number,
  ): void {
    if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) {
      return;
    }
    this.apiSamples.push({
      endpoint: String(endpoint),
      durationMs,
      statusCode: Number.isFinite(statusCode) ? statusCode : 0,
      timestamp: Date.now(),
    });
    if (this.apiSamples.length > MAX_SAMPLES) {
      this.apiSamples.splice(0, this.apiSamples.length - MAX_SAMPLES);
    }
  }

  getSummary(): PerformanceMetricsSummary {
    const apiDurations = this.apiSamples.map((s) => s.durationMs);
    const maxApiMs =
      apiDurations.length > 0 ? Math.max(...apiDurations) : 0;
    const latestTtff =
      this.ttffSamples.length > 0
        ? this.ttffSamples[this.ttffSamples.length - 1]!
        : null;

    return {
      ttiMs: this.ttiMs,
      ttffMs: latestTtff,
      ttffSamples: this.ttffSamples.length,
      apiSampleCount: this.apiSamples.length,
      apiP50Ms: calculatePercentile(apiDurations, 50),
      apiP95Ms: calculatePercentile(apiDurations, 95),
      apiP99Ms: calculatePercentile(apiDurations, 99),
      maxApiMs,
    };
  }

  buildOtlpMetricsPayload(
    serviceName: string,
    extraResourceAttrs?: Record<string, unknown>,
  ): OtlpMetricsPayload {
    const summary = this.getSummary();
    const timeUnixNano = `${Date.now()}000000`;
    const resourceAttrs = toOtlpAttributes({
      "service.name": serviceName,
      ...(extraResourceAttrs ?? {}),
    });

    const metrics: OtlpMetric[] = [
      {
        name: "playlet.startup.tti_ms",
        description: "Cold-start Time To Interactive in milliseconds",
        unit: "ms",
        gauge: {
          dataPoints: [
            {
              timeUnixNano,
              asDouble: summary.ttiMs ?? 0,
              attributes: toOtlpAttributes({
                ...this.ttiAttributes,
                recorded: summary.ttiMs !== null,
              }),
            },
          ],
        },
      },
      {
        name: "playlet.video.ttff_ms",
        description: "Video playback Time To First Frame in milliseconds",
        unit: "ms",
        gauge: {
          dataPoints: [
            {
              timeUnixNano,
              asDouble: summary.ttffMs ?? 0,
              attributes: toOtlpAttributes({
                ...this.ttffAttributes,
                samples: summary.ttffSamples,
                recorded: summary.ttffMs !== null,
              }),
            },
          ],
        },
      },
      {
        name: "playlet.api.latency_p50_ms",
        description: "API request latency 50th percentile in milliseconds",
        unit: "ms",
        gauge: {
          dataPoints: [
            {
              timeUnixNano,
              asDouble: summary.apiP50Ms,
              attributes: toOtlpAttributes({
                sample_count: summary.apiSampleCount,
              }),
            },
          ],
        },
      },
      {
        name: "playlet.api.latency_p95_ms",
        description: "API request latency 95th percentile in milliseconds",
        unit: "ms",
        gauge: {
          dataPoints: [
            {
              timeUnixNano,
              asDouble: summary.apiP95Ms,
              attributes: toOtlpAttributes({
                sample_count: summary.apiSampleCount,
                p99_ms: summary.apiP99Ms,
                max_ms: summary.maxApiMs,
              }),
            },
          ],
        },
      },
    ];

    return {
      resourceMetrics: [
        {
          resource: {
            attributes: resourceAttrs,
          },
          scopeMetrics: [
            {
              scope: {
                name: "@foundation/observability.metrics",
                version: "0.1.0",
              },
              metrics,
            },
          ],
        },
      ],
    };
  }
}
