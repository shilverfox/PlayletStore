package org.foundation.session.lite.debug

import org.foundation.session.FoundationSessionResourceAuthorityV3
import org.foundation.session.lite.*
import org.foundation.storage.ResourceIdentityV3
import org.foundation.storage.ResourceSessionScopeV3

/** removed in P3c. Live native authority projection; retirement drains real physical leases. */
class V3DebugPortRegistry {
  private val monitor = Object()

  internal class State(val ticket: IdentityTicket) {
    var closed = false
    val leases = linkedMapOf<AutoCloseable, () -> Unit>()
  }

  private val states = mutableListOf<State>()

  internal fun bind(scope: ResourceSessionScopeV3): State {
    scope.assertActive()
    val i = scope.identity
    val f = scope.fence
    synchronized(monitor) {
      states
          .firstOrNull {
            !it.closed &&
                it.ticket.identity == LiteIdentity(i.installation, i.environment, i.generation) &&
                it.ticket.realm.processNonce == f.bootId &&
                it.ticket.realm.id == f.realmId
          }
          ?.let {
            return it
          }
      states.removeAll { it.closed && it.leases.isEmpty() }
      check(states.size < 128) { "E_DEBUG_CAPACITY" }
      return State(
              LiteCapture(
                  LiteIdentity(i.installation, i.environment, i.generation),
                  LiteRealm(f.bootId, f.realmId)))
          .also { states.add(it) }
    }
  }

  internal fun check(state: State) =
      synchronized(monitor) { check(!state.closed) { "E_DEBUG_RETIRED" } }

  internal fun enter(state: State, cancel: () -> Unit): AutoCloseable =
      synchronized(monitor) {
        check(state)
        lateinit var lease: AutoCloseable
        lease = AutoCloseable {
          synchronized(monitor) {
            state.leases.remove(lease)
            monitor.notifyAll()
          }
        }
        state.leases[lease] = cancel
        lease
      }

  fun retire(identity: ResourceIdentityV3) {
    val selected =
        synchronized(monitor) {
          states
              .filter {
                it.ticket.identity ==
                    LiteIdentity(identity.installation, identity.environment, identity.generation)
              }
              .also { it.forEach { s -> s.closed = true } }
        }
    val cancel = synchronized(monitor) { selected.flatMap { it.leases.values.toList() } }
    cancel.forEach { it() }
    val end = System.nanoTime() + 30_000_000_000L
    synchronized(monitor) {
      while (selected.any { it.leases.isNotEmpty() }) {
        check(System.nanoTime() < end) { "E_DEBUG_DRAIN_TIMEOUT" }
        monitor.wait(20)
      }
      states.removeAll(selected.toSet())
    }
  }
}

/** removed in P3c. No synthetic fence, embedded-domain command or successful authorization stub. */
class V3DebugIdentityPort(
    private val authority: FoundationSessionResourceAuthorityV3,
    private val registry: V3DebugPortRegistry
) : LiteIdentityPort {
  private val state = authority.withCurrentDebugHost("debug-host") { registry.bind(it) }

  private fun <T> current(work: () -> T): T =
      authority.withCurrentDebugHost("debug-host") { scope ->
        registry.check(state)
        val t = state.ticket
        val i = scope.identity
        val f = scope.fence
        check(
            t.identity == LiteIdentity(i.installation, i.environment, i.generation) &&
                t.realm.processNonce == f.bootId &&
                t.realm.id == f.realmId) {
              "E_DEBUG_CALLER_REALM"
            }
        work()
      }

  override fun capture() = current { state.ticket }

  override fun assertCurrent(ticket: IdentityTicket) {
    check(ticket === state.ticket) { "E_DEBUG_CALLER_REALM" }
    current {}
  }

  override fun enter(ticket: IdentityTicket, cancel: () -> Unit): AutoCloseable {
    assertCurrent(ticket)
    return registry.enter(state, cancel)
  }

  override fun <T> withCurrent(ticket: IdentityTicket, work: () -> T): T {
    check(ticket === state.ticket)
    return registry.enter(state, {}).use {
      current {}
      val result = work()
      current {}
      result
    }
  }
}
