package org.foundation.boot

import org.foundation.storage.*

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.security.KeyStore
import java.security.MessageDigest
import java.util.UUID
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey

/** Starts before RN. An incomplete attempt is evidence of failure, not a crash classification. */
object FoundationBootLedger {
  private const val KEY = "foundation.native.boot.hmac.v1"
  private const val LIMIT = 65536L
  private const val THRESHOLD = 3
  private var memory: JSONObject? = null
  private var realmAttached = false
  private var failureJournalConfigured = false
  private var failureJournalEnabled = false

  /** Immutable native host choice before RN; old V2 hosts retain their ledger behavior. */
  @Synchronized
  fun configureReleaseFailureJournal(enabled: Boolean) {
    require(!failureJournalConfigured || failureJournalEnabled == enabled) {
      "E_BOOT_FAILURE_CONFIGURATION"
    }
    failureJournalEnabled = enabled
    failureJournalConfigured = true
  }

  private fun root(context: Context): File {
    val directory = File(context.noBackupFilesDir, "foundation-boot")
    require(!FoundationCommitAndroidFiles.isSymbolicLink(directory))
    directory.mkdirs()
    require(directory.isDirectory)
    return directory
  }

  private fun secret(create: Boolean): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val existing = store.getKey(KEY, null)
    if (existing != null) {
      require(existing is SecretKey && existing.algorithm.equals("HmacSHA256", true))
      return existing
    }
    require(create) { "Native boot key unavailable" }
    val generator =
        KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore")
    generator.init(
        KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
            .setKeySize(256)
            .setDigests(KeyProperties.DIGEST_SHA256)
            .build())
    return generator.generateKey()
  }

  private fun hasSecret(): Boolean =
      KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.containsAlias(KEY)

  private fun tag(context: Context, payload: String, create: Boolean): ByteArray {
    require(payload.toByteArray(Charsets.UTF_8).size <= LIMIT)
    return Mac.getInstance("HmacSHA256")
        .apply { init(secret(create)) }
        .doFinal(
            ("foundation-native-boot-v1\u0000" + context.packageName + "\u0000" + payload)
                .toByteArray(Charsets.UTF_8))
  }

  private fun binary(context: Context): String = FoundationBootHost.binaryIdentity(context)

  private fun fresh(context: Context) =
      JSONObject().apply {
        put("schemaVersion", 1)
        put("revision", 0)
        put("binaryId", binary(context))
        put("bootId", "unstarted")
        put("hostPending", false)
        put("hostFailures", 0)
        put("healthCommit", JSONObject.NULL)
        put("policyCancellation", JSONObject.NULL)
        put("releasePending", JSONObject.NULL)
        put("releaseFailures", JSONObject())
        put("startedAt", 0)
      }

  private fun valid(state: JSONObject) {
    if (!state.has("healthCommit")) state.put("healthCommit", JSONObject.NULL)
    if (!state.has("policyCancellation")) state.put("policyCancellation", JSONObject.NULL)
    require(
        state.keys().asSequence().toSet() ==
            setOf(
                "healthCommit",
                "policyCancellation",
                "schemaVersion",
                "revision",
                "binaryId",
                "bootId",
                "hostPending",
                "hostFailures",
                "releasePending",
                "releaseFailures",
                "startedAt") +
                if (state.has("failureCommit")) setOf("failureCommit") else emptySet())
    require(
        state.getInt("schemaVersion") == 1 &&
            state.getLong("revision") >= 0 &&
            state.getInt("hostFailures") in 0..100)
    require(
        state.get("hostPending") is Boolean &&
            state.getString("bootId").length in 1..128 &&
            state.getString("binaryId").length in 1..256)
    if (!state.isNull("policyCancellation")) {
      val journal = state.getJSONObject("policyCancellation")
      require(
          journal.keys().asSequence().toSet() ==
              setOf("scopeKey", "releaseId", "id", "generation", "bootId", "status"))
      require(
          journal.getString("scopeKey").matches(Regex("[a-f0-9]{64}")) &&
              journal.getString("releaseId").matches(Regex("r-[a-f0-9]{64}")))
      require(
          journal.getString("id").matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")) &&
              journal.getString("bootId").matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")))
      val generation = journal.get("generation")
      require(
          generation is Number &&
              generation.toDouble().isFinite() &&
              generation.toDouble() % 1.0 == 0.0 &&
              generation.toDouble() in 1.0..9007199254740991.0)
      require(journal.getString("status") in setOf("pending", "acknowledged"))
      if (journal.getString("status") == "pending") require(state.isNull("releasePending"))
    }
    if (!state.isNull("healthCommit")) {
      val j = state.getJSONObject("healthCommit")
      require(
          j.keys().asSequence().toSet() ==
              setOf("kind", "scopeKey", "releaseId", "id", "generation", "bootId", "status"))
      require(
          j.getString("kind") == "healthy" &&
              j.getString("scopeKey").matches(Regex("[a-f0-9]{64}")) &&
              j.getString("releaseId").matches(Regex("r-[a-f0-9]{64}")))
      for (k in listOf("id", "bootId")) require(
          j.getString(k).matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")))
      val g = j.get("generation")
      require(
          g is Number &&
              g.toDouble().isFinite() &&
              g.toDouble() % 1.0 == 0.0 &&
              g.toDouble() in 1.0..9007199254740991.0)
      require(
          j.getString("status") in setOf("pending", "acknowledged") &&
              state.isNull("releasePending") &&
              state.isNull("policyCancellation"))
    }
    val failures = state.getJSONObject("releaseFailures")
    if (!state.isNull("failureCommit")) {
      val j = state.getJSONObject("failureCommit")
      require(
          j.keys().asSequence().toSet() ==
              setOf("kind", "scopeKey", "releaseId", "id", "generation", "bootId", "status"))
      require(
          j.getString("kind") == "failed" &&
              j.getString("scopeKey").matches(Regex("[a-f0-9]{64}")) &&
              j.getString("releaseId").matches(Regex("r-[a-f0-9]{64}")))
      for (k in listOf("id", "bootId")) require(
          j.getString(k).matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")))
      val g = j.get("generation")
      require(
          g is Number &&
              g.toDouble().isFinite() &&
              g.toDouble() % 1.0 == 0.0 &&
              g.toDouble() in 1.0..9007199254740991.0)
      require(
          j.getString("status") in setOf("pending", "acknowledged") &&
              state.isNull("releasePending") &&
              state.isNull("policyCancellation") &&
              state.isNull("healthCommit"))
    }
    require(failures.length() <= 16)
    for (id in failures.keys()) {
      require(id.matches(Regex("r-[a-f0-9]{64}")))
      val item = failures.getJSONObject(id)
      require(item.getInt("count") in 0..100 && item.getLong("updatedAt") >= 0)
    }
    if (!state.isNull("releasePending")) {
      val pending = state.getJSONObject("releasePending")
      if (pending.has("scopeKey"))
          require(pending.getString("scopeKey").matches(Regex("[a-f0-9]{64}")))
      val generation = pending.get("generation")
      require(
          generation is Number &&
              generation.toDouble().isFinite() &&
              generation.toDouble() % 1.0 == 0.0 &&
              generation.toDouble() in 1.0..9007199254740991.0)
      require(
          pending.getString("releaseId").matches(Regex("r-[a-f0-9]{64}")) &&
              pending.getString("launchId").matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")) &&
              pending.getLong("generation") > 0)
    }
  }

  private fun read(context: Context): JSONObject {
    val file = File(root(context), "state.json")
    require(!FoundationCommitAndroidFiles.isSymbolicLink(file))
    if (!file.exists()) {
      require(!hasSecret()) { "Existing boot key without ledger" }
      return fresh(context)
    }
    require(file.isFile && file.length() in 1..LIMIT)
    val envelope = JSONObject(file.readText(Charsets.UTF_8))
    require(envelope.keys().asSequence().toSet() == setOf("payload", "tag"))
    val payload = envelope.getString("payload")
    val encoded = envelope.getString("tag")
    val received = Base64.decode(encoded, Base64.NO_WRAP)
    require(
        received.size == 32 &&
            Base64.encodeToString(received, Base64.NO_WRAP) == encoded &&
            MessageDigest.isEqual(received, tag(context, payload, false)))
    return JSONObject(payload).also(::valid)
  }

  private fun write(context: Context, state: JSONObject): JSONObject {
    state.put("revision", state.getLong("revision") + 1)
    valid(state)
    val payload = state.toString()
    val bytes =
        JSONObject()
            .put("payload", payload)
            .put("tag", Base64.encodeToString(tag(context, payload, true), Base64.NO_WRAP))
            .toString()
            .toByteArray(Charsets.UTF_8)
    require(bytes.size <= LIMIT)
    val directory = root(context)
    val target = File(directory, "state.json")
    require(!FoundationCommitAndroidFiles.isSymbolicLink(target))
    val temp = File(directory, "state-${UUID.randomUUID()}.part")
    try {
      require(temp.createNewFile())
      FileOutputStream(temp).use {
        it.write(bytes)
        it.fd.sync()
      }
      FoundationCommitAndroidFiles.replace(temp, target)
      val descriptor =
          android.system.Os.open(directory.absolutePath, android.system.OsConstants.O_RDONLY, 0)
      try {
        android.system.Os.fsync(descriptor)
      } finally {
        android.system.Os.close(descriptor)
      }
      memory = JSONObject(state.toString())
      return state
    } finally {
      temp.delete()
    }
  }

  private fun <T> locked(context: Context, work: () -> T): T {
    val lock = File(root(context), "state.lock")
    require(!FoundationCommitAndroidFiles.isSymbolicLink(lock) && (!lock.exists() || lock.isFile))
    return RandomAccessFile(lock, "rw").use { file ->
      val deadline = android.os.SystemClock.elapsedRealtime() + 3000
      var acquired: java.nio.channels.FileLock? = null
      while (acquired == null) {
        acquired =
            try {
              file.channel.tryLock()
            } catch (_: java.nio.channels.OverlappingFileLockException) {
              null
            }
        if (acquired == null) {
          require(android.os.SystemClock.elapsedRealtime() < deadline) { "Boot lock timeout" }
          Thread.sleep(10)
        }
      }
      acquired.use {
        FoundationBootHost.preflight(context)
        work()
      }
    }
  }

  private fun failRelease(state: JSONObject, pending: JSONObject) {
    if (failureJournalEnabled && pending.has("scopeKey")) {
      require(
          state.isNull("failureCommit") &&
              state.isNull("healthCommit") &&
              state.isNull("policyCancellation"))
      state.put(
          "failureCommit",
          JSONObject()
              .put("kind", "failed")
              .put("scopeKey", pending.getString("scopeKey"))
              .put("releaseId", pending.getString("releaseId"))
              .put("id", pending.getString("launchId"))
              .put("generation", pending.getLong("generation"))
              .put("bootId", state.getString("bootId"))
              .put("status", "pending"))
    }
    val failures = state.getJSONObject("releaseFailures")
    val id = pending.getString("releaseId")
    if (!failures.has(id) && failures.length() >= 16) {
      val oldest =
          failures.keys().asSequence().minByOrNull {
            failures.getJSONObject(it).getLong("updatedAt")
          }!!
      failures.remove(oldest)
    }
    failures.put(
        id,
        JSONObject()
            .put("count", minOf(100, (failures.optJSONObject(id)?.optInt("count") ?: 0) + 1))
            .put("updatedAt", System.currentTimeMillis()))
    state.put("releasePending", JSONObject.NULL)
  }

  private fun snapshotValue(state: JSONObject): JSONObject {
    val blocked = org.json.JSONArray()
    val failures = state.getJSONObject("releaseFailures")
    for (id in failures.keys()) if (failures.getJSONObject(id).getInt("count") >= THRESHOLD)
        blocked.put(id)
    return JSONObject()
        .put("schemaVersion", 1)
        .put("revision", state.getLong("revision"))
        .put("bootId", state.getString("bootId"))
        .put("hostFailures", state.getInt("hostFailures"))
        .put("hostPending", state.getBoolean("hostPending"))
        .put("recoveryRequired", state.getInt("hostFailures") >= THRESHOLD)
        .put("blockedReleaseIds", blocked)
        .put(
            "reason",
            if (state.getInt("hostFailures") >= THRESHOLD) "incomplete-startup" else "normal")
  }

  @Synchronized
  fun beginHostBoot(context: Context): JSONObject {
    realmAttached = false
    return try {
      locked(context) {
        var state = read(context)
        if (state.getString("binaryId") != binary(context)) {
          state.put("binaryId", binary(context))
          state.put("hostFailures", 0)
          state.put("hostPending", false)
        }
        if (state.getBoolean("hostPending"))
            state.put("hostFailures", minOf(100, state.getInt("hostFailures") + 1))
        if (!state.isNull("releasePending"))
            failRelease(state, state.getJSONObject("releasePending"))
        state.put("bootId", UUID.randomUUID().toString())
        state.put("startedAt", System.currentTimeMillis())
        state.put("hostPending", state.getInt("hostFailures") < THRESHOLD)
        snapshotValue(write(context, state))
      }
    } catch (_: Exception) {
      memory = null
      JSONObject()
          .put("schemaVersion", 1)
          .put("revision", 0)
          .put("bootId", "unavailable")
          .put("hostFailures", THRESHOLD)
          .put("hostPending", false)
          .put("recoveryRequired", true)
          .put("blockedReleaseIds", org.json.JSONArray())
          .put("reason", "storage-unavailable")
    }
  }

  @Synchronized
  fun snapshot(context: Context): JSONObject = locked(context) { snapshotValue(read(context)) }

  @Synchronized
  fun attachRealm(context: Context): JSONObject =
      locked(context) {
        val state = read(context)
        require(memory != null && memory!!.getString("bootId") == state.getString("bootId"))
        if (realmAttached) {
          if (state.getBoolean("hostPending"))
              state.put("hostFailures", minOf(100, state.getInt("hostFailures") + 1))
          if (!state.isNull("releasePending"))
              failRelease(state, state.getJSONObject("releasePending"))
          state.put("bootId", UUID.randomUUID().toString())
          state.put("startedAt", System.currentTimeMillis())
          state.put("hostPending", state.getInt("hostFailures") < THRESHOLD)
          write(context, state)
        }
        realmAttached = true
        snapshotValue(state)
      }

  /** Only the native reload bridge may reserve the next realm before JS starts. */
  @Synchronized
  fun prepareReload(context: Context): JSONObject =
      try {
        locked(context) {
          val state = read(context)
          require(memory != null && memory!!.getString("bootId") == state.getString("bootId"))
          if (state.getBoolean("hostPending"))
              state.put("hostFailures", minOf(100, state.getInt("hostFailures") + 1))
          if (!state.isNull("releasePending"))
              failRelease(state, state.getJSONObject("releasePending"))
          state.put("bootId", UUID.randomUUID().toString())
          state.put("startedAt", System.currentTimeMillis())
          state.put("hostPending", state.getInt("hostFailures") < THRESHOLD)
          realmAttached = false
          snapshotValue(write(context, state))
        }
      } catch (_: Exception) {
        memory = null
        JSONObject()
            .put("schemaVersion", 1)
            .put("revision", 0)
            .put("bootId", "unavailable")
            .put("hostFailures", THRESHOLD)
            .put("hostPending", false)
            .put("recoveryRequired", true)
            .put("blockedReleaseIds", org.json.JSONArray())
            .put("reason", "storage-unavailable")
      }

  private fun current(context: Context, bootId: String): JSONObject {
    val state = read(context)
    require(
        memory != null &&
            memory!!.getString("bootId") == bootId &&
            state.getString("bootId") == bootId) {
          "Stale boot identity"
        }
    return state
  }

  /** Session writes hold the boot OS lock until their own atomic disk commit finishes. */
  @Synchronized
  fun <T> withSessionGate(context: Context, bootId: String, work: () -> T): T =
      locked(context) {
        val state = current(context, bootId)
        require(state.getInt("hostFailures") < THRESHOLD) { "Native recovery required" }
        work()
      }

  /** Read-only native launch authorization. Caller then takes Session; never reenter Boot. */
  @Synchronized
  fun <T> withReleaseLaunchGate(
      context: Context,
      bootId: String,
      scopeKey: String,
      releaseId: String,
      launchId: String,
      generation: Long,
      work: () -> T
  ): T =
      locked(context) {
        val state = current(context, bootId)
        require(
            state.getInt("hostFailures") < THRESHOLD &&
                scopeKey.matches(Regex("[a-f0-9]{64}")) &&
                generation in 1..9007199254740991L)
        if (!state.isNull("releasePending")) {
          val p = state.getJSONObject("releasePending")
          require(
              p.getString("scopeKey") == scopeKey &&
                  p.getString("releaseId") == releaseId &&
                  p.getString("launchId") == launchId &&
                  p.getLong("generation") == generation &&
                  android.os.SystemClock.elapsedRealtime() <= p.getLong("deadlineElapsedMs")) {
                "E_RELEASE_LAUNCH_CLOSED"
              }
        } else {
          // A still-owned healthy module may request lazy chunks after its
          // startup deadline. Historical outcomes and replaced launches cannot.
          require(state.isNull("policyCancellation") && state.isNull("failureCommit"))
          val h = state.getJSONObject("healthCommit")
          require(
              h.getString("kind") == "healthy" &&
                  h.getString("bootId") == bootId &&
                  h.getString("scopeKey") == scopeKey &&
                  h.getString("releaseId") == releaseId &&
                  h.getString("id") == launchId &&
                  h.getLong("generation") == generation &&
                  h.getString("status") in setOf("pending", "acknowledged")) {
                "E_RELEASE_LAUNCH_CLOSED"
              }
        }
        work()
      }

  @Synchronized
  fun hostReady(context: Context, bootId: String): JSONObject =
      locked(context) {
        val state = current(context, bootId)
        require(state.getInt("hostFailures") < THRESHOLD)
        state.put("hostPending", false)
        state.put("hostFailures", 0)
        snapshotValue(write(context, state))
      }

  @Synchronized
  fun beginRelease(
      context: Context,
      bootId: String,
      releaseId: String,
      launchId: String,
      generation: Long
  ): JSONObject =
      locked(context) {
        require(
            releaseId.matches(Regex("r-[a-f0-9]{64}")) &&
                launchId.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")) &&
                generation > 0)
        val state = current(context, bootId)
        require(
            state.isNull("releasePending") &&
                state.isNull("policyCancellation") &&
                state.isNull("healthCommit") &&
                state.isNull("failureCommit") &&
                state.getInt("hostFailures") < THRESHOLD)
        require(
            (state.getJSONObject("releaseFailures").optJSONObject(releaseId)?.optInt("count")
                ?: 0) < THRESHOLD)
        state.put(
            "releasePending",
            JSONObject()
                .put("releaseId", releaseId)
                .put("launchId", launchId)
                .put("generation", generation)
                .put("deadlineElapsedMs", android.os.SystemClock.elapsedRealtime() + 15000))
        snapshotValue(write(context, state))
      }

  @Synchronized
  fun beginReleaseScoped(
      context: Context,
      bootId: String,
      releaseId: String,
      launchId: String,
      generation: Long,
      scopeKey: String
  ): JSONObject =
      locked(context) {
        val state = current(context, bootId)
        require(
            scopeKey.matches(Regex("[a-f0-9]{64}")) &&
                releaseId.matches(Regex("r-[a-f0-9]{64}")) &&
                launchId.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")) &&
                generation in 1..9007199254740991L)
        require(state.isNull("releasePending") && state.getInt("hostFailures") < THRESHOLD)
        if (!state.isNull("policyCancellation")) {
          val j = state.getJSONObject("policyCancellation")
          require(j.getString("status") == "acknowledged" && j.getString("scopeKey") == scopeKey)
        }
        if (!state.isNull("healthCommit")) {
          val j = state.getJSONObject("healthCommit")
          require(j.getString("status") == "acknowledged" && j.getString("scopeKey") == scopeKey)
        }
        if (!state.isNull("failureCommit")) {
          val j = state.getJSONObject("failureCommit")
          require(j.getString("status") == "acknowledged" && j.getString("scopeKey") == scopeKey)
        }
        require(
            (state.getJSONObject("releaseFailures").optJSONObject(releaseId)?.optInt("count")
                ?: 0) < THRESHOLD)
        state.put("healthCommit", JSONObject.NULL)
        state.put("policyCancellation", JSONObject.NULL)
        state.remove("failureCommit")
        state.put(
            "releasePending",
            JSONObject()
                .put("releaseId", releaseId)
                .put("launchId", launchId)
                .put("generation", generation)
                .put("scopeKey", scopeKey)
                .put("deadlineElapsedMs", android.os.SystemClock.elapsedRealtime() + 15000))
        snapshotValue(write(context, state))
      }

  @Synchronized
  fun getPolicyCancellation(context: Context, bootId: String, scopeKey: String): Any =
      locked(context) {
        val state = current(context, bootId)
        require(scopeKey.matches(Regex("[a-f0-9]{64}")))
        if (state.isNull("policyCancellation")) JSONObject.NULL
        else {
          val j = state.getJSONObject("policyCancellation")
          require(j.getString("scopeKey") == scopeKey)
          JSONObject(j.toString())
        }
      }

  @Synchronized
  fun ackPolicyCancellation(
      context: Context,
      bootId: String,
      scopeKey: String,
      releaseId: String,
      launchId: String,
      generation: Long,
      originBootId: String
  ): JSONObject =
      locked(context) {
        val state = current(context, bootId)
        val j = state.getJSONObject("policyCancellation")
        require(
            j.getString("scopeKey") == scopeKey &&
                j.getString("releaseId") == releaseId &&
                j.getString("id") == launchId &&
                j.getLong("generation") == generation &&
                j.getString("bootId") == originBootId)
        if (j.getString("status") == "pending") {
          j.put("status", "acknowledged")
          write(context, state)
        }
        snapshotValue(state)
      }

  /**
   * Actual readiness is frozen under the native deadline before the shared current pointer changes.
   */
  @Synchronized
  fun prepareReleaseHealth(
      context: Context,
      bootId: String,
      releaseId: String,
      launchId: String,
      generation: Long,
      scopeKey: String
  ): JSONObject =
      locked(context) {
        val state = current(context, bootId)
        require(scopeKey.matches(Regex("[a-f0-9]{64}")) && state.isNull("policyCancellation"))
        if (!state.isNull("healthCommit")) {
          val j = state.getJSONObject("healthCommit")
          require(
              j.getString("bootId") == bootId &&
                  j.getString("scopeKey") == scopeKey &&
                  j.getString("releaseId") == releaseId &&
                  j.getString("id") == launchId &&
                  j.getLong("generation") == generation)
          return@locked snapshotValue(state)
        }
        val pending = state.getJSONObject("releasePending")
        require(
            pending.getString("scopeKey") == scopeKey &&
                pending.getString("releaseId") == releaseId &&
                pending.getString("launchId") == launchId &&
                pending.getLong("generation") == generation)
        if (android.os.SystemClock.elapsedRealtime() > pending.getLong("deadlineElapsedMs")) {
          failRelease(state, pending)
          write(context, state)
          throw IllegalStateException("Release health deadline expired")
        }
        state.put(
            "healthCommit",
            JSONObject()
                .put("kind", "healthy")
                .put("scopeKey", scopeKey)
                .put("releaseId", releaseId)
                .put("id", launchId)
                .put("generation", generation)
                .put("bootId", bootId)
                .put("status", "pending"))
        state.put("releasePending", JSONObject.NULL)
        snapshotValue(write(context, state))
      }

  @Synchronized
  fun getReleaseHealth(context: Context, bootId: String, scopeKey: String): Any =
      locked(context) {
        val state = current(context, bootId)
        require(scopeKey.matches(Regex("[a-f0-9]{64}")))
        if (state.isNull("healthCommit")) JSONObject.NULL
        else {
          val j = state.getJSONObject("healthCommit")
          require(j.getString("scopeKey") == scopeKey)
          JSONObject(j.toString())
        }
      }

  @Synchronized
  fun prepareReleaseFailure(
      context: Context,
      bootId: String,
      releaseId: String,
      launchId: String,
      generation: Long,
      scopeKey: String
  ): JSONObject =
      locked(context) {
        require(failureJournalEnabled && scopeKey.matches(Regex("[a-f0-9]{64}"))) {
          "E_BOOT_FAILURE_UNAVAILABLE"
        }
        val state = current(context, bootId)
        if (!state.isNull("failureCommit")) {
          val j = state.getJSONObject("failureCommit")
          require(
              j.getString("scopeKey") == scopeKey &&
                  j.getString("releaseId") == releaseId &&
                  j.getString("id") == launchId &&
                  j.getLong("generation") == generation &&
                  j.getString("bootId") == bootId)
          return@locked snapshotValue(state)
        }
        require(state.isNull("healthCommit") && state.isNull("policyCancellation"))
        val p = state.getJSONObject("releasePending")
        require(
            p.getString("scopeKey") == scopeKey &&
                p.getString("releaseId") == releaseId &&
                p.getString("launchId") == launchId &&
                p.getLong("generation") == generation)
        failRelease(state, p)
        snapshotValue(write(context, state))
      }

  @Synchronized
  fun getReleaseFailure(context: Context, bootId: String, scopeKey: String): Any =
      locked(context) {
        require(failureJournalEnabled && scopeKey.matches(Regex("[a-f0-9]{64}"))) {
          "E_BOOT_FAILURE_UNAVAILABLE"
        }
        val state = current(context, bootId)
        if (state.isNull("failureCommit")) JSONObject.NULL
        else {
          val j = state.getJSONObject("failureCommit")
          require(j.getString("scopeKey") == scopeKey)
          JSONObject(j.toString())
        }
      }

  @Synchronized
  fun ackReleaseFailure(
      context: Context,
      bootId: String,
      scopeKey: String,
      releaseId: String,
      launchId: String,
      generation: Long,
      originBootId: String
  ): JSONObject =
      locked(context) {
        require(failureJournalEnabled) { "E_BOOT_FAILURE_UNAVAILABLE" }
        val state = current(context, bootId)
        val j = state.getJSONObject("failureCommit")
        require(
            j.getString("scopeKey") == scopeKey &&
                j.getString("releaseId") == releaseId &&
                j.getString("id") == launchId &&
                j.getLong("generation") == generation &&
                j.getString("bootId") == originBootId)
        if (j.getString("status") == "pending") {
          j.put("status", "acknowledged")
          write(context, state)
        }
        snapshotValue(state)
      }

  @Synchronized
  fun ackReleaseHealth(
      context: Context,
      bootId: String,
      scopeKey: String,
      releaseId: String,
      launchId: String,
      generation: Long,
      originBootId: String
  ): JSONObject =
      locked(context) {
        val state = current(context, bootId)
        val j = state.getJSONObject("healthCommit")
        require(
            j.getString("scopeKey") == scopeKey &&
                j.getString("releaseId") == releaseId &&
                j.getString("id") == launchId &&
                j.getLong("generation") == generation &&
                j.getString("bootId") == originBootId)
        if (j.getString("status") == "pending") {
          j.put("status", "acknowledged")
          state.getJSONObject("releaseFailures").remove(releaseId)
          write(context, state)
        }
        snapshotValue(state)
      }

  @Synchronized
  fun cancelRelease(
      context: Context,
      bootId: String,
      releaseId: String,
      launchId: String,
      generation: Long
  ): JSONObject =
      locked(context) {
        val state = current(context, bootId)
        if (!state.isNull("policyCancellation")) {
          val j = state.getJSONObject("policyCancellation")
          require(
              j.getString("bootId") == bootId &&
                  j.getString("releaseId") == releaseId &&
                  j.getString("id") == launchId &&
                  j.getLong("generation") == generation &&
                  state.isNull("releasePending"))
          return@locked snapshotValue(state)
        }
        val pending = state.getJSONObject("releasePending")
        require(
            pending.getString("releaseId") == releaseId &&
                pending.getString("launchId") == launchId &&
                pending.getLong("generation") == generation) {
              "Stale release cancellation"
            }
        require(pending.has("scopeKey") && state.isNull("policyCancellation"))
        state.put(
            "policyCancellation",
            JSONObject()
                .put("scopeKey", pending.getString("scopeKey"))
                .put("releaseId", releaseId)
                .put("id", launchId)
                .put("generation", generation)
                .put("bootId", bootId)
                .put("status", "pending"))
        state.put("releasePending", JSONObject.NULL)
        snapshotValue(write(context, state))
      }

  @Synchronized
  fun releaseOutcome(
      context: Context,
      bootId: String,
      releaseId: String,
      launchId: String,
      generation: Long,
      healthy: Boolean
  ): JSONObject =
      locked(context) {
        val state = current(context, bootId)
        val pending = state.getJSONObject("releasePending")
        require(
            pending.getString("releaseId") == releaseId &&
                pending.getString("launchId") == launchId &&
                pending.getLong("generation") == generation) {
              "Stale release health"
            }
        if (healthy &&
            android.os.SystemClock.elapsedRealtime() > pending.optLong("deadlineElapsedMs", 0)) {
          failRelease(state, pending)
          write(context, state)
          throw IllegalStateException("Release health deadline expired")
        }
        if (healthy) {
          state.getJSONObject("releaseFailures").remove(releaseId)
          state.put("releasePending", JSONObject.NULL)
        } else failRelease(state, pending)
        snapshotValue(write(context, state))
      }

  @Synchronized
  fun retryHost(context: Context, bootId: String): JSONObject =
      locked(context) {
        realmAttached = false
        val state = current(context, bootId)
        state.put("hostFailures", 0)
        state.put("hostPending", true)
        state.put("bootId", UUID.randomUUID().toString())
        state.put("startedAt", System.currentTimeMillis())
        snapshotValue(write(context, state))
      }
}
