package org.foundation.session

import android.content.Context
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File

/**
 * Early native gate, not a v3 reducer/capability or first enrollment API. Every production caller
 * already holds Boot, optionally Session. Never takes upstream locks; provider lock is released
 * before reading Session material.
 */
internal object FoundationCandidateEnrollmentGateV1 {
  enum class Route {
    LegacyV2,
    Schema3BusinessUnavailable
  }

  class Blocked : IllegalStateException("E_KEY_ENROLLMENT_BLOCKED")

  class BusinessUnavailable : IllegalStateException("E_SESSION_UNAVAILABLE")

  internal interface NativeAccess {
    fun discover(): FoundationSessionCandidateKeyProviderV1.Snapshot

    fun rootExists(): Boolean

    fun artifacts(): Boolean

    fun inspectLegacy()

    fun inspectEnrollment()

    fun resumeExisting()

    fun attachNative(
        attempt: FoundationSessionAttachV3.NativeAttempt,
        boot: String,
        environment: String
    )
  }

  private fun configured(context: Context): Boolean {
    // Actual compiled input; no intent, JS, remote config or runtime env reads.
    check(
        context.applicationContext.packageName ==
            FoundationSessionHost.configuration().applicationId) {
          "E_KEY_ENROLLMENT_BLOCKED"
        }
    val enabled = FoundationSessionHost.configuration().candidateKeyProviderEnabled
    val policy = FoundationSessionHost.configuration().candidateKeySigningPolicyHash
    check(if (enabled) policy.matches(Regex("[a-f0-9]{64}")) else policy.isEmpty()) {
      "E_KEY_ENROLLMENT_BLOCKED"
    }
    // This hash is a build binding, NOT runtime signature/anti-downgrade proof.
    return enabled
  }

  private fun access(context: Context, store: FoundationSessionStore?): NativeAccess {
    return AndroidAccess(context, store)
  }

  private fun observe(
      context: Context,
      store: FoundationSessionStore? = null
  ): Pair<NativeAccess?, Boolean> {
    if (!configured(context)) return null to false
    val a = access(context, store)
    val os = a.discover() // app-fixed, installation independent; no cached absence
    val protected =
        os.candidateScopeHash != null ||
            os.intentHash != null ||
            os.boundHash != null ||
            os.finalHash != null
    if (!a.rootExists()) {
      check(!protected) { "E_KEY_ENROLLMENT_BLOCKED" }
      return a to false
    }
    val enrollment = protected || a.artifacts()
    if (enrollment) a.inspectEnrollment() else a.inspectLegacy()
    return a to enrollment
  }

  /** Invoke after Boot OS lock, before ANY original read/fresh/key/state work. */
  fun preBootCheck(context: Context) {
    observe(context)
  }

  /** Before Store.locked may mkdir Sessionroot or CREATE state.lock. */
  fun beforeSessionLock(context: Context) {
    observe(context)
  }

  fun hasSchema3(context: Context, store: FoundationSessionStore): Boolean =
      observe(context, store).second

  /** Read-only actual OS FINAL observation; never substitutes for its proof. */
  fun finalizedEnrollment(context: Context, store: FoundationSessionStore): Boolean {
    val (access, enrollment) = observe(context, store)
    return enrollment && checkNotNull(access).discover().finalHash != null
  }

  /** Old business load/save/recover may NEVER consume retained enrollment. */
  fun beforeLegacyAccess(context: Context) {
    check(!observe(context).second) { "E_KEY_ENROLLMENT_BLOCKED" }
  }

  fun beforeFreshMaterial(context: Context) {
    check(!observe(context).second) { "E_KEY_ENROLLMENT_BLOCKED" }
  }

  /** Sole recovery owner, called on the first attach BEFORE old read or bump. */
  fun recoverBeforeAttach(
      context: Context,
      store: FoundationSessionStore,
      attempt: FoundationSessionAttachV3.NativeAttempt,
      boot: String,
      environment: String
  ): Route {
    attempt.checkScope(boot, environment)
    val (a, enrollment) = observe(context, store)
    if (!enrollment) return Route.LegacyV2
    check(a != null)
    check(store.candidateEnrollmentEnvironmentExisting() == environment)
    a.resumeExisting()
    a.attachNative(attempt, boot, environment)
    a.inspectEnrollment()
    return Route.Schema3BusinessUnavailable
  }

  private class AndroidAccess(private val context: Context, store: FoundationSessionStore?) :
      NativeAccess {
    private val actual = store ?: FoundationSessionStore(context)
    private val trustedBase = FoundationCandidateTrustedOsBaseV1(context)
    private val base = trustedBase.path
    private var baseIdentity: FoundationCandidateTrustedOsBaseV1.Identity? = null

    private fun <T> stable(work: () -> T): T {
      val captured = baseIdentity ?: trustedBase.capture().also { baseIdentity = it }
      trustedBase.check(captured)
      return try {
        work()
      } finally {
        trustedBase.check(captured)
      }
    }

    private val root = File(base, "foundation-session-v2")

    override fun discover() = stable {
      FoundationSessionCandidateKeyProviderV1(
              context,
              object : FoundationSessionCandidateKeyProviderV1.NativeProofValidator {
                // Discovery never authorizes mint/create. Any accidental use fails closed.
                override fun validate(
                    request: FoundationSessionCandidateKeyProviderV1.ProofRequest
                ): FoundationSessionCandidateKeyProviderV1.ProofDecision = throw Blocked()
              })
          .discover()
    }

    override fun rootExists(): Boolean = stable {
      val s =
          try {
            Os.lstat(root.path)
          } catch (e: ErrnoException) {
            if (e.errno == OsConstants.ENOENT) return@stable false
            throw e
          }
      check(
          OsConstants.S_ISDIR(s.st_mode) &&
              s.st_uid == Os.getuid() &&
              (s.st_mode and 511) == 448 &&
              root.canonicalFile == root.absoluteFile)
      true
    }

    override fun artifacts(): Boolean = stable {
      check(rootExists())
      (root.list() ?: error("E_KEY_ENROLLMENT_BLOCKED")).any {
        it.startsWith("candidate-key-") ||
            it.startsWith(".candidate-key-") ||
            it == "network-legacy-v3"
      }
    }

    override fun inspectLegacy() {
      stable { actual.candidateEnrollmentInspectLegacyExisting() }
    }

    private fun typed(): Boolean =
        FoundationSessionAttachV3.hasWitness(root) ||
            (discover().finalHash != null &&
                !File(root, "network-legacy-v3/outer.prepare").exists() &&
                !File(root, "candidate-key-composite.enc").exists() &&
                !File(root, ".candidate-key-composite.enc.part").exists())

    override fun inspectEnrollment() {
      stable {
        if (FoundationSessionAttachV3.hasBusinessWitness(root))
            FoundationSessionAttachV3.forBusiness(context, actual).inspectReadOnly()
        else if (typed()) FoundationSessionAttachV3(context, actual).inspectReadOnly()
        else FoundationSessionCandidateEnrollmentPublicationV1(context, actual).observeExisting()
      }
    }

    override fun resumeExisting() {
      stable {
        if (FoundationSessionAttachV3.hasBusinessWitness(root))
            FoundationSessionAttachV3.forBusiness(context, actual).recoverPendingExact()
        else if (typed()) FoundationSessionAttachV3(context, actual).recoverPendingExact()
        else FoundationSessionCandidateEnrollmentPublicationV1(context, actual).resumeExisting()
      }
    }

    override fun attachNative(
        attempt: FoundationSessionAttachV3.NativeAttempt,
        boot: String,
        environment: String
    ) {
      stable {
        FoundationSessionAttachV3(context, actual).attachNativeInstance(attempt, boot, environment)
      }
    }
  }
}
