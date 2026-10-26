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

class FoundationFilesModule @JvmOverloads constructor(context: ReactApplicationContext, private val configuration: FilesHostConfiguration = FilesHostConfiguration()) : ReactContextBaseJavaModule(context) {
  private val queue = Executors.newSingleThreadExecutor()
  private val lockQueue = Executors.newFixedThreadPool(4)
  private class HeldLock(val file: RandomAccessFile, val lock: FileLock)
  private val locks = ConcurrentHashMap<String, HeldLock>()
  private val closed = AtomicBoolean(false)
  private val root = File(context.filesDir, "foundation").apply { mkdirs() }
  override fun getName() = "FoundationFiles"
  private fun target(path: String): File {
    require(!FoundationCommitAndroidFiles.isSymbolicLink(root)) { "Symlink root forbidden" }
    require(path.isNotEmpty() && path.split('/').all { it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]*")) && it != "." && it != ".." }) { "Invalid path" }
    var node = root
    path.split('/').forEach { part -> node = File(node, part); require(!FoundationCommitAndroidFiles.isSymbolicLink(node)) { "Symlink forbidden" } }
    require(node.canonicalPath.startsWith(root.canonicalPath + File.separator)) { "Outside root" }
    return node
  }
  private fun perform(promise: Promise, work: () -> Any?) {
    try { queue.execute { try { promise.resolve(work()) } catch (error: Exception) { promise.reject("file", error.message, error) } } }
    catch (error: Exception) { promise.reject("file", error.message, error) }
  }
  @ReactMethod fun writeBase64(path: String, value: String, promise: Promise) = perform(promise) {
    require(value.length <= 1398104) { "Small-file limit" }
    val bytes = Base64.decode(value, Base64.NO_WRAP); require(bytes.size <= 1048576) { "Small-file limit" }
    val file = target(path); file.parentFile?.mkdirs(); target(path)
    require(file.createNewFile()) { "File already exists" }
    try { file.outputStream().use { stream -> stream.write(bytes); stream.flush() } } catch(error: Exception) { file.delete(); throw error }
    null
  }
  @ReactMethod fun readBase64(path: String, promise: Promise) = perform(promise) {
    val file = target(path); require(file.isFile && file.length() <= 1048576) { "Missing or oversized file" }
    Base64.encodeToString(file.readBytes(), Base64.NO_WRAP)
  }
  @ReactMethod fun remove(path: String, promise: Promise) = perform(promise) {
    val file = target(path); require(!file.isDirectory) { "Directory removal forbidden" }; if(file.exists()) require(file.delete()) { "Remove failed" }; null
  }
  @ReactMethod fun commit(temp: String, destination: String, promise: Promise) = perform(promise) {
    val from = target(temp); val to = target(destination); to.parentFile?.mkdirs(); target(destination)
    FoundationCommitAndroidFiles.replace(from, to); null
  }
  @ReactMethod fun freeBytes(promise: Promise) = perform(promise) { root.usableSpace.toDouble() }
  private fun syncDirectory(directory: File) {
    require(directory.isDirectory) { "Expected directory" }
    val descriptor = Os.open(directory.path, OsConstants.O_RDONLY, 0)
    try { Os.fsync(descriptor) } finally { Os.close(descriptor) }
  }
  @ReactMethod fun mkdir(path: String, promise: Promise) = perform(promise) {
    require(path.startsWith("staging/")) { "Only staging directories can be created" }
    val file = target(path); file.parentFile?.mkdirs(); target(path)
    require(file.mkdir()) { "Directory already exists or creation failed" }; null
  }
  @ReactMethod fun readText(path: String, promise: Promise) = perform(promise) {
    val file = target(path)
    if (!file.exists()) null else {
      require(file.isFile && file.length() <= 1048576) { "Missing or oversized text" }
      Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(file.readBytes())).toString()
    }
  }
  @ReactMethod fun fileUrl(path: String, promise: Promise) = perform(promise) {
    require(path.startsWith("installed/")) { "Only installed files can execute" }
    val file = target(path); require(file.isFile) { "Missing installed file" }; android.net.Uri.fromFile(file).toString()
  }
  @ReactMethod fun writeTextAtomic(path: String, text: String, promise: Promise) = perform(promise) {
    require(path.startsWith("pointers/") || path.startsWith("staging/") || path.matches(Regex("journals/[A-Za-z0-9][A-Za-z0-9._-]*\\.json")) || (path.startsWith("installed/") && path.endsWith("/signed-artifact.json"))) { "Text write outside installation metadata" }
    val bytes = text.toByteArray(Charsets.UTF_8); require(bytes.size <= 1048576) { "Text limit" }
    val to = target(path); to.parentFile?.mkdirs(); target(path)
    val tempPath = path + "." + UUID.randomUUID().toString() + ".tmp"
    val temp = target(tempPath); require(temp.createNewFile()) { "Temporary file conflict" }
    try {
      FileOutputStream(temp).use { stream -> stream.write(bytes); stream.fd.sync() }
      FoundationCommitAndroidFiles.replace(temp, to)
      syncDirectory(to.parentFile!!)
    } finally { temp.delete() }; null
  }
  @ReactMethod fun moveDirectory(source: String, destination: String, promise: Promise) = perform(promise) {
    require((source.startsWith("staging/") && destination.startsWith("installed/")) || (source.startsWith("installed/") && destination.startsWith("quarantine/")) || (source.startsWith("quarantine/") && destination.startsWith("installed/"))) { "Invalid installation move" }
    val from = target(source); val to = target(destination)
    require(from.isDirectory && !to.exists()) { "Missing stage or immutable destination exists" }
    to.parentFile?.mkdirs(); target(destination)
    FoundationFileTransactions.moveNoReplace(from.absolutePath, to.absolutePath)
    syncDirectory(to.parentFile!!); syncDirectory(from.parentFile!!); null
  }
  @ReactMethod fun removeTree(path: String, promise: Promise) = perform(promise) {
    require(((path.startsWith("staging/") || path.startsWith("quarantine/")) && path.split('/').size >= 2) || path.matches(Regex("journals/[A-Za-z0-9][A-Za-z0-9._-]*\\.json"))) { "Protected tree removal forbidden" }
    val directory = target(path)
    if (directory.exists()) {
      if (path.startsWith("journals/")) { require(directory.isFile && directory.delete()) { "Journal removal failed" }; syncDirectory(directory.parentFile!!); return@perform null }
      require(directory.isDirectory) { "Not a disposable directory" }
      directory.walkTopDown().forEach { file -> target(file.relativeTo(root).invariantSeparatorsPath) }
      require(directory.deleteRecursively()) { "Tree removal failed" }
    }; null
  }
  @ReactMethod fun listChildren(path: String, promise: Promise) = perform(promise) {
    val directory = target(path); val result = Arguments.createArray()
    if (directory.exists()) {
      require(directory.isDirectory) { "Not a directory" }
      val entries = directory.listFiles() ?: throw IllegalStateException("Cannot list directory")
      require(entries.size <= 10000) { "Directory inventory limit" }
      entries.forEach { entry -> target(entry.relativeTo(root).invariantSeparatorsPath); result.pushMap(Arguments.createMap().apply { putString("name", entry.name); putBoolean("isDirectory", entry.isDirectory) }) }
    }; result
  }
  @ReactMethod fun clearDebugNamespace(namespace: String, promise: Promise) = perform(promise) {
    require(configuration.allowDebugNamespaceCleanup) { "Internal host required" }
    val parts = namespace.split('/'); require(parts.size == 3 && parts[0] == "debug" && parts.drop(1).all { it.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]*")) }) { "Invalid debug namespace" }
    for (prefix in listOf("installed", "pointers")) {
      val directory = target("$prefix/$namespace")
      if (directory.exists()) {
        require(directory.isDirectory) { "Not a debug directory" }
        directory.walkTopDown().forEach { target(it.relativeTo(root).invariantSeparatorsPath) }
        require(directory.deleteRecursively()) { "Debug cleanup failed" }; syncDirectory(directory.parentFile!!)
      }
    }; null
  }
  @ReactMethod fun acquireModuleLock(name: String, timeoutMs: Double, promise: Promise) {
    if (!name.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,63}")) || !timeoutMs.isFinite() || timeoutMs < 1 || timeoutMs > 60000 || timeoutMs % 1 != 0.0) { promise.reject("E_LOCK", "Invalid lock request"); return }
    try { lockQueue.execute {
      var file: RandomAccessFile? = null; var acquired: FileLock? = null; var transferred = false
      try {
        check(!closed.get()) { "Files provider closed" }
        val lockFile = target("locks/$name.lock"); lockFile.parentFile?.mkdirs(); target("locks/$name.lock")
        val openedFile = RandomAccessFile(lockFile, "rw"); file = openedFile
        val deadline = android.os.SystemClock.elapsedRealtime() + timeoutMs.toLong()
        while (!closed.get() && android.os.SystemClock.elapsedRealtime() < deadline) {
          acquired = try { openedFile.channel.tryLock() } catch (_: OverlappingFileLockException) { null }
          if (acquired != null) break
          Thread.sleep(20)
        }
        check(acquired != null && !closed.get()) { "Module lock unavailable or timed out" }
        val token = UUID.randomUUID().toString()
        val acquiredLock = acquired ?: throw IllegalStateException("Module lock missing")
        synchronized(locks) { check(!closed.get()) { "Files provider closed" }; locks[token] = HeldLock(openedFile, acquiredLock); transferred = true }
        promise.resolve(token)
      } catch (error: Exception) { promise.reject("E_LOCK", error.message, error) }
      finally { if (!transferred) { try { acquired?.release() } catch (_: Exception) {}; try { file?.close() } catch (_: Exception) {} } }
    } } catch (error: Exception) { promise.reject("E_LOCK", "Files provider closed", error) }
  }
  @ReactMethod fun releaseModuleLock(token: String, promise: Promise) = perform(promise) {
    val held = synchronized(locks) { locks.remove(token) } ?: throw IllegalArgumentException("Unknown lock token")
    try { held.lock.release() } finally { held.file.close() }; null
  }
  @ReactMethod fun list(prefix: String, promise: Promise) = perform(promise) {
    val start = target(prefix); val records = Arguments.createArray()
    if(start.exists()) {
      require(start.isDirectory) { "Not a directory" }
      start.walkTopDown().forEach { file ->
        require(!FoundationCommitAndroidFiles.isSymbolicLink(file)) { "Symlink forbidden" }
        if(file.isFile) records.pushMap(Arguments.createMap().apply { putString("path", file.relativeTo(root).invariantSeparatorsPath); putDouble("size", file.length().toDouble()) })
      }
    }; records
  }
  override fun invalidate() {
    closed.set(true); lockQueue.shutdownNow(); queue.shutdown()
    synchronized(locks) { locks.values.forEach { held -> try { held.lock.release() } catch (_: Exception) {}; try { held.file.close() } catch (_: Exception) {} }; locks.clear() }
    super.invalidate()
  }
}
class FoundationFilesPackage(private val configuration: FilesHostConfiguration = FilesHostConfiguration()) : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(FoundationFilesModule(context, configuration))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
