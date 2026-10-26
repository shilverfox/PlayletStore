package org.foundation.lifecycle

import android.app.ActivityManager
import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.content.ComponentCallbacks2
import android.content.res.Configuration
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.common.LifecycleState
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import java.util.UUID

class FoundationLifecycleModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context), LifecycleEventListener, ComponentCallbacks2 {
  companion object {
    private val processId = UUID.randomUUID().toString()
  }

  private val realmId = UUID.randomUUID().toString()
  private var sequence = 0L
  private var listeners = 0
  private var closed = false
  private var state = run {
    val process = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(process)
    if (context.lifecycleState == LifecycleState.RESUMED) "foreground"
    else if (process.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE)
        "inactive"
    else "background"
  }
  private val visibleActivities =
      java.util.Collections.newSetFromMap(java.util.IdentityHashMap<Activity, Boolean>())
  private val activityCallbacks =
      object : Application.ActivityLifecycleCallbacks {
        override fun onActivityStarted(activity: Activity) {
          visibleActivities.add(activity)
        }

        override fun onActivityResumed(activity: Activity) {
          visibleActivities.add(activity)
          emit("foreground")
        }

        override fun onActivityPaused(activity: Activity) {
          emit("inactive")
        }

        override fun onActivityStopped(activity: Activity) {
          visibleActivities.remove(activity)
          if (visibleActivities.isEmpty() && !activity.isChangingConfigurations) emit("background")
        }

        override fun onActivityDestroyed(activity: Activity) {
          visibleActivities.remove(activity)
        }

        override fun onActivityCreated(activity: Activity, state: Bundle?) {}

        override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
      }

  init {
    context.addLifecycleEventListener(this)
    context.applicationContext.registerComponentCallbacks(this)
    (context.applicationContext as Application).registerActivityLifecycleCallbacks(
        activityCallbacks)
  }

  override fun getName() = "FoundationLifecycle"

  @Synchronized
  private fun value(event: String) =
      Arguments.createMap().apply {
        putInt("schemaVersion", 1)
        putString("processId", processId)
        putString("realmId", realmId)
        putDouble("sequence", sequence.toDouble())
        putString("appState", state)
        putString("event", event)
        putDouble("timestamp", System.currentTimeMillis().toDouble())
      }

  @Synchronized
  private fun emit(event: String) {
    if (closed) return
    if (event in setOf("foreground", "background", "inactive")) {
      if (state == event) return
      state = event
    }
    sequence++
    if (listeners > 0 && context.hasActiveReactInstance())
        context
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("FoundationLifecycle", value(event))
  }

  @ReactMethod
  @Synchronized
  fun getSnapshot(input: ReadableMap, promise: Promise) {
    if (closed) {
      promise.reject("E_DISPOSED", "Lifecycle disposed")
      return
    }
    if (input.toHashMap().keys != setOf("protocolVersion") ||
        input.getType("protocolVersion") != ReadableType.Number ||
        input.getDouble("protocolVersion") != 1.0) {
      promise.reject("E_UNSUPPORTED", "Lifecycle protocol unsupported")
      return
    }
    promise.resolve(value("snapshot"))
  }

  @ReactMethod
  @Synchronized
  fun addListener(name: String) {
    if (!closed && name == "FoundationLifecycle") listeners++
  }

  @ReactMethod
  @Synchronized
  fun removeListeners(count: Double) {
    if (count.isFinite() && count >= 0 && count % 1.0 == 0.0)
        listeners = maxOf(0, listeners - count.coerceAtMost(Int.MAX_VALUE.toDouble()).toInt())
  }

  override fun onHostResume() {
    emit("foreground")
  }

  override fun onHostPause() {
    emit("inactive")
  }

  override fun onHostDestroy() {
    emit("inactive")
  }

  override fun onLowMemory() {
    emit("lowMemory")
  }

  override fun onTrimMemory(level: Int) {
    if (level == ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) emit("background")
    else if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW &&
        level < ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN ||
        level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND)
        emit("lowMemory")
  }

  override fun onConfigurationChanged(config: Configuration) {}

  @Synchronized
  override fun invalidate() {
    if (closed) return
    emit("reload")
    closed = true
    listeners = 0
    context.removeLifecycleEventListener(this)
    context.applicationContext.unregisterComponentCallbacks(this)
    (context.applicationContext as Application).unregisterActivityLifecycleCallbacks(
        activityCallbacks)
    super.invalidate()
  }
}

class FoundationLifecyclePackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
      listOf(FoundationLifecycleModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
      emptyList()
}
