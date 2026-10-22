/** Independent state/space oracle. Does not import native code or its runner. */
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
export function classify(s){
  if(s.head==='none'||s.active==='missing'||s.active==='alien')return 'reject';
  if(s.wal==='bad')return 'reject';
  if(s.wal==='none'){
    if(s.at!=='none'||!((s.head==='B'&&s.active==='B')||(s.head==='C'&&s.active==='C')))return 'reject';
    return s.pt==='none'?'stable':'discardedUnprepared';
  }
  if(s.pt!=='none')return 'reject';
  if(s.head==='B'&&(s.active!=='B'||s.at!=='none'))return 'reject';
  return 'committed';
}
export function buildVectors(){const states=[];for(const head of ['B','BC','C','none'])for(const active of ['B','C','alien','missing'])for(const wal of ['none','W','bad'])for(const pt of ['none','zero','full'])for(const at of ['none','zero','exact','garbage']){const s={head,active,wal,pt,at};states.push({...s,id:[head,active,wal,pt,at].join('/'),expected:classify(s)})}return {formatVersion:1,nativeImports:false,states,bytes:{ledger:524288,active:524326,prepared:1049114,candidatePeak:2097802,minimumAvailable:1638976},note:'Explicit model of ordinary application file rollback while protected OS key state is retained; not hardware/ART execution.'}}
export const fixture=path.join(path.dirname(fileURLToPath(import.meta.url)),'fixtures/c05-inbox-journal-v1-vectors.json');
if(process.argv[1]===fileURLToPath(import.meta.url)){const bytes=JSON.stringify(buildVectors(),null,2)+'\n';if(process.argv.includes('--check')){if(readFileSync(fixture,'utf8')!==bytes)throw Error('journal golden mismatch')}else writeFileSync(fixture,bytes);console.log(JSON.stringify({states:buildVectors().states.length,nativeImports:false}))}
