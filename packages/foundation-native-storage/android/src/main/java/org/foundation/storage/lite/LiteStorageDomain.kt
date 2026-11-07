package org.foundation.storage.lite

import java.io.File
import java.io.FileOutputStream

/** Implemented by native Session; Storage has no dependency back to Session. */
interface LiteStorageAccess {
  val namespace: String

  fun <T> withCurrent(work: () -> T): T
}

class LiteStorageDomain(
  private val root: File,
  private val sync: (File) -> Unit,
  private val keySource: () -> javax.crypto.SecretKey,
) {
  private fun cipher(namespace: String, name: String, bytes: ByteArray, seal: Boolean): ByteArray {
    val c = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")
    if (seal) c.init(javax.crypto.Cipher.ENCRYPT_MODE, keySource())
    else {
      require(bytes.size >= 29 && bytes[0] == 1.toByte()) { "E_LITE_STORAGE_CIPHER" }
      c.init(
        javax.crypto.Cipher.DECRYPT_MODE,
        keySource(),
        javax.crypto.spec.GCMParameterSpec(128, bytes.copyOfRange(1, 13)),
      )
    }
    c.updateAAD(("foundation.storage.lite.v1\n" + namespace + "\n" + name).toByteArray())
    return if (seal) {
      check(c.iv.size == 12)
      byteArrayOf(1) + c.iv + c.doFinal(bytes)
    } else c.doFinal(bytes.copyOfRange(13, bytes.size))
  }

  private val lock = Any()

  /** Keep the domain's physical lock separate from Session's in-memory authority. */
  private fun <T> locked(work: () -> T): T =
    synchronized(lock) {
      check(root.isDirectory || root.mkdirs()) { "E_LITE_STORAGE_IO" }
      java.io.RandomAccessFile(File(root, ".domain.lock"), "rw").use { file ->
        file.channel.lock().use { work() }
      }
    }

  private fun component(s: String): String {
    require(s.matches(Regex("[a-f0-9]{64}"))) { "E_LITE_STORAGE_PATH" }
    return s
  }

  private fun key(s: String): String {
    require(s.matches(Regex("[A-Za-z0-9_-]{1,80}"))) { "E_LITE_STORAGE_KEY" }
    return s
  }

  fun get(scope: LiteStorageAccess, name: String): String? = scope.withCurrent {
    require(!name.startsWith("scope_"))
    locked {
      val file = File(File(root, component(scope.namespace)), key(name))
      readValue(file, scope.namespace, name)
    }
  }

  private fun readValue(file: File, namespace: String, name: String, limit: Int = 131072): String? {
    return if (!file.exists()) null
    else {
      require(file.length() <= limit + 29) { "E_LITE_STORAGE_SIZE" }
      val plain = cipher(namespace, key(name), file.readBytes(), false)
      require(plain.size <= limit)
      Charsets.UTF_8.newDecoder()
        .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
        .decode(java.nio.ByteBuffer.wrap(plain))
        .toString()
    }
  }

  fun set(scope: LiteStorageAccess, name: String, value: String?) = scope.withCurrent {
    require(!name.startsWith("scope_"))
    locked {
      writeValue(scope.namespace, name, value)
    }
  }

  private fun writeValue(namespace: String, name: String, value: String?, limit: Int = 131072) {
    val directory = File(root, component(namespace))
    require(directory.isDirectory || directory.mkdirs()) { "E_LITE_STORAGE_IO" }
    sync(root)
    val target = File(directory, key(name))
    if (value == null) {
      check(!target.exists() || target.delete())
      sync(directory)
    } else {
      val bytes = value.toByteArray()
      require(bytes.size <= limit)
      val temp = File(directory, key(name) + "." + java.util.UUID.randomUUID() + ".tmp")
      try {
        FileOutputStream(temp).use {
          it.write(cipher(namespace, key(name), bytes, true))
          it.fd.sync()
        }
        check(temp.renameTo(target))
        sync(directory)
      } finally {
        if (temp.exists()) temp.delete()
      }
    }
  }

  data class Document(val version: Long, val data: String?)

  private fun document(namespace: String, name: String): Document {
    val raw =
      readValue(File(File(root, component(namespace)), key(name)), namespace, name, 1048608)
        ?: return Document(0, null)
    val split = raw.indexOf('\n')
    require(split > 0) { "E_LITE_STORAGE_METADATA" }
    val version = raw.substring(0, split).toLong()
    require(version in 1..9007199254740991L)
    return Document(version, raw.substring(split + 1))
  }

  private fun scopeKey(module: String): String {
    require(module.matches(Regex("[A-Za-z0-9_-]{1,64}")))
    return "scope_" + module
  }

  fun readDocument(scope: LiteStorageAccess, module: String): Document = scope.withCurrent {
    locked { document(scope.namespace, scopeKey(module)) }
  }

  fun compareAndSet(
    scope: LiteStorageAccess,
    module: String,
    expected: Long,
    data: String,
  ): Boolean = scope.withCurrent {
    locked {
      require(expected in 0 until 9007199254740991L)
      require(data.toByteArray().size <= 1048576)
      val name = scopeKey(module)
      val current = document(scope.namespace, name)
      if (current.version != expected) false
      else {
        writeValue(scope.namespace, name, (expected + 1).toString() + "\n" + data, 1048608)
        true
      }
    }
  }

  /** A validated, bounded read keeps the real descriptor owned until physical close. */
  fun openRead(
    scope: LiteStorageAccess,
    name: String,
    hold: ((() -> Unit)) -> AutoCloseable,
  ): java.io.InputStream = scope.withCurrent {
    locked {
      require(!name.startsWith("scope_"))
      val file = File(File(root, component(scope.namespace)), key(name))
      require(file.length() <= 131101)
      val fd = java.io.FileInputStream(file)
      try {
        val clear = cipher(scope.namespace, name, fd.readBytes(), false)
        val closed = java.util.concurrent.atomic.AtomicBoolean()
        var lease: AutoCloseable? = null
        val stream =
          object : java.io.ByteArrayInputStream(clear) {
            override fun read(): Int = scope.withCurrent {
              check(!closed.get())
              super.read()
            }

            override fun read(bytes: ByteArray, off: Int, len: Int): Int = scope.withCurrent {
              check(!closed.get())
              super.read(bytes, off, len)
            }

            override fun close() {
              if (closed.compareAndSet(false, true)) {
                try {
                  fd.close()
                  clear.fill(0)
                } finally {
                  lease?.close()
                }
              }
            }
          }
        lease = hold { stream.close() }
        if (closed.get()) lease.close()
        stream
      } catch (e: Throwable) {
        fd.close()
        throw e
      }
    }
  }

  /** No new scope can enter during Session cleaning. Never removes the target generation. */
  fun cleanup(targetNamespace: String) = locked {
    component(targetNamespace)
    if (root.exists()) {
      check(root.isDirectory)
      for (file in root.listFiles() ?: error("E_LITE_STORAGE_IO")) {
        if (file.name != targetNamespace && file.name != ".domain.lock")
          check(file.deleteRecursively()) { "E_LITE_STORAGE_IO" }
      }
      sync(root)
    }
  }
}
