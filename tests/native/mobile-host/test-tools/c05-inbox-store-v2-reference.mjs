/** Independent pure data reference. Synthetic facts are NOT native authority.
 * No provider, current, grant, bridge, IO, clock, randomness or keyed crypto is created. */
export const MAX = 9007199254740991;
import {createHash} from 'node:crypto';
export const PURPOSE = 'native-deep-link-inbox-projection-v2';
export const LIMITS = Object.freeze({plain:524288, records:128, active:32, link:16384, ttl:900000});
export function reject(code='E_INVALID_REQUEST'){throw Object.assign(new Error(code),{code});}
const need=(v,c)=>{if(!v)reject(c);};
const utf8 = s => {
 need(typeof s==='string');
 for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);if(c>=0xd800&&c<=0xdbff){need(++i<s.length&&s.charCodeAt(i)>=0xdc00&&s.charCodeAt(i)<=0xdfff);}else need(c<0xdc00||c>0xdfff);}
 return Buffer.from(s,'utf8');
};
export function uint(n,min=0){need(typeof n==='number'&&Number.isSafeInteger(n)&&n>=min&&n<=MAX);return n;}
export function exact(v,keys){need(v!==null&&typeof v==='object'&&!Array.isArray(v));need(Object.keys(v).sort().join('\0')===[...keys].sort().join('\0'));return v;}
const id=s=>{need(typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(s));return s;};
const app=s=>{need(typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(s));return s;};
const uuid=s=>{need(typeof s==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s));return s;};
const digest=s=>{need(typeof s==='string'&&/^[a-f0-9]{64}$/.test(s));return s;};
const env=s=>need(['development','staging','production'].includes(s));
export function canonical(v,depth=0){need(depth<=24);if(v===null)return'null';if(Array.isArray(v))return'['+v.map(x=>canonical(x,depth+1)).join(',')+']';if(typeof v==='object')return'{'+Object.keys(v).sort().map(k=>{utf8(k);return JSON.stringify(k)+':'+canonical(v[k],depth+1);}).join(',')+'}';if(typeof v==='string'){utf8(v);return JSON.stringify(v);}if(typeof v==='boolean')return String(v);return String(uint(v));}
const same=(a,b)=>canonical(a)===canonical(b);
const copy=v=>JSON.parse(canonical(v));
/** Decimal arithmetic uses the lexical token, never rounded Number(input). */
function decimal(raw){
 need(raw.length<=1024&&/^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$/.test(raw));
 const negative=raw[0]==='-';const body=negative?raw.slice(1):raw;const parts=body.toLowerCase().split('e');const expRaw=(parts[1]??'0');const exp=BigInt(expRaw);need(exp>=-2147483647n&&exp<=2147483647n);
 const fraction=parts[0].split('.')[1]?.length??0;const scale=BigInt(fraction)-exp;need(scale>=-2147483648n&&scale<=2147483647n);
 let digits=parts[0].replace('.','').replace(/^0+/,'');if(digits==='')return 0;need(!negative);
 if(scale>0n){need(scale<BigInt(digits.length));const cut=Number(scale);need(/^0*$/.test(digits.slice(-cut)));digits=digits.slice(0,-cut);}else if(scale<0n){need(BigInt(digits.length)-scale<=16n);digits+='0'.repeat(Number(-scale));}
 need(digits.length<=16);const n=BigInt(digits);need(n<=BigInt(MAX));return Number(n);
}
export function strictParse(raw,cap=LIMITS.plain){
 const bytes=typeof raw==='string'?utf8(raw):Buffer.from(raw);need(bytes.length<=cap,'E_CAPACITY');let s;try{s=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{reject();}let at=0;
 const ws=()=>{while(at<s.length&&' \t\r\n'.includes(s[at]))at++;};
 const take=c=>{ws();need(s[at++]===c);};
 const string=()=>{ws();const start=at;need(s[at++]==='"');while(at<s.length){const c=s[at++];if(c==='"'){let v;try{v=JSON.parse(s.slice(start,at));}catch{reject();}utf8(v);return v;}need(c.charCodeAt(0)>=32);if(c==='\\'){need(at<s.length);const e=s[at++];if(e==='u'){need(/^[0-9a-fA-F]{4}$/.test(s.slice(at,at+4)));at+=4;}else need('"\\/bfnrt'.includes(e));}}reject();};
 const value=depth=>{need(depth<=24);ws();need(at<s.length);const c=s[at];if(c==='"')return string();if(c==='{'){at++;const o=Object.create(null),keys=new Set();ws();if(s[at]==='}'){at++;return o;}for(;;){const k=string();need(!keys.has(k));keys.add(k);take(':');o[k]=value(depth+1);ws();if(s[at]==='}'){at++;return o;}take(',');}}if(c==='['){at++;const a=[];ws();if(s[at]===']'){at++;return a;}for(;;){a.push(value(depth+1));ws();if(s[at]===']'){at++;return a;}take(',');}}for(const[k,v]of[['true',true],['false',false],['null',null]])if(s.startsWith(k,at)){at+=k.length;return v;}const start=at;while(at<s.length&&!'],} \n\r\t'.includes(s[at]))at++;return decimal(s.slice(start,at));};
 const v=value(0);ws();need(at===s.length);return v;
}
const IDENTITY=['installation','appId','environment','accountId','generation'];
const CURRENT=['protocolVersion','identity','fence','owner'];
export function identity(v,scope){exact(v,IDENTITY);id(v.installation);app(v.appId);need(v.appId===scope.appId);env(v.environment);if(v.accountId!==null)id(v.accountId);uint(v.generation);return v;}
export function current(v,scope,claim=false){
 exact(v,claim?[...CURRENT,'claimId']:CURRENT);need(v.protocolVersion===1);identity(v.identity,scope);const f=exact(v.fence,['installation','bootId','realmId','environment','generation','revision']);for(const k of['installation','bootId','realmId'])id(f[k]);env(f.environment);uint(f.generation);uint(f.revision);need(f.installation===v.identity.installation&&f.environment===v.identity.environment&&f.generation===v.identity.generation);exact(v.owner,['moduleId','sessionId']);id(v.owner.moduleId);id(v.owner.sessionId);if(claim)uuid(v.claimId);return v;
}
function source(v,s,boot){
 if(v.kind==='fresh-unbound')exact(v,['kind']);else if(v.kind==='identity'){exact(v,['kind','identity']);identity(v.identity,s);}else if(v.kind==='restore-pending'){exact(v,['kind','sourceIdentity','ticket','targetGeneration','ownerBootId','ownerRealmId']);identity(v.sourceIdentity,s);need(v.sourceIdentity.generation<MAX&&uint(v.targetGeneration,1)===v.sourceIdentity.generation+1);id(v.ticket);id(v.ownerBootId);id(v.ownerRealmId);need(v.ownerBootId===boot);}else reject();
}
function noControls(s){utf8(s);need(!/[\p{Cc}\p{Cf}]/u.test(s));}
export function privateLink(link){
 need(utf8(link).length<=LIMITS.link,'E_CAPACITY');noControls(link);need(!/[\s<>"{}|\\^`]/u.test(link));need(link.slice(0,link.indexOf(':')).toLowerCase()==='foundation-debug');const m=/^[A-Za-z][A-Za-z0-9+.-]*:\/\/session(?::([0-9]+))?\/?\?([^#]+)$/.exec(link);need(m&&(!m[1]||+m[1]<=65535));const q=m[2].split('&');need(q.length===1);const at=q[0].indexOf('=');need(at>=0);let key,target;try{key=decodeURIComponent(q[0].slice(0,at).replaceAll('+',' '));target=decodeURIComponent(q[0].slice(at+1).replaceAll('+',' '));}catch{reject();}need(key==='url');noControls(target);need(/^https?:\/\//i.test(target)&&!/[\s<>"{}|\\^`]/u.test(target)&&!target.includes('#'));let u;try{u=new URL(target);}catch{reject();}need(u.hostname&&u.username===''&&u.password==='');const rawPath=target.replace(/^https?:\/\/[^/?]+/i,'').split('?')[0];need(!/[\[\]]/.test(rawPath));for(const x of target.matchAll(/%/g))need(/^[0-9a-fA-F]{2}$/.test(target.slice(x.index+1,x.index+3)));
 // Conservative purpose-specific lexical host; no WHATWG numeric or IDNA repair.
 const a=/^https?:\/\/([^/?]+)/i.exec(target)[1];need(!a.includes('@')&&!a.includes('%'));const host=a.startsWith('[')?a.slice(0,a.indexOf(']')+1):a.replace(/:[0-9]*$/,'');if(!host.startsWith('[')){let h=host.endsWith('.')?host.slice(0,-1):host;need(h&& !h.endsWith('.')&&!h.split('.').some(x=>/^xn--/i.test(x)));need(h.split('.').every(x=>/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(x)));if(/^[0-9.]+$/.test(h)){need(!host.endsWith('.'));const p=h.split('.');need(p.length===4&&p.every(x=>/^(0|[1-9][0-9]{0,2})$/.test(x)&&+x<=255));}else{const last=h.split('.').at(-1);need(!/^[0-9]+$/.test(last)&&!/^0x/i.test(last));if(h.includes('.'))need(/^[A-Za-z]/.test(last));}}return link;
}
export const hash=v=>createHash('sha256').update(typeof v==='string'?utf8(v):Buffer.from(v)).digest('hex');
const H=v=>hash(canonical(v));
const ROOT_KEYS=['formatVersion','purpose','platform','appId','inboxInstallation','version','nextIngressSeq','timeFloor','records','episodes'];
const ENTRY_KEYS=['deliveryToken','ingressSeq','receivedAt','expiresAt','captureBootId','source','episodeId','link','state'];
const REG_KEYS=['schemaVersion','version','inboxInstallation','adoptedThrough','records','restoreJournal','attachLineage'];
const RECORD_KEYS=['deliveryToken','logicalAttemptId','inboxInstallation','ingressSeq','envelopeDigest','captureBootId','sourceIdentity','eligibleIdentity','state','sourceClaim','activeClaim','registeredScope','dispatchReceipt','executionBoundary','handoffBinding','outcome','expiresAt'];
const STATES=['pending','claimed','dispatched','handoff-persisted','handoff-consumed','execution-boundary','acknowledged','expired','retired','rejected'];
const TERMINAL=new Set(['acknowledged','expired','retired','rejected']);
const OUTCOMES=['module-ready','rejected','cancelled','outcome-unknown'];
const LINEAGE=['bootId','realmId','attachedIdentity','firstRestoreTicket','ingressCutoffSeq'];
const JOURNAL=['bootId','realmId','restoreTicket','sourceIdentity','targetGeneration','beginIngressSeq','sealedThroughSeq','adoptable','eligibleIdentity','status'];
const BINDING=['deliveryToken','logicalAttemptId','claimId','sourceIdentity','debugSessionId','moduleId','namespace','digest','expiresAt','restoreTicket','targetGeneration','eligibleIdentity','status'];
const tupleKeys=['deliveryToken','ingressSeq','envelopeDigest','sourceState'];
const stableIdentity=(a,b)=>['installation','appId','environment','accountId'].every(k=>same(a[k],b[k]));
const continuous=(a,b)=>stableIdentity(a,b)&&a.generation<MAX&&b.generation===a.generation+1;
function validScope(s){exact(s,['appId','inboxInstallation','platform']);app(s.appId);uuid(s.inboxInstallation);need(['android','ios'].includes(s.platform));}
function privateClaim(v,s){exact(v,['claimId','owner','identity','fence']);uuid(v.claimId);current({protocolVersion:1,identity:v.identity,owner:v.owner,fence:v.fence},s);return v;}
function deliveryScope(v){exact(v,['debugSessionId','moduleId','namespace']);id(v.debugSessionId);id(v.moduleId);need(v.namespace===`debug/${v.debugSessionId}/${v.moduleId}`);return v;}
function sameClaimCurrent(claim,c){return same(claim.identity,c.identity)&&same(claim.owner,c.owner)&&['installation','bootId','realmId','environment','generation'].every(k=>same(claim.fence[k],c.fence[k]))&&c.fence.revision>=claim.fence.revision;}
function boundary(v,s){exact(v,[...CURRENT,'deliveryToken','claimId','logicalAttemptId','debugSessionId','moduleId','namespace','boundaryId']);current(Object.fromEntries(CURRENT.map(k=>[k,v[k]])),s);uuid(v.deliveryToken);uuid(v.claimId);uuid(v.boundaryId);need(v.logicalAttemptId===v.deliveryToken);deliveryScope(Object.fromEntries(['debugSessionId','moduleId','namespace'].map(k=>[k,v[k]])));return v;}
function tuple(t){exact(t,tupleKeys);uuid(t.deliveryToken);uint(t.ingressSeq,1);digest(t.envelopeDigest);need(['pending','claimed'].includes(t.sourceState));}
function lineage(v,s){exact(v,LINEAGE);id(v.bootId);id(v.realmId);identity(v.attachedIdentity,s);if(v.firstRestoreTicket!==null)id(v.firstRestoreTicket);uint(v.ingressCutoffSeq);}
function journal(v,s){
 exact(v,JOURNAL);id(v.bootId);id(v.realmId);id(v.restoreTicket);identity(v.sourceIdentity,s);need(v.sourceIdentity.generation<MAX&&uint(v.targetGeneration,1)===v.sourceIdentity.generation+1);uint(v.beginIngressSeq);need(Array.isArray(v.adoptable)&&v.adoptable.length<=128,'E_CAPACITY');let seq=0;const tokens=new Set();for(const t of v.adoptable){tuple(t);need(t.ingressSeq>seq&&!tokens.has(t.deliveryToken));seq=t.ingressSeq;tokens.add(t.deliveryToken);}
 need(['pending','committed','retired'].includes(v.status));if(v.status==='pending')need(v.sealedThroughSeq===null&&v.eligibleIdentity===null);else{uint(v.sealedThroughSeq);need(v.sealedThroughSeq>=v.beginIngressSeq&&seq<=v.sealedThroughSeq);if(v.status==='committed'){identity(v.eligibleIdentity,s);need(continuous(v.sourceIdentity,v.eligibleIdentity));}else need(v.eligibleIdentity===null);}
}
function binding(v,r,s){
 exact(v,BINDING);need(v.deliveryToken===r.deliveryToken&&v.logicalAttemptId===r.deliveryToken);uuid(v.claimId);identity(v.sourceIdentity,s);deliveryScope(Object.fromEntries(['debugSessionId','moduleId','namespace'].map(k=>[k,v[k]])));digest(v.digest);need(uint(v.expiresAt,1)<=r.expiresAt);need(['registered','eligible','handoff-consumed','cancelled','retired'].includes(v.status));
 if(v.restoreTicket===null)need(v.targetGeneration===null&&v.eligibleIdentity===null&&v.status!=='eligible'&&v.status!=='handoff-consumed');else{id(v.restoreTicket);need(v.sourceIdentity.generation<MAX&&uint(v.targetGeneration,1)===v.sourceIdentity.generation+1);if(v.eligibleIdentity!==null){identity(v.eligibleIdentity,s);need(continuous(v.sourceIdentity,v.eligibleIdentity));}if(['eligible','handoff-consumed'].includes(v.status))need(v.eligibleIdentity!==null);}
}
function record(v,s){
 exact(v,RECORD_KEYS);uuid(v.deliveryToken);need(v.inboxInstallation===s.inboxInstallation);uint(v.ingressSeq,1);digest(v.envelopeDigest);id(v.captureBootId);identity(v.sourceIdentity,s);if(v.eligibleIdentity!==null){identity(v.eligibleIdentity,s);need(stableIdentity(v.sourceIdentity,v.eligibleIdentity)&&v.eligibleIdentity.generation>=v.sourceIdentity.generation);}need(STATES.includes(v.state));uint(v.expiresAt,1);
 for(const k of ['sourceClaim','activeClaim'])if(v[k]!==null){privateClaim(v[k],s);need(stableIdentity(v.sourceIdentity,v[k].identity)&&v[k].identity.generation>=v.sourceIdentity.generation);}
 need((v.sourceClaim===null)===(v.activeClaim===null));if(v.logicalAttemptId===null)need(v.dispatchReceipt===null&&v.executionBoundary===null&&v.handoffBinding===null&&v.registeredScope===null);else{need(v.logicalAttemptId===v.deliveryToken&&v.sourceClaim!==null&&v.dispatchReceipt!==null);exact(v.dispatchReceipt,['logicalAttemptId','claimId','at']);need(v.dispatchReceipt.logicalAttemptId===v.deliveryToken);uuid(v.dispatchReceipt.claimId);uint(v.dispatchReceipt.at);}
 if(v.registeredScope!==null){deliveryScope(v.registeredScope);need(v.activeClaim!==null);}
 if(v.handoffBinding!==null){binding(v.handoffBinding,v,s);need(v.executionBoundary===null||['cancelled','retired','handoff-consumed'].includes(v.handoffBinding.status));}
 if(v.dispatchReceipt!==null)need(v.dispatchReceipt.claimId===(v.handoffBinding===null?v.activeClaim.claimId:v.handoffBinding.claimId));
 if(v.handoffBinding!==null){const b=v.handoffBinding;if(['registered','eligible'].includes(b.status))need(b.claimId===v.activeClaim.claimId&&same(b.sourceIdentity,v.activeClaim.identity));if(b.claimId!==v.activeClaim.claimId)need(b.eligibleIdentity!==null&&same(b.eligibleIdentity,v.activeClaim.identity));if(b.status==='handoff-consumed')need(b.claimId!==v.activeClaim.claimId);if(['registered','eligible'].includes(b.status)||b.claimId===v.activeClaim.claimId)need(v.registeredScope!==null&&['debugSessionId','moduleId','namespace'].every(k=>v.registeredScope[k]===b[k]));}
 if(v.executionBoundary!==null){const b=boundary(v.executionBoundary,s);need(v.activeClaim!==null&&b.deliveryToken===v.deliveryToken&&b.claimId===v.activeClaim.claimId&&sameClaimCurrent(v.activeClaim,b));need(v.registeredScope!==null&&['debugSessionId','moduleId','namespace'].every(k=>v.registeredScope[k]===b[k]));}
 if(v.outcome!==null){exact(v.outcome,['kind','claimId','at']);need(OUTCOMES.includes(v.outcome.kind)&&TERMINAL.has(v.state)&&v.activeClaim!==null&&v.outcome.claimId===v.activeClaim.claimId);uint(v.outcome.at);if(v.outcome.kind==='module-ready')need(v.executionBoundary!==null);}
 if(v.state==='pending')need(v.sourceClaim===null&&v.logicalAttemptId===null&&v.outcome===null);else if(v.state==='claimed')need(v.sourceClaim!==null&&v.logicalAttemptId===null&&v.outcome===null);else if(!TERMINAL.has(v.state))need(v.dispatchReceipt!==null&&v.outcome===null);
 if(v.state==='dispatched')need(v.executionBoundary===null&&v.handoffBinding===null);if(v.state==='handoff-persisted')need(v.handoffBinding!==null&&['registered','eligible'].includes(v.handoffBinding.status)&&v.executionBoundary===null);if(v.state==='handoff-consumed')need(v.handoffBinding?.status==='handoff-consumed'&&v.executionBoundary===null);if(v.state==='execution-boundary')need(v.executionBoundary!==null);if(v.state==='acknowledged')need(v.outcome!==null);
}
export function validateRegistry(v,s){
 validScope(s);exact(v,REG_KEYS);need(v.schemaVersion===1&&v.inboxInstallation===s.inboxInstallation);uint(v.version,1);uint(v.adoptedThrough);need(Array.isArray(v.records)&&v.records.length<=128,'E_CAPACITY');let seq=0,active=0;const tokens=new Set();for(const r of v.records){record(r,s);need(r.ingressSeq>seq&&!tokens.has(r.deliveryToken)&&r.ingressSeq<=v.adoptedThrough);seq=r.ingressSeq;tokens.add(r.deliveryToken);if(!TERMINAL.has(r.state))active++;}need(active<=32,'E_CAPACITY');if(v.attachLineage!==null)lineage(v.attachLineage,s);if(v.restoreJournal!==null){journal(v.restoreJournal,s);need(v.attachLineage!==null);const j=v.restoreJournal,l=v.attachLineage;need(j.bootId===l.bootId&&j.realmId===l.realmId&&j.restoreTicket===l.firstRestoreTicket&&same(j.sourceIdentity,l.attachedIdentity));}need(utf8(canonical(v)).length<=LIMITS.plain,'E_CAPACITY');return v;
}
function ingress(v,s,floor,v2){
 exact(v,v2?[...ENTRY_KEYS,'envelope']:ENTRY_KEYS);uuid(v.deliveryToken);uint(v.ingressSeq,1);uuid(v.episodeId);id(v.captureBootId);uint(v.receivedAt);need(v.receivedAt<=floor&&uint(v.expiresAt,1)>v.receivedAt&&v.expiresAt-v.receivedAt<=LIMITS.ttl);source(v.source,s,v.captureBootId);privateLink(v.link);need(['pending','expired','retired','rejected'].includes(v.state.kind));if(v.state.kind==='pending')exact(v.state,['kind']);else{exact(v.state,['kind','at']);need(uint(v.state.at)>=v.receivedAt&&v.state.at<=floor);if(v.state.kind==='expired')need(v.state.at>=v.expiresAt);}
 if(v2&&v.envelope!==null){const e=exact(v.envelope,['schemaVersion','deliveryToken','inboxInstallation','ingressSeq','captureBootId','receivedAt','expiresAt','source','episodeId','linkDigest']);need(e.schemaVersion===1&&e.inboxInstallation===s.inboxInstallation&&e.linkDigest===hash(v.link));for(const k of ['deliveryToken','ingressSeq','captureBootId','receivedAt','expiresAt','source','episodeId'])need(same(e[k],v[k]));}
}
export function validateProjection(v,s,legacy=false){
 validScope(s);exact(v,legacy?ROOT_KEYS:[...ROOT_KEYS,'projection']);need(v.formatVersion===(legacy?1:2)&&v.purpose===(legacy?'native-deep-link-ingress-v1':PURPOSE)&&v.platform===s.platform&&v.appId===s.appId&&v.inboxInstallation===s.inboxInstallation);uint(v.version,1);uint(v.nextIngressSeq,1);uint(v.timeFloor);need(Array.isArray(v.records)&&Array.isArray(v.episodes)&&v.records.length===v.episodes.length&&v.records.length<=128,'E_CAPACITY');let seq=0,pending=0;const tokens=new Set(),episodes=new Set();for(const r of v.records){ingress(r,s,v.timeFloor,!legacy);need(r.ingressSeq>seq&&r.ingressSeq<v.nextIngressSeq&&!tokens.has(r.deliveryToken)&&!episodes.has(r.episodeId));seq=r.ingressSeq;tokens.add(r.deliveryToken);episodes.add(r.episodeId);if(r.state.kind==='pending')pending++;}need(pending<=32,'E_CAPACITY');const seen=new Set();for(const e of v.episodes){exact(e,s.platform==='android'?['episodeId','taskId','deliveryToken','ingressSeq','expiresAt']:['episodeId','deliveryToken','ingressSeq','expiresAt']);uuid(e.episodeId);need(!seen.has(e.episodeId));seen.add(e.episodeId);if(s.platform==='android')need(uint(e.taskId)<=2147483647);const r=v.records.find(r=>r.episodeId===e.episodeId);need(r&&r.deliveryToken===e.deliveryToken&&r.ingressSeq===uint(e.ingressSeq,1)&&r.expiresAt===uint(e.expiresAt,1));}
 if(!legacy&&v.projection!==null){const p=exact(v.projection,['deepLinkRegistryVersion','deepLinkRegistryDigest','records']);uint(p.deepLinkRegistryVersion,1);digest(p.deepLinkRegistryDigest);need(Array.isArray(p.records)&&p.records.length<=128,'E_CAPACITY');let prev=0;const unique=new Set();for(const q of p.records){exact(q,['deliveryToken','ingressSeq','envelopeDigest','state']);uuid(q.deliveryToken);uint(q.ingressSeq,1);digest(q.envelopeDigest);need(STATES.includes(q.state)&&q.ingressSeq>prev&&!unique.has(q.deliveryToken));prev=q.ingressSeq;unique.add(q.deliveryToken);const r=v.records.find(x=>x.deliveryToken===q.deliveryToken);need(r&&r.envelope!==null&&r.ingressSeq===q.ingressSeq&&H(r.envelope)===q.envelopeDigest);}}
 need(utf8(canonical(v)).length<=LIMITS.plain,'E_CAPACITY');return v;
}
const projection=r=>({deepLinkRegistryVersion:r.version,deepLinkRegistryDigest:H(r),records:r.records.map(x=>({deliveryToken:x.deliveryToken,ingressSeq:x.ingressSeq,envelopeDigest:x.envelopeDigest,state:x.state}))});
export function validateModel(v,s,legacy=false){
 exact(v,['registry','inbox']);validateProjection(v.inbox,s,legacy);if(v.registry===null)return v;const r=v.registry;validateRegistry(r,s);
 for(const x of r.records){const e=v.inbox.records.find(e=>e.deliveryToken===x.deliveryToken);need(e&&e.envelope!==null&&e.ingressSeq===x.ingressSeq&&e.captureBootId===x.captureBootId&&e.expiresAt===x.expiresAt&&H(e.envelope)===x.envelopeDigest);if(e.source.kind==='fresh-unbound')need(x.sourceIdentity.accountId===null&&x.sourceIdentity.generation===0);else need(same(x.sourceIdentity,e.source.kind==='identity'?e.source.identity:e.source.sourceIdentity));if(x.handoffBinding!==null)need(x.handoffBinding.digest===hash(e.link));for(const k of ['dispatchReceipt','outcome'])if(x[k]!==null)need(x[k].at>=e.receivedAt&&x[k].at<=v.inbox.timeFloor);}
 if(r.attachLineage!==null)need(r.attachLineage.ingressCutoffSeq<v.inbox.nextIngressSeq);
 if(r.restoreJournal!==null){const j=r.restoreJournal;need(j.beginIngressSeq<v.inbox.nextIngressSeq&&(j.sealedThroughSeq===null||j.sealedThroughSeq<v.inbox.nextIngressSeq));for(const t of j.adoptable){const e=v.inbox.records.find(e=>e.deliveryToken===t.deliveryToken),x=r.records.find(x=>x.deliveryToken===t.deliveryToken);need(e&&e.envelope!==null&&e.ingressSeq===t.ingressSeq&&H(e.envelope)===t.envelopeDigest);if(j.status==='pending'){if(x===undefined)need(t.sourceState==='pending');else need(x.state===t.sourceState&&same(x.eligibleIdentity,j.sourceIdentity));}else need(x!==undefined);}}
 return v;
}
function decode(raw,s,validator){const v=strictParse(raw);validator(v,s);need(Buffer.from(raw).equals(utf8(canonical(v))));return v;}
export const decodeRegistry=(b,s)=>decode(b,s,validateRegistry);
export const decodeProjection=(b,s)=>decode(b,s,validateProjection);
export const encodeRegistry=(v,s)=>(validateRegistry(v,s),utf8(canonical(v)));
export const encodeProjection=(v,s)=>(validateProjection(v,s),utf8(canonical(v)));
function legacyId(v){need(typeof v==='string'&&v.length>0&&v.length<=256&&!/[\x00-\x1f\x7f]/.test(v));utf8(v);return v;}
function legacyIdentity(v,s){exact(v,IDENTITY);for(const k of ['installation','appId','environment'])legacyId(v[k]);need(v.appId===s.appId);env(v.environment);if(v.accountId!==null)legacyId(v.accountId);uint(v.generation);}
function legacyScope(v){for(const k of ['debugSessionId','moduleId'])need(typeof v[k]==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v[k]));need(v.namespace===`debug/${v.debugSessionId}/${v.moduleId}`&&v.namespace.length<=256);}
function legacyHandoff(v){exact(v,['link','digest','expiresAt']);legacyIdBoundedLink(v.link);need(v.digest===hash(v.link));uint(v.expiresAt,1);}
function legacyIdBoundedLink(v){need(typeof v==='string'&&v.length>0&&v.length<=16384&&v.startsWith('foundation-debug://session?url=')&&!/[\x00-\x1f\x7f]/.test(v));utf8(v);}
function debugBindings(v){need(Array.isArray(v.resourceBindings)&&v.resourceBindings.length<=16384);let prev='';for(const b of v.resourceBindings){deliveryScope(b);const key=b.moduleId+'\0'+b.debugSessionId+'\0'+b.namespace;need(key>prev);prev=key;}}
function debug(v,s){
 exact(v,['registry','resourceBindings']);debugBindings(v);if(v.registry===null)return v;const r=exact(v.registry,['schemaVersion','records','handoffEscrow']);need(r.schemaVersion===2&&Array.isArray(r.records)&&r.records.length<=256);const identities=new Set(),spaces=new Set(),owners=new Map(),stages=new Set(),repairs=new Set();
 for(const row of r.records){exact(row,['identity','status','sessions']);legacyIdentity(row.identity,s);const ik=canonical(row.identity);need(!identities.has(ik));identities.add(ik);need(['prepared','retiring','completed'].includes(row.status)&&Array.isArray(row.sessions)&&row.sessions.length<=64);const sessions=new Set();for(const q of row.sessions){exact(q,['debugSessionId','moduleId','namespace','owner','creatorRealmId','executionRealmId','stages','repairs','handoff']);legacyScope(q);need(!sessions.has(q.debugSessionId));sessions.add(q.debugSessionId);exact(q.owner,['moduleId','sessionId']);legacyId(q.owner.moduleId);legacyId(q.owner.sessionId);if(row.status!=='completed'){need(!spaces.has(q.namespace));spaces.add(q.namespace);const own=canonical(q.owner);need(!owners.has(own)||owners.get(own)===ik);owners.set(own,ik);}legacyId(q.creatorRealmId);if(q.executionRealmId!==null)legacyId(q.executionRealmId);need(Array.isArray(q.stages)&&q.stages.length<=256&&Array.isArray(q.repairs)&&q.repairs.length<=256);for(const p of q.stages){need(typeof p==='string'&&p.length<=256&&/^staging\/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*$/.test(p)&&!stages.has(p));stages.add(p);}for(const p of q.repairs){exact(p,['journal','stage','target','quarantine']);need(typeof p.journal==='string'&&p.journal.length<=256&&/^journals\/debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(p.journal)&&!repairs.has(p.journal));repairs.add(p.journal);need(q.stages.includes(p.stage)&&p.quarantine==='quarantine/'+p.journal.slice('journals/'.length,-5)&&p.quarantine.length<=256);need(typeof p.target==='string'&&p.target.startsWith('installed/'+q.namespace+'/')&&/^[a-f0-9]{64}$/.test(p.target.slice(('installed/'+q.namespace+'/').length)));}if(q.handoff!==null)legacyHandoff(q.handoff);}}
 if(r.handoffEscrow!==null){const e=exact(r.handoffEscrow,['sourceIdentity','targetGeneration','restoreTicket','eligibleIdentity','debugSessionId','moduleId','namespace','link','digest','expiresAt']);legacyIdentity(e.sourceIdentity,s);uint(e.targetGeneration);legacyId(e.restoreTicket);if(e.eligibleIdentity!==null)legacyIdentity(e.eligibleIdentity,s);legacyScope(e);legacyHandoff({link:e.link,digest:e.digest,expiresAt:e.expiresAt});}
 return v;
}
function facts(v,s){
 exact(v,['tag','current','effectiveNow','claimantFenceEvidence','nativeAdmissionEvidence','debugContext','floorEvidence']);need(v.tag==='SYNTHETIC_MODEL_ONLY');uint(v.effectiveNow);if(v.current!==null)current(v.current,s);if(v.claimantFenceEvidence!==null){exact(v.claimantFenceEvidence,['previousFence','currentFence']);for(const f of [v.claimantFenceEvidence.previousFence,v.claimantFenceEvidence.currentFence]){exact(f,['installation','bootId','realmId','environment','generation','revision']);for(const k of ['installation','bootId','realmId'])id(f[k]);env(f.environment);uint(f.generation);uint(f.revision);}}
 if(v.nativeAdmissionEvidence!==null){const e=exact(v.nativeAdmissionEvidence,['lineage','restoreJournal','envelopeDigests']);lineage(e.lineage,s);journal(e.restoreJournal,s);need(Array.isArray(e.envelopeDigests)&&e.envelopeDigests.length<=128);for(const t of e.envelopeDigests)tuple(t);}
 if(v.debugContext!==null)debug(v.debugContext,s);const f=v.floorEvidence;if(f.kind==='present'){exact(f,['kind','version','digest']);uint(f.version,1);digest(f.digest);}else{need(['never-created','unknown'].includes(f.kind));exact(f,['kind']);}return v;
}
const OP_KEYS={MigrateLegacySlot:['inboxInstallation'],MigrateInboxProjectionV1:[],CaptureNative:['entry'],RecordAttach:['lineage'],BeginFirstRestore:['journal'],AppendTicketBoundIngress:['entry'],CommitFirstRestore:['restoreTicket','eligibleIdentity','sealedThroughSeq'],RetireTransition:['restoreTicket'],ClaimNext:['newClaimId'],ReclaimUndispatchedAfterFirstRestore:['deliveryToken','newClaimId'],Consume:['deliveryToken','claimId'],RegisterDelivery:['deliveryToken','claimId','logicalAttemptId','scope'],MarkExecuting:['deliveryToken','claimId','logicalAttemptId','scope','boundaryId'],RegisterHandoff:['deliveryToken','claimId','logicalAttemptId','handoff'],ConsumeHandoff:['newClaimId'],ClearHandoff:['deliveryToken','claimId','logicalAttemptId','digest'],Ack:['deliveryToken','claimId','logicalAttemptId','outcome'],Expire:['deliveryToken'],CollectTerminal:['deliveryToken'],CaptureTicketBoundIngress:['entry'],AdoptDurableTicketBoundIngress:['restoreTicket','tuples']};
const REASONS=new Set(['INVALID','STALE_CURRENT','INELIGIBLE','EXPIRED','CAPACITY','REPLAY','CLAIMANT_ALIVE','RESTORE_PROOF_REQUIRED','COUPLING_REQUIRED','CONFLICT','FLOOR_MISMATCH','FLOOR_PROOF_REQUIRED']);
function denied(reason){return{kind:'denied',changed:false,after:null,requiredCoupling:'none',reason};}
function check(v,reason='INVALID'){if(!v)throw Object.assign(new Error('denied'),{reason});}
function sourceOf(e,j,existing){
 if(existing!==undefined){check(['pending','claimed'].includes(existing.state)&&same(existing.eligibleIdentity,j.sourceIdentity),'INELIGIBLE');check(stableIdentity(existing.sourceIdentity,j.sourceIdentity),'INELIGIBLE');if(existing.activeClaim!==null)check(stableIdentity(existing.activeClaim.identity,j.sourceIdentity)&&existing.activeClaim.identity.generation<=j.sourceIdentity.generation,'INELIGIBLE');return existing.sourceIdentity;}
 const s=e.source;if(s.kind==='fresh-unbound'){check(j.sourceIdentity.accountId===null&&j.sourceIdentity.generation===0,'INELIGIBLE');return j.sourceIdentity;}if(s.kind==='identity'){check(same(s.identity,j.sourceIdentity),'INELIGIBLE');return s.identity;}
 check(s.kind==='restore-pending'&&same(s.sourceIdentity,j.sourceIdentity)&&s.ticket===j.restoreTicket&&s.targetGeneration===j.targetGeneration&&s.ownerBootId===j.bootId&&s.ownerRealmId===j.realmId,'RESTORE_PROOF_REQUIRED');return s.sourceIdentity;
}
function adoption(e,r,j,now){if(e.envelope===null||e.state.kind!=='pending'||e.expiresAt<=now)return null;try{sourceOf(e,j,r);return{deliveryToken:e.deliveryToken,ingressSeq:e.ingressSeq,envelopeDigest:H(e.envelope),sourceState:r?.state??'pending'};}catch{return null;}}
function privateFrom(c,claimId){return{claimId,owner:copy(c.owner),identity:copy(c.identity),fence:copy(c.fence)};}
function newRecord(e,j){return{deliveryToken:e.deliveryToken,logicalAttemptId:null,inboxInstallation:e.envelope.inboxInstallation,ingressSeq:e.ingressSeq,envelopeDigest:H(e.envelope),captureBootId:e.captureBootId,sourceIdentity:copy(sourceOf(e,j,undefined)),eligibleIdentity:null,state:'pending',sourceClaim:null,activeClaim:null,registeredScope:null,dispatchReceipt:null,executionBoundary:null,handoffBinding:null,outcome:null,expiresAt:e.expiresAt};}
function terminalize(r,kind,now){if(TERMINAL.has(r.state))return;r.state=kind;if(r.activeClaim!==null)r.outcome={kind:r.dispatchReceipt===null?'cancelled':'outcome-unknown',claimId:r.activeClaim.claimId,at:now};if(r.handoffBinding!==null&&['registered','eligible'].includes(r.handoffBinding.status))r.handoffBinding.status='retired';}
function debugSession(context,c,sc,required){
 legacyScope(sc);check(context!==null&&context.registry!==null,'COUPLING_REQUIRED');const row=context.registry.records.find(x=>same(x.identity,c.identity));check(row?.status==='prepared','COUPLING_REQUIRED');const hit=row.sessions.find(x=>x.debugSessionId===sc.debugSessionId);
 if(hit){check(hit.namespace===sc.namespace&&hit.moduleId===sc.moduleId&&same(hit.owner,c.owner)&&hit.creatorRealmId===c.fence.realmId,'CONFLICT');}else{check(!required,'COUPLING_REQUIRED');check(row.sessions.length<64,'CAPACITY');}
 for(const other of context.registry.records)if(other.status!=='completed')for(const q of other.sessions)if(q!==hit)check(q.namespace!==sc.namespace&&(!same(q.owner,c.owner)||same(other.identity,c.identity)),'CONFLICT');return hit;
}
function clearMapping(context,c,x,e){
 const b=x.handoffBinding,sc=Object.fromEntries(['debugSessionId','moduleId','namespace'].map(k=>[k,b[k]]));const q=debugSession(context,c,sc,true),esc=context.registry.handoffEscrow;const h={link:e.link,digest:b.digest,expiresAt:b.expiresAt};
 const qMatch=q.handoff!==null&&same(q.handoff,h);if(q.handoff!==null)check(qMatch,'CONFLICT');
 const escrowMatch=esc!==null&&b.restoreTicket!==null&&same(esc.sourceIdentity,b.sourceIdentity)&&esc.restoreTicket===b.restoreTicket&&esc.targetGeneration===b.targetGeneration&&same(esc.eligibleIdentity,b.eligibleIdentity)&&['debugSessionId','moduleId','namespace','digest','expiresAt'].every(k=>esc[k]===b[k])&&esc.link===e.link;
 if(esc!==null)check(escrowMatch,'CONFLICT');
 if(b.claimId===x.activeClaim.claimId)check(qMatch||escrowMatch,'COUPLING_REQUIRED');else check(q.handoff===null&&esc===null,'CONFLICT');
 if(x.registeredScope!==null&&!same(x.registeredScope,sc)){const current=debugSession(context,c,x.registeredScope,true);check(current.handoff===null,'CONFLICT');}
}
function entryParts(value,s,now,next){
 exact(value,['record','episode']);check(next<MAX,'CAPACITY');const e=value.record;ingress(e,s,now,true);check(e.state.kind==='pending'&&e.envelope!==null&&e.ingressSeq===next&&e.receivedAt===now,'INVALID');const q=exact(value.episode,s.platform==='android'?['episodeId','taskId','deliveryToken','ingressSeq','expiresAt']:['episodeId','deliveryToken','ingressSeq','expiresAt']);check(q.episodeId===e.episodeId&&q.deliveryToken===e.deliveryToken&&q.ingressSeq===e.ingressSeq&&q.expiresAt===e.expiresAt,'INVALID');if(s.platform==='android')check(uint(q.taskId)<=2147483647);return[e,q];
}
export function plan(before,op,f,scope){
 try{
  validScope(scope);exact(op,['kind',...(OP_KEYS[op?.kind]??reject())]);facts(f,scope);const migrating=op.kind==='MigrateInboxProjectionV1';validateModel(before,scope,migrating);const floor=f.floorEvidence;
  if(before.registry===null){check(floor.kind!=='unknown','FLOOR_PROOF_REQUIRED');check(floor.kind==='never-created','FLOOR_MISMATCH');}else{check(floor.kind!=='unknown','FLOOR_PROOF_REQUIRED');check(floor.kind==='present'&&floor.version===before.registry.version&&floor.digest===H(before.registry),'FLOOR_MISMATCH');}
  const after=copy(before),i=after.inbox;let r=after.registry;const now=Math.max(i.timeFloor,f.effectiveNow);let coupling='none';
  const cur=()=>{check(f.current!==null,'STALE_CURRENT');return f.current;};
  const rg=()=>{check(r!==null,'INELIGIBLE');return r;};
  const find=token=>{uuid(token);const x=rg().records.find(x=>x.deliveryToken===token);check(x!==undefined,'INELIGIBLE');return x;};
  const ingressFor=x=>{const e=i.records.find(y=>y.deliveryToken===x.deliveryToken);check(e&&e.envelope!==null&&e.ingressSeq===x.ingressSeq&&H(e.envelope)===x.envelopeDigest,'INELIGIBLE');return e;};
  const own=(x,claimId,attempt=false)=>{uuid(claimId);const c=cur();check(x.activeClaim!==null&&x.activeClaim.claimId===claimId&&sameClaimCurrent(x.activeClaim,c),'STALE_CURRENT');if(attempt)check(op.logicalAttemptId===x.deliveryToken&&x.logicalAttemptId===x.deliveryToken,'REPLAY');return c;};
  const alive=x=>check(now<x.expiresAt,'EXPIRED');
  const proof=()=>{const e=f.nativeAdmissionEvidence;check(e!==null&&r.attachLineage!==null&&r.restoreJournal!==null&&same(e.lineage,r.attachLineage)&&same(e.restoreJournal,r.restoreJournal)&&same(e.envelopeDigests,r.restoreJournal.adoptable),'RESTORE_PROOF_REQUIRED');};
  switch(op.kind){
   case'MigrateLegacySlot':{
    check(r===null&&op.inboxInstallation===scope.inboxInstallation,'FLOOR_MISMATCH');after.registry=r={schemaVersion:1,version:1,inboxInstallation:scope.inboxInstallation,adoptedThrough:0,records:[],restoreJournal:null,attachLineage:null};break;
   }
   case'MigrateInboxProjectionV1':{i.formatVersion=2;i.purpose=PURPOSE;i.projection=null;for(const e of i.records)e.envelope=null;break;}
   case'CaptureNative':{
    const[e,q]=entryParts(op.entry,scope,now,i.nextIngressSeq);check(i.nextIngressSeq<MAX,'CAPACITY');check(!i.records.some(x=>x.deliveryToken===e.deliveryToken||x.episodeId===e.episodeId),'REPLAY');check(e.source.kind!=='restore-pending'&&r?.restoreJournal?.status!=='pending','RESTORE_PROOF_REQUIRED');if(e.source.kind==='identity')check(same(e.source.identity,cur().identity),'STALE_CURRENT');else check(f.current===null||(f.current.identity.accountId===null&&f.current.identity.generation===0),'INELIGIBLE');i.records.push(copy(e));i.episodes.push(copy(q));i.nextIngressSeq++;break;
   }
   case'RecordAttach':{
    rg();lineage(op.lineage,scope);const c=cur(),l=op.lineage,old=r.attachLineage;
    if(old!==null&&old.bootId===l.bootId&&old.realmId===l.realmId){check(same(old,l),'CONFLICT');break;}
    check(l.firstRestoreTicket===null&&l.ingressCutoffSeq===i.nextIngressSeq-1&&l.bootId===c.fence.bootId&&l.realmId===c.fence.realmId&&same(l.attachedIdentity,c.identity),'STALE_CURRENT');
    if(old!==null){check(i.projection!==null&&same(i.projection,projection(r)),'RESTORE_PROOF_REQUIRED');const j=r.restoreJournal;if(j!==null){check(j.status!=='pending','RESTORE_PROOF_REQUIRED');for(const t of j.adoptable){const x=r.records.find(x=>x.deliveryToken===t.deliveryToken);check(x&&x.ingressSeq===t.ingressSeq&&x.envelopeDigest===t.envelopeDigest&&(j.status==='committed'?same(x.eligibleIdentity,j.eligibleIdentity):TERMINAL.has(x.state)),'RESTORE_PROOF_REQUIRED');}check(!r.records.some(x=>x.handoffBinding?.restoreTicket===j.restoreTicket&&['registered','eligible'].includes(x.handoffBinding.status)),'COUPLING_REQUIRED');}}
    r.attachLineage=copy(l);r.restoreJournal=null;break;
   }
   case'BeginFirstRestore':{
    rg();journal(op.journal,scope);const c=cur(),j=op.journal,l=r.attachLineage;check(l!==null&&l.firstRestoreTicket===null&&r.restoreJournal===null,'REPLAY');check(j.status==='pending'&&j.bootId===l.bootId&&j.realmId===l.realmId&&j.bootId===c.fence.bootId&&j.realmId===c.fence.realmId&&same(j.sourceIdentity,l.attachedIdentity)&&same(j.sourceIdentity,c.identity)&&j.beginIngressSeq===i.nextIngressSeq-1,'RESTORE_PROOF_REQUIRED');
    const eligible=i.records.map(e=>adoption(e,r.records.find(x=>x.deliveryToken===e.deliveryToken),j,now)).filter(Boolean);check(same(eligible,j.adoptable),'RESTORE_PROOF_REQUIRED');
    for(const x of r.records)if(x.handoffBinding?.status==='registered'&&same(x.handoffBinding.sourceIdentity,j.sourceIdentity)){check(x.executionBoundary===null&&x.outcome===null&&x.handoffBinding.restoreTicket===null&&now<x.handoffBinding.expiresAt,'CONFLICT');x.handoffBinding.restoreTicket=j.restoreTicket;x.handoffBinding.targetGeneration=j.targetGeneration;}
    r.attachLineage.firstRestoreTicket=j.restoreTicket;r.restoreJournal=copy(j);coupling='transition';break;
   }
   case'AppendTicketBoundIngress':{
    rg();proof();const j=r.restoreJournal;check(j.status==='pending','REPLAY');const c=cur();check(c.fence.bootId===j.bootId&&c.fence.realmId===j.realmId&&same(c.identity,j.sourceIdentity),'STALE_CURRENT');const[e,q]=entryParts(op.entry,scope,now,i.nextIngressSeq);check(i.nextIngressSeq<MAX,'CAPACITY');check(e.source.kind==='restore-pending','RESTORE_PROOF_REQUIRED');sourceOf(e,j,undefined);check(!i.records.some(x=>x.deliveryToken===e.deliveryToken||x.episodeId===e.episodeId),'REPLAY');i.records.push(copy(e));i.episodes.push(copy(q));i.nextIngressSeq++;j.adoptable.push({deliveryToken:e.deliveryToken,ingressSeq:e.ingressSeq,envelopeDigest:H(e.envelope),sourceState:'pending'});coupling='transition';break;
   }
   case'CaptureTicketBoundIngress':{
    rg();proof();const j=r.restoreJournal;check(j.status==='pending','REPLAY');const c=cur();check(c.fence.bootId===j.bootId&&c.fence.realmId===j.realmId&&same(c.identity,j.sourceIdentity),'STALE_CURRENT');
    const[e,ep]=entryParts(op.entry,scope,now,i.nextIngressSeq);check(e.source.kind==='restore-pending','RESTORE_PROOF_REQUIRED');sourceOf(e,j,undefined);check(!i.records.some(x=>x.deliveryToken===e.deliveryToken||x.episodeId===e.episodeId),'REPLAY');
    i.records.push(copy(e));i.episodes.push(copy(ep));i.nextIngressSeq++;coupling='transition';break;
   }
   case'AdoptDurableTicketBoundIngress':{
    rg();proof();const j=r.restoreJournal;check(j.status==='pending','REPLAY');id(op.restoreTicket);check(op.restoreTicket===j.restoreTicket,'RESTORE_PROOF_REQUIRED');const c=cur();check(c.fence.bootId===j.bootId&&c.fence.realmId===j.realmId&&same(c.identity,j.sourceIdentity),'STALE_CURRENT');
    check(Array.isArray(op.tuples)&&op.tuples.length>0,'INVALID');check(op.tuples.length<=128,'CAPACITY');const tokens=new Set(),additions=[];let previous=0;
    for(const t of op.tuples){
     exact(t,['deliveryToken','ingressSeq','envelopeDigest']);uuid(t.deliveryToken);digest(t.envelopeDigest);uint(t.ingressSeq,1);check(t.ingressSeq>previous&&!tokens.has(t.deliveryToken),'INVALID');previous=t.ingressSeq;tokens.add(t.deliveryToken);
     const e=i.records.find(x=>x.deliveryToken===t.deliveryToken);check(e!==undefined&&e.envelope!==null&&e.ingressSeq===t.ingressSeq&&H(e.envelope)===t.envelopeDigest&&t.ingressSeq>j.beginIngressSeq&&t.ingressSeq<i.nextIngressSeq,'RESTORE_PROOF_REQUIRED');check(e.state.kind==='pending'&&e.expiresAt>now,'EXPIRED');check(!r.records.some(x=>x.deliveryToken===t.deliveryToken),'REPLAY');check(e.source.kind==='restore-pending','RESTORE_PROOF_REQUIRED');sourceOf(e,j,undefined);
     const full={...copy(t),sourceState:'pending'},old=j.adoptable.find(x=>x.deliveryToken===t.deliveryToken);if(old!==undefined)check(same(old,full),'CONFLICT');else additions.push(full);
    }
    const source={kind:'restore-pending',sourceIdentity:j.sourceIdentity,ticket:j.restoreTicket,targetGeneration:j.targetGeneration,ownerBootId:j.bootId,ownerRealmId:j.realmId};
    const missing=i.records.filter(e=>e.envelope!==null&&e.ingressSeq>j.beginIngressSeq&&e.state.kind==='pending'&&e.expiresAt>now&&same(e.source,source)&&!r.records.some(x=>x.deliveryToken===e.deliveryToken)&&!j.adoptable.some(x=>x.deliveryToken===e.deliveryToken));check(missing.every(e=>tokens.has(e.deliveryToken)),'RESTORE_PROOF_REQUIRED');
    if(additions.length){check(j.adoptable.length+additions.length<=128,'CAPACITY');j.adoptable=[...j.adoptable,...additions].sort((a,b)=>a.ingressSeq-b.ingressSeq);}coupling='transition';break;
   }
   case'CommitFirstRestore':{
    rg();proof();const j=r.restoreJournal,l=r.attachLineage,c=cur();identity(op.eligibleIdentity,scope);check(j.status==='pending'&&j.restoreTicket===op.restoreTicket&&l.firstRestoreTicket===j.restoreTicket&&l.bootId===j.bootId&&l.realmId===j.realmId,'RESTORE_PROOF_REQUIRED');check(continuous(j.sourceIdentity,op.eligibleIdentity)&&same(c.identity,op.eligibleIdentity)&&c.fence.bootId===j.bootId&&c.fence.realmId===j.realmId&&c.fence.generation===j.targetGeneration,'INELIGIBLE');check(uint(op.sealedThroughSeq)===i.nextIngressSeq-1,'RESTORE_PROOF_REQUIRED');
    const eligible=i.records.map(e=>adoption(e,r.records.find(x=>x.deliveryToken===e.deliveryToken),j,now)).filter(Boolean);check(same(eligible,j.adoptable),'RESTORE_PROOF_REQUIRED');for(const t of j.adoptable){const e=i.records.find(x=>x.deliveryToken===t.deliveryToken);let x=r.records.find(x=>x.deliveryToken===t.deliveryToken);sourceOf(e,j,x);if(x===undefined){x=newRecord(e,j);r.records.push(x);}x.eligibleIdentity=copy(op.eligibleIdentity);}
    r.records.sort((a,b)=>a.ingressSeq-b.ingressSeq);j.status='committed';j.sealedThroughSeq=op.sealedThroughSeq;j.eligibleIdentity=copy(op.eligibleIdentity);r.adoptedThrough=Math.max(r.adoptedThrough,op.sealedThroughSeq);
    for(const x of r.records)if(x.handoffBinding?.restoreTicket===j.restoreTicket&&x.handoffBinding.status==='registered'){check(continuous(x.handoffBinding.sourceIdentity,op.eligibleIdentity)&&x.executionBoundary===null&&x.outcome===null,'CONFLICT');x.handoffBinding.eligibleIdentity=copy(op.eligibleIdentity);x.handoffBinding.status='eligible';}
    coupling='transition';break;
   }
   case'RetireTransition':{
    rg();proof();const j=r.restoreJournal;check(j.status==='pending'&&j.restoreTicket===op.restoreTicket&&r.attachLineage?.firstRestoreTicket===op.restoreTicket,'RESTORE_PROOF_REQUIRED');j.status='retired';j.sealedThroughSeq=i.nextIngressSeq-1;j.eligibleIdentity=null;
    for(const t of j.adoptable){const e=i.records.find(x=>x.deliveryToken===t.deliveryToken);check(e&&e.envelope!==null&&H(e.envelope)===t.envelopeDigest&&e.ingressSeq===t.ingressSeq,'RESTORE_PROOF_REQUIRED');let x=r.records.find(x=>x.deliveryToken===t.deliveryToken);if(x===undefined){x=newRecord(e,j);r.records.push(x);}terminalize(x,'retired',now);if(e.state.kind==='pending')e.state={kind:'retired',at:now};}r.records.sort((a,b)=>a.ingressSeq-b.ingressSeq);r.adoptedThrough=Math.max(r.adoptedThrough,j.sealedThroughSeq);
    for(const x of r.records)if(x.handoffBinding?.restoreTicket===j.restoreTicket&&['registered','eligible'].includes(x.handoffBinding.status))terminalize(x,'retired',now);coupling='transition';break;
   }
   case'ClaimNext':{
    rg();const c=cur();uuid(op.newClaimId);const existing=r.records.find(x=>x.state==='claimed'&&x.activeClaim?.claimId===op.newClaimId&&sameClaimCurrent(x.activeClaim,c));if(existing)break;
    const x=r.records.find(x=>x.state==='pending'&&same(x.eligibleIdentity,c.identity)&&x.expiresAt>now);check(x!==undefined,'INELIGIBLE');ingressFor(x);check(!r.records.some(y=>y.activeClaim?.claimId===op.newClaimId||y.sourceClaim?.claimId===op.newClaimId),'REPLAY');x.sourceClaim=privateFrom(c,op.newClaimId);x.activeClaim=copy(x.sourceClaim);x.state='claimed';break;
   }
   case'ReclaimUndispatchedAfterFirstRestore':{
    const x=find(op.deliveryToken),e=ingressFor(x),c=cur();uuid(op.newClaimId);alive(x);check(x.state==='claimed'&&x.activeClaim!==null&&x.sourceClaim!==null&&x.logicalAttemptId===null&&x.dispatchReceipt===null&&x.executionBoundary===null&&x.handoffBinding===null,'REPLAY');
    if(x.activeClaim.claimId===op.newClaimId&&sameClaimCurrent(x.activeClaim,c))break;proof();const j=r.restoreJournal,l=r.attachLineage;check(j.status==='committed'&&j.sealedThroughSeq!==null&&j.sealedThroughSeq>=e.ingressSeq&&j.restoreTicket===l.firstRestoreTicket&&j.bootId===l.bootId&&j.realmId===l.realmId&&j.bootId===c.fence.bootId&&j.realmId===c.fence.realmId&&j.targetGeneration===c.identity.generation&&j.targetGeneration===c.fence.generation&&same(j.eligibleIdentity,c.identity)&&same(x.eligibleIdentity,c.identity)&&continuous(j.sourceIdentity,j.eligibleIdentity)&&stableIdentity(x.sourceIdentity,j.sourceIdentity),'RESTORE_PROOF_REQUIRED');
    check(j.adoptable.some(t=>t.deliveryToken===x.deliveryToken&&t.ingressSeq===x.ingressSeq&&t.envelopeDigest===x.envelopeDigest&&t.sourceState==='claimed'),'RESTORE_PROOF_REQUIRED');const ev=f.claimantFenceEvidence;check(ev!==null&&same(ev.previousFence,x.activeClaim.fence)&&same(ev.currentFence,c.fence),'RESTORE_PROOF_REQUIRED');check(ev.previousFence.installation===ev.currentFence.installation&&ev.previousFence.environment===ev.currentFence.environment&&['bootId','realmId','generation'].some(k=>ev.previousFence[k]!==ev.currentFence[k]),'CLAIMANT_ALIVE');check(stableIdentity(x.activeClaim.identity,j.sourceIdentity)&&x.activeClaim.identity.generation<=j.sourceIdentity.generation,'INELIGIBLE');check(!r.records.some(y=>y.sourceClaim?.claimId===op.newClaimId||y.activeClaim?.claimId===op.newClaimId),'REPLAY');x.activeClaim=privateFrom(c,op.newClaimId);break;
   }
   case'Consume':{
    const x=find(op.deliveryToken);own(x,op.claimId);alive(x);if(x.dispatchReceipt!==null)break;check(x.state==='claimed'&&x.logicalAttemptId===null,'REPLAY');x.logicalAttemptId=x.deliveryToken;x.dispatchReceipt={logicalAttemptId:x.deliveryToken,claimId:x.activeClaim.claimId,at:now};x.state='dispatched';break;
   }
   case'RegisterDelivery':{
    const x=find(op.deliveryToken),c=own(x,op.claimId,true);alive(x);deliveryScope(op.scope);check(['dispatched','handoff-consumed'].includes(x.state)&&x.outcome===null&&x.executionBoundary===null,'REPLAY');debugSession(f.debugContext,c,op.scope,false);if(x.registeredScope!==null)check(same(x.registeredScope,op.scope),'CONFLICT');else{x.registeredScope=copy(op.scope);coupling='register';}break;
   }
   case'MarkExecuting':{
    const x=find(op.deliveryToken),c=own(x,op.claimId,true);alive(x);deliveryScope(op.scope);uuid(op.boundaryId);check(x.registeredScope!==null&&same(op.scope,x.registeredScope)&&x.outcome===null,'COUPLING_REQUIRED');const ds=debugSession(f.debugContext,c,op.scope,true);if(x.executionBoundary!==null)break; /* Historical fact only; ignore a new valid seed. */check(x.handoffBinding===null||x.handoffBinding.status==='handoff-consumed','REPLAY');check(!r.records.some(y=>y!==x&&y.executionBoundary?.fence.realmId===c.fence.realmId),'CONFLICT');for(const row of f.debugContext.registry.records)for(const q of row.sessions)check(q===ds||q.executionRealmId!==c.fence.realmId,'CONFLICT');check(ds.executionRealmId===null,'CONFLICT');x.executionBoundary={...copy(c),deliveryToken:x.deliveryToken,claimId:x.activeClaim.claimId,logicalAttemptId:x.deliveryToken,...copy(op.scope),boundaryId:op.boundaryId};x.state='execution-boundary';coupling='mark';break;
   }
   case'RegisterHandoff':{
    const x=find(op.deliveryToken),c=own(x,op.claimId,true);alive(x);const v=exact(op.handoff,['debugSessionId','moduleId','namespace','link','digest','expiresAt']);deliveryScope(Object.fromEntries(['debugSessionId','moduleId','namespace'].map(k=>[k,v[k]])));check(['dispatched','handoff-persisted'].includes(x.state)&&x.registeredScope!==null&&['debugSessionId','moduleId','namespace'].every(k=>v[k]===x.registeredScope[k])&&x.outcome===null&&x.executionBoundary===null,'REPLAY');const e=ingressFor(x);check(v.link===e.link&&v.digest===hash(e.link)&&uint(v.expiresAt,1)<=x.expiresAt&&v.expiresAt>now&&v.expiresAt-now<=LIMITS.ttl,'INVALID');debugSession(f.debugContext,c,x.registeredScope,true);
    if(x.handoffBinding!==null){check(x.handoffBinding.status==='registered'&&x.handoffBinding.restoreTicket===null&&x.handoffBinding.digest===v.digest&&x.handoffBinding.expiresAt===v.expiresAt,'REPLAY');break;}check(!r.records.some(y=>y!==x&&['registered','eligible'].includes(y.handoffBinding?.status)),'CONFLICT');x.handoffBinding={deliveryToken:x.deliveryToken,logicalAttemptId:x.deliveryToken,claimId:x.activeClaim.claimId,sourceIdentity:copy(c.identity),...copy(x.registeredScope),digest:v.digest,expiresAt:v.expiresAt,restoreTicket:null,targetGeneration:null,eligibleIdentity:null,status:'registered'};x.state='handoff-persisted';coupling='register-handoff';break;
   }
   case'ConsumeHandoff':{
    rg();const c=cur();uuid(op.newClaimId);const eligible=r.records.filter(x=>x.handoffBinding?.status==='eligible'&&same(x.handoffBinding.eligibleIdentity,c.identity));if(eligible.length===0){check(r.records.some(x=>x.handoffBinding?.status==='handoff-consumed'&&stableIdentity(x.handoffBinding.eligibleIdentity,c.identity)&&x.handoffBinding.eligibleIdentity.generation<=c.identity.generation),'INELIGIBLE');break;}check(eligible.length===1,'CONFLICT');const x=eligible[0],b=x.handoffBinding;alive(x);check(b.expiresAt>now&&x.outcome===null&&x.executionBoundary===null&&x.dispatchReceipt!==null,'EXPIRED');proof();const j=r.restoreJournal,l=r.attachLineage;check(j.status==='committed'&&j.restoreTicket===b.restoreTicket&&l.firstRestoreTicket===b.restoreTicket&&j.targetGeneration===b.targetGeneration&&j.bootId===c.fence.bootId&&j.realmId===c.fence.realmId&&same(j.eligibleIdentity,c.identity)&&continuous(b.sourceIdentity,c.identity),'RESTORE_PROOF_REQUIRED');debugSession(f.debugContext,c,Object.fromEntries(['debugSessionId','moduleId','namespace'].map(k=>[k,b[k]])),false);const esc=f.debugContext.registry.handoffEscrow,e=ingressFor(x);check(esc!==null&&esc.restoreTicket===b.restoreTicket&&same(esc.sourceIdentity,b.sourceIdentity)&&same(esc.eligibleIdentity,c.identity)&&esc.targetGeneration===b.targetGeneration&&['debugSessionId','moduleId','namespace','digest','expiresAt'].every(k=>esc[k]===b[k])&&esc.link===e.link&&esc.digest===hash(e.link),'COUPLING_REQUIRED');check(!r.records.some(y=>y.sourceClaim?.claimId===op.newClaimId||y.activeClaim?.claimId===op.newClaimId),'REPLAY');x.activeClaim=privateFrom(c,op.newClaimId);x.eligibleIdentity=copy(c.identity);x.registeredScope=null;x.state='handoff-consumed';b.status='handoff-consumed';coupling='consume-handoff';break;
   }
   case'ClearHandoff':{
    const x=find(op.deliveryToken),c=own(x,op.claimId,true);digest(op.digest);check(x.handoffBinding!==null&&x.handoffBinding.digest===op.digest,'CONFLICT');if(x.outcome!==null){check(x.outcome.kind==='cancelled'&&x.handoffBinding.status==='cancelled','CONFLICT');break;}check(['registered','eligible','handoff-consumed'].includes(x.handoffBinding.status),'COUPLING_REQUIRED');clearMapping(f.debugContext,c,x,ingressFor(x));x.handoffBinding.status='cancelled';x.outcome={kind:'cancelled',claimId:x.activeClaim.claimId,at:now};x.state='acknowledged';coupling='clear';break;
   }
   case'Ack':{
    const x=find(op.deliveryToken);own(x,op.claimId,true);check(OUTCOMES.includes(op.outcome),'INVALID');if(x.outcome!==null){check(x.outcome.kind===op.outcome&&x.outcome.claimId===op.claimId,'CONFLICT');break;}if(op.outcome==='module-ready')check(x.executionBoundary!==null&&x.executionBoundary.claimId===op.claimId,'CONFLICT');check(!['registered','eligible'].includes(x.handoffBinding?.status),'COUPLING_REQUIRED');x.outcome={kind:op.outcome,claimId:op.claimId,at:now};x.state='acknowledged';break;
   }
   case'Expire':{
    rg();uuid(op.deliveryToken);const e=i.records.find(x=>x.deliveryToken===op.deliveryToken);check(e!==undefined,'INELIGIBLE');check(now>=e.expiresAt,'EXPIRED');const x=r.records.find(x=>x.deliveryToken===op.deliveryToken);if(x!==undefined)terminalize(x,'expired',now);if(e.state.kind==='pending')e.state={kind:'expired',at:now};break;
   }
   case'CollectTerminal':{
    uuid(op.deliveryToken);const e=i.records.find(x=>x.deliveryToken===op.deliveryToken);check(e!==undefined&&now>=e.expiresAt,'EXPIRED');const x=r===null?undefined:r.records.find(x=>x.deliveryToken===op.deliveryToken);check(e.state.kind!=='pending'&&(x===undefined||TERMINAL.has(x.state)),'INELIGIBLE');
    if(r===null){check(e.envelope===null,'INELIGIBLE');check(i.projection===null,'COUPLING_REQUIRED');}
    const j=r?.restoreJournal??null;if(j!==null&&j.adoptable.some(t=>t.deliveryToken===op.deliveryToken)){check(j.status!=='pending','COUPLING_REQUIRED');j.adoptable=j.adoptable.filter(t=>t.deliveryToken!==op.deliveryToken);}if(x===undefined)check(i.projection===null||!i.projection.records.some(q=>q.deliveryToken===op.deliveryToken),'COUPLING_REQUIRED');
    check(f.debugContext!==null,'COUPLING_REQUIRED');const d=f.debugContext,dr=d.registry;if(r===null)check(d.resourceBindings.length===0&&(dr===null||dr.handoffEscrow===null&&dr.records.every(row=>row.sessions.length===0)),'COUPLING_REQUIRED');
    if(x!==undefined){const scopes=[x.registeredScope,x.handoffBinding].filter(Boolean);if(scopes.length>0)check(dr!==null,'COUPLING_REQUIRED');for(const sc of scopes){check(!d.resourceBindings.some(b=>b.namespace===sc.namespace),'COUPLING_REQUIRED');check(!dr.records.some(row=>row.sessions.some(q=>q.namespace===sc.namespace)),'COUPLING_REQUIRED');}check(dr===null||dr.handoffEscrow===null||!scopes.some(sc=>sc.namespace===dr.handoffEscrow.namespace),'COUPLING_REQUIRED');r.records=r.records.filter(y=>y!==x);}i.records=i.records.filter(y=>y!==e);i.episodes=i.episodes.filter(y=>y.episodeId!==e.episodeId);break;
   }
   default:reject();
  }
  const regChanged=!same(before.registry,after.registry);if(regChanged){if(before.registry!==null){check(before.registry.version<MAX,'CAPACITY');after.registry.version=before.registry.version+1;}i.projection=projection(after.registry);}
  const inboxChanged=!same(before.inbox,i);if(inboxChanged){check(before.inbox.version<MAX,'CAPACITY');i.version=before.inbox.version+1;i.timeFloor=now;}
  validateModel(after,scope,false);const changed=!same(before,after);return{kind:'candidate-plan',changed,after,requiredCoupling:changed?coupling:'none',reason:null};
 }catch(e){return denied(REASONS.has(e.reason)?e.reason:e.code==='E_CAPACITY'?'CAPACITY':'INVALID');}
}
export function validateRegistrySuccessor(before,after,op,f,s){const p=plan(before,op,f,s);need(p.kind==='candidate-plan'&&same(p.after.registry,after));return p;}
export function validateProjectionSuccessor(before,after,op,f,s){const p=plan(before,op,f,s);need(p.kind==='candidate-plan'&&same(p.after.inbox,after));return p;}
/** Golden fixture builder is separate from planning authority. Every positive
 * must actually be proposed and every negative must deny its specified reason. */
export function golden(){
 const all=[];const idn=n=>`${n.toString(16).padStart(8,'0')}-1111-4111-8111-111111111111`;const appId='com.foundation.synthetic.store';
 for(const platform of ['android','ios']){
  const s={appId,inboxInstallation:idn(900),platform};let serial=0;
  const currentOf=(generation,boot='boot1',realm='realm1',account=null)=>({protocolVersion:1,identity:{installation:'session-installation',appId,environment:'development',accountId:account,generation},fence:{installation:'session-installation',bootId:boot,realmId:realm,environment:'development',generation,revision:generation+1},owner:{moduleId:'host-owner',sessionId:'owner1'}});
  const c0=currentOf(0),c1=currentOf(1),c2=currentOf(2,'boot2','realm2'),c3=currentOf(3,'boot3','realm3');
  const dc=(c,has=false,handoff=null,escrow=null,exec=null)=>({registry:{schemaVersion:2,records:[{identity:copy(c.identity),status:'prepared',sessions:has?[{debugSessionId:'debug1',moduleId:'demo_a',namespace:'debug/debug1/demo_a',owner:copy(c.owner),creatorRealmId:c.fence.realmId,executionRealmId:exec,stages:[],repairs:[],handoff}]:[]}],handoffEscrow:escrow},resourceBindings:[]});
  const factsFor=(model,c=null,debugContext=null,now=1000,extra={})=>({tag:'SYNTHETIC_MODEL_ONLY',current:copy(c),effectiveNow:now,claimantFenceEvidence:null,nativeAdmissionEvidence:null,debugContext:copy(debugContext),floorEvidence:model.registry===null?{kind:'never-created'}:{kind:'present',version:model.registry.version,digest:H(model.registry)},...extra});
  const proofFor=m=>({lineage:copy(m.registry.attachLineage),restoreJournal:copy(m.registry.restoreJournal),envelopeDigests:copy(m.registry.restoreJournal.adoptable)});
  const add=(name,before,op,f,expected='candidate-plan',reason=null)=>{const result=plan(before,op,f,s);if(result.kind!==expected||result.reason!==reason)throw Error(name+': expected '+expected+'/'+reason+' got '+canonical(result));all.push({id:platform+'-'+name,action:'plan',scope:s,before:copy(before),operation:copy(op),syntheticFacts:copy(f),expected:copy(result)});return copy(result.after);};
  const entry=(seq,sourceValue={kind:'fresh-unbound'},token=seq,now=1000)=>{const record={deliveryToken:idn(token),ingressSeq:seq,receivedAt:now,expiresAt:10000,captureBootId:sourceValue.kind==='restore-pending'?sourceValue.ownerBootId:'capture-boot',source:copy(sourceValue),episodeId:idn(100+token),link:'foundation-debug://session?url=https%3A%2F%2Fexample.com%2F'+token,state:{kind:'pending'},envelope:null};record.envelope={schemaVersion:1,deliveryToken:record.deliveryToken,inboxInstallation:s.inboxInstallation,ingressSeq:seq,captureBootId:record.captureBootId,receivedAt:now,expiresAt:record.expiresAt,source:copy(record.source),episodeId:record.episodeId,linkDigest:hash(record.link)};return{record,episode:{episodeId:record.episodeId,...(platform==='android'?{taskId:42}:{}),deliveryToken:record.deliveryToken,ingressSeq:seq,expiresAt:record.expiresAt}};};
  const line=c=>({bootId:c.fence.bootId,realmId:c.fence.realmId,attachedIdentity:copy(c.identity),firstRestoreTicket:null,ingressCutoffSeq:2});
  const journalFor=(m,c,ticket)=>({bootId:c.fence.bootId,realmId:c.fence.realmId,restoreTicket:ticket,sourceIdentity:copy(c.identity),targetGeneration:c.identity.generation+1,beginIngressSeq:m.inbox.nextIngressSeq-1,sealedThroughSeq:null,adoptable:m.inbox.records.map(e=>adoption(e,m.registry.records.find(r=>r.deliveryToken===e.deliveryToken),{sourceIdentity:c.identity,restoreTicket:ticket,targetGeneration:c.identity.generation+1,bootId:c.fence.bootId,realmId:c.fence.realmId},1000)).filter(Boolean),eligibleIdentity:null,status:'pending'});
  let m={registry:null,inbox:{formatVersion:1,purpose:'native-deep-link-ingress-v1',...s,version:1,nextIngressSeq:1,timeFloor:1000,records:[],episodes:[]}};
  add('missing-floor',m,{kind:'MigrateInboxProjectionV1'},{...factsFor(m),floorEvidence:{kind:'unknown'}},'denied','FLOOR_PROOF_REQUIRED');
  add('existing-floor-no-slot',m,{kind:'MigrateLegacySlot',inboxInstallation:s.inboxInstallation},{...factsFor(m),floorEvidence:{kind:'present',version:1,digest:'1'.repeat(64)}},'denied','INVALID'); // V1 format must migrate first.
  m=add('migrate-inbox-empty',m,{kind:'MigrateInboxProjectionV1'},factsFor(m));
  add('missing-slot-present-floor',m,{kind:'MigrateLegacySlot',inboxInstallation:s.inboxInstallation},{...factsFor(m),floorEvidence:{kind:'present',version:1,digest:'1'.repeat(64)}},'denied','FLOOR_MISMATCH');
  m=add('migrate-legacy-slot',m,{kind:'MigrateLegacySlot',inboxInstallation:s.inboxInstallation},factsFor(m));
  add('existing-slot-never-floor',m,{kind:'CaptureNative',entry:entry(1)},{...factsFor(m),floorEvidence:{kind:'never-created'}},'denied','FLOOR_MISMATCH');
  m=add('capture-before-attach',m,{kind:'CaptureNative',entry:entry(1)},factsFor(m));
  let l=line(c0);l.ingressCutoffSeq=1;m=add('record-first-attach',m,{kind:'RecordAttach',lineage:l},factsFor(m,c0));
  add('same-attach-noop',m,{kind:'RecordAttach',lineage:l},factsFor(m,c0));
  let j=journalFor(m,c0,'restore1');m=add('begin-first',m,{kind:'BeginFirstRestore',journal:j},factsFor(m,c0));
  const pending=m;
  const e2=entry(2,{kind:'restore-pending',sourceIdentity:c0.identity,ticket:'restore1',targetGeneration:1,ownerBootId:'boot1',ownerRealmId:'realm1'});
  m=add('append-ticket-bound',m,{kind:'AppendTicketBoundIngress',entry:e2},factsFor(m,c0,null,1000,{nativeAdmissionEvidence:proofFor(m)}));
  add('append-wrong-ticket',m,{kind:'AppendTicketBoundIngress',entry:entry(3,{...e2.record.source,ticket:'wrong'},3)},factsFor(m,c0,null,1000,{nativeAdmissionEvidence:proofFor(m)}),'denied','RESTORE_PROOF_REQUIRED');
  add('commit-foreign-account',m,{kind:'CommitFirstRestore',restoreTicket:'restore1',eligibleIdentity:currentOf(1,'boot1','realm1','other').identity,sealedThroughSeq:2},factsFor(m,currentOf(1,'boot1','realm1','other'),null,1000,{nativeAdmissionEvidence:proofFor(m)}),'denied','INELIGIBLE');
  let retired=add('retire-pending',m,{kind:'RetireTransition',restoreTicket:'restore1'},factsFor(m,c0,null,1000,{nativeAdmissionEvidence:proofFor(m)}));
  m=add('commit-first',m,{kind:'CommitFirstRestore',restoreTicket:'restore1',eligibleIdentity:c1.identity,sealedThroughSeq:2},factsFor(m,c1,null,1000,{nativeAdmissionEvidence:proofFor(m)}));
  const admitted=copy(m);
  add('claim-foreign-identity',m,{kind:'ClaimNext',newClaimId:idn(500)},factsFor(m,currentOf(1,'boot1','realm1','other')),'denied','INELIGIBLE');
  m=add('claim-next-minseq',m,{kind:'ClaimNext',newClaimId:idn(500)},factsFor(m,c1));const claimed=copy(m);
  add('claim-repeat-noop',m,{kind:'ClaimNext',newClaimId:idn(500)},factsFor(m,c1));
  add('claim-next-proof-floorwrong',m,{kind:'ClaimNext',newClaimId:idn(501)},{...factsFor(m,c1),floorEvidence:{kind:'present',version:m.registry.version,digest:'0'.repeat(64)}},'denied','FLOOR_MISMATCH');
  m=add('consume-first',m,{kind:'Consume',deliveryToken:idn(1),claimId:idn(500)},factsFor(m,c1));const dispatched=copy(m);
  add('consume-repeat-noop',m,{kind:'Consume',deliveryToken:idn(1),claimId:idn(500)},factsFor(m,c1));
  add('consume-revision-advanced-noop',m,{kind:'Consume',deliveryToken:idn(1),claimId:idn(500)},factsFor(m,{...c1,fence:{...c1.fence,revision:20}}));
  add('consume-revision-regressed',m,{kind:'Consume',deliveryToken:idn(1),claimId:idn(500)},factsFor(m,{...c1,fence:{...c1.fence,revision:0}}),'denied','STALE_CURRENT');
  const sc={debugSessionId:'debug1',moduleId:'demo_a',namespace:'debug/debug1/demo_a'},ref={deliveryToken:idn(1),claimId:idn(500),logicalAttemptId:idn(1)};
  m=add('register-delivery',m,{kind:'RegisterDelivery',...ref,scope:sc},factsFor(m,c1,dc(c1)));
  const registered=copy(m);add('register-exact-noop',m,{kind:'RegisterDelivery',...ref,scope:sc},factsFor(m,c1,dc(c1,true)));
  add('ready-without-boundary',m,{kind:'Ack',...ref,outcome:'module-ready'},factsFor(m,c1),'denied','CONFLICT');
  m=add('mark-executing',m,{kind:'MarkExecuting',...ref,scope:sc,boundaryId:idn(700)},factsFor(m,c1,dc(c1,true)));
  const executing=copy(m);add('mark-boundary-noop',m,{kind:'MarkExecuting',...ref,scope:sc,boundaryId:idn(700)},factsFor(m,c1,dc(c1,true,null,null,'realm1')));
  add('mark-boundary-new-valid-seed-noop',m,{kind:'MarkExecuting',...ref,scope:sc,boundaryId:idn(799)},factsFor(m,c1,dc(c1,true,null,null,'realm1')));
  add('mark-boundary-invalid-seed-denied',m,{kind:'MarkExecuting',...ref,scope:sc,boundaryId:'invalid'},factsFor(m,c1,dc(c1,true,null,null,'realm1')),'denied','INVALID');
  add('mark-boundary-new-seed-wrong-owner-denied',m,{kind:'MarkExecuting',...ref,scope:sc,boundaryId:idn(799)},factsFor(m,{...c1,owner:{moduleId:'foreign',sessionId:'foreign'}},dc(c1,true,null,null,'realm1')),'denied','STALE_CURRENT');
  m=add('ack-ready',m,{kind:'Ack',...ref,outcome:'module-ready'},factsFor(m,c1));
  add('ack-same-noop',m,{kind:'Ack',...ref,outcome:'module-ready'},factsFor(m,c1));
  add('ack-opposite-outcome',m,{kind:'Ack',...ref,outcome:'cancelled'},factsFor(m,c1),'denied','CONFLICT');
  add('gc-pending-ingress-before-expire',m,{kind:'CollectTerminal',deliveryToken:idn(1)},factsFor(m,c1,dc(c1),10000),'denied','INELIGIBLE');
  m=add('expire-ready-keeps-boundary-outcome',m,{kind:'Expire',deliveryToken:idn(1)},factsFor(m,c1,null,10000));
  add('gc-resources-still-bound',m,{kind:'CollectTerminal',deliveryToken:idn(1)},factsFor(m,c1,{...dc(c1),resourceBindings:[sc]},10000),'denied','COUPLING_REQUIRED');
  m=add('gc-closed-journal-single-victim',m,{kind:'CollectTerminal',deliveryToken:idn(1)},factsFor(m,c1,dc(c1),10000));
  // Independent cold claimed reclaim: original source epoch0, original claimant1,
  // second first-restore source1/eligible2; reclaim must not require source=1.
  let cold=copy(claimed),l2=line(c1);l2.bootId='boot2';l2.realmId='realm2';const coldCurrent={...copy(c1),fence:{...copy(c1.fence),bootId:'boot2',realmId:'realm2'}};
  cold=add('cold-record-new-attach',cold,{kind:'RecordAttach',lineage:l2},factsFor(cold,coldCurrent));
  j=journalFor(cold,coldCurrent,'restore2');cold=add('cold-begin-claimed-old-source',cold,{kind:'BeginFirstRestore',journal:j},factsFor(cold,coldCurrent));
  const coldPending=copy(cold);cold=add('cold-commit-claimed-source-preserved',cold,{kind:'CommitFirstRestore',restoreTicket:'restore2',eligibleIdentity:c2.identity,sealedThroughSeq:2},factsFor(cold,c2,null,1000,{nativeAdmissionEvidence:proofFor(cold)}));
  const reclaimable=copy(cold),evidence={previousFence:copy(cold.registry.records[0].activeClaim.fence),currentFence:copy(c2.fence)};
  cold=add('reclaim-undispatched-firstrestore',cold,{kind:'ReclaimUndispatchedAfterFirstRestore',deliveryToken:idn(1),newClaimId:idn(501)},factsFor(cold,c2,null,1000,{nativeAdmissionEvidence:proofFor(cold),claimantFenceEvidence:evidence}));
  add('reclaim-repeat-sameid-noop',cold,{kind:'ReclaimUndispatchedAfterFirstRestore',deliveryToken:idn(1),newClaimId:idn(501)},factsFor(cold,c2));
  add('reclaim-third-id-old-fence-rejected',cold,{kind:'ReclaimUndispatchedAfterFirstRestore',deliveryToken:idn(1),newClaimId:idn(502)},factsFor(cold,c2,null,1000,{nativeAdmissionEvidence:proofFor(cold),claimantFenceEvidence:evidence}),'denied','RESTORE_PROOF_REQUIRED');
  const sameRealmEvidence={previousFence:copy(cold.registry.records[0].activeClaim.fence),currentFence:copy(c2.fence)};
  add('reclaim-same-live-owner',cold,{kind:'ReclaimUndispatchedAfterFirstRestore',deliveryToken:idn(1),newClaimId:idn(502)},factsFor(cold,c2,null,1000,{nativeAdmissionEvidence:proofFor(cold),claimantFenceEvidence:sameRealmEvidence}),'denied','CLAIMANT_ALIVE');
  cold=add('consume-after-reclaim-uses-active-id',cold,{kind:'Consume',deliveryToken:idn(1),claimId:idn(501)},factsFor(cold,c2));
  add('dispatched-cannot-reclaim',cold,{kind:'ReclaimUndispatchedAfterFirstRestore',deliveryToken:idn(1),newClaimId:idn(502)},factsFor(cold,c2,null,1000,{nativeAdmissionEvidence:proofFor(cold),claimantFenceEvidence:evidence}),'denied','REPLAY');
  // One handoff, with exact independent old Debug v2 escrow, never a second dispatch.
  let hand=copy(registered);const link=hand.inbox.records[0].link,handoff={...sc,link,digest:hash(link),expiresAt:9000};hand=add('register-handoff',hand,{kind:'RegisterHandoff',...ref,handoff},factsFor(hand,c1,dc(c1,true)));
  add('register-handoff-repeat-noop',hand,{kind:'RegisterHandoff',...ref,handoff},factsFor(hand,c1,dc(c1,true,{link,digest:hash(link),expiresAt:9000})));
  const clear=add('clear-handoff-cancelled',hand,{kind:'ClearHandoff',...ref,digest:hash(link)},factsFor(hand,c1,dc(c1,true,{link,digest:hash(link),expiresAt:9000})));
  add('clear-handoff-repeat-noop',clear,{kind:'ClearHandoff',...ref,digest:hash(link)},factsFor(clear,c1,dc(c1,true)));
  add('clear-unconsumed-missing-handoff-mapping',hand,{kind:'ClearHandoff',...ref,digest:hash(link)},factsFor(hand,c1,dc(c1,true)),'denied','COUPLING_REQUIRED');
  hand=add('handoff-new-attach',hand,{kind:'RecordAttach',lineage:l2},factsFor(hand,coldCurrent));j=journalFor(hand,coldCurrent,'restore2');hand=add('handoff-begin-binds-ticket',hand,{kind:'BeginFirstRestore',journal:j},factsFor(hand,coldCurrent));
  hand=add('handoff-commit-eligible',hand,{kind:'CommitFirstRestore',restoreTicket:'restore2',eligibleIdentity:c2.identity,sealedThroughSeq:2},factsFor(hand,c2,null,1000,{nativeAdmissionEvidence:proofFor(hand)}));
  const esc={sourceIdentity:copy(c1.identity),targetGeneration:2,restoreTicket:'restore2',eligibleIdentity:copy(c2.identity),...sc,link,digest:hash(link),expiresAt:9000};const preconsume=copy(hand);
  add('consume-handoff-no-prepared-current-row',hand,{kind:'ConsumeHandoff',newClaimId:idn(550)},factsFor(hand,c2,{registry:{schemaVersion:2,records:[],handoffEscrow:esc},resourceBindings:[]},1000,{nativeAdmissionEvidence:proofFor(hand)}),'denied','COUPLING_REQUIRED');
  hand=add('consume-handoff-one',hand,{kind:'ConsumeHandoff',newClaimId:idn(550)},factsFor(hand,c2,dc(c2,false,null,esc),1000,{nativeAdmissionEvidence:proofFor(hand)}));
  add('consume-handoff-repeat-no-url',hand,{kind:'ConsumeHandoff',newClaimId:idn(551)},factsFor(hand,c2,dc(c2,true)));
  add('consume-handoff-second-reload-no-url',hand,{kind:'ConsumeHandoff',newClaimId:idn(552)},factsFor(hand,c3,dc(c3)));
  const consumed=copy(hand),clearRef={deliveryToken:idn(1),claimId:idn(550),logicalAttemptId:idn(1),digest:hash(link)};
  add('clear-consumed-autoregistered-no-new-scope',hand,{kind:'ClearHandoff',...clearRef},factsFor(hand,c2,dc(c2,true)));
  add('clear-consumed-missing-autoregistered-session',hand,{kind:'ClearHandoff',...clearRef},factsFor(hand,c2,dc(c2,false)),'denied','COUPLING_REQUIRED');
  const wrongOwner=dc(c2,true);wrongOwner.registry.records[0].sessions[0].owner.sessionId='foreign-owner';add('clear-consumed-wrong-owner',hand,{kind:'ClearHandoff',...clearRef},factsFor(hand,c2,wrongOwner),'denied','CONFLICT');
  const remainingEsc=copy(esc);remainingEsc.link=link+'extra';remainingEsc.digest=hash(remainingEsc.link);add('clear-consumed-residual-foreign-escrow',hand,{kind:'ClearHandoff',...clearRef},factsFor(hand,c2,dc(c2,true,null,remainingEsc)),'denied','CONFLICT');
  const nextScope={debugSessionId:'debug2',moduleId:'demo_b',namespace:'debug/debug2/demo_b'};const currentDebug=dc(c2,true);currentDebug.registry.records[0].sessions.push({...copy(currentDebug.registry.records[0].sessions[0]),...nextScope});
  hand=add('handoff-register-new-owner-scope',hand,{kind:'RegisterDelivery',deliveryToken:idn(1),claimId:idn(550),logicalAttemptId:idn(1),scope:nextScope},factsFor(hand,c2,dc(c2,true)));
  hand=add('handoff-mark-one-boundary',hand,{kind:'MarkExecuting',deliveryToken:idn(1),claimId:idn(550),logicalAttemptId:idn(1),scope:nextScope,boundaryId:idn(701)},factsFor(hand,c2,currentDebug));
  const executingDebug=copy(currentDebug);executingDebug.registry.records[0].sessions[1].executionRealmId=c2.fence.realmId;add('clear-after-boundary-preserves-history',hand,{kind:'ClearHandoff',...clearRef},factsFor(hand,c2,executingDebug));
  const missingCurrent=dc(c2,true);add('clear-consumed-missing-new-associated-scope',hand,{kind:'ClearHandoff',...clearRef},factsFor(hand,c2,missingCurrent),'denied','COUPLING_REQUIRED');
  add('no-handoff-after-boundary',hand,{kind:'RegisterHandoff',deliveryToken:idn(1),claimId:idn(550),logicalAttemptId:idn(1),handoff},factsFor(hand,c2,dc(c2,true)),'denied','REPLAY');
  let legacy={registry:null,inbox:copy(admitted.inbox)};legacy.inbox.formatVersion=1;legacy.inbox.purpose='native-deep-link-ingress-v1';delete legacy.inbox.projection;for(const e of legacy.inbox.records)delete e.envelope;
  legacy=add('migrate-nonempty-does-not-mint-envelope',legacy,{kind:'MigrateInboxProjectionV1'},factsFor(legacy));legacy=add('legacy-slot-with-null-envelope',legacy,{kind:'MigrateLegacySlot',inboxInstallation:s.inboxInstallation},factsFor(legacy));
  add('legacy-null-envelope-no-claim',legacy,{kind:'ClaimNext',newClaimId:idn(500)},factsFor(legacy,c1),'denied','INELIGIBLE');
  legacy=add('expire-unadopted-legacy',legacy,{kind:'Expire',deliveryToken:idn(1)},factsFor(legacy,c1,null,10000));
  add('gc-unadopted-legacy-only-inbox',legacy,{kind:'CollectTerminal',deliveryToken:idn(1)},factsFor(legacy,c1,dc(c1),10000));
  const noSlot=copy(legacy);noSlot.registry=null;noSlot.inbox.projection=null;
  add('gc-null-slot-legacy-empty-debug',noSlot,{kind:'CollectTerminal',deliveryToken:idn(1)},factsFor(noSlot,c1,{registry:null,resourceBindings:[]},10000));
  add('gc-null-slot-debug-absent-denied',noSlot,{kind:'CollectTerminal',deliveryToken:idn(1)},factsFor(noSlot,c1,null,10000),'denied','COUPLING_REQUIRED');
  add('gc-null-slot-resources-bound-denied',noSlot,{kind:'CollectTerminal',deliveryToken:idn(1)},factsFor(noSlot,c1,{registry:null,resourceBindings:[sc]},10000),'denied','COUPLING_REQUIRED');
  add('gc-null-slot-unknown-floor-denied',noSlot,{kind:'CollectTerminal',deliveryToken:idn(1)},factsFor(noSlot,c1,{registry:null,resourceBindings:[]},10000,{floorEvidence:{kind:'unknown'}}),'denied','FLOOR_PROOF_REQUIRED');
  add('gc-null-slot-live-debug-session-denied',noSlot,{kind:'CollectTerminal',deliveryToken:idn(1)},factsFor(noSlot,c1,dc(c1,true),10000),'denied','COUPLING_REQUIRED');
  add('register-delivery-null-debug-registry-denied',dispatched,{kind:'RegisterDelivery',...ref,scope:sc},factsFor(dispatched,c1,{registry:null,resourceBindings:[]}),'denied','COUPLING_REQUIRED');
  // Schema and canonical bytes tested independently of planning.
  for(const [name,value,type]of[['empty-registry',admitted.registry,'registry'],['projection',admitted.inbox,'projection']]){
   const raw=canonical(value);all.push({id:platform+'-decode-'+name,action:'decode-'+type,scope:s,rawBase64:utf8(raw).toString('base64'),accept:true,canonicalUtf8:raw});
   for(const [suffix,bytes]of[['whitespace',utf8(' '+raw)],['duplicate-key',utf8(raw.replace('{','{"version":1,'))],['unknown-key',utf8(raw.replace('{','{"unknown":1,'))],['trailing',utf8(raw+'x')],['invalid-utf8',Buffer.from([0xff])],['oversize',Buffer.alloc(LIMITS.plain+1,32)]])all.push({id:platform+'-reject-'+name+'-'+suffix,action:'decode-'+type,scope:s,rawBase64:bytes.toString('base64'),accept:false});
  }
  // Actual Root pre-review counterexample and adjacent binding variants.
  const schemaBad=[];let bad=copy(dispatched.registry);bad.records[0].dispatchReceipt.claimId='77777777-1111-4111-8111-111111111111';schemaBad.push(['unrelated-dispatch-claim',bad]);
  bad=copy(preconsume.registry);bad.records[0].dispatchReceipt.claimId='77777777-1111-4111-8111-111111111111';schemaBad.push(['handoff-dispatch-claim-unbound',bad]);
  bad=copy(consumed.registry);bad.records[0].handoffBinding.claimId=bad.records[0].activeClaim.claimId;bad.records[0].dispatchReceipt.claimId=bad.records[0].activeClaim.claimId;schemaBad.push(['consumed-erases-source-binding',bad]);
  for(const status of ['registered','eligible','cancelled','retired']){const original=copy(preconsume.registry);const x=original.records[0];x.handoffBinding.status=status;if(status==='registered'){x.handoffBinding.eligibleIdentity=null;}if(['cancelled','retired'].includes(status)){x.state='acknowledged';x.outcome={kind:'cancelled',claimId:x.activeClaim.claimId,at:100};}for(const mode of ['foreign-scope','missing-scope']){bad=copy(original);if(mode==='foreign-scope'){bad.records[0].handoffBinding.moduleId='foreign';bad.records[0].handoffBinding.namespace='foreign';}else bad.records[0].registeredScope=null;schemaBad.push([status+'-'+mode,bad]);}}
  for(const[name,value]of schemaBad){let accepted=true;try{validateRegistry(value,s);}catch{accepted=false;}if(accepted)throw Error('counterexample unexpectedly accepted '+name);all.push({id:platform+'-schema-'+name,action:'decode-registry',scope:s,rawBase64:utf8(canonical(value)).toString('base64'),accept:false});}
  // Exact typed successors must reject a plausible but unrequested state/version.
  for(const c of all.filter(c=>c.scope.platform===platform&&c.action==='plan'&&c.expected.kind==='candidate-plan'&&c.expected.changed)){
   for(const part of ['registry','inbox']){if(c.expected.after[part]===null)continue;const action=part==='registry'?'successor-registry':'successor-projection';const base={scope:s,action,before:c.before,operation:c.operation,syntheticFacts:c.syntheticFacts};all.push({...copy(base),id:c.id+'-'+action+'-exact',candidate:copy(c.expected.after[part]),accept:true});const altered=copy(c.expected.after[part]);altered.version=altered.version===MAX?MAX-1:altered.version+1;all.push({...copy(base),id:c.id+'-'+action+'-wrong-version',candidate:altered,accept:false});}
  }
  // Strict primitive parsing is checked through real schema decode boundaries.
  const primitiveRaw=canonical(admitted.registry);
  for(const token of ['9007199254740992','9007199254740991.1','-1','1.5','1e999','true','null','01','+1']){const raw=primitiveRaw.replace('"version":'+admitted.registry.version,'"version":'+token);all.push({id:platform+'-numeric-'+token,action:'decode-registry',scope:s,rawBase64:utf8(raw).toString('base64'),accept:false});}
  for(const [name,raw]of [['escaped-duplicate',primitiveRaw.replace('{','{"vers\\u0069on":1,')],['bom','\ufeff'+primitiveRaw],['unpaired-high',primitiveRaw.replace('"inboxInstallation":','"extra":"\\ud800","inboxInstallation":')]])all.push({id:platform+'-'+name,action:'decode-registry',scope:s,rawBase64:utf8(raw).toString('base64'),accept:false});
  const capRegistry=copy(admitted.registry);capRegistry.version=MAX;all.push({id:platform+'-max-safe-integer',action:'decode-registry',scope:s,rawBase64:utf8(canonical(capRegistry)).toString('base64'),accept:true,canonicalUtf8:canonical(capRegistry)});
  const exhausted=copy(admitted);exhausted.inbox.nextIngressSeq=MAX;add('sequence-exhausted-no-overflow',exhausted,{kind:'CaptureNative',entry:entry(MAX)},factsFor(exhausted),'denied','CAPACITY');
  const badEpisode=entry(1);if(platform==='ios')badEpisode.episode.taskId=0;else delete badEpisode.episode.taskId;add('capture-platform-episode-extra-or-missing',admitted,{kind:'CaptureNative',entry:badEpisode},factsFor(admitted),'denied','INVALID');
  const modelBad=[];bad=copy(preconsume);bad.registry.records[0].handoffBinding.digest='1'.repeat(64);modelBad.push(['binding-not-original-link',bad]);
  bad=copy(claimed);bad.registry.records[0].sourceIdentity.generation=1;modelBad.push(['source-not-native-ingress-source',bad]);
  bad=copy(coldPending);bad.registry.restoreJournal.adoptable[0].deliveryToken=idn(999);modelBad.push(['journal-dangling-tuple',bad]);
  const dangling=copy(bad);add('append-cannot-propagate-dangling-journal',dangling,{kind:'AppendTicketBoundIngress',entry:entry(3,{kind:'restore-pending',sourceIdentity:coldCurrent.identity,ticket:'cold2',targetGeneration:2,ownerBootId:'boot2',ownerRealmId:'realm2'})},factsFor(dangling,coldCurrent,null,1000,{nativeAdmissionEvidence:proofFor(dangling)}),'denied','INVALID');
  bad=copy(preconsume);bad.registry.attachLineage.ingressCutoffSeq=bad.inbox.nextIngressSeq;modelBad.push(['lineage-ahead-of-ingress',bad]);
  for(const[name,value]of modelBad){let accepted=true;try{validateModel(value,s);}catch{accepted=false;}if(accepted)throw Error('model counterexample unexpectedly accepted '+name);all.push({id:platform+'-model-'+name,action:'validate-model',scope:s,model:value,accept:false});}
  // Preserve successful snapshots for independent relation/candidate tampering.
  for(const[name,value]of Object.entries({admitted,claimed,dispatched,registered,executing,reclaimable,preconsume,consumed,coldPending,retired}))all.push({id:platform+'-validate-'+name,action:'validate-model',scope:s,model:value,accept:true});
 }
 return{schemaVersion:1,purpose:'c05-inbox-store-v2-pure-candidate-golden',contract:'R2+Root clarifications1+2',syntheticOnly:true,nativeAuthority:false,cases:[...all,...explicit21Cases(all)]};
}

/** Exact internal pure-model wrappers, not native authority factories. */
export const captureTicketBoundIngress=(before,entry,syntheticFacts,scope)=>plan(before,{kind:'CaptureTicketBoundIngress',entry},syntheticFacts,scope);
export const adoptDurableTicketBoundIngress=(before,restoreTicket,tuples,syntheticFacts,scope)=>plan(before,{kind:'AdoptDurableTicketBoundIngress',restoreTicket,tuples},syntheticFacts,scope);

/** Hand-derived extension expectations; never calls plan() to manufacture expected output. */
export function explicit21Cases(legacyCases){
 const output=[];
 for(const platform of ['android','ios']){
  const old=name=>copy(legacyCases.find(c=>c.id===platform+'-'+name));
  const s=old('append-ticket-bound').scope,base=old('append-ticket-bound').before,entry=old('append-ticket-bound').operation.entry,c=old('append-ticket-bound').syntheticFacts.current;
  const facts=(m,now=1000)=>({tag:'SYNTHETIC_MODEL_ONLY',current:copy(c),effectiveNow:now,claimantFenceEvidence:null,nativeAdmissionEvidence:{lineage:copy(m.registry.attachLineage),restoreJournal:copy(m.registry.restoreJournal),envelopeDigests:copy(m.registry.restoreJournal.adoptable)},debugContext:null,floorEvidence:{kind:'present',version:m.registry.version,digest:H(m.registry)}});
  const tuple=e=>({deliveryToken:e.deliveryToken,ingressSeq:e.ingressSeq,envelopeDigest:H(e.envelope)});
  const captureOp=e=>({kind:'CaptureTicketBoundIngress',entry:copy(e)}),adoptOp=ts=>({kind:'AdoptDurableTicketBoundIngress',restoreTicket:base.registry.restoreJournal.restoreTicket,tuples:copy(ts)});
  const accepted=(after,changed=true)=>({kind:'candidate-plan',changed,after:copy(after),requiredCoupling:changed?'transition':'none',reason:null});
  const denied=reason=>({kind:'denied',changed:false,after:null,requiredCoupling:'none',reason});
  const add=(name,before,operation,f,expected,action='plan')=>output.push({id:platform+'-explicit21-'+name,action,scope:s,before:copy(before),operation:copy(operation),syntheticFacts:copy(f),expected:copy(expected)});
  function captured(before,e,now=1000){const m=copy(before);m.inbox.records.push(copy(e.record));m.inbox.episodes.push(copy(e.episode));m.inbox.nextIngressSeq++;m.inbox.version++;m.inbox.timeFloor=Math.max(before.inbox.timeFloor,now);return m;}
  function adopted(before,ts,now=1000){const m=copy(before),q=m.registry.restoreJournal;let changed=false;for(const t of ts)if(!q.adoptable.some(x=>x.deliveryToken===t.deliveryToken)){q.adoptable.push({...copy(t),sourceState:'pending'});changed=true;}q.adoptable.sort((a,b)=>a.ingressSeq-b.ingressSeq);if(changed){m.registry.version++;m.inbox.projection={deepLinkRegistryVersion:m.registry.version,deepLinkRegistryDigest:H(m.registry),records:m.registry.records.map(x=>Object.fromEntries(['deliveryToken','ingressSeq','envelopeDigest','state'].map(k=>[k,x[k]])))};m.inbox.version++;m.inbox.timeFloor=Math.max(before.inbox.timeFloor,now);}return accepted(m,changed);}
  const i1=captured(base,entry),t2=tuple(entry.record),i2=adopted(i1,[t2]).after;
  add('capture-s0-i1-registry-exact',base,captureOp(entry),facts(base),accepted(i1));
  add('capture-typed-wrapper',base,captureOp(entry),facts(base),accepted(i1),'typed-internal');
  add('capture-clock-regression-uses-floor',base,captureOp(entry),facts(base,999),accepted(i1));
  add('adopt-real-i1-not-i0',i1,adoptOp([t2]),facts(i1),accepted(i2));
  add('adopt-typed-wrapper',i1,adoptOp([t2]),facts(i1),accepted(i2),'typed-internal');
  add('adopt-i0-entry-absent',base,adoptOp([t2]),facts(base),denied('RESTORE_PROOF_REQUIRED'));
  add('adopt-exact-repeat-no-counter-time-change',i2,adoptOp([t2]),facts(i2,1001),accepted(i2,false));
  const entry3=copy(entry),id3='00000003-1111-4111-8111-111111111111',ep3='00000067-1111-4111-8111-111111111111';
  for(const r of [entry3.record,entry3.record.envelope,entry3.episode]){r.deliveryToken=id3;r.ingressSeq=3;r.episodeId=ep3;}
  entry3.record.link='foundation-debug://session?url=https%3A%2F%2Fexample.com%2F3';entry3.record.envelope.linkDigest=hash(entry3.record.link);
  const i13=captured(i1,entry3),t3=tuple(entry3.record),both=adopted(i13,[t2,t3]);
  add('capture-second-with-unadopted-predecessor',i1,captureOp(entry3),facts(i1),accepted(i13));
  add('adopt-complete-two-entry-batch',i13,adoptOp([t2,t3]),facts(i13),both);
  add('adopt-omit-first-hole',i13,adoptOp([t3]),facts(i13),denied('RESTORE_PROOF_REQUIRED'));
  add('adopt-omit-last-eligible',i13,adoptOp([t2]),facts(i13),denied('RESTORE_PROOF_REQUIRED'));
  const i23=captured(i2,entry3);add('adopt-replay-plus-new-complete-batch',i23,adoptOp([t2,t3]),facts(i23),adopted(i23,[t2,t3]));
  add('adopt-replay-cannot-omit-new-pending',i23,adoptOp([t2]),facts(i23),denied('RESTORE_PROOF_REQUIRED'));
  const bad=(name,before,op,mutate,reason)=>{const b=copy(before),o=copy(op),f=facts(b);mutate(b,o,f);add(name,b,o,f,denied(reason));};
  for(const [name,before,op]of [['capture',base,captureOp(entry)],['adopt',i1,adoptOp([t2])]]){
   bad(name+'-proof-absent',before,op,(b,o,f)=>{f.nativeAdmissionEvidence=null;},'RESTORE_PROOF_REQUIRED');
   bad(name+'-proof-before-mismatch',before,op,(b,o,f)=>{f.nativeAdmissionEvidence.restoreJournal.restoreTicket='different';},'RESTORE_PROOF_REQUIRED');
   bad(name+'-proof-tuples-subset',before,op,(b,o,f)=>{f.nativeAdmissionEvidence.envelopeDigests=[];},'RESTORE_PROOF_REQUIRED');
   bad(name+'-current-boot-foreign',before,op,(b,o,f)=>{f.current.fence.bootId='foreign';},'STALE_CURRENT');
   bad(name+'-current-realm-foreign',before,op,(b,o,f)=>{f.current.fence.realmId='foreign';},'STALE_CURRENT');
   bad(name+'-current-same-account-other-generation',before,op,(b,o,f)=>{f.current.identity.generation++;f.current.fence.generation++;},'STALE_CURRENT');
   bad(name+'-current-account-foreign',before,op,(b,o,f)=>{f.current.identity.accountId='foreign';},'STALE_CURRENT');
   bad(name+'-floor-unknown',before,op,(b,o,f)=>{f.floorEvidence={kind:'unknown'};},'FLOOR_PROOF_REQUIRED');
   bad(name+'-floor-wrong-digest',before,op,(b,o,f)=>{f.floorEvidence.digest='0'.repeat(64);},'FLOOR_MISMATCH');
   bad(name+'-extra-op-key',before,op,(b,o,f)=>{o.approved=true;},'INVALID');
   bad(name+'-synthetic-tag-required',before,op,(b,o,f)=>{f.tag='NATIVE';},'INVALID');
   const closed=old('commit-first').expected.after;add(name+'-closed-committed',closed,op,facts(closed),denied('REPLAY'));
   const retired=old('retire-pending').expected.after;add(name+'-closed-retired',retired,op,facts(retired),denied('REPLAY'));
  }
  bad('capture-duplicate-token',i1,captureOp(entry3),(b,o)=>{o.entry.record.deliveryToken=t2.deliveryToken;o.entry.record.envelope.deliveryToken=t2.deliveryToken;o.entry.episode.deliveryToken=t2.deliveryToken;},'REPLAY');
  bad('capture-duplicate-episode',i1,captureOp(entry3),(b,o)=>{const id=entry.record.episodeId;o.entry.record.episodeId=id;o.entry.record.envelope.episodeId=id;o.entry.episode.episodeId=id;},'REPLAY');
  bad('capture-nonpending-source',base,captureOp(entry),(b,o)=>{o.entry.record.source={kind:'identity',identity:copy(c.identity)};o.entry.record.envelope.source=copy(o.entry.record.source);},'RESTORE_PROOF_REQUIRED');
  bad('capture-wrong-ticket-source',base,captureOp(entry),(b,o)=>{o.entry.record.source.ticket='foreign';o.entry.record.envelope.source.ticket='foreign';},'RESTORE_PROOF_REQUIRED');
  bad('capture-next-sequence-mismatch',base,captureOp(entry),(b,o)=>{o.entry.record.ingressSeq++;o.entry.record.envelope.ingressSeq++;o.entry.episode.ingressSeq++;},'INVALID');
  bad('capture-null-envelope',base,captureOp(entry),(b,o)=>{o.entry.record.envelope=null;},'INVALID');
  bad('capture-expired-at-capture',base,captureOp(entry),(b,o,f)=>{f.effectiveNow=10000;o.entry.record.receivedAt=10000;o.entry.record.envelope.receivedAt=10000;},'INVALID');
  bad('capture-inbox-version-max',base,captureOp(entry),(b,o,f)=>{b.inbox.version=MAX;},'CAPACITY');
  bad('capture-seq-exhausted',base,captureOp(entry),(b,o,f)=>{b.inbox.nextIngressSeq=MAX;o.entry.record.ingressSeq=MAX;o.entry.record.envelope.ingressSeq=MAX;o.entry.episode.ingressSeq=MAX;},'CAPACITY');
  bad('adopt-empty-request',i1,adoptOp([]),()=>{},'INVALID');
  bad('adopt-duplicates',i1,adoptOp([t2,t2]),()=>{},'INVALID');
  bad('adopt-unsorted',i13,adoptOp([t3,t2]),()=>{},'INVALID');
  bad('adopt-wrong-request-ticket',i1,adoptOp([t2]),(b,o)=>{o.restoreTicket='foreign';},'RESTORE_PROOF_REQUIRED');
  bad('adopt-wrong-envelope-hash',i1,adoptOp([t2]),(b,o)=>{o.tuples[0].envelopeDigest='1'.repeat(64);},'RESTORE_PROOF_REQUIRED');
  bad('adopt-wrong-sequence',i1,adoptOp([t2]),(b,o)=>{o.tuples[0].ingressSeq++;},'RESTORE_PROOF_REQUIRED');
  bad('adopt-unknown-tuple-key',i1,adoptOp([t2]),(b,o)=>{o.tuples[0].sourceState='pending';},'INVALID');
  bad('adopt-expired-entry',i1,adoptOp([t2]),(b,o,f)=>{f.effectiveNow=10000;},'EXPIRED');
  bad('adopt-registry-version-max',i1,adoptOp([t2]),(b,o,f)=>{b.registry.version=MAX;f.floorEvidence.version=MAX;f.floorEvidence.digest=H(b.registry);},'CAPACITY');
  bad('adopt-inbox-version-max',i1,adoptOp([t2]),(b,o,f)=>{b.inbox.version=MAX;},'CAPACITY');
  // A different same-T durable entry cannot be smuggled into the union by implicit inclusion.
  const foreign=copy(i13);foreign.inbox.records[2].source.ticket='foreign';foreign.inbox.records[2].envelope.source.ticket='foreign';
  add('adopt-foreign-ticket-is-not-eligible-hole',foreign,adoptOp([t2]),facts(foreign),adopted(foreign,[t2]));
  add('adopt-request-foreign-ticket-denied',foreign,adoptOp([t3]),facts(foreign),denied('RESTORE_PROOF_REQUIRED'));
  // Positive no-change at exhausted counters: replay does not increment or touch time.
  const maxReplay=copy(i2);maxReplay.registry.version=MAX;maxReplay.inbox.version=MAX;maxReplay.inbox.projection.deepLinkRegistryVersion=MAX;maxReplay.inbox.projection.deepLinkRegistryDigest=H(maxReplay.registry);
  add('adopt-idempotent-max-counters',maxReplay,adoptOp([t2]),facts(maxReplay,1001),accepted(maxReplay,false));
  for(const fixture of output.filter(x=>x.scope.platform===platform&&x.action==='plan'&&x.expected.kind==='candidate-plan')){
   for(const [part,action]of [['registry','successor-registry'],['inbox','successor-projection']]){
    const prefix={scope:s,before:copy(fixture.before),operation:copy(fixture.operation),syntheticFacts:copy(fixture.syntheticFacts)};
    output.push({...copy(prefix),id:fixture.id+'-'+action+'-exact',action,candidate:copy(fixture.expected.after[part]),accept:true});
    const wrong=copy(fixture.expected.after[part]);wrong.version=wrong.version===MAX?MAX-1:wrong.version+1;output.push({...copy(prefix),id:fixture.id+'-'+action+'-wrong-version',action,candidate:wrong,accept:false});
   }
  }
 }
 return output;
}
