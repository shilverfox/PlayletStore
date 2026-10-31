package org.foundation.deeplink

import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/** Prepared AEAD/dual-active/successor primitive only. Explicit native key is
 * not OS authorization; no Context, key getter/create, Files, head, WAL, Store,
 * Session, React or readiness. Bootstrap AUTH is never used by this primitive. */
internal object FoundationDeepLinkInboxStorePreparedCryptoV2 {
  const val PURPOSE = FoundationDeepLinkInboxStorePreparedCodecV2.PURPOSE
  const val HEADER_BYTES = 10
  const val MAX_FRAME_BYTES = FoundationDeepLinkInboxStorePreparedCodecV2.MAX_PLAIN_BYTES + 38
  const val MIN_FRAME_BYTES = FoundationDeepLinkInboxStorePreparedCodecV2.MIN_PLAIN_BYTES + 38
  private const val PREFIX = "foundation-deeplink-inbox-prepare-aead-v2"
  class InvalidInput : IllegalArgumentException("E_INVALID_REQUEST")
  class Authentication : IllegalStateException("E_INBOX_AUTHENTICATION")
  class Capacity : IllegalStateException("E_INBOX_CAPACITY")

  class PreparedCandidate private constructor(
    private val expected: FoundationDeepLinkInboxStoreCodecV2.Scope,
    val transactionId: String, val beforeVersion: Long, val afterVersion: Long,
    before: ByteArray, after: ByteArray, beforeClear: ByteArray, afterClear: ByteArray,
    private val preparedDigest: String, reference: FoundationDeepLinkInboxStorePreparedCodecV2.Reference
  ) {
    private val ref=reference.copy()
    fun reference()=ref.copy()
    private val oldFrame = before.copyOf(); private val newFrame = after.copyOf()
    private val oldClear = beforeClear.copyOf(); private val newClear = afterClear.copyOf()
    fun beforeFrame() = oldFrame.copyOf()
    fun candidateFrame() = newFrame.copyOf()
    fun beforeCanonicalBytes() = oldClear.copyOf()
    fun candidateCanonicalBytes() = newClear.copyOf()
    fun beforeLedger(): JSONObject = if(ref.mode==1) FoundationDeepLinkInboxCodecV1.decode(oldClear.copyOf(),legacyScope(expected)) else FoundationDeepLinkInboxStoreCodecV2.decodeProjection(oldClear.copyOf(),expected)
    fun candidateLedger(): JSONObject = FoundationDeepLinkInboxStoreCodecV2.decodeProjection(newClear.copyOf(),expected)
    fun frameHash() = preparedDigest
    override fun toString() = "PreparedCandidate(private-not-current)"
    internal companion object {
      internal fun authenticate(raw: ByteArray, scope: FoundationDeepLinkInboxStoreCodecV2.Scope, key: SecretKey): PreparedCandidate = guard {
        FoundationDeepLinkInboxStorePreparedCodecV2.validateScope(scope)
        val frame = boundedFrame(raw)
        val head = frame.copyOfRange(0, HEADER_BYTES)
        val plain = crypto {
          val cipher = Cipher.getInstance("AES/GCM/NoPadding")
          cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, frame.copyOfRange(10,22)))
          cipher.updateAAD(aad(scope, head))
          cipher.doFinal(frame.copyOfRange(22,frame.size))
        }
        try {
          val body = FoundationDeepLinkInboxStorePreparedCodecV2.decode(plain,scope)
          val before = body.beforeFrame(); val after = body.candidateFrame()
          val ref=body.reference()
          val oldBytes=openBefore(before,scope,key,ref.mode)
          try {
            val newBytes=FoundationDeepLinkInboxStoreCryptoV2.openActive(after,scope,key).canonicalBytes()
            try {
              val old=decodeBefore(oldBytes,scope,ref.mode);val fresh=FoundationDeepLinkInboxStoreCodecV2.decodeProjection(newBytes,scope)
              successor(old,fresh,scope,ref)
              need(old.getLong("version") == body.beforeVersion && fresh.getLong("version") == body.afterVersion)
              PreparedCandidate(scope.copy(),body.transactionId,body.beforeVersion,body.afterVersion,before,after,oldBytes,newBytes,hash(frame),ref)
            } finally {newBytes.fill(0)}
          } finally {oldBytes.fill(0)}
        } finally { plain.fill(0) }
      }
    }
  }

  private fun legacyScope(s:FoundationDeepLinkInboxStoreCodecV2.Scope)=FoundationDeepLinkInboxCodecV1.Scope(s.appId,s.inboxInstallation,s.platform)
  private fun decodeBefore(b:ByteArray,s:FoundationDeepLinkInboxStoreCodecV2.Scope,mode:Int)=if(mode==1)FoundationDeepLinkInboxCodecV1.decode(b,legacyScope(s))else FoundationDeepLinkInboxStoreCodecV2.decodeProjection(b,s)
  private fun openBefore(b:ByteArray,s:FoundationDeepLinkInboxStoreCodecV2.Scope,k:SecretKey,mode:Int)=if(mode==1)FoundationDeepLinkInboxCryptoV1.openActive(b,legacyScope(s),k).canonicalBytes()else FoundationDeepLinkInboxStoreCryptoV2.openActive(b,s,k).canonicalBytes()
  private fun copy(v:JSONObject)=FoundationDeepLinkInboxStoreCodecV2.parseCandidate(FoundationDeepLinkInboxStoreCodecV2.canonicalCandidate(v))
  private fun equal(a:Any,b:Any):Boolean {if(a===JSONObject.NULL||b===JSONObject.NULL)return a===JSONObject.NULL&&b===JSONObject.NULL;return a is JSONObject&&b is JSONObject&&FoundationDeepLinkInboxStoreCodecV2.canonicalCandidate(a).contentEquals(FoundationDeepLinkInboxStoreCodecV2.canonicalCandidate(b))}
  private fun legacy(v:JSONObject):JSONObject {val x=copy(v);x.put("formatVersion",1).put("purpose",FoundationDeepLinkInboxCodecV1.PURPOSE);x.remove("projection");val rs=x.getJSONArray("records");for(i in 0 until rs.length())rs.getJSONObject(i).remove("envelope");return x}
  private fun successor(old:JSONObject,fresh:JSONObject,s:FoundationDeepLinkInboxStoreCodecV2.Scope,r:FoundationDeepLinkInboxStorePreparedCodecV2.Reference){
    FoundationDeepLinkInboxStorePreparedCodecV2.validateReference(r)
    if(r.mode==1){
      val expected=copy(old);expected.put("formatVersion",2).put("purpose",FoundationDeepLinkInboxStoreCodecV2.PURPOSE).put("projection",JSONObject.NULL).put("version",old.getLong("version")+1).put("timeFloor",fresh.get("timeFloor"))
      val rs=expected.getJSONArray("records");for(i in 0 until rs.length())rs.getJSONObject(i).put("envelope",JSONObject.NULL)
      need(fresh.getLong("timeFloor")>=old.getLong("timeFloor")&&old.getLong("version")<FoundationDeepLinkInboxCodecV1.MAX&&equal(expected,fresh));return
    }
    FoundationDeepLinkInboxCodecV1.validateSuccessor(legacy(old),legacy(fresh),legacyScope(s))
    val bs=old.getJSONArray("records");val as_=fresh.getJSONArray("records")
    for(i in 0 until bs.length()){val b=bs.getJSONObject(i);for(k in 0 until as_.length()){val a=as_.getJSONObject(k);if(b.get("deliveryToken")==a.get("deliveryToken"))need(equal(b.get("envelope"),a.get("envelope")))}}
    if(r.mode==0)need(equal(old.get("projection"),fresh.get("projection")))
    else{need(!fresh.isNull("projection"));val p=fresh.getJSONObject("projection");need(p.getLong("deepLinkRegistryVersion")==r.deepLinkRegistryVersion&&p.getString("deepLinkRegistryDigest")==r.digestBytes().joinToString(""){"%02x".format(it.toInt() and 255)})}
  }

  private fun need(ok: Boolean) { if (!ok) throw InvalidInput() }
  private inline fun <T> guard(work: () -> T): T = try { work() }
    catch (e: InvalidInput) { throw e } catch (e: Authentication) { throw e } catch (e: Capacity) { throw e }
    catch (_: FoundationDeepLinkInboxStorePreparedCodecV2.InvalidInput) { throw InvalidInput() }
    catch (_: FoundationDeepLinkInboxStorePreparedCodecV2.Capacity) { throw Capacity() }
    catch (_: FoundationDeepLinkInboxStoreCryptoV2.InvalidInput) { throw InvalidInput() }
    catch (_: FoundationDeepLinkInboxStoreCryptoV2.Capacity) { throw Capacity() }
    catch (_: FoundationDeepLinkInboxStoreCryptoV2.Authentication) { throw Authentication() }
    catch (_: FoundationDeepLinkInboxCryptoV1.Authentication) { throw Authentication() }
    catch (_: FoundationDeepLinkInboxCryptoV1.Capacity) { throw Capacity() }
    catch (e:FoundationDeepLinkInboxStoreCodecV2.Rejected){if(e.code=="E_CAPACITY")throw Capacity()else throw InvalidInput()}
    catch (e: FoundationDeepLinkInboxCodecV1.Rejected) { if (e.code == "E_CAPACITY") throw Capacity() else throw InvalidInput() }
    catch (_: Exception) { throw InvalidInput() }
  private inline fun <T> crypto(work: () -> T): T = try { work() } catch (_: Exception) { throw Authentication() }
  private fun hash(raw: ByteArray) = MessageDigest.getInstance("SHA-256").digest(raw).joinToString("") { "%02x".format(it.toInt() and 255) }
  private fun u32(out: ByteArrayOutputStream, n: Int) { need(n >= 0); for (shift in intArrayOf(24,16,8,0)) out.write((n ushr shift) and 255) }
  private fun header(plainSize: Int): ByteArray {
    if (plainSize > FoundationDeepLinkInboxStorePreparedCodecV2.MAX_PLAIN_BYTES) throw Capacity()
    need(plainSize >= FoundationDeepLinkInboxStorePreparedCodecV2.MIN_PLAIN_BYTES)
    val out = ByteArrayOutputStream(10); out.write(byteArrayOf(70,68,73,80,2,1)); u32(out,plainSize+28); return out.toByteArray()
  }
  private fun aad(scope: FoundationDeepLinkInboxStoreCodecV2.Scope, head: ByteArray): ByteArray {
    val out = ByteArrayOutputStream(); out.write(PREFIX.toByteArray(Charsets.US_ASCII)); out.write(0); out.write(head)
    for (value in listOf(scope.appId,scope.inboxInstallation,scope.platform,PURPOSE)) {
      val bytes = value.toByteArray(Charsets.US_ASCII); u32(out,bytes.size); out.write(bytes)
    }
    return out.toByteArray()
  }
  private fun boundedFrame(raw: ByteArray): ByteArray {
    if (raw.size > MAX_FRAME_BYTES) throw Capacity()
    need(raw.size >= MIN_FRAME_BYTES)
    val frame = raw.copyOf()
    need(frame[0] == 70.toByte() && frame[1] == 68.toByte() && frame[2] == 73.toByte() && frame[3] == 80.toByte())
    need(frame[4] == 2.toByte() && frame[5] == 1.toByte())
    var n = 0L; for (i in 6..9) n = (n shl 8) or (frame[i].toLong() and 255L)
    need(n == frame.size.toLong()-10 && n >= FoundationDeepLinkInboxStorePreparedCodecV2.MIN_PLAIN_BYTES+28)
    return frame
  }
  fun sealPrepared(beforeFrame: ByteArray, candidateFrame: ByteArray,
    expectedScope: FoundationDeepLinkInboxStoreCodecV2.Scope, transactionId: String, existingNativeKey: SecretKey, reference: FoundationDeepLinkInboxStorePreparedCodecV2.Reference): ByteArray = guard {
    FoundationDeepLinkInboxStorePreparedCodecV2.validateScope(expectedScope)
    FoundationDeepLinkInboxStorePreparedCodecV2.validateTransaction(transactionId)
    // Preflight/freeze BOTH buffers before any Cipher lookup or native key use.
    val ref=reference.copy();FoundationDeepLinkInboxStorePreparedCodecV2.validateReference(ref)
    val before = FoundationDeepLinkInboxStorePreparedCodecV2.boundedActive(beforeFrame,if(ref.mode==1)1 else 2)
    val after = FoundationDeepLinkInboxStorePreparedCodecV2.boundedActive(candidateFrame,2)
    val oldBytes=openBefore(before,expectedScope,existingNativeKey,ref.mode)
    try {
      val newBytes=FoundationDeepLinkInboxStoreCryptoV2.openActive(after,expectedScope,existingNativeKey).canonicalBytes()
      try {
        val old=decodeBefore(oldBytes,expectedScope,ref.mode);val fresh=FoundationDeepLinkInboxStoreCodecV2.decodeProjection(newBytes,expectedScope)
        successor(old,fresh,expectedScope,ref)
        val plain=FoundationDeepLinkInboxStorePreparedCodecV2.encode(expectedScope,transactionId,old.getLong("version"),fresh.getLong("version"),before,after,ref)
        try {
          val head=header(plain.size)
          crypto {
            val cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,existingNativeKey)
            val nonce=cipher.iv?.copyOf()?:throw Authentication();if(nonce.size!=12)throw Authentication()
            cipher.updateAAD(aad(expectedScope,head));val sealed=cipher.doFinal(plain)
            if(sealed.size!=plain.size+16)throw Authentication();head+nonce+sealed
          }
        } finally {plain.fill(0)}
      } finally {newBytes.fill(0)}
    } finally {oldBytes.fill(0)}
  }

  fun openPrepared(rawPrepared: ByteArray, expectedScope: FoundationDeepLinkInboxStoreCodecV2.Scope, existingNativeKey: SecretKey): PreparedCandidate =
    PreparedCandidate.authenticate(rawPrepared,expectedScope,existingNativeKey)
}
