package com.facebook.react.bridge

import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

enum class ReadableType {
  Null,
  Boolean,
  Number,
  String,
  Map,
  Array
}

open class ReadableMap(private val data: Map<String, Any?>) {
  fun hasKey(key: String) = data.containsKey(key)

  fun isNull(key: String) = data[key] == null

  fun getType(key: String) =
      when (data[key]) {
        null -> ReadableType.Null
        is Number -> ReadableType.Number
        is String -> ReadableType.String
        is Boolean -> ReadableType.Boolean
        is Map<*, *> -> ReadableType.Map
        else -> ReadableType.Array
      }

  fun getString(key: String) = data[key] as? String

  fun getDouble(key: String) = (data[key] as Number).toDouble()

  fun getMap(key: String) = (data[key] as? Map<String, Any?>)?.let { ReadableMap(it) }

  fun toHashMap() = HashMap(data)

  fun keySetIterator() = ReadableMapKeySetIterator(data.keys.iterator())
}

class ReadableMapKeySetIterator(private val iterator: Iterator<String>) {
  fun hasNextKey() = iterator.hasNext()

  fun nextKey() = iterator.next()
}

/** RN WritableMap extends ReadableMap; the JVM model keeps the same map backing. */
class WritableMap(val data: MutableMap<String, Any?> = mutableMapOf()) : ReadableMap(data) {
  fun putString(key: String, value: String?) {
    data[key] = value
  }

  fun putInt(key: String, value: Int) {
    data[key] = value
  }

  fun putDouble(key: String, value: Double) {
    data[key] = value
  }

  fun putMap(key: String, value: WritableMap) {
    data[key] = value.data
  }
}

interface Promise {
  fun resolve(value: Any?)

  fun reject(code: String, message: String, error: Throwable? = null)
}

class TestPromise : Promise {
  private val done = CountDownLatch(1)
  @Volatile var code: String? = null
  @Volatile var value: Any? = null
  val settlements = java.util.concurrent.atomic.AtomicInteger()
  var onTerminal: (() -> Unit)? = null

  override fun resolve(value: Any?) {
    check(settlements.incrementAndGet() == 1)
    onTerminal?.invoke()
    // Promise delivery models the JS-visible object, not a JNI-backed RN map.
    this.value = if (value is ReadableMap) value.toHashMap() else value
    done.countDown()
  }

  override fun reject(code: String, message: String, error: Throwable?) {
    check(settlements.incrementAndGet() == 1)
    onTerminal?.invoke()
    this.code = code
    done.countDown()
  }

  fun await(): TestPromise {
    check(done.await(10, TimeUnit.SECONDS)) { "Promise timeout" }
    return this
  }
}

open class BaseActivityEventListener {
  open fun onActivityResult(
      activity: android.app.Activity,
      requestCode: Int,
      resultCode: Int,
      data: android.content.Intent?
  ) {}
}

object UiThreadUtil {
  fun runOnUiThread(work: Runnable) {
    work.run()
  }
}

class ReactApplicationContext(root: File) : android.content.Context(root) {
  val currentActivity: android.app.Activity? = null

  fun addActivityEventListener(listener: BaseActivityEventListener) {}

  fun removeActivityEventListener(listener: BaseActivityEventListener) {}

  @Suppress("UNCHECKED_CAST")
  fun <T> getJSModule(type: Class<T>): T =
      object : com.facebook.react.modules.core.DeviceEventManagerModule.RCTDeviceEventEmitter {
        override fun emit(eventName: String, event: Any?) {}
      }
          as T
}

open class ReactContextBaseJavaModule(val reactApplicationContext: ReactApplicationContext) {
  open fun getName(): String = ""

  open fun invalidate() {}
}

annotation class ReactMethod

object Arguments {
  fun createMap() = WritableMap()

  fun makeNativeMap(value: Map<String, Any?>) = WritableMap(value.toMutableMap())
}
