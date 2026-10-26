/** Public synthetic independent iOS protocol reference (platform byte2; Android1 refused). Imports no native source,
 * runner, or prepared implementation. Fixed nonce exists only in this oracle. */
import { createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const MAX_SAFE = 9007199254740991;
export const KEY = Buffer.from(Array.from({length:32}, (_,i)=>i));
export const BASE_SCOPE = {appId:'com.foundation.prepared.synthetic',inboxInstallation:'11111111-1111-4111-8111-111111111111',platform:'ios'};
export const TX = '33333333-3333-4333-8333-333333333333';
export const sha = b => createHash('sha256').update(b).digest('hex');
const requireThat=(ok,why)=>{if(!ok)throw Error(why)};
const clone = v => structuredClone(v);
export function canonical(v) {
  if(v===null)return 'null'; if(typeof v==='string')return JSON.stringify(v);
  if(typeof v==='boolean')return String(v);
  if(typeof v==='number'){requireThat(Number.isSafeInteger(v)&&v>=0,'unsafe reference number');return String(v)}
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  requireThat(v&&typeof v==='object','reference value');
  return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
}
const u16=n=>{const b=Buffer.alloc(2);b.writeUInt16BE(n);return b};
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b};
const u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));return b};
export function aad(scope,header,prepared=true,overrides={}) {
 const prefix=overrides.prefix??(prepared?'foundation-deeplink-inbox-prepare-aead-v1':'foundation-deeplink-inbox-aead-v1');
 const purpose=overrides.purpose??(prepared?'native-deep-link-inbox-prepare-v1':'native-deep-link-inbox-active-v1');
 return Buffer.concat([Buffer.from(prefix+'\0','ascii'),header,...[scope.appId,scope.inboxInstallation,scope.platform,purpose].flatMap(s=>{const b=Buffer.from(s,'ascii');return [u32(b.length),b]})]);
}
let ordinal=0;
function encrypt(clear,scope,prepared,key=KEY,override={}) {
 const h=Buffer.alloc(10);h.write(prepared?'FDIP':'FDIB');h[4]=1;h[5]=1;h.writeUInt32BE(clear.length+28,6);
 const n=Buffer.alloc(12);n.writeUInt32BE(++ordinal,8);
 const c=createCipheriv('aes-256-gcm',key,n);c.setAAD(aad(scope,h,prepared,override));
 return Buffer.concat([h,n,c.update(clear),c.final(),c.getAuthTag()]);
}
export function active(ledger,scope=BASE_SCOPE,key=KEY){return encrypt(Buffer.isBuffer(ledger)?ledger:Buffer.from(canonical(ledger)),scope,false,key)}
export function prepared(clear,scope=BASE_SCOPE,override={}){return encrypt(clear,scope,true,KEY,override)}
export function body(scope,transactionId,beforeVersion,afterVersion,before,candidate) {
 const app=Buffer.from(scope.appId,'ascii');
 return Buffer.concat([Buffer.from('FDPT'),Buffer.from([1]),u16(app.length),app,Buffer.from(scope.inboxInstallation,'ascii'),Buffer.from([2]),Buffer.from(transactionId,'ascii'),u64(beforeVersion),Buffer.from(sha(before),'hex'),u64(afterVersion),Buffer.from(sha(candidate),'hex'),u32(before.length),before,u32(candidate.length),candidate]);
}
export function empty(scope=BASE_SCOPE,version=1){return {formatVersion:1,purpose:'native-deep-link-ingress-v1',...scope,version,nextIngressSeq:1,timeFloor:2000,records:[],episodes:[]}}
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
export function appendRecord(l,index=1) {
 const r={deliveryToken:uuid(index),ingressSeq:index,receivedAt:2000,expiresAt:60000,captureBootId:'synthetic-boot',source:{kind:'fresh-unbound'},episodeId:uuid(index+1000),link:'foundation-debug://session?url='+encodeURIComponent('https://example.com/path'),state:{kind:'pending'}};
 l.records.push(r);l.episodes.push({episodeId:r.episodeId,deliveryToken:r.deliveryToken,ingressSeq:index,expiresAt:r.expiresAt});l.nextIngressSeq=index+1;return r;
}
/** Exact real ledger size by extending valid URL path tails, never padding an
 * opaque frame/plaintext. Every link remains within16384 UTF8 bytes;32 pending. */
export function maximumLedger(target=524288,scope={...BASE_SCOPE,appId:'a'.repeat(256)},version=1) {
 const l=empty(scope,version);for(let i=1;i<=32;i++)appendRecord(l,i);
 let left=target-Buffer.byteLength(canonical(l));requireThat(left>=0,'size baseline');
 for(const r of l.records){const n=Math.min(left,16384-Buffer.byteLength(r.link));r.link+='a'.repeat(n);left-=n}
 requireThat(left===0&&Buffer.byteLength(canonical(l))===target,'real ledger exact target');
 requireThat(l.records.every(r=>Buffer.byteLength(r.link)<=16384&&new URL(decodeURIComponent(r.link.split('url=')[1])).host==='example.com'),'real link profile');return l;
}
function decrypt(raw,scope,preparedRole,key=KEY) {
 requireThat(raw.length>=39&&raw.toString('ascii',0,4)===(preparedRole?'FDIP':'FDIB')&&raw[4]===1&&raw[5]===1&&raw.readUInt32BE(6)===raw.length-10,'frame structure');
 const d=createDecipheriv('aes-256-gcm',key,raw.subarray(10,22));d.setAAD(aad(scope,raw.subarray(0,10),preparedRole));d.setAuthTag(raw.subarray(-16));return Buffer.concat([d.update(raw.subarray(22,-16)),d.final()]);
}
export function activeOpen(raw,scope,key=KEY){const bytes=decrypt(raw,scope,false,key);const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);const v=JSON.parse(text);requireThat(Buffer.from(canonical(v)).equals(bytes),'active exact canonical');return {bytes,ledger:v}}
export function parseBody(raw,scope) {
 let p=0;const take=n=>{requireThat(Number.isInteger(n)&&n>=0&&p+n<=raw.length,'body bounds');const b=raw.subarray(p,p+n);p+=n;return b};
 const ascii=n=>{const b=take(n);requireThat(b.every(c=>c<128),'body ascii');return b.toString('ascii')};
 requireThat(ascii(4)==='FDPT'&&take(1)[0]===1,'body magic/format');const al=take(2).readUInt16BE();requireThat(al>=1&&al<=256,'app length');const app=ascii(al);const install=ascii(36);requireThat(take(1)[0]===2&&app===scope.appId&&install===scope.inboxInstallation&&scope.platform==='ios','body scope');
 const tx=ascii(36);requireThat(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(tx),'tx');
 const bv=take(8).readBigUInt64BE(),bh=take(32).toString('hex'),av=take(8).readBigUInt64BE();requireThat(bv>=1n&&bv<BigInt(MAX_SAFE)&&av===bv+1n,'versions');
 const ah=take(32).toString('hex');const before=take(take(4).readUInt32BE()),candidate=take(take(4).readUInt32BE());requireThat(p===raw.length&&sha(before)===bh&&sha(candidate)===ah,'exact body hashes');
 return {transactionId:tx,beforeVersion:Number(bv),afterVersion:Number(av),before,candidate};
}
export function openPrepared(raw,scope,key=KEY) {
 const plain=decrypt(raw,scope,true,key),b=parseBody(plain,scope),a=activeOpen(b.before,scope,key),c=activeOpen(b.candidate,scope,key);
 requireThat(a.ledger.version===b.beforeVersion&&c.ledger.version===b.afterVersion,'ledger versions');
 return {...b,plain,beforePlain:a.bytes,candidatePlain:c.bytes,beforeLedger:a.ledger,candidateLedger:c.ledger};
}
export function buildVectors() {
 ordinal=0;const positives=[],negatives=[];
 function pair(id,b,a,scope=BASE_SCOPE){const before=active(b,scope),after=active(a,scope),clear=body(scope,TX,b.version,a.version,before,after),frame=prepared(clear,scope);const v={id,scope,transactionId:TX,frameBase64:frame.toString('base64'),plainBase64:clear.toString('base64'),frameSha256:sha(frame),plainBytes:clear.length,beforeBytes:before.length,candidateBytes:after.length,beforePlainSha256:sha(Buffer.from(canonical(b))),candidatePlainSha256:sha(Buffer.from(canonical(a))),beforeVersion:b.version,afterVersion:a.version,records:a.records.length};positives.push(v);return {v,clear,frame,before,after}}
 const base=pair('empty-version-bump',empty(),empty(BASE_SCOPE,2));
 {const b=empty(),a=empty(BASE_SCOPE,2);appendRecord(a);pair('append-fresh-ingress',b,a)}
 {const b=empty();appendRecord(b);const a=clone(b);a.version=2;a.timeFloor=3000;a.records[0].state={kind:'retired',at:3000};pair('pending-to-terminal',b,a)}
 {const b=empty();appendRecord(b);b.timeFloor=60000;b.records[0].state={kind:'expired',at:60000};const a=empty(BASE_SCOPE,2);a.nextIngressSeq=b.nextIngressSeq;a.timeFloor=60000;pair('prune-expired-terminal',b,a)}
 pair('safe-version-maxima',empty(BASE_SCOPE,MAX_SAFE-1),empty(BASE_SCOPE,MAX_SAFE));
 {const s={...BASE_SCOPE,appId:'a'.repeat(256)};pair('maximum-app',empty(s),empty(s,2),s)}
 const maxScope={...BASE_SCOPE,appId:'a'.repeat(256)},max=pair('real-exact-maximum-dual-ledger',maximumLedger(524288,maxScope,1),maximumLedger(524288,maxScope,2),maxScope);
 requireThat(max.clear.length===1049076&&max.frame.length===1049114,'exact prepared max');
 const add=(id,clear,error='E_INVALID_REQUEST',scope=BASE_SCOPE,override={})=>{const f=prepared(clear,scope,override);negatives.push({id,scope,error,frameBase64:f.toString('base64'),frameSha256:sha(f),plainBytes:clear.length})};
 const mutate=(id,work,error='E_INVALID_REQUEST')=>{const b=Buffer.from(base.clear);work(b);add(id,b,error)};
 const A=Buffer.byteLength(BASE_SCOPE.appId),off={appLength:5,app:7,install:7+A,platform:43+A,tx:44+A,beforeVersion:80+A,beforeHash:88+A,afterVersion:120+A,afterHash:128+A,beforeLength:160+A,before:164+A};off.afterLength=off.before+base.before.length;off.after=off.afterLength+4;
 for(let k=0;k<4;k++)mutate('body-magic-'+k,b=>b[k]^=255);
 mutate('body-format',b=>b[4]=2);mutate('app-zero',b=>b.writeUInt16BE(0,off.appLength));mutate('app-over256',b=>b.writeUInt16BE(257,off.appLength));mutate('app-nonascii',b=>b[off.app]=255);mutate('body-valid-wrong-app',b=>b[off.app]=100);mutate('install-invalid',b=>b[off.install]=65);mutate('body-valid-wrong-install',b=>b[off.install]=50);mutate('platform-foreign',b=>b[off.platform]=1);mutate('tx-noncanonical',b=>b[off.tx]=65);
 for(const [name,offset,value]of [['before-zero',off.beforeVersion,0n],['before-safe-plus1',off.beforeVersion,BigInt(MAX_SAFE)+1n],['before-u64-highbit',off.beforeVersion,0xffffffffffffffffn],['after-zero',off.afterVersion,0n],['after-not-successor',off.afterVersion,3n],['after-safe-plus1',off.afterVersion,BigInt(MAX_SAFE)+1n]])mutate(name,b=>b.writeBigUInt64BE(value,offset));
 mutate('before-hash',b=>b[off.beforeHash]^=1);mutate('candidate-hash',b=>b[off.afterHash]^=1);
 for(const [name,offset,value]of [['before-length-zero',off.beforeLength,0],['before-length-u32-max',off.beforeLength,0xffffffff],['candidate-length-zero',off.afterLength,0],['candidate-length-u32-max',off.afterLength,0xffffffff]])mutate(name,b=>b.writeUInt32BE(value,offset),value>524326?'E_INBOX_CAPACITY':'E_INVALID_REQUEST');
 add('body-trailing',Buffer.concat([base.clear,Buffer.from([0])]));add('body-truncated',base.clear.subarray(0,-1));
 for(const [name,index,what,error]of [['before-active-magic',0,0,'E_INVALID_REQUEST'],['before-active-role',5,2,'E_INVALID_REQUEST'],['before-active-tag',base.before.length-1,null,'E_INBOX_AUTHENTICATION']]){const b=Buffer.from(base.before);if(what===null)b[index]^=1;else b[index]=what;add(name,body(BASE_SCOPE,TX,1,2,b,base.after),error)}
 {const b=Buffer.from(base.after);b[b.length-1]^=1;add('candidate-active-tag',body(BASE_SCOPE,TX,1,2,base.before,b),'E_INBOX_AUTHENTICATION')}
 {const foreign=active(empty(BASE_SCOPE,2),BASE_SCOPE,Buffer.alloc(32,99));add('candidate-other-key',body(BASE_SCOPE,TX,1,2,base.before,foreign),'E_INBOX_AUTHENTICATION')}
 for(const [id,change]of [['time-regression',(b,a)=>{a.timeFloor=0}],['next-regression',(b,a)=>{appendRecord(b);b.records[0].state={kind:'retired',at:2000};a.nextIngressSeq=1;a.timeFloor=60000}],['remove-pending',(b,a)=>{appendRecord(b);a.nextIngressSeq=2}],['change-immutable-link',(b,a)=>{appendRecord(b);Object.assign(a,clone(b));a.version=2;a.records[0].link+='changed'}],['change-terminal',(b,a)=>{appendRecord(b);b.records[0].state={kind:'retired',at:2000};Object.assign(a,clone(b));a.version=2;a.records[0].state={kind:'rejected',at:2000}}]]){const b=empty(),a=empty(BASE_SCOPE,2);change(b,a);add('successor-'+id,body(BASE_SCOPE,TX,b.version,a.version,active(b),active(a)))}
 {const c=active(empty(BASE_SCOPE,3));add('metadata-ledger-version-disagreement',body(BASE_SCOPE,TX,1,2,base.before,c))}
 add('metadata-shift-both-valid-successor-frames',body(BASE_SCOPE,TX,2,3,base.before,base.after));
 add('wrong-prepare-prefix',base.clear,'E_INBOX_AUTHENTICATION',BASE_SCOPE,{prefix:'foundation-deeplink-inbox-aead-v1'});add('wrong-prepare-purpose',base.clear,'E_INBOX_AUTHENTICATION',BASE_SCOPE,{purpose:'native-deep-link-inbox-active-v1'});
 {const c=active(maximumLedger(524289,maxScope,2),maxScope),b=body(maxScope,TX,1,2,max.before,c);requireThat(b.length===1049077,'max-plus1 real structure');add('real-ledger-maximum-plus1',b,'E_INBOX_CAPACITY',maxScope)}
 return {formatVersion:1,publicSyntheticKeyOnly:true,keyHex:KEY.toString('hex'),protocol:{preparedMagic:'FDIP',bodyMagic:'FDPT',format:1,role:1,purpose:'native-deep-link-inbox-prepare-v1',prefix:'foundation-deeplink-inbox-prepare-aead-v1',fixedBodyBytes:168,maximumPlainBytes:1049076,maximumFrameBytes:1049114},baseBodyOffsets:off,positives,negatives};
}
const DEST=path.join(import.meta.dirname,'c05-ios-inbox-prepared-v1.json');
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const v=buildVectors(),bytes=JSON.stringify(v,null,2)+'\n';if(process.argv.includes('--check'))requireThat(readFileSync(DEST,'utf8')===bytes,'golden differs');else writeFileSync(DEST,bytes);
 console.log(JSON.stringify({positive:v.positives.length,negative:v.negatives.length,goldenSha256:sha(Buffer.from(bytes)),realMaximumPreparedBytes:1049114,maximumBothLedgerBytes:524288,referenceImportsNativeImplementation:false}));
}
