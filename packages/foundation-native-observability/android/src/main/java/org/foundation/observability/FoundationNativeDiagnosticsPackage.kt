package org.foundation.observability

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class FoundationNativeDiagnosticsModule(context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
  override fun getName() = "FoundationNativeDiagnostics"

  private fun result(promise: Promise, action: () -> String) {
    try {
      promise.resolve(action())
    } catch (_: Throwable) {
      promise.reject("diagnostics-unavailable", "diagnostics-unavailable")
    }
  }

  @ReactMethod
  fun getStatus(promise: Promise) = result(promise) { FoundationDiagnosticsHost.getStatus() }

  @ReactMethod
  fun readPending(limit: Double, promise: Promise) =
      result(promise) {
        require(limit.isFinite() && limit % 1.0 == 0.0 && limit in 1.0..32.0)
        FoundationDiagnosticsHost.readPending(limit.toInt())
      }

  @ReactMethod
  fun acknowledge(reportId: String, promise: Promise) =
      result(promise) {
        FoundationDiagnosticsHost.acknowledge(reportId)
      }

  @ReactMethod fun clear(promise: Promise) = result(promise) { FoundationDiagnosticsHost.clear() }
}

class FoundationNativeDiagnosticsPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
      listOf(FoundationNativeDiagnosticsModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
      emptyList()
}
