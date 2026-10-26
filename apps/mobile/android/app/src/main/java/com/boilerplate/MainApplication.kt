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

class MainApplication : Application(), ReactApplication {
  private val sessionConfiguration = SessionHostConfiguration(
    applicationId = BuildConfig.APPLICATION_ID,
    internalHost = BuildConfig.FOUNDATION_INTERNAL_HOST,
    candidateKeyProviderEnabled = BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED,
    candidateKeySigningPolicyHash = BuildConfig.FOUNDATION_CANDIDATE_KEY_SIGNING_POLICY_HASH,
    moduleStorage = object : SessionModuleStoragePort {
      override fun <T> withExclusiveLock(context: android.content.Context, work: () -> T): T =
        FoundationDebugIdentityFiles.locked(context, work)
      override fun validateEmptyLegacyInventory(context: android.content.Context) =
        FoundationDebugIdentityFiles.legacyEmpty(context)
    },
  )
  private val bootConfiguration = BootHostConfiguration(
    preflight = { context -> FoundationSessionHost.preBootCheck(context) },
    binaryIdentity = { context -> "${BuildConfig.VERSION_NAME}:${BuildConfig.VERSION_CODE}:${context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime}" },
    snapshotObserver = { snapshot -> bootSnapshot = snapshot },
  )
  private val permissionsConfiguration = PermissionsHostConfiguration(
    if (BuildConfig.FOUNDATION_INTERNAL_HOST) CameraAvailability.SYSTEM_FEATURE_CAMERA_ANY else CameraAvailability.UNAVAILABLE
  )
  lateinit var bootSnapshot: org.json.JSONObject

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
          add(FoundationFilesPackage(FilesHostConfiguration(BuildConfig.FOUNDATION_INTERNAL_HOST)))
          add(FoundationNetworkPackage(HttpHostConfiguration(ExistingSessionHttpService(this@MainApplication), FoundationHostTransportPolicy)))
          add(FoundationSecurityPackage())
          add(FoundationDebugPackage())
          add(FoundationBootPackage())
          add(FoundationImagePackage(ImageHostConfiguration(ExistingSessionInstallationProvider, FoundationHostTransportPolicy)))
          add(FoundationAppInfoPackage())
          add(FoundationLifecyclePackage())
          add(FoundationSessionPackage())
          add(FoundationConnectivityPackage())
          add(FoundationPermissionsPackage(permissionsConfiguration))
          add(FoundationAppStorePackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    FoundationSessionHost.configure(sessionConfiguration)
    FoundationBootHost.configure(bootConfiguration)
    FoundationAppStoreHostAdapter.configure()
    // Freeze trusted native policy before any RN realm or native scan Activity can query it.
    FoundationPermissionBroker.configure(permissionsConfiguration)
    bootSnapshot = FoundationBootLedger.beginHostBoot(this)
    loadReactNative(this)
  }
}
