package org.foundation.session
import org.foundation.storage.*
import android.content.Context
import java.io.File
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardOpenOption.*
import java.nio.file.attribute.PosixFilePermissions
/** Only counts calls in the mechanically instrumented actual Attach host compile. */
internal object AttachMemoReadCounters {
  var bodyParses = 0
  var decrypts = 0
  var envelopeParses = 0
  var envelopeCanonicals = 0
  var envelopeDecodes = 0
  fun <T> envelopeParse(work: () -> T): T { envelopeParses++; return work() }
  fun <T> envelopeCanonical(work: () -> T): T { envelopeCanonicals++; return work() }
  fun <T> envelopeDecode(work: () -> T): T { envelopeDecodes++; return work() }
  fun <T> bodyParse(work: () -> T): T { bodyParses++; return work() }
  fun <T> decrypt(work: () -> T): T { decrypts++; return work() }
}
/** Actual typed helper/Store/WAL, with host FS and explicit KeyStore models. */
internal fun typedAttachModel(context:Context,store:FoundationSessionStore,base:File,business:Boolean=false):FoundationSessionAttachV3 {
 val root=store.candidateEnrollmentRootExisting()
 val initial=Files.getAttribute(root.toPath(),"unix:ino",NOFOLLOW_LINKS)
 val io=object:FoundationSessionAttachV3.Files {
  override fun guardRoot(r:File){check(r==root&&Files.isDirectory(r.toPath(),NOFOLLOW_LINKS)&&!Files.isSymbolicLink(r.toPath())&&Files.getAttribute(r.toPath(),"unix:ino",NOFOLLOW_LINKS)==initial&&Files.getPosixFilePermissions(r.toPath())==PosixFilePermissions.fromString("rwx------"))}
  override fun read(f:File,limit:Int):ByteArray?{guardRoot(root);if(!Files.exists(f.toPath(),NOFOLLOW_LINKS))return null;check(Files.isRegularFile(f.toPath(),NOFOLLOW_LINKS)&&(Files.getAttribute(f.toPath(),"unix:nlink")as Number).toInt()==1);return Files.readAllBytes(f.toPath()).also{check(it.size in 1..limit)}}
  override fun writeExclusiveSynced(f:File,b:ByteArray){guardRoot(root);if(File(base,"test-short-write").exists()){Files.write(f.toPath(),b.copyOf(b.size/2),CREATE_NEW,WRITE);FileChannel.open(f.toPath(),WRITE).use{it.force(true)};error("synthetic short write")};Files.newByteChannel(f.toPath(),setOf(WRITE,CREATE_NEW),PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))).use{it.write(ByteBuffer.wrap(b));(it as FileChannel).force(true)}}
  override fun publish(a:File,b:File){guardRoot(root);check(!Files.exists(b.toPath(),NOFOLLOW_LINKS));Files.move(a.toPath(),b.toPath(),ATOMIC_MOVE)}
  override fun syncExisting(f:File,b:ByteArray){check(read(f,b.size)!!.contentEquals(b));FileChannel.open(f.toPath(),READ).use{it.force(true)}}
  override fun sync(r:File){guardRoot(r);FileChannel.open(r.toPath(),READ).use{it.force(true)}}
  override fun removeExact(f:File,b:ByteArray){check(read(f,b.size)!!.contentEquals(b));Files.delete(f.toPath());guardRoot(root)}
 }
 val inventory=object:FoundationSessionCandidateEnrollmentBudgetV1.Inventory {
  override fun available()=File(base,"test-available-bytes").takeIf{it.exists()}?.readText()?.toLong()?:100L*1024*1024
  override fun scan()=root.walkTopDown().filter{it.isFile}.map{f->check(!Files.isSymbolicLink(f.toPath()));FoundationSessionCandidateEnrollmentBudgetV1.Entry(f.relativeTo(root).invariantSeparatorsPath,f.length(),FoundationRecoverableCommit.hash(f.readBytes()))}.toList()
 }
 if(business)return FoundationSessionAttachV3.forNativeBusinessTesting(context,store,{v->publicationProviderModel(context,base,v)},io,inventory){ModelAndroidKeyStore.fault(it)}
 return FoundationSessionAttachV3.forNativeTesting(context,store,{v->publicationProviderModel(context,base,v)},io,inventory){ModelAndroidKeyStore.fault(it)}
}

/** Real private Attach methods under its real provider action; only OS surfaces are models. */
internal fun testAttachActionMemo(
    context: Context,
    store: FoundationSessionStore,
    base: File,
    kind: String
): org.json.JSONObject {
  val helper = typedAttachModel(context, store, base)
  val root = store.candidateEnrollmentRootExisting()
  val witness = File(root, "session-attach-prepare.enc")
  val raw = witness.readBytes()
  val open =
      helper.javaClass.getDeclaredMethod("open", ByteArray::class.java).apply {
        isAccessible = true
      }
  val read = helper.javaClass.getDeclaredMethod("read").apply { isAccessible = true }
  val encode =
      helper.javaClass.getDeclaredMethod("bytes", Any::class.java).apply { isAccessible = true }
  val aad =
      helper.javaClass.getDeclaredMethod("aad", String::class.java).apply { isAccessible = true }
  val current = helper.javaClass.getDeclaredMethod("currentShapeMemo").apply { isAccessible = true }
  val authorized =
      helper.javaClass
          .getDeclaredMethod("authorized", kotlin.jvm.functions.Function1::class.java)
          .apply { isAccessible = true }
  fun body(b: ByteArray = raw) = open.invoke(helper, b) as org.json.JSONObject
  fun field(value: Any, name: String) =
      value.javaClass.getDeclaredField(name).apply { isAccessible = true }.get(value)
  fun entry(): Any =
      field(current.invoke(helper) ?: error("No action memo"), "entry")
          ?: error("No validated bytes")
  fun nativePhaseCalls(name: String): Long {
    val local =
        FoundationSessionStore::class
            .java
            .getDeclaredField("timings")
            .apply { isAccessible = true }
            .get(null) as ThreadLocal<*>
    val timing = local.get() ?: error("No native diagnostic scope")
    return (field(timing, "counts") as LongArray)[
        FoundationSessionStore.DiagnosticPhase.valueOf(name).ordinal]
  }
  fun shapeCalls(): Long {
    val local =
        FoundationSessionStore::class
            .java
            .getDeclaredField("timings")
            .apply { isAccessible = true }
            .get(null) as ThreadLocal<*>
    val timing = local.get() ?: error("No existing native diagnostic scope")
    return (field(timing, "counts") as LongArray)[
        FoundationSessionStore.DiagnosticPhase.ATTACH_SHAPE.ordinal]
  }
  fun reject(work: () -> Unit) {
    var blocked = false
    try {
      work()
    } catch (_: Throwable) {
      blocked = true
    }
    check(blocked) { "Expected real native rejection" }
  }
  fun action(work: (FoundationSessionCandidateKeyProviderV1.ActionScope) -> Unit) {
    authorized.invoke(helper, work)
  }
  val held = mutableListOf<ByteArray>()
  val heldEntries = mutableListOf<Any>()
  fun capture() {
    val e = entry()
    heldEntries.add(e)
    held.add(field(e, "raw") as ByteArray)
    held.add(field(e, "canonicalPlain") as ByteArray)
    val envelope = field(e, "envelope")
    if (envelope != null) {
      held.add(field(envelope, "identity") as ByteArray)
      held.add(field(envelope, "cipher") as ByteArray)
    }
  }
  fun keyMutation(alias: String, replaceMaterial: Boolean = false, work: () -> Unit) {
    val keys = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val old = keys.getKey(alias, null) ?: error("Missing model key")
    if (replaceMaterial) {
      // This is the explicit host SecretKeySpec model, never a device key export.
      val changed = old.encoded.copyOf()
      changed[0] = (changed[0].toInt() xor 1).toByte()
      try {
        keys.setKeyEntry(alias, javax.crypto.spec.SecretKeySpec(changed, old.algorithm), null, null)
      } finally {
        changed.fill(0)
      }
    } else keys.deleteEntry(alias)
    try {
      work()
    } finally {
      keys.setKeyEntry(alias, old, null, null)
    }
  }
  var result = org.json.JSONObject().put("kind", kind)
  if (kind == "failure") {
    val marker = IllegalStateException("synthetic action failure")
    // The real provider deliberately redacts action exceptions to its blocked outcome.
    reject {
      action {
        body()
        capture()
        throw marker
      }
    }
  } else
      action { scope ->
        check(current.invoke(helper) != null)
        val first = body()
        capture()
        val firstEntry = entry()
        val calls = shapeCalls()
        when (kind) {
          "isolation" -> {
            val bodyParseBeforeHit = AttachMemoReadCounters.bodyParses
            val decryptBeforeHit = AttachMemoReadCounters.decrypts
            val envelopeBeforeHit =
                listOf(
                    AttachMemoReadCounters.envelopeParses,
                    AttachMemoReadCounters.envelopeCanonicals,
                    AttachMemoReadCounters.envelopeDecodes)
            val dynamicBeforeHit = nativePhaseCalls("ATTACH_DYNAMIC_BINDINGS")
            val expected = encode.invoke(helper, first) as ByteArray
            check(field(firstEntry, "raw") !== raw)
            first.put("polluted", true)
            first.getJSONObject("inner").put("transactionId", "caller-pollution")
            first
                .getJSONObject("inner")
                .getJSONArray("floors")
                .getJSONObject(0)
                .put("name", "pollution")
            val second = body()
            check(
                second !== first &&
                    !second.has("polluted") &&
                    second.getJSONObject("inner").getString("transactionId") != "caller-pollution")
            check((encode.invoke(helper, second) as ByteArray).contentEquals(expected))
            check(AttachMemoReadCounters.bodyParses == bodyParseBeforeHit)
            check(AttachMemoReadCounters.decrypts == decryptBeforeHit + 1)
            check(
                envelopeBeforeHit ==
                    listOf(
                        AttachMemoReadCounters.envelopeParses,
                        AttachMemoReadCounters.envelopeCanonicals,
                        AttachMemoReadCounters.envelopeDecodes))
            check(nativePhaseCalls("ATTACH_DYNAMIC_BINDINGS") == dynamicBeforeHit + 1)
            val own =
                helper.javaClass.getDeclaredMethod("ownParsedBody", Any::class.java).apply {
                  isAccessible = true
                }
            val primitives =
                org.json
                    .JSONObject()
                    .put("int", 3)
                    .put("long", 9007199254740991L)
                    .put("bool", true)
                    .put("null", org.json.JSONObject.NULL)
                    .put(
                        "array",
                        org.json
                            .JSONArray()
                            .put(9L)
                            .put(org.json.JSONObject().put("nested", false)))
            val tree = own.invoke(helper, primitives)
            val fresh = tree.javaClass.getDeclaredMethod("fresh").apply { isAccessible = true }
            val copied = fresh.invoke(tree) as org.json.JSONObject
            check(
                copied.get("int") is Int &&
                    copied.get("long") is Long &&
                    copied.get("bool") is Boolean &&
                    copied.get("null") === org.json.JSONObject.NULL)
            check(copied.getJSONArray("array").get(0) is Long)
            copied.getJSONArray("array").getJSONObject(1).put("nested", true)
            check(
                !(fresh.invoke(tree) as org.json.JSONObject)
                    .getJSONArray("array")
                    .getJSONObject(1)
                    .getBoolean("nested"))
            reject {
              own.invoke(
                  helper,
                  org.json.JSONObject().put("mutable", java.util.concurrent.atomic.AtomicLong(3)))
            }
            check(entry() === firstEntry && shapeCalls() == calls)
            val observed = java.util.concurrent.atomic.AtomicReference<Any?>("unset")
            Thread { observed.set(current.invoke(helper)) }
                .also {
                  it.start()
                  it.join()
                }
            check(observed.get() == null)
            result
                .put("hitSkippedFullShape", true)
                .put("returnedObjectIsolated", true)
                .put("threadIsolated", true)
                .put("hitBodyStrictParses", 0)
                .put("hitFreshDecrypts", 1)
                .put("hitEnvelopeParses", 0)
                .put("hitEnvelopeCanonicals", 0)
                .put("hitEnvelopeDecodes", 0)
                .put("hitDynamicRechecks", 1)
                .put("typedTreeCopiesIsolated", true)
          }
          "nested" -> {
            val outer = entry()
            val nested =
                helper.javaClass
                    .getDeclaredMethod(
                        "withActionShapeMemo", kotlin.jvm.functions.Function0::class.java)
                    .apply { isAccessible = true }
            val n = shapeCalls()
            nested.invoke(
                helper,
                {
                  check(field(current.invoke(helper)!!, "entry") == null)
                  body()
                  capture()
                  check(shapeCalls() == n + 1)
                  Unit
                }
                    as kotlin.jvm.functions.Function0<Unit>)
            check(
                current.invoke(helper) != null && field(current.invoke(helper)!!, "entry") == null)
            check((field(outer, "raw") as ByteArray).all { it == 0.toByte() })
            body()
            check(shapeCalls() == n + 2)
            val other = typedAttachModel(context, store, base)
            check(current.invoke(other) == null)
            val otherMode = typedAttachModel(context, store, base, true)
            check(current.invoke(otherMode) == null)
            result.put("nestedScopesCleared", true).put("instanceAndModeIsolated", true)
          }
          "envelope-order",
          "envelope-benchmark" -> {
            val parser = store.candidateEnrollmentEngineExisting()
            val decode =
                helper.javaClass
                    .getDeclaredMethod(
                        "decodeEnvelope",
                        ByteArray::class.java,
                        FoundationNetworkLegacyComposite::class.java)
                    .apply { isAccessible = true }
            val before =
                helper.javaClass
                    .getDeclaredMethod(
                        "capturedEnvelopeBefore",
                        ByteArray::class.java,
                        FoundationNetworkLegacyComposite::class.java)
                    .apply { isAccessible = true }
            fun failure(method: java.lang.reflect.Method, input: ByteArray): String {
              try {
                val r = method.invoke(helper, input, parser)
                if (r is Array<*>) {
                  (r[0] as ByteArray).fill(0)
                  (r[2] as ByteArray).fill(0)
                } else
                    r.javaClass.getDeclaredMethod("clear").apply { isAccessible = true }.invoke(r)
                return "accepted"
              } catch (e: java.lang.reflect.InvocationTargetException) {
                val c = e.cause!!
                return c.javaClass.name + ":" + c.message
              }
            }
            if (kind == "envelope-order") {
              val text = String(raw, Charsets.UTF_8)
              val samples =
                  listOf(
                      raw,
                      byteArrayOf(),
                      "{".toByteArray(),
                      (" " + text).toByteArray(),
                      text.replaceFirst("{", "{\"formatVersion\":1,").toByteArray(),
                      text.replaceFirst("\"formatVersion\":1", "\"formatVersion\":2").toByteArray(),
                      text
                          .replaceFirst(first.getString("transactionId"), "not-a-uuid")
                          .toByteArray(),
                      org.json.JSONObject(text).put("cipher", "?").toString().toByteArray(),
                      org.json.JSONObject(text).put("unknown", true).toString().toByteArray(),
                      (text + " ").toByteArray(),
                      byteArrayOf(0xff.toByte()))
              for (input in samples) check(failure(before, input) == failure(decode, input))
              // Caller-owned raw mutation misses the pure memo; restoring it is safe.
              val changed = raw.copyOf()
              changed[changed.lastIndex] = (changed.last().toInt() xor 1).toByte()
              reject { body(changed) }
              check(field(current.invoke(helper)!!, "entry") == null)
              body()
              val otherTx = java.util.UUID.randomUUID().toString()
              val otherEnvelope = org.json.JSONObject(text).put("transactionId", otherTx)
              reject { body(encode.invoke(helper, otherEnvelope) as ByteArray) }
              val oversized = ByteArray(FoundationSessionAttachV3.LIMIT + 1) { 32 }
              reject { body(oversized) }
              oversized.fill(0)
              body()
              val parseBeforeMissing = AttachMemoReadCounters.envelopeParses
              keyMutation("foundation.session.v2.aes.${context.packageName}") {
                reject { body("{".toByteArray()) }
                reject { body() }
              }
              check(AttachMemoReadCounters.envelopeParses == parseBeforeMissing)
              body()
              val purpose = org.json.JSONObject(first.toString()).put("purpose", "wrong-kind")
              val tx = first.getString("transactionId")
              val cipher =
                  store.candidateEnrollmentCryptExisting(
                      aad.invoke(helper, tx) as ByteArray,
                      encode.invoke(helper, purpose) as ByteArray,
                      true)
              val envelope =
                  org.json
                      .JSONObject(text)
                      .put("cipher", FoundationNetworkLegacyComposite.encode(cipher))
              reject { body(encode.invoke(helper, envelope) as ByteArray) }
              body()
              result.put("differentialErrorCases", samples.size).put("wrongKindRejected", true)
            } else {
              val synthetic = ByteArray(262144) { ((it * 17 + 3) and 255).toByte() }
              val large =
                  encode.invoke(
                      helper,
                      org.json
                          .JSONObject()
                          .put("formatVersion", 1L)
                          .put("transactionId", first.getString("transactionId"))
                          .put("cipher", FoundationNetworkLegacyComposite.encode(synthetic)))
                      as ByteArray
              val transformed = decode.invoke(helper, large, parser)
              val lookup =
                  transformed.javaClass
                      .getDeclaredMethod("cipherCopyIfMatches", ByteArray::class.java)
                      .apply { isAccessible = true }
              val clear =
                  transformed.javaClass.getDeclaredMethod("clear").apply { isAccessible = true }
              repeat(4) {
                val x = decode.invoke(helper, large, parser)
                x.javaClass.getDeclaredMethod("clear").apply { isAccessible = true }.invoke(x)
                (lookup.invoke(transformed, large) as ByteArray).fill(0)
              }
              val count = 12
              var cold = System.nanoTime()
              repeat(count) {
                val x = decode.invoke(helper, large, parser)
                check((field(x, "identity") as ByteArray).contentEquals(large))
                check((field(x, "cipher") as ByteArray).contentEquals(synthetic))
                x.javaClass.getDeclaredMethod("clear").apply { isAccessible = true }.invoke(x)
              }
              cold = System.nanoTime() - cold
              var hit = System.nanoTime()
              repeat(count) {
                val x = lookup.invoke(transformed, large) as ByteArray
                check(x.contentEquals(synthetic))
                x.fill(0)
              }
              hit = System.nanoTime() - hit
              // A real miss also pays for ownership copies when the complete open
              // succeeds and publishes into the action's one bounded entry.
              var missWithCopies = System.nanoTime()
              repeat(count) {
                val x = decode.invoke(helper, large, parser)
                val ownIdentity = (field(x, "identity") as ByteArray).copyOf()
                val ownCipher = (field(x, "cipher") as ByteArray).copyOf()
                check(ownIdentity.contentEquals(large) && ownCipher.contentEquals(synthetic))
                ownIdentity.fill(0)
                ownCipher.fill(0)
                x.javaClass.getDeclaredMethod("clear").apply { isAccessible = true }.invoke(x)
              }
              missWithCopies = System.nanoTime() - missWithCopies
              clear.invoke(transformed)
              check((field(transformed, "identity") as ByteArray).all { it == 0.toByte() })
              check((field(transformed, "cipher") as ByteArray).all { it == 0.toByte() })
              result.put(
                  "pureTransformerBenchmark",
                  org.json
                      .JSONObject()
                      .put("rawBytes", large.size)
                      .put("iterations", count)
                      .put("uncachedNs", cold)
                      .put("missIncludingPublicationOwnershipCopiesNs", missWithCopies)
                      .put("hitIncludingIdentityCompareCipherCopyAndZeroNs", hit)
                      .put("platform", "host JVM; not Android device latency/SLO")
                      .put("freshCryptoAndDynamicWorkExcluded", true))
              synthetic.fill(0)
              large.fill(0)
            }
          }
          "raw" -> {
            val envelope = org.json.JSONObject(String(raw, Charsets.UTF_8))
            val tx = first.getString("transactionId")
            val clear = encode.invoke(helper, first) as ByteArray
            val fresh =
                store.candidateEnrollmentCryptExisting(
                    aad.invoke(helper, tx) as ByteArray, clear, true)
            envelope.put("cipher", FoundationNetworkLegacyComposite.encode(fresh))
            val other = encode.invoke(helper, envelope) as ByteArray
            check(!other.contentEquals(raw))
            body(other)
            check(shapeCalls() == calls + 1)
            val after = shapeCalls()
            body(other)
            check(shapeCalls() == after)
            val invalid = org.json.JSONObject(first.toString()).put("unknown", true)
            val cipher =
                store.candidateEnrollmentCryptExisting(
                    aad.invoke(helper, tx) as ByteArray,
                    encode.invoke(helper, invalid) as ByteArray,
                    true)
            envelope.put("cipher", FoundationNetworkLegacyComposite.encode(cipher))
            reject { body(encode.invoke(helper, envelope) as ByteArray) }
            check(field(current.invoke(helper)!!, "entry") == null)
            body()
            result.put("differentRawFullShape", true).put("failedShapeNotMemoized", true)
          }
          "key" -> {
            keyMutation("foundation.session.v2.aes.${context.packageName}", true) {
              reject { body() }
            }
            check(field(current.invoke(helper)!!, "entry") == null)
            body()
            result.put("freshKeyRequired", true)
          }
          "floor" -> {
            val keys = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val alias =
                keys.aliases().asSequence().single {
                  it.startsWith("foundation.commit.session.${context.packageName}.")
                }
            keyMutation(alias) { reject { scope.checkpoint() } }
            scope.checkpoint()
            result.put("freshFloorRequired", true)
          }
          "negative" -> {
            val file = File(root, "network-legacy-v3/negative.enc")
            val original = file.readBytes()
            val corrupt =
                original.copyOf().also { it[it.lastIndex] = (it.last().toInt() xor 1).toByte() }
            file.writeBytes(corrupt)
            try {
              reject { body() }
            } finally {
              file.writeBytes(original)
            }
            body()
            result.put("freshNegativeAssetRequired", true)
          }
          "available" -> {
            val file = File(base, "test-available-bytes")
            check(!file.exists())
            file.writeText("0")
            try {
              reject { helper.requiredPeak(raw) }
            } finally {
              file.delete()
            }
            helper.requiredPeak(raw)
            result.put("freshAvailableRequired", true)
          }
          "names" -> {
            val renamed = File(root, ".foundation-session-attach-invalid.part")
            check(!renamed.exists() && witness.renameTo(renamed))
            try {
              reject { read.invoke(helper) }
            } finally {
              check(renamed.renameTo(witness))
            }
            check((read.invoke(helper) as ByteArray).contentEquals(raw))
            result.put("freshNamesRequired", true)
          }
          else -> error("Unknown memo case")
        }
        capture()
      }
  check(
      current.invoke(helper) == null &&
          held.all { b -> b.all { it == 0.toByte() } } &&
          heldEntries.all { field(it, "bodyTree") == null })
  action {
    check(field(current.invoke(helper)!!, "entry") == null)
    val n = shapeCalls()
    body()
    check(shapeCalls() == n + 1)
    capture()
  }
  check(
      current.invoke(helper) == null &&
          held.all { b -> b.all { it == 0.toByte() } } &&
          heldEntries.all { field(it, "bodyTree") == null })
  result
      .put("clearedAtActionEnd", true)
      .put("nextActionDoesFullShape", true)
      .put("actualNativeMethods", true)
  return result
}


/** Actual Store/Attach/encrypted WAL; host filesystem and KeyStore are the existing explicit models. */
internal fun debugCleanupWalModel(context: Context, store: FoundationSessionStore, base: File, operation: String): org.json.JSONObject {
  val helper = typedAttachModel(context, store, base, true)
  val bindingFile = File(base, "test-debug-cleanup-binding.json")
  fun payload() = store.attachV3Payload(store.attachV3Active())
  fun identity(value: org.json.JSONObject): org.json.JSONObject {
    val state = value.getJSONObject("state")
    val fence = state.getJSONObject("fence")
    return org.json.JSONObject().put("installation", fence.get("installation")).put("appId", context.packageName)
        .put("environment", fence.get("environment")).put("accountId", state.get("accountId")).put("generation", fence.get("generation"))
  }
  if (operation == "witness") {
    val raw = File(store.candidateEnrollmentRootExisting(), "session-business-prepare.enc").readBytes()
    val open = helper.javaClass.getDeclaredMethod("open", ByteArray::class.java).apply { isAccessible = true }
    val body = open.invoke(helper, raw) as org.json.JSONObject
    return org.json.JSONObject().put("candidateHash", body.getJSONObject("inner").getString("candidateHash"))
        .put("requestKind", body.getJSONObject("request").getString("kind"))
  }
  if (operation == "setup") {
    var value = payload()
    var id = identity(value)
    var fence = value.getJSONObject("state").getJSONObject("fence")
    for (domain in listOf("debug", "network")) {
      helper.commitEmbeddedDomain(domain, org.json.JSONObject().put("kind", "enroll").put("coverageId", "cleanup-$domain"), "enrollment", id, fence, null)
    }
    for (domain in listOf("image", "storage")) {
      value = payload()
      val head = org.json.JSONObject(value.getJSONObject("debugHead").toString()).put("domain", domain)
          .put("references", if (domain == "image") org.json.JSONObject().put("selection", org.json.JSONObject.NULL) else org.json.JSONObject())
      head.getJSONObject("environments").getJSONObject("development").put("coverageId", "cleanup-$domain")
      helper.commitEnrollment(domain, head)
    }
    value = payload(); id = identity(value); fence = value.getJSONObject("state").getJSONObject("fence")
    helper.commitEmbeddedDomain("debug", org.json.JSONObject().put("kind", "debug-session").put("debugSessionId", "debug-a")
        .put("moduleId", "module-a").put("namespace", "debug/debug-a/module-a")
        .put("owner", org.json.JSONObject().put("moduleId", "debug-controller").put("sessionId", "controller-a")), "current", id, fence, null)
    helper.commitNegative(org.json.JSONObject().put("protocolVersion", 2).put("kind", "begin").put("operationId", "cleanup-begin")
        .put("fence", fence).put("intent", "logout").put("nextEnvironment", "development"))
    value = payload(); fence = value.getJSONObject("state").getJSONObject("fence")
    val ticket = value.getJSONObject("pending").getString("ticket")
    helper.commitEmbeddedDomain("debug", org.json.JSONObject().put("kind", "retire"), "cleanup", id, fence, ticket)
    value = payload()
    helper.commitEmbeddedDomain("debug", org.json.JSONObject().put("kind", "debug-clear-retired")
        .put("expectedRevision", value.getJSONObject("debugHead").get("revision")), "cleanup", id, fence, ticket)
    bindingFile.writeText(org.json.JSONObject().put("identity", id).put("fence", fence).put("ticket", ticket).toString())
  } else if (operation in setOf("combined", "split-finish", "confirmation")) {
    val binding = org.json.JSONObject(bindingFile.readText())
    val id = binding.getJSONObject("identity"); val fence = binding.getJSONObject("fence"); val ticket = binding.getString("ticket")
    if (operation == "split-finish") {
      helper.commitEmbeddedDomain("debug", org.json.JSONObject().put("kind", "finish"), "cleanup", id, fence, ticket)
    } else {
      val value = payload()
      val head = value.getJSONObject("debugHead")
      val next = if (operation == "combined") {
        val reducer = FoundationSessionBusinessReducerV3(context.packageName, id.getString("installation"))
        val scope = reducer.embeddedDomainContext(value, "debug", "cleanup", id, fence, ticket, System.currentTimeMillis())
        FoundationSessionEmbeddedDomainReducerV3.apply(head, org.json.JSONObject().put("kind", "finish"), scope)
      } else head
      helper.commitDomainFact("native-cleanup-confirmation", "debug", next, id, fence, ticket, "physical")
    }
  } else if (operation == "recover") helper.recoverPendingExact()
  else if (operation != "read") error("debug cleanup fixture operation")
  val value = payload(); val head = value.getJSONObject("debugHead")
  val proof = value.getJSONObject("lifecycle").optJSONObject("cleanupConfirmation")?.getJSONObject("domains")?.optJSONObject("debug")
  val result = org.json.JSONObject().put("head", head).put("proof", proof ?: org.json.JSONObject.NULL)
      .put("activeHash", FoundationRecoverableCommit.hash(store.attachV3Active()))
      .put("businessWitness", File(store.candidateEnrollmentRootExisting(), "session-business-prepare.enc").exists())
  return result
}
