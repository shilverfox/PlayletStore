package com.boilerplate

import org.foundation.appstore.AppStoreHostConfiguration
import org.foundation.appstore.FoundationAppStoreConfiguration

/** Only trusted variant-generated native constants enter the immutable process catalog. */
internal object FoundationAppStoreHostAdapter {
  fun configure() {
    FoundationAppStoreConfiguration.configure(AppStoreHostConfiguration(
      FoundationAppStoreTargets.scope, FoundationAppStoreTargets.targets
    ))
  }
}
