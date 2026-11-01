package org.foundation.debugtools

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.*
import com.facebook.react.common.LifecycleState
import com.facebook.react.module.annotations.ReactModule
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import org.foundation.session.FoundationSessionDebugGateway
import org.foundation.session.FoundationSessionDebugNativeV3
import org.foundation.session.FoundationSessionDebugTaskV3
import org.json.JSONArray
import org.json.JSONObject

/**
 * Optional Debug-only bridge. All identity/file/installation authority remains in NativeSession.
 */
@ReactModule(name = FoundationDebugModule.NAME)
class FoundationDebugModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
  companion object {
    const val NAME = "FoundationDebug"
    // Process-global and never reused: another bridge cannot receive an old scanner result.
    private val requestCodes = AtomicInteger(40000)

    private fun nextRequestCode(): Int {
      while (true) {
        val old = requestCodes.get()
        check(old < 40999) { "E_DEBUG_REQUEST_CODES_EXHAUSTED" }
        if (requestCodes.compareAndSet(old, old + 1)) return old + 1
      }
    }
  }

  private data class Scan(
      val requestId: String,
      val moduleId: String,
      val sessionId: String,
      val code: Int,
      val promise: Promise,
      val nativeId: String = java.util.UUID.randomUUID().toString()
  ) {
    lateinit var grant: FoundationSessionDebugTaskV3
  }

  private val main = Handler(Looper.getMainLooper())
  private val worker = Executors.newSingleThreadExecutor()
  private val closed = AtomicBoolean(false)
  private var scan: Scan? = null // main thread only

  private data class Reload(
      val moduleId: String,
      val sessionId: String,
      val grant: FoundationSessionDebugTaskV3
  )

  private val reloads = mutableMapOf<String, Reload>()
  private val history = LinkedHashSet<String>()
  private val listener =
      object : BaseActivityEventListener() {
        override fun onActivityResult(
            activity: Activity,
            requestCode: Int,
            resultCode: Int,
            data: Intent?
        ) {
          main.post {
            val selected = scan ?: return@post
            if (selected.code != requestCode ||
                data?.getStringExtra("requestId") != selected.nativeId)
                return@post
            val qr = data.getStringExtra("qr")
            finish(
                selected,
                if (resultCode == Activity.RESULT_OK && !qr.isNullOrEmpty() && qr.length <= 16384)
                    null
                else data.getStringExtra("errorCode") ?: "E_CANCELLED",
                qr)
          }
        }
      }

  init {
    context.addActivityEventListener(listener)
  }

  override fun getName() = NAME

  private fun checked() {
    check(!closed.get()) { "E_CANCELLED" }
    FoundationDebugHost.required(context)
  }

  private fun remember(id: String) {
    history.add(id)
    while (history.size > 1000) history.remove(history.first())
  }

  private fun id(input: ReadableMap, key: String): String =
      checkNotNull(input.getString(key)).also {
        require(it.isNotEmpty() && it.length <= 256 && it.none { c -> c.code < 32 }) {
          "E_INVALID_REQUEST"
        }
      }

  private enum class FailureOperation(val label: String) {
    BRIDGE("bridge"),
    MODULE_FILE("module-file"),
    RECEIVE("receive"),
    EVALUATE("evaluate")
  }

  // Exact native diagnostic vocabulary only; wire codes remain independently unchanged.
  private val diagnosticCodes =
      setOf(
          "E_AUTH_REQUIRED",
          "E_BACKGROUND",
          "E_BUSY",
          "E_CANCELLED",
          "E_CANDIDATE_MISMATCH",
          "E_CLEANUP_REQUIRED",
          "E_DEBUG_CALLER_REALM",
          "E_DEBUG_CAPACITY",
          "E_DEBUG_CLEANUP_PENDING",
          "E_DEBUG_CONFIGURATION",
          "E_DEBUG_CONFIGURATION_BUDGET",
          "E_DEBUG_FILES_HOST",
          "E_DEBUG_FILE_CHANGED",
          "E_DEBUG_FILE_IO",
          "E_DEBUG_FILE_SIZE",
          "E_DEBUG_HOST_CONFIGURED",
          "E_DEBUG_IDENTITY_UNAVAILABLE",
          "E_DEBUG_MIGRATION_REQUIRED",
          "E_DEBUG_MODULE_FILE_OWNER",
          "E_DEBUG_MODULE_PATH",
          "E_DEBUG_NOT_RETIRED",
          "E_DEBUG_OWNER",
          "E_DEBUG_OWNER_CONFIGURATION",
          "E_DEBUG_RECEIPT",
          "E_DEBUG_REQUEST_CODES_EXHAUSTED",
          "E_DEBUG_RUNTIME_COMPATIBILITY",
          "E_DEBUG_SCRIPT_CHANGED",
          "E_DEBUG_SCRIPT_CONSUMED",
          "E_DEBUG_SCRIPT_FORMAT",
          "E_DEBUG_STAGE_CHANGED",
          "E_DEBUG_STAGE_PUBLISH",
          "E_DEBUG_STAGE_UNPUBLISHED",
          "E_DEBUG_TASK_CONSUMED",
          "E_DEBUG_TASK_RETIRED",
          "E_DEBUG_TRANSFER_HASH",
          "E_DEBUG_TRANSFER_SIZE",
          "E_DEBUG_UNAVAILABLE",
          "E_DEBUG_V3_NATIVE_SCOPE_REQUIRED",
          "E_DEBUG_V3_REQUIRED",
          "E_DOMAIN_NOT_ENROLLED",
          "E_DUPLICATE",
          "E_IDENTITY_METADATA_CAPACITY",
          "E_INVALID_REQUEST",
          "E_MODULE_LOCK",
          "E_MODULE_LOCK_BUSY",
          "E_MODULE_LOCK_OWNER",
          "E_MODULE_LOCK_REPLACED",
          "E_MODULE_LOCK_REVOKED",
          "E_NATIVE",
          "E_NATIVE_DEBUG_CLOCK",
          "E_NOT_INTERNAL",
          "E_NO_CAMERA",
          "E_OWNER",
          "E_RESOURCE_NOT_CURRENT",
          "E_RESOURCE_RETIRED",
          "E_RESTART_REQUIRED",
          "E_SESSION_UNAVAILABLE",
          "E_STALE_FENCE",
          "E_UNAVAILABLE",
      )

  private fun failureCode(error: Throwable) =
      error.message?.takeIf { it.matches(Regex("E_[A-Z0-9_]+")) } ?: "E_DEBUG_UNAVAILABLE"

  private fun logFailure(operation: FailureOperation, code: String, error: Throwable) {
    // Diagnostics must never acquire authority, expose payloads or replace the original failure.
    runCatching {
      if (!FoundationDebugHost.available(context)) return@runCatching
      val diagnosticCode = code.takeIf { it in diagnosticCodes } ?: "E_DEBUG_UNAVAILABLE"
      val name = error.javaClass.simpleName
      val exception =
          name.takeIf { it.matches(Regex("[A-Za-z_$][A-Za-z0-9_$]{0,127}")) } ?: "Throwable"
      val first = error.stackTrace.firstOrNull { it.className.startsWith("org.foundation.") }
      val frame =
          first
              ?.takeIf {
                it.className.matches(Regex("org\\.foundation\\.[A-Za-z0-9_.$]{1,240}")) &&
                    (it.methodName.matches(Regex("[A-Za-z_$][A-Za-z0-9_$]{0,127}")) ||
                        it.methodName in setOf("<init>", "<clinit>"))
              }
              ?.let { "${it.className}.${it.methodName}:${it.lineNumber}" } ?: "none"
      android.util.Log.d(
          "FoundationDevtools",
          "operation=${operation.label} code=$diagnosticCode exception=$exception sdkFrame=$frame")
    }
  }

  private fun fail(
      promise: Promise,
      error: Throwable,
      operation: FailureOperation = FailureOperation.BRIDGE
  ) {
    val code = failureCode(error)
    logFailure(operation, code, error)
    promise.reject(code, "Native DevTools operation rejected")
  }

  private fun encoded(value: Any?): Any? =
      when (value) {
        null,
        JSONObject.NULL -> null
        is JSONObject -> value.keys().asSequence().associateWith { encoded(value.get(it)) }
        is JSONArray -> (0 until value.length()).map { encoded(value.get(it)) }
        else -> value
      }

  private fun resolve(promise: Promise, value: Any?) {
    val result = encoded(value)
    when (result) {
      is Map<*, *> -> promise.resolve(Arguments.makeNativeMap(result as Map<String, Any?>))
      is List<*> -> promise.resolve(Arguments.makeNativeArray(result))
      else -> promise.resolve(result)
    }
  }

  private fun capture(raw: ReadableMap): JSONObject {
    val bytes = JSONObject(raw.toHashMap()).toString().toByteArray(Charsets.UTF_8)
    require(bytes.size <= 1048576) { "E_INVALID_REQUEST" }
    return org.foundation.storage.FoundationResourceJsonV3.parse(bytes) as JSONObject
  }

  private fun async(
      promise: Promise,
      operation: FailureOperation = FailureOperation.BRIDGE,
      work: () -> Any?
  ) {
    try {
      worker.execute {
        try {
          checked()
          val value = work()
          checked()
          resolve(promise, value)
        } catch (error: Exception) {
          fail(promise, error, operation)
        }
      }
    } catch (error: Exception) {
      fail(promise, error, operation)
    }
  }

  @ReactMethod
  fun getDevtoolsConfiguration(promise: Promise) =
      async(promise) { FoundationDebugHost.configuration(context) }

  @ReactMethod
  fun getCapabilities(promise: Promise) {
    val enabled = FoundationDebugHost.available(context) && !closed.get()
    resolve(
        promise,
        JSONObject()
            .put("internalHost", enabled)
            .put(
                "scan",
                enabled &&
                    context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY))
            .put(
                "reload",
                enabled && (context.applicationContext as? ReactApplication)?.reactHost != null)
            .put(
                "cameraPermission",
                if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
                    PackageManager.PERMISSION_GRANTED)
                    "granted"
                else "not-granted"))
  }

  private fun finish(selected: Scan, code: String?, value: String? = null) {
    if (scan !== selected) return
    scan = null
    remember(selected.requestId)
    try {
      FoundationScannerActivity.cancelAndDrain(selected.nativeId)
      if (code == null) selected.grant.publish { selected.promise.resolve(value) }
      else {
        selected.grant.cancel()
        selected.promise.reject(code, "Scanner terminated")
      }
    } catch (error: Exception) {
      try {
        selected.grant.cancel()
      } catch (_: Exception) {}
      fail(selected.promise, error)
    }
  }

  @ReactMethod
  fun scan(input: ReadableMap, promise: Promise) {
    main.post {
      try {
        checked()
        val requestId = id(input, "requestId")
        val moduleId = id(input, "moduleId")
        val sessionId = id(input, "sessionId")
        check(!history.contains(requestId) && scan?.requestId != requestId) { "E_DUPLICATE" }
        check(scan == null && reloads.isEmpty()) { "E_BUSY" }
        val activity = checkNotNull(context.currentActivity) { "E_BACKGROUND" }
        check(
            !activity.isFinishing &&
                !activity.isDestroyed &&
                context.lifecycleState == LifecycleState.RESUMED) {
              "E_BACKGROUND"
            }
        check(context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
          "E_NO_CAMERA"
        }
        val code = nextRequestCode()
        check(code <= 40999) { "E_DEBUG_REQUEST_CODES_EXHAUSTED" }
        val selected = Scan(requestId, moduleId, sessionId, code, promise)
        selected.grant =
            checkNotNull(
                FoundationSessionDebugGateway.admitHostTask(context, moduleId, sessionId) {
                  FoundationScannerActivity.cancelAndDrain(selected.nativeId)
                }) {
                  "E_DEBUG_V3_REQUIRED"
                }
        scan = selected
        try {
          selected.grant.start {
            FoundationScannerActivity.prepare(selected.nativeId)
            activity.startActivityForResult(
                Intent(activity, FoundationScannerActivity::class.java)
                    .putExtra("requestId", selected.nativeId),
                code)
          }
        } catch (error: Exception) {
          finish(selected, "E_CANCELLED")
          throw error
        }
      } catch (error: Exception) {
        fail(promise, error)
      }
    }
  }

  @ReactMethod
  fun cancel(input: ReadableMap, promise: Promise) {
    main.post {
      try {
        checked()
        val selected = scan
        val requestId = id(input, "requestId")
        val moduleId = id(input, "moduleId")
        val sessionId = id(input, "sessionId")
        if (selected != null && selected.requestId == requestId) {
          check(selected.moduleId == moduleId && selected.sessionId == sessionId) { "E_OWNER" }
          finish(selected, "E_CANCELLED")
          promise.resolve(true)
        } else {
          val reload = reloads[requestId]
          if (reload == null) promise.resolve(false)
          else {
            check(reload.moduleId == moduleId && reload.sessionId == sessionId) { "E_OWNER" }
            reload.grant.cancel()
            reloads.remove(requestId)
            promise.resolve(true)
          }
        }
      } catch (error: Exception) {
        fail(promise, error)
      }
    }
  }

  @ReactMethod
  fun cancelScope(input: ReadableMap, promise: Promise) {
    main.post {
      try {
        val moduleId = id(input, "moduleId")
        val sessionId = id(input, "sessionId")
        var count = 0
        val selected = scan
        if (selected != null && selected.moduleId == moduleId && selected.sessionId == sessionId) {
          finish(selected, "E_CANCELLED")
          count++
        }
        for ((key, reload) in reloads.toMap()) if (reload.moduleId == moduleId &&
            reload.sessionId == sessionId) {
          reload.grant.cancel()
          reloads.remove(key)
          count++
        }
        promise.resolve(count)
      } catch (error: Exception) {
        fail(promise, error)
      }
    }
  }

  @ReactMethod
  fun reload(input: ReadableMap, promise: Promise) {
    main.post {
      try {
        checked()
        val moduleId = id(input, "moduleId")
        val sessionId = id(input, "sessionId")
        val requestId = id(input, "requestId")
        check(!history.contains(requestId) && scan == null && reloads.isEmpty()) { "E_BUSY" }
        remember(requestId)
        val activity = checkNotNull(context.currentActivity) { "E_BACKGROUND" }
        check(
            !activity.isFinishing &&
                !activity.isDestroyed &&
                context.lifecycleState == LifecycleState.RESUMED) {
              "E_BACKGROUND"
            }
        val host =
            checkNotNull((context.applicationContext as? ReactApplication)?.reactHost) {
              "E_UNAVAILABLE"
            }
        val cancelled = AtomicBoolean(false)
        val grant =
            checkNotNull(
                FoundationSessionDebugGateway.admitHostTask(context, moduleId, sessionId) {
                  cancelled.set(true)
                }) {
                  "E_DEBUG_V3_REQUIRED"
                }
        val reload = Reload(moduleId, sessionId, grant)
        reloads[requestId] = reload
        // Resolve only command acceptance, then revalidate the exact native ordinal at actual
        // dispatch.
        resolve(promise, JSONObject().put("accepted", true))
        main.post {
          try {
            if (reloads.remove(requestId) !== reload || cancelled.get() || closed.get()) {
              grant.cancel()
              return@post
            }
            grant.start {}
            grant.publish {}
            val snapshot = org.foundation.boot.FoundationBootLedger.prepareReload(context)
            FoundationDebugHost.required(context).snapshotChanged(snapshot)
            if (snapshot.getBoolean("recoveryRequired"))
                host.destroy("foundation-debug-recovery", null) {
                  main.post { if (!activity.isDestroyed) activity.recreate() }
                }
            else host.reload("foundation-devtools")
          } catch (_: Exception) {
            try {
              grant.cancel()
            } catch (_: Exception) {}
          }
        }
      } catch (error: Exception) {
        fail(promise, error)
      }
    }
  }

  @ReactMethod
  fun commandV3(operation: String, raw: ReadableMap, promise: Promise) {
    val request =
        try {
          capture(raw)
        } catch (error: Exception) {
          fail(promise, error)
          return
        }
    async(promise) {
      check(FoundationSessionDebugGateway.usesV3(context)) { "E_DEBUG_V3_REQUIRED" }
      check(operation in setOf("prepare", "register", "stage", "repair", "executing")) {
        "E_INVALID_REQUEST"
      }
      check(
          org.foundation.storage.FoundationResourceJsonV3.uint(request.get("protocolVersion")) ==
              3L) {
            "E_INVALID_REQUEST"
          }
      // Only the retained metadata grammar is v2; this dispatch cannot select a v2 Session domain.
      FoundationSessionDebugGateway.operate(context, operation, request.put("protocolVersion", 2))
    }
  }

  private fun native(operation: String, raw: ReadableMap, promise: Promise) {
    val category =
        when (operation) {
          "moduleFile" -> FailureOperation.MODULE_FILE
          "receiveTransfer" -> FailureOperation.RECEIVE
          else -> FailureOperation.BRIDGE
        }
    val request =
        try {
          capture(raw)
        } catch (error: Exception) {
          fail(promise, error, category)
          return
        }
    async(promise, category) {
      when (operation) {
        "moduleFile" -> FoundationSessionDebugNativeV3.moduleFile(context, request)
        "receiveTransfer" -> FoundationSessionDebugNativeV3.receiveTransfer(context, request)
        else -> FoundationSessionDebugNativeV3.lifecycle(context, operation, request)
      }
    }
  }

  @ReactMethod
  fun getLifecycleCapabilitiesV3(raw: ReadableMap, promise: Promise) =
      native("capabilities", raw, promise)

  @ReactMethod
  fun admitIdentityV3(raw: ReadableMap, promise: Promise) = native("admit", raw, promise)

  @ReactMethod
  fun beginIdentityCleanupV3(raw: ReadableMap, promise: Promise) = native("begin", raw, promise)

  @ReactMethod
  fun completeIdentityCleanupV3(raw: ReadableMap, promise: Promise) =
      native("complete", raw, promise)

  @ReactMethod
  fun inspectRetiredIdentityV3(raw: ReadableMap, promise: Promise) = native("inspect", raw, promise)

  @ReactMethod
  fun compactIdentityMetadataV3(raw: ReadableMap, promise: Promise) =
      native("compact", raw, promise)

  @ReactMethod
  fun moduleFileV3(raw: ReadableMap, promise: Promise) = native("moduleFile", raw, promise)

  @ReactMethod
  fun receiveTransferV3(raw: ReadableMap, promise: Promise) =
      native("receiveTransfer", raw, promise)

  @OptIn(com.facebook.react.common.annotations.FrameworkAPI::class)
  @ReactMethod(isBlockingSynchronousMethod = true)
  fun evaluateScriptV3(raw: ReadableMap): Boolean {
    try {
      checked()
      val request = capture(raw)
      val runtime = context.javaScriptContextHolder?.get() ?: 0L
      check(runtime != 0L) { "E_DEBUG_CALLER_REALM" }
      return FoundationSessionDebugNativeV3.executeScript(context, request) { path, held ->
        held()
        val bytes = org.foundation.files.FoundationDebugModuleStoreV3(context).readScriptBytes(path)
        val hash =
            java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {
              "%02x".format(it)
            }
        val manifest =
            FoundationDebugHost.required(context)
                .installedPolicy
                .assertArtifactFile(
                    request.getString("namespace"),
                    request.getString("moduleId"),
                    request.getString("artifactId"),
                    request.getString("relativePath"),
                    bytes.size.toLong(),
                    hash)
        check(manifest.getString("bundleFormat") == "repack-federation-js") {
          "E_DEBUG_SCRIPT_FORMAT"
        }
        val text =
            Charsets.UTF_8.newDecoder()
                .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
                .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT)
                .decode(java.nio.ByteBuffer.wrap(bytes))
                .toString()
        check(!text.contains('\u0000')) { "E_DEBUG_SCRIPT_FORMAT" }
        held()
        val evaluate: () -> Boolean = {
          checked()
          check(context.javaScriptContextHolder?.get() == runtime) { "E_DEBUG_CALLER_REALM" }
          com.callstack.repack
              .NativeScriptLoader(context)
              .evaluate(
                  bytes,
                  "foundation-debug3://" +
                      request.getString("moduleId") +
                      "/" +
                      request.getString("artifactId") +
                      "/" +
                      request.getString("relativePath"))
          true
        }
        evaluate
      }
    } catch (error: Exception) {
      runCatching { logFailure(FailureOperation.EVALUATE, failureCode(error), error) }
      throw error
    }
  }

  override fun invalidate() {
    closed.set(true)
    context.removeActivityEventListener(listener)
    main.post {
      scan?.let { finish(it, "E_CANCELLED") }
      for (reload in reloads.values) try {
        reload.grant.cancel()
      } catch (_: Exception) {}
      reloads.clear()
    }
    worker.shutdown()
    super.invalidate()
  }
}
