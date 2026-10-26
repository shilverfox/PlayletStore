package org.foundation.connectivity

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import java.util.UUID

class FoundationConnectivityModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
  private val manager =
      context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
  private val realm = UUID.randomUUID().toString()
  private var sequence = 0L
  private var listeners = 0
  private var closed = false
  private var registered = false
  private var connected = "unknown"
  private var type = "unknown"
  private var validated = "unknown"
  private var expensive: Boolean? = null
  private val callback =
      object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
          refresh()
        }

        override fun onLost(network: Network) {
          refresh()
        }

        override fun onUnavailable() {
          refresh()
        }
      }

  init {
    try {
      manager.registerDefaultNetworkCallback(callback)
      registered = true
      refresh()
    } catch (_: Exception) {
      update(null, true)
    }
  }

  override fun getName() = "FoundationConnectivity"

  @Synchronized
  private fun update(caps: NetworkCapabilities?, unknown: Boolean = false) {
    if (closed) return
    connected = if (unknown) "unknown" else if (caps == null) "disconnected" else "connected"
    type =
        when {
          unknown -> "unknown"
          caps == null -> "none"
          caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
          caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
          caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
          caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
          else -> "other"
        }
    validated =
        if (unknown) "unknown"
        else if (caps == null) "no"
        else if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) "yes" else "no"
    expensive =
        if (caps == null) null
        else !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
    sequence++
    if (listeners > 0 && context.hasActiveReactInstance())
        context
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("FoundationConnectivity", snapshot())
  }

  // Serialize query and publication with every callback and invalidation. Recheck the
  // default identity after querying capabilities: a handover must not publish old data.
  @Synchronized
  private fun refresh() {
    if (closed) return
    try {
      val network = manager.activeNetwork
      val caps = if (network == null) null else manager.getNetworkCapabilities(network)
      val current = manager.activeNetwork
      if (current != network || (network != null && caps == null)) update(null, true)
      else update(caps)
    } catch (_: Exception) {
      update(null, true)
    }
  }

  @Synchronized
  private fun snapshot() =
      Arguments.createMap().apply {
        putInt("schemaVersion", 1)
        putString("realmId", realm)
        putDouble("sequence", sequence.toDouble())
        putString("connection", connected)
        putString("type", type)
        putString("validated", validated)
        if (expensive == null) putNull("expensive") else putBoolean("expensive", expensive!!)
        putNull("constrained")
      }

  @ReactMethod
  @Synchronized
  fun getSnapshot(input: ReadableMap, p: Promise) {
    if (closed) {
      p.reject("E_DISPOSED", "Connectivity disposed")
      return
    }
    if (input.toHashMap().keys != setOf("protocolVersion") ||
        input.getType("protocolVersion") != ReadableType.Number ||
        input.getDouble("protocolVersion") != 1.0) {
      p.reject("E_UNSUPPORTED", "Protocol unsupported")
      return
    }
    p.resolve(snapshot())
  }

  @ReactMethod
  @Synchronized
  fun addListener(name: String) {
    if (!closed && name == "FoundationConnectivity") listeners++
  }

  @ReactMethod
  @Synchronized
  fun removeListeners(n: Double) {
    if (n.isFinite() && n >= 0 && n % 1.0 == 0.0)
        listeners = maxOf(0, listeners - n.coerceAtMost(Int.MAX_VALUE.toDouble()).toInt())
  }

  @Synchronized
  override fun invalidate() {
    if (closed) return
    closed = true
    listeners = 0
    try {
      if (registered) manager.unregisterNetworkCallback(callback)
    } catch (_: Exception) {
      /* OS callback may already be removed. */
    } finally {
      registered = false
      super.invalidate()
    }
  }
}

class FoundationConnectivityPackage : ReactPackage {
  override fun createNativeModules(c: ReactApplicationContext): List<NativeModule> =
      listOf(FoundationConnectivityModule(c))

  override fun createViewManagers(c: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
