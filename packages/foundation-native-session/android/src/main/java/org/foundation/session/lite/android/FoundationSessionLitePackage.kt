package org.foundation.session.lite

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import java.util.concurrent.CompletableFuture

class FoundationSessionLitePackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
      listOf(FoundationSessionLiteModule(context), FoundationReleaseLiteModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
      emptyList()
}

@com.facebook.react.module.annotations.ReactModule(name = "FoundationSessionLite")
class FoundationSessionLiteModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
  override fun getName() = "FoundationSessionLite"

  override fun getConstants(): Map<String, Any> = mapOf("enabled" to true, "protocol" to 4, "networkOrigin" to AndroidLiteHost.networkOrigin())

  @Volatile private var closed = false
  private var host: AndroidLiteHost.Services? = null
  private var realm: LiteRealm? = null
  private val requests =
      java.util.concurrent.ConcurrentHashMap<String, org.foundation.http.lite.LiteHttpFuture>()
  private var subscription: AutoCloseable? = null

  private fun services(): AndroidLiteHost.Services {
    check(!closed) { "E_LITE_CLOSED" }
    return host ?: error("E_LITE_NOT_OPEN")
  }

  private fun exact(input: ReadableMap, vararg names: String) {
    val actual = mutableSetOf<String>()
    val iterator = input.keySetIterator()
    while (iterator.hasNextKey()) actual.add(iterator.nextKey())
    require(actual == names.toSet()) { "E_LITE_REQUEST" }
  }

  private fun snapshot(s: LiteSnapshot): WritableMap =
      Arguments.createMap().apply {
        putString("status", s.status.name.lowercase())
        putString("installation", s.identity?.installation)
        putString("environment", s.identity?.environment)
        s.identity?.let { putDouble("generation", it.generation.toDouble()) }
            ?: putNull("generation")
        putString("accountId", s.accountId)
        s.expiresAt?.let { putDouble("expiresAt", it.toDouble()) } ?: putNull("expiresAt")
      }

  private fun capture(input: ReadableMap): LiteCapture {
    val raw = input.getMap("realm") ?: error("E_LITE_REALM")
    exact(raw, "processNonce", "realmId")
    val current = realm ?: throw LiteStale()
    if (raw.getString("processNonce") != current.processNonce ||
        raw.getString("realmId") != current.id)
        throw LiteStale()
    return services().authority.capture(current)
  }

  /** Native consumers must present both the current identity and the attached RN realm. */
  fun portableIdentityPort(ticket: ReadableMap): LiteIdentityPort {
    exact(ticket, "identity", "realm")
    val current = capture(ticket)
    val identity = ticket.getMap("identity") ?: throw LiteStale()
    exact(identity, "installation", "environment", "generation")
    val generation = identity.getDouble("generation")
    if (!generation.isFinite() ||
        generation != current.identity.generation.toDouble() ||
        identity.getString("installation") != current.identity.installation ||
        identity.getString("environment") != current.identity.environment)
        throw LiteStale()
    return services().authority.forRealm(current.realm)
  }

  fun portableCallerIdentityPort(): LiteIdentityPort {
    val current = realm ?: throw LiteStale()
    services().authority.capture(current)
    return services().authority.forRealm(current)
  }

  fun portableDebugDomain() = services().debug

  fun portableImageDomain() = services().image

  fun authorizePortableModule(moduleId: String) = services().authorizeModule(moduleId)

  internal fun releaseDomain() = services().release ?: error("E_RELEASE_HOST_UNAVAILABLE")

  fun <T> submitPortable(work: () -> T): CompletableFuture<T> = services().runtime.submit(work)

  private fun reject(p: Promise, error: Throwable) {
    val cause = error.cause ?: error
    if (cause is LiteAuthenticationRejectedException) {
      val userInfo =
          Arguments.createMap().apply { putString("reasonCode", cause.reasonCode.wireCode) }
      p.reject(
          "E_AUTHENTICATION_REJECTED",
          "Session Lite authentication failed (${cause.reasonCode.wireCode})",
          userInfo,
      )
      return
    }
    val code =
        when {
          cause is LiteStale -> "E_LITE_STALE"
          cause.message == "E_AUTHENTICATION_PROVIDER_REQUIRED" ->
              "E_AUTHENTICATION_PROVIDER_REQUIRED"
          cause.message == "E_AUTHENTICATION_REJECTED" -> "E_AUTHENTICATION_REJECTED"
          else -> "E_LITE_UNAVAILABLE"
        }
    p.reject(code, "Session Lite request failed")
  }

  private fun <T> finish(future: CompletableFuture<T>, p: Promise, convert: (T) -> Any?) {
    future.whenComplete { value, error ->
      if (error != null) reject(p, error)
      else
          try {
            p.resolve(convert(value))
          } catch (e: Throwable) {
            reject(p, e)
          }
    }
  }

  private fun operation(p: Promise, work: () -> LiteSnapshot) {
    try {
      finish(services().runtime.submit(work), p, ::snapshot)
    } catch (e: Throwable) {
      reject(p, e)
    }
  }

  @ReactMethod
  fun getCapabilities(p: Promise) {
    p.resolve(
        Arguments.createMap().apply {
          putInt("protocol", 4)
          putString("platform", "android")
          putInt("storeSchema", 4)
          putBoolean("singleProcess", true)
        })
  }

  @ReactMethod
  fun open(input: ReadableMap, p: Promise) {
    try {
      check(!closed) { "E_LITE_CLOSED" }
      exact(input, "environment")
      val h = AndroidLiteHost.services(input.getString("environment") ?: error("E_LITE_REQUEST"))
      host = h
      val start = System.nanoTime()
      finish(
          h.runtime.open().thenApply { value ->
            if (!closed && subscription == null)
                subscription =
                    h.runtime.owner.subscribe { changed ->
                      if (!closed && context.hasActiveReactInstance())
                          context
                              .getJSModule(
                                  DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                              .emit("FoundationSessionLiteChanged", snapshot(changed))
                    }
            android.util.Log.i(
                "FoundationSessionLite",
                "openMs=" +
                    ((System.nanoTime() - start) / 1_000_000) +
                    " status=" +
                    value.status +
                    " admissionFacts=0 cleanupFacts=0",
            )
            value
          },
          p,
          ::snapshot,
      )
    } catch (e: Throwable) {
      reject(p, e)
    }
  }

  @ReactMethod fun getSnapshot(p: Promise) = operation(p) { services().runtime.owner.snapshot() }

  @ReactMethod
  fun createRealm(p: Promise) {
    try {
      finish(
          services().runtime.submit {
            services().runtime.owner.revokeRealm()
            services().authority.revokeAndDrain()
            services().runtime.owner.createRealm().also { realm = it }
          },
          p,
      ) { value ->
        Arguments.createMap().apply {
          putString("processNonce", value.processNonce)
          putString("realmId", value.id)
        }
      }
    } catch (e: Throwable) {
      reject(p, e)
    }
  }

  @ReactMethod
  fun closeRealm(input: ReadableMap, p: Promise) {
    try {
      finish(
          services().runtime.submit {
            exact(input, "realm")
            try {
              capture(input)
            } catch (_: LiteStale) {
              return@submit true
            }
            services().runtime.owner.revokeRealm()
            services().authority.revokeAndDrain()
            realm = null
            true
          },
          p,
      ) {
        it
      }
    } catch (e: Throwable) {
      reject(p, e)
    }
  }

  @ReactMethod
  fun login(input: ReadableMap, p: Promise) {
    try {
      exact(input, "realm", "accountIdHint")
      finish(
          services()
              .runtime
              .submit { capture(input) }
              .thenCompose { c ->
                services().runtime.authenticate(c, "login", input.getString("accountIdHint"))
              },
          p,
          ::snapshot,
      )
    } catch (e: Throwable) {
      reject(p, e)
    }
  }

  @ReactMethod
  fun refresh(input: ReadableMap, p: Promise) {
    try {
      exact(input, "realm")
      finish(
          services()
              .runtime
              .submit { capture(input) }
              .thenCompose { services().runtime.authenticate(it, "refresh") },
          p,
          ::snapshot,
      )
    } catch (e: Throwable) {
      reject(p, e)
    }
  }

  @ReactMethod
  fun logout(input: ReadableMap, p: Promise) =
      operation(p) {
        exact(input, "realm")
        capture(input)
        services().runtime.owner.logout()
      }

  @ReactMethod
  fun switchEnvironment(input: ReadableMap, p: Promise) =
      operation(p) {
        exact(input, "realm", "environment")
        capture(input)
        services().runtime.owner.switchEnvironment(input.getString("environment")!!)
      }

  @ReactMethod
  fun storageGet(input: ReadableMap, p: Promise) {
    try {
      finish(
          services().runtime.submit {
            exact(input, "realm", "key")
            val c = capture(input)
            services().storage.get(services().access(c), input.getString("key")!!)
          },
          p,
      ) {
        it
      }
    } catch (e: Throwable) {
      reject(p, e)
    }
  }

  @ReactMethod
  fun storageSet(input: ReadableMap, p: Promise) {
    try {
      finish(
          services().runtime.submit {
            exact(input, "realm", "key", "value")
            val c = capture(input)
            services()
                .storage
                .set(services().access(c), input.getString("key")!!, input.getString("value"))
            true
          },
          p,
      ) {
        it
      }
    } catch (e: Throwable) {
      reject(p, e)
    }
  }

  @ReactMethod
  fun readScoped(input: ReadableMap, p: Promise) {
    try {
      finish(
          services().runtime.submit {
            exact(input, "realm", "moduleId")
            val c = capture(input)
            services().storage.readDocument(services().access(c), input.getString("moduleId")!!)
          },
          p,
      ) { value ->
        Arguments.createMap().apply {
          putDouble("version", value.version.toDouble())
          putString("data", value.data)
        }
      }
    } catch (e: Throwable) {
      reject(p, e)
    }
  }

  @ReactMethod
  fun compareAndSetScoped(input: ReadableMap, p: Promise) {
    try {
      finish(
          services().runtime.submit {
            exact(input, "realm", "moduleId", "version", "data")
            val c = capture(input)
            val n = input.getDouble("version")
            require(n.isFinite() && n == n.toLong().toDouble())
            services()
                .storage
                .compareAndSet(
                    services().access(c),
                    input.getString("moduleId")!!,
                    n.toLong(),
                    input.getString("data")!!,
                )
          },
          p,
      ) {
        it
      }
    } catch (e: Throwable) {
      reject(p, e)
    }
  }

  @ReactMethod
  fun networkRequest(input: ReadableMap, p: Promise) {
    try {
      finish(
          services()
              .runtime
              .submit {
                val requestId =
                    if (input.hasKey("requestId")) input.getString("requestId") else null
                val keys = arrayOf("realm", "url", "method", "body", "authenticated", "download")
                if (requestId != null) require(requestId.matches(Regex("[A-Za-z0-9-]{1,128}")))
                exact(
                    input,
                    *keys,
                    *listOfNotNull(
                            if (requestId != null) "requestId" else null,
                            if (input.hasKey("headers")) "headers" else null)
                        .toTypedArray())
                val headers =
                    (if (input.hasKey("headers")) input.getMap("headers") else null)?.let { map ->
                      map.toHashMap().mapValues { (_, value) ->
                        value as? String ?: error("E_LITE_HTTP_HEADERS")
                      }
                    } ?: emptyMap()
                val c = capture(input)
                if (requestId != null) check(!requests.containsKey(requestId))
                Pair(
                    c,
                    services()
                        .network
                        .execute(
                            services().http(c, input.getBoolean("authenticated")),
                            input.getString("url")!!,
                            input.getString("method")!!,
                            input.getString("body"),
                            input.getBoolean("download"),
                            headers,
                        )
                        .also { job ->
                          if (requestId != null) {
                            check(requests.putIfAbsent(requestId, job) == null)
                            job.drained.whenComplete { _, _ ->
                              requests.remove(requestId, job)
                            }
                          }
                        },
                )
              }
              .thenCompose { (c, job) ->
                job.thenCompose { value ->
                  services().runtime.submit {
                    services().authority.assertCurrent(c)
                    value
                  }
                }
              },
          p,
      ) { value ->
        Arguments.createMap().apply {
          putInt("status", value.status)
          putMap(
              "headers",
              Arguments.createMap().apply {
                value.headers.forEach { (name, v) -> putString(name, v) }
              })
          putString("body", value.body)
          putString("handle", value.handle)
          putString("sha256", value.sha256)
          putDouble("bytes", value.bytes.toDouble())
        }
      }
    } catch (e: Throwable) {
      reject(p, e)
    }
  }

  @ReactMethod
  fun controlRequest(input: ReadableMap, p: Promise) {
    try {
      finish(
          services()
              .runtime
              .submit {
                exact(
                    input,
                    "ticket",
                    "moduleId",
                    "url",
                    "method",
                    "headers",
                    "body",
                    "requestId",
                    "maxResponseBytes")
                val ticket = checkNotNull(input.getMap("ticket"))
                val port = portableIdentityPort(ticket)
                val captured = port.capture()
                val module = checkNotNull(input.getString("moduleId"))
                require(module in setOf("host-configuration", "host-upgrade"))
                val id = checkNotNull(input.getString("requestId"))
                require(id.matches(Regex("[A-Za-z0-9-]{1,128}")))
                check(!requests.containsKey(id))
                val headers =
                    checkNotNull(input.getMap("headers")).toHashMap().mapValues {
                      it.value as? String ?: error("E_LITE_HTTP_HEADERS")
                    }
                val method = checkNotNull(input.getString("method"))
                val body = input.getString("body")
                val limit = input.getDouble("maxResponseBytes")
                require(limit.isFinite() && limit % 1.0 == 0.0 && limit in 1.0..1048576.0)
                val policy = services().controlPolicy()
                services()
                    .network
                    .executeControl(
                        services().http(captured, false),
                        checkNotNull(input.getString("url")),
                        method,
                        body,
                        headers,
                        limit.toInt()) { url ->
                          check(
                              policy.allowsRequest(module, url, method) &&
                                  policy.allowsRequestBody(module, url, method, body)) {
                                "E_CONTROL_POLICY"
                              }
                        }
                    .also { job ->
                      check(requests.putIfAbsent(id, job) == null)
                      job.drained.whenComplete { _, _ -> requests.remove(id, job) }
                    }
                    .thenApply { result ->
                      port.assertCurrent(captured)
                      result
                    }
              }
              .thenCompose { it },
          p) { value ->
            Arguments.createMap().apply {
              putInt("status", value.status)
              putString("bodyText", value.body)
              putMap("headers", Arguments.makeNativeMap(value.headers))
            }
          }
    } catch (error: Throwable) {
      reject(p, error)
    }
  }

  @ReactMethod
  fun cancelNetworkRequest(input: ReadableMap, p: Promise) {
    try {
      finish(
          services().runtime.submit {
            exact(input, "realm", "requestId")
            capture(input)
            val job = requests[input.getString("requestId")]
            if (job == null) false
            else {
              val cancelled = job.cancel(true)
              (job as org.foundation.http.lite.LiteHttpFuture)
                  .drained
                  .get(30, java.util.concurrent.TimeUnit.SECONDS)
              cancelled
            }
          },
          p,
      ) {
        it
      }
    } catch (e: Throwable) {
      reject(p, e)
    }
  }

  @ReactMethod fun addListener(name: String) {}

  @ReactMethod fun removeListeners(count: Double) {}

  override fun invalidate() {
    closed = true
    subscription?.close()
    subscription = null
    val previous = realm
    realm = null
    // Delayed invalidation of an old RN module must not revoke a replacement realm.
    host?.let { h ->
      h.runtime.submit {
        if (previous != null)
            try {
              h.authority.capture(previous)
              h.runtime.owner.revokeRealm()
              h.authority.revokeAndDrain()
            } catch (_: LiteStale) {}
      }
    }
    super.invalidate()
  }
}
