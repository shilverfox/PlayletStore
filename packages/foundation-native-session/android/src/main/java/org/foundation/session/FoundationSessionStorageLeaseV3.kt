package org.foundation.session

import java.io.ByteArrayOutputStream
import javax.crypto.Mac
import javax.crypto.SecretKey
import org.foundation.storage.StorageLeaseBindingV3

/** Fixed storage-lease-v3 canonical encoding, never a generic signing surface. */
internal object FoundationSessionStorageLeaseV3 {
  fun canonical(binding: StorageLeaseBindingV3): ByteArray {
    val output = ByteArrayOutputStream()
    fun u64(number: Long) {
      require(number in 0..9007199254740991L)
      repeat(8) { index -> output.write(((number ushr ((7 - index) * 8)) and 255).toInt()) }
    }
    fun text(value: String) {
      require(value.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")))
      val bytes = value.toByteArray(Charsets.US_ASCII)
      repeat(4) { index -> output.write((bytes.size ushr ((3 - index) * 8)) and 255) }
      output.write(bytes)
    }
    output.write("storage-lease-v3\u0000".toByteArray(Charsets.US_ASCII))
    u64(binding.formatVersion.toLong())
    val identity = binding.identity
    text(identity.installation)
    text(identity.appId)
    text(identity.environment)
    val account = identity.accountId
    if (account == null) output.write(0)
    else {
      output.write(1)
      text(account)
    }
    u64(identity.generation)
    text(binding.moduleId)
    text(binding.accountEpoch)
    text(binding.bootId)
    text(binding.realmId)
    return output.toByteArray().also { check(it.size <= 4096) }
  }

  fun derive(binding: StorageLeaseBindingV3, key: SecretKey): String {
    require(key.algorithm == "HmacSHA256")
    val message = canonical(binding)
    try {
      val mac = Mac.getInstance("HmacSHA256")
      mac.init(key)
      val tag = mac.doFinal(message)
      try {
        return tag.joinToString("") { "%02x".format(it) }
      } finally {
        tag.fill(0)
      }
    } catch (_: java.security.GeneralSecurityException) {
      throw IllegalStateException("E_CRYPTO_UNAVAILABLE")
    } finally {
      message.fill(0)
    }
  }
}
