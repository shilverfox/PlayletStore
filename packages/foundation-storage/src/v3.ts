import type { Json, Schema } from "./index.ts";
export type { Json, Schema } from "./index.ts";

export type StorageIdentityV3 = Readonly<{
  installation: string;
  appId: string;
  environment: "development" | "staging" | "production";
  accountId: string | null;
  generation: number;
}>;
export type StorageFenceV3 = Readonly<{
  installation: string;
  bootId: string;
  realmId: string;
  environment: StorageIdentityV3["environment"];
  generation: number;
  revision: number;
}>;
/** Structural public wire type; this package does not depend on NativeSession. */
export type StorageCurrentV3 = Readonly<{
  protocolVersion: 3;
  identity: StorageIdentityV3;
  fence: StorageFenceV3;
}>;
export type StorageLeaseV3 = Readonly<{
  leaseId: string;
  identity: StorageIdentityV3;
  moduleId: string;
  accountEpoch: string;
}>;
export type StorageOperationV3 = StorageCurrentV3 &
  Readonly<{ leaseId: string }>;
export type StorageOpenReplyV3 = StorageCurrentV3 &
  StorageLeaseV3 &
  Readonly<{
    status: "opened";
    coverageId: string;
    headRevision: number;
  }>;
export type StorageReadReplyV3 = StorageOperationV3 &
  Readonly<{
    status: "read";
    revision: number;
    data: string | null;
  }>;
export type StorageWriteRequestV3 = StorageOperationV3 &
  Readonly<{
    operationId: string;
    expectedRevision: number;
    data: string;
  }>;
export type StorageWriteReplyV3 = StorageOperationV3 &
  Readonly<{
    operationId: string;
    status: "committed";
    revision: number;
  }>;
export type StorageWriteQueryV3 = StorageOperationV3 &
  Readonly<{ operationId: string }>;
export type StorageWriteInspectionV3 = StorageWriteQueryV3 &
  (
    | Readonly<{ status: "committed"; revision: number }>
    | Readonly<{ status: "unknown"; revision: null }>
  );
/** Exactly the native transaction APIs. No generic path, file or flock adapter. */
export interface NativeStorageBindingV3 {
  openStorageLeaseV3(
    input: StorageCurrentV3 & Readonly<{ moduleId: string }>,
  ): Promise<StorageOpenReplyV3>;
  readStorageV3(input: StorageOperationV3): Promise<StorageReadReplyV3>;
  writeStorageAtomicV3(
    input: StorageWriteRequestV3,
  ): Promise<StorageWriteReplyV3>;
  inspectStorageWriteV3(
    input: StorageWriteQueryV3,
  ): Promise<StorageWriteInspectionV3>;
}
export type StorageWriteScopeV3 = Readonly<{
  identity: StorageIdentityV3;
  moduleId: string;
  accountEpoch: string;
}>;
export type StorageWriteDiagnosticV3 = Readonly<{
  scope: StorageWriteScopeV3;
  operationId: string;
  expectedRevision: number;
  purpose: "write" | "migration" | "restore-backup";
  status: "in-flight" | "unknown" | "inspection-unavailable" | "invalid-reply";
}>;
export class StorageV3Error extends Error {
  readonly code: string;
  readonly pendingWrite: StorageWriteDiagnosticV3 | null;
  constructor(
    code: string,
    pendingWrite: StorageWriteDiagnosticV3 | null = null,
  ) {
    super(code);
    this.name = "StorageV3Error";
    this.code = code;
    this.pendingWrite = pendingWrite && Object.freeze({ ...pendingWrite });
  }
}
export type StorageSnapshotV3<T> = Readonly<{ revision: number; data: T }>;
export type StorageReconciledSnapshotV3<T> = Readonly<{ revision: number }> &
  (
    | Readonly<{ schemaStatus: "current"; schemaVersion: number; data: T }>
    | Readonly<{
        schemaStatus: "migration-required" | "newer-schema";
        schemaVersion: number;
        data: Record<string, Json>;
      }>
    | Readonly<{ schemaStatus: "corrupt"; schemaVersion: null; data: null }>
  );
export type StorageReconciliationV3<T> = Readonly<{
  status: "current" | "committed" | "unknown" | "accepted-current";
  operationId: string | null;
  /** Native inspection only. Accepting current never manufactures a commit. */
  writeOutcome: "committed" | "unknown" | null;
  committedRevision: number | null;
  snapshot: StorageReconciledSnapshotV3<T>;
  matchesAttemptedData: boolean | null;
  blocked: boolean;
}>;
export type StorageV3Options<T extends Record<string, Json>> = Readonly<{
  binding: NativeStorageBindingV3;
  current: () => StorageCurrentV3;
  moduleId: string;
  schema: Schema<T>;
  digest: (canonical: string) => Promise<string>;
  /** Must generate fresh globally unique IDs. The local duplicate window is bounded. */
  operationId: () => string;
  maxBytes?: number;
  maxEntries?: number;
}>;
type DataRecord = {
  schemaVersion: number;
  data: Record<string, Json>;
  digest: string;
};
type Envelope = { formatVersion: 3; current: unknown; backup: unknown | null };
type Loaded = {
  revision: number;
  raw: string | null;
  envelope: Envelope;
  current: DataRecord;
};
type WriteAttempt = {
  diagnostic: StorageWriteDiagnosticV3;
  data: string | null;
};
const idPattern = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/;
function fail(code: string): never {
  throw new StorageV3Error(code);
}
function plain(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}
function exact(
  value: unknown,
  names: string[],
): asserts value is Record<string, unknown> {
  if (!plain(value)) fail("E_STORAGE_V3_PROTOCOL");
  const actual = Object.keys(value).sort(),
    expected = [...names].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  )
    fail("E_STORAGE_V3_PROTOCOL");
}
function id(value: unknown): asserts value is string {
  if (typeof value !== "string" || !idPattern.test(value))
    fail("E_STORAGE_V3_IDENTITY");
}
function uint(value: unknown, minimum = 0): asserts value is number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum
  )
    fail("E_STORAGE_V3_INTEGER");
}
function utf8Bytes(value: string): number {
  let size = 0;
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (code >= 0xd800 && code <= 0xdfff) fail("E_STORAGE_V3_UNICODE");
    size += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
  }
  return size;
}
function checkedIdentity(value: unknown): StorageIdentityV3 {
  exact(value, [
    "installation",
    "appId",
    "environment",
    "accountId",
    "generation",
  ]);
  id(value.installation);
  id(value.appId);
  if (
    !["development", "staging", "production"].includes(
      value.environment as string,
    )
  )
    fail("E_STORAGE_V3_IDENTITY");
  if (value.accountId !== null) id(value.accountId);
  uint(value.generation);
  return Object.freeze({ ...value }) as StorageIdentityV3;
}
function current(value: unknown): StorageCurrentV3 {
  exact(value, ["protocolVersion", "identity", "fence"]);
  if (value.protocolVersion !== 3) fail("E_STORAGE_V3_PROTOCOL");
  const identity = checkedIdentity(value.identity);
  exact(value.fence, [
    "installation",
    "bootId",
    "realmId",
    "environment",
    "generation",
    "revision",
  ]);
  const fence = value.fence;
  id(fence.bootId);
  id(fence.realmId);
  uint(fence.revision);
  if (
    fence.installation !== identity.installation ||
    fence.environment !== identity.environment ||
    fence.generation !== identity.generation
  )
    fail("E_STORAGE_V3_IDENTITY");
  return Object.freeze({
    protocolVersion: 3,
    identity: Object.freeze({ ...identity }) as StorageIdentityV3,
    fence: Object.freeze({ ...fence }) as StorageFenceV3,
  });
}
function identityKey(identity: StorageIdentityV3): string {
  return JSON.stringify([
    identity.installation,
    identity.appId,
    identity.environment,
    identity.accountId,
    identity.generation,
  ]);
}
/** Fixed wire3 quote/key/number semantics, independent from the old V2 codec. */
function canonical(value: Json): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail("E_STORAGE_V3_JSON");
    const text = JSON.stringify(value);
    if (!/[eE]/.test(text)) return text;
    const [coefficient, exponent] = text.toLowerCase().split("e");
    const negative = coefficient!.startsWith("-");
    const unsigned = negative ? coefficient!.slice(1) : coefficient!;
    const dot = unsigned.indexOf(".");
    const digits = unsigned.replace(".", "");
    const point = (dot < 0 ? unsigned.length : dot) + Number(exponent);
    const plain =
      point <= 0
        ? "0." + "0".repeat(-point) + digits
        : point >= digits.length
          ? digits + "0".repeat(point - digits.length)
          : digits.slice(0, point) + "." + digits.slice(point);
    return (negative ? "-" : "") + plain;
  }
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return (
    "{" +
    Object.keys(value)
      .sort()
      .map((key) => JSON.stringify(key) + ":" + canonical(value[key]!))
      .join(",") +
    "}"
  );
}
function cloneData(value: unknown, maxEntries: number): Record<string, Json> {
  let nodes = 0;
  const seen = new Set<object>();
  function visit(input: unknown, depth: number): Json {
    if (++nodes > 10000 || depth > 16) fail("E_STORAGE_V3_DATA_LIMIT");
    if (input === null || typeof input === "boolean") return input;
    if (typeof input === "number") {
      if (!Number.isFinite(input)) fail("E_STORAGE_V3_JSON");
      return input;
    }
    if (typeof input === "string") {
      if (utf8Bytes(input) > 262144) fail("E_STORAGE_V3_DATA_LIMIT");
      return input;
    }
    if (!input || typeof input !== "object" || seen.has(input))
      fail("E_STORAGE_V3_JSON");
    seen.add(input);
    if (Array.isArray(input)) {
      const result: Json[] = [];
      const descriptors = Object.getOwnPropertyDescriptors(input);
      for (let i = 0; i < input.length; i++) {
        const descriptor = descriptors[String(i)];
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable)
          fail("E_STORAGE_V3_JSON");
        result.push(visit(descriptor.value, depth + 1));
      }
      seen.delete(input);
      return result;
    }
    if (!plain(input)) fail("E_STORAGE_V3_JSON");
    const output: Record<string, Json> = Object.create(null);
    for (const [key, descriptor] of Object.entries(
      Object.getOwnPropertyDescriptors(input),
    )) {
      if (utf8Bytes(key) > 262144) fail("E_STORAGE_V3_DATA_LIMIT");
      if (
        !descriptor.enumerable ||
        !("value" in descriptor) ||
        key === "__proto__" ||
        key === "constructor" ||
        /(?:password|token|secret|authorization|cookie|credential|privatekey)/i.test(
          key,
        )
      )
        fail("E_STORAGE_V3_SENSITIVE_OR_INVALID_FIELD");
      output[key] = visit(descriptor.value, depth + 1);
    }
    seen.delete(input);
    return output;
  }
  if (!plain(value) || Object.keys(value).length > maxEntries)
    fail("E_STORAGE_V3_ENTRY_LIMIT");
  return visit(value, 0) as Record<string, Json>;
}
function nativeCode(error: unknown): string | undefined {
  return error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

/** A per-identity schema adapter. Native owns transaction locking and durability. */
export class ScopedStorageV3<T extends Record<string, Json>> {
  readonly lease: StorageLeaseV3;
  private readonly options: StorageV3Options<T>;
  private readonly initial: StorageCurrentV3;
  private readonly maxBytes: number;
  private readonly maxEntries: number;
  private pending: WriteAttempt | null = null;
  private readonly recentIds = new Set<string>();
  private tail: Promise<void> = Promise.resolve();
  private queued = 0;
  private disposed = false;

  private constructor(
    options: StorageV3Options<T>,
    initial: StorageCurrentV3,
    lease: StorageLeaseV3,
  ) {
    this.options = {
      ...options,
      schema: {
        ...options.schema,
        migrations: { ...options.schema.migrations },
      },
    };
    this.initial = initial;
    this.lease = Object.freeze({
      ...lease,
      identity: Object.freeze({ ...lease.identity }),
    });
    this.maxBytes = options.maxBytes ?? 262144;
    this.maxEntries = options.maxEntries ?? 256;
  }
  /** Acquires a native lease only. Default values remain virtual until a write. */
  static async open<T extends Record<string, Json>>(
    options: StorageV3Options<T>,
  ): Promise<ScopedStorageV3<T>> {
    if (options.schema?.dataClassification !== "non-sensitive")
      fail("E_STORAGE_V3_SENSITIVE_STORE_REQUIRED");
    if (
      typeof options.schema.validate !== "function" ||
      typeof options.digest !== "function" ||
      typeof options.operationId !== "function" ||
      typeof options.current !== "function"
    )
      fail("E_STORAGE_V3_OPTIONS");
    id(options.moduleId);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(options.moduleId))
      fail("E_STORAGE_V3_IDENTITY");
    for (const [value, maximum] of [
      [options.schema.version, 1000000],
      [options.maxBytes ?? 262144, 1048576],
      [options.maxEntries ?? 256, 4096],
    ] as const) {
      uint(value, 1);
      if (value > maximum) fail("E_STORAGE_V3_OPTIONS");
    }
    for (const name of [
      "openStorageLeaseV3",
      "readStorageV3",
      "writeStorageAtomicV3",
      "inspectStorageWriteV3",
    ] as const)
      if (typeof options.binding?.[name] !== "function")
        fail("E_STORAGE_V3_MISSING_NATIVE_CAPABILITY");
    const initial = current(options.current());
    const request = Object.freeze({ ...initial, moduleId: options.moduleId });
    const reply: unknown = await options.binding.openStorageLeaseV3(request);
    exact(reply, [
      "protocolVersion",
      "identity",
      "fence",
      "moduleId",
      "leaseId",
      "accountEpoch",
      "status",
      "coverageId",
      "headRevision",
    ]);
    checkEcho(reply, request);
    if (reply.status !== "opened") fail("E_STORAGE_V3_PROTOCOL");
    id(reply.leaseId);
    id(reply.accountEpoch);
    id(reply.coverageId);
    uint(reply.headRevision);
    const store = new ScopedStorageV3(options, initial, {
      leaseId: reply.leaseId,
      identity: initial.identity,
      moduleId: options.moduleId,
      accountEpoch: reply.accountEpoch,
    });
    store.capture();
    return store;
  }
  get pendingWrite(): StorageWriteDiagnosticV3 | null {
    return this.pending && Object.freeze({ ...this.pending.diagnostic });
  }
  dispose(): void {
    this.disposed = true;
  }
  private capture(): StorageCurrentV3 {
    if (this.disposed) fail("E_STORAGE_V3_DISPOSED");
    const fresh = current(this.options.current());
    if (
      identityKey(fresh.identity) !== identityKey(this.initial.identity) ||
      fresh.fence.bootId !== this.initial.fence.bootId ||
      fresh.fence.realmId !== this.initial.fence.realmId
    )
      fail("E_STORAGE_V3_STALE_INSTANCE");
    return fresh;
  }
  private request(): StorageOperationV3 {
    return Object.freeze({ ...this.capture(), leaseId: this.lease.leaseId });
  }
  private serial<R>(work: () => Promise<R>): Promise<R> {
    if (this.queued >= 32)
      return Promise.reject(new StorageV3Error("E_STORAGE_V3_BUSY"));
    this.queued++;
    const result = this.tail.then(() => {
      this.capture();
      return work();
    });
    this.tail = result.then(
      () => {},
      () => {},
    );
    return result.finally(() => {
      this.queued--;
    });
  }
  private ready(): void {
    this.capture();
    if (this.pending)
      throw new StorageV3Error(
        "E_STORAGE_V3_RECONCILE_REQUIRED",
        this.pending.diagnostic,
      );
  }
  private async record(data: unknown, version: number): Promise<DataRecord> {
    const checked = cloneData(data, this.maxEntries);
    let digest: string;
    try {
      digest = await this.options.digest(
        canonical({ schemaVersion: version, data: checked }),
      );
    } catch {
      fail("E_STORAGE_V3_DIGEST_UNAVAILABLE");
    }
    if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest))
      fail("E_STORAGE_V3_DIGEST");
    return { schemaVersion: version, data: checked, digest };
  }
  private async checkedRecord(value: unknown): Promise<DataRecord> {
    exact(value, ["schemaVersion", "data", "digest"]);
    uint(value.schemaVersion, 1);
    const result = await this.record(value.data, value.schemaVersion);
    if (result.digest !== value.digest) fail("E_STORAGE_V3_CORRUPT_RECORD");
    return result;
  }
  private async readRaw(): Promise<{ revision: number; raw: string | null }> {
    const request = this.request();
    const reply: unknown = await this.options.binding.readStorageV3(request);
    this.capture();
    exact(reply, [
      "protocolVersion",
      "identity",
      "fence",
      "leaseId",
      "status",
      "revision",
      "data",
    ]);
    checkEcho(reply, request);
    uint(reply.revision);
    if (
      reply.status !== "read" ||
      !(reply.data === null || typeof reply.data === "string") ||
      (reply.data === null) !== (reply.revision === 0)
    )
      fail("E_STORAGE_V3_PROTOCOL");
    if (reply.data !== null && utf8Bytes(reply.data) > this.maxBytes)
      fail("E_STORAGE_V3_QUOTA");
    return { revision: reply.revision, raw: reply.data };
  }
  private async decodeEnvelope(raw: string | null): Promise<Envelope> {
    if (raw === null) {
      const initial = await this.record(
        this.options.schema.validate({}),
        this.options.schema.version,
      );
      return { formatVersion: 3, current: initial, backup: null };
    }
    let envelope: unknown;
    try {
      envelope = JSON.parse(raw);
    } catch {
      fail("E_STORAGE_V3_CORRUPT_DATA");
    }
    exact(envelope, ["formatVersion", "current", "backup"]);
    if (envelope.formatVersion !== 3) fail("E_STORAGE_V3_UNSUPPORTED_FORMAT");
    return envelope as Envelope;
  }
  private async read(): Promise<{
    revision: number;
    raw: string | null;
    envelope: Envelope;
  }> {
    const value = await this.readRaw();
    return { ...value, envelope: await this.decodeEnvelope(value.raw) };
  }
  private async reconciledSnapshot(value: {
    revision: number;
    raw: string | null;
  }): Promise<StorageReconciledSnapshotV3<T>> {
    try {
      const envelope = await this.decodeEnvelope(value.raw),
        record = await this.checkedRecord(envelope.current);
      if (record.schemaVersion !== this.options.schema.version)
        return {
          revision: value.revision,
          schemaStatus:
            record.schemaVersion < this.options.schema.version
              ? "migration-required"
              : "newer-schema",
          schemaVersion: record.schemaVersion,
          data: cloneData(record.data, this.maxEntries),
        };
      const data = this.options.schema.validate(
        cloneData(record.data, this.maxEntries),
      );
      return {
        revision: value.revision,
        schemaStatus: "current",
        schemaVersion: record.schemaVersion,
        data: cloneData(data, this.maxEntries) as T,
      };
    } catch (error) {
      if (
        ["E_STORAGE_V3_DIGEST", "E_STORAGE_V3_DIGEST_UNAVAILABLE"].includes(
          nativeCode(error) ?? "",
        )
      )
        throw error;
      return {
        revision: value.revision,
        schemaStatus: "corrupt",
        schemaVersion: null,
        data: null,
      };
    }
  }
  private async load(migrate = true): Promise<Loaded> {
    const result = await this.read();
    let record = await this.checkedRecord(result.envelope.current);
    if (record.schemaVersion > this.options.schema.version)
      fail("E_STORAGE_V3_NEWER_SCHEMA");
    if (record.schemaVersion < this.options.schema.version) {
      if (!migrate) fail("E_STORAGE_V3_MIGRATION_REQUIRED");
      let data = record.data;
      for (
        let version = record.schemaVersion;
        version < this.options.schema.version;
        version++
      ) {
        const migration = this.options.schema.migrations?.[version];
        if (!migration) fail("E_STORAGE_V3_MISSING_MIGRATION");
        try {
          data = cloneData(
            migration(cloneData(data, this.maxEntries)),
            this.maxEntries,
          );
        } catch {
          fail("E_STORAGE_V3_MIGRATION_FAILED");
        }
      }
      const next = await this.record(
        this.options.schema.validate(data),
        this.options.schema.version,
      );
      const envelope: Envelope = {
        formatVersion: 3,
        current: next,
        backup: record,
      };
      const revision = await this.commit(
        result.revision,
        envelope,
        "migration",
      );
      record = next;
      return {
        revision,
        raw: this.encode(envelope),
        envelope,
        current: record,
      };
    }
    this.options.schema.validate(cloneData(record.data, this.maxEntries));
    this.capture();
    return { ...result, current: record };
  }
  private encode(envelope: Envelope): string {
    const raw = canonical(envelope as unknown as Json);
    if (utf8Bytes(raw) > this.maxBytes) fail("E_STORAGE_V3_QUOTA");
    return raw;
  }
  private nextId(): string {
    const value = this.options.operationId();
    id(value);
    if (this.recentIds.has(value)) fail("E_STORAGE_V3_OPERATION_ID_REUSED");
    this.recentIds.add(value);
    while (this.recentIds.size > 128)
      this.recentIds.delete(this.recentIds.values().next().value!);
    return value;
  }
  private async inspect(
    attempt: WriteAttempt,
  ): Promise<
    | { status: "committed"; revision: number }
    | { status: "unknown"; revision: null }
  > {
    const request = Object.freeze({
      ...this.request(),
      operationId: attempt.diagnostic.operationId,
    });
    const reply: unknown =
      await this.options.binding.inspectStorageWriteV3(request);
    this.capture();
    exact(reply, [
      "protocolVersion",
      "identity",
      "fence",
      "leaseId",
      "operationId",
      "status",
      "revision",
    ]);
    checkEcho(reply, request);
    if (reply.status === "unknown" && reply.revision === null)
      return { status: "unknown", revision: null };
    if (reply.status !== "committed") fail("E_STORAGE_V3_PROTOCOL");
    uint(reply.revision, 1);
    if (reply.revision !== attempt.diagnostic.expectedRevision + 1)
      fail("E_STORAGE_V3_OPERATION_CONFLICT");
    return { status: "committed", revision: reply.revision };
  }
  private async commit(
    revision: number,
    envelope: Envelope,
    purpose: StorageWriteDiagnosticV3["purpose"],
  ): Promise<number> {
    this.ready();
    uint(revision);
    if (revision === Number.MAX_SAFE_INTEGER)
      fail("E_STORAGE_V3_REVISION_EXHAUSTED");
    const data = this.encode(envelope),
      operationId = this.nextId();
    const attempt: WriteAttempt = {
      data,
      diagnostic: Object.freeze({
        operationId,
        scope: Object.freeze({
          identity: this.lease.identity,
          moduleId: this.lease.moduleId,
          accountEpoch: this.lease.accountEpoch,
        }),
        expectedRevision: revision,
        purpose,
        status: "in-flight",
      }),
    };
    const request = Object.freeze({
      ...this.request(),
      operationId,
      expectedRevision: revision,
      data,
    });
    this.pending = attempt;
    try {
      const reply: unknown =
        await this.options.binding.writeStorageAtomicV3(request);
      this.capture();
      exact(reply, [
        "protocolVersion",
        "identity",
        "fence",
        "leaseId",
        "operationId",
        "status",
        "revision",
      ]);
      checkEcho(reply, {
        ...request,
        data: undefined,
        expectedRevision: undefined,
      });
      if (reply.status !== "committed" || reply.revision !== revision + 1)
        fail("E_STORAGE_V3_PROTOCOL");
      this.pending = null;
      return revision + 1;
    } catch (error) {
      if (
        nativeCode(error) === "E_STORAGE_V3_STALE_INSTANCE" ||
        nativeCode(error) === "E_STORAGE_V3_DISPOSED"
      )
        throw error;
      if (nativeCode(error) === "E_STORAGE_CAS_CONFLICT") {
        this.pending = null;
        throw new StorageV3Error("E_STORAGE_CAS_CONFLICT");
      }
      attempt.diagnostic = Object.freeze({
        ...attempt.diagnostic,
        status:
          error instanceof StorageV3Error
            ? "invalid-reply"
            : "inspection-unavailable",
      });
      try {
        const inspected = await this.inspect(attempt);
        if (inspected.status === "committed") {
          this.pending = null;
          return inspected.revision;
        }
        attempt.diagnostic = Object.freeze({
          ...attempt.diagnostic,
          status: "unknown",
        });
      } catch {
        /* Keep the exact attempt blocked; no alternate UUID or CAS write. */
      }
      throw new StorageV3Error(
        "E_STORAGE_V3_RECONCILE_REQUIRED",
        attempt.diagnostic,
      );
    }
  }
  async snapshot(): Promise<StorageSnapshotV3<T>> {
    return this.serial(async () => {
      this.ready();
      const value = await this.load();
      const data = this.options.schema.validate(
        cloneData(value.current.data, this.maxEntries),
      );
      this.capture();
      return {
        revision: value.revision,
        data: cloneData(data, this.maxEntries) as T,
      };
    });
  }
  async get<K extends keyof T>(key: K): Promise<T[K] | undefined> {
    return (await this.snapshot()).data[key];
  }
  async compareAndSwap(revision: number, data: T): Promise<boolean> {
    uint(revision);
    const copy = cloneData(data, this.maxEntries);
    return this.serial(async () => {
      this.ready();
      const current = await this.load(false);
      if (current.revision !== revision) return false;
      const next = await this.record(
        this.options.schema.validate(copy),
        this.options.schema.version,
      );
      try {
        await this.commit(
          revision,
          { ...current.envelope, current: next },
          "write",
        );
        return true;
      } catch (error) {
        if (nativeCode(error) === "E_STORAGE_CAS_CONFLICT") return false;
        throw error;
      }
    });
  }
  async set<K extends keyof T & string>(key: K, value: T[K]): Promise<void> {
    const copy = cloneData({ [key]: value }, this.maxEntries);
    return this.serial(async () => {
      this.ready();
      const current = await this.load();
      const next = await this.record(
        this.options.schema.validate({ ...current.current.data, ...copy }),
        this.options.schema.version,
      );
      await this.commit(
        current.revision,
        { ...current.envelope, current: next },
        "write",
      );
    });
  }
  async remove(key: keyof T & string): Promise<void> {
    return this.serial(async () => {
      this.ready();
      const current = await this.load(),
        data = { ...current.current.data };
      delete data[key];
      const next = await this.record(
        this.options.schema.validate(data),
        this.options.schema.version,
      );
      await this.commit(
        current.revision,
        { ...current.envelope, current: next },
        "write",
      );
    });
  }
  async restoreBackup(): Promise<void> {
    return this.serial(async () => {
      this.ready();
      const current = await this.read();
      if (current.envelope.backup === null)
        fail("E_STORAGE_V3_BACKUP_UNAVAILABLE");
      const backup = await this.checkedRecord(current.envelope.backup);
      if (backup.schemaVersion !== this.options.schema.version)
        fail("E_STORAGE_V3_BACKUP_SCHEMA_MISMATCH");
      this.options.schema.validate(cloneData(backup.data, this.maxEntries));
      await this.commit(
        current.revision,
        { formatVersion: 3, current: backup, backup: null },
        "restore-backup",
      );
    });
  }
  /** Query the original UUID, then read native current state without migration.
   * Unknown stays blocked unless the caller explicitly accepts a re-read revision.
   * Acceptance abandons outcome inference; it never retries the old business write.
   */
  /** Import a saved scope-bound diagnostic for query only, never for replay. */
  async resumeWrite(
    diagnostic: StorageWriteDiagnosticV3,
  ): Promise<StorageReconciliationV3<T>> {
    exact(diagnostic, [
      "scope",
      "operationId",
      "expectedRevision",
      "purpose",
      "status",
    ]);
    exact(diagnostic.scope, ["identity", "moduleId", "accountEpoch"]);
    const identity = checkedIdentity(diagnostic.scope.identity);
    id(diagnostic.scope.moduleId);
    id(diagnostic.scope.accountEpoch);
    id(diagnostic.operationId);
    uint(diagnostic.expectedRevision);
    if (diagnostic.expectedRevision === Number.MAX_SAFE_INTEGER)
      fail("E_STORAGE_V3_REVISION_EXHAUSTED");
    if (
      !(["write", "migration", "restore-backup"] as unknown[]).includes(
        diagnostic.purpose,
      ) ||
      !(
        [
          "in-flight",
          "unknown",
          "inspection-unavailable",
          "invalid-reply",
        ] as unknown[]
      ).includes(diagnostic.status)
    )
      fail("E_STORAGE_V3_PROTOCOL");
    const recovery = Object.freeze({
      ...diagnostic,
      scope: Object.freeze({
        identity,
        moduleId: diagnostic.scope.moduleId,
        accountEpoch: diagnostic.scope.accountEpoch,
      }),
      status: "in-flight" as const,
    });
    return this.serial(async () => {
      this.ready();
      if (
        identityKey(recovery.scope.identity) !==
          identityKey(this.lease.identity) ||
        recovery.scope.moduleId !== this.lease.moduleId ||
        recovery.scope.accountEpoch !== this.lease.accountEpoch
      )
        fail("E_STORAGE_V3_STALE_RECOVERY");
      this.pending = { diagnostic: recovery, data: null };
      this.recentIds.add(recovery.operationId);
      while (this.recentIds.size > 128)
        this.recentIds.delete(this.recentIds.values().next().value!);
      return this.reconcile();
    });
  }
  async reconcileCurrent(
    options?: Readonly<{
      acceptCurrent: Readonly<{ operationId: string; revision: number }>;
    }>,
  ): Promise<StorageReconciliationV3<T>> {
    let captured: typeof options;
    if (options) {
      exact(options, ["acceptCurrent"]);
      exact(options.acceptCurrent, ["operationId", "revision"]);
      id(options.acceptCurrent.operationId);
      uint(options.acceptCurrent.revision);
      captured = Object.freeze({
        acceptCurrent: Object.freeze({ ...options.acceptCurrent }),
      });
    }
    return this.serial(() => this.reconcile(captured));
  }
  private async reconcile(
    options?: Readonly<{
      acceptCurrent: Readonly<{ operationId: string; revision: number }>;
    }>,
  ): Promise<StorageReconciliationV3<T>> {
    const attempt = this.pending;
    let inspection: Awaited<ReturnType<ScopedStorageV3<T>["inspect"]>> | null =
      null;
    if (attempt) {
      try {
        inspection = await this.inspect(attempt);
      } catch (error) {
        if (
          nativeCode(error) === "E_STORAGE_V3_STALE_INSTANCE" ||
          nativeCode(error) === "E_STORAGE_V3_DISPOSED"
        )
          throw error;
        throw new StorageV3Error(
          "E_STORAGE_V3_RECONCILE_REQUIRED",
          attempt.diagnostic,
        );
      }
    }
    const current = await this.readRaw();
    const snapshot = await this.reconciledSnapshot(current);
    this.capture();
    if (!attempt) {
      if (options) fail("E_STORAGE_V3_RECONCILIATION_MISMATCH");
      return {
        status: "current",
        operationId: null,
        writeOutcome: null,
        committedRevision: null,
        snapshot,
        matchesAttemptedData: null,
        blocked: false,
      };
    }
    const matches = attempt.data === null ? null : current.raw === attempt.data;
    if (inspection?.status === "committed") {
      if (current.revision < inspection.revision) fail("E_STORAGE_V3_PROTOCOL");
      this.pending = null;
      return {
        status: "committed",
        operationId: attempt.diagnostic.operationId,
        writeOutcome: "committed",
        committedRevision: inspection.revision,
        snapshot,
        matchesAttemptedData: matches,
        blocked: false,
      };
    }
    attempt.diagnostic = Object.freeze({
      ...attempt.diagnostic,
      status: "unknown",
    });
    if (options) {
      exact(options, ["acceptCurrent"]);
      exact(options.acceptCurrent, ["operationId", "revision"]);
      uint(options.acceptCurrent.revision);
      if (
        options.acceptCurrent.operationId !== attempt.diagnostic.operationId ||
        options.acceptCurrent.revision !== current.revision
      )
        fail("E_STORAGE_V3_RECONCILIATION_MISMATCH");
      this.pending = null;
    }
    return {
      status: options ? "accepted-current" : "unknown",
      operationId: attempt.diagnostic.operationId,
      writeOutcome: "unknown",
      committedRevision: null,
      snapshot,
      matchesAttemptedData: matches,
      blocked: !options,
    };
  }
}
function checkEcho(reply: Record<string, unknown>, request: object): void {
  try {
    for (const [key, value] of Object.entries(request)) {
      if (value === undefined) continue;
      if (canonical(reply[key] as Json) !== canonical(value as Json))
        fail("E_STORAGE_V3_PROTOCOL");
    }
  } catch {
    fail("E_STORAGE_V3_PROTOCOL");
  }
}
export function createScopedStorageV3<T extends Record<string, Json>>(
  options: StorageV3Options<T>,
): Promise<ScopedStorageV3<T>> {
  return ScopedStorageV3.open(options);
}
