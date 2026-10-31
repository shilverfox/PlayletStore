package com.facebook.react.bridge

import java.io.File
import java.util.Locale

interface NativeModule

interface Promise {
  fun resolve(value: Any?)

  fun reject(code: String, message: String)
}

class TestPromise : Promise {
  var code: String? = null
  var message: String? = null
  var value: Any? = null
  var settlements = 0

  override fun resolve(value: Any?) {
    check(++settlements == 1)
    this.value = value
  }

  override fun reject(code: String, message: String) {
    check(++settlements == 1)
    this.code = code
    this.message = message
  }
}

enum class ReadableType {
  Null,
  Boolean,
  Number,
  String,
  Map,
  Array
}

open class ReadableMap(private val data: Map<String, Any?>) {
  open fun toHashMap() = HashMap(data)

  fun getType(key: String) =
      when (data[key]) {
        null -> ReadableType.Null
        is Number -> ReadableType.Number
        is String -> ReadableType.String
        is Boolean -> ReadableType.Boolean
        is Map<*, *> -> ReadableType.Map
        else -> ReadableType.Array
      }

  fun getDouble(key: String) = (data[key] as Number).toDouble()
}

class WritableMap(val data: MutableMap<String, Any?> = mutableMapOf()) {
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

object Arguments {
  fun createMap() = WritableMap()
}

class PackageInfo {
  var versionName: String? = "2.3.4"
  var versionCode = 7
  var longVersionCode = 7000000000L
}

class PackageManager {
  val info = PackageInfo()
  var fail = false

  fun getPackageInfo(name: String, flags: Int): PackageInfo {
    check(!fail) { "modeled package manager failure" }
    return info
  }
}

class Metrics {
  val widthPixels = 1080
  val heightPixels = 1920
  val density = 2f
}

class Configuration {
  val locales = listOf(Locale.forLanguageTag("zh-Hans-CN"))
}

class Resources {
  val displayMetrics = Metrics()
  val configuration = Configuration()
}

class Assets(val directory: File) {
  fun open(name: String) = File(directory, name).inputStream()
}

class ReactApplicationContext(root: File) {
  val assets = Assets(File(root, "assets").apply { mkdirs() })
  val noBackupFilesDir = File(root, "no-backup").apply { mkdirs() }
  val filesDir = File(root, "files").apply { mkdirs() }
  val packageName = "org.example.appinfotest"
  val packageManager = PackageManager()
  val resources = Resources()
}

open class ReactContextBaseJavaModule(val reactApplicationContext: ReactApplicationContext) :
    NativeModule {
  open fun getName(): String = ""
}

annotation class ReactMethod
