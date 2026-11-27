package com.boilerplate.playlet

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.util.Log
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.common.MapBuilder
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event
import com.facebook.react.uimanager.events.RCTEventEmitter
import java.util.Locale

/**
 * Real Android native WebView ViewManager (`FoundationWebView`) with:
 * - Strict URL allowlisting (`allowedHosts` + `allowLoopbackHttp`) in `shouldOverrideUrlLoading`
 * - Strict auth origin isolation (`authTrustedHosts`)
 * - Full cookie & WebStorage teardown on `sessionEpoch` change
 * - Bidirectional JSBridge via `@JavascriptInterface` (`__FoundationWebViewNative`)
 *   and `resolveBridgeResponse` command (`evaluateJavascript`)
 */
class FoundationWebViewManager : SimpleViewManager<WebView>() {

  override fun getName(): String = REACT_CLASS

  @SuppressLint("SetJavaScriptEnabled")
  override fun createViewInstance(reactContext: ThemedReactContext): WebView {
    val webView = FoundationManagedWebView(reactContext)
    webView.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      allowFileAccess = false
      allowContentAccess = false
    }

    webView.addJavascriptInterface(
      NativeBridgeInterface(reactContext, webView),
      JS_INTERFACE_NAME,
    )

    webView.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(
        view: WebView?,
        request: WebResourceRequest?,
      ): Boolean {
        val targetUrl = request?.url?.toString()
        val allowed = webView.isNavigationAllowed(targetUrl)
        if (!allowed) {
          Log.w(TAG, "Blocked WebView navigation URL: $targetUrl")
        }
        // Return true to block navigation, false to allow WebView to load.
        return !allowed
      }

      override fun onPageFinished(view: WebView?, url: String?) {
        super.onPageFinished(view, url)
        val script = webView.injectedJavaScript
        if (view != null && !script.isNullOrEmpty()) {
          view.evaluateJavascript(script, null)
        }
      }
    }

    return webView
  }

  @ReactProp(name = "sourceUrl")
  fun setSourceUrl(view: WebView, sourceUrl: String?) {
    (view as? FoundationManagedWebView)?.setSourceUrl(sourceUrl)
  }

  @ReactProp(name = "allowedHosts")
  fun setAllowedHosts(view: WebView, allowedHosts: ReadableArray?) {
    (view as? FoundationManagedWebView)?.setAllowedHosts(toStringSet(allowedHosts))
  }

  @ReactProp(name = "authTrustedHosts")
  fun setAuthTrustedHosts(view: WebView, authTrustedHosts: ReadableArray?) {
    (view as? FoundationManagedWebView)?.setAuthTrustedHosts(toStringSet(authTrustedHosts))
  }

  @ReactProp(name = "allowLoopbackHttp", defaultBoolean = false)
  fun setAllowLoopbackHttp(view: WebView, allowLoopbackHttp: Boolean) {
    (view as? FoundationManagedWebView)?.setAllowLoopbackHttp(allowLoopbackHttp)
  }

  @ReactProp(name = "allowedBridgeMethods")
  fun setAllowedBridgeMethods(view: WebView, allowedBridgeMethods: ReadableArray?) {
    (view as? FoundationManagedWebView)?.setAllowedBridgeMethods(toStringSet(allowedBridgeMethods))
  }

  @ReactProp(name = "authHeader")
  fun setAuthHeader(view: WebView, authHeader: String?) {
    (view as? FoundationManagedWebView)?.setAuthHeader(authHeader)
  }

  @ReactProp(name = "sessionEpoch", defaultInt = 0)
  fun setSessionEpoch(view: WebView, sessionEpoch: Int) {
    (view as? FoundationManagedWebView)?.setSessionEpoch(sessionEpoch)
  }

  @ReactProp(name = "injectedJavaScript")
  fun setInjectedJavaScript(view: WebView, injectedJavaScript: String?) {
    (view as? FoundationManagedWebView)?.injectedJavaScript = injectedJavaScript
  }

  override fun onAfterUpdateTransaction(view: WebView) {
    super.onAfterUpdateTransaction(view)
    (view as? FoundationManagedWebView)?.commitPendingLoad()
  }

  override fun receiveCommand(root: WebView, commandId: String?, args: ReadableArray?) {
    super.receiveCommand(root, commandId, args)
    if (commandId == COMMAND_RESOLVE_BRIDGE_RESPONSE) {
      val responseJson = args?.getString(0) ?: return
      val safeJson = responseJson
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
      root.post {
        root.evaluateJavascript(
          "window.FoundationBridge && window.FoundationBridge.__resolve(${safeJson});",
          null,
        )
      }
    }
  }

  override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> {
    return MapBuilder.of(
      EVENT_ON_BRIDGE_MESSAGE,
      MapBuilder.of("registrationName", EVENT_ON_BRIDGE_MESSAGE),
    )
  }

  override fun onDropViewInstance(view: WebView) {
    view.stopLoading()
    view.removeJavascriptInterface(JS_INTERFACE_NAME)
    view.destroy()
    super.onDropViewInstance(view)
  }

  private fun toStringSet(array: ReadableArray?): Set<String> {
    if (array == null) return emptySet()
    val result = LinkedHashSet<String>(array.size())
    for (i in 0 until array.size()) {
      val item = array.getString(i)?.trim()
      if (!item.isNullOrEmpty()) {
        result.add(item)
      }
    }
    return result
  }

  private class NativeBridgeInterface(
    private val reactContext: ReactContext,
    private val webView: WebView,
  ) {
    @JavascriptInterface
    fun postMessage(rawJson: String) {
      webView.post {
        val viewTag = webView.id
        if (viewTag == -1) return@post
        val surfaceId = UIManagerHelper.getSurfaceId(reactContext)
        val dispatcher = UIManagerHelper.getEventDispatcherForReactTag(reactContext, viewTag)
        if (dispatcher != null) {
          dispatcher.dispatchEvent(BridgeMessageEvent(surfaceId, viewTag, rawJson))
        } else {
          val payload = Arguments.createMap().apply {
            putString("data", rawJson)
          }
          @Suppress("DEPRECATION")
          reactContext
            .getJSModule(RCTEventEmitter::class.java)
            .receiveEvent(viewTag, EVENT_ON_BRIDGE_MESSAGE, payload)
        }
      }
    }
  }

  private class BridgeMessageEvent(
    surfaceId: Int,
    viewTag: Int,
    private val rawJson: String,
  ) : Event<BridgeMessageEvent>(surfaceId, viewTag) {
    override fun getEventName(): String = EVENT_ON_BRIDGE_MESSAGE

    override fun getEventData(): WritableMap = Arguments.createMap().apply {
      putString("data", rawJson)
    }
  }

  private class FoundationManagedWebView(context: Context) : WebView(context) {
    private var pendingSourceUrl: String? = null
    private var loadedSourceUrl: String? = null
    private var allowedHosts: Set<String> = emptySet()
    private var authTrustedHosts: Set<String> = emptySet()
    private var allowLoopbackHttp: Boolean = false
    private var allowedBridgeMethods: Set<String> = emptySet()
    private var authHeader: String? = null
    private var sessionEpoch: Int = 0
    private var hasSessionEpoch: Boolean = false
    private var loadDirty: Boolean = false

    @Volatile
    var injectedJavaScript: String? = null

    fun setSourceUrl(url: String?) {
      val normalized = url?.trim().orEmpty().ifEmpty { null }
      if (normalized != pendingSourceUrl) {
        pendingSourceUrl = normalized
        loadDirty = true
      }
    }

    fun setAllowedHosts(hosts: Set<String>) {
      if (hosts != allowedHosts) {
        allowedHosts = hosts
        loadDirty = true
      }
    }

    fun setAuthTrustedHosts(hosts: Set<String>) {
      if (hosts != authTrustedHosts) {
        authTrustedHosts = hosts
        loadDirty = true
      }
    }

    fun setAllowLoopbackHttp(allow: Boolean) {
      if (allow != allowLoopbackHttp) {
        allowLoopbackHttp = allow
        loadDirty = true
      }
    }

    fun setAllowedBridgeMethods(methods: Set<String>) {
      allowedBridgeMethods = methods
    }

    fun setAuthHeader(header: String?) {
      val normalized = header?.trim().orEmpty().ifEmpty { null }
      if (normalized != authHeader) {
        authHeader = normalized
      }
    }

    fun setSessionEpoch(epoch: Int) {
      if (hasSessionEpoch && epoch != sessionEpoch) {
        authHeader = null
        loadedSourceUrl = null
        loadDirty = true
        stopLoading()
        clearCache(true)
        clearHistory()
        try {
          val cookieManager = CookieManager.getInstance()
          cookieManager.removeAllCookies(null)
          cookieManager.flush()
        } catch (e: Throwable) {
          Log.w(TAG, "Failed to clear cookies on sessionEpoch change: ${e.message}")
        }
        try {
          WebStorage.getInstance().deleteAllData()
        } catch (e: Throwable) {
          Log.w(TAG, "Failed to clear WebStorage on sessionEpoch change: ${e.message}")
        }
      }
      sessionEpoch = epoch
      hasSessionEpoch = true
    }

    fun commitPendingLoad() {
      if (!loadDirty) return
      val target = pendingSourceUrl ?: return
      if (!isNavigationAllowed(target)) {
        Log.w(TAG, "Refusing to load blocked sourceUrl: $target")
        return
      }
      if (target == loadedSourceUrl) {
        loadDirty = false
        return
      }
      loadDirty = false
      loadedSourceUrl = target
      val header = authHeader
      if (!header.isNullOrEmpty() && canInjectAuthHeader(target)) {
        loadUrl(target, mapOf("Authorization" to header))
      } else {
        loadUrl(target)
      }
    }

    fun isNavigationAllowed(rawUrl: String?): Boolean {
      val trimmed = rawUrl?.trim().orEmpty()
      if (trimmed.isEmpty()) return false
      val uri = try {
        Uri.parse(trimmed)
      } catch (_: Throwable) {
        return false
      }
      val scheme = uri.scheme?.lowercase(Locale.US).orEmpty()
      if (scheme in BLOCKED_SCHEMES) return false
      val host = uri.host?.trim()?.lowercase(Locale.US)?.trimEnd('.').orEmpty()
      if (host.isEmpty()) return false
      when (scheme) {
        "https" -> Unit
        "http" -> {
          if (!(allowLoopbackHttp && host in LOOPBACK_HOSTS)) return false
        }
        else -> return false
      }
      return matchesAnyHost(host, allowedHosts)
    }

    private fun canInjectAuthHeader(rawUrl: String?): Boolean {
      if (!isNavigationAllowed(rawUrl)) return false
      val host = try {
        Uri.parse(rawUrl?.trim()).host?.trim()?.lowercase(Locale.US)?.trimEnd('.').orEmpty()
      } catch (_: Throwable) {
        ""
      }
      if (host.isEmpty()) return false
      return matchesAnyHost(host, authTrustedHosts)
    }

    private fun matchesAnyHost(hostname: String, patterns: Set<String>): Boolean {
      return patterns.any { pattern -> matchesHostPattern(hostname, pattern) }
    }

    private fun matchesHostPattern(hostname: String, pattern: String): Boolean {
      val normalizedPattern = pattern.trim().lowercase(Locale.US).trimEnd('.')
      if (normalizedPattern.isEmpty()) return false
      if (normalizedPattern.startsWith("*.")) {
        val baseDomain = normalizedPattern.substring(2)
        if (baseDomain.isEmpty() || baseDomain.startsWith(".") || baseDomain.contains("*")) {
          return false
        }
        return hostname.length > baseDomain.length + 1 && hostname.endsWith(".$baseDomain")
      }
      if (normalizedPattern.contains("*")) return false
      return hostname == normalizedPattern
    }
  }

  companion object {
    const val REACT_CLASS = "FoundationWebView"
    const val JS_INTERFACE_NAME = "__FoundationWebViewNative"
    const val EVENT_ON_BRIDGE_MESSAGE = "onBridgeMessage"
    const val COMMAND_RESOLVE_BRIDGE_RESPONSE = "resolveBridgeResponse"
    private const val TAG = "FoundationWebView"
    private val BLOCKED_SCHEMES = setOf("javascript", "file", "data", "blob", "vbscript", "about")
    private val LOOPBACK_HOSTS = setOf("127.0.0.1", "localhost", "::1")
  }
}
