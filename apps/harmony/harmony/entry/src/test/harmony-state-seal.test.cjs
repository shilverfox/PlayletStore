const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {stripTypeScriptTypes}=require('node:module');
let source=fs.readFileSync(path.resolve(__dirname,'../../../../../../packages/foundation-native-security/harmony/src/main/ets/HuksStateSeal.ets'),'utf8').replace(/^import .*;\n/gm,'');
source=stripTypeScriptTypes(source).replace(/^export /gm,'');
const keys=new Map(),sessions=new Map();let generated=0,largest=0,failUpdate=false,aborted=0,lookupError=undefined;
const huks={HuksTag:{},HuksKeyAlg:{},HuksKeySize:{},HuksKeyPurpose:{},HuksKeyDigest:{},HuksKeyStorageType:{},
 async isKeyItemExist(a){if(!keys.has(a))throw Object.assign(Error('missing'),{code:12000011});return true},async hasKeyItem(a){if(lookupError)throw lookupError;return keys.has(a)},async generateKeyItem(a){generated++;keys.set(a,crypto.randomBytes(32))},
 async initSession(a){const handle=sessions.size+1;sessions.set(handle,crypto.createHmac('sha256',keys.get(a)));return {handle}},
 async updateSession(h,o){largest=Math.max(largest,o.inData.length);if(failUpdate)throw Error('HUKS unavailable');sessions.get(h).update(o.inData)},
 async finishSession(h,o){largest=Math.max(largest,o.inData.length);return {outData:new Uint8Array(sessions.get(h).update(o.inData).digest())}},
 async abortSession(){aborted++}};
const util={TextEncoder:class{encodeInto(s){return new TextEncoder().encode(s)}},Base64Helper:class{encodeToStringSync(b){return Buffer.from(b).toString('base64')}decodeSync(s){return new Uint8Array(Buffer.from(s,'base64'))}}};
class FoundationError extends Error{constructor(code,message){super(message);this.code=code}}
const C=new Function('huks','util','FoundationError','const defaultSecurityErrorFactory=(code,message)=>new FoundationError(code,message);\n'+source+';return HuksStateSeal;')(huks,util,FoundationError);
(async()=>{
 const api=new C('com.playlet.foundation.harmony'),scope='a'.repeat(64),other='b'.repeat(64);
 assert.equal(await api.verifySeal(scope,'x','A'.repeat(43)+'='),false);assert.equal(generated,0);
 assert.equal(await api.hasKey(scope),false);assert.equal(generated,0);
 for(const code of [401,801,12000004,12000005,12000006,12000011,12000012,12000014,undefined]){lookupError=Object.assign(Error('native query failure'),{code});await assert.rejects(api.hasKey(scope));await assert.rejects(api.seal(scope,'untrusted'),{code:'E_SECURITY'});await assert.rejects(api.verifySeal(scope,'untrusted','A'.repeat(43)+'='),{code:'E_SECURITY'});assert.equal(generated,0);lookupError=undefined;}

 for(const body of ['', 'x'.repeat(1024), '中'.repeat(340000), 'x'.repeat(1048576)]){
  const tag=await api.seal(scope,body);assert.equal(tag.length,44);assert.equal(await api.verifySeal(scope,body,tag),true);
  assert.equal(await api.verifySeal(scope,body+'z',tag).catch(e=>e.code),body.length===1048576?'E_SECURITY':false);
  assert.equal(await new C('other.app').verifySeal(scope,body,tag),false);
  const expected=crypto.createHmac('sha256',keys.get('foundation.state.v1.'+scope)).update('foundation-release-state-v1\0com.playlet.foundation.harmony\0'+scope+'\0'+body).digest('base64');assert.equal(tag,expected);
 }
 assert.equal(generated,1);assert.ok(largest<=4096);
 assert.equal(await api.verifySeal(other,'x','A'.repeat(43)+'='),false);assert.equal(generated,1);
 for(const bad of ['','x'.repeat(44),'A'.repeat(42)+'B=','A'.repeat(44)])assert.equal(await api.verifySeal(scope,'x',bad),false);
 await assert.rejects(api.seal(scope,'中'.repeat(349526)),{code:'E_SECURITY'});
 await assert.rejects(api.seal('../bad','x'),{code:'E_SECURITY'});
 const bootSeal=new C('com.playlet.foundation.harmony',true);const bootTag=await bootSeal.seal('0'.repeat(64),'ledger');assert.equal(bootTag,crypto.createHmac('sha256',keys.get('foundation.boot.v1.'+'0'.repeat(64))).update('foundation-native-boot-v1\0com.playlet.foundation.harmony\0ledger').digest('base64'));assert.equal(await api.verifySeal('0'.repeat(64),'ledger',bootTag),false);
 failUpdate=true;await assert.rejects(api.seal(scope,'x'.repeat(8192)),{code:'E_SECURITY'});assert.equal(aborted,1);
 const {captureHarmonyStateSeal}=await import('../main/js/HarmonyStateSeal.ts');let calls=0;const n={seal:async()=>{calls++;return 'old'},verifySeal:async()=>true};const captured=captureHarmonyStateSeal(n);n.seal=async()=> 'new';assert.equal(await captured.seal(scope,''),'old');assert.equal(calls,1);assert.ok(Object.isFrozen(captured));
 console.log('PASS actual ArkTS seal source + frozen binding: UTF-8 bounds, domain/app/scope isolation, missing-key no-create, canonical tags, chunking, abort/error. HUKS port mocked; no device claim.');
})().catch(e=>{console.error(e);process.exitCode=1});
