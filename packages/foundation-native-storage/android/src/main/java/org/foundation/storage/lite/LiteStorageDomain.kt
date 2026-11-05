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
    locked {
      val file = File(File(root, component(scope.namespace)), key(name))
      if (!file.exists()) null
      else {
        require(file.length() <= 131101) { "E_LITE_STORAGE_SIZE" }
        val plain = cipher(scope.namespace, key(name), file.readBytes(), false)
        require(plain.size <= 131072)
        Charsets.UTF_8.newDecoder()
          .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
          .decode(java.nio.ByteBuffer.wrap(plain))
          .toString()
      }
    }
  }

  fun set(scope: LiteStorageAccess, name: String, value: String?) = scope.withCurrent {
    locked {
      val directory = File(root, component(scope.namespace))
      require(directory.isDirectory || directory.mkdirs()) { "E_LITE_STORAGE_IO" }
      sync(root)
      val target = File(directory, key(name))
      if (value == null) {
        check(!target.exists() || target.delete())
        sync(directory)
      } else {
        val bytes = value.toByteArray()
        require(bytes.size <= 131072)
        val temp = File(directory, key(name) + "." + java.util.UUID.randomUUID() + ".tmp")
        try {
          FileOutputStream(temp).use {
            it.write(cipher(scope.namespace, key(name), bytes, true))
            it.fd.sync()
          }
          check(temp.renameTo(target))
          sync(directory)
        } finally {
          if (temp.exists()) temp.delete()
        }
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
