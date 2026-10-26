import { UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import util from '@ohos.util';
import common from '@ohos.app.ability.common';
import window from '@ohos.window';
export interface Protocol {
  protocolVersion: number;
}
export interface LifecycleInformation {
  schemaVersion: number;
  processId: string;
  realmId: string;
  sequence: number;
  appState: string;
  event: string;
  timestamp: number;
}
function protocol(input: Protocol): void {
  if (!input || Object.keys(input).join(',') !== 'protocolVersion' || input.protocolVersion !== 1)
    throw new Error('E_UNSUPPORTED');
}
export interface HostLease {
  owner: Object;
  context: common.UIAbilityContext;
  stage: window.WindowStage;
  page: Object;
  generation: number;
}
interface HostOwner {
  context: common.UIAbilityContext;
  stage?: window.WindowStage;
  generation: number;
  visible: boolean;
  shown: boolean;
  active: boolean;
  pages: Set<Object>;
  observers: Set<() => void>;
}
export class HostLifecycle {
  static processId: string = util.generateRandomUUID(false);
  static state: string = 'inactive';
  static listeners: Set<(event: string) => void> = new Set<(event: string) => void>();
  static foreground: Set<string> = new Set<string>();
  private static owners: Map<common.UIAbilityContext, HostOwner> = new Map();
  private static owner(context: common.UIAbilityContext): HostOwner {
    let value = HostLifecycle.owners.get(context);
    if (!value) {
      value = {
        context,
        generation: 0,
        visible: false,
        shown: false,
        active: false,
        pages: new Set(),
        observers: new Set()
      };
      HostLifecycle.owners.set(context, value);
    }
    return value;
  }
  private static prune(owner: HostOwner): void {
    if (
      !owner.stage &&
      !owner.visible &&
      owner.pages.size === 0 &&
      owner.observers.size === 0 &&
      HostLifecycle.owners.get(owner.context) === owner
    )
      HostLifecycle.owners.delete(owner.context);
  }
  private static changed(owner: HostOwner): void {
    owner.generation++;
    Array.from(owner.observers).forEach((listener) => {
      try {
        listener();
      } catch (error) {
        /* An observer cannot prevent synchronous revocation in other owners. */
      }
    });
    HostLifecycle.publishNativeState();
  }
  private static publishNativeState(): void {
    const owners = Array.from(HostLifecycle.owners.values());
    HostLifecycle.foreground.clear();
    owners
      .filter((o) => o.visible)
      .forEach((o) => HostLifecycle.foreground.add(o.context.abilityInfo.name));
    const next = owners.some((o) => o.visible && o.shown && o.active)
      ? 'foreground'
      : owners.some((o) => o.visible)
        ? 'inactive'
        : 'background';
    if (next !== HostLifecycle.state) {
      HostLifecycle.state = next;
      HostLifecycle.emit(next);
    }
  }
  static registerStage(context: common.UIAbilityContext, stage: window.WindowStage): void {
    const owner = HostLifecycle.owner(context);
    if (owner.stage === stage) return;
    owner.stage = stage;
    owner.shown = false;
    owner.active = false;
    HostLifecycle.changed(owner);
  }
  static stageEvent(
    context: common.UIAbilityContext,
    stage: window.WindowStage,
    event: window.WindowStageEventType
  ): void {
    const owner = HostLifecycle.owners.get(context);
    if (!owner || owner.stage !== stage) return;
    const shown = owner.shown,
      active = owner.active;
    if (event === window.WindowStageEventType.SHOWN) owner.shown = true;
    else if (event === window.WindowStageEventType.ACTIVE) {
      owner.shown = true;
      owner.active = true;
    } else if (event === window.WindowStageEventType.INACTIVE) owner.active = false;
    else if (event === window.WindowStageEventType.HIDDEN) {
      owner.shown = false;
      owner.active = false;
    }
    if (owner.shown !== shown || owner.active !== active) HostLifecycle.changed(owner);
  }
  static unregisterStage(context: common.UIAbilityContext, stage: window.WindowStage): void {
    const owner = HostLifecycle.owners.get(context);
    if (!owner || owner.stage !== stage) return;
    owner.stage = undefined;
    owner.active = false;
    owner.shown = false;
    owner.visible = false;
    HostLifecycle.changed(owner);
    HostLifecycle.prune(owner);
  }
  static ability(context: common.UIAbilityContext, visible: boolean): void {
    const owner = HostLifecycle.owner(context);
    if (owner.visible === visible) return;
    owner.visible = visible;
    if (!visible) owner.active = false;
    HostLifecycle.changed(owner);
    HostLifecycle.prune(owner);
  }
  static attachPage(context: common.UIAbilityContext, page: Object): void {
    const owner = HostLifecycle.owner(context);
    if (owner.pages.has(page)) return;
    owner.pages.add(page);
    HostLifecycle.changed(owner);
  }
  static detachPage(context: common.UIAbilityContext, page: Object): void {
    const owner = HostLifecycle.owner(context);
    if (!owner.pages.delete(page)) return;
    HostLifecycle.changed(owner);
    HostLifecycle.prune(owner);
  }
  static observe(context: common.UIAbilityContext, observer: () => void): () => void {
    const owner = HostLifecycle.owner(context);
    owner.observers.add(observer);
    return () => {
      owner.observers.delete(observer);
      HostLifecycle.prune(owner);
    };
  }
  static capture(context: common.UIAbilityContext, page?: Object): HostLease {
    const owner = HostLifecycle.owner(context);
    const selected = page ?? (owner.pages.size === 1 ? Array.from(owner.pages)[0] : undefined);
    if (
      !owner.stage ||
      !owner.visible ||
      !owner.shown ||
      !owner.active ||
      !selected ||
      !owner.pages.has(selected)
    )
      throw new Error('E_BACKGROUND');
    return { owner, context, stage: owner.stage, page: selected, generation: owner.generation };
  }
  static assert(lease: HostLease): void {
    const owner = HostLifecycle.owners.get(lease.context);
    if (
      !owner ||
      owner !== lease.owner ||
      owner.context !== lease.context ||
      owner.stage !== lease.stage ||
      owner.generation !== lease.generation ||
      !owner.visible ||
      !owner.shown ||
      !owner.active ||
      !owner.pages.has(lease.page)
    )
      throw new Error('E_BACKGROUND');
  }
  static visibility(name: string, visible: boolean): void {
    if (visible) HostLifecycle.foreground.add(name);
    else HostLifecycle.foreground.delete(name);
    const next = HostLifecycle.foreground.size > 0 ? 'foreground' : 'background';
    if (next !== HostLifecycle.state) {
      HostLifecycle.state = next;
      HostLifecycle.emit(next);
    }
  }
  static emit(event: string): void {
    Array.from(HostLifecycle.listeners).forEach((listener) => {
      try {
        listener(event);
      } catch (error) {
        /* Event consumers do not own native admission. */
      }
    });
  }
}
export class FoundationLifecycle extends UITurboModule {
  private realmId: string = util.generateRandomUUID(false);
  private sequence: number = 0;
  private count: number = 0;
  private closed: boolean = false;
  private listener: (event: string) => void;
  constructor(ctx: UITurboModuleContext) {
    super(ctx);
    this.listener = (event: string): void => {
      if (this.closed) return;
      this.sequence++;
      if (this.count > 0)
        this.ctx.rnInstance.emitDeviceEvent('FoundationLifecycle', this.snapshot(event));
    };
    HostLifecycle.listeners.add(this.listener);
  }
  private snapshot(event: string): LifecycleInformation {
    return {
      schemaVersion: 1,
      processId: HostLifecycle.processId,
      realmId: this.realmId,
      sequence: this.sequence,
      appState: HostLifecycle.state,
      event,
      timestamp: Date.now()
    };
  }
  async getSnapshot(input: Protocol): Promise<LifecycleInformation> {
    protocol(input);
    if (this.closed) throw new Error('E_DISPOSED');
    return this.snapshot('snapshot');
  }
  addListener(name: string): void {
    if (!this.closed && name === 'FoundationLifecycle') this.count++;
  }
  removeListeners(count: number): void {
    if (Number.isSafeInteger(count) && count >= 0) this.count = Math.max(0, this.count - count);
  }
  override __onDestroy__(): void {
    this.closed = true;
    this.count = 0;
    HostLifecycle.listeners.delete(this.listener);
  }
}
