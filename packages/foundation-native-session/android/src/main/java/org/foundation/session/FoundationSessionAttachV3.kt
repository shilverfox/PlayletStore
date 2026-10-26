package org.foundation.session

import org.foundation.storage.*

import android.content.Context
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.math.BigDecimal
import java.nio.charset.CodingErrorAction
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/**
 * Native-private typed attach; caller owns Boot -> Session before provider. No arbitrary JSON
 * writer, enrollment, business owner or React capability.
 */
internal class FoundationSessionAttachV3
private constructor(
    private val context: Context,
    private val store: FoundationSessionStore,
    providerFactory:
        (
            FoundationSessionCandidateKeyProviderV1.NativeProofValidator) -> FoundationSessionCandidateKeyProviderV1,
    private val files: Files,
    private val inventory: FoundationSessionCandidateEnrollmentBudgetV1.Inventory,
    private val cut: (String) -> Unit
) {
  companion object {
    const val PURPOSE = "session-schema3-attach-v1"
    const val FORMAL = "session-attach-prepare.enc"
    const val TEMP_PREFIX = ".foundation-session-attach-"
    const val LIMIT = 2097152
    const val META_LIMIT = 16384
    private const val MAX = 9007199254740991L

    fun hasWitness(root: File) =
        root.list()?.any {
          it.startsWith("session-attach-prepare") || it.startsWith(TEMP_PREFIX)
        } == true

    internal fun forNativeTesting(
        context: Context,
        store: FoundationSessionStore,
        factory:
            (
                FoundationSessionCandidateKeyProviderV1.NativeProofValidator) -> FoundationSessionCandidateKeyProviderV1,
        files: Files,
        inventory: FoundationSessionCandidateEnrollmentBudgetV1.Inventory,
        cut: (String) -> Unit = {}
    ) = FoundationSessionAttachV3(context, store, factory, files, inventory, cut)
  }

  constructor(
      context: Context,
      store: FoundationSessionStore
  ) : this(
      context,
      store,
      { v -> FoundationSessionCandidateKeyProviderV1(context, v) },
      AndroidFiles(store.candidateEnrollmentRootExisting()),
      FoundationSessionCandidateEnrollmentBudgetV1.AndroidInventory(
          store.candidateEnrollmentRootExisting()),
      {})

  interface Files : FoundationSessionCandidateEnrollmentSidecarsV1.Files {
    fun removeExact(file: File, raw: ByteArray)
  }

  class Unavailable : IllegalStateException("E_SESSION_UNAVAILABLE")

  class Capacity : IllegalStateException("E_IDENTITY_METADATA_CAPACITY")

  class NativeAttempt {
    internal var app: String? = null
    internal var installation: String? = null
    internal var boot: String? = null
    internal var environment: String? = null
    internal var realm: String? = null
    internal var raw: ByteArray? = null
    internal var targetFence: JSONObject? = null
    internal var transactionId: String? = null
    internal var candidateHash: String? = null
    internal var targetFloors: JSONObject? = null
    internal var completed = false

    fun checkScope(nativeBoot: String, env: String) {
      check(boot == null || (boot == nativeBoot && environment == env)) { "E_SESSION_UNAVAILABLE" }
    }
  }

  private val app = context.applicationContext.packageName
  private val root
    get() = store.candidateEnrollmentRootExisting()

  private val installation
    get() = store.candidateEnrollmentInstallationExisting()

  private val engine
    get() = store.candidateEnrollmentEngineExisting()

  private val ik = FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT
  private val rk = FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING
  private val sidecars by lazy {
    FoundationSessionCandidateEnrollmentSidecarsV1(
        root,
        app,
        installation,
        object : FoundationSessionCandidateEnrollmentSidecarsV1.ExistingInstallationCrypto {
          override fun seal(aad: ByteArray, plain: ByteArray) =
              store.candidateEnrollmentCryptExisting(aad, plain, true)

          override fun open(aad: ByteArray, cipher: ByteArray) =
              store.candidateEnrollmentCryptExisting(aad, cipher, false)
        },
        FoundationSessionCandidateEnrollmentSidecarsV1.NativeBudget { _, _ ->
          error("Attach never rewrites P/R")
        },
        files)
  }
  private val provider =
      providerFactory(
          object : FoundationSessionCandidateKeyProviderV1.NativeProofValidator {
            override fun validate(q: FoundationSessionCandidateKeyProviderV1.ProofRequest) =
                proof(q)
          })

  private fun hash(b: ByteArray) = FoundationRecoverableCommit.hash(b)

  private fun exact(v: JSONObject, vararg keys: String) {
    check(v.keys().asSequence().toSet() == keys.toSet())
  }

  private fun uint(v: Any, min: Long = 0): Long {
    check(v is Number)
    val s = v.toString()
    check(s.length <= 1024)
    val n = BigDecimal(s)
    check(
        n >= BigDecimal.valueOf(min) &&
            n <= BigDecimal.valueOf(MAX) &&
            n.stripTrailingZeros().scale() <= 0)
    return n.longValueExact()
  }

  private fun id(v: Any): String {
    check(v is String && v.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")))
    return v
  }

  private fun uuid(v: Any): String {
    check(
        v is String &&
            v.matches(Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")))
    return v
  }

  private fun hex(v: Any): String {
    check(v is String && v.matches(Regex("[a-f0-9]{64}")))
    return v
  }

  private fun quote(s: String): String {
    Charsets.UTF_8.newEncoder()
        .onMalformedInput(CodingErrorAction.REPORT)
        .encode(java.nio.CharBuffer.wrap(s))
    return buildString {
      append('"')
      for (c in s) when (c) {
        '"' -> append("\\\"")
        '\\' -> append("\\\\")
        else -> if (c.code < 32) append("\\u" + c.code.toString(16).padStart(4, '0')) else append(c)
      }
      append('"')
    }
  }

  private fun canonical(v: Any?): String =
      when (v) {
        is JSONObject ->
            v.keys().asSequence().toList().sorted().joinToString(",", "{", "}") {
              quote(it) + ":" + canonical(v.get(it))
            }
        is JSONArray -> (0 until v.length()).joinToString(",", "[", "]") { canonical(v.get(it)) }
        is String -> quote(v)
        is Boolean -> v.toString()
        is Number -> uint(v, -1).toString()
        JSONObject.NULL,
        null -> "null"
        else -> error("Attach value")
      }

  private fun bytes(v: Any?) = canonical(v).toByteArray(Charsets.UTF_8)

  private fun clone(v: JSONObject) = engine.strictPrivateJSON(bytes(v), LIMIT)

  private fun same(a: Any?, b: Any?) = canonical(a) == canonical(b)

  private fun b64(b: ByteArray) = FoundationNetworkLegacyComposite.encode(b)

  private fun decode(s: Any, limit: Int): ByteArray {
    check(
        s is String &&
            s.length <= ((limit + 2) / 3) * 4 &&
            s.length % 4 == 0 &&
            s.matches(Regex("[A-Za-z0-9+/]*={0,2}")))
    return android.util.Base64.decode(s, android.util.Base64.NO_WRAP).also {
      check(it.size in 1..limit && b64(it) == s)
    }
  }

  private fun aad(tx: String) =
      (PURPOSE + "\n" + app + "\n" + installation + "\nsession\n" + tx).toByteArray(
          Charsets.US_ASCII)

  private fun candidate(body: JSONObject) =
      decode(body.getJSONObject("inner").get("candidateCipher"), FoundationSessionStore.LIMIT)

  private fun projected(value: JSONObject): String {
    FoundationSessionPayloadCodecV3.validate(value, app, installation)
    val v = clone(value)
    v.getJSONObject("state").remove("fence")
    if (v.optJSONObject("pending")?.optString("kind") == "refresh")
        v.put("pending", JSONObject.NULL)
    return hash(bytes(v))
  }

  private fun fence(v: JSONObject) = v.getJSONObject("state").getJSONObject("fence")

  private fun floor(v: Any): JSONObject? {
    if (v === JSONObject.NULL) return null
    check(v is JSONObject)
    exact(v, "version", "digest")
    check(uint(v.get("version")) > 0)
    hex(v.get("digest"))
    return v
  }

  private fun shape(body: JSONObject) {
    exact(
        body,
        "formatVersion",
        "purpose",
        "appId",
        "installation",
        "transactionId",
        "beforeFence",
        "beforeRefresh",
        "immutableFactsDigest",
        "sourceFloors",
        "inner")
    check(
        uint(body.get("formatVersion")) == 1L &&
            body.get("purpose") == PURPOSE &&
            id(body.get("appId")) == app &&
            id(body.get("installation")) == installation)
    val tx = uuid(body.get("transactionId"))
    hex(body.get("immutableFactsDigest"))
    val before = body.getJSONObject("beforeFence")
    exact(before, "installation", "bootId", "realmId", "environment", "generation", "revision")
    check(id(before.get("installation")) == installation)
    id(before.get("bootId"))
    id(before.get("realmId"))
    check(before.get("environment") in setOf("development", "staging", "production"))
    uint(before.get("generation"))
    check(uint(before.get("revision")) < MAX)
    val refresh = body.get("beforeRefresh")
    if (refresh !== JSONObject.NULL) {
      check(refresh is JSONObject)
      exact(refresh, "kind", "ticket", "ownerBoot", "ownerRealm", "deadline")
      check(refresh.get("kind") == "refresh")
      for (n in listOf("ticket", "ownerBoot", "ownerRealm")) id(refresh.get(n))
      uint(refresh.get("deadline"))
    }
    val source = body.getJSONObject("sourceFloors")
    exact(source, "platform", "network", "debug", "commit")
    check(source.get("platform") == "android")
    for (n in listOf("network", "debug", "commit")) floor(source.get(n))
    val sourceCommit = floor(source.get("commit")) ?: error("Attach source floor")
    check(uint(sourceCommit.get("version")) < MAX)
    val inner = body.getJSONObject("inner")
    exact(
        inner,
        "formatVersion",
        "transactionId",
        "domain",
        "appId",
        "installation",
        "beforeCipherHash",
        "candidateHash",
        "candidateCipher",
        "floors")
    check(
        uint(inner.get("formatVersion")) == 1L &&
            inner.get("transactionId") == tx &&
            inner.get("domain") == "session" &&
            inner.get("appId") == app &&
            inner.get("installation") == installation)
    check(hex(inner.get("beforeCipherHash")) == sourceCommit.getString("digest"))
    val c = candidate(body)
    check(hash(c) == hex(inner.get("candidateHash")))
    val rows = inner.getJSONArray("floors")
    check(rows.length() == 3)
    for ((i, n) in listOf("network", "debug", "commit").withIndex()) {
      val r = rows.getJSONObject(i)
      exact(r, "name", "before", "after")
      check(r.get("name") == n && same(r.get("before"), source.get(n)))
      floor(r.get("after"))
      if (n != "commit") check(same(r.get("before"), r.get("after")))
      else
          check(
              uint(r.getJSONObject("after").get("version")) ==
                  uint(sourceCommit.get("version")) + 1 &&
                  r.getJSONObject("after").get("digest") == hash(c))
    }
    val target = store.attachV3Payload(c)
    val after = fence(target)
    for (n in listOf("installation", "environment", "generation")) check(
        same(before.get(n), after.get(n)))
    check(
        after.get("bootId") != before.get("bootId") &&
            after.get("realmId") != before.get("realmId") &&
            uint(after.get("revision")) == uint(before.get("revision")) + 1)
    check(target.optJSONObject("pending")?.optString("kind") != "refresh")
    if (refresh !== JSONObject.NULL)
        check(
            target.isNull("pending") &&
                target.getJSONObject("state").getString("phase") == "authenticated")
    check(projected(target) == body.getString("immutableFactsDigest"))
    store.attachV3Validate(c, afterFloors(body))
    store.attachV3Wal().preflightPreparedRetaining(inner)
    val meta = clone(body)
    meta.getJSONObject("inner").remove("candidateCipher")
    if (bytes(meta).size > META_LIMIT) throw Capacity()
  }

  private fun afterFloors(body: JSONObject) =
      clone(body.getJSONObject("sourceFloors")).also {
        it.put(
            "commit",
            body.getJSONObject("inner").getJSONArray("floors").getJSONObject(2).get("after"))
      }

  private fun open(raw: ByteArray): JSONObject {
    check(raw.size in 1..LIMIT)
    val envelope = engine.strictPrivateJSON(raw, LIMIT)
    exact(envelope, "formatVersion", "transactionId", "cipher")
    check(uint(envelope.get("formatVersion")) == 1L)
    val tx = uuid(envelope.get("transactionId"))
    check(bytes(envelope).contentEquals(raw))
    val plain =
        store.candidateEnrollmentCryptExisting(
            aad(tx), decode(envelope.get("cipher"), LIMIT), false)
    val body = engine.strictPrivateJSON(plain, LIMIT)
    check(bytes(body).contentEquals(plain) && body.get("transactionId") == tx)
    shape(body)
    return body
  }

  private fun seal(body: JSONObject): ByteArray {
    shape(body)
    val raw =
        bytes(
            JSONObject()
                .put("formatVersion", 1)
                .put("transactionId", body.get("transactionId"))
                .put(
                    "cipher",
                    b64(
                        store.candidateEnrollmentCryptExisting(
                            aad(body.getString("transactionId")), bytes(body), true))))
    if (raw.size > LIMIT) throw Capacity()
    open(raw)
    return raw
  }

  private fun names(): List<String> {
    files.guardRoot(root)
    val ns = root.list()?.toList() ?: error("Attach directory")
    val relevant = ns.filter {
      it.startsWith("session-attach-prepare") || it.startsWith(TEMP_PREFIX)
    }
    for (n in relevant) {
      if (n != FORMAL) {
        check(n.startsWith(TEMP_PREFIX) && n.endsWith(".part"))
        uuid(n.removePrefix(TEMP_PREFIX).removeSuffix(".part"))
      }
    }
    check(relevant.size <= 1)
    return relevant
  }

  private fun read(): ByteArray? {
    val ns = names()
    val n = ns.singleOrNull() ?: return null
    val raw = files.read(File(root, n), LIMIT) ?: error("Attach disappeared")
    val body = open(raw)
    if (n != FORMAL) check(n == TEMP_PREFIX + body.getString("transactionId") + ".part")
    return raw
  }

  private fun records():
      Pair<
          FoundationSessionCandidateEnrollmentSidecarsV1.Record,
          FoundationSessionCandidateEnrollmentSidecarsV1.Record> {
    val p = sidecars.read(ik) ?: error("P missing")
    val r = sidecars.read(rk) ?: error("R missing")
    check(!p.durableTemp && !r.durableTemp)
    FoundationSessionCandidateEnrollmentCodecV1.verifyBinding(
        p.body(), p.rawHash, r.body(), app, installation)
    return p to r
  }

  private fun target(p: FoundationSessionCandidateEnrollmentSidecarsV1.Record) =
      FoundationSessionCandidateEnrollmentCodecV1.possessionTarget(
          p.body(), p.rawHash, app, installation)

  private fun tag(r: FoundationSessionCandidateEnrollmentSidecarsV1.Record) =
      r.body().getString("possessionTag").chunked(2).map { it.toInt(16).toByte() }.toByteArray()

  private fun final(
      p: FoundationSessionCandidateEnrollmentSidecarsV1.Record,
      r: FoundationSessionCandidateEnrollmentSidecarsV1.Record
  ) =
      FoundationSessionCandidateEnrollmentCodecV1.finalBindingHash(
          p.body(), p.rawHash, r.body(), r.rawHash, app, installation)

  private fun origin(
      body: JSONObject?,
      p: FoundationSessionCandidateEnrollmentSidecarsV1.Record,
      r: FoundationSessionCandidateEnrollmentSidecarsV1.Record
  ) {
    for (n in
        listOf(
            "candidate-key-composite.enc",
            ".candidate-key-composite.enc.part",
            "network-legacy-v3/outer.prepare")) check(files.read(File(root, n), 4194304) == null)
    val active = store.attachV3Active()
    val value = store.attachV3Payload(active)
    val ref =
        value
            .getJSONObject("networkHead")
            .getJSONObject("references")
            .getJSONObject("legacyNegative")
    val src = p.body().getJSONObject("source")
    check(
        ref.get("sourceSessionCipherHash") == src.get("sessionCipherHash") &&
            same(ref.get("sourceFloors"), src.get("fullFloors")))
    val floors = store.attachV3Floors()
    val initial =
        src.getJSONObject("fullFloors").optJSONObject("commit")?.let { uint(it.get("version")) }
            ?: 0L
    val current = floors.getJSONObject("commit")
    check(uint(current.get("version")) >= initial + 1)
    if (uint(current.get("version")) == initial + 1)
        check(current.get("digest") == r.body().get("sessionCandidateCipherHash"))
    if (body != null) {
      val sourceCommit = body.getJSONObject("sourceFloors").getJSONObject("commit")
      check(
          uint(sourceCommit.get("version")) >= initial + 1 &&
              body.get("transactionId") != r.body().get("sessionTransactionId"))
      if (uint(sourceCommit.get("version")) == initial + 1)
          check(sourceCommit.get("digest") == r.body().get("sessionCandidateCipherHash"))
      position(body)
    } else {
      check(files.read(File(root, "commit.prepare"), LIMIT) == null)
      store.attachV3Validate(active, floors)
      check(current.get("digest") == hash(active))
    }
  }

  private fun proof(
      q: FoundationSessionCandidateKeyProviderV1.ProofRequest
  ): FoundationSessionCandidateKeyProviderV1.ProofDecision {
    check(
        q.stage in
            setOf(
                FoundationSessionCandidateKeyProviderV1.Stage.FINAL_RECOVERY,
                FoundationSessionCandidateKeyProviderV1.Stage.VERIFY_BOUND))
    val (p, r) = records()
    check(
        q.scope.appId == app &&
            q.scope.installation == installation &&
            q.planCipherHash == p.rawHash &&
            q.observed.boundHash == r.rawHash &&
            q.observed.finalHash == final(p, r))
    q.enrollmentTarget()?.let { check(same(it, target(p))) }
    q.expectedTag32()?.let { check(it.contentEquals(tag(r))) }
    q.bindingCipherHash?.let { check(it == r.rawHash) }
    q.finalBindingHash?.let { check(it == final(p, r)) }
    val raw = read()
    origin(raw?.let(::open), p, r)
    if (raw != null) requiredPeak(raw)
    return FoundationSessionCandidateKeyProviderV1.ProofDecision.Validated
  }

  private fun <T> authorized(
      action: (FoundationSessionCandidateKeyProviderV1.ActionScope) -> T
  ): T {
    val (p, r) = records()
    val h = tag(r)
    try {
      return provider.withFinalRecovery(target(p), h, r.rawHash, final(p, r), action)
    } finally {
      h.fill(0)
    }
  }

  private fun position(body: JSONObject): Boolean {
    val inner = body.getJSONObject("inner")
    val actual = files.read(File(root, "commit.prepare"), LIMIT)
    if (actual != null) check(same(store.attachV3Inner(actual), inner))
    val pos = store.attachV3Wal().inspectPreparedPosition(inner) { check(same(it, inner)) }
    val active = store.attachV3Active()
    val value = store.attachV3Payload(active)
    if (!pos.first) {
      check(
          hash(active) == inner.get("beforeCipherHash") &&
              same(fence(value), body.get("beforeFence")))
      val refresh =
          value.optJSONObject("pending")?.takeIf { it.optString("kind") == "refresh" }
              ?: JSONObject.NULL
      check(
          same(refresh, body.get("beforeRefresh")) &&
              projected(value) == body.get("immutableFactsDigest"))
      store.attachV3Validate(active, body.getJSONObject("sourceFloors"))
    } else check(active.contentEquals(candidate(body)) && pos.second)
    return pos.first
  }

  fun requiredPeak(raw: ByteArray): Long {
    val body = open(raw)
    position(body)
    val (p, r) = records()
    val rows = inventory.scan()
    check(rows.size <= 1024 && rows.map { it.relative }.distinct().size == rows.size)
    val by = rows.associateBy { it.relative }
    var total = 0L
    for (x in rows) {
      check(x.bytes in 0..16777216L)
      if (total > 16777216L - x.bytes) throw Capacity()
      total += x.bytes
    }
    fun deduct(name: String, value: ByteArray) {
      val e = by[name] ?: error("Attach role missing")
      check(e.bytes == value.size.toLong() && e.cipherHash == hash(value))
      total -= e.bytes
    }
    deduct("candidate-key-intent.enc", p.raw())
    deduct("candidate-key-binding.enc", r.raw())
    val a = store.attachV3Active()
    deduct("state.enc", a)
    val existing = read()
    if (existing != null) {
      check(existing.contentEquals(raw))
      deduct(names().single(), existing)
    }
    files.read(File(root, "commit.prepare"), LIMIT)?.let {
      check(same(store.attachV3Inner(it), body.getJSONObject("inner")))
      deduct("commit.prepare", it)
    }
    val j = store.attachV3Wal().preflightPreparedRetaining(body.getJSONObject("inner")).toLong()
    val t = candidate(body).size.toLong()
    val before = hash(a) == body.getJSONObject("inner").getString("beforeCipherHash")
    val peak = total + 147456L + raw.size + j + (if (before) a.size + t else t)
    if (peak > 16777216L || inventory.available() < peak) throw Capacity()
    return peak
  }

  private fun persist(raw: ByteArray) {
    val body = open(raw)
    requiredPeak(raw)
    val previous = read()
    check(previous == null || previous.contentEquals(raw))
    val formal = File(root, FORMAL)
    if (files.read(formal, LIMIT) != null) {
      files.syncExisting(formal, raw)
      cut("witness-formal-file-sync")
      files.sync(root)
      cut("witness-formal-directory-sync")
      return
    }
    val temp = File(root, TEMP_PREFIX + body.getString("transactionId") + ".part")
    if (previous == null) {
      files.writeExclusiveSynced(temp, raw)
      cut("witness-temp-file-sync")
    } else files.syncExisting(temp, raw)
    check(files.read(temp, LIMIT)?.contentEquals(raw) == true)
    files.sync(root)
    cut("witness-temp-directory-sync")
    files.publish(temp, formal)
    cut("witness-renamed")
    files.syncExisting(formal, raw)
    files.sync(root)
    cut("witness-directory-sync")
    check(read()?.contentEquals(raw) == true)
  }

  private fun collect(raw: ByteArray, scope: FoundationSessionCandidateKeyProviderV1.ActionScope) {
    val body = open(raw)
    check(position(body))
    scope.checkpoint()
    store.attachV3Wal().releaseRetainedInnerAfterFinal(body.getJSONObject("inner")) {
      check(same(it, body.getJSONObject("inner")))
      scope.checkpoint()
    }
    cut("attach-inner-gc")
    val f = File(root, FORMAL)
    files.read(f, LIMIT)?.let {
      check(it.contentEquals(raw))
      files.removeExact(f, raw)
      cut("attach-witness-unlinked")
    }
    files.sync(root)
    cut("attach-witness-gc-directory-sync")
    check(read() == null)
  }

  fun inspectReadOnly(): Boolean {
    val raw = read()
    val (p, r) = records()
    val h = tag(r)
    try {
      provider.verifyBoundPossession(target(p), h)
    } finally {
      h.fill(0)
    }
    return raw != null
  }

  fun recoverPendingExact() {
    authorized { scope ->
      val raw = read()
      if (raw == null) {
        scope.checkpoint()
        files.sync(root)
        cut("attach-absent-cleanup-directory-sync")
        return@authorized
      }
      persist(raw)
      scope.checkpoint()
      val body = open(raw)
      if (!position(body) || files.read(File(root, "commit.prepare"), LIMIT) != null)
          store
              .attachV3Wal(
                  { _, _ ->
                    scope.checkpoint()
                    requiredPeak(raw)
                  },
                  { cut("wal:" + it) })
              .commitPreparedRetainingInner(body.getJSONObject("inner")) {
                check(same(it, body.getJSONObject("inner")))
                check(files.read(File(root, FORMAL), LIMIT)?.contentEquals(raw) == true)
                scope.checkpoint()
              }
      scope.checkpoint()
      collect(raw, scope)
      scope.checkpoint()
    }
  }

  private fun buildNoWrite(boot: String, realm: String): ByteArray = authorized { scope ->
    check(read() == null && files.read(File(root, "commit.prepare"), LIMIT) == null)
    val a = store.attachV3Active()
    val before = store.attachV3Payload(a)
    val f = fence(before)
    check(f.get("bootId") != boot && f.get("realmId") != realm && uint(f.get("revision")) < MAX)
    val target = clone(before)
    fence(target)
        .put("bootId", boot)
        .put("realmId", realm)
        .put("revision", uint(f.get("revision")) + 1)
    val refresh =
        before.optJSONObject("pending")?.takeIf { it.optString("kind") == "refresh" }
            ?: JSONObject.NULL
    if (refresh !== JSONObject.NULL) target.put("pending", JSONObject.NULL)
    val candidate = store.attachV3Seal(target)
    val source = store.attachV3Floors()
    val tx = UUID.randomUUID().toString()
    val after = clone(source)
    val c = source.getJSONObject("commit")
    after.put(
        "commit",
        JSONObject().put("version", uint(c.get("version")) + 1).put("digest", hash(candidate)))
    val inner =
        JSONObject()
            .put("formatVersion", 1)
            .put("transactionId", tx)
            .put("domain", "session")
            .put("appId", app)
            .put("installation", installation)
            .put("beforeCipherHash", hash(a))
            .put("candidateHash", hash(candidate))
            .put("candidateCipher", b64(candidate))
            .put(
                "floors",
                JSONArray(
                    listOf("network", "debug", "commit").map { n ->
                      JSONObject()
                          .put("name", n)
                          .put("before", source.get(n))
                          .put("after", after.get(n))
                    }))
    val body =
        JSONObject()
            .put("formatVersion", 1)
            .put("purpose", PURPOSE)
            .put("appId", app)
            .put("installation", installation)
            .put("transactionId", tx)
            .put("beforeFence", f)
            .put("beforeRefresh", refresh)
            .put("immutableFactsDigest", projected(before))
            .put("sourceFloors", source)
            .put("inner", inner)
    val raw = seal(body)
    requiredPeak(raw)
    scope.checkpoint()
    raw
  }

  private fun checkAttempt(a: NativeAttempt, boot: String, env: String) {
    a.checkScope(boot, env)
    if (a.boot == null) return
    check(a.app == app && a.installation == installation)
    val durable = read()
    if (a.transactionId == null) {
      check(durable == null)
      return
    }
    if (a.completed) {
      check(durable == null)
      check(
          hash(store.attachV3Active()) == a.candidateHash &&
              same(fence(store.attachV3Payload(store.attachV3Active())), a.targetFence) &&
              same(store.attachV3Floors(), a.targetFloors))
      return
    }
    val raw = a.raw ?: error("Attach slot raw missing")
    if (durable != null) check(durable.contentEquals(raw))
    else {
      val b = open(raw)
      val h = hash(store.attachV3Active())
      check(h == b.getJSONObject("inner").get("beforeCipherHash") || h == a.candidateHash)
    }
  }

  fun attachNativeInstance(attempt: NativeAttempt, boot: String, env: String) {
    id(boot)
    check(env in setOf("development", "staging", "production"))
    attempt.checkScope(boot, env)
    val initial = store.attachV3Payload(store.attachV3Active())
    check(fence(initial).get("environment") == env)
    checkAttempt(attempt, boot, env)
    recoverPendingExact()
    checkAttempt(attempt, boot, env)
    if (attempt.boot == null) {
      val f = fence(store.attachV3Payload(store.attachV3Active()))
      check(f.get("bootId") != boot)
      attempt.app = app
      attempt.installation = installation
      attempt.boot = boot
      attempt.environment = env
      attempt.realm = UUID.randomUUID().toString()
      cut("attach-instance-reserved")
    }
    if (attempt.transactionId == null) {
      val raw = buildNoWrite(boot, attempt.realm!!)
      val body = open(raw)
      attempt.raw = raw.copyOf()
      attempt.transactionId = body.getString("transactionId")
      attempt.candidateHash = body.getJSONObject("inner").getString("candidateHash")
      attempt.targetFence = clone(fence(store.attachV3Payload(candidate(body))))
      attempt.targetFloors = afterFloors(body)
      cut("attach-instance-planned")
    }
    if (!attempt.completed) {
      val raw = attempt.raw ?: error("Attach exact slot missing")
      val body = open(raw)
      if (hash(store.attachV3Active()) != attempt.candidateHash) {
        authorized { scope ->
          position(body)
          persist(raw)
          scope.checkpoint()
        }
        recoverPendingExact()
      }
      authorized { scope ->
        scope.checkpoint()
        check(
            hash(store.attachV3Active()) == attempt.candidateHash &&
                same(fence(store.attachV3Payload(store.attachV3Active())), attempt.targetFence) &&
                same(store.attachV3Floors(), attempt.targetFloors))
        files.sync(root)
        scope.checkpoint()
      }
      attempt.completed = true
      attempt.raw?.fill(0)
      attempt.raw = null
      cut("attach-instance-completed")
    } else
        authorized { scope ->
          checkAttempt(attempt, boot, env)
          scope.checkpoint()
          files.sync(root)
        }
  }

  internal class AndroidFiles(private val root: File) : Files {
    private val delegate = FoundationSessionCandidateEnrollmentSidecarsV1.AndroidFiles
    private val identity = stat()

    private fun stat(): FoundationCandidateTrustedOsBaseV1.Identity {
      val s = Os.lstat(root.path)
      check(
          OsConstants.S_ISDIR(s.st_mode) && s.st_uid == Os.getuid() && (s.st_mode and 4095) == 448)
      return FoundationCandidateTrustedOsBaseV1.Identity(
          s.st_dev, s.st_ino, s.st_uid, s.st_gid, s.st_mode)
    }

    override fun guardRoot(root: File) {
      check(root == this.root && stat() == identity)
      delegate.guardRoot(root)
      check(stat() == identity)
    }

    override fun read(file: File, limit: Int): ByteArray? {
      guardRoot(root)
      return delegate.read(file, limit).also { guardRoot(root) }
    }

    override fun writeExclusiveSynced(file: File, raw: ByteArray) {
      guardRoot(root)
      delegate.writeExclusiveSynced(file, raw)
      guardRoot(root)
    }

    override fun publish(temp: File, target: File) {
      guardRoot(root)
      delegate.publish(temp, target)
      guardRoot(root)
    }

    override fun syncExisting(file: File, exactRaw: ByteArray) {
      guardRoot(root)
      delegate.syncExisting(file, exactRaw)
      guardRoot(root)
    }

    override fun sync(root: File) {
      guardRoot(root)
      delegate.sync(root)
      guardRoot(root)
    }

    override fun removeExact(file: File, raw: ByteArray) {
      guardRoot(root)
      check(read(file, raw.size)?.contentEquals(raw) == true)
      val before = Os.lstat(file.path)
      check(
          OsConstants.S_ISREG(before.st_mode) &&
              before.st_uid == Os.getuid() &&
              before.st_nlink == 1L &&
              (before.st_mode and 4095) == 384)
      check(Os.lstat(file.path).st_ino == before.st_ino)
      Os.remove(file.path)
      guardRoot(root)
    }
  }
}
