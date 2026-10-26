package org.foundation.security
import com.facebook.react.bridge.*
import java.io.*
import java.nio.file.Files
import java.security.*
import java.security.cert.Certificate
import java.util.*
import java.util.concurrent.*
import org.json.JSONObject
/** Empty key metadata port: no AES/HMAC operation is provided or counted as Android Keystore evidence. */
class EmptyKeyStore:KeyStoreSpi(){
 override fun engineLoad(stream:InputStream?,password:CharArray?){}
 override fun engineStore(stream:OutputStream?,password:CharArray?){}
 override fun engineGetKey(alias:String,password:CharArray?):Key?=null
 override fun engineGetCertificateChain(alias:String):Array<Certificate>?=null
 override fun engineGetCertificate(alias:String):Certificate?=null
 override fun engineGetCreationDate(alias:String):Date?=null
 override fun engineSetKeyEntry(alias:String,key:Key,password:CharArray?,chain:Array<out Certificate>?){error("OS key generation not modeled")}
 override fun engineSetKeyEntry(alias:String,key:ByteArray,chain:Array<out Certificate>?){error("OS key generation not modeled")}
 override fun engineSetCertificateEntry(alias:String,cert:Certificate){error("OS key generation not modeled")}
 override fun engineDeleteEntry(alias:String){}
 override fun engineAliases():Enumeration<String> = Collections.emptyEnumeration()
 override fun engineContainsAlias(alias:String)=false
 override fun engineSize()=0
 override fun engineIsKeyEntry(alias:String)=false
 override fun engineIsCertificateEntry(alias:String)=false
 override fun engineGetCertificateAlias(cert:Certificate):String?=null
}
class EmptyProvider:Provider("AndroidKeyStore",1.0,"Test-only empty metadata; not crypto"){init {put("KeyStore.AndroidKeyStore",EmptyKeyStore::class.java.name)}}
fun p(call:(Promise)->Unit):TestPromise {val promise=TestPromise();call(promise);return promise.await()}
fun asciiJson(value:JSONObject)=buildString {for(c in value.toString()){if(c.code !in 32..126)append("\\u"+c.code.toString(16).padStart(4,'0'))else append(c)}}
fun wire(operation:String,args:Map<String,String>)=asciiJson(JSONObject().put("protocolVersion",1).put("operation",operation).put("arguments",JSONObject(args)))
fun w(module:FoundationSecurityModule,operation:String,args:Map<String,String>):JSONObject {val result=p{module.executeEncoded(wire(operation,args),it)};check(result.code==null){"$operation ${result.code}"};val raw=result.value as String;check(raw.all{it.code in 32..126});val json=JSONObject(raw);check(json.keySet()==setOf("protocolVersion","value")&&json.getInt("protocolVersion")==1);return json}
fun main(args:Array<String>){
 Security.addProvider(EmptyProvider());val scenario=args[0];val root=File(args[1]).apply{mkdirs()};val context=ReactApplicationContext(root);val module=FoundationSecurityModule(context)
 try {when(scenario){
 "claim"->{val first=p{module.claimReleaseRealm(it)};check(first.code==null&&UUID.fromString(first.value as String)!=null);check(p{module.claimReleaseRealm(it)}.code=="E_REALM")}
 "digest-signature"->{
  check(p{module.sha256("abc",it)}.value=="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");check(p{module.sha256("a".repeat(1048577),it)}.code=="E_SECURITY")
  val pair=KeyPairGenerator.getInstance("EC").apply{initialize(java.security.spec.ECGenParameterSpec("secp256r1"))}.generateKeyPair();val payload="real JCA signature";val sig=Signature.getInstance("SHA256withECDSA").apply{initSign(pair.private);update(payload.toByteArray())}.sign()
  fun input(body:String)=ReadableMap(mapOf("algorithm" to "ecdsa-p256-sha256","payload" to body,"publicKey" to Base64.getEncoder().encodeToString(pair.public.encoded),"signature" to Base64.getEncoder().encodeToString(sig)))
  check(p{module.verify(input(payload),it)}.value==true);check(p{module.verify(input("tampered"),it)}.value==false);check(p{module.verify(ReadableMap(mapOf("algorithm" to "RSA")),it)}.code=="E_SECURITY")
 }
 "inspect"->{val f=File(context.filesDir,"foundation/fixture/file.txt");f.parentFile.mkdirs();f.writeText("abc");val result=p{module.inspectFile("fixture/file.txt",it)};check(result.code==null);val value=(result.value as WritableMap).data;check(value["size"]==3.0&&value["sha256"]=="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");check(p{module.inspectFile("../file",it)}.code=="E_FILE");Files.createSymbolicLink(File(f.parentFile,"link").toPath(),f.toPath());check(p{module.inspectFile("fixture/link",it)}.code=="E_FILE");check(p{module.inspectFile("fixture",it)}.code=="E_FILE")}
 "namespace"->{for(ns in listOf("foundation-session","Foundation-Session-X","session-v2","SESSION-V2-X","../x",""))check(p{module.read(ns,"key",it)}.code=="E_STORAGE");check(p{module.read("valid","absent",it)}.value==null);check(p{module.delete("valid","absent",it)}.code==null);check(p{module.read("x","../bad",it)}.code=="E_STORAGE")}
 "invalidate-queued"->{val field=module.javaClass.getDeclaredField("queue").apply{isAccessible=true};val queue=field.get(module) as ExecutorService;val entered=CountDownLatch(1);val release=CountDownLatch(1);queue.execute{entered.countDown();release.await()};check(entered.await(3,TimeUnit.SECONDS));val accepted=TestPromise();module.sha256("abc",accepted);module.invalidate();check(p{module.sha256("late",it)}.code=="E_DISPOSED");release.countDown();check(accepted.await().code==null);check(accepted.value=="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")}
 "wire-digest-signature"->{
  val payload="NUL\u0000\u0001\u007f中文🔐";val expected=MessageDigest.getInstance("SHA-256").digest(payload.toByteArray()).joinToString(""){"%02x".format(it)}
  check(w(module,"sha256",mapOf("payload" to payload)).getString("value")==expected)
  val pair=KeyPairGenerator.getInstance("EC").apply{initialize(java.security.spec.ECGenParameterSpec("secp256r1"))}.generateKeyPair();val sig=Signature.getInstance("SHA256withECDSA").apply{initSign(pair.private);update(payload.toByteArray())}.sign()
  val args=mapOf("algorithm" to "ecdsa-p256-sha256","payload" to payload,"signature" to Base64.getEncoder().encodeToString(sig),"publicKey" to Base64.getEncoder().encodeToString(pair.public.encoded))
  check(w(module,"verify",args).getBoolean("value"));check(!w(module,"verify",args+("payload" to payload+"tamper")).getBoolean("value"))
 }
 "wire-frame-errors"->{
  val responseMethod=module.javaClass.getDeclaredMethod("wireResponse",Any::class.java).apply{isAccessible=true}
  val original="Unicode 🔐\u0000\u0001\u007fbody";val response=responseMethod.invoke(module,original) as String
  check(response.all{it.code in 32..126});check(JSONObject(response).getString("value")==original)
  val valid=wire("sha256",mapOf("payload" to "abc"))
  for(bad in listOf("[]","null",valid+" true",valid+"\u007f",valid+"\n",valid.replace("\"protocolVersion\":1","\"protocolVersion\":true"),valid.replace("\"payload\":\"abc\"","\"payload\":4"),valid.replace("\"abc\"","\"中文\""),valid.replace("\"abc\"","\"\\ud800\""),valid.replace("\"abc\"","\"\\udc00\""),"{\"protocolVersion\":1,\"protocolVersion\":1,\"operation\":\"sha256\",\"arguments\":{\"payload\":\"a\"}}", "{\"protocolVersion\":1,\"operation\":\"sha256\",\"arguments\":{\"payload\":\"a\",\"payload\":\"b\"}}",valid.replace("{","{\"extra\":\"x\",",true),wire("claimReleaseRealm",emptyMap())," ".repeat(6*1048576+4097)))check(p{module.executeEncoded(bad,it)}.code=="E_INVALID_REQUEST"){bad.take(150)}
  check(p{module.executeEncoded(wire("read",mapOf("namespace" to "session-v2-denied","key" to "key")),it)}.code=="E_STORAGE")
  check(p{module.claimReleaseRealm(it)}.code==null)
 }
 "wire-null-inspect"->{
  check(w(module,"read",mapOf("namespace" to "safe","key" to "absent")).isNull("value"));check(w(module,"delete",mapOf("namespace" to "safe","key" to "absent")).isNull("value"))
  val f=File(context.filesDir,"foundation/wire/file");f.parentFile.mkdirs();f.writeText("abc");val value=w(module,"inspectFile",mapOf("handle" to "wire/file")).getJSONObject("value");check(value.getDouble("size")==3.0)
 }
 "wire-queue"->{
  val field=module.javaClass.getDeclaredField("queue").apply{isAccessible=true};val queue=field.get(module) as ExecutorService;val entered=CountDownLatch(1);val release=CountDownLatch(1);queue.execute{entered.countDown();release.await()};check(entered.await(3,TimeUnit.SECONDS))
  val accepted=TestPromise();module.executeEncoded(wire("sha256",mapOf("payload" to "abc")),accepted);module.invalidate();check(p{module.executeEncoded(wire("sha256",mapOf("payload" to "late")),it)}.code=="E_DISPOSED");release.countDown();check(accepted.await().code==null);check(JSONObject(accepted.value as String).getString("value")=="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
 }
 "package"->{val pkg=FoundationSecurityPackage();check(pkg.getModule("wrong",context)==null);val instance=pkg.getModule("FoundationSecurity",context) as FoundationSecurityModule;check(instance.getName()=="FoundationSecurity");check(pkg.getReactModuleInfoProvider().getReactModuleInfos().keys==setOf("FoundationSecurity"));instance.invalidate()}
 else->error("unknown scenario")
 };println("PASS $scenario")}finally{module.invalidate()}
}
