import { canonicalJson } from "./canonical.ts";
export {
  createScopedKV,
  createMemoryKVBackingStore,
  type ScopedKV,
  type ScopedKVBackingStore,
  type ScopedKVIdentity,
} from "./scoped-kv.ts";
export type Scope = {
  appId: string;
  environment: "development" | "staging" | "production";
  accountId: string;
  moduleId: string;
};
export interface NativeStorageBinding {
  acquireModuleLock(name: string, timeoutMs: number): Promise<string>;
  releaseModuleLock(token: string): Promise<void>;
  readText(path: string): Promise<string | null>;
  writeTextAtomic(path: string, text: string): Promise<void>;
  listChildren(path: string): Promise<{ name: string; isDirectory: boolean }[]>;
}
export type Json =
  | null
  | boolean
  | number
  | string
  | Json[]
  | { [key: string]: Json };
export type Schema<T extends Record<string, Json>> = {
  dataClassification: "non-sensitive";
  version: number;
  validate: (data: unknown) => T;
  migrations?: Record<
    number,
    (previous: Record<string, Json>) => Record<string, Json>
  >;
};
type RecordData = {
  schemaVersion: number;
  data: Record<string, Json>;
  digest: string;
};
export type AccountCleanupReceipt = Readonly<{
  transactionId: string;
  oldEpoch: string;
  nextEpoch: string;
  status: "pending" | "completed";
}>;
export type StorageSessionIdentity = {
  installation: string;
  environment: Scope["environment"];
  accountId: string;
  generation: number;
};
export type IdentityCleanupTarget = {
  identity: StorageSessionIdentity;
  transactionId: string;
  expectedEpoch: string;
};
type AccountState = {
  identityTargets: Record<string, IdentityCleanupTarget>;
  formatVersion: 2;
  account: Omit<Scope, "moduleId">;
  epoch: string;
  scopes: Record<string, Scope>;
  pendingCleanup: null | { oldEpoch: string; nextEpoch: string };
  cleanupReceipts: Record<string, AccountCleanupReceipt>;
};
type Envelope = {
  formatVersion: 1;
  scope: Scope;
  epoch: string;
  revision: number;
  current: RecordData;
  backup: RecordData | null;
};
export type Options<T extends Record<string, Json>> = {
  binding: NativeStorageBinding;
  scope: Scope;
  schema: Schema<T>;
  digest: (value: string) => Promise<string>;
  id: () => string;
  maxBytes?: number;
  maxEntries?: number;
  lockTimeoutMs?: number;
  restoreBackupOnOpen?: boolean;
};
export class StorageError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
function fail(code: string): never {
  throw new StorageError(code);
}
function plain(v: unknown): v is Record<string, unknown> {
  return (
    !!v &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(v))
  );
}
function exact(
  v: unknown,
  keys: string[],
): asserts v is Record<string, unknown> {
  if (
    !plain(v) ||
    Object.keys(v).sort().join("|") !== [...keys].sort().join("|")
  )
    fail("invalid-format");
}
function text(v: unknown) {
  if (typeof v !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v))
    fail("invalid-identity");
}
function scopeValid(scope: Scope) {
  exact(scope, ["appId", "environment", "accountId", "moduleId"]);
  Object.values(scope).forEach(text);
  if (!["development", "staging", "production"].includes(scope.environment))
    fail("invalid-environment");
}
function bytes(s: string) {
  let n = 0;
  for (const c of s) {
    const p = c.codePointAt(0)!;
    if (p >= 0xd800 && p <= 0xdfff) fail("invalid-unicode");
    n += p < 128 ? 1 : p < 2048 ? 2 : p < 65536 ? 3 : 4;
  }
  return n;
}
function cloneData(value: unknown, maxEntries: number): Record<string, Json> {
  let nodes = 0;
  const seen = new Set<object>();
  function visit(v: unknown, depth: number): Json {
    if (++nodes > 10000 || depth > 16) fail("data-limit");
    if (v === null || typeof v === "boolean") return v;
    if (typeof v === "string") {
      if (bytes(v) > 262144) fail("data-limit");
      return v;
    }
    if (typeof v === "number") {
      if (!Number.isFinite(v)) fail("invalid-json");
      return v;
    }
    if (typeof v !== "object" || !v || seen.has(v)) fail("invalid-json");
    seen.add(v);
    if (Array.isArray(v)) {
      const out = v.map((x) => visit(x, depth + 1));
      seen.delete(v);
      return out;
    }
    if (!plain(v)) fail("invalid-json");
    const out: Record<string, Json> = Object.create(null);
    for (const [key, descriptor] of Object.entries(
      Object.getOwnPropertyDescriptors(v),
    )) {
      if (
        !descriptor.enumerable ||
        !("value" in descriptor) ||
        key === "__proto__" ||
        key === "constructor" ||
        /(?:password|token|secret|authorization|cookie|credential|privatekey)/i.test(
          key,
        )
      )
        fail("sensitive-or-invalid-field");
      out[key] = visit(descriptor.value, depth + 1);
    }
    seen.delete(v);
    return out;
  }
  if (!plain(value) || Object.keys(value).length > maxEntries)
    fail("entry-limit");
  return visit(value, 0) as Record<string, Json>;
}
export class ScopedStorage<T extends Record<string, Json>> {
  readonly path: string;
  private options: Options<T>;
  private accountPath: string;
  private epoch = "";
  private disposed = false;
  private constructor(options: Options<T>, path: string, accountPath: string) {
    this.options = options;
    this.path = path;
    this.accountPath = accountPath;
  }
  static async open<T extends Record<string, Json>>(
    input: Options<T>,
  ): Promise<ScopedStorage<T>> {
    if (input.schema.dataClassification !== "non-sensitive")
      fail("sensitive-store-required");
    scopeValid(input.scope);
    const options = {
      ...input,
      scope: { ...input.scope },
      schema: { ...input.schema, migrations: { ...input.schema.migrations } },
      maxBytes: input.maxBytes ?? 262144,
      maxEntries: input.maxEntries ?? 256,
      lockTimeoutMs: input.lockTimeoutMs ?? 30000,
    };
    for (const [n, max] of [
      [options.maxBytes, 1048576],
      [options.maxEntries, 4096],
      [options.lockTimeoutMs, 60000],
      [options.schema.version, 1000000],
    ] as readonly (readonly [number, number])[])
      if (!Number.isSafeInteger(n) || n < 1 || n > max) fail("invalid-options");
    for (const name of [
      "acquireModuleLock",
      "releaseModuleLock",
      "readText",
      "writeTextAtomic",
      "listChildren",
    ] as const)
      if (typeof options.binding?.[name] !== "function")
        fail("missing-native-capability");
    const hash = await options.digest(canonicalJson(options.scope));
    const { moduleId: _, ...account } = options.scope;
    const accountHash = await options.digest(canonicalJson(account));
    if (!/^[a-f0-9]{64}$/.test(hash) || !/^[a-f0-9]{64}$/.test(accountHash))
      fail("invalid-digest");
    const store = new ScopedStorage(
      options,
      `pointers/storage/${hash}.json`,
      `pointers/storage-accounts/${accountHash}.json`,
    );
    await store.lock(async () => {
      store.epoch = await store.accountEpoch(true);
      if (options.restoreBackupOnOpen) await store.restoreUnlocked();
      await store.load(true);
    });
    return store;
  }
  private check() {
    if (this.disposed) fail("disposed");
  }
  private async lock<R>(work: () => Promise<R>): Promise<R> {
    this.check();
    const token = await this.options.binding.acquireModuleLock(
      "foundation-storage",
      this.options.lockTimeoutMs!,
    );
    if (typeof token !== "string" || !token) fail("native-lock-protocol");
    try {
      this.check();
      return await work();
    } finally {
      await this.options.binding.releaseModuleLock(token);
    }
  }
  private newEpoch() {
    const value = this.options.id();
    text(value);
    return value;
  }
  private async accountState(create = false): Promise<AccountState> {
    const { moduleId: _, ...account } = this.options.scope;
    const raw = await this.options.binding.readText(this.accountPath);
    if (raw === null) {
      if (!create) fail("account-state-missing");
      // Never adopt orphaned files: an absent ledger cannot prove fresh storage.
      if ((await this.options.binding.readText(this.path)) !== null)
        fail("account-index-missing");
      const value: AccountState = {
        formatVersion: 2,
        account,
        epoch: this.newEpoch(),
        scopes: {},
        pendingCleanup: null,
        cleanupReceipts: {},
        identityTargets: {},
      };
      await this.writeAccount(value);
      return value;
    }
    if (bytes(raw) > 1048576) fail("account-index-limit");
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      fail("corrupt-account-state");
    }
    if (plain(value) && !Object.hasOwn(value, "cleanupReceipts"))
      value = { ...value, cleanupReceipts: {} };
    if (plain(value) && !Object.hasOwn(value, "identityTargets"))
      value = { ...value, identityTargets: {} };
    exact(value, [
      "identityTargets",
      "cleanupReceipts",
      "formatVersion",
      "account",
      "epoch",
      "scopes",
      "pendingCleanup",
    ]);
    if (value.formatVersion !== 2) fail("unsupported-account-format");
    if (canonicalJson(value.account) !== canonicalJson(account))
      fail("account-scope-mismatch");
    text(value.epoch);
    if (!plain(value.scopes) || Object.keys(value.scopes).length > 4096)
      fail("account-index-limit");
    for (const [hash, scope] of Object.entries(value.scopes)) {
      scopeValid(scope as Scope);
      const { moduleId: ignored, ...owner } = scope as Scope;
      if (
        !/^[a-f0-9]{64}$/.test(hash) ||
        (await this.options.digest(canonicalJson(scope))) !== hash ||
        canonicalJson(owner) !== canonicalJson(account)
      )
        fail("account-index-scope-mismatch");
    }
    if (value.pendingCleanup !== null) {
      exact(value.pendingCleanup, ["oldEpoch", "nextEpoch"]);
      text(value.pendingCleanup.oldEpoch);
      text(value.pendingCleanup.nextEpoch);
      if (
        value.pendingCleanup.nextEpoch !== value.epoch ||
        value.pendingCleanup.oldEpoch === value.epoch
      )
        fail("invalid-cleanup");
    }
    if (
      !plain(value.cleanupReceipts) ||
      Object.keys(value.cleanupReceipts).length > 256
    )
      fail("cleanup-receipt-limit");
    let pendingReceipts = 0;
    for (const [transactionId, receipt] of Object.entries(
      value.cleanupReceipts,
    )) {
      text(transactionId);
      exact(receipt, ["transactionId", "oldEpoch", "nextEpoch", "status"]);
      text(receipt.oldEpoch);
      text(receipt.nextEpoch);
      if (
        receipt.transactionId !== transactionId ||
        receipt.oldEpoch === receipt.nextEpoch ||
        !["pending", "completed"].includes(receipt.status as string)
      )
        fail("invalid-cleanup-receipt");
      if (receipt.status === "pending") {
        pendingReceipts++;
        if (
          !value.pendingCleanup ||
          !plain(value.pendingCleanup) ||
          receipt.oldEpoch !== value.pendingCleanup.oldEpoch ||
          receipt.nextEpoch !== value.pendingCleanup.nextEpoch
        )
          fail("invalid-cleanup-receipt");
      }
    }
    if (
      !plain(value.identityTargets) ||
      Object.keys(value.identityTargets).length > 256
    )
      fail("identity-target-limit");
    for (const [key, target] of Object.entries(value.identityTargets)) {
      exact(target, ["identity", "transactionId", "expectedEpoch"]);
      const identity = this.identity(target.identity);
      const hash = await this.options.digest(canonicalJson(identity));
      if (key !== hash || target.transactionId !== hash)
        fail("identity-target-mismatch");
      text(target.expectedEpoch);
    }
    if (pendingReceipts > 1) fail("invalid-cleanup-receipt");
    return value as unknown as AccountState;
  }
  private async writeAccount(value: AccountState) {
    const raw = JSON.stringify(value);
    if (bytes(raw) > 1048576) fail("account-index-limit");
    await this.options.binding.writeTextAtomic(this.accountPath, raw);
  }
  private async accountEpoch(create: boolean) {
    const value = await this.accountState(create);
    if (value.pendingCleanup) fail("cleanup-pending");
    return value.epoch;
  }
  private increment(revision: number) {
    if (revision >= Number.MAX_SAFE_INTEGER) fail("revision-exhausted");
    return revision + 1;
  }
  private async record(data: unknown, version: number): Promise<RecordData> {
    const cloned = cloneData(data, this.options.maxEntries!);
    const digest = await this.options.digest(
      canonicalJson({ schemaVersion: version, data: cloned }),
    );
    if (!/^[a-f0-9]{64}$/.test(digest)) fail("invalid-digest");
    return { schemaVersion: version, data: cloned, digest };
  }
  private async checkedRecord(value: unknown): Promise<RecordData> {
    exact(value, ["schemaVersion", "data", "digest"]);
    if (
      !Number.isSafeInteger(value.schemaVersion) ||
      (value.schemaVersion as number) < 1 ||
      typeof value.digest !== "string"
    )
      fail("corrupt-record");
    const next = await this.record(value.data, value.schemaVersion as number);
    if (next.digest !== value.digest) fail("corrupt-record");
    return next;
  }
  private async readEnvelope(): Promise<Envelope | null> {
    const raw = await this.options.binding.readText(this.path);
    if (raw === null) return null;
    if (bytes(raw) > this.options.maxBytes!) fail("quota-exceeded");
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      fail("corrupt-storage");
    }
    exact(value, [
      "formatVersion",
      "scope",
      "epoch",
      "revision",
      "current",
      "backup",
    ]);
    if (value.formatVersion !== 1) fail("unsupported-format");
    scopeValid(value.scope as Scope);
    if (canonicalJson(value.scope) !== canonicalJson(this.options.scope))
      fail("scope-mismatch");
    text(value.epoch);
    if (!Number.isSafeInteger(value.revision) || (value.revision as number) < 0)
      fail("invalid-revision");
    return value as unknown as Envelope;
  }
  private async write(value: Envelope) {
    const json = JSON.stringify(value);
    if (bytes(json) > this.options.maxBytes!) fail("quota-exceeded");
    this.check();
    await this.options.binding.writeTextAtomic(this.path, json);
  }
  private async load(migrate = false): Promise<Envelope> {
    if ((await this.accountEpoch(false)) !== this.epoch) fail("stale-account");
    const ledger = await this.accountState();
    const hash = this.path.split("/").pop()!.slice(0, -5);
    let value = await this.readEnvelope();
    if (!value && ledger.scopes[hash]) fail("storage-file-missing");
    if (value && !ledger.scopes[hash]) fail("unindexed-storage-file");
    if (!value || value.epoch !== this.epoch) {
      if (!ledger.scopes[hash]) {
        if (Object.keys(ledger.scopes).length >= 4096)
          fail("account-index-limit");
        ledger.scopes[hash] = { ...this.options.scope };
        // Reserve before file write: crash or write failure remains fail-closed, never CAS ABA.
        await this.writeAccount(ledger);
      }
      value = {
        formatVersion: 1,
        scope: this.options.scope,
        epoch: this.epoch,
        revision: 0,
        current: await this.record(
          this.options.schema.validate({}),
          this.options.schema.version,
        ),
        backup: null,
      };
      await this.write(value);
      return value;
    }
    const current = await this.checkedRecord(value.current);
    if (current.schemaVersion > this.options.schema.version)
      fail("newer-schema");
    if (current.schemaVersion < this.options.schema.version) {
      if (!migrate) fail("migration-required");
      let data = current.data;
      for (
        let version = current.schemaVersion;
        version < this.options.schema.version;
        version++
      ) {
        const fn = this.options.schema.migrations?.[version];
        if (!fn) fail("missing-migration");
        try {
          data = cloneData(
            fn(cloneData(data, this.options.maxEntries!)),
            this.options.maxEntries!,
          );
        } catch {
          fail("migration-failed");
        }
      }
      const next = await this.record(
        this.options.schema.validate(data),
        this.options.schema.version,
      );
      value = {
        ...value,
        revision: this.increment(value.revision),
        current: next,
        backup: current,
      };
      await this.write(value);
    } else {
      this.options.schema.validate(
        cloneData(current.data, this.options.maxEntries!),
      );
    }
    return value;
  }
  async snapshot(): Promise<{ revision: number; data: T }> {
    return this.lock(async () => {
      const v = await this.load();
      return {
        revision: v.revision,
        data: this.options.schema.validate(
          cloneData(v.current.data, this.options.maxEntries!),
        ),
      };
    });
  }
  async get<K extends keyof T>(key: K): Promise<T[K] | undefined> {
    return (await this.snapshot()).data[key];
  }
  async compareAndSwap(revision: number, data: T): Promise<boolean> {
    if (!Number.isSafeInteger(revision) || revision < 0)
      fail("invalid-revision");
    const snapshot = cloneData(data, this.options.maxEntries!);
    return this.lock(async () => {
      const current = await this.load();
      if (current.revision !== revision) return false;
      const checked = this.options.schema.validate(snapshot);
      await this.write({
        ...current,
        revision: this.increment(current.revision),
        current: await this.record(checked, this.options.schema.version),
      });
      return true;
    });
  }
  async set<K extends keyof T & string>(key: K, value: T[K]): Promise<void> {
    const cloned = cloneData({ [key]: value }, this.options.maxEntries!);
    return this.lock(async () => {
      const current = await this.load();
      const data = this.options.schema.validate({
        ...current.current.data,
        ...cloned,
      });
      await this.write({
        ...current,
        revision: this.increment(current.revision),
        current: await this.record(data, this.options.schema.version),
      });
    });
  }
  async remove(key: keyof T & string): Promise<void> {
    return this.lock(async () => {
      const current = await this.load();
      const data = { ...current.current.data };
      delete data[key];
      await this.write({
        ...current,
        revision: this.increment(current.revision),
        current: await this.record(
          this.options.schema.validate(data),
          this.options.schema.version,
        ),
      });
    });
  }
  private async restoreUnlocked(): Promise<void> {
    if ((await this.accountEpoch(false)) !== this.epoch) fail("stale-account");
    const value = await this.readEnvelope();
    if (!value || value.epoch !== this.epoch || !value.backup)
      fail("backup-unavailable");
    const backup = await this.checkedRecord(value.backup);
    if (backup.schemaVersion !== this.options.schema.version)
      fail("backup-schema-mismatch");
    this.options.schema.validate(backup.data);
    await this.write({
      ...value,
      revision: this.increment(value.revision),
      current: backup,
      backup: null,
    });
  }
  async restoreBackup(): Promise<void> {
    return this.lock(() => this.restoreUnlocked());
  }
  async clearAccount(): Promise<void> {
    return this.lock(async () => {
      const state = await this.accountState();
      if (state.pendingCleanup) {
        if (state.pendingCleanup.oldEpoch !== this.epoch) fail("stale-account");
      } else {
        if (state.epoch !== this.epoch) fail("stale-account");
        const nextEpoch = this.newEpoch();
        if (nextEpoch === state.epoch) fail("epoch-reused");
        state.pendingCleanup = { oldEpoch: state.epoch, nextEpoch };
        state.epoch = nextEpoch;
        await this.writeAccount(state);
      }
      await this.cleanupUnlocked(state);
    });
  }
  /** Resume the persisted transaction only; never begins a new logout transaction. */
  async resumeAccountCleanup(): Promise<void> {
    return this.lock(async () => {
      const state = await this.accountState();
      if (!state.pendingCleanup) return;
      await this.cleanupUnlocked(state);
    });
  }
  /** Recovery after process restart, before normal open is permitted. */
  static async resumeAccountCleanup<T extends Record<string, Json>>(
    options: Options<T>,
  ): Promise<void> {
    const helper = await ScopedStorage.cleanupHelper(options);
    await helper.resumeAccountCleanup();
  }
  private static async cleanupHelper<T extends Record<string, Json>>(
    options: Options<T>,
  ): Promise<ScopedStorage<T>> {
    scopeValid(options.scope);
    const { moduleId: _, ...account } = options.scope;
    const hash = await options.digest(canonicalJson(options.scope));
    const accountHash = await options.digest(canonicalJson(account));
    if (!/^[a-f0-9]{64}$/.test(hash) || !/^[a-f0-9]{64}$/.test(accountHash))
      fail("invalid-digest");
    const timeout = options.lockTimeoutMs ?? 30000;
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 60000)
      fail("invalid-options");
    const helper = new ScopedStorage(
      { ...options, maxEntries: 4096, lockTimeoutMs: timeout },
      `pointers/storage/${hash}.json`,
      `pointers/storage-accounts/${accountHash}.json`,
    );
    return helper;
  }
  private identity(value: unknown): StorageSessionIdentity {
    exact(value, ["installation", "environment", "accountId", "generation"]);
    text(value.installation);
    text(value.accountId);
    if (
      value.environment !== this.options.scope.environment ||
      value.accountId !== this.options.scope.accountId ||
      !Number.isSafeInteger(value.generation) ||
      (value.generation as number) < 0
    )
      fail("identity-target-mismatch");
    return value as StorageSessionIdentity;
  }
  /** Explicit pre-publication registration; never call to repair a missing cold target. */
  async prepareSessionIdentity(
    identity: StorageSessionIdentity,
  ): Promise<IdentityCleanupTarget> {
    this.identity(identity);
    return this.lock(async () => {
      const state = await this.accountState();
      if (state.pendingCleanup) fail("cleanup-pending");
      if (state.epoch !== this.epoch) fail("stale-account");
      const key = await this.options.digest(canonicalJson(identity));
      if (!/^[a-f0-9]{64}$/.test(key)) fail("invalid-digest");
      const existing = state.identityTargets[key];
      if (existing) {
        if (
          existing.expectedEpoch !== state.epoch ||
          state.cleanupReceipts[key]
        )
          fail("identity-already-retired");
        return JSON.parse(JSON.stringify(existing)) as IdentityCleanupTarget;
      }
      if (Object.keys(state.identityTargets).length >= 256)
        fail("identity-target-limit");
      const target = {
        identity: { ...identity },
        transactionId: key,
        expectedEpoch: state.epoch,
      };
      state.identityTargets[key] = target;
      await this.writeAccount(state);
      return JSON.parse(JSON.stringify(target)) as IdentityCleanupTarget;
    });
  }
  static async lookupSessionIdentity<T extends Record<string, Json>>(
    options: Options<T>,
    identity: StorageSessionIdentity,
  ): Promise<IdentityCleanupTarget> {
    const helper = await ScopedStorage.cleanupHelper(options);
    helper.identity(identity);
    return helper.lock(async () => {
      const state = await helper.accountState();
      const key = await options.digest(canonicalJson(identity));
      const target = state.identityTargets[key];
      if (!target) fail("identity-target-missing-migration-required");
      return JSON.parse(JSON.stringify(target)) as IdentityCleanupTarget;
    });
  }
  /** Capture BEFORE starting the native session transition; persist this target with its cleanup ticket. */
  async accountCleanupTarget(): Promise<
    Readonly<{ expectedEpoch: string; scope: Scope }>
  > {
    return this.lock(async () => {
      if ((await this.accountEpoch(false)) !== this.epoch)
        fail("stale-account");
      return Object.freeze({
        expectedEpoch: this.epoch,
        scope: Object.freeze({ ...this.options.scope }),
      });
    });
  }
  /** Atomically records ticket+fixed old epoch with pendingCleanup in the SAME account ledger. */
  static async clearAccountTransaction<T extends Record<string, Json>>(
    options: Options<T>,
    input: { transactionId: string; expectedEpoch: string },
  ): Promise<AccountCleanupReceipt> {
    text(input.transactionId);
    text(input.expectedEpoch);
    const helper = await ScopedStorage.cleanupHelper(options);
    return helper.lock(async () => {
      const state = await helper.accountState();
      const existing = Object.hasOwn(state.cleanupReceipts, input.transactionId)
        ? state.cleanupReceipts[input.transactionId]
        : undefined;
      if (existing) {
        if (existing.oldEpoch !== input.expectedEpoch)
          fail("cleanup-transaction-conflict");
        if (existing.status === "completed")
          return Object.freeze({ ...existing });
        await helper.cleanupUnlocked(state);
        return Object.freeze({
          ...state.cleanupReceipts[input.transactionId]!,
        });
      }
      if (state.pendingCleanup) fail("cleanup-pending");
      if (state.epoch !== input.expectedEpoch) fail("stale-account");
      if (Object.keys(state.cleanupReceipts).length >= 256)
        fail("cleanup-receipt-limit");
      const nextEpoch = helper.newEpoch();
      if (
        nextEpoch === state.epoch ||
        Object.values(state.cleanupReceipts).some(
          (r) => r.oldEpoch === nextEpoch || r.nextEpoch === nextEpoch,
        )
      )
        fail("epoch-reused");
      const receipt: AccountCleanupReceipt = {
        transactionId: input.transactionId,
        oldEpoch: input.expectedEpoch,
        nextEpoch,
        status: "pending",
      };
      Object.defineProperty(state.cleanupReceipts, input.transactionId, {
        value: receipt,
        writable: true,
        enumerable: true,
        configurable: true,
      });
      state.pendingCleanup = { oldEpoch: input.expectedEpoch, nextEpoch };
      state.epoch = nextEpoch;
      await helper.writeAccount(state);
      await helper.cleanupUnlocked(state);
      return Object.freeze({ ...state.cleanupReceipts[input.transactionId]! });
    });
  }
  private async cleanupUnlocked(state: AccountState) {
    if (!state.pendingCleanup) return;
    const oldEpoch = state.pendingCleanup.oldEpoch;
    for (const [hash, scope] of Object.entries(state.scopes)) {
      // Trusted scoped index means corrupt unrelated accounts are never opened.
      // Even missing/corrupt target files are overwritten with a data-free tombstone.
      await this.options.binding.writeTextAtomic(
        `pointers/storage/${hash}.json`,
        JSON.stringify({
          formatVersion: 1,
          scope,
          epoch: oldEpoch,
          revision: 0,
          current: await this.record({}, 1),
          backup: null,
        }),
      );
    }
    for (const [id, receipt] of Object.entries(state.cleanupReceipts))
      if (receipt.status === "pending")
        state.cleanupReceipts[id] = { ...receipt, status: "completed" };
    state.pendingCleanup = null;
    await this.writeAccount(state);
  }
  dispose() {
    this.disposed = true;
  }
}
