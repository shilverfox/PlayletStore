package org.foundation.http

import okhttp3.HttpUrl

/** Trusted native configuration only. No RN method can replace or relax these services. */
class HttpHostConfiguration(
  val sessionService: NativeHttpSessionService? = null,
  val transportPolicy: HttpTransportPolicy = HttpsOnlyHttpTransportPolicy,
)

fun interface HttpTransportPolicy {
  fun allows(url: HttpUrl): Boolean
}

object HttpsOnlyHttpTransportPolicy : HttpTransportPolicy {
  override fun allows(url: HttpUrl): Boolean = url.isHttps
}
