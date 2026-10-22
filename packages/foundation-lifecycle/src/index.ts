import { ModuleScope, type ScopeIdentity } from '../../foundation-core/src/index.ts';
export type LifecycleState = Readonly<{schemaVersion:1; processId:string; realmId:string; sequence:number; appState:'foreground'|'background'|'inactive'; event:'snapshot'|'foreground'|'background'|'inactive'|'lowMemory'|'reload'; timestamp:number}>;
export type NativeLifecycleBinding = {getSnapshot(input:{protocolVersion:1}):Promise<unknown>};
export type LifecycleEvents = {addListener(name:'FoundationLifecycle',listener:(event:unknown)=>void):{remove():void}};
export type LifecycleObservation = Readonly<{kind:'state';state:LifecycleState}|{kind:'terminal';reason:'disposed'|'invalid-event'|'buffer-overflow'|'startup-failed'|'reload'}>;
export type ResourcePolicy = Partial<Record<'background'|'lowMemory'|'hidden',boolean>>;
function validate(raw:unknown):LifecycleState {
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('invalid-lifecycle');
  const x=raw as LifecycleState;
  if(Object.keys(x).sort().join(',')!=='appState,event,processId,realmId,schemaVersion,sequence,timestamp'||x.schemaVersion!==1||![x.processId,x.realmId].every(v=>typeof v==='string'&&/^[a-zA-Z0-9-]{1,128}$/.test(v))||!Number.isSafeInteger(x.sequence)||x.sequence<0||!Number.isSafeInteger(x.timestamp)||x.timestamp<0||!['foreground','background','inactive'].includes(x.appState)||!['snapshot','foreground','background','inactive','lowMemory','reload'].includes(x.event))throw Error('invalid-lifecycle');
  if(['foreground','background','inactive'].includes(x.event)&&x.appState!==x.event)throw Error('invalid-lifecycle');
  return Object.freeze({...x});
}
export class LifecycleCoordinator {
  private observers=new Set<(value:LifecycleObservation)=>void>(); private terminal?:LifecycleObservation;
  subscribe(listener:(value:LifecycleObservation)=>void):()=>void {
    let active=true;const observer=(value:LifecycleObservation)=>{if(active)try{listener(value);}catch{/* Observers cannot interrupt lifecycle cleanup or each other. */}};
    if(this.terminal)observer(this.terminal);else{this.observers.add(observer);if(this.state)observer(Object.freeze({kind:'state',state:this.state}));}
    return ()=>{if(!active)return;active=false;this.observers.delete(observer);};
  }
  private publish(value:LifecycleObservation){for(const observer of [...this.observers]){if(value.kind==='state'&&this.closed)break;observer(value);}}
  private subscription?:{remove():void}; private startPromise?:Promise<void>; private closed=false;
  private state?:LifecycleState; private buffered:unknown[]=[]; private scopes=new Map<string,{scope:ModuleScope;visible:boolean;resources:Set<{release:()=>void;policy:ResourcePolicy}>}>();
  private readonly snapshot:(input:{protocolVersion:1})=>Promise<unknown>;
  private readonly events:LifecycleEvents;
  constructor(binding:NativeLifecycleBinding,events:LifecycleEvents){this.snapshot=binding.getSnapshot.bind(binding);this.events=events;}
  get current(){return this.state;}
  start():Promise<void> {
    if(this.closed)return Promise.reject(Error('disposed'));
    if(this.startPromise)return this.startPromise;
    this.startPromise=(async()=>{
      try {this.subscription=this.events.addListener('FoundationLifecycle',raw=>{if(this.closed)return;if(!this.state){if(this.buffered.length>=256){this.finish('buffer-overflow');return;}this.buffered.push(raw);}else this.accept(raw);});
      if(this.closed){this.subscription.remove();this.subscription=undefined;throw Error('disposed');}
      const initial=validate(await this.snapshot({protocolVersion:1}));if(this.closed)throw Error('disposed');this.state=initial;if(initial.appState==='background')for(const value of this.scopes.values())for(const item of [...value.resources])if(item.policy.background)item.release();this.publish(Object.freeze({kind:'state',state:initial}));const queued=this.buffered;this.buffered=[];for(const event of queued)this.accept(event);if(this.closed)throw Error('disposed');}
      catch(error){this.finish('startup-failed');throw error;}
    })();return this.startPromise;
  }
  private accept(raw:unknown){if(this.closed)return;let next:LifecycleState;try{next=validate(raw);}catch{this.finish('invalid-event');return;}const old=this.state!;
    if(next.processId!==old.processId||next.realmId!==old.realmId||next.sequence<=old.sequence)return;
    this.state=next;this.publish(Object.freeze({kind:'state',state:next}));if(this.closed)return;if(next.event==='reload'){this.finish('reload');return;}
    if(next.event==='background'||next.event==='lowMemory')for(const value of this.scopes.values())for(const item of [...value.resources])if(item.policy[next.event])item.release();
  }
  createScope(identity:ScopeIdentity,pageId='module'){
    if(this.closed)throw Error('disposed');const key=JSON.stringify([identity.moduleId,identity.sessionId,pageId]);if(this.scopes.has(key))throw Error('duplicate-scope');
    const scope=new ModuleScope(identity);const entry={scope,visible:true,resources:new Set<{release:()=>void;policy:ResourcePolicy}>()};this.scopes.set(key,entry);
    scope.add(()=>{this.scopes.delete(key);});
    return Object.freeze({scope,setVisible:(visible:boolean)=>{if(scope.signal.aborted)return;entry.visible=visible;if(!visible)for(const item of [...entry.resources])if(item.policy.hidden)item.release();},
      register:(release:()=>void,policy:ResourcePolicy={})=>{let active=true;const item={policy:{...policy},release:()=>{if(!active)return;active=false;entry.resources.delete(item);try{release();}catch{/* Individual resource failure must not prevent sibling cleanup. */}}};entry.resources.add(item);const remove=scope.add(item.release);item.release=remove;if((!entry.visible&&policy.hidden)||(this.state?.appState==='background'&&policy.background))remove();return remove;},
      dispose:()=>scope.dispose()});
  }
  dispose(){this.finish('disposed');}
  private finish(reason:'disposed'|'invalid-event'|'buffer-overflow'|'startup-failed'|'reload'){if(this.closed)return;this.closed=true;try{this.subscription?.remove();}finally{this.subscription=undefined;this.buffered=[];for(const entry of [...this.scopes.values()])entry.scope.dispose();this.scopes.clear();this.terminal=Object.freeze({kind:'terminal',reason});this.publish(this.terminal);this.observers.clear();}}
}
