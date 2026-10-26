package org.foundation.session
import android.content.Context
import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.attribute.PosixFilePermissions
/** Host OS adapter only. The real Gate controller/Boot/Store/attach/publication
 * are compiled unchanged, except the sole native adapter constructor binding. */
internal class ModelGateAccess(private val context:Context,store:FoundationSessionStore?):FoundationCandidateEnrollmentGateV1.NativeAccess {
 private val actual=store?:FoundationSessionStore(context)
 private val base=context.noBackupFilesDir.parentFile!!
 private val root=File(context.noBackupFilesDir,"foundation-session-v2")
 override fun discover()=publicationProviderModel(context,base,object:FoundationSessionCandidateKeyProviderV1.NativeProofValidator {
  override fun validate(q:FoundationSessionCandidateKeyProviderV1.ProofRequest):FoundationSessionCandidateKeyProviderV1.ProofDecision=error("Discovery has no authorization")
 }).discover()
 override fun rootExists():Boolean {val p=root.toPath();if(!Files.exists(p,NOFOLLOW_LINKS))return false;check(Files.isDirectory(p,NOFOLLOW_LINKS)&&!Files.isSymbolicLink(p)&&Files.getPosixFilePermissions(p)==PosixFilePermissions.fromString("rwx------"));return true}
 override fun artifacts():Boolean {check(rootExists());return root.list()!!.any{it.startsWith("candidate-key-")||it.startsWith(".candidate-key-")||it=="network-legacy-v3"}}
 override fun inspectLegacy()=actual.candidateEnrollmentInspectLegacyExisting()
 private fun typed()=FoundationSessionAttachV3.hasWitness(root)||(discover().finalHash!=null&&!File(root,"network-legacy-v3/outer.prepare").exists()&&!File(root,"candidate-key-composite.enc").exists()&&!File(root,".candidate-key-composite.enc.part").exists())
 override fun inspectEnrollment(){if(typed())typedAttachModel(context,actual,base).inspectReadOnly()else publicationModel(context,actual,base).observeExisting()}
 override fun resumeExisting(){if(typed())typedAttachModel(context,actual,base).recoverPendingExact()else publicationModel(context,actual,base).resumeExisting()}
 override fun attachNative(attempt:FoundationSessionAttachV3.NativeAttempt,boot:String,environment:String){typedAttachModel(context,actual,base).attachNativeInstance(attempt,boot,environment)}
}
annotation class ReactMethod
class ReadableMap(private val j:org.json.JSONObject){fun toHashMap()=j.keys().asSequence().associateWith{j.get(it)}}
class Promise {var value:Any?=null;var code:String?=null;fun resolve(v:Any?){value=v};fun reject(c:String,message:String){code=c}}
object Arguments {fun makeNativeMap(v:Map<String,Any?>)=v}
