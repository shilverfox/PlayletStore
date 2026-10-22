package com.boilerplate

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {
  lateinit var bootSnapshot: org.json.JSONObject

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
          add(FoundationFilesPackage())
          add(FoundationNetworkPackage())
          add(FoundationSecurityPackage())
          add(FoundationDebugPackage())
          add(FoundationBootPackage())
          add(FoundationImagePackage())
          add(FoundationAppInfoPackage())
          add(FoundationLifecyclePackage())
          add(FoundationSessionPackage())
          add(FoundationConnectivityPackage())
          add(FoundationPermissionsPackage())
          add(FoundationAppStorePackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    bootSnapshot = FoundationBootLedger.beginHostBoot(this)
    loadReactNative(this)
  }
}
