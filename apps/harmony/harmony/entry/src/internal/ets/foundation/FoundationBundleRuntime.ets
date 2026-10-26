import { hostSecurityErrorFactory } from '../../../main/ets/foundation/HostSecurityErrorFactory';
import { UITurboModule, RNInstance, FileJSBundleProvider } from '@rnoh/react-native-openharmony';
import util from '@ohos.util';
import fs from '@ohos.file.fs';
import image from '@ohos.multimedia.image';
import { ModuleResourceRequest, ModuleResourceReceipt, ModuleResourcePointer, selectedModuleResource, assertModuleResourcePointer, moduleFontFamily } from '../../../main/ets/foundation/HarmonyModuleResources';
import BuildProfile from 'BuildProfile';
import { FOUNDATION_INTERNAL_HOST } from '../../../main/ets/foundation/InternalBuild';
import { HuksCredentialStore } from '../../../main/ets/foundation/HuksCredentialStore';
import { FoundationFiles } from '../../../main/ets/foundation/FoundationFiles';
import { FoundationError } from '../../../main/ets/foundation/FoundationNetwork';
import { LocalPlan, LocalScript, validateLocalPlan } from '../../../main/ets/foundation/HarmonyBundlePlan';
interface CompiledHost { enabled: boolean; host: HostIdentity; orderedPaths: string[]; }
interface HostIdentity { runtimeId: string; basePackageFingerprint: string; }
interface PersistedPlan { plan: LocalPlan; started: boolean; }
interface LaunchPointer { generation: number; launching: string | null; current: string | null; }
interface Health { namespace: string; artifactId: string; launchGeneration: number; }
interface Ack { accepted: boolean; }
interface ResourceCapabilities {schemaVersion:number;completeInventory:boolean;images:boolean;fonts:boolean;verifiedInstallerRequired:boolean;internalOnly:boolean;maxConcurrent:number;maxFontsPerRealm:number;maxFontsPerProcess:number;}
interface Status { namespace: string | null; artifactId: string | null; loaded: boolean; launchGeneration: number | null; }
// Local Metro experiment only. Caller must use the shared verified installer.
// A new RNApp instance owns all scripts; never inject a second base into a running host.
export class FoundationBundleRuntime extends UITurboModule {
  private static pending: LocalPlan | undefined = undefined;
  private static started: boolean = false;
  private static preparing: boolean = false;
  private disposed: boolean = false;
  private resourceFlights: number = 0;
  private fonts: Set<string> = new Set();
  private static processFonts: Set<string> = new Set();
  private static loaded: boolean = false;
  private static loadedInstance: RNInstance | undefined = undefined;
  private static instances: Set<RNInstance> = new Set();
  private internalGuard(): void {
    if (this.disposed) throw new FoundationError('E_DISPOSED','Runtime disposed');
    if (!BuildProfile.DEBUG || !FOUNDATION_INTERNAL_HOST) throw new FoundationError('E_NOT_INTERNAL','Internal host required');
    if (!this.configured()) throw new FoundationError('E_NOT_INTERNAL','Trusted configuration disabled');
  }
  private guard(): void {
    this.internalGuard();
    if (this.ctx.rnInstance.getName() !== 'foundation-modules') throw new FoundationError('E_UNAVAILABLE','Requires isolated ModulesAbility');
  }
  async openModules(): Promise<void> { this.internalGuard(); await this.ctx.uiAbilityContext.startAbility({bundleName:this.ctx.uiAbilityContext.abilityInfo.bundleName,abilityName:'ModulesAbility'}); }
  async prepare(plan: LocalPlan): Promise<Ack> {
    this.guard(); validateLocalPlan(plan);
    this.assertScriptOrder(plan);
    const identity = this.configuration()!.host;
    if (plan.runtimeId !== identity.runtimeId || plan.basePackageFingerprint !== identity.basePackageFingerprint) throw new FoundationError('E_SECURITY','Host fingerprint mismatch');
    if (FoundationBundleRuntime.pending || FoundationBundleRuntime.preparing) throw new FoundationError('E_BUSY','Exit current namespace before switching');
    FoundationBundleRuntime.preparing = true;
    const files = new FoundationFiles(this.ctx, {production:BuildProfile.FOUNDATION_PRODUCTION,debug:BuildProfile.DEBUG,internal:FOUNDATION_INTERNAL_HOST}); let lock = '';
    try {
    lock = await files.acquireModuleLock('foundation-modules',30000);
    const pointer = await files.readText('pointers/' + plan.namespace + '/active.json');
    if (!pointer) throw new FoundationError('E_SECURITY','Launch pointer missing');
    const selected = JSON.parse(pointer) as LaunchPointer;
    if (selected.generation !== plan.launchGeneration || selected.launching !== plan.artifactId) throw new FoundationError('E_SECURITY','Launch generation mismatch');
    for (const script of plan.files) { const actual = await files.inspectFile(plan.directory + '/' + script.path); if (actual.size !== script.size || actual.sha256 !== script.sha256) throw new FoundationError('E_SECURITY','Local script inventory mismatch'); }
    if (this.disposed) throw new FoundationError('E_DISPOSED','Runtime disposed');
    // Store a fresh bridge-owned copy; no promise resolution claims execution or health.
    FoundationBundleRuntime.pending = JSON.parse(JSON.stringify(plan)) as LocalPlan;
    FoundationBundleRuntime.loaded = false; FoundationBundleRuntime.loadedInstance = undefined; FoundationBundleRuntime.started = false;
    await this.store().write('harmony-runtime','pending-plan',JSON.stringify({plan:FoundationBundleRuntime.pending,started:false} as PersistedPlan));
    setTimeout(() => this.ctx.devToolsController.reload('Harmony local Metro plan'),100);
    return {accepted:true};
    } catch (error) { FoundationBundleRuntime.pending = undefined; await this.store().delete('harmony-runtime','pending-plan'); throw error as Error; } finally { try { if (lock) await files.releaseModuleLock(lock); } finally { FoundationBundleRuntime.preparing = false; } }
  }
  static async loadFresh(instance: RNInstance): Promise<boolean> {
    if (!BuildProfile.DEBUG || !FOUNDATION_INTERNAL_HOST) return false;
    const runtime = instance.getTurboModule<FoundationBundleRuntime>('FoundationBundleRuntime');
    if (!runtime.configured()) return false;
    if (!FoundationBundleRuntime.pending) {
      const raw = await runtime.store().read('harmony-runtime','pending-plan');
      if (raw) {
        try { const saved = JSON.parse(raw) as PersistedPlan; validateLocalPlan(saved.plan); if (saved.started === false) { FoundationBundleRuntime.pending = saved.plan; FoundationBundleRuntime.started = false; } }
        catch (_) { /* Invalid or expired records never execute. */ }
        if (!FoundationBundleRuntime.pending) await runtime.store().delete('harmony-runtime','pending-plan');
      }
    }
    const plan = FoundationBundleRuntime.pending; if (!plan) { FoundationBundleRuntime.loaded = false; FoundationBundleRuntime.loadedInstance = undefined; return false; }
    const identity = runtime.configuration()!.host;
    if (FoundationBundleRuntime.started || plan.expiresAt <= Date.now() || plan.runtimeId !== identity.runtimeId || plan.basePackageFingerprint !== identity.basePackageFingerprint) { FoundationBundleRuntime.pending = undefined; FoundationBundleRuntime.loaded = false; FoundationBundleRuntime.loadedInstance = undefined; await runtime.store().delete('harmony-runtime','pending-plan'); return false; }
    if (FoundationBundleRuntime.instances.has(instance)) throw new FoundationError('E_BUSY','Base already executed in this realm');
    FoundationBundleRuntime.instances.add(instance);
    validateLocalPlan(plan); runtime.assertScriptOrder(plan);
    const files = instance.getTurboModule<FoundationFiles>('FoundationFiles');
    let token = '';
    try {
      token = await files.acquireModuleLock('foundation-modules',30000);
      const pointerText = await files.readText('pointers/' + plan.namespace + '/active.json');
      if (!pointerText) throw new FoundationError('E_SECURITY','Launch pointer missing');
      const pointer = JSON.parse(pointerText) as LaunchPointer;
      if (pointer.generation !== plan.launchGeneration || pointer.launching !== plan.artifactId) throw new FoundationError('E_SECURITY','Launch generation changed');
      for (const script of plan.files) { const actual = await files.inspectFile(plan.directory + '/' + script.path); if (actual.size !== script.size || actual.sha256 !== script.sha256) throw new FoundationError('E_SECURITY','Script changed before execution'); }
      FoundationBundleRuntime.started = true;
      await runtime.store().write('harmony-runtime','pending-plan',JSON.stringify({plan,started:true} as PersistedPlan));
      for (const script of plan.scripts) await instance.runJSBundle(new FileJSBundleProvider(files.target(plan.directory + '/' + script.path)));
      FoundationBundleRuntime.loaded = true; FoundationBundleRuntime.loadedInstance = instance;
      return true;
    } catch (error) {
      FoundationBundleRuntime.pending = undefined; FoundationBundleRuntime.loaded = false; FoundationBundleRuntime.loadedInstance = undefined;
      await runtime.store().delete('harmony-runtime','pending-plan');
      instance.getTurboModule<FoundationBundleRuntime>('FoundationBundleRuntime').restoreEmbedded();
      throw error as Error;
    } finally { if (token) await files.releaseModuleLock(token); }
  }

  private assertScriptOrder(plan: LocalPlan): void {
    const paths = this.configuration()?.orderedPaths;
    if (!paths || JSON.stringify(paths) !== JSON.stringify(plan.scripts.map((script) => script.path))) throw new FoundationError('E_SECURITY','Compiled Metro script order mismatch');
  }
  async getResourceCapabilities(): Promise<ResourceCapabilities> {
    this.guard();
    return {schemaVersion:1,completeInventory:true,images:true,fonts:true,verifiedInstallerRequired:true,internalOnly:true,maxConcurrent:8,maxFontsPerRealm:32,maxFontsPerProcess:128};
  }
  /** Resolve only a file captured in the verified installer's active plan.
   * No URL/header/arbitrary path or caller-chosen font family is accepted. */
  async resolveResource(input: ModuleResourceRequest): Promise<ModuleResourceReceipt> {
    this.guard();
    if (this.disposed) throw new FoundationError('E_DISPOSED','Runtime disposed');
    const plan = FoundationBundleRuntime.pending;
    if (!plan || !FoundationBundleRuntime.loaded) throw new FoundationError('E_UNAVAILABLE','No loaded local module');
    if (FoundationBundleRuntime.loadedInstance !== this.ctx.rnInstance) throw new FoundationError('E_OWNER','Resource realm mismatch');
    let record: LocalScript;
    try { record = selectedModuleResource(plan,input); } catch (error) { throw new FoundationError((error as Error).message,'Module resource rejected'); }
    if (this.resourceFlights >= 8) throw new FoundationError('E_BUSY','Resource capacity reached');
    this.resourceFlights++;
    const files = new FoundationFiles(this.ctx, {production:BuildProfile.FOUNDATION_PRODUCTION,debug:BuildProfile.DEBUG,internal:FOUNDATION_INTERNAL_HOST}); let token = ''; let receipt: ModuleResourceReceipt | undefined = undefined;
    try {
      token = await files.acquireModuleLock('foundation-modules',30000);
      this.assertResourceOwner(plan,input);
      const before = await files.readText('pointers/' + plan.namespace + '/active.json');
      if (!before) throw new FoundationError('E_STALE_RESOURCE','Resource pointer missing');
      try { assertModuleResourcePointer(plan,JSON.parse(before) as ModuleResourcePointer); } catch (_) { throw new FoundationError('E_STALE_RESOURCE','Resource pointer changed'); }
      const handle = plan.directory + '/' + record.path;
      const actual = await files.inspectFile(handle);
      if (actual.size !== record.size || actual.sha256 !== record.sha256) throw new FoundationError('E_SECURITY','Module resource inventory mismatch');
      const target = files.target(handle);
      let family: string | null = null;
      if (input.kind === 'image') {
        const source = image.createImageSource(target);
        try {
          const info = await source.getImageInfo(); const width = info.size.width; const height = info.size.height;
          if (width < 1 || height < 1 || width > 16384 || height > 16384 || width * height > 32000000) throw new FoundationError('E_RESOURCE_REJECTED','Image bounds exceed limit');
        } finally { await source.release(); }
      } else {
        const file = fs.openSync(target,fs.OpenMode.READ_ONLY | fs.OpenMode.NOFOLLOW);
        const header = new ArrayBuffer(4);
        try { if (fs.readSync(file.fd,header) !== 4) throw new FoundationError('E_RESOURCE_REJECTED','Font header missing'); } finally { fs.closeSync(file); }
        const bytes = new Uint8Array(header);
        if (!((bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) || (bytes[0] === 79 && bytes[1] === 84 && bytes[2] === 84 && bytes[3] === 79))) throw new FoundationError('E_RESOURCE_REJECTED','Unsupported font format');
        family = moduleFontFamily(plan,record);
      }
      this.assertResourceOwner(plan,input);
      const after = await files.readText('pointers/' + plan.namespace + '/active.json');
      if (before !== after) throw new FoundationError('E_STALE_RESOURCE','Resource pointer changed during inspection');
      this.assertResourceOwner(plan,input);
      if (family !== null && !this.fonts.has(family)) {
        if (this.fonts.size >= 32) throw new FoundationError('E_BUSY','Font registration limit reached');
        if (!FoundationBundleRuntime.processFonts.has(family) && FoundationBundleRuntime.processFonts.size >= 128) throw new FoundationError('E_BUSY','Process font registration limit reached');
        this.ctx.rnInstance.registerFont(family,target); this.fonts.add(family); FoundationBundleRuntime.processFonts.add(family);
      }
      receipt = {schemaVersion:1,namespace:plan.namespace,artifactId:plan.artifactId,launchGeneration:plan.launchGeneration,path:record.path,kind:input.kind,uri:await files.fileUrl(handle),size:record.size,sha256:record.sha256,fontFamily:family};
    } finally { try { if (token) await files.releaseModuleLock(token); } finally { this.resourceFlights--; } }
    this.assertResourceOwner(plan,input);
    return receipt!;
  }
  private assertResourceOwner(plan: LocalPlan, input: ModuleResourceRequest): void {
    if (this.disposed) throw new FoundationError('E_DISPOSED','Runtime disposed');
    if (FoundationBundleRuntime.pending !== plan || !FoundationBundleRuntime.loaded || FoundationBundleRuntime.loadedInstance !== this.ctx.rnInstance) throw new FoundationError('E_STALE_RESOURCE','Module resource retired');
    try { selectedModuleResource(plan,input); } catch (error) { throw new FoundationError((error as Error).message,'Module resource retired'); }
  }

  private restoreEmbedded(): void { setTimeout(() => this.ctx.devToolsController.reload('Failed local plan: restore fresh embedded realm'),100); }
  private configuration(): CompiledHost | undefined {
    try { return JSON.parse(new util.TextDecoder('utf-8',{fatal:true}).decodeWithStream(this.ctx.uiAbilityContext.resourceManager.getRawFileContentSync('harmony-host-config.json'))) as CompiledHost; } catch (_) { return undefined; }
  }
  private configured(): boolean { const config = this.configuration(); return config?.enabled === true && typeof config.host?.runtimeId === 'string' && config.host.runtimeId.length > 0 && typeof config.host.basePackageFingerprint === 'string' && config.host.basePackageFingerprint.length > 0; }
  private store(): HuksCredentialStore { return new HuksCredentialStore(this.ctx.uiAbilityContext.filesDir,hostSecurityErrorFactory); }
  async confirmHealthy(input: Health): Promise<Ack> {
    this.guard(); const plan = FoundationBundleRuntime.pending;
    if (FoundationBundleRuntime.loadedInstance !== this.ctx.rnInstance) throw new FoundationError('E_OWNER','Health realm mismatch');
    if (!plan || !FoundationBundleRuntime.loaded || plan.namespace !== input.namespace || plan.artifactId !== input.artifactId || plan.launchGeneration !== input.launchGeneration) throw new FoundationError('E_OWNER','Health generation mismatch');
    const raw = await new FoundationFiles(this.ctx, {production:BuildProfile.FOUNDATION_PRODUCTION,debug:BuildProfile.DEBUG,internal:FOUNDATION_INTERNAL_HOST}).readText('pointers/' + input.namespace + '/active.json');
    if (!raw) throw new FoundationError('E_SECURITY','Healthy pointer missing');
    const pointer = JSON.parse(raw) as LaunchPointer;
    if (pointer.current !== input.artifactId || pointer.launching !== null || pointer.generation !== input.launchGeneration + 1) throw new FoundationError('E_SECURITY','Health not committed');
    await this.store().delete('harmony-runtime','pending-plan'); return {accepted:true};
  }
  async getStatus(): Promise<Status> { this.guard(); const plan = FoundationBundleRuntime.pending; return {namespace:plan?.namespace ?? null,artifactId:plan?.artifactId ?? null,loaded:plan !== undefined && FoundationBundleRuntime.loaded,launchGeneration:plan?.launchGeneration ?? null}; }
  async exit(namespace: string): Promise<Ack> {
    this.guard(); const plan = FoundationBundleRuntime.pending;
    if (FoundationBundleRuntime.loaded && FoundationBundleRuntime.loadedInstance !== this.ctx.rnInstance) throw new FoundationError('E_OWNER','Exit realm mismatch');
    if (!plan || plan.namespace !== namespace) throw new FoundationError('E_OWNER','Namespace mismatch');
    FoundationBundleRuntime.pending = undefined; FoundationBundleRuntime.loaded = false; FoundationBundleRuntime.loadedInstance = undefined;
    await this.store().delete('harmony-runtime','pending-plan');
    const files = new FoundationFiles(this.ctx, {production:BuildProfile.FOUNDATION_PRODUCTION,debug:BuildProfile.DEBUG,internal:FOUNDATION_INTERNAL_HOST});
    try { const token = await files.acquireModuleLock('foundation-modules',30000); try { await files.clearDebugNamespace(namespace); } finally { await files.releaseModuleLock(token); } }
    finally { setTimeout(() => this.ctx.devToolsController.reload('Exit Harmony debug namespace'),100); }
    return {accepted:true};
  }
  override __onDestroy__(): void { this.disposed = true; FoundationBundleRuntime.instances.delete(this.ctx.rnInstance); this.fonts.clear(); if (FoundationBundleRuntime.loadedInstance === this.ctx.rnInstance) { FoundationBundleRuntime.loaded = false; FoundationBundleRuntime.loadedInstance = undefined; } }
}
