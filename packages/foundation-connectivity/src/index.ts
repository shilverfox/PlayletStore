export type Connectivity = Readonly<{schemaVersion:1;realmId:string;sequence:number;connection:'connected'|'disconnected'|'unknown';type:'wifi'|'cellular'|'ethernet'|'vpn'|'other'|'none'|'unknown';validated:'yes'|'no'|'unknown';expensive:boolean|null;constrained:boolean|null}>;
export type Observation={kind:'state';state:Connectivity}|{kind:'closed';reason:'disposed'|'unavailable'|'invalid'};
export function validateConnectivity(raw:unknown):Connectivity {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('invalid-connectivity');const x=raw as Connectivity;
 if(Object.keys(x).sort().join(',')!=='connection,constrained,expensive,realmId,schemaVersion,sequence,type,validated'||x.schemaVersion!==1||typeof x.realmId!=='string'||!/^[A-Za-z0-9-]{1,128}$/.test(x.realmId)||!Number.isSafeInteger(x.sequence)||x.sequence<0||!['connected','disconnected','unknown'].includes(x.connection)||!['wifi','cellular','ethernet','vpn','other','none','unknown'].includes(x.type)||!['yes','no','unknown'].includes(x.validated)||![true,false,null].includes(x.expensive)||![true,false,null].includes(x.constrained))throw Error('invalid-connectivity');
 if(x.connection==='disconnected'&&(x.type!=='none'||x.validated==='yes'))throw Error('invalid-connectivity');return Object.freeze({...x});
}
export class ConnectivityObserver {
 private closed=false;private state?:Connectivity;private terminal?:Observation;private listeners=new Set<(v:Observation)=>void>();private pending?:Promise<void>;private remove?:()=>void;private queued:unknown[]=[];
 private publishing=false;private deliveries:{value:Observation;listeners:((v:Observation)=>void)[]}[]=[];
 constructor(privateNative:{getSnapshot:(request:{protocolVersion:1})=>Promise<unknown>},privateEvents:{addListener:(name:string,fn:(v:unknown)=>void)=>{remove:()=>void}}){this.read=privateNative.getSnapshot.bind(privateNative);this.events=privateEvents;}
 private readonly read:(request:{protocolVersion:1})=>Promise<unknown>;private readonly events:{addListener:(name:string,fn:(v:unknown)=>void)=>{remove:()=>void}};
 subscribe(fn:(v:Observation)=>void){let active=true;const wrapped=(v:Observation)=>{if(active)try{fn(v);}catch{}};if(this.terminal)wrapped(this.terminal);else{this.listeners.add(wrapped);if(this.state)wrapped({kind:'state',state:this.state});}return ()=>{active=false;this.listeners.delete(wrapped);};}
 private publish(value:Observation){
  // Snapshot subscribers when enqueued: disposal may clear the live set while
  // a reentrant terminal notification is still waiting to be delivered.
  this.deliveries.push({value,listeners:[...this.listeners]});
  if(this.publishing)return;this.publishing=true;
  try{while(this.deliveries.length){const delivery=this.deliveries.shift()!;
   for(const fn of delivery.listeners){if(delivery.value.kind==='state'&&this.closed)break;fn(delivery.value);}
  }}finally{this.publishing=false;}
 }
 start():Promise<void>{if(this.closed)return Promise.reject(Error('disposed'));if(this.pending)return this.pending;this.pending=(async()=>{try{const subscription=this.events.addListener('FoundationConnectivity',raw=>{if(this.closed)return;if(!this.state){if(this.queued.length>=128){this.finish('invalid');return;}this.queued.push(raw);}else this.accept(raw);});this.remove=()=>subscription.remove();if(this.closed){this.remove();throw Error('disposed');}const initial=validateConnectivity(await this.read({protocolVersion:1}));if(this.closed)throw Error('disposed');this.state=initial;this.publish({kind:'state',state:initial});const events=this.queued;this.queued=[];for(const event of events)this.accept(event);if(this.closed)throw Error('disposed');}catch(e){this.finish('unavailable');throw e;}})();return this.pending;}
 private accept(raw:unknown){if(this.closed)return;let value:Connectivity;try{value=validateConnectivity(raw);}catch{this.finish('invalid');return;}if(value.realmId!==this.state!.realmId||value.sequence<=this.state!.sequence)return;this.state=value;this.publish({kind:'state',state:value});}
 dispose(){this.finish('disposed');}
 private finish(reason:'disposed'|'unavailable'|'invalid'){if(this.closed)return;this.closed=true;try{this.remove?.();}catch{/* A failed native teardown must not suppress the local closed fence. */}finally{this.queued=[];this.terminal={kind:'closed',reason};this.publish(this.terminal);this.listeners.clear();}}
}
/** Advisory policy only: a network change never replays a write or guarantees server reachability. */
export function permitsPrefetch(s:Connectivity){return s.connection==='connected'&&s.validated==='yes'&&s.expensive===false&&s.constrained===false;}
