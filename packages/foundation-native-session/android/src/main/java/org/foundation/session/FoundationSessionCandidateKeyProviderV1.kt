package org.foundation.session

import android.content.Context
import android.os.Process
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileOutputStream
import java.nio.channels.FileLock
import java.nio.channels.OverlappingFileLockException
import java.security.KeyStore
import java.security.MessageDigest
import java.util.Enumeration
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import org.json.JSONObject

/**
 * Native-private OS key/latch mechanics ONLY. A mandatory native validator must authenticate
 * P/R/C/source/current state. No React, automatic enrollment, Session reducer, arbitrary MAC API,
 * key export or capability readiness. Future caller lock order: Boot -> Session -> this provider's
 * OS FileLock. Validators run inside that final lock; they must not reacquire upstream locks.
 */
internal class FoundationSessionCandidateKeyProviderV1
private constructor(
    private val appId: String,
    private val validator: NativeProofValidator,
    private val backend: KeyBackend,
    private val locking: Locking
) {
  class Blocked : IllegalStateException("E_CANDIDATE_KEY_BLOCKED")

  class InvalidInput : IllegalArgumentException("E_INVALID_REQUEST")

  enum class Stage {
    INTENT,
    FIRST_BINDING,
    BOUND,
    VERIFY_BOUND,
    FINAL,
    CREDENTIAL,
    PUBLICATION,
    FINAL_RECOVERY
  }

  class Scope
  internal constructor(
      val appId: String,
      val installation: String,
      val appHash: String,
      val scopeHash: String
  )

  data class Snapshot
  internal constructor(
      val candidateScopeHash: String?,
      val intentHash: String?,
      val boundHash: String?,
      val finalHash: String?
  ) {
    val phase: String
      get() =
          if (finalHash != null) "final"
          else if (boundHash != null) "bound" else if (intentHash != null) "intent" else "empty"

    override fun toString(): String = "CandidateKeySnapshot($phase)"
  }

  /**
   * All accessors return separate mutable copies; validator cannot mutate the already checked
   * target/tag that the provider will subsequently use.
   */
  class ProofRequest
  internal constructor(
      val stage: Stage,
      val scope: Scope,
      val observed: Snapshot,
      val planCipherHash: String,
      private val target: JSONObject?,
      private val tag: ByteArray?,
      val bindingCipherHash: String?,
      val finalBindingHash: String?,
      private val credential: JSONObject?
  ) {
    fun enrollmentTarget(): JSONObject? = target?.let { JSONObject(it.toString()) }

    fun expectedTag32(): ByteArray? = tag?.copyOf()

    fun credentialTarget(): JSONObject? = credential?.let { JSONObject(it.toString()) }
  }

  sealed class ProofDecision {
    object Validated : ProofDecision()

    /**
     * Native proof must establish the ENTIRE authorized first-bind window, including authenticated
     * absence of R, not merely local file absence.
     */
    object NoBindingRecord : ProofDecision()

    class ExistingBindingRecord(
        val bindingCipherHash: String,
        possessionTarget: JSONObject,
        expectedTag32: ByteArray
    ) : ProofDecision() {
      private val target = evidenceTarget(bindingCipherHash, possessionTarget, expectedTag32)

      internal fun targetCopy(): JSONObject = JSONObject(target.toString())

      private val tag = expectedTag32.copyOf()

      internal fun tagCopy(): ByteArray = tag.copyOf()
    }
  }

  interface NativeProofValidator {
    fun validate(request: ProofRequest): ProofDecision
  }

  class KeyMetadata(
      val alias: String,
      val algorithm: String,
      val sizeBits: Int,
      val origin: Int,
      val purposes: Int,
      digests: List<String>,
      val userAuthenticationRequired: Boolean
  ) {
    val digests: List<String> = digests.toList()
  }

  class StoredKey(val handle: SecretKey, val metadata: KeyMetadata)

  /**
   * Internal injection seam for isolated native host tests; production always constructs
   * AndroidKeyBackend. No instance or handle is returned by API.
   */
  interface KeyBackend {
    fun aliases(): Enumeration<String>

    fun load(alias: String): StoredKey?

    fun create(alias: String)
  }

  interface Locking {
    fun <T> locked(work: () -> T): T
  }

  constructor(
      context: Context,
      validator: NativeProofValidator
  ) : this(
      context.applicationContext.packageName,
      validator,
      AndroidKeyBackend(),
      AndroidLock(context.applicationContext))

  private val appHash = hash(text(identifier(appId)))
  private val candidateBase = "foundation.session.candidate.hmac.v1.$appHash"
  private val latchBase = "foundation.session.candidate.enrollment.v1.$appHash"

  private fun blocked(): Nothing = throw Blocked()

  private fun need(ok: Boolean) {
    if (!ok) blocked()
  }

  private fun scope(installation: String): Scope {
    val bytes = text(identifier(appId)) + text(identifier(installation))
    return Scope(appId, installation, appHash, hash(bytes))
  }

  private fun keyAlias(scope: Scope) = "$candidateBase.${scope.scopeHash}"

  private fun key(alias: String): SecretKey {
    val stored = backend.load(alias) ?: blocked()
    val m = stored.metadata
    need(
        m.alias == alias &&
            m.algorithm == "HmacSHA256" &&
            stored.handle.algorithm == "HmacSHA256" &&
            m.sizeBits == 256 &&
            m.origin == KeyProperties.ORIGIN_GENERATED &&
            m.purposes == (KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY) &&
            m.digests == listOf(KeyProperties.DIGEST_SHA256) &&
            !m.userAuthenticationRequired)
    return stored.handle
  }

  private fun readState(): Snapshot {
    var candidate: String? = null
    var intent: String? = null
    var bound: String? = null
    var final: String? = null
    // Stream aliases. Reject the SECOND candidate or a malformed/duplicate row
    // immediately, never materialize an unbounded alias list first.
    val aliases = backend.aliases()
    while (aliases.hasMoreElements()) {
      val alias = aliases.nextElement()
      if (alias.startsWith(candidateBase)) {
        need(alias.startsWith("$candidateBase."))
        val suffix = alias.substring(candidateBase.length + 1)
        need(hex(suffix) && candidate == null)
        key(alias)
        candidate = suffix
      } else if (alias.startsWith(latchBase)) {
        need(alias.startsWith("$latchBase."))
        val suffix = alias.substring(latchBase.length + 1)
        val dot = suffix.indexOf('.')
        need(dot > 0)
        val phase = suffix.substring(0, dot)
        val digest = suffix.substring(dot + 1)
        need(hex(digest))
        key(alias)
        when (phase) {
          "intent" -> {
            need(intent == null)
            intent = digest
          }
          "bound" -> {
            need(bound == null)
            bound = digest
          }
          "final" -> {
            need(final == null)
            final = digest
          }
          else -> blocked()
        }
      }
    }
    need(bound == null || (intent != null && candidate != null))
    need(final == null || bound != null)
    need(candidate == null || intent != null)
    return Snapshot(candidate, intent, bound, final)
  }

  private fun scoped(scope: Scope, state: Snapshot, plan: String? = null) {
    need(state.candidateScopeHash == null || state.candidateScopeHash == scope.scopeHash)
    if (plan != null) need(state.intentHash == plan)
  }

  private fun request(
      stage: Stage,
      scope: Scope,
      state: Snapshot,
      target: JSONObject? = null,
      tag: ByteArray? = null,
      binding: String? = null,
      final: String? = null,
      credential: JSONObject? = null,
      plan: String = target?.getString("planCipherHash") ?: state.intentHash ?: throw Blocked()
  ) = ProofRequest(stage, scope, state, plan, target, tag, binding, final, credential)

  private fun approved(request: ProofRequest) {
    need(validator.validate(request) === ProofDecision.Validated)
  }

  private fun unchanged(state: Snapshot) {
    need(readState() == state)
  }

  private fun append(state: Snapshot, phase: String, digest: String): Snapshot {
    unchanged(state)
    backend.create("$latchBase.$phase.$digest")
    val expected =
        when (phase) {
          "intent" -> state.copy(intentHash = digest)
          "bound" -> state.copy(boundHash = digest)
          "final" -> state.copy(finalHash = digest)
          else -> blocked()
        }
    val actual = readState()
    need(actual == expected)
    return actual
  }

  private fun target(value: JSONObject): JSONObject =
      try {
        val message = FoundationSessionCandidateKeyPossessionV1.canonicalBytes(value)
        val copy = JSONObject(value.toString())
        need(FoundationSessionCandidateKeyPossessionV1.canonicalBytes(copy).contentEquals(message))
        copy
      } catch (_: Exception) {
        throw InvalidInput()
      }

  private fun credential(value: JSONObject): JSONObject =
      try {
        val message = FoundationSessionCandidateCommitmentV3.canonicalBytes(value)
        val copy = JSONObject(value.toString())
        need(FoundationSessionCandidateCommitmentV3.canonicalBytes(copy).contentEquals(message))
        copy
      } catch (_: Exception) {
        throw InvalidInput()
      }

  private fun targetScope(target: JSONObject): Scope {
    need(target.getString("appId") == appId)
    return scope(target.getString("installation"))
  }

  private fun tagCopy(tag: ByteArray): ByteArray {
    if (tag.size != 32) throw InvalidInput()
    return tag.copyOf()
  }

  private fun digest(value: String): String {
    if (!hex(value)) throw InvalidInput()
    return value
  }

  private fun <T> locked(work: () -> T): T =
      try {
        locking.locked(work)
      } catch (error: Exception) {
        // Observer cannot change authorization or recovery semantics.
        runCatching { diagnosticObserver?.invoke(error) }
        blocked()
      }

  private fun match(target: JSONObject, tag: ByteArray, key: SecretKey) {
    need(FoundationSessionCandidateKeyPossessionV1.matches(target, key, tag))
  }

  /**
   * Boot may call before trusting/creating any installation. Non-empty means existing protected
   * enrollment evidence; absence alone is NOT freshness.
   */
  fun discover(): Snapshot = locked { readState() }

  fun ensureIntent(verifiedInstallation: String, planCipherHash: String): Snapshot {
    val scope = scope(verifiedInstallation)
    val plan = digest(planCipherHash)
    return locked {
      val state = readState()
      scoped(scope, state)
      need(state.intentHash == null || state.intentHash == plan)
      approved(request(Stage.INTENT, scope, state, plan = plan))
      unchanged(state)
      if (state.intentHash != null) state else append(state, "intent", plan)
    }
  }

  fun initialPossession(value: JSONObject): ByteArray {
    val target = target(value)
    val scope = targetScope(target)
    val plan = target.getString("planCipherHash")
    return locked {
      var state = readState()
      scoped(scope, state, plan)
      need(state.boundHash == null && state.finalHash == null)
      var decision = validator.validate(request(Stage.FIRST_BINDING, scope, state, target))
      need(
          decision is ProofDecision.NoBindingRecord ||
              decision is ProofDecision.ExistingBindingRecord)
      unchanged(state)
      if (state.candidateScopeHash == null) {
        // A durable R with missing key is loss, never create/re-sign recovery.
        need(decision === ProofDecision.NoBindingRecord)
        backend.create(keyAlias(scope))
        val next = readState()
        need(next == state.copy(candidateScopeHash = scope.scopeHash))
        state = next
        decision = validator.validate(request(Stage.FIRST_BINDING, scope, state, target))
        need(
            decision is ProofDecision.NoBindingRecord ||
                decision is ProofDecision.ExistingBindingRecord)
        unchanged(state)
      }
      val key = key(keyAlias(scope))
      when (val evidence = decision) {
        ProofDecision.NoBindingRecord ->
            FoundationSessionCandidateKeyPossessionV1.possession(target, key)
        is ProofDecision.ExistingBindingRecord -> {
          need(hex(evidence.bindingCipherHash))
          val recorded = target(evidence.targetCopy())
          need(
              FoundationSessionCandidateKeyPossessionV1.canonicalBytes(recorded)
                  .contentEquals(FoundationSessionCandidateKeyPossessionV1.canonicalBytes(target)))
          val old = evidence.tagCopy()
          need(old.size == 32)
          match(target, old, key)
          old
        }
        else -> blocked()
      }
    }
  }

  fun ensureBound(
      value: JSONObject,
      expectedTag32: ByteArray,
      bindingCipherHash: String
  ): Snapshot {
    val target = target(value)
    val scope = targetScope(target)
    val tag = tagCopy(expectedTag32)
    val binding = digest(bindingCipherHash)
    return locked {
      val state = readState()
      scoped(scope, state, target.getString("planCipherHash"))
      need(
          state.candidateScopeHash != null &&
              (state.boundHash == null || state.boundHash == binding))
      approved(request(Stage.BOUND, scope, state, target, tag, binding))
      unchanged(state)
      match(target, tag, key(keyAlias(scope)))
      val result = if (state.boundHash != null) state else append(state, "bound", binding)
      match(target, tag, key(keyAlias(scope)))
      result
    }
  }

  fun verifyBoundPossession(value: JSONObject, expectedTag32: ByteArray): Boolean {
    val target = target(value)
    val scope = targetScope(target)
    val tag = tagCopy(expectedTag32)
    return locked {
      val state = readState()
      scoped(scope, state, target.getString("planCipherHash"))
      need(state.boundHash != null)
      approved(
          request(Stage.VERIFY_BOUND, scope, state, target, tag, state.boundHash, state.finalHash))
      unchanged(state)
      match(target, tag, key(keyAlias(scope)))
      true
    }
  }

  fun ensureFinal(
      value: JSONObject,
      expectedTag32: ByteArray,
      bindingCipherHash: String,
      finalBindingHash: String
  ): Snapshot {
    val target = target(value)
    val scope = targetScope(target)
    val tag = tagCopy(expectedTag32)
    val binding = digest(bindingCipherHash)
    val final = digest(finalBindingHash)
    return locked {
      val state = readState()
      scoped(scope, state, target.getString("planCipherHash"))
      need(state.boundHash == binding && (state.finalHash == null || state.finalHash == final))
      approved(request(Stage.FINAL, scope, state, target, tag, binding, final))
      unchanged(state)
      match(target, tag, key(keyAlias(scope)))
      val result = if (state.finalHash != null) state else append(state, "final", final)
      match(target, tag, key(keyAlias(scope)))
      result
    }
  }

  /**
   * Synchronous native action lease. Checkpoint never reacquires the provider OS lock; it is valid
   * only inside the creating action on its owner thread.
   */
  class ActionScope internal constructor(private val validate: () -> Unit) {
    private val thread = Thread.currentThread()
    private var live = true

    fun checkpoint() {
      if (!live || Thread.currentThread() !== thread) throw Blocked()
      validate()
    }

    internal fun close() {
      live = false
    }
  }

  /**
   * Exact BOUND only; FINAL must not republish an orphan staged C. Native proof is readonly,
   * publication occurs only in the separately scoped action. Caller holds Boot->Session, action
   * must not reacquire any upstream/provider lock or escape asynchronously. No key or generic MAC
   * is exposed.
   */
  fun <T> withBoundCompositePublication(
      value: JSONObject,
      expectedTag32: ByteArray,
      bindingCipherHash: String,
      action: (ActionScope) -> T
  ): T = withAction(value, expectedTag32, bindingCipherHash, null, Stage.PUBLICATION, action)

  /**
   * FINAL-only recovery/cleanup, including no-C stable successor verification. Native proof must
   * reject staged C, authenticate permanent P/R+FINAL and actual stable current/asset/floors. It is
   * never an initial-publication grant.
   */
  fun <T> withFinalRecovery(
      value: JSONObject,
      expectedTag32: ByteArray,
      bindingCipherHash: String,
      finalBindingHash: String,
      action: (ActionScope) -> T
  ): T =
      withAction(
          value,
          expectedTag32,
          bindingCipherHash,
          digest(finalBindingHash),
          Stage.FINAL_RECOVERY,
          action)

  private fun <T> withAction(
      value: JSONObject,
      expectedTag32: ByteArray,
      bindingCipherHash: String,
      finalBindingHash: String?,
      stage: Stage,
      action: (ActionScope) -> T
  ): T {
    val target = target(value)
    val scope = targetScope(target)
    val tag = tagCopy(expectedTag32)
    val binding = digest(bindingCipherHash)
    try {
      return locked {
        val state = readState()
        scoped(scope, state, target.getString("planCipherHash"))
        need(state.boundHash == binding)
        need(
            if (stage == Stage.PUBLICATION) state.finalHash == null
            else
                stage == Stage.FINAL_RECOVERY &&
                    finalBindingHash != null &&
                    state.finalHash == finalBindingHash)
        fun check() {
          unchanged(state)
          approved(request(stage, scope, state, target, tag, binding, finalBindingHash))
          unchanged(state)
          match(target, tag, key(keyAlias(scope)))
        }
        check()
        val lease = ActionScope(::check)
        try {
          val result = action(lease)
          lease.checkpoint()
          result
        } finally {
          lease.close()
        }
      }
    } finally {
      tag.fill(0)
    }
  }

  /**
   * Fixed lease derivation only, inside the existing FINAL/possession OS lock. The caller already
   * owns Boot/Session and revalidates actual current authority; no key, generic MAC input or
   * caller-chosen alias escapes.
   */
  fun businessCredentialCommitment(
      enrollmentValue: JSONObject,
      expectedTag32: ByteArray,
      bindingCipherHash: String,
      finalBindingHash: String,
      credentialValue: JSONObject,
      verifyCurrent: () -> Unit,
  ): ByteArray {
    val enrollment = target(enrollmentValue)
    val nativeScope = targetScope(enrollment)
    val credential = credential(credentialValue)
    need(
        credential.getJSONObject("identity").getString("appId") == appId &&
            credential.getJSONObject("identity").getString("installation") ==
                nativeScope.installation)
    return withFinalRecovery(enrollment, expectedTag32, bindingCipherHash, finalBindingHash) {
        action ->
      verifyCurrent()
      val result =
          FoundationSessionCandidateCommitmentV3.commitment(credential, key(keyAlias(nativeScope)))
      action.checkpoint()
      result
    }
  }

  fun storageLeaseCommitment(
      enrollmentValue: JSONObject,
      expectedTag32: ByteArray,
      bindingCipherHash: String,
      finalBindingHash: String,
      binding: org.foundation.storage.StorageLeaseBindingV3,
      verifyCurrent: () -> Unit
  ): String {
    val enrollment = target(enrollmentValue)
    val nativeScope = targetScope(enrollment)
    need(
        binding.identity.appId == appId &&
            binding.identity.installation == nativeScope.installation)
    return withFinalRecovery(enrollment, expectedTag32, bindingCipherHash, finalBindingHash) {
        action ->
      verifyCurrent()
      val result = FoundationSessionStorageLeaseV3.derive(binding, key(keyAlias(nativeScope)))
      action.checkpoint()
      result
    }
  }

  fun credentialCommitment(
      enrollmentValue: JSONObject,
      expectedTag32: ByteArray,
      credentialValue: JSONObject
  ): ByteArray {
    val target = target(enrollmentValue)
    val scope = targetScope(target)
    val tag = tagCopy(expectedTag32)
    val credential = credential(credentialValue)
    need(
        credential.getJSONObject("identity").getString("appId") == appId &&
            credential.getJSONObject("identity").getString("installation") == scope.installation)
    return locked {
      val state = readState()
      scoped(scope, state, target.getString("planCipherHash"))
      need(state.finalHash != null)
      approved(
          request(
              Stage.CREDENTIAL,
              scope,
              state,
              target,
              tag,
              state.boundHash,
              state.finalHash,
              credential))
      unchanged(state)
      val key = key(keyAlias(scope))
      match(target, tag, key)
      FoundationSessionCandidateCommitmentV3.commitment(credential, key)
    }
  }

  companion object {
    @Volatile private var diagnosticObserver: ((Exception) -> Unit)? = null

    internal fun configureDiagnostics(observer: ((Exception) -> Unit)?) {
      diagnosticObserver = observer
    }

    internal fun forTesting(
        appId: String,
        validator: NativeProofValidator,
        backend: KeyBackend,
        locking: Locking
    ) = FoundationSessionCandidateKeyProviderV1(appId, validator, backend, locking)

    private fun evidenceTarget(
        bindingCipherHash: String,
        value: JSONObject,
        expectedTag32: ByteArray
    ): JSONObject {
      // Validate original native values BEFORE JSONObject stringify/reparse can
      // round a BigDecimal. Reject malformed tag/hash before retaining copies.
      if (!hex(bindingCipherHash) || expectedTag32.size != 32) throw InvalidInput()
      try {
        val before = FoundationSessionCandidateKeyPossessionV1.canonicalBytes(value)
        val copy = JSONObject(value.toString())
        if (!before.contentEquals(FoundationSessionCandidateKeyPossessionV1.canonicalBytes(copy)))
            throw InvalidInput()
        return copy
      } catch (_: Exception) {
        throw InvalidInput()
      }
    }

    private fun identifier(value: String): ByteArray {
      fun alnum(c: Char) = c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9'
      if (value.length !in 1..256 || !alnum(value[0]) || !value.all { alnum(it) || it in ":._-" })
          throw InvalidInput()
      return value.toByteArray(Charsets.UTF_8)
    }

    private fun hex(value: String) =
        value.length == 64 && value.all { it in '0'..'9' || it in 'a'..'f' }

    private fun text(bytes: ByteArray): ByteArray {
      val n = bytes.size
      return byteArrayOf(
          (n ushr 24).toByte(), (n ushr 16).toByte(), (n ushr 8).toByte(), n.toByte()) + bytes
    }

    private fun hash(bytes: ByteArray): String {
      val digits = "0123456789abcdef"
      return MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { b ->
        val n = b.toInt() and 255
        "${digits[n ushr 4]}${digits[n and 15]}"
      }
    }
  }

  private class AndroidKeyBackend : KeyBackend {
    private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    override fun aliases(): Enumeration<String> = store().aliases()

    override fun load(alias: String): StoredKey? {
      val store = store()
      if (!store.containsAlias(alias)) return null
      val key = store.getKey(alias, null) as? SecretKey ?: throw Blocked()
      val info =
          SecretKeyFactory.getInstance(key.algorithm, "AndroidKeyStore")
              .getKeySpec(key, KeyInfo::class.java) as KeyInfo
      return StoredKey(
          key,
          KeyMetadata(
              info.keystoreAlias,
              key.algorithm,
              info.keySize,
              info.origin,
              info.purposes,
              info.digests.toList(),
              info.isUserAuthenticationRequired))
    }

    override fun create(alias: String) {
      if (store().containsAlias(alias)) throw Blocked()
      val generator =
          KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore")
      generator.init(
          KeyGenParameterSpec.Builder(
                  alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
              .setKeySize(256)
              .setDigests(KeyProperties.DIGEST_SHA256)
              .setUserAuthenticationRequired(false)
              .build())
      generator.generateKey() // Never delete/recreate or read encoded.
    }
  }

  private class AndroidLock(context: Context) : Locking {
    private val trustedBase = FoundationCandidateTrustedOsBaseV1(context)
    private val base = trustedBase.path
    private val root = File(base, "foundation-session-candidate-key-v1")

    private fun checkedRoot(
        parent: FoundationCandidateTrustedOsBaseV1.Identity
    ): android.system.StructStat {
      trustedBase.check(parent)
      try {
        Os.mkdir(root.path, 448)
      } catch (e: ErrnoException) {
        if (e.errno != OsConstants.EEXIST) throw e
      }
      val stat = Os.lstat(root.path)
      if (!OsConstants.S_ISDIR(stat.st_mode) ||
          stat.st_uid != Process.myUid() ||
          stat.st_mode and 511 != 448 ||
          root.canonicalFile != root.absoluteFile)
          throw Blocked()
      trustedBase.check(parent)
      return stat
    }

    override fun <T> locked(work: () -> T): T {
      val parent = trustedBase.capture()
      val directory = checkedRoot(parent)
      val path = File(root, "provider.lock")
      val fd =
          Os.open(
              path.path,
              OsConstants.O_CREAT or
                  OsConstants.O_RDWR or
                  OsConstants.O_NOFOLLOW or
                  OsConstants.O_NONBLOCK,
              384)
      try {
        val stat = Os.fstat(fd)
        if (!OsConstants.S_ISREG(stat.st_mode) ||
            stat.st_uid != Process.myUid() ||
            stat.st_nlink != 1L ||
            stat.st_mode and 511 != 384)
            throw Blocked()
        // Android's public FileOutputStream(FileDescriptor) is NON-OWNING.
        // It releases stream/channel state; this Os.open caller closes the fd.
        val stream = FileOutputStream(fd)
        return stream.use {
          val channel = it.channel
          var held: FileLock? = null
          val deadline = SystemClock.elapsedRealtime() + 3000
          while (held == null) {
            held =
                try {
                  channel.tryLock()
                } catch (_: OverlappingFileLockException) {
                  null
                }
            if (held == null) {
              if (SystemClock.elapsedRealtime() >= deadline) throw Blocked()
              Thread.sleep(10)
            }
          }
          held.use {
            fun checkLockedNode() {
              val currentRoot = checkedRoot(parent)
              val current = Os.lstat(path.path)
              val opened = Os.fstat(fd)
              if (currentRoot.st_dev != directory.st_dev ||
                  currentRoot.st_ino != directory.st_ino ||
                  current.st_dev != stat.st_dev ||
                  current.st_ino != stat.st_ino ||
                  !OsConstants.S_ISREG(current.st_mode) ||
                  current.st_uid != Process.myUid() ||
                  current.st_nlink != 1L ||
                  current.st_mode and 511 != 384 ||
                  opened.st_dev != stat.st_dev ||
                  opened.st_ino != stat.st_ino ||
                  opened.st_nlink != 1L ||
                  opened.st_mode and 511 != 384)
                  throw Blocked()
            }
            checkLockedNode()
            try {
              work()
            } finally {
              checkLockedNode()
            }
          }
        }
      } finally {
        Os.close(fd)
      }
    }
  }
}

/**
 * Only accepts Context's actual OS noBackup directory, never a caller path. Android creates this
 * trusted base as 0771; private children remain 0700.
 */
internal class FoundationCandidateTrustedOsBaseV1(context: Context) {
  private val nativePath = context.applicationContext.noBackupFilesDir
  val path: File = nativePath.canonicalFile

  internal data class Identity(
      val dev: Long,
      val ino: Long,
      val uid: Int,
      val gid: Int,
      val mode: Int
  )

  internal companion object {
    fun validDirectory(mode: Int, uid: Int, gid: Int, appUid: Int, appGid: Int): Boolean =
        (mode and 61440) == 16384 &&
            ((mode and 4095) in listOf(448, 505)) &&
            uid == appUid &&
            ((mode and 4095) == 448 || gid == appGid)

    fun same(before: Identity, after: Identity): Boolean = before == after
  }

  fun capture(): Identity {
    val original = Os.lstat(nativePath.path)
    val current = Os.lstat(path.path)
    check(
        nativePath.canonicalFile == path &&
            Identity(
                original.st_dev,
                original.st_ino,
                original.st_uid,
                original.st_gid,
                original.st_mode) ==
                Identity(
                    current.st_dev,
                    current.st_ino,
                    current.st_uid,
                    current.st_gid,
                    current.st_mode))
    check(
        validDirectory(
            original.st_mode, original.st_uid, original.st_gid, Os.getuid(), Os.getgid()))
    check(validDirectory(current.st_mode, current.st_uid, current.st_gid, Os.getuid(), Os.getgid()))
    return Identity(current.st_dev, current.st_ino, current.st_uid, current.st_gid, current.st_mode)
  }

  fun check(expected: Identity) {
    check(same(expected, capture())) { "E_CANDIDATE_KEY_BLOCKED" }
  }
}
