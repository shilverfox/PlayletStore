import { UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import bundleManager from '@ohos.bundle.bundleManager';
import deviceInfo from '@ohos.deviceInfo';
import display from '@ohos.display';
import i18n from '@ohos.i18n';
import util from '@ohos.util';
import fs from '@ohos.file.fs';
import systemDateTime from '@ohos.systemDateTime';
import { BusinessError } from '@kit.BasicServicesKit';
import common from '@ohos.app.ability.common';
import window from '@ohos.window';
interface Protocol { protocolVersion: number; }
interface Screen { width: number; height: number; scale: number; }
interface AppInformation { schemaVersion: number; appId: string; hostVersion: string; buildId: string; platform: string; systemVersion: string; apiVersion: string; language: string; timeZone: string; screen: Screen; installationId: string; }
interface LifecycleInformation { schemaVersion: number; processId: string; realmId: string; sequence: number; appState: string; event: string; timestamp: number; }
function protocol(input: Protocol): void { if(!input || Object.keys(input).join(',')!=='protocolVersion' || input.protocolVersion!==1)throw new Error('E_UNSUPPORTED'); }
export interface HostLease { owner:Object; context: common.UIAbilityContext; stage: window.WindowStage; page: Object; generation: number; }
interface HostOwner { context: common.UIAbilityContext; stage?: window.WindowStage; generation: number; visible: boolean; shown: boolean; active: boolean; pages: Set<Object>; observers: Set<() => void>; }
export class HostLifecycle {
 static processId: string=util.generateRandomUUID(false);
 static state: string='inactive';
 static listeners: Set<(event: string) => void>=new Set<(event: string) => void>();
 static foreground: Set<string>=new Set<string>();
 private static owners: Map<common.UIAbilityContext,HostOwner>=new Map();
 private static owner(context:common.UIAbilityContext):HostOwner { let value=HostLifecycle.owners.get(context);if(!value){value={context,generation:0,visible:false,shown:false,active:false,pages:new Set(),observers:new Set()};HostLifecycle.owners.set(context,value);}return value; }
 private static prune(owner:HostOwner):void {if(!owner.stage&&!owner.visible&&owner.pages.size===0&&owner.observers.size===0&&HostLifecycle.owners.get(owner.context)===owner)HostLifecycle.owners.delete(owner.context);}
 private static changed(owner:HostOwner):void {owner.generation++;Array.from(owner.observers).forEach(listener=>{try{listener();}catch(error){/* An observer cannot prevent synchronous revocation in other owners. */}});HostLifecycle.publishNativeState();}
 private static publishNativeState():void {const owners=Array.from(HostLifecycle.owners.values());HostLifecycle.foreground.clear();owners.filter(o=>o.visible).forEach(o=>HostLifecycle.foreground.add(o.context.abilityInfo.name));const next=owners.some(o=>o.visible&&o.shown&&o.active)?'foreground':owners.some(o=>o.visible)?'inactive':'background';if(next!==HostLifecycle.state){HostLifecycle.state=next;HostLifecycle.emit(next);}}
 static registerStage(context:common.UIAbilityContext,stage:window.WindowStage):void {const owner=HostLifecycle.owner(context);if(owner.stage===stage)return;owner.stage=stage;owner.shown=false;owner.active=false;HostLifecycle.changed(owner);}
 static stageEvent(context:common.UIAbilityContext,stage:window.WindowStage,event:window.WindowStageEventType):void {const owner=HostLifecycle.owners.get(context);if(!owner||owner.stage!==stage)return;const shown=owner.shown,active=owner.active;
  if(event===window.WindowStageEventType.SHOWN)owner.shown=true;
  else if(event===window.WindowStageEventType.ACTIVE){owner.shown=true;owner.active=true;}
  else if(event===window.WindowStageEventType.INACTIVE)owner.active=false;
  else if(event===window.WindowStageEventType.HIDDEN){owner.shown=false;owner.active=false;}
  if(owner.shown!==shown||owner.active!==active)HostLifecycle.changed(owner);
 }
 static unregisterStage(context:common.UIAbilityContext,stage:window.WindowStage):void {const owner=HostLifecycle.owners.get(context);if(!owner||owner.stage!==stage)return;owner.stage=undefined;owner.active=false;owner.shown=false;owner.visible=false;HostLifecycle.changed(owner);HostLifecycle.prune(owner);}
 static ability(context:common.UIAbilityContext,visible:boolean):void {const owner=HostLifecycle.owner(context);if(owner.visible===visible)return;owner.visible=visible;if(!visible)owner.active=false;HostLifecycle.changed(owner);HostLifecycle.prune(owner);}
 static attachPage(context:common.UIAbilityContext,page:Object):void {const owner=HostLifecycle.owner(context);if(owner.pages.has(page))return;owner.pages.add(page);HostLifecycle.changed(owner);}
 static detachPage(context:common.UIAbilityContext,page:Object):void {const owner=HostLifecycle.owner(context);if(!owner.pages.delete(page))return;HostLifecycle.changed(owner);HostLifecycle.prune(owner);}
 static observe(context:common.UIAbilityContext,observer:()=>void):()=>void {const owner=HostLifecycle.owner(context);owner.observers.add(observer);return ()=>{owner.observers.delete(observer);HostLifecycle.prune(owner);};}
 static capture(context:common.UIAbilityContext,page?:Object):HostLease {const owner=HostLifecycle.owner(context);const selected=page??(owner.pages.size===1?Array.from(owner.pages)[0]:undefined);if(!owner.stage||!owner.visible||!owner.shown||!owner.active||!selected||!owner.pages.has(selected))throw new Error('E_BACKGROUND');return {owner,context,stage:owner.stage,page:selected,generation:owner.generation};}
 static assert(lease:HostLease):void {const owner=HostLifecycle.owners.get(lease.context);if(!owner||owner!==lease.owner||owner.context!==lease.context||owner.stage!==lease.stage||owner.generation!==lease.generation||!owner.visible||!owner.shown||!owner.active||!owner.pages.has(lease.page))throw new Error('E_BACKGROUND');}
 static visibility(name:string,visible:boolean):void {if(visible)HostLifecycle.foreground.add(name);else HostLifecycle.foreground.delete(name);const next=HostLifecycle.foreground.size>0?'foreground':'background';if(next!==HostLifecycle.state){HostLifecycle.state=next;HostLifecycle.emit(next);}}
 static emit(event:string):void {Array.from(HostLifecycle.listeners).forEach(listener=>{try{listener(event);}catch(error){/* Event consumers do not own native admission. */}});}
}
export class FoundationLifecycle extends UITurboModule {
 private realmId: string=util.generateRandomUUID(false);private sequence: number=0;private count: number=0;private closed: boolean=false;
 private listener: (event: string)=>void;
 constructor(ctx: UITurboModuleContext) {super(ctx);this.listener=(event: string):void=>{if(this.closed)return;this.sequence++;if(this.count>0)this.ctx.rnInstance.emitDeviceEvent('FoundationLifecycle',this.snapshot(event));};HostLifecycle.listeners.add(this.listener);}
 private snapshot(event: string): LifecycleInformation {return {schemaVersion:1,processId:HostLifecycle.processId,realmId:this.realmId,sequence:this.sequence,appState:HostLifecycle.state,event,timestamp:Date.now()};}
 async getSnapshot(input: Protocol): Promise<LifecycleInformation> {protocol(input);if(this.closed)throw new Error('E_DISPOSED');return this.snapshot('snapshot');}
 addListener(name: string): void {if(!this.closed && name==='FoundationLifecycle')this.count++;}
 removeListeners(count: number): void {if(Number.isSafeInteger(count)&&count>=0)this.count=Math.max(0,this.count-count);}
 override __onDestroy__(): void {this.closed=true;this.count=0;HostLifecycle.listeners.delete(this.listener);}
}
export class FoundationAppInfo extends UITurboModule {
 private async installationId(): Promise<string> {
  const root=this.ctx.uiAbilityContext.filesDir+'/foundation-app-info';if(!fs.accessSync(root))fs.mkdirSync(root);
  const stat=fs.lstatSync(root);if(stat.isSymbolicLink()||!stat.isDirectory())throw new Error('E_APP_INFO');
  const lock=fs.openSync(root+'/identity.lock',fs.OpenMode.CREATE|fs.OpenMode.READ_WRITE|fs.OpenMode.NOFOLLOW);let held=false;let workFailed=false;
  try {
   const started=systemDateTime.getUptime(systemDateTime.TimeType.STARTUP);if(!Number.isSafeInteger(started)||started<0)throw new Error('E_APP_INFO');let previous=started;
   const elapsed=():number=>{const now=systemDateTime.getUptime(systemDateTime.TimeType.STARTUP);if(!Number.isSafeInteger(now)||now<previous)throw new Error('E_APP_INFO');previous=now;return now-started;};
   while(!held){if(elapsed()>=3000)throw new Error('E_APP_INFO');try{lock.tryLock(true);held=true;}catch(error){const code=(error as BusinessError)?.code;if(code!==13900010&&code!==13900034)throw new Error('E_APP_INFO');const remaining=3000-elapsed();if(remaining<=0)throw new Error('E_APP_INFO');await new Promise<void>(resolve=>setTimeout(resolve,Math.min(20,remaining)));}}
   if(elapsed()>=3000)throw new Error('E_APP_INFO');
   const path=root+'/installation.id';if(fs.accessSync(path)){const st=fs.lstatSync(path);if(st.isSymbolicLink()||!st.isFile()||st.size!==32)throw new Error('E_APP_INFO');const value=fs.readTextSync(path);if(!/^[a-f0-9]{32}$/.test(value))throw new Error('E_APP_INFO');return value;}
   const value=util.generateRandomUUID(false).replace(/-/g,'').toLowerCase();const temp=path+'.'+util.generateRandomUUID(false)+'.part';
   try{const file=fs.openSync(temp,fs.OpenMode.CREATE|fs.OpenMode.WRITE_ONLY|fs.OpenMode.NOFOLLOW);try{if(fs.writeSync(file.fd,value)!==32)throw new Error('E_APP_INFO');fs.fsyncSync(file.fd);}finally{fs.closeSync(file);}fs.renameSync(temp,path);const directory=fs.openSync(root,fs.OpenMode.READ_ONLY|fs.OpenMode.DIR|fs.OpenMode.NOFOLLOW);try{fs.fsyncSync(directory.fd);}finally{fs.closeSync(directory);}}finally{if(fs.accessSync(temp))fs.unlinkSync(temp);}return value;
  }catch(error){workFailed=true;throw error as Error;}finally{
   let cleanupFailed=false;let firstCleanup:Error|undefined=undefined;
   if(held){try{lock.unlock();}catch(error){cleanupFailed=true;firstCleanup=error as Error;}}
   try{fs.closeSync(lock);}catch(error){if(!cleanupFailed){cleanupFailed=true;firstCleanup=error as Error;}}
   if(!workFailed&&cleanupFailed)throw firstCleanup as Error;
  }
 }
 async getInfo(input: Protocol): Promise<AppInformation> {protocol(input);const info=await bundleManager.getBundleInfoForSelf(bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT);const screen=display.getDefaultDisplaySync();return {schemaVersion:1,appId:info.name,hostVersion:info.versionName,buildId:info.versionCode.toString(),platform:'harmony',systemVersion:deviceInfo.osFullName,apiVersion:deviceInfo.sdkApiVersion.toString(),language:i18n.System.getSystemLanguage(),timeZone:i18n.getTimeZone().getID(),screen:{width:screen.width/screen.densityPixels,height:screen.height/screen.densityPixels,scale:screen.densityPixels},installationId:await this.installationId()};}
}
