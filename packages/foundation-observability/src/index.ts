import type { ModuleScope } from "@foundation/core";
import { validateDiagnostic, type Diagnostic } from "./diagnostics.ts";
export * from "./diagnostics.ts";
export * from "./metrics.ts";
export * from "./crash-apm.ts";
export * from "./ring-logger.ts";
export type Level = "debug" | "info" | "warn" | "error" | "critical";
export type Context = {
  appId: string;
  hostVersion: string;
  runtimeId: string;
  releaseId: string;
  buildId: string;
};
export type EventInput = {
  level: Level;
  event: string;
  moduleId?: string;
  sessionId?: string;
  requestId?: string;
  data?: unknown;
  diagnostic?: Diagnostic;
};
export type Entry = Context &
  Omit<EventInput, "data"> & { id: string; time: number; data: unknown };
export type Batch = { schemaVersion: 1; id: string; entries: Entry[] };
export interface Storage {
  read(): Promise<string | null>;
  writeAtomic(value: string): Promise<void>;
}
export interface Sink {
  send(batch: Batch, signal: AbortSignal): Promise<{ ack: string }>;
}
type State = {
  schemaVersion: 1;
  entries: Entry[];
  batch: { id: string; ids: string[] } | null;
};
export class DiagnosticError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
    this.name = "DiagnosticError";
  }
}
const fail = (code: string): never => {
  throw new DiagnosticError(code);
};
const levels: Level[] = ["debug", "info", "warn", "error", "critical"];
function identifier(v: unknown): asserts v is string {
  if (
    typeof v !== "string" ||
    v.length > 200 ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:@/-]*$/.test(v)
  )
    fail("invalid-identifier");
}
function bytes(text: string) {
  let size = 0;
  for (const c of text) {
    const n = c.codePointAt(0)!;
    size += n <= 127 ? 1 : n <= 2047 ? 2 : n <= 65535 ? 3 : 4;
  }
  return size;
}
/** Key-aware redaction that preserves safe diagnostic metadata while strictly masking secrets. */
export function redactSensitiveFields(input: unknown): unknown {
  const sensitiveKey =
    /(authorization|cookie|token|password|secret|credential|apikey|api_key|privatekey|private_key)/i;
  const ancestors = new Set<object>();
  function visit(value: unknown, depth: number): unknown {
    if (depth > 8) return "[TRUNCATED]";
    if (
      value === null ||
      value === undefined ||
      typeof value === "boolean" ||
      typeof value === "number" ||
      typeof value === "string"
    ) {
      return value;
    }
    if (typeof value !== "object") return "[REDACTED]";
    if (ancestors.has(value)) return "[CIRCULAR]";
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        return value.slice(0, 128).map((item) => visit(item, depth + 1));
      }
      const out: Record<string, unknown> = Object.create(null);
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = sensitiveKey.test(k) ? "[REDACTED]" : visit(v, depth + 1);
      }
      return out;
    } finally {
      ancestors.delete(value);
    }
  }
  return visit(input, 0);
}
/** Free-form strings are deliberately redacted, including URLs and error messages. */
export function redact(input: unknown): unknown {
  const ancestors = new Set<object>();
  let nodes = 0;
  let chars = 0;
  function visit(value: unknown, depth: number): unknown {
    if (++nodes > 512 || depth > 8) fail("data-limit");
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) fail("invalid-data");
      return value;
    }
    if (typeof value === "string") {
      chars += value.length;
      if (chars > 32768) fail("data-limit");
      return "[REDACTED]";
    }
    if (typeof value !== "object") return fail("invalid-data");
    if (ancestors.has(value)) fail("circular-data");
    if (
      !Array.isArray(value) &&
      Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null
    )
      fail("invalid-data");
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        if (value.length > 128) fail("data-limit");
        const items = [];
        for (let i = 0; i < value.length; i++) {
          const property = Object.getOwnPropertyDescriptor(value, String(i));
          if (!property || !("value" in property)) return fail("accessor-data");
          items.push(visit(property.value, depth + 1));
        }
        return items;
      }
      const descriptors = Object.getOwnPropertyDescriptors(value);
      const keys = Object.keys(descriptors);
      if (keys.length > 64) fail("data-limit");
      const result: Record<string, unknown> = Object.create(null);
      for (const key of keys) {
        if (key.length > 64 || !/^[A-Za-z][A-Za-z0-9_.-]*$/.test(key))
          fail("invalid-data-key");
        const property = descriptors[key]!;
        if (!("value" in property)) fail("accessor-data");
        result[key] =
          /(authorization|cookie|token|password|secret|credential|header|email|phone|account|user)/i.test(
            key,
          )
            ? "[REDACTED]"
            : visit(property.value, depth + 1);
      }
      return result;
    } finally {
      ancestors.delete(value);
    }
  }
  return visit(input ?? null, 0);
}
export type Options = {
  context: Context;
  storage: Storage;
  sink: Sink;
  id: () => string;
  owner?: ModuleScope | undefined;
  now?: () => number;
  random?: () => number;
  sampleRate?: number;
  maxEvents?: number;
  maxBytes?: number;
  maxEventBytes?: number;
  batchSize?: number;
  uploadTimeoutMs?: number;
};
const empty = (): State => ({ schemaVersion: 1, entries: [], batch: null });
export class Observability {
  private options: Options;
  private state: State = empty();
  private queue: Promise<unknown> = Promise.resolve();
  private flight: Promise<"acked" | "empty" | "retained"> | null = null;
  private controller: AbortController | null = null;
  private epoch = 0;
  private closed = false;
  private cleaning = false;
  private producerPending = false;
  private maxEvents: number;
  private maxBytes: number;
  private eventBytes: number;
  private batchSize: number;
  private timeout: number;
  private rate: number;
  private constructor(options: Options) {
    for (const key of [
      "appId",
      "hostVersion",
      "runtimeId",
      "releaseId",
      "buildId",
    ] as const)
      identifier(options.context[key]);
    this.options = {
      ...options,
      context: Object.freeze({
        appId: options.context.appId,
        hostVersion: options.context.hostVersion,
        runtimeId: options.context.runtimeId,
        releaseId: options.context.releaseId,
        buildId: options.context.buildId,
      }),
    };
    this.maxEvents = options.maxEvents ?? 256;
    this.maxBytes = options.maxBytes ?? 262144;
    this.eventBytes = options.maxEventBytes ?? 8192;
    this.batchSize = options.batchSize ?? Math.min(32, this.maxEvents);
    this.timeout = options.uploadTimeoutMs ?? 15000;
    this.rate = options.sampleRate ?? 1;
    for (const v of [
      this.maxEvents,
      this.maxBytes,
      this.eventBytes,
      this.batchSize,
      this.timeout,
    ])
      if (!Number.isSafeInteger(v) || v < 1) fail("invalid-options");
    if (
      this.maxEvents > 10000 ||
      this.maxBytes > 16 * 1024 * 1024 ||
      this.eventBytes > this.maxBytes ||
      this.batchSize > this.maxEvents ||
      this.timeout > 120000 ||
      !Number.isFinite(this.rate) ||
      this.rate < 0 ||
      this.rate > 1
    )
      fail("invalid-options");
  }
  static async create(options: Options): Promise<Observability> {
    const client = new Observability(options);
    const raw = await options.storage.read();
    if (raw !== null) client.state = client.restore(raw);
    options.owner?.add(() => client.dispose());
    return client;
  }
  private restore(raw: string): State {
    if (typeof raw !== "string" || bytes(raw) > this.maxBytes)
      fail("invalid-storage");
    let parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch {
      fail("invalid-storage");
    }
    if (
      parsed?.schemaVersion !== 1 ||
      !Array.isArray(parsed.entries) ||
      parsed.entries.length > this.maxEvents ||
      Object.keys(parsed).sort().join() !== "batch,entries,schemaVersion"
    )
      fail("invalid-storage");
    const entries = parsed.entries.map((entry: any) => {
      if (
        !entry ||
        typeof entry !== "object" ||
        Object.keys(entry).some(
          (k) =>
            ![
              "appId",
              "hostVersion",
              "runtimeId",
              "releaseId",
              "buildId",
              "id",
              "time",
              "event",
              "level",
              "moduleId",
              "sessionId",
              "requestId",
              "data",
              "diagnostic",
            ].includes(k),
        )
      )
        fail("invalid-storage");
      for (const key of [
        "appId",
        "hostVersion",
        "runtimeId",
        "releaseId",
        "buildId",
        "id",
        "event",
      ])
        identifier(entry[key]);
      for (const key of ["moduleId", "sessionId", "requestId"])
        if (entry[key] !== undefined) identifier(entry[key]);
      if (
        !levels.includes(entry.level) ||
        !Number.isSafeInteger(entry.time) ||
        entry.time < 0
      )
        fail("invalid-storage");
      const diagnostic =
        entry.diagnostic === undefined
          ? undefined
          : validateDiagnostic(entry.diagnostic);
      if (
        diagnostic &&
        diagnostic.kind !== "performance" &&
        (diagnostic.buildId !== entry.buildId ||
          (entry.moduleId !== undefined &&
            diagnostic.moduleId !== entry.moduleId))
      )
        fail("diagnostic-build-mismatch");
      const result = {
        ...entry,
        data: redact(entry.data),
        ...(diagnostic === undefined ? {} : { diagnostic }),
      };
      if (bytes(JSON.stringify(result)) > this.eventBytes)
        fail("invalid-storage");
      return result as Entry;
    });
    const ids = new Set(entries.map((e: Entry) => e.id));
    if (ids.size !== entries.length) fail("invalid-storage");
    const batch = parsed.batch;
    if (batch !== null) {
      if (
        !batch ||
        Object.keys(batch).sort().join() !== "id,ids" ||
        !Array.isArray(batch.ids) ||
        !batch.ids.length ||
        batch.ids.length > this.batchSize ||
        new Set(batch.ids).size !== batch.ids.length ||
        batch.ids.some((id: unknown) => !ids.has(id))
      )
        fail("invalid-storage");
      identifier(batch.id);
    }
    const restored: State = { schemaVersion: 1, entries, batch };
    if (bytes(JSON.stringify(restored)) > this.maxBytes)
      fail("invalid-storage");
    return restored;
  }
  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work, work);
    this.queue = result.catch(() => {});
    return result;
  }
  private async commit(next: State) {
    if (bytes(JSON.stringify(next)) > this.maxBytes) fail("capacity");
    await this.options.storage.writeAtomic(JSON.stringify(next));
    this.state = next;
  }
  private uniqueId() {
    const id = this.options.id();
    identifier(id);
    if (
      this.state.entries.some((e) => e.id === id) ||
      this.state.batch?.id === id
    )
      fail("duplicate-id");
    return id;
  }
  private sizeWithBatch(state: State) {
    return bytes(
      JSON.stringify({
        ...state,
        batch: state.batch ?? {
          id: "x".repeat(200),
          ids: state.entries.slice(0, this.batchSize).map((e) => e.id),
        },
      }),
    );
  }
  record(
    input: EventInput,
  ): Promise<{ status: "accepted" | "sampled" | "capacity"; evicted: number }> {
    // Copy and redact synchronously before the caller can mutate its objects.
    const epoch = this.epoch;
    let prepared: Omit<Entry, "id">;
    try {
      if (this.closed) fail("disposed");
      if (this.cleaning) fail("account-clearing");
      if (!levels.includes(input.level)) fail("invalid-level");
      identifier(input.event);
      const optional: Record<string, string> = {};
      for (const k of ["moduleId", "sessionId", "requestId"] as const)
        if (input[k] !== undefined) {
          identifier(input[k]);
          optional[k] = input[k];
        }
      const time = (this.options.now ?? Date.now)();
      if (!Number.isSafeInteger(time) || time < 0) fail("invalid-clock");
      const property = Object.getOwnPropertyDescriptor(input, "diagnostic");
      if (property && !("value" in property)) fail("accessor-data");
      const diagnostic =
        property?.value === undefined
          ? undefined
          : validateDiagnostic(property.value);
      if (
        diagnostic &&
        diagnostic.kind !== "performance" &&
        (diagnostic.buildId !== this.options.context.buildId ||
          (input.moduleId !== undefined &&
            diagnostic.moduleId !== input.moduleId))
      )
        fail("diagnostic-build-mismatch");
      prepared = {
        ...this.options.context,
        ...optional,
        event: input.event,
        level: input.level,
        time,
        data: redact(input.data),
        ...(diagnostic === undefined ? {} : { diagnostic }),
      };
    } catch (e) {
      return Promise.reject(e);
    }
    return this.serialize(async () => {
      if (this.closed) fail("disposed");
      if (this.cleaning || epoch !== this.epoch) fail("account-clearing");
      if (prepared.level !== "critical") {
        const random = (this.options.random ?? Math.random)();
        if (!Number.isFinite(random) || random < 0 || random >= 1)
          fail("invalid-random");
        if (random >= this.rate) return { status: "sampled", evicted: 0 };
      }
      const entry = { ...prepared, id: this.uniqueId() };
      if (bytes(JSON.stringify(entry)) > this.eventBytes)
        fail("event-too-large");
      const entries = [...this.state.entries, entry];
      let evicted = 0;
      while (
        entries.length > this.maxEvents ||
        this.sizeWithBatch({ ...this.state, entries }) > this.maxBytes
      ) {
        const index = entries.findIndex(
          (e) =>
            e.id !== entry.id &&
            e.level !== "critical" &&
            !this.state.batch?.ids.includes(e.id),
        );
        if (index < 0) return { status: "capacity", evicted: 0 };
        entries.splice(index, 1);
        evicted++;
      }
      await this.commit({ ...this.state, entries });
      return { status: "accepted", evicted };
    });
  }
  flush(): Promise<"acked" | "empty" | "retained"> {
    if (this.closed) return Promise.reject(new DiagnosticError("disposed"));
    if (this.cleaning)
      return Promise.reject(new DiagnosticError("account-clearing"));
    if (this.flight) return this.flight;
    if (this.producerPending) return Promise.resolve("retained");
    const epoch = this.epoch;
    const controller = new AbortController();
    this.controller = controller;
    const flight = (async () => {
      const batch = await this.serialize(async () => {
        if (this.closed || epoch !== this.epoch) return null;
        if (!this.state.entries.length) return null;
        if (!this.state.batch) {
          const next = {
            ...this.state,
            batch: {
              id: this.uniqueId(),
              ids: this.state.entries.slice(0, this.batchSize).map((e) => e.id),
            },
          };
          await this.commit(next);
        }
        return {
          schemaVersion: 1 as const,
          id: this.state.batch!.id,
          entries: this.state.batch!.ids.map(
            (id) => this.state.entries.find((e) => e.id === id)!,
          ),
        };
      });
      if (!batch) return "empty" as const;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const ack = await new Promise<{ ack: string }>((resolve, reject) => {
          const abort = () => reject(new DiagnosticError("cancelled"));
          controller.signal.addEventListener("abort", abort, { once: true });
          timer = setTimeout(() => controller.abort(), this.timeout);
          if (controller.signal.aborted) {
            abort();
            return;
          }
          this.producerPending = true;
          Promise.resolve()
            .then(() => {
              if (controller.signal.aborted)
                throw new DiagnosticError("cancelled");
              return this.options.sink.send(
                JSON.parse(JSON.stringify(batch)),
                controller.signal,
              );
            })
            .then(resolve, reject)
            .finally(() => {
              this.producerPending = false;
              controller.signal.removeEventListener("abort", abort);
            });
        });
        if (ack?.ack !== batch.id) return "retained" as const;
        return await this.serialize(async () => {
          if (epoch !== this.epoch || this.closed || controller.signal.aborted)
            return "retained" as const;
          const ids = new Set(batch.entries.map((e) => e.id));
          await this.commit({
            ...this.state,
            entries: this.state.entries.filter((e) => !ids.has(e.id)),
            batch: null,
          });
          return "acked" as const;
        });
      } catch {
        return "retained" as const;
      } finally {
        if (timer) clearTimeout(timer);
      }
    })();
    this.flight = flight;
    void flight
      .finally(() => {
        if (this.flight === flight) {
          this.flight = null;
          this.controller = null;
        }
      })
      .catch(() => {});
    return flight;
  }
  /** Call before starting the next account. Failure rejects and must be retried. */
  clearAccount(): Promise<void> {
    this.cleaning = true;
    this.epoch++;
    this.controller?.abort();
    return this.serialize(async () => {
      await this.commit(empty());
      this.cleaning = false;
    });
  }
  diagnostics(limit = Math.min(20, this.maxEvents)): Entry[] {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > this.maxEvents)
      throw new DiagnosticError("invalid-limit");
    return JSON.parse(
      JSON.stringify(this.state.entries.slice(-limit)),
    ) as Entry[];
  }
  snapshot() {
    return {
      events: this.state.entries.length,
      bytes: bytes(JSON.stringify(this.state)),
      pendingBatch: this.state.batch?.id ?? null,
      closed: this.closed,
    };
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.epoch++;
    this.controller?.abort();
  }
}
