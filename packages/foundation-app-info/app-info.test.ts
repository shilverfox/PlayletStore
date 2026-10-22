import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAppInfoProvider } from './src/index.ts';
const info = { schemaVersion:1,appId:'example.app',hostVersion:'1.2',buildId:'7',platform:'ios',systemVersion:'26.5',apiVersion:'26.5',language:'en-US',timeZone:'Asia/Shanghai',screen:{width:390,height:844,scale:3},installationId:'a'.repeat(32) };
const trusted = {runtimeId:'ios:sha256:trusted',capabilities:['app-info.v1']};
test('validated native data maps to existing strict AppInfo with separate installation identity', async () => {
  let request:unknown;const binding={getInfo:async (input:unknown)=>{request=input;return info;}};
  const provider=createAppInfoProvider(binding,trusted);binding.getInfo=async()=>{throw Error();};
  const value=await provider.getInfo();assert.deepEqual(request,{protocolVersion:1});assert.equal(value.appInfo.runtimeId,trusted.runtimeId);assert.equal(value.installationId,info.installationId);assert.ok(Object.isFrozen(value.appInfo.screen));assert.equal('installationId' in value.appInfo,false);
});
test('malformed native values and undeclared fields fail closed',async()=>{
  for(const patch of [{schemaVersion:2},{extra:true},{installationId:'hardware-id'},{platform:'web'},{screen:{width:NaN,height:10,scale:1}},{screen:{width:10,height:10,scale:100}},{language:'en\nsecret'}])await assert.rejects(createAppInfoProvider({getInfo:async()=>({...info,...patch})},trusted).getInfo(),{code:'invalid-native-info'});
});
test('unsupported and platform failures are sanitized',async()=>{
  await assert.rejects(createAppInfoProvider({getInfo:async()=>{throw {code:'E_UNSUPPORTED'};}},trusted).getInfo(),{code:'unsupported'});
  await assert.rejects(createAppInfoProvider({getInfo:async()=>{throw Error('private-path');}},trusted).getInfo(),{code:'native-unavailable'});
});
