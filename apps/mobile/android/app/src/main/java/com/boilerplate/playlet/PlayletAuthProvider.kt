package com.boilerplate.playlet

import android.util.Log
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.foundation.session.lite.LiteAuthenticationProvider
import org.foundation.session.lite.LiteAuthenticationRequest
import org.foundation.session.lite.LiteAuthenticationResult
import org.foundation.session.lite.LiteCredentials
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * PlayletStore Android thin-host authentication provider for Session Lite Protocol 4.
 *
 * Connects to the PlayletStore Mock Backend (`/api/v1/auth/login` and `/api/v1/auth/refresh`)
 * using OkHttp. Credentials and tokens stay strictly in native memory and are never logged.
 */
class PlayletAuthProvider(
  baseUrl: String = DEFAULT_BASE_URL,
  private val client: OkHttpClient = defaultHttpClient(),
  private val passwordResolver: (String) -> String = ::defaultDemoPassword,
  private val onAuthError: ((String) -> Unit)? = null,
) : LiteAuthenticationProvider {

  private val normalizedBaseUrl: String = baseUrl.trimEnd('/')

  override fun authenticate(
    request: LiteAuthenticationRequest,
    complete: (LiteAuthenticationResult?) -> Unit,
  ) {
    val result =
      try {
        when (request.intent) {
          INTENT_LOGIN -> performLogin(request)
          INTENT_REFRESH -> performRefresh(request)
          else -> {
            reportError(ERROR_UNSUPPORTED_INTENT)
            null
          }
        }
      } catch (_: IOException) {
        reportError(ERROR_NETWORK)
        null
      } catch (_: Exception) {
        reportError(ERROR_INVALID_RESPONSE)
        null
      }
    complete(result)
  }

  private fun performLogin(request: LiteAuthenticationRequest): LiteAuthenticationResult? {
    val (username, password) = resolveLoginInput(request.accountIdHint) ?: run {
      reportError(ERROR_INVALID_CREDENTIALS)
      return null
    }
    val payload =
      JSONObject()
        .put("username", username)
        .put("password", password)
        .toString()
    return executeAuthRequest(
      path = PATH_LOGIN,
      jsonBody = payload,
      fallbackErrorCode = ERROR_INVALID_CREDENTIALS,
    )
  }

  private fun performRefresh(request: LiteAuthenticationRequest): LiteAuthenticationResult? {
    val refreshToken = request.credentials?.refreshToken?.trim().orEmpty()
    if (refreshToken.isEmpty()) {
      reportError(ERROR_REFRESH_EXPIRED)
      return null
    }
    val payload = JSONObject().put("refreshToken", refreshToken).toString()
    return executeAuthRequest(
      path = PATH_REFRESH,
      jsonBody = payload,
      fallbackErrorCode = ERROR_REFRESH_EXPIRED,
    )
  }

  private fun executeAuthRequest(
    path: String,
    jsonBody: String,
    fallbackErrorCode: String,
  ): LiteAuthenticationResult? {
    val httpRequest =
      Request.Builder()
        .url("$normalizedBaseUrl$path")
        .post(jsonBody.toRequestBody(JSON_MEDIA_TYPE))
        .header("Accept", "application/json")
        .build()

    client.newCall(httpRequest).execute().use { response ->
      val bodyText = response.body?.string().orEmpty()
      if (!response.isSuccessful) {
        val mappedError = mapServerErrorCode(bodyText, fallbackErrorCode)
        reportError(mappedError)
        return null
      }
      return parseAuthSuccess(bodyText)
    }
  }

  private fun resolveLoginInput(accountIdHint: String?): Pair<String, String>? {
    val rawHint = accountIdHint?.trim().orEmpty()
    if (rawHint.isEmpty()) return null

    // Support either a bare username ("alice" / "bob") or "username:password" hint format.
    val separator = rawHint.indexOf(':')
    val rawUsername = if (separator >= 0) rawHint.substring(0, separator) else rawHint
    val username = normalizeAccountUsername(rawUsername) ?: return null
    val password =
      if (separator >= 0) rawHint.substring(separator + 1)
      else passwordResolver(username)
    if (password.isEmpty()) return null
    return username to password
  }

  private fun parseAuthSuccess(bodyText: String): LiteAuthenticationResult? {
    if (bodyText.isBlank()) {
      reportError(ERROR_INVALID_RESPONSE)
      return null
    }
    val root = JSONObject(bodyText)
    val accessToken = root.optString("accessToken", "").trim()
    val refreshToken = root.optString("refreshToken", "").trim()
    val expiresInSec = root.optLong("expiresInSec", 0L)
    val user = root.optJSONObject("user")
    val accountId =
      user?.optString("userId", "")?.trim().orEmpty().ifEmpty {
        user?.optString("username", "")?.trim().orEmpty()
      }

    if (accessToken.isEmpty() || refreshToken.isEmpty() || accountId.isEmpty() || expiresInSec <= 0L) {
      reportError(ERROR_INVALID_RESPONSE)
      return null
    }

    val expiresAt = System.currentTimeMillis() + expiresInSec * 1000L
    return LiteAuthenticationResult(
      accountId = accountId,
      credentials = LiteCredentials(accessToken = accessToken, refreshToken = refreshToken),
      expiresAt = expiresAt,
    )
  }

  internal fun mapServerErrorCode(bodyText: String, fallbackErrorCode: String): String {
    val serverCode =
      try {
        JSONObject(bodyText).optJSONObject("error")?.optString("code", "")?.trim().orEmpty()
      } catch (_: Exception) {
        ""
      }
    return when (serverCode) {
      ERROR_INVALID_CREDENTIALS -> ERROR_INVALID_CREDENTIALS
      ERROR_REFRESH_EXPIRED -> ERROR_REFRESH_EXPIRED
      ERROR_TOKEN_EXPIRED -> ERROR_TOKEN_EXPIRED
      ERROR_UNAUTHORIZED -> ERROR_UNAUTHORIZED
      else -> fallbackErrorCode
    }
  }

  private fun reportError(code: String) {
    // Log only the non-sensitive error code; never log tokens, passwords, or raw response bodies.
    Log.w(TAG, "auth_failed code=$code")
    onAuthError?.invoke(code)
  }

  override fun toString(): String = "PlayletAuthProvider(baseUrl=$normalizedBaseUrl)"

  companion object {
    private const val TAG = "PlayletAuthProvider"
    const val DEFAULT_BASE_URL = "http://127.0.0.1:18080"
    const val PATH_LOGIN = "/api/v1/auth/login"
    const val PATH_REFRESH = "/api/v1/auth/refresh"

    const val INTENT_LOGIN = "login"
    const val INTENT_REFRESH = "refresh"

    const val ERROR_INVALID_CREDENTIALS = "INVALID_CREDENTIALS"
    const val ERROR_REFRESH_EXPIRED = "REFRESH_EXPIRED"
    const val ERROR_TOKEN_EXPIRED = "TOKEN_EXPIRED"
    const val ERROR_UNAUTHORIZED = "UNAUTHORIZED"
    const val ERROR_UNSUPPORTED_INTENT = "UNSUPPORTED_INTENT"
    const val ERROR_NETWORK = "NETWORK_ERROR"
    const val ERROR_INVALID_RESPONSE = "INVALID_RESPONSE"

    private const val DEMO_PASSWORD = "playlet123"
    private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

    private fun defaultHttpClient(): OkHttpClient =
      OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    internal fun normalizeAccountUsername(raw: String): String? {
      val normalized = raw.trim().lowercase()
      return when (normalized) {
        "alice", "u_alice" -> "alice"
        "bob", "u_bob" -> "bob"
        else -> normalized.takeIf { it.isNotEmpty() }
      }
    }

    internal fun defaultDemoPassword(username: String): String =
      when (username) {
        "alice", "bob" -> DEMO_PASSWORD
        else -> ""
      }
  }
}
