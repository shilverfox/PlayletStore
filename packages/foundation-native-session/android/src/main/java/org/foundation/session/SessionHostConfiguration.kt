package org.foundation.session

import android.content.Context
import org.foundation.storage.ResourceDomainOwnerV3
import org.foundation.storage.ResourceSessionAuthorityV3

/**
 * Native-only ModuleStorage boundary. The host owns the existing directory lock and inventory
 * implementation; Session never receives an arbitrary path.
 */
interface SessionModuleStoragePort {
  fun <T> withExclusiveLock(context: Context, work: () -> T): T

  fun validateEmptyLegacyInventory(context: Context)
}

/** Validates an actually installed native module manifest; never a JS claim. */
fun interface SessionModuleAuthorizerV3 {
  fun authorizeInstalledModule(moduleId: String)
}

/** Immutable values compiled into the consuming application, installed before Boot begins. */
class SessionHostConfiguration
@JvmOverloads
constructor(
    val applicationId: String,
    val internalHost: Boolean,
    val candidateKeyProviderEnabled: Boolean,
    val candidateKeySigningPolicyHash: String,
    val moduleStorage: SessionModuleStoragePort,
    val authenticationProvider: SessionAuthenticationProvider? = null,
    val moduleAuthorizer: SessionModuleAuthorizerV3? = null,
    val domainOwners: ((ResourceSessionAuthorityV3) -> List<ResourceDomainOwnerV3>)? = null,
    val anonymousOnly: Boolean = false,
)

object FoundationSessionHost {
  @Volatile private var current: SessionHostConfiguration? = null

  @Synchronized
  fun configure(configuration: SessionHostConfiguration) {
    check(current == null || current === configuration) { "E_SESSION_HOST_ALREADY_CONFIGURED" }
    require(configuration.applicationId.isNotEmpty()) { "E_SESSION_HOST_CONFIGURATION" }
    require(!configuration.anonymousOnly || configuration.authenticationProvider == null) {
      "E_SESSION_AUTHENTICATION_MODE"
    }
    org.foundation.boot.FoundationBootLedger.configureReleaseFailureJournal(
        configuration.candidateKeyProviderEnabled)
    if (current == null)
        org.foundation.files.FoundationReleaseModuleFilesGuardV3.configure(
            configuration.applicationId) {
              configuration.candidateKeyProviderEnabled
            }
    if (current == null)
        FoundationSessionCandidateKeyProviderV1.configureDiagnostics(
            if (configuration.internalHost)
                { error ->
                  val codes =
                      setOf(
                          "E_INVALID_REQUEST",
                          "E_STALE_FENCE",
                          "E_CANDIDATE_MISMATCH",
                          "E_SESSION_UNAVAILABLE",
                          "E_LIFECYCLE_NOT_READY",
                          "E_RECOVERY_REQUIRED",
                          "E_IDENTITY_METADATA_CAPACITY",
                          "E_KEY_ENROLLMENT_BLOCKED",
                          "E_CANDIDATE_KEY_BLOCKED",
                          "E_CANDIDATE_ENROLLMENT_BLOCKED",
                          "E_AUTHENTICATION_PROVIDER_REQUIRED",
                          "E_DEBUG_MIGRATION_REQUIRED")
                  val code = error.message?.takeIf { it in codes } ?: "E_PROVIDER_NATIVE_FAILURE"
                  val frames =
                      error.stackTrace.take(24).joinToString("\n") {
                        "${it.className}.${it.methodName}(${it.fileName}:${it.lineNumber})"
                      }
                  android.util.Log.e(
                      "FoundationSessionProvider",
                      error.javaClass.simpleName + ":" + code + "\n" + frames)
                }
            else null)
    current = configuration
  }

  internal fun configuration(): SessionHostConfiguration =
      checkNotNull(current) { "E_SESSION_HOST_NOT_CONFIGURED" }

  private var frozenDomainOwners: List<ResourceDomainOwnerV3>? = null
  private var constructingDomainOwners = false

  @Synchronized
  internal fun domainOwners(context: Context): List<ResourceDomainOwnerV3> {
    frozenDomainOwners?.let {
      return it
    }
    check(!constructingDomainOwners) { "E_LIFECYCLE_OWNERS_REENTRY" }
    val host = configuration()
    check(context.applicationContext.packageName == host.applicationId) {
      "E_LIFECYCLE_OWNERS_INVALID"
    }
    val factory = host.domainOwners ?: error("E_LIFECYCLE_OWNERS_UNAVAILABLE")
    constructingDomainOwners = true
    try {
      val owners = factory(FoundationSessionResourceAuthorityV3(context)).toList()
      check(
          owners.size == 4 &&
              owners.map { it.domain }.toSet() == org.foundation.storage.RESOURCE_DOMAINS_V3) {
            "E_LIFECYCLE_OWNERS_INVALID"
          }
      frozenDomainOwners = owners
      return owners
    } finally {
      constructingDomainOwners = false
    }
  }

  /** Existing compiled composition only; never invokes the owner factory. */
  @Synchronized
  internal fun existingDomainOwner(context: Context, domain: String): ResourceDomainOwnerV3 {
    check(context.applicationContext.packageName == configuration().applicationId) {
      "E_LIFECYCLE_OWNERS_INVALID"
    }
    return frozenDomainOwners?.singleOrNull { it.domain == domain }
        ?: error("E_DEBUG_OWNER_CONFIGURATION")
  }

  /** Native composition only; no filesystem recovery or business grant. */
  fun initializeResourceOwners(context: Context): List<ResourceDomainOwnerV3> =
      domainOwners(context)

  internal fun assertAnonymousSource(value: org.json.JSONObject) {
    if (!configuration().anonymousOnly) return
    FoundationSessionAnonymousPolicyV3.requireSource(value)
  }

  internal fun domainOwner(context: Context, domain: String): ResourceDomainOwnerV3 =
      domainOwners(context).single { it.domain == domain }

  /** Boot invokes this native preflight; Boot does not depend on Session. */
  fun preBootCheck(context: Context) = FoundationCandidateEnrollmentGateV1.preBootCheck(context)
}
