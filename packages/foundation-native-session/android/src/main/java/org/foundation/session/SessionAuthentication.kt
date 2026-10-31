package org.foundation.session

/**
 * A native snapshot captured under Session authority, never a JS-selected authentication scope.
 * Provider IO runs outside Boot/Session locks; its result still requires the same fence at commit.
 */
class SessionAuthenticationRequest
internal constructor(
    val applicationId: String,
    val installation: String,
    val environment: String,
    val bootId: String,
    val realmId: String,
    val generation: Long,
    val revision: Long,
    val operationId: String,
    val transitionTicket: String,
    val intent: String,
    val accountIdHint: String?,
    val unverifiedCandidate: SessionUnverifiedAuthenticationCandidate? = null,
) {
  init {
    val identifier = Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")
    require(
        listOf(applicationId, installation, bootId, realmId, operationId, transitionTicket).all {
          it.matches(identifier)
        })
    require(environment in setOf("development", "staging", "production"))
    require(generation in 0..9007199254740991L && revision in 0..9007199254740991L)
    require(intent in setOf("restore", "switch", "refresh", "logout", "expire", "revoke"))
    require(accountIdHint == null || accountIdHint.matches(identifier))
  }
}

/**
 * Read-only, untrusted credentials sealed in the requested operation. The host must verify these
 * against its trusted authority and return the same values; this object is never a grant and must
 * never be logged.
 */
class SessionUnverifiedAuthenticationCandidate
internal constructor(
    val accountId: String,
    val accessToken: String,
    val expiresAt: Long,
    val refreshToken: String?,
) {
  init {
    require(accountId.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")))
    require(expiresAt in 1..9007199254740991L)
    for (token in listOfNotNull(accessToken, refreshToken)) require(
        token.length in 1..16384 && token.all { it.code in 0x21..0x7e })
  }

  internal fun matches(verified: SessionVerifiedAuthentication): Boolean =
      accountId == verified.accountId &&
          accessToken == verified.accessToken &&
          expiresAt == verified.expiresAt &&
          refreshToken == verified.refreshToken

  override fun toString() = "SessionUnverifiedAuthenticationCandidate(redacted)"
}

/**
 * Credentials returned only to native Session by a trusted host provider. This object is not a
 * bridge result, candidate proof, cleanup ACK or committed Session.
 */
class SessionVerifiedAuthentication(
    val accountId: String,
    val accessToken: String,
    val expiresAt: Long,
    val refreshToken: String? = null,
) {
  init {
    require(accountId.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")))
    require(expiresAt in 1..9007199254740991L)
    for (token in listOfNotNull(accessToken, refreshToken)) require(
        token.length in 1..16384 && token.all { it.code in 0x21..0x7e })
  }

  // Deliberately do not use a data class: generated toString/copy would expose credentials.
  override fun toString() = "SessionVerifiedAuthentication(redacted)"
}

/**
 * Installed by native startup before Boot. Implementations verify against their real backend, OS
 * account or other trusted authority; accepting a JS claim is not an implementation.
 */
fun interface SessionAuthenticationProvider {
  fun authenticate(
      request: SessionAuthenticationRequest,
      completion: SessionAuthenticationCompletion
  )
}

interface SessionAuthenticationCompletion {
  fun authenticated(value: SessionVerifiedAuthentication)

  fun rejected()
}

/**
 * One-shot delivery. Cancellation and duplicate/late replies never publish a second grant. The
 * eventual business owner must bind the result to request and recheck actual native state.
 */
internal object FoundationSessionAuthentication {
  fun request(
      provider: SessionAuthenticationProvider?,
      request: SessionAuthenticationRequest,
  ): java.util.concurrent.CompletableFuture<SessionVerifiedAuthentication> {
    val future = java.util.concurrent.CompletableFuture<SessionVerifiedAuthentication>()
    if (provider == null) {
      future.completeExceptionally(IllegalStateException("E_AUTHENTICATION_UNAVAILABLE"))
      return future
    }
    val reply =
        object : SessionAuthenticationCompletion {
          override fun authenticated(value: SessionVerifiedAuthentication) {
            future.complete(value)
          }

          override fun rejected() {
            future.completeExceptionally(IllegalStateException("E_AUTHENTICATION_REJECTED"))
          }
        }
    try {
      provider.authenticate(request, reply)
    } catch (_: Exception) {
      // Provider errors can contain credentials. Preserve no message or cause.
      reply.rejected()
    }
    return future
  }
}
