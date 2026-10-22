import type { ConfigIntegrity, ConfigStore } from "./index.ts";
import { ConfigError, integer, record } from "./schema.ts";

export type NativeConfigFiles = {
  acquireModuleLock(name: string, timeoutMs: number): Promise<string>;
  releaseModuleLock(token: string): Promise<void>;
  readText(path: string): Promise<string | null>;
  writeTextAtomic(path: string, text: string): Promise<void>;
};
/** Trusted secure-store provider; namespace MUST include both full scopeKey and installationId. */
export type ConfigEnrollment = {
  isEnrolled(scopeKey: string, installationId: string): Promise<boolean>;
  enroll(scopeKey: string, installationId: string): Promise<void>;
};
export type ConfigWatermark = Readonly<{ version: number; revision: number }>;
/** Secure-store CAS, always called under the configuration OS lock. Never reset/downshift a used floor. */
export type ConfigWatermarkProvider = {
  read(
    scopeKey: string,
    installationId: string,
  ): Promise<ConfigWatermark | null>;
  advance(
    scopeKey: string,
    installationId: string,
    expected: ConfigWatermark | null,
    next: ConfigWatermark,
  ): Promise<boolean>;
};
export type NativeConfigStoreOptions = {
  integrity: ConfigIntegrity;
  installationId: string;
  enrollment: ConfigEnrollment;
  watermark: ConfigWatermarkProvider;
  /** Optional precomputed full scope/declaration digest; otherwise first operation pins it. */
  scopeKey?: string;
  maxBytes?: number;
  lockTimeoutMs?: number;
  operationTimeoutMs?: number;
  maxConcurrent?: number;
  /** Must use the same trusted wall clock as the client; defaults to Date.now. */
  now?: () => number;
};
const HEX = /^[a-f0-9]{64}$/;
const error = (code: string) => new ConfigError(code);
function bytes(text: string): number {
  // Native encoding must not replace an unpaired surrogate before HMAC verification.
  let size = 0;
  for (let i = 0; i < text.length; i++) {
    const n = text.charCodeAt(i);
    if (n >= 0xd800 && n <= 0xdbff) {
      const low = text.charCodeAt(++i);
      if (!(low >= 0xdc00 && low <= 0xdfff))
        throw error("storage-invalid-utf8");
      size += 4;
    } else if (n >= 0xdc00 && n <= 0xdfff) throw error("storage-invalid-utf8");
    else size += n < 128 ? 1 : n < 2048 ? 2 : 3;
  }
  return size;
}
/** Host-owned adapter. NativeFiles provides sandboxed atomic writes and process/OS locks. */
export class NativeConfigStore implements ConfigStore {
  private key: string | undefined;
  private closed = false;
  private readonly lifetime = new AbortController();
  private readonly pending = new Set<Promise<unknown>>();
  private readonly cleanupErrors: unknown[] = [];
  private readonly maxBytes: number;
  private readonly lockTimeoutMs: number;
  private readonly operationTimeoutMs: number;
  private readonly maxConcurrent: number;
  private highestVersion = 0;
  private highestRevision = 0;
  private readonly files: NativeConfigFiles;
  private readonly options: NativeConfigStoreOptions;
  private readonly installationId: string;
  private readonly enrollment: ConfigEnrollment;
  private readonly watermark: ConfigWatermarkProvider;
  private readonly now: () => number;
  constructor(files: NativeConfigFiles, options: NativeConfigStoreOptions) {
    this.files = files;
    this.options = options;
    this.installationId = options.installationId;
    this.enrollment = options.enrollment;
    this.watermark = options.watermark;
    this.now = options.now ?? Date.now;
    for (const name of [
      "acquireModuleLock",
      "releaseModuleLock",
      "readText",
      "writeTextAtomic",
    ] as const)
      if (typeof files?.[name] !== "function")
        throw error("native-storage-unavailable");
    if (typeof options.integrity?.verify !== "function")
      throw error("integrity-required");
    if (
      !/^[a-f0-9]{32}$/.test(options.installationId) ||
      typeof options.enrollment?.isEnrolled !== "function" ||
      typeof options.enrollment?.enroll !== "function"
    )
      throw error("secure-enrollment-required");
    if (
      typeof options.watermark?.read !== "function" ||
      typeof options.watermark?.advance !== "function"
    )
      throw error("secure-watermark-required");
    this.maxBytes = integer(options.maxBytes ?? 262144, 1, 1048576);
    this.lockTimeoutMs = integer(options.lockTimeoutMs ?? 10000, 1, 60000);
    this.operationTimeoutMs = integer(
      options.operationTimeoutMs ?? 15000,
      1,
      60000,
    );
    this.maxConcurrent = integer(options.maxConcurrent ?? 8, 1, 64);
    if (options.scopeKey !== undefined) this.pin(options.scopeKey);
  }
  private pin(key: string) {
    if (!HEX.test(key) || (this.key !== undefined && this.key !== key))
      throw error("storage-scope-mismatch");
    this.key = key;
    return {
      path: `pointers/configs/${key}.json`,
      lock: `cfg-${key.slice(0, 60)}`,
    };
  }
  private async decode(raw: unknown, key: string) {
    const r = record(raw, ["body", "seal"]);
    if (
      typeof r.body !== "string" ||
      bytes(r.body) > 65536 ||
      typeof r.seal !== "string" ||
      !r.seal.length ||
      r.seal.length > 512
    )
      throw error("storage-invalid-record");
    if ((await this.options.integrity.verify(key, r.body, r.seal)) !== true)
      throw error("storage-invalid-seal");
    let parsed: unknown;
    try {
      parsed = JSON.parse(r.body);
    } catch {
      throw error("storage-invalid-record");
    }
    const b = record(parsed, [
      "schemaVersion",
      "scopeKey",
      "version",
      "maxRevision",
      "last",
      "kills",
    ]);
    if (
      b.schemaVersion !== 1 ||
      b.scopeKey !== key ||
      !Array.isArray(b.kills) ||
      b.kills.length > 128 ||
      b.kills.some((v: unknown) => typeof v !== "string") ||
      new Set(b.kills).size !== b.kills.length
    )
      throw error("storage-invalid-record");
    const version = integer(b.version, 1),
      revision = integer(b.maxRevision, 1);
    const last = record(b.last, ["payload", "signature"]);
    const payload = record(last.payload, [
      "schemaVersion",
      "appId",
      "environment",
      "channel",
      "platform",
      "runtimeId",
      "audienceId",
      "declarationSha256",
      "revision",
      "issuedAt",
      "expiresAt",
      "config",
    ]);
    const signature = record(last.signature, ["algorithm", "keyId", "value"]);
    const config = record(payload.config, [
      "features",
      "disabledModules",
      "disableMode",
    ]);
    if (
      payload.schemaVersion !== 1 ||
      payload.revision !== revision ||
      typeof payload.declarationSha256 !== "string" ||
      !HEX.test(payload.declarationSha256) ||
      signature.algorithm !== "ecdsa-p256-sha256" ||
      typeof signature.keyId !== "string" ||
      typeof signature.value !== "string" ||
      config.disableMode !== "new-entry-and-next-restart" ||
      JSON.stringify(b.kills) !== JSON.stringify(config.disabledModules)
    )
      throw error("storage-invalid-record");
    integer(payload.issuedAt);
    integer(payload.expiresAt, 1);
    return {
      value: { body: r.body, seal: r.seal },
      version,
      revision,
      expiresAt: integer(payload.expiresAt, 1),
    };
  }
  private run<T>(
    key: string,
    signal: AbortSignal,
    work: (path: string, check: () => void) => Promise<T>,
  ): Promise<T> {
    if (this.closed || signal.aborted)
      return Promise.reject(error("cancelled"));
    if (this.pending.size >= this.maxConcurrent)
      return Promise.reject(error("storage-busy"));
    const location = this.pin(key);
    let timedOut = false;
    const check = () => {
      if (this.closed || signal.aborted) throw error("cancelled");
      if (timedOut) throw error("storage-timeout");
    };
    // Logical cancellation returns promptly. Physical IO retains the lock until completion;
    // a token resolving after cancellation is always released before dispose completes.
    let rejectCancel!: (error: unknown) => void;
    const cancelled = new Promise<never>((_, reject) => {
      rejectCancel = reject;
    });
    const abort = () => rejectCancel(error("cancelled"));
    const timer = setTimeout(() => {
      timedOut = true;
      rejectCancel(error("storage-timeout"));
    }, this.operationTimeoutMs);
    signal.addEventListener("abort", abort, { once: true });
    this.lifetime.signal.addEventListener("abort", abort, { once: true });
    const physical = (async () => {
      const token = await this.files.acquireModuleLock(
        location.lock,
        this.lockTimeoutMs,
      );
      if (typeof token !== "string" || !token.length || token.length > 1024)
        throw error("native-lock-protocol");
      try {
        check();
        return await work(location.path, check);
      } finally {
        try {
          const result: unknown = await this.files.releaseModuleLock(token);
          if (result !== undefined && result !== null)
            throw error("native-lock-protocol");
        } catch (failure) {
          this.cleanupErrors.push(failure);
          throw failure;
        }
      }
    })();
    this.pending.add(physical);
    void physical.finally(() => this.pending.delete(physical)).catch(() => {});
    return Promise.race([physical, cancelled]).finally(() => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      this.lifetime.signal.removeEventListener("abort", abort);
    });
  }
  private observe(version: number, revision: number) {
    if (version < this.highestVersion || revision < this.highestRevision)
      throw error("storage-watermark-decreased");
    this.highestVersion = version;
    this.highestRevision = revision;
  }
  private async enrolled(key: string, check: () => void) {
    const value: unknown = await this.enrollment.isEnrolled(
      key,
      this.installationId,
    );
    check();
    if (typeof value !== "boolean") throw error("enrollment-protocol");
    return value;
  }
  private async floor(
    key: string,
    check: () => void,
  ): Promise<ConfigWatermark | null> {
    const raw: unknown = await this.watermark.read(key, this.installationId);
    check();
    if (raw === null) return null;
    const value = record(raw, ["version", "revision"]);
    return Object.freeze({
      version: integer(value.version, 1),
      revision: integer(value.revision, 1),
    });
  }
  private consistent(
    enrolled: boolean,
    floor: ConfigWatermark | null,
    record: { version: number; revision: number } | null,
  ) {
    if (!enrolled) {
      if (floor || record) throw error("storage-enrollment-missing");
      return;
    }
    if (!floor) throw error("storage-watermark-missing");
    if (!record) throw error("storage-record-missing");
    if (record.version !== floor.version || record.revision !== floor.revision)
      throw error("storage-watermark-mismatch");
  }
  read(key: string, signal: AbortSignal): Promise<unknown | null> {
    return this.run(key, signal, async (path, check) => {
      const enrolled = await this.enrolled(key, check);
      const floor = await this.floor(key, check);
      const text: unknown = await this.files.readText(path);
      check();
      if (text === null) {
        this.consistent(enrolled, floor, null);
        if (this.highestVersion > 0) throw error("storage-record-missing");
        return null;
      }
      if (!enrolled) throw error("storage-enrollment-missing");
      if (typeof text !== "string" || bytes(text) > this.maxBytes)
        throw error("storage-byte-limit");
      const decoded = await this.decode(JSON.parse(text) as unknown, key);
      check();
      this.consistent(enrolled, floor, decoded);
      this.observe(decoded.version, decoded.revision);
      return decoded.value;
    });
  }
  compareAndSwap(
    key: string,
    expectedVersion: number,
    next: Readonly<{ body: string; seal: string }>,
    signal: AbortSignal,
  ): Promise<boolean> {
    integer(expectedVersion);
    return this.run(key, signal, async (path, check) => {
      const enrolled = await this.enrolled(key, check);
      const floor = await this.floor(key, check);
      const text: unknown = await this.files.readText(path);
      check();
      let previous: Awaited<ReturnType<NativeConfigStore["decode"]>> | null =
        null;
      if (text !== null) {
        if (!enrolled) throw error("storage-enrollment-missing");
        if (typeof text !== "string" || bytes(text) > this.maxBytes)
          throw error("storage-byte-limit");
        previous = await this.decode(JSON.parse(text) as unknown, key);
        check();
      }
      this.consistent(enrolled, floor, previous);
      if (previous) this.observe(previous.version, previous.revision);
      else if (this.highestVersion > 0) throw error("storage-record-missing");
      // Even a stale CAS must reject corrupted old high-water/kill records.
      if ((previous?.version ?? 0) !== expectedVersion) return false;
      const candidate = await this.decode(next, key);
      check();
      if (
        candidate.version !== expectedVersion + 1 ||
        candidate.revision < (previous?.revision ?? 0)
      )
        throw error("storage-invalid-version");
      const output = JSON.stringify(candidate.value);
      if (bytes(output) > this.maxBytes) throw error("storage-byte-limit");
      if (!enrolled) {
        // Mark BEFORE the first atomic file commit: a crash cannot silently reset a used scope.
        const marked: unknown = await this.enrollment.enroll(
          key,
          this.installationId,
        );
        check();
        if (marked !== undefined && marked !== null)
          throw error("enrollment-protocol");
        if (!(await this.enrolled(key, check)))
          throw error("enrollment-protocol");
      }
      // Advance secure floor BEFORE the file; a partial transaction can close availability,
      // but can never permit an older authentic file to restore an earlier module policy.
      const nextFloor = Object.freeze({
        version: candidate.version,
        revision: candidate.revision,
      });
      const advanced: unknown = await this.watermark.advance(
        key,
        this.installationId,
        floor,
        nextFloor,
      );
      check();
      if (advanced !== true) throw error("storage-watermark-conflict");
      const committedFloor = await this.floor(key, check);
      if (
        !committedFloor ||
        committedFloor.version !== nextFloor.version ||
        committedFloor.revision !== nextFloor.revision
      )
        throw error("storage-watermark-protocol");
      check();
      const result: unknown = await this.files.writeTextAtomic(path, output);
      if (result !== undefined && result !== null)
        throw error("native-write-protocol");
      this.observe(candidate.version, candidate.revision);
      check();
      return true;
    });
  }
  readRecoveryFloor(
    key: string,
    signal: AbortSignal,
  ): Promise<ConfigWatermark> {
    return this.run(key, signal, async (_path, check) => {
      if (!(await this.enrolled(key, check)))
        throw error("storage-enrollment-missing");
      const floor = await this.floor(key, check);
      if (!floor) throw error("storage-watermark-missing");
      this.observe(floor.version, floor.revision);
      return floor;
    });
  }
  recoverTrusted(
    key: string,
    expectedFloor: ConfigWatermark,
    next: Readonly<{ body: string; seal: string }>,
    signal: AbortSignal,
  ): Promise<boolean> {
    const expected = record(expectedFloor, ["version", "revision"]);
    const fixedExpected = Object.freeze({
      version: integer(expected.version, 1),
      revision: integer(expected.revision, 1),
    });
    return this.run(key, signal, async (path, check) => {
      if (!(await this.enrolled(key, check)))
        throw error("storage-enrollment-missing");
      const floor = await this.floor(key, check);
      if (!floor) throw error("storage-watermark-missing");
      this.observe(floor.version, floor.revision);
      if (
        floor.version !== fixedExpected.version ||
        floor.revision !== fixedExpected.revision
      )
        return false;
      // Deliberately do not read/trust the broken configuration file as a recovery source.
      const candidate = await this.decode(next, key);
      check();
      if (
        candidate.version !== floor.version + 1 ||
        candidate.revision < floor.revision
      )
        throw error("storage-invalid-version");
      const checkExpiry = () => {
        if (candidate.expiresAt <= integer(this.now())) throw error("expired");
      };
      checkExpiry();
      const output = JSON.stringify(candidate.value);
      if (bytes(output) > this.maxBytes) throw error("storage-byte-limit");
      const nextFloor = Object.freeze({
        version: candidate.version,
        revision: candidate.revision,
      });
      const advanced: unknown = await this.watermark.advance(
        key,
        this.installationId,
        floor,
        nextFloor,
      );
      check();
      if (advanced !== true) throw error("storage-watermark-conflict");
      const committed = await this.floor(key, check);
      if (
        !committed ||
        committed.version !== nextFloor.version ||
        committed.revision !== nextFloor.revision
      )
        throw error("storage-watermark-protocol");
      checkExpiry();
      check();
      const result: unknown = await this.files.writeTextAtomic(path, output);
      if (result !== undefined && result !== null)
        throw error("native-write-protocol");
      this.observe(candidate.version, candidate.revision);
      check();
      checkExpiry();
      return true;
    });
  }
  async dispose(): Promise<void> {
    this.closed = true;
    this.lifetime.abort();
    await Promise.allSettled([...this.pending]);
    if (this.cleanupErrors.length) throw error("native-lock-release-failed");
  }
}
export function createNativeConfigStore(
  files: NativeConfigFiles,
  options: NativeConfigStoreOptions,
): NativeConfigStore {
  return new NativeConfigStore(files, options);
}
