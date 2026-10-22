/** Independent schema/state reference, no imports of native/runner/provider. */
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const sha=s=>createHash('sha256').update(s).digest('hex');
const app='com.foundation.synthetic.head',installation='00000000-0000-4000-8000-000000000001',h='1'.repeat(64),next='2'.repeat(64),tx='00000000-0000-4000-8000-000000000002';
const descriptor=JSON.stringify({appId:app,formatVersion:1,inboxInstallation:installation,keyPolicyVersion:1,platform:'android',purpose:'native-deep-link-inbox-bootstrap-v1'});
const base='foundation.c05.inbox.v1.'+sha(app);
export function classifyMask(mask){
 const b=Array.from({length:9},(_,i)=>Boolean(mask&(1<<i)));const [intent,aes,auth,bound,complete,hi,hr,head1,head2]=b;
 const anyScope=intent||aes||auth||hi||head1||head2;
 if(!anyScope&&(bound||complete||hr))return 'BLOCKED';
 if(anyScope&&!intent)return 'BLOCKED';
 if((bound||complete)&&!(aes&&auth&&bound))return 'BLOCKED';
 if(complete&&!bound)return 'BLOCKED';
 if(hi||hr||head1||head2){
  if(!(complete&&hi))return 'BLOCKED';
  if(hr){if(!(head1||head2))return 'BLOCKED';return head1&&head2?'READY_PAIR':'READY_SINGLE'}
  if(head2)return 'BLOCKED';return head1?'SEED_HEAD':'SEED_INTENT';
 }
 return 'UNSEEDED';
}
export function buildVectors(){
 const aliases=[`${base}.intent.${installation}.${sha(descriptor)}`,`${base}.aes.${installation}`,`${base}.auth.${installation}`,`${base}.bound.${'3'.repeat(64)}`,`${base}.complete.${'3'.repeat(64)}`,`${base}.head-intent.${installation}.${h}`,`${base}.head-ready.${h}`,`${base}.head.${installation}.1.${h}.${installation}`,`${base}.head.${installation}.2.${next}.${tx}`];
 const masks=Array.from({length:512},(_,mask)=>({mask,expected:classifyMask(mask)}));
 const invalidSuffixes=['','x','.head','..head','.unknown.x',`.head.${installation}.0.${next}.${tx}`,`.head.${installation}.01.${next}.${tx}`,`.head.${installation}.9007199254740992.${next}.${tx}`,`.head.${installation}.1e0.${next}.${tx}`,`.head.${installation}.1.0.${next}.${tx}`,`.head.${installation}.2.${next}.${tx}.extra`,`.head.${installation}.2.${next.toUpperCase().replace('2','A')}.${tx}`,`.head-intent.${installation}.${'A'.repeat(64)}`,`.head-ready.${'4'.repeat(64)}`,`.head.${installation}.4.${next}.${tx}`,`.head.${installation}.1.${'4'.repeat(64)}.${installation}`,`.head.${installation}.2.${next}.BAD`,`.head.00000000-0000-4000-8000-000000000009.2.${next}.${tx}`];
 return {formatVersion:1,note:'Independent alias grammar/mask oracle; synthetic public tuples, not OS trust or an implementation result.',scope:{appId:app,inboxInstallation:installation,platform:'android'},aliases,masks,invalidSuffixes,headMaxAlias:base+`.head.${installation}.9007199254740991.${next}.${tx}`,quota:{global:4096,unrelatedFresh:4087,base:5,anchors:2,heads:2,ownPeak:9,stable:8,maxAliasBytes:249,maxOwnTextBytes:1641},bytePeaks:{active:524326,prepared:1049114,marker:36,prepareTemp:1573476,activeTemp:2097802,fourLeaves:3146916,root:4194304},sourceImportsNative:false};
}
export const fixture=path.join(path.dirname(fileURLToPath(import.meta.url)),'fixtures/c05-inbox-head-v1-vectors.json');
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const raw=JSON.stringify(buildVectors(),null,2)+'\n';
 if(process.argv.includes('--check')){if(readFileSync(fixture,'utf8')!==raw)throw Error('golden mismatch')}else writeFileSync(fixture,raw);
 console.log(JSON.stringify({masks:512,negativeSuffixes:buildVectors().invalidSuffixes.length,sha256:sha(raw),nativeImports:false}));
}
