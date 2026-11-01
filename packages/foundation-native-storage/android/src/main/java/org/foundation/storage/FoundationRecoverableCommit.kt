package org.foundation.storage

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.UUID

/**
 * Caller owns the existing domain OS lock. Crypto and protected anchors are native adapters; this
 * production policy/FS implementation is also executable without Android in JVM tests.
 */
class FoundationRecoverableCommit(
    private val root: File,
    private val activeName: String,
    private val domain: String,
    private val appId: String,
    private val installation: String,
    private val maxCandidate: Int,
    private val names: List<String>,
    private val anchors: FoundationCommitAnchors,
    private val seal: (ByteArray) -> ByteArray,
    private val open: (ByteArray) -> ByteArray,
    private val syncDirectory: (File) -> Unit,
    private val validateCandidate: (ByteArray, Map<String, FoundationCommitFloor?>) -> Unit,
    private val isSymbolicLink: (File) -> Boolean,
    private val replace: (File, File) -> Unit,
    private val prepared: () -> Unit = {},
    private val cut: (String) -> Unit = {},
    private val beforeAtomicWrite: (String, Int) -> Unit = { _, _ -> },
) {
  companion object {
    const val MAX = 9007199254740991L

    fun hash(bytes: ByteArray) =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private const val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

    // API24-compatible, allocation-bounded standard Base64. The canonical
    // decoder checks padding position and unused low bits directly instead of
    // allocating and encoding the entire plaintext again merely to compare it.
    private val base64Digits =
        IntArray(128) { -1 }
            .apply {
              alphabet.forEachIndexed { index, char -> this[char.code] = index }
            }

    private fun encode(bytes: ByteArray): String {
      val length = (bytes.size.toLong() + 2) / 3 * 4
      check(length <= Int.MAX_VALUE)
      val out = CharArray(length.toInt())
      var i = 0
      var j = 0
      while (i < bytes.size) {
        val a = bytes[i++].toInt() and 255
        val b = if (i < bytes.size) bytes[i++].toInt() and 255 else -1
        val c = if (i < bytes.size) bytes[i++].toInt() and 255 else -1
        out[j++] = alphabet[a ushr 2]
        out[j++] = alphabet[((a and 3) shl 4) or (if (b < 0) 0 else b ushr 4)]
        out[j++] = if (b < 0) '=' else alphabet[((b and 15) shl 2) or (if (c < 0) 0 else c ushr 6)]
        out[j++] = if (c < 0) '=' else alphabet[c and 63]
      }
      return String(out)
    }

    private fun base64Digit(value: Char): Int {
      check(value.code < base64Digits.size)
      return base64Digits[value.code].also { check(it >= 0) }
    }

    private fun decode(value: String): ByteArray {
      check(value.length % 4 == 0)
      if (value.isEmpty()) return ByteArray(0)
      val padding = if (value.endsWith("==")) 2 else if (value.endsWith("=")) 1 else 0
      val out = ByteArray(value.length / 4 * 3 - padding)
      var i = 0
      var j = 0
      while (i < value.length) {
        val a = base64Digit(value[i++])
        val b = base64Digit(value[i++])
        val c = value[i++]
        val d = value[i++]
        if (c == '=') {
          check(i == value.length && d == '=' && b and 15 == 0)
          out[j++] = ((a shl 2) or (b ushr 4)).toByte()
        } else {
          val third = base64Digit(c)
          if (d == '=') {
            check(i == value.length && third and 3 == 0)
            out[j++] = ((a shl 2) or (b ushr 4)).toByte()
            out[j++] = ((b shl 4) or (third ushr 2)).toByte()
          } else {
            val fourth = base64Digit(d)
            out[j++] = ((a shl 2) or (b ushr 4)).toByte()
            out[j++] = ((b shl 4) or (third ushr 2)).toByte()
            out[j++] = ((third shl 6) or fourth).toByte()
          }
        }
      }
      check(j == out.size)
      return out
    }
  }

  private data class Change(
      val name: String,
      val before: FoundationCommitFloor?,
      val after: FoundationCommitFloor?
  )

  private data class Plan(
      val transactionId: String,
      val before: String?,
      val hash: String,
      val candidate: ByteArray,
      val changes: List<Change>
  )

  private val journalName = "commit.prepare"
  private val journalLimit = (maxCandidate.toLong() * 4 / 3 + 65536).toInt()

  init {
    check(domain in setOf("session", "image", "storage"))
    check(names.isNotEmpty() && names.last() == "commit" && names.distinct() == names)
    check(maxCandidate in 1..1048576)
  }

  private fun file(name: String) =
      File(root, name).also {
        check(!isSymbolicLink(root) && !isSymbolicLink(it)) { "Commit path" }
      }

  private fun bytes(name: String, limit: Int): ByteArray? {
    val f = file(name)
    if (!f.exists()) return null
    check(f.isFile && f.length() in 1..limit.toLong()) { "Commit file size" }
    return f.readBytes().also { check(it.size <= limit) }
  }

  private fun exact(v: JSONObject, keys: Set<String>) {
    check(v.keys().asSequence().toSet() == keys) { "Commit schema" }
  }

  private fun integer(v: Any): Long {
    check(
        v is Number &&
            v.toDouble().isFinite() &&
            v.toDouble() % 1.0 == 0.0 &&
            v.toDouble() in 1.0..MAX.toDouble()) {
          "Commit version"
        }
    return v.toLong()
  }

  private fun digest(v: Any): String {
    check(v is String && v.matches(Regex("[a-f0-9]{64}"))) { "Commit digest" }
    return v
  }

  private fun floor(v: Any): FoundationCommitFloor? {
    if (v == JSONObject.NULL) return null
    check(v is JSONObject)
    exact(v, setOf("version", "digest"))
    return FoundationCommitFloor(integer(v.get("version")), digest(v.get("digest")))
  }

  private fun json(v: FoundationCommitFloor?): Any =
      v?.let { JSONObject().put("version", it.version).put("digest", it.digest) } ?: JSONObject.NULL

  private fun atomic(name: String, data: ByteArray, limit: Int) {
    check(data.size in 1..limit)
    beforeAtomicWrite(name, data.size)
    val temp = file(".foundation-commit-${UUID.randomUUID()}.part")
    try {
      check(temp.createNewFile())
      FileOutputStream(temp).use {
        it.write(data)
        it.fd.sync()
      }
      replace(temp, file(name))
      syncDirectory(root)
    } finally {
      if (temp.exists()) check(temp.delete())
    }
  }

  private fun garbage() {
    var removed = false
    root
        .listFiles()
        ?.filter { it.name.matches(Regex("\\.foundation-commit-[a-f0-9-]{36}\\.part")) }
        ?.forEach {
          check(!isSymbolicLink(it) && it.isFile && it.delete()) { "Commit temporary path" }
          removed = true
        }
    if (removed) syncDirectory(root)
  }

  fun activeHash(): String? = bytes(activeName, maxCandidate)?.let(::hash)

  private fun parse(raw: ByteArray, validatePayload: Boolean = true) =
      parseClear(open(raw), validatePayload)

  private fun parseClear(clear: ByteArray, validatePayload: Boolean = true): Plan {
    check(clear.size <= journalLimit) { "Commit journal limit" }
    val j = JSONObject(clear.toString(Charsets.UTF_8))
    exact(
        j,
        setOf(
            "formatVersion",
            "transactionId",
            "domain",
            "appId",
            "installation",
            "beforeCipherHash",
            "candidateHash",
            "candidateCipher",
            "floors"))
    check(j.get("formatVersion") is Number && j.getDouble("formatVersion") == 1.0)
    check(
        j.get("domain") == domain &&
            j.get("appId") == appId &&
            j.get("installation") == installation) {
          "Commit scope"
        }
    check(
        j.get("transactionId") is String &&
            j.getString("transactionId").matches(Regex("[a-f0-9-]{36}"))) {
          "Commit transaction"
        }
    val before = if (j.isNull("beforeCipherHash")) null else digest(j.get("beforeCipherHash"))
    val candidateHash = digest(j.get("candidateHash"))
    val encoded = j.get("candidateCipher")
    check(
        encoded is String &&
            encoded.length <= ((maxCandidate + 2) / 3) * 4 &&
            encoded.matches(Regex("[A-Za-z0-9+/]*={0,2}"))) {
          "Commit candidate encoding"
        }
    val candidate = decode(encoded)
    check(candidate.size in 1..maxCandidate && hash(candidate) == candidateHash) {
      "Commit candidate hash"
    }
    val entries = j.getJSONArray("floors")
    check(entries.length() == names.size)
    val changes =
        (0 until entries.length()).map { i ->
          val e = entries.getJSONObject(i)
          exact(e, setOf("name", "before", "after"))
          check(e.get("name") == names[i])
          val b = floor(e.get("before"))
          val a = floor(e.get("after"))
          check(a == b || (a != null && a.version == (b?.version ?: 0) + 1)) {
            "Commit floor transition"
          }
          Change(names[i], b, a)
        }
    val commit = changes.last()
    check(
        commit.after != null &&
            commit.after.version == (commit.before?.version ?: 0) + 1 &&
            commit.after.digest == candidateHash) {
          "Commit anchor binding"
        }
    if (validatePayload) validateCandidate(candidate, changes.associate { it.name to it.after })
    return Plan(j.getString("transactionId"), before, candidateHash, candidate, changes)
  }

  private fun position(p: Plan): Pair<String?, Boolean> {
    var beforeSeen = false
    var allAfter = true
    for (c in p.changes) {
      val current = anchors.current(c.name)
      check(current == c.before || current == c.after) { "Commit unknown floor" }
      if (c.before == c.after) continue
      if (current == c.before) {
        beforeSeen = true
        allAfter = false
      } else check(!beforeSeen) { "Commit non-prefix floors" }
    }
    val active = activeHash()
    check(active == p.before || active == p.hash) { "Commit unrelated active cipher" }
    check(active != p.hash || allAfter) { "Commit candidate ahead of floors" }
    return active to allAfter
  }

  private fun finish(p: Plan, retainInner: Boolean = false) {
    position(p)
    prepared()
    for (c in p.changes) if (anchors.current(c.name) != c.after) {
      check(c.after != null)
      anchors.advance(c.name, c.after)
      check(anchors.current(c.name) == c.after) { "Commit floor publication" }
      cut("floor:${c.name}")
    }
    if (activeHash() != p.hash) {
      check(activeHash() == p.before)
      atomic(activeName, p.candidate, maxCandidate)
      cut("candidate")
    }
    check(activeHash() == p.hash && p.changes.all { anchors.current(it.name) == it.after }) {
      "Commit final verification"
    }
    cut("verified")
    if (retainInner) return
    check(file(journalName).delete())
    syncDirectory(root)
    cut("journal-removed")
    p.changes.forEach { anchors.prune(it.name) }
    garbage()
  }

  fun recover() {
    val raw = bytes(journalName, journalLimit + 64)
    if (raw != null) {
      finish(parse(raw))
      return
    }
    val anchor = anchors.current("commit")
    if (anchor != null) {
      check(activeHash() == anchor.digest) { "Commit anchor mismatch without journal" }
      validateCandidate(
          bytes(activeName, maxCandidate)!!, names.associateWith { anchors.current(it) })
      names.forEach { anchors.prune(it) }
    }
    garbage()
  }

  fun commit(
      candidate: ByteArray,
      expectedBefore: String?,
      after: Map<String, FoundationCommitFloor?>
  ) {
    recover()
    check(activeHash() == expectedBefore) { "Commit stale before state" }
    check(after.keys == names.dropLast(1).toSet())
    val h = hash(candidate)
    val oldCommit = anchors.current("commit")
    check((oldCommit?.version ?: 0) < MAX)
    val target = after + mapOf("commit" to FoundationCommitFloor((oldCommit?.version ?: 0) + 1, h))
    val j =
        JSONObject()
            .put("formatVersion", 1)
            .put("transactionId", UUID.randomUUID().toString())
            .put("domain", domain)
            .put("appId", appId)
            .put("installation", installation)
            .put("beforeCipherHash", expectedBefore ?: JSONObject.NULL)
            .put("candidateHash", h)
            .put("candidateCipher", encode(candidate))
            .put(
                "floors",
                JSONArray(
                    names.map { n ->
                      JSONObject()
                          .put("name", n)
                          .put("before", json(anchors.current(n)))
                          .put("after", json(target[n]))
                    }))
    val clear = j.toString().toByteArray(Charsets.UTF_8)
    check(clear.size <= journalLimit)
    val sealed = seal(clear)
    check(sealed.size <= journalLimit + 64)
    // Parse/validate before publishing anything, including candidate payload and all floor
    // bindings.
    parse(sealed)
    atomic(journalName, sealed, journalLimit + 64)
    cut("prepared")
    val durable = bytes(journalName, journalLimit + 64) ?: error("Commit prepare disappeared")
    check(MessageDigest.isEqual(sealed, durable)) { "Commit durable prepare changed" }
    finish(parse(durable))
  }

  /**
   * Native-private composite handoff. expectedPlan is the EXACT ordinary WAL1 body authenticated by
   * a still-durable outer prepare, including preallocated transactionId and the complete fixed
   * floor vector. No React/capability API.
   *
   * The mandatory native verifier must reopen/authenticate that fixed outer file and compare the
   * WHOLE plan/full source floor snapshots on every invocation. It must reject missing/unprovable
   * outer authority, never be an ACK/no-op or a JS callback. Android floor aliases alone do not
   * authenticate transactionId. Caller owns the same native gate as commit/recover and verifies
   * migration assets before handing off. This does not install automatic migration.
   */
  fun commitPrepared(
      expectedPlan: JSONObject,
      validateDurablePreparedAuthority: (JSONObject) -> Unit
  ): FoundationPreparedCommitResult =
      commitPreparedMode(expectedPlan, validateDurablePreparedAuthority, false)

  /**
   * Explicit first-enrollment mode. A real durable inner is retained until native OS FINAL proof
   * authorizes release. Ordinary callers are unchanged.
   */
  fun commitPreparedRetainingInner(
      expectedPlan: JSONObject,
      validateDurablePreparedAuthority: (JSONObject) -> Unit
  ): FoundationPreparedCommitResult =
      commitPreparedMode(expectedPlan, validateDurablePreparedAuthority, true)

  private fun commitPreparedMode(
      expectedPlan: JSONObject,
      validateDurablePreparedAuthority: (JSONObject) -> Unit,
      retainInner: Boolean
  ): FoundationPreparedCommitResult {
    // Do not recover/prune/GC an unrelated ordinary WAL before matching it.
    if (retainInner) retainedNumbers(expectedPlan)
    val clear = expectedPlan.toString().toByteArray(Charsets.UTF_8)
    val expected = parseClear(clear, false)
    check(
        expected.transactionId.matches(
            Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"))) {
          "Prepared transaction"
        }
    check(
        expected.changes.last().before?.digest == null ||
            expected.changes.last().before?.digest == expected.before) {
          "Prepared source commit binding"
        }
    val existing = bytes(journalName, journalLimit + 64)?.let { parse(it, false) }
    if (existing != null)
        check(
            existing.transactionId == expected.transactionId &&
                existing.before == expected.before &&
                existing.hash == expected.hash &&
                MessageDigest.isEqual(existing.candidate, expected.candidate) &&
                existing.changes == expected.changes) {
              "Prepared foreign ordinary WAL"
            }
    // Pass a defensive copy, so a verifier cannot mutate the plan subsequently
    // committed. No writes, floor advances or payload callbacks precede proof.
    validateDurablePreparedAuthority(JSONObject(clear.toString(Charsets.UTF_8)))
    val (active, allAfter) = position(expected)
    validateCandidate(expected.candidate, expected.changes.associate { it.name to it.after })
    if (existing != null) {
      finish(existing, retainInner)
      return FoundationPreparedCommitResult.RECOVERED
    }
    if (active == expected.hash && allAfter) {
      check(!retainInner) { "Retained commit lineage missing" }
      return FoundationPreparedCommitResult.ALREADY_COMMITTED
    }
    // Authenticated outer authority may restore a missing inner journal at any
    // legal after-prefix/before-suffix while active is still the exact source.
    check(active == expected.before) { "Prepared source mismatch" }
    val sealed = seal(clear)
    check(sealed.size <= journalLimit + 64)
    parse(sealed)
    atomic(journalName, sealed, journalLimit + 64)
    cut("prepared")
    val durable = bytes(journalName, journalLimit + 64) ?: error("Prepared journal disappeared")
    check(MessageDigest.isEqual(sealed, durable)) { "Commit durable prepare changed" }
    finish(parse(durable), retainInner)
    return FoundationPreparedCommitResult.COMMITTED
  }

  /**
   * Native typed successor preflight: actual original JSON/AEAD sizes, no recover, floor mutation
   * or temporary file. Existing-only crypto required.
   */
  fun preflightPreparedRetaining(expectedPlan: JSONObject): Int {
    retainedNumbers(expectedPlan)
    val clear = expectedPlan.toString().toByteArray(Charsets.UTF_8)
    val p = parseClear(clear, false)
    check(
        p.transactionId.matches(
            Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")))
    val sealed = seal(clear)
    check(sealed.size <= journalLimit + 64)
    return sealed.size
  }

  /**
   * Strict wrapper authority also authenticates the actual raw inner before this old ordinary
   * parser can normalize platform numeric representations.
   */
  fun inspectPreparedPosition(
      expectedPlan: JSONObject,
      authority: (JSONObject) -> Unit
  ): Pair<Boolean, Boolean> {
    retainedNumbers(expectedPlan)
    val clear = expectedPlan.toString().toByteArray(Charsets.UTF_8)
    val expected = parseClear(clear, false)
    val existing = bytes(journalName, journalLimit + 64)?.let { parse(it, false) }
    if (existing != null)
        check(
            existing.transactionId == expected.transactionId &&
                existing.before == expected.before &&
                existing.hash == expected.hash &&
                MessageDigest.isEqual(existing.candidate, expected.candidate) &&
                existing.changes == expected.changes)
    authority(JSONObject(clear.toString(Charsets.UTF_8)))
    val (active, allAfter) = position(expected)
    validateCandidate(expected.candidate, expected.changes.associate { it.name to it.after })
    return (active == expected.hash) to allAfter
  }

  /**
   * Private immutable facts; hashes identify actual retained WAL bytes, never a claim that
   * protected floor aliases themselves store a transaction id.
   */
  class RetainedInner
  internal constructor(
      val transactionId: String,
      val candidateCipherHash: String,
      val journalCipherHash: String
  )

  private fun retainedNumbers(value: Any, depth: Int = 0) {
    check(depth <= 16) { "Retained nesting" }
    when (value) {
      is Number -> {
        val text = value.toString()
        check(text.length <= 1024)
        val n = java.math.BigDecimal(text)
        check(
            n >= java.math.BigDecimal.ZERO &&
                n <= java.math.BigDecimal.valueOf(MAX) &&
                n.stripTrailingZeros().scale() <= 0) {
              "Retained precise integer"
            }
      }
      is JSONObject -> value.keys().forEach { retainedNumbers(value.get(it), depth + 1) }
      is JSONArray -> (0 until value.length()).forEach { retainedNumbers(value.get(it), depth + 1) }
    }
  }

  private fun matchedRetainedPlan(
      expectedPlan: JSONObject,
      verify: (JSONObject) -> Unit,
      required: Boolean
  ): Pair<Plan, ByteArray?> {
    retainedNumbers(expectedPlan)
    val clear = expectedPlan.toString().toByteArray(Charsets.UTF_8)
    val expected = parseClear(clear, false)
    check(
        expected.transactionId.matches(
            Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"))) {
          "Retained transaction"
        }
    check(
        expected.changes.last().before?.digest == null ||
            expected.changes.last().before?.digest == expected.before) {
          "Retained source binding"
        }
    val raw = bytes(journalName, journalLimit + 64)
    check(!required || raw != null) { "Retained commit lineage missing" }
    if (raw != null) {
      val actual = parse(raw, false)
      check(
          actual.transactionId == expected.transactionId &&
              actual.before == expected.before &&
              actual.hash == expected.hash &&
              MessageDigest.isEqual(actual.candidate, expected.candidate) &&
              actual.changes == expected.changes) {
            "Retained foreign ordinary WAL"
          }
    }
    verify(JSONObject(clear.toString(Charsets.UTF_8)))
    val (active, allAfter) = position(expected)
    check(active == expected.hash && allAfter) { "Retained incomplete commit" }
    validateCandidate(expected.candidate, expected.changes.associate { it.name to it.after })
    return expected to raw
  }

  /**
   * No recovery, prune or write. Caller proof reopens exact C/P/R/BOUND and validates full
   * source/floors/asset before returning.
   */
  fun inspectRetainedInner(
      expectedPlan: JSONObject,
      validateDurablePreparedAuthority: (JSONObject) -> Unit
  ): RetainedInner {
    val (p, raw) = matchedRetainedPlan(expectedPlan, validateDurablePreparedAuthority, true)
    return RetainedInner(p.transactionId, p.hash, hash(raw!!))
  }

  /**
   * FINAL cleanup is a different scope: its mandatory native verifier must re-read protected
   * FINAL/P/R and initial binding before allowing journal GC. Missing inner is tolerated ONLY here
   * to finish a previously authorized GC.
   */
  fun releaseRetainedInnerAfterFinal(
      expectedPlan: JSONObject,
      validateDurableFinalAuthority: (JSONObject) -> Unit
  ) {
    val (p, raw) = matchedRetainedPlan(expectedPlan, validateDurableFinalAuthority, false)
    if (raw != null) {
      check(bytes(journalName, journalLimit + 64)?.let { MessageDigest.isEqual(it, raw) } == true) {
        "Retained WAL changed"
      }
      check(file(journalName).delete())
    }
    // FINAL-only retry must durably confirm an already absent inner too.
    syncDirectory(root)
    if (raw != null) cut("retained-journal-removed")
    p.changes.forEach { anchors.prune(it.name) }
    // Enrollment cleanup deletes only the exact matched inner. Unrelated temps
    // are left to separately authenticated native inventory/repair, never swept.
  }
}
