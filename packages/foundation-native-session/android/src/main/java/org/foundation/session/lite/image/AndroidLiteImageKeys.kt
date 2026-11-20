package org.foundation.session.lite.image

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/** Independent App-UID key; never reads Session files or installation secrets. */
class AndroidLiteImageKeys {
  fun key(): SecretKey =
      synchronized(monitor) {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = store.getKey(alias, null)
        if (existing != null) {
          check(existing is SecretKey && existing.algorithm == "AES")
          existing
        } else
            KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
              init(
                  KeyGenParameterSpec.Builder(
                          alias,
                          KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                      )
                      .setKeySize(256)
                      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                      .setRandomizedEncryptionRequired(true)
                      .build())
              generateKey()
            }
      }

  private companion object {
    val monitor = Any()
    const val alias = "foundation.image.lite.aes.v1"
  }
}
