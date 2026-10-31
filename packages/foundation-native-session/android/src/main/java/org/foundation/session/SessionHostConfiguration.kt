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
class SessionHostConfiguration(
    val applicationId: String,
    val internalHost: Boolean,
    val candidateKeyProviderEnabled: Boolean,
    val candidateKeySigningPolicyHash: String,
    val moduleStorage: SessionModuleStoragePort,
    val authenticationProvider: SessionAuthenticationProvider? = null,
    val moduleAuthorizer: SessionModuleAuthorizerV3? = null,
    val domainOwners: ((ResourceSessionAuthorityV3) -> List<ResourceDomainOwnerV3>)? = null,
)

object FoundationSessionHost {
  @Volatile private var current: SessionHostConfiguration? = null

  @Synchronized
  fun configure(configuration: SessionHostConfiguration) {
    check(current == null || current === configuration) { "E_SESSION_HOST_ALREADY_CONFIGURED" }
    require(configuration.applicationId.isNotEmpty()) { "E_SESSION_HOST_CONFIGURATION" }
    current = configuration
  }

  internal fun configuration(): SessionHostConfiguration =
      checkNotNull(current) { "E_SESSION_HOST_NOT_CONFIGURED" }

  /** Boot invokes this native preflight; Boot does not depend on Session. */
  fun preBootCheck(context: Context) = FoundationCandidateEnrollmentGateV1.preBootCheck(context)
}
