package org.foundation.http.lite

import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.CompletableFuture
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

class LiteHttpScope(
    val namespace: String,
    internal val bearer: String?,
    internal val check: () -> Unit,
    internal val enter: ((() -> Unit)) -> AutoCloseable,
)

data class LiteHttpResult(
    val status: Int,
    val body: String?,
    val handle: String?,
    val bytes: Long,
    val headers: Map<String, String> = emptyMap(),
    val sha256: String? = null,
)

class LiteHttpFuture : CompletableFuture<LiteHttpResult>() {
  val drained = CompletableFuture<Unit>()
}

class LiteNetworkDomain(
    private val root: File,
    private val origin: String,
    private val allow: (okhttp3.HttpUrl) -> Boolean,
    client: OkHttpClient = OkHttpClient(),
    private val sync: (File) -> Unit,
) {
  // No redirects or cookie persistence can move native credentials to a different origin.
  private val client =
      client
          .newBuilder()
          .followRedirects(false)
          .followSslRedirects(false)
          .cookieJar(okhttp3.CookieJar.NO_COOKIES)
          .callTimeout(30, java.util.concurrent.TimeUnit.SECONDS)
          .build()
  private val workers =
      java.util.concurrent.ThreadPoolExecutor(
          0,
          64,
          60,
          java.util.concurrent.TimeUnit.SECONDS,
          java.util.concurrent.SynchronousQueue(),
          java.util.concurrent.ThreadFactory {
            Thread(it, "FoundationLite-Network").apply { isDaemon = true }
          },
          java.util.concurrent.ThreadPoolExecutor.AbortPolicy(),
      )

  fun execute(
      scope: LiteHttpScope,
      url: String,
      method: String = "GET",
      body: String? = null,
      download: Boolean = false,
      headers: Map<String, String> = emptyMap(),
  ): LiteHttpFuture = executeChecked(scope, url, method, body, download, headers, null, 1048576)

  /** Only trusted native policy may opt into external audience credentials/origins. */
  fun executeControl(
      scope: LiteHttpScope,
      url: String,
      method: String,
      body: String?,
      headers: Map<String, String>,
      maxResponseBytes: Int,
      authorize: (okhttp3.HttpUrl) -> Unit
  ): LiteHttpFuture {
    require(maxResponseBytes in 1..1048576)
    return executeChecked(scope, url, method, body, false, headers, authorize, maxResponseBytes)
  }

  private fun executeChecked(
      scope: LiteHttpScope,
      url: String,
      method: String,
      body: String?,
      download: Boolean,
      headers: Map<String, String>,
      control: ((okhttp3.HttpUrl) -> Unit)?,
      maxResponseBytes: Int
  ): LiteHttpFuture {
    val result = LiteHttpFuture()
    try {
      scope.check()
      require(scope.namespace.matches(Regex("[a-f0-9]{64}")))
      val parsed = url.toHttpUrlOrNull() ?: error("E_LITE_HTTP_URL")
      val expected = origin.toHttpUrlOrNull() ?: error("E_LITE_HTTP_ORIGIN")
      if (control != null) control(parsed)
      require(
          (control != null ||
              (allow(parsed) &&
                  parsed.scheme == expected.scheme &&
                  parsed.host == expected.host &&
                  parsed.port == expected.port)) &&
              parsed.username.isEmpty() &&
              parsed.password.isEmpty() &&
              parsed.fragment == null) {
            "E_LITE_HTTP_ORIGIN"
          }
      require(method in setOf("GET", "POST", "PUT", "DELETE") && (!download || method == "GET"))
      require(body == null || body.toByteArray().size <= 131072)
      require(headers.size <= 32)
      headers.forEach { (name, value) ->
        require(
            name.matches(Regex("[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}")) &&
                name.lowercase() !in
                    (if (control == null)
                        setOf("authorization", "cookie", "proxy-authorization", "host")
                    else setOf("cookie", "proxy-authorization", "host")) &&
                value.length <= 4096 &&
                value.none { it.code < 32 || it.code == 127 }) {
              "E_LITE_HTTP_HEADERS"
            }
      }
      if (control != null) {
        check(scope.bearer == null)
        headers.entries
            .firstOrNull { it.key.equals("authorization", true) }
            ?.let { require(it.value.startsWith("Bearer ") && it.value.length in 8..4096) }
      }
      val request =
          Request.Builder()
              .url(parsed)
              .apply {
                headers.forEach { (name, value) -> header(name, value) }
                scope.bearer?.let { header("Authorization", "Bearer " + it) }
                val bytes =
                    if (method in setOf("POST", "PUT"))
                        (body ?: "").toRequestBody("application/json".toMediaType())
                    else if (body != null) body.toRequestBody("application/json".toMediaType())
                    else null
                method(method, bytes)
              }
              .build()
      val call = client.newCall(request)
      result.whenComplete { _, _ -> if (result.isCancelled) call.cancel() }
      val lease = scope.enter { call.cancel() }
      try {
        workers.execute {
          var temp: File? = null
          var target: File? = null
          try {
            scope.check()
            val response =
                call.execute().use { response ->
                  val handle = if (download) java.util.UUID.randomUUID().toString() else null
                  if (download) {
                    val directory = File(root, scope.namespace)
                    check(directory.isDirectory || directory.mkdirs())
                    temp = File(directory, handle + ".tmp")
                    target = File(directory, handle!!)
                  }
                  val output =
                      if (download) FileOutputStream(temp!!) else java.io.ByteArrayOutputStream()
                  var count = 0L
                  val digest = java.security.MessageDigest.getInstance("SHA-256")
                  try {
                    response.body?.byteStream()?.use { input ->
                      val chunk = ByteArray(8192)
                      while (true) {
                        val n = input.read(chunk)
                        if (n < 0) break
                        count += n
                        require(count <= (if (download) 8388608 else maxResponseBytes)) {
                          "E_LITE_HTTP_SIZE"
                        }
                        scope.check()
                        output.write(chunk, 0, n)
                        digest.update(chunk, 0, n)
                      }
                    }
                    scope.check()
                    if (output is FileOutputStream) output.fd.sync()
                  } finally {
                    output.close()
                  }
                  if (download) {
                    scope.check()
                    check(temp!!.renameTo(target!!))
                    sync(target!!.parentFile)
                  }
                  LiteHttpResult(
                      response.code,
                      if (download) null
                      else (output as java.io.ByteArrayOutputStream).toString("UTF-8"),
                      handle,
                      count,
                      response.headers.toMap().filterKeys {
                        it.lowercase() !in setOf("set-cookie", "set-cookie2")
                      },
                      if (download)
                          digest.digest().joinToString("") { "%02x".format(it.toInt() and 255) }
                      else null,
                  )
                }
            scope.check()
            result.complete(response)
          } catch (e: Throwable) {
            target?.delete()
            result.completeExceptionally(e)
          } finally {
            temp?.delete()
            lease.close()
            result.drained.complete(Unit)
          }
        }
      } catch (e: Throwable) {
        lease.close()
        call.cancel()
        throw e
      }
    } catch (e: Throwable) {
      result.completeExceptionally(e)
      result.drained.complete(Unit)
    }
    return result
  }

  fun cleanup(targetNamespace: String) {
    require(targetNamespace.matches(Regex("[a-f0-9]{64}")))
    if (root.exists()) {
      for (file in root.listFiles() ?: error("E_LITE_HTTP_IO")) if (file.name != targetNamespace)
          check(file.deleteRecursively())
      sync(root)
    }
  }
}
