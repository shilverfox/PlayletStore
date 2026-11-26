import type {
  ExposureDeduplicatorOptions,
  ExposureVisibilityResult,
} from "./types.ts";

const DEFAULT_MIN_VISIBLE_RATIO = 0.5;
const DEFAULT_MIN_DWELL_MS = 1000;

export class ExposureDeduplicator {
  private readonly minVisibleRatio: number;
  private readonly minDwellMs: number;
  private readonly onExposure:
    | ((result: ExposureVisibilityResult) => void)
    | undefined;

  private sessionEpoch: number;
  private pageSessionId: string;
  private pageCounter = 0;

  private readonly exposedKeys = new Set<string>();
  private readonly visibleSinceMs = new Map<string, number>();

  constructor(options: ExposureDeduplicatorOptions = {}) {
    this.minVisibleRatio = options.minVisibleRatio ?? DEFAULT_MIN_VISIBLE_RATIO;
    this.minDwellMs = options.minDwellMs ?? DEFAULT_MIN_DWELL_MS;
    this.sessionEpoch = options.sessionEpoch ?? 0;
    this.pageSessionId = options.pageSessionId ?? "page_0";
    this.onExposure = options.onExposure;
  }

  getSessionEpoch(): number {
    return this.sessionEpoch;
  }

  getPageSessionId(): string {
    return this.pageSessionId;
  }

  hasExposed(itemKey: string): boolean {
    return this.exposedKeys.has(this.makeDedupeKey(itemKey));
  }

  updateVisibility(
    itemKey: string,
    visibleRatio: number,
    nowMs: number = Date.now(),
  ): ExposureVisibilityResult {
    const dedupeKey = this.makeDedupeKey(itemKey);

    if (this.exposedKeys.has(dedupeKey)) {
      return {
        fired: false,
        deduplicated: true,
        itemKey,
        sessionEpoch: this.sessionEpoch,
        pageSessionId: this.pageSessionId,
        dwellMs: 0,
      };
    }

    if (!Number.isFinite(visibleRatio) || visibleRatio < this.minVisibleRatio) {
      this.visibleSinceMs.delete(itemKey);
      return {
        fired: false,
        deduplicated: false,
        itemKey,
        sessionEpoch: this.sessionEpoch,
        pageSessionId: this.pageSessionId,
        dwellMs: 0,
      };
    }

    const startMs = this.visibleSinceMs.get(itemKey);
    if (startMs === undefined) {
      if (this.minDwellMs <= 0) {
        this.exposedKeys.add(dedupeKey);
        const result: ExposureVisibilityResult = {
          fired: true,
          deduplicated: false,
          itemKey,
          sessionEpoch: this.sessionEpoch,
          pageSessionId: this.pageSessionId,
          dwellMs: 0,
        };
        this.onExposure?.(result);
        return result;
      }
      this.visibleSinceMs.set(itemKey, nowMs);
      return {
        fired: false,
        deduplicated: false,
        itemKey,
        sessionEpoch: this.sessionEpoch,
        pageSessionId: this.pageSessionId,
        dwellMs: 0,
      };
    }

    const dwellMs = Math.max(0, nowMs - startMs);
    if (dwellMs >= this.minDwellMs) {
      this.exposedKeys.add(dedupeKey);
      this.visibleSinceMs.delete(itemKey);
      const result: ExposureVisibilityResult = {
        fired: true,
        deduplicated: false,
        itemKey,
        sessionEpoch: this.sessionEpoch,
        pageSessionId: this.pageSessionId,
        dwellMs,
      };
      this.onExposure?.(result);
      return result;
    }

    return {
      fired: false,
      deduplicated: false,
      itemKey,
      sessionEpoch: this.sessionEpoch,
      pageSessionId: this.pageSessionId,
      dwellMs,
    };
  }

  resetPage(nextPageSessionId?: string): void {
    this.pageCounter += 1;
    this.pageSessionId = nextPageSessionId ?? `page_${this.pageCounter}`;
    this.visibleSinceMs.clear();
    this.exposedKeys.clear();
  }

  resetForUserSwitch(nextSessionEpoch?: number, nextPageSessionId?: string): void {
    this.sessionEpoch = nextSessionEpoch ?? this.sessionEpoch + 1;
    this.pageCounter += 1;
    this.pageSessionId = nextPageSessionId ?? `page_${this.pageCounter}`;
    this.visibleSinceMs.clear();
    this.exposedKeys.clear();
  }

  private makeDedupeKey(itemKey: string): string {
    return `${this.sessionEpoch}::${this.pageSessionId}::${itemKey}`;
  }
}
