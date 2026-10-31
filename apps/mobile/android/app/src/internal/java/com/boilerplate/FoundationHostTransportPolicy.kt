package com.boilerplate

import okhttp3.HttpUrl
import org.foundation.image.TransportPolicy
import org.foundation.http.HttpTransportPolicy

/** Transport allowance is selected by the native build boundary. */
internal object FoundationHostTransportPolicy : TransportPolicy, HttpTransportPolicy {
  override fun allows(url: HttpUrl): Boolean =
      url.isHttps ||
          (BuildConfig.FOUNDATION_INTERNAL_HOST &&
              url.scheme == "http" &&
              url.host in setOf("localhost", "127.0.0.1"))
}
