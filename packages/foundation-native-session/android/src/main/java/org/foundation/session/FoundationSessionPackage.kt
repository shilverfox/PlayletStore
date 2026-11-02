package org.foundation.session

import org.foundation.boot.FoundationBootLedger

import org.foundation.http.*

import org.foundation.storage.*
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.facebook.react.ReactPackage
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.security.KeyStore
import java.security.MessageDigest
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** All callers acquire BootLedger's gate before this ledger's OS lock. */
internal class FoundationSessionStore(private val context: Context) {
  // Native-only fixed names; no request identifiers or payload data enter timing output.
  internal enum class DiagnosticPhase {
    PERFORM,
    PERFORM_WORK,
    PERFORM_REPLY,
    SOURCE_OPERATION,
    GATE,
    GATE_BOOT_HELD,
    GATE_SESSION_HELD,
    STORE_LOCK,
    RAW_PAYLOAD,
    RAW_DECRYPT,
    RAW_STRICT,
    RAW_SCHEMA_VALIDATE,
    SOURCE_BINDING,
    SOURCE_SEAL,
    ATTACH_PROOF,
    ATTACH_RECORDS,
    ATTACH_ORIGIN,
    ATTACH_DYNAMIC_BINDINGS,
    ATTACH_OPEN,
    ATTACH_SHAPE,
    ATTACH_SEAL,
    ATTACH_AUTHORIZED,
    ATTACH_ACTION,
    ATTACH_PEAK,
    ATTACH_PERSIST,
    ATTACH_COLLECT,
    ATTACH_INSPECT,
    ATTACH_RECOVER,
    ATTACH_WAL_COMMIT,
    BUSINESS_COMMIT,
    BUSINESS_DEBUG_ADMIT,
    BUSINESS_DEBUG_RETIRE,
    BUSINESS_DEBUG_FINISH,
    BUSINESS_DEBUG_CLEAR_RETIRED,
    BUSINESS_DEBUG_OTHER,
    BUSINESS_NETWORK_ADMIT,
    BUSINESS_NETWORK_RETIRE,
    BUSINESS_NETWORK_FINISH,
    BUSINESS_NETWORK_OTHER,
    BUSINESS_DEBUG_ADMISSION_FACT,
    BUSINESS_DEBUG_CLEANUP_FACT,
    BUSINESS_NETWORK_ADMISSION_FACT,
    BUSINESS_NETWORK_CLEANUP_FACT,
    BUSINESS_STORAGE_ADMISSION_FACT,
    BUSINESS_STORAGE_CLEANUP_FACT,
    BUSINESS_IMAGE_ADMISSION_FACT,
    BUSINESS_IMAGE_CLEANUP_FACT,
    BUSINESS_REDUCED_CHANGED,
    BUSINESS_REDUCED_UNCHANGED,
    ATTACH_ENVELOPE_MATCH,
    ATTACH_ENVELOPE_TRANSFORM,
    ATTACH_AEAD_OPEN,
    ATTACH_BODY_MATCH,
    ATTACH_BODY_COPY,
    ATTACH_BODY_PARSE,
    ATTACH_BODY_SNAPSHOT,
    ATTACH_DYNAMIC_SOURCE,
    ATTACH_DYNAMIC_CANDIDATE,
    ATTACH_DYNAMIC_PREFLIGHT,
    SOURCE_BINDING_PREPARE,
    SOURCE_BINDING_WITNESS
  }

  companion object {
    const val MAX = 9007199254740991L
    const val LIMIT = 1048576

    private class Timing {
      val counts = LongArray(DiagnosticPhase.entries.size)
      val wall = LongArray(counts.size)
      val maximum = LongArray(counts.size)
      val cpu = LongArray(counts.size)
    }

    private val timings = ThreadLocal<Timing>()

    // Pure schema3 decoding only. One bounded memo belongs to one actually held
    // Store OS-lock work boundary; it carries no floor, key or authority result.
    private class PayloadMemo(
        val appId: String,
        val rootPath: String,
        private val lock: java.nio.channels.FileLock
    ) {
      class Entry(
          val appId: String,
          val installation: String,
          val plain: ByteArray,
          private val snapshot: JSONObject
      ) {
        private var pureBinding: FoundationSessionPersistenceV3.PureBindingFacts? = null

        fun snapshotCopy(): JSONObject = copyObject(snapshot)

        fun preparedBinding(): FoundationSessionPersistenceV3.PureBindingFacts? = pureBinding

        fun prepareBinding(policy: FoundationSessionPersistenceV3) {
          pureBinding =
              timed(DiagnosticPhase.SOURCE_BINDING_PREPARE) { policy.preparePure(snapshot) }
        }

        fun clear() {
          plain.fill(0)
          pureBinding = null
        }
      }

      private val owner = Thread.currentThread()
      private var live = true
      private val entries = ArrayList<Entry>(2)

      fun matches(app: String, root: String): Boolean =
          live &&
              Thread.currentThread() === owner &&
              lock.isValid &&
              appId == app &&
              rootPath == root

      fun owns(entry: Entry): Boolean = entries.any { it === entry }

      fun find(app: String, installation: String, plain: ByteArray): Entry? {
        val index = entries.indexOfFirst {
          it.appId == app && it.installation == installation && it.plain.contentEquals(plain)
        }
        if (index < 0) return null
        val entry = entries.removeAt(index)
        entries.add(entry)
        return entry
      }

      fun remember(app: String, installation: String, plain: ByteArray, value: JSONObject): Entry {
        // The validated value is adopted privately, never returned to a caller.
        if (entries.size == 2) entries.removeAt(0).clear()
        return Entry(app, installation, plain.copyOf(), value).also { entries.add(it) }
      }

      fun close() {
        live = false
        entries.forEach { it.clear() }
        entries.clear()
      }
    }

    // One exact plaintext snapshot for the two fresh reads in origin(). This
    // is pure validation reuse, never an OS-lock/Current/authorization cache.
    private class OriginPayloadCapsule(val appId: String, val rootPath: String) {
      private val owner = Thread.currentThread()
      private var live = true
      private var entry: PayloadMemo.Entry? = null

      fun matches(app: String, root: String): Boolean =
          live && Thread.currentThread() === owner && appId == app && rootPath == root

      fun find(app: String, installation: String, plain: ByteArray): PayloadMemo.Entry? =
          entry?.takeIf {
            it.appId == app && it.installation == installation && it.plain.contentEquals(plain)
          }

      fun remember(
          app: String,
          installation: String,
          plain: ByteArray,
          value: JSONObject
      ): PayloadMemo.Entry {
        entry?.clear()
        return PayloadMemo.Entry(app, installation, plain.copyOf(), value).also { entry = it }
      }

      fun close() {
        live = false
        entry?.clear()
        entry = null
      }
    }

    private val originPayloadCapsules = ThreadLocal<OriginPayloadCapsule>()

    private val payloadMemos = ThreadLocal<PayloadMemo>()

    // Created only by the fresh AEAD reader below. It never crosses the private
    // synchronous candidate binding call or exposes a trusted flag to a caller.
    private class AuthenticatedRead(
        val value: JSONObject,
        val memo: PayloadMemo?,
        val entry: PayloadMemo.Entry?
    )

    // Preserve the strict codec's Long/Boolean/NULL semantics. A string roundtrip
    // through JSONObject would change small Longs into Ints on some platforms.
    private fun copyValue(value: Any): Any =
        when (value) {
          JSONObject.NULL -> JSONObject.NULL
          is JSONObject -> copyObject(value)
          is JSONArray ->
              JSONArray().also { copy ->
                for (i in 0 until value.length()) copy.put(copyValue(value.get(i)))
              }
          is Long,
          is Boolean,
          is String -> value
          else -> error("Unexpected strict schema3 value")
        }

    private fun copyObject(value: JSONObject): JSONObject =
        JSONObject().also { copy ->
          value.keys().forEach { name -> copy.put(name, copyValue(value.get(name))) }
        }

    internal fun <T> timed(phase: DiagnosticPhase, work: () -> T): T {
      if (!runCatching { FoundationSessionHost.configuration().internalHost }.getOrDefault(false))
          return work()
      // One aggregate per outer synchronous boundary, never per checkpoint/parse.
      // Nested totals are inclusive and must not be added to the root duration.
      val start =
          runCatching { System.nanoTime() to android.os.Debug.threadCpuTimeNanos() }.getOrNull()
              ?: return work()
      val root = timings.get() == null
      val timing = timings.get() ?: Timing().also { timings.set(it) }
      var completed = false
      try {
        val result = work()
        completed = true
        return result
      } finally {
        if (root) timings.remove()
        // Diagnosis cannot acquire authority or replace the original return/throw.
        runCatching {
          val wall = System.nanoTime()
          val cpu = android.os.Debug.threadCpuTimeNanos()
          val i = phase.ordinal
          timing.counts[i]++
          timing.wall[i] += wall - start.first
          timing.maximum[i] = maxOf(timing.maximum[i], wall - start.first)
          timing.cpu[i] += cpu - start.second
          if (root) {
            val phases =
                DiagnosticPhase.entries
                    .filter { timing.counts[it.ordinal] != 0L }
                    .joinToString(",") { p ->
                      val n = p.ordinal
                      "$p:${timing.counts[n]}/${timing.wall[n]}/${timing.maximum[n]}/${timing.cpu[n]}"
                    }
            android.util.Log.d(
                "FoundationSessionTiming",
                "root=$phase javaThread=${Thread.currentThread().id} wallStartNs=${start.first} wallEndNs=$wall cpuStartNs=${start.second} cpuEndNs=$cpu outcome=${if (completed) "returned" else "threw"} inclusiveCountWallMaxCpu=[$phases]")
          }
        }
      }
    }
  }

  private val root: File
    get() {
      val value = File(context.noBackupFilesDir, "foundation-session-v2")
      require(
          !FoundationCommitAndroidFiles.isSymbolicLink(value) &&
              (value.isDirectory || value.mkdirs()))
      return value
    }

  private var createdMaterial = false
  private val alias = "foundation.session.v2.aes.${context.packageName}"

  private fun key(create: Boolean): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val old = store.getKey(alias, null)
    if (old != null) return old as SecretKey
    require(create) { "Missing session key" }
    FoundationCandidateEnrollmentGateV1.beforeFreshMaterial(context)
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        .apply {
          init(
              KeyGenParameterSpec.Builder(
                      alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                  .setKeySize(256)
                  .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                  .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                  .setRandomizedEncryptionRequired(true)
                  .build())
        }
        .generateKey()
  }

  private fun hasKey() =
      KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.containsAlias(alias)

  private fun file(name: String) =
      File(root, name).also { require(!FoundationCommitAndroidFiles.isSymbolicLink(it)) }

  private fun atomic(target: File, data: ByteArray) {
    require(data.size <= LIMIT)
    val temp = file("${UUID.randomUUID()}.part")
    try {
      require(temp.createNewFile())
      FileOutputStream(temp).use {
        it.write(data)
        it.fd.sync()
      }
      FoundationCommitAndroidFiles.replace(temp, target)
      val dir = android.system.Os.open(root.absolutePath, android.system.OsConstants.O_RDONLY, 0)
      try {
        android.system.Os.fsync(dir)
      } finally {
        android.system.Os.close(dir)
      }
    } finally {
      temp.delete()
    }
  }

  fun <T> locked(work: () -> T): T =
      timed(DiagnosticPhase.STORE_LOCK) {
        FoundationCandidateEnrollmentGateV1.beforeSessionLock(context)
        val lock = file("state.lock")
        require(!lock.exists() || lock.isFile)
        return@timed RandomAccessFile(lock, "rw").use { f ->
          var held: java.nio.channels.FileLock? = null
          val deadline = android.os.SystemClock.elapsedRealtime() + 3000
          while (held == null) {
            held =
                try {
                  f.channel.tryLock()
                } catch (_: java.nio.channels.OverlappingFileLockException) {
                  null
                }
            if (held == null) {
              require(android.os.SystemClock.elapsedRealtime() < deadline)
              Thread.sleep(10)
            }
          }
          held.use { actual ->
            val previous = payloadMemos.get()
            val memo = PayloadMemo(context.packageName, root.absolutePath, checkNotNull(actual))
            payloadMemos.set(memo)
            try {
              work()
            } finally {
              // Only our plaintext copies are zeroed. Caller bytes and returned
              // JSON are independent; immutable JVM strings are merely released.
              memo.close()
              if (previous == null) payloadMemos.remove() else payloadMemos.set(previous)
            }
          }
        }
      }

  /** Called only by native origin(); no async work or caller-held snapshot survives it. */
  internal fun <T> withOriginPayloadCapsule(work: () -> T): T {
    val previous = originPayloadCapsules.get()
    previous?.close()
    val capsule =
        OriginPayloadCapsule(
            context.packageName,
            File(context.noBackupFilesDir, "foundation-session-v2").absolutePath)
    originPayloadCapsules.set(capsule)
    try {
      return work()
    } finally {
      capsule.close()
      if (previous == null) originPayloadCapsules.remove() else originPayloadCapsules.set(previous)
    }
  }

  private fun installation(): String {
    val marker = file("installation.id")
    if (marker.exists()) {
      require(marker.isFile && marker.length() == 36L)
      return marker.readText(Charsets.US_ASCII).also { require(it.matches(Regex("[a-f0-9-]{36}"))) }
    }
    require(!file("state.enc").exists() && !hasKey()) { "Missing installation material" }
    FoundationCandidateEnrollmentGateV1.beforeFreshMaterial(context)
    val id = UUID.randomUUID().toString()
    atomic(marker, id.toByteArray(Charsets.US_ASCII))
    createdMaterial = true
    return id
  }

  private var expectedCipherHash: String? = null

  private fun crypt(raw: ByteArray, encrypt: Boolean, purpose: String = "state"): ByteArray {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    if (encrypt) cipher.init(Cipher.ENCRYPT_MODE, key(true))
    else {
      require(raw.size >= 29 && raw[0].toInt() == 2)
      cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, raw.copyOfRange(1, 13)))
    }
    val aad =
        context.packageName +
            "\u0000" +
            installation() +
            (if (purpose == "state") "" else "\u0000" + purpose)
    cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
    return if (encrypt) {
      require(cipher.iv.size == 12)
      byteArrayOf(2) + cipher.iv + cipher.doFinal(raw)
    } else cipher.doFinal(raw.copyOfRange(13, raw.size))
  }

  private fun requireExistingV3Material() {
    require(
        File(context.noBackupFilesDir, "foundation-session-v2/installation.id").isFile &&
            hasKey()) {
          "Existing Session key/material required"
        }
  }

  private fun policyV3() = FoundationSessionPersistenceV3(context.packageName, installation())

  private fun rawPayload(raw: ByteArray): JSONObject = authenticatedPayload(raw).value

  private fun authenticatedPayload(raw: ByteArray): AuthenticatedRead =
      timed(DiagnosticPhase.RAW_PAYLOAD) {
        require(raw.size in 29..LIMIT)
        // Never reuse decryption, AAD, key/material discovery or root checks.
        val plain = timed(DiagnosticPhase.RAW_DECRYPT) { crypt(raw, false) }
        try {
          val parser = composite()
          val nativeInstallation = installation()
          val memo =
              payloadMemos.get()?.takeIf {
                it.matches(context.packageName, root.absolutePath)
              }
          val origin =
              originPayloadCapsules.get()?.takeIf {
                it.matches(context.packageName, root.absolutePath)
              }
          val memoEntry = memo?.find(context.packageName, nativeInstallation, plain)
          val originEntry =
              if (memoEntry == null) origin?.find(context.packageName, nativeInstallation, plain)
              else null
          val cached = memoEntry ?: originEntry
          val value =
              cached?.snapshotCopy()
                  ?: run {
                    val probe =
                        timed(DiagnosticPhase.RAW_STRICT) {
                          parser.strictPrivateJSON(plain, LIMIT)
                        }
                    timed(DiagnosticPhase.RAW_SCHEMA_VALIDATE) {
                      when (probe.getInt("schema")) {
                        2 -> probe.also { validate(it, false, false) }
                        3 ->
                            FoundationSessionPayloadCodecV3.decode(
                                plain, context.packageName, installation())
                        else -> error("Unknown Session schema")
                      }
                    }
                  }
          val currentInstallation = installation()
          require(
              value.getJSONObject("state").getJSONObject("fence").getString("installation") ==
                  currentInstallation)
          environment(value.getJSONObject("state").getJSONObject("fence").getString("environment"))
          if (cached == null && memo != null && value.getInt("schema") == 3) {
            val entry = memo.remember(context.packageName, currentInstallation, plain, value)
            return@timed AuthenticatedRead(entry.snapshotCopy(), memo, entry)
          }
          if (cached == null && origin != null && value.getInt("schema") == 3) {
            val entry = origin.remember(context.packageName, currentInstallation, plain, value)
            return@timed AuthenticatedRead(entry.snapshotCopy(), null, null)
          }
          AuthenticatedRead(
              value,
              if (memoEntry == null) null else memo,
              if (memoEntry == null) null else memoEntry)
        } finally {
          plain.fill(0)
        }
      }

  private fun decode(raw: ByteArray, verify: Boolean = true): JSONObject {
    val value = rawPayload(raw)
    if (verify) {
      if (value.getInt("schema") == 2) validate(value, true, true)
      else {
        policyV3().binding(value, currentFloors(), ::physicalAsset)
        require(commitFloor("commit")?.digest == FoundationRecoverableCommit.hash(raw)) {
          "V3 whole cipher anchor mismatch"
        }
      }
    }
    return value
  }

  private fun currentFloors() =
      listOf("network", "debug", "commit").associateWith { commitFloor(it) }

  private fun physicalAsset(ref: JSONObject): JSONObject {
    val directory = File(root, "network-legacy-v3")
    require(directory.isDirectory && !FoundationCommitAndroidFiles.isSymbolicLink(directory))
    val raw =
        FoundationNetworkLegacyFiles.read(File(directory, "negative.enc"), LIMIT)
            ?: error("V3 asset missing")
    return composite().verifyAssetWitness(ref, raw)
  }

  private fun compositeCrypt(aad: ByteArray, raw: ByteArray, encrypt: Boolean): ByteArray {
    val c = Cipher.getInstance("AES/GCM/NoPadding")
    if (encrypt) c.init(Cipher.ENCRYPT_MODE, key(false))
    else {
      require(raw.size >= 29 && raw[0].toInt() == 2)
      c.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, raw.copyOfRange(1, 13)))
    }
    c.updateAAD(aad)
    return if (encrypt) {
      require(c.iv.size == 12)
      byteArrayOf(2) + c.iv + c.doFinal(raw)
    } else c.doFinal(raw.copyOfRange(13, raw.size))
  }

  private fun sealExisting(raw: ByteArray, purpose: String = "state") =
      compositeCrypt(
          (context.packageName +
                  "\u0000" +
                  installation() +
                  (if (purpose == "state") "" else "\u0000" + purpose))
              .toByteArray(Charsets.UTF_8),
          raw,
          true)

  private fun composite(): FoundationNetworkLegacyComposite =
      FoundationNetworkLegacyComposite(
          root,
          context.packageName,
          installation(),
          FoundationNetworkLegacyFiles,
          object : FoundationNetworkCompositeCrypto {
            override fun seal(aad: ByteArray, plain: ByteArray) = compositeCrypt(aad, plain, true)

            override fun open(aad: ByteArray, cipher: ByteArray) =
                compositeCrypt(aad, cipher, false)
          },
          object : FoundationNetworkCompositeRetainedSession {
            override fun floors() = currentFloors()

            override fun decodeInnerWithoutRecovery(cipher: ByteArray) =
                composite()
                    .strictPrivateJSON(crypt(cipher, false, "metadata-prepare-v1"), 2 * LIMIT)

            override fun rawReference(cipher: ByteArray): JSONObject? {
              val v = rawPayload(cipher)
              return if (v.getInt("schema") == 2) null else policyV3().reference(v)
            }

            override fun validateSource(cipher: ByteArray, source: JSONObject, keys: List<String>) {
              val v = decode(cipher)
              require(v.getInt("schema") == 2 && !v.isNull("debugRegistry") && v.isNull("pending"))
              require(
                  v.getJSONObject("state").getString("phase") in
                      setOf("anonymous", "authenticated") &&
                      !v.getJSONObject("state").getBoolean("cleanupPending"))
              require(
                  retirementRows(v.getJSONArray("networkRetirements")) == keys &&
                      source.getString("sourceSessionCipherHash") ==
                          FoundationRecoverableCommit.hash(cipher))
              val f = source.getJSONObject("sourceFloors")
              for (n in listOf("network", "debug", "commit")) require(
                  policyV3().same(f.get(n), floorJSON(commitFloor(n))))
            }

            override fun validateTarget(
                cipher: ByteArray,
                reference: JSONObject,
                asset: JSONObject,
                after: Map<String, FoundationCommitFloor?>
            ) {
              val v = rawPayload(cipher)
              require(
                  v.getInt("schema") == 3 && policyV3().same(policyV3().reference(v), reference))
              policyV3().binding(v, after) { ref ->
                require(policyV3().same(ref, reference))
                asset
              }
            }

            override fun validateStable(cipher: ByteArray, reference: JSONObject?) {
              val v = decode(cipher)
              require(
                  if (v.getInt("schema") == 2) reference == null
                  else policyV3().same(policyV3().reference(v), reference))
            }

            override fun commitPrepared(plan: JSONObject, durableAuthority: (JSONObject) -> Unit) =
                wal(true).commitPrepared(plan, durableAuthority)

            override fun commitPreparedRetainingInner(
                plan: JSONObject,
                durableAuthority: (JSONObject) -> Unit
            ) = wal(true).commitPreparedRetainingInner(plan, durableAuthority)

            override fun inspectRetainedInner(
                plan: JSONObject,
                durableAuthority: (JSONObject) -> Unit
            ) = wal(true).inspectRetainedInner(plan, durableAuthority)

            override fun releaseRetainedInnerAfterFinal(
                plan: JSONObject,
                finalAuthority: (JSONObject) -> Unit
            ) = wal(true).releaseRetainedInnerAfterFinal(plan, finalAuthority)
          })

  private fun floorJSON(f: FoundationCommitFloor?): Any =
      f?.let { JSONObject().put("version", it.version).put("digest", it.digest) } ?: JSONObject.NULL

  private fun routePersistence() {
    FoundationCandidateEnrollmentGateV1.beforeLegacyAccess(context)
    val privateDir = File(root, "network-legacy-v3")
    if (privateDir.exists() || FoundationCommitAndroidFiles.isSymbolicLink(privateDir))
        composite().recover()
    wal().recover()
  }

  private fun candidateBinding(
      candidate: ByteArray,
      floors: Map<String, FoundationCommitFloor?>
  ): Unit =
      timed(DiagnosticPhase.SOURCE_BINDING) {
        val read = authenticatedPayload(candidate)
        val value = read.value
        if (value.getInt("schema") == 2) {
          val active = file("state.enc")
          if (active.exists())
              require(
                  rawPayload(
                          FoundationNetworkLegacyFiles.read(active, LIMIT)
                              ?: error("Session active missing"))
                      .getInt("schema") == 2) {
                    "Session downgrade forbidden"
                  }
          FoundationMetadataCommitPolicy.session(value, floors)
        } else {
          val policy = policyV3()
          val witness = { reference: JSONObject ->
            timed(DiagnosticPhase.SOURCE_BINDING_WITNESS) { physicalAsset(reference) }
          }
          val memo = read.memo
          val entry = read.entry
          fun owned(): Boolean =
              memo != null &&
                  entry != null &&
                  payloadMemos.get() === memo &&
                  memo.matches(context.packageName, root.absolutePath) &&
                  memo.owns(entry)
          val pure = if (owned()) entry?.preparedBinding() else null
          if (pure != null) {
            policy.bindDynamic(pure, floors, witness)
          } else {
            // Preserve the exact original first-failure/physical-check order.
            // Cache only successful pure facts from the unexposed strict snapshot.
            policy.binding(value, floors, witness)
            if (owned()) entry?.prepareBinding(policy)
          }
        }
      }

  /** Existing-key, native-private persistence. No fresh enrollment or Bridge. */
  fun persistedPayload(): JSONObject {
    FoundationCandidateEnrollmentGateV1.beforeLegacyAccess(context)
    requireExistingV3Material()
    require(file("state.enc").isFile || file("commit.prepare").isFile) {
      "Existing Session required"
    }
    routePersistence()
    val raw =
        FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT)
            ?: error("Existing Session missing")
    val value = decode(raw)
    expectedCipherHash = FoundationRecoverableCommit.hash(raw)
    return value
  }

  fun writeV3(value: JSONObject) {
    FoundationCandidateEnrollmentGateV1.beforeLegacyAccess(context)
    requireExistingV3Material()
    // Pure full-codec/capacity preflight precedes ANY recovery/mutation.
    val preflight = policyV3().encode(value)
    val incoming =
        FoundationSessionPayloadCodecV3.decode(preflight, context.packageName, installation())
    val expected = expectedCipherHash ?: error("V3 CAS read required")
    val raw =
        FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT) ?: error("V3 source missing")
    require(FoundationRecoverableCommit.hash(raw) == expected) { "V3 CAS conflict" }
    val before = rawPayload(raw)
    require(before.getInt("schema") == 3) { "V3 controlled migration required" }
    val target = policyV3().metadataWrite(before, incoming)
    val exactPlain = policyV3().encode(target)
    routePersistence()
    val verifiedRaw =
        FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT) ?: error("V3 source missing")
    require(FoundationRecoverableCommit.hash(verifiedRaw) == expected) {
      "V3 CAS conflict after recovery"
    }
    decode(verifiedRaw)
    val current = currentFloors()
    val digest = policyV3().digest(target.getJSONObject("debugHead"))
    val old = current["debug"]
    val debug =
        if (old?.digest == digest) old else FoundationCommitFloor((old?.version ?: 0) + 1, digest)
    val candidate = sealExisting(exactPlain)
    wal(true).commit(candidate, expected, mapOf("network" to current["network"], "debug" to debug))
    expectedCipherHash = FoundationRecoverableCommit.hash(candidate)
  }

  fun controlledMigrationV3(value: JSONObject): FoundationNetworkCompositeResult {
    FoundationCandidateEnrollmentGateV1.beforeLegacyAccess(context)
    requireExistingV3Material()
    val bytes = policyV3().encode(value)
    val input = FoundationSessionPayloadCodecV3.decode(bytes, context.packageName, installation())
    policyV3().migrationPreflight(input)
    require(policyV3().reference(input) == null) { "Caller asset forbidden" }
    require(!file("commit.prepare").exists()) { "Load pending ordinary transaction first" }
    val expected = expectedCipherHash ?: error("V3 migration CAS read required")
    val beforeRoute =
        FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT) ?: error("V3 source missing")
    require(FoundationRecoverableCommit.hash(beforeRoute) == expected) {
      "V3 migration CAS conflict"
    }
    policyV3().migrationFacts(rawPayload(beforeRoute), input)
    routePersistence()
    val observed =
        FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT) ?: error("V3 source missing")
    require(FoundationRecoverableCommit.hash(observed) == expected) {
      "V3 migration CAS conflict after recovery"
    }
    val sourceValue = decode(observed)
    require(
        sourceValue.getInt("schema") == 2 &&
            !sourceValue.isNull("debugRegistry") &&
            sourceValue.isNull("pending")) {
          "V3 trusted source mapping required"
        }
    require(
        sourceValue.getJSONObject("state").getString("phase") in
            setOf("anonymous", "authenticated") &&
            !sourceValue.getJSONObject("state").getBoolean("cleanupPending"))
    val plan = buildMigrationPlanExisting(input)
    val result = composite().prepareAndCommit(plan)
    expectedCipherHash = plan.getString("sessionCandidateHash")
    return result
  }

  /**
   * Native-private exact C source builder. Caller has already normalized any old WAL/anchor before
   * INTENT. Does not route/recover, bump attach, publish, create AES material, change CAS or mint a
   * credential authorization.
   */
  fun buildMigrationPlanExisting(value: JSONObject): JSONObject {
    requireExistingV3Material()
    val bytes = policyV3().encode(value)
    val input = FoundationSessionPayloadCodecV3.decode(bytes, context.packageName, installation())
    policyV3().migrationPreflight(input)
    require(policyV3().reference(input) == null) { "Caller asset forbidden" }
    val expected = expectedCipherHash ?: error("V3 migration CAS read required")
    require(
        !file("commit.prepare").exists() &&
            !File(root, "network-legacy-v3/outer.prepare").exists()) {
          "Normalize pending migration before candidate INTENT"
        }
    val observed =
        FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT) ?: error("V3 source missing")
    require(FoundationRecoverableCommit.hash(observed) == expected) { "V3 migration CAS conflict" }
    val sourceValue = decode(observed)
    policyV3().migrationFacts(sourceValue, input)
    require(
        sourceValue.getInt("schema") == 2 &&
            !sourceValue.isNull("debugRegistry") &&
            sourceValue.isNull("pending")) {
          "V3 trusted source mapping required"
        }
    require(
        sourceValue.getJSONObject("state").getString("phase") in
            setOf("anonymous", "authenticated") &&
            !sourceValue.getJSONObject("state").getBoolean("cleanupPending"))
    val raw = observed
    val source =
        JSONObject()
            .put("sourceVersion", 2)
            .put("sourceSessionCipherHash", FoundationRecoverableCommit.hash(raw))
            .put(
                "sourceSetDigest", retirementDigest(sourceValue.getJSONArray("networkRetirements")))
            .put("sourceCount", sourceValue.getJSONArray("networkRetirements").length())
            .put(
                "sourceFloors",
                JSONObject().put("platform", "android").also { j ->
                  currentFloors().forEach { (n, f) -> j.put(n, floorJSON(f)) }
                })
    val assetId = UUID.randomUUID().toString()
    val asset =
        JSONObject(source.toString())
            .put("formatVersion", 1)
            .put("purpose", "network-legacy-negative-v3")
            .put("installation", installation())
            .put("appId", context.packageName)
            .put("domain", "network")
            .put("assetId", assetId)
            .put("keys", sourceValue.getJSONArray("networkRetirements"))
    val aad =
        "network-legacy-negative-v3\n${context.packageName}\n${installation()}\nnetwork\n$assetId"
            .toByteArray(Charsets.UTF_8)
    val assetCipher = compositeCrypt(aad, asset.toString().toByteArray(Charsets.UTF_8), true)
    val ref = JSONObject(asset.toString())
    ref.remove("keys")
    ref.put("cipherHash", FoundationRecoverableCommit.hash(assetCipher))
    val target = policyV3().migrationTarget(sourceValue, input, ref)
    val exactPlain = policyV3().encode(target)
    val candidate = sealExisting(exactPlain)
    val h = FoundationRecoverableCommit.hash(candidate)
    val before = currentFloors()
    val after =
        mapOf(
            "network" to before["network"],
            "debug" to
                FoundationCommitFloor(
                    (before["debug"]?.version ?: 0) + 1,
                    policyV3().digest(target.getJSONObject("debugHead"))),
            "commit" to FoundationCommitFloor((before["commit"]?.version ?: 0) + 1, h))
    val plan =
        JSONObject()
            .put("formatVersion", 1)
            .put("purpose", "session-v3-network-legacy-migration")
            .put("transactionId", UUID.randomUUID().toString())
            .put("sessionTransactionId", UUID.randomUUID().toString())
            .put("installation", installation())
            .put("appId", context.packageName)
            .put("domain", "session")
            .put("source", source)
            .put("assetReference", ref)
            .put("assetCandidateCipher", FoundationNetworkLegacyComposite.encode(assetCipher))
            .put("sessionCandidateHash", h)
            .put("sessionCandidateCipher", FoundationNetworkLegacyComposite.encode(candidate))
            .put(
                "sessionFloors",
                JSONArray(
                    listOf("network", "debug", "commit").map { n ->
                      JSONObject()
                          .put("name", n)
                          .put("before", floorJSON(before[n]))
                          .put("after", floorJSON(after[n]))
                    }))
    return plan
  }

  /** Still no IO publication: the returned C raw bytes are fixed once. */
  fun sealCandidateEnrollmentPlanExisting(
      value: JSONObject
  ): FoundationNetworkLegacyComposite.PreparedEnvelope =
      composite().sealPreparedEnvelope(buildMigrationPlanExisting(value))

  /**
   * Read-only gate peek, deliberately not the creating root()/read() path. Ordinary pre-enrollment
   * WAL remains the old loader's responsibility.
   */
  /** Authenticated native existing payload only; no loader recovery or minting. */
  fun candidateEnrollmentPayloadExisting(): JSONObject = rawPayload(attachV3Active())

  /** Decode the exact already-read native ciphertext, avoiding two-read capture races. */
  fun candidateEnrollmentSourcePayload(raw: ByteArray): JSONObject = rawPayload(raw)

  fun candidateEnrollmentInspectLegacyExisting() {
    val directory = File(context.noBackupFilesDir.canonicalFile, "foundation-session-v2")
    val active = File(directory, "state.enc")
    if (active.exists()) {
      requireExistingV3Material()
      val raw = FoundationNetworkLegacyFiles.read(active, LIMIT) ?: error("Session source missing")
      require(rawPayload(raw).getInt("schema") == 2) { "E_SESSION_UNAVAILABLE" }
    }
  }

  fun candidateEnrollmentTemplateFromComposite(
      facts: FoundationNetworkLegacyComposite.PreparedEnvelope
  ): JSONObject {
    candidateEnrollmentValidatePosition(facts, true)
    val template = enrollmentCandidate(facts.plan())
    template
        .getJSONObject("networkHead")
        .getJSONObject("references")
        .put("legacyNegative", JSONObject.NULL)
    template
        .getJSONObject("lifecycle")
        .getJSONObject("migration")
        .put("legacyNetworkAsset", JSONObject.NULL)
    return candidateEnrollmentPreflightTemplate(template)
  }

  /**
   * Native enrollment adapters: existing-only, no attach/public bump, recovery or key creation.
   * Caller holds Boot->Session; provider lock is acquired last.
   */
  fun candidateEnrollmentRootExisting(): File {
    // Only Context's existing OS base may resolve its Android system alias.
    // Private children and all downstream guards remain strict/no-follow.
    val trusted = FoundationCandidateTrustedOsBaseV1(context)
    val base = trusted.capture()
    val candidate = File(trusted.path, "foundation-session-v2")
    var observed: android.system.StructStat? = null
    var observedAbsent = false
    fun current(): android.system.StructStat? =
        try {
          android.system.Os.lstat(candidate.path)
        } catch (e: android.system.ErrnoException) {
          if (e.errno == android.system.OsConstants.ENOENT) null else throw e
        }
    fun same(a: android.system.StructStat, b: android.system.StructStat) =
        a.st_dev == b.st_dev &&
            a.st_ino == b.st_ino &&
            a.st_uid == b.st_uid &&
            a.st_gid == b.st_gid &&
            a.st_mode == b.st_mode
    try {
      val before = current()
      observed = before
      observedAbsent = before == null
      require(
          before != null &&
              android.system.OsConstants.S_ISDIR(before.st_mode) &&
              !android.system.OsConstants.S_ISLNK(before.st_mode) &&
              before.st_uid == android.system.Os.getuid() &&
              (before.st_mode and 4095) == 448) {
            "Existing private Session directory required"
          }
      require(candidate.canonicalFile == candidate.absoluteFile)
      requireExistingV3Material() // load-only marker/key existence, not source authorization
      trusted.check(base)
      require(current()?.let { same(before, it) } == true) { "Existing Session directory changed" }
      return candidate
    } finally {
      trusted.check(base)
      val after = current()
      if (observedAbsent) require(after == null) { "Absent Session directory changed" }
      observed?.let {
        require(after != null && same(it, after)) { "Existing Session directory changed" }
      }
      trusted.check(base)
    }
  }

  fun candidateEnrollmentInstallationExisting(): String {
    requireExistingV3Material()
    return installation()
  }

  fun candidateEnrollmentEngineExisting(): FoundationNetworkLegacyComposite {
    requireExistingV3Material()
    return composite()
  }

  fun candidateEnrollmentCryptExisting(
      aad: ByteArray,
      raw: ByteArray,
      encrypt: Boolean
  ): ByteArray {
    requireExistingV3Material()
    return compositeCrypt(aad, raw, encrypt)
  }

  fun candidateEnrollmentPreflightTemplate(value: JSONObject): JSONObject {
    // Pure validation before app-fixed discovery: input installation is only a
    // parsing scope, never trusted as the actual native installation.
    val scope = value.getJSONObject("state").getJSONObject("fence").getString("installation")
    val policy = FoundationSessionPersistenceV3(context.packageName, scope)
    val raw = policy.encode(value)
    val decoded = FoundationSessionPayloadCodecV3.decode(raw, context.packageName, scope)
    policy.migrationPreflight(decoded)
    require(policy.reference(decoded) == null)
    return decoded
  }

  /** Reject semantically invalid original requests before old recovery. */
  fun candidateEnrollmentPreflightSource(value: JSONObject) {
    requireExistingV3Material()
    val input = candidateEnrollmentPreflightTemplate(value)
    require(
        input.getJSONObject("state").getJSONObject("fence").getString("installation") ==
            installation())
    val raw =
        FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT)
            ?: error("Enrollment initial source missing")
    policyV3().migrationFacts(rawPayload(raw), input)
  }

  private fun enrollmentCipher(encoded: String): ByteArray {
    val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    val out = java.io.ByteArrayOutputStream()
    var i = 0
    require(encoded.length % 4 == 0 && encoded.length <= ((LIMIT + 2) / 3) * 4)
    while (i < encoded.length) {
      val a = alphabet.indexOf(encoded[i++])
      val b = alphabet.indexOf(encoded[i++])
      val c = alphabet.indexOf(encoded[i++])
      val d = alphabet.indexOf(encoded[i++])
      require(a >= 0 && b >= 0)
      out.write((a shl 2) or (b ushr 4))
      if (c >= 0) out.write((b shl 4) or (c ushr 2))
      if (d >= 0) {
        require(c >= 0)
        out.write((c shl 6) or d)
      }
    }
    val cipher = out.toByteArray()
    require(cipher.size in 29..LIMIT && FoundationNetworkLegacyComposite.encode(cipher) == encoded)
    return cipher
  }

  /** Read-only native candidate extraction for the P source-authentication witness. */
  fun candidateEnrollmentAuthenticationPayload(
      facts: FoundationNetworkLegacyComposite.PreparedEnvelope
  ): JSONObject = enrollmentCandidate(facts.plan())

  private fun enrollmentCandidate(plan: JSONObject): JSONObject {
    val cipher = enrollmentCipher(plan.getString("sessionCandidateCipher"))
    require(FoundationRecoverableCommit.hash(cipher) == plan.getString("sessionCandidateHash"))
    return rawPayload(cipher)
  }

  fun candidateEnrollmentValidateTemplate(
      facts: FoundationNetworkLegacyComposite.PreparedEnvelope,
      value: JSONObject
  ) {
    val validated = candidateEnrollmentPreflightTemplate(value)
    candidateEnrollmentValidatePosition(facts, true)
    val active =
        FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT)
            ?: error("Enrollment source missing")
    val expected =
        policyV3()
            .migrationTarget(
                rawPayload(active), validated, facts.plan().getJSONObject("assetReference"))
    require(policyV3().same(enrollmentCandidate(facts.plan()), expected)) {
      "Enrollment exact template changed"
    }
  }

  fun candidateEnrollmentValidatePosition(
      facts: FoundationNetworkLegacyComposite.PreparedEnvelope,
      sourceOnly: Boolean
  ) {
    requireExistingV3Material()
    composite().inspectEnrollmentPosition(facts.rawBytes())
    val plan = facts.plan()
    val source = plan.getJSONObject("source")
    val active =
        FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT)
            ?: error("Enrollment source missing")
    val hash = FoundationRecoverableCommit.hash(active)
    val target = enrollmentCandidate(plan)
    if (hash == source.getString("sourceSessionCipherHash")) {
      val old = rawPayload(active)
      require(
          old.getInt("schema") == 2 &&
              !old.isNull("debugRegistry") &&
              old.isNull("pending") &&
              old.getJSONObject("state").getString("phase") in
                  setOf("anonymous", "authenticated") &&
              !old.getJSONObject("state").getBoolean("cleanupPending"))
      val witness =
          composite()
              .verifyAssetWitness(
                  plan.getJSONObject("assetReference"),
                  enrollmentCipher(plan.getString("assetCandidateCipher")))
              .getJSONArray("keys")
      require(
          retirementRows(old.getJSONArray("networkRetirements")) ==
              (0 until witness.length()).map { witness.getString(it) })
      val input = JSONObject(target.toString())
      input
          .getJSONObject("networkHead")
          .getJSONObject("references")
          .put("legacyNegative", JSONObject.NULL)
      policyV3().migrationFacts(old, input)
      if (sourceOnly) {
        require(
            !file("commit.prepare").exists() &&
                !File(root, "network-legacy-v3/outer.prepare").exists())
        for (n in listOf("network", "debug", "commit")) require(
            policyV3().same(source.getJSONObject("sourceFloors").get(n), floorJSON(commitFloor(n))))
        decode(active)
      }
    } else {
      require(!sourceOnly && hash == facts.sessionCandidateCipherHash)
      decode(active)
    }
  }

  fun candidateEnrollmentValidateStableFinal(intent: JSONObject, binding: JSONObject) {
    requireExistingV3Material()
    require(
        !file("commit.prepare").exists() ||
            File(root, "network-legacy-v3/outer.prepare").exists()) {
          "FINAL orphan inner"
        }
    val raw =
        FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT) ?: error("FINAL active missing")
    val value = decode(raw)
    require(value.getInt("schema") == 3)
    val ref = policyV3().reference(value) ?: error("FINAL asset missing")
    val source = intent.getJSONObject("source")
    require(
        ref.getString("sourceSessionCipherHash") == source.getString("sessionCipherHash") &&
            policyV3().same(ref.getJSONObject("sourceFloors"), source.getJSONObject("fullFloors")))
    physicalAsset(ref)
    val floors = currentFloors()
    val old = source.getJSONObject("fullFloors")
    require(policyV3().same(floorJSON(floors["network"]), old.get("network")))
    val beforeDebug = if (old.isNull("debug")) 0L else old.getJSONObject("debug").getLong("version")
    require(floors["debug"] != null && floors["debug"]!!.version >= beforeDebug + 1)
    val beforeCommit =
        if (old.isNull("commit")) 0L else old.getJSONObject("commit").getLong("version")
    val actual = floors["commit"] ?: error("FINAL whole binding missing")
    require(actual.version >= beforeCommit + 1)
    if (actual.version == beforeCommit + 1)
        require(
            actual.digest == binding.getString("sessionCandidateCipherHash") &&
                FoundationRecoverableCommit.hash(raw) ==
                    binding.getString("sessionCandidateCipherHash")) {
              "FINAL initial target changed"
            }
    // Later valid native metadata successors have fresh whole/debug floors;
    // protected FINAL remains tied to the immutable initial P/R target.
  }

  /** Typed native attach adapters: no ordinary route/recovery or key creation. */
  fun candidateEnrollmentEnvironmentExisting(): String {
    requireExistingV3Material()
    return rawPayload(
            FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT)
                ?: error("Existing source missing"))
        .getJSONObject("state")
        .getJSONObject("fence")
        .getString("environment")
  }

  /** Authenticated existing source discriminator only; never recovers or mints. */
  fun usesSchema3ReadOnly(): Boolean {
    val active = FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT)
    if (active == null) {
      require(!file("installation.id").exists() && !hasKey()) { "E_SESSION_UNAVAILABLE" }
      return false
    }
    requireExistingV3Material()
    val schema3 = rawPayload(active).getInt("schema") == 3
    val enrolled = FoundationCandidateEnrollmentGateV1.hasSchema3(context, this)
    return schema3 || enrolled
  }

  fun attachV3Active(): ByteArray {
    requireExistingV3Material()
    return FoundationNetworkLegacyFiles.read(file("state.enc"), LIMIT)
        ?: error("Attach source missing")
  }

  fun attachV3NetworkLegacyRetired(value: JSONObject, identity: JSONObject): Boolean {
    val ref = policyV3().reference(value) ?: error("E_SESSION_UNAVAILABLE")
    val legacy = physicalAsset(ref).getJSONArray("keys")
    val key = FoundationDebugIdentityRegistry.key(identity)
    return (0 until legacy.length()).any { legacy.getString(it) == key }
  }

  fun attachV3Payload(raw: ByteArray): JSONObject =
      rawPayload(raw).also { require(it.getInt("schema") == 3) }

  fun attachV3Floors(): JSONObject =
      JSONObject().put("platform", "android").also { v ->
        currentFloors().forEach { (n, f) -> v.put(n, floorJSON(f)) }
      }

  fun attachV3Seal(value: JSONObject): ByteArray =
      timed(DiagnosticPhase.SOURCE_SEAL) {
        requireExistingV3Material()
        return@timed sealExisting(policyV3().encode(value))
      }

  fun attachV3Validate(raw: ByteArray, floors: JSONObject) {
    val rows =
        listOf("network", "debug", "commit").associateWith { n ->
          if (floors.isNull(n)) null
          else
              floors.getJSONObject(n).let {
                FoundationCommitFloor(it.getLong("version"), it.getString("digest"))
              }
        }
    candidateBinding(raw, rows)
  }

  fun attachV3Inner(raw: ByteArray): JSONObject =
      composite().strictPrivateJSON(crypt(raw, false, "metadata-prepare-v1"), 2 * LIMIT)

  fun attachV3Wal(
      atomicBudget: (String, Int) -> Unit = { _, _ -> },
      nativeCut: (String) -> Unit = {}
  ): FoundationRecoverableCommit {
    requireExistingV3Material()
    return wal(true, atomicBudget, nativeCut)
  }

  private fun commitFloorPrefix(name: String) =
      when (name) {
        "network" -> networkFloorPrefix()
        "debug" -> debugFloorPrefix()
        "commit" -> "foundation.commit.session.${context.packageName}.${installation()}."
        else -> error("Commit floor name")
      }

  private fun commitFloor(name: String): FoundationCommitFloor? {
    val prefix = commitFloorPrefix(name)
    val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val rows =
        keys
            .aliases()
            .asSequence()
            .toList()
            .filter { it.startsWith(prefix) }
            .map { alias ->
              val m =
                  Regex("([1-9][0-9]{0,15})\\.([a-f0-9]{64})")
                      .matchEntire(alias.removePrefix(prefix)) ?: error("Commit anchor format")
              val version = m.groupValues[1].toLong()
              require(version <= MAX && keys.getKey(alias, null) is SecretKey)
              FoundationCommitFloor(version, m.groupValues[2])
            }
    require(rows.map { it.version }.distinct().size == rows.size)
    return rows.maxByOrNull { it.version }
  }

  private fun wal(
      existingOnly: Boolean = false,
      atomicBudget: (String, Int) -> Unit = { _, _ -> },
      nativeCut: (String) -> Unit = {}
  ): FoundationRecoverableCommit =
      FoundationRecoverableCommit(
          root,
          "state.enc",
          "session",
          context.packageName,
          installation(),
          LIMIT,
          listOf("network", "debug", "commit"),
          object : FoundationCommitAnchors {
            override fun current(name: String) = commitFloor(name)

            override fun advance(name: String, target: FoundationCommitFloor) {
              val alias = commitFloorPrefix(name) + target.version + "." + target.digest
              val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
              require(!keys.containsAlias(alias))
              KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore")
                  .apply {
                    init(
                        KeyGenParameterSpec.Builder(
                                alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                            .setDigests(KeyProperties.DIGEST_SHA256)
                            .build())
                  }
                  .generateKey()
            }

            override fun prune(name: String) {
              val current = commitFloor(name) ?: return
              val prefix = commitFloorPrefix(name)
              val keep = prefix + current.version + "." + current.digest
              val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
              keys
                  .aliases()
                  .asSequence()
                  .toList()
                  .filter { it.startsWith(prefix) && it != keep }
                  .forEach { keys.deleteEntry(it) }
            }
          },
          {
            if (existingOnly) sealExisting(it, "metadata-prepare-v1")
            else crypt(it, true, "metadata-prepare-v1")
          },
          { crypt(it, false, "metadata-prepare-v1") },
          { dir ->
            val fd =
                android.system.Os.open(
                    dir.absolutePath,
                    android.system.OsConstants.O_RDONLY or android.system.OsConstants.O_NOFOLLOW,
                    0)
            try {
              android.system.Os.fsync(fd)
            } finally {
              android.system.Os.close(fd)
            }
          },
          { candidate, floors ->
            candidateBinding(candidate, floors)
          },
          FoundationCommitAndroidFiles::isSymbolicLink,
          FoundationCommitAndroidFiles::replace,
          cut = nativeCut,
          beforeAtomicWrite = atomicBudget)

  fun read(boot: String, realm: String, environment: String): JSONObject {
    FoundationCandidateEnrollmentGateV1.beforeLegacyAccess(context)
    val installation = installation()
    routePersistence()
    val target = file("state.enc")
    if (!target.exists()) {
      require(!hasKey() && createdMaterial) { "Missing session ledger" }
      expectedCipherHash = null
      return JSONObject()
          .put("schema", 2)
          .put("state", publicState(installation, boot, realm, environment))
          .put("credentials", JSONObject.NULL)
          .put("pending", JSONObject.NULL)
          .put("receipts", JSONArray())
    }
    require(target.isFile && target.length() in 29..LIMIT.toLong())
    val raw = target.readBytes()
    val value = decode(raw)
    require(value.getInt("schema") == 2) { "E_LIFECYCLE_V3_REQUIRED" }
    expectedCipherHash = FoundationRecoverableCommit.hash(raw)
    return value
  }

  fun write(value: JSONObject) {
    FoundationCandidateEnrollmentGateV1.beforeLegacyAccess(context)
    require(value.getInt("schema") == 2) { "E_LIFECYCLE_V3_REQUIRED" }
    validate(value, false, false)
    val existing = file("state.enc")
    if (existing.exists())
        require(
            rawPayload(
                    FoundationNetworkLegacyFiles.read(existing, LIMIT)
                        ?: error("Session active missing"))
                .getInt("schema") == 2) {
              "Session downgrade forbidden"
            }
    routePersistence()
    val transaction = wal()
    // A legacy floor ahead of its cipher has no authenticated candidate to recover.
    // Never use an in-memory caller object to manufacture that missing candidate.
    val active = file("state.enc")
    if (active.exists()) {
      require(active.isFile && active.length() in 29..LIMIT.toLong())
      decode(active.readBytes())
    } else
        require(
            commitFloor("network") == null &&
                commitFloor("debug") == null &&
                commitFloor("commit") == null)
    validate(value, false, false)
    val raw = value.toString().toByteArray(Charsets.UTF_8)
    require(raw.size <= LIMIT - 29)
    // Existing floors remain separate; only their authenticated exact successor is advanced.
    val beforeNetwork = commitFloor("network")
    val digestNetwork = retirementDigest(value.getJSONArray("networkRetirements"))
    val afterNetwork =
        if (beforeNetwork?.digest == digestNetwork ||
            beforeNetwork == null && value.getJSONArray("networkRetirements").length() == 0)
            beforeNetwork
        else FoundationCommitFloor((beforeNetwork?.version ?: 0) + 1, digestNetwork)
    val registry = value.get("debugRegistry")
    val beforeDebug = commitFloor("debug")
    val afterDebug =
        if (registry == JSONObject.NULL) {
          require(beforeDebug == null)
          null
        } else {
          val d = FoundationDebugIdentityRegistry.digest(registry)
          if (beforeDebug?.digest == d) beforeDebug
          else FoundationCommitFloor((beforeDebug?.version ?: 0) + 1, d)
        }
    val candidate = crypt(raw, true)
    transaction.commit(
        candidate, expectedCipherHash, mapOf("network" to afterNetwork, "debug" to afterDebug))
    expectedCipherHash = FoundationRecoverableCommit.hash(candidate)
    createdMaterial = false
  }

  fun safeInteger(value: Any): Long {
    require(
        value is Number &&
            value.toDouble().isFinite() &&
            value.toDouble() % 1.0 == 0.0 &&
            value.toDouble() >= 0 &&
            value.toDouble() <= MAX.toDouble())
    return value.toLong()
  }

  fun environment(value: String) {
    require(
        value in
            (if (FoundationSessionHost.configuration().internalHost)
                setOf("development", "staging", "production")
            else setOf("production"))) {
          "Environment not compiled for host"
        }
  }

  private fun exact(value: JSONObject, fields: Set<String>) {
    require(value.keys().asSequence().toSet() == fields)
  }

  fun validFence(f: JSONObject) {
    exact(f, setOf("installation", "bootId", "realmId", "environment", "generation", "revision"))
    for (k in listOf("installation", "bootId", "realmId", "environment")) {
      require(f.get(k) is String)
      id(f.getString(k))
    }
    environment(f.getString("environment"))
    safeInteger(f.get("generation"))
    safeInteger(f.get("revision"))
  }

  private fun validPublic(s: JSONObject) {
    exact(s, setOf("fence", "accountId", "phase", "cleanupPending", "expiresAt"))
    validFence(s.getJSONObject("fence"))
    require(s.get("cleanupPending") is Boolean)
    val phase = s.getString("phase")
    require(phase in setOf("anonymous", "authenticated", "transitioning", "blocked"))
    if (phase == "authenticated") {
      id(s.getString("accountId"))
      require(!s.getBoolean("cleanupPending"))
      safeInteger(s.get("expiresAt"))
    } else {
      require(s.isNull("accountId") && s.isNull("expiresAt"))
      if (phase == "anonymous") require(!s.getBoolean("cleanupPending"))
    }
  }

  // A separate Keystore floor binds the complete durable retirement set. Restoring an older
  // valid session ciphertext cannot resurrect a retired identity. Floor-first failures block.
  private fun networkFloorPrefix() =
      "foundation.session.network.retired.${context.packageName}.${installation()}."

  private fun networkFloor(): Pair<Long, String>? {
    val prefix = networkFloorPrefix()
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val values =
        store
            .aliases()
            .asSequence()
            .toList()
            .filter { it.startsWith(prefix) }
            .map { alias ->
              val match =
                  Regex("([1-9][0-9]{0,15})\\.([a-f0-9]{64})")
                      .matchEntire(alias.removePrefix(prefix))
                      ?: error("Invalid network retirement floor")
              val version = match.groupValues[1].toLong()
              require(version <= MAX && store.getKey(alias, null) is SecretKey)
              version to match.groupValues[2]
            }
    require(values.map { it.first }.toSet().size == values.size)
    return values.maxByOrNull { it.first }
  }

  private fun retirementRows(rows: JSONArray) = (0 until rows.length()).map { rows.getString(it) }

  private fun retirementDigest(rows: JSONArray) =
      FoundationNetworkFenceGuard.retirementDigest(retirementRows(rows))

  private fun verifyNetworkFloor(rows: JSONArray) {
    val floor = networkFloor()
    FoundationNetworkFenceGuard.verifyRetirementFloor(retirementRows(rows), floor?.second)
  }

  fun preflightNetworkRetirement(value: JSONObject) {
    require(value.toString().toByteArray(Charsets.UTF_8).size <= LIMIT - 29) {
      "Network retirement storage capacity"
    }
  }

  private fun debugFloorPrefix() =
      "foundation.session.debug.registry.${context.packageName}.${installation()}."

  private fun debugFloor(): Pair<Long, String>? {
    val prefix = debugFloorPrefix()
    val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val rows =
        keys
            .aliases()
            .asSequence()
            .toList()
            .filter { it.startsWith(prefix) }
            .map { alias ->
              val match =
                  Regex("([1-9][0-9]{0,15})\\.([a-f0-9]{64})")
                      .matchEntire(alias.removePrefix(prefix))
                      ?: error("Invalid debug identity floor")
              val version = match.groupValues[1].toLong()
              require(version <= MAX && keys.getKey(alias, null) is SecretKey)
              version to match.groupValues[2]
            }
    require(rows.map { it.first }.toSet().size == rows.size)
    return rows.maxByOrNull { it.first }
  }

  private fun verifyDebugFloor(raw: Any) {
    val floor = debugFloor()
    require(
        if (floor == null) raw == JSONObject.NULL
        else
            raw != JSONObject.NULL && floor.second == FoundationDebugIdentityRegistry.digest(raw)) {
          "Debug identity floor mismatch"
        }
  }

  fun writeDebug(value: JSONObject) = write(value)

  private fun validate(
      value: JSONObject,
      verifyDebug: Boolean = true,
      verifyNetwork: Boolean = true
  ) {
    if (!value.has("debugRegistry")) value.put("debugRegistry", JSONObject.NULL)
    FoundationDebugIdentityRegistry.validate(value.get("debugRegistry"))
    if (verifyDebug) verifyDebugFloor(value.get("debugRegistry"))
    if (!value.has("networkRetirements")) value.put("networkRetirements", JSONArray())
    exact(
        value,
        setOf(
            "schema",
            "state",
            "credentials",
            "pending",
            "receipts",
            "networkRetirements",
            "debugRegistry"))
    val retired = value.getJSONArray("networkRetirements")
    val retiredKeys = mutableSetOf<String>()
    require(retired.length() <= 12000)
    for (i in 0 until retired.length()) {
      val key = retired.get(i)
      require(key is String && key.matches(Regex("[a-f0-9]{64}")) && retiredKeys.add(key))
    }
    if (verifyNetwork) verifyNetworkFloor(retired)
    require(safeInteger(value.get("schema")) == 2L)
    val s = value.getJSONObject("state")
    validPublic(s)
    val phase = s.getString("phase")
    if (phase == "authenticated") {
      val c = value.getJSONObject("credentials")
      credentials(c, false)
      require(c.getLong("expiresAt") == s.getLong("expiresAt"))
    } else require(value.isNull("credentials"))
    if (!value.isNull("pending")) {
      val p = value.getJSONObject("pending")
      val kind = p.getString("kind")
      id(p.getString("ticket"))
      id(p.getString("ownerBoot"))
      id(p.getString("ownerRealm"))
      if (kind == "transition") {
        exact(
            p,
            setOf(
                "kind",
                "ticket",
                "ownerBoot",
                "ownerRealm",
                "cleanupPrevious",
                "acknowledged",
                "intent"))
        require(p.getString("intent") in setOf("restore", "switch", "logout", "expire", "revoke"))
        validPublic(p.getJSONObject("cleanupPrevious"))
        require(
            p.get("acknowledged") is Boolean &&
                phase in setOf("transitioning", "blocked") &&
                s.getBoolean("cleanupPending") == !p.getBoolean("acknowledged"))
      } else {
        require(kind == "refresh" && phase == "authenticated")
        exact(p, setOf("kind", "ticket", "ownerBoot", "ownerRealm", "deadline"))
        safeInteger(p.get("deadline"))
      }
    } else require(phase in setOf("anonymous", "authenticated"))
    val receipts = value.getJSONArray("receipts")
    require(receipts.length() <= 256)
    val ids = mutableSetOf<String>()
    for (i in 0 until receipts.length()) {
      val item = receipts.getJSONObject(i)
      require(
          item.keys().asSequence().toSet().let {
            it == setOf("requestHash", "receipt") ||
                it == setOf("requestHash", "receipt", "cleanupPrevious")
          })
      require(item.getString("requestHash").matches(Regex("[a-f0-9]{64}")))
      if (item.has("cleanupPrevious")) validPublic(item.getJSONObject("cleanupPrevious"))
      val r = item.getJSONObject("receipt")
      exact(r, setOf("operationId", "status", "code", "state", "ticket"))
      id(r.getString("operationId"))
      require(ids.add(r.getString("operationId")))
      require(
          r.getString("status") in setOf("committed", "rejected") &&
              r.getString("code") in
                  setOf(
                      "OK",
                      "STALE_FENCE",
                      "STORAGE_UNAVAILABLE",
                      "CLEANUP_REQUIRED",
                      "EXPIRED",
                      "CANCELLED"))
      require((r.getString("status") == "committed") == (r.getString("code") == "OK"))
      validPublic(r.getJSONObject("state"))
      if (!r.isNull("ticket")) id(r.getString("ticket"))
    }
  }

  private fun publicState(i: String, b: String, r: String, e: String) =
      JSONObject()
          .put(
              "fence",
              JSONObject()
                  .put("installation", i)
                  .put("bootId", b)
                  .put("realmId", r)
                  .put("environment", e)
                  .put("generation", 0)
                  .put("revision", 0))
          .put("accountId", JSONObject.NULL)
          .put("phase", "anonymous")
          .put("cleanupPending", false)
          .put("expiresAt", JSONObject.NULL)

  fun id(value: String) {
    require(value.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")))
  }

  fun credentials(value: JSONObject, future: Boolean) {
    require(
        value.keys().asSequence().toSet().let {
          it == setOf("accessToken", "expiresAt") ||
              it == setOf("accessToken", "refreshToken", "expiresAt")
        })
    for (k in listOf("accessToken", "refreshToken")) if (value.has(k)) {
      require(value.get(k) is String)
      require(value.getString(k).matches(Regex("[\\x21-\\x7e]{1,16384}")))
    }
    val numeric = value.get("expiresAt")
    require(numeric is Number && numeric.toDouble().isFinite() && numeric.toDouble() % 1.0 == 0.0)
    val expiry = value.getLong("expiresAt")
    require(expiry in 0..MAX && (!future || expiry > System.currentTimeMillis()))
  }
}

/**
 * Boot -> Session OS lock is also the authority for network dispatch and result publication. The
 * work is only queue/resume or Promise publication; never a blocking network round-trip.
 */
internal object FoundationSessionNetwork {
  private fun map(value: JSONObject): Map<String, Any?> =
      value.keys().asSequence().associateWith { key ->
        when (val v = value.get(key)) {
          JSONObject.NULL -> null
          is JSONObject -> map(v)
          is JSONArray -> (0 until v.length()).map { v.get(it) }
          else -> v
        }
      }

  private fun existing(
      context: Context,
      store: FoundationSessionStore,
      boot: String,
      realm: String,
      environment: String
  ): JSONObject {
    require(File(context.noBackupFilesDir, "foundation-session-v2/state.enc").isFile) {
      "Session not initialized"
    }
    return store.read(boot, realm, environment)
  }

  private fun retired(value: JSONObject): Set<String> {
    val rows = value.getJSONArray("networkRetirements")
    return (0 until rows.length()).map { rows.getString(it) }.toSet()
  }

  fun <T> withFence(
      context: Context,
      identity: Map<String, Any?>,
      fence: Map<String, Any?>,
      authentication: String,
      work: (String?) -> T
  ): T {
    val f = FoundationNetworkFenceGuard.fence(fence)
    val store = FoundationSessionStore(context)
    if (FoundationBootLedger.snapshot(context).getString("bootId") != f["bootId"])
        throw NetworkFenceException("E_STALE_FENCE")
    return FoundationBootLedger.withSessionGate(context, f.getValue("bootId") as String) {
      store.locked {
        val value =
            existing(
                context,
                store,
                f.getValue("bootId") as String,
                f.getValue("realmId") as String,
                f.getValue("environment") as String)
        val authorization =
            FoundationNetworkFenceGuard.authorize(
                identity,
                f,
                authentication,
                map(value.getJSONObject("state")),
                value.optJSONObject("credentials")?.let { map(it) },
                retired(value),
                context.packageName,
                System.currentTimeMillis())
        work(authorization)
      }
    }
  }

  fun <T> retire(context: Context, raw: Map<String, Any?>, work: () -> T): T {
    val identity = FoundationNetworkFenceGuard.identity(raw)
    val store = FoundationSessionStore(context)
    val boot = FoundationBootLedger.snapshot(context).getString("bootId")
    return FoundationBootLedger.withSessionGate(context, boot) {
      store.locked {
        val value =
            existing(
                context, store, boot, "network-cleanup", identity.getValue("environment") as String)
        val key = FoundationNetworkFenceGuard.key(identity)
        val pending = value.optJSONObject("pending")
        val previous =
            pending
                ?.takeIf { it.optString("kind") == "transition" }
                ?.optJSONObject("cleanupPrevious")
        if (FoundationNetworkFenceGuard.retirementIsNew(
            identity,
            map(value.getJSONObject("state")),
            previous?.let { map(it) },
            retired(value),
            context.packageName)) {
          val rows = value.getJSONArray("networkRetirements")
          require(rows.length() < 12000) { "Network retirement capacity" }
          rows.put(key)
          // Preserve the public SessionFence/revision and all session operation receipts.
          store.preflightNetworkRetirement(value)
          store.write(value)
        }
        work()
      }
    }
  }
}

@ReactModule(name = "FoundationSession")
class FoundationSessionModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
  private val store = FoundationSessionStore(context)
  @Volatile private var realm = UUID.randomUUID().toString()
  @Volatile private var closed = false
  @Volatile private var attachedBoot: String? = null
  private val schema3Attempt = FoundationSessionAttachV3.NativeAttempt()

  override fun getName() = "FoundationSession"

  override fun getConstants(): Map<String, Any> =
      mapOf(
          "resourceProtocol" to
              if (FoundationSessionHost.configuration().candidateKeyProviderEnabled) 3 else 2,
          "authenticationMode" to
              FoundationSessionHost.configuration().let {
                if (it.anonymousOnly) "anonymous-only"
                else if (it.authenticationProvider != null) "trusted-provider" else "unconfigured"
              })

  internal fun checkDebugCallerFenceV3(fence: org.foundation.storage.ResourceFenceV3) {
    check(!closed && attachedBoot == fence.bootId && realm == fence.realmId) {
      "E_DEBUG_CALLER_REALM"
    }
  }

  private fun clone(v: JSONObject) = JSONObject(v.toString())

  private fun encode(value: Any?): Any? =
      when (value) {
        null,
        JSONObject.NULL -> null
        is JSONObject -> value.keys().asSequence().associateWith { encode(value.get(it)) }
        is JSONArray -> (0 until value.length()).map { encode(value.get(it)) }
        else -> value
      }

  private fun exact(input: JSONObject, keys: Set<String>) {
    require(input.keys().asSequence().toSet() == keys)
  }

  private fun input(raw: ReadableMap) =
      JSONObject(raw.toHashMap()).also {
        require(it.get("protocolVersion") is Number && it.getDouble("protocolVersion") == 2.0)
      }

  private fun perform(promise: Promise, work: () -> JSONObject): Unit =
      FoundationSessionStore.timed(FoundationSessionStore.DiagnosticPhase.PERFORM) {
        synchronized(this) {
          if (closed) {
            promise.reject("E_DISPOSED", "Session disposed")
            return@timed
          }
          try {
            val result =
                FoundationSessionStore.timed(FoundationSessionStore.DiagnosticPhase.PERFORM_WORK) {
                  work()
                }
            FoundationSessionStore.timed(FoundationSessionStore.DiagnosticPhase.PERFORM_REPLY) {
              promise.resolve(Arguments.makeNativeMap(encode(result) as Map<String, Any?>))
            }
          } catch (_: FoundationCandidateEnrollmentGateV1.BusinessUnavailable) {
            promise.reject("E_SESSION_UNAVAILABLE", "Session v3 business capability unavailable")
          } catch (error: Exception) {
            if (runCatching { FoundationSessionHost.configuration().internalHost }
                .getOrDefault(false)) {
              // Internal native diagnosis only: never Throwable.toString/message,
              // cause strings, request/payload bytes, credentials or file contents.
              val safeCodes =
                  setOf(
                      "E_INVALID_REQUEST",
                      "E_STALE_FENCE",
                      "E_CANDIDATE_MISMATCH",
                      "E_SESSION_UNAVAILABLE",
                      "E_LIFECYCLE_NOT_READY",
                      "E_RECOVERY_REQUIRED",
                      "E_IDENTITY_METADATA_CAPACITY",
                      "E_KEY_ENROLLMENT_BLOCKED",
                      "E_NETWORK_V3_DRAIN_PENDING",
                      "E_STORAGE_V3_REQUIRED",
                      "E_RESOURCE_AUTHORITY_KIND",
                      "E_AUTHENTICATION_PROVIDER_REQUIRED",
                      "E_DEBUG_MIGRATION_REQUIRED")
              val safeCode = error.message?.takeIf { it in safeCodes } ?: "E_SESSION_NATIVE_FAILURE"
              val frames =
                  error.stackTrace.take(20).joinToString("\n") {
                    "${it.className}.${it.methodName}(${it.fileName}:${it.lineNumber})"
                  }
              android.util.Log.e(
                  "FoundationSession", error.javaClass.simpleName + ":" + safeCode + "\n" + frames)
            }
            val code =
                when (error.message) {
                  "E_LIFECYCLE_V3_REQUIRED" -> "E_LIFECYCLE_V3_REQUIRED"
                  "E_LIFECYCLE_NOT_READY" -> "E_LIFECYCLE_NOT_READY"
                  "E_OPERATION_UNKNOWN" -> "E_OPERATION_UNKNOWN"
                  "E_AUTHENTICATION_UNAVAILABLE" -> "E_AUTHENTICATION_UNAVAILABLE"
                  else -> "E_SESSION"
                }
            promise.reject(code, "Native session operation rejected")
          }
        }
      }

  private fun <T> gate(boot: String, work: () -> T): T =
      FoundationSessionStore.timed(FoundationSessionStore.DiagnosticPhase.GATE) {
        store.id(boot)
        FoundationBootLedger.withSessionGate(context, boot) {
          FoundationSessionStore.timed(FoundationSessionStore.DiagnosticPhase.GATE_BOOT_HELD) {
            store.locked {
              FoundationSessionStore.timed(
                  FoundationSessionStore.DiagnosticPhase.GATE_SESSION_HELD) {
                    check(!closed)
                    work()
                  }
            }
          }
        }
      }

  private fun state(v: JSONObject) = v.getJSONObject("state")

  private fun fence(v: JSONObject) = state(v).getJSONObject("fence")

  private fun bump(v: JSONObject, generation: Boolean = false) {
    val f = fence(v)
    require(f.getLong("revision") < FoundationSessionStore.MAX)
    f.put("revision", f.getLong("revision") + 1)
    if (generation) {
      require(f.getLong("generation") < FoundationSessionStore.MAX)
      f.put("generation", f.getLong("generation") + 1)
    }
  }

  private fun receipt(
      operation: String,
      v: JSONObject,
      code: String = "OK",
      ticket: String? = null
  ) =
      JSONObject()
          .put("operationId", operation)
          .put("status", if (code == "OK") "committed" else "rejected")
          .put("code", code)
          .put("state", clone(state(v)))
          .put("ticket", ticket ?: JSONObject.NULL)

  private fun canonical(value: Any?): String =
      when (value) {
        is JSONObject ->
            value.keys().asSequence().sorted().joinToString(",", "{", "}") {
              JSONObject.quote(it) + ":" + canonical(value.get(it))
            }
        is JSONArray ->
            (0 until value.length()).joinToString(",", "[", "]") { canonical(value.get(it)) }
        else -> JSONArray().put(value).toString().let { it.substring(1, it.length - 1) }
      }

  private fun digest(value: JSONObject) =
      MessageDigest.getInstance("SHA-256")
          .digest(canonical(value).toByteArray(Charsets.UTF_8))
          .joinToString("") { "%02x".format(it) }

  private fun tombstone(v: JSONObject, phase: String, pending: Boolean) {
    state(v)
        .put("accountId", JSONObject.NULL)
        .put("expiresAt", JSONObject.NULL)
        .put("phase", phase)
        .put("cleanupPending", pending)
    v.put("credentials", JSONObject.NULL)
  }

  private val lifecycleV3 by lazy { FoundationSessionLifecycleServiceV3(context) }
  private val authenticationTasksV3 =
      mutableSetOf<java.util.concurrent.CompletableFuture<JSONObject>>()

  private fun lifecycleInput(raw: ReadableMap): JSONObject =
      JSONObject(raw.toHashMap()).also {
        require(it.get("protocolVersion") is Number && it.getDouble("protocolVersion") == 3.0)
      }

  private fun lifecycleOwned(request: JSONObject, key: String): JSONObject {
    val f = request.getJSONObject(key)
    check(
        attachedBoot != null &&
            attachedBoot == f.getString("bootId") &&
            realm == f.getString("realmId")) {
          "E_STALE_FENCE"
        }
    return request
  }

  internal val releaseRuntimeV3 by lazy {
    FoundationSessionReleaseRuntimeV3(::checkDebugCallerFenceV3)
  }
  private val releaseFilesV3 by lazy { FoundationSessionReleaseFilesV3(releaseRuntimeV3) }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun evaluateReleaseScriptV3(raw: ReadableMap): Boolean =
      FoundationSessionReleaseScriptV3(context, releaseRuntimeV3).evaluate(lifecycleInput(raw))

  @ReactMethod
  fun openReleaseRuntimeV3(raw: ReadableMap, promise: Promise) =
      perform(promise) {
        val request = lifecycleInput(raw)
        org.foundation.storage.FoundationResourceJsonV3.exact(
            request, setOf("protocolVersion", "current"))
        releaseRuntimeV3.open(ReleaseCurrentV3.parse(request.getJSONObject("current")))
      }

  @ReactMethod
  fun closeReleaseRuntimeV3(raw: ReadableMap, promise: Promise) {
    try {
      val request = lifecycleInput(raw)
      org.foundation.storage.FoundationResourceJsonV3.exact(
          request, setOf("protocolVersion", "runtimeToken"))
      val token = request.getString("runtimeToken")
      releaseRuntimeV3.close(token) { error ->
        if (error != null) promise.reject("E_RELEASE_DRAIN", "Physical release drain failed")
        else
            promise.resolve(
                Arguments.makeNativeMap(
                    mapOf("protocolVersion" to 3, "runtimeToken" to token, "status" to "closed")))
      }
    } catch (e: Exception) {
      promise.reject("E_RELEASE_RUNTIME_CLOSE", "Release runtime drain unavailable")
    }
  }

  @ReactMethod
  fun releaseModuleFileV3(raw: ReadableMap, promise: Promise) =
      perform(promise) {
        releaseFilesV3.file(lifecycleInput(raw))
      }

  @ReactMethod
  fun receiveReleaseTransferV3(raw: ReadableMap, promise: Promise) =
      perform(promise) {
        releaseFilesV3.receive(lifecycleInput(raw))
      }

  @ReactMethod
  fun getLifecycleCapabilitiesV3(raw: ReadableMap, promise: Promise) =
      perform(promise) {
        val request = lifecycleInput(raw)
        exact(request, setOf("protocolVersion"))
        lifecycleV3.capabilities()
      }

  private fun sourceOperation(
      promise: Promise,
      capture: () -> JSONObject,
      work: (JSONObject) -> JSONObject
  ) {
    val request =
        try {
          synchronized(this) {
            check(!closed && authenticationTasksV3.size < 8) { "E_DISPOSED" }
            clone(capture())
          }
        } catch (_: Exception) {
          promise.reject("E_SESSION_UNAVAILABLE", "Native Session source unavailable")
          return
        }
    val task =
        java.util.concurrent.CompletableFuture.supplyAsync {
          check(!closed) { "E_DISPOSED" }
          FoundationSessionStore.timed(FoundationSessionStore.DiagnosticPhase.SOURCE_OPERATION) {
            work(request)
          }
        }
    synchronized(this) { if (closed) task.cancel(false) else authenticationTasksV3.add(task) }
    task.whenComplete { reply, error ->
      synchronized(this) {
        authenticationTasksV3.remove(task)
        if (closed || task.isCancelled) promise.reject("E_DISPOSED", "Session disposed")
        else if (error != null) {
          val cause = error.cause ?: error
          val code =
              cause.message?.takeIf {
                it in
                    setOf(
                        "E_AUTHENTICATION_PROVIDER_REQUIRED",
                        "E_AUTHENTICATION_REJECTED",
                        "E_STALE_FENCE",
                        "E_RECOVERY_REQUIRED",
                        "E_LIFECYCLE_NOT_READY",
                        "E_SESSION_UNAVAILABLE")
              } ?: "E_SESSION_UNAVAILABLE"
          promise.reject(code, "Native Session source rejected")
        } else promise.resolve(Arguments.makeNativeMap(encode(reply) as Map<String, Any?>))
      }
    }
  }

  @ReactMethod
  fun ensureLifecycleV3(raw: ReadableMap, promise: Promise) =
      sourceOperation(
          promise,
          { lifecycleOwned(lifecycleInput(raw), "fence") },
          { request -> lifecycleV3.ensure(request) { closed } })

  @ReactMethod
  fun acknowledgeCleanupV3(raw: ReadableMap, promise: Promise) =
      perform(promise) {
        lifecycleV3.acknowledge(lifecycleOwned(lifecycleInput(raw), "currentFence"))
      }

  @ReactMethod
  fun inspectLifecycleOperationV3(raw: ReadableMap, promise: Promise) =
      perform(promise) {
        val request = lifecycleInput(raw)
        check(attachedBoot == request.getString("bootId")) { "E_STALE_FENCE" }
        lifecycleV3.inspect(request)
      }

  /** Full retained Source3 business result, without changing the V2 inspect wire. */
  @ReactMethod
  fun inspectSessionOperationV3(raw: ReadableMap, promise: Promise) =
      perform(promise) {
        val x = lifecycleInput(raw)
        exact(x, setOf("protocolVersion", "bootId", "environment", "operationId"))
        check(listOf("bootId", "environment", "operationId").all { x.get(it) is String }) {
          "E_INVALID_REQUEST"
        }
        check(FoundationResourceJsonV3.uint(x.get("protocolVersion")) == 3L) { "E_INVALID_REQUEST" }
        val boot = x.getString("bootId")
        val env = x.getString("environment")
        val operation = x.getString("operationId")
        store.id(boot)
        store.id(operation)
        store.environment(env)
        check(attachedBoot == boot) { "E_STALE_FENCE" }
        val result =
            gate(boot) {
              check(FoundationCandidateEnrollmentGateV1.hasSchema3(context, store)) {
                "E_LIFECYCLE_V3_REQUIRED"
              }
              val owner = FoundationSessionAttachV3.forBusiness(context, store)
              owner.recoverPendingExact()
              check(!owner.inspectReadOnly()) { "E_RECOVERY_REQUIRED" }
              val value = store.attachV3Payload(store.attachV3Active())
              val actual = fence(value)
              check(
                  actual.getString("bootId") == boot &&
                      actual.getString("realmId") == realm &&
                      actual.getString("environment") == env) {
                    "E_STALE_FENCE"
                  }
              FoundationSessionBusinessReducerV3(
                      context.packageName, actual.getString("installation"))
                  .inspectSessionOperation(value, operation)
            }
        if (FoundationSessionHost.configuration().internalHost)
            android.util.Log.i(
                "FoundationSession",
                "inspect-session-ready:" + android.os.SystemClock.elapsedRealtime())
        JSONObject()
            .put("protocolVersion", 3)
            .put("operationId", operation)
            .put("status", if (result == null) "unknown" else "recorded")
            .put("result", result ?: JSONObject.NULL)
      }

  @ReactMethod
  fun prepareCandidateV3(raw: ReadableMap, promise: Promise) {
    val task =
        try {
          synchronized(this) {
            check(!closed)
            lifecycleV3.prepare(lifecycleOwned(lifecycleInput(raw), "currentFence"))
          }
        } catch (_: Exception) {
          promise.reject("E_SESSION", "Native candidate rejected")
          return
        }
    synchronized(this) {
      if (closed) task.cancel(false) else authenticationTasksV3.add(task)
    }
    task.whenComplete { result, error ->
      synchronized(this) {
        authenticationTasksV3.remove(task)
        if (closed || task.isCancelled) promise.reject("E_DISPOSED", "Session disposed")
        else if (error != null) {
          val cause = error.cause ?: error
          val code =
              when (cause.message) {
                "E_AUTHENTICATION_UNAVAILABLE" -> "E_AUTHENTICATION_UNAVAILABLE"
                "E_AUTHENTICATION_REJECTED" -> "E_AUTHENTICATION_REJECTED"
                "E_STALE_FENCE" -> "E_STALE_FENCE"
                else -> "E_SESSION"
              }
          promise.reject(code, "Native candidate rejected")
        } else promise.resolve(Arguments.makeNativeMap(encode(result) as Map<String, Any?>))
      }
    }
  }

  @ReactMethod
  fun getCapabilities(raw: ReadableMap, promise: Promise) =
      perform(promise) {
        val x = input(raw)
        exact(x, setOf("protocolVersion"))
        JSONObject()
            .put("protocolVersion", 2)
            .put("atomicFence", true)
            .put("secureTombstone", true)
            .put("operationReceipts", true)
      }

  private fun attachRequest(x: JSONObject): JSONObject {
    val boot = x.getString("bootId")
    val env = x.getString("environment")
    store.environment(env)
    return gate(boot) {
      require(attachedBoot == null) { "Already attached" }
      if (FoundationCandidateEnrollmentGateV1.recoverBeforeAttach(
          context, store, schema3Attempt, boot, env) !=
          FoundationCandidateEnrollmentGateV1.Route.LegacyV2) {
        val owner = FoundationSessionAttachV3.forBusiness(context, store)
        check(!owner.inspectReadOnly()) { "E_RECOVERY_REQUIRED" }
        val value = store.attachV3Payload(store.attachV3Active())
        realm = value.getJSONObject("state").getJSONObject("fence").getString("realmId")
        attachedBoot = boot
        return@gate clone(state(value))
      }
      val v = store.read(boot, realm, env)
      val f = fence(v)
      if (f.getString("bootId") == boot) {
        require(f.getString("realmId") == realm)
      } else {
        f.put("bootId", boot).put("realmId", realm)
        if (v.optJSONObject("pending")?.optString("kind") == "refresh")
            v.put("pending", JSONObject.NULL)
        bump(v)
        store.write(v)
      }
      if (!java.io.File(context.noBackupFilesDir, "foundation-session-v2/state.enc").exists())
          store.write(v)
      attachedBoot = boot
      clone(state(v))
    }
  }

  @ReactMethod
  fun attach(raw: ReadableMap, promise: Promise) {
    if (!lifecycleV3.needsSource2AttachRecovery()) {
      perform(promise) {
        val x = input(raw)
        exact(x, setOf("protocolVersion", "bootId", "environment"))
        require(x.get("bootId") is String && x.get("environment") is String)
        attachRequest(x)
      }
      return
    }
    sourceOperation(
        promise,
        {
          val x = input(raw)
          exact(x, setOf("protocolVersion", "bootId", "environment"))
          require(x.get("bootId") is String && x.get("environment") is String)
          check(attachedBoot == null) { "E_STALE_FENCE" }
          x
        },
        { x ->
          lifecycleV3.recoverSourceBeforeAttach(x.getString("bootId"), x.getString("environment")) {
            closed
          }
          synchronized(this) {
            check(!closed) { "E_DISPOSED" }
            attachRequest(x)
          }
        })
  }

  @ReactMethod
  fun inspect(raw: ReadableMap, promise: Promise) =
      perform(promise) {
        val x = input(raw)
        exact(x, setOf("protocolVersion", "bootId", "environment", "operationId"))
        require(x.get("bootId") is String && x.get("environment") is String)
        val boot = x.getString("bootId")
        val env = x.getString("environment")
        val operation = x.getString("operationId")
        store.id(operation)
        gate(boot) {
          require(attachedBoot == boot)
          if (FoundationCandidateEnrollmentGateV1.hasSchema3(context, store)) {
            val owner = FoundationSessionAttachV3.forBusiness(context, store)
            owner.recoverPendingExact()
            val actual = store.attachV3Payload(store.attachV3Active())
            check(fence(actual).getString("realmId") == realm) { "E_STALE_FENCE" }
            val records = actual.getJSONArray("receipts")
            var found: JSONObject? = null
            for (index in 0 until records.length()) if (records
                .getJSONObject(index)
                .getJSONObject("receipt")
                .getString("operationId") == operation)
                found = clone(records.getJSONObject(index).getJSONObject("receipt"))
            return@gate found ?: error("E_OPERATION_UNKNOWN")
          }
          val v = store.read(boot, realm, env)
          require(fence(v).getString("realmId") == realm)
          val records = v.getJSONArray("receipts")
          var found: JSONObject? = null
          for (i in 0 until records.length()) {
            val item = records.getJSONObject(i)
            if (item.getJSONObject("receipt").getString("operationId") == operation)
                found = clone(item.getJSONObject("receipt"))
          }
          found ?: throw IllegalStateException("Unknown operation")
        }
      }

  @ReactMethod
  fun execute(raw: ReadableMap, promise: Promise) {
    try {
      val request = input(raw)
      if (request.optString("kind") == "commitRefresh") {
        val f = request.getJSONObject("fence")
        val managed =
            synchronized(this) {
              gate(f.getString("bootId")) {
                check(attachedBoot == f.getString("bootId") && realm == f.getString("realmId")) {
                  "E_STALE_FENCE"
                }
                FoundationCandidateEnrollmentGateV1.hasSchema3(context, store)
              }
            }
        if (managed) {
          exact(
              request,
              setOf("protocolVersion", "kind", "operationId", "fence", "ticket", "credentials"))
          val task = lifecycleV3.refresh(request)
          synchronized(this) { if (closed) task.cancel(false) else authenticationTasksV3.add(task) }
          task.whenComplete { result, error ->
            synchronized(this) {
              authenticationTasksV3.remove(task)
              if (closed || task.isCancelled) promise.reject("E_DISPOSED", "Session disposed")
              else if (error != null) {
                val code =
                    when ((error.cause ?: error).message) {
                      "E_AUTHENTICATION_UNAVAILABLE" -> "E_AUTHENTICATION_UNAVAILABLE"
                      "E_AUTHENTICATION_REJECTED" -> "E_AUTHENTICATION_REJECTED"
                      "E_STALE_FENCE" -> "E_STALE_FENCE"
                      else -> "E_SESSION"
                    }
                promise.reject(code, "Native refresh rejected")
              } else promise.resolve(Arguments.makeNativeMap(encode(result) as Map<String, Any?>))
            }
          }
          return
        }
      }
    } catch (_: Exception) {
      promise.reject("E_SESSION", "Native session operation rejected")
      return
    }
    executeSync(raw, promise)
  }

  private fun executeSync(raw: ReadableMap, promise: Promise) =
      perform(promise) {
        val x = input(raw)
        val kind = x.getString("kind")
        if (kind == "begin" && FoundationSessionHost.configuration().internalHost)
            android.util.Log.i(
                "FoundationSession",
                "business-begin-start:" + android.os.SystemClock.elapsedRealtime())
        val fields =
            setOf("protocolVersion", "kind", "operationId", "fence") +
                when (kind) {
                  "begin" -> setOf("intent", "nextEnvironment")
                  "acknowledgeCleanup" -> setOf("ticket", "completed")
                  "commit" -> setOf("ticket", "accountId", "credentials")
                  "beginRefresh" -> emptySet()
                  "commitRefresh" -> setOf("ticket", "credentials")
                  "fail" -> setOf("ticket", "reason")
                  else -> throw IllegalArgumentException()
                }
        exact(x, fields)
        for (field in
            listOf("kind", "operationId", "intent", "nextEnvironment", "ticket", "reason")) if (x
            .has(field))
            require(x.get(field) is String)
        if (x.has("accountId") && !x.isNull("accountId")) require(x.get("accountId") is String)
        val incoming = x.getJSONObject("fence")
        store.validFence(incoming)
        val boot = incoming.getString("bootId")
        val env = incoming.getString("environment")
        val operation = x.getString("operationId")
        store.id(operation)
        val hash = digest(x)
        gate(boot) {
          require(attachedBoot == boot)
          if (FoundationCandidateEnrollmentGateV1.hasSchema3(context, store)) {
            val owner = FoundationSessionAttachV3.forBusiness(context, store)
            owner.recoverPendingExact()
            val actual = store.attachV3Payload(store.attachV3Active())
            check(fence(actual).getString("realmId") == realm) { "E_STALE_FENCE" }
            return@gate when (kind) {
              "begin",
              "fail" ->
                  owner.commitNegative(x).also {
                    if (kind == "begin" && FoundationSessionHost.configuration().internalHost)
                        android.util.Log.i(
                            "FoundationSession",
                            "business-begin-ready:" + android.os.SystemClock.elapsedRealtime())
                  }
              "commit" -> owner.commitCandidate(x)
              "beginRefresh" -> owner.refresh(x)
              "acknowledgeCleanup" -> error("E_LIFECYCLE_V3_REQUIRED")
              else -> error("E_LIFECYCLE_NOT_READY")
            }
          }
          val v = store.read(boot, realm, env)
          require(fence(v).getString("realmId") == realm)
          val records = v.getJSONArray("receipts")
          var cached: JSONObject? = null
          for (i in 0 until records.length()) {
            val r = records.getJSONObject(i)
            if (r.getJSONObject("receipt").getString("operationId") == operation) {
              require(r.getString("requestHash") == hash)
              cached = r
            }
          }
          if (cached != null) {
            val reply = JSONObject().put("receipt", clone(cached!!.getJSONObject("receipt")))
            if (cached!!.has("cleanupPrevious"))
                reply.put("cleanupPrevious", clone(cached!!.getJSONObject("cleanupPrevious")))
            reply
          } else {
            if (records.length() >= 256) records.remove(0)
            val reply = JSONObject()
            var ticket: String? = null
            var code = "OK"
            if (canonical(incoming) != canonical(fence(v))) code = "STALE_FENCE"
            else {
              when (kind) {
                "begin" -> {
                  val intent = x.getString("intent")
                  require(intent in setOf("restore", "switch", "logout", "expire", "revoke"))
                  val next = x.getString("nextEnvironment")
                  store.environment(next)
                  require(next == fence(v).getString("environment")) {
                    "Environment switch requires separate transaction"
                  }
                  val old = state(v)
                  val pending = v.optJSONObject("pending")
                  val previous =
                      if (pending?.has("cleanupPrevious") == true)
                          clone(pending.getJSONObject("cleanupPrevious"))
                      else clone(old)
                  val candidate =
                      if (intent == "restore" &&
                          next == fence(v).getString("environment") &&
                          old.getString("phase") == "authenticated" &&
                          !v.isNull("credentials"))
                          JSONObject()
                              .put("accountId", old.getString("accountId"))
                              .put("credentials", clone(v.getJSONObject("credentials")))
                      else null
                  bump(v, true)
                  fence(v).put("environment", next)
                  ticket = UUID.randomUUID().toString()
                  tombstone(v, "transitioning", true)
                  v.put(
                      "pending",
                      JSONObject()
                          .put("ticket", ticket)
                          .put("kind", "transition")
                          .put("ownerBoot", boot)
                          .put("ownerRealm", realm)
                          .put("cleanupPrevious", previous)
                          .put("acknowledged", false)
                          .put("intent", intent))
                  reply.put("cleanupPrevious", previous)
                  if (candidate != null) reply.put("restoreCandidate", candidate)
                }
                "acknowledgeCleanup" -> {
                  val p = v.getJSONObject("pending")
                  require(p.getString("ownerBoot") == boot && p.getString("ownerRealm") == realm)
                  require(
                      p.getString("kind") == "transition" &&
                          p.getString("ticket") == x.getString("ticket"))
                  val completed = x.getJSONArray("completed")
                  require(
                      completed.length() == 5 &&
                          (0 until completed.length()).map { completed.getString(it) }.toSet() ==
                              setOf("network", "query", "images", "debug", "storage"))
                  bump(v)
                  p.put("acknowledged", true)
                  state(v).put("cleanupPending", false)
                  ticket = p.getString("ticket")
                }
                "commit" -> {
                  val p = v.getJSONObject("pending")
                  require(p.getString("ownerBoot") == boot && p.getString("ownerRealm") == realm)
                  require(
                      p.getString("kind") == "transition" &&
                          p.getString("ticket") == x.getString("ticket"))
                  if (!p.getBoolean("acknowledged") || state(v).getBoolean("cleanupPending"))
                      code = "CLEANUP_REQUIRED"
                  else {
                    val credentials = x.optJSONObject("credentials")
                    if (p.getString("intent") in setOf("logout", "expire", "revoke"))
                        require(credentials == null && x.isNull("accountId"))
                    require(x.isNull("accountId") == (credentials == null))
                    if (credentials != null) {
                      store.id(x.getString("accountId"))
                      store.credentials(credentials, true)
                    }
                    bump(v)
                    if (credentials == null) tombstone(v, "anonymous", false)
                    else {
                      state(v)
                          .put("accountId", x.getString("accountId"))
                          .put("expiresAt", credentials.getLong("expiresAt"))
                          .put("phase", "authenticated")
                          .put("cleanupPending", false)
                      v.put("credentials", clone(credentials))
                    }
                    v.put("pending", JSONObject.NULL)
                  }
                }
                "beginRefresh" -> {
                  require(v.isNull("pending") && state(v).getString("phase") == "authenticated")
                  if (state(v).getLong("expiresAt") <= System.currentTimeMillis()) code = "EXPIRED"
                  else {
                    bump(v)
                    ticket = UUID.randomUUID().toString()
                    v.put(
                        "pending",
                        JSONObject()
                            .put("kind", "refresh")
                            .put("ownerBoot", boot)
                            .put("ownerRealm", realm)
                            .put("ticket", ticket)
                            .put("deadline", android.os.SystemClock.elapsedRealtime() + 60000))
                  }
                }
                "commitRefresh" -> {
                  val p = v.getJSONObject("pending")
                  require(p.getString("ownerBoot") == boot && p.getString("ownerRealm") == realm)
                  require(
                      p.getString("kind") == "refresh" &&
                          p.getString("ticket") == x.getString("ticket") &&
                          state(v).getString("phase") == "authenticated")
                  require(p.getLong("deadline") > android.os.SystemClock.elapsedRealtime()) {
                    "Expired refresh ticket"
                  }
                  val credentials = x.getJSONObject("credentials")
                  store.credentials(credentials, true)
                  bump(v)
                  v.put("credentials", clone(credentials))
                  state(v).put("expiresAt", credentials.getLong("expiresAt"))
                  v.put("pending", JSONObject.NULL)
                }
                "fail" -> {
                  val p = v.getJSONObject("pending")
                  require(p.getString("ownerBoot") == boot && p.getString("ownerRealm") == realm)
                  require(p.getString("ticket") == x.getString("ticket"))
                  require(
                      x.getString("reason") in
                          setOf("authentication", "cleanup", "cancelled", "expired"))
                  val previous =
                      if (p.has("cleanupPrevious")) clone(p.getJSONObject("cleanupPrevious"))
                      else clone(state(v))
                  bump(v, true)
                  tombstone(v, "blocked", true)
                  v.put(
                      "pending",
                      JSONObject()
                          .put("kind", "transition")
                          .put("ownerBoot", boot)
                          .put("ownerRealm", realm)
                          .put("ticket", p.getString("ticket"))
                          .put("cleanupPrevious", previous)
                          .put("acknowledged", false)
                          .put("intent", "revoke"))
                }
              }
            }
            if (code == "OK" && !v.isNull("debugRegistry")) {
              val registry = v.getJSONObject("debugRegistry")
              if (kind == "begin" || kind == "fail")
                  FoundationDebugIdentityRegistry.transition(
                      registry,
                      state(v),
                      v.optJSONObject("pending"),
                      kind,
                      System.currentTimeMillis())
              if (kind == "commit")
                  FoundationDebugIdentityRegistry.committed(registry, state(v), context.packageName)
            }
            val result = receipt(operation, v, code, ticket)
            val record = JSONObject().put("requestHash", hash).put("receipt", result)
            if (reply.has("cleanupPrevious"))
                record.put("cleanupPrevious", clone(reply.getJSONObject("cleanupPrevious")))
            records.put(record)
            store.writeDebug(v)
            reply.put("receipt", result)
          }
        }
      }

  @Synchronized
  override fun invalidate() {
    closed = true
    releaseRuntimeV3.invalidate()
    for (task in authenticationTasksV3.toList()) task.cancel(false)
    authenticationTasksV3.clear()
    super.invalidate()
  }
}

class FoundationSessionPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
      listOf(FoundationSessionModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
      emptyList()
}
