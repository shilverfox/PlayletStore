/** Pure normalization and queue policy; no system event is manufactured here. */
export interface DiagnosticContext {
  appId: string;
  hostVersion: string;
  runtimeId: string;
  releaseId: string;
  buildId: string;
}
export interface NativeFrame {
  assetId: string;
  arch: string;
  nativeBuildId: string;
  relativeAddress: string;
}
export interface NativeDiagnostic {
  kind: string;
  platform: string;
  moduleId: string;
  buildId: string;
  reportId: string;
  source: string;
  frames: NativeFrame[];
  framesUnavailable?: string;
  capturedAt: number;
}
export interface DiagnosticReport {
  context: DiagnosticContext;
  diagnostic: NativeDiagnostic;
}
export interface ProcessContext {
  pid: number;
  startedAt: number;
  endedBefore?: number;
  context: DiagnosticContext;
  arch: string;
}
export interface SavedState {
  schemaVersion: number;
  watcherName?: string;
  history: ProcessContext[];
  reports: DiagnosticReport[];
  seen: string[];
  clearedThrough: number;
}
export interface DiagnosticPersistence {
  read(): string | null;
  commit(value: string): void;
}
export interface EventParameters {
  time?: number;
  pid?: number;
  bundle_name?: string;
  crash_type?: string;
  uuid?: string;
  exception?: ExceptionFrames;
  threads?: NativeThread[];
  cpu_abi?: string;
}
export interface OSFrame {
  file?: string;
  buildId?: string;
  pc?: string;
}
export interface NativeThread {
  frames?: OSFrame[];
}
export interface ExceptionFrames {
  frames?: OSFrame[];
}
function exactKeys(
  value: Object,
  required: string[],
  optional: string[] = [],
): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return false;
  const names = Object.keys(value);
  return (
    required.every((key: string) => names.includes(key)) &&
    names.every(
      (key: string) => required.includes(key) || optional.includes(key),
    )
  );
}
export function validContext(context: DiagnosticContext): boolean {
  return (
    exactKeys(context, [
      "appId",
      "hostVersion",
      "runtimeId",
      "releaseId",
      "buildId",
    ]) &&
    [
      context.appId,
      context.hostVersion,
      context.runtimeId,
      context.releaseId,
      context.buildId,
    ].every(
      (value: string) =>
        typeof value === "string" &&
        value.length <= 200 &&
        /^[A-Za-z0-9][A-Za-z0-9_.:@/-]*$/.test(value),
    )
  );
}
function validArch(arch: string): boolean {
  return ["arm64", "arm", "x86_64", "x86"].includes(arch);
}
function validFrame(frame: NativeFrame): boolean {
  return (
    exactKeys(frame, ["assetId", "arch", "nativeBuildId", "relativeAddress"]) &&
    typeof frame.assetId === "string" &&
    frame.assetId.length <= 200 &&
    /^[A-Za-z0-9_][A-Za-z0-9_.+-]*$/.test(frame.assetId) &&
    validArch(frame.arch) &&
    typeof frame.nativeBuildId === "string" &&
    /^(?:[a-f0-9]{2}){4,64}$/.test(frame.nativeBuildId) &&
    typeof frame.relativeAddress === "string" &&
    /^[a-f0-9]{1,16}$/.test(frame.relativeAddress)
  );
}
/** Official OS frame.pc is an instruction byte offset within its file, not an
 * absolute PC or symbol offset. Never convert uint64 PCs through JS Number. */
export function relativeFrames(
  raw: OSFrame[] | undefined,
  arch: string,
): NativeFrame[] {
  const frames: NativeFrame[] = [];
  if (!Array.isArray(raw)) return frames;
  for (const item of raw.slice(0, 128)) {
    if (
      !item ||
      typeof item !== "object" ||
      typeof item.file !== "string" ||
      item.file.length > 4096 ||
      typeof item.buildId !== "string" ||
      typeof item.pc !== "string" ||
      item.pc.length > 18 ||
      item.buildId.length > 128
    )
      continue;
    const pc = item.pc.replace(/^0x/i, "").toLowerCase();
    const frame: NativeFrame = {
      relativeAddress: pc,
      assetId: item.file.substring(item.file.lastIndexOf("/") + 1),
      nativeBuildId: item.buildId.toLowerCase(),
      arch: arch,
    };
    if (validFrame(frame)) frames.push(frame);
    if (frames.length === 32) break;
  }
  return frames;
}
function copyContext(context: DiagnosticContext): DiagnosticContext {
  return {
    appId: context.appId,
    hostVersion: context.hostVersion,
    runtimeId: context.runtimeId,
    releaseId: context.releaseId,
    buildId: context.buildId,
  };
}
export class DiagnosticsQueue {
  private state: SavedState;
  private storage: DiagnosticPersistence;
  private hash: (value: string) => string;
  private bundleName: string;
  private arch: string;
  unassociated: number = 0;
  private failed: boolean = false;
  constructor(
    storage: DiagnosticPersistence,
    hash: (value: string) => string,
    bundleName: string,
    arch: string,
  ) {
    this.storage = storage;
    this.hash = hash;
    this.bundleName = bundleName;
    this.arch = arch;
    const raw = storage.read();
    this.state =
      raw === null
        ? {
            schemaVersion: 1,
            history: [],
            reports: [],
            seen: [],
            clearedThrough: 0,
          }
        : this.restore(raw);
  }
  private restore(raw: string): SavedState {
    if (raw.length > 524288) throw new Error("E_DIAGNOSTICS_STORAGE");
    const value = JSON.parse(raw) as SavedState;
    if (
      !exactKeys(
        value,
        ["schemaVersion", "history", "reports", "seen", "clearedThrough"],
        ["watcherName"],
      ) ||
      (value.watcherName !== undefined &&
        !/^foundationDiag_[a-f0-9]{16}$/.test(value.watcherName)) ||
      value.schemaVersion !== 1 ||
      !Array.isArray(value.history) ||
      value.history.length > 8 ||
      !Array.isArray(value.reports) ||
      value.reports.length > 32 ||
      !Array.isArray(value.seen) ||
      value.seen.length > 128 ||
      !Number.isSafeInteger(value.clearedThrough) ||
      value.clearedThrough < 0
    )
      throw new Error("E_DIAGNOSTICS_STORAGE");
    for (const item of value.history) {
      if (
        !exactKeys(
          item,
          ["context", "pid", "startedAt", "arch"],
          ["endedBefore"],
        ) ||
        !validArch(item.arch) ||
        !validContext(item.context) ||
        !Number.isSafeInteger(item.pid) ||
        item.pid < 1 ||
        !Number.isSafeInteger(item.startedAt) ||
        item.startedAt < 0 ||
        (item.endedBefore !== undefined &&
          (!Number.isSafeInteger(item.endedBefore) ||
            item.endedBefore < item.startedAt))
      )
        throw new Error("E_DIAGNOSTICS_STORAGE");
    }
    for (const item of value.reports) {
      const d = item.diagnostic;
      if (
        !exactKeys(item, ["context", "diagnostic"]) ||
        !validContext(item.context) ||
        !exactKeys(
          d,
          [
            "kind",
            "platform",
            "moduleId",
            "buildId",
            "reportId",
            "source",
            "frames",
            "capturedAt",
          ],
          ["framesUnavailable"],
        ) ||
        JSON.stringify(item).length > 15360 ||
        !["native-crash", "app-hang"].includes(d.kind) ||
        d.platform !== "harmony" ||
        d.source !== "harmony-hiappevent" ||
        d.moduleId !== "host" ||
        d.buildId !== item.context.buildId ||
        !/^[a-f0-9]{64}$/.test(d.reportId) ||
        !Number.isSafeInteger(d.capturedAt) ||
        d.capturedAt < 0 ||
        !Array.isArray(d.frames) ||
        d.frames.length > 32 ||
        !d.frames.every(validFrame) ||
        (d.frames.length === 0 && d.framesUnavailable !== "os-no-stack") ||
        (d.frames.length > 0 && d.framesUnavailable !== undefined)
      )
        throw new Error("E_DIAGNOSTICS_STORAGE");
    }
    if (
      !value.seen.every(
        (id: string) => typeof id === "string" && /^[a-f0-9]{64}$/.test(id),
      )
    )
      throw new Error("E_DIAGNOSTICS_STORAGE");
    return value;
  }
  private nextState(
    history: ProcessContext[],
    reports: DiagnosticReport[],
    seen: string[],
    clearedThrough: number,
  ): SavedState {
    const next: SavedState = {
      schemaVersion: 1,
      history,
      reports,
      seen,
      clearedThrough,
    };
    if (this.state.watcherName !== undefined)
      next.watcherName = this.state.watcherName;
    return next;
  }
  private save(next: SavedState): void {
    if (this.failed) throw new Error("E_DIAGNOSTICS_STORAGE");
    const raw = JSON.stringify(next);
    if (raw.length > 524288) throw new Error("E_DIAGNOSTICS_CAPACITY");
    try {
      this.storage.commit(raw);
    } catch (error) {
      this.failed = true;
      throw new Error("E_DIAGNOSTICS_STORAGE");
    }
    this.state = next;
  }
  ensureWatcherName(candidate: string): string {
    if (!/^foundationDiag_[a-f0-9]{16}$/.test(candidate))
      throw new Error("E_DIAGNOSTICS_CONFIG");
    if (this.state.watcherName !== undefined) return this.state.watcherName;
    const next = this.nextState(
      this.state.history,
      this.state.reports,
      this.state.seen,
      this.state.clearedThrough,
    );
    next.watcherName = candidate;
    this.save(next);
    return candidate;
  }
  watcherName(): string {
    if (this.state.watcherName === undefined)
      throw new Error("E_DIAGNOSTICS_CONFIG");
    return this.state.watcherName;
  }
  begin(context: DiagnosticContext, pid: number, startedAt: number): void {
    if (
      !validContext(context) ||
      !Number.isSafeInteger(pid) ||
      pid < 1 ||
      !Number.isSafeInteger(startedAt) ||
      startedAt < 0 ||
      !validArch(this.arch)
    )
      throw new Error("E_DIAGNOSTICS_CONFIG");
    const history: ProcessContext[] = [];
    for (const entry of this.state.history) {
      if (entry.pid === pid) continue;
      // This store has one main-process owner. A previous main process cannot
      // own events after this native startup, even if its PID is later reused.
      const previous: ProcessContext = {
        pid: entry.pid,
        startedAt: entry.startedAt,
        endedBefore: entry.endedBefore ?? Math.max(entry.startedAt, startedAt),
        arch: entry.arch,
        context: entry.context,
      };
      history.push(previous);
    }
    history.push({
      context: copyContext(context),
      pid,
      startedAt,
      arch: this.arch,
    });
    this.save(
      this.nextState(
        history.slice(-8),
        this.state.reports,
        this.state.seen,
        this.state.clearedThrough,
      ),
    );
  }
  receive(name: string, params: EventParameters): boolean {
    if (
      !params ||
      typeof params !== "object" ||
      !["APP_CRASH", "APP_FREEZE"].includes(name) ||
      params.bundle_name !== this.bundleName ||
      !Number.isSafeInteger(params.time) ||
      !Number.isSafeInteger(params.pid)
    )
      return false;
    const time = params.time as number;
    if (time <= this.state.clearedThrough) return false;
    if (name === "APP_CRASH" && params.crash_type !== "NativeCrash")
      return false;
    const owner = this.state.history.find(
      (entry: ProcessContext) =>
        entry.pid === params.pid &&
        entry.startedAt <= time &&
        (entry.endedBefore === undefined || time < entry.endedBefore),
    );
    if (!owner) {
      this.unassociated = Math.min(
        Number.MAX_SAFE_INTEGER,
        this.unassociated + 1,
      );
      return false;
    }
    // The architecture is from the original trusted process context, never the importing binary.
    const frames = relativeFrames(params.exception?.frames, owner.arch);
    if (name === "APP_FREEZE" && Array.isArray(params.threads)) {
      for (const thread of params.threads.slice(0, 16)) {
        if (!thread || typeof thread !== "object") continue;
        for (const frame of relativeFrames(thread.frames, owner.arch).slice(
          0,
          32 - frames.length,
        ))
          frames.push(frame);
        if (frames.length === 32) break;
      }
    }
    const reportId = this.hash(
      JSON.stringify([
        name,
        params.pid,
        time,
        owner.context,
        typeof params.uuid === "string" &&
        /^[a-zA-Z0-9-]{1,64}$/.test(params.uuid)
          ? params.uuid
          : "",
        frames,
      ]),
    );
    if (!/^[a-f0-9]{64}$/.test(reportId)) throw new Error("E_DIAGNOSTICS_HASH");
    if (this.state.seen.includes(reportId)) return false;
    const diagnostic: NativeDiagnostic = {
      kind: name === "APP_CRASH" ? "native-crash" : "app-hang",
      platform: "harmony",
      moduleId: "host",
      buildId: owner.context.buildId,
      reportId,
      source: "harmony-hiappevent",
      frames,
      capturedAt: time,
    };
    if (frames.length === 0) diagnostic.framesUnavailable = "os-no-stack";
    const report: DiagnosticReport = {
      context: copyContext(owner.context),
      diagnostic,
    };
    // All projected identifiers/metadata are ASCII, so JSON length is byte length.
    // Reserve 1 KiB for the service envelope instead of stranding an entry at 413.
    while (JSON.stringify(report).length > 15360 && frames.length > 0)
      frames.pop();
    if (frames.length === 0) diagnostic.framesUnavailable = "os-no-stack";
    if (JSON.stringify(report).length > 15360) return false;
    this.save(
      this.nextState(
        this.state.history,
        this.state.reports.concat([report]).slice(-32),
        this.state.seen.concat([reportId]).slice(-128),
        this.state.clearedThrough,
      ),
    );
    return true;
  }
  read(limit: number): string {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 32)
      throw new Error("E_INVALID_REQUEST");
    if (this.failed) throw new Error("E_DIAGNOSTICS_STORAGE");
    return JSON.stringify({
      protocolVersion: 1,
      reports: this.state.reports.slice(0, limit),
    });
  }
  acknowledge(id: string): boolean {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("E_INVALID_REQUEST");
    const remaining = this.state.reports.filter(
      (r: DiagnosticReport) => r.diagnostic.reportId !== id,
    );
    if (remaining.length === this.state.reports.length) return false;
    this.save(
      this.nextState(
        this.state.history,
        remaining,
        this.state.seen,
        this.state.clearedThrough,
      ),
    );
    return true;
  }
  clear(now: number): number {
    if (!Number.isSafeInteger(now) || now < 0)
      throw new Error("E_INVALID_REQUEST");
    const cleared = this.state.reports.length;
    this.save(
      this.nextState(
        this.state.history.slice(-1),
        [],
        [],
        Math.max(now, this.state.clearedThrough),
      ),
    );
    this.unassociated = 0;
    return cleared;
  }
}
