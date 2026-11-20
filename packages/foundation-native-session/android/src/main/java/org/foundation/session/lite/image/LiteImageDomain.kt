package org.foundation.session.lite.image

import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.foundation.session.lite.*

/** Transport completion and physical drain are distinct, including cancellation. */
interface ImageFlight {
  val bytes: CompletableFuture<ByteArray>
  val drained: CompletableFuture<Unit>

  fun cancel()
}

/** No bitmap or byte access can outlive its captured realm. */
class LiteImageAsset
internal constructor(
    private val port: LiteIdentityPort,
    private val ticket: IdentityTicket,
    private val encoded: ByteArray,
    private val onClose: () -> Unit,
) : AutoCloseable {
  private val closed = AtomicBoolean()
  private var lease: AutoCloseable? = null

  internal fun retain() {
    lease = port.enter(ticket) { close() }
    if (closed.get()) lease?.close()
  }

  fun bytes(): ByteArray {
    return port.withCurrent(ticket) {
      synchronized(encoded) {
        check(!closed.get())
        encoded.copyOf()
      }
    }
  }

  override fun close() {
    if (closed.compareAndSet(false, true)) {
      synchronized(encoded) { encoded.fill(0) }
      try {
        lease?.close()
      } finally {
        onClose()
      }
    }
  }
}

/** Identity authorization uses only the portable port. Keys/transport/decoder are native inputs. */
class LiteImageDomain(
    private val root: File,
    private val key: () -> SecretKey,
    private val directorySync: (File) -> Unit,
    private val fetch: (IdentityTicket, String, Boolean) -> ImageFlight,
    private val validate: (ByteArray) -> Unit,
) : LiteCleanupDomain, AutoCloseable {
  override val name = "image"
  private val monitor = Any()
  private val workers =
      Executors.newFixedThreadPool(4) {
        Thread(it, "FoundationLite-Image").apply { isDaemon = true }
      }
  private val memory = java.util.concurrent.Semaphore(33554432)
  private val slots = java.util.concurrent.Semaphore(4)
  private val active =
      java.util.concurrent.ConcurrentHashMap<CompletableFuture<LiteImageAsset>, () -> Unit>()
  private val closed = AtomicBoolean()

  private fun digest(value: String) =
      MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)).joinToString(
          "") {
            "%02x".format(it.toInt() and 255)
          }

  fun namespace(identity: LiteIdentity): String =
      digest(
          listOf(identity.installation, identity.environment, identity.generation.toString())
              .joinToString("\n"))

  private fun crypt(raw: ByteArray, aad: String, encrypt: Boolean): ByteArray {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    val source = key()
    require(source.algorithm == "AES")
    if (encrypt) cipher.init(Cipher.ENCRYPT_MODE, source)
    else {
      require(raw.size >= 29 && raw[0] == 1.toByte()) { "E_IMAGE_CIPHER" }
      cipher.init(Cipher.DECRYPT_MODE, source, GCMParameterSpec(128, raw.copyOfRange(1, 13)))
    }
    cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
    return if (encrypt) {
      check(cipher.iv.size == 12)
      byteArrayOf(1) + cipher.iv + cipher.doFinal(raw)
    } else cipher.doFinal(raw.copyOfRange(13, raw.size))
  }

  private fun <T> locked(work: () -> T): T =
      synchronized(monitor) {
        check(root.isDirectory || root.mkdirs())
        java.io.RandomAccessFile(File(root, ".image.lock"), "rw").use { file ->
          file.channel.lock().use { work() }
        }
      }

  fun load(
      port: LiteIdentityPort,
      uri: String,
      public: Boolean,
  ): CompletableFuture<LiteImageAsset> {
    val result = CompletableFuture<LiteImageAsset>()
    val cancelled = AtomicBoolean()
    val flight = AtomicReference<ImageFlight?>()
    var lease: AutoCloseable? = null
    var acquired = false
    try {
      check(!closed.get()) { "E_IMAGE_CLOSED" }
      require(uri.length in 1..4096 && uri.none { it.code < 32 })
      val ticket = port.capture()
      port.assertCurrent(ticket)
      check(slots.tryAcquire()) { "E_IMAGE_BUSY" }
      acquired = true
      val cancel = {
        cancelled.set(true)
        flight.get()?.cancel()
        Unit
      }
      lease = port.enter(ticket, cancel)
      active[result] = cancel
      result.whenComplete { _, _ -> if (result.isCancelled) cancel() }
      val ownership = lease
      workers.execute {
        var fullyDrained = true
        try {
          val directory = if (public) "public" else namespace(ticket.identity)
          val filename = digest(uri)
          val aad = "foundation.image.lite.v1\n$directory\n$filename"
          val target = File(File(root, directory), filename)
          fun current() {
            check(!cancelled.get() && !closed.get()) { "E_IMAGE_CANCELLED" }
            port.assertCurrent(ticket)
          }
          current()
          var bytes =
              port.withCurrent(ticket) {
                locked {
                  if (target.isFile) {
                    require(target.length() <= 8388637)
                    val stored = target.readBytes()
                    if (public) stored else crypt(stored, aad, false)
                  } else null
                }
              }
          if (bytes == null) {
            val actual = fetch(ticket, uri, public)
            flight.set(actual)
            if (cancelled.get()) actual.cancel()
            bytes = actual.bytes.get(30, TimeUnit.SECONDS)
            actual.drained.get(30, TimeUnit.SECONDS)
            current()
            require(bytes.size in 1..8388608) { "E_IMAGE_SIZE" }
            validate(bytes)
            port.withCurrent(ticket) {
              locked {
                current()
                val existingBytes = root.walkTopDown().filter { it.isFile }.sumOf { it.length() }
                require(existingBytes + bytes.size + 29 <= 67108864) { "E_IMAGE_DISK_CAPACITY" }
                val directoryFile = target.parentFile
                check(directoryFile.isDirectory || directoryFile.mkdirs())
                val temp =
                    File(directoryFile, filename + "." + java.util.UUID.randomUUID() + ".tmp")
                try {
                  FileOutputStream(temp).use { output ->
                    output.write(if (public) bytes else crypt(bytes, aad, true))
                    output.fd.sync()
                  }
                  current()
                  check(temp.renameTo(target))
                  directorySync(directoryFile)
                  directorySync(root)
                } finally {
                  temp.delete()
                }
              }
            }
          } else validate(bytes)
          current()
          check(memory.tryAcquire(bytes.size)) { "E_IMAGE_MEMORY" }
          val retainedSize = bytes.size
          val asset = LiteImageAsset(port, ticket, bytes.copyOf()) { memory.release(retainedSize) }
          try {
            asset.retain()
          } catch (e: Throwable) {
            asset.close()
            throw e
          }
          if (!result.complete(asset)) asset.close()
        } catch (e: Throwable) {
          flight.get()?.cancel()
          result.completeExceptionally(e)
        } finally {
          try {
            flight.get()?.drained?.get(30, TimeUnit.SECONDS)
          } catch (_: Exception) {
            fullyDrained = false
          }
          // A failed physical close must keep its authority lease blocking cleanup.
          if (fullyDrained) {
            active.remove(result)
            ownership.close()
            slots.release()
          }
        }
      }
    } catch (e: Throwable) {
      lease?.close()
      if (acquired) slots.release()
      active.remove(result)
      result.completeExceptionally(e)
    }
    return result
  }

  /** The Session owner calls this only after revocation and physical lease drain. */
  override fun cleanup(targetIdentity: LiteIdentity) = locked {
    check(active.isEmpty()) { "E_IMAGE_NOT_DRAINED" }
    val target = namespace(targetIdentity)
    for (file in root.listFiles() ?: error("E_IMAGE_IO")) {
      if (file.name != ".image.lock" && file.name != "public" && file.name != target)
          check(file.deleteRecursively()) { "E_IMAGE_IO" }
    }
    directorySync(root)
  }

  override fun close() {
    if (closed.compareAndSet(false, true)) {
      active.values.forEach { it() }
      workers.shutdown()
    }
  }
}
