package org.foundation.files

import org.foundation.storage.*

import android.util.Base64
import com.facebook.react.bridge.*
import com.facebook.react.ReactPackage
import com.facebook.react.uimanager.ViewManager
import java.io.File
import java.util.concurrent.Executors
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import android.system.Os
import android.system.OsConstants
import java.util.UUID
import java.io.RandomAccessFile
import java.nio.channels.FileLock
import java.nio.channels.OverlappingFileLockException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

class FoundationFilesModule
@JvmOverloads
constructor(
    context: ReactApplicationContext,
    private val configuration: FilesHostConfiguration = FilesHostConfiguration()
) : ReactContextBaseJavaModule(context) {
  private val queue = Executors.newSingleThreadExecutor()
  private val lockQueue = Executors.newFixedThreadPool(4)

  private class HeldLock(val file: RandomAccessFile, val lock: FileLock)

  private val locks = ConcurrentHashMap<String, HeldLock>()
  private val closed = AtomicBoolean(false)
  private val root = File(context.filesDir, "foundation").apply { mkdirs() }

  override fun getName() = "FoundationFiles"

  private fun managedHidden(path: String) =
      FoundationDebugModuleFilesGuardV3.hidden(path) ||
          FoundationReleaseModuleFilesGuardV3.hidden(path)

  private fun target(path: String, mutating: Boolean = false): File {
    FoundationDebugModuleFilesGuardV3.check(path, mutating)
    FoundationReleaseModuleFilesGuardV3.check(path, mutating)
    FoundationStorageLegacyBarrierV3.checkAccess(path)
    require(!FoundationCommitAndroidFiles.isSymbolicLink(root)) { "Symlink root forbidden" }
    require(
        path.isNotEmpty() &&
            path.split('/').all {
              it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]*")) && it != "." && it != ".."
            }) {
          "Invalid path"
        }
    var node = root
    path.split('/').forEach { part ->
      node = File(node, part)
      require(!FoundationCommitAndroidFiles.isSymbolicLink(node)) { "Symlink forbidden" }
    }
    require(node.canonicalPath.startsWith(root.canonicalPath + File.separator)) { "Outside root" }
    return node
  }

  private fun perform(promise: Promise, work: () -> Any?) {
    try {
      queue.execute {
        try {
          promise.resolve(
              FoundationStorageLegacyBarrierV3.withTransaction(reactApplicationContext) { work() })
        } catch (error: Exception) {
          promise.reject("file", error.message, error)
        }
      }
    } catch (error: Exception) {
      promise.reject("file", error.message, error)
    }
  }

  private fun captureStorageV3(input: ReadableMap): ByteArray {
    var entries = 0
    var textBytes = 0
    fun boundedString(value: String): String {
      textBytes += FoundationResourceJsonV3.utf8(value).size
      require(textBytes <= 1048576) { "E_STORAGE_INPUT_BUDGET" }
      return value
    }
    fun objectValue(map: ReadableMap, depth: Int): org.json.JSONObject {
      require(depth <= 4) { "E_STORAGE_INPUT_DEPTH" }
      val result = org.json.JSONObject()
      val keys = map.keySetIterator()
      while (keys.hasNextKey()) {
        require(++entries <= 64) { "E_STORAGE_INPUT_BUDGET" }
        val key = boundedString(keys.nextKey())
        require(key.length <= 256) { "E_STORAGE_INPUT_BUDGET" }
        val value: Any =
            when (map.getType(key)) {
              ReadableType.Null -> org.json.JSONObject.NULL
              ReadableType.Boolean -> map.getBoolean(key)
              ReadableType.Number ->
                  map.getDouble(key).also { require(it.isFinite()) { "E_STORAGE_INPUT" } }
              ReadableType.String -> boundedString(checkNotNull(map.getString(key)))
              ReadableType.Map -> objectValue(checkNotNull(map.getMap(key)), depth + 1)
              else -> error("E_STORAGE_INPUT") // No Storage wire3 branch accepts arrays.
            }
        result.put(key, value)
      }
      return result
    }
    return FoundationResourceJsonV3.bytes(objectValue(input, 0))
  }

  private fun storageV3(
      input: ReadableMap,
      promise: Promise,
      extra: Set<String>,
      work:
          (
              FoundationStorageLifecycleOwnerV3,
              org.json.JSONObject,
              ResourceIdentityV3,
              ResourceFenceV3) -> org.json.JSONObject
  ) {
    val captured =
        try {
          captureStorageV3(input)
        } catch (_: Exception) {
          promise.reject("E_STORAGE_INPUT", "Invalid V3 storage request")
          return
        }
    try {
      queue.execute {
        try {
          check(!closed.get()) { "E_STORAGE_CLOSED" }
          val request = FoundationResourceJsonV3.parse(captured) as org.json.JSONObject
          FoundationResourceJsonV3.exact(
              request, setOf("protocolVersion", "identity", "fence") + extra)
          require(FoundationResourceJsonV3.uint(request.get("protocolVersion")) == 3L) {
            "E_STORAGE_PROTOCOL"
          }
          val identity = FoundationResourceJsonV3.identity(request.getJSONObject("identity"))
          val fence = FoundationResourceJsonV3.fence(request.getJSONObject("fence"))
          val owner = checkNotNull(configuration.storageV3) { "E_STORAGE_V3_UNAVAILABLE" }
          val result = work(owner, request, identity, fence)
          val reply = FoundationResourceJsonV3.copy(request)
          for (key in result.keys()) reply.put(key, result.get(key))
          promise.resolve(Arguments.makeNativeMap(storageMap(reply)))
        } catch (error: Exception) {
          rejectStorageV3(promise, error)
        }
      }
    } catch (_: Exception) {
      promise.reject("E_STORAGE_CLOSED", "Storage provider closed")
    }
  }

  private fun rejectStorageV3(promise: Promise, error: Exception) {
    val code = error.message?.takeIf { it.matches(Regex("E_[A-Z0-9_]+")) } ?: "E_STORAGE_IO"
    promise.reject(code, code)
  }

  private fun storageDomainV3(
      input: ReadableMap,
      promise: Promise,
      keys: Set<String>,
      work: (FoundationStorageLifecycleOwnerV3, org.json.JSONObject) -> org.json.JSONObject
  ) {
    val captured =
        try {
          captureStorageV3(input)
        } catch (_: Exception) {
          promise.reject("E_STORAGE_INPUT", "Invalid V3 storage request")
          return
        }
    try {
      queue.execute {
        try {
          check(!closed.get()) { "E_STORAGE_CLOSED" }
          val request = FoundationResourceJsonV3.parse(captured) as org.json.JSONObject
          FoundationResourceJsonV3.exact(request, keys + setOf("protocolVersion", "domain"))
          require(
              FoundationResourceJsonV3.uint(request.get("protocolVersion")) == 3L &&
                  request.get("domain") == "storage") {
                "E_STORAGE_PROTOCOL"
              }
          val result =
              work(checkNotNull(configuration.storageV3) { "E_STORAGE_V3_UNAVAILABLE" }, request)
          val reply = FoundationResourceJsonV3.copy(request)
          for (key in result.keys()) reply.put(key, result.get(key))
          promise.resolve(Arguments.makeNativeMap(storageMap(reply)))
        } catch (error: Exception) {
          rejectStorageV3(promise, error)
        }
      }
    } catch (_: Exception) {
      promise.reject("E_STORAGE_CLOSED", "Storage provider closed")
    }
  }

  @ReactMethod
  fun getLifecycleCapabilitiesV3(input: ReadableMap, promise: Promise) {
    try {
      val request = FoundationResourceJsonV3.parse(captureStorageV3(input)) as org.json.JSONObject
      FoundationResourceJsonV3.exact(request, setOf("protocolVersion"))
      require(FoundationResourceJsonV3.uint(request.get("protocolVersion")) == 3L)
      if (configuration.storageV3 == null) {
        promise.reject("E_STORAGE_V3_UNAVAILABLE", "Native Storage V3 owner is not configured")
        return
      }
      promise.resolve(
          Arguments.makeNativeMap(
              mapOf(
                  "protocolVersion" to 3,
                  "domain" to "storage",
                  "coverageRetirement" to 1,
                  "recoverableCommit" to 1,
                  "nativeProducerGate" to true)))
    } catch (_: Exception) {
      promise.reject("E_STORAGE_INPUT", "Invalid V3 storage request")
    }
  }

  @ReactMethod
  fun admitIdentityV3(input: ReadableMap, promise: Promise) {
    val candidate =
        input.hasKey("target") &&
            input.getType("target") == ReadableType.String &&
            input.getString("target") == "candidate"
    storageDomainV3(input, promise, setOf("target", if (candidate) "candidate" else "current")) {
        owner,
        request ->
      val target = request.getString("target")
      require(target == "current" || target == "candidate") { "E_STORAGE_INPUT" }
      val context = request.getJSONObject(target)
      if (target == "current") {
        FoundationResourceJsonV3.exact(context, setOf("protocolVersion", "identity", "fence"))
        require(FoundationResourceJsonV3.uint(context.get("protocolVersion")) == 3L) {
          "E_STORAGE_PROTOCOL"
        }
        owner.admitCurrent(
            FoundationResourceJsonV3.identity(context.getJSONObject("identity")),
            FoundationResourceJsonV3.fence(context.getJSONObject("fence")))
      } else {
        FoundationResourceJsonV3.exact(
            context, setOf("protocolVersion", "identity", "currentFence", "transitionTicket"))
        require(FoundationResourceJsonV3.uint(context.get("protocolVersion")) == 3L) {
          "E_STORAGE_PROTOCOL"
        }
        owner.admitCandidateReply(
            FoundationResourceJsonV3.identity(context.getJSONObject("identity")),
            FoundationResourceJsonV3.fence(context.getJSONObject("currentFence")),
            FoundationResourceJsonV3.string(context.get("transitionTicket")))
      }
    }
  }

  private fun cleanupStorageV3(input: ReadableMap, promise: Promise, finish: Boolean) =
      storageDomainV3(input, promise, setOf("previousIdentity", "currentFence", "cleanupTicket")) {
          owner,
          request ->
        val identity = FoundationResourceJsonV3.identity(request.getJSONObject("previousIdentity"))
        val fence = FoundationResourceJsonV3.fence(request.getJSONObject("currentFence"))
        val ticket = FoundationResourceJsonV3.string(request.get("cleanupTicket"))
        if (finish) owner.completeCleanup(identity, fence, ticket)
        else owner.beginCleanup(identity, fence, ticket)
      }

  @ReactMethod
  fun beginIdentityCleanupV3(input: ReadableMap, promise: Promise) =
      cleanupStorageV3(input, promise, false)

  @ReactMethod
  fun completeIdentityCleanupV3(input: ReadableMap, promise: Promise) =
      cleanupStorageV3(input, promise, true)

  @ReactMethod
  fun clearStorageIdentityV3(input: ReadableMap, promise: Promise) =
      cleanupStorageV3(input, promise, true)

  @ReactMethod
  fun inspectRetiredIdentityV3(input: ReadableMap, promise: Promise) =
      storageDomainV3(input, promise, setOf("fence", "generation")) { owner, request ->
        owner.inspectRetired(
            FoundationResourceJsonV3.fence(request.getJSONObject("fence")),
            FoundationResourceJsonV3.uint(request.get("generation")))
      }

  @ReactMethod
  fun compactIdentityMetadataV3(input: ReadableMap, promise: Promise) =
      storageDomainV3(input, promise, setOf("fence")) { owner, request ->
        owner.compact(FoundationResourceJsonV3.fence(request.getJSONObject("fence")))
      }

  private fun storageMap(value: org.json.JSONObject): java.util.HashMap<String, Any?> =
      java.util.HashMap<String, Any?>().apply {
        for (key in value.keys()) put(
            key,
            when (val item = value.get(key)) {
              org.json.JSONObject.NULL -> null
              is org.json.JSONObject -> storageMap(item)
              is Number -> item.toDouble()
              else -> item
            })
      }

  @ReactMethod
  fun openStorageLeaseV3(input: ReadableMap, promise: Promise) =
      storageV3(input, promise, setOf("moduleId")) { owner, request, identity, fence ->
        owner
            .openStorageLease(
                identity, fence, FoundationResourceJsonV3.string(request.get("moduleId")))
            .put("status", "opened")
      }

  @ReactMethod
  fun readStorageV3(input: ReadableMap, promise: Promise) =
      storageV3(input, promise, setOf("leaseId")) { owner, request, identity, fence ->
        owner
            .readStorage(identity, fence, FoundationResourceJsonV3.string(request.get("leaseId")))
            .put("status", "read")
      }

  @ReactMethod
  fun writeStorageAtomicV3(input: ReadableMap, promise: Promise) =
      storageV3(input, promise, setOf("leaseId", "operationId", "expectedRevision", "data")) {
          owner,
          request,
          identity,
          fence ->
        val result =
            owner.writeStorage(
                identity,
                fence,
                FoundationResourceJsonV3.string(request.get("leaseId")),
                FoundationResourceJsonV3.string(request.get("operationId")),
                FoundationResourceJsonV3.uint(request.get("expectedRevision")),
                FoundationResourceJsonV3.string(request.get("data")))
        // Business JSON is not echoed into receipts or diagnostics.
        request.remove("data")
        request.remove("expectedRevision")
        result
      }

  @ReactMethod
  fun inspectStorageWriteV3(input: ReadableMap, promise: Promise) =
      storageV3(input, promise, setOf("leaseId", "operationId")) { owner, request, identity, fence
        ->
        owner.inspectStorageWrite(
            identity,
            fence,
            FoundationResourceJsonV3.string(request.get("leaseId")),
            FoundationResourceJsonV3.string(request.get("operationId")))
      }

  @ReactMethod
  fun writeBase64(path: String, value: String, promise: Promise) =
      perform(promise) {
        require(value.length <= 1398104) { "Small-file limit" }
        val bytes = Base64.decode(value, Base64.NO_WRAP)
        require(bytes.size <= 1048576) { "Small-file limit" }
        val file = target(path, true)
        file.parentFile?.mkdirs()
        target(path, true)
        require(file.createNewFile()) { "File already exists" }
        try {
          file.outputStream().use { stream ->
            stream.write(bytes)
            stream.flush()
          }
        } catch (error: Exception) {
          file.delete()
          throw error
        }
        null
      }

  @ReactMethod
  fun readBase64(path: String, promise: Promise) =
      perform(promise) {
        val file = target(path)
        require(file.isFile && file.length() <= 1048576) { "Missing or oversized file" }
        Base64.encodeToString(file.readBytes(), Base64.NO_WRAP)
      }

  @ReactMethod
  fun remove(path: String, promise: Promise) =
      perform(promise) {
        val file = target(path, true)
        require(!file.isDirectory) { "Directory removal forbidden" }
        if (file.exists()) require(file.delete()) { "Remove failed" }
        null
      }

  @ReactMethod
  fun commit(temp: String, destination: String, promise: Promise) =
      perform(promise) {
        val from = target(temp, true)
        val to = target(destination, true)
        to.parentFile?.mkdirs()
        target(destination, true)
        FoundationCommitAndroidFiles.replace(from, to)
        null
      }

  @ReactMethod fun freeBytes(promise: Promise) = perform(promise) { root.usableSpace.toDouble() }

  private fun syncDirectory(directory: File) {
    require(directory.isDirectory) { "Expected directory" }
    val descriptor = Os.open(directory.path, OsConstants.O_RDONLY, 0)
    try {
      Os.fsync(descriptor)
    } finally {
      Os.close(descriptor)
    }
  }

  @ReactMethod
  fun mkdir(path: String, promise: Promise) =
      perform(promise) {
        require(path.startsWith("staging/")) { "Only staging directories can be created" }
        val file = target(path, true)
        file.parentFile?.mkdirs()
        target(path, true)
        require(file.mkdir()) { "Directory already exists or creation failed" }
        null
      }

  @ReactMethod
  fun readText(path: String, promise: Promise) =
      perform(promise) {
        val file = target(path)
        if (!file.exists()) null
        else {
          require(file.isFile && file.length() <= 1048576) { "Missing or oversized text" }
          Charsets.UTF_8.newDecoder()
              .onMalformedInput(CodingErrorAction.REPORT)
              .onUnmappableCharacter(CodingErrorAction.REPORT)
              .decode(ByteBuffer.wrap(file.readBytes()))
              .toString()
        }
      }

  @ReactMethod
  fun fileUrl(path: String, promise: Promise) =
      perform(promise) {
        require(path.startsWith("installed/")) { "Only installed files can execute" }
        val file = target(path)
        require(file.isFile) { "Missing installed file" }
        android.net.Uri.fromFile(file).toString()
      }

  @ReactMethod
  fun writeTextAtomic(path: String, text: String, promise: Promise) =
      perform(promise) {
        require(
            path.startsWith("pointers/") ||
                path.startsWith("staging/") ||
                path.matches(Regex("journals/[A-Za-z0-9][A-Za-z0-9._-]*\\.json")) ||
                (path.startsWith("installed/") && path.endsWith("/signed-artifact.json"))) {
              "Text write outside installation metadata"
            }
        val bytes = text.toByteArray(Charsets.UTF_8)
        require(bytes.size <= 1048576) { "Text limit" }
        val to = target(path, true)
        to.parentFile?.mkdirs()
        target(path, true)
        val tempPath = path + "." + UUID.randomUUID().toString() + ".tmp"
        val temp = target(tempPath, true)
        require(temp.createNewFile()) { "Temporary file conflict" }
        try {
          FileOutputStream(temp).use { stream ->
            stream.write(bytes)
            stream.fd.sync()
          }
          FoundationCommitAndroidFiles.replace(temp, to)
          syncDirectory(to.parentFile!!)
        } finally {
          temp.delete()
        }
        null
      }

  @ReactMethod
  fun moveDirectory(source: String, destination: String, promise: Promise) =
      perform(promise) {
        require(
            (source.startsWith("staging/") && destination.startsWith("installed/")) ||
                (source.startsWith("installed/") && destination.startsWith("quarantine/")) ||
                (source.startsWith("quarantine/") && destination.startsWith("installed/"))) {
              "Invalid installation move"
            }
        val from = target(source, true)
        val to = target(destination, true)
        require(from.isDirectory && !to.exists()) {
          "Missing stage or immutable destination exists"
        }
        to.parentFile?.mkdirs()
        target(destination, true)
        FoundationFileTransactions.moveNoReplace(from.absolutePath, to.absolutePath)
        syncDirectory(to.parentFile!!)
        syncDirectory(from.parentFile!!)
        null
      }

  @ReactMethod
  fun removeTree(path: String, promise: Promise) =
      perform(promise) {
        require(
            ((path.startsWith("staging/") || path.startsWith("quarantine/")) &&
                path.split('/').size >= 2) ||
                path.matches(Regex("journals/[A-Za-z0-9][A-Za-z0-9._-]*\\.json"))) {
              "Protected tree removal forbidden"
            }
        val directory = target(path, true)
        if (directory.exists()) {
          if (path.startsWith("journals/")) {
            require(directory.isFile && directory.delete()) { "Journal removal failed" }
            syncDirectory(directory.parentFile!!)
            return@perform null
          }
          require(directory.isDirectory) { "Not a disposable directory" }
          directory.walkTopDown().forEach { file ->
            target(file.relativeTo(root).invariantSeparatorsPath)
          }
          require(directory.deleteRecursively()) { "Tree removal failed" }
        }
        null
      }

  @ReactMethod
  fun listChildren(path: String, promise: Promise) =
      perform(promise) {
        val directory = target(path)
        val result = Arguments.createArray()
        if (directory.exists()) {
          require(directory.isDirectory) { "Not a directory" }
          val entries =
              directory.listFiles() ?: throw IllegalStateException("Cannot list directory")
          require(entries.size <= 10000) { "Directory inventory limit" }
          entries.forEach { entry ->
            if (managedHidden(entry.relativeTo(root).invariantSeparatorsPath)) return@forEach
            target(entry.relativeTo(root).invariantSeparatorsPath)
            result.pushMap(
                Arguments.createMap().apply {
                  putString("name", entry.name)
                  putBoolean("isDirectory", entry.isDirectory)
                })
          }
        }
        result
      }

  @ReactMethod
  fun clearDebugNamespace(namespace: String, promise: Promise) =
      perform(promise) {
        require(configuration.allowDebugNamespaceCleanup) { "Internal host required" }
        val parts = namespace.split('/')
        require(
            parts.size == 3 &&
                parts[0] == "debug" &&
                parts.drop(1).all { it.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]*")) }) {
              "Invalid debug namespace"
            }
        for (prefix in listOf("installed", "pointers")) {
          val directory = target("$prefix/$namespace")
          if (directory.exists()) {
            require(directory.isDirectory) { "Not a debug directory" }
            directory.walkTopDown().forEach { target(it.relativeTo(root).invariantSeparatorsPath) }
            require(directory.deleteRecursively()) { "Debug cleanup failed" }
            syncDirectory(directory.parentFile!!)
          }
        }
        null
      }

  @ReactMethod
  fun acquireModuleLock(name: String, timeoutMs: Double, promise: Promise) {
    if (!name.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,63}")) ||
        !timeoutMs.isFinite() ||
        timeoutMs < 1 ||
        timeoutMs > 60000 ||
        timeoutMs % 1 != 0.0) {
      promise.reject("E_LOCK", "Invalid lock request")
      return
    }
    try {
      lockQueue.execute {
        var file: RandomAccessFile? = null
        var acquired: FileLock? = null
        var transferred = false
        try {
          check(!closed.get()) { "Files provider closed" }
          val lockFile = target("locks/$name.lock")
          lockFile.parentFile?.mkdirs()
          target("locks/$name.lock")
          val openedFile = RandomAccessFile(lockFile, "rw")
          file = openedFile
          val deadline = android.os.SystemClock.elapsedRealtime() + timeoutMs.toLong()
          while (!closed.get() && android.os.SystemClock.elapsedRealtime() < deadline) {
            acquired =
                try {
                  openedFile.channel.tryLock()
                } catch (_: OverlappingFileLockException) {
                  null
                }
            if (acquired != null) break
            Thread.sleep(20)
          }
          check(acquired != null && !closed.get()) { "Module lock unavailable or timed out" }
          val token = UUID.randomUUID().toString()
          val acquiredLock = acquired ?: throw IllegalStateException("Module lock missing")
          synchronized(locks) {
            check(!closed.get()) { "Files provider closed" }
            FoundationModuleLockLeaseV3.register(
                reactApplicationContext, token, name, lockFile, openedFile, acquiredLock)
            locks[token] = HeldLock(openedFile, acquiredLock)
            transferred = true
          }
          promise.resolve(token)
        } catch (error: Exception) {
          promise.reject("E_LOCK", error.message, error)
        } finally {
          if (!transferred) {
            try {
              acquired?.release()
            } catch (_: Exception) {}
            try {
              file?.close()
            } catch (_: Exception) {}
          }
        }
      }
    } catch (error: Exception) {
      promise.reject("E_LOCK", "Files provider closed", error)
    }
  }

  @ReactMethod
  fun releaseModuleLock(token: String, promise: Promise) {
    try {
      queue.execute {
        try {
          FoundationStorageLegacyBarrierV3.withTransaction(reactApplicationContext) {
            synchronized(locks) { locks.remove(token) } ?: error("Unknown lock token")
            FoundationModuleLockLeaseV3.revoke(token) { error ->
              if (error == null) promise.resolve(null)
              else promise.reject("E_LOCK", "Module lock release failed", error)
            }
          }
        } catch (error: Exception) {
          promise.reject("E_LOCK", "Module lock release failed", error)
        }
      }
    } catch (error: Exception) {
      promise.reject("E_LOCK", "Files provider closed", error)
    }
  }

  @ReactMethod
  fun list(prefix: String, promise: Promise) =
      perform(promise) {
        val start = target(prefix)
        val records = Arguments.createArray()
        if (start.exists()) {
          require(start.isDirectory) { "Not a directory" }
          start
              .walkTopDown()
              .onEnter {
                !managedHidden(it.relativeTo(root).invariantSeparatorsPath)
              }
              .forEach { file ->
                if (managedHidden(file.relativeTo(root).invariantSeparatorsPath)) return@forEach
                target(file.relativeTo(root).invariantSeparatorsPath)
                require(!FoundationCommitAndroidFiles.isSymbolicLink(file)) { "Symlink forbidden" }
                if (file.isFile)
                    records.pushMap(
                        Arguments.createMap().apply {
                          putString("path", file.relativeTo(root).invariantSeparatorsPath)
                          putDouble("size", file.length().toDouble())
                        })
              }
        }
        records
      }

  override fun invalidate() {
    closed.set(true)
    lockQueue.shutdownNow()
    queue.shutdown()
    synchronized(locks) {
      locks.keys.forEach { token ->
        try {
          FoundationModuleLockLeaseV3.revoke(token)
        } catch (_: Exception) {}
      }
      locks.clear()
    }
    super.invalidate()
  }
}

class FoundationFilesPackage(
    private val configuration: FilesHostConfiguration = FilesHostConfiguration()
) : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
      listOf(configuration.moduleFactory?.invoke(context) ?: FoundationFilesModule(context, configuration))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
      emptyList()
}
