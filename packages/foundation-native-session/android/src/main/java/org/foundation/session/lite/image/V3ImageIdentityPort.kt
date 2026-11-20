package org.foundation.session.lite.image

import org.foundation.session.FoundationSessionResourceAuthorityV3
import org.foundation.session.lite.*
import org.foundation.storage.ResourceIdentityV3
import org.foundation.storage.ResourceSessionScopeV3

/** removed in P3c. Only a live, authenticated V3 scope can mint this projection. */
class V3ImagePortRegistry {
  private val monitor = Object()
  private val states = mutableSetOf<State>()

  internal class State(val ticket: IdentityTicket, val moduleId: String) {
    var closed = false
    val leases = linkedMapOf<AutoCloseable, () -> Unit>()
  }

  internal fun bind(scope: ResourceSessionScopeV3, moduleId: String): State {
    scope.assertActive()
    val i = scope.identity
    val f = scope.fence
    synchronized(monitor) {
      states
          .firstOrNull {
            !it.closed &&
                it.moduleId == moduleId &&
                it.ticket.identity == LiteIdentity(i.installation, i.environment, i.generation) &&
                it.ticket.realm.processNonce == f.bootId &&
                it.ticket.realm.id == f.realmId
          }
          ?.let {
            return it
          }
    }
    val state =
        State(
            LiteCapture(
                LiteIdentity(i.installation, i.environment, i.generation),
                LiteRealm(f.bootId, f.realmId)),
            moduleId)
    synchronized(monitor) {
      states.removeAll { it.closed && it.leases.isEmpty() }
      check(states.size < 256)
      states.add(state)
    }
    return state
  }

  internal fun assertOpen(state: State) =
      synchronized(monitor) { check(!state.closed) { "E_IMAGE_RETIRED" } }

  internal fun enter(state: State, cancel: () -> Unit): AutoCloseable =
      synchronized(monitor) {
        assertOpen(state)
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

  fun assertCurrent(ticket: IdentityTicket, authority: FoundationSessionResourceAuthorityV3) {
    val state =
        synchronized(monitor) {
          states.singleOrNull { it.ticket === ticket } ?: error("E_IMAGE_STALE")
        }
    assertOpen(state)
    authority.withCurrentPortableImage(state.moduleId) { scope ->
      check(
          scope.identity.installation == ticket.identity.installation &&
              scope.identity.environment == ticket.identity.environment &&
              scope.identity.generation == ticket.identity.generation &&
              scope.fence.bootId == ticket.realm.processNonce &&
              scope.fence.realmId == ticket.realm.id) {
            "E_IMAGE_STALE"
          }
      assertOpen(state)
    }
  }

  fun authorization(
      authority: FoundationSessionResourceAuthorityV3,
      ticket: IdentityTicket
  ): String {
    val state =
        synchronized(monitor) {
          states.singleOrNull { it.ticket === ticket } ?: error("E_IMAGE_STALE")
        }
    assertOpen(state)
    return authority.withCurrentPortableImageCredentials(state.moduleId) { scope, bearer ->
      check(
          scope.identity.installation == ticket.identity.installation &&
              scope.identity.environment == ticket.identity.environment &&
              scope.identity.generation == ticket.identity.generation &&
              scope.fence.bootId == ticket.realm.processNonce &&
              scope.fence.realmId == ticket.realm.id)
      assertOpen(state)
      bearer ?: error("E_AUTH_REQUIRED")
    }
  }

  fun retire(identity: ResourceIdentityV3) {
    val selected =
        synchronized(monitor) {
          states
              .filter {
                it.ticket.identity ==
                    LiteIdentity(identity.installation, identity.environment, identity.generation)
              }
              .also { list -> list.forEach { it.closed = true } }
        }
    val cancels = synchronized(monitor) { selected.flatMap { it.leases.values.toList() } }
    cancels.forEach { it() }
    val deadline = System.nanoTime() + 30_000_000_000L
    synchronized(monitor) {
      while (selected.any { it.leases.isNotEmpty() }) {
        check(System.nanoTime() < deadline) { "E_IMAGE_DRAIN_TIMEOUT" }
        monitor.wait(20)
      }
      states.removeAll(selected.toSet())
    }
  }
}

/** removed in P3c. No receipt, metadata mutation or synthetic successful authority. */
class V3ImageIdentityPort(
    private val authority: FoundationSessionResourceAuthorityV3,
    private val moduleId: String,
    private val registry: V3ImagePortRegistry,
) : LiteIdentityPort {
  fun authorization(ticket: IdentityTicket): String {
    check(ticket === state.ticket)
    return authority.withCurrentPortableImageCredentials(moduleId) { scope, bearer ->
      check(
          scope.identity.installation == ticket.identity.installation &&
              scope.identity.environment == ticket.identity.environment &&
              scope.identity.generation == ticket.identity.generation &&
              scope.fence.bootId == ticket.realm.processNonce &&
              scope.fence.realmId == ticket.realm.id)
      registry.assertOpen(state)
      bearer ?: error("E_AUTH_REQUIRED")
    }
  }

  private val state = authority.withCurrentPortableImage(moduleId) { registry.bind(it, moduleId) }

  private fun <T> current(work: () -> T): T =
      authority.withCurrentPortableImage(moduleId) { scope ->
        registry.assertOpen(state)
        val ticket = state.ticket
        val i = scope.identity
        val f = scope.fence
        check(
            ticket.identity == LiteIdentity(i.installation, i.environment, i.generation) &&
                ticket.realm.processNonce == f.bootId &&
                ticket.realm.id == f.realmId) {
              "E_IMAGE_STALE"
            }
        work()
      }

  override fun capture(): IdentityTicket = current { state.ticket }

  override fun assertCurrent(ticket: IdentityTicket) {
    check(ticket === state.ticket)
    current {}
  }

  override fun enter(ticket: IdentityTicket, cancel: () -> Unit): AutoCloseable {
    assertCurrent(ticket)
    return registry.enter(state, cancel)
  }

  fun renderPort(): LiteIdentityPort =
      object : LiteIdentityPort {
        override fun capture() = state.ticket.also { registry.assertOpen(state) }

        override fun assertCurrent(ticket: IdentityTicket) {
          check(ticket === state.ticket)
          registry.assertOpen(state)
        }

        override fun enter(ticket: IdentityTicket, cancel: () -> Unit): AutoCloseable {
          assertCurrent(ticket)
          return registry.enter(state, cancel)
        }

        override fun <T> withCurrent(ticket: IdentityTicket, work: () -> T): T =
            enter(ticket, {}).use {
              assertCurrent(ticket)
              work().also { assertCurrent(ticket) }
            }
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
