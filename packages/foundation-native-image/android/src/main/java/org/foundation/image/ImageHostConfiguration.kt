package org.foundation.image

import android.content.Context
import okhttp3.HttpUrl
import org.foundation.storage.ResourceSessionAuthorityV3

/**
 * Native configuration only. Neither provider nor transport can be replaced through the JS
 * protocol.
 */
fun interface TransportPolicy {
  fun allows(url: HttpUrl): Boolean
}

object HttpsOnlyTransportPolicy : TransportPolicy {
  override fun allows(url: HttpUrl) = url.isHttps
}

class ImageHostConfiguration(
    val installationProvider: InstallationProvider? = null,
    val transportPolicy: TransportPolicy = HttpsOnlyTransportPolicy,
    val sessionAuthorityV3: ResourceSessionAuthorityV3? = null,
)
