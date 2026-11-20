package com.boilerplate

import org.foundation.session.DebugIdentityException
import org.foundation.session.FoundationSessionDebugTaskV3
import org.foundation.session.SessionDebugPolicy as FoundationDebugIdentityRegistry
import org.foundation.session.FoundationSessionDebugGateway as FoundationSessionDebugIdentity

import org.foundation.http.*

import android.app.Activity
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.facebook.react.ReactApplication
import com.facebook.react.common.LifecycleState
import com.facebook.react.bridge.*
import com.facebook.react.module.annotations.ReactModule
import java.util.ArrayDeque
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicReference
import java.lang.ref.WeakReference
import org.json.JSONObject
import org.json.JSONArray

@ReactModule(name = FoundationDebugModule.NAME)
class FoundationDebugModule(context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
  companion object {
    const val NAME = "FoundationDebug"
    private val identityInstances = mutableListOf<WeakReference<FoundationDebugModule>>()
  }

  private interface DebugTask {
    fun start(work: () -> Unit)
    fun publish(work: () -> Unit)
    fun cancel()
  }
  private fun liteSession() = reactApplicationContext.getNativeModule(org.foundation.session.lite.FoundationSessionLiteModule::class.java)
  private fun requirePortableHost(): org.foundation.session.lite.debug.PortableDebugHost.Configuration {
    check(!BuildConfig.FOUNDATION_SESSION_LITE) { "E_DEBUG_UNAVAILABLE" }
    check(BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED || FoundationSessionDebugIdentity.usesV3(reactApplicationContext)) {
      "E_DEBUG_UNAVAILABLE"
    }
    return org.foundation.session.lite.debug.PortableDebugHost.required()
  }
  private fun callerPort(): org.foundation.session.lite.LiteIdentityPort {
    FoundationInstalledModulePolicyV3.forContext(reactApplicationContext).authorizeInstalledModule("debug-host")
    liteSession()?.let { return it.portableCallerIdentityPort() }
    return requirePortableHost().port()
  }
  private fun admitTask(moduleId: String,sessionId: String,cancelAndDrain: () -> Unit): DebugTask? {
    check(BuildConfig.FOUNDATION_INTERNAL_HOST) { "E_NOT_INTERNAL" }
    check(moduleId == "debug-host" && sessionId.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}"))) { "E_DEBUG_OWNER" }
    if (!BuildConfig.FOUNDATION_SESSION_LITE && !FoundationSessionDebugIdentity.usesV3(reactApplicationContext)) {
      check(!BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED) { "E_LIFECYCLE_NOT_READY" }
      return null
    }
    val port=callerPort(); val ticket=port.capture(); val state=java.util.concurrent.atomic.AtomicInteger(0)
    val holder=java.util.concurrent.atomic.AtomicReference<AutoCloseable?>()
    val lease=port.enter(ticket) { try {state.set(3);cancelAndDrain()} finally {holder.get()?.close()} }
    holder.set(lease)
    if(state.get()==3) lease.close()
    return object : DebugTask {
      override fun start(work: () -> Unit) {port.assertCurrent(ticket);check(state.compareAndSet(0,1));work();port.assertCurrent(ticket)}
      override fun publish(work: () -> Unit) {try {port.assertCurrent(ticket);check(state.compareAndSet(1,2));work()} finally {lease.close()} }
      override fun cancel() {if(state.getAndSet(3) != 2) {try {cancelAndDrain()} finally {lease.close()}}}
    }
  }

  private data class ScanTask(
      val requestId: String,
      val moduleId: String,
      val sessionId: String,
      val requestCode: Int,
      val promise: Promise
  ) {
    val nativeId = java.util.UUID.randomUUID().toString()
    var nativeTask: DebugTask? = null
  }

  private data class ReloadTask(
      val requestId: String,
      val moduleId: String,
      val sessionId: String,
      val action: Runnable
  ) {
    var nativeTask: DebugTask? = null
  }

  private val main = Handler(Looper.getMainLooper())
  private val observer = Executors.newSingleThreadExecutor()
  private val closed = AtomicBoolean(false)
  private var scanning: ScanTask? = null
  private val reloads = mutableMapOf<String, ReloadTask>()
  private val retired = mutableSetOf<String>()
  private val history = ArrayDeque<String>()
  private var activityCode = 41000
  private val activityListener =
      object : BaseActivityEventListener() {
        override fun onActivityResult(
            activity: Activity,
            requestCode: Int,
            resultCode: Int,
            data: Intent?
        ) {
          main.post {
            val task = scanning ?: return@post
            if (task.requestCode != requestCode ||
                (data?.getStringExtra("requestId") != null &&
                    data.getStringExtra("requestId") != task.nativeId))
                return@post
            if (resultCode == Activity.RESULT_OK) {
              val text = data?.getStringExtra("qr")
              if (text != null && text.isNotEmpty() && text.length <= 16384)
                  finishScan(task, null, text)
              else finishScan(task, "E_SCAN")
            } else finishScan(task, data?.getStringExtra("errorCode") ?: "E_CANCELLED")
          }
        }
      }

  init {
    context.addActivityEventListener(activityListener)
    synchronized(identityInstances) {
      identityInstances.removeAll { it.get() == null }
      identityInstances.add(WeakReference(this))
    }
  }

  override fun getName() = NAME

  private fun drainNativeMain(work: () -> Unit) {
    if (Looper.myLooper() == Looper.getMainLooper()) {
      work()
      return
    }
    val done = CountDownLatch(1)
    val failure = AtomicReference<Exception?>(null)
    main.post {
      try {
        work()
      } catch (error: Exception) {
        failure.set(error)
      } finally {
        done.countDown()
      }
    }
    check(done.await(3, TimeUnit.SECONDS)) { "E_DEBUG_DRAIN_PENDING" }
    failure.get()?.let { throw it }
  }

  private fun identity(input: ReadableMap, key: String): String {
    require(input.getType(key) == ReadableType.String)
    val value = input.getString(key) ?: throw IllegalArgumentException()
    require(value.isNotEmpty() && value.length <= 256 && !value.any { it.code < 32 })
    return value
  }

  private fun remember(requestId: String) {
    retired.add(requestId)
    history.addLast(requestId)
    while (history.size > 1000) retired.remove(history.removeFirst())
  }

  private fun finishScan(task: ScanTask, code: String?, value: String? = null) {
    if (scanning !== task) return
    scanning = null
    remember(task.requestId)
    val grant = task.nativeTask
    try {
      FoundationInternalDebugAdapter.cancelAndDrain(task.nativeId)
      if (code == null) {
        if (grant != null) grant.publish { task.promise.resolve(value) }
        else task.promise.resolve(value)
      } else {
        grant?.cancel()
        task.promise.reject(code, "Native debug scan terminated")
      }
    } catch (error: Exception) {
      try {
        grant?.cancel()
      } catch (_: Exception) {}
      val failure = error.message?.takeIf { it.matches(Regex("E_[A-Z_]+")) } ?: "E_CANCELLED"
      task.promise.reject(failure, "Native debug scan terminated")
    } finally {
      task.nativeTask = null
    }
  }

  private fun guard(promise: Promise): Boolean {
    if (!BuildConfig.FOUNDATION_INTERNAL_HOST) {
      promise.reject("E_NOT_INTERNAL", "Internal host required")
      return false
    }
    if (closed.get()) {
      promise.reject("E_CANCELLED", "Debug module disposed")
      return false
    }
    return true
  }

  @ReactMethod
  fun getCapabilities(promise: Promise) {
    val internal = BuildConfig.FOUNDATION_INTERNAL_HOST && !closed.get()
    promise.resolve(
        Arguments.createMap().apply {
          putBoolean("internalHost", internal)
          putBoolean(
              "scan", internal && FoundationInternalDebugAdapter.hasCamera(reactApplicationContext))
          putBoolean(
              "reload",
              internal &&
                  (reactApplicationContext.applicationContext as? ReactApplication)?.reactHost !=
                      null)
          putString(
              "cameraPermission",
              FoundationInternalDebugAdapter.cameraPermission(reactApplicationContext))
        })
  }

  @ReactMethod
  fun scan(input: ReadableMap, promise: Promise) {
    main.post {
      if (!guard(promise)) return@post
      try {
        val id = identity(input, "requestId")
        val moduleId = identity(input, "moduleId")
        val sessionId = identity(input, "sessionId")
        if (scanning?.requestId == id || reloads.containsKey(id) || retired.contains(id)) {
          promise.reject("E_DUPLICATE", "Duplicate debug request")
          return@post
        }
        if (scanning != null || reloads.isNotEmpty()) {
          promise.reject("E_BUSY", "Debug action already active")
          return@post
        }
        val activity = reactApplicationContext.currentActivity
        if (activity == null ||
            activity.isFinishing ||
            activity.isDestroyed ||
            reactApplicationContext.lifecycleState != LifecycleState.RESUMED) {
          promise.reject("E_BACKGROUND", "Foreground host required")
          return@post
        }
        if (!FoundationInternalDebugAdapter.hasCamera(reactApplicationContext)) {
          promise.reject("E_NO_CAMERA", "Camera unavailable")
          return@post
        }
        activityCode = if (activityCode >= 60000) 41000 else activityCode + 1
        val task = ScanTask(id, moduleId, sessionId, activityCode, promise)
        task.nativeTask =
            admitTask(moduleId, sessionId) {
                  FoundationInternalDebugAdapter.cancelAndDrain(task.nativeId)
                }
        scanning = task
        try {
          val launch = {
            FoundationInternalDebugAdapter.launch(activity, task.nativeId, task.requestCode)
          }
          task.nativeTask?.start(launch) ?: launch()
        } catch (_: Exception) {
          FoundationInternalDebugAdapter.cancel(task.nativeId)
          finishScan(task, "E_UNAVAILABLE")
        }
      } catch (error: Exception) {
        val code = error.message?.takeIf { it.startsWith("E_") } ?: "E_INVALID_REQUEST"
        promise.reject(code, "Invalid debug scan request")
      }
    }
  }

  @ReactMethod
  fun cancel(input: ReadableMap, promise: Promise) {
    main.post {
      try {
        val id = identity(input, "requestId")
        val moduleId = identity(input, "moduleId")
        val sessionId = identity(input, "sessionId")
        val scan = scanning?.takeIf { it.requestId == id }
        val reload = reloads[id]
        if ((scan != null && (scan.moduleId != moduleId || scan.sessionId != sessionId)) ||
            (reload != null && (reload.moduleId != moduleId || reload.sessionId != sessionId))) {
          promise.reject("E_OWNER", "Debug ownership mismatch")
          return@post
        }
        if (scan != null) {
          finishScan(scan, "E_CANCELLED")
          FoundationInternalDebugAdapter.cancel(scan.nativeId)
          promise.resolve(true)
        } else if (reload != null) {
          reload.nativeTask?.cancel()
          main.removeCallbacks(reload.action)
          reloads.remove(id)
          remember(id)
          promise.resolve(true)
        } else promise.resolve(false)
      } catch (_: Exception) {
        promise.reject("E_INVALID_REQUEST", "Invalid debug cancellation")
      }
    }
  }

  @ReactMethod
  fun cancelScope(input: ReadableMap, promise: Promise) {
    main.post {
      try {
        val moduleId = identity(input, "moduleId")
        val sessionId = identity(input, "sessionId")
        var count = 0
        scanning
            ?.takeIf { it.moduleId == moduleId && it.sessionId == sessionId }
            ?.let {
              finishScan(it, "E_CANCELLED")
              FoundationInternalDebugAdapter.cancel(it.nativeId)
              count++
            }
        for (job in
            reloads.values.filter { it.moduleId == moduleId && it.sessionId == sessionId }) {
          job.nativeTask?.cancel()
          main.removeCallbacks(job.action)
          reloads.remove(job.requestId)
          remember(job.requestId)
          count++
        }
        promise.resolve(count)
      } catch (_: Exception) {
        promise.reject("E_INVALID_REQUEST", "Invalid debug scope")
      }
    }
  }

  @ReactMethod
  fun reload(input: ReadableMap, promise: Promise) {
    main.post {
      if (!guard(promise)) return@post
      try {
        val id = identity(input, "requestId")
        val moduleId = identity(input, "moduleId")
        val sessionId = identity(input, "sessionId")
        if (scanning?.requestId == id || reloads.containsKey(id) || retired.contains(id)) {
          promise.reject("E_DUPLICATE", "Duplicate debug request")
          return@post
        }
        if (scanning != null || reloads.isNotEmpty()) {
          promise.reject("E_BUSY", "Debug action already active")
          return@post
        }
        val activity = reactApplicationContext.currentActivity
        if (activity == null ||
            activity.isFinishing ||
            activity.isDestroyed ||
            reactApplicationContext.lifecycleState != LifecycleState.RESUMED) {
          promise.reject("E_BACKGROUND", "Foreground host required")
          return@post
        }
        val host = (reactApplicationContext.applicationContext as? ReactApplication)?.reactHost
        if (host == null) {
          promise.reject("E_UNAVAILABLE", "RN host unavailable")
          return@post
        }
        lateinit var job: ReloadTask
        val action = Runnable {
          if (reloads.remove(id) !== job || closed.get()) {
            try {
              job.nativeTask?.cancel()
            } catch (_: Exception) {}
            return@Runnable
          }
          remember(id)
          try {
            // Actual native execution entry, after the queue delay: consume the
            // admitted ordinal against a fresh exact Session fence. Boot reload
            // itself runs after releasing Session to preserve Boot -> Session.
            job.nativeTask?.start {}
            job.nativeTask?.publish {}
          } catch (_: Exception) {
            try {
              job.nativeTask?.cancel()
            } catch (_: Exception) {}
            Log.i(NAME, "RN reload skipped: stale native owner")
            return@Runnable
          } finally {
            job.nativeTask = null
          }
          if (reactApplicationContext.lifecycleState != LifecycleState.RESUMED) {
            Log.i(NAME, "RN reload skipped: background")
            return@Runnable
          }
          try {
            val app = reactApplicationContext.applicationContext as MainApplication
            app.bootSnapshot =
                try {
                  FoundationBootLedger.prepareReload(reactApplicationContext)
                } catch (_: Exception) {
                  org.json
                      .JSONObject()
                      .put("schemaVersion", 1)
                      .put("revision", 0)
                      .put("bootId", "unavailable")
                      .put("hostFailures", 3)
                      .put("hostPending", false)
                      .put("recoveryRequired", true)
                      .put("blockedReleaseIds", org.json.JSONArray())
                      .put("reason", "storage-unavailable")
                }
            if (app.bootSnapshot.getBoolean("recoveryRequired")) {
              host.destroy("foundation-native-recovery", null) { destroyed ->
                main.post {
                  if (!activity.isFinishing && !activity.isDestroyed) activity.recreate()
                }
                if (!destroyed) Log.e(NAME, "RN recovery teardown failed")
              }
              return@Runnable
            }
            val task = host.reload("foundation-debug")
            observer.execute {
              try {
                val completed = task.waitForCompletion(30, TimeUnit.SECONDS)
                Log.i(
                    NAME,
                    "RN reload ${if(!completed) "timeout" else if(task.isFaulted()) "failed" else if(task.isCancelled()) "cancelled" else "completed"}")
              } catch (_: Exception) {
                Log.e(NAME, "RN reload observer failed")
              }
            }
          } catch (_: Exception) {
            Log.e(NAME, "RN reload command failed")
          }
        }
        job = ReloadTask(id, moduleId, sessionId, action)
        job.nativeTask =
            admitTask(moduleId, sessionId) {
                  drainNativeMain {
                    if (reloads[id] === job) {
                      main.removeCallbacks(action)
                      reloads.remove(id)
                      remember(id)
                    }
                  }
                }
        reloads[id] = job
        promise.resolve(Arguments.createMap().apply { putBoolean("accepted", true) })
        main.postDelayed(action, 100)
      } catch (error: Exception) {
        val code = error.message?.takeIf { it.startsWith("E_") } ?: "E_INVALID_REQUEST"
        promise.reject(code, "Invalid RN reload request")
      }
    }
  }

  private fun encodeIdentity(value: Any?): Any? =
      when (value) {
        null,
        JSONObject.NULL -> null
        is JSONObject -> value.keys().asSequence().associateWith { encodeIdentity(value.get(it)) }
        is JSONArray -> (0 until value.length()).map { encodeIdentity(value.get(it)) }
        else -> value
      }

  private fun cancelIdentityOwners(input: JSONObject) {
    val instances = synchronized(identityInstances) { identityInstances.mapNotNull { it.get() } }
    // Pin retirement while taking native task-object references. Never call a
    // fenced Network.finish while Session is held (it enters that gate itself).
    val cancellations =
        FoundationSessionDebugIdentity.withCleanupPlan(reactApplicationContext, input) { record ->
          if (record.getString("status") == "completed") emptyList<() -> Unit>()
          else {
            val owners =
                FoundationDebugIdentityRegistry.sessions(record)
                    .map { it.getJSONObject("owner") }
                    .distinctBy { FoundationDebugIdentityRegistry.canonical(it) }
            instances.flatMap { instance ->
              val network =
                  instance.reactApplicationContext.getNativeModule(
                      FoundationNetworkModule::class.java)
              if (network == null) emptyList()
              else
                  owners.map { owner ->
                    network.captureDebugOwnerCancellation(
                        owner.getString("moduleId"), owner.getString("sessionId"))
                  }
            }
          }
        }
    for (cancel in cancellations) cancel()
    for (instance in instances) {
      val done = CountDownLatch(1)
      val failure = AtomicReference<Exception?>(null)
      instance.main.post {
        try {
          // Scan/reload state lives on main. Read a new Session plan on this thread
          // and cancel immediately while retirement is pinned, without Network IO.
          FoundationSessionDebugIdentity.withCleanupPlan(instance.reactApplicationContext, input) {
              record ->
            if (record.getString("status") != "completed")
                for (owner in
                    FoundationDebugIdentityRegistry.sessions(record).map {
                      it.getJSONObject("owner")
                    }) {
                  val moduleId = owner.getString("moduleId")
                  val sessionId = owner.getString("sessionId")
                  instance.scanning
                      ?.takeIf { it.moduleId == moduleId && it.sessionId == sessionId }
                      ?.let {
                        instance.finishScan(it, "E_CANCELLED")
                        FoundationInternalDebugAdapter.cancel(it.nativeId)
                      }
                  for (job in
                      instance.reloads.values.filter {
                        it.moduleId == moduleId && it.sessionId == sessionId
                      }) {
                    job.nativeTask?.cancel()
                    instance.main.removeCallbacks(job.action)
                    instance.reloads.remove(job.requestId)
                    instance.remember(job.requestId)
                  }
                }
          }
        } catch (error: Exception) {
          failure.set(error)
        } finally {
          done.countDown()
        }
      }
      if (!done.await(3, TimeUnit.SECONDS) || failure.get() != null)
          throw DebugIdentityException("E_DEBUG_IDENTITY_UNAVAILABLE")
    }
  }

  private fun identityOperation(method: String, raw: ReadableMap, promise: Promise) {
    try {
      observer.execute {
        try {
          if (closed.get()) throw DebugIdentityException("E_DISPOSED")
          val input = JSONObject(raw.toHashMap())
          val result =
              if (FoundationSessionDebugIdentity.usesV3(reactApplicationContext)) {
                FoundationSessionDebugIdentity.operate(reactApplicationContext, method, input)
              } else
                  FoundationDebugIdentityCleanup.run(
                      method,
                      mutate = {
                        FoundationSessionDebugIdentity.operate(
                            reactApplicationContext, method, input)
                      },
                      plan = {
                        FoundationSessionDebugIdentity.cleanupPlan(reactApplicationContext, input)
                      },
                      moduleLock = { work ->
                        FoundationDebugIdentityFiles.locked(reactApplicationContext, work)
                      },
                      cancel = { _ -> cancelIdentityOwners(input) },
                      cleanup = { registry, record ->
                        FoundationDebugIdentityFiles.assertOwned(reactApplicationContext, registry)
                        FoundationDebugIdentityFiles.cleanup(reactApplicationContext, record)
                      })
          if (closed.get()) throw DebugIdentityException("E_DISPOSED")
          promise.resolve(Arguments.makeNativeMap(encodeIdentity(result) as Map<String, Any?>))
        } catch (error: Exception) {
          val code =
              when (error) {
                is DebugIdentityException -> error.code
                is NetworkFenceException -> error.code
                else -> "E_DEBUG_IDENTITY_UNAVAILABLE"
              }
          promise.reject(code, "Debug identity operation unavailable")
        }
      }
    } catch (_: Exception) {
      promise.reject("E_DISPOSED", "Debug identity provider disposed")
    }
  }

  private fun captureV3(raw: ReadableMap): JSONObject {
    var entries = 0
    fun value(map: ReadableMap, depth: Int): JSONObject {
      check(depth <= 8) { "E_INVALID_REQUEST" }
      val out = JSONObject()
      val keys = map.keySetIterator()
      while (keys.hasNextKey()) {
        val key = keys.nextKey()
        check(++entries <= 512 && key.length <= 256) { "E_INVALID_REQUEST" }
        val v: Any =
            when (map.getType(key)) {
              com.facebook.react.bridge.ReadableType.Null -> JSONObject.NULL
              com.facebook.react.bridge.ReadableType.Boolean -> map.getBoolean(key)
              com.facebook.react.bridge.ReadableType.Number ->
                  map.getDouble(key).also { check(it.isFinite()) }
              com.facebook.react.bridge.ReadableType.String ->
                  checkNotNull(map.getString(key)).also { check(it.length <= 1048576) }
              com.facebook.react.bridge.ReadableType.Map ->
                  value(checkNotNull(map.getMap(key)), depth + 1)
              else -> error("E_INVALID_REQUEST")
            }
        out.put(key, v)
      }
      return out
    }
    return value(raw, 0).also {
      check(it.toString().toByteArray(Charsets.UTF_8).size <= 1048576) { "E_INVALID_REQUEST" }
    }
  }

  private fun nativeV3(operation: String, raw: ReadableMap, promise: Promise) {
    val input =
        try {
          captureV3(raw)
        } catch (_: Exception) {
          promise.reject("E_INVALID_REQUEST", "Invalid Debug request")
          return
        }
    try {
      observer.execute {
        try {
          check(!closed.get()) { "E_DEBUG_IDENTITY_UNAVAILABLE" }
          val reply: Any? =
              when (operation) {
                "moduleFile" ->
                    org.foundation.session.FoundationSessionDebugNativeV3.moduleFile(
                        reactApplicationContext, input)
                "receiveTransfer" ->
                    org.foundation.session.FoundationSessionDebugNativeV3.receiveTransfer(
                        reactApplicationContext, input)
                else ->
                    org.foundation.session.FoundationSessionDebugNativeV3.lifecycle(
                        reactApplicationContext, operation, input)
              }
          check(!closed.get()) { "E_DEBUG_IDENTITY_UNAVAILABLE" }
          val encoded = encodeIdentity(reply)
          promise.resolve(
              when (encoded) {
                is Map<*, *> -> Arguments.makeNativeMap(encoded as Map<String, Any?>)
                is List<*> -> Arguments.makeNativeArray(encoded)
                else -> encoded
              })
        } catch (error: Exception) {
          val code = error.message
          promise.reject(
              if (code?.startsWith("E_") == true) code else "E_DEBUG_IDENTITY_UNAVAILABLE",
              "Native Debug operation unavailable")
        }
      }
    } catch (_: Exception) {
      promise.reject("E_DEBUG_IDENTITY_UNAVAILABLE", "Native Debug provider closed")
    }
  }

  @OptIn(com.facebook.react.common.annotations.FrameworkAPI::class)
  @ReactMethod(isBlockingSynchronousMethod = true)
  fun evaluateScriptV3(raw: ReadableMap): Boolean {
    check(!closed.get()) { "E_DEBUG_IDENTITY_UNAVAILABLE" }
    val request = captureV3(raw)
    val runtime = reactApplicationContext.javaScriptContextHolder?.get() ?: 0L
    check(runtime != 0L) { "E_DEBUG_CALLER_REALM" }
    return org.foundation.session.FoundationSessionDebugNativeV3.executeScript(
        reactApplicationContext, request) { path, held ->
          held()
          val bytes =
              org.foundation.files
                  .FoundationDebugModuleStoreV3(reactApplicationContext)
                  .readScriptBytes(path)
          val hash =
              java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {
                "%02x".format(it)
              }
          val manifest =
              FoundationInstalledModulePolicyV3.forContext(reactApplicationContext)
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
            check(
                !closed.get() &&
                    reactApplicationContext.javaScriptContextHolder?.get() == runtime) {
                  "E_DEBUG_CALLER_REALM"
                }
            com.callstack.repack
                .NativeScriptLoader(reactApplicationContext)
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
  }

  @ReactMethod
  fun getLifecycleCapabilitiesV3(raw: ReadableMap, promise: Promise) =
      nativeV3("capabilities", raw, promise)

  @ReactMethod
  fun admitIdentityV3(raw: ReadableMap, promise: Promise) = nativeV3("admit", raw, promise)

  @ReactMethod
  fun beginIdentityCleanupV3(raw: ReadableMap, promise: Promise) = nativeV3("begin", raw, promise)

  @ReactMethod
  fun completeIdentityCleanupV3(raw: ReadableMap, promise: Promise) =
      nativeV3("complete", raw, promise)

  @ReactMethod
  fun inspectRetiredIdentityV3(raw: ReadableMap, promise: Promise) =
      nativeV3("inspect", raw, promise)

  @ReactMethod
  fun compactIdentityMetadataV3(raw: ReadableMap, promise: Promise) =
      nativeV3("compact", raw, promise)

  @ReactMethod
  fun moduleFileV3(raw: ReadableMap, promise: Promise) = nativeV3("moduleFile", raw, promise)

  @ReactMethod
  fun receiveTransferV3(raw: ReadableMap, promise: Promise) =
      nativeV3("receiveTransfer", raw, promise)

  @ReactMethod
  fun getIdentityCapabilities(raw: ReadableMap, promise: Promise) {
    try {
      val input = JSONObject(raw.toHashMap())
      require(
          input.keys().asSequence().toSet() == setOf("protocolVersion") &&
              input.get("protocolVersion") is Number &&
              input.getDouble("protocolVersion") == 2.0 &&
              !closed.get())
      promise.resolve(
          Arguments.makeNativeMap(
              mapOf(
                  "protocolVersion" to 2,
                  "durableIdentityCleanup" to true,
                  "sessionFence" to true,
                  "legacyInventory" to true)))
    } catch (_: Exception) {
      promise.reject("E_INVALID_REQUEST", "Debug identity capabilities unavailable")
    }
  }

  @ReactMethod
  fun prepareIdentity(raw: ReadableMap, promise: Promise) =
      identityOperation("prepare", raw, promise)

  @ReactMethod
  fun registerIdentitySession(raw: ReadableMap, promise: Promise) =
      identityOperation("register", raw, promise)

  @ReactMethod
  fun registerIdentityStage(raw: ReadableMap, promise: Promise) =
      identityOperation("stage", raw, promise)

  @ReactMethod
  fun registerIdentityRepair(raw: ReadableMap, promise: Promise) =
      identityOperation("repair", raw, promise)

  @ReactMethod
  fun markIdentityExecuting(raw: ReadableMap, promise: Promise) =
      identityOperation("executing", raw, promise)

  @ReactMethod
  fun beginIdentityCleanup(raw: ReadableMap, promise: Promise) =
      identityOperation("begin", raw, promise)

  @ReactMethod
  fun completeIdentityCleanup(raw: ReadableMap, promise: Promise) =
      identityOperation("complete", raw, promise)

  @ReactMethod
  fun registerIdentityHandoff(raw: ReadableMap, promise: Promise) =
      identityOperation("handoff", raw, promise)

  @ReactMethod
  fun clearIdentityHandoff(raw: ReadableMap, promise: Promise) =
      identityOperation("clear", raw, promise)

  @ReactMethod
  fun consumeIdentityHandoff(raw: ReadableMap, promise: Promise) =
      identityOperation("consume", raw, promise)

  private fun portable(raw: ReadableMap): Pair<org.foundation.session.lite.debug.LiteDebugDomain, org.foundation.session.lite.LiteIdentityPort> {
    check(BuildConfig.FOUNDATION_INTERNAL_HOST && !closed.get()) { "E_NOT_INTERNAL" }
    FoundationInstalledModulePolicyV3.forContext(reactApplicationContext).authorizeInstalledModule("debug-host")
    val ticket=checkNotNull(raw.getMap("ticket")) { "E_DEBUG_CALLER_REALM" }
    val session=liteSession()
    if(session != null) return session.portableDebugDomain() to session.portableIdentityPort(ticket)
    val host=requirePortableHost();val port=host.port();val current=port.capture()
    val identity=checkNotNull(ticket.getMap("identity"));val realm=checkNotNull(ticket.getMap("realm"))
    check(ticket.toHashMap().keys==setOf("identity","realm") && identity.toHashMap().keys==setOf("installation","environment","generation") && realm.toHashMap().keys==setOf("processNonce","realmId") && identity.getString("installation")==current.identity.installation && identity.getString("environment")==current.identity.environment && identity.getDouble("generation")==current.identity.generation.toDouble() && realm.getString("processNonce")==current.realm.processNonce && realm.getString("realmId")==current.realm.id) { "E_DEBUG_CALLER_REALM" }
    return host.domain to port
  }
  private fun portableAsync(raw: ReadableMap,promise: Promise,work: (org.foundation.session.lite.debug.LiteDebugDomain,org.foundation.session.lite.LiteIdentityPort,JSONObject)->Any?) {
    val input=try {captureV3(raw)} catch(e: Exception) {promise.reject("E_INVALID_REQUEST","Invalid Debug request");return}
    observer.execute {try {val (domain,port)=portable(raw);val result=encodeIdentity(work(domain,port,input));promise.resolve(when(result) {is Map<*,*> -> Arguments.makeNativeMap(result as Map<String,Any?>);is List<*> -> Arguments.makeNativeArray(result);else->result})} catch(e: Exception) {promise.reject(e.message?.takeIf {it.startsWith("E_")} ?: "E_DEBUG_UNAVAILABLE","Portable Debug operation rejected")} }
  }
  @ReactMethod fun commandLite(operation: String,raw: ReadableMap,promise: Promise) = portableAsync(raw,promise) {domain,port,input -> domain.command(port,operation,input)}
  @ReactMethod fun fileLite(raw: ReadableMap,promise: Promise) = portableAsync(raw,promise) {domain,port,input -> domain.file(port,input)}
  @ReactMethod fun requestLite(raw: ReadableMap,promise: Promise) = portableAsync(raw,promise) {domain,port,input -> domain.request(port,input,false)}
  @ReactMethod fun downloadLite(raw: ReadableMap,promise: Promise) = portableAsync(raw,promise) {domain,port,input -> domain.request(port,input,true)}
  @ReactMethod fun cancelLite(requestId: String,promise: Promise) {
    try {check(BuildConfig.FOUNDATION_INTERNAL_HOST && !closed.get());(liteSession()?.portableDebugDomain() ?: requirePortableHost().domain).cancel(requestId);promise.resolve(null)} catch(e: Exception) {promise.reject("E_DEBUG_UNAVAILABLE","Debug cancellation rejected")}
  }
  @OptIn(com.facebook.react.common.annotations.FrameworkAPI::class)
  @ReactMethod(isBlockingSynchronousMethod = true)
  fun evaluateLite(raw: ReadableMap): Boolean {
    val (domain,port)=portable(raw);val request=captureV3(raw)
    val runtime=reactApplicationContext.javaScriptContextHolder?.get() ?: 0L
    check(runtime!=0L) {"E_DEBUG_CALLER_REALM"}
    return domain.execute(port,request) {bytes ->
      val hash=java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {"%02x".format(it)}
      val manifest=FoundationInstalledModulePolicyV3.forContext(reactApplicationContext).assertArtifactFile(request.getString("namespace"),request.getString("moduleId"),request.getString("artifactId"),request.getString("relativePath"),bytes.size.toLong(),hash)
      check(manifest.getString("bundleFormat")=="repack-federation-js") {"E_DEBUG_SCRIPT_FORMAT"}
      val text=Charsets.UTF_8.newDecoder().onMalformedInput(java.nio.charset.CodingErrorAction.REPORT).onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT).decode(java.nio.ByteBuffer.wrap(bytes)).toString()
      check(!text.contains('\u0000')) {"E_DEBUG_SCRIPT_FORMAT"}
      check(reactApplicationContext.javaScriptContextHolder?.get()==runtime) {"E_DEBUG_CALLER_REALM"}
      com.callstack.repack.NativeScriptLoader(reactApplicationContext).evaluate(bytes,"foundation-debug-lite://"+request.getString("moduleId")+"/"+request.getString("artifactId")+"/"+request.getString("relativePath"))
      true
    }
  }

  override fun invalidate() {
    closed.set(true)
    reactApplicationContext.removeActivityEventListener(activityListener)
    main.post {
      scanning?.let {
        finishScan(it, "E_CANCELLED")
        FoundationInternalDebugAdapter.cancel(it.nativeId)
      }
      for (job in reloads.values) {
        try {
          job.nativeTask?.cancel()
        } catch (_: Exception) {}
        main.removeCallbacks(job.action)
      }
      reloads.clear()
    }
    observer.shutdown()
    super.invalidate()
  }
}
