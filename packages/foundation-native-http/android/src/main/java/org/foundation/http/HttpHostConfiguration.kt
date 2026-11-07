package org.foundation.http

import okhttp3.HttpUrl

/** Trusted native configuration only. No RN method can replace or relax these services. */
class HttpHostConfiguration(
    val sessionService: NativeHttpSessionService? = null,
    val transportPolicy: HttpTransportPolicy = HttpsOnlyHttpTransportPolicy,
    val sessionV3: NativeHttpSessionServiceV3? = null,
    val controlAuthorizationPolicy: HttpControlAuthorizationPolicy = DenyControlAuthorizationPolicy,
    val moduleFactory: ((com.facebook.react.bridge.ReactApplicationContext) -> com.facebook.react.bridge.ReactContextBaseJavaModule)? = null,
)

fun interface HttpTransportPolicy {
  fun allows(url: HttpUrl): Boolean
}

object HttpsOnlyHttpTransportPolicy : HttpTransportPolicy {
  override fun allows(url: HttpUrl): Boolean = url.isHttps
}

/**
 * Compiled host allowlist for external-audience credentials. It never permits access to a native
 * Session credential and is consulted for text requests only.
 */
fun interface HttpControlAuthorizationPolicy {
  fun allows(moduleId: String, url: HttpUrl): Boolean

  fun allowsRequest(moduleId: String, url: HttpUrl, method: String): Boolean = allows(moduleId, url)

  fun allowsRequestBody(moduleId: String, url: HttpUrl, method: String, body: String?): Boolean =
      allowsRequest(moduleId, url, method)
}

object DenyControlAuthorizationPolicy : HttpControlAuthorizationPolicy {
  override fun allows(moduleId: String, url: HttpUrl) = false
}
