package android.security.keystore

import java.security.spec.AlgorithmParameterSpec

class KeyGenParameterSpec : AlgorithmParameterSpec {
  class Builder(alias: String, purposes: Int) {
    fun setKeySize(value: Int) = this

    fun setDigests(vararg value: String) = this

    fun build() = KeyGenParameterSpec()
  }
}

object KeyProperties {
  const val KEY_ALGORITHM_HMAC_SHA256 = "HmacSHA256"
  const val PURPOSE_SIGN = 4
  const val PURPOSE_VERIFY = 8
  const val DIGEST_SHA256 = "SHA-256"
}
