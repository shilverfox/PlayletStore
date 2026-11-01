package org.foundation.deeplink

import java.io.ByteArrayOutputStream
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject
import org.json.JSONArray

/**
 * Authenticated new S4 WAL candidate plus PURE replay preflight. No IO, Session owner, OS floor
 * adapter, publisher, synthetic native authority or fallback to old FRC1. Constructible
 * observations are UNTRUSTED structural inputs.
 */
internal object FoundationSessionDeepLinkCommitV1 {
  private val F = FoundationSessionDeepLinkFloorV1
  const val MAX_CIPHER = 1048576
  const val MAX_CLEAR = 1463637
  const val MAX_FRAME = 1463701
  private val prefix = byteArrayOf(70, 83, 68, 76, 1)

  class Authentication : IllegalStateException("E_AUTHENTICATION")

  class ReplayDecision
  private constructor(
      val publishRequired: Boolean,
      val enrollmentRequired: Boolean,
      names: List<String>
  ) {
    private val captured = names.toList()

    fun remainingFloors(): List<String> = captured.toList()

    override fun toString() = "ReplayDecision(structural-not-authority)"

    internal companion object {
      fun assess(authenticated: JournalCandidate, o: JSONObject): ReplayDecision = F.guard {
        val p = authenticated.plan()
        F.exact(o, "activeCipherHash", "floors", "enrollment")
        val active = F.hex(o.get("activeCipherHash"))
        val before = p.getString("beforeSessionCipherHash")
        val after = p.getString("candidateSessionCipherHash")
        F.check(active == before || active == after)
        val planned = p.getJSONArray("floors")
        val actual = F.arr(o.get("floors"))
        F.check(actual.length() == planned.length())
        var seenBefore = false
        val remaining = mutableListOf<String>()
        var anyAfter = false
        for (i in 0 until planned.length()) {
          val r = planned.getJSONObject(i)
          val current = F.obj(actual.get(i))
          F.exact(current, "name", "binding")
          F.check(current.get("name") == r.get("name"))
          F.binding(current.get("binding"))
          val b = F.same(current.get("binding"), r.get("before"))
          val a = F.same(current.get("binding"), r.get("after"))
          F.check(a || b)
          if (!a) {
            seenBefore = true
            remaining.add(r.getString("name"))
          } else if (!b) {
            F.check(!seenBefore)
            anyAfter = true
          }
        }
        val e = p.getJSONObject("enrollment")
        val present = o.get("enrollment") !== JSONObject.NULL
        if (present) {
          val actualE = F.obj(o.get("enrollment"))
          F.exact(actualE, "enrollmentId", "payloadDigest")
          F.check(
              actualE.get("enrollmentId") == e.get("enrollmentId") &&
                  actualE.get("payloadDigest") == e.get("payloadDigest"))
        }
        F.check(present || e.get("beforePresent") == false)
        F.check(present || (!anyAfter && active == before))
        F.check(active != after || (remaining.isEmpty() && present))
        ReplayDecision(active != after, !present, remaining)
      }
    }
  }

  class JournalCandidate
  private constructor(clear: ByteArray, private val scope: FoundationSessionDeepLinkFloorV1.Scope) {
    private val captured = clear.copyOf()

    fun canonicalBytes(): ByteArray = captured.copyOf()

    fun plan(): JSONObject = F.parse(captured.copyOf(), MAX_CLEAR)

    fun candidateCipher(): ByteArray = decode64(plan().get("candidateSessionCipher"), MAX_CIPHER)

    fun assess(observation: JSONObject): ReplayDecision =
        ReplayDecision.assess(this, F.parse(F.bytes(observation, 8192), 8192))

    override fun toString() = "JournalCandidate(authenticated-structural-not-owner)"

    internal companion object {
      fun authenticate(
          raw: ByteArray,
          s: FoundationSessionDeepLinkFloorV1.Scope,
          key: SecretKey
      ): JournalCandidate {
        F.scope(s)
        F.cap(raw.size <= MAX_FRAME)
        F.check(
            raw.size >= 35 && raw.copyOfRange(0, 5).contentEquals(prefix) && raw[5] == 2.toByte())
        val frame = raw.copyOf()
        val clear = crypt {
          val c = Cipher.getInstance("AES/GCM/NoPadding")
          c.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, frame.copyOfRange(6, 18)))
          c.updateAAD(aad(s))
          c.doFinal(frame.copyOfRange(18, frame.size))
        }
        try {
          val p = validate(clear, s)
          return JournalCandidate(F.bytes(p, MAX_CLEAR), s.copy())
        } finally {
          clear.fill(0)
        }
      }
    }
  }

  private const val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

  private fun encode64(bytes: ByteArray): String = buildString {
    var i = 0
    while (i < bytes.size) {
      val a = bytes[i++].toInt() and 255
      val b = if (i < bytes.size) bytes[i++].toInt() and 255 else -1
      val c = if (i < bytes.size) bytes[i++].toInt() and 255 else -1
      append(alphabet[a ushr 2])
      append(alphabet[((a and 3) shl 4) or (if (b < 0) 0 else b ushr 4)])
      append(if (b < 0) '=' else alphabet[((b and 15) shl 2) or (if (c < 0) 0 else c ushr 6)])
      append(if (c < 0) '=' else alphabet[c and 63])
    }
  }

  private fun decode64(v: Any?, limit: Int): ByteArray {
    val t = F.text(v)
    F.cap(t.length.toLong() <= ((limit.toLong() + 2) / 3) * 4)
    F.check(t.isNotEmpty() && t.length % 4 == 0 && t.matches(Regex("[A-Za-z0-9+/]*={0,2}")))
    val out = ByteArrayOutputStream()
    var i = 0
    while (i < t.length) {
      val a = alphabet.indexOf(t[i++])
      val b = alphabet.indexOf(t[i++])
      val c = alphabet.indexOf(t[i++])
      val d = alphabet.indexOf(t[i++])
      F.check(a >= 0 && b >= 0)
      out.write((a shl 2) or (b ushr 4))
      if (c >= 0) out.write((b shl 4) or (c ushr 2))
      if (d >= 0) {
        F.check(c >= 0)
        out.write((c shl 6) or d)
      }
    }
    val b = out.toByteArray()
    F.cap(b.size <= limit)
    F.check(b.isNotEmpty() && encode64(b) == t)
    return b
  }

  private fun projection(p: JSONObject, s: FoundationSessionDeepLinkFloorV1.Scope) {
    F.exact(
        p,
        "formatVersion",
        "purpose",
        "inboxInstallation",
        "beforeVersion",
        "beforeFrameHash",
        "targetVersion",
        "targetTimeFloor",
        "deepLinkRegistryVersion",
        "deepLinkRegistryDigest",
        "targetCanonicalDigest",
        "patch")
    F.check(
        F.uint(p.get("formatVersion")) == 1L &&
            p.get("purpose") == "session-inbox-projection-plan-v1" &&
            p.get("inboxInstallation") == s.inboxInstallation)
    val b = F.uint(p.get("beforeVersion"), 1)
    F.check(b < F.MAX && F.uint(p.get("targetVersion"), 1) == b + 1)
    F.uint(p.get("targetTimeFloor"))
    F.uint(p.get("deepLinkRegistryVersion"), 1)
    for (k in listOf("beforeFrameHash", "deepLinkRegistryDigest", "targetCanonicalDigest")) F.hex(
        p.get(k))
    val rows = F.arr(p.get("patch"))
    F.cap(rows.length() <= 128)
    var seq = 0L
    val tokens = mutableSetOf<String>()
    for (i in 0 until rows.length()) {
      val r = F.obj(rows.get(i))
      F.exact(r, "deliveryToken", "ingressSeq", "envelopeDigest", "state")
      val token = F.uuid(r.get("deliveryToken"))
      val n = F.uint(r.get("ingressSeq"), 1)
      F.check(n > seq && tokens.add(token))
      seq = n
      F.hex(r.get("envelopeDigest"))
      F.check(
          r.get("state") in
              setOf(
                  "pending",
                  "claimed",
                  "dispatched",
                  "handoff-persisted",
                  "handoff-consumed",
                  "execution-boundary",
                  "acknowledged",
                  "expired",
                  "retired",
                  "rejected"))
    }
    F.bytes(p, 32768)
  }

  private fun validate(raw: ByteArray, s: FoundationSessionDeepLinkFloorV1.Scope): JSONObject =
      F.guard {
        validateChecked(raw, s)
      }

  private fun validateChecked(
      raw: ByteArray,
      s: FoundationSessionDeepLinkFloorV1.Scope
  ): JSONObject {
    F.scope(s)
    val p = F.parse(raw, MAX_CLEAR)
    F.exact(
        p,
        "formatVersion",
        "purpose",
        "transactionId",
        "domain",
        "appId",
        "sessionInstallation",
        "inboxInstallation",
        "beforeSessionCipherHash",
        "candidateSessionCipherHash",
        "candidateSessionCipher",
        "floors",
        "enrollment",
        "projectionPlan")
    F.check(
        F.uint(p.get("formatVersion")) == 1L &&
            p.get("purpose") == "session-deep-link-commit-v1" &&
            p.get("domain") == "session" &&
            p.get("appId") == s.appId &&
            p.get("sessionInstallation") == s.sessionInstallation &&
            p.get("inboxInstallation") == s.inboxInstallation)
    F.uuid(p.get("transactionId"))
    val before = F.hex(p.get("beforeSessionCipherHash"))
    val after = F.hex(p.get("candidateSessionCipherHash"))
    F.check(before != after)
    val candidate = decode64(p.get("candidateSessionCipher"), MAX_CIPHER)
    F.check(F.hash(candidate) == after)
    val e = F.obj(p.get("enrollment"))
    F.exact(e, "enrollmentId", "payloadDigest", "beforePresent", "afterPresent")
    F.uuid(e.get("enrollmentId"))
    F.hex(e.get("payloadDigest"))
    F.check(e.get("beforePresent") is Boolean && e.get("afterPresent") == true)
    F.bytes(e, 4096)
    val pp = F.obj(p.get("projectionPlan"))
    projection(pp, s)
    F.vector(F.arr(p.get("floors")), before, after, e, pp)
    if (e.get("beforePresent") == false) {
      F.check(
          F.hash(
              F.enrollmentPayload(
                  s, e.getString("enrollmentId"), pp.getString("deepLinkRegistryDigest"))) ==
              e.get("payloadDigest"))
    }
    return p
  }

  private fun aad(s: FoundationSessionDeepLinkFloorV1.Scope): ByteArray {
    val o = ByteArrayOutputStream()
    o.write("foundation-session-deep-link-prepare-v1".toByteArray(Charsets.US_ASCII))
    o.write(0)
    o.write(prefix)
    for (t in listOf(s.appId, s.sessionInstallation, "session")) {
      val b = t.toByteArray(Charsets.US_ASCII)
      for (n in intArrayOf(24, 16, 8, 0)) o.write((b.size ushr n) and 255)
      o.write(b)
    }
    return o.toByteArray()
  }

  private inline fun <T> crypt(work: () -> T): T =
      try {
        work()
      } catch (_: Exception) {
        throw Authentication()
      }

  fun seal(
      plan: JSONObject,
      s: FoundationSessionDeepLinkFloorV1.Scope,
      existingKey: SecretKey
  ): ByteArray {
    val clear = F.bytes(plan, MAX_CLEAR)
    try {
      validate(clear, s)
      return crypt {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, existingKey)
        val nonce = c.iv.copyOf()
        if (nonce.size != 12) throw Authentication()
        c.updateAAD(aad(s))
        (prefix + byteArrayOf(2) + nonce + c.doFinal(clear)).also { F.cap(it.size <= MAX_FRAME) }
      }
    } finally {
      clear.fill(0)
    }
  }

  fun open(
      raw: ByteArray,
      s: FoundationSessionDeepLinkFloorV1.Scope,
      existingKey: SecretKey
  ): JournalCandidate = JournalCandidate.authenticate(raw, s, existingKey)
}
