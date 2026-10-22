const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {verify}=require('./verify-debug-fixture.cjs');
(async()=>{
 const input=path.resolve(process.argv[2]||path.join(__dirname,'../.debug-fixture-v1'));
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'harmony-fixture-test-'));
 try{
  fs.cpSync(input,temp,{recursive:true});assert.equal((await verify(temp)).verified,true);
  for(const [file,mutate] of [
   ['public/harmony/demo_harmony/a.bundle.js',b=>Buffer.concat([b,Buffer.from('tampered')])],
   ['signed-artifact.json',b=>{const v=JSON.parse(b);v.manifest.entry='a.bundle.js';return Buffer.from(JSON.stringify(v))}],
   ['host-config.internal.json',b=>{const v=JSON.parse(b);v.trustedSessionOrigins=['http://evil.invalid'];return Buffer.from(JSON.stringify(v))}],
   ['runtime-baseline.json',b=>{const v=JSON.parse(b);v.runtime.components.rn='a'.repeat(64);return Buffer.from(JSON.stringify(v))}],
   ['session-host.json',b=>{const v=JSON.parse(b);v.template.runtimeId='harmony:sha256:'+'b'.repeat(64);return Buffer.from(JSON.stringify(v))}]
  ]){const p=path.join(temp,file),original=fs.readFileSync(p);fs.writeFileSync(p,mutate(original));await assert.rejects(verify(temp));fs.writeFileSync(p,original);}
  assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname,'../modules/host-config.json'))).enabled,false);
  console.log('PASS real fixture signature/inventory/config/runtime/session tamper rejection and disabled default. No device runtime claim.');
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
