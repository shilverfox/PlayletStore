package com.boilerplate

import org.foundation.session.FoundationSessionPackage
import org.foundation.session.FoundationSessionHost
import org.foundation.session.SessionHostConfiguration
import org.foundation.session.SessionModuleStoragePort
import org.foundation.boot.FoundationBootPackage
import org.foundation.boot.FoundationBootHost
import org.foundation.boot.BootHostConfiguration
import org.foundation.appstore.FoundationAppStorePackage
import org.foundation.permissions.FoundationPermissionsPackage
import org.foundation.permissions.FoundationPermissionBroker
import org.foundation.permissions.PermissionsHostConfiguration
import org.foundation.permissions.CameraAvailability
import org.foundation.security.FoundationSecurityPackage
import org.foundation.lifecycle.FoundationLifecyclePackage

import org.foundation.appinfo.FoundationAppInfoPackage
import org.foundation.files.FoundationFilesPackage
import org.foundation.files.FilesHostConfiguration
import org.foundation.http.FoundationNetworkPackage
import org.foundation.http.HttpHostConfiguration
import org.foundation.connectivity.FoundationConnectivityPackage
import org.foundation.image.FoundationImagePackage
import org.foundation.image.ImageHostConfiguration
import org.foundation.image.ExistingSessionInstallationProvider

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

open class MainApplication : Application(), ReactApplication {
  private val installedModulePolicy by lazy { FoundationInstalledModulePolicyV3.forContext(this) }
  private lateinit var filesConfiguration: FilesHostConfiguration
  private lateinit var httpConfiguration: HttpHostConfiguration
  private lateinit var imageConfiguration: ImageHostConfiguration

  /** Override in trusted native composition to verify the real business backend. */
  protected open fun createNativeAuthenticationProvider():
      org.foundation.session.SessionAuthenticationProvider? = null

  private fun sessionConfiguration(
      provider: org.foundation.session.SessionAuthenticationProvider?
  ) =
      SessionHostConfiguration(
          applicationId = BuildConfig.APPLICATION_ID,
          internalHost = BuildConfig.FOUNDATION_INTERNAL_HOST,
          candidateKeyProviderEnabled = BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED,
          candidateKeySigningPolicyHash = BuildConfig.FOUNDATION_CANDIDATE_KEY_SIGNING_POLICY_HASH,
          moduleStorage =
              object : SessionModuleStoragePort {
                override fun <T> withExclusiveLock(
                    context: android.content.Context,
                    work: () -> T
                ): T = FoundationDebugIdentityFiles.locked(context, work)

                override fun validateEmptyLegacyInventory(context: android.content.Context) =
                    FoundationDebugIdentityFiles.legacyEmpty(context)
              },
          authenticationProvider = provider,
          anonymousOnly = provider == null,
          moduleAuthorizer = installedModulePolicy,
          domainOwners = { supplied ->
            val authority =
                supplied as? org.foundation.session.FoundationSessionResourceAuthorityV3
                    ?: error("E_LIFECYCLE_OWNERS_INVALID")
            val http = org.foundation.session.FoundationSessionHttpService(this, authority)
            httpConfiguration =
                HttpHostConfiguration(
                    http, FoundationHostTransportPolicy, http, installedModulePolicy)
            imageConfiguration =
                ImageHostConfiguration(
                    ExistingSessionInstallationProvider, FoundationHostTransportPolicy, authority)
            val storage = org.foundation.storage.FoundationStorageLifecycleOwnerV3(this, authority)
            filesConfiguration =
                FilesHostConfiguration(BuildConfig.FOUNDATION_INTERNAL_HOST, storage)
            val network =
                org.foundation.http.FoundationNetworkLifecycleOwnerV3(this, httpConfiguration)
            org.foundation.session.FoundationSessionReleaseHostV3.configure(this, authority, network, installedModulePolicy) { caller, bytes, source ->
              @OptIn(com.facebook.react.common.annotations.FrameworkAPI::class)
              fun evaluate(): Boolean {
                check((caller.javaScriptContextHolder?.get() ?: 0L)!=0L) {"E_RELEASE_CALLER_REALM"}
                com.callstack.repack.NativeScriptLoader(caller).evaluate(bytes,source)
                return true
              }
              evaluate()
            }
            listOf(
                FoundationDebugRuntimeV3.owner(this, authority, network),
                org.foundation.image.FoundationImageLifecycleOwnerV3(this, imageConfiguration),
                network,
                storage)
          },
      )

  private val bootConfiguration =
      BootHostConfiguration(
          preflight = { context -> FoundationSessionHost.preBootCheck(context) },
          binaryIdentity = { context ->
            "${BuildConfig.VERSION_NAME}:${BuildConfig.VERSION_CODE}:${context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime}"
          },
          snapshotObserver = { snapshot -> bootSnapshot = snapshot },
      )
  private val permissionsConfiguration =
      PermissionsHostConfiguration(
          if (BuildConfig.FOUNDATION_INTERNAL_HOST) CameraAvailability.SYSTEM_FEATURE_CAMERA_ANY
          else CameraAvailability.UNAVAILABLE)
  lateinit var bootSnapshot: org.json.JSONObject

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
        context = applicationContext,
        packageList =
            PackageList(this).packages.apply {
              // Packages that cannot be autolinked yet can be added manually here, for example:
              // add(MyReactNativePackage())
              add(FoundationFilesPackage(filesConfiguration))
              add(FoundationNetworkPackage(httpConfiguration))
              add(FoundationSecurityPackage())
              if (!BuildConfig.FOUNDATION_SESSION_LITE) add(FoundationDebugPackage())
              add(FoundationBootPackage())
              if (!BuildConfig.FOUNDATION_SESSION_LITE) add(FoundationImagePackage(imageConfiguration))
              add(FoundationAppInfoPackage())
              add(FoundationLifecyclePackage())
              if (BuildConfig.FOUNDATION_SESSION_LITE) add(org.foundation.session.lite.FoundationSessionLitePackage())
              else add(FoundationSessionPackage())
              add(FoundationConnectivityPackage())
              add(FoundationPermissionsPackage(permissionsConfiguration))
              add(FoundationAppStorePackage())
            },
    )
  }

  override fun onCreate() {
    super.onCreate()
    if (BuildConfig.FOUNDATION_SESSION_LITE) {
      startLiteHost()
      return
    }
    FoundationSessionHost.configure(sessionConfiguration(createNativeAuthenticationProvider()))
    org.foundation.storage.FoundationStorageLegacyBarrierV3.configureSourceGuard { context ->
      org.foundation.session.FoundationSessionDebugGateway.usesV3(context)
    }
    FoundationDebugRuntimeV3.configureManagedFilesGuard(this)
    if (BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED) {
      FoundationSessionHost.initializeResourceOwners(this)
    } else {
      filesConfiguration = FilesHostConfiguration(BuildConfig.FOUNDATION_INTERNAL_HOST)
      httpConfiguration =
          HttpHostConfiguration(
              ExistingSessionHttpService(this),
              FoundationHostTransportPolicy,
              controlAuthorizationPolicy = installedModulePolicy)
      imageConfiguration =
          ImageHostConfiguration(ExistingSessionInstallationProvider, FoundationHostTransportPolicy)
    }
    FoundationBootHost.configure(bootConfiguration)
    FoundationAppStoreHostAdapter.configure()
    // Freeze trusted native policy before any RN realm or native scan Activity can query it.
    FoundationPermissionBroker.configure(permissionsConfiguration)
    bootSnapshot = FoundationBootLedger.beginHostBoot(this)
    loadReactNative(this)
  }
  /** Only native composition can supply authentication; JS cannot install a provider or tokens. */
  protected open fun createLiteAuthenticationProvider(): org.foundation.session.lite.LiteAuthenticationProvider? = null
  protected open fun liteNetworkOrigin(): String = "https://localhost:9443"

  private fun startLiteHost() {
    check(BuildConfig.DEBUG && BuildConfig.FOUNDATION_INTERNAL_HOST)
    org.foundation.session.lite.AndroidLiteHost.install(
      org.foundation.session.lite.AndroidLiteHost.Configuration(this,createLiteAuthenticationProvider(),liteNetworkOrigin()))
    FoundationBootHost.configure(BootHostConfiguration(
      preflight = { check(org.foundation.session.lite.AndroidLiteHost.isInstalled()) },
      binaryIdentity = bootConfiguration.binaryIdentity,
      snapshotObserver = { snapshot -> bootSnapshot = snapshot }))
    filesConfiguration = FilesHostConfiguration(moduleFactory = { org.foundation.session.lite.LiteFilesModule(it) })
    httpConfiguration = HttpHostConfiguration(moduleFactory = { org.foundation.session.lite.LiteNetworkModule(it) })
    FoundationPermissionBroker.configure(permissionsConfiguration)
    // Boot remains the existing independent ledger in P2; no Session preflight or V3 owners.
    bootSnapshot = FoundationBootLedger.beginHostBoot(this)
    android.util.Log.i("FoundationSessionLite","mode=internal-p2a oldSessionModules=absent independentPackages=security,connectivity,appstore")
    loadReactNative(this)
  }

}
