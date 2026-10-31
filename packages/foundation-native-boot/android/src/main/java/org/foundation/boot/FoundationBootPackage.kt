package org.foundation.boot

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import org.json.JSONObject

class FoundationBootModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
  private var attached = false
  private var attachedBootId: String? = null

  override fun getName() = "FoundationBoot"

  private fun result(promise: Promise, work: () -> JSONObject) {
    try {
      promise.resolve(Arguments.makeNativeMap(jsonMap(work())))
    } catch (_: Exception) {
      promise.reject("E_BOOT", "Native boot ledger operation failed")
    }
  }

  private fun jsonMap(value: JSONObject): Map<String, Any?> =
      value.keys().asSequence().associateWith { key ->
        when (val item = value.get(key)) {
          JSONObject.NULL -> null
          is org.json.JSONArray -> (0 until item.length()).map { item.get(it) }
          else -> item
        }
      }

  @ReactMethod
  fun getState(promise: Promise) =
      result(promise) {
        val state =
            if (!attached) FoundationBootLedger.attachRealm(context)
            else FoundationBootLedger.snapshot(context)
        if (attached)
            require(attachedBootId == state.getString("bootId")) { "Stale native boot module" }
        attachedBootId = state.getString("bootId")
        attached = true
        FoundationBootHost.snapshotChanged(state)
        state
      }

  @ReactMethod
  fun markHostReady(bootId: String, promise: Promise) =
      result(promise) { FoundationBootLedger.hostReady(context, bootId) }

  @ReactMethod
  fun beginRelease(
      bootId: String,
      releaseId: String,
      launchId: String,
      generation: Double,
      promise: Promise
  ) =
      result(promise) {
        require(
            generation.isFinite() &&
                generation % 1.0 == 0.0 &&
                generation in 1.0..9007199254740991.0)
        FoundationBootLedger.beginRelease(context, bootId, releaseId, launchId, generation.toLong())
      }

  @ReactMethod
  fun beginReleaseScoped(
      bootId: String,
      releaseId: String,
      launchId: String,
      generation: Double,
      scopeKey: String,
      promise: Promise
  ) =
      result(promise) {
        require(
            generation.isFinite() &&
                generation % 1.0 == 0.0 &&
                generation in 1.0..9007199254740991.0)
        FoundationBootLedger.beginReleaseScoped(
            context, bootId, releaseId, launchId, generation.toLong(), scopeKey)
      }

  @ReactMethod
  fun getPolicyCancellation(bootId: String, scopeKey: String, promise: Promise) {
    try {
      val value = FoundationBootLedger.getPolicyCancellation(context, bootId, scopeKey)
      if (value == org.json.JSONObject.NULL) promise.resolve(null)
      else
          promise.resolve(
              com.facebook.react.bridge.Arguments.makeNativeMap(
                  jsonMap(value as org.json.JSONObject)))
    } catch (_: Exception) {
      promise.reject("E_BOOT", "Native boot ledger operation failed")
    }
  }

  @ReactMethod
  fun ackPolicyCancellation(
      bootId: String,
      scopeKey: String,
      releaseId: String,
      launchId: String,
      generation: Double,
      originBootId: String,
      promise: Promise
  ) =
      result(promise) {
        require(
            generation.isFinite() &&
                generation % 1.0 == 0.0 &&
                generation in 1.0..9007199254740991.0)
        FoundationBootLedger.ackPolicyCancellation(
            context, bootId, scopeKey, releaseId, launchId, generation.toLong(), originBootId)
      }

  @ReactMethod
  fun prepareReleaseHealth(
      bootId: String,
      releaseId: String,
      launchId: String,
      generation: Double,
      scopeKey: String,
      promise: Promise
  ) =
      result(promise) {
        require(
            generation.isFinite() &&
                generation % 1.0 == 0.0 &&
                generation in 1.0..9007199254740991.0)
        FoundationBootLedger.prepareReleaseHealth(
            context, bootId, releaseId, launchId, generation.toLong(), scopeKey)
      }

  @ReactMethod
  fun getReleaseHealth(bootId: String, scopeKey: String, promise: Promise) {
    try {
      val value = FoundationBootLedger.getReleaseHealth(context, bootId, scopeKey)
      if (value == JSONObject.NULL) promise.resolve(null)
      else promise.resolve(Arguments.makeNativeMap(jsonMap(value as JSONObject)))
    } catch (_: Exception) {
      promise.reject("E_BOOT", "Native boot ledger operation failed")
    }
  }

  @ReactMethod
  fun prepareReleaseFailure(
      bootId: String,
      releaseId: String,
      launchId: String,
      generation: Double,
      scopeKey: String,
      promise: Promise
  ) =
      result(promise) {
        require(
            generation.isFinite() &&
                generation % 1.0 == 0.0 &&
                generation in 1.0..9007199254740991.0)
        FoundationBootLedger.prepareReleaseFailure(
            context, bootId, releaseId, launchId, generation.toLong(), scopeKey)
      }

  @ReactMethod
  fun getReleaseFailure(bootId: String, scopeKey: String, promise: Promise) {
    try {
      val value = FoundationBootLedger.getReleaseFailure(context, bootId, scopeKey)
      if (value == JSONObject.NULL) promise.resolve(null)
      else promise.resolve(Arguments.makeNativeMap(jsonMap(value as JSONObject)))
    } catch (_: Exception) {
      promise.reject("E_BOOT", "Native boot ledger operation failed")
    }
  }

  @ReactMethod
  fun ackReleaseFailure(
      bootId: String,
      scopeKey: String,
      releaseId: String,
      launchId: String,
      generation: Double,
      originBootId: String,
      promise: Promise
  ) =
      result(promise) {
        require(
            generation.isFinite() &&
                generation % 1.0 == 0.0 &&
                generation in 1.0..9007199254740991.0)
        FoundationBootLedger.ackReleaseFailure(
            context, bootId, scopeKey, releaseId, launchId, generation.toLong(), originBootId)
      }

  @ReactMethod
  fun ackReleaseHealth(
      bootId: String,
      scopeKey: String,
      releaseId: String,
      launchId: String,
      generation: Double,
      originBootId: String,
      promise: Promise
  ) =
      result(promise) {
        require(
            generation.isFinite() &&
                generation % 1.0 == 0.0 &&
                generation in 1.0..9007199254740991.0)
        FoundationBootLedger.ackReleaseHealth(
            context, bootId, scopeKey, releaseId, launchId, generation.toLong(), originBootId)
      }

  @ReactMethod
  fun cancelRelease(
      bootId: String,
      releaseId: String,
      launchId: String,
      generation: Double,
      promise: Promise
  ) =
      result(promise) {
        require(
            generation.isFinite() &&
                generation % 1.0 == 0.0 &&
                generation in 1.0..9007199254740991.0)
        FoundationBootLedger.cancelRelease(
            context, bootId, releaseId, launchId, generation.toLong())
      }

  @ReactMethod
  fun markRelease(
      bootId: String,
      releaseId: String,
      launchId: String,
      generation: Double,
      healthy: Boolean,
      promise: Promise
  ) =
      result(promise) {
        require(
            generation.isFinite() &&
                generation % 1.0 == 0.0 &&
                generation in 1.0..9007199254740991.0)
        FoundationBootLedger.releaseOutcome(
            context, bootId, releaseId, launchId, generation.toLong(), healthy)
      }
}

class FoundationBootPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
      listOf(FoundationBootModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
      emptyList()
}
