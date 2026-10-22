import type {
  DeepLinkAttempt,
  DeepLinkCurrent,
  DeepLinkDeliveryClaim,
  DeepLinkHandoff,
  DeepLinkRegisterHandoffReply,
} from "./deep-link-inbox-types.ts";
import { DeepLinkInboxClient } from "./deep-link-inbox-client.ts";
import {
  DeepLinkInboxError,
  exact,
  fail,
  isObject,
  type DeepLinkInboxCode,
} from "./deep-link-inbox-codec.ts";

export type DeepLinkDelivery = Readonly<{
  source: "initial" | "handoff-resume";
  claim: DeepLinkDeliveryClaim;
  /** Private: pass only to the actual validator/installer, never diagnostics. */
  link: string;
}>;
export type DeepLinkHostControls = Readonly<{
  signal: AbortSignal;
  /** Always capture this for new native work; claim.fence is historical receipt. */
  checkpoint: () => DeepLinkCurrent;
}>;
export type DeepLinkPrepared<T> = Readonly<{
  mode: "execute" | "handoff";
  handoff: DeepLinkHandoff;
  value: T;
}>;
export type DeepLinkCoordinatorSnapshot = Readonly<{
  status: "idle" | "draining" | "waiting-reload" | "blocked" | "disposed";
  code: DeepLinkInboxCode | null;
  initialDispatched: number;
  resumed: number;
  ready: number;
  unknown: number;
  more: boolean;
}>;
export type DeepLinkCoordinatorOptions<T> = Readonly<{
  client: DeepLinkInboxClient;
  /** Resolve/validate session and manifest. Initial consume precedes any fetch.
   * Must not execute code or install; installation is the separate callback. */
  prepare: (
    delivery: DeepLinkDelivery,
    controls: DeepLinkHostControls,
  ) => Promise<DeepLinkPrepared<T>>;
  /** Called only after exact native registerIdentityDeliverySession receipt. */
  install: (
    prepared: DeepLinkPrepared<T>,
    delivery: DeepLinkDelivery,
    controls: DeepLinkHostControls,
  ) => Promise<void>;
  /** Called once only after a first execution grant. Must await actual onReady. */
  execute: (
    prepared: DeepLinkPrepared<T>,
    delivery: DeepLinkDelivery,
    controls: DeepLinkHostControls,
  ) => Promise<Readonly<{ status: "module-ready" }>>;
  /** Must request actual native reload; no callback or handoff implies Ready. */
  requestReload: (
    receipt: DeepLinkRegisterHandoffReply,
    controls: DeepLinkHostControls,
  ) => Promise<Readonly<{ status: "reload-requested" }>>;
  subscribeWake?: (wake: () => void) => () => void;
  signal?: AbortSignal;
  callbackTimeoutMs?: number;
  maxPerWake?: number;
  /** Only public counts/codes. It never receives links, claims or raw errors. */
  onState?: (snapshot: DeepLinkCoordinatorSnapshot) => void;
}>;
function attempt(delivery: DeepLinkDelivery): DeepLinkAttempt {
  return {
    deliveryToken: delivery.claim.deliveryToken,
    claimId: delivery.claim.claimId,
    logicalAttemptId: delivery.claim.logicalAttemptId,
  };
}
function errorCode(error: unknown): DeepLinkInboxCode {
  return error instanceof DeepLinkInboxError ? error.code : "outcome-unknown";
}
/** Shared orchestration only. Actual OS delivery, native journals and rendering
 * remain injected native/Host responsibilities; no URL or secure-store fallback. */
export class DeepLinkInboxCoordinator<T> {
  private readonly options: DeepLinkCoordinatorOptions<T>;
  private readonly lifetime = new AbortController();
  private readonly detach: (() => void)[] = [];
  private running: Promise<DeepLinkCoordinatorSnapshot> | undefined;
  private runningOwner: object | undefined;
  private requested = false;
  private handoffChecked = false;
  private closed = false;
  private state: DeepLinkCoordinatorSnapshot = Object.freeze({
    status: "idle",
    code: null,
    initialDispatched: 0,
    resumed: 0,
    ready: 0,
    unknown: 0,
    more: false,
  });
  constructor(options: DeepLinkCoordinatorOptions<T>) {
    if (
      !isObject(options) ||
      !(options.client instanceof DeepLinkInboxClient) ||
      typeof options.prepare !== "function" ||
      typeof options.install !== "function" ||
      typeof options.execute !== "function" ||
      typeof options.requestReload !== "function" ||
      !Number.isSafeInteger(options.callbackTimeoutMs ?? 30000) ||
      (options.callbackTimeoutMs ?? 30000) < 1 ||
      (options.callbackTimeoutMs ?? 30000) > 300000 ||
      !Number.isSafeInteger(options.maxPerWake ?? 32) ||
      (options.maxPerWake ?? 32) < 1 ||
      (options.maxPerWake ?? 32) > 32
    )
      fail("invalid-options");
    this.options = options;
    for (const source of [
      options.client.signal,
      ...(options.signal ? [options.signal] : []),
    ]) {
      if (
        typeof source.aborted !== "boolean" ||
        typeof source.addEventListener !== "function" ||
        typeof source.removeEventListener !== "function"
      )
        return fail("invalid-options");
      const abort = () => {
        this.lifetime.abort();
      };
      source.addEventListener("abort", abort, { once: true });
      this.detach.push(() => {
        source.removeEventListener("abort", abort);
      });
      if (source.aborted) abort();
    }
    if (options.subscribeWake) {
      const unsubscribe = options.subscribeWake(() => {
        void this.wake();
      });
      if (typeof unsubscribe !== "function") {
        this.dispose();
        return fail("invalid-options");
      }
      this.detach.push(unsubscribe);
    }
  }
  snapshot(): DeepLinkCoordinatorSnapshot {
    return this.state;
  }
  private publish(update: Partial<DeepLinkCoordinatorSnapshot>): void {
    if (this.closed && update.status !== "disposed") return;
    this.state = Object.freeze({ ...this.state, ...update });
    try {
      this.options.onState?.(this.state);
    } catch {}
  }
  private checkpoint(): DeepLinkCurrent {
    if (this.closed) return fail("disposed");
    if (this.lifetime.signal.aborted) return fail("cancelled");
    return this.options.client.checkpoint();
  }
  private async host<R>(
    callback: (controls: DeepLinkHostControls) => Promise<R>,
    delivery: DeepLinkDelivery,
  ): Promise<R> {
    this.checkpoint();
    this.options.client.checkpointDelivery(attempt(delivery));
    const child = new AbortController(),
      abort = () => {
        child.abort();
      };
    this.lifetime.signal.addEventListener("abort", abort, { once: true });
    let cancel: () => void = () => {},
      timer: ReturnType<typeof setTimeout> | undefined;
    const interrupted = new Promise<never>((_, reject) => {
      cancel = () => {
        reject(new DeepLinkInboxError("cancelled"));
      };
      child.signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => {
        reject(new DeepLinkInboxError("timeout"));
        child.abort();
      }, this.options.callbackTimeoutMs ?? 30000);
    });
    const controls = Object.freeze({
      signal: child.signal,
      checkpoint: () => {
        if (child.signal.aborted) return fail("cancelled");
        this.checkpoint();
        return this.options.client.checkpointDelivery(attempt(delivery));
      },
    });
    try {
      const result = await Promise.race([
        Promise.resolve().then(() => {
          controls.checkpoint();
          return callback(controls);
        }),
        interrupted,
      ]);
      controls.checkpoint();
      return result;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      this.lifetime.signal.removeEventListener("abort", abort);
      child.signal.removeEventListener("abort", cancel);
    }
  }
  private async prepare(
    delivery: DeepLinkDelivery,
  ): Promise<DeepLinkPrepared<T>> {
    const raw = await this.host(
      (controls) => this.options.prepare(delivery, controls),
      delivery,
    );
    const r = exact(raw, ["mode", "handoff", "value"]);
    if (r.mode !== "execute" && r.mode !== "handoff") return fail();
    const handoff = await this.options.client.validateHandoff(
      attempt(delivery),
      raw.handoff,
      { signal: this.lifetime.signal },
    );
    return Object.freeze({ mode: r.mode, handoff, value: raw.value });
  }
  private async acknowledgeUnknown(delivery: DeepLinkDelivery): Promise<void> {
    if (this.closed || this.lifetime.signal.aborted) return;
    try {
      this.checkpoint();
      await this.options.client.ack(attempt(delivery), "outcome-unknown", {
        signal: this.lifetime.signal,
      });
    } catch {
      /* Preserve native facts; never cross an invalid identity to ACK. */
    }
  }
  private async reload(
    delivery: DeepLinkDelivery,
    prepared: DeepLinkPrepared<T>,
  ): Promise<void> {
    const receipt = await this.options.client.registerHandoff(
      attempt(delivery),
      prepared.handoff,
      { signal: this.lifetime.signal },
    );
    this.publish({ status: "waiting-reload", code: null, more: true });
    const result = await this.host(
      (controls) => this.options.requestReload(receipt, controls),
      delivery,
    );
    if (exact(result, ["status"]).status !== "reload-requested") return fail();
  }
  private async runDelivery(
    delivery: DeepLinkDelivery,
    expectedHandoff?: DeepLinkHandoff,
  ): Promise<boolean> {
    let handoffAttempted = false;
    let executionReplay = false;
    try {
      const prepared = await this.prepare(delivery);
      if (
        expectedHandoff &&
        (prepared.handoff.debugSessionId !== expectedHandoff.debugSessionId ||
          prepared.handoff.moduleId !== expectedHandoff.moduleId ||
          prepared.handoff.namespace !== expectedHandoff.namespace ||
          prepared.handoff.digest !== expectedHandoff.digest ||
          prepared.handoff.expiresAt !== expectedHandoff.expiresAt)
      )
        return fail();
      if (prepared.mode === "handoff") {
        handoffAttempted = true;
        await this.reload(delivery, prepared);
        return false;
      }
      await this.options.client.registerSession(
        attempt(delivery),
        {
          debugSessionId: prepared.handoff.debugSessionId,
          moduleId: prepared.handoff.moduleId,
          namespace: prepared.handoff.namespace,
        },
        { signal: this.lifetime.signal },
      );
      await this.host(
        (controls) => this.options.install(prepared, delivery, controls),
        delivery,
      );
      let firstExecution: boolean;
      try {
        const receipt = await this.options.client.markExecuting(
          attempt(delivery),
          {
            debugSessionId: prepared.handoff.debugSessionId,
            moduleId: prepared.handoff.moduleId,
            namespace: prepared.handoff.namespace,
          },
          { signal: this.lifetime.signal },
        );
        firstExecution = receipt.firstExecution;
      } catch (error) {
        if (
          !(error instanceof DeepLinkInboxError) ||
          error.code !== "restart-required"
        )
          throw error;
        handoffAttempted = true;
        await this.reload(delivery, prepared);
        return false;
      }
      if (!firstExecution) {
        executionReplay = true;
        return fail("outcome-unknown");
      }
      this.checkpoint();
      const ready = await this.host(
        (controls) => this.options.execute(prepared, delivery, controls),
        delivery,
      );
      if (exact(ready, ["status"]).status !== "module-ready") return fail();
      await this.options.client.ack(attempt(delivery), "module-ready", {
        signal: this.lifetime.signal,
      });
      this.publish({ ready: this.state.ready + 1 });
      return true;
    } catch (error) {
      // Unknown handoff may already be durable. Never clear/cancel/ACK it here.
      if (!handoffAttempted && !executionReplay)
        await this.acknowledgeUnknown(delivery);
      if (!this.closed)
        this.publish({
          status: handoffAttempted ? "waiting-reload" : "blocked",
          code: errorCode(error),
          unknown: this.state.unknown + 1,
        });
      return false;
    }
  }
  private async batch(): Promise<void> {
    this.checkpoint();
    this.publish({ status: "draining", code: null, more: false });
    if (!this.handoffChecked) {
      const resumed = await this.options.client.consumeHandoff({
        signal: this.lifetime.signal,
      });
      this.handoffChecked = true;
      if (resumed.status === "consumed") {
        this.publish({ resumed: this.state.resumed + 1 });
        if (
          !(await this.runDelivery(
            Object.freeze({
              source: "handoff-resume",
              claim: resumed.delivery,
              link: resumed.handoff.link,
            }),
            resumed.handoff,
          ))
        )
          return;
      } else if (resumed.status === "already-consumed") {
        // No URL/grant. A genuinely new OS token can still be claimed below.
        this.publish({
          unknown: this.state.unknown + 1,
          code: "outcome-unknown",
        });
      }
    }
    const limit = this.options.maxPerWake ?? 32;
    for (let count = 0; count < limit; ++count) {
      const claimed = await this.options.client.claimNext({
        signal: this.lifetime.signal,
      });
      if (claimed.status === "empty") {
        this.publish({ status: "idle", more: false });
        return;
      }
      const consumed = await this.options.client.consume(
        { deliveryToken: claimed.deliveryToken, claimId: claimed.claimId },
        { signal: this.lifetime.signal },
      );
      const delivery: DeepLinkDelivery = Object.freeze({
        source: "initial",
        claim: Object.freeze({
          protocolVersion: 1,
          identity: claimed.identity,
          fence: claimed.fence,
          owner: claimed.owner,
          deliveryToken: claimed.deliveryToken,
          claimId: claimed.claimId,
          receivedAt: claimed.receivedAt,
          expiresAt: claimed.expiresAt,
          logicalAttemptId: consumed.logicalAttemptId,
        }),
        link: claimed.link,
      });
      if (!consumed.firstDispatch) {
        // A replay observer does not own the first consumer's live outcome.
        this.publish({
          unknown: this.state.unknown + 1,
          code: "outcome-unknown",
        });
        continue;
      }
      this.publish({ initialDispatched: this.state.initialDispatched + 1 });
      if (!(await this.runDelivery(delivery))) return;
    }
    this.publish({ status: "idle", more: true });
  }
  private async cycle(owner: object): Promise<DeepLinkCoordinatorSnapshot> {
    try {
      do {
        this.requested = false;
        await this.batch();
        if (
          this.state.status === "idle" &&
          (this.state.more || this.hasRequestedWake()) &&
          !this.closed
        )
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
      } while (
        (this.hasRequestedWake() || this.state.more) &&
        this.state.status === "idle" &&
        !this.closed
      );
    } catch (error) {
      if (!this.closed)
        this.publish({ status: "blocked", code: errorCode(error) });
    } finally {
      if (this.runningOwner === owner) {
        this.running = undefined;
        this.runningOwner = undefined;
      }
    }
    return this.snapshot();
  }
  private hasRequestedWake(): boolean {
    return this.requested;
  }
  /** Wake is a hint, never a JS slot for a URL. All queued events stay native. */
  wake(): Promise<DeepLinkCoordinatorSnapshot> {
    if (this.closed) return Promise.resolve(this.snapshot());
    if (this.state.status === "waiting-reload")
      return Promise.resolve(this.snapshot());
    this.requested = true;
    if (!this.running) {
      const owner = {};
      this.runningOwner = owner;
      // Set the single-flight slot before publish/subscribe callbacks can wake
      // synchronously. The cycle begins in the next microtask.
      this.running = Promise.resolve().then(() => this.cycle(owner));
    }
    return this.running;
  }
  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.lifetime.abort();
    for (const detach of this.detach.splice(0)) {
      try {
        detach();
      } catch {}
    }
    this.publish({ status: "disposed", more: false });
    // Durable handoff/outcome remains native. No ACK/clear on unmount.
  }
}
export function createDeepLinkInboxCoordinator<T>(
  options: DeepLinkCoordinatorOptions<T>,
): DeepLinkInboxCoordinator<T> {
  return new DeepLinkInboxCoordinator(options);
}
