package org.foundation.appinfo

import org.foundation.storage.*

import android.os.Build
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import java.io.File
import java.io.RandomAccessFile
import java.io.FileOutputStream
import java.util.UUID
import java.util.TimeZone

class FoundationAppInfoModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "FoundationAppInfo"
  private fun installationId(): String {
    val root = File(context.noBackupFilesDir, "foundation-app-info")
    require(!FoundationCommitAndroidFiles.isSymbolicLink(root) && (root.isDirectory || root.mkdirs()))
    val lock = File(root, "identity.lock"); require(!FoundationCommitAndroidFiles.isSymbolicLink(lock))
    return RandomAccessFile(lock, "rw").use { handle ->
      val deadline = android.os.SystemClock.elapsedRealtime() + 3000
      var acquired: java.nio.channels.FileLock? = null
      while(acquired == null) {
        acquired = try { handle.channel.tryLock() } catch (_: java.nio.channels.OverlappingFileLockException) { null }
        if(acquired == null) { require(android.os.SystemClock.elapsedRealtime() < deadline); Thread.sleep(10) }
      }
      acquired.use {
        val file = File(root, "installation.id"); require(!FoundationCommitAndroidFiles.isSymbolicLink(file))
        if(file.exists()) { require(file.isFile && file.length() == 32L); return@use file.readText(Charsets.US_ASCII).also { require(it.matches(Regex("[a-f0-9]{32}"))) } }
        val id = UUID.randomUUID().toString().replace("-", "")
        val temp = File(root, "${UUID.randomUUID()}.part")
        try {
          require(temp.createNewFile()); FileOutputStream(temp).use { it.write(id.toByteArray(Charsets.US_ASCII)); it.fd.sync() }
          FoundationCommitAndroidFiles.replace(temp, file)
          val fd = android.system.Os.open(root.absolutePath, android.system.OsConstants.O_RDONLY, 0)
          try { android.system.Os.fsync(fd) } finally { android.system.Os.close(fd) }
        } finally { temp.delete() }
        id
      }
    }
  }
  @ReactMethod fun getInfo(input: ReadableMap, promise: Promise) {
    try {
      if(input.toHashMap().keys != setOf("protocolVersion") || input.getType("protocolVersion") != ReadableType.Number || input.getDouble("protocolVersion") != 1.0) { promise.reject("E_UNSUPPORTED", "App info protocol unsupported"); return }
      val pkg = context.packageManager.getPackageInfo(context.packageName, 0)
      val metrics = context.resources.displayMetrics
      val locale = context.resources.configuration.locales[0]
      val version = pkg.versionName; require(!version.isNullOrBlank())
      promise.resolve(Arguments.createMap().apply {
        putInt("schemaVersion", 1); putString("appId", context.packageName); putString("hostVersion", version)
        putString("buildId", if(Build.VERSION.SDK_INT >= 28) pkg.longVersionCode.toString() else pkg.versionCode.toString())
        putString("platform", "android"); putString("systemVersion", Build.VERSION.RELEASE); putString("apiVersion", Build.VERSION.SDK_INT.toString())
        putString("language", locale.toLanguageTag()); putString("timeZone", TimeZone.getDefault().id); putString("installationId", installationId())
        putMap("screen", Arguments.createMap().apply { putDouble("width", metrics.widthPixels.toDouble()/metrics.density); putDouble("height", metrics.heightPixels.toDouble()/metrics.density); putDouble("scale", metrics.density.toDouble()) })
      })
    } catch(_: Exception) { promise.reject("E_APP_INFO", "Native app info unavailable") }
  }
}
class FoundationAppInfoPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(FoundationAppInfoModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
