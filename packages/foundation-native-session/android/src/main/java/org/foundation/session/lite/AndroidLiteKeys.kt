package org.foundation.session.lite

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/** Android APIs are confined to this adapter; never exports key material. */
class AndroidLiteKeys(private val alias: String = ALIAS) : LiteKeySource {
  companion object {
    const val ALIAS = "foundation.session.lite.aes.v1"
  }

  @Synchronized
  override fun key(): SecretKey {
    try {
      val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      if (store.containsAlias(alias)) return store.getKey(alias, null) as SecretKey
      return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        .apply {
          init(
            KeyGenParameterSpec.Builder(
                alias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
              )
              .setKeySize(256)
              .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
              .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
              .setRandomizedEncryptionRequired(true)
              .build()
          )
        }
        .generateKey()
    } catch (e: Exception) {
      throw LiteUnavailable(e)
    }
  }
}

/** P2 caller must retain one owner for this noBackupFilesDir for the process lifetime. */
object AndroidLiteStore {
  private var owner: LiteOwner? = null
  private var ownerPath: String? = null

  @Synchronized
  fun owner(context: Context, environment: String, domains: List<LiteCleanupDomain>): LiteOwner {
    val path = File(context.noBackupFilesDir, "foundation-session-lite").canonicalPath
    owner?.let {
      check(path == ownerPath) { "lite-owner-path-conflict" }
      return it
    }
    return LiteOwner(create(context), environment, domains).also {
      owner = it
      ownerPath = path
    }
  }

  fun create(context: Context): LiteStore =
    LiteStore(
      File(context.noBackupFilesDir, "foundation-session-lite"),
      context.packageName,
      AndroidLiteKeys(),
      LiteDirectorySync { dir ->
        val fd = Os.open(dir.absolutePath, OsConstants.O_RDONLY, 0)
        try {
          check(OsConstants.S_ISDIR(Os.fstat(fd).st_mode)) { "lite-not-directory" }
          Os.fsync(fd)
        } finally {
          Os.close(fd)
        }
      },
    )
}
