package org.foundation.session.lite

/**
 * In-memory leases only. Cancellation runs without the registry monitor. Completion checks never
 * acquire the Session mutex, so cleanup can drain workers.
 */
class LiteIdentityAuthority(private val owner: LiteOwner) : LiteCleanupDomain {
  override val name = "authority"
  private val monitor = Object()
  private val leases = LinkedHashMap<AutoCloseable, () -> Unit>()
  private var revoking = false

  fun register(domain: LiteCleanupDomain) = owner.register(domain)

  fun capture(realm: LiteRealm): LiteCapture = owner.capture(realm)

  fun assertCurrent(capture: LiteCapture) {
    if (!owner.isCurrent(capture)) throw LiteStale()
  }

  fun enter(capture: LiteCapture, cancel: () -> Unit = {}): AutoCloseable {
    synchronized(monitor) {
      if (revoking) throw LiteStale()
      assertCurrent(capture)
      lateinit var lease: AutoCloseable
      lease = AutoCloseable {
        synchronized(monitor) {
          leases.remove(lease)
          monitor.notifyAll()
        }
      }
      leases[lease] = cancel
      return lease
    }
  }

  fun <T> withCurrent(capture: LiteCapture, work: () -> T): T =
    enter(capture).use {
      assertCurrent(capture)
      val result = work()
      assertCurrent(capture)
      result
    }

  fun credentials(capture: LiteCapture): LiteCredentials = owner.credentials(capture)

  fun revokeAndDrain() {
    owner.revokeRealm()
    val pending =
      synchronized(monitor) {
        revoking = true
        leases.values.toList()
      }
    try {
      for (cancel in pending) cancel()
      val end = System.nanoTime() + 30_000_000_000L
      synchronized(monitor) {
        while (leases.isNotEmpty()) {
          if (System.nanoTime() >= end) throw LiteUnavailable()
          monitor.wait(20)
        }
      }
    } finally {
      synchronized(monitor) { revoking = false }
    }
  }

  override fun cleanup(targetIdentity: LiteIdentity) = revokeAndDrain()
}
