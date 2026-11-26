package org.foundation.session.lite

import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

enum class LiteAuthFailureReason(val wireCode: String) {
  INVALID_CREDENTIALS("INVALID_CREDENTIALS"),
  REFRESH_EXPIRED("REFRESH_EXPIRED"),
  NETWORK_ERROR("NETWORK_ERROR"),
  CANCELLED("CANCELLED"),
  UNKNOWN("UNKNOWN"),
}

class LiteAuthenticationRejectedException(
  val reasonCode: LiteAuthFailureReason = LiteAuthFailureReason.UNKNOWN,
  message: String = "E_AUTHENTICATION_REJECTED",
  cause: Throwable? = null,
) : Exception(message, cause) {
  override fun toString() = "LiteAuthenticationRejectedException(reasonCode=${reasonCode.wireCode})"
}

class LiteAuthenticationResult(
  val accountId: String,
  val credentials: LiteCredentials,
  val expiresAt: Long,
  val reasonCode: LiteAuthFailureReason? = null,
) {
  val isRejected: Boolean
    get() = reasonCode != null

  companion object {
    @JvmStatic
    fun rejected(
      reasonCode: LiteAuthFailureReason = LiteAuthFailureReason.UNKNOWN,
    ): LiteAuthenticationResult =
      LiteAuthenticationResult(
        accountId = "",
        credentials = LiteCredentials("", ""),
        expiresAt = 0L,
        reasonCode = reasonCode,
      )
  }

  override fun toString() = "LiteAuthenticationResult(REDACTED)"
}

class LiteAuthenticationRequest(
  val intent: String,
  val identity: LiteIdentity,
  val accountIdHint: String?,
  /** Native-only: never serialize this request to RN or logs. */
  val credentials: LiteCredentials?,
) {
  override fun toString() = "LiteAuthenticationRequest(REDACTED)"
}

fun interface LiteAuthenticationProvider {
  fun authenticate(
    request: LiteAuthenticationRequest,
    complete: (LiteAuthenticationResult?) -> Unit,
  )
}

/**
 * All store/open/transition/cleanup work goes through this dedicated IO executor. Provider IO and
 * user interaction never run on that executor or under the owner lock.
 */
class LiteRuntime(
  private val factory: () -> LiteOwner,
  private val provider: LiteAuthenticationProvider?,
  private val io: ExecutorService = Executors.newSingleThreadExecutor {
    Thread(it, "FoundationSessionLite-IO").apply { isDaemon = true }
  },
) {
  private val authentication = Executors.newCachedThreadPool {
    Thread(it, "FoundationSessionLite-Auth").apply { isDaemon = true }
  }
  private val deadlines = Executors.newSingleThreadScheduledExecutor {
    Thread(it, "FoundationSessionLite-Timeout").apply { isDaemon = true }
  }
  private var installed: LiteOwner? = null
  private val authenticationSlots = java.util.concurrent.Semaphore(8)
  val owner: LiteOwner
    get() = installed ?: error("Lite owner not opened")

  fun <T> submit(work: () -> T): CompletableFuture<T> {
    val result = CompletableFuture<T>()
    io.execute {
      try {
        result.complete(work())
      } catch (e: Throwable) {
        result.completeExceptionally(e)
      }
    }
    return result
  }

  fun open(): CompletableFuture<LiteSnapshot> = submit {
    val value = installed ?: factory().also { installed = it }
    value.open()
  }

  fun authenticate(
    capture: LiteCapture,
    intent: String,
    accountHint: String? = null,
  ): CompletableFuture<LiteSnapshot> {
    val result = CompletableFuture<LiteSnapshot>()
    require(intent in setOf("login", "refresh"))
    submit {
      if (!owner.isCurrent(capture)) throw LiteStale()
      val p = provider ?: error("E_AUTHENTICATION_PROVIDER_REQUIRED")
      if (!authenticationSlots.tryAcquire()) error("E_AUTHENTICATION_BUSY")
      result.whenComplete { _, _ -> authenticationSlots.release() }
      val existing = if (intent == "refresh") owner.credentials(capture) else null
      val request = LiteAuthenticationRequest(intent, capture.identity, accountHint, existing)
      val once = AtomicBoolean()
      val timeout =
        deadlines.schedule(
          {
            if (once.compareAndSet(false, true)) result.completeExceptionally(LiteUnavailable())
          },
          30,
          java.util.concurrent.TimeUnit.SECONDS,
        )
      authentication.execute {
        try {
          p.authenticate(request) { verified ->
            if (once.compareAndSet(false, true)) {
              timeout.cancel(false)
              submit {
                if (verified == null)
                  throw LiteAuthenticationRejectedException(LiteAuthFailureReason.UNKNOWN)
                if (verified.isRejected)
                  throw LiteAuthenticationRejectedException(
                    verified.reasonCode ?: LiteAuthFailureReason.UNKNOWN,
                  )
                if (verified.expiresAt <= System.currentTimeMillis())
                  throw LiteAuthenticationRejectedException(
                    if (intent == "refresh") LiteAuthFailureReason.REFRESH_EXPIRED
                    else LiteAuthFailureReason.UNKNOWN,
                  )
                if (intent == "refresh") {
                  if (owner.snapshot().accountId != verified.accountId) throw LiteStale()
                  owner.refresh(capture, verified.credentials, verified.expiresAt)
                } else
                  owner.login(capture, verified.accountId, verified.credentials, verified.expiresAt)
              }
                .whenComplete { value, error ->
                  if (error != null) result.completeExceptionally(error) else result.complete(value)
                }
            }
          }
        } catch (e: Throwable) {
          if (once.compareAndSet(false, true)) {
            timeout.cancel(false)
            result.completeExceptionally(e)
          }
        }
      }
    }
      .whenComplete { _, error -> if (error != null) result.completeExceptionally(error) }
    return result
  }
}
