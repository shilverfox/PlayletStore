package org.foundation.image

import org.foundation.storage.*

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import java.io.ByteArrayInputStream
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.widget.ImageView
import com.facebook.react.bridge.*
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import java.io.ByteArrayOutputStream
import java.io.File
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.SecretKey
import java.security.KeyStore
import org.json.JSONObject
import org.json.JSONArray
import android.system.Os
import android.system.OsConstants
import java.io.FileOutputStream
import java.lang.ref.WeakReference
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import okhttp3.CookieJar
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** Isolated image producer. No RN Image/Fresco, cookies, credentials storage or HTTP cache. */
@ReactModule(name = FoundationImageModule.NAME)
class FoundationImageModule(
    context: ReactApplicationContext,
    configuration: ImageHostConfiguration = ImageHostConfiguration()
) : ReactContextBaseJavaModule(context) {
  companion object {
    const val NAME = "FoundationImage"
  }

  private val store = FoundationImageStore.forContext(context, configuration)

  override fun getName() = NAME

  override fun getConstants(): MutableMap<String, Any> =
      mutableMapOf(
          "protocolVersion" to 1,
          "capabilities" to
              mapOf(
                  "durableIdentityCleanup" to 2,
                  "identityDiskBytesPerScope" to 67108864,
                  "identityCapacity" to 256,
                  "privateCache" to true,
                  "privateDiskCache" to true,
                  "publicDiskCache" to true,
                  "cancelPreload" to true,
                  "queryCache" to true,
                  "clearCache" to true,
                  "tokenView" to true,
                  "formats" to listOf("png", "jpeg"),
                  "animated" to false,
                  "svg" to false,
                  "maxEncodedBytes" to 8388608,
                  "maxDecodedPixels" to 4194304,
                  "maxOriginalPixels" to 33554432,
                  "maxActive" to 4,
                  "memoryBytes" to 33554432,
                  "diskBytes" to 67108864))

  @ReactMethod
  fun prepareIdentity(input: ReadableMap, promise: Promise) =
      store.identityOperation(input.toHashMap(), "prepare", promise)

  @ReactMethod
  fun selectIdentity(input: ReadableMap, promise: Promise) =
      store.identityOperation(input.toHashMap(), "select", promise)

  @ReactMethod
  fun cleanupIdentity(input: ReadableMap, promise: Promise) =
      store.identityOperation(input.toHashMap(), "cleanup", promise)

  @ReactMethod fun getAccount(promise: Promise) = store.getAccount(promise)

  @ReactMethod fun inspectCaches(promise: Promise) = store.inspectCaches(promise)

  @ReactMethod
  fun inspectToken(input: ReadableMap, promise: Promise) = store.inspectToken(input, promise)

  @ReactMethod
  fun setAccount(input: ReadableMap, promise: Promise) =
      store.setAccount(input.toHashMap(), promise)

  @ReactMethod
  fun load(input: ReadableMap, promise: Promise) = store.load(input.toHashMap(), promise)

  @ReactMethod
  fun cancel(input: ReadableMap, promise: Promise) = store.cancel(input.toHashMap(), promise)

  @ReactMethod
  fun query(input: ReadableMap, promise: Promise) = store.query(input.toHashMap(), promise)

  @ReactMethod
  fun clear(input: ReadableMap, promise: Promise) = store.clear(input.toHashMap(), promise)

  @ReactMethod
  fun release(input: ReadableMap, promise: Promise) = store.release(input.toHashMap(), promise)

  @ReactMethod
  fun getLifecycleCapabilitiesV3(input: ReadableMap, promise: Promise) =
      store.lifecycleBridgeV3("capabilities", input.toHashMap(), promise)

  @ReactMethod
  fun admitIdentityV3(input: ReadableMap, promise: Promise) =
      store.lifecycleBridgeV3("admit", input.toHashMap(), promise)

  @ReactMethod
  fun beginIdentityCleanupV3(input: ReadableMap, promise: Promise) =
      store.lifecycleBridgeV3("begin", input.toHashMap(), promise)

  @ReactMethod
  fun completeIdentityCleanupV3(input: ReadableMap, promise: Promise) =
      store.lifecycleBridgeV3("complete", input.toHashMap(), promise)

  @ReactMethod
  fun inspectRetiredIdentityV3(input: ReadableMap, promise: Promise) =
      store.lifecycleBridgeV3("inspect", input.toHashMap(), promise)

  @ReactMethod
  fun compactIdentityMetadataV3(input: ReadableMap, promise: Promise) =
      store.lifecycleBridgeV3("compact", input.toHashMap(), promise)

  override fun invalidate() {
    store.cancelOwner()
    super.invalidate()
  }
}

internal class FoundationImageStore(
    private val context: Context,
    private val configuration: ImageHostConfiguration
) {
  companion object {
    private var instance: FoundationImageStore? = null

    @Synchronized
    fun forContext(
        context: Context,
        configuration: ImageHostConfiguration? = null
    ): FoundationImageStore {
      val current = instance
      if (current != null) {
        if (configuration != null)
            require(
                current.configuration.installationProvider === configuration.installationProvider &&
                    current.configuration.transportPolicy === configuration.transportPolicy &&
                    current.configuration.sessionAuthorityV3 === configuration.sessionAuthorityV3) {
                  "E_IMAGE_HOST_CONFIGURATION"
                }
        return current
      }
      return FoundationImageStore(
              context.applicationContext, configuration ?: ImageHostConfiguration())
          .also { instance = it }
    }

    const val ENCODED = 8 * 1024 * 1024
    const val MEMORY = 32 * 1024 * 1024
    const val DISK = 64L * 1024 * 1024
  }

  private data class Spec(
      val id: String,
      val module: String,
      val session: String,
      val isPrivate: Boolean,
      val app: String,
      val environment: String,
      val account: String?,
      val generation: Long,
      val key: String,
      val kind: String,
      val value: String,
      val headers: Map<String, String>,
      val width: Int,
      val height: Int,
      val policy: String,
      val identity: Map<String, Any?>?,
      val leaseV3: FoundationImageDomainV3.Lease? = null
  )

  private data class Entry(
      val key: String,
      val bitmap: Bitmap,
      val isPrivate: Boolean,
      val generation: Long,
      val bytes: Int,
      val expires: Long,
      val cacheable: Boolean,
      val identityKey: String?,
      val identityV3: ResourceIdentityV3? = null
  )

  private data class Grant(val entry: Entry, val spec: Spec)

  private data class Task(
      val spec: Spec,
      val promise: Promise,
      @Volatile var call: Call? = null,
      @Volatile var cancelled: Boolean = false,
      @Volatile var job: Runnable? = null,
      @Volatile var noStore: Boolean = false
  )

  private val lock = Any()
  private val identities =
      FoundationImageIdentityLedger(context, configuration.installationProvider)
  private var selectedIdentity: Map<String, Any?>? = null
  private val main = Handler(Looper.getMainLooper())
  private val executor =
      ThreadPoolExecutor(2, 2, 0L, TimeUnit.MILLISECONDS, ArrayBlockingQueue<Runnable>(4))
  private val transport =
      OkHttpClient.Builder()
          .cache(null)
          .cookieJar(CookieJar.NO_COOKIES)
          .followRedirects(false)
          .followSslRedirects(false)
          .retryOnConnectionFailure(false)
          .connectTimeout(15, TimeUnit.SECONDS)
          .readTimeout(20, TimeUnit.SECONDS)
          .callTimeout(30, TimeUnit.SECONDS)
          .build()
  private val cache = LinkedHashMap<String, Entry>(16, .75f, true)
  private val grants = LinkedHashMap<String, Grant>()
  private val tasks = mutableMapOf<String, Task>()
  private val retired = LinkedHashSet<String>()
  private val views = mutableListOf<WeakReference<FoundationImageTokenView>>()
  private var app = "unconfigured"
  private var environment = "unconfigured"
  private var account: String? = null
  private var generation = 0L

  private val v3Workers = mutableSetOf<Task>()
  private val networkCallbacks = mutableSetOf<Task>()
  private val v3ViewBarriers = mutableSetOf<ResourceIdentityV3>()
  private val v3ViewFailed = mutableSetOf<ResourceIdentityV3>()
  private val v3ViewCompleted = mutableSetOf<ResourceIdentityV3>()
  private val domainV3: FoundationImageDomainV3? by lazy {
    configuration.sessionAuthorityV3?.let { authority ->
      FoundationImageDomainV3(
          context,
          requireNotNull(configuration.installationProvider),
          authority,
          lock,
          object : FoundationImageDomainV3.PhysicalResources {
            override fun retire(identity: ResourceIdentityV3) {
              for (task in
                  (v3Workers + tasks.values)
                      .filter { it.spec.leaseV3?.identity == identity }
                      .toSet()) {
                task.cancelled = true
                task.job?.let { if (executor.remove(it)) v3Workers.remove(task) }
                task.call?.cancel()
                finish(task, "E_IMAGE_CANCELLED")
              }
              cache.values.filter { it.identityV3 == identity }.toList().forEach { forget(it) }
              grants.entries.removeAll { it.value.spec.leaseV3?.identity == identity }
              if (identity !in v3ViewCompleted && v3ViewBarriers.add(identity))
                  main.post {
                    synchronized(lock) {
                      try {
                        views.removeAll { it.get() == null }
                        views.forEach { it.get()?.refresh() }
                        v3ViewBarriers.remove(identity)
                        v3ViewCompleted.add(identity)
                      } catch (_: Exception) {
                        v3ViewFailed.add(identity)
                      }
                    }
                  }
            }

            override fun restartRequired(identity: ResourceIdentityV3): Boolean =
                identity in v3ViewFailed

            override fun isSettled(identity: ResourceIdentityV3): Boolean =
                identity !in v3ViewBarriers &&
                    identity !in v3ViewFailed &&
                    tasks.values.none { it.spec.leaseV3?.identity == identity } &&
                    v3Workers.none { it.spec.leaseV3?.identity == identity } &&
                    grants.values.none { it.spec.leaseV3?.identity == identity } &&
                    cache.values.none { it.identityV3 == identity } &&
                    networkCallbacks.none { it.spec.leaseV3?.identity == identity }

            override fun remove(payload: JSONObject) {
              val dir = v3Directory(payload.getString("namespace"), false)
              if (!dir.exists()) return
              require(dir.isDirectory && !FoundationCommitAndroidFiles.isSymbolicLink(dir)) {
                "E_IMAGE_V3_PATH"
              }
              val files = requireNotNull(dir.listFiles())
              require(
                  files.all {
                    it.isFile &&
                        !FoundationCommitAndroidFiles.isSymbolicLink(it) &&
                        (it.name.matches(Regex("(?:(?:public|private)-)?[a-f0-9]{64}\\.img")) ||
                            it.name.matches(Regex("\\.incoming-[a-fA-F0-9-]{36}")))
                  }) {
                    "E_IMAGE_V3_INVENTORY"
                  }
              files.forEach { require(it.delete()) { "E_IMAGE_V3_DELETE" } }
              syncV3Directory(dir)
              require(dir.delete()) { "E_IMAGE_V3_DELETE" }
              syncV3Directory(requireNotNull(dir.parentFile))
            }

            override fun metadataPruned(identity: ResourceIdentityV3) {
              require(isSettled(identity)) { "E_IMAGE_V3_RESOURCE_PIN" }
              v3ViewCompleted.remove(identity)
              v3ViewFailed.remove(identity)
            }

            override fun <T> withLegacySnapshot(work: (JSONObject?) -> T): T =
                identities.exclusive {
                  for (name in
                      listOf("foundation-images-private-v1", "foundation-images-public-v1")) {
                    val old = File(context.cacheDir, name)
                    require(
                        !FoundationCommitAndroidFiles.isSymbolicLink(old) &&
                            (!old.exists() ||
                                old.walkTopDown().none {
                                  it.isFile || FoundationCommitAndroidFiles.isSymbolicLink(it)
                                })) {
                          "E_IMAGE_V3_MIGRATION_REQUIRED"
                        }
                  }
                  work(identities.snapshotForMigrationV3())
                }
          })
    }
  }

  private fun managedV3(): Boolean {
    if (configuration.sessionAuthorityV3 != null) return true
    return try {
      val root = File(context.noBackupFilesDir, "foundation-image-head-v3")
      val marker = File(context.noBackupFilesDir, "foundation-image-head-v3.anchor")
      if (FoundationCommitAndroidFiles.isSymbolicLink(root) ||
          FoundationCommitAndroidFiles.isSymbolicLink(marker) ||
          marker.exists() ||
          File(root, "head.json").exists() ||
          File(root, "commit.prepare").exists())
          true
      else {
        val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        keys.aliases().asSequence().any {
          it.startsWith("foundation.image.head.v3.${context.packageName}.") ||
              it.startsWith("foundation.commit.image.domain-head-v3.${context.packageName}.") ||
              it.startsWith("foundation.image.domain-head-v3.aes.${context.packageName}.")
        }
      }
    } catch (_: Exception) {
      true
    } // Failure to prove absence cannot reopen the old producer.
  }

  private fun syncV3Directory(dir: File) {
    val fd = Os.open(dir.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
    try {
      require(OsConstants.S_ISDIR(Os.fstat(fd).st_mode))
      Os.fsync(fd)
    } finally {
      Os.close(fd)
    }
  }

  private fun v3Directory(namespace: String, create: Boolean): File {
    val parts = namespace.split('/')
    if (parts.size == 2 && parts[0] == "image-v2" && parts[1].matches(Regex("[a-f0-9]{64}")))
        return File(
            File(context.noBackupFilesDir, "foundation-image-identities-v2"), "cache-" + parts[1])
    require(
        parts.size == 3 &&
            parts[0] == "image-v3" &&
            parts[1] in RESOURCE_ENVIRONMENTS_V3 &&
            parts[2].matches(Regex("[a-f0-9]{64}"))) {
          "E_IMAGE_V3_PATH"
        }
    var dir = File(context.noBackupFilesDir, "foundation-image-head-v3")
    require(dir.isDirectory && !FoundationCommitAndroidFiles.isSymbolicLink(dir)) {
      "E_IMAGE_V3_PATH"
    }
    for (part in listOf("resources") + parts) {
      val parent = dir
      dir = File(parent, part)
      require(!FoundationCommitAndroidFiles.isSymbolicLink(dir)) { "E_IMAGE_V3_PATH" }
      if (!dir.exists() && create) {
        require(dir.mkdir()) { "E_IMAGE_V3_IO" }
        syncV3Directory(parent)
      }
      require(!dir.exists() || dir.isDirectory) { "E_IMAGE_V3_PATH" }
    }
    return dir
  }

  private fun reserveV3Disk(directory: File) {
    val files = requireNotNull(directory.listFiles())
    require(
        files.all {
          it.isFile &&
              !FoundationCommitAndroidFiles.isSymbolicLink(it) &&
              (it.name.matches(Regex("(?:(?:public|private)-)?[a-f0-9]{64}\\.img")) ||
                  it.name.matches(Regex("\\.incoming-[a-fA-F0-9-]{36}")))
        }) {
          "E_IMAGE_V3_INVENTORY"
        }
    var bytes = files.sumOf { it.length() }
    for (file in
        files
            .filter { it.name.matches(Regex("(?:(?:public|private)-)?[a-f0-9]{64}\\.img")) }
            .sortedBy { it.lastModified() }) {
      if (bytes + ENCODED <= DISK) break
      val size = file.length()
      require(file.delete()) { "E_IMAGE_V3_DELETE" }
      bytes -= size
    }
    require(bytes + ENCODED <= DISK) { "E_IMAGE_V3_CAPACITY" }
    syncV3Directory(directory)
  }

  internal fun lifecycleOwnerV3(): FoundationImageDomainV3 =
      requireNotNull(domainV3) { "E_IMAGE_V3_UNSUPPORTED" }

  private fun toNativeJson(value: Any?): Any? =
      when (value) {
        null,
        JSONObject.NULL -> null
        is JSONObject -> value.keys().asSequence().associateWith { toNativeJson(value.get(it)) }
        is JSONArray -> (0 until value.length()).map { toNativeJson(value.get(it)) }
        is Number -> value.toDouble()
        else -> value
      }

  fun lifecycleBridgeV3(operation: String, input: Map<String, Any?>, promise: Promise) {
    try {
      val owner = lifecycleOwnerV3()
      val request = JSONObject(input)
      require(FoundationResourceJsonV3.uint(request.get("protocolVersion")) == 3L) {
        "E_IMAGE_V3_REQUEST"
      }
      val body: JSONObject =
          when (operation) {
            "capabilities" -> {
              FoundationResourceJsonV3.exact(request, setOf("protocolVersion"))
              JSONObject()
                  .put("protocolVersion", 3)
                  .put("domain", "image")
                  .put("coverageRetirement", 1)
                  .put("recoverableCommit", 1)
                  .put("nativeProducerGate", true)
            }
            "admit" -> {
              require(request.get("domain") == "image") { "E_IMAGE_V3_REQUEST" }
              val result =
                  if (request.get("target") == "current") {
                    FoundationResourceJsonV3.exact(
                        request, setOf("protocolVersion", "domain", "target", "current"))
                    val (identity, fence) = owner.currentRequest(request.getJSONObject("current"))
                    owner.admitCurrent(identity, fence)
                  } else {
                    require(request.get("target") == "candidate") { "E_IMAGE_V3_REQUEST" }
                    FoundationResourceJsonV3.exact(
                        request, setOf("protocolVersion", "domain", "target", "candidate"))
                    val candidate = request.getJSONObject("candidate")
                    FoundationResourceJsonV3.exact(
                        candidate,
                        setOf("protocolVersion", "identity", "currentFence", "transitionTicket"))
                    require(FoundationResourceJsonV3.uint(candidate.get("protocolVersion")) == 3L) {
                      "E_IMAGE_V3_REQUEST"
                    }
                    owner.admitCandidate(
                        FoundationResourceJsonV3.identity(candidate.getJSONObject("identity")),
                        FoundationResourceJsonV3.fence(candidate.getJSONObject("currentFence")),
                        FoundationResourceJsonV3.string(candidate.get("transitionTicket")))
                  }
              result.put("status", "admitted")
            }
            "begin",
            "complete" -> {
              FoundationResourceJsonV3.exact(
                  request,
                  setOf(
                      "protocolVersion",
                      "domain",
                      "previousIdentity",
                      "currentFence",
                      "cleanupTicket"))
              require(request.get("domain") == "image") { "E_IMAGE_V3_REQUEST" }
              val identity =
                  FoundationResourceJsonV3.identity(request.getJSONObject("previousIdentity"))
              val fence = FoundationResourceJsonV3.fence(request.getJSONObject("currentFence"))
              val ticket = FoundationResourceJsonV3.string(request.get("cleanupTicket"))
              val result =
                  if (operation == "begin") owner.beginCleanup(identity, fence, ticket)
                  else owner.completeCleanup(identity, fence, ticket)
              if (result.getString("status") != "completed") result.put("basis", JSONObject.NULL)
              result
            }
            "inspect" -> {
              FoundationResourceJsonV3.exact(
                  request, setOf("protocolVersion", "domain", "fence", "generation"))
              require(request.get("domain") == "image") { "E_IMAGE_V3_REQUEST" }
              owner.inspectRetired(
                  FoundationResourceJsonV3.fence(request.getJSONObject("fence")),
                  FoundationResourceJsonV3.uint(request.get("generation")))
            }
            "compact" -> {
              FoundationResourceJsonV3.exact(request, setOf("protocolVersion", "domain", "fence"))
              require(request.get("domain") == "image") { "E_IMAGE_V3_REQUEST" }
              owner.compact(FoundationResourceJsonV3.fence(request.getJSONObject("fence")))
            }
            else -> error("E_IMAGE_V3_REQUEST")
          }
      for (key in request.keys()) if (!body.has(key)) body.put(key, request.get(key))
      @Suppress("UNCHECKED_CAST")
      promise.resolve(Arguments.makeNativeMap(toNativeJson(body) as Map<String, Any?>))
    } catch (error: Exception) {
      promise.reject(
          error.message?.takeIf { it.matches(Regex("E_[A-Z0-9_]+")) } ?: "E_IMAGE_V3_UNAVAILABLE",
          "Image V3 operation unavailable")
    }
  }

  private fun parseSpec(input: Map<String, Any?>, task: Boolean): Spec =
      synchronized(lock) {
        if (configuration.sessionAuthorityV3 == null) return@synchronized spec(input, task)
        require((input["protocolVersion"] as? Number)?.toDouble() == 3.0) { "E_IMAGE_V3_REQUIRED" }
        val required =
            setOf(
                "protocolVersion",
                "current",
                "moduleId",
                "sessionId",
                "source",
                "privacy",
                "width",
                "height") + if (task) setOf("requestId") else emptySet()
        require(
            input.keys.containsAll(required) &&
                (input.keys - required).all { it == "cachePolicy" }) {
              "E_IMAGE_V3_REQUEST"
            }
        val json = JSONObject(input)
        val owner = requireNotNull(domainV3)
        val (identity, fence) = owner.currentRequest(json.getJSONObject("current"))
        require(FoundationResourceJsonV3.uint(json.get("protocolVersion")) == 3L) {
          "E_IMAGE_V3_REQUEST"
        }
        val width = FoundationResourceJsonV3.uint(json.get("width"))
        val height = FoundationResourceJsonV3.uint(json.get("height"))
        require(width in 1..2048 && height in 1..2048 && width * height <= 4194304) {
          "E_IMAGE_V3_REQUEST"
        }
        val source = json.getJSONObject("source")
        val kind = source.getString("kind")
        val sourceRequired =
            when (kind) {
              "remote" -> setOf("kind", "uri")
              "file" -> setOf("kind", "handle")
              "asset" -> setOf("kind", "name")
              else -> error("E_IMAGE_V3_REQUEST")
            }
        require(
            source.keys().asSequence().toSet().containsAll(sourceRequired) &&
                (source.keys().asSequence().toSet() - sourceRequired).all {
                  kind == "remote" && it in setOf("headers", "authorizationIdentity")
                }) {
              "E_IMAGE_V3_REQUEST"
            }
        if (source.has("headers")) {
          val headers = source.getJSONObject("headers")
          val keys = headers.keys().asSequence().toList()
          require(
              keys.size <= 32 &&
                  keys.map { it.lowercase() }.distinct().size == keys.size &&
                  keys.all { headers.get(it) is String }) {
                "E_IMAGE_V3_REQUEST"
              }
        }
        var validated: Spec? = null
        owner.withCurrent(
            identity,
            fence,
            text(input, "moduleId"),
            validate = { lease -> validated = spec(input, task, lease) }) {
              requireNotNull(validated)
            }
      }

  init {
    if (!managedV3())
        for (name in listOf("foundation-images-private-v1", "foundation-images-public-v1")) {
          val root = File(context.cacheDir, name)
          if (root.exists() && !FoundationCommitAndroidFiles.isSymbolicLink(root))
              root
                  .walkTopDown()
                  .onEnter { !FoundationCommitAndroidFiles.isSymbolicLink(it) }
                  .filter {
                    it.isFile &&
                        !FoundationCommitAndroidFiles.isSymbolicLink(it) &&
                        it.name.matches(Regex("\\.incoming-[a-fA-F0-9-]{36}"))
                  }
                  .forEach { it.delete() }
        }
  }

  private fun text(input: Map<String, Any?>, key: String): String =
      (input[key] as? String)?.also {
        require(it.isNotEmpty() && it.length <= 256 && it.none { c -> c.code < 32 })
      } ?: throw IllegalArgumentException()

  private fun number(input: Map<String, Any?>, key: String): Long {
    val v = (input[key] as? Number)?.toDouble() ?: throw IllegalArgumentException()
    require(v.isFinite() && v >= 0 && v % 1 == 0.0 && v <= 9007199254740991.0)
    return v.toLong()
  }

  private fun hash(value: String) =
      MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") {
        "%02x".format(it)
      }

  private fun spec(
      input: Map<String, Any?>,
      task: Boolean = false,
      leaseV3: FoundationImageDomainV3.Lease? = null
  ): Spec {
    require((input["protocolVersion"] as? Number)?.toDouble() == if (leaseV3 == null) 1.0 else 3.0)
    require(!managedV3() || leaseV3 != null) { "E_IMAGE_V3_REQUIRED" }
    val module = text(input, "moduleId")
    val session = text(input, "sessionId")
    val id = if (task) text(input, "requestId") else "query"
    if (leaseV3 != null) {
      resourceModuleV3(module)
      resourceIdV3(session)
      if (task) resourceIdV3(id)
    }
    val privacy = text(input, "privacy")
    require(privacy in setOf("public", "private"))
    val isPrivate = privacy == "private"
    if (isPrivate && leaseV3 == null)
        verifiedInstallation(context, configuration.installationProvider)
    val a = leaseV3?.identity?.appId ?: text(input, "appId")
    val e = leaseV3?.identity?.environment ?: text(input, "environment")
    val acc = if (leaseV3 != null) leaseV3.identity.accountId else input["accountId"] as? String
    val gen = leaseV3?.identity?.generation ?: number(input, "accountGeneration")
    val width = number(input, "width").toInt()
    val height = number(input, "height").toInt()
    require(width in 1..2048 && height in 1..2048 && width.toLong() * height <= 4194304)
    val policy = input["cachePolicy"] as? String ?: "default"
    require(policy in setOf("default", "refresh", "cache-only", "memory-only"))
    @Suppress("UNCHECKED_CAST")
    val source = input["source"] as? Map<String, Any?> ?: throw IllegalArgumentException()
    val kind = text(source, "kind")
    val auth = source["authorizationIdentity"] as? String ?: ""
    @Suppress("UNCHECKED_CAST")
    val rawHeaders = source["headers"] as? Map<String, Any?> ?: emptyMap()
    require(rawHeaders.size <= 32)
    val headers =
        rawHeaders.entries
            .associate { (key, v) ->
              require(key.matches(Regex("[A-Za-z0-9-]{1,128}")))
              val value = v as? String ?: throw IllegalArgumentException()
              require(value.length <= 8192 && value.none { it.code < 32 || it.code == 127 })
              key.lowercase() to value
            }
            .toSortedMap()
    val value =
        when (kind) {
          "remote" -> {
            val raw = source["uri"] as? String ?: throw IllegalArgumentException()
            require(raw.length <= 4096 && raw.none { it.code <= 32 || it.code == 127 })
            val url = raw.toHttpUrlOrNull() ?: throw IllegalArgumentException()
            require(
                url.username.isEmpty() &&
                    url.password.isEmpty() &&
                    url.fragment == null &&
                    (configuration.transportPolicy.allows(url)))
            raw
          }
          "asset" ->
              text(source, "name").also {
                require(!isPrivate && it.matches(Regex("[A-Za-z0-9_-]{1,128}")))
              }
          "file" ->
              (source["handle"] as? String)?.also {
                require(!isPrivate && it.length <= 1024)
                controlledFile(it)
              } ?: throw IllegalArgumentException()
          else -> throw IllegalArgumentException()
        }
    if (isPrivate) {
      require(
          kind == "remote" && auth.isNotEmpty() && auth.length <= 256 && auth.none { it.code < 32 })
      synchronized(lock) {
        require(
            acc != null &&
                (leaseV3 != null ||
                    acc == account && a == app && e == environment && gen == generation))
      }
    } else
        require(
            auth.isEmpty() &&
                headers.keys.none { it in setOf("authorization", "cookie", "proxy-authorization") })
    // Hash secrets in memory only; persisted filename contains neither URL nor headers.
    val selected =
        synchronized(lock) { if (isPrivate && leaseV3 == null) selectedIdentity?.toMap() else null }
    if (isPrivate && leaseV3 == null) {
      require(if (selected != null) input["identity"] == selected else input["identity"] == null)
    }
    val key =
        hash(
            listOf(
                    leaseV3?.namespace ?: selected?.let { identities.key(it) } ?: "legacy",
                    a,
                    e,
                    if (isPrivate) acc else "public",
                    "scope-v1",
                    privacy,
                    auth,
                    value,
                    width,
                    height,
                    if (policy == "memory-only") "memory" else "default",
                    hash(headers.entries.joinToString("\n") { "${it.key}:${it.value}" }),
                    if (kind == "file") "$module/$session" else kind)
                .joinToString("\u0000"))
    return Spec(
        id,
        module,
        session,
        isPrivate,
        a,
        e,
        acc,
        gen,
        key,
        kind,
        value,
        headers,
        width,
        height,
        policy,
        selected,
        leaseV3)
  }

  private fun <T> publish(s: Spec, work: () -> T): T =
      synchronized(lock) {
        if (s.leaseV3 != null) requireNotNull(domainV3).withLease(s.leaseV3, work)
        else
            identities.exclusive {
              require(!managedV3()) { "E_IMAGE_V3_REQUIRED" }
              if (s.identity != null) require(identities.isPrepared(s.identity))
              work()
            }
      }

  private fun retireIdentity(identity: Map<String, Any?>) {
    val key = identities.key(identity)
    tasks.values
        .filter { it.spec.identity?.let { id -> identities.key(id) } == key }
        .toList()
        .forEach {
          it.cancelled = true
          it.job?.let { job -> if (executor.remove(job)) v3Workers.remove(it) }
          it.call?.cancel()
          finish(it, "E_IMAGE_CANCELLED")
        }
    cache.values.filter { it.identityKey == key }.toList().forEach { forget(it) }
    grants.entries.removeAll { it.value.spec.identity?.let { id -> identities.key(id) } == key }
    if (selectedIdentity == identity) {
      selectedIdentity = null
      account = null
      app = "unconfigured"
      environment = "unconfigured"
    }
    refreshViews()
  }

  fun identityOperation(input: Map<String, Any?>, operation: String, promise: Promise) {
    try {
      require(!managedV3()) { "E_IMAGE_V3_REQUIRED" }
      val identity = identities.validateInput(input)
      synchronized(lock) {
        identities.exclusive {
          when (operation) {
            "prepare" -> identities.prepare(identity)
            "select" -> {
              identities.select(identity)
              selectedIdentity?.takeIf { it != identity }?.let { retireIdentity(it) }
              selectedIdentity = identity
              app = identity["appId"] as String
              environment = identity["environment"] as String
              account = identity["accountId"] as String
              generation = (identity["generation"] as Number).toLong()
            }
            "cleanup" -> identities.cleanup(identity) { retireIdentity(identity) }
            else -> error("E_IMAGE_IDENTITY")
          }
          val receipt =
              Arguments.makeNativeMap(
                  mapOf(
                      "protocolVersion" to 2,
                      "identity" to identity,
                      "status" to if (operation == "cleanup") "completed" else "prepared"))
          if (operation == "cleanup")
              main.post {
                try {
                  synchronized(lock) { views.forEach { it.get()?.refresh() } }
                  promise.resolve(receipt)
                } catch (_: Exception) {
                  promise.reject("E_IMAGE_VIEW_CLEAR", "View clearing failed")
                }
              }
          else promise.resolve(receipt)
        }
      }
    } catch (error: Exception) {
      promise.reject(
          error.message?.takeIf { it.startsWith("E_IMAGE_") } ?: "E_IMAGE_IDENTITY",
          "Image identity operation failed")
    }
  }

  private fun current(s: Spec): Boolean =
      if (s.leaseV3 != null)
          try {
            requireNotNull(domainV3).withLease(s.leaseV3) { true }
          } catch (_: Exception) {
            false
          }
      else
          !s.isPrivate ||
              s.app == app &&
                  s.environment == environment &&
                  s.account != null &&
                  s.account == account &&
                  s.generation == generation &&
                  (if (s.identity == null) selectedIdentity == null
                  else selectedIdentity == s.identity && identities.isPrepared(s.identity))

  private fun controlledFile(handle: String): File {
    require(
        handle.startsWith("staging/") &&
            handle.split('/').all {
              it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]*")) && it != "." && it != ".."
            })
    val root = File(context.filesDir, "foundation")
    require(!FoundationCommitAndroidFiles.isSymbolicLink(root))
    var file = root
    handle.split('/').forEach {
      file = File(file, it)
      require(!FoundationCommitAndroidFiles.isSymbolicLink(file))
    }
    require(file.canonicalPath.startsWith(root.canonicalPath + File.separator))
    return file
  }

  private fun diskRoot(privateImage: Boolean = false): File =
      File(
              context.cacheDir,
              if (privateImage) "foundation-images-private-v1" else "foundation-images-public-v1")
          .also {
            it.mkdirs()
            require(!FoundationCommitAndroidFiles.isSymbolicLink(it))
          }

  private fun accountDisk(a: String, e: String, acc: String): File =
      File(diskRoot(true), hash("$a\u0000$e\u0000$acc")).also {
        require(!FoundationCommitAndroidFiles.isSymbolicLink(it))
      }

  private fun disk(s: Spec): File =
      synchronized(lock) {
        require(current(s))
        val parent =
            if (s.leaseV3 != null) v3Directory(s.leaseV3.namespace, true)
            else if (s.identity != null) identities.directory(s.identity)
            else if (s.isPrivate) accountDisk(s.app, s.environment, s.account!!) else diskRoot()
        parent.mkdirs()
        require(!FoundationCommitAndroidFiles.isSymbolicLink(parent))
        val filename =
            if (s.leaseV3 == null) "${s.key}.img"
            else "${if (s.isPrivate) "private" else "public"}-${s.key}.img"
        return File(parent, filename).also {
          require(!FoundationCommitAndroidFiles.isSymbolicLink(it))
        }
      }

  private fun trimDisk(privateImage: Boolean) {
    val root = diskRoot(privateImage)
    val directories =
        if (privateImage)
            root.listFiles()?.filter {
              it.name.matches(Regex("[a-f0-9]{64}")) &&
                  it.isDirectory &&
                  !FoundationCommitAndroidFiles.isSymbolicLink(it)
            } ?: emptyList()
        else listOf(root)
    val files =
        directories
            .flatMap { dir ->
              dir.listFiles()?.filter {
                it.name.matches(Regex("[a-f0-9]{64}\\.img")) &&
                    !FoundationCommitAndroidFiles.isSymbolicLink(it)
              } ?: emptyList()
            }
            .sortedBy { it.lastModified() }
    var size = files.sumOf { it.length() }
    for (file in files) {
      if (System.currentTimeMillis() - file.lastModified() >= 300000 || size > DISK) {
        val bytes = file.length()
        require(file.delete())
        size -= bytes
      }
    }
  }

  private fun forget(entry: Entry) {
    cache.remove(entry.key)
    grants.entries.removeAll { it.value.entry === entry }
    refreshViews()
  }

  private fun refreshViews() {
    main.post {
      synchronized(lock) {
        views.removeAll { it.get() == null }
        views.forEach { it.get()?.refresh() }
      }
    }
  }

  private fun finish(task: Task, code: String? = null, result: Any? = null) {
    synchronized(lock) {
      if (tasks[task.spec.id] !== task) return
      tasks.remove(task.spec.id)
      retired.add(task.spec.id)
      while (retired.size > 4096) retired.remove(retired.first())
    }
    if (code == null) task.promise.resolve(result)
    else task.promise.reject(code, "Controlled image request failed")
  }

  fun getAccount(promise: Promise) {
    synchronized(lock) {
      promise.resolve(
          Arguments.createMap().apply {
            putString("appId", app)
            putString("environment", environment)
            putString("accountId", account)
            putDouble("generation", generation.toDouble())
          })
    }
  }

  fun inspectToken(input: ReadableMap, promise: Promise) {
    promise.resolve(Arguments.createMap().apply { putBoolean("valid", bitmap(input) != null) })
  }

  fun inspectCaches(promise: Promise) {
    synchronized(lock) {
      fun files(priv: Boolean): List<File> {
        val root =
            File(
                context.cacheDir,
                if (priv) "foundation-images-private-v1" else "foundation-images-public-v1")
        if (!root.exists() || FoundationCommitAndroidFiles.isSymbolicLink(root)) return emptyList()
        return root
            .walkTopDown()
            .onEnter { !FoundationCommitAndroidFiles.isSymbolicLink(it) }
            .filter { it.isFile && !FoundationCommitAndroidFiles.isSymbolicLink(it) }
            .toList()
      }
      val privateFiles = files(true)
      val publicFiles = files(false)
      promise.resolve(
          Arguments.createMap().apply {
            putInt("privateFiles", privateFiles.size)
            putDouble("privateBytes", privateFiles.sumOf { it.length() }.toDouble())
            putInt("publicFiles", publicFiles.size)
            putDouble("publicBytes", publicFiles.sumOf { it.length() }.toDouble())
            putInt("memoryEntries", cache.size)
            putInt("memoryBytes", cache.values.sumOf { it.bytes })
            putInt("active", tasks.size)
            putInt("grants", grants.size)
            putInt(
                "leasedBytes",
                java.util.Collections.newSetFromMap(java.util.IdentityHashMap<Entry, Boolean>())
                    .apply { addAll(grants.values.map { it.entry }) }
                    .sumOf { it.bytes })
          })
    }
  }

  fun setAccount(input: Map<String, Any?>, promise: Promise) {
    if (managedV3()) {
      promise.reject("E_IMAGE_V3_REQUIRED", "Use native current image scope")
      return
    }
    var diskOK = true
    try {
      require(selectedIdentity == null)
      val a = text(input, "appId")
      val e = text(input, "environment")
      val acc = input["accountId"] as? String
      if (acc != null) text(input, "accountId")
      val gen = number(input, "generation")
      synchronized(lock) {
        require(
            gen >= generation &&
                (gen > generation || a == app && e == environment && acc == account))
        if (gen > generation) {
          account?.let {
            val dir = accountDisk(app, environment, it)
            if (dir.exists() && !dir.deleteRecursively()) diskOK = false
          }
          app = a
          environment = e
          account = acc
          generation = gen
          tasks.values
              .filter { it.spec.isPrivate }
              .toList()
              .forEach {
                it.cancelled = true
                it.job?.let { job -> if (executor.remove(job)) v3Workers.remove(it) }
                it.call?.cancel()
                finish(it, "E_IMAGE_CANCELLED")
              }
          cache.values.filter { it.isPrivate }.toList().forEach { forget(it) }
          grants.entries.removeAll { it.value.spec.isPrivate }
        }
      }
      main.post {
        synchronized(lock) { views.forEach { it.get()?.refresh() } }
        if (diskOK) promise.resolve(null)
        else promise.reject("E_IMAGE_CLEAR", "Account cache deletion failed")
      }
    } catch (_: Exception) {
      promise.reject("E_IMAGE_ACCOUNT_GENERATION", "Invalid account generation")
    }
  }

  fun load(input: Map<String, Any?>, promise: Promise) {
    val s: Spec
    try {
      s = parseSpec(input, true)
    } catch (error: Exception) {
      promise.reject(
          error.message?.takeIf { it.startsWith("E_IMAGE_V3_") || it.startsWith("E_RESOURCE_") }
              ?: "E_IMAGE_REQUEST",
          "Invalid controlled image request")
      return
    }
    val task = Task(s, promise)
    synchronized(lock) {
      if (tasks.containsKey(s.id) || retired.contains(s.id)) {
        promise.reject("E_IMAGE_DUPLICATE", "Duplicate request")
        return
      }
      if (tasks.size >= 4) {
        promise.reject("E_IMAGE_BUSY", "Image concurrency limit")
        return
      }
      tasks[s.id] = task
      if (s.leaseV3 != null) v3Workers.add(task)
    }
    val job = Runnable {
      val start = SystemClock.elapsedRealtime()
      try {
        if (task.cancelled || !synchronized(lock) { current(s) })
            throw ImageError("E_IMAGE_CANCELLED")
        var location = "memory"
        var entry: Entry? =
            publish(s) {
              cache[s.key]
                  ?.also {
                    if (it.expires <= SystemClock.elapsedRealtime()) {
                      forget(it)
                    }
                  }
                  ?.takeIf {
                    it.expires > SystemClock.elapsedRealtime() &&
                        it.cacheable &&
                        s.policy != "refresh"
                  }
            }
        if (entry == null) {
          var bytes: ByteArray? = null
          if (s.policy != "refresh" && s.policy != "memory-only") {
            publish(s) {
              val file = disk(s)
              if (file.exists() &&
                  file.length() in 1..ENCODED.toLong() &&
                  System.currentTimeMillis() - file.lastModified() < 300000) {
                bytes = file.readBytes()
                file.setLastModified(System.currentTimeMillis())
                location = "disk"
              }
            }
          }
          if (bytes == null) {
            if (s.policy == "cache-only") throw ImageError("E_IMAGE_CACHE_MISS")
            bytes = read(task)
            location = if (s.kind == "remote") "network" else "local"
          }
          if (task.cancelled) throw ImageError("E_IMAGE_CANCELLED")
          val encoded = bytes!!
          val bitmap = decode(encoded, s)
          entry =
              Entry(
                  s.key,
                  bitmap,
                  s.isPrivate,
                  s.generation,
                  bitmap.allocationByteCount,
                  SystemClock.elapsedRealtime() + 300000,
                  !task.noStore,
                  s.leaseV3?.namespace ?: s.identity?.let { identities.key(it) },
                  s.leaseV3?.identity)
          publish(s) {
            if (task.cancelled || !current(s)) throw ImageError("E_IMAGE_CANCELLED")
            cache[s.key]?.let { forget(it) }
            while (cache.values.sumOf { it.bytes } + entry!!.bytes > MEMORY &&
                cache.isNotEmpty()) forget(cache.values.first())
            cache[s.key] = entry!!
          }
          if (!task.noStore &&
              s.policy != "memory-only" &&
              location != "disk" &&
              s.kind == "remote")
              publish(s) {
                if (task.cancelled || !current(s)) throw ImageError("E_IMAGE_CANCELLED")
                val target = disk(s)
                if (s.leaseV3 != null) reserveV3Disk(requireNotNull(target.parentFile))
                val temp = File(target.parentFile, ".incoming-${UUID.randomUUID()}")
                s.leaseV3?.let { requireNotNull(domainV3).pinTemporary(it, temp.name, true) }
                try {
                  FileOutputStream(temp).use { out ->
                    val bounded =
                        object : java.io.FilterOutputStream(out) {
                          var count = 0

                          override fun write(b: ByteArray, offset: Int, length: Int) {
                            if (count + length > ENCODED) throw ImageError("E_IMAGE_TOO_LARGE")
                            out.write(b, offset, length)
                            count += length
                          }

                          override fun write(b: Int) {
                            if (++count > ENCODED) throw ImageError("E_IMAGE_TOO_LARGE")
                            out.write(b)
                          }
                        }
                    require(bitmap.compress(Bitmap.CompressFormat.PNG, 100, bounded))
                    out.fd.sync()
                  }
                  require(temp.renameTo(target))
                  if (s.leaseV3 != null) syncV3Directory(requireNotNull(target.parentFile))
                  if (s.leaseV3 == null) {
                    if (s.identity == null) trimDisk(s.isPrivate) else identities.trim(s.identity)
                  }
                } finally {
                  if (temp.exists()) require(temp.delete()) { "E_IMAGE_DISK" }
                  s.leaseV3?.let { lease ->
                    requireNotNull(domainV3).pinTemporary(lease, temp.name, false)
                  }
                }
              }
        }
        publish(s) {
          if (task.cancelled || !current(s)) throw ImageError("E_IMAGE_CANCELLED")
          while (grants.size >= 64) {
            grants.remove(grants.keys.first())
            refreshViews()
          }
          val token = UUID.randomUUID().toString()
          grants[token] = Grant(entry!!, s.copy(headers = emptyMap(), value = ""))
          val result =
              Arguments.createMap().apply {
                putString("token", token)
                putInt("width", entry!!.bitmap.width)
                putInt("height", entry!!.bitmap.height)
                putString("cache", location)
                putDouble("durationMs", (SystemClock.elapsedRealtime() - start).toDouble())
              }
          finish(task, result = result)
        }
      } catch (_: OutOfMemoryError) {
        finish(task, "E_IMAGE_TOO_LARGE")
      } catch (e: ImageError) {
        finish(task, e.code)
      } catch (error: Exception) {
        finish(
            task,
            if (task.cancelled) "E_IMAGE_CANCELLED"
            else
                error.message?.takeIf {
                  it.startsWith("E_IMAGE_V3_") || it.startsWith("E_RESOURCE_")
                } ?: "E_IMAGE_LOAD")
      } finally {
        synchronized(lock) { v3Workers.remove(task) }
      }
    }
    task.job = job
    try {
      executor.execute(job)
    } catch (_: RejectedExecutionException) {
      synchronized(lock) { v3Workers.remove(task) }
      finish(task, "E_IMAGE_BUSY")
    }
  }

  private class ImageError(val code: String) : Exception()

  private fun read(task: Task): ByteArray {
    val s = task.spec
    if (s.kind == "asset") {
      val id = context.resources.getIdentifier(s.value, "drawable", context.packageName)
      if (id == 0) throw ImageError("E_IMAGE_ASSET")
      return publish(s) { context.resources.openRawResource(id).use { bounded(it, task) } }
    }
    if (s.kind == "file")
        return publish(s) { controlledFile(s.value).inputStream().use { bounded(it, task) } }
    val builder = Request.Builder().url(s.value).header("Cache-Control", "no-store")
    s.headers.forEach { (key, value) -> builder.header(key, value) }
    val completion = CompletableFuture<ByteArray>()
    var call: Call? = null
    publish(s) {
      if (task.cancelled || !current(s)) throw ImageError("E_IMAGE_CANCELLED")
      val dispatch = transport.newCall(builder.build())
      call = dispatch
      task.call = dispatch
      synchronized(lock) { networkCallbacks.add(task) }
      try {
        dispatch.enqueue(
            object : Callback {
              override fun onFailure(call: Call, error: IOException) {
                try {
                  completion.completeExceptionally(error)
                } finally {
                  synchronized(lock) { networkCallbacks.remove(task) }
                }
              }

              override fun onResponse(call: Call, response: Response) {
                try {
                  response.use {
                    task.noStore =
                        response.headers.values("Cache-Control").any { value ->
                          value.split(',').any {
                            it.trim().substringBefore('=').equals("no-store", true)
                          }
                        }
                    if (task.noStore && s.policy != "memory-only")
                        publish(s) {
                          disk(s).let {
                            if (it.exists()) {
                              if (!it.delete()) throw ImageError("E_IMAGE_DISK")
                              if (s.leaseV3 != null) syncV3Directory(requireNotNull(it.parentFile))
                            }
                          }
                        }
                    if (response.code != 200) throw ImageError("E_IMAGE_HTTP")
                    val body = response.body ?: throw ImageError("E_IMAGE_LOAD")
                    if (body.contentLength() > ENCODED) throw ImageError("E_IMAGE_TOO_LARGE")
                    completion.complete(body.byteStream().use { bounded(it, task) })
                  }
                } catch (error: Exception) {
                  completion.completeExceptionally(error)
                } finally {
                  synchronized(lock) { networkCallbacks.remove(task) }
                }
              }
            })
      } catch (error: Exception) {
        synchronized(lock) { networkCallbacks.remove(task) }
        throw error
      }
    }
    try {
      return completion.get(31, TimeUnit.SECONDS)
    } catch (failure: ExecutionException) {
      val cause = failure.cause
      if (cause is ImageError) throw cause
      if (cause is Exception) throw cause
      throw failure
    } finally {
      if (!completion.isDone) {
        task.cancelled = true
        call?.cancel()
      }
    }
  }

  private fun bounded(stream: java.io.InputStream, task: Task): ByteArray {
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(16384)
    while (true) {
      if (task.cancelled) throw ImageError("E_IMAGE_CANCELLED")
      val count = stream.read(buffer)
      if (count < 0) break
      if (out.size() + count > ENCODED) throw ImageError("E_IMAGE_TOO_LARGE")
      out.write(buffer, 0, count)
    }
    return out.toByteArray()
  }

  private fun decode(bytes: ByteArray, s: Spec): Bitmap {
    require(
        bytes.size >= 8 &&
            (bytes
                .take(8)
                .toByteArray()
                .contentEquals(byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10)) ||
                bytes[0] == (-1).toByte() && bytes[1] == (-40).toByte()))
    if (bytes[0] == (-119).toByte()) {
      var offset = 8
      while (offset + 12 <= bytes.size) {
        val length =
            ((bytes[offset].toInt() and 255).toLong() shl 24) or
                ((bytes[offset + 1].toInt() and 255).toLong() shl 16) or
                ((bytes[offset + 2].toInt() and 255).toLong() shl 8) or
                (bytes[offset + 3].toInt() and 255).toLong()
        require(length <= ENCODED && offset.toLong() + length + 12 <= bytes.size)
        require(String(bytes, offset + 4, 4, Charsets.US_ASCII) != "acTL")
        offset += (length + 12).toInt()
      }
    }
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    require(
        options.outWidth > 0 &&
            options.outHeight > 0 &&
            options.outWidth <= 32768 &&
            options.outHeight <= 32768 &&
            options.outWidth.toLong() * options.outHeight <= 33554432)
    var sample = 1
    while ((options.outWidth + sample - 1) / sample > 2048 ||
        (options.outHeight + sample - 1) / sample > 2048 ||
        options.outWidth.toLong() / sample * (options.outHeight / sample) > 4194304 ||
        options.outWidth / sample > s.width * 2 &&
            options.outHeight / sample > s.height * 2) sample *= 2
    var bitmap =
        BitmapFactory.decodeByteArray(
            bytes,
            0,
            bytes.size,
            BitmapFactory.Options().apply {
              inSampleSize = sample
              inPreferredConfig = Bitmap.Config.ARGB_8888
            }) ?: throw ImageError("E_IMAGE_DECODE")
    require(bitmap.allocationByteCount <= 16 * 1024 * 1024)
    if (bytes[0] == (-1).toByte()) {
      val orientation =
          ExifInterface(ByteArrayInputStream(bytes))
              .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
      val matrix = Matrix()
      when (orientation) {
        ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
        ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
        ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
        ExifInterface.ORIENTATION_TRANSPOSE -> {
          matrix.postRotate(90f)
          matrix.postScale(-1f, 1f)
        }
        ExifInterface.ORIENTATION_TRANSVERSE -> {
          matrix.postRotate(270f)
          matrix.postScale(-1f, 1f)
        }
      }
      if (!matrix.isIdentity)
          bitmap = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    }
    return bitmap
  }

  fun cancel(input: Map<String, Any?>, promise: Promise) {
    try {
      val id = text(input, "requestId")
      val m = text(input, "moduleId")
      val s = text(input, "sessionId")
      synchronized(lock) {
        val task = tasks[id]
        if (task == null) {
          promise.resolve(false)
          return
        }
        require(task.spec.module == m && task.spec.session == s)
        task.cancelled = true
        task.job?.let { if (executor.remove(it)) v3Workers.remove(task) }
        task.call?.cancel()
        finish(task, "E_IMAGE_CANCELLED")
        promise.resolve(true)
      }
    } catch (_: Exception) {
      promise.reject("E_IMAGE_OWNER", "Invalid task owner")
    }
  }

  fun query(input: Map<String, Any?>, promise: Promise) {
    try {
      val s = parseSpec(input, false)
      val location =
          publish(s) {
            if (cache[s.key]?.let { it.cacheable && it.expires > SystemClock.elapsedRealtime() } ==
                true)
                "memory"
            else if (s.policy != "memory-only" &&
                disk(s).let {
                  it.isFile &&
                      it.length() in 1..ENCODED.toLong() &&
                      System.currentTimeMillis() - it.lastModified() < 300000
                })
                "disk"
            else "none"
          }
      promise.resolve(Arguments.createMap().apply { putString("cache", location) })
    } catch (_: Exception) {
      promise.reject("E_IMAGE_REQUEST", "Invalid cache query")
    }
  }

  private fun clearV3(input: Map<String, Any?>, promise: Promise) {
    try {
      val json = JSONObject(input)
      FoundationResourceJsonV3.exact(
          json, setOf("protocolVersion", "current", "moduleId", "sessionId", "scope"))
      require(FoundationResourceJsonV3.uint(json.get("protocolVersion")) == 3L) {
        "E_IMAGE_V3_REQUEST"
      }
      val owner = lifecycleOwnerV3()
      val (identity, fence) = owner.currentRequest(json.getJSONObject("current"))
      val privacy = json.getString("scope")
      require(privacy in setOf("account", "public")) { "E_IMAGE_V3_REQUEST" }
      val privateImage = privacy == "account"
      resourceIdV3(text(input, "sessionId"))
      owner.withCurrent(identity, fence, text(input, "moduleId")) { lease ->
        val affected =
            (v3Workers + tasks.values)
                .filter {
                  it.spec.leaseV3?.identity == identity && it.spec.isPrivate == privateImage
                }
                .toSet()
        for (task in affected) {
          task.cancelled = true
          task.job?.let { if (executor.remove(it)) v3Workers.remove(task) }
          task.call?.cancel()
          finish(task, "E_IMAGE_CANCELLED")
        }
        cache.values
            .filter { it.identityV3 == identity && it.isPrivate == privateImage }
            .toList()
            .forEach { forget(it) }
        grants.entries.removeAll {
          it.value.spec.leaseV3?.identity == identity && it.value.spec.isPrivate == privateImage
        }
        val dir = v3Directory(lease.namespace, false)
        if (dir.exists()) {
          require(dir.isDirectory && !FoundationCommitAndroidFiles.isSymbolicLink(dir)) {
            "E_IMAGE_V3_PATH"
          }
          val prefix = if (privateImage) "private-" else "public-"
          for (file in requireNotNull(dir.listFiles())) {
            require(!FoundationCommitAndroidFiles.isSymbolicLink(file) && file.isFile) {
              "E_IMAGE_V3_PATH"
            }
            if (file.name.matches(Regex(prefix + "[a-f0-9]{64}\\.img")) ||
                privateImage &&
                    lease.namespace.startsWith("image-v2/") &&
                    file.name.matches(Regex("[a-f0-9]{64}\\.img")))
                require(file.delete()) { "E_IMAGE_V3_DELETE" }
          }
          syncV3Directory(dir)
        }
      }
      main.post {
        try {
          synchronized(lock) { views.forEach { it.get()?.refresh() } }
          promise.resolve(null)
        } catch (_: Exception) {
          promise.reject("E_IMAGE_VIEW_CLEAR", "Image clearing unavailable")
        }
      }
    } catch (error: Exception) {
      promise.reject(
          error.message?.takeIf { it.matches(Regex("E_[A-Z0-9_]+")) } ?: "E_IMAGE_V3_UNAVAILABLE",
          "Image clearing unavailable")
    }
  }

  fun clear(input: Map<String, Any?>, promise: Promise) {
    if ((input["protocolVersion"] as? Number)?.toDouble() == 3.0) {
      clearV3(input, promise)
      return
    }
    if (managedV3()) {
      promise.reject("E_IMAGE_V3_REQUIRED", "Use native V3 cleanup")
      return
    }
    var diskOK = true
    try {
      val scope = text(input, "scope")
      require(scope in setOf("account", "public"))
      synchronized(lock) {
        if (scope == "account") require(selectedIdentity == null)
        if (scope == "account")
            require(
                text(input, "appId") == app &&
                    text(input, "environment") == environment &&
                    text(input, "accountId") == account &&
                    number(input, "accountGeneration") == generation)
        tasks.values
            .filter { it.spec.isPrivate == (scope == "account") }
            .toList()
            .forEach {
              it.cancelled = true
              it.job?.let { job -> if (executor.remove(job)) v3Workers.remove(it) }
              it.call?.cancel()
              finish(it, "E_IMAGE_CANCELLED")
            }
        cache.values.filter { it.isPrivate == (scope == "account") }.toList().forEach { forget(it) }
        grants.entries.removeAll { it.value.spec.isPrivate == (scope == "account") }
        if (scope == "account")
            account?.let {
              val dir = accountDisk(app, environment, it)
              if (dir.exists() && !dir.deleteRecursively()) diskOK = false
            }
        if (scope == "public")
            diskRoot().listFiles()?.forEach {
              if (it.name.matches(Regex("[a-f0-9]{64}\\.img")) || it.name.startsWith(".incoming-"))
                  if (!it.delete()) diskOK = false
            }
      }
      main.post {
        synchronized(lock) { views.forEach { it.get()?.refresh() } }
        if (diskOK) promise.resolve(null)
        else promise.reject("E_IMAGE_CLEAR", "Cache deletion failed")
      }
    } catch (_: Exception) {
      promise.reject("E_IMAGE_SCOPE", "Invalid cache scope")
    }
  }

  fun release(input: Map<String, Any?>, promise: Promise) {
    try {
      val token = text(input, "token")
      synchronized(lock) {
        val grant = grants[token]
        if (grant != null) {
          require(
              grant.spec.module == text(input, "moduleId") &&
                  grant.spec.session == text(input, "sessionId"))
          grants.remove(token)
          if (!grant.entry.cacheable && grants.values.none { it.entry === grant.entry })
              forget(grant.entry)
          refreshViews()
        }
      }
      promise.resolve(null)
    } catch (_: Exception) {
      promise.reject("E_IMAGE_OWNER", "Invalid token owner")
    }
  }

  private fun boundV3(input: Map<String, Any?>): Grant? {
    val grant = grants[text(input, "token")]?.takeIf { it.spec.leaseV3 != null } ?: return null
    val spec = grant.spec
    require(
        spec.module == text(input, "moduleId") &&
            spec.session == text(input, "sessionId") &&
            spec.app == input["appId"] &&
            spec.environment == input["environment"] &&
            spec.account == input["accountId"] &&
            spec.generation == number(input, "accountGeneration")) {
          "E_IMAGE_V3_BINDING"
        }
    return grant
  }

  fun render(view: FoundationImageTokenView, binding: ReadableMap?) {
    synchronized(lock) {
      try {
        val grant = binding?.toHashMap()?.let(::boundV3)
        if (grant != null) {
          // Actual native view mutation is inside the producer authority, not
          // after a bitmap has escaped the authenticated current transaction.
          requireNotNull(domainV3).withLease(requireNotNull(grant.spec.leaseV3)) {
            view.setImageBitmap(grant.entry.bitmap)
          }
        } else view.setImageBitmap(bitmap(binding))
      } catch (_: Exception) {
        view.setImageBitmap(null)
      }
    }
  }

  fun attach(view: FoundationImageTokenView) {
    synchronized(lock) { views.add(WeakReference(view)) }
  }

  fun bitmap(binding: ReadableMap?): Bitmap? {
    if (binding == null) return null
    return try {
      val input = binding.toHashMap()
      synchronized(lock) {
        val v3Grant = boundV3(input)
        if (v3Grant != null) {
          return@synchronized requireNotNull(domainV3).withLease(
              requireNotNull(v3Grant.spec.leaseV3)) {
                v3Grant.entry.bitmap
              }
        }
        if (managedV3()) return@synchronized null
        identities.exclusive {
          val grant = grants[text(input, "token")]
          if (grant == null) null
          else {
            val s = grant.spec
            if (s.module != text(input, "moduleId") ||
                s.session != text(input, "sessionId") ||
                !current(s) ||
                s.isPrivate &&
                    (s.app != input["appId"] ||
                        s.environment != input["environment"] ||
                        s.account != input["accountId"] ||
                        s.generation != number(input, "accountGeneration")))
                null
            else grant.entry.bitmap
          }
        }
      }
    } catch (_: Exception) {
      null
    }
  }

  fun cancelOwner() {
    synchronized(lock) {
      tasks.values.toList().forEach {
        it.cancelled = true
        it.job?.let { job -> if (executor.remove(job)) v3Workers.remove(it) }
        it.call?.cancel()
        finish(it, "E_IMAGE_CANCELLED")
      }
      grants.clear()
      cache.clear()
      app = "unconfigured"
      environment = "unconfigured"
      account = null
      generation = 0
      selectedIdentity = null
      refreshViews()
    }
  }
}

/** Native pages use this view and the same safe token binding as RN. */
class FoundationImageTokenView(context: Context, configuration: ImageHostConfiguration? = null) :
    androidx.appcompat.widget.AppCompatImageView(context) {
  private val store = FoundationImageStore.forContext(context, configuration)
  var binding: ReadableMap? = null
    set(value) {
      field = value
      refresh()
    }

  init {
    scaleType = ScaleType.CENTER_CROP
    store.attach(this)
  }

  fun refresh() {
    store.render(this, binding)
  }

  override fun onDetachedFromWindow() {
    setImageDrawable(null)
    super.onDetachedFromWindow()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    refresh()
  }
}

class FoundationImageViewManager(
    private val configuration: ImageHostConfiguration = ImageHostConfiguration()
) : SimpleViewManager<FoundationImageTokenView>() {
  override fun getName() = "FoundationImageView"

  override fun createViewInstance(context: ThemedReactContext) =
      FoundationImageTokenView(context, configuration)

  @ReactProp(name = "binding")
  fun binding(view: FoundationImageTokenView, value: ReadableMap?) {
    view.binding = value
    view.refresh()
  }

  @ReactProp(name = "resizeMode")
  fun resize(view: FoundationImageTokenView, value: String?) {
    view.scaleType =
        when (value) {
          "contain" -> ImageView.ScaleType.FIT_CENTER
          "stretch" -> ImageView.ScaleType.FIT_XY
          "center" -> ImageView.ScaleType.CENTER
          else -> ImageView.ScaleType.CENTER_CROP
        }
  }
}

/** Private installation-bound index. All callers take store monitor BEFORE OS lock. */
internal class FoundationImageIdentityLedger(
    private val context: Context,
    private val installationProvider: InstallationProvider?,
    private val headV3: Boolean = false
) {
  private val root =
      File(
          context.noBackupFilesDir,
          if (headV3) "foundation-image-head-v3" else "foundation-image-identities-v2")
  private val anchorName
    get() =
        if (headV3) "foundation-image-head-v3.anchor" else "foundation-image-identities-v2.anchor"

  private val activeName
    get() = if (headV3) "head.json" else "index.json"

  private val indexPurpose
    get() = if (headV3) "domain-head-v3" else "index-v3"

  private val depth = ThreadLocal.withInitial { 0 }
  private var selection: Map<String, Any?>? = null
  private val allowed = setOf("installation", "appId", "environment", "accountId", "generation")

  fun validateInput(input: Map<String, Any?>): Map<String, Any?> {
    require(
        input.keys == setOf("protocolVersion", "identity") &&
            (input["protocolVersion"] as? Number)?.toDouble() == 2.0) {
          "E_IMAGE_IDENTITY"
        }
    @Suppress("UNCHECKED_CAST")
    val identity = input["identity"] as? Map<String, Any?> ?: error("E_IMAGE_IDENTITY")
    validate(identity)
    return identity.toMap()
  }

  private fun validate(id: Map<String, Any?>) {
    require(id.keys == allowed) { "E_IMAGE_IDENTITY" }
    require(id["installation"] == hostInstallation() && id["appId"] == context.packageName) {
      "E_IMAGE_HOST_IDENTITY"
    }
    for (name in allowed - "generation") {
      val value = id[name] as? String ?: error("E_IMAGE_IDENTITY")
      require(
          value.isNotEmpty() &&
              value.length <= 256 &&
              value.trim() == value &&
              value.none { it.code < 32 || it.code == 127 }) {
            "E_IMAGE_IDENTITY"
          }
    }
    require(id["environment"] in setOf("development", "staging", "production")) {
      "E_IMAGE_IDENTITY"
    }
    val generation = (id["generation"] as? Number)?.toDouble() ?: error("E_IMAGE_IDENTITY")
    require(
        generation.isFinite() &&
            generation >= 1 &&
            generation <= 9007199254740991.0 &&
            generation % 1 == 0.0) {
          "E_IMAGE_IDENTITY"
        }
  }

  fun key(id: Map<String, Any?>): String {
    validate(id)
    return JSONArray(
            listOf(
                id["installation"],
                id["appId"],
                id["environment"],
                id["accountId"],
                (id["generation"] as Number).toLong()))
        .toString()
  }

  private fun digest(value: String) =
      MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)).joinToString(
          "") {
            "%02x".format(it)
          }

  fun <T> exclusive(work: () -> T): T {
    if (depth.get() > 0) return work()
    require(!FoundationCommitAndroidFiles.isSymbolicLink(root)) { "E_IMAGE_LEDGER_PATH" }
    require(root.exists() || root.mkdirs()) { "E_IMAGE_LEDGER_IO" }
    val lock = File(root, "index.lock")
    val fd =
        Os.open(
            lock.path, OsConstants.O_RDWR or OsConstants.O_CREAT or OsConstants.O_NOFOLLOW, 0x180)
    try {
      FileOutputStream(fd).use { stream ->
        val channel = stream.channel
        val deadline = SystemClock.elapsedRealtime() + 5000
        var held: java.nio.channels.FileLock? = null
        while (held == null) {
          held = channel.tryLock()
          if (held == null) {
            require(SystemClock.elapsedRealtime() < deadline) { "E_IMAGE_LOCK_TIMEOUT" }
            Thread.sleep(10)
          }
        }
        held.use {
          depth.set(1)
          try {
            return work()
          } finally {
            depth.set(0)
          }
        }
      }
    } finally {
      Os.close(fd)
    }
  }

  private fun syncDirectory() {
    val fd = Os.open(root.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
    try {
      Os.fsync(fd)
    } finally {
      Os.close(fd)
    }
  }

  private var expectedCipherHash: String? = null

  private fun hostInstallation(): String =
      if (headV3) verifiedInstallationV3(context, installationProvider)
      else verifiedInstallation(context, installationProvider)

  private fun aesAlias() =
      "foundation.image.${if (headV3) "domain-head-v3" else "identity.commit"}.aes.${context.packageName}.${hostInstallation()}"

  private fun aesKey(create: Boolean): SecretKey {
    val store = keys()
    val old = store.getKey(aesAlias(), null)
    if (old != null) return old as SecretKey
    require(create) { "E_IMAGE_LEDGER_AUTH" }
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        .apply {
          init(
              KeyGenParameterSpec.Builder(
                      aesAlias(), KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                  .setKeySize(256)
                  .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                  .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                  .setRandomizedEncryptionRequired(true)
                  .build())
        }
        .generateKey()
  }

  private fun aes(raw: ByteArray, encrypt: Boolean, purpose: String): ByteArray {
    val c = Cipher.getInstance("AES/GCM/NoPadding")
    if (encrypt) c.init(Cipher.ENCRYPT_MODE, aesKey(true))
    else {
      require(raw.size >= 29 && raw[0].toInt() == 3) { "E_IMAGE_LEDGER_AUTH" }
      c.init(Cipher.DECRYPT_MODE, aesKey(false), GCMParameterSpec(128, raw.copyOfRange(1, 13)))
    }
    c.updateAAD(
        (context.packageName + "\u0000" + hostInstallation() + "\u0000" + purpose).toByteArray(
            Charsets.UTF_8))
    return if (encrypt) {
      require(c.iv.size == 12)
      byteArrayOf(3) + c.iv + c.doFinal(raw)
    } else c.doFinal(raw.copyOfRange(13, raw.size))
  }

  private fun imageFloor(version: Long) =
      FoundationCommitFloor(
          version, digest((if (headV3) "image-domain-head-v3:" else "image-v2:") + version))

  private fun commitPrefix() =
      "foundation.commit.image.${if (headV3) "domain-head-v3." else ""}${context.packageName}.${hostInstallation()}."

  private fun commitAnchor(): FoundationCommitFloor? {
    val prefix = commitPrefix()
    val store = keys()
    val rows =
        store
            .aliases()
            .asSequence()
            .toList()
            .filter { it.startsWith(prefix) }
            .map { alias ->
              val m =
                  Regex("([1-9][0-9]{0,15})\\.([a-f0-9]{64})")
                      .matchEntire(alias.removePrefix(prefix)) ?: error("E_IMAGE_LEDGER_AUTH")
              val version = m.groupValues[1].toLong()
              require(version <= 9007199254740991L && store.getKey(alias, null) is SecretKey)
              FoundationCommitFloor(version, m.groupValues[2])
            }
    require(rows.map { it.version }.distinct().size == rows.size)
    return rows.maxByOrNull { it.version }
  }

  private fun marker() {
    val marker = File(root.parentFile, anchorName)
    require(!FoundationCommitAndroidFiles.isSymbolicLink(marker))
    if (!marker.exists()) {
      FileOutputStream(marker).use {
        it.write(byteArrayOf(1))
        it.fd.sync()
      }
      val fd = Os.open(root.parentFile!!.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
      try {
        Os.fsync(fd)
      } finally {
        Os.close(fd)
      }
    } else
        require(
            marker.isFile &&
                marker.length() == 1L &&
                marker.readBytes().contentEquals(byteArrayOf(1)))
  }

  private fun wal() =
      FoundationRecoverableCommit(
          root,
          activeName,
          "image",
          context.packageName,
          hostInstallation(),
          if (headV3) 1048576 else 262144,
          listOf("image", "commit"),
          object : FoundationCommitAnchors {
            override fun current(name: String) =
                when (name) {
                  "image" -> secureFloor().takeIf { it > 0 }?.let { imageFloor(it) }
                  "commit" -> commitAnchor()
                  else -> error("E_IMAGE_LEDGER_AUTH")
                }

            override fun advance(name: String, target: FoundationCommitFloor) {
              val alias =
                  if (name == "image") {
                    require(target == imageFloor(target.version))
                    aliasPrefix() + target.version
                  } else {
                    require(name == "commit")
                    commitPrefix() + target.version + "." + target.digest
                  }
              require(!keys().containsAlias(alias))
              KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore")
                  .apply {
                    init(
                        KeyGenParameterSpec.Builder(
                                alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                            .setDigests(KeyProperties.DIGEST_SHA256)
                            .build())
                  }
                  .generateKey()
            }

            override fun prune(name: String) {
              val prefix = if (name == "image") aliasPrefix() else commitPrefix()
              val keep =
                  if (name == "image") prefix + secureFloor()
                  else commitAnchor()?.let { prefix + it.version + "." + it.digest }
              val store = keys()
              store
                  .aliases()
                  .asSequence()
                  .toList()
                  .filter { it.startsWith(prefix) && it != keep }
                  .forEach { store.deleteEntry(it) }
            }
          },
          { aes(it, true, "prepare-v1") },
          { aes(it, false, "prepare-v1") },
          { dir ->
            val fd = Os.open(dir.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
            try {
              Os.fsync(fd)
            } finally {
              Os.close(fd)
            }
          },
          { candidate, floors ->
            val after = floors["image"] ?: error("E_IMAGE_LEDGER_AUTH")
            require(after == imageFloor(after.version))
            validatedDoc(decodeHeadDocument(candidate), after.version)
          },
          FoundationCommitAndroidFiles::isSymbolicLink,
          FoundationCommitAndroidFiles::replace,
          { marker() })

  private fun validatedDoc(doc: JSONObject, floor: Long): JSONArray =
      if (headV3) {
        FoundationImageDomainHeadV3.validate(doc, hostInstallation(), context.packageName)
        require(FoundationImageDomainHeadV3.uint(doc.get("revision")) == floor) {
          "E_IMAGE_V3_HEAD"
        }
        doc.getJSONArray("live")
      } else FoundationImageMetadataPolicy.image(doc, floor) { record -> key(identity(record)) }

  private fun decodeHeadDocument(raw: ByteArray): JSONObject {
    val plain = aes(raw, false, indexPurpose)
    return if (headV3) FoundationResourceJsonV3.parse(plain) as JSONObject
    else JSONObject(plain.toString(Charsets.UTF_8))
  }

  fun snapshotForMigrationV3(): JSONObject? = exclusive {
    require(!headV3)
    val file = File(root, "index.json")
    if (!file.exists()) {
      require(
          secureFloor() == 0L &&
              commitAnchor() == null &&
              !keys().containsAlias(aesAlias()) &&
              !File(root.parentFile, anchorName).exists() &&
              root.listFiles()!!.all { it.name == "index.lock" }) {
            "E_IMAGE_V3_MIGRATION_REQUIRED"
          }
      return@exclusive null
    }
    val records = records()
    val sourceDigest = requireNotNull(expectedCipherHash)
    val legacy = JSONArray()
    val mappedDirectories = mutableSetOf<String>()
    for (i in 0 until records.length()) {
      val row = records.getJSONObject(i)
      val identity = identity(row)
      val identityKey = key(identity)
      val directory = directory(identity)
      mappedDirectories.add(directory.name)
      require(
          !FoundationCommitAndroidFiles.isSymbolicLink(directory) &&
              (!directory.exists() || directory.isDirectory)) {
            "E_IMAGE_V3_MIGRATION_REQUIRED"
          }
      val files =
          if (directory.exists()) requireNotNull(directory.listFiles()).toList() else emptyList()
      require(
          files.all {
            it.isFile &&
                !FoundationCommitAndroidFiles.isSymbolicLink(it) &&
                (it.name.matches(Regex("[a-f0-9]{64}\\.img")) ||
                    it.name.matches(Regex("\\.incoming-[a-fA-F0-9-]{36}")))
          }) {
            "E_IMAGE_V3_MIGRATION_REQUIRED"
          }
      val namespace = "image-v2/" + digest(identityKey)
      val temp = files.filter { it.name.startsWith(".incoming-") }.map { namespace + "/" + it.name }
      require(temp.size <= 256) { "E_IMAGE_V3_CAPACITY" }
      val status =
          when (row.getString("status")) {
            "pending" -> "retiring"
            "completed" -> if (files.isEmpty()) "completed" else "retiring"
            else -> "prepared"
          }
      legacy.put(
          JSONObject()
              .put("identity", JSONObject(identity))
              .put("status", status)
              .put(
                  "payload",
                  JSONObject().put("namespace", namespace).put("temporaryFiles", JSONArray(temp)))
              .put("sourceVersion", 2)
              .put("sourceDigest", sourceDigest))
    }
    require(
        requireNotNull(root.listFiles())
            .filter { it.name.startsWith("cache-") }
            .all { it.name in mappedDirectories }) {
          "E_IMAGE_V3_MIGRATION_REQUIRED"
        }
    JSONObject()
        .put("legacy", legacy)
        .put(
            "references",
            JSONObject().put("selection", selection?.let { JSONObject(it) } ?: JSONObject.NULL))
  }

  fun readHeadV3(): JSONObject? {
    require(headV3 && depth.get() > 0) { "E_IMAGE_V3_LOCK" }
    val transaction = wal()
    transaction.recover()
    val file = File(root, activeName)
    val marker = File(root.parentFile, anchorName)
    if (!file.exists()) {
      require(
          secureFloor() == 0L &&
              commitAnchor() == null &&
              !keys().containsAlias(aesAlias()) &&
              !marker.exists() &&
              root.listFiles()!!.all { it.name == "index.lock" }) {
            "E_IMAGE_V3_HEAD_MISSING"
          }
      expectedCipherHash = null
      return null
    }
    require(
        !FoundationCommitAndroidFiles.isSymbolicLink(file) &&
            file.isFile &&
            file.length() in 1..1048576 &&
            marker.isFile &&
            !FoundationCommitAndroidFiles.isSymbolicLink(marker) &&
            marker.readBytes().contentEquals(byteArrayOf(1)) &&
            commitAnchor() != null &&
            secureFloor() > 0) {
          "E_IMAGE_V3_HEAD_MISSING"
        }
    val raw = file.readBytes()
    val doc = decodeHeadDocument(raw)
    validatedDoc(doc, secureFloor())
    expectedCipherHash = FoundationRecoverableCommit.hash(raw)
    return doc
  }

  fun writeHeadV3(head: JSONObject) {
    require(headV3 && depth.get() > 0) { "E_IMAGE_V3_LOCK" }
    val previous = readHeadV3()
    val expected =
        (previous?.let { FoundationImageDomainHeadV3.uint(it.get("revision")) } ?: 0L) + 1
    require(
        expected <= 9007199254740991L &&
            FoundationImageDomainHeadV3.uint(head.get("revision")) == expected) {
          "E_IMAGE_V3_REVISION"
        }
    validatedDoc(head, expected)
    val plain = FoundationResourceJsonV3.bytes(head, 1048576 - 29)
    require(plain.size <= 1048576 - 29) { "E_IMAGE_V3_CAPACITY" }
    val candidate = aes(plain, true, indexPurpose)
    require(candidate.size <= 1048576) { "E_IMAGE_V3_CAPACITY" }
    wal().commit(candidate, expectedCipherHash, mapOf("image" to imageFloor(expected)))
    expectedCipherHash = FoundationRecoverableCommit.hash(candidate)
  }

  private fun records(): JSONArray {
    require(depth.get() > 0)
    wal().recover()
    val marker = File(root.parentFile, anchorName)
    val file = File(root, "index.json")
    require(
        !FoundationCommitAndroidFiles.isSymbolicLink(marker) &&
            !FoundationCommitAndroidFiles.isSymbolicLink(file)) {
          "E_IMAGE_LEDGER_PATH"
        }
    if (!file.exists()) {
      require(
          secureFloor() == 0L &&
              commitAnchor() == null &&
              !keys().containsAlias(aesAlias()) &&
              !marker.exists() &&
              root.listFiles()!!.all { it.name == "index.lock" }) {
            "E_IMAGE_LEDGER_MISSING"
          }
      expectedCipherHash = null
      val empty = JSONArray()
      save(empty)
      return empty
    }
    require(
        marker.isFile &&
            marker.length() == 1L &&
            marker.readBytes().contentEquals(byteArrayOf(1)) &&
            file.length() in 1..262144) {
          "E_IMAGE_LEDGER_CORRUPT"
        }
    val raw = file.readBytes()
    val floor = secureFloor()
    require(floor > 0) { "E_IMAGE_LEDGER_AUTH" }
    val doc =
        if (raw[0].toInt() == 3) {
          require(commitAnchor() != null)
          JSONObject(aes(raw, false, "index-v3").toString(Charsets.UTF_8))
        } else {
          require(commitAnchor() == null) { "E_IMAGE_LEDGER_AUTH" }
          val envelope = JSONObject(raw.toString(Charsets.UTF_8))
          require(envelope.keys().asSequence().toSet() == setOf("body", "mac"))
          val body = envelope.getString("body")
          require(
              MessageDigest.isEqual(
                  envelope.getString("mac").toByteArray(), mac(body, floor).toByteArray())) {
                "E_IMAGE_LEDGER_AUTH"
              }
          JSONObject(body)
        }
    val records = validatedDoc(doc, floor)
    selection =
        if (doc.isNull("selection")) null
        else identity(JSONObject().put("identity", doc.getJSONObject("selection")))
    expectedCipherHash = FoundationRecoverableCommit.hash(raw)
    return records
  }

  private fun identity(record: JSONObject): Map<String, Any?> {
    val objectId = record.getJSONObject("identity")
    val map = objectId.keys().asSequence().associateWith { objectId.get(it) }
    validate(map)
    return map
  }

  private fun save(records: JSONArray) {
    val transaction = wal()
    transaction.recover()
    val previous = secureFloor()
    require(previous < 9007199254740991L) { "E_IMAGE_LEDGER_CAPACITY" }
    val next = previous + 1
    if (commitAnchor() == null) {
      val old = File(root, "index.json")
      if (old.exists()) {
        require(
            !FoundationCommitAndroidFiles.isSymbolicLink(old) &&
                old.isFile &&
                old.length() in 1..262144)
        val envelope = JSONObject(old.readText())
        require(envelope.keys().asSequence().toSet() == setOf("body", "mac"))
        val body = envelope.getString("body")
        require(
            previous > 0 &&
                MessageDigest.isEqual(
                    envelope.getString("mac").toByteArray(), mac(body, previous).toByteArray())) {
              "E_IMAGE_LEDGER_AUTH"
            }
        validatedDoc(JSONObject(body), previous)
      } else require(previous == 0L) { "E_IMAGE_LEDGER_MISSING" }
    }
    val doc =
        JSONObject()
            .put("formatVersion", 2)
            .put("revision", next)
            .put("selection", selection?.let { JSONObject(it) } ?: JSONObject.NULL)
            .put("records", records)
    validatedDoc(doc, next)
    val body = doc.toString().toByteArray(Charsets.UTF_8)
    require(body.size <= 250000) { "E_IMAGE_LEDGER_CAPACITY" }
    val candidate = aes(body, true, "index-v3")
    transaction.commit(candidate, expectedCipherHash, mapOf("image" to imageFloor(next)))
    expectedCipherHash = FoundationRecoverableCommit.hash(candidate)
  }

  private fun keys() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  private fun aliasPrefix() =
      "foundation.image.${if (headV3) "head.v3" else "identity.v2"}.${context.packageName}."

  private fun secureFloor(): Long {
    val store = keys()
    val values =
        store
            .aliases()
            .asSequence()
            .toList()
            .filter { it.startsWith(aliasPrefix()) }
            .map { alias ->
              val suffix = alias.removePrefix(aliasPrefix())
              require(suffix.matches(Regex("[1-9][0-9]{0,15}"))) { "E_IMAGE_LEDGER_AUTH" }
              suffix.toLong().also { v ->
                require(v <= 9007199254740991L && store.getKey(alias, null) is SecretKey) {
                  "E_IMAGE_LEDGER_AUTH"
                }
              }
            }
    return values.maxOrNull() ?: 0L
  }

  private fun mac(body: String, version: Long): String {
    val key =
        keys().getKey(aliasPrefix() + version, null) as? SecretKey ?: error("E_IMAGE_LEDGER_AUTH")
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(key)
    return mac.doFinal((context.packageName + "\u0000" + body).toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }
  }

  fun select(id: Map<String, Any?>) {
    val all = records()
    require(
        (0 until all.length()).any {
          key(identity(all.getJSONObject(it))) == key(id) &&
              all.getJSONObject(it).getString("status") == "prepared"
        }) {
          "E_IMAGE_IDENTITY_RETIRED"
        }
    val old = selection
    if (old != null) {
      val prior = (old["generation"] as Number).toLong()
      val next = (id["generation"] as Number).toLong()
      require(next > prior || next == prior && key(old) == key(id)) { "E_IMAGE_IDENTITY_STALE" }
      if (key(old) == key(id)) return
    }
    selection = id
    save(all)
  }

  fun isPrepared(id: Map<String, Any?>): Boolean = exclusive {
    val all = records()
    selection?.let { key(it) == key(id) } == true &&
        (0 until all.length()).any {
          key(identity(all.getJSONObject(it))) == key(id) &&
              all.getJSONObject(it).getString("status") == "prepared"
        }
  }

  fun prepare(id: Map<String, Any?>) {
    val all = records()
    val existing =
        (0 until all.length()).map { all.getJSONObject(it) }.find { key(identity(it)) == key(id) }
    if (existing != null) {
      require(existing.getString("status") == "prepared") { "E_IMAGE_IDENTITY_RETIRED" }
      return
    }
    require(all.length() < 256) { "E_IMAGE_LEDGER_CAPACITY" }
    all.put(JSONObject().put("identity", JSONObject(id)).put("status", "prepared"))
    save(all)
  }

  fun directory(id: Map<String, Any?>): File {
    val dir = File(root, "cache-${digest(key(id))}")
    require(!FoundationCommitAndroidFiles.isSymbolicLink(dir)) { "E_IMAGE_LEDGER_PATH" }
    return dir
  }

  fun cleanup(id: Map<String, Any?>, retire: () -> Unit) {
    val all = records()
    val record =
        (0 until all.length()).map { all.getJSONObject(it) }.find { key(identity(it)) == key(id) }
            ?: error("E_IMAGE_IDENTITY_MIGRATION_REQUIRED")
    if (record.getString("status") == "prepared") {
      record.put("status", "pending")
      save(all)
    }
    retire()
    if (record.getString("status") != "completed") {
      val dir = directory(id)
      if (dir.exists()) {
        require(dir.walkTopDown().all { !FoundationCommitAndroidFiles.isSymbolicLink(it) }) {
          "E_IMAGE_LEDGER_PATH"
        }
        require(dir.deleteRecursively()) { "E_IMAGE_CLEAR" }
        syncDirectory()
      }
      record.put("status", "completed")
      save(all)
    }
  }

  fun trim(id: Map<String, Any?>) {
    val dir = directory(id)
    val files =
        dir.listFiles()
            ?.filter {
              it.name.matches(Regex("[a-f0-9]{64}\\.img")) &&
                  !FoundationCommitAndroidFiles.isSymbolicLink(it)
            }
            ?.sortedBy { it.lastModified() } ?: return
    var bytes = files.sumOf { it.length() }
    for (file in files) if (bytes > 64L * 1024 * 1024 ||
        System.currentTimeMillis() - file.lastModified() > 300000) {
      val size = file.length()
      require(file.delete())
      bytes -= size
    }
  }
}
