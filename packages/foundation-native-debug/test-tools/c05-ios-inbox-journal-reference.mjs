/** Independent finite recovery relation. No native implementation imports. */
import {writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
export function classify(s){
  if(s.wal==='absent'){
    if(s.activeTemp!=='absent')return 'reject';
    if(!((s.head==='before'&&s.active==='before')||(s.head==='after'&&s.active==='after')))return 'reject';
    return s.prepareTemp==='absent'?'stable':'discardedUnprepared';
  }
  if(s.wal!=='exact'||s.prepareTemp!=='absent')return 'reject';
  if(s.head==='before')return s.active==='before'&&s.activeTemp==='absent'?'committed':'reject';
  if(['pair','after'].includes(s.head)&&['before','after'].includes(s.active))return 'committed';
  return 'reject';
}
export function matrix(){let rows=[];for(const head of ['before','pair','after','wrong','third','missing'])for(const active of ['before','after','wrong','absent'])for(const wal of ['absent','exact','invalid'])for(const prepareTemp of ['absent','bounded'])for(const activeTemp of ['absent','empty','partial','candidate']){let s={head,active,wal,prepareTemp,activeTemp};rows.push({...s,expected:classify(s)});}return {format:1,semantics:'private-design-relation-not-authority',cases:rows};}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){if(process.argv.length!==3)throw new Error('output required');writeFileSync(process.argv[2],JSON.stringify(matrix(),null,2)+'\n');}
