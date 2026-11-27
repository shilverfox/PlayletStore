package org.foundation.webview

import android.net.Uri
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import java.util.Locale

data class WebViewSecurityPolicy(
    val allowedHosts: Set<String>,
    val authTrustedHosts: Set<String> = emptySet(),
    val allowLoopbackHttp: Boolean = false,
    val allowedBridgeMethods: Set<String> = DEFAULT_ALLOWED_METHODS,
) {
    companion object {
        val DEFAULT_ALLOWED_METHODS: Set<String> = setOf(
            "getAppInfo",
            "openDeepLink",
            "requestPermission",
            "getAuthHeader",
            "closeWebView",
            "trackEvent",
        )
    }
}

data class UrlValidationResult(
    val allowed: Boolean,
    val normalizedUrl: String? = null,
    val hostname: String? = null,
    val errorCode: String? = null,
    val errorMessage: String? = null,
)

data class WebViewBridgeRequest(
    val requestId: String,
    val method: String,
    val originUrl: String,
    val params: Map<String, Any?> = emptyMap(),
)

data class WebViewBridgeResponse(
    val requestId: String,
    val ok: Boolean,
    val data: Map<String, Any?>? = null,
    val errorCode: String? = null,
    val errorMessage: String? = null,
)

/**
 * Android WebView security guard enforcing URL allowlisting in WebViewClient.shouldOverrideUrlLoading,
 * JSBridge method allowlisting, strict auth origin isolation, and full cookie/WebStorage teardown
 * on session revocation (alice -> bob).
 */
class FoundationWebViewGuard(
    private val policy: WebViewSecurityPolicy,
    initialSessionEpoch: Long = 1L,
    private val onSessionTeardown: ((previousEpoch: Long, nextEpoch: Long) -> Unit)? = null,
) {
    companion object {
        const val E_WEBVIEW_URL_BLOCKED = "E_WEBVIEW_URL_BLOCKED"
        const val E_WEBVIEW_BRIDGE_METHOD_DENIED = "E_WEBVIEW_BRIDGE_METHOD_DENIED"
        const val E_WEBVIEW_AUTH_ORIGIN_DENIED = "E_WEBVIEW_AUTH_ORIGIN_DENIED"
        const val E_WEBVIEW_NO_AUTH_SESSION = "E_WEBVIEW_NO_AUTH_SESSION"

        private val BLOCKED_SCHEMES = setOf("javascript", "file", "data", "blob", "vbscript", "about")
        private val LOOPBACK_HOSTS = setOf("127.0.0.1", "localhost", "::1")
    }

    @Volatile
    private var sessionEpoch: Long = initialSessionEpoch

    @Volatile
    private var cachedAuthHeader: String? = null

    fun getSessionEpoch(): Long = sessionEpoch

    fun getCachedAuthHeader(): String? = cachedAuthHeader

    @Synchronized
    fun setAuthHeader(authHeader: String?) {
        val trimmed = authHeader?.trim()
        cachedAuthHeader = if (trimmed.isNullOrEmpty()) null else trimmed
    }

    fun validateNavigationUrl(rawUrl: String?): UrlValidationResult {
        val trimmed = rawUrl?.trim().orEmpty()
        if (trimmed.isEmpty()) {
            return UrlValidationResult(
                allowed = false,
                errorCode = E_WEBVIEW_URL_BLOCKED,
                errorMessage = "Navigation URL cannot be empty.",
            )
        }

        val uri = try {
            Uri.parse(trimmed)
        } catch (_: Throwable) {
            return UrlValidationResult(
                allowed = false,
                errorCode = E_WEBVIEW_URL_BLOCKED,
                errorMessage = "Malformed navigation URL: $trimmed",
            )
        }

        val scheme = uri.scheme?.lowercase(Locale.US).orEmpty()
        if (scheme in BLOCKED_SCHEMES) {
            return UrlValidationResult(
                allowed = false,
                errorCode = E_WEBVIEW_URL_BLOCKED,
                errorMessage = "Blocked dangerous URL scheme: $scheme",
            )
        }

        val host = uri.host?.trim()?.lowercase(Locale.US)?.trimEnd('.').orEmpty()
        if (host.isEmpty()) {
            return UrlValidationResult(
                allowed = false,
                errorCode = E_WEBVIEW_URL_BLOCKED,
                errorMessage = "Navigation URL is missing a valid host.",
            )
        }

        when (scheme) {
            "https" -> Unit
            "http" -> {
                if (!(policy.allowLoopbackHttp && host in LOOPBACK_HOSTS)) {
                    return UrlValidationResult(
                        allowed = false,
                        errorCode = E_WEBVIEW_URL_BLOCKED,
                        errorMessage = "Non-HTTPS navigation URL is blocked: $trimmed",
                    )
                }
            }
            else -> {
                return UrlValidationResult(
                    allowed = false,
                    errorCode = E_WEBVIEW_URL_BLOCKED,
                    errorMessage = "Unsupported navigation URL scheme: $scheme",
                )
            }
        }

        if (!matchesAnyHost(host, policy.allowedHosts)) {
            return UrlValidationResult(
                allowed = false,
                errorCode = E_WEBVIEW_URL_BLOCKED,
                errorMessage = "Navigation host is not in allowedHosts: $host",
            )
        }

        return UrlValidationResult(
            allowed = true,
            normalizedUrl = uri.toString(),
            hostname = host,
        )
    }

    fun canInjectAuthHeader(rawUrl: String?): Boolean {
        val validation = validateNavigationUrl(rawUrl)
        if (!validation.allowed || validation.hostname == null) {
            return false
        }
        return matchesAnyHost(validation.hostname, policy.authTrustedHosts)
    }

    fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        val targetUrl = request?.url?.toString()
        val validation = validateNavigationUrl(targetUrl)
        // Return true to block navigation, false to allow WebView to load the URL.
        return !validation.allowed
    }

    fun createWebViewClient(): WebViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(
            view: WebView?,
            request: WebResourceRequest?,
        ): Boolean = this@FoundationWebViewGuard.shouldOverrideUrlLoading(view, request)
    }

    fun dispatchBridgeCall(request: WebViewBridgeRequest): WebViewBridgeResponse {
        val urlCheck = validateNavigationUrl(request.originUrl)
        if (!urlCheck.allowed) {
            return WebViewBridgeResponse(
                requestId = request.requestId,
                ok = false,
                errorCode = E_WEBVIEW_URL_BLOCKED,
                errorMessage = urlCheck.errorMessage ?: "Origin URL is blocked.",
            )
        }

        if (request.method !in policy.allowedBridgeMethods) {
            return WebViewBridgeResponse(
                requestId = request.requestId,
                ok = false,
                errorCode = E_WEBVIEW_BRIDGE_METHOD_DENIED,
                errorMessage = "JSBridge method ${request.method} is not allowed.",
            )
        }

        if (request.method == "getAuthHeader") {
            if (!canInjectAuthHeader(request.originUrl)) {
                return WebViewBridgeResponse(
                    requestId = request.requestId,
                    ok = false,
                    errorCode = E_WEBVIEW_AUTH_ORIGIN_DENIED,
                    errorMessage = "Origin ${request.originUrl} is not in authTrustedHosts.",
                )
            }
            val auth = cachedAuthHeader
                ?: return WebViewBridgeResponse(
                    requestId = request.requestId,
                    ok = false,
                    errorCode = E_WEBVIEW_NO_AUTH_SESSION,
                    errorMessage = "No active auth session for WebView.",
                )
            return WebViewBridgeResponse(
                requestId = request.requestId,
                ok = true,
                data = mapOf("authorization" to auth, "sessionEpoch" to sessionEpoch),
            )
        }

        return WebViewBridgeResponse(
            requestId = request.requestId,
            ok = true,
            data = mapOf("method" to request.method, "sessionEpoch" to sessionEpoch),
        )
    }

    @JavascriptInterface
    fun postBridgeMessage(requestId: String, method: String, originUrl: String): String {
        val response = dispatchBridgeCall(
            WebViewBridgeRequest(
                requestId = requestId,
                method = method,
                originUrl = originUrl,
            ),
        )
        return if (response.ok) {
            """{"requestId":"${response.requestId}","ok":true}"""
        } else {
            """{"requestId":"${response.requestId}","ok":false,"errorCode":"${response.errorCode}"}"""
        }
    }

    @Synchronized
    fun revokeSession(nextEpoch: Long) {
        val previousEpoch = sessionEpoch
        cachedAuthHeader = null
        sessionEpoch = nextEpoch

        try {
            val cookieManager = CookieManager.getInstance()
            cookieManager.removeAllCookies(null)
            cookieManager.flush()
        } catch (_: Throwable) {
            // Ignored when invoked outside Android WebView runtime.
        }

        try {
            WebStorage.getInstance().deleteAllData()
        } catch (_: Throwable) {
            // Ignored when invoked outside Android WebView runtime.
        }

        onSessionTeardown?.invoke(previousEpoch, nextEpoch)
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
