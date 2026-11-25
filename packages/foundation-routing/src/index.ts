export type RouteOwner = Readonly<{ moduleId: string; sessionId: string }>;
export type RouteSchema<T = unknown> = Readonly<{
  parse: (value: unknown) => T;
}>;
export type RouteTarget =
  | Readonly<{ kind: "native"; screen: string }>
  | Readonly<{ kind: "rn"; screen: string; moduleId: string }>;
export type RouteDefinition = Readonly<{
  routeId: string;
  target: RouteTarget;
  paramsSchema: RouteSchema;
  resultSchema: RouteSchema;
  requiresLogin?: boolean;
  allowedApps?: readonly string[];
  allowedEnvironments?: readonly string[];
  requiredCapabilities?: readonly string[];
}>;
export type RoutingSnapshot = Readonly<{
  appId: string;
  environmentId: string;
  environmentGeneration: number;
  sessionGeneration: number;
  authenticated: boolean;
  ready: boolean;
  capabilities: readonly string[];
  modules: Readonly<
    Record<
      string,
      Readonly<{
        installed: boolean;
        enabled: boolean;
        compatible: boolean;
        sessionId?: string;
      }>
    >
  >;
}>;
export type BlockReason =
  | "host-not-ready"
  | "login-required"
  | "module-not-installed"
  | "module-disabled"
  | "module-not-ready";
export type RoutingFailure =
  | "invalid-parameters"
  | "invalid-result"
  | "route-missing"
  | "registry-changed"
  | "invalid-owner"
  | "invalid-host-state"
  | "app-incompatible"
  | "environment-incompatible"
  | "capability-unavailable"
  | "module-incompatible"
  | "module-unavailable"
  | "stale-generation"
  | "timeout"
  | "queue-full"
  | "host-navigation";
export type RoutingOutcome<T = unknown> =
  | Readonly<{ kind: "success"; value: T }>
  | Readonly<{ kind: "cancelled"; reason: string }>
  | Readonly<{ kind: "failed"; code: RoutingFailure }>;
export type RouteTask<T = unknown> = Readonly<{
  requestId: string;
  result: Promise<RoutingOutcome<T>>;
  cancel: () => void;
}>;
export type NavigationEntry = Readonly<{
  requestId: string;
  routeId: string;
  target: RouteTarget;
  params: unknown;
  owner: RouteOwner;
  recipient: RouteOwner;
  appId: string;
  environmentId: string;
  environmentGeneration: number;
  sessionGeneration: number;
}>;
export interface HostNavigationAdapter {
  open(
    entry: NavigationEntry,
    options: { signal: AbortSignal },
  ): void | Promise<void>;
  close(
    entry: NavigationEntry,
    options: { reason: string; signal: AbortSignal },
  ): void | Promise<void>;
}
export type DeepLinkPolicy = Readonly<{
  origins: readonly string[];
  allowedSources: readonly string[];
  pathPrefix?: string;
}>;
export class RoutingError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`Routing ${code}`);
    this.name = "RoutingError";
    this.code = code;
  }
}
function identifier(value: string): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)
  );
}
function ownerValid(owner: RouteOwner): boolean {
  return [owner.moduleId, owner.sessionId].every(
    (value) =>
      typeof value === "string" &&
      value.length > 0 &&
      value.length <= 256 &&
      !/[\x00-\x1f]/.test(value),
  );
}
function unique(values: readonly string[]): void {
  if (
    !Array.isArray(values) ||
    new Set(values).size !== values.length ||
    values.some((value) => typeof value !== "string" || !value)
  )
    throw new RoutingError("invalid-definition");
}
/** Portable, bounded bridge data: rejects cyclic/non-JSON instances and freezes copies. */
function copyData(value: unknown): unknown {
  let count = 0,
    textUnits = 0;
  const seen = new WeakSet<object>();
  const walk = (input: unknown, depth: number): unknown => {
    if (++count > 2048 || depth > 16) throw new RoutingError("oversized-data");
    if (input === null || input === undefined || typeof input === "boolean")
      return input;
    if (typeof input === "string") {
      textUnits += input.length;
      if (input.length > 4096 || textUnits > 32768)
        throw new RoutingError("oversized-data");
      return input;
    }
    if (typeof input === "number") {
      if (!Number.isFinite(input)) throw new RoutingError("invalid-data");
      return input;
    }
    if (typeof input !== "object" || seen.has(input))
      throw new RoutingError("invalid-data");
    seen.add(input);
    let output: unknown;
    if (Array.isArray(input))
      output = Object.freeze(input.map((item) => walk(item, depth + 1)));
    else {
      if (
        Object.getPrototypeOf(input) !== Object.prototype &&
        Object.getPrototypeOf(input) !== null
      )
        throw new RoutingError("invalid-data");
      const record: Record<string, unknown> = Object.create(null) as Record<
        string,
        unknown
      >;
      for (const [key, item] of Object.entries(input)) {
        textUnits += key.length;
        if (key.length > 128 || textUnits > 32768)
          throw new RoutingError("oversized-data");
        record[key] = walk(item, depth + 1);
      }
      output = Object.freeze(record);
    }
    seen.delete(input);
    return output;
  };
  return walk(value, 0);
}
export class RouteRegistry {
  private readonly routes = new Map<string, RouteDefinition>();
  private readonly listeners = new Set<() => void>();
  register(definition: RouteDefinition): () => void {
    if (
      !identifier(definition.routeId) ||
      !definition.target ||
      !identifier(definition.target.screen) ||
      !["native", "rn"].includes(definition.target.kind) ||
      (definition.target.kind === "rn" &&
        !identifier(definition.target.moduleId)) ||
      typeof definition.paramsSchema?.parse !== "function" ||
      typeof definition.resultSchema?.parse !== "function"
    )
      throw new RoutingError("invalid-definition");
    if (this.routes.has(definition.routeId))
      throw new RoutingError("duplicate-route");
    for (const values of [
      definition.allowedApps,
      definition.allowedEnvironments,
      definition.requiredCapabilities,
    ])
      if (values !== undefined) unique(values);
    const stored = Object.freeze({
      ...definition,
      paramsSchema: Object.freeze({
        parse: definition.paramsSchema.parse.bind(definition.paramsSchema),
      }),
      resultSchema: Object.freeze({
        parse: definition.resultSchema.parse.bind(definition.resultSchema),
      }),
      target: Object.freeze({ ...definition.target }),
      ...(definition.allowedApps
        ? { allowedApps: Object.freeze([...definition.allowedApps]) }
        : {}),
      ...(definition.allowedEnvironments
        ? {
            allowedEnvironments: Object.freeze([
              ...definition.allowedEnvironments,
            ]),
          }
        : {}),
      ...(definition.requiredCapabilities
        ? {
            requiredCapabilities: Object.freeze([
              ...definition.requiredCapabilities,
            ]),
          }
        : {}),
    });
    this.routes.set(stored.routeId, stored);
    this.emit();
    return () => {
      if (this.routes.get(stored.routeId) !== stored) return;
      this.routes.delete(stored.routeId);
      this.emit();
    };
  }
  get(routeId: string): RouteDefinition | undefined {
    return this.routes.get(routeId);
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {}
    }
  }
}
function canonicalOrigin(url: URL): string {
  return `${url.protocol}//${url.host}`;
}
export function parseDeepLink(
  urlValue: string,
  source: string,
  policy: DeepLinkPolicy,
): { routeId: string; params: Readonly<Record<string, string>> } {
  if (!policy.allowedSources.includes(source))
    throw new RoutingError("untrusted-link-source");
  if (
    typeof urlValue !== "string" ||
    urlValue.length > 4096 ||
    urlValue.trim() !== urlValue ||
    /[\x00-\x20\x7f]/.test(urlValue)
  )
    throw new RoutingError("invalid-link");
  let url: URL;
  try {
    url = new URL(urlValue);
  } catch {
    throw new RoutingError("invalid-link");
  }
  const raw = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]+)([^?#]*)/.exec(urlValue);
  if (
    !raw ||
    raw[1]?.includes("%") ||
    url.username ||
    url.password ||
    url.hash ||
    raw[2] !== url.pathname
  )
    throw new RoutingError("invalid-link");
  const allowed = policy.origins.map((value) => {
    let origin: URL;
    try {
      origin = new URL(value);
    } catch {
      throw new RoutingError("invalid-link-policy");
    }
    if (
      origin.username ||
      origin.password ||
      origin.search ||
      origin.hash ||
      (origin.pathname !== "" && origin.pathname !== "/")
    )
      throw new RoutingError("invalid-link-policy");
    return canonicalOrigin(origin);
  });
  if (!allowed.includes(canonicalOrigin(url)))
    throw new RoutingError("untrusted-link-origin");
  const prefix = policy.pathPrefix ?? "/route/";
  if (!/^\/[A-Za-z0-9/_-]+\/$/.test(prefix))
    throw new RoutingError("invalid-link-policy");
  if (!url.pathname.startsWith(prefix))
    throw new RoutingError("invalid-link-path");
  const routeId = url.pathname.slice(prefix.length);
  if (!identifier(routeId)) throw new RoutingError("invalid-link-path");
  const params: Record<string, string> = Object.create(null) as Record<
    string,
    string
  >;
  const rawQuery = url.search.slice(1);
  if (rawQuery)
    for (const pair of rawQuery.split("&")) {
      const equals = pair.indexOf("=");
      if (equals < 1) throw new RoutingError("invalid-link-parameters");
      let key: string, value: string;
      try {
        key = decodeURIComponent(pair.slice(0, equals).replace(/\+/g, " "));
        value = decodeURIComponent(pair.slice(equals + 1).replace(/\+/g, " "));
      } catch {
        throw new RoutingError("invalid-link-parameters");
      }
      if (
        !identifier(key) ||
        value.length > 2048 ||
        /[\x00-\x1f]/.test(value) ||
        Object.hasOwn(params, key) ||
        Object.keys(params).length >= 32
      )
        throw new RoutingError("invalid-link-parameters");
      params[key] = value;
    }
  return { routeId, params: Object.freeze(params) };
}
export type MixedRouterOptions = Readonly<{
  appId: string;
  registry: RouteRegistry;
  snapshot: () => RoutingSnapshot;
  nativeOwner: () => RouteOwner;
  isOwnerCurrent: (owner: RouteOwner, snapshot: RoutingSnapshot) => boolean;
  adapter: HostNavigationAdapter;
  deepLinks?: DeepLinkPolicy;
  maxPending?: number;
  timeoutMs?: number;
  closeTimeoutMs?: number;
  receiptLimit?: number;
  onBlocked?: (requestId: string, reason: BlockReason) => void;
  onHostError?: (error: unknown) => void;
}>;
type Pending = {
  id: string;
  routeId: string;
  definition: RouteDefinition;
  params: unknown;
  owner: RouteOwner;
  snapshot: RoutingSnapshot;
  initialGeneration: number;
  initialAnonymous: boolean;
  loginRebound: boolean;
  controller: AbortController;
  state: "queued" | "opening" | "open";
  recipient?: RouteOwner;
  entry?: NavigationEntry;
  blocked?: BlockReason;
  timer: ReturnType<typeof setTimeout>;
  detach: () => void;
  resolve: (outcome: RoutingOutcome) => void;
};
let routerSequence = 0;
function validDuration(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
}
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancelled = () => {
      signal.removeEventListener("abort", cancelled);
      reject(new RoutingError("cancelled"));
    };
    signal.addEventListener("abort", cancelled, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", cancelled);
        if (!signal.aborted) resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", cancelled);
        if (!signal.aborted) reject(error);
      },
    );
    if (signal.aborted) cancelled();
  });
}
export class MixedRouter {
  private readonly options: MixedRouterOptions;
  private readonly id = ++routerSequence;
  private sequence = 0;
  private closed = false;
  private readonly pending = new Map<string, Pending>();
  private readonly stack: Pending[] = [];
  private readonly receipts = new Map<
    string,
    {
      url: string;
      source: string;
      owner: RouteOwner;
      snapshot: RoutingSnapshot;
      task: RouteTask;
    }
  >();
  private operations: Promise<void> = Promise.resolve();
  private readonly releaseRegistry: () => void;
  constructor(options: MixedRouterOptions) {
    if (
      !identifier(options.appId) ||
      !validDuration(options.timeoutMs ?? 60000) ||
      !validDuration(options.closeTimeoutMs ?? 5000) ||
      !Number.isSafeInteger(options.maxPending ?? 64) ||
      (options.maxPending ?? 64) < 1 ||
      !Number.isSafeInteger(options.receiptLimit ?? 256) ||
      (options.receiptLimit ?? 256) < 1
    )
      throw new RoutingError("invalid-router-options");
    this.options = options;
    this.releaseRegistry = options.registry.subscribe(() =>
      this.resumePending(),
    );
  }
  private snapshot(): RoutingSnapshot {
    const value = this.options.snapshot();
    if (
      !identifier(value.appId) ||
      !identifier(value.environmentId) ||
      !Number.isSafeInteger(value.environmentGeneration) ||
      value.environmentGeneration < 0 ||
      !Number.isSafeInteger(value.sessionGeneration) ||
      value.sessionGeneration < 0 ||
      typeof value.authenticated !== "boolean" ||
      typeof value.ready !== "boolean" ||
      !value.modules ||
      typeof value.modules !== "object" ||
      Array.isArray(value.modules)
    )
      throw new RoutingError("invalid-host-state");
    unique(value.capabilities);
    for (const [moduleId, module] of Object.entries(value.modules))
      if (
        !identifier(moduleId) ||
        !module ||
        typeof module.installed !== "boolean" ||
        typeof module.enabled !== "boolean" ||
        typeof module.compatible !== "boolean" ||
        (module.sessionId !== undefined &&
          (typeof module.sessionId !== "string" ||
            !module.sessionId ||
            module.sessionId.length > 256))
      )
        throw new RoutingError("invalid-host-state");
    return Object.freeze({
      ...value,
      capabilities: Object.freeze([...value.capabilities]),
      modules: Object.freeze(
        Object.fromEntries(
          Object.entries(value.modules).map(([id, module]) => [
            id,
            Object.freeze({ ...module }),
          ]),
        ),
      ),
    });
  }
  navigate<T = unknown>(
    routeId: string,
    params: unknown,
    options: { owner: RouteOwner; signal?: AbortSignal; timeoutMs?: number },
  ): RouteTask<T> {
    const requestId = `route:${this.id}:${++this.sequence}`;
    const immediate = (outcome: RoutingOutcome): RouteTask<T> => ({
      requestId,
      result: Promise.resolve(outcome as RoutingOutcome<T>),
      cancel: () => {},
    });
    if (this.closed || options.signal?.aborted)
      return immediate({ kind: "cancelled", reason: "owner-disposed" });
    if (this.pending.size >= (this.options.maxPending ?? 64))
      return immediate({ kind: "failed", code: "queue-full" });
    const definition = this.options.registry.get(routeId);
    if (!definition)
      return immediate({ kind: "failed", code: "route-missing" });
    let snapshot: RoutingSnapshot;
    try {
      snapshot = this.snapshot();
    } catch {
      return immediate({ kind: "failed", code: "invalid-host-state" });
    }
    try {
      if (
        !ownerValid(options.owner) ||
        !this.options.isOwnerCurrent(options.owner, snapshot)
      )
        return immediate({ kind: "failed", code: "invalid-owner" });
    } catch {
      return immediate({ kind: "failed", code: "invalid-owner" });
    }
    let parsed: unknown;
    try {
      parsed = copyData(definition.paramsSchema.parse(copyData(params)));
    } catch {
      return immediate({ kind: "failed", code: "invalid-parameters" });
    }
    const timeoutMs = options.timeoutMs ?? this.options.timeoutMs ?? 60000;
    if (!validDuration(timeoutMs))
      return immediate({ kind: "failed", code: "invalid-parameters" });
    let resolve: (value: RoutingOutcome) => void = () => {};
    const result = new Promise<RoutingOutcome>((done) => {
      resolve = done;
    });
    const controller = new AbortController();
    const cancel = () =>
      this.end(requestId, { kind: "cancelled", reason: "caller-cancelled" });
    const onAbort = () =>
      this.end(requestId, { kind: "cancelled", reason: "owner-disposed" });
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const node: Pending = {
      id: requestId,
      routeId,
      definition,
      params: parsed,
      owner: Object.freeze({ ...options.owner }),
      snapshot,
      initialGeneration: snapshot.sessionGeneration,
      initialAnonymous: !snapshot.authenticated,
      loginRebound: false,
      controller,
      state: "queued",
      timer: setTimeout(
        () => this.end(requestId, { kind: "failed", code: "timeout" }),
        timeoutMs,
      ),
      detach: () => options.signal?.removeEventListener("abort", onAbort),
      resolve,
    };
    this.pending.set(requestId, node);
    this.evaluate(node);
    return { requestId, result: result as Promise<RoutingOutcome<T>>, cancel };
  }
  fromDeepLink(
    event: { url: string; eventId: string; source: string },
    options: { owner: RouteOwner; signal?: AbortSignal; timeoutMs?: number },
  ): RouteTask {
    if (!this.options.deepLinks)
      throw new RoutingError("deep-links-unconfigured");
    if (
      typeof event.eventId !== "string" ||
      !event.eventId ||
      event.eventId.length > 256 ||
      /[\x00-\x1f]/.test(event.eventId)
    )
      throw new RoutingError("invalid-link-event");
    const parsed = parseDeepLink(
      event.url,
      event.source,
      this.options.deepLinks,
    );
    const prior = this.receipts.get(event.eventId);
    if (prior) {
      if (prior.url !== event.url || prior.source !== event.source)
        throw new RoutingError("duplicate-link-collision");
      if (
        prior.owner.moduleId !== options.owner.moduleId ||
        prior.owner.sessionId !== options.owner.sessionId
      )
        throw new RoutingError("duplicate-link-owner");
      const current = this.snapshot();
      if (
        prior.snapshot.appId !== current.appId ||
        prior.snapshot.environmentId !== current.environmentId ||
        prior.snapshot.environmentGeneration !==
          current.environmentGeneration ||
        prior.snapshot.sessionGeneration !== current.sessionGeneration
      )
        throw new RoutingError("stale-link-receipt");
      return prior.task;
    }
    const limit = this.options.receiptLimit ?? 256;
    if (this.receipts.size >= limit) {
      const completed = [...this.receipts].find(
        ([, receipt]) => !this.pending.has(receipt.task.requestId),
      );
      if (!completed) throw new RoutingError("link-receipts-full");
      this.receipts.delete(completed[0]);
    }
    const task = this.navigate(parsed.routeId, parsed.params, options);
    this.receipts.set(event.eventId, {
      url: event.url,
      source: event.source,
      owner: Object.freeze({ ...options.owner }),
      snapshot: this.snapshot(),
      task,
    });
    return task;
  }
  private sameGeneration(node: Pending, current: RoutingSnapshot): boolean {
    return (
      node.snapshot.appId === current.appId &&
      node.snapshot.environmentId === current.environmentId &&
      node.snapshot.environmentGeneration === current.environmentGeneration &&
      node.snapshot.sessionGeneration === current.sessionGeneration
    );
  }
  private gate(
    node: Pending,
    current: RoutingSnapshot,
  ): {
    blocked?: BlockReason;
    failed?: RoutingFailure;
    recipient?: RouteOwner;
  } {
    if (this.options.registry.get(node.routeId) !== node.definition)
      return { failed: "registry-changed" };
    if (!this.sameGeneration(node, current))
      return { failed: "stale-generation" };
    if (!this.options.isOwnerCurrent(node.owner, current))
      return { failed: "invalid-owner" };
    if (
      current.appId !== this.options.appId ||
      (node.definition.allowedApps &&
        !node.definition.allowedApps.includes(current.appId))
    )
      return { failed: "app-incompatible" };
    if (
      node.definition.allowedEnvironments &&
      !node.definition.allowedEnvironments.includes(current.environmentId)
    )
      return { failed: "environment-incompatible" };
    if (
      node.definition.requiredCapabilities?.some(
        (value) => !current.capabilities.includes(value),
      )
    )
      return { failed: "capability-unavailable" };
    if (!current.ready) return { blocked: "host-not-ready" };
    if (node.definition.requiresLogin && !current.authenticated)
      return { blocked: "login-required" };
    if (node.definition.target.kind === "native") {
      const recipient = this.options.nativeOwner();
      if (
        !ownerValid(recipient) ||
        !this.options.isOwnerCurrent(recipient, current)
      )
        return { failed: "invalid-host-state" };
      return { recipient: Object.freeze({ ...recipient }) };
    }
    const module = current.modules[node.definition.target.moduleId];
    if (!module?.installed) return { blocked: "module-not-installed" };
    if (!module.enabled) return { blocked: "module-disabled" };
    if (!module.compatible) return { failed: "module-incompatible" };
    if (!module.sessionId) return { blocked: "module-not-ready" };
    const recipient = {
      moduleId: node.definition.target.moduleId,
      sessionId: module.sessionId,
    };
    if (!this.options.isOwnerCurrent(recipient, current))
      return { blocked: "module-not-ready" };
    return { recipient: Object.freeze(recipient) };
  }
  private evaluate(node: Pending): void {
    if (!this.pending.has(node.id)) return;
    let current: RoutingSnapshot;
    try {
      current = this.snapshot();
    } catch {
      this.end(node.id, { kind: "failed", code: "invalid-host-state" });
      return;
    }
    let gate: ReturnType<MixedRouter["gate"]>;
    try {
      gate = this.gate(node, current);
    } catch {
      this.end(node.id, { kind: "failed", code: "invalid-host-state" });
      return;
    }
    if (gate.failed) {
      this.end(node.id, { kind: "failed", code: gate.failed });
      return;
    }
    if (node.state !== "queued") {
      if (
        gate.blocked ||
        !gate.recipient ||
        gate.recipient.moduleId !== node.recipient?.moduleId ||
        gate.recipient.sessionId !== node.recipient.sessionId
      )
        this.end(node.id, { kind: "failed", code: "module-unavailable" });
      return;
    }
    if (gate.blocked) {
      if (node.blocked !== gate.blocked) {
        node.blocked = gate.blocked;
        try {
          this.options.onBlocked?.(node.id, gate.blocked);
        } catch {}
      }
      return;
    }
    if (!gate.recipient) return;
    node.recipient = gate.recipient;
    node.state = "opening";
    delete node.blocked;
    this.enqueue(async () => {
      if (!this.pending.has(node.id)) return;
      let latest: RoutingSnapshot, checked: ReturnType<MixedRouter["gate"]>;
      try {
        latest = this.snapshot();
        checked = this.gate(node, latest);
      } catch {
        this.end(node.id, { kind: "failed", code: "invalid-host-state" });
        return;
      }
      if (checked.failed) {
        this.end(node.id, { kind: "failed", code: checked.failed });
        return;
      }
      if (checked.blocked || !checked.recipient) {
        node.state = "queued";
        this.evaluate(node);
        return;
      }
      node.recipient = checked.recipient;
      node.entry = Object.freeze({
        requestId: node.id,
        routeId: node.routeId,
        target: node.definition.target,
        params: node.params,
        owner: node.owner,
        recipient: node.recipient,
        appId: latest.appId,
        environmentId: latest.environmentId,
        environmentGeneration: latest.environmentGeneration,
        sessionGeneration: latest.sessionGeneration,
      });
      this.stack.push(node);
      try {
        await abortable(
          Promise.resolve(
            this.options.adapter.open(node.entry, {
              signal: node.controller.signal,
            }),
          ),
          node.controller.signal,
        );
        if (this.pending.has(node.id)) node.state = "open";
      } catch {
        if (this.pending.has(node.id))
          this.end(node.id, { kind: "failed", code: "host-navigation" });
      }
    });
  }
  private enqueue(operation: () => Promise<void>): void {
    const next = this.operations.then(operation);
    this.operations = next.catch((error) => {
      try {
        this.options.onHostError?.(error);
      } catch {}
    });
  }
  private settle(node: Pending, outcome: RoutingOutcome): void {
    if (!this.pending.delete(node.id)) return;
    clearTimeout(node.timer);
    node.detach();
    node.controller.abort();
    node.resolve(outcome);
    if (node.entry)
      this.enqueue(async () => {
        const controller = new AbortController();
        const timer = setTimeout(
          () => controller.abort(),
          this.options.closeTimeoutMs ?? 5000,
        );
        try {
          await abortable(
            Promise.resolve(
              this.options.adapter.close(node.entry!, {
                reason:
                  outcome.kind === "success"
                    ? "completed"
                    : outcome.kind === "failed"
                      ? outcome.code
                      : outcome.reason,
                signal: controller.signal,
              }),
            ),
            controller.signal,
          );
        } finally {
          clearTimeout(timer);
        }
      });
  }
  private end(requestId: string, outcome: RoutingOutcome): void {
    const node = this.pending.get(requestId);
    if (!node) return;
    const index = this.stack.indexOf(node);
    if (index >= 0) {
      const branch = this.stack.splice(index);
      for (const child of branch.reverse())
        this.settle(
          child,
          child === node
            ? outcome
            : { kind: "cancelled", reason: "ancestor-closed" },
        );
    } else this.settle(node, outcome);
  }
  resumePending(): void {
    for (const node of [...this.pending.values()]) this.evaluate(node);
  }
  resumeAfterLogin(requestId: string, previousGeneration: number): boolean {
    const node = this.pending.get(requestId);
    if (
      !node ||
      node.state !== "queued" ||
      !node.definition.requiresLogin ||
      !node.initialAnonymous ||
      node.loginRebound ||
      node.initialGeneration !== previousGeneration
    )
      return false;
    const current = this.snapshot();
    if (
      !current.authenticated ||
      node.snapshot.appId !== current.appId ||
      node.snapshot.environmentId !== current.environmentId ||
      node.snapshot.environmentGeneration !== current.environmentGeneration
    ) {
      this.end(node.id, { kind: "failed", code: "stale-generation" });
      return false;
    }
    node.snapshot = current;
    node.loginRebound = true;
    for (const receipt of this.receipts.values())
      if (receipt.task.requestId === requestId) receipt.snapshot = current;
    this.evaluate(node);
    return this.pending.has(requestId);
  }
  reply(requestId: string, sender: RouteOwner, value: unknown): boolean {
    const node = this.pending.get(requestId);
    if (!node || !node.entry || !node.recipient) return false;
    this.evaluate(node);
    if (!this.pending.has(requestId)) return false;
    const current = this.snapshot();
    if (
      !ownerValid(sender) ||
      sender.moduleId !== node.recipient.moduleId ||
      sender.sessionId !== node.recipient.sessionId ||
      !this.options.isOwnerCurrent(sender, current)
    )
      return false;
    let parsed: unknown;
    try {
      parsed = copyData(node.definition.resultSchema.parse(copyData(value)));
    } catch {
      this.end(requestId, { kind: "failed", code: "invalid-result" });
      return true;
    }
    this.end(requestId, { kind: "success", value: parsed });
    return true;
  }
  /** Omitting sender is reserved for trusted host hardware-back dispatch. */
  back(sender?: RouteOwner): boolean {
    const top = this.stack.at(-1);
    if (!top) return false;
    if (
      sender &&
      (!ownerValid(sender) ||
        !top.recipient ||
        sender.moduleId !== top.recipient.moduleId ||
        sender.sessionId !== top.recipient.sessionId)
    )
      return false;
    this.end(top.id, { kind: "cancelled", reason: "back" });
    return true;
  }
  cancelOwner(owner: RouteOwner): void {
    for (const node of [...this.pending.values()])
      if (
        node.owner.moduleId === owner.moduleId &&
        node.owner.sessionId === owner.sessionId
      )
        this.end(node.id, { kind: "cancelled", reason: "owner-disposed" });
  }
  inspect(): Readonly<{
    pending: readonly {
      requestId: string;
      routeId: string;
      state: string;
      blocked?: BlockReason;
    }[];
    stack: readonly string[];
  }> {
    return {
      pending: [...this.pending.values()].map((node) => ({
        requestId: node.id,
        routeId: node.routeId,
        state: node.state,
        ...(node.blocked ? { blocked: node.blocked } : {}),
      })),
      stack: this.stack.map((node) => node.id),
    };
  }
  async flush(): Promise<void> {
    let observed: Promise<void>;
    do {
      observed = this.operations;
      await observed;
    } while (observed !== this.operations);
  }
  dispose(): void {
    this.closed = true;
    this.releaseRegistry();
    for (const node of [...this.pending.values()])
      this.end(node.id, { kind: "cancelled", reason: "router-disposed" });
  }
}
export function createMixedRouter(options: MixedRouterOptions): MixedRouter {
  return new MixedRouter(options);
}

export type AppDeepLinkTemplate = Readonly<{
  scheme: string;
  host: string;
  pathTemplate: string;
}>;
export type ParsedAppDeepLink = Readonly<{
  scheme: string;
  host: string;
  params: Readonly<Record<string, string>>;
  query: Readonly<Record<string, string>>;
}>;
/** Parses commercial app DeepLinks such as `playletstore://playlet/:playletId?episode=4`. */
export function parseAppDeepLink(
  rawUrl: string,
  template: AppDeepLinkTemplate,
): ParsedAppDeepLink | null {
  if (
    typeof rawUrl !== "string" ||
    rawUrl.length === 0 ||
    rawUrl.length > 2048 ||
    /(?:^|\/)(?:\.\.?|%2e%2e?)(?:\/|\?|#|$)/i.test(rawUrl)
  ) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
  const host = parsed.hostname.toLowerCase();
  if (
    scheme !== template.scheme.toLowerCase() ||
    host !== template.host.toLowerCase() ||
    parsed.username ||
    parsed.password ||
    parsed.port
  ) {
    return null;
  }
  const tplSegs = template.pathTemplate.split("/").filter(Boolean);
  const urlSegs = parsed.pathname.split("/").filter(Boolean);
  if (tplSegs.length !== urlSegs.length) return null;
  const params: Record<string, string> = Object.create(null);
  for (let i = 0; i < tplSegs.length; i++) {
    const t = tplSegs[i]!;
    const u = decodeURIComponent(urlSegs[i]!);
    if (u === "." || u === ".." || /[\x00-\x1f/]/.test(u)) return null;
    if (t.startsWith(":")) {
      params[t.slice(1)] = u;
    } else if (t !== u) {
      return null;
    }
  }
  const query: Record<string, string> = Object.create(null);
  parsed.searchParams.forEach((v, k) => {
    query[k] = v;
  });
  return Object.freeze({
    scheme,
    host,
    params: Object.freeze(params),
    query: Object.freeze(query),
  });
}
