const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const parser=require('@babel/parser');
const root=path.join(__dirname,'..');
const maps={}; const definitions={}; const reports={};
for(const name of ['base','a','b']){
 maps[name]=JSON.parse(fs.readFileSync(path.join(root,'.module-build',`${name}.json`),'utf8'));
 const file=path.join(root,'harmony/entry/src/main/resources/rawfile/modules',`${name}.bundle.js`);
 const text=fs.readFileSync(file,'utf8');
 const ast=parser.parse(text,{sourceType:'script'});
 const ids=[];const references=[];
 for(const statement of ast.program.body){
  const expr=statement.expression;
  if(expr?.type==='CallExpression'&&expr.callee?.name==='__d'){
   ids.push(expr.arguments[1].value);
   const deps=expr.arguments[2];
   if(deps?.type==='ArrayExpression') for(const d of deps.elements) if(d?.type==='StringLiteral'||d?.type==='NumericLiteral') references.push(d.value);
  }
 }
 assert(ids.length>0,`${name} has no Metro definitions`);
 assert.equal(new Set(ids).size,ids.length,`${name} duplicates module IDs`);
 definitions[name]={ids,references};
 reports[name]={bytes:Buffer.byteLength(text),sha256:crypto.createHash('sha256').update(text).digest('hex'),definitions:ids.length,paths:Object.keys(maps[name])};
 if(name!=='base'){
  assert(Object.keys(maps[name]).every(p=>!Object.hasOwn(maps.base,p)),`${name} duplicates base paths`);
  assert(!/\b__d\s*=|\.__d\s*=/.test(text),`${name} replaces Metro runtime`);
  assert(Object.keys(maps[name]).every(p=>!p.includes('node_modules/react/')&&!p.includes('node_modules/@react-native-oh/react-native-harmony/')),`${name} repeats React/RN`);
 }
}
const all=new Set(Object.values(definitions).flatMap(d=>d.ids));
assert.equal(all.size,Object.values(definitions).reduce((s,d)=>s+d.ids.length,0),'Cross-bundle duplicate IDs');
for(const [name,d] of Object.entries(definitions)) for(const ref of d.references) assert(all.has(ref),`${name} unresolved module ${ref}`);
const base=new Set(definitions.base.ids);
for(const name of ['a','b']) assert(definitions[name].references.some(r=>base.has(r)),`${name} not referencing shared base`);
fs.writeFileSync(path.join(root,'.module-build/report.json'),JSON.stringify({verification:'static-bundle-graph-only',deviceRun:false,bundles:reports},null,2));
console.log(JSON.stringify({verification:'static-bundle-graph-only',deviceRun:false,bundles:Object.fromEntries(Object.entries(reports).map(([k,v])=>[k,{bytes:v.bytes,definitions:v.definitions}]))},null,2));
