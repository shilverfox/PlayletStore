import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLiteHostDebugPort, type PortableDebugBinding } from '../src/foundation/host-debug-port.ts';

function fixture() {
  const calls: [string, unknown][] = [];
  const controller = new AbortController();
  const ticket = { identity: {installation:'i',environment:'development',generation:2}, realm:{processNonce:'p',realmId:'r'} };
  const native: PortableDebugBinding = {
    async commandLite(operation,input) { calls.push([operation,input]); return null; },
    async fileLite(input) { calls.push(['file',input]); return 'text'; },
    evaluateLite(input) { calls.push(['evaluate',input]); return true; },
    async requestLite(input) { calls.push(['request',input]); return {status:200,headers:{},bodyText:'ok'}; },
    async downloadLite(input) { calls.push(['download',input]); return true; },
    async cancelLite(id) { calls.push(['cancel',id]); },
  };
  const port = createLiteHostDebugPort({capture:()=>ticket,signal:controller.signal},native);
  return {calls,controller,ticket,native,port};
}

test('portable debug binds actual identity/realm and excludes Source3 facade fields', async () => {
  const f=fixture();
  assert.equal(await f.port.file('readText',{path:'pointers/debug/s/m/x'}),'text');
  assert.equal(f.port.evaluate({namespace:'debug/s/m'}),true);
  await f.port.prepareIdentity(f.controller.signal);
  for(const [,raw] of f.calls) {
    assert.equal((raw as {ticket:unknown}).ticket,f.ticket);
    for(const forbidden of ['fence','revision','protocolVersion','lease']) assert.equal(forbidden in (raw as object),false);
  }
});

test('portable debug cancellation reaches native and never publishes an aborted response', async () => {
  const f=fixture(); const abort=new AbortController();
  let finish!: (value:unknown)=>void;
  f.native.requestLite=async input=>{f.calls.push(['request',input]);return new Promise(resolve=>{finish=resolve;});};
  const pending=f.port.request({url:'http://localhost:9300/session',method:'GET',headers:{},requestId:'outer'},abort.signal);
  abort.abort(); finish({status:200,headers:{},bodyText:'late'});
  await assert.rejects(pending,/debug-entry-cancelled/);
  assert.equal(f.calls.filter(([op])=>op==='cancel').length,1);
});

test('portable debug stage/repair are registered before real physical writes', async () => {
  const f=fixture();
  await f.port.beforeCreateStage()('debug/s/m','staging/modules-debug-v2-a');
  await f.port.beforeCreateRepair()('debug/s/m',{stage:'staging/modules-debug-v2-a',target:'installed/debug/s/m/'+'a'.repeat(64),journal:'journals/debug-v2-a.json',quarantine:'quarantine/debug-v2-a'});
  assert.deepEqual(f.calls.map(([op])=>op),['stage','repair']);
  await assert.rejects(f.port.download({url:'http://localhost:9200/x',destinationHandle:'../escape',expectedSize:1,signal:f.controller.signal},{sessionId:'s',moduleId:'m'},'lock'),/debug-transfer-owner/);
});

test('DebugHost uses only portable debug producer; native implementation retains real policy and lock checks', () => {
  const view=readFileSync(new URL('../src/foundation/DebugHost.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(view,/resourceProtocol|legacyResources|captureFence|evaluateScriptV3/);
  const domain=readFileSync(new URL('../../../packages/foundation-native-session/android/src/main/java/org/foundation/session/lite/debug/LiteDebugDomain.kt',import.meta.url),'utf8');
  assert.match(domain,/FoundationDebugModuleStoreV3/);
  assert.match(domain,/FoundationSessionDebugFilesV3\.authorize/);
  assert.match(domain,/tracked\([\s\S]{0,100}call.cancel\(\)/);
  assert.doesNotMatch(domain,/applyEmbeddedDomainCommand|native-admission|native-cleanup-confirmation/);
});


test('portable debug dispose cancels workers and waits their real completion', async () => {
  const f=fixture(); let finish!: (value: unknown)=>void;
  f.native.requestLite=async () => new Promise(resolve=>{finish=resolve;});
  const running=f.port.request({url:'http://localhost:9300/session',method:'GET',headers:{},requestId:'outer'},new AbortController().signal);
  let drained=false; const closing=f.port.dispose().then(()=>{drained=true;});
  await Promise.resolve(); assert.equal(drained,false);
  assert.equal(f.calls.filter(([op])=>op==='cancel').length,1);
  finish({status:200,headers:{},bodyText:'done'});
  await running; await closing;assert.equal(drained,true);
});
