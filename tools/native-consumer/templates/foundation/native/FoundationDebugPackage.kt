package __IDENTITY__

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import org.foundation.session.FoundationSessionDebugNativeV3
import org.foundation.storage.FoundationResourceJsonV3
import org.json.JSONArray
import org.json.JSONObject

/** Lifecycle bridge only. Camera UI and script execution are separate explicit integrations. */
internal class FoundationDebugPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
      listOf(FoundationDebugLifecycleModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
      emptyList()
}

internal class FoundationDebugLifecycleModule(context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
  private val closed = AtomicBoolean(false)
  private val queue = Executors.newSingleThreadExecutor()

  override fun getName() = "FoundationDebug"

  private fun encoded(value: Any?): Any? =
      when (value) {
        JSONObject.NULL,
        null -> null
        is JSONObject -> value.keys().asSequence().associateWith { encoded(value.get(it)) }
        is JSONArray -> (0 until value.length()).map { encoded(value.get(it)) }
        else -> value
      }

  private fun operation(operation: String, raw: ReadableMap, promise: Promise) {
    try {
      val input =
          FoundationResourceJsonV3.parse(
              FoundationResourceJsonV3.bytes(JSONObject(raw.toHashMap()))) as JSONObject
      check(!closed.get()) { "E_DEBUG_IDENTITY_UNAVAILABLE" }
      queue.execute {
        try {
          check(!closed.get()) { "E_DEBUG_IDENTITY_UNAVAILABLE" }
          val result =
              FoundationSessionDebugNativeV3.lifecycle(reactApplicationContext, operation, input)
          check(!closed.get()) { "E_DEBUG_IDENTITY_UNAVAILABLE" }
          @Suppress("UNCHECKED_CAST")
          promise.resolve(Arguments.makeNativeMap(encoded(result) as Map<String, Any?>))
        } catch (error: Exception) {
          promise.reject(
              error.message?.takeIf { it.startsWith("E_") } ?: "E_DEBUG_IDENTITY_UNAVAILABLE",
              "Native Debug lifecycle unavailable")
        }
      }
    } catch (error: Exception) {
      promise.reject("E_INVALID_REQUEST", "Native Debug lifecycle unavailable")
    }
  }

  @ReactMethod
  fun getLifecycleCapabilitiesV3(input: ReadableMap, promise: Promise) =
      operation("capabilities", input, promise)

  @ReactMethod
  fun admitIdentityV3(input: ReadableMap, promise: Promise) = operation("admit", input, promise)

  @ReactMethod
  fun beginIdentityCleanupV3(input: ReadableMap, promise: Promise) =
      operation("begin", input, promise)

  @ReactMethod
  fun completeIdentityCleanupV3(input: ReadableMap, promise: Promise) =
      operation("complete", input, promise)

  @ReactMethod
  fun inspectRetiredIdentityV3(input: ReadableMap, promise: Promise) =
      operation("inspect", input, promise)

  @ReactMethod
  fun compactIdentityMetadataV3(input: ReadableMap, promise: Promise) =
      operation("compact", input, promise)

  override fun invalidate() {
    closed.set(true)
    queue.shutdown()
    super.invalidate()
  }
}
