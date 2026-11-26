import errorManager from "@ohos.app.ability.errorManager";
import { hiAppEvent } from "@kit.PerformanceAnalysisKit";

export interface HarmonyCrashBreadcrumb {
  category: string;
  message: string;
  data: Record<string, string>;
  timestampMs: number;
  sessionEpoch: number;
}

export interface HarmonyCrashFreezeReport {
  kind: "js_exception" | "native_crash" | "harmony_freeze";
  platform: "harmony";
  sessionEpoch: number;
  traceparent: string;
  signal: string;
  message: string;
  stack: string;
  breadcrumbs: HarmonyCrashBreadcrumb[];
  timestampMs: number;
}

export type HarmonyCrashReportCallback = (
  report: HarmonyCrashFreezeReport,
) => void;

const SENSITIVE_KEY_PATTERN =
  /(authorization|cookie|token|password|secret|credential|apikey|api_key|privatekey|private_key)/i;
const INLINE_SECRET_PATTERN =
  /(Bearer\s+\S+|\b(?:at|rt)_[A-Za-z0-9._-]+\b)/gi;

function scrubInlineSecrets(text: string): string {
  return text.replace(INLINE_SECRET_PATTERN, "[REDACTED]");
}

/**
 * HarmonyOS native crash & APP_FREEZE capture hook:
 * - Subscribes to @ohos.app.ability.errorManager unhandled errors
 * - Subscribes to @kit.PerformanceAnalysisKit hiAppEvent OS APP_CRASH / APP_FREEZE events
 * - Maintains a bounded, redacted breadcrumb ring buffer (default max 50)
 * - Wipes previous user breadcrumbs on clearForUserSwitch(epoch) for zero cross-account leaks
 */
export class FoundationCrashAnrHook {
  private readonly maxBreadcrumbs: number;
  private readonly onReport: HarmonyCrashReportCallback;
  private breadcrumbs: HarmonyCrashBreadcrumb[] = [];
  private currentEpoch: number = 0;
  private activeTraceparent: string = "";
  private errorObserverId: number = -1;
  private watcher: hiAppEvent.Watcher | null = null;

  constructor(
    onReport: HarmonyCrashReportCallback,
    maxBreadcrumbs: number = 50,
  ) {
    this.onReport = onReport;
    this.maxBreadcrumbs = maxBreadcrumbs > 0 ? maxBreadcrumbs : 50;
  }

  get sessionEpoch(): number {
    return this.currentEpoch;
  }

  setTraceparent(traceparent: string): void {
    this.activeTraceparent = traceparent;
  }

  addBreadcrumb(
    category: string,
    message: string,
    data?: Record<string, string>,
  ): void {
    const scrubbedData: Record<string, string> = {};
    if (data !== undefined) {
      const keys = Object.keys(data);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        const rawVal = data[key] ?? "";
        scrubbedData[key] = SENSITIVE_KEY_PATTERN.test(key)
          ? "[REDACTED]"
          : scrubInlineSecrets(rawVal);
      }
    }
    const entry: HarmonyCrashBreadcrumb = {
      category: scrubInlineSecrets(category),
      message: scrubInlineSecrets(message),
      data: scrubbedData,
      timestampMs: Date.now(),
      sessionEpoch: this.currentEpoch,
    };
    if (this.breadcrumbs.length >= this.maxBreadcrumbs) {
      this.breadcrumbs.splice(0, this.breadcrumbs.length - this.maxBreadcrumbs + 1);
    }
    this.breadcrumbs.push(entry);
  }

  getBreadcrumbs(): HarmonyCrashBreadcrumb[] {
    return this.breadcrumbs.slice();
  }

  /**
   * Wipes all previous user breadcrumbs and transient trace context on account switch.
   */
  clearForUserSwitch(epoch: number): void {
    this.breadcrumbs = [];
    this.currentEpoch = epoch;
    this.activeTraceparent = "";
  }

  install(watcherName: string = "foundation_crash_anr_watcher"): void {
    if (this.errorObserverId < 0) {
      const observer: errorManager.ErrorObserver = {
        onUnhandledException: (errMsg: string): void => {
          this.emitReport(
            "js_exception",
            "ARKTS_UNHANDLED_EXCEPTION",
            errMsg,
            "",
          );
        },
        onException: (errObject: Error): void => {
          this.emitReport(
            "js_exception",
            errObject.name || "ARKTS_EXCEPTION",
            errObject.message || "",
            errObject.stack || "",
          );
        },
      };
      this.errorObserverId = errorManager.on("error", observer);
    }

    if (this.watcher === null) {
      const watcher: hiAppEvent.Watcher = {
        name: watcherName,
        appEventFilters: [
          {
            domain: hiAppEvent.domain.OS,
            names: [hiAppEvent.event.APP_CRASH, hiAppEvent.event.APP_FREEZE],
          },
        ],
        onReceive: (
          _domain: string,
          appEventGroups: Array<hiAppEvent.AppEventGroup>,
        ): void => {
          for (let g = 0; g < appEventGroups.length; g++) {
            const group = appEventGroups[g];
            const isFreeze = group.name === hiAppEvent.event.APP_FREEZE;
            const kind = isFreeze ? "harmony_freeze" : "native_crash";
            const signal = isFreeze ? "APP_FREEZE" : "APP_CRASH";
            for (let i = 0; i < group.appEventInfos.length; i++) {
              const info = group.appEventInfos[i];
              const params = info.params as Record<string, Object>;
              const reason = String(params["reason"] ?? signal);
              const stack = String(params["external_log"] ?? params["stack"] ?? "");
              this.emitReport(kind, signal, reason, stack);
            }
          }
        },
      };
      hiAppEvent.addWatcher(watcher);
      this.watcher = watcher;
    }
  }

  uninstall(): void {
    if (this.errorObserverId >= 0) {
      errorManager.off("error", this.errorObserverId);
      this.errorObserverId = -1;
    }
    if (this.watcher !== null) {
      hiAppEvent.removeWatcher(this.watcher);
      this.watcher = null;
    }
  }

  private emitReport(
    kind: "js_exception" | "native_crash" | "harmony_freeze",
    signal: string,
    message: string,
    stack: string,
  ): void {
    const report: HarmonyCrashFreezeReport = {
      kind,
      platform: "harmony",
      sessionEpoch: this.currentEpoch,
      traceparent: this.activeTraceparent,
      signal,
      message: scrubInlineSecrets(message),
      stack: scrubInlineSecrets(stack),
      breadcrumbs: this.getBreadcrumbs(),
      timestampMs: Date.now(),
    };
    this.onReport(report);
  }
}
