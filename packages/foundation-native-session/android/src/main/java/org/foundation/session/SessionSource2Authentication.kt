package org.foundation.session

import java.security.MessageDigest
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.atomic.AtomicBoolean
import org.foundation.storage.FoundationResourceJsonV3
import org.json.JSONObject

/** Read-only native source inspection. No transition ticket, refresh or candidate grant exists. */
class SessionSource2AuthenticationRequest
internal constructor(
    val applicationId: String,
    val installation: String,
    val environment: String,
    val bootId: String,
    val realmId: String,
    val generation: Long,
    val revision: Long,
    val sourceCipherSha256: String,
    private val credentials: SessionUnverifiedAuthenticationCandidate,
) {
  val accountId
    get() = credentials.accountId

  val accessToken
    get() = credentials.accessToken

  val refreshToken
    get() = credentials.refreshToken

  val expiresAt
    get() = credentials.expiresAt

  internal fun matches(value: SessionVerifiedAuthentication) = credentials.matches(value)

  override fun toString() = "SessionSource2AuthenticationRequest(redacted)"
}

/**
 * Optional extra capability of the configured native provider. Implement with a real trusted
 * read-only check. Never refresh/reissue a token, log credentials or accept a JS claim.
 */
interface SessionSource2AuthenticationProvider : SessionAuthenticationProvider {
  fun validateExistingSource(
      request: SessionSource2AuthenticationRequest,
      completion: SessionSource2AuthenticationCompletion
  )
}

interface SessionSource2AuthenticationCompletion {
  fun verified(value: SessionVerifiedAuthentication)

  fun rejected()
}

/** Private capture and one-use approval, never exported by a React method. */
internal object FoundationSessionSource2Authentication {
  const val PURPOSE = "session-source2-authentication-v1"
  private const val MAX_WAIT_MS = 30000L
  private val timer =
      ScheduledThreadPoolExecutor(1) { work ->
            Thread(work, "foundation-source-auth-timeout").apply { isDaemon = true }
          }
          .apply { removeOnCancelPolicy = true }

  fun hash(raw: ByteArray): String =
      MessageDigest.getInstance("SHA-256").digest(raw).joinToString("") { "%02x".format(it) }

  private fun digest(value: JSONObject): String {
    val bytes = FoundationResourceJsonV3.bytes(value)
    return try {
      hash(bytes)
    } finally {
      bytes.fill(0)
    }
  }

  private fun state(payload: JSONObject) = payload.getJSONObject("state")

  private fun auth(payload: JSONObject) =
      JSONObject()
          .put("accountId", state(payload).get("accountId"))
          .put("credentials", payload.get("credentials"))

  fun mode(payload: JSONObject): String {
    val s = state(payload)
    if (s.isNull("accountId") && payload.isNull("credentials")) return "anonymous"
    check(!s.isNull("accountId") && !payload.isNull("credentials")) { "E_AUTHENTICATION_REJECTED" }
    return "authenticated"
  }

  class Capture
  private constructor(
      val applicationId: String,
      val sourceCipherHash: String,
      private val payload: JSONObject,
      val mode: String,
      val authenticationDigest: String,
      val fullFenceDigest: String,
  ) {
    companion object {
      fun read(app: String, cipher: ByteArray, value: JSONObject): Capture {
        check(value.getInt("schema") == 2) { "E_AUTHENTICATION_REJECTED" }
        val copy = JSONObject(value.toString())
        val s = state(copy)
        FoundationResourceJsonV3.fence(s.getJSONObject("fence"))
        val m = mode(copy)
        check(
            copy.isNull("pending") &&
                !s.getBoolean("cleanupPending") &&
                s.getString("phase") == m) {
              "E_LIFECYCLE_NOT_READY"
            }
        if (m == "authenticated") {
          val c = copy.getJSONObject("credentials")
          SessionUnverifiedAuthenticationCandidate(
              s.getString("accountId"),
              c.getString("accessToken"),
              FoundationResourceJsonV3.uint(c.get("expiresAt")),
              if (c.has("refreshToken")) c.getString("refreshToken") else null)
          check(c.getLong("expiresAt") == s.getLong("expiresAt")) { "E_AUTHENTICATION_REJECTED" }
        } else check(s.isNull("expiresAt")) { "E_AUTHENTICATION_REJECTED" }
        return Capture(
            app, hash(cipher), copy, m, digest(auth(copy)), digest(s.getJSONObject("fence")))
      }
    }

    fun request(): SessionSource2AuthenticationRequest {
      check(mode == "authenticated") { "E_AUTHENTICATION_REJECTED" }
      val s = state(payload)
      val f = s.getJSONObject("fence")
      val c = payload.getJSONObject("credentials")
      return SessionSource2AuthenticationRequest(
          applicationId,
          f.getString("installation"),
          f.getString("environment"),
          f.getString("bootId"),
          f.getString("realmId"),
          f.getLong("generation"),
          f.getLong("revision"),
          sourceCipherHash,
          SessionUnverifiedAuthenticationCandidate(
              s.getString("accountId"),
              c.getString("accessToken"),
              c.getLong("expiresAt"),
              if (c.has("refreshToken")) c.getString("refreshToken") else null))
    }

    fun live() {
      if (mode == "authenticated")
          check(
              payload.getJSONObject("credentials").getLong("expiresAt") >
                  System.currentTimeMillis()) {
                "E_AUTHENTICATION_REJECTED"
              }
    }

    override fun toString() = "Source2AuthenticationCapture(redacted)"
  }

  class Approval private constructor(private val original: Capture, private val deadline: Long) {
    private val consumed = AtomicBoolean(false)

    companion object {
      fun create(capture: Capture, deadline: Long) = Approval(capture, deadline)
    }

    /**
     * Caller holds the original ModuleStorage -> Boot -> Session locks and supplies an actual fresh
     * raw decode. A stale check consumes this approval; it cannot later be replayed.
     */
    fun claim(current: Capture): Claim {
      check(consumed.compareAndSet(false, true)) { "E_AUTHENTICATION_REJECTED" }
      check(System.nanoTime() <= deadline) { "E_AUTHENTICATION_REJECTED" }
      check(
          original.applicationId == current.applicationId &&
              original.sourceCipherHash == current.sourceCipherHash &&
              original.authenticationDigest == current.authenticationDigest &&
              original.fullFenceDigest == current.fullFenceDigest &&
              original.mode == current.mode) {
            "E_STALE_FENCE"
          }
      current.live()
      return Claim(current, deadline)
    }

    override fun toString() = "Source2AuthenticationApproval(redacted)"
  }

  class Claim internal constructor(private val original: Capture, private val deadline: Long) {
    private val used = AtomicBoolean(false)

    /** Only the existing deterministic normalization may run between claim and this capture. */
    fun normalized(current: Capture): Binding {
      check(used.compareAndSet(false, true) && System.nanoTime() <= deadline) {
        "E_AUTHENTICATION_REJECTED"
      }
      check(
          original.applicationId == current.applicationId &&
              original.mode == current.mode &&
              original.authenticationDigest == current.authenticationDigest &&
              original.fullFenceDigest == current.fullFenceDigest) {
            "E_STALE_FENCE"
          }
      current.live()
      return Binding(
          JSONObject()
              .put("formatVersion", 1)
              .put("purpose", PURPOSE)
              .put("mode", current.mode)
              .put("originalCipherHash", original.sourceCipherHash)
              .put("normalizedCipherHash", current.sourceCipherHash)
              .put("authenticationDigest", current.authenticationDigest)
              .put("fullFenceDigest", current.fullFenceDigest),
          deadline)
    }
  }

  class Binding
  internal constructor(private val marker: JSONObject, private val deadline: Long? = null) {
    fun forCandidate(candidate: JSONObject, sourceHash: String): JSONObject {
      check(deadline == null || System.nanoTime() <= deadline) { "E_AUTHENTICATION_REJECTED" }
      if (mode(candidate) == "authenticated")
          check(
              candidate.getJSONObject("credentials").getLong("expiresAt") >
                  System.currentTimeMillis()) {
                "E_AUTHENTICATION_REJECTED"
              }
      validateCandidate(marker, candidate, sourceHash)
      return JSONObject(marker.toString())
    }

    override fun toString() = "Source2AuthenticationBinding(redacted)"
  }

  fun authorize(
      provider: SessionAuthenticationProvider?,
      capture: Capture,
      budgetMs: Long = MAX_WAIT_MS
  ): CompletableFuture<Approval> {
    require(budgetMs in 1..MAX_WAIT_MS)
    capture.live()
    val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(budgetMs)
    if (capture.mode == "anonymous")
        return CompletableFuture.completedFuture(Approval.create(capture, deadline))
    val result = CompletableFuture<Approval>()
    val sourceProvider = provider as? SessionSource2AuthenticationProvider
    if (sourceProvider == null) {
      result.completeExceptionally(IllegalStateException("E_AUTHENTICATION_PROVIDER_REQUIRED"))
      return result
    }
    val request = capture.request()
    val terminal = AtomicBoolean(false)
    val reply =
        object : SessionSource2AuthenticationCompletion {
          override fun verified(value: SessionVerifiedAuthentication) {
            if (!terminal.compareAndSet(false, true)) return
            try {
              check(request.matches(value)) { "E_AUTHENTICATION_REJECTED" }
              capture.live()
              result.complete(Approval.create(capture, deadline))
            } catch (_: Exception) {
              result.completeExceptionally(IllegalStateException("E_AUTHENTICATION_REJECTED"))
            }
          }

          override fun rejected() {
            if (terminal.compareAndSet(false, true))
                result.completeExceptionally(IllegalStateException("E_AUTHENTICATION_REJECTED"))
          }
        }
    val expiry = timer.schedule({ reply.rejected() }, budgetMs, TimeUnit.MILLISECONDS)
    result.whenComplete { _, _ ->
      terminal.set(true)
      expiry.cancel(false)
    }
    // Provider code and callbacks never run under the caller's native locks.
    CompletableFuture.runAsync {
      try {
        sourceProvider.validateExistingSource(request, reply)
      } catch (_: Exception) {
        reply.rejected()
      }
    }
    return result
  }

  fun validateMarker(marker: JSONObject) {
    FoundationResourceJsonV3.exact(
        marker,
        setOf(
            "formatVersion",
            "purpose",
            "mode",
            "originalCipherHash",
            "normalizedCipherHash",
            "authenticationDigest",
            "fullFenceDigest"))
    check(
        FoundationResourceJsonV3.uint(marker.get("formatVersion")) == 1L &&
            marker.getString("purpose") == PURPOSE &&
            marker.getString("mode") in setOf("anonymous", "authenticated")) {
          "E_AUTHENTICATION_REJECTED"
        }
    for (k in
        listOf(
            "originalCipherHash",
            "normalizedCipherHash",
            "authenticationDigest",
            "fullFenceDigest")) check(marker.getString(k).matches(Regex("[a-f0-9]{64}"))) {
      "E_AUTHENTICATION_REJECTED"
    }
  }

  fun validateCandidate(marker: JSONObject?, candidate: JSONObject, sourceHash: String) {
    if (marker == null) {
      check(mode(candidate) == "anonymous") { "E_AUTHENTICATION_PROVIDER_REQUIRED" }
      return
    }
    validateMarker(marker)
    check(
        marker.getString("normalizedCipherHash") == sourceHash &&
            marker.getString("mode") == mode(candidate) &&
            marker.getString("authenticationDigest") == digest(auth(candidate)) &&
            marker.getString("fullFenceDigest") ==
                digest(state(candidate).getJSONObject("fence"))) {
          "E_AUTHENTICATION_REJECTED"
        }
  }

  fun anonymousForCandidate(candidate: JSONObject, sourceHash: String): Binding {
    check(mode(candidate) == "anonymous") { "E_AUTHENTICATION_PROVIDER_REQUIRED" }
    return Binding(
        JSONObject()
            .put("formatVersion", 1)
            .put("purpose", PURPOSE)
            .put("mode", "anonymous")
            .put("originalCipherHash", sourceHash)
            .put("normalizedCipherHash", sourceHash)
            .put("authenticationDigest", digest(auth(candidate)))
            .put("fullFenceDigest", digest(state(candidate).getJSONObject("fence"))))
  }

  fun validateStable(
      marker: JSONObject?,
      payload: JSONObject,
      sourceHash: String,
      initial: Boolean
  ) {
    if (marker == null) {
      check(mode(payload) == "anonymous") { "E_AUTHENTICATION_PROVIDER_REQUIRED" }
      return
    }
    validateMarker(marker)
    check(marker.getString("normalizedCipherHash") == sourceHash) { "E_AUTHENTICATION_REJECTED" }
    if (initial) validateCandidate(marker, payload, sourceHash)
  }
}
