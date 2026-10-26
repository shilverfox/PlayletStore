package org.foundation.http

/** Trusted native admission service. Implementations execute work synchronously,
 * exactly once under Boot -> Session locks, on the calling thread. Never retain
 * the callback or return an authorization snapshot for later use. The callback
 * may only enqueue/resume a call or publish its terminal result, never wait for IO.
 * Failures must throw before dispatch/publication; credential material stays native. */
interface NativeHttpSessionService {
  fun <T> withFence(
    identity: Map<String, Any?>,
    fence: Map<String, Any?>,
    authentication: String,
    work: (authorization: String?) -> T,
  ): T

  /** Persist retirement before executing work under the same Session gate. */
  fun <T> retireIdentity(identity: Map<String, Any?>, work: () -> T): T
}

/** Detects integration mistakes, not ownership of a host's private Session lock. */
internal class NativeHttpCallbackScope(private val invalid: () -> Unit = {}) {
  private val thread = Thread.currentThread()
  private var active = true
  private var entered = false
  private var completed = false
  private var violated = false
  fun enter() {
    val rejected = synchronized(this) {
      if (!active || Thread.currentThread() !== thread || entered) { violated = true; true }
      else { entered = true; false }
    }
    if (rejected) reject()
  }
  fun workReturned() { synchronized(this) { completed = true } }
  fun complete() {
    val rejected = synchronized(this) { active = false; !entered || !completed || violated }
    if (rejected) reject()
  }
  fun close() { synchronized(this) { active = false } }
  private fun reject(): Nothing {
    try { invalid() } finally { throw NetworkFenceException("E_SESSION_UNAVAILABLE") }
  }
}
