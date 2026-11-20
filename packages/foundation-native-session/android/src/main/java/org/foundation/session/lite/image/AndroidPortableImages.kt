package org.foundation.session.lite.image

import android.content.Context
import android.graphics.BitmapFactory
import java.io.File
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.foundation.session.lite.*

/** Real cancellable transport, separate Keystore key, bounded format decoder. */
object AndroidPortableImages {
  fun create(
      context: Context,
      allow: (okhttp3.HttpUrl) -> Boolean,
      authorization: (IdentityTicket, okhttp3.HttpUrl) -> String,
      current: (IdentityTicket) -> Unit,
  ): LiteImageDomain {
    val key by lazy { AndroidLiteImageKeys().key() }
    val client =
        OkHttpClient.Builder()
            .followRedirects(false)
            .followSslRedirects(false)
            .cookieJar(okhttp3.CookieJar.NO_COOKIES)
            .callTimeout(30, java.util.concurrent.TimeUnit.SECONDS)
            .build()
    val workers =
        Executors.newFixedThreadPool(4) {
          Thread(it, "FoundationLite-ImageHTTP").apply { isDaemon = true }
        }
    return LiteImageDomain(
        File(context.cacheDir, "foundation-images-lite"),
        { key },
        AndroidLiteHost::sync,
        { ticket, uri, public ->
          val url = uri.toHttpUrl()
          check(
              allow(url) &&
                  url.username.isEmpty() &&
                  url.password.isEmpty() &&
                  url.fragment == null) {
                "E_IMAGE_ORIGIN"
              }
          current(ticket)
          val request =
              Request.Builder()
                  .url(url)
                  .apply { if (!public) header("Authorization", authorization(ticket, url)) }
                  .build()
          val call = client.newCall(request)
          val result = CompletableFuture<ByteArray>()
          val drained = CompletableFuture<Unit>()
          workers.execute {
            try {
              val bytes =
                  call.execute().use { response ->
                    check(response.isSuccessful) { "E_IMAGE_HTTP" }
                    checkNotNull(response.body).byteStream().use { input ->
                      val out = java.io.ByteArrayOutputStream()
                      val chunk = ByteArray(8192)
                      while (true) {
                        val n = input.read(chunk)
                        if (n < 0) break
                        check(out.size() + n <= 8388608) { "E_IMAGE_SIZE" }
                        current(ticket)
                        out.write(chunk, 0, n)
                      }
                      out.toByteArray()
                    }
                  }
              current(ticket)
              result.complete(bytes)
            } catch (error: Throwable) {
              result.completeExceptionally(error)
            } finally {
              drained.complete(Unit)
            }
          }
          object : ImageFlight {
            override val bytes = result
            override val drained = drained

            override fun cancel() {
              call.cancel()
            }
          }
        },
        ::validate)
  }

  fun validate(bytes: ByteArray) {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    require(
        bounds.outMimeType in setOf("image/png", "image/jpeg") &&
            bounds.outWidth > 0 &&
            bounds.outHeight > 0 &&
            bounds.outWidth.toLong() * bounds.outHeight <= 33554432) {
          "E_IMAGE_FORMAT"
        }
  }
}
