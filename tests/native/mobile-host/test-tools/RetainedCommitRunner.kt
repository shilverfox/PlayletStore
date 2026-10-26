package org.foundation.session
import org.foundation.http.*
import org.foundation.storage.*
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.file.Files
import java.nio.file.StandardOpenOption
import java.nio.file.StandardCopyOption
import java.nio.channels.FileChannel
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec
import javax.crypto.spec.GCMParameterSpec
fun main(args:Array<String>){
 val input=JSONObject(File(args[0]).readText());val root=File(input.getString("root")).apply{mkdirs()};val app=input.optString("appId","com.boilerplate");val installation=input.optString("installation","installation-a");val names=listOf("network","debug","commit");val anchorsFile=File(root,"protected.json");val outerFile=File(root,"outer.prepare");val expectedFile=File(root,"expected.json");val result=JSONObject();var syncs=0;var advances=0;var payloadValidations=0;var authorityChecks=0
 fun sync(dir:File){syncs++;FileChannel.open(dir.toPath(),StandardOpenOption.READ).use{it.force(true)}}
 fun atomic(file:File,bytes:ByteArray){val temp=File(file.parentFile,"provider.part");FileOutputStream(temp).use{it.write(bytes);it.fd.sync()};Files.move(temp.toPath(),file.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);sync(file.parentFile)}
 fun anchors()=if(anchorsFile.exists())JSONObject(anchorsFile.readText())else JSONObject()
 fun fromJson(v:JSONObject)=FoundationCommitFloor(v.getLong("version"),v.getString("digest"))
 fun json(f:FoundationCommitFloor?):Any=f?.let{JSONObject().put("version",it.version).put("digest",it.digest)}?:JSONObject.NULL
 fun same(a:Any,b:Any)=JSONObject(JSONObject().put("v",a).toString()).similar(JSONObject(JSONObject().put("v",b).toString()))
 fun crypt(raw:ByteArray,encrypt:Boolean,purpose:String):ByteArray {val c=Cipher.getInstance("AES/GCM/NoPadding");val key=SecretKeySpec(ByteArray(32){9},"AES");if(encrypt)c.init(Cipher.ENCRYPT_MODE,key)else{check(raw.size>=28);c.init(Cipher.DECRYPT_MODE,key,GCMParameterSpec(128,raw.copyOfRange(0,12)))};c.updateAAD((app+"\u0000"+installation+"\u0000"+purpose).toByteArray());return if(encrypt)c.iv+c.doFinal(raw)else c.doFinal(raw.copyOfRange(12,raw.size))}
 val provider=object:FoundationCommitAnchors{
  override fun current(name:String):FoundationCommitFloor?=anchors().optJSONObject(name)?.let{fromJson(it)}
  override fun advance(name:String,target:FoundationCommitFloor){advances++;val a=anchors();check(target.version==(a.optJSONObject(name)?.getLong("version")?:0)+1);a.put(name,json(target));atomic(anchorsFile,a.toString().toByteArray())}
  override fun prune(name:String){}
 }
 var cut=input.optString("cut")
 val wal=FoundationRecoverableCommit(root,"state.enc","session",app,installation,1048576,names,provider,{crypt(it,true,"inner")},{crypt(it,false,"inner")},::sync,{bytes,floors->payloadValidations++;FoundationMetadataCommitPolicy.session(JSONObject(crypt(bytes,false,"candidate").toString(Charsets.UTF_8)),floors)},{Files.isSymbolicLink(it.toPath())},{a,b->Files.move(a.toPath(),b.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);Unit},{},{point->
  if(input.optBoolean("corruptReadback")&&point=="prepared"){val f=File(root,"commit.prepare");val b=f.readBytes();b[b.size-1]=(b.last().toInt() xor 1).toByte();f.writeBytes(b)}
  if(point==cut){cut="";throw IllegalStateException("cut:"+point)}
 })
 fun payload(changed:Boolean)=JSONObject().put("networkRetirements",JSONArray(if(changed)listOf("a".repeat(64))else emptyList<String>())).put("debugRegistry",if(changed)JSONObject().put("schemaVersion",2).put("records",JSONArray()).put("handoffEscrow",JSONObject.NULL)else JSONObject.NULL).put("public",JSONObject().put("generation",7).put("revision",if(changed)2 else 1)).put("credentials","synthetic-host-model-only")
 fun expected()=JSONObject(expectedFile.readText())
 // Test-native outer authority: real AES-GCM/readback and exact full source /
 // plan comparison. It is not the future complete composite migration provider.
 fun validateOuter(plan:JSONObject){
  authorityChecks++;check(outerFile.isFile){"Prepared authority missing"};val raw=outerFile.readBytes();check(raw.size<=4194304)
  val outer=JSONObject(crypt(raw,false,"outer").toString(Charsets.UTF_8));check(outer.keys().asSequence().toSet()==setOf("purpose","appId","installation","sourceCipherHash","sourceFloors","inner"));check(outer.getString("purpose")=="prepared-test-native-outer"&&outer.getString("appId")==app&&outer.getString("installation")==installation)
  check(outer.getJSONObject("inner").similar(plan)){"Prepared authority plan mismatch"};check(outer.getString("sourceCipherHash")==plan.getString("beforeCipherHash")){"Prepared source hash"}
  val source=outer.getJSONObject("sourceFloors");check(source.keys().asSequence().toSet()==names.toSet());val rows=plan.getJSONArray("floors");check(rows.length()==names.size)
  var beforeSeen=false
  for(i in names.indices){val row=rows.getJSONObject(i);check(row.getString("name")==names[i]);val before=row.get("before");val after=row.get("after");check(same(source.get(names[i]),before)){"Prepared full source floor"};val observed=json(provider.current(names[i]));val atBefore=same(observed,before);val atAfter=same(observed,after);check(atBefore||atAfter){"Prepared full observed floor"};if(!same(before,after)){if(atBefore)beforeSeen=true else check(!beforeSeen){"Prepared full source prefix"}}}
 }
 RandomAccessFile(File(root,"state.lock"),"rw").use{lock->lock.channel.lock().use{
  try{
   when(input.getString("action")){
    "init"->{wal.commit(crypt(payload(false).toString().toByteArray(),true,"candidate"),null,mapOf("network" to null,"debug" to null));val source=anchors();val targetPayload=payload(true);val candidate=crypt(targetPayload.toString().toByteArray(),true,"candidate");val h=FoundationRecoverableCommit.hash(candidate);val network=FoundationNetworkFenceGuard.retirementDigest(listOf("a".repeat(64)));val debug=FoundationDebugIdentityRegistry.digest(targetPayload.get("debugRegistry"));val after=mapOf("network" to FoundationCommitFloor(1,network),"debug" to FoundationCommitFloor(1,debug),"commit" to FoundationCommitFloor(provider.current("commit")!!.version+1,h));val rows=JSONArray(names.map{n->JSONObject().put("name",n).put("before",json(provider.current(n))).put("after",json(after[n]))});val plan=JSONObject().put("formatVersion",1).put("transactionId","12345678-1234-1234-1234-123456789abc").put("domain","session").put("appId",app).put("installation",installation).put("beforeCipherHash",wal.activeHash()).put("candidateHash",h).put("candidateCipher",java.util.Base64.getEncoder().encodeToString(candidate)).put("floors",rows);atomic(expectedFile,plan.toString().toByteArray());val fullSource=JSONObject();names.forEach{fullSource.put(it,source.opt(it)?:JSONObject.NULL)};val outer=JSONObject().put("purpose","prepared-test-native-outer").put("appId",app).put("installation",installation).put("sourceCipherHash",wal.activeHash()).put("sourceFloors",fullSource).put("inner",plan);atomic(outerFile,crypt(outer.toString().toByteArray(),true,"outer"));result.put("candidateHash",h)}
    "prepared"->{val plan=expected();input.optJSONObject("patch")?.let{p->p.keys().forEach{plan.put(it,p.get(it))}};val status=if(input.optBoolean("retain"))wal.commitPreparedRetainingInner(plan,::validateOuter)else wal.commitPrepared(plan,::validateOuter);result.put("status",status.name)}
    "preparedExactPrecision"->{val p=expected();p.put("formatVersion",java.math.BigDecimal(input.getString("value")));wal.commitPreparedRetainingInner(p,::validateOuter)}
    "inspectRetained"->{val v=wal.inspectRetainedInner(expected(),::validateOuter);result.put("transactionId",v.transactionId).put("candidateCipherHash",v.candidateCipherHash).put("journalCipherHash",v.journalCipherHash)}
    "final"->{val p=expected();wal.inspectRetainedInner(p,::validateOuter);atomic(File(root,"final.receipt"),crypt(p.toString().toByteArray(),true,"final"))}
    "releaseRetained"->{wal.releaseRetainedInnerAfterFinal(expected()){p->validateOuter(p);val final=File(root,"final.receipt");check(final.isFile){"FINAL missing"};check(JSONObject(crypt(final.readBytes(),false,"final").toString(Charsets.UTF_8)).similar(p)){"FINAL mismatch"}}}
    "deleteFinal"->File(root,"final.receipt").delete()
    "ordinary"->{val plan=expected();val rows=plan.getJSONArray("floors");val after=names.dropLast(1).associateWith{n->(0 until rows.length()).map{rows.getJSONObject(it)}.first{it.getString("name")==n}.let{if(it.isNull("after"))null else fromJson(it.getJSONObject("after"))}};wal.commit(java.util.Base64.getDecoder().decode(plan.getString("candidateCipher")),plan.getString("beforeCipherHash"),after)}
    "recover"->wal.recover()
    "deleteInner"->File(root,"commit.prepare").delete()
    "deleteOuter"->outerFile.delete()
    "corruptOuter"->{val b=outerFile.readBytes();b[b.size-1]=(b.last().toInt() xor 1).toByte();outerFile.writeBytes(b)}
    "setFloor"->{val a=anchors();val name=input.getString("name");if(input.isNull("floor"))a.remove(name)else a.put(name,input.get("floor"));atomic(anchorsFile,a.toString().toByteArray())}
    "writeActiveCandidate"->File(root,"state.enc").writeBytes(java.util.Base64.getDecoder().decode(expected().getString("candidateCipher")))
    "writeThirdActive"->File(root,"state.enc").writeBytes("third-unrelated-cipher".toByteArray())
    "tamperAuthenticatedSource"->{val outer=JSONObject(crypt(outerFile.readBytes(),false,"outer").toString(Charsets.UTF_8));outer.getJSONObject("sourceFloors").put("network",JSONObject().put("version",5).put("digest","f".repeat(64)));atomic(outerFile,crypt(outer.toString().toByteArray(),true,"outer"))}
    "describe"->{result.put("plan",expected());if(File(root,"commit.prepare").exists())result.put("inner",JSONObject(crypt(File(root,"commit.prepare").readBytes(),false,"inner").toString(Charsets.UTF_8)))}
    else->error("action")
   };result.put("ok",true)
  }catch(e:Exception){result.put("error",e.message?:e.javaClass.simpleName)}
  result.put("advances",advances).put("syncs",syncs).put("payloadValidations",payloadValidations).put("authorityChecks",authorityChecks).put("activeHash",wal.activeHash()?:JSONObject.NULL).put("floors",anchors()).put("innerExists",File(root,"commit.prepare").exists())
 }}
 print(result.toString())
}