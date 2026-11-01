package org.foundation.http

import org.foundation.storage.*
import android.app.Activity
import android.content.Intent
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.UiThreadUtil

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReadableType
import com.facebook.react.module.annotations.ReactModule
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.net.SocketTimeoutException
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.ArrayDeque
import java.util.Locale
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import okhttp3.Call
import okhttp3.Callback
import okhttp3.CookieJar
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.RequestBody
import okio.BufferedSink
import java.util.concurrent.Executors
import com.facebook.react.modules.core.DeviceEventManagerModule

@ReactModule(name = FoundationNetworkModule.NAME)
class FoundationNetworkModule(
    context: ReactApplicationContext,
    private val configuration: HttpHostConfiguration = HttpHostConfiguration()
) : ReactContextBaseJavaModule(context) {
  companion object {
    const val NAME = "FoundationNetwork"
    private const val MAX_BYTES = 8 * 1024 * 1024
    private const val MAX_ACTIVE = 64
    private const val HISTORY_SIZE = 10000
    // Foundation reserves 42121..65534 in the hosting Activity. Never reuse a
    // code across bridge/module instances in this process; no pending chooser
    // authority survives process death or Activity restoration.
    private val pickerCodes = java.util.concurrent.atomic.AtomicInteger(42120)
    private val instances =
        java.util.concurrent.CopyOnWriteArrayList<
            java.lang.ref.WeakReference<FoundationNetworkModule>>()

    /** Called under the native Session gate; capture does no IO or resource locking. */
    @JvmStatic
    fun captureDebugOwnersNative(owners: List<Map<String, String>>): () -> Unit {
      require(owners.size <= 256 && owners.all { it.keys == setOf("moduleId", "sessionId") })
      val keys =
          owners.map { checkNotNull(it["moduleId"]) to checkNotNull(it["sessionId"]) }.toSet()
      val captured =
          instances
              .mapNotNull { it.get() }
              .flatMap { module ->
                (module.tasks.values + module.activeWork)
                    .toSet()
                    .filter { (it.moduleId to it.sessionId) in keys }
                    .map { module to it }
              }
      return {
        captured.forEach { (module, task) ->
          try {
            module.cancelTask(task)
          } catch (_: RuntimeException) {} finally {
            task.call?.cancel()
          }
        }
      }
    }
  }

  private class Task(
      val id: String,
      val moduleId: String,
      val sessionId: String,
      var call: Call?,
      val promise: Promise,
      val maxBytes: Int,
      val destination: File? = null,
      val partial: File? = null,
      val expectedSize: Long? = null
  ) {
    var fencedIdentity: Map<String, Any?>? = null
    var fencedSession: Map<String, Any?>? = null
    var authentication = "none"
    val finished = AtomicBoolean(false)
    var downloadOperation = "prepare"
    var uploadFile: File? = null
    var uploadSize = 0L
    var uploadHash: String? = null
    @Volatile var lastProgress = 0L
    var currentV3: NetworkCurrentV3? = null
    var flight: NetworkFlightV3? = null
    var releaseWork: NativeReleaseWorkV3? = null
    var releaseTransferRetirement: NativeTransferRetirementV3? = null
    val physicalSettlement = java.util.concurrent.CompletableFuture<Unit>()
    var workReferences = 0
    var transferV3: NativeNetworkOwnerV3.TransferJob? = null
    var sourceCancellation: CancellationSignal? = null
    var sourceDescriptor: ParcelFileDescriptor? = null
  }

  private val ownerV3 = NativeNetworkOwnerV3.forContext(context, configuration.sessionV3)
  private val lock = ownerV3.monitor
  private val activeWork = java.util.concurrent.ConcurrentHashMap.newKeySet<Task>()
  private val uploads = Executors.newFixedThreadPool(2)
  private val sourceCancels = Executors.newSingleThreadExecutor()
  private var picker: Pair<Int, Task>? = null
  private var pickerCode = 0
  private val pickerListener =
      object : BaseActivityEventListener() {
        override fun onActivityResult(
            activity: Activity,
            requestCode: Int,
            resultCode: Int,
            data: Intent?
        ) {
          val selected =
              synchronized(lock) {
                picker
                    ?.takeIf { it.first == requestCode }
                    ?.second
                    .also { if (it != null) picker = null }
              } ?: return
          if (selected.finished.get()) return
          if (resultCode != Activity.RESULT_OK || data?.data?.scheme != "content") {
            finish(selected, "E_CANCELLED")
            return
          }
          val uri = checkNotNull(data.data)
          executeOwned(selected) {
            try {
              if (selected.finished.get()) return@executeOwned
              val current = checkNotNull(selected.currentV3)
              val job =
                  ownerV3.newDownload(
                      current, selected.moduleId, selected.sessionId, selected.maxBytes.toLong())
              synchronized(lock) {
                selected.transferV3 = job
                selected.flight = job.flight
                if (selected.finished.get()) return@executeOwned
              }
              val cancellation = CancellationSignal()
              synchronized(lock) {
                selected.sourceCancellation = cancellation
                if (selected.finished.get()) return@executeOwned
              }
              ownerV3.withNetwork(current, selected.moduleId, "none") {}
              val descriptor =
                  reactApplicationContext.contentResolver.openFileDescriptor(uri, "r", cancellation)
                      ?: throw IOException("E_NETWORK_V3_SOURCE")
              synchronized(lock) {
                selected.sourceDescriptor = descriptor
                if (selected.finished.get()) {
                  descriptor.close()
                  return@executeOwned
                }
              }
              var count = 0L
              val digest = MessageDigest.getInstance("SHA-256")
              ParcelFileDescriptor.AutoCloseInputStream(descriptor).use { inputStream ->
                FileOutputStream(job.partial).use { output ->
                  val bytes = ByteArray(65536)
                  while (true) {
                    if (selected.finished.get()) throw IOException("cancelled")
                    val size = inputStream.read(bytes)
                    if (size < 0) break
                    count = Math.addExact(count, size.toLong())
                    require(count <= selected.maxBytes)
                    output.write(bytes, 0, size)
                    digest.update(bytes, 0, size)
                  }
                  output.fd.sync()
                }
              }
              val hash = digest.digest().joinToString("") { "%02x".format(it) }
              ownerV3.withNetwork(current, selected.moduleId, "none") {
                if (!selected.finished.get()) {
                  FoundationFileTransactions.moveNoReplace(
                      job.partial.absolutePath, job.destination.absolutePath)
                  val grant = ownerV3.publishDownload(job, count, hash)
                  finish(
                      selected,
                      value =
                          Arguments.createMap().apply {
                            putString("requestId", selected.id)
                            putString("handle", grant.handle)
                            putDouble("size", grant.size.toDouble())
                            putString("sha256", grant.sha256)
                          })
                }
              }
            } catch (_: Exception) {
              finish(selected, if (selected.finished.get()) "E_CANCELLED" else "E_FILE")
            } finally {
              val fd =
                  synchronized(lock) {
                    selected.sourceCancellation = null
                    selected.sourceDescriptor.also { selected.sourceDescriptor = null }
                  }
              try {
                fd?.close()
              } catch (_: Exception) {}
            }
          }
        }
      }
  private val tasks = java.util.concurrent.ConcurrentHashMap<String, Task>()
  private val retired = mutableSetOf<String>()
  private val history = ArrayDeque<String>()
  private var closed = false
  @Volatile private var progressListeners = 0
  private val destinations = mutableSetOf<String>()
  // Dedicated transport: no shared RN cookies, cache, redirect, authenticator or policy retry.
  private val client =
      OkHttpClient.Builder()
          .retryOnConnectionFailure(false)
          .followRedirects(false)
          .followSslRedirects(false)
          .cookieJar(CookieJar.NO_COOKIES)
          .cache(null)
          .connectTimeout(30, TimeUnit.SECONDS)
          .readTimeout(60, TimeUnit.SECONDS)
          .writeTimeout(60, TimeUnit.SECONDS)
          .callTimeout(60, TimeUnit.SECONDS)
          .build()
  private val runtimeV3 =
      object : NativeNetworkRuntimeV3 {
        override fun retire(identity: ResourceIdentityV3) {
          (tasks.values + activeWork)
              .toSet()
              .filter { it.currentV3?.identity == identity }
              .forEach { task ->
                try {
                  finishRaw(task, "E_IDENTITY_RETIRED")
                } catch (_: RuntimeException) {
                  /* A detached JS receiver cannot prevent physical cancellation. */
                } finally {
                  task.call?.cancel()
                }
              }
          client.connectionPool.evictAll()
        }

        override fun enterManaged() {
          (tasks.values + activeWork)
              .toSet()
              .filter { it.currentV3 == null }
              .forEach { task ->
                try {
                  finishRaw(task, "E_NETWORK_V3_REQUIRED")
                } catch (_: RuntimeException) {
                  /* A detached JS receiver cannot prevent physical cancellation. */
                } finally {
                  task.call?.cancel()
                }
              }
          client.connectionPool.evictAll()
        }
      }

  init {
    ownerV3.registerRuntime(runtimeV3)
    reactApplicationContext.addActivityEventListener(pickerListener)
    instances.removeAll { it.get() == null }
    instances.add(java.lang.ref.WeakReference(this))
  }

  override fun getName(): String = NAME

  private fun text(input: ReadableMap, key: String): String {
    require(input.hasKey(key) && input.getType(key) == ReadableType.String) { "Missing string" }
    val value = input.getString(key) ?: throw IllegalArgumentException("Missing string")
    require(value.isNotBlank() && value.length <= 256 && !value.any { it.code < 32 }) {
      "Invalid identity"
    }
    return value
  }

  private fun started(task: Task): Boolean =
      synchronized(lock) {
        if (task.finished.get()) false
        else {
          task.workReferences++
          activeWork.add(task)
          true
        }
      }

  private fun settled(task: Task) =
      synchronized(lock) {
        check(task.workReferences > 0)
        task.workReferences--
        if (task.workReferences == 0) activeWork.remove(task)
        releaseFlightIfDone(task)
      }

  private fun releaseFlightIfDone(task: Task) {
    if (task.finished.get() && task.workReferences == 0) {
      try {
        task.transferV3?.let(ownerV3::discard)
      } catch (_: Exception) {
        /* Real cleanup retries the actual owned directory. */
      }
      var failure: Exception? = null
      try {
        task.flight?.close()
      } catch (error: Exception) {
        failure = error
        task.releaseWork?.recordDrainFailure(error)
      }
      try {
        task.releaseWork?.close()
      } catch (error: Exception) {
        if (failure == null) failure = error
      }
      task.flight = null
      task.releaseWork = null
      if (failure == null) task.physicalSettlement.complete(Unit)
      else task.physicalSettlement.completeExceptionally(failure)
    }
  }

  private fun enqueueOwned(task: Task, call: Call, callback: Callback) {
    if (!started(task)) {
      call.cancel()
      return
    }
    try {
      call.enqueue(
          object : Callback {
            override fun onFailure(call: Call, error: IOException) {
              try {
                callback.onFailure(call, error)
              } finally {
                settled(task)
              }
            }

            override fun onResponse(call: Call, response: Response) {
              try {
                callback.onResponse(call, response)
              } finally {
                try {
                  response.close()
                } finally {
                  settled(task)
                }
              }
            }
          })
    } catch (error: Exception) {
      settled(task)
      throw error
    }
  }

  private inner class OwnedUpload(val task: Task, val work: () -> Unit) : Runnable {
    private val claimed = AtomicBoolean(false)

    override fun run() {
      if (claimed.compareAndSet(false, true))
          try {
            work()
          } finally {
            settled(task)
          }
    }

    fun abandon() {
      if (claimed.compareAndSet(false, true)) settled(task)
    }
  }

  private fun executeOwned(task: Task, work: () -> Unit) {
    if (!started(task)) return
    val job = OwnedUpload(task, work)
    try {
      uploads.execute(job)
    } catch (error: Exception) {
      job.abandon()
      throw error
    }
  }

  private fun finishRaw(
      task: Task,
      code: String? = null,
      value: Any? = null,
      errorMessage: String? = null,
      error: Throwable? = null
  ): Boolean {
    synchronized(lock) {
      if (!FoundationOwnedTaskSnapshot.isCurrent(tasks, task.id, task) ||
          !task.finished.compareAndSet(false, true))
          return false
      if (code != null) {
        val cancellation = task.sourceCancellation
        val descriptor = task.sourceDescriptor
        if (cancellation != null || descriptor != null)
            try {
              sourceCancels.execute {
                try {
                  cancellation?.cancel()
                } finally {
                  try {
                    descriptor?.close()
                  } catch (_: Exception) {}
                }
              }
            } catch (_: java.util.concurrent.RejectedExecutionException) {
              /* invalidate enqueues all active cancellations before shutdown. Worker still owns its descriptor. */
            }
      }
      picker
          ?.takeIf { it.second === task }
          ?.let { pending ->
            picker = null
            UiThreadUtil.runOnUiThread {
              try {
                reactApplicationContext.currentActivity?.finishActivity(pending.first)
              } catch (_: Exception) {}
            }
          }
      task.uploadFile?.delete()
      tasks.remove(task.id)
      task.destination?.let { destinations.remove(it.absolutePath) }
      if (code != null) task.partial?.delete()
      retired.add(task.id)
      history.addLast(task.id)
      while (history.size > HISTORY_SIZE) retired.remove(history.removeFirst())
      releaseFlightIfDone(task)
    }
    if (code == null) task.promise.resolve(value)
    else task.promise.reject(code, errorMessage ?: "Native network request failed", error)
    return true
  }

  private fun finish(
      task: Task,
      code: String? = null,
      value: Any? = null,
      errorMessage: String? = null,
      error: Throwable? = null
  ): Boolean {
    if (task.finished.get()) return false
    task.currentV3?.let { current ->
      return try {
        ownerV3.withNetwork(current, task.moduleId, task.authentication) {
          finishRaw(task, code, value, errorMessage, error)
        }
      } catch (error: Exception) {
        finishRaw(task, if (error is NetworkFenceException) error.code else "E_SESSION_UNAVAILABLE")
      }
    }
    if (ownerV3.managed()) return finishRaw(task, "E_NETWORK_V3_REQUIRED")
    val identity = task.fencedIdentity ?: return finishRaw(task, code, value, errorMessage, error)
    return try {
      withSessionFence(identity, task.fencedSession!!, task.authentication) {
        finishRaw(task, code, value, errorMessage, error)
      }
    } catch (e: Exception) {
      finishRaw(task, if (e is NetworkFenceException) e.code else "E_SESSION_UNAVAILABLE")
    }
  }

  private fun sessionService(): NativeHttpSessionService =
      configuration.sessionService ?: throw NetworkFenceException("E_SESSION_UNAVAILABLE")

  private fun <T> withSessionFence(
      identity: Map<String, Any?>,
      fence: Map<String, Any?>,
      authentication: String,
      invalid: () -> Unit = {},
      work: (String?) -> T
  ): T {
    return ownerV3.legacyTransaction {
      val scope = NativeHttpCallbackScope(invalid)
      var captured: (() -> T)? = null
      try {
        sessionService().withFence(identity, fence, authentication) { authorization ->
          scope.enter()
          val value = work(authorization)
          captured = { value }
          scope.workReturned()
          value
        }
        scope.complete()
        checkNotNull(captured).invoke()
      } finally {
        scope.close()
      }
    }
  }

  private fun <T> withRetirement(identity: Map<String, Any?>, work: () -> T): T {
    return ownerV3.legacyTransaction {
      val scope = NativeHttpCallbackScope()
      var captured: (() -> T)? = null
      try {
        sessionService().retireIdentity(identity) {
          scope.enter()
          val value = work()
          captured = { value }
          scope.workReturned()
          value
        }
        scope.complete()
        checkNotNull(captured).invoke()
      } finally {
        scope.close()
      }
    }
  }

  private fun requireLegacyInput(input: ReadableMap) {
    ownerV3.legacyTransaction {}
    require(
        input.toHashMap().keys.none {
          it in setOf("nativeSession", "identity", "fence", "authentication")
        }) {
          "Reserved fenced request fields"
        }
  }

  private data class FencedInput(
      val identity: Map<String, Any?>,
      val fence: Map<String, Any?>,
      val authentication: String,
      val currentV3: NetworkCurrentV3? = null
  )

  @ReactMethod
  fun getCapabilities(input: ReadableMap, promise: Promise) {
    try {
      ownerV3.legacyTransaction {}
      require(
          input.toHashMap().keys == setOf("protocolVersion") &&
              input.getType("protocolVersion") == ReadableType.Number &&
              input.getDouble("protocolVersion") == 2.0)
      sessionService()
      promise.resolve(
          Arguments.makeNativeMap(
              mapOf(
                  "protocolVersion" to 2,
                  "nativeRequestFence" to true,
                  "durableIdentityRetirement" to true,
                  "credentialInjection" to "native")))
    } catch (e: Exception) {
      promise.reject(
          if (e is NetworkFenceException) e.code else "E_INVALID_REQUEST",
          "Invalid network capability request")
    }
  }

  @ReactMethod
  fun requestFenced(input: ReadableMap, promise: Promise) {
    try {
      ownerV3.legacyTransaction {}
      val keys =
          setOf(
              "protocolVersion",
              "requestId",
              "taskId",
              "moduleId",
              "sessionId",
              "url",
              "method",
              "headers",
              "maxResponseBytes",
              "identity",
              "fence",
              "authentication")
      require(input.toHashMap().keys == keys || input.toHashMap().keys == keys + "body")
      require(
          input.getType("protocolVersion") == ReadableType.Number &&
              input.getDouble("protocolVersion") == 2.0)
      val identity = FoundationNetworkFenceGuard.identity(input.getMap("identity")!!.toHashMap())
      val fence = FoundationNetworkFenceGuard.fence(input.getMap("fence")!!.toHashMap())
      val authentication = text(input, "authentication")
      require(authentication in setOf("native-session", "none"))
      FoundationNetworkFenceGuard.headers(input.getMap("headers")!!.toHashMap())
      require(
          input.getType("method") == ReadableType.String &&
              input.getType("url") == ReadableType.String &&
              input.getType("maxResponseBytes") == ReadableType.Number)
      if (input.hasKey("body"))
          require(input.getType("body") == ReadableType.String && !input.isNull("body"))
      performRequest(input, promise, FencedInput(identity, fence, authentication))
    } catch (e: Exception) {
      promise.reject(
          if (e is NetworkFenceException) e.code else "E_INVALID_REQUEST",
          "Fenced network request rejected")
    }
  }

  @ReactMethod
  fun retireIdentity(input: ReadableMap, promise: Promise) {
    val settled = AtomicBoolean(false)
    try {
      ownerV3.legacyTransaction {}
      require(
          input.toHashMap().keys == setOf("protocolVersion", "identity") &&
              input.getType("protocolVersion") == ReadableType.Number &&
              input.getDouble("protocolVersion") == 2.0)
      val identity = FoundationNetworkFenceGuard.identity(input.getMap("identity")!!.toHashMap())
      val key = FoundationNetworkFenceGuard.key(identity)
      val receipt =
          withRetirement(identity) {
            val owned =
                synchronized(lock) {
                  tasks.values.filter {
                    it.fencedIdentity?.let { target ->
                      FoundationNetworkFenceGuard.key(target) == key
                    } == true
                  }
                }
            for (task in owned) {
              finishRaw(task, "E_IDENTITY_RETIRED")
              task.call?.cancel()
            }
            Arguments.makeNativeMap(
                mapOf("protocolVersion" to 2, "identity" to identity, "status" to "retired"))
          }
      if (settled.compareAndSet(false, true)) promise.resolve(receipt)
    } catch (e: Exception) {
      if (settled.compareAndSet(false, true))
          promise.reject(
              if (e is NetworkFenceException) e.code else "E_SESSION_UNAVAILABLE",
              "Network identity retirement rejected")
    }
  }

  private fun jsonNative(value: Any?): Any? =
      when (value) {
        null,
        org.json.JSONObject.NULL -> null
        is org.json.JSONObject ->
            value.keys().asSequence().associateWith { jsonNative(value.get(it)) }
        is org.json.JSONArray -> (0 until value.length()).map { jsonNative(value.get(it)) }
        is Number -> value.toDouble()
        else -> value
      }

  private fun v3Input(
      input: ReadableMap,
      required: Set<String>,
      optional: Set<String> = emptySet(),
      allowControl: Boolean = false
  ): FencedInput {
    val raw = org.json.JSONObject(input.toHashMap())
    val keys = raw.keys().asSequence().toSet()
    require(keys.containsAll(required) && (keys - required).all { it in optional })
    require(FoundationResourceJsonV3.uint(raw.get("protocolVersion")) == 3L)
    val current = ownerV3.current(raw.getJSONObject("current"))
    resourceModuleV3(text(input, "moduleId"))
    resourceIdV3(text(input, "sessionId"))
    resourceIdV3(text(input, "requestId"))
    resourceIdV3(text(input, "taskId"))
    val authentication = text(input, "authentication")
    require(
        authentication in
            if (allowControl) setOf("native-session", "none", "host-control")
            else setOf("native-session", "none"))
    val headers = raw.getJSONObject("headers")
    val names = headers.keys().asSequence().toList()
    require(
        names.size <= 100 && names.map { it.lowercase(Locale.ROOT) }.distinct().size == names.size)
    require(
        names.all { key ->
          key.lowercase(Locale.ROOT) !in
              (if (authentication == "host-control") setOf("cookie", "proxy-authorization")
              else setOf("authorization", "cookie", "proxy-authorization")) &&
              key.matches(Regex("[!#$%&'*+.^_`|~0-9A-Za-z-]{1,256}")) &&
              headers.get(key) is String
        })
    val identity = current.identity
    val fence = current.fence
    return FencedInput(
        mapOf(
            "installation" to identity.installation,
            "appId" to identity.appId,
            "environment" to identity.environment,
            "accountId" to identity.accountId,
            "generation" to identity.generation),
        mapOf(
            "installation" to fence.installation,
            "bootId" to fence.bootId,
            "realmId" to fence.realmId,
            "environment" to fence.environment,
            "generation" to fence.generation,
            "revision" to fence.revision),
        authentication,
        current)
  }

  private fun lifecycleV3(operation: String, input: ReadableMap, promise: Promise) {
    try {
      @Suppress("UNCHECKED_CAST")
      promise.resolve(
          Arguments.makeNativeMap(
              jsonNative(ownerV3.lifecycle(operation, org.json.JSONObject(input.toHashMap())))
                  as Map<String, Any?>))
    } catch (error: Exception) {
      promise.reject(
          if (error is NetworkFenceException) error.code
          else error.message?.takeIf { it.matches(Regex("E_[A-Z0-9_]+")) } ?: "E_NETWORK_V3_STATE",
          "Network V3 lifecycle unavailable")
    }
  }

  @ReactMethod
  fun getLifecycleCapabilitiesV3(input: ReadableMap, promise: Promise) =
      lifecycleV3("capabilities", input, promise)

  @ReactMethod
  fun admitIdentityV3(input: ReadableMap, promise: Promise) = lifecycleV3("admit", input, promise)

  @ReactMethod
  fun beginIdentityCleanupV3(input: ReadableMap, promise: Promise) =
      lifecycleV3("begin", input, promise)

  @ReactMethod
  fun completeIdentityCleanupV3(input: ReadableMap, promise: Promise) =
      lifecycleV3("complete", input, promise)

  @ReactMethod
  fun inspectRetiredIdentityV3(input: ReadableMap, promise: Promise) =
      lifecycleV3("inspect", input, promise)

  @ReactMethod
  fun compactIdentityMetadataV3(input: ReadableMap, promise: Promise) =
      lifecycleV3("compact", input, promise)

  @ReactMethod
  fun requestV3(input: ReadableMap, promise: Promise) {
    try {
      val current =
          v3Input(
              input,
              setOf(
                  "protocolVersion",
                  "current",
                  "authentication",
                  "requestId",
                  "taskId",
                  "moduleId",
                  "sessionId",
                  "url",
                  "method",
                  "headers",
                  "maxResponseBytes"),
              setOf("body"),
              allowControl = true)
      performRequest(input, promise, current)
    } catch (error: Exception) {
      promise.reject(
          if (error is NetworkFenceException) error.code else "E_INVALID_REQUEST",
          "Invalid Network V3 request")
    }
  }

  @ReactMethod
  fun downloadV3(input: ReadableMap, promise: Promise) {
    try {
      val current =
          v3Input(
              input,
              setOf(
                  "protocolVersion",
                  "current",
                  "authentication",
                  "requestId",
                  "taskId",
                  "moduleId",
                  "sessionId",
                  "url",
                  "headers",
                  "expectedSize",
                  "maxBytes"))
      performDownload(input, promise, current)
    } catch (error: Exception) {
      promise.reject(
          if (error is NetworkFenceException) error.code else "E_INVALID_REQUEST",
          "Invalid Network V3 download")
    }
  }

  @ReactMethod
  fun uploadV3(input: ReadableMap, promise: Promise) {
    try {
      val current =
          v3Input(
              input,
              setOf(
                  "protocolVersion",
                  "current",
                  "authentication",
                  "requestId",
                  "taskId",
                  "moduleId",
                  "sessionId",
                  "url",
                  "method",
                  "headers",
                  "sourceHandle",
                  "expectedSize",
                  "expectedSha256",
                  "body",
                  "maxBytes",
                  "maxResponseBytes"))
      performUpload(input, promise, current)
    } catch (error: Exception) {
      promise.reject(
          if (error is NetworkFenceException) error.code else "E_INVALID_REQUEST",
          "Invalid Network V3 upload")
    }
  }

  /**
   * A one-shot OS document selection is the source authority. Old generic staging paths and
   * arbitrary JS URIs are never accepted in managed mode.
   */
  @ReactMethod
  fun pickUploadV3(input: ReadableMap, promise: Promise) {
    try {
      val raw = org.json.JSONObject(input.toHashMap())
      FoundationResourceJsonV3.exact(
          raw,
          setOf(
              "protocolVersion",
              "current",
              "moduleId",
              "sessionId",
              "requestId",
              "taskId",
              "maxBytes",
              "mimeTypes"))
      require(FoundationResourceJsonV3.uint(raw.get("protocolVersion")) == 3L)
      val current = ownerV3.current(raw.getJSONObject("current"))
      val module = text(input, "moduleId").also(::resourceModuleV3)
      require(module != "host-release") { "E_RELEASE_ROLE" }
      val session = text(input, "sessionId").also(::resourceIdV3)
      val id = text(input, "requestId").also(::resourceIdV3)
      resourceIdV3(text(input, "taskId"))
      val maximum = FoundationResourceJsonV3.uint(raw.get("maxBytes"))
      require(maximum in 1..536870912L)
      val types = raw.getJSONArray("mimeTypes")
      require(types.length() in 1..8)
      val mimes =
          (0 until types.length()).map {
            types.getString(it).also { mime ->
              val parts = mime.split('/')
              val token = Regex("[A-Za-z0-9!#$&^_.+-]+")
              require(
                  mime.length <= 128 &&
                      parts.size == 2 &&
                      ((parts[0] == "*" && parts[1] == "*") ||
                          (parts[0].matches(token) &&
                              (parts[1] == "*" || parts[1].matches(token)))))
            }
          }
      val candidate =
          Task(id, module, session, null, promise, maximum.toInt()).also { it.currentV3 = current }
      val requestCode =
          ownerV3.withNetwork(current, module, "none") {
            synchronized(lock) {
              require(
                  !closed &&
                      picker == null &&
                      tasks.size < MAX_ACTIVE &&
                      !tasks.containsKey(id) &&
                      id !in retired)
              val nextCode = pickerCodes.incrementAndGet()
              require(nextCode in 42121..65534) { "E_PICKER_CAPACITY" }
              pickerCode = nextCode
              nextCode.also {
                picker = it to candidate
                tasks[id] = candidate
              }
            }
          }
      UiThreadUtil.runOnUiThread {
        try {
          if (candidate.finished.get()) return@runOnUiThread
          val activity =
              reactApplicationContext.currentActivity
                  ?: throw IllegalStateException("E_ACTIVITY_UNAVAILABLE")
          val intent =
              Intent(Intent.ACTION_OPEN_DOCUMENT)
                  .addCategory(Intent.CATEGORY_OPENABLE)
                  .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          intent.type = if (mimes.size == 1) mimes.single() else "*/*"
          if (mimes.size > 1) intent.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
          activity.startActivityForResult(intent, requestCode)
        } catch (_: Exception) {
          finish(candidate, "E_ACTIVITY_UNAVAILABLE")
        }
      }
    } catch (error: Exception) {
      promise.reject(
          if (error is NetworkFenceException) error.code else "E_INVALID_REQUEST",
          "Native file selection unavailable")
    }
  }

  @ReactMethod
  fun releaseTransferV3(input: ReadableMap, promise: Promise) {
    try {
      val value = org.json.JSONObject(input.toHashMap())
      FoundationResourceJsonV3.exact(
          value, setOf("protocolVersion", "current", "moduleId", "sessionId", "handle"))
      require(FoundationResourceJsonV3.uint(value.get("protocolVersion")) == 3L)
      ownerV3.releaseTransfer(
          ownerV3.current(value.getJSONObject("current")),
          text(input, "moduleId"),
          text(input, "sessionId"),
          text(input, "handle"))
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject(
          if (error is NetworkFenceException) error.code else "E_INVALID_REQUEST",
          "Transfer release unavailable")
    }
  }

  private fun tlsFailure(error: Throwable): Boolean {
    var current: Throwable? = error
    repeat(8) {
      if (current is javax.net.ssl.SSLException ||
          current is java.security.cert.CertificateException)
          return true
      current = current?.cause
    }
    return false
  }

  private fun cancelTask(task: Task): Boolean {
    val won = finish(task, "E_CANCELLED")
    if (won) task.call?.cancel()
    return won
  }

  @ReactMethod
  fun request(input: ReadableMap, promise: Promise) = performRequest(input, promise, null)

  private fun performRequest(input: ReadableMap, promise: Promise, fenced: FencedInput?) {
    var task: Task? = null
    var flight: NetworkFlightV3? = null
    var unclaimedRelease: NativeReleaseWorkV3? = null
    try {
      if (fenced == null) requireLegacyInput(input)
      require(
          input.hasKey("protocolVersion") &&
              input.getType("protocolVersion") == ReadableType.Number &&
              input.getDouble("protocolVersion") ==
                  (if (fenced?.currentV3 != null) 3.0 else if (fenced == null) 1.0 else 2.0)) {
            "Unsupported protocol"
          }
      val id = text(input, "requestId")
      text(input, "taskId")
      val moduleId = text(input, "moduleId")
      if (moduleId == "host-release" && fenced?.currentV3 != null)
          require(fenced.authentication == "host-control") { "E_RELEASE_ROLE" }
      val sessionId = text(input, "sessionId")
      val urlText = input.getString("url") ?: throw IllegalArgumentException("Missing URL")
      require(urlText.length <= 4096) { "URL too long" }
      val url = urlText.toHttpUrlOrNull() ?: throw IllegalArgumentException("Invalid URL")
      require(url.username.isEmpty() && url.password.isEmpty() && url.fragment == null) {
        "URL credentials invalid"
      }
      require(configuration.transportPolicy.allows(url)) { "URL not permitted" }
      val method = (input.getString("method") ?: "GET").uppercase(Locale.ROOT)
      if (fenced?.authentication == "host-control" &&
          !configuration.controlAuthorizationPolicy.allowsRequest(moduleId, url, method))
          throw NetworkFenceException("E_HOST_CONTROL_POLICY")
      require(method in setOf("GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE")) {
        "Unsupported method"
      }
      val limitNumber =
          if (input.hasKey("maxResponseBytes")) input.getDouble("maxResponseBytes")
          else 1024.0 * 1024.0
      require(
          limitNumber.isFinite() &&
              limitNumber >= 1 &&
              limitNumber <= MAX_BYTES &&
              limitNumber % 1 == 0.0) {
            "Invalid response limit"
          }
      val builder = Request.Builder().url(url)
      val headers = input.getMap("headers") ?: throw IllegalArgumentException("Missing headers")
      val keys = headers.keySetIterator()
      var count = 0
      var contentType: String? = null
      while (keys.hasNextKey()) {
        require(++count <= 100) { "Too many headers" }
        val key = keys.nextKey()
        require(headers.getType(key) == ReadableType.String) { "Invalid header" }
        val value = headers.getString(key) ?: throw IllegalArgumentException("Invalid header")
        require(
            key.length <= 256 &&
                value.length <= 8192 &&
                !value.any { it == '\r' || it == '\n' || it.code == 0 }) {
              "Invalid header"
            }
        builder.header(key, value)
        if (key.equals("content-type", ignoreCase = true)) contentType = value
      }
      val bodyText =
          if (input.hasKey("body") && !input.isNull("body")) input.getString("body") else null
      if (fenced?.authentication == "host-control" &&
          !configuration.controlAuthorizationPolicy.allowsRequestBody(
              moduleId, url, method, bodyText))
          throw NetworkFenceException("E_HOST_CONTROL_POLICY")
      val bytes = bodyText?.toByteArray(Charsets.UTF_8)
      require(bytes == null || bytes.size <= MAX_BYTES) { "Request body too large" }
      require(!(method in setOf("GET", "HEAD") && bytes != null)) { "Body not permitted" }
      val body =
          if (bytes != null) bytes.toRequestBody(contentType?.toMediaTypeOrNull())
          else if (method in setOf("POST", "PUT", "PATCH")) ByteArray(0).toRequestBody(null)
          else null
      if (moduleId == "host-release" && fenced?.currentV3 != null) {
        val provider =
            configuration.sessionV3 as? NativeHttpReleaseProviderV3
                ?: error("E_RELEASE_HOST_UNAVAILABLE")
        unclaimedRelease =
            provider.acquireReleaseControl(
                reactApplicationContext,
                fenced.currentV3.identity,
                fenced.currentV3.fence,
                sessionId)
      }
      flight = fenced?.currentV3?.let { ownerV3.beginWork(it, moduleId) } ?: ownerV3.legacyFlight()
      val dispatch: (String?) -> Unit = dispatch@{ authorization ->
        if (authorization != null) builder.header("Authorization", authorization)
        val call = client.newCall(builder.method(method, body).build())
        val candidate = Task(id, moduleId, sessionId, call, promise, limitNumber.toInt())
        candidate.currentV3 = fenced?.currentV3
        candidate.flight = flight
        candidate.fencedIdentity = fenced?.identity
        candidate.fencedSession = fenced?.fence
        candidate.authentication = fenced?.authentication ?: "none"
        synchronized(lock) {
          if (closed) {
            promise.reject("E_DISPOSED", "Native module disposed")
            return@dispatch
          }
          if (tasks.containsKey(id) || retired.contains(id)) {
            promise.reject("E_DUPLICATE", "Duplicate request identifier")
            return@dispatch
          }
          if (tasks.size >= MAX_ACTIVE) {
            promise.reject("E_BUSY", "Too many active requests")
            return@dispatch
          }
          tasks[id] = candidate
        }
        task = candidate
        candidate.releaseWork = unclaimedRelease
        unclaimedRelease = null
        candidate.releaseWork?.cancelWith(candidate) {
          candidate.call?.cancel()
          finishRaw(candidate, "E_CANCELLED")
        }
        candidate.releaseWork?.checkpoint()
        flight = null
        enqueueOwned(
            candidate,
            call,
            object : Callback {
              override fun onFailure(call: Call, error: IOException) {
                finish(
                    candidate,
                    if (call.isCanceled()) "E_CANCELLED"
                    else if (tlsFailure(error)) "E_TLS"
                    else if (error is SocketTimeoutException || error.message == "timeout")
                        "E_TIMEOUT"
                    else "E_CONNECTION")
              }

              override fun onResponse(call: Call, response: Response) {
                response.use {
                  try {
                    val responseBody = it.body
                    if ((responseBody?.contentLength() ?: 0L) > candidate.maxBytes) {
                      finish(candidate, "E_RESPONSE_TOO_LARGE")
                      call.cancel()
                      return
                    }
                    val output = ByteArrayOutputStream()
                    responseBody?.byteStream()?.use { stream ->
                      val buffer = ByteArray(8192)
                      while (!candidate.finished.get()) {
                        val read = stream.read(buffer)
                        if (read < 0) break
                        if (output.size().toLong() + read > candidate.maxBytes) {
                          finish(candidate, "E_RESPONSE_TOO_LARGE")
                          call.cancel()
                          return
                        }
                        output.write(buffer, 0, read)
                      }
                    }
                    if (candidate.finished.get()) return
                    val decoded =
                        Charsets.UTF_8.newDecoder()
                            .onMalformedInput(CodingErrorAction.REPORT)
                            .onUnmappableCharacter(CodingErrorAction.REPORT)
                            .decode(ByteBuffer.wrap(output.toByteArray()))
                            .toString()
                    val result = Arguments.createMap()
                    result.putString("requestId", candidate.id)
                    result.putInt("status", it.code)
                    val resultHeaders = Arguments.createMap()
                    for (name in it.headers.names()) resultHeaders.putString(
                        name.lowercase(Locale.ROOT), it.headers.values(name).joinToString(", "))
                    result.putMap("headers", resultHeaders)
                    result.putString("bodyText", decoded)
                    finish(candidate, value = result)
                  } catch (_: java.nio.charset.CharacterCodingException) {
                    finish(candidate, "E_DECODE")
                  } catch (_: Exception) {
                    finish(candidate, if (call.isCanceled()) "E_CANCELLED" else "E_CONNECTION")
                  }
                }
              }
            })
      }
      if (fenced?.currentV3 != null)
          ownerV3.withNetwork(fenced.currentV3, moduleId, fenced.authentication) { authorization ->
            dispatch(authorization)
          }
      else if (fenced == null) ownerV3.legacyTransaction { dispatch(null) }
      else
          withSessionFence(
              fenced.identity,
              fenced.fence,
              fenced.authentication,
              invalid = {
                task?.let {
                  finishRaw(it, "E_SESSION_UNAVAILABLE")
                  it.call?.cancel()
                }
              }) { authorization ->
                dispatch(authorization)
              }
    } catch (error: Exception) {
      val code =
          if (error is NetworkFenceException) error.code
          else if (fenced != null && error !is IllegalArgumentException) "E_SESSION_UNAVAILABLE"
          else "E_INVALID_REQUEST"
      if (task != null) {
        finishRaw(task, code)
        task.call?.cancel()
      } else promise.reject(code, "Invalid native network request")
    } finally {
      flight?.close()
      unclaimedRelease?.close()
    }
  }

  private fun controlledFile(handle: String): File {
    require(
        handle.length <= 1024 &&
            handle.startsWith("staging/") &&
            handle.split('/').all {
              it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]*")) && it != "." && it != ".."
            }) {
          "Invalid staging handle"
        }
    val root = File(reactApplicationContext.filesDir, "foundation").apply { mkdirs() }
    require(!FoundationCommitAndroidFiles.isSymbolicLink(root)) { "Invalid root" }
    var file = root
    handle.split('/').forEach { part ->
      file = File(file, part)
      require(!FoundationCommitAndroidFiles.isSymbolicLink(file)) { "Symlink forbidden" }
    }
    require(file.canonicalPath.startsWith(root.canonicalPath + File.separator)) { "Outside root" }
    return file
  }

  private val releaseTasks = linkedMapOf<String, Task>()
  private val releaseNoWork = mutableSetOf<String>()

  @ReactMethod
  fun downloadReleaseV3(raw: ReadableMap, promise: Promise) {
    var admission: NativeReleaseDownloadV3? = null
    try {
      val provider =
          configuration.sessionV3 as? NativeHttpReleaseProviderV3
              ?: error("E_RELEASE_HOST_UNAVAILABLE")
      val input = org.json.JSONObject(raw.toHashMap())
      val token = input.getString("runtimeToken")
      val task = input.getString("taskId")
      val request = input.getString("requestId")
      check(task.length in 1..256 && request.length in 1..256) { "E_INVALID_REQUEST" }
      val key = token + "\n" + task
      synchronized(lock) {
        if (releaseTasks.size + releaseNoWork.size >= 1024) {
          val completed =
              releaseTasks.entries
                  .filter { it.value.physicalSettlement.isDone }
                  .take(512)
                  .map { it.key }
          completed.forEach { releaseTasks.remove(it) }
          releaseNoWork.take(512).forEach { releaseNoWork.remove(it) }
        }
        check(
            releaseTasks.size + releaseNoWork.size < 4096 &&
                !releaseTasks.containsKey(key) &&
                key !in releaseNoWork) {
              "E_DUPLICATE"
            }
      }
      admission = provider.prepareReleaseDownload(reactApplicationContext, input)
      val a = admission
      val transformed =
          org.json
              .JSONObject()
              .put("protocolVersion", 3)
              .put("requestId", request)
              .put("taskId", task)
              .put("moduleId", "host-release")
              .put("sessionId", a.sessionId)
              .put("url", a.url)
              .put("headers", org.json.JSONObject().put("Authorization", a.authorization))
              .put("expectedSize", a.size)
              .put("maxBytes", maxOf(1, a.size))
      val current = NetworkCurrentV3(a.identity, a.fence)
      performDownload(
          Arguments.makeNativeMap(jsonMap(transformed)),
          promise,
          FencedInput(emptyMap(), emptyMap(), "none", current),
          a,
          key)
      admission = null
    } catch (e: Exception) {
      admission?.work?.close()
      promise.reject("E_RELEASE_DOWNLOAD", "Controlled release download rejected")
    }
  }

  private fun jsonMap(value: org.json.JSONObject): Map<String, Any?> =
      value.keys().asSequence().associateWith { key ->
        val v = value.get(key)
        if (v is org.json.JSONObject) jsonMap(v)
        else if (v === org.json.JSONObject.NULL) null else v
      }

  @ReactMethod
  fun cancelAndDrainReleaseTaskV3(raw: ReadableMap, promise: Promise) {
    try {
      val input = org.json.JSONObject(raw.toHashMap())
      org.foundation.storage.FoundationResourceJsonV3.exact(
          input, setOf("protocolVersion", "runtimeToken", "taskId"))
      check(
          org.foundation.storage.FoundationResourceJsonV3.uint(input.get("protocolVersion")) == 3L)
      val token = input.getString("runtimeToken")
      val taskId = input.getString("taskId")
      val key = token + "\n" + taskId
      (configuration.sessionV3 as? NativeHttpReleaseProviderV3
              ?: error("E_RELEASE_HOST_UNAVAILABLE"))
          .checkReleaseRuntime(reactApplicationContext, token)
      val task = synchronized(lock) { releaseTasks[key] }
      val done = {
        promise.resolve(
            Arguments.makeNativeMap(
                mapOf("protocolVersion" to 3, "taskId" to taskId, "status" to "settled")))
      }
      if (task == null) {
        check(synchronized(lock) { key in releaseNoWork }) { "E_RELEASE_TASK_UNKNOWN" }
        done()
      } else {
        task.call?.cancel()
        finishRaw(task, "E_CANCELLED")
        val retirement = task.releaseTransferRetirement
        retirement?.revoke?.invoke()
        val settlement =
            if (retirement == null) task.physicalSettlement
            else
                java.util.concurrent.CompletableFuture.allOf(
                    task.physicalSettlement, retirement.settlement)
        settlement.whenComplete { _, error ->
          if (error == null) done()
          else promise.reject("E_RELEASE_DRAIN", "Physical release drain failed")
        }
      }
    } catch (e: Exception) {
      promise.reject("E_RELEASE_DRAIN", "Physical release drain unavailable")
    }
  }

  @ReactMethod
  fun download(input: ReadableMap, promise: Promise) = performDownload(input, promise, null)

  private fun performDownload(
      input: ReadableMap,
      promise: Promise,
      fenced: FencedInput?,
      release: NativeReleaseDownloadV3? = null,
      releaseKey: String? = null
  ) {
    var owned: Task? = null
    var unclaimedFlight: NetworkFlightV3? = null
    var job: NativeNetworkOwnerV3.TransferJob? = null
    try {
      if (fenced == null) requireLegacyInput(input)
      require(input.getDouble("protocolVersion") == if (fenced == null) 1.0 else 3.0) {
        "Unsupported protocol"
      }
      val id = text(input, "requestId")
      text(input, "taskId")
      val moduleId = text(input, "moduleId")
      if (moduleId == "host-release" && fenced?.currentV3 != null)
          require(release != null) { "E_RELEASE_ROLE" }
      val sessionId = text(input, "sessionId")
      val urlText = input.getString("url") ?: throw IllegalArgumentException("Missing URL")
      require(urlText.length <= 4096) { "URL too long" }
      val url = urlText.toHttpUrlOrNull() ?: throw IllegalArgumentException("Invalid URL")
      require(
          url.username.isEmpty() &&
              url.password.isEmpty() &&
              url.fragment == null &&
              (configuration.transportPolicy.allows(url))) {
            "URL not permitted"
          }
      val expected = input.getDouble("expectedSize")
      val maximum = input.getDouble("maxBytes")
      require(
          expected.isFinite() &&
              maximum.isFinite() &&
              expected >= 0 &&
              expected % 1 == 0.0 &&
              maximum >= 1 &&
              maximum % 1 == 0.0 &&
              maximum <= 512.0 * 1024 * 1024 &&
              expected <= maximum) {
            "Invalid download size"
          }
      if (fenced?.currentV3 != null) {
        job = ownerV3.newDownload(fenced.currentV3, moduleId, sessionId, expected.toLong())
        unclaimedFlight = job!!.flight
      } else unclaimedFlight = ownerV3.legacyFlight()
      val handle =
          if (fenced == null)
              input.getString("destinationHandle")
                  ?: throw IllegalArgumentException("Missing destination")
          else ""
      val destination = job?.destination ?: controlledFile(handle)
      val builder = Request.Builder().url(url).get()
      val headers = if (input.hasKey("headers")) input.getMap("headers") else null
      if (headers != null) {
        val keys = headers.keySetIterator()
        var count = 0
        while (keys.hasNextKey()) {
          require(++count <= 100) { "Too many headers" }
          val key = keys.nextKey()
          require(headers.getType(key) == ReadableType.String) { "Invalid header" }
          val value = headers.getString(key) ?: throw IllegalArgumentException("Invalid header")
          require(key.length <= 256 && value.length <= 8192) { "Header too long" }
          builder.header(key, value)
        }
      }
      val suffix =
          MessageDigest.getInstance("SHA-256")
              .digest(id.toByteArray())
              .joinToString("") { "%02x".format(it) }
              .take(32)
      val partial =
          job?.partial ?: File(destination.parentFile, destination.name + "." + suffix + ".partial")
      val dispatch: (String?) -> Unit = dispatch@{ authorization ->
        if (authorization != null) builder.header("Authorization", authorization)
        val call = client.newCall(builder.build())
        val candidate =
            Task(
                id,
                moduleId,
                sessionId,
                call,
                promise,
                maximum.toInt(),
                destination,
                partial,
                expected.toLong())
        candidate.currentV3 = fenced?.currentV3
        candidate.authentication = fenced?.authentication ?: "none"
        candidate.flight = unclaimedFlight
        candidate.transferV3 = job
        synchronized(lock) {
          if (closed) {
            promise.reject("E_DISPOSED", "Native module disposed")
            return@dispatch
          }
          if (tasks.containsKey(id) || retired.contains(id)) {
            promise.reject("E_DUPLICATE", "Duplicate request identifier")
            return@dispatch
          }
          if (tasks.size >= MAX_ACTIVE) {
            promise.reject("E_BUSY", "Too many active requests")
            return@dispatch
          }
          require(!destinations.contains(destination.absolutePath) && !destination.exists()) {
            "Destination is not fresh"
          }
          require(
              destination.parentFile?.mkdirs() == true ||
                  destination.parentFile?.isDirectory == true) {
                "Cannot create staging directory"
              }
          if (job == null) controlledFile(handle)
          require(
              !FoundationCommitAndroidFiles.isSymbolicLink(partial) && partial.createNewFile()) {
                "Partial already exists"
              }
          tasks[id] = candidate
          destinations.add(destination.absolutePath)
        }
        owned = candidate
        candidate.releaseWork = release?.work
        if (releaseKey != null) synchronized(lock) { releaseTasks[releaseKey] = candidate }
        candidate.releaseWork?.cancelWith(candidate) {
          candidate.call?.cancel()
          finishRaw(candidate, "E_CANCELLED")
        }
        candidate.releaseWork?.checkpoint()
        unclaimedFlight = null
        candidate.downloadOperation = "connect-response"
        enqueueOwned(
            candidate,
            call,
            object : Callback {
              override fun onFailure(call: Call, error: IOException) {
                val errno = (error.cause as? android.system.ErrnoException)?.errno
                val causeClass = error.cause?.javaClass?.simpleName ?: "none"
                val message =
                    "Native download operation=${candidate.downloadOperation} error=${error.javaClass.simpleName} causeClass=$causeClass" +
                        (if (errno == null) "" else " errno=$errno")
                val safe = IOException(message).apply { stackTrace = error.stackTrace }
                android.util.Log.e(NAME, message, safe)
                finish(
                    candidate,
                    if (call.isCanceled()) "E_CANCELLED"
                    else if (tlsFailure(error)) "E_TLS"
                    else if (error is SocketTimeoutException || error.message == "timeout")
                        "E_TIMEOUT"
                    else "E_CONNECTION",
                    errorMessage = message,
                    error = safe)
              }

              override fun onResponse(call: Call, response: Response) {
                response.use {
                  try {
                    if (candidate.finished.get()) return
                    if (it.code !in 200..299) {
                      finish(candidate, "E_HTTP")
                      return
                    }
                    val body = it.body ?: throw IOException("No download body")
                    if (body.contentLength() > candidate.maxBytes) {
                      finish(candidate, "E_RESPONSE_TOO_LARGE")
                      call.cancel()
                      return
                    }
                    val digest = MessageDigest.getInstance("SHA-256")
                    var count = 0L
                    candidate.downloadOperation = "open-partial"
                    FileOutputStream(partial, false).use { output ->
                      body.byteStream().use { stream ->
                        val buffer = ByteArray(65536)
                        while (!candidate.finished.get()) {
                          candidate.downloadOperation = "read-response"
                          val read = stream.read(buffer)
                          if (read < 0) break
                          count += read
                          if (count > candidate.maxBytes || count > candidate.expectedSize!!) {
                            finish(candidate, "E_RESPONSE_TOO_LARGE")
                            call.cancel()
                            return
                          }
                          candidate.downloadOperation = "write-partial"
                          output.write(buffer, 0, read)
                          digest.update(buffer, 0, read)
                          progress(candidate, "download", count, candidate.expectedSize!!)
                        }
                      }
                      if (candidate.finished.get()) return
                      candidate.downloadOperation = "sync-partial"
                      output.flush()
                      output.fd.sync()
                    }
                    if (count != candidate.expectedSize) {
                      finish(candidate, "E_SIZE")
                      return
                    }
                    val hash = digest.digest().joinToString("") { "%02x".format(it) }
                    if (release != null) check(hash == release.sha256) { "E_RELEASE_INVENTORY" }
                    candidate.releaseWork?.checkpoint()
                    progress(candidate, "download", count, candidate.expectedSize!!)
                    val publish: () -> Unit = publish@{
                      if (candidate.finished.get()) return@publish
                      candidate.downloadOperation = "validate-destination"
                      if (job == null) controlledFile(handle)
                      candidate.downloadOperation = "publish-rename-noreplace"
                      // Atomic no-overwrite publication on the same private filesystem.
                      FoundationFileTransactions.moveNoReplace(
                          partial.absolutePath, destination.absolutePath)
                      partial.delete()
                      val publishedHandle =
                          job?.let { ownerV3.publishDownload(it, count, hash).handle } ?: handle
                      if (candidate.releaseWork != null) {
                        val retirement =
                            ownerV3.captureTransferRetirement(
                                checkNotNull(candidate.currentV3), moduleId, publishedHandle)
                        candidate.releaseTransferRetirement = retirement
                        candidate.releaseWork?.retainTransfer(publishedHandle, retirement.revoke)
                      }
                      candidate.releaseWork?.checkpoint()
                      val result =
                          Arguments.createMap().apply {
                            putString("requestId", id)
                            putString("handle", publishedHandle)
                            putDouble("size", count.toDouble())
                            putString("sha256", hash)
                          }
                      finish(candidate, value = result)
                    }
                    if (fenced?.currentV3 != null)
                        ownerV3.withNetwork(fenced.currentV3, moduleId, fenced.authentication) {
                          synchronized(lock) { publish() }
                        }
                    else ownerV3.legacyTransaction { synchronized(lock) { publish() } }
                  } catch (error: Exception) {
                    val errno = (error.cause as? android.system.ErrnoException)?.errno
                    val atomicDetail =
                        error.message?.takeIf {
                          it.matches(Regex("Atomic no-replace rename [a-z-]+ errno=[0-9]+"))
                        }
                    val message =
                        "Native download operation=${candidate.downloadOperation} error=${error.javaClass.simpleName}" +
                            (if (errno == null) "" else " errno=$errno") +
                            (if (atomicDetail == null) "" else " detail=$atomicDetail")
                    val safe = IOException(message).apply { stackTrace = error.stackTrace }
                    android.util.Log.e(NAME, message, safe)
                    finish(
                        candidate,
                        if (call.isCanceled()) "E_CANCELLED" else "E_FILE",
                        errorMessage = message,
                        error = safe)
                  } finally {
                    partial.delete()
                  }
                }
              }
            })
      }
      if (fenced?.currentV3 != null)
          ownerV3.withNetwork(fenced.currentV3, moduleId, fenced.authentication) { dispatch(it) }
      else ownerV3.legacyTransaction { dispatch(null) }
    } catch (_: Exception) {
      if (owned != null) {
        finish(owned, "E_FILE")
        owned.call?.cancel()
      } else promise.reject("E_INVALID_REQUEST", "Invalid native download")
    } finally {
      if (unclaimedFlight != null)
          try {
            job?.let(ownerV3::discard)
          } finally {
            unclaimedFlight?.close()
          }
      if (owned == null && release != null) {
        release.work.close()
        if (releaseKey != null) synchronized(lock) { releaseNoWork.add(releaseKey) }
      }
    }
  }

  @ReactMethod
  fun addListener(eventName: String) {
    if (eventName != "FoundationNetworkProgress") return
    synchronized(lock) {
      if (!closed && progressListeners < Int.MAX_VALUE) progressListeners++
    }
  }

  @ReactMethod
  fun removeListeners(count: Double) {
    synchronized(lock) {
      // RN supplies a count without an event name. Invalid or excessive removal
      // conservatively disables optional events; it never creates a subscriber.
      progressListeners =
          if (!count.isFinite() ||
              count < 0 ||
              count % 1.0 != 0.0 ||
              count >= progressListeners.toDouble())
              0
          else progressListeners - count.toInt()
    }
  }

  private fun progress(task: Task, direction: String, transferred: Long, total: Long) {
    // This is only an optional event. Transport admission and publication keep
    // their independent fresh Current checks even when nobody observes progress.
    if (progressListeners == 0 || task.finished.get()) return
    val observedAt = android.os.SystemClock.elapsedRealtime()
    if (transferred != total && observedAt - task.lastProgress < 100) return
    val emit: () -> Unit = emit@{
      synchronized(lock) {
        if (progressListeners == 0 || task.finished.get()) return@emit
        val now = android.os.SystemClock.elapsedRealtime()
        if (transferred != total && now - task.lastProgress < 100) return@emit
        task.lastProgress = now
        val event =
            Arguments.createMap().apply {
              putString("requestId", task.id)
              putString("moduleId", task.moduleId)
              putString("sessionId", task.sessionId)
              putString("direction", direction)
              putDouble("transferredBytes", transferred.toDouble())
              putDouble("totalBytes", total.toDouble())
            }
        reactApplicationContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("FoundationNetworkProgress", event)
      }
    }
    try {
      task.currentV3?.let { ownerV3.withNetwork(it, task.moduleId, task.authentication) { emit() } }
          ?: ownerV3.legacyTransaction { emit() }
    } catch (_: Exception) {
      finishRaw(task, "E_SESSION_UNAVAILABLE")
      task.call?.cancel()
    }
  }

  @ReactMethod
  fun upload(input: ReadableMap, promise: Promise) = performUpload(input, promise, null)

  private fun performUpload(input: ReadableMap, promise: Promise, fenced: FencedInput?) {
    var owned: Task? = null
    var unclaimedFlight: NetworkFlightV3? = null
    var job: NativeNetworkOwnerV3.TransferJob? = null
    try {
      if (fenced == null) requireLegacyInput(input)
      require(input.getDouble("protocolVersion") == if (fenced == null) 1.0 else 3.0)
      val id = text(input, "requestId")
      text(input, "taskId")
      val moduleId = text(input, "moduleId")
      if (fenced?.currentV3 != null) require(moduleId != "host-release") { "E_RELEASE_ROLE" }
      val sessionId = text(input, "sessionId")
      val urlText = input.getString("url") ?: throw IllegalArgumentException()
      require(urlText.length <= 4096)
      val url = urlText.toHttpUrlOrNull() ?: throw IllegalArgumentException()
      require(
          url.username.isEmpty() &&
              url.password.isEmpty() &&
              url.fragment == null &&
              (configuration.transportPolicy.allows(url)))
      val method = input.getString("method") ?: "POST"
      require(method in setOf("POST", "PUT", "PATCH"))
      val sourceHandle = input.getString("sourceHandle") ?: throw IllegalArgumentException()
      val expected = input.getDouble("expectedSize")
      val maximum = input.getDouble("maxBytes")
      val responseLimit = input.getDouble("maxResponseBytes")
      require(
          expected.isFinite() &&
              maximum.isFinite() &&
              expected >= 0 &&
              expected % 1 == 0.0 &&
              maximum >= 1 &&
              maximum <= 512.0 * 1024 * 1024 &&
              maximum % 1 == 0.0 &&
              expected <= maximum)
      require(
          responseLimit.isFinite() &&
              responseLimit >= 1 &&
              responseLimit <= MAX_BYTES &&
              responseLimit % 1 == 0.0)
      val expectedHash = input.getString("expectedSha256") ?: ""
      require(expectedHash.matches(Regex("[a-f0-9]{64}")))
      val description = input.getMap("body") ?: throw IllegalArgumentException()
      val kind = description.getString("kind")
      require(kind == "raw" || kind == "multipart")
      val contentType = description.getString("contentType") ?: "application/octet-stream"
      require(
          contentType.length <= 128 &&
              contentType.matches(Regex("[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+")))
      val boundary = "foundation-" + java.util.UUID.randomUUID().toString()
      var prefix = ByteArray(0)
      var suffix = ByteArray(0)
      if (kind == "multipart") {
        val field = description.getString("fieldName") ?: ""
        val filename = description.getString("fileName") ?: ""
        val safe = Regex("[A-Za-z0-9_.-]{1,128}")
        require(field.matches(safe) && filename.matches(safe))
        val fields = description.getMap("fields") ?: throw IllegalArgumentException()
        val body = StringBuilder()
        val iterator = fields.keySetIterator()
        var count = 0
        var bytes = 0
        while (iterator.hasNextKey()) {
          val key = iterator.nextKey()
          require(++count <= 32 && key.matches(safe) && fields.getType(key) == ReadableType.String)
          val value = fields.getString(key) ?: ""
          bytes += value.toByteArray(Charsets.UTF_8).size
          require(bytes <= 65536)
          require(!value.contains(boundary))
          body.append(
              "--$boundary\r\nContent-Disposition: form-data; name=\"$key\"\r\n\r\n$value\r\n")
        }
        body.append(
            "--$boundary\r\nContent-Disposition: form-data; name=\"$field\"; filename=\"$filename\"\r\nContent-Type: $contentType\r\n\r\n")
        prefix = body.toString().toByteArray(Charsets.UTF_8)
        suffix = "\r\n--$boundary--\r\n".toByteArray(Charsets.UTF_8)
      }
      val builder = Request.Builder().url(url)
      val headers = input.getMap("headers") ?: throw IllegalArgumentException()
      val keys = headers.keySetIterator()
      var count = 0
      while (keys.hasNextKey()) {
        val key = keys.nextKey()
        require(++count <= 100 && headers.getType(key) == ReadableType.String)
        val value = headers.getString(key) ?: ""
        require(
            key.length <= 256 &&
                value.length <= 8192 &&
                key.lowercase(Locale.ROOT) !in
                    setOf("content-length", "transfer-encoding", "content-type"))
        builder.header(key, value)
      }
      if (fenced?.currentV3 != null) {
        job = ownerV3.newDownload(fenced.currentV3, moduleId, sessionId, expected.toLong(), true)
        unclaimedFlight = job!!.flight
      } else unclaimedFlight = ownerV3.legacyFlight()
      val source = if (fenced == null) controlledFile(sourceHandle) else null
      val candidate = Task(id, moduleId, sessionId, null, promise, responseLimit.toInt())
      candidate.currentV3 = fenced?.currentV3
      candidate.authentication = fenced?.authentication ?: "none"
      candidate.flight = unclaimedFlight
      candidate.transferV3 = job
      synchronized(lock) {
        if (closed) {
          promise.reject("E_DISPOSED", "Native module disposed")
          return
        }
        if (tasks.containsKey(id) || retired.contains(id)) {
          promise.reject("E_DUPLICATE", "Duplicate request identifier")
          return
        }
        if (tasks.size >= MAX_ACTIVE) {
          promise.reject("E_BUSY", "Too many active requests")
          return
        }
        tasks[id] = candidate
      }
      owned = candidate
      unclaimedFlight = null
      val uploadPrefix = prefix
      val uploadSuffix = suffix
      executeOwned(candidate) {
        var snapshot: File? = null
        try {
          if (candidate.finished.get()) return@executeOwned
          snapshot =
              if (job != null)
                  File(job!!.directory, "upload-${job!!.id}.body").also {
                    require(it.createNewFile())
                  }
              else {
                val dir =
                    File(reactApplicationContext.cacheDir, "foundation-uploads").apply { mkdirs() }
                require(!FoundationCommitAndroidFiles.isSymbolicLink(dir))
                File.createTempFile("upload-", ".body", dir)
              }
          synchronized(lock) {
            if (candidate.finished.get()) {
              snapshot.delete()
              return@executeOwned
            }
            candidate.uploadFile = snapshot
          }
          val digest = MessageDigest.getInstance("SHA-256")
          var size = 0L
          val stream =
              if (fenced?.currentV3 != null)
                  ownerV3.openTransfer(fenced.currentV3, moduleId, sourceHandle).first
              else FoundationCommitAndroidFiles.openRegularRead(checkNotNull(source))
          stream.use { inputStream ->
            FileOutputStream(snapshot).use { output ->
              output.write(uploadPrefix)
              val buffer = ByteArray(65536)
              while (true) {
                if (candidate.finished.get()) throw IOException("cancelled")
                val read = inputStream.read(buffer)
                if (read < 0) break
                if (read == 0) continue
                size += read
                require(size <= expected.toLong())
                digest.update(buffer, 0, read)
                output.write(buffer, 0, read)
              }
              output.write(uploadSuffix)
              output.fd.sync()
            }
          }
          val hash = digest.digest().joinToString("") { "%02x".format(it) }
          if (size != expected.toLong() || hash != expectedHash) {
            finish(candidate, "E_SIZE")
            return@executeOwned
          }
          candidate.uploadSize = size
          candidate.uploadHash = hash
          val file = snapshot
          val body =
              object : RequestBody() {
                override fun contentType() =
                    (if (kind == "multipart") "multipart/form-data; boundary=$boundary"
                        else contentType)
                        .toMediaTypeOrNull()

                override fun contentLength() = file.length()

                override fun isOneShot() = true

                override fun writeTo(sink: BufferedSink) {
                  file.inputStream().use { stream ->
                    val buffer = ByteArray(65536)
                    var sent = 0L
                    while (true) {
                      if (candidate.finished.get()) throw IOException("cancelled")
                      val read = stream.read(buffer)
                      if (read < 0) break
                      sink.write(buffer, 0, read)
                      sent += read
                      progress(candidate, "upload", sent, contentLength())
                    }
                  }
                }
              }
          val dispatch: (String?) -> Unit = dispatch@{ authorization ->
            if (authorization != null) builder.header("Authorization", authorization)
            val call = client.newCall(builder.method(method, body).build())
            synchronized(lock) {
              if (candidate.finished.get()) return@dispatch
              candidate.call = call
            }
            enqueueOwned(
                candidate,
                call,
                object : Callback {
                  override fun onFailure(call: Call, error: IOException) {
                    finish(
                        candidate,
                        if (call.isCanceled()) "E_CANCELLED"
                        else if (tlsFailure(error)) "E_TLS"
                        else if (error is SocketTimeoutException || error.message == "timeout")
                            "E_TIMEOUT"
                        else "E_CONNECTION")
                  }

                  override fun onResponse(call: Call, response: Response) {
                    response.use {
                      try {
                        val responseBody = it.body
                        if ((responseBody?.contentLength() ?: 0L) > candidate.maxBytes) {
                          finish(candidate, "E_RESPONSE_TOO_LARGE")
                          call.cancel()
                          return
                        }
                        val output = ByteArrayOutputStream()
                        responseBody?.byteStream()?.use { stream ->
                          val buffer = ByteArray(8192)
                          while (!candidate.finished.get()) {
                            val read = stream.read(buffer)
                            if (read < 0) break
                            if (output.size().toLong() + read > candidate.maxBytes) {
                              finish(candidate, "E_RESPONSE_TOO_LARGE")
                              call.cancel()
                              return
                            }
                            output.write(buffer, 0, read)
                          }
                        }
                        if (candidate.finished.get()) return
                        val decoded =
                            Charsets.UTF_8.newDecoder()
                                .onMalformedInput(CodingErrorAction.REPORT)
                                .onUnmappableCharacter(CodingErrorAction.REPORT)
                                .decode(ByteBuffer.wrap(output.toByteArray()))
                                .toString()
                        val result = Arguments.createMap()
                        result.putString("requestId", candidate.id)
                        result.putInt("status", it.code)
                        val resultHeaders = Arguments.createMap()
                        for (name in it.headers.names()) resultHeaders.putString(
                            name.lowercase(Locale.ROOT), it.headers.values(name).joinToString(", "))
                        result.putMap("headers", resultHeaders)
                        result.putString("bodyText", decoded)
                        result.putDouble("size", candidate.uploadSize.toDouble())
                        result.putString("sha256", candidate.uploadHash)
                        finish(candidate, value = result)
                      } catch (_: java.nio.charset.CharacterCodingException) {
                        finish(candidate, "E_DECODE")
                      } catch (_: Exception) {
                        finish(candidate, if (call.isCanceled()) "E_CANCELLED" else "E_CONNECTION")
                      }
                    }
                  }
                })
          }
          if (fenced?.currentV3 != null)
              ownerV3.withNetwork(fenced.currentV3, moduleId, fenced.authentication) {
                dispatch(it)
              }
          else ownerV3.legacyTransaction { dispatch(null) }
        } catch (_: Exception) {
          finish(candidate, if (candidate.finished.get()) "E_CANCELLED" else "E_FILE")
        } finally {
          if (candidate.finished.get()) snapshot?.delete()
        }
      }
    } catch (_: Exception) {
      if (owned != null) finish(owned, "E_INVALID_REQUEST")
      else promise.reject("E_INVALID_REQUEST", "Invalid native upload")
    } finally {
      if (unclaimedFlight != null)
          try {
            job?.let(ownerV3::discard)
          } finally {
            unclaimedFlight?.close()
          }
    }
  }

  /**
   * Called only by NativeDebug while the Session gate still pins retirement. Capture references
   * under the task lock; caller invokes after Session unlock.
   */
  fun captureDebugOwnerCancellation(moduleId: String, sessionId: String): () -> Unit = run {
    FoundationOwnedTaskSnapshot.capture(
        tasks.values.filter { it.moduleId == moduleId && it.sessionId == sessionId }) { task ->
          cancelTask(task)
          // Always target the captured Call object, including a physically late old
          // callback. Never re-query tasks by owner or request ID after gate release.
          task.call?.cancel()
        }
  }

  @ReactMethod
  fun cancel(input: ReadableMap, promise: Promise) {
    try {
      val id = text(input, "requestId")
      val moduleId = text(input, "moduleId")
      val sessionId = text(input, "sessionId")
      val task = synchronized(lock) { tasks[id] }
      if (task != null && (task.moduleId != moduleId || task.sessionId != sessionId)) {
        promise.reject("E_OWNER", "Task ownership mismatch")
        return
      }
      promise.resolve(task != null && cancelTask(task))
    } catch (_: Exception) {
      promise.reject("E_INVALID_REQUEST", "Invalid cancellation")
    }
  }

  @ReactMethod
  fun cancelScope(input: ReadableMap, promise: Promise) {
    try {
      val moduleId = text(input, "moduleId")
      val sessionId = text(input, "sessionId")
      val owned =
          synchronized(lock) {
            tasks.values.filter { it.moduleId == moduleId && it.sessionId == sessionId }
          }
      promise.resolve(owned.count { cancelTask(it) })
    } catch (_: Exception) {
      promise.reject("E_INVALID_REQUEST", "Invalid scope cancellation")
    }
  }

  override fun invalidate() {
    val active =
        synchronized(lock) {
          closed = true
          progressListeners = 0
          tasks.values.toList()
        }
    active.forEach { cancelTask(it) }
    client.dispatcher.executorService.shutdown()
    client.connectionPool.evictAll()
    uploads.shutdownNow().filterIsInstance<OwnedUpload>().forEach { it.abandon() }
    sourceCancels.shutdown()
    reactApplicationContext.removeActivityEventListener(pickerListener)
    instances.removeAll { it.get() == null || it.get() === this }
    super.invalidate()
  }
}
