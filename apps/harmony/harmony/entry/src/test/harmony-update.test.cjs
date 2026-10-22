const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const {stripTypeScriptTypes}=require('node:module');
const source=fs.readFileSync(path.join(__dirname,'../main/ets/foundation/HarmonyBundlePlan.ets'),'utf8');
const m={exports:{}};new Function('module','exports',stripTypeScriptTypes(source).replace(/^export /gm,'')+'\nmodule.exports={validateLocalPlan};')(m,m.exports);
const plan={namespace:'debug/session/demo_a',artifactId:'sha256:'+'a'.repeat(64),directory:'installed/debug/session/demo_a/'+'a'.repeat(64),bundleFormat:'metro-js',expiresAt:Date.now()+60000,launchGeneration:4,runtimeId:'r',basePackageFingerprint:'f',scripts:[{path:'base.bundle.js',size:100,sha256:'b'.repeat(64)},{path:'a.bundle.js',size:10,sha256:'c'.repeat(64)},{path:'b.bundle.js',size:10,sha256:'d'.repeat(64)}]};
plan.files=plan.scripts.map(item=>({...item}));
m.exports.validateLocalPlan(plan);
for(const change of [{expiresAt:Date.now()-1},{launchGeneration:0},{namespace:'release/demo_a'},{namespace:'debug/../demo_a'},{directory:'installed/debug/other/demo_a/'+'a'.repeat(64)},{bundleFormat:'repack-federation-js'},{scripts:[{...plan.scripts[0],path:'../base.js'}]},{scripts:[plan.scripts[0],plan.scripts[0]]},{artifactId:'sha256:broken'}]) assert.throws(()=>m.exports.validateLocalPlan({...plan,...change}));
(async()=>{
 const adapter=await import('../main/js/HarmonyAdapters.ts');
 const manifest={schemaVersion:1,moduleId:'demo_a',platform:'harmony',bundleFormat:'metro-js',artifactId:plan.artifactId,files:plan.scripts,runtimeId:'r',basePackageFingerprint:'f'};
 const actual=adapter.selectionToLocalPlan(plan.namespace,manifest,['base.bundle.js','a.bundle.js','b.bundle.js'],plan.expiresAt,plan.launchGeneration);
 assert.deepEqual(actual,plan);
 assert.throws(()=>adapter.selectionToLocalPlan('debug/session/other',manifest,['base.bundle.js']));
 assert.throws(()=>adapter.selectionToLocalPlan(plan.namespace,manifest,['outside.js']));
 assert.throws(()=>adapter.selectionToLocalPlan(plan.namespace,{...manifest,bundleFormat:'repack-federation-js'},['base.bundle.js']));
 console.log('PASS: actual Harmony plan + shared adapter: namespace, artifact identity, exact inventory/order, traversal, duplicate scripts, MF rejection. No device execution.');
})().catch(e=>{console.error(e);process.exitCode=1;});
