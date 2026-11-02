package org.foundation.session

import org.foundation.storage.*
import org.foundation.session.FoundationSessionStore.DiagnosticPhase
import org.foundation.session.FoundationSessionStore.Companion.timed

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
    private val cut: (String) -> Unit,
    private val mode: Mode = Mode.Attach
) {
  companion object {
    private val idPattern = Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")
    private val uuidPattern = Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")
    private val digestPattern = Regex("[a-f0-9]{64}")
    private val base64Pattern = Regex("[A-Za-z0-9+/]*={0,2}")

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

    private const val BUSINESS_FORMAL = "session-business-prepare.enc"
    private const val BUSINESS_TEMP = ".foundation-session-business-"

    fun hasBusinessWitness(root: File) =
        root.list()?.any {
          it.startsWith("session-business-prepare") || it.startsWith(BUSINESS_TEMP)
        } == true

    fun forBusiness(context: Context, store: FoundationSessionStore) =
        FoundationSessionAttachV3(
            context,
            store,
            { v -> FoundationSessionCandidateKeyProviderV1(context, v) },
            AndroidFiles(store.candidateEnrollmentRootExisting(), 4194304),
            FoundationSessionCandidateEnrollmentBudgetV1.AndroidInventory(
                store.candidateEnrollmentRootExisting()),
            {},
            Mode.Business)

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

    internal fun forNativeBusinessTesting(
        context: Context,
        store: FoundationSessionStore,
        factory:
            (
                FoundationSessionCandidateKeyProviderV1.NativeProofValidator) -> FoundationSessionCandidateKeyProviderV1,
        files: Files,
        inventory: FoundationSessionCandidateEnrollmentBudgetV1.Inventory,
        cut: (String) -> Unit = {}
    ) = FoundationSessionAttachV3(context, store, factory, files, inventory, cut, Mode.Business)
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

  private enum class Mode {
    Attach,
    Business
  }

  private val actualPurpose
    get() = if (mode == Mode.Attach) PURPOSE else "session-schema3-business-v1"

  private val actualFormal
    get() = if (mode == Mode.Attach) FORMAL else BUSINESS_FORMAL

  private val actualTempPrefix
    get() = if (mode == Mode.Attach) TEMP_PREFIX else BUSINESS_TEMP

  private val actualLimit
    get() = if (mode == Mode.Attach) LIMIT else 4194304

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
    check(v is String && v.matches(idPattern))
    return v
  }

  private fun uuid(v: Any): String {
    check(v is String && v.matches(uuidPattern))
    return v
  }

  private fun hex(v: Any): String {
    check(v is String && v.matches(digestPattern))
    return v
  }

  private fun quote(s: String): String = buildString { appendQuoted(s, this) }

  private fun canonical(v: Any?): String = buildString { appendCanonical(v, this) }

  private fun appendCanonical(v: Any?, out: StringBuilder) {
    when (v) {
      is JSONObject -> {
        val keys = v.keys().asSequence().toList().sorted()
        out.append('{')
        for ((index, key) in keys.withIndex()) {
          if (index != 0) out.append(',')
          appendQuoted(key, out)
          out.append(':')
          appendCanonical(v.get(key), out)
        }
        out.append('}')
      }
      is JSONArray -> {
        val length = v.length()
        out.append('[')
        for (index in 0 until length) {
          if (index != 0) out.append(',')
          appendCanonical(v.get(index), out)
        }
        out.append(']')
      }
      is String -> appendQuoted(v, out)
      is Boolean -> out.append(v.toString())
      is Number -> out.append(uint(v, -1).toString())
      JSONObject.NULL,
      null -> out.append("null")
      else -> error("Attach value")
    }
  }

  private fun appendQuoted(s: String, out: StringBuilder) {
    with(out) {
      append('"')
      var i = 0
      while (i < s.length) {
        val c = s[i]
        when (c) {
          '"' -> append("\\\"")
          '\\' -> append("\\\\")
          else ->
              when {
                c.code < 32 -> append("\\u" + c.code.toString(16).padStart(4, '0'))
                c.code in 0xd800..0xdbff -> {
                  if (i + 1 >= s.length || s[i + 1].code !in 0xdc00..0xdfff)
                      throw java.nio.charset.MalformedInputException(1)
                  append(c)
                  append(s[++i])
                }
                c.code in 0xdc00..0xdfff -> throw java.nio.charset.MalformedInputException(1)
                else -> append(c)
              }
        }
        i++
      }
      append('"')
    }
  }

  private fun bytes(v: Any?) = canonical(v).toByteArray(Charsets.UTF_8)

  private fun clone(v: JSONObject) = engine.strictPrivateJSON(bytes(v), actualLimit)

  private fun same(a: Any?, b: Any?) = canonical(a) == canonical(b)

  private fun b64(b: ByteArray) = FoundationNetworkLegacyComposite.encode(b)

  private fun decode(s: Any, limit: Int): ByteArray {
    check(
        s is String &&
            s.length <= ((limit + 2) / 3) * 4 &&
            s.length % 4 == 0 &&
            s.matches(base64Pattern))
    return android.util.Base64.decode(s, android.util.Base64.NO_WRAP).also {
      check(it.size in 1..limit && b64(it) == s)
    }
  }

  private fun aad(tx: String) =
      (actualPurpose + "\n" + app + "\n" + installation + "\nsession\n" + tx).toByteArray(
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

  private fun shape(body: JSONObject): Unit =
      timed(DiagnosticPhase.ATTACH_SHAPE) {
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
            "inner",
            *(if (mode == Mode.Business) arrayOf("sourceCipher", "request") else emptyArray()))
        check(
            uint(body.get("formatVersion")) == 1L &&
                body.get("purpose") == actualPurpose &&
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
          if (n == "network") check(same(r.get("before"), r.get("after")))
          else if (n == "debug") {
            val targetHead = store.attachV3Payload(c).getJSONObject("debugHead")
            val digest = FoundationSessionPersistenceV3(app, installation).digest(targetHead)
            val old = floor(r.get("before"))
            val expected =
                if (mode == Mode.Attach || old?.optString("digest") == digest) r.get("before")
                else
                    JSONObject()
                        .put("version", (old?.getLong("version") ?: 0) + 1)
                        .put("digest", digest)
            check(same(r.get("after"), expected))
          } else
              check(
                  uint(r.getJSONObject("after").get("version")) ==
                      uint(sourceCommit.get("version")) + 1 &&
                      r.getJSONObject("after").get("digest") == hash(c))
        }
        val target = store.attachV3Payload(c)
        val after = fence(target)
        if (mode == Mode.Attach) {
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
        } else {
          val sourceCipher = decode(body.get("sourceCipher"), FoundationSessionStore.LIMIT)
          check(hash(sourceCipher) == inner.getString("beforeCipherHash"))
          val original = store.attachV3Payload(sourceCipher)
          check(
              same(fence(original), before) &&
                  projected(original) == body.getString("immutableFactsDigest"))
          store.attachV3Validate(sourceCipher, source)
          val request = body.getJSONObject("request")
          val reducer =
              FoundationSessionBusinessReducerV3(app, installation) {
                target.optJSONObject("pending")?.getString("ticket")
                    ?: error("Business ticket missing")
              }
          val reduced =
              when (request.optString("kind")) {
                "native-negative-transition" -> reducer.negativeTransitionFact(original, request)
                "native-embedded-domain-command",
                "native-embedded-domain-enrollment" -> reducer.embeddedDomainFact(original, request)
                "native-refresh" -> reducer.refresh(original, request)
                "native-commit-candidate" -> reducer.commitCandidate(original, request)
                "native-prepare-candidate" -> reducer.prepareCandidate(original, request)
                "native-acknowledge-cleanup" ->
                    reducer.acknowledgeCleanup(original, request.getJSONObject("request"))
                "native-ensure-lifecycle" ->
                    reducer.ensureLifecycle(original, request.getJSONObject("request"))
                "native-enrollment" -> reducer.applyEnrollmentFact(original, request)
                "native-admission",
                "native-cleanup-confirmation" -> reducer.applyDomainFact(original, request)
                else -> reducer.negativeTransition(original, request)
              }
          check(reduced.changed && same(reduced.payload, target))
        }
        store.attachV3Validate(c, afterFloors(body))
        store.attachV3Wal().preflightPreparedRetaining(inner)
        val meta = clone(body)
        meta.getJSONObject("inner").remove("candidateCipher")
        if (mode == Mode.Business) {
          meta.remove("sourceCipher")
          meta.optJSONObject("request")?.remove("head")
        }
        if (bytes(meta).size > if (mode == Mode.Business) 65536 else META_LIMIT) throw Capacity()
      }

  /**
   * Dynamic bindings are deliberately repeated when an action reuses exact immutable WAL shape
   * validation. Never memoize current floors, physical assets, existing keys/material or the native
   * preflight across checkpoints.
   */
  private fun recheckDynamicBindings(body: JSONObject): Unit =
      timed(DiagnosticPhase.ATTACH_DYNAMIC_BINDINGS) {
        if (mode == Mode.Business)
            timed(DiagnosticPhase.ATTACH_DYNAMIC_SOURCE) {
              store.attachV3Validate(
                  decode(body.get("sourceCipher"), FoundationSessionStore.LIMIT),
                  body.getJSONObject("sourceFloors"))
            }
        timed(DiagnosticPhase.ATTACH_DYNAMIC_CANDIDATE) {
          store.attachV3Validate(candidate(body), afterFloors(body))
        }
        timed(DiagnosticPhase.ATTACH_DYNAMIC_PREFLIGHT) {
          store.attachV3Wal().preflightPreparedRetaining(body.getJSONObject("inner"))
        }
      }

  private fun afterFloors(body: JSONObject) =
      clone(body.getJSONObject("sourceFloors")).also {
        it.put(
            "debug",
            body.getJSONObject("inner").getJSONArray("floors").getJSONObject(1).get("after"))
        it.put(
            "commit",
            body.getJSONObject("inner").getJSONArray("floors").getJSONObject(2).get("after"))
      }

  /** A private snapshot of an already strict-parsed body; no mutable JSON node is retained. */
  private sealed interface OwnedBodyTree {
    fun fresh(): Any
  }

  private class OwnedBodyObject(private val values: List<Pair<String, OwnedBodyTree>>) :
      OwnedBodyTree {
    override fun fresh(): JSONObject =
        JSONObject().also { result ->
          for ((key, value) in values) result.put(key, value.fresh())
        }
  }

  private class OwnedBodyArray(private val values: List<OwnedBodyTree>) : OwnedBodyTree {
    override fun fresh(): JSONArray =
        JSONArray().also { result ->
          for (value in values) result.put(value.fresh())
        }
  }

  private class OwnedBodyScalar(private val value: Any) : OwnedBodyTree {
    override fun fresh(): Any = value
  }

  private fun ownParsedBody(value: Any?): OwnedBodyTree =
      when (value) {
        is JSONObject ->
            OwnedBodyObject(
                java.util.Collections.unmodifiableList(
                    value.keys().asSequence().map { it to ownParsedBody(value.get(it)) }.toList()))
        is JSONArray ->
            OwnedBodyArray(
                java.util.Collections.unmodifiableList(
                    (0 until value.length()).map { ownParsedBody(value.get(it)) }))
        null,
        JSONObject.NULL -> OwnedBodyScalar(JSONObject.NULL)
        is String,
        is Boolean,
        is Byte,
        is Short,
        is Int,
        is Long,
        is Float,
        is Double,
        is BigDecimal,
        is java.math.BigInteger -> OwnedBodyScalar(value)
        else -> error("Attach parsed value")
      }

  /** Deterministic envelope transformation only, never a key or authorization result. */
  private class EnvelopeFacts(
      val identity: ByteArray,
      val transactionId: String,
      val cipher: ByteArray
  ) {
    fun cipherCopyIfMatches(raw: ByteArray): ByteArray? =
        if (raw.contentEquals(identity)) cipher.copyOf() else null

    fun clear() {
      identity.fill(0)
      cipher.fill(0)
    }
  }

  /** Only self-owned bytes and an immutable parsed tree live for one synchronous action. */
  private class ShapeMemoEntry(
      val raw: ByteArray,
      val canonicalPlain: ByteArray,
      var bodyTree: OwnedBodyTree?,
      val envelope: EnvelopeFacts?
  ) {
    fun clear() {
      raw.fill(0)
      canonicalPlain.fill(0)
      bodyTree = null
      envelope?.clear()
    }
  }

  private class ActionShapeMemo(
      val owner: Thread,
      val instance: Any,
      val appId: String,
      val rootPath: String,
      val purpose: String
  ) {
    var entry: ShapeMemoEntry? = null

    fun clear() {
      entry?.clear()
      entry = null
    }
  }

  private val actionShapeMemos = ThreadLocal<ActionShapeMemo>()
  // This is a path scope only. Actual directory/material guards still run on every read.
  private val memoRootPath = File(context.noBackupFilesDir, "foundation-session-v2").absolutePath

  private fun currentShapeMemo(): ActionShapeMemo? =
      actionShapeMemos.get()?.also {
        check(
            it.owner === Thread.currentThread() &&
                it.instance === this &&
                it.appId == app &&
                it.rootPath == memoRootPath &&
                it.purpose == actualPurpose)
      }

  private fun <T> withActionShapeMemo(work: () -> T): T {
    val previous = currentShapeMemo()
    // A nested authorized action must not retain the outer action's validation bytes.
    previous?.clear()
    val memo = ActionShapeMemo(Thread.currentThread(), this, app, memoRootPath, actualPurpose)
    actionShapeMemos.set(memo)
    try {
      return work()
    } finally {
      memo.clear()
      if (previous == null) actionShapeMemos.remove() else actionShapeMemos.set(previous)
    }
  }

  /** Same pure validation order as the uncached reader; no key/material or authority here. */
  private fun decodeEnvelope(
      raw: ByteArray,
      parser: FoundationNetworkLegacyComposite
  ): EnvelopeFacts {
    var identity: ByteArray? = null
    var cipher: ByteArray? = null
    var success = false
    try {
      val envelope = parser.strictPrivateJSON(raw, actualLimit)
      exact(envelope, "formatVersion", "transactionId", "cipher")
      check(uint(envelope.get("formatVersion")) == 1L)
      val tx = uuid(envelope.get("transactionId"))
      val canonical = bytes(envelope)
      identity = canonical
      check(canonical.contentEquals(raw))
      val decoded = decode(envelope.get("cipher"), actualLimit)
      cipher = decoded
      val result = EnvelopeFacts(canonical, tx, decoded)
      success = true
      return result
    } finally {
      if (!success) {
        identity?.fill(0)
        cipher?.fill(0)
      }
    }
  }

  private fun open(raw: ByteArray): JSONObject = openShaped(raw, null)

  private fun openShaped(raw: ByteArray, shapedPlain: ByteArray?): JSONObject =
      timed(DiagnosticPhase.ATTACH_OPEN) {
        val memo = currentShapeMemo()
        var plain: ByteArray? = null
        var envelopeIdentity: ByteArray? = null
        var decodedCipher: ByteArray? = null
        try {
          check(raw.size in 1..actualLimit)
          // The getter checks existing material and must run even on a pure memo hit.
          val parser = engine
          val cachedEnvelope = memo?.entry?.envelope
          val hitCipher =
              timed(DiagnosticPhase.ATTACH_ENVELOPE_MATCH) {
                cachedEnvelope?.cipherCopyIfMatches(raw)
              }
          val tx: String
          val cipher: ByteArray
          if (hitCipher != null) {
            tx = checkNotNull(cachedEnvelope).transactionId
            cipher = hitCipher
          } else {
            val transformed =
                timed(DiagnosticPhase.ATTACH_ENVELOPE_TRANSFORM) {
                  decodeEnvelope(raw, parser)
                }
            // These are the self-owned canonical bytes actually checked by parsing,
            // never a later copy of potentially changed caller input.
            envelopeIdentity = transformed.identity
            tx = transformed.transactionId
            cipher = transformed.cipher
          }
          decodedCipher = cipher
          // Every read still uses current material, key, installation/AAD and fresh AEAD.
          val opened =
              timed(DiagnosticPhase.ATTACH_AEAD_OPEN) {
                store.candidateEnrollmentCryptExisting(aad(tx), cipher, false)
              }
          plain = opened
          val cached = memo?.entry
          val exactCached =
              timed(DiagnosticPhase.ATTACH_BODY_MATCH) {
                cached != null &&
                    raw.contentEquals(cached.raw) &&
                    opened.contentEquals(cached.canonicalPlain)
              }
          // An exact hit still opened the actual envelope with the current key/AAD.
          // Each caller receives a fresh mutable JSON tree with the original scalar types.
          val body =
              if (exactCached) {
                timed(DiagnosticPhase.ATTACH_BODY_COPY) {
                  checkNotNull(cached?.bodyTree).fresh() as JSONObject
                }
              } else {
                timed(DiagnosticPhase.ATTACH_BODY_PARSE) {
                  engine.strictPrivateJSON(opened, actualLimit).also {
                    check(bytes(it).contentEquals(opened))
                  }
                }
              }
          check(body.get("transactionId") == tx)
          // shapedPlain is private to seal's immediately preceding full shape check.
          val exactStaged = memo != null && shapedPlain != null && opened.contentEquals(shapedPlain)
          if (exactCached || exactStaged) recheckDynamicBindings(body)
          else {
            memo?.clear()
            shape(body)
          }
          if (memo != null && !exactCached) {
            timed(DiagnosticPhase.ATTACH_BODY_SNAPSHOT) {
              val tree = ownParsedBody(body)
              val identity = envelopeIdentity ?: cachedEnvelope?.identity
              val facts =
                  identity
                      ?.takeIf { raw.contentEquals(it) }
                      ?.let {
                        EnvelopeFacts(it.copyOf(), tx, cipher.copyOf())
                      }
              val next = ShapeMemoEntry(raw.copyOf(), opened.copyOf(), tree, facts)
              memo.clear()
              memo.entry = next
            }
          }
          body
        } catch (failure: Throwable) {
          memo?.clear()
          throw failure
        } finally {
          plain?.fill(0)
          envelopeIdentity?.fill(0)
          decodedCipher?.fill(0)
        }
      }

  private fun seal(body: JSONObject): ByteArray =
      timed(DiagnosticPhase.ATTACH_SEAL) {
        var beforeShape: ByteArray? = null
        var plain: ByteArray? = null
        try {
          val before = bytes(body)
          beforeShape = before
          shape(body)
          val shaped = bytes(body)
          plain = shaped
          // Do not bind a concurrently changed caller object to an earlier shape result.
          check(shaped.contentEquals(before))
          val raw =
              bytes(
                  JSONObject()
                      .put("formatVersion", 1)
                      .put("transactionId", body.get("transactionId"))
                      .put(
                          "cipher",
                          b64(
                              store.candidateEnrollmentCryptExisting(
                                  aad(body.getString("transactionId")), shaped, true))))
          if (raw.size > actualLimit) throw Capacity()
          openShaped(raw, if (currentShapeMemo() != null) shaped else null)
          raw
        } catch (failure: Throwable) {
          currentShapeMemo()?.clear()
          throw failure
        } finally {
          beforeShape?.fill(0)
          plain?.fill(0)
        }
      }

  private fun names(): List<String> {
    files.guardRoot(root)
    val ns = root.list()?.toList() ?: error("Attach directory")
    val relevant = ns.filter {
      it.startsWith(actualFormal.removeSuffix(".enc")) || it.startsWith(actualTempPrefix)
    }
    for (n in relevant) {
      if (n != actualFormal) {
        check(n.startsWith(actualTempPrefix) && n.endsWith(".part"))
        uuid(n.removePrefix(actualTempPrefix).removeSuffix(".part"))
      }
    }
    check(relevant.size <= 1)
    return relevant
  }

  /**
   * Local observation only. Each actual read goes through fresh AEAD and a new parsed body; no
   * mutable body is reused for a later read or checkpoint.
   */
  private data class ReadWithBody(val raw: ByteArray, val body: JSONObject)

  private fun readWithBody(): ReadWithBody? {
    val ns = names()
    val n = ns.singleOrNull() ?: return null
    val raw = files.read(File(root, n), actualLimit) ?: error("Attach disappeared")
    val body = open(raw)
    if (n != actualFormal) check(n == actualTempPrefix + body.getString("transactionId") + ".part")
    return ReadWithBody(raw, body)
  }

  private fun read(): ByteArray? = readWithBody()?.raw

  private fun records():
      Pair<
          FoundationSessionCandidateEnrollmentSidecarsV1.Record,
          FoundationSessionCandidateEnrollmentSidecarsV1.Record> =
      timed(DiagnosticPhase.ATTACH_RECORDS) {
        val p = sidecars.read(ik) ?: error("P missing")
        val r = sidecars.read(rk) ?: error("R missing")
        check(!p.durableTemp && !r.durableTemp)
        FoundationSessionCandidateEnrollmentCodecV1.verifyBinding(
            p.body(), p.rawHash, r.body(), app, installation)
        return@timed p to r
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
  ): Unit =
      timed(DiagnosticPhase.ATTACH_ORIGIN) {
        store.withOriginPayloadCapsule {
          for (n in
              listOf(
                  "candidate-key-composite.enc",
                  ".candidate-key-composite.enc.part",
                  "network-legacy-v3/outer.prepare")) check(
              files.read(File(root, n), 4194304) == null)
          check(if (mode == Mode.Attach) !hasBusinessWitness(root) else !hasWitness(root))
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
              src.getJSONObject("fullFloors").optJSONObject("commit")?.let {
                uint(it.get("version"))
              } ?: 0L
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
            check(files.read(File(root, "commit.prepare"), actualLimit) == null)
            store.attachV3Validate(active, floors)
            check(current.get("digest") == hash(active))
          }
        }
      }

  private fun proof(
      q: FoundationSessionCandidateKeyProviderV1.ProofRequest
  ): FoundationSessionCandidateKeyProviderV1.ProofDecision =
      timed(DiagnosticPhase.ATTACH_PROOF) {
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
        val observed = readWithBody()
        if (observed != null) recheckDynamicBindings(observed.body)
        origin(observed?.body, p, r)
        if (observed != null) requiredPeak(observed, true)
        return@timed FoundationSessionCandidateKeyProviderV1.ProofDecision.Validated
      }

  private fun <T> authorized(
      action: (FoundationSessionCandidateKeyProviderV1.ActionScope) -> T
  ): T =
      timed(DiagnosticPhase.ATTACH_AUTHORIZED) {
        val (p, r) = records()
        val h = tag(r)
        try {
          return@timed provider.withFinalRecovery(target(p), h, r.rawHash, final(p, r)) { scope ->
            withActionShapeMemo { timed(DiagnosticPhase.ATTACH_ACTION) { action(scope) } }
          }
        } finally {
          h.fill(0)
        }
      }

  private fun position(body: JSONObject): Boolean {
    val inner = body.getJSONObject("inner")
    val actual = files.read(File(root, "commit.prepare"), actualLimit)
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

  fun requiredPeak(raw: ByteArray): Long = requiredPeak(ReadWithBody(raw, open(raw)), false)

  private fun requiredPeak(observed: ReadWithBody, recheckBindings: Boolean): Long =
      timed(DiagnosticPhase.ATTACH_PEAK) {
        val raw = observed.raw
        val body = observed.body
        if (recheckBindings) recheckDynamicBindings(body)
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
        val existing = readWithBody()
        if (existing != null) {
          check(existing.raw.contentEquals(raw))
          deduct(names().single(), existing.raw)
        }
        files.read(File(root, "commit.prepare"), actualLimit)?.let {
          check(same(store.attachV3Inner(it), body.getJSONObject("inner")))
          deduct("commit.prepare", it)
        }
        val j = store.attachV3Wal().preflightPreparedRetaining(body.getJSONObject("inner")).toLong()
        val t = candidate(body).size.toLong()
        val before = hash(a) == body.getJSONObject("inner").getString("beforeCipherHash")
        val peak = total + 147456L + raw.size + j + (if (before) a.size + t else t)
        if (peak > 16777216L || inventory.available() < peak) throw Capacity()
        return@timed peak
      }

  private fun persist(raw: ByteArray): Unit =
      timed(DiagnosticPhase.ATTACH_PERSIST) {
        val body = open(raw)
        requiredPeak(raw)
        val previous = read()
        check(previous == null || previous.contentEquals(raw))
        val formal = File(root, actualFormal)
        if (files.read(formal, actualLimit) != null) {
          files.syncExisting(formal, raw)
          cut("witness-formal-file-sync")
          files.sync(root)
          cut("witness-formal-directory-sync")
          return@timed
        }
        val temp = File(root, actualTempPrefix + body.getString("transactionId") + ".part")
        if (previous == null) {
          files.writeExclusiveSynced(temp, raw)
          cut("witness-temp-file-sync")
        } else files.syncExisting(temp, raw)
        check(files.read(temp, actualLimit)?.contentEquals(raw) == true)
        files.sync(root)
        cut("witness-temp-directory-sync")
        files.publish(temp, formal)
        cut("witness-renamed")
        files.syncExisting(formal, raw)
        files.sync(root)
        cut("witness-directory-sync")
        check(read()?.contentEquals(raw) == true)
      }

  private fun collect(
      raw: ByteArray,
      scope: FoundationSessionCandidateKeyProviderV1.ActionScope
  ): Unit =
      timed(DiagnosticPhase.ATTACH_COLLECT) {
        val body = open(raw)
        check(position(body))
        scope.checkpoint()
        store.attachV3Wal().releaseRetainedInnerAfterFinal(body.getJSONObject("inner")) {
          check(same(it, body.getJSONObject("inner")))
          scope.checkpoint()
        }
        cut("attach-inner-gc")
        val f = File(root, actualFormal)
        files.read(f, actualLimit)?.let {
          check(it.contentEquals(raw))
          files.removeExact(f, raw)
          cut("attach-witness-unlinked")
        }
        files.sync(root)
        cut("attach-witness-gc-directory-sync")
        check(read() == null)
      }

  fun inspectReadOnly(): Boolean =
      timed(DiagnosticPhase.ATTACH_INSPECT) {
        val raw = read()
        val (p, r) = records()
        val h = tag(r)
        try {
          provider.verifyBoundPossession(target(p), h)
        } finally {
          h.fill(0)
        }
        return@timed raw != null
      }

  fun recoverPendingExact(): Unit =
      timed(DiagnosticPhase.ATTACH_RECOVER) {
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
          if (!position(body) || files.read(File(root, "commit.prepare"), actualLimit) != null)
              timed(DiagnosticPhase.ATTACH_WAL_COMMIT) {
                store
                    .attachV3Wal(
                        { _, _ ->
                          scope.checkpoint()
                          requiredPeak(raw)
                        },
                        { cut("wal:" + it) })
                    .commitPreparedRetainingInner(body.getJSONObject("inner")) {
                      check(same(it, body.getJSONObject("inner")))
                      check(
                          files.read(File(root, actualFormal), actualLimit)?.contentEquals(raw) ==
                              true)
                      scope.checkpoint()
                    }
              }
          scope.checkpoint()
          collect(raw, scope)
          scope.checkpoint()
        }
      }

  private fun buildNoWrite(boot: String, realm: String): ByteArray = authorized { scope ->
    check(mode == Mode.Attach)
    check(read() == null && files.read(File(root, "commit.prepare"), actualLimit) == null)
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
            .put("purpose", actualPurpose)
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

  /** Called only from a dynamically live CURRENT resource authority callback. */
  fun storageLease(
      binding: org.foundation.storage.StorageLeaseBindingV3,
      expectedFence: JSONObject
  ): String {
    check(mode == Mode.Business && read() == null)
    val (p, r) = records()
    val h = tag(r)
    try {
      return provider.storageLeaseCommitment(target(p), h, r.rawHash, final(p, r), binding) {
        val value = store.attachV3Payload(store.attachV3Active())
        val state = value.getJSONObject("state")
        val life = clone(value.getJSONObject("lifecycle")).put("migration", JSONObject.NULL)
        val identity =
            JSONObject()
                .put("installation", binding.identity.installation)
                .put("appId", binding.identity.appId)
                .put("environment", binding.identity.environment)
                .put("accountId", binding.identity.accountId ?: JSONObject.NULL)
                .put("generation", binding.identity.generation)
        FoundationSessionLifecyclePolicyV3(
                app, installation, JSONObject().put("lifecycleBytes", 65536))
            .current(
                JSONObject()
                    .put("protocolVersion", 3)
                    .put("identity", identity)
                    .put("fence", expectedFence),
                state,
                System.currentTimeMillis(),
                life,
                value.optJSONObject("pending"))
        check(
            state.getJSONObject("fence").getString("bootId") == binding.bootId &&
                state.getJSONObject("fence").getString("realmId") == binding.realmId)
        check(
            life.getJSONObject("enrollment").keys().asSequence().toSet() ==
                setOf("debug", "image", "storage", "network"))
      }
    } finally {
      h.fill(0)
    }
  }

  /**
   * Actual V3 negative business transaction. Caller holds Boot -> Session. Its only candidate is
   * recomputed by the fixed reducer; no arbitrary payload input.
   */
  fun commitNegative(request: JSONObject): JSONObject {
    check(request.optString("kind") in setOf("begin", "fail"))
    recoverPendingExact()
    retainedReply(request, false)?.let {
      return it
    }
    var restoreCandidate: JSONObject? = null
    val reply = commitBusiness { source ->
      FoundationSessionHost.assertAnonymousSource(source)
      // Preserve the existing first-response V2 contract only. This value is
      // never part of a reducer result, prepared witness or durable receipt.
      val state = source.getJSONObject("state")
      if (request.optString("kind") == "begin" &&
          request.optString("intent") == "restore" &&
          state.getString("phase") == "authenticated" &&
          !source.isNull("credentials")) {
        restoreCandidate =
            JSONObject()
                .put("accountId", state.getString("accountId"))
                .put("credentials", clone(source.getJSONObject("credentials")))
      }
      JSONObject()
          .put("kind", "native-negative-transition")
          .put("request", clone(request))
          .put("admittedAt", System.currentTimeMillis())
    }
    restoreCandidate?.let { reply.put("restoreCandidate", it) }
    return reply
  }

  // Selection is observational: disabled hosts never inspect diagnostic-only input fields.
  // An unknown value or selector failure cannot replace the business return or exception.
  private fun <T> timedBusinessKind(select: () -> DiagnosticPhase, work: () -> T): T {
    if (!runCatching { FoundationSessionHost.configuration().internalHost }.getOrDefault(false))
        return work()
    val phase = runCatching(select).getOrDefault(DiagnosticPhase.BUSINESS_COMMIT)
    return if (phase == DiagnosticPhase.BUSINESS_COMMIT) work() else timed(phase, work)
  }

  fun commitEmbeddedDomain(
      domain: String,
      command: JSONObject,
      kind: String,
      identity: JSONObject,
      fence: JSONObject,
      ticket: String?
  ): JSONObject {
    val enrollment = command.optString("kind") == "enroll"
    check(!enrollment || kind == "enrollment") { "E_INVALID_REQUEST" }
    // Only fixed enum names reach diagnostics; command fields and identities never do.
    return timedBusinessKind({
      val commandKind = command.opt("kind") as? String
      when (domain) {
        "debug" ->
            when (commandKind) {
              "admit" -> DiagnosticPhase.BUSINESS_DEBUG_ADMIT
              "retire" -> DiagnosticPhase.BUSINESS_DEBUG_RETIRE
              "finish" -> DiagnosticPhase.BUSINESS_DEBUG_FINISH
              "debug-clear-retired" -> DiagnosticPhase.BUSINESS_DEBUG_CLEAR_RETIRED
              else -> DiagnosticPhase.BUSINESS_DEBUG_OTHER
            }
        "network" ->
            when (commandKind) {
              "admit" -> DiagnosticPhase.BUSINESS_NETWORK_ADMIT
              "retire" -> DiagnosticPhase.BUSINESS_NETWORK_RETIRE
              "finish" -> DiagnosticPhase.BUSINESS_NETWORK_FINISH
              else -> DiagnosticPhase.BUSINESS_NETWORK_OTHER
            }
        else -> DiagnosticPhase.BUSINESS_COMMIT
      }
    }) {
      commitBusiness { source ->
        val now = System.currentTimeMillis()
        val reducer = FoundationSessionBusinessReducerV3(app, installation)
        JSONObject()
            .put(
                "kind",
                if (enrollment) "native-embedded-domain-enrollment"
                else "native-embedded-domain-command")
            .put("domain", domain)
            .put("command", clone(command))
            .put("admittedAt", now)
            .put(
                "context",
                JSONObject()
                    .put("kind", kind)
                    .put("identity", clone(identity))
                    .put("fence", clone(fence))
                    .put("ticket", ticket ?: JSONObject.NULL))
      }
    }
  }

  fun refresh(request: JSONObject): JSONObject {
    check(!FoundationSessionHost.configuration().anonymousOnly) {
      "E_AUTHENTICATION_PROVIDER_REQUIRED"
    }
    check(request.getString("kind") in setOf("beginRefresh", "commitRefresh"))
    return commitBusiness {
      JSONObject()
          .put("kind", "native-refresh")
          .put("request", clone(request))
          .put(
              "ticket",
              if (request.getString("kind") == "beginRefresh") UUID.randomUUID().toString()
              else request.getString("ticket"))
          .put("verifiedAt", System.currentTimeMillis())
          .put("monotonicAt", android.os.SystemClock.elapsedRealtime())
    }
  }

  fun retainedReply(request: JSONObject, lifecycle: Boolean): JSONObject? {
    check(!inspectReadOnly()) { "E_RECOVERY_REQUIRED" }
    val value = store.attachV3Payload(store.attachV3Active())
    val reducer = FoundationSessionBusinessReducerV3(app, installation)
    return if (lifecycle) reducer.retainedReply(value, request)
    else reducer.retainedLegacyReply(value, request)
  }

  fun commitCandidate(request: JSONObject): JSONObject {
    check(!FoundationSessionHost.configuration().anonymousOnly || request.isNull("accountId")) {
      "E_AUTHENTICATION_PROVIDER_REQUIRED"
    }
    retainedReply(request, false)?.let {
      return it
    }
    val source = store.attachV3Payload(store.attachV3Active())
    val f = source.getJSONObject("state").getJSONObject("fence")
    val identity =
        JSONObject()
            .put("installation", installation)
            .put("appId", app)
            .put("environment", f.getString("environment"))
            .put("generation", f.getLong("generation"))
            .put("accountId", request.get("accountId"))
    val credential =
        JSONObject()
            .put("identity", identity)
            .put("transitionTicket", request.getString("ticket"))
            .put("credentials", request.get("credentials"))
    val (p, r) = records()
    val h = tag(r)
    val mac =
        try {
          provider.businessCredentialCommitment(target(p), h, r.rawHash, final(p, r), credential) {
            check(same(f, request.getJSONObject("fence")))
            val life = clone(source.getJSONObject("lifecycle")).put("migration", JSONObject.NULL)
            FoundationSessionLifecyclePolicyV3(
                    app, installation, JSONObject().put("lifecycleBytes", 65536))
                .candidate(
                    JSONObject()
                        .put("protocolVersion", 3)
                        .put("identity", identity)
                        .put("currentFence", f)
                        .put("transitionTicket", request.getString("ticket")),
                    source.getJSONObject("state"),
                    source.getJSONObject("pending"),
                    life)
          }
        } finally {
          h.fill(0)
        }
    try {
      return commitBusiness {
        JSONObject()
            .put("kind", "native-commit-candidate")
            .put("request", clone(request))
            .put("credentialCommitment", mac.joinToString("") { "%02x".format(it) })
            .put("verifiedAt", System.currentTimeMillis())
      }
    } finally {
      mac.fill(0)
    }
  }

  fun prepareCandidate(request: JSONObject): JSONObject {
    check(mode == Mode.Business)
    val (p, r) = records()
    val h = tag(r)
    val targetValue =
        JSONObject()
            .put("identity", clone(request.getJSONObject("identity")))
            .put("transitionTicket", request.getString("transitionTicket"))
            .put("credentials", request.get("credentials"))
    val commitment =
        try {
          provider.businessCredentialCommitment(target(p), h, r.rawHash, final(p, r), targetValue) {
            val value = store.attachV3Payload(store.attachV3Active())
            val context = clone(request)
            context.remove("operationId")
            context.remove("credentials")
            FoundationSessionLifecyclePolicyV3(
                    app, installation, JSONObject().put("lifecycleBytes", 65536))
                .candidateContext(
                    context,
                    value.getJSONObject("state"),
                    value.getJSONObject("pending"),
                    clone(value.getJSONObject("lifecycle")).put("migration", JSONObject.NULL))
          }
        } finally {
          h.fill(0)
        }
    try {
      return commitBusiness {
        JSONObject()
            .put("kind", "native-prepare-candidate")
            .put("request", clone(request))
            .put("credentialCommitment", commitment.joinToString("") { "%02x".format(it) })
            .put("verifiedAt", System.currentTimeMillis())
      }
    } finally {
      commitment.fill(0)
    }
  }

  fun commitLifecycle(kind: String, request: JSONObject): JSONObject {
    check(kind in setOf("native-acknowledge-cleanup", "native-ensure-lifecycle"))
    return commitBusiness { JSONObject().put("kind", kind).put("request", clone(request)) }
  }

  fun commitEnrollment(domain: String, head: JSONObject) {
    commitBusiness { source ->
      FoundationSessionBusinessReducerV3(app, installation).enrollmentFact(source, domain, head)
    }
  }

  fun commitDomainFact(
      kind: String,
      domain: String,
      head: JSONObject,
      identity: JSONObject,
      currentFence: JSONObject,
      ticket: String,
      basis: String? = null
  ) {
    check(kind in setOf("native-admission", "native-cleanup-confirmation"))
    timedBusinessKind({
      val admission = kind == "native-admission"
      when (domain) {
        "debug" ->
            if (admission) DiagnosticPhase.BUSINESS_DEBUG_ADMISSION_FACT
            else DiagnosticPhase.BUSINESS_DEBUG_CLEANUP_FACT
        "network" ->
            if (admission) DiagnosticPhase.BUSINESS_NETWORK_ADMISSION_FACT
            else DiagnosticPhase.BUSINESS_NETWORK_CLEANUP_FACT
        "storage" ->
            if (admission) DiagnosticPhase.BUSINESS_STORAGE_ADMISSION_FACT
            else DiagnosticPhase.BUSINESS_STORAGE_CLEANUP_FACT
        "image" ->
            if (admission) DiagnosticPhase.BUSINESS_IMAGE_ADMISSION_FACT
            else DiagnosticPhase.BUSINESS_IMAGE_CLEANUP_FACT
        else -> DiagnosticPhase.BUSINESS_COMMIT
      }
    }) {
      commitBusiness { source ->
        FoundationSessionBusinessReducerV3(app, installation)
            .domainFact(source, kind, domain, head, identity, currentFence, ticket, basis)
      }
    }
  }

  private fun commitBusiness(buildRequest: (JSONObject) -> JSONObject): JSONObject =
      timed(DiagnosticPhase.BUSINESS_COMMIT) {
        check(mode == Mode.Business)
        recoverPendingExact()
        var reply: JSONObject? = null
        authorized { scope ->
          check(read() == null && files.read(File(root, "commit.prepare"), actualLimit) == null)
          val beforeCipher = store.attachV3Active()
          val before = store.attachV3Payload(beforeCipher)
          val request = buildRequest(before)
          val reducer = FoundationSessionBusinessReducerV3(app, installation)
          val reduced =
              when (request.optString("kind")) {
                "native-negative-transition" -> reducer.negativeTransitionFact(before, request)
                "native-embedded-domain-command",
                "native-embedded-domain-enrollment" -> reducer.embeddedDomainFact(before, request)
                "native-refresh" -> reducer.refresh(before, request)
                "native-commit-candidate" -> reducer.commitCandidate(before, request)
                "native-prepare-candidate" -> reducer.prepareCandidate(before, request)
                "native-acknowledge-cleanup" ->
                    reducer.acknowledgeCleanup(before, request.getJSONObject("request"))
                "native-ensure-lifecycle" ->
                    reducer.ensureLifecycle(before, request.getJSONObject("request"))
                "native-enrollment" -> reducer.applyEnrollmentFact(before, request)
                "native-admission",
                "native-cleanup-confirmation" -> reducer.applyDomainFact(before, request)
                else -> reducer.negativeTransition(before, request)
              }
          reply = reduced.reply
          // Counts completed reductions, not successful WAL commits. The marker has no payload.
          timed(
              if (reduced.changed) DiagnosticPhase.BUSINESS_REDUCED_CHANGED
              else DiagnosticPhase.BUSINESS_REDUCED_UNCHANGED) {
                Unit
              }
          if (!reduced.changed) return@authorized
          val candidate = store.attachV3Seal(reduced.payload)
          val source = store.attachV3Floors()
          val commit = source.getJSONObject("commit")
          check(uint(commit.get("version")) < MAX)
          val tx = UUID.randomUUID().toString()
          val targetCommit =
              JSONObject()
                  .put("version", uint(commit.get("version")) + 1)
                  .put("digest", hash(candidate))
          val targetDebugDigest =
              FoundationSessionPersistenceV3(app, installation)
                  .digest(reduced.payload.getJSONObject("debugHead"))
          val oldDebug = source.optJSONObject("debug")
          val targetDebug =
              if (oldDebug?.optString("digest") == targetDebugDigest) source.get("debug")
              else
                  JSONObject()
                      .put("version", (oldDebug?.getLong("version") ?: 0) + 1)
                      .put("digest", targetDebugDigest)
          val inner =
              JSONObject()
                  .put("formatVersion", 1)
                  .put("transactionId", tx)
                  .put("domain", "session")
                  .put("appId", app)
                  .put("installation", installation)
                  .put("beforeCipherHash", hash(beforeCipher))
                  .put("candidateHash", hash(candidate))
                  .put("candidateCipher", b64(candidate))
                  .put(
                      "floors",
                      JSONArray(
                          listOf("network", "debug", "commit").map { name ->
                            JSONObject()
                                .put("name", name)
                                .put("before", source.get(name))
                                .put(
                                    "after",
                                    when (name) {
                                      "commit" -> targetCommit
                                      "debug" -> targetDebug
                                      else -> source.get(name)
                                    })
                          }))
          val body =
              JSONObject()
                  .put("formatVersion", 1)
                  .put("purpose", actualPurpose)
                  .put("appId", app)
                  .put("installation", installation)
                  .put("transactionId", tx)
                  .put("beforeFence", fence(before))
                  .put(
                      "beforeRefresh",
                      before.optJSONObject("pending")?.takeIf { it.optString("kind") == "refresh" }
                          ?: JSONObject.NULL)
                  .put("immutableFactsDigest", projected(before))
                  .put("sourceFloors", source)
                  .put("inner", inner)
                  .put("sourceCipher", b64(beforeCipher))
                  .put("request", clone(request))
          val raw = seal(body)
          requiredPeak(raw)
          persist(raw)
          scope.checkpoint()
        }
        recoverPendingExact()
        return@timed checkNotNull(reply)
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

  internal class AndroidFiles(private val root: File, private val publicationLimit: Int = LIMIT) :
      Files {
    init {
      check(publicationLimit == LIMIT || publicationLimit == 4194304)
    }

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
      val business = publicationLimit == 4194304
      val name = if (business) BUSINESS_FORMAL else FORMAL
      val prefix = if (business) BUSINESS_TEMP else TEMP_PREFIX
      check(
          target.parentFile == root &&
              temp.parentFile == root &&
              target.name == name &&
              temp.name.matches(
                  Regex(
                      Regex.escape(prefix) +
                          "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}" +
                          Regex.escape(".part"))))
      delegate.publishBounded(temp, target, publicationLimit)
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
