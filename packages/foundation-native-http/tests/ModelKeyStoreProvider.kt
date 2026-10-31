package org.foundation.http

import java.security.*
import java.security.cert.Certificate
import java.io.InputStream
import java.io.OutputStream
import java.util.*

/**
 * An explicit absent-managed-marker KeyStore model for V1/V2 regression tests. It does not
 * implement signing/storage; V3 Keystore is exercised on ART.
 */
class ModelKeyStoreProvider :
    Provider("AndroidKeyStore", 1.0, "Explicit JVM HTTP regression model") {
  init {
    put("KeyStore.AndroidKeyStore", ModelKeyStoreSpi::class.java.name)
  }
}

class ModelKeyStoreSpi : KeyStoreSpi() {
  override fun engineGetKey(alias: String, password: CharArray?): Key? = null

  override fun engineGetCertificateChain(alias: String): Array<Certificate>? = null

  override fun engineGetCertificate(alias: String): Certificate? = null

  override fun engineGetCreationDate(alias: String): Date? = null

  override fun engineSetKeyEntry(
      alias: String,
      key: Key,
      password: CharArray?,
      chain: Array<out Certificate>?
  ) {
    error("No signing model")
  }

  override fun engineSetKeyEntry(alias: String, key: ByteArray, chain: Array<out Certificate>?) {
    error("No signing model")
  }

  override fun engineSetCertificateEntry(alias: String, cert: Certificate) {
    error("No signing model")
  }

  override fun engineDeleteEntry(alias: String) {}

  override fun engineAliases(): Enumeration<String> = Collections.emptyEnumeration()

  override fun engineContainsAlias(alias: String) = false

  override fun engineSize() = 0

  override fun engineIsKeyEntry(alias: String) = false

  override fun engineIsCertificateEntry(alias: String) = false

  override fun engineGetCertificateAlias(cert: Certificate): String? = null

  override fun engineStore(stream: OutputStream?, password: CharArray?) {}

  override fun engineLoad(stream: InputStream?, password: CharArray?) {}
}
