package org.foundation.session.lite

import com.facebook.react.bridge.*
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/** Real current ticket on every operation. Negative drain/release needs only its owned token. */
class FoundationReleaseLiteModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
  private val workers = Executors.newFixedThreadPool(8)
  private val control = Executors.newSingleThreadExecutor()
  private val opened = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

  override fun getName() = "FoundationReleaseLite"

  private fun session() =
      checkNotNull(context.getNativeModule(FoundationSessionLiteModule::class.java))

  private fun domain() = session().releaseDomain()

  private fun port(input: ReadableMap) =
      session().portableIdentityPort(checkNotNull(input.getMap("ticket")))

  private fun json(input: ReadableMap) = JSONObject(input.toHashMap())

  private fun result(value: Any?): Any? =
      when (value) {
        null,
        JSONObject.NULL -> null
        is JSONObject ->
            Arguments.makeNativeMap(
                value.keys().asSequence().associateWith { result(value.get(it)) })
        is JSONArray ->
            Arguments.makeNativeArray((0 until value.length()).map { result(value.get(it)) })
        else -> value
      }

  private fun submit(promise: Promise, negative: Boolean = false, action: () -> Any?) {
    try {
      (if (negative) control else workers).execute {
        try {
          promise.resolve(result(action()))
        } catch (error: Throwable) {
          promise.reject(
              if (error is LiteStale) "E_LITE_STALE" else "E_RELEASE_LITE",
              error.message?.takeIf { it.matches(Regex("E_[A-Z0-9_]+")) }
                  ?: "Release Lite operation failed")
        }
      }
    } catch (error: Throwable) {
      promise.reject("E_RELEASE_LITE", "Release owner closed")
    }
  }

  private fun token(input: ReadableMap): String =
      checkNotNull(input.getString("runtimeToken")).also {
        check(it in opened) { "E_RELEASE_RUNTIME_OWNER" }
      }

  @ReactMethod
  fun open(input: ReadableMap, promise: Promise) =
      submit(promise) {
        domain().open(port(input)).also { opened.add(it) }
      }

  @ReactMethod
  fun close(input: ReadableMap, promise: Promise) =
      submit(promise, true) {
        val token = token(input)
        domain().close(token)
        "closed"
      }

  @ReactMethod
  fun acquireLock(input: ReadableMap, promise: Promise) =
      submit(promise) {
        domain()
            .acquire(
                token(input),
                port(input),
                checkNotNull(input.getString("name")),
                input
                    .getDouble("timeoutMs")
                    .also {
                      require(it.isFinite() && it % 1.0 == 0.0)
                    }
                    .toLong())
      }

  @ReactMethod
  fun releaseLock(input: ReadableMap, promise: Promise) =
      submit(promise, true) {
        domain().release(token(input), checkNotNull(input.getString("lockToken")))
        null
      }

  @ReactMethod
  fun cancelTask(input: ReadableMap, promise: Promise) =
      submit(promise, true) {
        domain().cancelTask(token(input), checkNotNull(input.getString("taskId")))
        "settled"
      }

  @ReactMethod
  fun file(input: ReadableMap, promise: Promise) =
      submit(promise) {
        domain().file(token(input), port(input), json(checkNotNull(input.getMap("file"))))
      }

  @ReactMethod
  fun request(input: ReadableMap, promise: Promise) =
      submit(promise) {
        domain().request(token(input), port(input), json(checkNotNull(input.getMap("request"))))
      }

  @ReactMethod
  fun download(input: ReadableMap, promise: Promise) =
      submit(promise) {
        domain().download(token(input), port(input), json(checkNotNull(input.getMap("download"))))
      }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun evaluate(input: ReadableMap): Boolean =
      domain()
          .evaluate(token(input), port(input), context, json(checkNotNull(input.getMap("script"))))

  override fun invalidate() {
    control.execute {
      for (token in opened.toList()) domain().close(token)
      opened.clear()
      workers.shutdown()
    }
    control.shutdown()
    super.invalidate()
  }
}
