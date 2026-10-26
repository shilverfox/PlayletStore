export type ScopeErrorCode = "cancelled" | "timeout" | "disposed";
export class ScopeError extends Error {
  readonly code: ScopeErrorCode;
  constructor(code: ScopeErrorCode) {
    super(code);
    this.name = "ScopeError";
    this.code = code;
  }
}
export type ScopeIdentity = { moduleId: string; sessionId: string };
export class ModuleScope {
  readonly identity: Readonly<ScopeIdentity>;
  private readonly controller = new AbortController();
  private resources = new Set<() => void>();
  get signal(): AbortSignal {
    return this.controller.signal;
  }
  constructor(identity: ScopeIdentity) {
    if (!identity.moduleId || !identity.sessionId)
      throw new Error("Scope identity must be non-empty");
    this.identity = Object.freeze({ ...identity });
  }
  /** Register an idempotent release function. Registration after disposal releases immediately. */
  add(release: () => void): () => void {
    let active = true;
    const wrapped = () => {
      if (!active) return;
      active = false;
      this.resources.delete(wrapped);
      release();
    };
    if (this.signal.aborted) wrapped();
    else this.resources.add(wrapped);
    return wrapped;
  }
  dispose(): unknown[] {
    if (this.signal.aborted) return [];
    this.controller.abort();
    const errors: unknown[] = [];
    for (const release of [...this.resources]) {
      try {
        release();
      } catch (error) {
        errors.push(error);
      }
    }
    return errors;
  }
  run<T>(
    work: (signal: AbortSignal) => T | Promise<T>,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<T> {
    if (
      options.timeoutMs !== undefined &&
      (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)
    )
      return Promise.reject(new Error("timeoutMs must be positive"));
    if (this.signal.aborted) return Promise.reject(new ScopeError("disposed"));
    return new Promise<T>((resolve, reject) => {
      const task = new AbortController();
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (error: unknown, value?: T) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        this.signal.removeEventListener("abort", cancelled);
        options.signal?.removeEventListener("abort", cancelled);
        if (error !== null) reject(error);
        else resolve(value as T);
      };
      const cancel = (code: ScopeErrorCode) => {
        finish(new ScopeError(code));
        task.abort();
      };
      const cancelled = () => cancel("cancelled");
      this.signal.addEventListener("abort", cancelled, { once: true });
      options.signal?.addEventListener("abort", cancelled, { once: true });
      if (options.signal?.aborted) {
        cancelled();
        return;
      }
      if (options.timeoutMs !== undefined)
        timer = setTimeout(() => cancel("timeout"), options.timeoutMs);
      Promise.resolve()
        .then(() => {
          if (!settled) return work(task.signal);
        })
        .then(
          (value) => finish(null, value as T),
          (error) =>
            finish(
              error === null ? new Error("Task rejected with null") : error,
            ),
        );
    });
  }
}

export class TypedEventBus<Events extends object> {
  private listeners = new Map<keyof Events, Set<(payload: unknown) => void>>();
  subscribe<K extends keyof Events>(
    scope: ModuleScope,
    event: K,
    listener: (payload: Events[K]) => void,
  ): () => void {
    if (scope.signal.aborted) return () => {};
    const set =
      this.listeners.get(event) ?? new Set<(payload: unknown) => void>();
    const wrapped = (payload: unknown) => {
      if (!scope.signal.aborted) listener(payload as Events[K]);
    };
    set.add(wrapped);
    this.listeners.set(event, set);
    return scope.add(() => {
      set.delete(wrapped);
      if (!set.size) this.listeners.delete(event);
    });
  }
  /** Delivery isolates listener errors so one module cannot prevent other deliveries. */
  emit<K extends keyof Events>(event: K, payload: Events[K]): unknown[] {
    const errors: unknown[] = [];
    for (const listener of [...(this.listeners.get(event) ?? [])]) {
      try {
        listener(payload);
      } catch (error) {
        errors.push(error);
      }
    }
    return errors;
  }
}

export type InitializationTask = {
  id: string;
  dependencies?: readonly string[];
  required: boolean;
  timeoutMs: number;
  run: (signal: AbortSignal) => void | Promise<void>;
};
export type InitializationResult = {
  status: "ready" | "degraded" | "blocked";
  tasks: Record<
    string,
    { status: "succeeded" | "failed" | "skipped"; error?: unknown }
  >;
};
/** Validate whole graph before effects; sequential execution keeps initialization ordering deterministic. */
export async function initialize(
  tasks: readonly InitializationTask[],
  scope: ModuleScope,
): Promise<InitializationResult> {
  const indexed = new Map<string, InitializationTask>();
  for (const task of tasks) {
    if (!task.id || indexed.has(task.id))
      throw new Error(`Duplicate or empty task: ${task.id}`);
    if (!Number.isFinite(task.timeoutMs) || task.timeoutMs <= 0)
      throw new Error(`Invalid timeout: ${task.id}`);
    indexed.set(task.id, task);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: InitializationTask[] = [];
  const visit = (id: string) => {
    if (visiting.has(id)) throw new Error(`Dependency cycle: ${id}`);
    if (visited.has(id)) return;
    const task = indexed.get(id);
    if (!task) throw new Error(`Missing dependency: ${id}`);
    visiting.add(id);
    for (const dependency of task.dependencies ?? []) visit(dependency);
    visiting.delete(id);
    visited.add(id);
    ordered.push(task);
  };
  for (const task of tasks) visit(task.id);
  const result: InitializationResult = {
    status: "ready",
    tasks: Object.create(null),
  };
  for (const task of ordered) {
    if (
      scope.signal.aborted ||
      (task.dependencies ?? []).some(
        (id) => result.tasks[id]?.status !== "succeeded",
      )
    ) {
      result.tasks[task.id] = { status: "skipped" };
    } else {
      try {
        await scope.run(task.run, { timeoutMs: task.timeoutMs });
        result.tasks[task.id] = { status: "succeeded" };
      } catch (error) {
        result.tasks[task.id] = { status: "failed", error };
      }
    }
    // Both branches above assign this task's result before the status is read.
    if (result.tasks[task.id]!.status !== "succeeded")
      result.status = task.required
        ? "blocked"
        : result.status === "ready"
          ? "degraded"
          : result.status;
  }
  if (scope.signal.aborted) result.status = "blocked";
  return result;
}
