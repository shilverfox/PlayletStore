package org.foundation.http

import android.content.Context
import com.facebook.react.bridge.*
import com.sun.net.httpserver.HttpServer
import java.io.File
import java.net.InetSocketAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.atomic.AtomicLong

/** Executes the real Module/OkHttp with explicit RN/Android models, not ART. */
fun main(args: Array<String>) {
  // OkHttp's JVM global idle pool is not the tested callback authority. All
  // scenario assertions and finally blocks run before exiting this child JVM.
  try {
    runContract(args)
    kotlin.system.exitProcess(0)
  } catch (error: Throwable) {
    error.printStackTrace()
    kotlin.system.exitProcess(1)
  }
}

private fun runContract(args: Array<String>) {
  java.security.Security.addProvider(ModelKeyStoreProvider())
  val base = File(args[1]).apply { mkdirs() }
  val context = ReactApplicationContext(base)
  val identity =
      mapOf<String, Any?>(
          "installation" to "installation-a",
          "appId" to context.packageName,
          "environment" to "development",
          "accountId" to "account-a",
          "generation" to 1L)
  val fence =
      mapOf<String, Any?>(
          "installation" to "installation-a",
          "bootId" to "boot-a",
          "realmId" to "realm-a",
          "environment" to "development",
          "generation" to 1L,
          "revision" to 2L)
  fun request(url: String, v2: Boolean = false) =
      mutableMapOf<String, Any?>(
              "protocolVersion" to if (v2) 2.0 else 1.0,
              "requestId" to "request-a",
              "taskId" to "task-a",
              "moduleId" to "module-a",
              "sessionId" to "session-a",
              "url" to url,
              "method" to "GET",
              "headers" to emptyMap<String, Any?>(),
              "maxResponseBytes" to 1024.0)
          .apply {
            if (v2) {
              put("identity", identity)
              put("fence", fence)
              put("authentication", "native-session")
            }
          }
  fun invoke(
      module: FoundationNetworkModule,
      method: String,
      value: Map<String, Any?>
  ): TestPromise {
    val p = TestPromise()
    when (method) {
      "request" -> module.request(ReadableMap(value), p)
      "download" -> module.download(ReadableMap(value), p)
      "upload" -> module.upload(ReadableMap(value), p)
      "fenced" -> module.requestFenced(ReadableMap(value), p)
      "capabilities" -> module.getCapabilities(ReadableMap(value), p)
      "retire" -> module.retireIdentity(ReadableMap(value), p)
    }
    return p
  }
  if (args[0] == "missing") {
    val module = FoundationNetworkModule(context)
    try {
      check(
          invoke(module, "capabilities", mapOf("protocolVersion" to 2.0)).await().code ==
              "E_SESSION_UNAVAILABLE")
      for (auth in listOf("native-session", "none")) {
        val raw =
            request("https://example.invalid/never-dispatched", true).apply {
              put("authentication", auth)
            }
        check(invoke(module, "fenced", raw).await().code == "E_SESSION_UNAVAILABLE")
      }
      check(
          invoke(module, "retire", mapOf("protocolVersion" to 2.0, "identity" to identity))
              .await()
              .code == "E_SESSION_UNAVAILABLE")
      check(
          invoke(module, "request", request("http://127.0.0.1/not-dispatched")).await().code ==
              "E_INVALID_REQUEST")
    } finally {
      module.invalidate()
    }
    println("PASS missing native service rejects v2 and defaults to HTTPS")
    return
  }
  if (args[0] == "reserved") {
    val module = FoundationNetworkModule(context)
    try {
      for (method in listOf("request", "download", "upload")) for (field in
          listOf("nativeSession", "identity", "fence", "authentication")) {
        val raw = request("https://example.invalid/never-dispatched").apply { put(field, null) }
        check(invoke(module, method, raw).await().code == "E_INVALID_REQUEST") {
          "$method accepted $field"
        }
      }
    } finally {
      module.invalidate()
    }
    println("PASS all three v1 entrypoints reject all four reserved v2 markers")
    return
  }
  val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
  val arrived = CountDownLatch(1)
  val release = CountDownLatch(1)
  val observedAuth = AtomicReference<String?>()
  val arrivals = AtomicInteger()
  server.createContext("/") { exchange ->
    try {
      arrivals.incrementAndGet()
      observedAuth.set(exchange.requestHeaders.getFirst("Authorization"))
      arrived.countDown()
      check(release.await(10, TimeUnit.SECONDS))
      val bytes = "response".toByteArray()
      exchange.sendResponseHeaders(200, bytes.size.toLong())
      exchange.responseBody.use { it.write(bytes) }
    } finally {
      exchange.close()
    }
  }
  server.start()
  if (args[0].startsWith("callback-")) {
    val mode = args[0].removePrefix("callback-").removeSuffix("-retire")
    val retirement = args[0].endsWith("-retire")
    var escaped: (() -> Unit)? = null
    var violation: Throwable? = null
    @Suppress("UNCHECKED_CAST")
    fun <T> execute(work: () -> T): T {
      return when (mode) {
        "none" -> null as T
        "replace-null" -> {
          work()
          null as T
        }
        "replace-forged" -> {
          work()
          mapOf("status" to "forged-provider-receipt") as T
        }
        "swallow" -> {
          try {
            work()
          } catch (e: Throwable) {
            violation = e
          }
          null as T
        }
        "double" -> {
          val result = work()
          try {
            work()
          } catch (e: Throwable) {
            violation = e
          }
          result
        }
        "thread" -> {
          val thread = Thread {
            try {
              work()
            } catch (e: Throwable) {
              violation = e
            }
          }
          thread.start()
          thread.join()
          null as T
        }
        "escape" -> {
          escaped = {
            work()
            Unit
          }
          null as T
        }
        "late" -> {
          val result = work()
          escaped = {
            work()
            Unit
          }
          result
        }
        else -> error("mode")
      }
    }
    val broken =
        object : NativeHttpSessionService {
          override fun <T> withFence(
              identity: Map<String, Any?>,
              fence: Map<String, Any?>,
              authentication: String,
              work: (String?) -> T
          ): T = execute { work("Bearer synthetic-native-only") }

          override fun <T> retireIdentity(identity: Map<String, Any?>, work: () -> T): T =
              execute(work)
        }
    val module =
        FoundationNetworkModule(
            context, HttpHostConfiguration(broken, HttpTransportPolicy { it.host == "127.0.0.1" }))
    val taskField = module.javaClass.getDeclaredField("tasks").apply { isAccessible = true }
    if (mode == "swallow") {
      taskField.set(
          module,
          object : java.util.concurrent.ConcurrentHashMap<String, Any>() {
            override fun containsKey(key: String): Boolean =
                throw IllegalStateException("synthetic task registration failure")

            override val values: MutableCollection<Any>
              get() = throw IllegalStateException("synthetic retirement capture failure")
          })
    }
    try {
      val p =
          if (retirement)
              invoke(module, "retire", mapOf("protocolVersion" to 2.0, "identity" to identity))
          else invoke(module, "fenced", request("http://127.0.0.1:${server.address.port}/", true))
      if (mode.startsWith("replace-")) {
        if (retirement) {
          check(p.await().code == null)
          val receipt = p.value as Map<*, *>
          check(
              receipt["status"] == "retired" &&
                  receipt["protocolVersion"] == 2 &&
                  receipt["identity"] == identity)
        } else {
          check(arrived.await(5, TimeUnit.SECONDS))
          val task = (taskField.get(module) as Map<*, *>).values.single()!!
          val call =
              task.javaClass.getDeclaredField("call").apply { isAccessible = true }.get(task)
                  as okhttp3.Call
          val cancel = TestPromise()
          module.cancel(
              ReadableMap(
                  mapOf(
                      "requestId" to "request-a",
                      "moduleId" to "module-a",
                      "sessionId" to "session-a")),
              cancel)
          check(cancel.await().code == null && cancel.value == true) {
            "finish Boolean was replaced by provider"
          }
          check(p.await().code == "E_CANCELLED" && call.isCanceled())
        }
      } else {
        if (mode == "late" || mode == "escape") {
          if (mode == "late" && !retirement) check(arrived.await(5, TimeUnit.SECONDS))
          try {
            escaped!!()
            error("escaped callback accepted")
          } catch (e: NetworkFenceException) {
            check(e.code == "E_SESSION_UNAVAILABLE")
            violation = e
          }
        }
        if (retirement && mode == "late") {
          check(p.await().code == null)
          check(p.value != null)
        } else check(p.await().code == "E_SESSION_UNAVAILABLE")
      }
      if (mode.startsWith("replace-")) {
        // A legitimate nullable T must survive; presence is tracked by supplier, not T?.
        if (retirement) {
          val method =
              module.javaClass.declaredMethods
                  .single { it.name == "withRetirement" }
                  .apply { isAccessible = true }
          val work: () -> Any? = { null }
          check(method.invoke(module, identity, work) == null)
        } else {
          val method =
              module.javaClass.declaredMethods
                  .single { it.name == "withSessionFence" }
                  .apply { isAccessible = true }
          val invalid: () -> Unit = {}
          val work: (String?) -> Any? = { null }
          check(method.invoke(module, identity, fence, "none", invalid, work) == null)
        }
      }
      check(p.settlements.get() == 1)
      if (mode.startsWith("replace-")) check(violation == null)
      else if (mode == "swallow") check(violation is IllegalStateException)
      else if (mode != "none") check(violation is NetworkFenceException)
      check(arrivals.get() <= 1) { "second HTTP dispatch" }
      val field = module.javaClass.getDeclaredField("tasks").apply { isAccessible = true }
      check((field.get(module) as Map<*, *>).isEmpty())
      println("PASS ${args[0]} callback integration guard, no second dispatch or settlement")
    } finally {
      taskField.set(module, java.util.concurrent.ConcurrentHashMap<String, Any>())
      release.countDown()
      module.invalidate()
      server.stop(0)
    }
    return
  }
  val visits = AtomicInteger()
  val held = AtomicInteger()
  val revision = AtomicLong(2L)
  var retired = false
  var retirementDurable = false
  val service =
      object : NativeHttpSessionService {
        override fun <T> withFence(
            identity: Map<String, Any?>,
            fence: Map<String, Any?>,
            authentication: String,
            work: (String?) -> T
        ): T =
            synchronized(this) {
              visits.incrementAndGet()
              if (retired) throw NetworkFenceException("E_IDENTITY_RETIRED")
              val state =
                  mapOf<String, Any?>(
                      "fence" to fence.toMutableMap().apply { put("revision", revision.get()) },
                      "accountId" to "account-a",
                      "phase" to "authenticated",
                      "cleanupPending" to false,
                      "expiresAt" to System.currentTimeMillis() + 60000)
              val credentials =
                  mapOf<String, Any?>(
                      "accessToken" to "synthetic-native-only",
                      "expiresAt" to System.currentTimeMillis() + 60000)
              val auth =
                  FoundationNetworkFenceGuard.authorize(
                      identity,
                      fence,
                      authentication,
                      state,
                      credentials,
                      emptySet(),
                      context.packageName,
                      System.currentTimeMillis())
              held.incrementAndGet()
              try {
                work(auth)
              } finally {
                held.decrementAndGet()
              }
            }

        override fun <T> retireIdentity(identity: Map<String, Any?>, work: () -> T): T =
            synchronized(this) {
              FoundationNetworkFenceGuard.identity(identity)
              retired = true
              retirementDurable = true
              held.incrementAndGet()
              try {
                work()
              } finally {
                held.decrementAndGet()
              }
            }
      }
  val loopback = HttpTransportPolicy {
    it.isHttps || (it.scheme == "http" && it.host == "127.0.0.1")
  }
  val module = FoundationNetworkModule(context, HttpHostConfiguration(service, loopback))
  val url = "http://127.0.0.1:${server.address.port}/"
  try {
    check(invoke(module, "capabilities", mapOf("protocolVersion" to 2.0)).await().value != null)
    if (args[0] == "legacy") {
      release.countDown()
      val raw =
          request(url).apply {
            put("headers", mapOf("Authorization" to "synthetic-legacy-explicit"))
          }
      check(invoke(module, "request", raw).await().code == null)
      check(observedAuth.get() == "synthetic-legacy-explicit")
      check(visits.get() == 0)
      println("PASS legal v1 headers remain unchanged")
    } else {
      val raw = request(url, true)
      if (args[0] == "none") raw["authentication"] = "none"
      val p = invoke(module, "fenced", raw)
      check(arrived.await(5, TimeUnit.SECONDS))
      check(visits.get() == 1)
      p.onTerminal = { check(if (args[0] == "stale") held.get() == 0 else held.get() > 0) }
      when (args[0]) {
        "stale" -> {
          revision.set(3L)
          release.countDown()
          check(p.await().code == "E_STALE_FENCE")
        }
        "retire" -> {
          val r = invoke(module, "retire", mapOf("protocolVersion" to 2.0, "identity" to identity))
          check(r.await().code == null)
          check(retirementDurable)
          check(p.await().code == "E_IDENTITY_RETIRED")
          release.countDown()
        }
        else -> {
          release.countDown()
          check(p.await().code == null)
          check(visits.get() == 2)
          check(
              observedAuth.get() == if (args[0] == "none") null else "Bearer synthetic-native-only")
        }
      }
      println("PASS ${args[0]} native admission and terminal gate")
    }
    val bad =
        request(url, true).apply {
          put("requestId", "bad-header")
          put("headers", mapOf("aUtHoRiZaTiOn" to "forbidden-js-token"))
        }
    check(invoke(module, "fenced", bad).await().code == "E_INVALID_REQUEST")
  } finally {
    release.countDown()
    module.invalidate()
    server.stop(0)
  }
}
