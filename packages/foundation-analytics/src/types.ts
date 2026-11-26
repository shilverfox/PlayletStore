export type AnalyticsPropertyType = "string" | "number" | "boolean";

export type AnalyticsPropertyValue = string | number | boolean;

export interface AnalyticsEventSchema {
  name: string;
  requiredProps: Record<string, AnalyticsPropertyType>;
  optionalProps?: Record<string, AnalyticsPropertyType>;
}

export interface AnalyticsEventEnvelope {
  eventId: string;
  name: string;
  timestamp: string;
  userId: string;
  sessionEpoch: number;
  properties: Record<string, AnalyticsPropertyValue>;
}

export interface AnalyticsSink {
  name: string;
  sendBatch(events: AnalyticsEventEnvelope[]): Promise<void>;
}

export type AnalyticsRejectReason =
  | "E_CONSENT_REQUIRED"
  | "E_SCHEMA_VALIDATION_FAILED";

export type TrackResult =
  | {
      accepted: true;
      event: AnalyticsEventEnvelope;
    }
  | {
      accepted: false;
      reason: AnalyticsRejectReason;
      detail?: string;
    };

export interface FlushResult {
  flushedCount: number;
  failedCount: number;
  remainingCount: number;
  blockedReason?: "E_CONSENT_REQUIRED";
}

export interface ExposureVisibilityResult {
  fired: boolean;
  deduplicated: boolean;
  itemKey: string;
  sessionEpoch: number;
  pageSessionId: string;
  dwellMs: number;
}

export interface ExposureDeduplicatorOptions {
  minVisibleRatio?: number;
  minDwellMs?: number;
  sessionEpoch?: number;
  pageSessionId?: string;
  onExposure?: (result: ExposureVisibilityResult) => void;
}

export interface AnalyticsTrackerOptions {
  userId?: string;
  sessionEpoch?: number;
  consentGranted?: boolean;
  schemas?: AnalyticsEventSchema[];
  sinks?: AnalyticsSink[];
  maxQueueSize?: number;
  batchSize?: number;
  now?: () => number;
  idGenerator?: () => string;
  sensitiveKeys?: string[];
  exposureOptions?: ExposureDeduplicatorOptions;
}

export interface HttpBatchFetchInit {
  method: string;
  headers: Record<string, string>;
  body: string;
}

export interface HttpBatchFetchResponse {
  ok: boolean;
  status: number;
  statusText?: string;
}

export type HttpBatchFetchFn = (
  input: string,
  init: HttpBatchFetchInit,
) => Promise<HttpBatchFetchResponse>;

export interface HttpBatchSinkOptions {
  name?: string;
  endpoint: string;
  headers?: Record<string, string>;
  fetchImpl?: HttpBatchFetchFn;
}
