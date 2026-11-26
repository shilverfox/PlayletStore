import { ExposureDeduplicator } from "./exposure.ts";
import type {
  AnalyticsEventEnvelope,
  AnalyticsEventSchema,
  AnalyticsPropertyType,
  AnalyticsPropertyValue,
  AnalyticsSink,
  AnalyticsTrackerOptions,
  FlushResult,
  HttpBatchFetchFn,
  HttpBatchSinkOptions,
  TrackResult,
} from "./types.ts";

const DEFAULT_MAX_QUEUE_SIZE = 200;
const DEFAULT_BATCH_SIZE = 20;

const DEFAULT_SENSITIVE_KEYS: readonly string[] = [
  "token",
  "password",
  "authorization",
  "secret",
  "refreshtoken",
  "accesstoken",
  "phone",
  "idcard",
];

const BUILTIN_SCHEMAS: readonly AnalyticsEventSchema[] = [
  {
    name: "$page_view",
    requiredProps: {
      pageName: "string",
    },
    optionalProps: {
      pageSessionId: "string",
      referrer: "string",
    },
  },
  {
    name: "$page_leave",
    requiredProps: {
      pageName: "string",
      dwellMs: "number",
    },
    optionalProps: {
      pageSessionId: "string",
    },
  },
];

interface ActivePageState {
  enteredAtMs: number;
  pageSessionId: string;
}

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function matchesPropertyType(
  value: unknown,
  expectedType: AnalyticsPropertyType,
): value is AnalyticsPropertyValue {
  if (expectedType === "string") {
    return typeof value === "string";
  }
  if (expectedType === "number") {
    return typeof value === "number" && Number.isFinite(value);
  }
  if (expectedType === "boolean") {
    return typeof value === "boolean";
  }
  return false;
}

export class AnalyticsTracker {
  private userId: string;
  private sessionEpoch: number;
  private consentGranted: boolean;
  private readonly maxQueueSize: number;
  private readonly batchSize: number;
  private readonly now: () => number;
  private readonly idGenerator: () => string;

  private readonly schemas = new Map<string, AnalyticsEventSchema>();
  private readonly sinks: AnalyticsSink[] = [];
  private readonly sensitiveKeySet = new Set<string>();
  private readonly activePages = new Map<string, ActivePageState>();

  private queue: AnalyticsEventEnvelope[] = [];
  private eventSeq = 0;
  private pageSessionSeq = 0;

  public readonly exposure: ExposureDeduplicator;

  constructor(options: AnalyticsTrackerOptions = {}) {
    this.userId = options.userId ?? "anonymous";
    this.sessionEpoch = options.sessionEpoch ?? 0;
    this.consentGranted = options.consentGranted ?? false;
    this.maxQueueSize = Math.max(1, options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE);
    this.batchSize = Math.max(1, options.batchSize ?? DEFAULT_BATCH_SIZE);
    this.now = options.now ?? (() => Date.now());
    this.idGenerator =
      options.idGenerator ??
      (() => {
        this.eventSeq += 1;
        return `evt_${this.now()}_${this.eventSeq}`;
      });

    for (const key of DEFAULT_SENSITIVE_KEYS) {
      this.sensitiveKeySet.add(normalizeKey(key));
    }
    if (options.sensitiveKeys) {
      for (const key of options.sensitiveKeys) {
        this.sensitiveKeySet.add(normalizeKey(key));
      }
    }

    for (const schema of BUILTIN_SCHEMAS) {
      this.schemas.set(schema.name, schema);
    }
    if (options.schemas) {
      for (const schema of options.schemas) {
        this.schemas.set(schema.name, schema);
      }
    }

    if (options.sinks) {
      for (const sink of options.sinks) {
        this.sinks.push(sink);
      }
    }

    this.exposure = new ExposureDeduplicator({
      ...options.exposureOptions,
      sessionEpoch: this.sessionEpoch,
    });
  }

  isConsentGranted(): boolean {
    return this.consentGranted;
  }

  setConsentGranted(granted: boolean): void {
    this.consentGranted = granted;
    if (!granted) {
      this.queue = [];
      this.activePages.clear();
    }
  }

  getUserContext(): { userId: string; sessionEpoch: number } {
    return {
      userId: this.userId,
      sessionEpoch: this.sessionEpoch,
    };
  }

  getQueueSize(): number {
    return this.queue.length;
  }

  getQueuedEvents(): readonly AnalyticsEventEnvelope[] {
    return this.queue.slice();
  }

  registerSchema(schema: AnalyticsEventSchema): void {
    this.schemas.set(schema.name, schema);
  }

  addSink(sink: AnalyticsSink): void {
    this.sinks.push(sink);
  }

  track(
    name: string,
    rawProperties: Record<string, unknown> = {},
  ): TrackResult {
    if (!this.consentGranted) {
      return {
        accepted: false,
        reason: "E_CONSENT_REQUIRED",
        detail: "Analytics consent has not been granted",
      };
    }

    const schema = this.schemas.get(name);
    if (!schema) {
      return {
        accepted: false,
        reason: "E_SCHEMA_VALIDATION_FAILED",
        detail: `Unregistered event schema: ${name}`,
      };
    }

    const sanitizedProps: Record<string, AnalyticsPropertyValue> = {};

    for (const [key, value] of Object.entries(rawProperties)) {
      if (this.isSensitiveKey(key)) {
        if (schema.requiredProps[key] === "string") {
          sanitizedProps[key] = "[REDACTED]";
        }
        continue;
      }

      const expectedType =
        schema.requiredProps[key] ?? schema.optionalProps?.[key];

      if (!expectedType) {
        return {
          accepted: false,
          reason: "E_SCHEMA_VALIDATION_FAILED",
          detail: `Undeclared property '${key}' for event '${name}'`,
        };
      }

      if (!matchesPropertyType(value, expectedType)) {
        return {
          accepted: false,
          reason: "E_SCHEMA_VALIDATION_FAILED",
          detail: `Property '${key}' on event '${name}' expected ${expectedType}`,
        };
      }

      sanitizedProps[key] = value;
    }

    for (const [reqKey, reqType] of Object.entries(schema.requiredProps)) {
      if (!(reqKey in sanitizedProps)) {
        return {
          accepted: false,
          reason: "E_SCHEMA_VALIDATION_FAILED",
          detail: `Missing required property '${reqKey}' (${reqType}) for event '${name}'`,
        };
      }
    }

    const envelope: AnalyticsEventEnvelope = {
      eventId: this.idGenerator(),
      name,
      timestamp: new Date(this.now()).toISOString(),
      userId: this.userId,
      sessionEpoch: this.sessionEpoch,
      properties: sanitizedProps,
    };

    this.enqueue(envelope);

    return {
      accepted: true,
      event: envelope,
    };
  }

  trackPageView(
    pageName: string,
    extraProps: Record<string, unknown> = {},
  ): TrackResult {
    return this.enterPage(pageName, extraProps);
  }

  enterPage(
    pageName: string,
    extraProps: Record<string, unknown> = {},
  ): TrackResult {
    if (!this.consentGranted) {
      return {
        accepted: false,
        reason: "E_CONSENT_REQUIRED",
        detail: "Analytics consent has not been granted",
      };
    }

    this.pageSessionSeq += 1;
    const pageSessionId = `ps_${this.sessionEpoch}_${this.pageSessionSeq}`;
    this.activePages.set(pageName, {
      enteredAtMs: this.now(),
      pageSessionId,
    });
    this.exposure.resetPage(pageSessionId);

    return this.track("$page_view", {
      ...extraProps,
      pageName,
      pageSessionId,
    });
  }

  leavePage(pageName: string): TrackResult {
    if (!this.consentGranted) {
      return {
        accepted: false,
        reason: "E_CONSENT_REQUIRED",
        detail: "Analytics consent has not been granted",
      };
    }

    const active = this.activePages.get(pageName);
    this.activePages.delete(pageName);

    const dwellMs = active ? Math.max(0, this.now() - active.enteredAtMs) : 0;
    const props: Record<string, unknown> = {
      pageName,
      dwellMs,
    };
    if (active) {
      props["pageSessionId"] = active.pageSessionId;
    }

    return this.track("$page_leave", props);
  }

  async flush(): Promise<FlushResult> {
    if (!this.consentGranted) {
      return {
        flushedCount: 0,
        failedCount: 0,
        remainingCount: this.queue.length,
        blockedReason: "E_CONSENT_REQUIRED",
      };
    }

    if (this.queue.length === 0 || this.sinks.length === 0) {
      return {
        flushedCount: 0,
        failedCount: 0,
        remainingCount: this.queue.length,
      };
    }

    const pending = this.queue.splice(0, this.queue.length);
    return this.flushEvents(pending);
  }

  async switchUser(
    nextUserId: string,
    nextEpoch: number,
  ): Promise<FlushResult> {
    const previousEvents = this.queue.splice(0, this.queue.length);

    // Update user context and reset exposure/page state synchronously so any
    // concurrent track() calls immediately receive the new identity.
    this.userId = nextUserId;
    this.sessionEpoch = nextEpoch;
    this.activePages.clear();
    this.exposure.resetForUserSwitch(nextEpoch);

    if (!this.consentGranted) {
      return {
        flushedCount: 0,
        failedCount: 0,
        remainingCount: this.queue.length,
        blockedReason: "E_CONSENT_REQUIRED",
      };
    }

    if (previousEvents.length === 0) {
      return {
        flushedCount: 0,
        failedCount: 0,
        remainingCount: this.queue.length,
      };
    }

    if (this.sinks.length === 0) {
      // Preserve old user's events with their original userId & sessionEpoch.
      this.requeueFailed(previousEvents);
      return {
        flushedCount: 0,
        failedCount: 0,
        remainingCount: this.queue.length,
      };
    }

    return this.flushEvents(previousEvents);
  }

  private async flushEvents(
    events: AnalyticsEventEnvelope[],
  ): Promise<FlushResult> {
    let flushedCount = 0;
    const failedEvents: AnalyticsEventEnvelope[] = [];

    for (let offset = 0; offset < events.length; offset += this.batchSize) {
      const batch = events.slice(offset, offset + this.batchSize);
      let batchFailed = false;

      for (const sink of this.sinks) {
        try {
          await sink.sendBatch(batch);
        } catch {
          batchFailed = true;
        }
      }

      if (batchFailed) {
        failedEvents.push(...batch);
      } else {
        flushedCount += batch.length;
      }
    }

    if (failedEvents.length > 0 && this.consentGranted) {
      this.requeueFailed(failedEvents);
    }

    return {
      flushedCount,
      failedCount: failedEvents.length,
      remainingCount: this.queue.length,
    };
  }

  private enqueue(envelope: AnalyticsEventEnvelope): void {
    if (this.queue.length >= this.maxQueueSize) {
      this.queue.splice(0, this.queue.length - this.maxQueueSize + 1);
    }
    this.queue.push(envelope);
  }

  private requeueFailed(failedEvents: AnalyticsEventEnvelope[]): void {
    const combined = [...failedEvents, ...this.queue];
    if (combined.length > this.maxQueueSize) {
      this.queue = combined.slice(combined.length - this.maxQueueSize);
    } else {
      this.queue = combined;
    }
  }

  private isSensitiveKey(key: string): boolean {
    const normalized = normalizeKey(key);
    if (this.sensitiveKeySet.has(normalized)) {
      return true;
    }
    for (const sensitive of this.sensitiveKeySet) {
      if (normalized.includes(sensitive)) {
        return true;
      }
    }
    return false;
  }
}

export function createHttpBatchSink(
  options: HttpBatchSinkOptions,
): AnalyticsSink {
  const name = options.name ?? "http-batch";
  const endpoint = options.endpoint;
  const baseHeaders = options.headers ?? {};

  return {
    name,
    async sendBatch(events: AnalyticsEventEnvelope[]): Promise<void> {
      const fetchFn: HttpBatchFetchFn | undefined =
        options.fetchImpl ??
        ((globalThis as { fetch?: HttpBatchFetchFn }).fetch);

      if (!fetchFn) {
        throw new Error("No fetch implementation available for HttpBatchSink");
      }

      const response = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...baseHeaders,
        },
        body: JSON.stringify({ events }),
      });

      if (!response.ok) {
        throw new Error(
          `Analytics HTTP sink '${name}' failed with status ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`,
        );
      }
    },
  };
}
