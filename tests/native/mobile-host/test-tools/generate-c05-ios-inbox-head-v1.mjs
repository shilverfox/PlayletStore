/** Independent public synthetic structural oracle. Imports no native parser. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { maximumLedger } from './c05-ios-inbox-prepared-reference.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const app='com.foundation.ios.head.synthetic',installation='11111111-1111-4111-8111-111111111111',tx='22222222-2222-4222-8222-222222222222';
const descriptor={appId:app,formatVersion:1,inboxInstallation:installation,keyPolicyVersion:1,platform:'ios',purpose:'native-deep-link-inbox-bootstrap-v1'};
const base='foundation.c05.inbox.v1.'+hash(Buffer.from(app));
const genesis='1'.repeat(64),binding='2'.repeat(64),next='3'.repeat(64);
const suffix=[`intent.${installation}.${hash(Buffer.from(JSON.stringify(descriptor)))}`,`aes.${installation}`,`auth.${installation}`,`bound.${binding}`,`complete.${binding}`,`head-intent.${installation}.${genesis}`,`head-ready.${genesis}`,`head.${installation}.1.${genesis}.${installation}`,`head.${installation}.2.${next}.${tx}`];
const vectors=[];
for(let mask=0;mask<512;mask++){
 const bits=Array.from({length:9},(_,i)=>Boolean(mask&(1<<i))),[intent,aes,auth,bound,complete,hi,ready,h1,h2]=bits;
 let ok=true;
 const scoped=intent||aes||auth||hi||h1||h2;
 if(!scoped)ok=!(bound||complete||ready);
 else {ok=intent;if(bound||complete)ok&&=aes&&auth&&bound;if(hi||ready||h1||h2){ok&&=complete&&hi;if(ready)ok&&=h1||h2;else ok&&=!h2;}}
 vectors.push({id:`namespace-subset-${mask}`,suffix:suffix.filter((_,i)=>bits[i]),accepted:Boolean(ok)});
}
const full=[...suffix.slice(0,8)];
const tamperedInstallation=(installation[0]==='A'?'B':'A')+installation.slice(1);
assert.notEqual(tamperedInstallation,installation);
const malformed=['head.'+installation+'.0.'+genesis+'.'+installation,'head.'+installation+'.01.'+genesis+'.'+installation,'head.'+installation+'.9007199254740992.'+genesis+'.'+installation,'head.'+installation+'.18446744073709551615.'+genesis+'.'+installation,'head.'+installation+'.1.'+'A'.repeat(64)+'.'+installation,'head.'+installation+'.1.'+genesis+'.'+tamperedInstallation,`head.${installation}.1.${genesis}.${installation}.trailing`,'head-ready.'+next,'head-intent.'+installation+'.'+next,'intent.'+installation+'.'+next,'other.future-role','head..1.'+genesis+'.'+installation];
for(let i=0;i<malformed.length;i++){
 const v=[...full];const r=malformed[i].split('.')[0];const at=v.findIndex(x=>x.startsWith(r+'.'));if(at>=0)v.splice(at,1);v.push(malformed[i]);vectors.push({id:`namespace-malformed-${i}`,suffix:v,accepted:false});
}
// Additional legal maximum and forbidden adjacency/same-version heads.
for(const [id,heads,accepted]of [
 ['max-single',[`head.${installation}.9007199254740991.${next}.${tx}`],true],
 ['max-adjacent',[`head.${installation}.9007199254740990.${genesis}.${tx}`,`head.${installation}.9007199254740991.${next}.${tx}`],true],
 ['nonadjacent',[suffix[7],`head.${installation}.3.${next}.${tx}`],false],
 ['same-version',[suffix[7],`head.${installation}.1.${next}.${tx}`],false],
 ['third-head',[suffix[7],suffix[8],`head.${installation}.3.${next}.${tx}`],false],
 ['ready-zero',[],false],
])vectors.push({id:'namespace-'+id,suffix:[...suffix.slice(0,7),...heads],accepted});
const maxScope={appId:'a'.repeat(256),inboxInstallation:installation,platform:'ios'};
const out={formatVersion:1,note:'Synthetic oracle; no authorization or Keychain provenance.',app,base,vectors,maximum:[maximumLedger(524288,maxScope,2),maximumLedger(524288,maxScope,3)]};
const bytes=JSON.stringify(out,null,2)+'\n';if(process.argv[2])writeFileSync(process.argv[2],bytes);else process.stdout.write(bytes);
