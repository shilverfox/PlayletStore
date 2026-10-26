// API23 OH util ignoreBOM:true removes the marker; Node uses the opposite option.
// Host execution of the actual ArkTS source. Node AES/FS doubles are not HUKS device evidence.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {stripTypeScriptTypes}=require('node:module');
const sourcePath=path.resolve(__dirname,'../../../packages/foundation-native-security/harmony/src/main/ets/HuksCredentialStore.ets');
function harness(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'h20-credentials-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const calls=[],keys=new Map(),sessions=new Map(),faults={},encoded=[],plains=[],decrypted=[];
 let handle=0;
 const event=(name,...args)=>{calls.push({name,args});if(faults[name])throw faults[name] instanceof Error?faults[name]:Object.assign(Error('synthetic private failure'),{code:faults[name]});};
 const tags={HUKS_TAG_ALGORITHM:1,HUKS_TAG_KEY_SIZE:2,HUKS_TAG_PURPOSE:3,HUKS_TAG_BLOCK_MODE:4,HUKS_TAG_PADDING:5,HUKS_TAG_NONCE:6,HUKS_TAG_ASSOCIATED_DATA:7,HUKS_TAG_AE_TAG:8,HUKS_TAG_KEY_STORAGE_FLAG:9};
 const huks={HuksTag:tags,HuksKeyAlg:{HUKS_ALG_AES:1},HuksKeySize:{HUKS_AES_KEY_SIZE_256:256},HuksKeyPurpose:{HUKS_KEY_PURPOSE_ENCRYPT:1,HUKS_KEY_PURPOSE_DECRYPT:2},HuksCipherMode:{HUKS_MODE_GCM:1},HuksKeyPadding:{HUKS_PADDING_NONE:0},HuksKeyStorageType:{HUKS_STORAGE_PERSISTENT:1},
  async isKeyItemExist(){throw Error('Deprecated existence API must not be used');},
  async hasKeyItem(alias){event('hasKeyItem',alias);return keys.has(alias);},
  async generateKeyItem(alias){event('generateKeyItem',alias);keys.set(alias,crypto.randomBytes(32));},
  async deleteKeyItem(alias){event('deleteKeyItem',alias);keys.delete(alias);},
  async initSession(alias,options){if(options.inData)plains.push(options.inData);event('initSession',alias,options);if(!keys.has(alias))throw Object.assign(Error('missing key'),{code:12000011});const id=++handle;sessions.set(id,{alias,options});return {handle:id};},
  async finishSession(id,options){event('finishSession',id,options);const session=sessions.get(id);assert.ok(session);const get=tag=>session.options.properties.find(p=>p.tag===tag)?.value;const decrypt=get(tags.HUKS_TAG_PURPOSE)===2;let out;
   if(decrypt){const cipher=crypto.createDecipheriv('aes-256-gcm',keys.get(session.alias),get(tags.HUKS_TAG_NONCE));cipher.setAAD(get(tags.HUKS_TAG_ASSOCIATED_DATA));cipher.setAuthTag(get(tags.HUKS_TAG_AE_TAG));out=Buffer.concat([cipher.update(options.inData),cipher.final()]);}
   else {const cipher=crypto.createCipheriv('aes-256-gcm',keys.get(session.alias),get(tags.HUKS_TAG_NONCE));cipher.setAAD(get(tags.HUKS_TAG_ASSOCIATED_DATA));out=Buffer.concat([cipher.update(options.inData),cipher.final(),cipher.getAuthTag()]);}
   sessions.delete(id);let result=new Uint8Array(out);if(faults.shortOutput)result=result.slice(0,1);if(decrypt)decrypted.push(result);return {outData:result};},
  async abortSession(id){event('abortSession',id);sessions.delete(id);}
 };
 const nativeFs={OpenMode:{READ_ONLY:fs.constants.O_RDONLY,DIR:fs.constants.O_DIRECTORY,NOFOLLOW:fs.constants.O_NOFOLLOW,CREATE:fs.constants.O_CREAT,WRITE_ONLY:fs.constants.O_WRONLY},
  lstatSync(p){try{return fs.lstatSync(p);}catch(e){if(e.code==='ENOENT')throw Object.assign(Error('absent'),{code:13900002});throw e;}},
  mkdirSync(p){event('mkdir',p);fs.mkdirSync(p);},
  openSync(p,flags){event('open',p,flags);return {fd:fs.openSync(p,flags,0o600)};},
  closeSync(file){event('close',file.fd);fs.closeSync(file.fd);},
  fsyncSync(fd){event('fsync',fd);fs.fsyncSync(fd);},
  writeSync(fd,b){event('write',fd);return fs.writeSync(fd,new Uint8Array(b));},
  readSync(fd,b){event('read',fd);return fs.readSync(fd,new Uint8Array(b));},
  renameSync(a,b){event('rename',a,b);fs.renameSync(a,b);},
  unlinkSync(p){event('unlink',p);fs.unlinkSync(p);}
 };
 const nativeCrypto={createMd(){const hash=crypto.createHash('sha256');return {updateSync:({data})=>hash.update(data),digestSync:()=>({data:new Uint8Array(hash.digest())})};},createRandom(){return {async generateRandom(size){event('random',size);return {data:new Uint8Array(crypto.randomBytes(size))};}};}};
 class Encoder{encodeInto(value){if(value===''&&faults.emptyCodecUnavailable)return undefined;const a=new TextEncoder().encode(value);encoded.push({value,a});return a;}}
 class Decoder{constructor(encoding,options){this.decoder=new TextDecoder(encoding,{...options,ignoreBOM:!options?.ignoreBOM});}decodeWithStream(a){if(a.length===0&&faults.emptyCodecUnavailable)throw Error('Empty decoder unavailable');return this.decoder.decode(a);}decodeToString(a){if(a.length===0&&faults.emptyCodecUnavailable)throw Error('Empty decoder unavailable');return this.decoder.decode(a);}}
 class Base64{encodeToStringSync(a){return Buffer.from(a).toString('base64');}decodeSync(s){return new Uint8Array(Buffer.from(s,'base64'));}}
 class FoundationError extends Error{constructor(code,message){super(message);this.code=code;}}
 const nativeUtil={TextEncoder:Encoder,TextDecoder:Decoder,Base64Helper:Base64,generateRandomUUID:()=>crypto.randomUUID()};
 const raw=fs.readFileSync(sourcePath,'utf8').replace(/^import .*;\n/gm,'').replace('export class HuksCredentialStore','class HuksCredentialStore');
 const C=new Function('huks','crypto','fs','util','FoundationError','const defaultSecurityErrorFactory=(code,message)=>new FoundationError(code,message);\n'+stripTypeScriptTypes(raw)+'\nreturn HuksCredentialStore;')(huks,nativeCrypto,nativeFs,nativeUtil,FoundationError);
 const store=new C(directory),record=()=>{const files=fs.existsSync(directory+'/foundation-secure')?fs.readdirSync(directory+'/foundation-secure'):[];return files.filter(f=>f.endsWith('.json')).map(f=>directory+'/foundation-secure/'+f);};
 return {store,keys,calls,faults,encoded,plains,decrypted,sessions,directory,record,reset(){calls.length=0;},count:name=>calls.filter(c=>c.name===name).length};
}
const refused=p=>assert.rejects(p,e=>e.code==='E_STORAGE');
const zero=a=>assert.ok(a.every(v=>v===0));
for(const code of [401,801,12000004,12000005,12000006,12000012,12000014,12000018,'arbitrary']){
 test(`actual CredentialStore existence failure ${code}: write/delete make zero filesystem or key mutations`,async t=>{
  const h=harness(t);await h.store.write('test','key','original');const file=h.record()[0],before=fs.readFileSync(file);h.reset();h.faults.hasKeyItem=code==='arbitrary'?Error('unexpected'):code;
  await refused(h.store.write('test','key','replacement'));await refused(h.store.delete('test','key'));
  assert.equal(h.count('hasKeyItem'),2);assert.deepEqual(h.calls.map(c=>c.name),['hasKeyItem','hasKeyItem']);assert.deepEqual(fs.readFileSync(file),before);assert.equal(h.keys.size,1);
  for(const e of h.encoded.filter(e=>e.value==='replacement'))zero(e.a);
 });
 test(`actual CredentialStore fresh existence failure ${code}: no secure directory or key is created`,async t=>{
  const h=harness(t);h.faults.hasKeyItem=code==='arbitrary'?Error('unexpected'):code;await refused(h.store.write('test','key','secret'));await refused(h.store.delete('test','key'));assert.equal(h.keys.size,0);assert.deepEqual(fs.readdirSync(h.directory),[]);assert.deepEqual(h.calls.map(c=>c.name),['hasKeyItem','hasKeyItem']);zero(h.encoded.find(e=>e.value==='secret').a);
 });
}
test('actual CredentialStore known absence generates once, overwrites reuse, and deletion queries before durable unlink and key deletion',async t=>{
 const h=harness(t);await h.store.write('test','key','one');await h.store.write('test','key','two');assert.equal(h.count('generateKeyItem'),1);assert.equal(await h.store.read('test','key'),'two');h.reset();await h.store.delete('test','key');const names=h.calls.map(c=>c.name);assert.equal(names[0],'hasKeyItem');assert.ok(names.indexOf('unlink')<names.indexOf('fsync'));assert.ok(names.indexOf('fsync')<names.indexOf('deleteKeyItem'));assert.equal(await h.store.read('test','key'),null);assert.equal(h.keys.size,0);await h.store.delete('test','key');assert.equal(h.count('deleteKeyItem'),1);
});
test('actual CredentialStore absence with existing record never generates a replacement key',async t=>{
 const h=harness(t);await h.store.write('test','key','retained');const file=h.record()[0],before=fs.readFileSync(file);h.keys.clear();h.reset();await refused(h.store.write('test','key','replacement'));assert.equal(h.count('generateKeyItem'),0);assert.deepEqual(fs.readFileSync(file),before);
});
test('actual CredentialStore single-session AES-GCM roundtrips 0/1024/65536 and exact multibyte UTF8 boundary; oversize leaves prior record',async t=>{
 const h=harness(t);
 for(const value of ['', 'x'.repeat(1024),'x'.repeat(65536),'界'.repeat(21845)+'x']){await h.store.write('test','key',value);assert.equal(await h.store.read('test','key'),value);const raw=JSON.parse(fs.readFileSync(h.record()[0],'utf8'));assert.equal(raw.version,1);assert.equal(Buffer.from(raw.nonce,'base64').length,12);assert.equal(Buffer.from(raw.ciphertext,'base64').length,Buffer.byteLength(value)+17);}
 const before=fs.readFileSync(h.record()[0]);h.reset();for(const value of ['x'.repeat(65537),'界'.repeat(21846)])await refused(h.store.write('test','key',value));assert.equal(h.calls.length,0);assert.deepEqual(fs.readFileSync(h.record()[0]),before);for(const e of h.encoded.filter(e=>e.value==='x'.repeat(65537)||e.value==='界'.repeat(21846)))zero(e.a);for(const a of h.decrypted)zero(a);
});
for(const fault of ['generateKeyItem','random','initSession','finishSession','fsync','rename'])test(`actual CredentialStore write ${fault} failure zeroizes captured plaintext and UTF8, returns failure and leaves queue usable`,async t=>{
 const h=harness(t);h.faults[fault]=12000005;await refused(h.store.write('test','key','private-value'));for(const e of h.encoded.filter(e=>e.value==='private-value'))zero(e.a);for(const a of h.plains)zero(a);if(fault==='initSession')assert.equal(h.count('abortSession'),0);if(fault==='finishSession')assert.equal(h.count('abortSession'),1);delete h.faults[fault];await h.store.write('test','key','recovered');assert.equal(await h.store.read('test','key'),'recovered');
});
test('actual CredentialStore finish+abort failure is opaque and produces no record',async t=>{
 const h=harness(t);h.faults.finishSession=12000006;h.faults.abortSession=12000005;await refused(h.store.write('test','key','secret'));assert.equal(h.count('abortSession'),1);assert.equal(h.record().length,0);for(const a of h.plains)zero(a);
});
test('actual CredentialStore invalid envelope, nonce, ciphertext, AEAD tag, alias and output length are rejected',async t=>{
 const h=harness(t);await h.store.write('test','key','valid');const file=h.record()[0],original=fs.readFileSync(file);const base=JSON.parse(original);
 for(const change of [{version:2},{nonce:'eA=='},{ciphertext:'eA=='},{ciphertext:Buffer.alloc(65554).toString('base64')},{ciphertext:Buffer.from(Buffer.from(base.ciphertext,'base64').map((v,i)=>i===0?v^1:v)).toString('base64')}]){fs.writeFileSync(file,JSON.stringify({...base,...change}));await refused(h.store.read('test','key'));}
 fs.writeFileSync(file,original);const other=crypto.createHash('sha256').update('foundation-huks-v1/test/other').digest('hex');fs.copyFileSync(file,path.dirname(file)+'/'+other+'.json');await refused(h.store.read('test','other'));h.faults.shortOutput=true;await refused(h.store.write('test','key','valid'));delete h.faults.shortOutput;assert.equal(await h.store.read('test','key'),'valid');
});
test('actual CredentialStore authenticated malformed plaintext and invalid UTF8 are rejected and plaintext zeroized',async t=>{
 const h=harness(t);await h.store.write('test','key','valid');const file=h.record()[0],base=JSON.parse(fs.readFileSync(file,'utf8')),alias=[...h.keys.keys()][0],key=h.keys.get(alias);
 for(const plain of [Buffer.from([2,120]),Buffer.from([1,0xff]),Buffer.from([1,...Buffer.alloc(65537)])]){const nonce=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(Buffer.from(alias+'/v1'));const out=Buffer.concat([cipher.update(plain),cipher.final(),cipher.getAuthTag()]);fs.writeFileSync(file,JSON.stringify({version:1,nonce:nonce.toString('base64'),ciphertext:out.toString('base64')}));await refused(h.store.read('test','key'));}
 for(const a of h.decrypted)zero(a);
});
test('actual CredentialStore failure to fsync deleted record does not destroy the remaining key',async t=>{
 const h=harness(t);await h.store.write('test','key','valid');h.reset();h.faults.fsync=12000004;await refused(h.store.delete('test','key'));assert.equal(h.count('deleteKeyItem'),0);assert.equal(h.keys.size,1);
});

test('actual CredentialStore empty UTF8 bypasses unavailable platform empty codecs while authenticating and zeroizing plaintext',async t=>{
 const h=harness(t);h.faults.emptyCodecUnavailable=true;
 await h.store.write('test','key','');assert.equal(await h.store.read('test','key'),'');assert.equal(h.keys.size,1);assert.equal(h.count('generateKeyItem'),1);assert.ok(h.encoded.every(e=>e.value!==''));zero(h.plains[0]);for(const a of h.decrypted)zero(a);
 const file=h.record()[0],original=fs.readFileSync(file),record=JSON.parse(original),cipher=Buffer.from(record.ciphertext,'base64');assert.equal(cipher.length,17);cipher[cipher.length-1]^=1;fs.writeFileSync(file,JSON.stringify({...record,ciphertext:cipher.toString('base64')}));await refused(h.store.read('test','key'));fs.writeFileSync(file,original);assert.equal(await h.store.read('test','key'),'');
});
test('actual CredentialStore empty to nonempty to empty uses the same real AES key and refuses missing-key empty reads',async t=>{
 const h=harness(t);h.faults.emptyCodecUnavailable=true;
 for(const value of ['', 'text','']){await h.store.write('test','key',value);assert.equal(await h.store.read('test','key'),value);}
 assert.equal(h.count('generateKeyItem'),1);const file=h.record()[0],before=fs.readFileSync(file);h.keys.clear();await refused(h.store.read('test','key'));assert.deepEqual(fs.readFileSync(file),before);assert.equal(h.keys.size,0);
});
