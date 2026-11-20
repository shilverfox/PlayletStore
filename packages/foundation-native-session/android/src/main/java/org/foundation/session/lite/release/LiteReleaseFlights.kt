package org.foundation.session.lite

/**
 * Actual operation ownership used by native Release IO. Closing waits for the final
 * descriptor/evaluator scope, not just cancellation notification.
 */
class LiteReleaseFlights {
  private val monitor = Object()
  private var closed = false
  private val flights = linkedMapOf<AutoCloseable, () -> Unit>()

  inner class Flight
  internal constructor(
      private val port: LiteIdentityPort,
      private val ticket: IdentityTicket,
      private val lease: AutoCloseable,
      private val cancelled: java.util.concurrent.atomic.AtomicBoolean,
  ) : AutoCloseable {
    private val finished = java.util.concurrent.atomic.AtomicBoolean(false)

    fun checkpoint() {
      synchronized(monitor) { check(!closed && !finished.get()) { "E_RELEASE_RUNTIME_CLOSED" } }
      if (cancelled.get()) throw LiteStale()
      port.assertCurrent(ticket)
    }

    override fun close() {
      if (!finished.compareAndSet(false, true)) return
      try {
        lease.close()
      } finally {
        synchronized(monitor) {
          flights.remove(this)
          monitor.notifyAll()
        }
      }
    }
  }

  fun enter(port: LiteIdentityPort, ticket: IdentityTicket, cancel: () -> Unit): Flight {
    val cancelled = java.util.concurrent.atomic.AtomicBoolean(false)
    val cancellation = {
      cancelled.set(true)
      cancel()
    }
    val lease = port.enter(ticket, cancellation)
    val flight = Flight(port, ticket, lease, cancelled)
    try {
      synchronized(monitor) {
        check(!closed) { "E_RELEASE_RUNTIME_CLOSED" }
        flights[flight] = cancellation
      }
      flight.checkpoint()
      return flight
    } catch (error: Throwable) {
      flight.close()
      throw error
    }
  }

  fun close() {
    val cancellation =
        synchronized(monitor) {
          closed = true
          flights.values.toList()
        }
    cancellation.forEach { it() }
    val deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(30)
    synchronized(monitor) {
      while (flights.isNotEmpty()) {
        check(System.nanoTime() < deadline) { "E_RELEASE_DRAIN_TIMEOUT" }
        monitor.wait(20)
      }
    }
  }
}
