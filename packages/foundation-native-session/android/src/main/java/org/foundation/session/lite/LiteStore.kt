package org.foundation.session.lite

import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.util.UUID
import javax.crypto.SecretKey

/** Caller supplies the platform's real directory fsync, never a no-op in production. */
fun interface LiteDirectorySync {
  fun sync(directory: File)
}

fun interface LiteCut {
  fun at(phase: String)
}

internal class LiteWriteFailure(val renamed: Boolean, cause: Throwable) : Exception(cause)

class LiteStore(
  val directory: File,
  private val applicationId: String,
  private val keys: LiteKeySource,
  private val directorySync: LiteDirectorySync,
  private val cut: LiteCut = LiteCut {},
) {
  @Volatile
  var decryptions: Long = 0
    private set

  @Volatile
  var writes: Long = 0
    private set

  private var key: SecretKey? = null
  private val formal
    get() = File(directory, "state.enc")

  private fun key(): SecretKey {
    key?.let {
      return it
    }
    return try {
      keys.key().also {
        if (it.algorithm != "AES" || (it.encoded != null && it.encoded.size != 32))
          throw LiteUnavailable()
        key = it
      }
    } catch (e: Exception) {
      throw LiteUnavailable(e)
    }
  }

  internal fun load(): LiteState? {
    val k = key() // A temporarily locked key must not cause temp deletion or a reset.
    try {
      if (!directory.exists()) return null
      if (!directory.isDirectory || !directory.canRead())
        throw IOException("lite-directory-unreadable")
      if (!formal.exists()) return null
      val bytes =
        FileInputStream(formal).use { input ->
          val output = java.io.ByteArrayOutputStream()
          val chunk = ByteArray(4096)
          while (true) {
            val n = input.read(chunk)
            if (n < 0) break
            if (output.size() + n > LiteFormat.MAX_FILE) throw LiteCorrupt()
            output.write(chunk, 0, n)
          }
          output.toByteArray()
        }
      decryptions++
      return LiteFormat.open(bytes, applicationId, k)
    } catch (e: LiteCorrupt) {
      throw e
    } catch (e: Exception) {
      throw LiteUnavailable(e)
    }
  }

  internal fun removeTemps() {
    try {
      if (!directory.exists()) return
      val files = directory.listFiles() ?: throw IOException("lite-directory-list")
      for (file in files) if (file.name.matches(Regex("state\\.enc\\.[a-f0-9-]{36}\\.tmp"))) {
        if (!file.isFile || !file.delete()) throw IOException("lite-temp-delete")
      }
    } catch (e: Exception) {
      throw LiteUnavailable(e)
    }
  }

  internal fun confirmDurability() {
    try {
      directorySync.sync(directory)
    } catch (e: Exception) {
      throw LiteUnavailable(e)
    }
  }

  internal fun write(state: LiteState) {
    var renamed = false
    var temp: File? = null
    try {
      val bytes = LiteFormat.seal(state, applicationId, key())
      if (bytes.size > LiteFormat.MAX_FILE) throw LiteCorrupt()
      if (!directory.exists() && !directory.mkdirs()) throw IOException("lite-directory-create")
      cut.at("before-write")
      temp = File(directory, "state.enc." + UUID.randomUUID() + ".tmp")
      if (!temp.createNewFile()) throw IOException("lite-temp-exists")
      FileOutputStream(temp).use { output ->
        val half = bytes.size / 2
        output.write(bytes, 0, half)
        cut.at("half-temp")
        output.write(bytes, half, bytes.size - half)
        output.fd.sync()
        cut.at("temp-fsync")
      }
      if (!temp.renameTo(formal)) throw IOException("lite-rename")
      renamed = true
      cut.at("rename")
      directorySync.sync(directory)
      writes++
      cut.at("directory-fsync")
    } catch (e: Exception) {
      if (!renamed && temp?.exists() == true) temp.delete()
      throw LiteWriteFailure(renamed, e)
    }
  }
}
