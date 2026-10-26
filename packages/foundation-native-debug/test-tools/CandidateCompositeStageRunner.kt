package org.foundation.session
import org.foundation.http.*
import org.foundation.storage.*
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.nio.channels.FileChannel
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec
import javax.crypto.spec.GCMParameterSpec
fun main(args:Array<String>){
 val input=JSONObject(File(args[0]).readText());val root=File(input.getString("root")).apply{mkdirs()};val app="synthetic.composite.test";val install="installation-a";val dir=File(root,"network-legacy-v3");val names=listOf("network","debug","commit");val anchorFile=File(root,"protected.json");var syncs=0;var advances=0;var stable=0;var sources=0;var targets=0;var refs=0;var authorities=0;var outerPhysical=0;val result=JSONObject()
 var cut=input.optString("cut")
 fun cutting(point:String){if(cut==point){cut="";if(input.optBoolean("kill"))Runtime.getRuntime().halt(137);error("cut:"+point)}}
 fun sync(d:File){syncs++;FileChannel.open(d.toPath(),StandardOpenOption.READ).use{it.force(true)}}
 fun atomic(f:File,b:ByteArray){val t=File(f.parentFile,"test-provider.part");FileOutputStream(t).use{it.write(b);it.fd.sync()};Files.move(t.toPath(),f.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);sync(f.parentFile)}
 fun crypt(aad:ByteArray,b:ByteArray,encrypt:Boolean):ByteArray{val c=Cipher.getInstance("AES/GCM/NoPadding");val k=SecretKeySpec(ByteArray(32){it.toByte()},"AES");if(encrypt)c.init(Cipher.ENCRYPT_MODE,k)else{check(b.size>=28);c.init(Cipher.DECRYPT_MODE,k,GCMParameterSpec(128,b.copyOfRange(0,12)))};c.updateAAD(aad);return if(encrypt)c.iv+c.doFinal(b)else c.doFinal(b.copyOfRange(12,b.size))}
 fun encrypt(b:ByteArray,p:String)=crypt(p.toByteArray(),b,true)
 fun clear(b:ByteArray,p:String)=crypt(p.toByteArray(),b,false)
 fun hash(b:ByteArray)=FoundationRecoverableCommit.hash(b)
 fun same(a:JSONObject,b:JSONObject)=JSONObject(a.toString()).similar(JSONObject(b.toString()))
 fun anchor()=if(anchorFile.exists())JSONObject(anchorFile.readText())else JSONObject()
 fun floor(j:JSONObject)=FoundationCommitFloor(j.getLong("version"),j.getString("digest"))
 fun fj(f:FoundationCommitFloor?):Any=f?.let{JSONObject().put("version",it.version).put("digest",it.digest)}?:JSONObject.NULL
 val anchors=object:FoundationCommitAnchors{
  override fun current(n:String)=anchor().optJSONObject(n)?.let(::floor)
  override fun advance(n:String,t:FoundationCommitFloor){advances++;val j=anchor();check(t.version==(j.optJSONObject(n)?.getLong("version")?:0)+1);j.put(n,fj(t));atomic(anchorFile,j.toString().toByteArray())}
  override fun prune(n:String){}
 }
 fun padded(s:String):ByteArray{val b=s.toByteArray();return if(input.optBoolean("maxSession")){check(b.size<=1048548);b+ByteArray(1048548-b.size){32}}else b}
 fun decode(b:ByteArray)=JSONObject(clear(b,"session-payload").toString(Charsets.UTF_8))
 fun strict(j:JSONObject,keys:Set<String>){check(j.keys().asSequence().toSet()==keys){"test-native exact schema"}}
 fun validatePayload(b:ByteArray,f:Map<String,FoundationCommitFloor?>){val j=decode(b);strict(j,setOf("schema","keys","ref","public","credential"));check(j.getString("credential")=="synthetic-no-real-secret");strict(j.getJSONObject("public"),setOf("generation","revision"));val keys=(0 until j.getJSONArray("keys").length()).map{j.getJSONArray("keys").getString(it)};if(j.getInt("schema")==2){check(j.isNull("ref"));FoundationNetworkFenceGuard.verifyRetirementFloor(keys,f["network"]?.digest)}else{check(j.getInt("schema")==3&&keys.isEmpty());check(j.getJSONObject("ref").getString("sourceSetDigest")==f["network"]?.digest||f["network"]==null)};check(f["commit"]?.digest==hash(b))}
 val wal=FoundationRecoverableCommit(root,"state.enc","session",app,install,1048576,names,anchors,{encrypt(it,"inner")},{clear(it,"inner")},::sync,::validatePayload,{Files.isSymbolicLink(it.toPath())},{a,b->Files.move(a.toPath(),b.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);Unit},{},{cutting("wal:"+it)})
 val fs=object:FoundationNetworkCompositeFiles{
  override fun symbolic(f:File)=Files.isSymbolicLink(f.toPath())
  override fun read(f:File,limit:Int):ByteArray?{if(!Files.exists(f.toPath(),java.nio.file.LinkOption.NOFOLLOW_LINKS))return null;check(!symbolic(f)&&f.isFile&&f.length() in 1..limit.toLong());return f.readBytes().also{check(it.size<=limit)}}
  override fun writeExclusiveSynced(f:File,b:ByteArray){Files.newOutputStream(f.toPath(),StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE).use{it.write(if(input.optBoolean("shortWrite"))b.copyOf(b.size-1)else b)};FileChannel.open(f.toPath(),StandardOpenOption.WRITE).use{it.force(true)};cutting(if(File(dir,"outer.prepare").exists())"asset:temp" else "outer:temp")}
  override fun replace(a:File,b:File){Files.move(a.toPath(),b.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);cutting(b.name+":rename")}
  override fun sync(d:File){sync(d);if(d==dir){if(File(dir,"negative.enc").exists())cutting("asset:durable")else if(File(dir,"outer.prepare").exists())cutting("outer:durable")}}
  override fun available(d:File)=input.optLong("available",100L*1024*1024)
 }
 val crypto=object:FoundationNetworkCompositeCrypto{override fun seal(a:ByteArray,p:ByteArray):ByteArray{val outer=a.toString(Charsets.UTF_8).startsWith("session-v3-network-legacy-migration\n");val clear=if(outer)p+ByteArray(input.optInt("outerPadding",0)){32}else p;val c=crypt(a,clear,true);if(outer)outerPhysical=JSONObject().put("formatVersion",1).put("transactionId","outer-a").put("cipher",FoundationNetworkLegacyComposite.encode(c)).toString().toByteArray().size;return c};override fun open(a:ByteArray,c:ByteArray)=crypt(a,c,false)}
 val session=object:FoundationNetworkCompositeRetainedSession{
  override fun floors()=names.associateWith{anchors.current(it)}
  override fun decodeInnerWithoutRecovery(c:ByteArray)=JSONObject(clear(c,"inner").toString(Charsets.UTF_8))
  override fun rawReference(c:ByteArray):JSONObject?{refs++;val j=decode(c);strict(j,setOf("schema","keys","ref","public","credential"));check(j.getInt("schema") in 2..3);return if(j.isNull("ref"))null else j.getJSONObject("ref")}
  override fun validateSource(c:ByteArray,s:JSONObject,k:List<String>){sources++;val j=decode(c);check(j.getInt("schema")==2);validatePayload(c,floors());val keys=(0 until j.getJSONArray("keys").length()).map{j.getJSONArray("keys").getString(it)};check(k==keys&&s.getString("sourceSessionCipherHash")==hash(c));names.forEach{n->val observed=JSONObject().put("v",fj(anchors.current(n)));check(same(observed,JSONObject().put("v",s.getJSONObject("sourceFloors").get(n))))}}
  override fun validateTarget(c:ByteArray,r:JSONObject,a:JSONObject,f:Map<String,FoundationCommitFloor?>){targets++;val j=decode(c);check(j.getInt("schema")==3&&same(j.getJSONObject("ref"),r));check(a.getString("assetId")==r.getString("assetId"));validatePayload(c,f)}
  override fun validateStable(c:ByteArray,r:JSONObject?){stable++;validatePayload(c,floors());val actual=rawReference(c);check(if(r==null)actual==null else actual!=null&&same(actual,r))}
  override fun commitPrepared(p:JSONObject,v:(JSONObject)->Unit)=wal.commitPrepared(p){authorities++;v(it)}
  override fun commitPreparedRetainingInner(p:JSONObject,v:(JSONObject)->Unit)=wal.commitPreparedRetainingInner(p){authorities++;v(it)}
  override fun inspectRetainedInner(p:JSONObject,v:(JSONObject)->Unit)=wal.inspectRetainedInner(p){authorities++;v(it)}
  override fun releaseRetainedInnerAfterFinal(p:JSONObject,v:(JSONObject)->Unit)=wal.releaseRetainedInnerAfterFinal(p){authorities++;v(it)}
 }
 val engine=FoundationNetworkLegacyComposite(root,app,install,fs,crypto,session)
 fun request()=JSONObject(File(root.parentFile,root.name+"-test-request.json").readText())
 val rawFile=File(root.parentFile,root.name+"-test-exact-outer")
 fun exact()=rawFile.readBytes()
 fun bound(p:JSONObject){check(!input.optBoolean("denyBound")){"Synthetic BOUND proof denied"};check(p.similar(request())){"Synthetic BOUND plan mismatch"};check(hash(exact())==File(root.parentFile,root.name+"-test-bound-hash").readText()){"Synthetic BOUND hash mismatch"}}
 fun preflight(p:JSONObject,n:Int){check(!input.optBoolean("denyBudget")){"Synthetic phase budget denied"};check(p.similar(request())&&n==exact().size)}
 fun finalProof(p:JSONObject){bound(p);val file=File(root.parentFile,root.name+"-test-final");check(file.exists()){"Synthetic FINAL missing"};val proof=JSONObject(clear(file.readBytes(),"final").toString(Charsets.UTF_8));check(proof.getString("outerHash")==hash(exact())&&proof.getString("sessionTransactionId")==p.getString("sessionTransactionId")){"Synthetic FINAL mismatch"}}

 var parentMutationApplied=false
 fun changeParent(point:String){
  if(parentMutationApplied||input.optString("parentAt")!=point)return
  parentMutationApplied=true
  val kind=input.getString("parentMutation")
  val changed=if(kind=="source-replace")root else dir
  val saved=File(changed.parentFile,changed.name+"-parent-saved")
  Files.move(changed.toPath(),saved.toPath(),StandardCopyOption.ATOMIC_MOVE)
  if(kind=="target-symlink")Files.createSymbolicLink(changed.toPath(),saved.toPath())else{
   Files.createDirectory(changed.toPath(),java.nio.file.attribute.PosixFilePermissions.asFileAttribute(java.nio.file.attribute.PosixFilePermissions.fromString("rwx------")))
   // Move original children, retaining SAME file inode/raw. Only parent inode
   // changes, isolating the exact static gap (file checks alone still pass).
   saved.listFiles()!!.forEach{Files.move(it.toPath(),File(changed,it.name).toPath(),StandardCopyOption.ATOMIC_MOVE)}
  }
 }
 val stageFiles=object:FoundationSessionCandidateCompositeStageV1.Files {
  fun path(s:FoundationSessionCandidateCompositeStageV1.Slot)=File(root,s.relative)
  override fun guard(){check(root.isDirectory&&!Files.isSymbolicLink(root.toPath()))}
  override fun read(s:FoundationSessionCandidateCompositeStageV1.Slot):ByteArray?{val f=path(s);if(!Files.exists(f.toPath(),java.nio.file.LinkOption.NOFOLLOW_LINKS))return null;check(!Files.isSymbolicLink(f.toPath())&&f.isFile&&(Files.getAttribute(f.toPath(),"unix:nlink") as Number).toInt()==1);check(Files.getPosixFilePermissions(f.toPath())==java.nio.file.attribute.PosixFilePermissions.fromString("rw-------"));check(f.length() in 1..4194304);return f.readBytes()}
  override fun writeTempSynced(raw:ByteArray){val p=path(FoundationSessionCandidateCompositeStageV1.Slot.TEMP).toPath();Files.newByteChannel(p,setOf(StandardOpenOption.WRITE,StandardOpenOption.CREATE_NEW),java.nio.file.attribute.PosixFilePermissions.asFileAttribute(java.nio.file.attribute.PosixFilePermissions.fromString("rw-------"))).use{it.write(java.nio.ByteBuffer.wrap(if(input.optBoolean("shortStage"))raw.copyOf(raw.size/2)else raw));(it as FileChannel).force(true)};cutting("stage-temp-synced")}
  override fun syncSlot(s:FoundationSessionCandidateCompositeStageV1.Slot,exactRaw:ByteArray){check(read(s)!!.contentEquals(exactRaw));FileChannel.open(path(s).toPath(),StandardOpenOption.READ).use{it.force(true)};cutting("slot-sync:"+s.name)}
  override fun syncRoot(){sync(root);cutting("stage-root-sync")}
  override fun publishTempExact(raw:ByteArray){val from=path(FoundationSessionCandidateCompositeStageV1.Slot.TEMP);val to=path(FoundationSessionCandidateCompositeStageV1.Slot.STAGED);check(!to.exists());Files.move(from.toPath(),to.toPath(),StandardCopyOption.ATOMIC_MOVE);cutting("staged:rename")}
  override fun ensureActiveDirectory(){if(!dir.exists()){Files.createDirectory(dir.toPath(),java.nio.file.attribute.PosixFilePermissions.asFileAttribute(java.nio.file.attribute.PosixFilePermissions.fromString("rwx------")));sync(root)}}
  fun identity(d:File):FoundationSessionCandidateCompositeStageV1.DirectoryIdentity {val p=d.toPath();return FoundationSessionCandidateCompositeStageV1.DirectoryIdentity.fromNative((Files.getAttribute(p,"unix:dev",java.nio.file.LinkOption.NOFOLLOW_LINKS) as Number).toLong(),(Files.getAttribute(p,"unix:ino",java.nio.file.LinkOption.NOFOLLOW_LINKS) as Number).toLong(),(Files.getAttribute(p,"unix:uid",java.nio.file.LinkOption.NOFOLLOW_LINKS) as Number).toInt(),(Files.getAttribute(p,"unix:mode",java.nio.file.LinkOption.NOFOLLOW_LINKS) as Number).toInt())}
  override fun capturePublicationParents():FoundationSessionCandidateCompositeStageV1.PublicationParents {
   val source=identity(root);val target=identity(dir)
   val scope=object:FoundationSessionCandidateCompositeStageV1.PublicationParents {
    override fun checkpoint(){source.requireSame(identity(root));target.requireSame(identity(dir))}
    override fun syncBoth(){checkpoint();sync(root);if(File(dir,"outer.prepare").exists()){changeParent("source-synced");cutting("promoted-root-sync")};checkpoint();sync(dir);if(File(dir,"outer.prepare").exists()){changeParent("target-synced");cutting("promoted-active-sync")};checkpoint()}
   }
   changeParent("captured");return scope
  }
  override fun promoteStagedExact(raw:ByteArray,parents:FoundationSessionCandidateCompositeStageV1.PublicationParents){
   cutting("promote-before");changeParent("before-rename");parents.checkpoint()
   val from=path(FoundationSessionCandidateCompositeStageV1.Slot.STAGED);val to=path(FoundationSessionCandidateCompositeStageV1.Slot.ACTIVE)
   check(!to.exists());Files.move(from.toPath(),to.toPath(),StandardCopyOption.ATOMIC_MOVE);changeParent("after-rename");parents.checkpoint();cutting("promoted:rename");parents.syncBoth();parents.checkpoint()
  }
 }
 val budget=FoundationSessionCandidateEnrollmentBudgetV1(object:FoundationSessionCandidateEnrollmentBudgetV1.Inventory {
  override fun available()=input.optLong("budgetAvailable",100L*1024*1024)
  override fun scan():List<FoundationSessionCandidateEnrollmentBudgetV1.Entry>{val rows=mutableListOf<FoundationSessionCandidateEnrollmentBudgetV1.Entry>();root.walkTopDown().forEach{f->check(!Files.isSymbolicLink(f.toPath()));if(f.isFile){check((Files.getAttribute(f.toPath(),"unix:nlink") as Number).toInt()==1);rows.add(FoundationSessionCandidateEnrollmentBudgetV1.Entry(f.relativeTo(root).invariantSeparatorsPath,f.length(),hash(f.readBytes())))}};return rows}
 },FoundationSessionCandidateEnrollmentBudgetV1.NativeAuxiliaryVerifier{f->
  val inner=File(root,"commit.prepare");if(inner.exists()){
   // Real native engine/WAL/JCA verification; OS BOUND remains model evidence.
   engine.inspectRetainedCompletion(f.rawBytes(),::bound)
   listOf(FoundationSessionCandidateEnrollmentBudgetV1.VerifiedAuxiliary(FoundationSessionCandidateEnrollmentBudgetV1.AuxiliaryRole.INNER,inner.length(),hash(inner.readBytes())))
  }else emptyList()
 })
 val stage=FoundationSessionCandidateCompositeStageV1(stageFiles,engine::inspectPreparedEnvelope,object:FoundationSessionCandidateCompositeStageV1.NativeAdmission {
  override fun stableSource(f:FoundationNetworkLegacyComposite.PreparedEnvelope){check(!input.optBoolean("denySource"));val p=f.plan();val active=File(root,"state.enc").readBytes();val payload=decode(active);val keys=payload.getJSONArray("keys");session.validateSource(active,p.getJSONObject("source"),(0 until keys.length()).map{keys.getString(it)})}
  override fun boundPublication(f:FoundationNetworkLegacyComposite.PreparedEnvelope)=bound(f.plan())
  override fun preflight(f:FoundationNetworkLegacyComposite.PreparedEnvelope){preflight(f.plan(),f.rawBytes().size);budget.preflight(f)}
 })
 RandomAccessFile(File(root,"test.lock"),"rw").use{l->l.channel.lock().use{
 try{
 when(input.getString("action")){
 "init"->{val count=input.optInt("count",3);val keys=(0 until count).map{hash(("legacy-key-"+it).toByteArray())};val keysArray=JSONArray(keys);val payload=JSONObject().put("schema",2).put("keys",keysArray).put("ref",JSONObject.NULL).put("public",JSONObject().put("generation",8).put("revision",9)).put("credential","synthetic-no-real-secret");val sourceCipher=encrypt(padded(payload.toString()),"session-payload");val net=if(count==0)null else FoundationCommitFloor(1,FoundationNetworkFenceGuard.retirementDigest(keys));wal.commit(sourceCipher,null,mapOf("network" to net,"debug" to null));val source=JSONObject().put("sourceVersion",2).put("sourceSessionCipherHash",hash(sourceCipher)).put("sourceSetDigest",FoundationNetworkFenceGuard.retirementDigest(keys)).put("sourceCount",count).put("sourceFloors",JSONObject().put("platform","android").also{j->names.forEach{j.put(it,fj(anchors.current(it)))}});val asset=JSONObject(source.toString()).put("formatVersion",1).put("purpose","network-legacy-negative-v3").put("installation",install).put("appId",app).put("domain","network").put("assetId","asset-a").put("keys",keysArray);val assetBytes=crypto.seal(("network-legacy-negative-v3\n"+app+"\n"+install+"\nnetwork\nasset-a").toByteArray(),asset.toString().toByteArray());val ref=JSONObject(asset.toString());ref.remove("keys");ref.put("cipherHash",hash(assetBytes));val target=JSONObject(payload.toString()).put("schema",3).put("keys",JSONArray()).put("ref",ref);val candidate=encrypt(padded(target.toString()),"session-payload");val after=names.associateWith{if(it=="commit")FoundationCommitFloor(anchors.current(it)!!.version+1,hash(candidate))else anchors.current(it)};val p=JSONObject().put("formatVersion",1).put("purpose","session-v3-network-legacy-migration").put("transactionId","outer-a").put("sessionTransactionId","12345678-1234-1234-1234-123456789abc").put("installation",install).put("appId",app).put("domain","session").put("source",source).put("assetReference",ref).put("assetCandidateCipher",FoundationNetworkLegacyComposite.encode(assetBytes)).put("sessionCandidateHash",hash(candidate)).put("sessionCandidateCipher",FoundationNetworkLegacyComposite.encode(candidate)).put("sessionFloors",JSONArray(names.map{n->JSONObject().put("name",n).put("before",fj(anchors.current(n))).put("after",fj(after[n]))}));File(root.parentFile,root.name+"-test-request.json").writeText(p.toString());result.put("candidateHash",hash(candidate)).put("assetSize",assetBytes.size).put("sourceSize",sourceCipher.size).put("candidateSize",candidate.size).put("rootBytes",root.walkTopDown().filter{it.isFile}.sumOf{it.length()})}
 "start"->{val p=request();input.optString("scenario").let{v->when(v){
 "sourcehash"->p.getJSONObject("source").put("sourceSessionCipherHash","0".repeat(64))
 "refsource"->p.getJSONObject("assetReference").put("sourceCount",2)
 "assetid"->p.getJSONObject("assetReference").put("assetId","wrong-aad")
 "floors"->p.getJSONArray("sessionFloors").getJSONObject(0).put("after",JSONObject().put("version",2).put("digest","0".repeat(64)))
 "candidatehash"->p.put("sessionCandidateHash","0".repeat(64))
 "noncanonical"->p.put("sessionCandidateCipher",p.getString("sessionCandidateCipher")+"====")
 "oversize"->p.put("sessionCandidateCipher",FoundationNetworkLegacyComposite.encode(ByteArray(1048577)))
 "boolcount"->p.getJSONObject("source").put("sourceCount",true)
 "overcount"->p.getJSONObject("source").put("sourceCount",12001)
 "precise-fraction"->p.getJSONObject("source").put("sourceCount",java.math.BigDecimal("3.0000000000000000001"))
 "precise-range"->p.getJSONObject("source").put("sourceCount",java.math.BigDecimal("9007199254740991.1"))
 }};input.optJSONObject("patch")?.let{v->v.keys().forEach{p.put(it,v.get(it))}};result.put("status",engine.prepareAndCommit(p).name)}
 "budget"->{val f=engine.inspectPreparedEnvelope(exact());val p=budget.preflight(f);result.put("requiredBytes",p.requiredBytes).put("otherBytes",p.otherBytes).put("targetAlreadyActive",p.targetAlreadyActive).put("phases",JSONArray(p.stages))}
 "budgetPad"->File(root,"existing-framework-marker").writeBytes(ByteArray(input.getInt("bytes")){9})
 "budgetOrphan"->File(root,input.getString("name")).writeText("synthetic-private-orphan")
 "recordsAndRecoverTemp"->{
  // Actual native codec/sidecar/JCA/engine combination. Source authorization
  // and OS key/latch remain explicit host models, NOT production proofs.
  val facts=engine.inspectPreparedEnvelope(exact());val plan=facts.plan()
  val kinds=FoundationSessionCandidateEnrollmentCodecV1.Kind.values()
  lateinit var sidecars:FoundationSessionCandidateEnrollmentSidecarsV1
  val disk=object:FoundationSessionCandidateEnrollmentSidecarsV1.Files {
   override fun guardRoot(r:File){check(r==root&&r.isDirectory&&!Files.isSymbolicLink(r.toPath()));check(r.list()!!.none{(it.startsWith("candidate-key-")||it.startsWith(".candidate-key-"))&&it !in setOf("candidate-key-intent.enc","candidate-key-binding.enc","candidate-key-composite.enc",".candidate-key-intent.enc.part",".candidate-key-binding.enc.part",".candidate-key-composite.enc.part")})}
   override fun read(f:File,limit:Int):ByteArray?{val p=f.toPath();if(!Files.exists(p,java.nio.file.LinkOption.NOFOLLOW_LINKS))return null;check(Files.isRegularFile(p,java.nio.file.LinkOption.NOFOLLOW_LINKS)&&Files.getPosixFilePermissions(p)==java.nio.file.attribute.PosixFilePermissions.fromString("rw-------")&&(Files.getAttribute(p,"unix:nlink") as Number).toInt()==1);return Files.readAllBytes(p).also{check(it.size in 1..limit)}}
   override fun writeExclusiveSynced(f:File,b:ByteArray){Files.newByteChannel(f.toPath(),setOf(StandardOpenOption.WRITE,StandardOpenOption.CREATE_NEW),java.nio.file.attribute.PosixFilePermissions.asFileAttribute(java.nio.file.attribute.PosixFilePermissions.fromString("rw-------"))).use{it.write(java.nio.ByteBuffer.wrap(b));(it as FileChannel).force(true)}}
   override fun publish(a:File,b:File){check(!b.exists());Files.move(a.toPath(),b.toPath(),StandardCopyOption.ATOMIC_MOVE)}
   override fun syncExisting(f:File,b:ByteArray){check(read(f,b.size)!!.contentEquals(b));FileChannel.open(f.toPath(),StandardOpenOption.READ).use{it.force(true)}}
   override fun sync(r:File){FileChannel.open(r.toPath(),StandardOpenOption.READ).use{it.force(true)}}
  }
  val hmac=SecretKeySpec(ByteArray(32){(it+1).toByte()},"HmacSHA256")
  val inventory=object:FoundationSessionCandidateEnrollmentBudgetV1.Inventory {
   override fun available()=100L*1024*1024
   override fun scan()=root.walkTopDown().filter{it.isFile}.map{f->check(!Files.isSymbolicLink(f.toPath()));FoundationSessionCandidateEnrollmentBudgetV1.Entry(f.relativeTo(root).invariantSeparatorsPath,f.length(),hash(f.readBytes()))}.toList()
  }
  val comboBudget=FoundationSessionCandidateEnrollmentBudgetV1(inventory,FoundationSessionCandidateEnrollmentBudgetV1.NativeAuxiliaryVerifier{f->
   val records=kinds.mapNotNull{k->sidecars.read(k)?.let{k to it}}
   val p=records.firstOrNull{it.first==kinds[0]}?.second
   check(records.none{it.first==kinds[1]}||p!=null)
   p?.let{r->val b=r.body();check(b.getString("compositePrepareCipherHash")==f.cipherHash&&b.getString("sessionTransactionId")==f.sessionTransactionId&&b.getString("sessionCandidateCipherHash")==f.sessionCandidateCipherHash);check(b.getJSONObject("source").getString("sessionCipherHash")==f.plan().getJSONObject("source").getString("sourceSessionCipherHash"));check(b.getJSONObject("source").getJSONObject("fullFloors").similar(f.plan().getJSONObject("source").getJSONObject("sourceFloors")))}
   records.map{(k,r)->
    if(k==kinds[1]){FoundationSessionCandidateEnrollmentCodecV1.verifyBinding(p!!.body(),p.rawHash,r.body(),app,install);val target=FoundationSessionCandidateEnrollmentCodecV1.possessionTarget(p.body(),p.rawHash,app,install);val tag=r.body().getString("possessionTag").chunked(2).map{it.toInt(16).toByte()}.toByteArray();check(FoundationSessionCandidateKeyPossessionV1.matches(target,hmac,tag))}
    val role=when(k){kinds[0]->if(r.durableTemp)FoundationSessionCandidateEnrollmentBudgetV1.AuxiliaryRole.INTENT_TEMP else FoundationSessionCandidateEnrollmentBudgetV1.AuxiliaryRole.INTENT;else->if(r.durableTemp)FoundationSessionCandidateEnrollmentBudgetV1.AuxiliaryRole.BINDING_TEMP else FoundationSessionCandidateEnrollmentBudgetV1.AuxiliaryRole.BINDING}
    FoundationSessionCandidateEnrollmentBudgetV1.VerifiedAuxiliary(role,r.raw().size.toLong(),r.rawHash)
   }
  })
  sidecars=FoundationSessionCandidateEnrollmentSidecarsV1(root,app,install,object:FoundationSessionCandidateEnrollmentSidecarsV1.ExistingInstallationCrypto {
   override fun seal(a:ByteArray,b:ByteArray)=byteArrayOf(2)+crypt(a,b,true)
   override fun open(a:ByteArray,b:ByteArray):ByteArray{check(b[0].toInt()==2);return crypt(a,b.copyOfRange(1,b.size),false)}
  },FoundationSessionCandidateEnrollmentSidecarsV1.NativeBudget{_,_->comboBudget.preflight(facts);Unit},disk)
  val source=plan.getJSONObject("source")
  val pbody=JSONObject().put("formatVersion",1).put("purpose",kinds[0].purpose).put("algorithm","HMAC-SHA256").put("candidateCanonicalVersion",1).put("appId",app).put("installation",install).put("keyId","aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa").put("enrollmentTransactionId","bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb").put("challenge","a".repeat(64)).put("source",JSONObject().put("sessionSchema",2).put("sessionCipherHash",source.get("sourceSessionCipherHash")).put("fullFloors",source.get("sourceFloors"))).put("compositePrepareCipherHash",facts.cipherHash).put("sessionTransactionId",facts.sessionTransactionId).put("sessionCandidateCipherHash",facts.sessionCandidateCipherHash)
  val p=sidecars.persist(kinds[0],pbody)
  val target=FoundationSessionCandidateEnrollmentCodecV1.possessionTarget(pbody,p.rawHash,app,install)
  val rbody=JSONObject(target.toString()).put("possessionTag",FoundationSessionCandidateKeyPossessionV1.possession(target,hmac).joinToString(""){"%02x".format(it)})
  val r=sidecars.persist(kinds[1],rbody)
  if(input.optBoolean("corruptBinding")){val f=File(root,"candidate-key-binding.enc");val b=f.readBytes();b[b.lastIndex]=(b.last().toInt() xor 1).toByte();f.writeBytes(b)}
  val combined=FoundationSessionCandidateCompositeStageV1(stageFiles,engine::inspectPreparedEnvelope,object:FoundationSessionCandidateCompositeStageV1.NativeAdmission {
   override fun stableSource(f:FoundationNetworkLegacyComposite.PreparedEnvelope){val active=File(root,"state.enc").readBytes();val keys=decode(active).getJSONArray("keys");session.validateSource(active,f.plan().getJSONObject("source"),(0 until keys.length()).map{keys.getString(it)})}
   override fun boundPublication(f:FoundationNetworkLegacyComposite.PreparedEnvelope)=bound(f.plan())
   override fun preflight(f:FoundationNetworkLegacyComposite.PreparedEnvelope){comboBudget.preflight(f)}
  })
  val recovered=combined.stage(exact());check(sidecars.read(kinds[0])!!.rawHash==p.rawHash&&sidecars.read(kinds[1])!!.rawHash==r.rawHash)
  result.put("rawHash",recovered.cipherHash).put("pHash",p.rawHash).put("rHash",r.rawHash).put("recordsVerified",true)
 }
 "stage"->{val f=stage.stage(exact());result.put("rawHash",f.cipherHash)}
 "promote"->{val f=stage.promote(exact());result.put("rawHash",f.cipherHash)}
 "pendingStage"->result.put("pendingHash",stage.pendingRaw()?.let(::hash)?:JSONObject.NULL)
 "stageStat"->{for(s in FoundationSessionCandidateCompositeStageV1.Slot.values()){val p=File(root,s.relative).toPath();if(Files.exists(p,java.nio.file.LinkOption.NOFOLLOW_LINKS))result.put(s.name,JSONObject().put("inode",Files.getAttribute(p,"unix:ino")).put("bytes",Files.size(p)).put("hash",hash(Files.readAllBytes(p))))}}
 "stageMutate"->{val staged=File(root,"candidate-key-composite.enc");when(input.getString("what")){"other"->staged.writeBytes("different".toByteArray());"symlink"->{Files.delete(staged.toPath());Files.createSymbolicLink(staged.toPath(),File(root,"state.enc").toPath())};"dual"->{val out=File(dir,"outer.prepare");dir.mkdirs();Files.copy(staged.toPath(),out.toPath())}}}
 "seal"->{val p=engine.sealPreparedEnvelope(request());rawFile.writeBytes(p.rawBytes());File(root.parentFile,root.name+"-test-bound-hash").writeText(p.cipherHash);result.put("rawHash",p.cipherHash).put("sessionTransactionId",p.sessionTransactionId).put("candidateHash",p.sessionCandidateCipherHash)}
 "inspectPrepared"->{val p=engine.inspectPreparedEnvelope(exact());result.put("rawHash",p.cipherHash)}
 "publishTestExact"->{dir.mkdirs();File(dir,"outer.prepare").writeBytes(exact());sync(dir)}
 "retained"->{val done=engine.recoverRetained(exact(),::bound,::preflight);result.put("rawHash",done.outerCipherHash).put("sessionTransactionId",done.sessionTransactionId).put("candidateHash",done.sessionCandidateCipherHash).put("innerHash",done.innerCipherHash)}
 "inspectRetained"->{val done=engine.inspectRetainedCompletion(exact(),::bound);result.put("rawHash",done.outerCipherHash).put("innerHash",done.innerCipherHash)}
 "final"->{val done=engine.inspectRetainedCompletion(exact(),::bound);File(root.parentFile,root.name+"-test-final").writeBytes(encrypt(JSONObject().put("outerHash",done.outerCipherHash).put("sessionTransactionId",done.sessionTransactionId).toString().toByteArray(),"final"))}
 "releaseRetained"->engine.releaseRetainedAfterFinal(exact(),::finalProof)
 "recover"->result.put("status",engine.recover().name)
 "private-parse"->engine.strictPrivateJSON(input.getString("raw").toByteArray(Charsets.UTF_8),1048576)
 "native-number"->{val p=request();p.put("formatVersion",java.math.BigDecimal(input.getString("number")));engine.prepareAndCommit(p)}
 "prune"->engine.pruneStableTemps()
 "inspect-forged"->{val r=request().getJSONObject("assetReference");r.put("assetId","forged");engine.inspectReferenced(r)}
 "inspect"->{val j=engine.inspectReferenced(request().getJSONObject("assetReference"));result.put("count",j.getJSONArray("keys").length())}
 "ordinary"->{val j=decode(File(root,"state.enc").readBytes());j.getJSONObject("public").put("revision",10);wal.commit(encrypt(j.toString().toByteArray(),"session-payload"),wal.activeHash(),names.dropLast(1).associateWith{anchors.current(it)})}
 "ordinaryRecover"->wal.recover()
 "mutate"->{when(input.getString("what")){
 "outer-delete"->File(dir,"outer.prepare").delete()
 "asset-delete"->File(dir,"negative.enc").delete()
 "inner-delete"->File(root,"commit.prepare").delete()
 "third"->File(root,"state.enc").writeBytes("third".toByteArray())
 "candidate-ahead"->File(root,"state.enc").writeBytes(java.util.Base64.getDecoder().decode(request().getString("sessionCandidateCipher")))
 "unknown-floor"->{val j=anchor();j.put("commit",JSONObject().put("version",8).put("digest","f".repeat(64)));atomic(anchorFile,j.toString().toByteArray())}
 "replay"->{dir.mkdirs();File(dir,"outer.prepare").writeBytes(File(root.parentFile,root.name+"-test-outer-copy").readBytes())}
 "copy-outer"->File(root.parentFile,root.name+"-test-outer-copy").writeBytes(File(dir,"outer.prepare").readBytes())
 "asset-corrupt"->{val f=File(dir,"negative.enc");val b=f.readBytes();b[b.lastIndex]=(b.last().toInt() xor 1).toByte();f.writeBytes(b)}
 "precise-outer","trailing-outer","duplicate-outer","utf8-outer"->{val f=File(dir,"outer.prepare");val env=JSONObject(f.readText());val aad=("session-v3-network-legacy-migration\n"+app+"\n"+install+"\nsession\nouter-a").toByteArray();val original=crypto.open(aad,java.util.Base64.getDecoder().decode(env.getString("cipher"))).toString(Charsets.UTF_8);val clear=when(input.getString("what")){"precise-outer"->original.replace("\"sourceCount\":3","\"sourceCount\":3.0000000000000000001").toByteArray();"trailing-outer"->(original+"{}").toByteArray();"duplicate-outer"->original.replaceFirst("{","{\"formatVersion\":1,").toByteArray();else->original.toByteArray()+byteArrayOf(255.toByte())};env.put("cipher",FoundationNetworkLegacyComposite.encode(crypto.seal(aad,clear)));f.writeText(env.toString())}
 "outer-corrupt"->{val f=File(dir,"outer.prepare");val b=f.readBytes();b[b.lastIndex]=(b.last().toInt() xor 1).toByte();f.writeBytes(b)}
 "inner-foreign"->{val f=File(root,"commit.prepare");val j=JSONObject(clear(f.readBytes(),"inner").toString(Charsets.UTF_8));j.put("transactionId","aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");f.writeBytes(encrypt(j.toString().toByteArray(),"inner"))}
 "unknown"->{dir.mkdirs();File(dir,"unknown-resource").writeText("keep")}
 "temp"->{dir.mkdirs();File(dir,".foundation-network-composite-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.part").writeBytes(ByteArray(input.optInt("size",3)){7})}
 "temp2"->{dir.mkdirs();File(dir,".foundation-network-composite-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.part").writeBytes(ByteArray(3){8})}
 "root-bytes"->File(root,"existing-framework-marker").writeBytes(ByteArray(input.getInt("size")){4})
 "temp-symlink"->{dir.mkdirs();Files.createSymbolicLink(File(dir,".foundation-network-composite-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.part").toPath(),File(root,"state.enc").toPath())}
 else->error("mutation")}}
 else->error("action")
 };result.put("ok",true)
 }catch(e:Exception){result.put("error",e.message?:e.javaClass.simpleName)}
 result.put("parentMutationApplied",parentMutationApplied).put("outerSize",outerPhysical).put("syncs",syncs).put("advances",advances).put("stable",stable).put("sources",sources).put("targets",targets).put("refs",refs).put("authorities",authorities).put("activeHash",wal.activeHash()?:JSONObject.NULL).put("floors",anchor()).put("inner",File(root,"commit.prepare").exists()).put("outer",File(dir,"outer.prepare").exists()).put("asset",File(dir,"negative.enc").exists())
 }}
 print(result.toString())
}