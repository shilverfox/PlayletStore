package com.boilerplate

import android.os.Bundle;
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.swmansion.rnscreens.fragment.restoration.RNScreensFragmentFactory;

class MainActivity : ReactActivity() {

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String? = if ((application as MainApplication).bootSnapshot.getBoolean("recoveryRequired")) null else "Boilerplate"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      object : DefaultReactActivityDelegate(this, "Boilerplate", fabricEnabled) {
        override fun getMainComponentName(): String? = this@MainActivity.mainComponentName
        override fun getLaunchOptions(): Bundle = Bundle().apply {
          val requested = if (BuildConfig.FOUNDATION_INTERNAL_HOST) intent.getStringExtra("foundation.diagnostic") else null
          putString("foundationDiagnostic", if (requested in setOf("core", "transfer", "images", "image-identity", "session-network", "permissions", "release", "upgrade")) requested else "all")
          putBoolean("foundationInternalNativeHost", BuildConfig.FOUNDATION_INTERNAL_HOST)
          val profile = if (BuildConfig.FOUNDATION_INTERNAL_HOST) intent.getStringExtra("foundation.hostProfile") else null
          if (profile in setOf("business", "internal-tools", "diagnostic-services", "diagnostic-producer")) putString("foundationHostProfile", profile)
          putBoolean("foundationConfigRecoveryRequest", BuildConfig.FOUNDATION_INTERNAL_HOST && intent.getBooleanExtra("foundation.configRecovery", false))
          putBoolean("foundationSessionDiagnosticRequest", BuildConfig.FOUNDATION_INTERNAL_HOST && intent.getBooleanExtra("foundation.sessionDiagnostic", false))
          putBoolean("foundationPermissionsRequest", BuildConfig.FOUNDATION_INTERNAL_HOST && intent.getBooleanExtra("foundation.permissionsRequest", false))
          val cancellation = if (BuildConfig.FOUNDATION_INTERNAL_HOST) intent.getStringExtra("foundation.releaseCancellation") else null
          if (cancellation in setOf("native-first", "shared-marker", "native-ack")) putString("foundationReleaseCancellationProbe", cancellation)
          val health = if (BuildConfig.FOUNDATION_INTERNAL_HOST) intent.getStringExtra("foundation.releaseHealth") else null
          if (health in setOf("native-first", "shared-marker", "native-ack")) putString("foundationReleaseHealthProbe", health)
        }
      }

  //react-native-screens override
  override fun onCreate(savedInstanceState: Bundle?) {
    val app = application as MainApplication
    if (BuildConfig.FOUNDATION_INTERNAL_HOST && intent.getBooleanExtra("foundation.boot.retry", false)) {
      app.bootSnapshot = FoundationBootLedger.retryHost(this, app.bootSnapshot.getString("bootId"))
      intent.removeExtra("foundation.boot.retry")
    }
    if (BuildConfig.FOUNDATION_INTERNAL_HOST && !app.bootSnapshot.getBoolean("recoveryRequired") && intent.getStringExtra("foundation.boot.fault") == "before-js") {
      android.os.Process.killProcess(android.os.Process.myPid()); return
    }
    supportFragmentManager.fragmentFactory = RNScreensFragmentFactory()
    super.onCreate(savedInstanceState);
    if (app.bootSnapshot.getBoolean("recoveryRequired")) {
      val layout = android.widget.LinearLayout(this).apply { orientation = android.widget.LinearLayout.VERTICAL; setBackgroundColor(android.graphics.Color.WHITE); setPadding(32, 64, 32, 32) }
      layout.addView(android.widget.TextView(this).apply { text = "Foundation Recovery"; textSize = 26f })
      val detail = android.widget.TextView(this).apply { text = "Native startup paused after ${app.bootSnapshot.getInt("hostFailures")} incomplete attempts. Reason: ${app.bootSnapshot.getString("reason")}. No RN modules executed." }
      layout.addView(detail)
      layout.addView(android.widget.Button(this).apply {
        text = "Retry startup"; isEnabled = app.bootSnapshot.getString("reason") != "storage-unavailable"
        setOnClickListener { try { app.bootSnapshot = FoundationBootLedger.retryHost(this@MainActivity, app.bootSnapshot.getString("bootId")); intent.removeExtra("foundation.boot.fault"); recreate() } catch (_: Exception) { detail.text = "Native startup state unavailable. Existing data retained." } }
      })
      setContentView(layout)
    }
  }
}
