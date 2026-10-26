// Executes the exact native provider policy source after stripping TS syntax.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {stripTypeScriptTypes} = require('node:module');
const source = fs.readFileSync(path.resolve(__dirname,'../../../../../../packages/foundation-native-image/harmony/src/main/ets/ImageCachePolicy.ets'),'utf8');
const compiled = stripTypeScriptTypes(source).replace(/^export /gm,'') + '\nmodule.exports={planCache,cacheBudget,cacheTtl};';
const policy = {exports:{}};
new Function('module','exports',compiled)(policy,policy.exports);
const {planCache,cacheBudget,cacheTtl} = policy.exports;
const now = 100000;
const item = (name,bytes,createdAt=99000,accessedAt=99000) => ({name,bytes,createdAt,accessedAt});
assert.equal(cacheBudget(false),128*1024*1024);
assert.equal(cacheBudget(true),64*1024*1024);
assert.equal(cacheTtl(false),7*86400000);
assert.equal(cacheTtl(true),86400000);
assert.deepEqual(planCache([item('expired',2,90000)],[],now,10,10000,0),{remove:['expired'],admitted:true});
assert.deepEqual(planCache([item('old',6,99000,99001),item('new',4,99000,99999)],[],now,10,10000,4),{remove:['old'],admitted:true});
assert.deepEqual(planCache([item('old',6,99000,99001),item('new',4,99000,99999)],['old'],now,10,10000,4),{remove:['new'],admitted:true});
assert.deepEqual(planCache([item('pinned',9)],['pinned'],now,10,10000,2),{remove:[],admitted:false});
assert.deepEqual(planCache([item('expired',4,0)],['expired'],now,10,10000,0),{remove:[],admitted:true});
assert.deepEqual(planCache([item('future',1,now+1),item('bad',NaN)],[],now,10,10000,0),{remove:['future','bad'],admitted:true});
assert.deepEqual(planCache([],[],now,10,10000,11),{remove:[],admitted:false});
assert.deepEqual(planCache([item('b',5),item('a',5)],[],now,10,10000,5),{remove:['a'],admitted:true});
// Recently read entries must survive ahead of old entries at equal size.
assert.deepEqual(planCache([item('read',5,99000,now),item('old',5,99000,99000)],[],now,10,10000,5).remove,['old']);
// Property checks across mixed inventories: never evict protected readers, and
// any admitted plan respects the payload budget after eviction + incoming data.
for(let seed=1;seed<=100;seed++) {
 const entries=Array.from({length:20},(_,i)=>item(String(i),(seed*(i+3))%31,99000,99000+i));
 const pinned=entries.filter((_,i)=>i%7===0).map(x=>x.name);
 const plan=planCache(entries,pinned,now,200,10000,30);
 assert(plan.remove.every(name=>!pinned.includes(name)));
 if(plan.admitted) assert(entries.filter(x=>!plan.remove.includes(x.name)).reduce((sum,x)=>sum+x.bytes,0)+30<=200);
}
console.log('PASS: actual native cache policy: defaults, TTL boundary, LRU, pinning, capacity, invalid metadata, touch ordering');
