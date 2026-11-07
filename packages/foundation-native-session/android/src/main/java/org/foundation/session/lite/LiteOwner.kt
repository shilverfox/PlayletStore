package org.foundation.session.lite

import java.util.UUID

interface LiteCleanupDomain {
  val name: String

  /** Synchronous completion means fully drained. Repeating the same target must be safe. */
  fun cleanup(targetIdentity: LiteIdentity)
}

enum class LiteStatus {
  LOADING,
  CLEANING,
  READY,
  BLOCKED,
}

data class LiteSnapshot(
  val status: LiteStatus,
  val identity: LiteIdentity?,
  val accountId: String?,
  val expiresAt: Long?,
  val error: String?,
)

class LiteRealm internal constructor(val processNonce: String, val id: String)

class LiteCapture internal constructor(val identity: LiteIdentity, val realm: LiteRealm)

/**
 * One owner per store/process, installed by its caller in P2. Not a multi-process store. The
 * monitor serializes disk writes and cleanup, not authentication network IO. Reentrant cleanup may
 * inspect status but may not start another identity operation.
 */
class LiteOwner(
  private val store: LiteStore,
  private val environment: String,
  domains: List<LiteCleanupDomain>,
  private val cut: LiteCut = LiteCut {},
) {
  private val domains = domains.toMutableList()
  @Volatile private var state: LiteState? = null
  @Volatile private var view = LiteSnapshot(LiteStatus.LOADING, null, null, null, null)
  private val process = UUID.randomUUID().toString()
  @Volatile private var realm: LiteRealm? = null
  private val observers = java.util.concurrent.CopyOnWriteArraySet<(LiteSnapshot) -> Unit>()
  private var busy = false
  private var uncertain = false

  init {
    LiteFormat.environment(environment)
    require(domains.isNotEmpty() && domains.map { it.name }.all { it.isNotBlank() })
    require(domains.map { it.name }.distinct().size == domains.size)
  }

  /** Registration is closed permanently at first open, including failed first opens. */
  @Synchronized
  fun register(domain: LiteCleanupDomain) {
    check(state == null && view.status == LiteStatus.LOADING && !busy) {
      "E_LITE_REGISTRATION_CLOSED"
    }
    require(domain.name.isNotBlank() && domains.none { it.name == domain.name })
    domains.add(domain)
  }

  fun snapshot(): LiteSnapshot = view

  fun subscribe(observer: (LiteSnapshot) -> Unit): AutoCloseable {
    observers.add(observer)
    return AutoCloseable { observers.remove(observer) }
  }

  /** Lock-free completion check: cleanup may hold the owner monitor while draining workers. */
  fun isCurrent(capture: LiteCapture): Boolean {
    val snapshot = view
    return snapshot.status == LiteStatus.READY &&
      snapshot.identity == capture.identity &&
      realm === capture.realm &&
      capture.realm.processNonce == process
  }

  fun credentials(capture: LiteCapture): LiteCredentials {
    // Never wait for the owner monitor from a worker whose lease cleanup is draining.
    if (!isCurrent(capture)) throw LiteStale()
    val value = state ?: throw LiteUnavailable()
    if (value.identity != capture.identity) throw LiteStale()
    val credentials = value.credentials ?: throw LiteStale()
    if (!isCurrent(capture)) throw LiteStale()
    return credentials
  }

  private fun publish(status: LiteStatus, error: String? = null) {
    val s = state
    // A blocked/cleaning snapshot must not advertise an authenticated account.
    view =
      LiteSnapshot(
        status,
        s?.identity,
        if (status == LiteStatus.READY) s?.accountId else null,
        if (status == LiteStatus.READY) s?.expiresAt else null,
        error,
      )
    for (observer in observers) try {
      observer(view)
    } catch (_: Exception) {}
  }

  private fun blocked(e: Exception): LiteSnapshot {
    publish(
      LiteStatus.BLOCKED,
      if (e is LiteUnavailable) "lite-unavailable" else "lite-cleanup-or-write-failed",
    )
    return view
  }

  private fun persist(next: LiteState) {
    try {
      store.write(next)
      state = next
    } catch (e: LiteWriteFailure) {
      if (e.renamed) {
        uncertain = true
        // Read back, but do not acknowledge uncertain durability or reopen admission.
        try {
          state = store.load()
        } catch (_: Exception) {}
        publish(LiteStatus.BLOCKED, "lite-write-uncertain")
      }
      throw e
    }
  }

  private fun finishCleanup() {
    val target = state ?: throw LiteUnavailable()
    publish(LiteStatus.CLEANING)
    cut.at("cleanup-start")
    for (domain in domains) {
      domain.cleanup(target.identity)
      cut.at("cleanup-after:" + domain.name)
    }
    cut.at("before-cleanup-clear")
    persist(target.copy(pendingCleanup = null))
    publish(LiteStatus.READY)
  }

  @Synchronized
  fun open(): LiteSnapshot {
    if (busy) return view
    if (view.status == LiteStatus.READY) return view
    busy = true
    try {
      if (uncertain) {
        state =
          try {
            store.load()
          } catch (_: LiteCorrupt) {
            null
          }
        store.confirmDurability()
        uncertain = false
      }
      if (state == null) {
        var fresh = false
        val loaded =
          try {
            store.load()
          } catch (_: LiteCorrupt) {
            fresh = true
            null
          }
        state = loaded
        store.removeTemps()
        if (loaded == null) {
          fresh = true
          val next = LiteFormat.fresh(environment)
          persist(next)
        }
        if (fresh) cut.at("first-cleanup-commit")
      }
      if (state!!.pendingCleanup != null) finishCleanup() else publish(LiteStatus.READY)
    } catch (e: Exception) {
      blocked(e)
    } finally {
      busy = false
    }
    return view
  }

  @Synchronized
  fun createRealm(): LiteRealm {
    ready()
    return LiteRealm(process, UUID.randomUUID().toString()).also { realm = it }
  }

  @Synchronized
  fun capture(value: LiteRealm): LiteCapture {
    ready()
    if (value != realm || value.processNonce != process) throw LiteStale()
    return LiteCapture(state!!.identity, value)
  }

  @Synchronized
  fun revokeRealm() {
    realm = null
  }

  private fun ready() {
    if (busy || view.status != LiteStatus.READY) throw LiteUnavailable()
  }

  private fun current(capture: LiteCapture) {
    ready()
    if (
      capture.identity != state!!.identity ||
        capture.realm != realm ||
        capture.realm.processNonce != process
    )
      throw LiteStale()
  }

  private fun transition(next: LiteState): LiteSnapshot {
    LiteFormat.plain(next) // Reject malformed caller input before revoking current admission.
    busy = true
    realm = null
    publish(LiteStatus.CLEANING)
    try {
      persist(next.copy(pendingCleanup = next.identity.generation))
      cut.at("identity-commit")
      finishCleanup()
    } catch (e: Exception) {
      if (view.error != "lite-write-uncertain") blocked(e)
    } finally {
      busy = false
    }
    return view
  }

  private fun nextIdentity(
    env: String = state!!.identity.environment,
    reset: Boolean = false,
  ): LiteIdentity {
    val old = state!!.identity
    if (old.generation >= 9007199254740991L) throw LiteUnavailable()
    return LiteIdentity(
      if (reset) UUID.randomUUID().toString() else old.installation,
      LiteFormat.environment(env),
      old.generation + 1,
    )
  }

  /** Called only after external/native authentication completes; no IO callback is held here. */
  @Synchronized
  fun login(
    capture: LiteCapture,
    accountId: String,
    credentials: LiteCredentials,
    expiresAt: Long,
  ): LiteSnapshot {
    current(capture)
    return transition(LiteState(nextIdentity(), accountId, credentials, expiresAt))
  }

  @Synchronized
  fun logout(): LiteSnapshot {
    ready()
    return transition(LiteState(nextIdentity()))
  }

  @Synchronized
  fun switchEnvironment(value: String): LiteSnapshot {
    ready()
    if (value == state!!.identity.environment) return view
    return transition(LiteState(nextIdentity(value)))
  }

  /** P1 instruction: reset increments generation and replaces installation. */
  @Synchronized
  fun installationReset(): LiteSnapshot {
    ready()
    return transition(LiteState(nextIdentity(reset = true)))
  }

  @Synchronized
  fun refresh(capture: LiteCapture, credentials: LiteCredentials, expiresAt: Long): LiteSnapshot {
    current(capture)
    if (state!!.accountId == null) throw LiteStale()
    val next = state!!.copy(credentials = credentials, expiresAt = expiresAt)
    LiteFormat.plain(next)
    try {
      persist(next)
      publish(LiteStatus.READY)
    } catch (e: Exception) {
      if (e is LiteWriteFailure && !e.renamed) {
        // No new state was published: refresh keeps old credentials and READY.
        throw LiteUnavailable(e)
      }
      if (view.error != "lite-write-uncertain") blocked(e)
    }
    return view
  }
}
