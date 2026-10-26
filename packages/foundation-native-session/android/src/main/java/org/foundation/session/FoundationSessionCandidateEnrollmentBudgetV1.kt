package org.foundation.session

import org.foundation.storage.*

import android.system.Os
import android.system.OsConstants
import java.io.File

/** Actual file-byte phase planner, NOT a credential/source/OS-latch proof. The
 * native caller holds Boot->Session and authenticates auxiliary roles below. */
internal class FoundationSessionCandidateEnrollmentBudgetV1(
  private val inventory: Inventory,
  private val auxiliary: NativeAuxiliaryVerifier
) {
  companion object { const val LIMIT=16L*1024*1024;const val PR_RESERVE=147456L;private const val W=2L*1024*1024;private const val Q=4096L }
  data class Entry(val relative:String,val bytes:Long,val cipherHash:String)
  interface Inventory {
    /** Complete, no-follow, private regular owner files. No by-name exclusion. */
    fun scan():List<Entry>
    fun available():Long
  }
  enum class AuxiliaryRole(val relative:String) {
    INTENT("candidate-key-intent.enc"),INTENT_TEMP(".candidate-key-intent.enc.part"),
    BINDING("candidate-key-binding.enc"),BINDING_TEMP(".candidate-key-binding.enc.part"),INNER("commit.prepare")
  }
  data class VerifiedAuxiliary(val role:AuxiliaryRole,val bytes:Long,val cipherHash:String)
  fun interface NativeAuxiliaryVerifier {
    /** Mandatory native P/R AEAD+P↔R↔C proof / strict actual inner body/tx
     * verification. No JS names, size hints, receipts or default-success proof. */
    fun verify(facts:FoundationNetworkLegacyComposite.PreparedEnvelope):List<VerifiedAuxiliary>
  }
  class Blocked:IllegalStateException("E_CANDIDATE_BUDGET_BLOCKED")
  class Capacity:IllegalStateException("E_IDENTITY_METADATA_CAPACITY")
  class Plan internal constructor(val requiredBytes:Long,val otherBytes:Long,val targetAlreadyActive:Boolean,val stages:List<Long>)
  private fun size(encoded:String):Long {
    check(encoded.length%4==0)
    return (encoded.length.toLong()/4*3-(if(encoded.endsWith("=="))2 else if(encoded.endsWith("="))1 else 0)).also{check(it in 1..1048576)}
  }
  /** Uses real encoded target/asset/C sizes and real inventory. All deductions
   * are bound to authenticated bytes; unrelated temps remain charged as O. */
  fun preflight(facts:FoundationNetworkLegacyComposite.PreparedEnvelope):Plan = try {
    val p=facts.plan();val c=facts.rawBytes().size.toLong();check(c in 1..4194304)
    val t=size(p.getString("sessionCandidateCipher"));val s=size(p.getString("assetCandidateCipher"))
    val source=p.getJSONObject("source").getString("sourceSessionCipherHash")
    val rows=inventory.scan();check(rows.size<=1024&&rows.map{it.relative}.distinct().size==rows.size)
    var total=0L
    for(r in rows){check(r.relative.isNotEmpty()&&r.bytes in 0..LIMIT&&r.cipherHash.matches(Regex("[a-f0-9]{64}")));if(total>LIMIT-r.bytes)throw Capacity();total+=r.bytes}
    val legacyTemp=Regex("network-legacy-v3/\\.foundation-network-composite-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\\.part")
    check(rows.none{it.relative.startsWith("network-legacy-v3/")&&it.relative !in setOf("network-legacy-v3/outer.prepare","network-legacy-v3/negative.enc")&&!legacyTemp.matches(it.relative)})
    check(rows.count{legacyTemp.matches(it.relative)}<=2)
    val byName=rows.associateBy{it.relative};val active=byName["state.enc"]?:error("Active source missing")
    check(active.bytes in 29..1048576&&(active.cipherHash==source||active.cipherHash==facts.sessionCandidateCipherHash))
    val target=active.cipherHash==facts.sessionCandidateCipherHash
    val covered=linkedSetOf("state.enc")
    val cs=listOf("candidate-key-composite.enc",".candidate-key-composite.enc.part","network-legacy-v3/outer.prepare").mapNotNull{byName[it]}
    check(cs.size<=1);cs.forEach{check(it.cipherHash==facts.cipherHash&&it.bytes==c);covered.add(it.relative)}
    byName["network-legacy-v3/negative.enc"]?.let{check(it.bytes==s&&it.cipherHash==p.getJSONObject("assetReference").getString("cipherHash"));covered.add(it.relative)}
    val verified=auxiliary.verify(facts).toList();check(verified.map{it.role}.distinct().size==verified.size)
    for(v in verified){val limit=when(v.role){AuxiliaryRole.INTENT,AuxiliaryRole.INTENT_TEMP->65536L;AuxiliaryRole.BINDING,AuxiliaryRole.BINDING_TEMP->8192L;AuxiliaryRole.INNER->W};check(v.bytes in 1..limit);val r=byName[v.role.relative]?:error("Auxiliary disappeared");check(v.bytes==r.bytes&&v.cipherHash==r.cipherHash);covered.add(r.relative)}
    // A named P/R/inner file without actual native proof is BLOCKED, never
    // discounted or treated as harmless quota. Duplicate P/temp also blocks.
    for(role in AuxiliaryRole.values())if(byName.containsKey(role.relative))check(verified.any{it.role==role})
    check(!(byName.containsKey(AuxiliaryRole.INTENT.relative)&&byName.containsKey(AuxiliaryRole.INTENT_TEMP.relative)))
    check(!(byName.containsKey(AuxiliaryRole.BINDING.relative)&&byName.containsKey(AuxiliaryRole.BINDING_TEMP.relative)))
    val privateNames=AuxiliaryRole.values().map{it.relative}.toSet()+setOf("candidate-key-composite.enc",".candidate-key-composite.enc.part")
    check(rows.none{!it.relative.contains('/')&&(it.relative.startsWith("candidate-key-")||it.relative.startsWith(".candidate-key-"))&&it.relative !in privateNames})
    val other=total-covered.sumOf{byName[it]!!.bytes}
    // A and target atomic temp T are independent of 2*W. A missing after the
    // actual target publication is a past phase, not spuriously re-reserved.
    val a=active.bytes
    val phases=if(target)listOf(t+c+s+W)else listOf(a+c,a+c+2*s,a+t+c+s+2*W,t+c+s+W)
    val peak=other+PR_RESERVE+Q+phases.max()
    if(peak>LIMIT||inventory.available()<peak)throw Capacity()
    Plan(peak,other,target,phases.toList())
  }catch(e:Capacity){throw e}catch(_:Exception){throw Blocked()}

  /** Actual Android inventory, bounded before reading, no private-byte output.
   * SDK compile is distinct from execution on a real App UID/filesystem. */
  internal class AndroidInventory(private val root:File):Inventory {
    override fun available()=android.os.StatFs(root.path).availableBytes
    override fun scan():List<Entry>{
      FoundationSessionCandidateCompositeStageV1.AndroidFiles(root).guard()
      val out=mutableListOf<Entry>();var total=0L;var visited=0
      fun walk(dir:File,depth:Int){
        check(depth<=8)
        val ds=Os.lstat(dir.path);check(OsConstants.S_ISDIR(ds.st_mode)&&ds.st_uid==Os.getuid()&&(ds.st_mode and 4095)==448)
        val children=dir.listFiles()?:error("Private inventory listing")
        check(children.size<=1024-visited);visited+=children.size
        for(f in children){
          val stat=Os.lstat(f.path);check(!OsConstants.S_ISLNK(stat.st_mode)&&stat.st_uid==Os.getuid())
          if(OsConstants.S_ISDIR(stat.st_mode)){walk(f,depth+1);continue}
          check(OsConstants.S_ISREG(stat.st_mode)&&stat.st_nlink==1L&&(stat.st_mode and 4095)==384)
          check(stat.st_size in 0..LIMIT&&total<=LIMIT-stat.st_size);total+=stat.st_size
          val relative=f.relativeTo(root).invariantSeparatorsPath
          val raw=if(stat.st_size==0L){check(relative=="state.lock");ByteArray(0)}else FoundationSessionCandidateEnrollmentSidecarsV1.AndroidFiles.read(f,LIMIT.toInt())?:error("Private inventory disappeared")
          check(raw.size.toLong()==stat.st_size);out.add(Entry(relative,stat.st_size,FoundationRecoverableCommit.hash(raw)));check(out.size<=1024)
        }
      }
      walk(root,0);return out.toList()
    }
  }
}
