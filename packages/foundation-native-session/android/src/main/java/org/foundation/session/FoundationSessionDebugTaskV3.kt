package org.foundation.session

import java.util.concurrent.atomic.AtomicInteger
import org.foundation.storage.ResourceFenceV3
import org.foundation.storage.ResourceIdentityV3

/**
 * Private native ordinal; never serialized, returned by a React method or constructed from a JS
 * boolean. One admission, one actual start, one result.
 */
class FoundationSessionDebugTaskV3
internal constructor(
    internal val identity: ResourceIdentityV3,
    internal val fence: ResourceFenceV3,
    internal val moduleId: String,
    val sessionId: String,
    private val authorize: ((() -> Unit) -> Unit),
    private val physicalCancelAndDrain: () -> Unit,
    private val released: (FoundationSessionDebugTaskV3) -> Unit,
) {
  private val state = AtomicInteger(0) // admitted, running, published, cancelled, drained

  fun start(enqueue: () -> Unit) {
    authorize {
      check(state.compareAndSet(0, 1)) { "E_DEBUG_TASK_CONSUMED" }
      enqueue()
    }
  }

  fun publish(deliver: () -> Unit) {
    authorize {
      check(state.compareAndSet(1, 2)) { "E_DEBUG_TASK_RETIRED" }
      released(this)
      deliver()
    }
  }

  fun cancel() {
    while (true) {
      val old = state.get()
      if (old == 2 || old == 4) return
      if (old == 3 || state.compareAndSet(old, 3)) break
    }
    // This closure owns the exact native objects and must return only after
    // cancellation/drain. It runs outside every Boot/Session/resource gate.
    physicalCancelAndDrain()
    state.set(4)
    released(this)
  }
}
