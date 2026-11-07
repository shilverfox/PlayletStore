package org.foundation.session.lite

/** Same capture, not a persistent receipt or a second authority. */
typealias IdentityTicket = LiteCapture

/** A port is bound to one real realm; reloading requires a fresh port. */
interface LiteIdentityPort {
  fun capture(): IdentityTicket

  fun assertCurrent(ticket: IdentityTicket)

  fun enter(ticket: IdentityTicket, cancel: () -> Unit): AutoCloseable

  fun <T> withCurrent(ticket: IdentityTicket, work: () -> T): T
}

fun LiteIdentityAuthority.forRealm(realm: LiteRealm): LiteIdentityPort {
  val authority = this
  return object : LiteIdentityPort {
    override fun capture() = authority.capture(realm)

    override fun assertCurrent(ticket: IdentityTicket) = authority.assertCurrent(ticket)

    override fun enter(ticket: IdentityTicket, cancel: () -> Unit) = authority.enter(ticket, cancel)

    override fun <T> withCurrent(ticket: IdentityTicket, work: () -> T) =
      authority.withCurrent(ticket, work)
  }
}
