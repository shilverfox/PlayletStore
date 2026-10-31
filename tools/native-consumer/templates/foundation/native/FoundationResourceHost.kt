package __IDENTITY__

import android.content.Context
import org.foundation.files.FilesHostConfiguration
import org.foundation.http.FoundationNetworkLifecycleOwnerV3
import org.foundation.http.HttpHostConfiguration
import org.foundation.http.HttpsOnlyHttpTransportPolicy
import org.foundation.image.ExistingSessionInstallationProvider
import org.foundation.image.FoundationImageLifecycleOwnerV3
import org.foundation.image.HttpsOnlyTransportPolicy
import org.foundation.image.ImageHostConfiguration
import org.foundation.session.*
import org.foundation.storage.FoundationStorageLegacyBarrierV3
import org.foundation.storage.FoundationStorageLifecycleOwnerV3

/** Native composition only; authority and all four owner implementations belong to SDKs. */
internal class FoundationResourceHost(context: Context, provider: SessionAuthenticationProvider?) {
  private val context = context.applicationContext
  lateinit var files: FilesHostConfiguration
    private set

  lateinit var http: HttpHostConfiguration
    private set

  lateinit var image: ImageHostConfiguration
    private set

  private val policy by lazy {
    FoundationInstalledModulePolicyV3.forContext(this.context, false, !BuildConfig.DEBUG)
  }
  val session =
      SessionHostConfiguration(
          applicationId = BuildConfig.APPLICATION_ID,
          internalHost = false,
          candidateKeyProviderEnabled = BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED,
          candidateKeySigningPolicyHash = BuildConfig.FOUNDATION_CANDIDATE_KEY_SIGNING_POLICY_HASH,
          moduleStorage = FoundationModuleStoragePort(),
          authenticationProvider = provider,
          anonymousOnly = provider == null,
          moduleAuthorizer =
              if (BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED) policy else null,
          domainOwners = { supplied ->
            val authority =
                supplied as? FoundationSessionResourceAuthorityV3
                    ?: error("E_LIFECYCLE_OWNERS_INVALID")
            val service = FoundationSessionHttpService(this.context, authority)
            http = HttpHostConfiguration(service, HttpsOnlyHttpTransportPolicy, service, policy)
            image =
                ImageHostConfiguration(
                    ExistingSessionInstallationProvider, HttpsOnlyTransportPolicy, authority)
            val storage = FoundationStorageLifecycleOwnerV3(this.context, authority)
            files = FilesHostConfiguration(false, storage)
            val network = FoundationNetworkLifecycleOwnerV3(this.context, http)
            listOf(
                FoundationDebugPhysicalRuntime.owner(this.context, authority, network),
                FoundationImageLifecycleOwnerV3(this.context, image),
                network,
                storage,
            )
          },
      )

  fun configure() {
    FoundationSessionHost.configure(session)
    FoundationStorageLegacyBarrierV3.configureSourceGuard { source ->
      FoundationSessionDebugGateway.usesV3(source)
    }
    FoundationDebugPhysicalRuntime.configureGuard(context)
    if (BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED) {
      FoundationSessionHost.initializeResourceOwners(context)
    } else {
      // V2 never acquires a managed Network owner or Session V3 transport.
      http =
          HttpHostConfiguration(FoundationSessionHttpService(context), HttpsOnlyHttpTransportPolicy)
      files = FilesHostConfiguration(false)
      image = ImageHostConfiguration(ExistingSessionInstallationProvider, HttpsOnlyTransportPolicy)
    }
  }
}
