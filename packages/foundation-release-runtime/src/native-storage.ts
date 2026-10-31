import { validateFailureCommit } from "@foundation/release-contracts";
import { validatePolicyCancellation } from "./index.ts";
import { validateHealthCommit } from "./health-commit.ts";
import {
  COMBO_RECORD_CAPACITY,
  validateHealthOutbox,
} from "./health-outbox.ts";
import { canonicalJson } from "@foundation/module-runtime";
import type { CacheIntegrity, ComboStorage, SealedState } from "./index.ts";
import type { Scope } from "./validator.ts";
export interface NativeComboFiles {
  acquireModuleLock(name: string, timeoutMs: number): Promise<string>;
  releaseModuleLock(token: string): Promise<void>;
  readText(path: string): Promise<string | null>;
  writeTextAtomic(path: string, text: string): Promise<void>;
}
export type NativeComboOptions = {
  scope: Scope;
  digest: (text: string) => Promise<string>;
  integrity: CacheIntegrity;
  maxBytes?: number;
  lockTimeoutMs?: number;
};
function exact(value: any, keys: string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join("|") !== keys.sort().join("|")
  )
    throw Error("Invalid combo storage structure");
}
function bytes(text: string) {
  let n = 0;
  for (const c of text) {
    const p = c.codePointAt(0)!;
    if (p >= 0xd800 && p <= 0xdfff) throw Error("Invalid Unicode");
    n += p < 128 ? 1 : p < 2048 ? 2 : p < 65536 ? 3 : 4;
  }
  return n;
}
/** Native binding must implement atomic rename and cross-process OS locks. No JS mutex fallback. */
export class NativeComboStorage implements ComboStorage {
  readonly path: string;
  readonly lockName: string;
  private binding: NativeComboFiles;
  private options: NativeComboOptions;
  private constructor(
    binding: NativeComboFiles,
    options: NativeComboOptions,
    hash: string,
  ) {
    this.binding = binding;
    this.options = options;
    this.path = `pointers/release-combos/${hash}.json`;
    this.lockName = `rc-${hash.slice(0, 60)}`;
  }
  static async create(binding: NativeComboFiles, options: NativeComboOptions) {
    exact(options.scope, ["appId", "environment", "channel"]);
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(options.scope.appId) ||
      !["development", "staging", "production"].includes(
        options.scope.environment,
      ) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(options.scope.channel)
    )
      throw Error("Invalid combo scope");
    for (const k of [
      "acquireModuleLock",
      "releaseModuleLock",
      "readText",
      "writeTextAtomic",
    ] as const)
      if (typeof binding?.[k] !== "function")
        throw Error("Missing native combo capability");
    const maxBytes = options.maxBytes ?? 1048576,
      lockTimeoutMs = options.lockTimeoutMs ?? 30000;
    if (
      !Number.isSafeInteger(maxBytes) ||
      maxBytes < 1 ||
      maxBytes > 1048576 ||
      !Number.isSafeInteger(lockTimeoutMs) ||
      lockTimeoutMs < 1 ||
      lockTimeoutMs > 120000
    )
      throw Error("Invalid combo storage limits");
    const hash = await options.digest(canonicalJson(options.scope));
    if (!/^[a-f0-9]{64}$/.test(hash)) throw Error("Invalid scope digest");
    return new NativeComboStorage(
      binding,
      { ...options, scope: { ...options.scope }, maxBytes, lockTimeoutMs },
      hash,
    );
  }
  private async locked<T>(work: () => Promise<T>): Promise<T> {
    const token = await this.binding.acquireModuleLock(
      this.lockName,
      this.options.lockTimeoutMs!,
    );
    if (typeof token !== "string" || !token)
      throw Error("Invalid native lock token");
    try {
      return await work();
    } finally {
      await this.binding.releaseModuleLock(token);
    }
  }
  private async decode(text: string): Promise<SealedState> {
    if (typeof text !== "string" || bytes(text) > this.options.maxBytes!)
      throw Error("Combo storage byte limit");
    const value = JSON.parse(text);
    exact(value, ["state", "seal"]);
    const s = value.state;
    exact(s, [
      ...(Object.hasOwn(s, "healthOutbox") ? ["healthOutbox"] : []),
      ...(Object.hasOwn(s, "healthCommit") ? ["healthCommit"] : []),
      ...(Object.hasOwn(s, "failureCommit") ? ["failureCommit"] : []),
      ...(Object.hasOwn(s, "policyCancellation") ? ["policyCancellation"] : []),
      "schemaVersion",
      "revision",
      "maxGeneration",
      "decisionReleaseId",
      "current",
      "previous",
      "candidate",
      "launching",
      "records",
    ]);
    if (
      s.schemaVersion !== 1 ||
      !Number.isSafeInteger(s.revision) ||
      s.revision < 0 ||
      !Number.isSafeInteger(s.maxGeneration) ||
      s.maxGeneration < 0 ||
      typeof value.seal !== "string" ||
      !value.seal ||
      value.seal.length > 1024 ||
      !s.records ||
      typeof s.records !== "object" ||
      Array.isArray(s.records) ||
      Object.keys(s.records).length >
        (s.healthOutbox ? COMBO_RECORD_CAPACITY : 4)
    )
      throw Error("Invalid combo state");
    const id = (x: unknown) =>
      typeof x === "string" && /^r-[a-f0-9]{64}$/.test(x);
    for (const k of ["decisionReleaseId", "current", "previous", "candidate"])
      if (s[k] !== null && !id(s[k])) throw Error("Invalid combo pointer");
    for (const [key, record] of Object.entries(s.records) as [string, any][]) {
      exact(record, [
        "schemaVersion",
        "appId",
        "environment",
        "channel",
        "generation",
        "releaseId",
        "platform",
        "runtimeId",
        "spec",
        "releaseSignature",
        "artifacts",
      ]);
      if (
        !id(key) ||
        !record ||
        record.releaseId !== key ||
        !Number.isSafeInteger(record.generation) ||
        record.generation < 1 ||
        record.generation > s.maxGeneration ||
        record.appId !== this.options.scope.appId ||
        record.environment !== this.options.scope.environment ||
        record.channel !== this.options.scope.channel ||
        !Array.isArray(record.artifacts) ||
        record.artifacts.length < 1 ||
        record.artifacts.length > 64
      )
        throw Error("Invalid combo record scope");
      for (const artifact of record.artifacts)
        exact(artifact, ["manifest", "signature"]);
    }
    validateHealthOutbox(s, this.options.scope);
    if (
      s.healthOutbox &&
      s.healthOutbox.scopeKey !==
        (await this.options.digest(canonicalJson(this.options.scope)))
    )
      throw Error("Invalid combo outbox scope");
    if (
      Object.hasOwn(s, "policyCancellation") &&
      s.policyCancellation !== null
    ) {
      validatePolicyCancellation(s.policyCancellation);
      if (
        s.launching !== null ||
        s.policyCancellation.scopeKey !==
          (await this.options.digest(canonicalJson(this.options.scope)))
      )
        throw Error("Invalid combo cancellation scope");
    }
    if (Object.hasOwn(s, "healthCommit") && s.healthCommit !== null) {
      validateHealthCommit(s.healthCommit);
      if (
        s.launching !== null ||
        s.policyCancellation != null ||
        s.failureCommit != null ||
        s.current !== s.healthCommit.releaseId ||
        s.records[s.healthCommit.releaseId]?.generation !==
          s.healthCommit.generation ||
        s.healthCommit.scopeKey !==
          (await this.options.digest(canonicalJson(this.options.scope)))
      )
        throw Error("Invalid combo health scope or state");
    }
    if (Object.hasOwn(s, "failureCommit") && s.failureCommit !== null) {
      validateFailureCommit(s.failureCommit);
      if (
        s.launching !== null ||
        s.policyCancellation != null ||
        s.healthCommit != null ||
        s.current === s.failureCommit.releaseId ||
        s.candidate === s.failureCommit.releaseId ||
        s.records[s.failureCommit.releaseId]?.generation !==
          s.failureCommit.generation ||
        s.failureCommit.scopeKey !==
          (await this.options.digest(canonicalJson(this.options.scope)))
      )
        throw Error("Invalid combo failure scope or state");
    }
    if (s.launching !== null) {
      const l = s.launching;
      exact(l, [
        "id",
        "releaseId",
        "generation",
        "revision",
        "realmId",
        "moduleIds",
      ]);
      if (
        typeof l.id !== "string" ||
        !l.id ||
        typeof l.realmId !== "string" ||
        !l.realmId ||
        !id(l.releaseId) ||
        !Number.isSafeInteger(l.generation) ||
        l.generation < 1 ||
        l.generation > s.maxGeneration ||
        l.revision !== s.revision ||
        !Array.isArray(l.moduleIds) ||
        !l.moduleIds.length ||
        l.moduleIds.length > 64 ||
        l.moduleIds.some((m: unknown) => typeof m !== "string" || !m) ||
        new Set(l.moduleIds).size !== l.moduleIds.length
      )
        throw Error("Invalid combo launch");
    }
    for (const x of [
      s.current,
      s.previous,
      s.candidate,
      s.launching?.releaseId,
    ])
      if (x && !Object.hasOwn(s.records, x))
        throw Error("Missing combo record");
    if (
      (await this.options.integrity.verify(canonicalJson(s), value.seal)) !==
      true
    )
      throw Error("Combo integrity rejected");
    return value;
  }
  private async readUnlocked() {
    const text = await this.binding.readText(this.path);
    return text === null ? null : this.decode(text);
  }
  read(): Promise<SealedState | null> {
    return this.locked(() => this.readUnlocked());
  }
  async compareAndSwap(
    expectedRevision: number,
    next: SealedState,
  ): Promise<boolean> {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      throw Error("Invalid expected revision");
    // Snapshot before awaiting the OS lock; caller mutations cannot change persisted bytes.
    const text = JSON.stringify(next);
    const snapshot = await this.decode(text);
    if (snapshot.state.revision !== expectedRevision + 1)
      throw Error("Invalid next revision");
    return this.locked(async () => {
      const current = await this.readUnlocked();
      if ((current?.state.revision ?? 0) !== expectedRevision) return false;
      await this.binding.writeTextAtomic(this.path, text);
      return true;
    });
  }
}
