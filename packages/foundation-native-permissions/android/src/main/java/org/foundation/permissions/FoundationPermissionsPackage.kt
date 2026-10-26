package org.foundation.permissions

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.common.LifecycleState
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
import com.facebook.react.uimanager.ViewManager
import java.util.concurrent.atomic.AtomicBoolean

/** Main-thread process broker shared by RN permission calls and the native scanner. */
object FoundationPermissionBroker {
  @Volatile private var configuration: PermissionsHostConfiguration? = null

  /** Configure before first use. An availability query freezes the default too. */
  @Synchronized
  fun configure(value: PermissionsHostConfiguration) {
    val previous = configuration
    if (previous != null) {
      check(previous == value) { "Permissions host configuration is process-wide and frozen" }
      return
    }
    check(!busy.get()) { "Cannot configure permissions while physical UI is active" }
    configuration = value
  }

  @Synchronized
  private fun hostConfiguration(): PermissionsHostConfiguration =
      configuration ?: PermissionsHostConfiguration().also { configuration = it }

  internal fun freezeConfiguration() {
    hostConfiguration()
  }

  fun hasCamera(context: android.content.Context): Boolean =
      hostConfiguration().cameraAvailability.hasCamera(context)

  private val busy = AtomicBoolean(false)
  private var reply: ((String?) -> Unit)? = null
  private var nextCode = 41863
  private var activeCode = -1
  private var activityOwner: java.lang.ref.WeakReference<android.app.Activity>? = null

  fun acquire() = busy.compareAndSet(false, true)

  fun release() {
    busy.set(false)
  }

  fun isBusy() = busy.get()

  fun request(activity: android.app.Activity, callback: (String?) -> Unit) {
    if (!hasCamera(activity)) {
      callback("E_UNAVAILABLE")
      return
    }
    if (activity.isFinishing || activity.isDestroyed) {
      callback("E_BACKGROUND")
      return
    }
    if (!acquire()) {
      callback("E_BUSY")
      return
    }
    if (nextCode >= 65535) {
      release()
      callback("E_UNAVAILABLE")
      return
    }
    val code = nextCode++
    activeCode = code
    activityOwner = java.lang.ref.WeakReference(activity)
    reply = callback
    if (activity.checkSelfPermission(Manifest.permission.CAMERA) ==
        PackageManager.PERMISSION_GRANTED) {
      complete(activity, code)
      return
    }
    try {
      if (activity is PermissionAwareActivity)
          activity.requestPermissions(
              arrayOf(Manifest.permission.CAMERA),
              code,
              PermissionListener { code, _, _ -> complete(activity, code) })
      else
          androidx.core.app.ActivityCompat.requestPermissions(
              activity, arrayOf(Manifest.permission.CAMERA), code)
    } catch (_: Exception) {
      val cb = reply
      reply = null
      activityOwner = null
      activeCode = -1
      release()
      cb?.invoke("E_UNAVAILABLE")
    }
  }

  fun complete(activity: android.app.Activity, code: Int): Boolean {
    if (code != activeCode || activityOwner?.get() !== activity || reply == null) return false
    activity
        .getSharedPreferences("foundation-permissions", 0)
        .edit()
        .putBoolean("camera-requested", true)
        .commit()
    val cb = reply
    reply = null
    activityOwner = null
    activeCode = -1
    release()
    cb?.invoke(
        if (activity.checkSelfPermission(Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED)
            null
        else "E_PERMISSION_DENIED")
    return true
  }
}

class FoundationPermissionsModule(private val ctx: ReactApplicationContext) :
    ReactContextBaseJavaModule(ctx), LifecycleEventListener {
  private val closed = AtomicBoolean(false)

  private data class Flight(
      val id: String,
      val module: String,
      val session: String,
      var promise: Promise?
  )

  private var flight: Flight? = null
  private val recent = LinkedHashSet<String>()
  private val preferences = ctx.getSharedPreferences("foundation-permissions", 0)

  init {
    ctx.addLifecycleEventListener(this)
  }

  override fun getName() = "FoundationPermissions"

  private fun owner(x: ReadableMap): Triple<String, String, String> {
    val values =
        listOf("requestId", "moduleId", "sessionId").map {
          if (!x.hasKey(it) || x.getType(it) != ReadableType.String)
              throw IllegalArgumentException()
          x.getString(it)!!
        }
    require(values.all { it.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")) })
    return Triple(values[0], values[1], values[2])
  }

  private fun check(x: ReadableMap) {
    require(
        x.hasKey("protocolVersion") &&
            x.getType("protocolVersion") == ReadableType.Number &&
            x.getDouble("protocolVersion") == 1.0 &&
            x.getString("permission") == "camera")
  }

  private fun state(): WritableMap {
    val activity = ctx.currentActivity
    val available = FoundationPermissionBroker.hasCamera(ctx)
    val granted =
        ctx.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
    val asked = preferences.getBoolean("camera-requested", false)
    val status =
        when {
          !available -> "unavailable"
          granted -> "granted"
          !asked -> "not-determined"
          activity == null -> "denied"
          activity.shouldShowRequestPermissionRationale(Manifest.permission.CAMERA) -> "denied"
          else -> "blocked"
        }
    return Arguments.createMap().apply {
      putString("permission", "camera")
      putString("status", status)
      putBoolean("canRequest", status == "not-determined" || status == "denied")
    }
  }

  private fun run(p: Promise, body: () -> Unit) {
    UiThreadUtil.runOnUiThread {
      if (closed.get()) {
        p.reject("E_DISPOSED", "Permissions disposed")
        return@runOnUiThread
      }
      try {
        body()
      } catch (_: Exception) {
        p.reject("E_INVALID_REQUEST", "Permission request unavailable or invalid")
      }
    }
  }

  @ReactMethod
  fun getStatus(x: ReadableMap, p: Promise) =
      run(p) {
        check(x)
        p.resolve(state())
      }

  @ReactMethod
  fun request(x: ReadableMap, p: Promise) =
      run(p) {
        check(x)
        require(x.getString("scene") == "qr-scan")
        val (id, module, session) = owner(x)
        if (FoundationPermissionBroker.isBusy()) {
          p.reject("E_BUSY", "Permission UI active")
          return@run
        }
        if (!recent.add(id)) {
          p.reject("E_DUPLICATE", "Request reused")
          return@run
        }
        if (recent.size > 1024) recent.remove(recent.first())
        if (ctx.lifecycleState != LifecycleState.RESUMED) {
          p.reject("E_BACKGROUND", "Foreground required")
          return@run
        }
        val status = state()
        if (!status.getBoolean("canRequest")) {
          p.resolve(status)
          return@run
        }
        val activity = ctx.currentActivity as? PermissionAwareActivity
        if (activity == null) {
          p.reject("E_UNAVAILABLE", "Permission aware activity required")
          return@run
        }
        val f = Flight(id, module, session, p)
        flight = f
        FoundationPermissionBroker.request(ctx.currentActivity!!) { error ->
          if (flight === f) {
            flight = null
            val reply = f.promise
            f.promise = null
            if (!closed.get()) {
              if (error == null || error == "E_PERMISSION_DENIED") reply?.resolve(state())
              else reply?.reject(error, "Permission UI unavailable")
            }
          }
        }
      }

  @ReactMethod
  fun cancel(x: ReadableMap, p: Promise) =
      run(p) {
        val (id, module, session) = owner(x)
        val f = flight
        if (f == null || f.id != id || f.promise == null) {
          p.resolve(false)
          return@run
        }
        if (f.module != module || f.session != session) {
          p.reject("E_OWNER", "Owner mismatch")
          return@run
        }
        f.promise?.reject("E_CANCELLED", "Cancelled")
        f.promise = null
        p.resolve(true)
      }

  @ReactMethod
  fun openSettings(x: ReadableMap, p: Promise) =
      run(p) {
        owner(x)
        if (ctx.lifecycleState != LifecycleState.RESUMED) {
          p.reject("E_BACKGROUND", "Foreground required")
          return@run
        }
        val a = ctx.currentActivity
        if (a == null || a.isFinishing || a.isDestroyed) {
          p.reject("E_BACKGROUND", "Valid activity required")
          return@run
        }
        if (!FoundationPermissionBroker.acquire()) {
          p.reject("E_BUSY", "Permission UI active")
          return@run
        }
        try {
          a.startActivity(
              Intent(
                  Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                  Uri.parse("package:${ctx.packageName}")))
          p.resolve(Arguments.createMap().apply { putBoolean("opened", true) })
        } catch (e: Exception) {
          p.reject("E_UNAVAILABLE", "Settings launch failed", e)
        } finally {
          FoundationPermissionBroker.release()
        }
      }

  override fun onHostResume() {}

  // System prompt itself can pause the Activity; cancellation is explicit or on destroy.
  override fun onHostPause() {}

  override fun onHostDestroy() {
    flight?.promise?.reject("E_CANCELLED", "Host destroyed")
    flight?.promise = null
  }

  override fun invalidate() {
    if (!closed.compareAndSet(false, true)) return
    UiThreadUtil.runOnUiThread {
      onHostDestroy()
      ctx.removeLifecycleEventListener(this)
    }
    super.invalidate()
  }
}

class FoundationPermissionsPackage(
    private val configuration: PermissionsHostConfiguration? = null
) : ReactPackage {
  override fun createNativeModules(c: ReactApplicationContext): List<NativeModule> {
    if (configuration == null) FoundationPermissionBroker.freezeConfiguration()
    else FoundationPermissionBroker.configure(configuration)
    return listOf(FoundationPermissionsModule(c))
  }

  override fun createViewManagers(c: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
