import { deepLinkAndroidRelativeRoot, deepLinkKotlinPackage, deepLinkKotlinClass } from "./deeplink-native-sources.mjs";
import { androidNativeRelativeSource } from "./android-native-sources.mjs";
/** Build/run complete16TUs; generated harness is confined to candidate build.
 * Host JCA + public synthetic key, never ART/OS keys/current/WAL authority. */
import { readFileSync, writeFileSync, readdirSync, mkdirSync, mkdtempSync } from 'node:fs';
import { spawnSync } from '../../foundation-native-session/tests/native-port-process.mjs';
import { createHash } from 'node:crypto';
import { homedir,tmpdir } from 'node:os';
import path from 'node:path';
export const ROOT=path.resolve(import.meta.dirname,'../../..');
export const SOURCE_PREFIX=deepLinkAndroidRelativeRoot+'/';
export const NEW_SOURCES=['FoundationDeepLinkInboxPreparedCodecV1.kt','FoundationDeepLinkInboxPreparedCryptoV1.kt'].map(x=>androidNativeRelativeSource(x));
export const OLD_SOURCES=["FoundationDeepLinkInboxNamespaceV1.kt","FoundationDeepLinkInboxProcessOwnerV1.kt","FoundationDeepLinkInboxCodecV1.kt","FoundationDeepLinkInboxCryptoV1.kt","FoundationDeepLinkInboxBootstrapCodecV1.kt","FoundationDeepLinkInboxKeyProviderV1.kt","FoundationDeepLinkInboxFilesV1.kt","FoundationCommitAndroidFiles.kt","FoundationSessionCandidateKeyProviderV1.kt","FoundationSessionCandidateKeyPossessionV1.kt","FoundationSessionCandidateCommitmentV3.kt","FoundationDeepLinkInboxBootstrapV1.kt","FoundationDeepLinkInboxBootstrapKeysV1.kt","FoundationDeepLinkInboxBootstrapFilesV1.kt"].map(x=>androidNativeRelativeSource(x));
export const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
const HARNESS=String.raw`package ${deepLinkKotlinPackage}
import org.foundation.storage.*
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.util.Base64
import java.security.Provider
import java.security.Security
import java.security.MessageDigest
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec
private typealias P=FoundationDeepLinkInboxPreparedCryptoV1
private typealias B=FoundationDeepLinkInboxPreparedCodecV1
private typealias A=FoundationDeepLinkInboxCryptoV1
private typealias L=FoundationDeepLinkInboxCodecV1
private const val SENTINEL="PRIVATE_KEY_PAYLOAD_SENTINEL"
private class TrapKey:SecretKey{var touched=0;override fun getAlgorithm():String{touched++;throw IllegalStateException(SENTINEL)};override fun getFormat():String{touched++;throw IllegalStateException(SENTINEL)};override fun getEncoded():ByteArray{touched++;throw IllegalStateException(SENTINEL)}}
private class LookupProbe:Provider("S3aLookupProbe",1.0,"host lookup observation only"){var ciphers=0;override fun getService(type:String,algorithm:String):Service?{if(type=="Cipher")ciphers++;return null}}
private class MutatingKey(private val change:()->Unit):SecretKey{private var changed=false;private fun applyOnce(){if(!changed){changed=true;change()}};override fun getAlgorithm():String{applyOnce();return "AES"};override fun getFormat()="RAW";override fun getEncoded():ByteArray{applyOnce();return ByteArray(32){it.toByte()}}}
private fun b64(s:String)=Base64.getDecoder().decode(s)
private fun hex(s:String)=ByteArray(s.length/2){s.substring(it*2,it*2+2).toInt(16).toByte()}
private fun hash(b:ByteArray)=MessageDigest.getInstance("SHA-256").digest(b).joinToString(""){"%02x".format(it.toInt() and 255)}
private fun scope(v:JSONObject)=FoundationDeepLinkInboxCodecV1.Scope(v.getString("appId"),v.getString("inboxInstallation"),v.getString("platform"))
private fun expect(code:String,work:()->Unit){var thrown=false;try{work()}catch(e:Exception){val c=when(e){is FoundationDeepLinkInboxPreparedCryptoV1.InvalidInput,is FoundationDeepLinkInboxPreparedCodecV1.InvalidInput,is FoundationDeepLinkInboxCryptoV1.InvalidInput->"E_INVALID_REQUEST";is FoundationDeepLinkInboxPreparedCryptoV1.Capacity,is FoundationDeepLinkInboxPreparedCodecV1.Capacity,is FoundationDeepLinkInboxCryptoV1.Capacity->"E_INBOX_CAPACITY";is FoundationDeepLinkInboxPreparedCryptoV1.Authentication,is FoundationDeepLinkInboxCryptoV1.Authentication->"E_INBOX_AUTHENTICATION";else->throw e};check(c==code&&e.message==code&&e.cause==null&&!e.toString().contains(SENTINEL));thrown=true};check(thrown)}
fun main(args:Array<String>){
 val vectors=JSONObject(File(args[0]).readText());val output=File(args[1]);check(output.isDirectory)
 val key=SecretKeySpec(hex(vectors.getString("keyHex")),"AES");val probe=LookupProbe();Security.insertProviderAt(probe,1)
 val rows=JSONArray();val samples=JSONArray()
 fun test(name:String,work:()->Unit){try{work()}catch(e:Throwable){System.err.println("FAILED "+name+" ("+e.javaClass.simpleName+")");throw e};rows.put(name)}
 fun preflight(name:String,code:String="E_INVALID_REQUEST",work:(SecretKey)->Unit){test(name){val trap=TrapKey();val count=probe.ciphers;expect(code){work(trap)};check(trap.touched==0&&probe.ciphers==count)}}
 val positives=vectors.getJSONArray("positives");val negatives=vectors.getJSONArray("negatives");val first=positives.getJSONObject(0);val S=scope(first.getJSONObject("scope"));val frame=b64(first.getString("frameBase64"));val plain=b64(first.getString("plainBase64"));val structure=B.decode(plain,S);val old=structure.beforeFrame();val fresh=structure.candidateFrame();val tx=structure.transactionId
 try{
  for(i in 0 until positives.length()){
   val v=positives.getJSONObject(i);val s=scope(v.getJSONObject("scope"));val f=b64(v.getString("frameBase64"));val body=b64(v.getString("plainBase64"));val id=v.getString("id");val st=B.decode(body,s)
   test("independent-body-codec-roundtrip:"+id){check(B.encode(s,st.transactionId,st.beforeVersion,st.afterVersion,st.beforeFrame(),st.candidateFrame()).contentEquals(body));check(body.size==168+s.appId.length+st.beforeFrame().size+st.candidateFrame().size);check(st.beforeVersion==v.getLong("beforeVersion")&&st.afterVersion==v.getLong("afterVersion"))}
   test("node-golden-full-auth:"+id){val c=P.openPrepared(f,s,key);check(c.frameHash()==v.getString("frameSha256"));check(hash(c.beforeCanonicalBytes())==v.getString("beforePlainSha256")&&hash(c.candidateCanonicalBytes())==v.getString("candidatePlainSha256"));check(c.beforeVersion==v.getLong("beforeVersion")&&c.afterVersion==v.getLong("afterVersion")&&c.transactionId==v.getString("transactionId"));check(c.beforeFrame().contentEquals(st.beforeFrame())&&c.candidateFrame().contentEquals(st.candidateFrame()));check(c.candidateLedger().getJSONArray("records").length()==v.getInt("records"));L.validateSuccessor(c.beforeLedger(),c.candidateLedger(),s)}
   test("native-random-seal-full-auth:"+id){val raw=P.sealPrepared(st.beforeFrame(),st.candidateFrame(),s,tx,key);val twice=P.sealPrepared(st.beforeFrame(),st.candidateFrame(),s,tx,key);check(raw.size==body.size+38&&!raw.copyOfRange(10,22).contentEquals(twice.copyOfRange(10,22)));val c=P.openPrepared(raw,s,key);check(c.beforeFrame().contentEquals(st.beforeFrame())&&c.candidateFrame().contentEquals(st.candidateFrame()));val file=File(output,"native-sealed-"+i+".bin");file.writeBytes(raw);samples.put(JSONObject().put("id",id).put("scope",v.getJSONObject("scope")).put("file",file.name).put("bytes",raw.size).put("frameSha256",hash(raw)).put("beforeFrameSha256",hash(st.beforeFrame())).put("candidateFrameSha256",hash(st.candidateFrame()))) }
  }
  for(i in 0 until negatives.length()){
   val v=negatives.getJSONObject(i);val f=b64(v.getString("frameBase64"));val s=scope(v.getJSONObject("scope"));val id=v.getString("id");val code=v.getString("error")
   if(id=="real-ledger-maximum-plus1")preflight("real-maximum-plus1-before-key",code){P.openPrepared(f,s,it)}
   else test("authenticated-negative:"+id){expect(code){P.openPrepared(f,s,key)}}
  }
  for(n in 0 until P.MIN_FRAME_BYTES)preflight("short-outer-"+n){P.openPrepared(frame.copyOf(n),S,it)}
  for(i in 0..5)preflight("outer-header-byte-"+i){val f=frame.copyOf();f[i]=(f[i].toInt() xor 255).toByte();P.openPrepared(f,S,it)}
  for(n in listOf(0L,1L,27L,28L,274L,4294967295L,frame.size.toLong()-11,frame.size.toLong()-9))preflight("outer-u32-"+n){val f=frame.copyOf();for(i in 0..3)f[6+i]=(n ushr(24-8*i)).toByte();P.openPrepared(f,S,it)}
  for(n in listOf(1,2,16,32))preflight("outer-truncated-"+n){P.openPrepared(frame.copyOf(frame.size-n),S,it)}
  for(n in listOf(1,2,32))preflight("outer-trailing-"+n){P.openPrepared(frame+ByteArray(n),S,it)}
  preflight("outer-capacity-max-plus1","E_INBOX_CAPACITY"){P.openPrepared(ByteArray(P.MAX_FRAME_BYTES+1),S,it)}
  preflight("active-role-cannot-open-as-prepare"){P.openPrepared(old,S,it)}
  preflight("prepared-role-cannot-open-as-active"){A.openActive(frame,S,it)}
  for(i in 10 until frame.size)test("each-outer-sealed-byte-"+i){val f=frame.copyOf();f[i]=(f[i].toInt() xor 1).toByte();expect("E_INBOX_AUTHENTICATION"){P.openPrepared(f,S,key)}}
  for(n in 0 until plain.size)test("each-body-truncation-"+n){expect("E_INVALID_REQUEST"){B.decode(plain.copyOf(n),S)}}
  test("body-capacity-max-plus1"){expect("E_INBOX_CAPACITY"){B.decode(ByteArray(B.MAX_PLAIN_BYTES+1),S)}}
  val badScopes=listOf(S.copy(appId=""),S.copy(appId="-bad"),S.copy(appId="a b"),S.copy(appId="a".repeat(257)),S.copy(appId="中文"),S.copy(inboxInstallation="bad"),S.copy(inboxInstallation="AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"),S.copy(platform="ios"),S.copy(platform=""))
  for((i,s)in badScopes.withIndex()){preflight("scope-open-"+i){P.openPrepared(frame,s,it)};preflight("scope-seal-"+i){P.sealPrepared(old,fresh,s,tx,it)}}
  for(s in listOf(S.copy(appId="com.other.synthetic"),S.copy(inboxInstallation="22222222-2222-4222-8222-222222222222")))test("wrong-scope-auth-"+s.appId){expect("E_INBOX_AUTHENTICATION"){P.openPrepared(frame,s,key)}}
  for(id in listOf("","bad","AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA","0".repeat(256)))preflight("bad-tx-"+id.length){P.sealPrepared(old,fresh,S,id,it)}
  for(index in 0..5){
   preflight("bad-before-header-"+index){val f=old.copyOf();f[index]=(f[index].toInt() xor 255).toByte();P.sealPrepared(f,fresh,S,tx,it)}
   preflight("bad-candidate-header-before-any-cipher-"+index){val f=fresh.copyOf();f[index]=(f[index].toInt() xor 255).toByte();P.sealPrepared(old,f,S,tx,it)}
  }
  preflight("oversize-before-frame","E_INBOX_CAPACITY"){P.sealPrepared(ByteArray(A.MAX_FRAME_BYTES+1),fresh,S,tx,it)}
  preflight("oversize-candidate-before-any-cipher","E_INBOX_CAPACITY"){P.sealPrepared(old,ByteArray(A.MAX_FRAME_BYTES+1),S,tx,it)}
  for(n in listOf(0,1,38))preflight("short-candidate-before-any-cipher-"+n){P.sealPrepared(old,fresh.copyOf(n),S,tx,it)}
  test("wrong-real-synthetic-key"){expect("E_INBOX_AUTHENTICATION"){P.openPrepared(frame,S,SecretKeySpec(ByteArray(32){99},"AES"))}}
  test("valid-open-throwing-key-opaque"){val trap=TrapKey();expect("E_INBOX_AUTHENTICATION"){P.openPrepared(frame,S,trap)};check(trap.touched>0)}
  test("valid-seal-throwing-key-opaque"){val trap=TrapKey();expect("E_INBOX_AUTHENTICATION"){P.sealPrepared(old,fresh,S,tx,trap)};check(trap.touched>0)}
  test("seal-authenticates-before-frame"){val f=old.copyOf();f[f.lastIndex]=(f.last().toInt() xor 1).toByte();expect("E_INBOX_AUTHENTICATION"){P.sealPrepared(f,fresh,S,tx,key)}}
  test("seal-authenticates-candidate-frame"){val f=fresh.copyOf();f[f.lastIndex]=(f.last().toInt() xor 1).toByte();expect("E_INBOX_AUTHENTICATION"){P.sealPrepared(old,f,S,tx,key)}}
  test("seal-rejects-nonsuccessor-even-individually-valid"){expect("E_INVALID_REQUEST"){P.sealPrepared(old,old,S,tx,key)}}
  test("codec-structure-is-not-a-ledger-authority"){val wrong=B.encode(S,tx,2,3,old,fresh);check(B.decode(wrong,S).beforeVersion==2L)}
  test("real-maximum-exact-ledgers-and-frame"){val v=positives.getJSONObject(positives.length()-1);val f=b64(v.getString("frameBase64"));val c=P.openPrepared(f,scope(v.getJSONObject("scope")),key);check(c.beforeCanonicalBytes().size==524288&&c.candidateCanonicalBytes().size==524288&&f.size==1049114&&v.getInt("plainBytes")==1049076&&c.beforeLedger().getJSONArray("records").length()==32);check(c.beforeLedger().getLong("version")==1L&&c.candidateLedger().getLong("version")==2L)}
  test("candidate-deep-copy-opaque"){val original=frame.copyOf();val c=P.openPrepared(original,S,key);original.fill(0);c.beforeFrame().fill(0);c.candidateFrame().fill(0);c.beforeCanonicalBytes().fill(0);c.candidateCanonicalBytes().fill(0);c.beforeLedger().put("version",99);c.candidateLedger().put("version",99);check(c.beforeVersion==1L&&c.afterVersion==2L&&c.beforeLedger().getLong("version")==1L&&c.candidateLedger().getLong("version")==2L&&c.frameHash()==first.getString("frameSha256"));check(c.toString()=="PreparedCandidate(private-not-current)"&&!c.toString().contains(S.appId)&&!c.toString().contains(S.inboxInstallation))}
  test("structure-deep-copy-opaque"){val raw=plain.copyOf();val st=B.decode(raw,S);raw.fill(0);st.beforeFrame().fill(0);st.candidateFrame().fill(0);st.beforeHash().fill(0);st.candidateHash().fill(0);check(st.beforeFrame().contentEquals(old)&&st.candidateFrame().contentEquals(fresh)&&st.toString()=="PreparedStructure(private-not-authenticated)")}
  test("candidate-and-structure-constructors-closed"){for(c in listOf(FoundationDeepLinkInboxPreparedCryptoV1.PreparedCandidate::class.java,FoundationDeepLinkInboxPreparedCodecV1.Structure::class.java))check(c.declaredConstructors.filter{!it.isSynthetic}.all{java.lang.reflect.Modifier.isPrivate(it.modifiers)})}
  test("seal-snapshots-both-inputs-before-key-callback"){val a=old.copyOf();val b=fresh.copyOf();val k=MutatingKey{a.fill(0);b.fill(0)};val sealed=P.sealPrepared(a,b,S,tx,k);val opened=P.openPrepared(sealed,S,key);check(opened.beforeFrame().contentEquals(old)&&opened.candidateFrame().contentEquals(fresh))}
  test("open-snapshots-raw-before-key-callback"){val original=frame.copyOf();val opened=P.openPrepared(original,S,MutatingKey{original.fill(0)});check(opened.frameHash()==first.getString("frameSha256"))}
  test("nonce-64-random-samples-no-duplicate"){val seen=HashSet<String>();repeat(64){val f=P.sealPrepared(old,fresh,S,tx,key);check(seen.add(Base64.getEncoder().encodeToString(f.copyOfRange(10,22))))};check(seen.size==64)}
  print(JSONObject().put("passed",rows.length()).put("cases",rows).put("nodeReferencePositiveVectors",positives.length()).put("nodeReferenceNegativeVectors",negatives.length()).put("nativeSealedSamples",samples).put("cipherLookupObservations",probe.ciphers).put("completeProductionTUs",16).put("androidArtExecuted",false).put("androidKeyStoreExecuted",false).put("storeWalCurrentGranted",false).put("nativeKeyModel","public synthetic SecretKeySpec; real host JCA AES/GCM"))
 }finally{Security.removeProvider(probe.name)}
}
`;
let retainedWork;
export function artifactWork(){if(retainedWork)return retainedWork;const base=process.env.FOUNDATION_ANDROID_INBOX_PREPARED_ARTIFACTS??tmpdir();mkdirSync(base,{recursive:true});return retainedWork=mkdtempSync(path.join(base,'c05-prepared-'))}
let prepared;
export function environment() {
 if(prepared)return prepared;
 const work=artifactWork();
 const java=process.env.FOUNDATION_NATIVE_TEST_JAVA??'/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java';
 const cache=process.env.FOUNDATION_KOTLIN_MAVEN_CACHE??path.join(homedir(),'.gradle/caches/modules-2/files-2.1');
 function jar(dir){for(const e of readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isFile()&&p.endsWith('.jar'))return p;if(e.isDirectory()){const found=jar(p);if(found)return found}}}
 const coords=['org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20','org.jetbrains.kotlin/kotlin-stdlib/2.1.20','org.jetbrains.kotlin/kotlin-script-runtime/2.1.20','org.jetbrains.kotlin/kotlin-reflect/1.6.10','org.jetbrains.intellij.deps/trove4j/1.0.20181211','org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0','org.jetbrains/annotations/13.0'];
 const jars=coords.map(c=>jar(path.join(cache,c)));const json=jar(path.join(cache,'org.json/json/20180813'));
 const sdk=process.env.ANDROID_HOME??path.join(homedir(),'Library/Android/sdk');const android=path.join(sdk,'platforms/android-36/android.jar');
 const cp=[jars[1],jars.at(-1),json,android].join(':');const compiler=['-cp',jars.join(':'),'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler','-no-stdlib','-no-reflect','-jvm-target','17'];
 let commandId=0;
 function command(bin,args,timeout=180000){const id=++commandId;const r=spawnSync(bin,args,{cwd:ROOT,encoding:'utf8',timeout,maxBuffer:16*1024*1024});writeFileSync(path.join(work,'command-'+id+'.log'),JSON.stringify({bin,args,status:r.status,error:r.error?.message})+'\n'+(r.stdout??'')+'\nSTDERR\n'+(r.stderr??''));if(r.status!==0)throw Error('command failed; retained '+path.join(work,'command-'+id+'.log'));return r.stdout.trim()}
 const harness=path.join(work,'PreparedRunner.kt');writeFileSync(harness,HARNESS);const classes=path.join(work,'classes');
 command(java,[...compiler,'-classpath',cp,'-d',classes,...[...OLD_SOURCES,...NEW_SOURCES].map(s=>path.join(ROOT,s)),harness]);
 return prepared={work,java,jars,json,android,cp,compiler,classes,command};
}
let result;
export function nativeResult(){if(result)return result;const e=environment();const output=path.join(e.work,'samples');mkdirSync(output);const raw=e.command(e.java,['-Xmx768m','-cp',e.classes+':'+e.cp,deepLinkKotlinClass('PreparedRunnerKt'),path.join(ROOT,'packages/tooling/tests/fixtures/c05-inbox-prepared-v1-vectors.json'),output]);const parsed=JSON.parse(raw);writeFileSync(path.join(e.work,'native-summary.json'),JSON.stringify(parsed,null,2)+'\n');return result={...parsed,work:e.work,sampleDirectory:output}}
export function compileSdk(){const e=environment();e.command(e.java,[...e.compiler,'-classpath',[e.jars[1],e.jars.at(-1),e.android].join(':'),'-d',path.join(e.work,'sdk-classes'),...[...OLD_SOURCES,...NEW_SOURCES].map(s=>path.join(ROOT,s))]);return {productionTUs:OLD_SOURCES.length+NEW_SOURCES.length,newProductionTUs:2,platform:'android-36',androidJarSha256:hash(e.android),work:e.work,androidArtExecuted:false,osKeysOrStoreWalCurrent:false}}
