package org.foundation.appstore

import java.util.Collections

/** Trusted native build input. No JS method accepts or changes this value. */
class AppStoreHostConfiguration(
  scope: Map<String, String> = emptyMap(),
  targets: List<Map<String, String>> = emptyList()
) {
  val scope: Map<String, String> = Collections.unmodifiableMap(LinkedHashMap(scope))
  val targets: List<Map<String, String>> = Collections.unmodifiableList(targets.map {
    Collections.unmodifiableMap(LinkedHashMap(it))
  })
  override fun equals(other: Any?): Boolean = other is AppStoreHostConfiguration && scope == other.scope && targets == other.targets
  override fun hashCode(): Int = 31 * scope.hashCode() + targets.hashCode()
}

/** One process policy. Native package creation or the first read freezes empty defaults. */
object FoundationAppStoreConfiguration {
  private var frozen = false
  private var current = AppStoreHostConfiguration()
  @Synchronized fun configure(configuration: AppStoreHostConfiguration) {
    if (frozen && current != configuration) throw IllegalStateException("E_CONFIGURATION_FROZEN")
    current = AppStoreHostConfiguration(configuration.scope, configuration.targets)
    frozen = true
  }
  @Synchronized internal fun snapshot(): AppStoreHostConfiguration {
    frozen = true
    return current
  }
}
