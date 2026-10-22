import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT,OLD_SOURCES,NEW_SOURCES,hash,nativeResult,compileSdk,artifactWork } from './c05-android-inbox-prepared-native-runner.mjs';
import { KEY,sha,openPrepared,canonical,maximumLedger,BASE_SCOPE } from './c05-android-inbox-prepared-reference.mjs';
const enabled=process.env.FOUNDATION_ANDROID_INBOX_PREPARED_TESTS==='1';
const fixturePath=path.join(ROOT,'packages/tooling/tests/fixtures/c05-inbox-prepared-v1-vectors.json');
const fixture=JSON.parse(readFileSync(fixturePath,'utf8'));
const sources=[...OLD_SOURCES,...NEW_SOURCES,'packages/tooling/tests/c05-android-inbox-prepared-reference.mjs','packages/tooling/tests/c05-android-inbox-prepared-native-runner.mjs','packages/tooling/tests/c05-android-inbox-prepared-native.test.mjs','packages/tooling/tests/fixtures/c05-inbox-prepared-v1-vectors.json'];
const before=Object.fromEntries(sources.map(s=>[s,hash(path.join(ROOT,s))]));
after(()=>{for(const[s,h]of Object.entries(before))assert.equal(hash(path.join(ROOT,s)),h,'input bytes changed: '+s)});
test('independent reference exact regeneration, public synthetic AES opens and real ledger maxima',{skip:!enabled},()=>{
 const r=spawnSync(process.execPath,[path.join(ROOT,'packages/tooling/tests/c05-android-inbox-prepared-reference.mjs'),'--check'],{cwd:ROOT,encoding:'utf8',timeout:60000,maxBuffer:4*1024*1024});assert.equal(r.status,0,r.stderr||r.stdout);const meta=JSON.parse(r.stdout);
 assert.equal(meta.positive,7);assert.equal(meta.negative,fixture.negatives.length);assert.equal(meta.referenceImportsNativeImplementation,false);
 for(const v of fixture.positives){const raw=Buffer.from(v.frameBase64,'base64');const opened=openPrepared(raw,v.scope,KEY);assert.equal(sha(raw),v.frameSha256);assert.deepEqual(opened.plain,Buffer.from(v.plainBase64,'base64'));assert.equal(sha(opened.beforePlain),v.beforePlainSha256);assert.equal(sha(opened.candidatePlain),v.candidatePlainSha256);assert.equal(opened.beforeVersion,v.beforeVersion);assert.equal(opened.afterVersion,v.afterVersion);assert.equal(opened.plain.length,168+v.scope.appId.length+opened.before.length+opened.candidate.length)}
 const max=fixture.positives.at(-1),s={...BASE_SCOPE,appId:'a'.repeat(256)},a=maximumLedger(524288,s,1),b=maximumLedger(524289,s,2);
 assert.equal(Buffer.byteLength(canonical(a)),524288);assert.equal(Buffer.byteLength(canonical(b)),524289);assert.equal(a.records.length,32);assert.ok(a.records.every(r=>Buffer.byteLength(r.link)<=16384));assert.equal(max.plainBytes,1049076);assert.equal(Buffer.from(max.frameBase64,'base64').length,1049114);
 const plus=fixture.negatives.find(v=>v.id==='real-ledger-maximum-plus1');assert.equal(plus.plainBytes,1049077);assert.equal(Buffer.from(plus.frameBase64,'base64').length,1049115);
 writeFileSync(path.join(artifactWork(),'reference-verification.json'),JSON.stringify({...meta,allPositiveIndependentOpens:fixture.positives.length,maximumBothLegalLedgers:524288,plus1UsesValidUrlRecordStructure:true},null,2)+'\n');
});
test('complete native16TU host JCA, exact dual-frame successor authentication and fault corpus',{skip:!enabled},()=>{
 const r=nativeResult();assert.equal(r.passed,r.cases.length);assert.equal(new Set(r.cases).size,r.passed);assert.ok(r.passed>1500);assert.equal(r.nodeReferencePositiveVectors,7);assert.equal(r.nodeReferenceNegativeVectors,fixture.negatives.length);assert.equal(r.androidArtExecuted,false);assert.equal(r.androidKeyStoreExecuted,false);assert.equal(r.storeWalCurrentGranted,false);
 console.log(JSON.stringify({hostNativeCases:r.passed,positiveVectors:r.nodeReferencePositiveVectors,negativeVectors:r.nodeReferenceNegativeVectors,work:r.work,storeWalCurrent:false}));
});
test('independent Node opens every native random prepared sample including both real maximal ledgers',{skip:!enabled},()=>{
 const r=nativeResult();assert.equal(r.nativeSealedSamples.length,7);
 for(const sample of r.nativeSealedSamples){const raw=readFileSync(path.join(r.sampleDirectory,sample.file));assert.equal(sha(raw),sample.frameSha256);const v=fixture.positives.find(v=>v.id===sample.id);const opened=openPrepared(raw,sample.scope,KEY);assert.equal(sha(opened.before),sample.beforeFrameSha256);assert.equal(sha(opened.candidate),sample.candidateFrameSha256);assert.equal(sha(opened.beforePlain),v.beforePlainSha256);assert.equal(sha(opened.candidatePlain),v.candidatePlainSha256);assert.deepEqual(opened.plain,Buffer.from(v.plainBase64,'base64'));assert.equal(raw.length,v.plainBytes+38)}
});
test('all complete16production TUs compile against SDK36 without host JSON or model stubs',{skip:!enabled},()=>{const result=compileSdk();writeFileSync(path.join(artifactWork(),'sdk-validation.json'),JSON.stringify(result,null,2)+'\n');assert.equal(result.productionTUs,16);assert.equal(result.newProductionTUs,2);console.log(JSON.stringify(result))});
test('new source boundaries stay primitive-only and author/old source input hashes unchanged',{skip:!enabled},()=>{
 for(const relative of NEW_SOURCES){const source=readFileSync(path.join(ROOT,relative),'utf8');assert.doesNotMatch(source,/^import (android\.|java\.io\.File|com\.facebook\.)/mu);assert.doesNotMatch(source,/\.getEncoded\(|\.encoded\b|forNativeContext|createKey|deleteEntry|ReactMethod/u)}
 const primitive=readFileSync(path.join(ROOT,NEW_SOURCES[1]),'utf8');assert.match(primitive,/cipher\.init\(Cipher\.ENCRYPT_MODE,existingNativeKey\)/u);assert.doesNotMatch(primitive,/fun [^(]*\([^)]*nonce/isu);
 for(const relative of OLD_SOURCES)assert.equal(hash(path.join(ROOT,relative)),before[relative]);
});
