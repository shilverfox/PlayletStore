package org.foundation.session.lite.debug

import org.foundation.session.lite.LiteIdentityPort

/** Trusted native App composition only; JS cannot replace the authority or physical root. */
object PortableDebugHost {
  class Configuration(val domain: LiteDebugDomain, val port: () -> LiteIdentityPort)

  @Volatile private var configuration: Configuration? = null

  @Synchronized
  fun configure(value: Configuration) {
    check(configuration == null || configuration === value)
    configuration = value
  }

  fun required(): Configuration = checkNotNull(configuration) { "E_DEBUG_OWNER_CONFIGURATION" }
}
