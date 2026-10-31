import {
  RNInstance,
  RNOHCoreContext,
  ResourceJSBundleProvider
} from '@rnoh/react-native-openharmony';
import util from '@ohos.util';
import systemDateTime from '@ohos.systemDateTime';
import { FoundationBoot } from './FoundationBoot';
import { HostLifecycle, HostLease } from './FoundationHostServices';
export interface RealmClaim {
  realmId: string;
  bootId: string;
}
/** UI presentation only: never a realm authorization or object identity check. */
export function releasePresentationKey(epoch: string): string {
  return epoch;
}
export interface NativeRenderPlanBinding {
  schemaVersion: number;
  planId: string;
  planEpoch: number;
  contentDigest: string;
  scopeKey: string;
  bootId: string;
  realmId: string;
  ticketId: string;
  releaseId: string;
  selectionGeneration: number;
  selectionRevision: number;
  moduleA: string;
  moduleB: string;
}
export interface NativeRenderLease {
  scopeKey: string;
  policyEpoch: number;
  validUntilMillis: number;
  sampledAtMillis: number;
  clockDomain: string;
  mode: string;
  planBinding?: NativeRenderPlanBinding;
}
function sameNativeRenderPlan(
  a: NativeRenderPlanBinding | undefined,
  b: NativeRenderPlanBinding | undefined
): boolean {
  if (!a || !b) return a === b;
  return (
    a.schemaVersion === b.schemaVersion &&
    a.planId === b.planId &&
    a.planEpoch === b.planEpoch &&
    a.contentDigest === b.contentDigest &&
    a.scopeKey === b.scopeKey &&
    a.bootId === b.bootId &&
    a.realmId === b.realmId &&
    a.ticketId === b.ticketId &&
    a.releaseId === b.releaseId &&
    a.selectionGeneration === b.selectionGeneration &&
    a.selectionRevision === b.selectionRevision &&
    a.moduleA === b.moduleA &&
    a.moduleB === b.moduleB
  );
}
interface RealmRecord {
  instance: RNInstance;
  epoch: string;
  bootId: string;
  bootstrap: boolean;
  claimed: boolean;
  started: boolean;
  retiring: boolean;
  retirementQueued: boolean;
  recovery: boolean;
  drains: Array<() => Promise<void>>;
  drainFlight?: Promise<void>;
  render?: NativeRenderBinding;
}
/** The proof is membership of the concrete object owned by this native lifecycle,
 * not its recycled numeric ID, name, or the opaque random epoch alone. */
export class HarmonyReleaseRealm {
  private static owner: HarmonyReleaseRealm | undefined = undefined;
  private static vacant: Set<() => void> = new Set();
  private static notifyVacancy(): void {
    Array.from(HarmonyReleaseRealm.vacant).forEach((wake) => wake());
  }
  static async waitForVacancy(changed: Promise<void>): Promise<void> {
    let cancelled = false;
    void changed.then(() => {
      cancelled = true;
    });
    while (HarmonyReleaseRealm.owner && !cancelled) {
      const owner = HarmonyReleaseRealm.owner;
      if (owner.closing) {
        await Promise.race([owner.closing, changed]);
        continue;
      }
      let wake: () => void = () => {};
      const transition = new Promise<void>((resolve) => {
        wake = resolve;
        HarmonyReleaseRealm.vacant.add(wake);
      });
      try {
        await Promise.race([transition, changed]);
      } finally {
        HarmonyReleaseRealm.vacant.delete(wake);
      }
    }
  }
  private current: RealmRecord | undefined = undefined;
  private queue: Promise<void> = Promise.resolve();
  private closed: boolean = false;
  private creation: Promise<void> | undefined = undefined;
  private closing: Promise<void> | undefined = undefined;
  private disposals: Map<RNInstance, Promise<void>> = new Map();
  private context: RNOHCoreContext;
  private lease: HostLease;
  private changed: (instance: RNInstance | undefined, epoch: string) => void;
  constructor(
    context: RNOHCoreContext,
    changed: (instance: RNInstance | undefined, epoch: string) => void,
    lease?: HostLease
  ) {
    this.context = context;
    this.changed = changed;
    this.lease = lease ?? HostLifecycle.capture(context.uiAbilityContext);
    HostLifecycle.assert(this.lease);
    if (HarmonyReleaseRealm.owner) throw new Error('E_REALM_OWNER');
    HarmonyReleaseRealm.owner = this;
  }
  static record(instance: RNInstance): RealmRecord {
    const owner = HarmonyReleaseRealm.owner;
    const record = owner?.current;
    if (!owner || owner.closed || !record || record.instance !== instance || record.retiring)
      throw new Error('E_STALE_REALM');
    HostLifecycle.assert(owner.lease);
    return record;
  }
  static async claim(instance: RNInstance): Promise<RealmClaim> {
    const record = HarmonyReleaseRealm.record(instance);
    if (!record.bootstrap || record.claimed || record.started) throw new Error('E_REALM_CONSUMED');
    record.claimed = true;
    const boot = await (instance.getTurboModule('FoundationBoot') as FoundationBoot).getState();
    if (
      HarmonyReleaseRealm.record(instance) !== record ||
      boot.recoveryRequired ||
      boot.bootId !== record.bootId
    )
      throw new Error('E_STALE_BOOT');
    return { realmId: record.epoch, bootId: record.bootId };
  }
  static assertOwned(instance: RNInstance, realmId: string): void {
    const owner = HarmonyReleaseRealm.owner,
      record = owner?.current;
    if (
      !owner ||
      owner.closed ||
      !record ||
      record.instance !== instance ||
      !record.claimed ||
      record.epoch !== realmId
    )
      throw new Error('E_REALM_OWNER');
  }
  static assert(instance: RNInstance, realmId: string, started: boolean = false): void {
    const record = HarmonyReleaseRealm.record(instance);
    if (!record.claimed || record.epoch !== realmId || (started && !record.started))
      throw new Error('E_REALM_OWNER');
  }
  static begin(instance: RNInstance, realmId: string): void {
    HarmonyReleaseRealm.assert(instance, realmId);
    const record = HarmonyReleaseRealm.record(instance);
    if (record.started) throw new Error('E_REALM_CONSUMED');
    record.started = true;
  }
  static async reserveNativeRender(
    instance: RNInstance,
    readLease: () => Promise<NativeRenderLease>
  ): Promise<void> {
    const owner = HarmonyReleaseRealm.owner,
      record = HarmonyReleaseRealm.record(instance);
    if (!owner || record.render) throw new Error('E_RENDER_CONSUMED');
    const assertLive = (): void => {
      if (HarmonyReleaseRealm.record(instance) !== record || owner.closed || record.retiring)
        throw new Error('E_RENDER_OWNER');
      HostLifecycle.assert(owner.lease);
    };
    assertLive();
    const binding = new NativeRenderBinding(
      instance,
      owner.lease.generation,
      assertLive,
      readLease
    );
    record.render = binding;
    record.drains.push(() => binding.close());
    await binding.reserve();
    assertLive();
  }
  static async armNativeRender(instance: RNInstance): Promise<void> {
    const record = HarmonyReleaseRealm.record(instance);
    if (!record.render) throw new Error('E_RENDER_UNBOUND');
    await record.render.arm();
    HarmonyReleaseRealm.record(instance);
  }
  static async waitNativeDrawn(instance: RNInstance): Promise<void> {
    const record = HarmonyReleaseRealm.record(instance);
    if (!record.render) throw new Error('E_RENDER_UNBOUND');
    await record.render.waitDrawn();
    HarmonyReleaseRealm.record(instance);
  }
  static nativeRenderPhase(instance: RNInstance): string {
    const owner = HarmonyReleaseRealm.owner,
      record = owner?.current;
    if (!record || record.instance !== instance) return 'render-unbound';
    return record.render?.phase() ?? 'render-unbound';
  }
  static drainOnRetire(instance: RNInstance, drain: () => Promise<void>): void {
    HarmonyReleaseRealm.record(instance).drains.push(drain);
  }
  static revoke(instance: RNInstance): void {
    const owner = HarmonyReleaseRealm.owner;
    const record = owner?.current;
    if (!owner || owner.closed || !record || record.instance !== instance)
      throw new Error('E_REALM_OWNER');
    record.retiring = true;
    record.render?.revoke();
  }
  static retire(instance: RNInstance, recovery: boolean = false): void {
    const owner = HarmonyReleaseRealm.owner;
    const record = owner?.current;
    if (!owner || owner.closed || !record || record.instance !== instance)
      throw new Error('E_REALM_OWNER');
    if (recovery) record.recovery = true;
    if (record.retirementQueued) return;
    record.retirementQueued = true;
    record.retiring = true;
    record.render?.revoke();
    owner.queue = owner.queue.then(() => owner.replace(record));
    void owner.queue.catch(() => {
      owner.closed = true;
      owner.changed(undefined, '');
    });
  }
  async start(create: () => Promise<RNInstance>): Promise<void> {
    if (this.creation || this.current || this.closed) throw new Error('E_REALM_OWNER');
    HostLifecycle.assert(this.lease);
    const work = (async (): Promise<void> => {
      const instance = await create();
      if (this.closed) {
        await this.discard(instance);
        throw new Error('E_REALM_CLOSED');
      }
      try {
        HostLifecycle.assert(this.lease);
      } catch (error) {
        await this.discard(instance);
        throw error as Error;
      }
      try {
        await this.bootstrap(instance);
      } catch (error) {
        await this.discard(instance);
        throw error as Error;
      }
    })();
    this.creation = work;
    try {
      await work;
    } finally {
      if (this.creation === work) this.creation = undefined;
    }
  }
  private discard(instance: RNInstance): Promise<void> {
    const existing = this.disposals.get(instance);
    if (existing) return existing;
    if (this.current?.instance === instance) this.current = undefined;
    const work = Promise.resolve().then(() =>
      this.context.destroyAndUnregisterRNInstance(instance)
    );
    this.disposals.set(instance, work);
    return work;
  }
  private drain(record: RealmRecord): Promise<void> {
    if (record.drainFlight) return record.drainFlight;
    record.drainFlight = Promise.resolve().then(async (): Promise<void> => {
      let failure: Error | undefined = undefined;
      await Promise.all(
        record.drains.map(async (drain: () => Promise<void>): Promise<void> => {
          try {
            await drain();
          } catch (error) {
            if (!failure) failure = error as Error;
          }
        })
      );
      if (failure) throw failure as Error;
    });
    return record.drainFlight;
  }
  private async bootstrap(instance: RNInstance): Promise<void> {
    if (this.closed) throw new Error('E_REALM_CLOSED');
    HostLifecycle.assert(this.lease);
    const boot = await (instance.getTurboModule('FoundationBoot') as FoundationBoot).getState();
    if (this.closed) throw new Error('E_REALM_CLOSED');
    HostLifecycle.assert(this.lease);
    if (boot.recoveryRequired) throw new Error('E_BOOT_RECOVERY');
    const record: RealmRecord = {
      instance,
      epoch: util.generateRandomUUID(false),
      bootId: boot.bootId,
      bootstrap: true,
      claimed: false,
      started: false,
      retiring: false,
      retirementQueued: false,
      recovery: false,
      drains: []
    };
    this.current = record;
    try {
      await instance.runJSBundle(
        new ResourceJSBundleProvider(
          this.context.uiAbilityContext.resourceManager,
          'release/base.bundle.js'
        )
      );
    } catch (error) {
      record.retiring = true;
      this.changed(undefined, '');
      throw error as Error;
    }
    if (this.closed || record.retiring) return;
    HostLifecycle.assert(this.lease);
    this.changed(instance, record.epoch);
  }
  private async replace(record: RealmRecord): Promise<void> {
    if (this.current !== record || this.closed) throw new Error('E_REALM_OWNER');
    // Revoke first. Native bridges drain physical work before old JS is destroyed.
    await this.drain(record);
    const surface = record.instance.getSurfaceHandleByAppKey('FoundationHarmony');
    if (surface && !surface.isDestroyed()) {
      if (surface.isRunning()) await surface.stop();
      surface.destroy();
    }
    this.changed(undefined, '');
    // RNOH reload awaits old native destroy AND worker ACK. It reuses numeric ID.
    HostLifecycle.assert(this.lease);
    const next = await this.context.reloadRNInstance(record.instance);
    this.current = undefined;
    if (this.closed || record.recovery) {
      this.closed = true;
      await this.discard(next);
      this.changed(undefined, '');
      return;
    }
    try {
      await this.bootstrap(next);
    } catch (error) {
      await this.discard(next);
      throw error as Error;
    }
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    this.current?.render?.revoke();
    // Publish the shared flight before any external drain/destroy callback runs.
    this.closing = Promise.resolve().then(async (): Promise<void> => {
      const record = this.current;
      if (record) {
        record.retiring = true;
        record.render?.revoke();
        await this.drain(record);
      }
      if (this.creation) await this.creation.catch(() => {});
      await this.queue.catch(() => {});
      if (this.current) await this.discard(this.current.instance);
      // A failed native disposal never releases ownership to a new executable realm.
      await Promise.all(Array.from(this.disposals.values()));
      if (HarmonyReleaseRealm.owner === this) HarmonyReleaseRealm.owner = undefined;
      this.changed(undefined, '');
      HarmonyReleaseRealm.notifyVacancy();
    });
    HarmonyReleaseRealm.notifyVacancy();
    return this.closing;
  }
}

/** Owns page admission separately from Boot permission and concrete RN instances.
 * Reattach is scheduled behind the exact prior close/drain; old realms never revive. */
export class HarmonyReleasePageOwner {
  private readonly page: Object = new Object();
  private attached: boolean = false;
  private unsubscribe: (() => void) | undefined = undefined;
  private current: HarmonyReleaseRealm | undefined = undefined;
  private lease: HostLease | undefined = undefined;
  private version: number = 0;
  private processed: number = 0;
  private driving: Promise<void> | undefined = undefined;
  private failed: boolean = false;
  private wake: (() => void) | undefined = undefined;
  private context: RNOHCoreContext;
  private create: () => Promise<RNInstance>;
  private changed: (instance: RNInstance | undefined, epoch: string) => void;
  private failure: (error: Error) => void;
  constructor(
    context: RNOHCoreContext,
    create: () => Promise<RNInstance>,
    changed: (instance: RNInstance | undefined, epoch: string) => void,
    failure: (error: Error) => void
  ) {
    this.context = context;
    this.create = create;
    this.changed = changed;
    this.failure = failure;
  }
  attach(): void {
    if (this.attached) return;
    this.attached = true;
    this.unsubscribe = HostLifecycle.observe(this.context.uiAbilityContext, () => this.schedule());
    HostLifecycle.attachPage(this.context.uiAbilityContext, this.page);
    this.schedule();
  }
  detach(): Promise<void> {
    this.attached = false;
    HostLifecycle.detachPage(this.context.uiAbilityContext, this.page);
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.schedule();
    return this.driving ?? Promise.resolve();
  }
  private live(): HostLease | undefined {
    if (!this.attached || this.failed) return undefined;
    try {
      return HostLifecycle.capture(this.context.uiAbilityContext, this.page);
    } catch (error) {
      return undefined;
    }
  }
  private schedule(): void {
    this.version++;
    this.wake?.();
    this.wake = undefined;
    if (this.current) {
      try {
        if (!this.live() || !this.lease) throw new Error('E_BACKGROUND');
        HostLifecycle.assert(this.lease);
      } catch (error) {
        void this.current.close().catch(() => {});
      }
    }
    if (this.driving) return;
    this.driving = Promise.resolve()
      .then(async (): Promise<void> => {
        while (this.processed !== this.version) {
          const version = this.version;
          this.processed = version;
          let wanted = this.live();
          if (this.current) {
            let same = false;
            try {
              if (wanted && this.lease) {
                HostLifecycle.assert(this.lease);
                same = true;
              }
            } catch (error) {}
            if (!same) {
              await this.current.close();
              this.current = undefined;
              this.lease = undefined;
            }
          }
          wanted = this.live();
          if (!this.current && wanted) {
            const changed = new Promise<void>((resolve) => {
              this.wake = resolve;
            });
            await HarmonyReleaseRealm.waitForVacancy(changed);
            this.wake = undefined;
            if (version !== this.version || !this.live()) continue;
            const lease = this.live()!;
            let owner: HarmonyReleaseRealm;
            owner = new HarmonyReleaseRealm(
              this.context,
              (instance: RNInstance | undefined, epoch: string): void => {
                if (this.current !== owner || this.lease !== lease) return;
                if (instance) {
                  try {
                    HostLifecycle.assert(lease);
                  } catch (error) {
                    return;
                  }
                }
                this.changed(instance, epoch);
              },
              lease
            );
            this.current = owner;
            this.lease = lease;
            try {
              await owner.start(this.create);
            } catch (error) {
              await owner.close();
              this.current = undefined;
              this.lease = undefined;
              if (this.live() && this.version === version) throw error as Error;
            }
          }
        }
      })
      .catch((error: Error): void => {
        this.failed = true;
        this.changed(undefined, '');
        this.failure(error);
      })
      .finally(() => {
        this.driving = undefined;
        if (this.processed !== this.version) this.schedule();
      });
  }
  async settle(): Promise<void> {
    while (this.driving) await this.driving;
  }
}

interface NativeRenderReply {
  protocolVersion: number;
  kind: string;
  challenge?: string;
  claimId?: string;
  elapsedMillis: number;
  code?: string;
  commitNonce?: string;
}
interface NativeRenderCommand {
  protocolVersion: number;
  command: string;
  challenge?: string;
  sequence?: number;
  claimId?: string;
  ownerEpoch?: number;
  policyEpoch?: number;
  validUntilMillis?: number;
  sampledAtMillis?: number;
  clockDomain?: string;
  scopeKey?: string;
  mode?: string;
  surfaceTag?: number;
  planBinding?: NativeRenderPlanBinding;
  commitNonce?: string;
}
interface NativeRenderWaiter {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: number;
}
/** Native ArkTS-only producer. Not registered as TM methods or a JS event. The
 * concrete Realm/HostLease closure, not message fields, authorizes an echo. */
class NativeRenderBinding {
  private instance: RNInstance;
  private ownerEpoch: number;
  private assertLive: () => void;
  private readLease: () => Promise<NativeRenderLease>;
  private challenge: string = '';
  private claimId: string = util.generateRandomUUID(false);
  private sequence: number = 0;
  private closed: boolean = false;
  private granted: boolean = false;
  private nativeDrained: boolean = false;
  private nativeDrainFailed: boolean = false;
  private challengeFlight: boolean = false;
  private commitSeen: boolean = false;
  private commitEchoed: boolean = false;
  private armRequested: boolean = false;
  private state: string = 'render-unbound';
  private renewalTimer: number = 0;
  private renewalFlight: boolean = false;
  private lease: NativeRenderLease | undefined = undefined;
  private unsubscribe: (() => void) | undefined = undefined;
  private waiters: Map<string, NativeRenderWaiter> = new Map();
  private flights: Set<Promise<void>> = new Set();
  private closeFlight: Promise<void> | undefined = undefined;
  constructor(
    instance: RNInstance,
    ownerEpoch: number,
    assertLive: () => void,
    readLease: () => Promise<NativeRenderLease>
  ) {
    this.instance = instance;
    this.ownerEpoch = ownerEpoch;
    this.assertLive = assertLive;
    this.readLease = readLease;
  }
  private wait(kind: string): Promise<void> {
    if (this.waiters.has(kind)) throw new Error('E_RENDER_WAITER');
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(kind);
        reject(new Error('E_RENDER_TIMEOUT'));
      }, 6000);
      this.waiters.set(kind, { resolve, reject, timer });
    });
  }
  private settled(kind: string, error?: Error): void {
    const pending = this.waiters.get(kind);
    if (!pending) return;
    this.waiters.delete(kind);
    clearTimeout(pending.timer);
    if (error) pending.reject(error);
    else pending.resolve();
  }
  private send(command: string, lease?: NativeRenderLease, commitNonce?: string): void {
    const input: NativeRenderCommand = { protocolVersion: 1, command };
    if (command !== 'challenge') {
      if (!this.challenge || this.sequence >= Number.MAX_SAFE_INTEGER)
        throw new Error('E_RENDER_SEQUENCE');
      input.challenge = this.challenge;
      input.sequence = ++this.sequence;
      input.claimId = this.claimId;
      if (lease) {
        const surface = this.instance.getSurfaceHandleByAppKey('FoundationHarmony');
        if (!surface || surface.isDestroyed() || !surface.isRunning())
          throw new Error('E_RENDER_SURFACE');
        input.ownerEpoch = this.ownerEpoch;
        input.policyEpoch = lease.policyEpoch;
        input.validUntilMillis = lease.validUntilMillis;
        input.sampledAtMillis = lease.sampledAtMillis;
        input.clockDomain = lease.clockDomain;
        input.scopeKey = lease.scopeKey;
        input.mode = lease.mode;
        input.surfaceTag = surface.getTag();
        if (lease.planBinding) input.planBinding = lease.planBinding;
      } else if (this.lease) {
        input.ownerEpoch = this.ownerEpoch;
        input.policyEpoch = this.lease.policyEpoch;
        if (this.lease.planBinding) input.planBinding = this.lease.planBinding;
      }
      if (commitNonce) input.commitNonce = commitNonce;
    }
    this.instance.postMessageToCpp('FOUNDATION_RELEASE_RENDER_NATIVE_V1', input);
  }
  private validateLease(lease: NativeRenderLease): void {
    if (
      !lease ||
      !/^[a-f0-9]{64}$/.test(lease.scopeKey) ||
      !Number.isSafeInteger(lease.policyEpoch) ||
      lease.policyEpoch < 1 ||
      !Number.isSafeInteger(lease.validUntilMillis) ||
      !Number.isSafeInteger(lease.sampledAtMillis) ||
      lease.sampledAtMillis < 0 ||
      lease.validUntilMillis <= lease.sampledAtMillis ||
      lease.validUntilMillis - lease.sampledAtMillis > 60000 ||
      lease.clockDomain !== 'ohos-startup-boottime-ms-v1' ||
      !['formal', 'fixture'].includes(lease.mode)
    )
      throw new Error('E_RENDER_LEASE');
    const p = lease.planBinding;
    if (lease.mode === 'formal') {
      if (
        !p ||
        Object.keys(p).sort().join(',') !==
          'bootId,contentDigest,moduleA,moduleB,planEpoch,planId,realmId,releaseId,schemaVersion,scopeKey,selectionGeneration,selectionRevision,ticketId' ||
        p.schemaVersion !== 1 ||
        p.scopeKey !== lease.scopeKey ||
        !/^[a-f0-9]{64}$/.test(p.contentDigest) ||
        !/^r-[a-f0-9]{64}$/.test(p.releaseId) ||
        ![p.planId, p.bootId, p.realmId, p.ticketId, p.moduleA, p.moduleB].every(
          (v: string) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v)
        ) ||
        p.moduleA === p.moduleB ||
        ![p.planEpoch, p.selectionGeneration, p.selectionRevision].every(
          (v: number) => Number.isSafeInteger(v) && v > 0
        )
      )
        throw new Error('E_RENDER_PLAN');
    } else if (p !== undefined) throw new Error('E_RENDER_PLAN');
  }
  private fail(): void {
    this.state = 'render-refused';
    this.revoke();
    for (const key of ['reserved', 'armed', 'drawn', 'renewed'])
      this.settled(key, new Error('E_RENDER_NATIVE_REFUSED'));
  }
  private dispatch(input: Object): void {
    // Catch every asynchronous callback error: RNOH otherwise reports raw errors.
    const work = this.receive(input).catch(() => {
      this.fail();
    });
    this.flights.add(work);
    void work.finally(() => this.flights.delete(work));
  }
  private async receive(input: Object): Promise<void> {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('E_RENDER_REPLY');
    const reply = input as NativeRenderReply;
    if (
      Object.keys(reply).some(
        (key) =>
          ![
            'protocolVersion',
            'kind',
            'challenge',
            'claimId',
            'elapsedMillis',
            'code',
            'commitNonce'
          ].includes(key)
      ) ||
      reply.protocolVersion !== 1 ||
      !Number.isSafeInteger(reply.elapsedMillis) ||
      reply.elapsedMillis < 0
    )
      throw new Error('E_RENDER_REPLY');
    if (reply.kind === 'challenge') {
      if (this.closed || this.challengeFlight || this.challenge) return;
      if (typeof reply.challenge !== 'string' || !/^[a-f0-9]{64}$/.test(reply.challenge))
        throw new Error('E_RENDER_REPLY');
      this.challengeFlight = true;
      // Policy/floor work is a physical flight. A timeout/close never grants late.
      const lease = await this.readLease();
      this.assertLive();
      if (this.closed) throw new Error('E_RENDER_CLOSED');
      this.validateLease(lease);
      if (
        lease.sampledAtMillis < reply.elapsedMillis ||
        lease.sampledAtMillis - reply.elapsedMillis > 5000
      )
        throw new Error('E_RENDER_CLOCK_DOMAIN');
      this.challenge = reply.challenge;
      this.lease = lease;
      this.granted = true;
      this.send('reserve', lease);
      return;
    }
    if (!this.challenge || reply.challenge !== this.challenge || reply.claimId !== this.claimId)
      return;
    if (reply.kind === 'error') {
      this.fail();
      return;
    }
    if (reply.kind === 'drain-unknown') {
      this.nativeDrainFailed = true;
      this.state = 'render-physical-unknown';
      this.settled('drained', new Error('E_RENDER_PHYSICAL_UNKNOWN'));
      return;
    }
    if (reply.kind === 'drained') {
      this.nativeDrained = true;
      this.state = 'render-drained';
      this.settled('drained');
      return;
    }
    if (this.closed) return;
    if (reply.kind === 'precommit') {
      if (
        !this.lease ||
        this.lease.mode !== 'formal' ||
        !this.armRequested ||
        this.commitSeen ||
        typeof reply.commitNonce !== 'string' ||
        !/^[a-f0-9]{64}$/.test(reply.commitNonce)
      )
        throw new Error('E_RENDER_PRECOMMIT');
      this.commitSeen = true;
      const current = await this.readLease();
      this.assertLive();
      if (this.closed) throw new Error('E_RENDER_CLOSED');
      this.validateLease(current);
      if (
        !sameNativeRenderPlan(current.planBinding, this.lease.planBinding) ||
        current.policyEpoch !== this.lease.policyEpoch ||
        current.scopeKey !== this.lease.scopeKey ||
        current.sampledAtMillis < reply.elapsedMillis ||
        current.sampledAtMillis >= this.lease.validUntilMillis ||
        reply.elapsedMillis >= this.lease.validUntilMillis
      )
        throw new Error('E_RENDER_PRECOMMIT');
      // Mark before native send can reenter. This echo has no JS producer and can
      // only come from this record/HostLease's fresh Plan/policy/Boot read.
      this.commitEchoed = true;
      this.send('commit', current, reply.commitNonce);
      return;
    }
    if (reply.kind === 'drawn' && this.lease?.mode === 'formal' && !this.commitEchoed)
      throw new Error('E_RENDER_PRECOMMIT');
    if (!['reserved', 'armed', 'drawn', 'renewed'].includes(reply.kind))
      throw new Error('E_RENDER_REPLY');
    const current = await this.readLease();
    this.assertLive();
    if (this.closed) throw new Error('E_RENDER_CLOSED');
    this.validateLease(current);
    if (
      !this.lease ||
      !sameNativeRenderPlan(current.planBinding, this.lease.planBinding) ||
      current.scopeKey !== this.lease.scopeKey ||
      current.policyEpoch !== this.lease.policyEpoch ||
      current.sampledAtMillis >= this.lease.validUntilMillis ||
      reply.elapsedMillis >= this.lease.validUntilMillis
    )
      throw new Error('E_RENDER_LEASE');
    if (reply.kind === 'renewed') {
      if (this.state !== 'render-drawn') throw new Error('E_RENDER_RENEWAL');
      this.settled('renewed');
      return;
    }
    if (this.state !== 'render-drawn' || reply.kind === 'drawn')
      this.state = 'render-' + reply.kind;
    this.settled(reply.kind);
    if (reply.kind === 'drawn') this.scheduleRenewal();
  }
  private scheduleRenewal(): void {
    if (
      this.closed ||
      this.renewalTimer ||
      this.renewalFlight ||
      this.state !== 'render-drawn' ||
      this.lease?.mode !== 'formal'
    )
      return;
    const remaining =
      this.lease.validUntilMillis - systemDateTime.getUptime(systemDateTime.TimeType.STARTUP);
    this.renewalTimer = setTimeout(
      () => {
        this.renewalTimer = 0;
        if (this.closed) return;
        this.renewalFlight = true;
        const work = this.renewLease()
          .catch(() => this.fail())
          .finally(() => {
            this.renewalFlight = false;
            this.flights.delete(work);
            this.scheduleRenewal();
          });
        this.flights.add(work);
      },
      Math.max(25, Math.min(5000, Math.floor(remaining / 3)))
    );
  }
  private async renewLease(): Promise<void> {
    this.assertLive();
    const current = await this.readLease();
    this.assertLive();
    if (this.closed) throw new Error('E_RENDER_CLOSED');
    this.validateLease(current);
    if (
      !this.lease ||
      !sameNativeRenderPlan(current.planBinding, this.lease.planBinding) ||
      current.policyEpoch !== this.lease.policyEpoch ||
      current.scopeKey !== this.lease.scopeKey
    )
      throw new Error('E_RENDER_LEASE');
    const reply = this.wait('renewed');
    this.lease = current;
    this.send('renew', current);
    await reply;
    this.assertLive();
  }
  async reserve(): Promise<void> {
    this.assertLive();
    if (this.closed || this.unsubscribe) throw new Error('E_RENDER_CONSUMED');
    this.unsubscribe = this.instance.cppEventEmitter.subscribe(
      'FOUNDATION_RELEASE_RENDER_NATIVE_REPLY_V1',
      (value: Object): void => this.dispatch(value)
    );
    const ready = this.wait('reserved');
    try {
      this.send('challenge');
      await ready;
      this.assertLive();
      if (this.closed) throw new Error('E_RENDER_CLOSED');
    } catch (error) {
      this.settled('reserved', new Error('E_RENDER_NATIVE_REFUSED'));
      void ready.catch(() => {});
      this.revoke();
      throw new Error('E_RENDER_NATIVE_REFUSED');
    }
  }
  async waitDrawn(): Promise<void> {
    this.assertLive();
    if (this.closed) throw new Error('E_RENDER_CLOSED');
    if (this.state === 'render-drawn') return;
    const ready = this.wait('drawn');
    await ready;
    this.assertLive();
    if (this.closed || this.state !== 'render-drawn') throw new Error('E_RENDER_CLOSED');
  }
  async arm(): Promise<void> {
    this.assertLive();
    if (this.closed || !this.lease || this.armRequested) throw new Error('E_RENDER_CLOSED');
    this.armRequested = true;
    const ready = this.wait('armed');
    try {
      this.send('arm');
      await ready;
      this.assertLive();
    } catch (error) {
      this.settled('armed', new Error('E_RENDER_NATIVE_REFUSED'));
      void ready.catch(() => {});
      this.revoke();
      throw new Error('E_RENDER_NATIVE_REFUSED');
    }
  }
  revoke(): void {
    if (this.closed) return;
    this.closed = true;
    this.state = 'render-revoked';
    if (this.renewalTimer) {
      clearTimeout(this.renewalTimer);
      this.renewalTimer = 0;
    }
    // Native MAIN postMessage dispatches inline; no wait before invalidation.
    for (const kind of ['reserved', 'armed', 'drawn', 'renewed'])
      this.settled(kind, new Error('E_RENDER_CLOSED'));
    if (this.granted && this.challenge) {
      try {
        this.send('revoke');
      } catch (error) {
        this.state = 'render-physical-unknown';
      }
    }
  }
  close(): Promise<void> {
    if (this.closeFlight) return this.closeFlight;
    const acknowledgement = this.nativeDrainFailed
      ? Promise.reject(new Error('E_RENDER_PHYSICAL_UNKNOWN'))
      : this.granted && !this.nativeDrained
        ? this.wait('drained')
        : Promise.resolve();
    let timer: number = 0;
    const timeout = new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('E_RENDER_PHYSICAL_UNKNOWN')), 6000);
    });
    const physical = Promise.resolve().then(async (): Promise<void> => {
      await acknowledgement;
      while (this.flights.size) await Promise.all(Array.from(this.flights));
    });
    // Publish shared close before synchronous native dispatch can reenter.
    this.closeFlight = Promise.race([physical, timeout])
      .then(() => {
        clearTimeout(timer);
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        for (const key of Array.from(this.waiters.keys()))
          this.settled(key, new Error('E_RENDER_CLOSED'));
      })
      .catch(() => {
        clearTimeout(timer);
        this.state = 'render-physical-unknown';
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        throw new Error('E_RENDER_PHYSICAL_UNKNOWN');
      });
    this.revoke();
    return this.closeFlight;
  }
  phase(): string {
    return this.state;
  }
}
