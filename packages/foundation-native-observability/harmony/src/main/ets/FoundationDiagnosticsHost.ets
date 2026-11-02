import hiAppEvent from "@ohos.hiviewdfx.hiAppEvent";
import crypto from "@ohos.security.cryptoFramework";
import util from "@ohos.util";
import process from "@ohos.process";
import {
  DiagnosticContext,
  DiagnosticsQueue,
  EventParameters,
  SavedState,
} from "./DiagnosticsModel";
import { DiagnosticsFileStore } from "./DiagnosticsFileStore";

export interface NativeDiagnosticsConfiguration {
  enabled: boolean;
  filesDir: string;
  bundleName: string;
  arch: string;
  context: DiagnosticContext;
}
interface DiagnosticsSourceStatus {
  source: string;
  available: boolean;
  reason: string;
}
interface DiagnosticsAssociationStatus {
  rejectedReason: string;
  rejectedCount: number;
}
interface DiagnosticsStatus {
  protocolVersion: number;
  platform: string;
  enabled: boolean;
  sources: DiagnosticsSourceStatus[];
  association: DiagnosticsAssociationStatus;
}
interface AcknowledgeReply {
  protocolVersion: number;
  acknowledged: boolean;
}
interface ClearReply {
  protocolVersion: number;
  cleared: number;
}
/** Native host initialization only. There is deliberately no RN configure method. */
export class FoundationDiagnosticsHost {
  private static queue: DiagnosticsQueue | null = null;
  private static configured: boolean = false;
  private static storage: DiagnosticsFileStore | null = null;
  private static watcher: hiAppEvent.Watcher | null = null;
  private static epoch: number = 0;
  private static enabled: boolean = false;
  private static reason: string = "not-configured";
  static configure(options: NativeDiagnosticsConfiguration): void {
    if (FoundationDiagnosticsHost.configured)
      throw new Error("E_ALREADY_CONFIGURED");
    FoundationDiagnosticsHost.configured = true;
    FoundationDiagnosticsHost.enabled = options.enabled;
    FoundationDiagnosticsHost.reason = options.enabled
      ? "not-configured"
      : "disabled";
    try {
      FoundationDiagnosticsHost.storage = new DiagnosticsFileStore(
        options.filesDir,
      );
      const queue = new DiagnosticsQueue(
        FoundationDiagnosticsHost.storage,
        (value: string): string => {
          const md = crypto.createMd("SHA256");
          md.updateSync({ data: new util.TextEncoder().encodeInto(value) });
          return Array.from(md.digestSync().data)
            .map((n: number) => n.toString(16).padStart(2, "0"))
            .join("");
        },
        options.bundleName,
        options.arch,
      );
      if (FoundationDiagnosticsHost.enabled) {
        queue.ensureWatcherName(
          "foundationDiag_" +
            util.generateRandomUUID(false).replace(/-/g, "").slice(0, 16),
        );
        queue.begin(options.context, process.pid, Date.now());
      }
      FoundationDiagnosticsHost.queue = queue;
      if (FoundationDiagnosticsHost.enabled)
        FoundationDiagnosticsHost.installWatcher();
    } catch (error) {
      FoundationDiagnosticsHost.reason = "storage-unavailable";
      throw new Error("E_DIAGNOSTICS_STORAGE");
    }
  }
  private static installWatcher(): void {
    const epoch = ++FoundationDiagnosticsHost.epoch;
    const watcher: hiAppEvent.Watcher = {
      name: FoundationDiagnosticsHost.queue!.watcherName(),
      appEventFilters: [
        {
          domain: hiAppEvent.domain.OS,
          names: [hiAppEvent.event.APP_CRASH, hiAppEvent.event.APP_FREEZE],
        },
      ],
      onReceive: (domain: string, groups: hiAppEvent.AppEventGroup[]): void => {
        if (
          epoch !== FoundationDiagnosticsHost.epoch ||
          !FoundationDiagnosticsHost.enabled ||
          domain !== hiAppEvent.domain.OS
        )
          return;
        let received = 0;
        for (const group of groups.slice(0, 32)) {
          for (const event of group.appEventInfos.slice(0, 32)) {
            if (epoch !== FoundationDiagnosticsHost.epoch || ++received > 32)
              return;
            if (event.domain !== hiAppEvent.domain.OS) continue;
            try {
              FoundationDiagnosticsHost.queue?.receive(
                event.name,
                event.params as EventParameters,
              );
            } catch (error) {
              // No raw event, exception text or OS log is logged or serialized.
              FoundationDiagnosticsHost.reason = "storage-unavailable";
            }
          }
        }
      },
    };
    FoundationDiagnosticsHost.watcher = watcher;
    try {
      hiAppEvent.addWatcher(watcher);
      FoundationDiagnosticsHost.reason = "available";
    } catch (error) {
      ++FoundationDiagnosticsHost.epoch;
      // A failed registration can have partially created a native subscription.
      // Remove only this unique name; never replace/clear a business watcher.
      FoundationDiagnosticsHost.removeOwnWatcher();
      FoundationDiagnosticsHost.reason = "watcher-unavailable";
    }
  }
  static getStatus(): string {
    const status: DiagnosticsStatus = {
      protocolVersion: 1,
      platform: "harmony",
      enabled: FoundationDiagnosticsHost.enabled,
      sources: [
        {
          source: "harmony-hiappevent",
          available:
            FoundationDiagnosticsHost.watcher !== null &&
            FoundationDiagnosticsHost.reason === "available",
          reason: FoundationDiagnosticsHost.reason,
        },
      ],
      association: {
        rejectedReason: "not-associated",
        rejectedCount: FoundationDiagnosticsHost.queue?.unassociated ?? 0,
      },
    };
    return JSON.stringify(status);
  }
  static readPending(limit: number): string {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 32)
      throw new Error("E_INVALID_REQUEST");
    return (
      FoundationDiagnosticsHost.queue?.read(limit) ??
      '{"protocolVersion":1,"reports":[]}'
    );
  }
  static acknowledge(id: string): string {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("E_INVALID_REQUEST");
    const acknowledged =
      FoundationDiagnosticsHost.queue?.acknowledge(id) ?? false;
    const response: AcknowledgeReply = { protocolVersion: 1, acknowledged };
    return JSON.stringify(response);
  }
  private static removeOwnWatcher(): boolean {
    if (FoundationDiagnosticsHost.watcher === null) return true;
    try {
      hiAppEvent.removeWatcher(FoundationDiagnosticsHost.watcher);
      FoundationDiagnosticsHost.watcher = null;
      return true;
    } catch (error) {
      // Keep the handle for a later dispose retry. Epoch already rejects callbacks.
      FoundationDiagnosticsHost.reason = "watcher-removal-failed";
      return false;
    }
  }
  static clear(): string {
    ++FoundationDiagnosticsHost.epoch;
    const removed = FoundationDiagnosticsHost.removeOwnWatcher();
    let cleared = 0;
    try {
      if (FoundationDiagnosticsHost.queue !== null)
        cleared = FoundationDiagnosticsHost.queue.clear(Date.now());
      else if (FoundationDiagnosticsHost.storage !== null) {
        // A corrupt queue was never accepted as reports. Explicit privacy clear
        // can replace only this SDK file; capture remains unavailable until restart.
        const reset: SavedState = {
          schemaVersion: 1,
          history: [],
          reports: [],
          seen: [],
          clearedThrough: Date.now(),
        };
        FoundationDiagnosticsHost.storage.commit(JSON.stringify(reset));
      }
    } catch (error) {
      FoundationDiagnosticsHost.reason = "storage-unavailable";
      throw new Error("E_DIAGNOSTICS_STORAGE");
    }
    if (!removed) throw new Error("E_DIAGNOSTICS_WATCHER");
    if (
      FoundationDiagnosticsHost.enabled &&
      FoundationDiagnosticsHost.queue !== null
    )
      FoundationDiagnosticsHost.installWatcher();
    const response: ClearReply = { protocolVersion: 1, cleared };
    return JSON.stringify(response);
  }
  static dispose(): void {
    FoundationDiagnosticsHost.enabled = false;
    ++FoundationDiagnosticsHost.epoch;
    if (!FoundationDiagnosticsHost.removeOwnWatcher())
      throw new Error("E_DIAGNOSTICS_WATCHER");
    FoundationDiagnosticsHost.reason = "disposed";
  }
}
