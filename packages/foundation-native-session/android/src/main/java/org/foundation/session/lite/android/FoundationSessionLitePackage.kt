package org.foundation.session.lite

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import java.util.concurrent.CompletableFuture

class FoundationSessionLitePackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(FoundationSessionLiteModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

@com.facebook.react.module.annotations.ReactModule(name = "FoundationSessionLite")
class FoundationSessionLiteModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  override fun getName() = "FoundationSessionLite"

  override fun getConstants(): Map<String, Any> = mapOf("enabled" to true, "protocol" to 4)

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
      s.identity?.let { putDouble("generation", it.generation.toDouble()) } ?: putNull("generation")
      putString("accountId", s.accountId)
      s.expiresAt?.let { putDouble("expiresAt", it.toDouble()) } ?: putNull("expiresAt")
    }

  private fun capture(input: ReadableMap): LiteCapture {
    val raw = input.getMap("realm") ?: error("E_LITE_REALM")
    exact(raw, "processNonce", "realmId")
    val current = realm ?: throw LiteStale()
    if (
      raw.getString("processNonce") != current.processNonce ||
        raw.getString("realmId") != current.id
    )
      throw LiteStale()
    return services().authority.capture(current)
  }

  private fun reject(p: Promise, error: Throwable) {
    val cause = error.cause ?: error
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
      }
    )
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
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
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
            val requestId = if (input.hasKey("requestId")) input.getString("requestId") else null
            val keys = arrayOf("realm", "url", "method", "body", "authenticated", "download")
            if (requestId != null) {
              require(requestId.matches(Regex("[A-Za-z0-9-]{1,128}")))
              exact(input, *keys, "requestId")
            } else exact(input, *keys)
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
          putString("body", value.body)
          putString("handle", value.handle)
          putDouble("bytes", value.bytes.toDouble())
        }
      }
    } catch (e: Throwable) {
      reject(p, e)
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
