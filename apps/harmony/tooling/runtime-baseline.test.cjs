const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {baseline,normalizeTrust,digest,sdkSourceRecords}=require('./runtime-baseline.cjs');
const app=path.resolve(__dirname,'..');const initial=JSON.parse(fs.readFileSync(path.join(app,'modules/host-config.json')));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'harmony-baseline-'));
try {
 const configPath=path.join(temp,'host.json');
 const run=config=>{fs.writeFileSync(configPath,JSON.stringify(config));return baseline({configPath});};
 const first=run(initial),again=run(initial);assert.equal(first.runtime.runtimeId,again.runtime.runtimeId);
 const assigned=JSON.parse(JSON.stringify(initial));assigned.host.runtimeId=first.runtime.runtimeId;assigned.host.basePackageFingerprint=first.basePackageFingerprint;assigned.artifactBaseUrl='https://trusted.example/stable-route/';
 const second=run(assigned);assert.equal(first.runtime.runtimeId,second.runtime.runtimeId);assert.equal(first.basePackageFingerprint,second.basePackageFingerprint);assert.notEqual(first.trust.exactConfigDigest,second.trust.exactConfigDigest);
 assigned.trustedSessionOrigins=['https://new-trust.example'];const changed=run(assigned);assert.notEqual(second.runtime.runtimeId,changed.runtime.runtimeId);assert.equal(second.basePackageFingerprint,changed.basePackageFingerprint);
 const internal=baseline({configPath,internalHost:true});assert.notEqual(changed.runtime.runtimeId,internal.runtime.runtimeId);
 assert.throws(()=>baseline({configPath,buildMode:'release',internalHost:true}));
 assert.notEqual(digest([{path:'native/provider.ets',sha256:'a'}]),digest([{path:'native/provider.ets',sha256:'b'}]));
 assert(first.evidence.baseSources.length>500);assert.equal(first.deviceGate,false);assert.equal(first.evidence.engineSelection.USE_HERMES,'1');
 assert(first.evidence.sdkRecords.some(x=>x.path.endsWith('@ohos.security.huks.d.ts')));
 assert(!first.evidence.baseSources.some(x=>x.path==='modules/host-config.json'));
 for(const name of ['foundation-image','foundation-permissions','foundation-app-upgrade','foundation-session'])assert(first.evidence.inputs.sharedDependencies.some(x=>x.path.startsWith('packages/'+name+'/src/')));
 // Exercise the exact inventory and digest functions used by baseline against
 // actual temporary files; do not mutate shared SDK source owned by other work.
 const inventoryRoot=path.join(temp,'inventory');
 const image=path.join(inventoryRoot,'packages/foundation-image/src/index.ts');
 fs.mkdirSync(path.dirname(image),{recursive:true});fs.writeFileSync(image,'export const schema = 1;');
 const initialInventory=sdkSourceRecords(inventoryRoot),initialDigest=digest(initialInventory);
 assert.equal(initialInventory[0].path,'packages/foundation-image/src/index.ts');
 fs.writeFileSync(image,'export const schema = 2;');
 assert.notEqual(digest(sdkSourceRecords(inventoryRoot)),initialDigest);
 const added=path.join(inventoryRoot,'packages/foundation-new/src/index.ts');
 fs.mkdirSync(path.dirname(added),{recursive:true});fs.writeFileSync(added,'export const capability = true;');
 assert.equal(sdkSourceRecords(inventoryRoot).length,2);
 fs.symlinkSync(image,path.join(path.dirname(added),'unexpected.ts'));
 assert.throws(()=>sdkSourceRecords(inventoryRoot),/Unexpected source symlink/);
 console.log('PASS: actual baseline reproducibility; self IDs/routing URL do not recurse; exact trust digest changes; trust source and native build flags change runtime; source mutation sensitivity; installed Hermes/SDK evidence; no device gate.');
} finally {fs.rmSync(temp,{recursive:true,force:true});}
