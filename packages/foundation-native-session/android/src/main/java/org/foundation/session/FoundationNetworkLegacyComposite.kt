package org.foundation.session

import org.foundation.http.*

import org.foundation.storage.*

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.UUID

/**
 * Native-private: every method is called under the existing Session OS gate. No loader, capability,
 * migration trigger, credential, or React binding is installed here.
 */
internal interface FoundationNetworkCompositeFiles {
  fun symbolic(file: File): Boolean

  fun read(file: File, limit: Int): ByteArray?

  fun writeExclusiveSynced(file: File, data: ByteArray)

  fun replace(from: File, to: File)

  fun sync(directory: File)

  fun available(directory: File): Long
}

internal interface FoundationNetworkCompositeCrypto {
  fun seal(aad: ByteArray, plain: ByteArray): ByteArray

  fun open(aad: ByteArray, cipher: ByteArray): ByteArray
}

/**
 * Production Session codec/Keystore implementations must supply ALL these checks. In particular
 * rawReference authenticates without recovering/claiming stable floors. validateTarget gets a
 * verified embedded asset before its physical publication. Implementations must not use JS
 * acknowledgements or default-success callbacks.
 */
internal interface FoundationNetworkCompositeSession {
  fun floors(): Map<String, FoundationCommitFloor?>

  fun decodeInnerWithoutRecovery(cipher: ByteArray): JSONObject

  fun rawReference(cipher: ByteArray): JSONObject?

  fun validateSource(cipher: ByteArray, source: JSONObject, keys: List<String>)

  fun validateTarget(
      cipher: ByteArray,
      reference: JSONObject,
      asset: JSONObject,
      after: Map<String, FoundationCommitFloor?>
  )

  fun validateStable(cipher: ByteArray, reference: JSONObject?)

  fun commitPrepared(
      plan: JSONObject,
      durableAuthority: (JSONObject) -> Unit
  ): FoundationPreparedCommitResult
}

/**
 * Explicit native-private enrollment adapter. Existing Session users do not implement this and
 * cannot silently fall back to ordinary auto-GC.
 */
internal interface FoundationNetworkCompositeRetainedSession : FoundationNetworkCompositeSession {
  fun commitPreparedRetainingInner(
      plan: JSONObject,
      durableAuthority: (JSONObject) -> Unit
  ): FoundationPreparedCommitResult

  fun inspectRetainedInner(
      plan: JSONObject,
      durableAuthority: (JSONObject) -> Unit
  ): FoundationRecoverableCommit.RetainedInner

  fun releaseRetainedInnerAfterFinal(plan: JSONObject, finalAuthority: (JSONObject) -> Unit)
}

internal enum class FoundationNetworkCompositeResult {
  NO_PENDING,
  COMMITTED,
  RECOVERED
}

internal class FoundationNetworkLegacyComposite(
    private val sessionRoot: File,
    private val appId: String,
    private val installation: String,
    private val files: FoundationNetworkCompositeFiles,
    private val crypto: FoundationNetworkCompositeCrypto,
    private val session: FoundationNetworkCompositeSession,
) {
  companion object {
    private val idPattern = Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")
    private val numberPattern = Regex("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?")
    private val digestPattern = Regex("[a-f0-9]{64}")
    private val uuidPattern = Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")
    private val tempPattern =
        Regex(
            "\\.foundation-network-composite-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\\.part")

    const val OUTER_LIMIT = 4 * 1024 * 1024
    const val METADATA_LIMIT = 64 * 1024
    const val CANDIDATE_LIMIT = 1024 * 1024
    const val DISK_LIMIT = 16L * 1024 * 1024
    private const val WAL_LIMIT = 2 * 1024 * 1024
    private const val ASSET = "network-legacy-negative-v3"
    private const val PURPOSE = "session-v3-network-legacy-migration"
    private const val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

    internal fun encode(b: ByteArray): String = buildString {
      var i = 0
      while (i < b.size) {
        val a = b[i++].toInt() and 255
        val c = if (i < b.size) b[i++].toInt() and 255 else -1
        val d = if (i < b.size) b[i++].toInt() and 255 else -1
        append(alphabet[a ushr 2])
        append(alphabet[((a and 3) shl 4) or (if (c < 0) 0 else c ushr 4)])
        append(if (c < 0) '=' else alphabet[((c and 15) shl 2) or (if (d < 0) 0 else d ushr 6)])
        append(if (d < 0) '=' else alphabet[d and 63])
      }
    }

    private fun decode(s: Any, limit: Int): ByteArray {
      check(s is String && s.length <= ((limit + 2) / 3) * 4 && s.length % 4 == 0) {
        "Composite base64 size"
      }
      val out = java.io.ByteArrayOutputStream()
      var i = 0
      while (i < s.length) {
        val a = alphabet.indexOf(s[i++])
        val b = alphabet.indexOf(s[i++])
        val c = alphabet.indexOf(s[i++])
        val d = alphabet.indexOf(s[i++])
        check(a >= 0 && b >= 0)
        out.write((a shl 2) or (b ushr 4))
        if (c >= 0) out.write((b shl 4) or (c ushr 2))
        if (d >= 0) {
          check(c >= 0)
          out.write((c shl 6) or d)
        }
      }
      return out.toByteArray().also {
        check(it.size in 1..limit && encode(it) == s) { "Composite base64" }
      }
    }
  }

  private val names = listOf("network", "debug", "commit")
  private val root = File(sessionRoot, "network-legacy-v3")
  private val sourceKeys =
      setOf(
          "sourceVersion",
          "sourceSessionCipherHash",
          "sourceSetDigest",
          "sourceCount",
          "sourceFloors")
  private val refKeys =
      sourceKeys +
          setOf(
              "formatVersion",
              "purpose",
              "installation",
              "appId",
              "domain",
              "assetId",
              "cipherHash")
  private val prepareKeys =
      setOf(
          "formatVersion",
          "purpose",
          "transactionId",
          "sessionTransactionId",
          "installation",
          "appId",
          "domain",
          "source",
          "assetReference",
          "assetCandidateCipher",
          "sessionCandidateHash",
          "sessionCandidateCipher",
          "sessionFloors")

  init {
    id(appId)
    id(installation)
    check(sessionRoot.isDirectory && !files.symbolic(sessionRoot)) { "Composite trusted root" }
  }

  private fun exact(j: JSONObject, k: Set<String>) {
    check(j.keys().asSequence().toSet() == k) { "Composite schema" }
  }

  private fun id(v: Any): String {
    check(v is String && v.matches(idPattern)) { "Composite id" }
    return v
  }

  private fun jsonInteger(v: Any): Long {
    check(v is Number) { "Composite integer" }
    val raw = v.toString()
    check(raw.length <= 1024) { "Composite number length" }
    val n =
        try {
          java.math.BigDecimal(raw)
        } catch (e: Exception) {
          error("Composite precise integer")
        }
    check(n >= java.math.BigDecimal.valueOf(-1) && n <= java.math.BigDecimal("9007199254740991")) {
      "Composite integer range"
    }
    check(n.stripTrailingZeros().scale() <= 0) { "Composite precise integer" }
    return n.longValueExact()
  }

  private fun uint(v: Any): Long =
      jsonInteger(v).also { check(it >= 0) { "Composite unsigned integer" } }

  private fun numbers(v: Any, depth: Int = 0) {
    check(depth <= 32) { "Composite nesting" }
    when (v) {
      is Number -> jsonInteger(v)
      is JSONObject -> v.keys().forEach { numbers(v.get(it), depth + 1) }
      is JSONArray -> (0 until v.length()).forEach { numbers(v.get(it), depth + 1) }
    }
  }

  // Validate original JSON numeric lexemes BEFORE org.json can round decimals.
  private fun parsed(b: ByteArray): JSONObject {
    val text =
        Charsets.UTF_8.newDecoder()
            .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
            .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT)
            .decode(java.nio.ByteBuffer.wrap(b))
            .toString()
    var i = 0
    fun space() {
      while (i < text.length && text[i] in " \t\r\n") i++
    }
    fun string() {
      check(i < text.length && text[i++] == '"') { "Composite JSON string" }
      var closed = false
      var high = false
      fun unit(c: Char) {
        if (high) {
          check(c.isLowSurrogate()) { "Composite UTF16 pair" }
          high = false
        } else if (c.isHighSurrogate()) high = true
        else check(!c.isLowSurrogate()) { "Composite UTF16 low surrogate" }
      }
      while (i < text.length) {
        val c = text[i++]
        if (c == '"') {
          check(!high) { "Composite UTF16 high surrogate" }
          closed = true
          break
        }
        check(c.code >= 32)
        if (c != '\\') {
          unit(c)
          continue
        }
        check(i < text.length)
        val e = text[i++]
        check(e in "\"\\/bfnrtu")
        when (e) {
          'u' -> {
            check(
                i + 4 <= text.length &&
                    text.substring(i, i + 4).all { it in "0123456789abcdefABCDEF" })
            unit(text.substring(i, i + 4).toInt(16).toChar())
            i += 4
          }
          'b' -> unit('\b')
          'f' -> unit('\u000c')
          'n' -> unit('\n')
          'r' -> unit('\r')
          't' -> unit('\t')
          else -> unit(e)
        }
      }
      check(closed)
    }
    fun value(depth: Int) {
      check(depth <= 32) { "Composite nesting" }
      space()
      check(i < text.length)
      when (text[i]) {
        '{' -> {
          i++
          space()
          val seen = mutableSetOf<String>()
          if (i < text.length && text[i] == '}') i++
          else
              while (true) {
                val start = i
                string()
                val key = JSONObject("{" + text.substring(start, i) + ":0}").keys().next()
                check(seen.add(key)) { "Composite duplicate JSON field" }
                space()
                check(i < text.length && text[i++] == ':')
                value(depth + 1)
                space()
                check(i < text.length)
                val c = text[i++]
                if (c == '}') break
                check(c == ',')
                space()
              }
        }
        '[' -> {
          i++
          space()
          if (i < text.length && text[i] == ']') i++
          else
              while (true) {
                value(depth + 1)
                space()
                check(i < text.length)
                val c = text[i++]
                if (c == ']') break
                check(c == ',')
              }
        }
        '"' -> string()
        't',
        'f',
        'n' -> {
          val literal =
              when (text[i]) {
                't' -> "true"
                'f' -> "false"
                else -> "null"
              }
          check(text.startsWith(literal, i))
          i += literal.length
        }
        else -> {
          val start = i
          while (i < text.length && text[i] in "0123456789.eE+-") i++
          val lex = text.substring(start, i)
          check(lex.matches(numberPattern)) {
            "Composite JSON number"
          }
          check(lex.length <= 1024) { "Composite number length" }
          jsonInteger(java.math.BigDecimal(lex))
        }
      }
    }
    value(0)
    space()
    check(i == text.length) { "Composite trailing JSON" }
    return JSONObject(text).also { numbers(it) }
  }

  /**
   * Pure private primitives for the real native Session adapter. Neither authenticates current
   * Session authority nor performs filesystem IO.
   */
  internal fun strictPrivateJSON(bytes: ByteArray, maxBytes: Int): JSONObject {
    check(maxBytes in setOf(CANDIDATE_LIMIT, WAL_LIMIT, OUTER_LIMIT) && bytes.size in 1..maxBytes)
    return parsed(bytes)
  }

  internal fun verifyAssetWitness(ref: JSONObject, exactCipher: ByteArray): JSONObject {
    numbers(ref)
    check(exactCipher.size in 1..CANDIDATE_LIMIT)
    return JSONObject(asset(ref, exactCipher).toString())
  }

  private fun version(j: JSONObject) {
    check(uint(j.get("formatVersion")) == 1L)
  }

  private fun digest(v: Any): String {
    check(v is String && v.matches(digestPattern)) { "Composite digest" }
    return v
  }

  private fun equal(a: Any, b: Any): Boolean =
      when {
        a is JSONObject && b is JSONObject ->
            a.keys().asSequence().toSet() == b.keys().asSequence().toSet() &&
                a.keys().asSequence().all { equal(a.get(it), b.get(it)) }
        a is JSONArray && b is JSONArray ->
            a.length() == b.length() && (0 until a.length()).all { equal(a.get(it), b.get(it)) }
        a is Number && b is Number -> uint(a) == uint(b)
        else -> a == b
      }

  private fun same(a: JSONObject, b: JSONObject): Boolean = equal(a, b)

  private fun aad(p: String, d: String, tx: String) =
      "$p\n$appId\n$installation\n$d\n$tx".toByteArray(Charsets.UTF_8)

  private fun hash(b: ByteArray) = FoundationRecoverableCommit.hash(b)

  private fun raw(name: String, limit: Int) = files.read(File(sessionRoot, name), limit)

  private fun child(name: String): File {
    check(!files.symbolic(root) && (!root.exists() || root.isDirectory)) { "Composite directory" }
    return File(root, name).also { check(!files.symbolic(it)) { "Composite path" } }
  }

  private fun read(name: String, limit: Int) = files.read(child(name), limit)

  private fun scoped(j: JSONObject, p: String, d: String) {
    version(j)
    check(
        j.get("purpose") == p &&
            j.get("appId") == appId &&
            j.get("installation") == installation &&
            j.get("domain") == d) {
          "Composite scope"
        }
  }

  private fun floor(v: Any): FoundationCommitFloor? {
    if (v == JSONObject.NULL) return null
    check(v is JSONObject)
    exact(v, setOf("version", "digest"))
    val n = uint(v.get("version"))
    check(n > 0)
    return FoundationCommitFloor(n, digest(v.get("digest")))
  }

  private fun source(j: JSONObject): Map<String, FoundationCommitFloor?> {
    exact(j, sourceKeys)
    check(uint(j.get("sourceVersion")) == 2L)
    digest(j.get("sourceSessionCipherHash"))
    digest(j.get("sourceSetDigest"))
    check(uint(j.get("sourceCount")) <= 12000)
    val f = j.getJSONObject("sourceFloors")
    exact(f, names.toSet() + "platform")
    check(f.get("platform") == "android")
    return names.associateWith { floor(f.get(it)) }
  }

  private fun reference(j: JSONObject): JSONObject {
    exact(j, refKeys)
    scoped(j, ASSET, "network")
    id(j.get("assetId"))
    digest(j.get("cipherHash"))
    val s = JSONObject()
    sourceKeys.forEach { s.put(it, j.get(it)) }
    source(s)
    return s
  }

  private fun asset(reference: JSONObject, cipher: ByteArray): JSONObject {
    val s = reference(reference)
    check(hash(cipher) == reference.getString("cipherHash")) { "Composite asset hash" }
    val plain = crypto.open(aad(ASSET, "network", reference.getString("assetId")), cipher)
    check(plain.size <= CANDIDATE_LIMIT)
    val j = parsed(plain)
    exact(j, refKeys - "cipherHash" + "keys")
    scoped(j, ASSET, "network")
    check(j.get("assetId") == reference.get("assetId"))
    val duplicate = JSONObject()
    sourceKeys.forEach { duplicate.put(it, j.get(it)) }
    check(same(s, duplicate)) { "Composite asset source" }
    val list = j.getJSONArray("keys")
    check(list.length() == uint(s.get("sourceCount")).toInt())
    val keys = (0 until list.length()).map { digest(list.get(it)) }
    check(keys.distinct().size == keys.size)
    check(FoundationNetworkFenceGuard.retirementDigest(keys) == s.getString("sourceSetDigest")) {
      "Composite old set digest"
    }
    FoundationNetworkFenceGuard.verifyRetirementFloor(keys, source(s)["network"]?.digest)
    return j
  }

  private data class Plan(
      val clear: JSONObject,
      val inner: JSONObject,
      val reference: JSONObject,
      val asset: JSONObject,
      val assetBytes: ByteArray,
      val candidate: ByteArray,
      val before: Map<String, FoundationCommitFloor?>,
      val after: Map<String, FoundationCommitFloor?>
  )

  private fun plan(input: JSONObject): Plan {
    numbers(input)
    val j = JSONObject(input.toString())
    exact(j, prepareKeys)
    scoped(j, PURPOSE, "session")
    id(j.get("transactionId"))
    check(id(j.get("sessionTransactionId")).matches(uuidPattern))
    val meta = JSONObject(j.toString())
    meta.remove("assetCandidateCipher")
    meta.remove("sessionCandidateCipher")
    check(meta.toString().toByteArray(Charsets.UTF_8).size <= METADATA_LIMIT) {
      "Composite metadata capacity"
    }
    val s = j.getJSONObject("source")
    val before = source(s)
    val ref = j.getJSONObject("assetReference")
    check(same(reference(ref), s)) { "Composite reference source" }
    val assetBytes = decode(j.get("assetCandidateCipher"), CANDIDATE_LIMIT)
    val witness = asset(ref, assetBytes)
    val candidate = decode(j.get("sessionCandidateCipher"), CANDIDATE_LIMIT)
    check(hash(candidate) == digest(j.get("sessionCandidateHash"))) { "Composite candidate hash" }
    val rows = j.getJSONArray("sessionFloors")
    check(rows.length() == 3)
    val after =
        names
            .mapIndexed { i, n ->
              val r = rows.getJSONObject(i)
              exact(r, setOf("name", "before", "after"))
              check(r.get("name") == n && floor(r.get("before")) == before[n])
              val a = floor(r.get("after"))
              val b = before[n]
              check(a == b || (a != null && a.version == (b?.version ?: 0) + 1)) {
                "Composite floor transition"
              }
              n to a
            }
            .toMap()
    check(after["network"] == before["network"]) { "Composite legacy network floor immutable" }
    check(
        before["commit"] == null ||
            before["commit"]!!.digest == s.getString("sourceSessionCipherHash")) {
          "Composite source anchor"
        }
    check(
        after["commit"]?.version == (before["commit"]?.version ?: 0) + 1 &&
            after["commit"]?.digest == hash(candidate)) {
          "Composite target anchor"
        }
    val inner =
        JSONObject()
            .put("formatVersion", 1)
            .put("transactionId", j.get("sessionTransactionId"))
            .put("domain", "session")
            .put("appId", appId)
            .put("installation", installation)
            .put("beforeCipherHash", s.get("sourceSessionCipherHash"))
            .put("candidateHash", hash(candidate))
            .put("candidateCipher", j.get("sessionCandidateCipher"))
            .put("floors", rows)
    session.validateTarget(
        candidate, JSONObject(ref.toString()), JSONObject(witness.toString()), after)
    return Plan(j, inner, ref, witness, assetBytes, candidate, before, after)
  }

  private fun parseOuter(bytes: ByteArray): Plan {
    check(bytes.size <= OUTER_LIMIT)
    val env = parsed(bytes)
    exact(env, setOf("formatVersion", "transactionId", "cipher"))
    version(env)
    val tx = id(env.get("transactionId"))
    val plain = crypto.open(aad(PURPOSE, "session", tx), decode(env.get("cipher"), OUTER_LIMIT))
    check(plain.size <= OUTER_LIMIT)
    return plan(parsed(plain)).also {
      check(it.clear.get("transactionId") == tx) { "Composite outer transaction" }
    }
  }

  private fun envelope(p: Plan): ByteArray {
    val c =
        crypto.seal(
            aad(PURPOSE, "session", p.clear.getString("transactionId")),
            p.clear.toString().toByteArray(Charsets.UTF_8))
    return JSONObject()
        .put("formatVersion", 1)
        .put("transactionId", p.clear.get("transactionId"))
        .put("cipher", encode(c))
        .toString()
        .toByteArray(Charsets.UTF_8)
        .also {
          check(it.size <= OUTER_LIMIT) { "Composite outer capacity" }
          check(same(parseOuter(it).clear, p.clear))
        }
  }

  private fun position(p: Plan): Pair<ByteArray, Boolean> {
    val current = session.floors()
    check(current.keys == names.toSet())
    var beforeSeen = false
    var allAfter = true
    names.forEach { n ->
      val c = current[n]
      check(c == p.before[n] || c == p.after[n]) { "Composite unknown floor" }
      if (p.before[n] != p.after[n]) {
        if (c == p.before[n]) {
          beforeSeen = true
          allAfter = false
        } else check(!beforeSeen) { "Composite non-prefix floor" }
      }
    }
    val active = raw("state.enc", CANDIDATE_LIMIT) ?: error("Composite source missing")
    val h = hash(active)
    check(
        h == p.clear.getJSONObject("source").getString("sourceSessionCipherHash") ||
            h == hash(p.candidate)) {
          "Composite third cipher"
        }
    check(h != hash(p.candidate) || allAfter) { "Composite target ahead of floors" }
    raw("commit.prepare", WAL_LIMIT)?.let {
      check(same(session.decodeInnerWithoutRecovery(it), p.inner)) {
        "Composite foreign ordinary WAL"
      }
    }
    val ref = session.rawReference(active)
    if (h == hash(p.candidate))
        check(ref != null && same(ref, p.reference)) { "Composite target reference" }
    else check(ref == null) { "Composite source already referenced" }
    return active to allAfter
  }

  private fun entries(): List<File> {
    child("outer.prepare")
    val list =
        if (root.exists()) root.listFiles()?.toList() ?: error("Composite listing") else emptyList()
    check(list.size <= 4) { "Composite file capacity" }
    list.forEach {
      check(
          !files.symbolic(it) &&
              it.isFile &&
              (it.name in setOf("outer.prepare", "negative.enc") || tempPattern.matches(it.name))) {
            "Composite unknown resource"
          }
    }
    check(list.count { tempPattern.matches(it.name) } <= 2)
    list
        .filter { tempPattern.matches(it.name) }
        .forEach { check(it.length() in 0..OUTER_LIMIT.toLong()) { "Composite temporary size" } }
    return list
  }

  private fun diskBytes(dir: File): Long {
    check(!files.symbolic(dir) && dir.isDirectory) { "Composite framework root" }
    var total = 0L
    (dir.listFiles() ?: error("Composite root listing")).forEach { f ->
      check(!files.symbolic(f)) { "Composite framework symlink" }
      val size =
          if (f.isDirectory) diskBytes(f)
          else {
            check(f.isFile) { "Composite framework file" }
            f.length()
          }
      check(size >= 0 && size <= DISK_LIMIT && total <= DISK_LIMIT - size) {
        "Composite existing disk capacity"
      }
      total += size
    }
    return total
  }

  private fun budget(p: Plan, outerSize: Int) {
    val list = entries()
    val temps = list.filter { tempPattern.matches(it.name) }
    var old = 0L
    temps.forEach {
      check(it.length() in 1..OUTER_LIMIT.toLong())
      old += it.length()
    }
    val active = raw("state.enc", CANDIDATE_LIMIT) ?: error("Composite active missing")
    // Reserve actual simultaneous active replacement, immutable asset/temp,
    // outer/temp and ordinary WAL/temp. Other existing root files (including old
    // ordinary temps, installation, locks/markers) remain charged, never ignored.
    val total = diskBytes(sessionRoot)
    val covered =
        active.size.toLong() +
            old +
            (read("outer.prepare", OUTER_LIMIT)?.size ?: 0) +
            (read("negative.enc", CANDIDATE_LIMIT)?.size ?: 0) +
            (raw("commit.prepare", WAL_LIMIT)?.size ?: 0)
    val peak =
        total - covered +
            active.size.toLong() +
            p.candidate.size +
            2L * p.assetBytes.size +
            2L * outerSize +
            2L * WAL_LIMIT +
            old +
            4096L
    check(peak <= DISK_LIMIT) { "Composite disk capacity" }
    check(files.available(sessionRoot) >= peak) { "Composite disk unavailable" }
  }

  private fun atomic(name: String, b: ByteArray) {
    check(!root.exists() || root.isDirectory)
    if (!root.exists()) {
      check(root.mkdir())
      files.sync(sessionRoot)
    }
    check(entries().count { tempPattern.matches(it.name) } < 2) { "Composite temporary capacity" }
    val temp = child(".foundation-network-composite-${UUID.randomUUID()}.part")
    files.writeExclusiveSynced(temp, b)
    check(
        MessageDigest.isEqual(
            files.read(temp, b.size) ?: error("Composite temporary disappeared"), b)) {
          "Composite temporary readback"
        }
    files.replace(temp, child(name))
    files.sync(root)
    check(
        MessageDigest.isEqual(
            read(name, b.size) ?: error("Composite durable file disappeared"), b)) {
          "Composite durable readback"
        }
  }

  private fun gc() {
    var changed = false
    entries()
        .filter { tempPattern.matches(it.name) }
        .forEach {
          check(it.delete())
          changed = true
        }
    if (changed) files.sync(root)
  }

  private fun ensureAsset(p: Plan) {
    val existing = read("negative.enc", CANDIDATE_LIMIT)
    if (existing == null) {
      check(
          hash(raw("state.enc", CANDIDATE_LIMIT) ?: error("Composite active missing")) !=
              hash(p.candidate)) {
            "Composite referenced asset missing"
          }
      atomic("negative.enc", p.assetBytes)
    } else
        check(MessageDigest.isEqual(existing, p.assetBytes)) {
          "Composite different immutable asset"
        }
    asset(
        p.reference, read("negative.enc", CANDIDATE_LIMIT) ?: error("Composite asset disappeared"))
  }

  private fun finish(p: Plan): FoundationNetworkCompositeResult {
    position(p)
    ensureAsset(p)
    session.commitPrepared(JSONObject(p.inner.toString())) { inner ->
      val durable =
          parseOuter(read("outer.prepare", OUTER_LIMIT) ?: error("Composite authority missing"))
      check(same(durable.clear, p.clear) && same(inner, durable.inner)) {
        "Composite durable authority mismatch"
      }
      position(durable)
      val physical =
          read("negative.enc", CANDIDATE_LIMIT) ?: error("Composite durable asset missing")
      check(MessageDigest.isEqual(physical, durable.assetBytes))
      asset(durable.reference, physical)
    }
    val (current, allAfter) = position(p)
    check(
        allAfter &&
            hash(current) == hash(p.candidate) &&
            raw("commit.prepare", WAL_LIMIT) == null) {
          "Composite incomplete target"
        }
    check(session.rawReference(current)?.let { same(it, p.reference) } == true)
    ensureAsset(p)
    session.validateStable(current, JSONObject(p.reference.toString()))
    check(child("outer.prepare").delete())
    files.sync(root)
    gc()
    return FoundationNetworkCompositeResult.RECOVERED
  }

  fun prepareAndCommit(request: JSONObject): FoundationNetworkCompositeResult {
    val p = plan(request)
    entries()
    val existing = read("outer.prepare", OUTER_LIMIT)
    if (existing != null) {
      val old = parseOuter(existing)
      check(same(old.clear, p.clear)) { "Composite different pending transaction" }
      budget(old, existing.size)
      return finish(old)
    }
    check(read("negative.enc", CANDIDATE_LIMIT) == null) { "Composite orphan asset" }
    val (active, allAfter) = position(p)
    check(
        !allAfter &&
            hash(active) == p.clear.getJSONObject("source").getString("sourceSessionCipherHash"))
    check(session.floors() == p.before) { "Composite unstable source" }
    check(raw("commit.prepare", WAL_LIMIT) == null) { "Composite ordinary WAL pending" }
    session.validateSource(
        active,
        JSONObject(p.clear.getJSONObject("source").toString()),
        (0 until p.asset.getJSONArray("keys").length()).map {
          p.asset.getJSONArray("keys").getString(it)
        })
    val bytes = envelope(p)
    budget(p, bytes.size)
    atomic("outer.prepare", bytes)
    val durable =
        parseOuter(read("outer.prepare", OUTER_LIMIT) ?: error("Composite outer disappeared"))
    check(same(durable.clear, p.clear))
    finish(durable)
    return FoundationNetworkCompositeResult.COMMITTED
  }

  fun recover(): FoundationNetworkCompositeResult {
    entries()
    val outer = read("outer.prepare", OUTER_LIMIT)
    if (outer != null) {
      val p = parseOuter(outer)
      budget(p, outer.size)
      return finish(p)
    }
    val current = raw("state.enc", CANDIDATE_LIMIT) ?: error("Composite active missing")
    val ref = session.rawReference(current)
    val physical = read("negative.enc", CANDIDATE_LIMIT)
    if (ref == null) check(physical == null) { "Composite orphan asset without authority" }
    else {
      check(physical != null) { "Composite referenced asset missing" }
      asset(ref, physical)
    }
    // An ordinary WAL may legitimately have advanced floors while current is the
    // source. Do NOT invoke ordinary recover or stable validation before routing.
    if (raw("commit.prepare", WAL_LIMIT) == null) session.validateStable(current, ref)
    return FoundationNetworkCompositeResult.NO_PENDING // never readiness/ACK
  }

  private fun stableReference(): JSONObject? {
    entries()
    check(read("outer.prepare", OUTER_LIMIT) == null && raw("commit.prepare", WAL_LIMIT) == null) {
      "Composite recovery pending"
    }
    val active = raw("state.enc", CANDIDATE_LIMIT) ?: error("Composite active missing")
    val ref = session.rawReference(active)
    val physical = read("negative.enc", CANDIDATE_LIMIT)
    if (ref == null) check(physical == null) { "Composite orphan asset" }
    else {
      check(physical != null) { "Composite referenced asset missing" }
      asset(ref, physical)
    }
    session.validateStable(active, ref)
    return ref
  }

  fun inspectReferenced(authenticatedReference: JSONObject): JSONObject {
    numbers(authenticatedReference)
    val ref = stableReference()
    check(ref != null && same(ref, authenticatedReference)) {
      "Composite current reference mismatch"
    }
    return JSONObject(
        asset(
                ref,
                read("negative.enc", CANDIDATE_LIMIT)
                    ?: error("Composite referenced asset missing"))
            .toString())
  }

  /**
   * Explicit repair of owned temporary files, not a readiness/cleanup ACK. Separate from
   * NO_PENDING; requires actual stable authenticated native state.
   */
  fun pruneStableTemps() {
    stableReference()
    gc()
  }

  /**
   * Format facts only, not a source/proof/OS-latch authorization. Raw is sealed exactly once and
   * callers keep these bytes for P and staged publication.
   */
  class PreparedEnvelope internal constructor(raw: ByteArray, clear: JSONObject) {
    private val bytes = raw.copyOf()
    private val body = clear.toString()
    val cipherHash = FoundationRecoverableCommit.hash(bytes)
    val sessionTransactionId = clear.getString("sessionTransactionId")
    val sessionCandidateCipherHash = clear.getString("sessionCandidateHash")

    fun rawBytes() = bytes.copyOf()

    fun plan() = JSONObject(body)
  }

  fun inspectPreparedEnvelope(exactRaw: ByteArray): PreparedEnvelope {
    val p = parseOuter(exactRaw)
    return PreparedEnvelope(exactRaw, p.clear)
  }

  /**
   * Native enrollment proof: exact AEAD C/target/asset, real current floor prefix/active/inner
   * association. Read-only; not a BOUND/FINAL authorization.
   */
  fun inspectEnrollmentPosition(exactRaw: ByteArray) {
    val p = parseOuter(exactRaw)
    entries()
    val observed = read("outer.prepare", OUTER_LIMIT)
    if (observed != null)
        check(MessageDigest.isEqual(observed, exactRaw)) { "Enrollment other outer" }
    val (active, _) = position(p)
    if (hash(active) == hash(p.candidate))
        check(raw("commit.prepare", WAL_LIMIT) != null) {
          "Enrollment target without retained inner"
        }
    read("negative.enc", CANDIDATE_LIMIT)?.let {
      check(MessageDigest.isEqual(it, p.assetBytes))
      asset(p.reference, it)
    }
  }

  /**
   * No prepare/WAL/floor/files are published here. Existing-key sealing and source validation are
   * native; disk/phase admission precedes later staging.
   */
  fun sealPreparedEnvelope(request: JSONObject): PreparedEnvelope {
    val p = plan(request)
    entries()
    check(
        read("outer.prepare", OUTER_LIMIT) == null &&
            read("negative.enc", CANDIDATE_LIMIT) == null) {
          "Enrollment source has active migration"
        }
    val (active, allAfter) = position(p)
    check(
        !allAfter &&
            hash(active) == p.clear.getJSONObject("source").getString("sourceSessionCipherHash") &&
            session.floors() == p.before &&
            raw("commit.prepare", WAL_LIMIT) == null) {
          "Enrollment source not stable"
        }
    session.validateSource(
        active,
        JSONObject(p.clear.getJSONObject("source").toString()),
        (0 until p.asset.getJSONArray("keys").length()).map {
          p.asset.getJSONArray("keys").getString(it)
        })
    val exact = envelope(p)
    return PreparedEnvelope(exact, p.clear)
  }

  class RetainedCompletion
  internal constructor(
      val outerCipherHash: String,
      val sessionTransactionId: String,
      val sessionCandidateCipherHash: String,
      val innerCipherHash: String
  )

  private fun retainedAdapter() =
      session as? FoundationNetworkCompositeRetainedSession
          ?: error("Retained Session adapter required")

  private fun retainedAuthority(
      exactOuter: ByteArray,
      p: Plan,
      inner: JSONObject,
      proof: (JSONObject) -> Unit
  ) {
    val raw = read("outer.prepare", OUTER_LIMIT) ?: error("Retained outer missing")
    check(MessageDigest.isEqual(raw, exactOuter)) { "Retained exact outer changed" }
    val durable = parseOuter(raw)
    check(same(durable.clear, p.clear) && same(durable.inner, inner)) {
      "Retained outer body changed"
    }
    proof(JSONObject(durable.clear.toString()))
    position(durable) // includes actual strict native decodeInnerWithoutRecovery
    val physical = read("negative.enc", CANDIDATE_LIMIT) ?: error("Retained asset missing")
    check(MessageDigest.isEqual(physical, durable.assetBytes))
    asset(durable.reference, physical)
  }

  /**
   * Caller already holds provider BOUND publication scope in addition to Boot->Session. Proof is
   * read-only; native phase budget is mandatory and must authenticate all roles before subtracting
   * bytes. Neither seam is JS/noop.
   */
  fun recoverRetained(
      exactOuter: ByteArray,
      validateBoundAuthority: (JSONObject) -> Unit,
      preflightNativeBudget: (JSONObject, Int) -> Unit
  ): RetainedCompletion {
    val p = parseOuter(exactOuter)
    val adapter = retainedAdapter()
    entries()
    check(
        read("outer.prepare", OUTER_LIMIT)?.let { MessageDigest.isEqual(it, exactOuter) } == true) {
          "Retained exact outer missing"
        }
    validateBoundAuthority(JSONObject(p.clear.toString()))
    position(p)
    preflightNativeBudget(JSONObject(p.clear.toString()), exactOuter.size)
    ensureAsset(p)
    adapter.commitPreparedRetainingInner(JSONObject(p.inner.toString())) { inner ->
      retainedAuthority(exactOuter, p, inner, validateBoundAuthority)
    }
    return inspectRetainedCompletion(exactOuter, validateBoundAuthority)
  }

  /**
   * Verifies REAL retained inner and outer. Missing inner after target is never converted into old
   * ALREADY_COMMITTED. Does not run ordinary recovery/GC.
   */
  fun inspectRetainedCompletion(
      exactOuter: ByteArray,
      validateBoundAuthority: (JSONObject) -> Unit
  ): RetainedCompletion {
    val p = parseOuter(exactOuter)
    val adapter = retainedAdapter()
    entries()
    val i =
        adapter.inspectRetainedInner(JSONObject(p.inner.toString())) { inner ->
          retainedAuthority(exactOuter, p, inner, validateBoundAuthority)
        }
    val (current, after) = position(p)
    check(after && hash(current) == hash(p.candidate) && raw("commit.prepare", WAL_LIMIT) != null) {
      "Retained incomplete target"
    }
    ensureExistingRetainedAsset(p)
    session.validateStable(current, JSONObject(p.reference.toString()))
    check(
        i.transactionId == p.clear.getString("sessionTransactionId") &&
            i.candidateCipherHash == hash(p.candidate))
    return RetainedCompletion(
        hash(exactOuter), i.transactionId, i.candidateCipherHash, i.journalCipherHash)
  }

  private fun ensureExistingRetainedAsset(p: Plan) {
    val physical = read("negative.enc", CANDIDATE_LIMIT) ?: error("Retained asset missing")
    check(MessageDigest.isEqual(physical, p.assetBytes))
    asset(p.reference, physical)
  }

  /**
   * Separate FINAL-only scope, including legal GC suffix with missing inner or outer. exactOuter
   * remains native-authenticated from permanent P/R+proof; an absent C is NOT authority by itself.
   * No unrelated temp sweeping.
   */
  fun releaseRetainedAfterFinal(
      exactOuter: ByteArray,
      validateFinalAuthority: (JSONObject) -> Unit
  ) {
    val p = parseOuter(exactOuter)
    val adapter = retainedAdapter()
    entries()
    val observed = read("outer.prepare", OUTER_LIMIT)
    if (observed != null)
        check(MessageDigest.isEqual(observed, exactOuter)) { "Final outer changed" }
    validateFinalAuthority(JSONObject(p.clear.toString()))
    val (current, after) = position(p)
    check(after && hash(current) == hash(p.candidate)) { "Final incomplete target" }
    ensureExistingRetainedAsset(p)
    session.validateStable(current, JSONObject(p.reference.toString()))
    // The Final verifier, unlike BOUND verifier, proves the protected OS latch.
    adapter.releaseRetainedInnerAfterFinal(JSONObject(p.inner.toString())) { inner ->
      check(same(inner, p.inner))
      validateFinalAuthority(JSONObject(p.clear.toString()))
      position(p)
      ensureExistingRetainedAsset(p)
    }
    if (observed != null) {
      check(read("outer.prepare", OUTER_LIMIT)?.let { MessageDigest.isEqual(it, observed) } == true)
      check(child("outer.prepare").delete())
    }
    // An absent outer can be the suffix of an earlier unlink+unknown fsync.
    files.sync(root)
  }
}
