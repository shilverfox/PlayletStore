import UIAbility from "@ohos.app.ability.UIAbility";
import Want from "@ohos.app.ability.Want";
import window from "@ohos.window";
import hiAppEvent from "@ohos.hiviewdfx.hiAppEvent";
import hilog from "@ohos.hilog";
import process from "@ohos.process";
import http from "@ohos.net.http";
import fs from "@ohos.file.fs";
import crypto from "@ohos.security.cryptoFramework";
import { BusinessError } from "@kit.BasicServicesKit";
import { DiagnosticsFileStore } from "@foundation/native-observability/src/main/ets/DiagnosticsFileStore";
import { FoundationDiagnosticsHost } from "@foundation/native-observability/Host";
import fault from "libc32fault.so";
import { APP_ID, HOST_VERSION, BUILD_ID, PROBE_TOKEN } from "./Metadata";

interface OSMetadata {
  time?: number;
  pid?: number;
  crash_type?: string;
  bundle_name?: string;
}
interface Receipt {
  name: string;
  time: number;
  pid: number;
  crashType: string;
  eventDomainOS: boolean;
  bundleMatches: boolean;
}
interface PendingId {
  diagnostic: ReportId;
}
interface ReportId {
  reportId: string;
}
interface PendingIds {
  protocolVersion: number;
  reports: PendingId[];
}
interface QueueMetadata {
  watcherName?: string;
  history?: Object[];
  seen?: string[];
  reports?: Object[];
}
interface QueueProof {
  exists: boolean;
  watcherName: string;
  historyDepth: number;
  seenDepth: number;
  reportCount: number;
}
interface Snapshot {
  seq: string;
  action: string;
  pid: number;
  at: number;
  hostBuild: string;
  registration: QueueProof;
  status: string;
  pending: string;
  business: Receipt[];
  reply: string;
  error: string;
}
interface NodeStat {
  role: string;
  uid: number;
  gid: number;
  mode: number;
  directory: boolean;
  link: boolean;
}
interface Step {
  step: string;
  ok: boolean;
  code: number;
}
interface Result {
  uid: number;
  gid: number;
  nodes: NodeStat[];
  steps: Step[];
}

export default class EntryAbility extends UIAbility {
  private receipts: Receipt[] = [];
  private next: number = 0;
  private lastAck: string = "";
  private proofStore: DiagnosticsFileStore | null = null;
  private businessWatcher: hiAppEvent.Watcher | null = null;
  private queueProof(): QueueProof {
    const proof: QueueProof = {
      exists: false,
      watcherName: "",
      historyDepth: 0,
      seenDepth: 0,
      reportCount: 0,
    };
    try {
      const raw = this.proofStore?.read();
      if (raw === undefined || raw === null) return proof;
      const value = JSON.parse(raw) as QueueMetadata;
      if (
        typeof value.watcherName === "string" &&
        /^foundationDiag_[a-f0-9]{16}$/.test(value.watcherName)
      ) {
        proof.exists = true;
        proof.watcherName = value.watcherName;
        proof.historyDepth = Array.isArray(value.history)
          ? value.history.length
          : 0;
        proof.seenDepth = Array.isArray(value.seen) ? value.seen.length : 0;
        proof.reportCount = Array.isArray(value.reports)
          ? value.reports.length
          : 0;
      }
    } catch {}
    return proof;
  }
  private publish(
    action: string,
    reply: string = "",
    error: string = "",
  ): void {
    const snapshot: Snapshot = {
      seq: process.pid + "-" + ++this.next,
      action,
      pid: process.pid,
      at: Date.now(),
      hostBuild: BUILD_ID,
      registration: this.queueProof(),
      status: FoundationDiagnosticsHost.getStatus(),
      pending: FoundationDiagnosticsHost.readPending(32),
      business: this.receipts.slice(),
      reply,
      error,
    };
    const raw = JSON.stringify(snapshot);
    const request = http.createHttp();
    request
      .request("http://127.0.0.1:38133/c32", {
        method: http.RequestMethod.POST,
        header: {
          "Content-Type": "application/json",
          "X-C32-Probe": PROBE_TOKEN,
        },
        extraData: raw,
        connectTimeout: 2000,
        readTimeout: 2000,
      })
      .then(() => request.destroy())
      .catch(() => request.destroy());
    const count = Math.ceil(raw.length / 1500);
    for (let i = 0; i < count; ++i) {
      hilog.info(
        0xd0032,
        "C32NativeProbe",
        "%{public}s",
        "C32JSON " +
          snapshot.seq +
          " " +
          i +
          "/" +
          count +
          " " +
          raw.slice(i * 1500, (i + 1) * 1500),
      );
    }
  }
  private act(want: Want): void {
    const raw = want.parameters?.["probeAction"];
    const action = typeof raw === "string" ? raw : "snapshot";
    try {
      if (action === "ack-first") {
        const pending = JSON.parse(
          FoundationDiagnosticsHost.readPending(1),
        ) as PendingIds;
        this.lastAck = pending.reports[0]?.diagnostic.reportId ?? "";
        if (this.lastAck.length === 64)
          this.publish(
            action,
            FoundationDiagnosticsHost.acknowledge(this.lastAck),
          );
        else this.publish(action, "", "no-pending-report");
      } else if (action === "ack-again") {
        this.publish(
          action,
          FoundationDiagnosticsHost.acknowledge(this.lastAck),
        );
      } else if (action === "clear") {
        this.publish(action, FoundationDiagnosticsHost.clear());
      } else if (action === "crash") {
        this.publish("crash-scheduled");
        setTimeout(() => {
          fault.crash();
        }, 1500);
      } else if (action === "freeze") {
        this.publish("freeze-scheduled");
        setTimeout(() => {
          const start = Date.now();
          // Dedicated test App main UI actor only; no service or other App is blocked.
          while (Date.now() - start < 15000) {}
          this.publish("freeze-loop-finished");
        }, 1500);
      } else this.publish("snapshot");
    } catch (error) {
      this.publish(action, "", "probe-action-failed");
    }
  }
  private preflight(): void {
    const result: Result = {
      uid: process.uid,
      gid: fault.identity().gid,
      nodes: [],
      steps: [],
    };
    const step = (name: string, work: () => void): void => {
      try {
        work();
        result.steps.push({ step: name, ok: true, code: 0 });
      } catch (error) {
        const code = (error as BusinessError).code;
        result.steps.push({
          step: name,
          ok: false,
          code: typeof code === "number" ? code : -1,
        });
      }
    };
    for (const role of ["filesDir", "sdkRoot"])
      step("stat-" + role, () => {
        const info = fs.lstatSync(
          role === "filesDir"
            ? this.context.filesDir
            : this.context.filesDir + "/foundation-native-diagnostics",
        );
        result.nodes.push({
          role,
          uid: info.uid,
          gid: info.gid,
          mode: info.mode,
          directory: info.isDirectory(),
          link: info.isSymbolicLink(),
        });
      });
    step("production-store-constructor", () => {
      this.proofStore = new DiagnosticsFileStore(this.context.filesDir);
    });
    const own = this.context.filesDir + "/c32-filesystem-preflight";
    step("mkdir-own", () => {
      if (!fs.accessSync(own)) fs.mkdirSync(own);
    });
    step("file-fsync", () => {
      const file = fs.openSync(
        own + "/test",
        fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW,
      );
      try {
        fs.writeSync(file.fd, new Uint8Array([1]).buffer);
        fs.fsyncSync(file.fd);
      } finally {
        fs.closeSync(file);
      }
    });
    step("directory-fsync", () => {
      const file = fs.openSync(
        own,
        fs.OpenMode.READ_ONLY | fs.OpenMode.DIR | fs.OpenMode.NOFOLLOW,
      );
      try {
        fs.fsyncSync(file.fd);
      } finally {
        fs.closeSync(file);
      }
    });
    step("sha256-sync", () => {
      const md = crypto.createMd("SHA256");
      md.updateSync({ data: new Uint8Array([1]) });
      if (md.digestSync().data.length !== 32) throw new Error("digest-length");
    });
    this.publish("fs-preflight", JSON.stringify(result));
  }
  onCreate(want: Want): void {
    this.preflight();
    this.businessWatcher = {
      name: "c32IndependentBusiness",
      appEventFilters: [
        {
          domain: hiAppEvent.domain.OS,
          names: [hiAppEvent.event.APP_CRASH, hiAppEvent.event.APP_FREEZE],
        },
      ],
      onReceive: (domain: string, groups: hiAppEvent.AppEventGroup[]): void => {
        if (domain !== hiAppEvent.domain.OS) return;
        for (const group of groups)
          for (const event of group.appEventInfos) {
            const p = event.params as OSMetadata;
            if (!Number.isSafeInteger(p.time) || !Number.isSafeInteger(p.pid))
              continue;
            this.receipts.push({
              name: event.name,
              time: p.time as number,
              pid: p.pid as number,
              crashType: p.crash_type ?? "",
              eventDomainOS: event.domain === hiAppEvent.domain.OS,
              bundleMatches: p.bundle_name === APP_ID,
            });
            this.receipts = this.receipts.slice(-8);
          }
        this.publish("independent-os-onReceive");
      },
    };
    hiAppEvent.addWatcher(this.businessWatcher);
    try {
      FoundationDiagnosticsHost.configure({
        enabled: true,
        filesDir: this.context.filesDir,
        bundleName: APP_ID,
        arch: "arm64",
        context: {
          appId: APP_ID,
          hostVersion: HOST_VERSION,
          runtimeId: "runtime-" + BUILD_ID,
          releaseId: "release-" + BUILD_ID,
          buildId: BUILD_ID,
        },
      });
      this.publish("created");
      setTimeout(() => this.act(want), 2000);
    } catch (error) {
      this.publish(
        "configuration-failed",
        "",
        "native-host-configuration-rejected",
      );
    }
  }
  onNewWant(want: Want): void {
    this.act(want);
  }
  onWindowStageCreate(stage: window.WindowStage): void {
    stage.loadContent("pages/Index");
  }
  onDestroy(): void {
    FoundationDiagnosticsHost.dispose();
    if (this.businessWatcher !== null)
      hiAppEvent.removeWatcher(this.businessWatcher);
  }
}
