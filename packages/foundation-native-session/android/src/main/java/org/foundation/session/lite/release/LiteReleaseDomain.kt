package org.foundation.session.lite

import android.content.Context
import com.facebook.react.bridge.ReactApplicationContext
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.TimeUnit
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.foundation.boot.FoundationBootLedger
import org.foundation.files.FoundationNativeModuleLocks
import org.foundation.session.FoundationInstalledModulePolicyV3
import org.foundation.storage.FoundationResourceJsonV3
import org.json.JSONObject

class LiteReleaseHostConfiguration(
    val policy: () -> FoundationInstalledModulePolicyV3,
    val evaluate: (ReactApplicationContext, ByteArray, String) -> Boolean,
)

/**
 * Public immutable code cache, guarded by the current in-memory identity+realm. No Session
 * transaction, business fact, admission receipt or persistent fence.
 */
class LiteReleaseDomain(
    private val context: Context,
    private val configuration: LiteReleaseHostConfiguration,
) : LiteCleanupDomain {
  override val name = "release"
  private val files = LiteReleaseFiles(context, configuration.policy)
  private val client =
      OkHttpClient.Builder()
          .followRedirects(false)
          .followSslRedirects(false)
          .cookieJar(okhttp3.CookieJar.NO_COOKIES)
          .build()
  private val monitor = Object()
  private val runtimes = mutableMapOf<String, Runtime>()
  private val executed = mutableMapOf<String, Pair<String, MutableSet<String>>>()
  private var launchKey: String? = null

  private class Runtime(val port: LiteIdentityPort, val ticket: IdentityTicket, context: Context) {
    val locks = FoundationNativeModuleLocks(context)
    var closed = false
    val flights = LiteReleaseFlights()
    var drained = false
    val calls = mutableMapOf<String, Call>()
    val cancelledTasks = mutableSetOf<String>()
  }

  private fun check(runtime: Runtime) {
    synchronized(monitor) { check(!runtime.closed) { "E_RELEASE_RUNTIME_CLOSED" } }
    runtime.port.assertCurrent(runtime.ticket)
  }

  fun open(port: LiteIdentityPort): String {
    val ticket = port.capture()
    configuration.policy().releaseConfiguration(ticket.identity.environment)
    return synchronized(monitor) {
      if (runtimes.size >= 64) runtimes.entries.removeAll { it.value.drained }
      check(runtimes.size < 64) { "E_RELEASE_RUNTIME_CAPACITY" }
      val token = "rel-lite:" + UUID.randomUUID()
      runtimes[token] = Runtime(port, ticket, context)
      token
    }
  }

  private fun runtime(token: String, port: LiteIdentityPort): Runtime {
    val value = synchronized(monitor) { runtimes[token] ?: error("E_RELEASE_RUNTIME_CLOSED") }
    val current = port.capture()
    check(current.identity == value.ticket.identity && current.realm === value.ticket.realm) {
      "E_LITE_STALE"
    }
    check(value)
    return value
  }

  private fun <T> work(token: String, port: LiteIdentityPort, body: (Runtime, () -> Unit) -> T): T {
    val runtime = runtime(token, port)
    return runtime.flights
        .enter(runtime.port, runtime.ticket) {
          synchronized(monitor) { runtime.calls.values.toList() }.forEach { it.cancel() }
        }
        .use { flight ->
          val checkpoint = {
            check(runtime)
            flight.checkpoint()
          }
          checkpoint()
          val result = body(runtime, checkpoint)
          checkpoint()
          result
        }
  }

  fun close(token: String) {
    val runtime =
        synchronized(monitor) {
          val value = runtimes[token] ?: return
          value.closed = true
          value.calls.values.toList().forEach { it.cancel() }
          value
        }
    runtime.flights.close()
    runtime.locks.close()
    synchronized(monitor) { runtime.drained = true }
    // Keep the closed-and-drained fact for negative release/cancel from this bridge.
  }

  override fun cleanup(targetIdentity: LiteIdentity) {
    synchronized(monitor) { runtimes.keys.toList() }.forEach(::close)
  }

  fun acquire(token: String, port: LiteIdentityPort, name: String, timeoutMs: Long): String =
      work(token, port) { runtime, checkpoint ->
        runtime.locks.acquire(name, timeoutMs, checkpoint)
      }

  // Releasing actual locks stays legal after identity retirement.
  fun release(token: String, lock: String) {
    val runtime = synchronized(monitor) { runtimes[token] ?: error("E_RELEASE_RUNTIME_CLOSED") }
    runtime.locks.release(lock)
  }

  fun file(token: String, port: LiteIdentityPort, input: JSONObject): Any? =
      work(token, port) { _, checkpoint -> files.file(input, checkpoint) }

  private fun <T> call(
      runtime: Runtime,
      task: String,
      request: Request,
      timeoutMs: Long,
      work: (okhttp3.Response, () -> Unit) -> T
  ): T {
    require(timeoutMs in 1..60000) { "E_RELEASE_TIMEOUT" }
    val call = client.newCall(request)
    call.timeout().timeout(timeoutMs, TimeUnit.MILLISECONDS)
    synchronized(monitor) {
      check(!runtime.closed) { "E_RELEASE_RUNTIME_CLOSED" }
      check(
          task.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")) &&
              task !in runtime.calls &&
              runtime.cancelledTasks.size < 4096) {
            "E_RELEASE_TASK"
          }
      check(task !in runtime.cancelledTasks) { "E_RELEASE_TASK_CANCELLED" }
      runtime.calls[task] = call
    }
    val checkpoint = {
      check(runtime)
      synchronized(monitor) {
        check(task !in runtime.cancelledTasks && !call.isCanceled()) { "E_RELEASE_TASK_CANCELLED" }
      }
    }
    try {
      return call.execute().use { response ->
        checkpoint()
        work(response, checkpoint)
      }
    } finally {
      synchronized(monitor) {
        runtime.calls.remove(task)
        monitor.notifyAll()
      }
    }
  }

  fun cancelTask(token: String, task: String) {
    val runtime = synchronized(monitor) { runtimes[token] ?: return }
    val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30)
    synchronized(monitor) {
      check(runtime.cancelledTasks.size < 4096 || task in runtime.cancelledTasks) {
        "E_RELEASE_TASK"
      }
      runtime.cancelledTasks.add(task)
      runtime.calls[task]?.cancel()
      while (task in runtime.calls) {
        check(System.nanoTime() < deadline) { "E_RELEASE_DRAIN_TIMEOUT" }
        monitor.wait(20)
      }
    }
  }

  private fun requestHeaders(raw: JSONObject, builder: Request.Builder) {
    check(raw.length() <= 16) { "E_RELEASE_HEADERS" }
    for (key in raw.keys()) {
      check(key.lowercase() in setOf("authorization", "accept", "content-type", "x-request-id")) {
        "E_RELEASE_HEADERS"
      }
      val value = raw.getString(key)
      check(value.length in 1..16384 && !value.contains('\r') && !value.contains('\n')) {
        "E_RELEASE_HEADERS"
      }
      builder.header(key, value)
    }
  }

  fun request(token: String, port: LiteIdentityPort, input: JSONObject): JSONObject =
      work(token, port) { runtime, checkpoint ->
        FoundationResourceJsonV3.exact(
            input, setOf("taskId", "url", "method", "headers", "body", "timeoutMs"))
        val url = input.getString("url").toHttpUrl()
        val method = input.getString("method")
        val body = if (input.isNull("body")) null else input.getString("body")
        val policy = configuration.policy()
        policy.releaseConfiguration(runtime.ticket.identity.environment)
        check(
            policy.allowsRequest("host-release", url, method) &&
                policy.allowsRequestBody("host-release", url, method, body)) {
              "E_MODULE_NOT_AUTHORIZED"
            }
        val builder = Request.Builder().url(url)
        requestHeaders(input.getJSONObject("headers"), builder)
        builder.method(method, body?.toRequestBody("application/json".toMediaType()))
        call(runtime, input.getString("taskId"), builder.build(), input.getLong("timeoutMs")) {
            response,
            taskCheck ->
          val out = java.io.ByteArrayOutputStream()
          response.body?.byteStream()?.use { stream ->
            val buffer = ByteArray(8192)
            while (true) {
              checkpoint()
              taskCheck()
              val n = stream.read(buffer)
              if (n < 0) break
              check(out.size() + n <= 1048576) { "E_RELEASE_RESPONSE_SIZE" }
              out.write(buffer, 0, n)
            }
          }
          checkpoint()
          val headers = JSONObject()
          for (key in response.headers.names()) if (key.lowercase() != "set-cookie")
              headers.put(key, response.header(key))
          JSONObject()
              .put("status", response.code)
              .put("headers", headers)
              .put("bodyText", out.toString("UTF-8"))
        }
      }

  fun download(token: String, port: LiteIdentityPort, input: JSONObject): JSONObject =
      work(token, port) { runtime, checkpoint ->
        FoundationResourceJsonV3.exact(
            input, setOf("taskId", "stage", "moduleLockToken", "artifact", "filePath", "grant"))
        val stage = input.getString("stage")
        check(stage.matches(Regex("staging/modules-release-v3-[A-Za-z0-9][A-Za-z0-9._-]{0,255}"))) {
          "E_RELEASE_PATH"
        }
        val filePath = input.getString("filePath")
        val grant = input.getJSONObject("grant")
        FoundationResourceJsonV3.exact(grant, setOf("url", "headers"))
        val headers = grant.getJSONObject("headers")
        FoundationResourceJsonV3.exact(headers, setOf("Authorization"))
        check(headers.getString("Authorization").matches(Regex("Bearer [A-Za-z0-9._~+/-]+=*"))) {
          "E_RELEASE_HEADERS"
        }
        val url = grant.getString("url").toHttpUrl()
        val file =
            configuration
                .policy()
                .authorizeReleaseDownload(
                    input.getJSONObject("artifact"),
                    filePath,
                    url,
                    runtime.ticket.identity.environment)
        val builder = Request.Builder().url(url)
        requestHeaders(grant.getJSONObject("headers"), builder)
        call(runtime, input.getString("taskId"), builder.build(), 60000) { response, taskCheck ->
          check(response.code == 200) { "E_RELEASE_DOWNLOAD_HTTP" }
          files.physical.withModuleAccess(input.getString("moduleLockToken")) { held ->
            val physicalCheck = {
              held()
              checkpoint()
              taskCheck()
            }
            files.physical.copyIntoStage(
                stage,
                filePath,
                checkNotNull(response.body).byteStream(),
                file.getLong("size"),
                file.getString("sha256"),
                physicalCheck) { publish ->
                  physicalCheck()
                  publish()
                  JSONObject()
                      .put("size", file.getLong("size"))
                      .put("sha256", file.getString("sha256"))
                }
          }
        }
      }

  @OptIn(com.facebook.react.common.annotations.FrameworkAPI::class)
  fun evaluate(
      token: String,
      port: LiteIdentityPort,
      caller: ReactApplicationContext,
      input: JSONObject
  ): Boolean =
      work(token, port) { runtime, checkpoint ->
        FoundationResourceJsonV3.exact(
            input, setOf("moduleLockToken", "moduleId", "artifactId", "relativePath", "launch"))
        val callerRuntime = caller.javaScriptContextHolder?.get() ?: 0L
        check(callerRuntime != 0L) { "E_RELEASE_CALLER_REALM" }
        val module = input.getString("moduleId")
        val artifact = input.getString("artifactId")
        val relative = input.getString("relativePath")
        check(
            module.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}")) &&
                artifact.matches(Regex("sha256:[a-f0-9]{64}")) &&
                relative.length in 1..1024 &&
                relative.split('/').all {
                  it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]{0,255}")) && it != "." && it != ".."
                }) {
              "E_RELEASE_PATH"
            }
        val policy = configuration.policy()
        val config = policy.releaseConfiguration(runtime.ticket.identity.environment)
        val launch = input.getJSONObject("launch")
        FoundationResourceJsonV3.exact(
            launch, setOf("scopeKey", "releaseId", "launchId", "generation"))
        val expectedScope =
            MessageDigest.getInstance("SHA-256")
                .digest(
                    FoundationResourceJsonV3.utf8(
                        FoundationResourceJsonV3.canonical(config.getJSONObject("scope"))))
                .joinToString("") { "%02x".format(it) }
        check(launch.getString("scopeKey") == expectedScope) { "E_RELEASE_SCOPE" }
        val bytes =
            files.physical.withModuleAccess(
                if (input.isNull("moduleLockToken")) null
                else input.getString("moduleLockToken")) { held ->
                  checkpoint()
                  held()
                  val value =
                      files.physical.readScriptBytes(
                          "installed/release/$module/${artifact.substring(7)}/$relative")
                  val hash =
                      MessageDigest.getInstance("SHA-256").digest(value).joinToString("") {
                        "%02x".format(it)
                      }
                  val manifest =
                      policy.assertArtifactFile(
                          "release/$module", module, artifact, relative, value.size.toLong(), hash)
                  check(manifest.getString("bundleFormat") == "repack-federation-js") {
                    "E_RELEASE_SCRIPT_FORMAT"
                  }
                  val text =
                      Charsets.UTF_8.newDecoder()
                          .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
                          .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT)
                          .decode(java.nio.ByteBuffer.wrap(value))
                          .toString()
                  check(!text.contains('\u0000')) { "E_RELEASE_SCRIPT_FORMAT" }
                  held()
                  checkpoint()
                  value
                }
        policy.authorizeInstalledModule(module)
        val boot = FoundationBootLedger.snapshot(context).getString("bootId")
        FoundationBootLedger.withReleaseLaunchGate(
            context,
            boot,
            launch.getString("scopeKey"),
            launch.getString("releaseId"),
            launch.getString("launchId"),
            launch.getLong("generation")) {
              checkpoint()
              synchronized(monitor) {
                val key = FoundationResourceJsonV3.canonical(launch)
                if (launchKey != key) {
                  executed.clear()
                  launchKey = key
                }
                val previous = executed[module]
                check(previous == null || previous.first == artifact) {
                  "E_RELEASE_COMPOSITION_CHANGED"
                }
                val paths =
                    previous?.second
                        ?: mutableSetOf<String>().also { executed[module] = artifact to it }
                check(paths.add(relative)) { "E_RELEASE_EXECUTION_CONSUMED" }
              }
            }
        checkpoint()
        check(caller.javaScriptContextHolder?.get() == callerRuntime) { "E_RELEASE_CALLER_REALM" }
        configuration.evaluate(
            caller, bytes, "foundation-release-lite://$module/$artifact/$relative")
      }
}
