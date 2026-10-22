import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {probeLocalServices,probeDeployment} from './ops-health.mjs';

async function listeners(t) {
  const names=['release','config','upgrade','debug','telemetry'];
  const modes=Object.fromEntries(names.map(n=>[n,'ok']));const requests=[];const config={services:{}};
  for(const name of names){
    const server=createServer((req,res)=>{
      requests.push({name,path:req.url,authorization:req.headers.authorization});
      if(modes[name]==='redirect'){res.writeHead(302,{location:`http://127.0.0.1:${config.services.release.port}/unexpected`});res.end();return;}
      res.setHeader('content-type',modes[name]==='html'?'text/html':'application/json');
      if(modes[name]==='timeout'){res.writeHead(200);res.write('{');return;}
      if(modes[name]==='unavailable'){res.writeHead(503);res.end('{}');return;}
      if(modes[name]==='oversize'){res.end(' '.repeat(4097));return;}
      res.end(JSON.stringify({status:modes[name]==='bad-status'?'failed':'ok'}));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    config.services[name]={host:'127.0.0.1',port:server.address().port};
    t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  }
  return {config,modes,requests};
}
test('five local HTTP probes work with wildcard listeners and read only public health routes',async t=>{
  const f=await listeners(t);f.config.services.config.host='0.0.0.0';
  const value=await probeLocalServices(f.config);assert.equal(value.healthy,true);
  assert.equal(Object.keys(value.services).length,5);assert.equal(f.requests.length,5);
  assert.ok(f.requests.every(r=>r.path==='/health'&&r.authorization===undefined));
});
test('failed, oversized, redirected and stalled health responses make the deployment unhealthy',async t=>{
  const f=await listeners(t);
  Object.assign(f.modes,{release:'redirect',config:'oversize',upgrade:'timeout',debug:'unavailable',telemetry:'bad-status'});
  const value=await probeLocalServices(f.config,{timeoutMs:200});assert.equal(value.healthy,false);
  assert.deepEqual(Object.values(value.services).map(v=>v.healthy),[false,false,false,false,false]);
  assert.equal(value.services.config.code,'health-body-too-large');assert.equal(value.services.debug.status,503);
  assert.ok(f.requests.every(r=>r.path==='/health'),'redirect must not be followed');
});
test('validate every listener before IO and refuse public hosts, zero ports and unbounded timeout',async t=>{
  const f=await listeners(t);
  f.config.services.telemetry.host='example.com';await assert.rejects(probeLocalServices(f.config),/local-health-listener-required/);
  f.config.services.telemetry.host='127.0.0.1';f.config.services.telemetry.port=0;
  await assert.rejects(probeLocalServices(f.config),/local-health-listener-required/);
  await assert.rejects(probeLocalServices(f.config,{timeoutMs:10001}),/invalid-health-timeout/);
  assert.equal(f.requests.length,0);
});
test('private deployment probe reads listener config without loading private signing material',async t=>{
  const f=await listeners(t),root=fs.mkdtempSync(path.join(os.tmpdir(),'foundation-ops-health-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));fs.chmodSync(root,0o700);
  fs.writeFileSync(path.join(root,'deployment.json'),JSON.stringify(f.config),{mode:0o600});
  assert.equal((await probeDeployment(root)).healthy,true);
  fs.chmodSync(root,0o755);await assert.rejects(probeDeployment(root),/private-root-required/);
  fs.chmodSync(root,0o700);fs.unlinkSync(path.join(root,'deployment.json'));
  fs.symlinkSync('/not-a-configuration',path.join(root,'deployment.json'));
  await assert.rejects(probeDeployment(root),/health-config-required/);
});
