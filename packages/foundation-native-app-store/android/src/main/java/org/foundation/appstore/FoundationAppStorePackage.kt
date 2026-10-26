package org.foundation.appstore

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.common.LifecycleState
import com.facebook.react.uimanager.ViewManager
import java.util.concurrent.atomic.AtomicBoolean

class FoundationAppStoreModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val closed = AtomicBoolean(false)
  private val configuration = FoundationAppStoreConfiguration.snapshot()
  override fun getName() = "FoundationAppStore"
  @ReactMethod fun openAppStore(input: ReadableMap, promise: Promise) {
    val target = try {
      if (closed.get()) { promise.reject("E_DISPOSED", "App store provider disposed"); return }
      if (configuration.targets.isEmpty()) { promise.reject("E_UNAVAILABLE", "Distribution catalog unavailable"); return }
      FoundationAppStorePolicy.authorize(input.toHashMap(), context.packageName, configuration.scope, configuration.targets)
    } catch (error: AppStorePolicyException) { promise.reject(error.code, "App store request rejected"); return }
      catch (_: Exception) { promise.reject("E_INVALID_ARGUMENT", "App store request rejected"); return }
    if (!busy.compareAndSet(false, true)) { promise.reject("E_BUSY", "App store request busy"); return }
    UiThreadUtil.runOnUiThread {
      try {
        if (closed.get() || !context.hasActiveReactInstance()) { promise.reject("E_DISPOSED", "App store provider disposed"); return@runOnUiThread }
        val activity = context.currentActivity
        if (context.lifecycleState != LifecycleState.RESUMED || activity == null || activity.isFinishing || activity.isDestroyed || activity.packageName != context.packageName) { promise.reject("E_BACKGROUND", "Foreground activity required"); return@runOnUiThread }
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(target.getValue("uri"))).addCategory(Intent.CATEGORY_BROWSABLE)
        if (target["distribution"] == "public") intent.setPackage("com.android.vending")
        // No preflight visibility query or browser fallback can masquerade as successful Play opening.
        activity.startActivity(intent)
        if (closed.get()) { promise.reject("E_DISPOSED", "App store provider disposed"); return@runOnUiThread }
        promise.resolve(Arguments.createMap().apply { putInt("schemaVersion", 1); putBoolean("opened", true); putString("platform", "android"); putString("channel", target.getValue("channel")); putString("targetId", target.getValue("targetId")) })
      } catch (_: ActivityNotFoundException) { promise.reject("E_UNAVAILABLE", "Distribution channel unavailable") }
        catch (_: SecurityException) { promise.reject("E_UNAVAILABLE", "Distribution channel unavailable") }
        catch (_: Exception) { promise.reject("E_UNAVAILABLE", "Distribution channel unavailable") }
      finally { busy.set(false) }
    }
  }
  override fun invalidate() { closed.set(true); super.invalidate() }
  companion object { private val busy = AtomicBoolean(false) }
}
class FoundationAppStorePackage(private val configuration: AppStoreHostConfiguration? = null) : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> {
    if (configuration == null) FoundationAppStoreConfiguration.snapshot() else FoundationAppStoreConfiguration.configure(configuration)
    return listOf(FoundationAppStoreModule(context))
  }
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
