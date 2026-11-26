package org.foundation.privacy

import java.time.Instant
import java.util.Collections

enum class ConsentStatus(val wireValue: String) {
  UNKNOWN("unknown"),
  GRANTED("granted"),
  REVOKED("revoked"),
}

enum class GuardedCapability(val wireValue: String) {
  ANALYTICS("analytics"),
  PUSH("push"),
  CRASH_REPORTING("crash_reporting"),
  DEVICE_ID("device_id"),
  NETWORK_TELEMETRY("network_telemetry"),
  ADVERTISING("advertising"),
}

data class ConsentRecord(
  val policyVersion: String,
  val status: ConsentStatus,
  val decidedAt: String?,
  val allowedCapabilities: Set<GuardedCapability>,
)

class ConsentRequiredException(
  val capability: GuardedCapability,
  val status: ConsentStatus,
  val requiredPolicyVersion: String,
  message: String =
    "Privacy consent ($requiredPolicyVersion) is required before using capability \"${capability.wireValue}\" (current status: ${status.wireValue}).",
) : IllegalStateException(message) {
  val errorCode: String = FoundationConsentGate.ERROR_CONSENT_REQUIRED
}

interface ConsentStorageAdapter {
  fun read(): ConsentRecord?

  fun write(record: ConsentRecord)

  fun clear()
}

class InMemoryConsentStorage(
  initialRecord: ConsentRecord? = null,
) : ConsentStorageAdapter {
  private val lock = Any()
  private var record: ConsentRecord? = initialRecord?.copy(
    allowedCapabilities = Collections.unmodifiableSet(LinkedHashSet(initialRecord.allowedCapabilities)),
  )

  override fun read(): ConsentRecord? {
    synchronized(lock) {
      val current = record ?: return null
      return current.copy(
        allowedCapabilities = Collections.unmodifiableSet(LinkedHashSet(current.allowedCapabilities)),
      )
    }
  }

  override fun write(record: ConsentRecord) {
    synchronized(lock) {
      this.record = record.copy(
        allowedCapabilities = Collections.unmodifiableSet(LinkedHashSet(record.allowedCapabilities)),
      )
    }
  }

  override fun clear() {
    synchronized(lock) {
      this.record = null
    }
  }
}

/**
 * Android P0 Privacy Consent Gate.
 * Blocks guarded SDK capabilities until the required privacy policy version is granted,
 * defers SDK initializers in FIFO order, invalidates stale grants on policy upgrade,
 * and triggers immediate teardown hooks on revoke().
 */
class FoundationConsentGate(
  requiredPolicyVersion: String,
  private val storage: ConsentStorageAdapter = InMemoryConsentStorage(),
  private val nowProvider: () -> String = { Instant.now().toString() },
) {
  companion object {
    const val ERROR_CONSENT_REQUIRED = "E_CONSENT_REQUIRED"
  }

  private data class DeferredEntry(
    val id: Long,
    val capability: GuardedCapability,
    val initFn: () -> Unit,
  )

  private data class RevokeEntry(
    val id: Long,
    val teardownFn: () -> Unit,
  )

  private val requiredPolicyVersion: String = requiredPolicyVersion.trim().also {
    require(it.isNotEmpty()) { "FoundationConsentGate requires a non-empty requiredPolicyVersion." }
  }
  private val lock = Any()
  private var nextEntryId: Long = 1L
  private val deferredQueue: MutableList<DeferredEntry> = mutableListOf()
  private val revokeHooks: MutableList<RevokeEntry> = mutableListOf()

  fun getRequiredPolicyVersion(): String = requiredPolicyVersion

  fun getRecord(): ConsentRecord? = storage.read()

  fun getStatus(): ConsentStatus {
    synchronized(lock) {
      val record = storage.read() ?: return ConsentStatus.UNKNOWN
      if (record.policyVersion != requiredPolicyVersion) {
        return ConsentStatus.UNKNOWN
      }
      return record.status
    }
  }

  fun isGranted(capability: GuardedCapability? = null): Boolean {
    synchronized(lock) {
      val record = storage.read() ?: return false
      if (record.policyVersion != requiredPolicyVersion || record.status != ConsentStatus.GRANTED) {
        return false
      }
      if (capability != null) {
        return record.allowedCapabilities.contains(capability)
      }
      return true
    }
  }

  fun <T> guard(capability: GuardedCapability, work: () -> T): T {
    val allowed: Boolean
    val status: ConsentStatus
    synchronized(lock) {
      allowed = isGranted(capability)
      status = getStatus()
    }
    if (!allowed) {
      throw ConsentRequiredException(capability, status, requiredPolicyVersion)
    }
    return work()
  }

  fun grant(
    policyVersion: String,
    capabilities: Set<GuardedCapability> = GuardedCapability.entries.toSet(),
  ): ConsentRecord {
    val trimmedVersion = policyVersion.trim()
    require(trimmedVersion.isNotEmpty()) { "grant() requires a non-empty policyVersion." }

    val toRun = mutableListOf<DeferredEntry>()
    val record: ConsentRecord
    synchronized(lock) {
      val allowedSet = Collections.unmodifiableSet(LinkedHashSet(capabilities))
      record = ConsentRecord(
        policyVersion = trimmedVersion,
        status = ConsentStatus.GRANTED,
        decidedAt = nowProvider(),
        allowedCapabilities = allowedSet,
      )
      storage.write(record)

      if (trimmedVersion == requiredPolicyVersion) {
        val iterator = deferredQueue.iterator()
        while (iterator.hasNext()) {
          val entry = iterator.next()
          if (allowedSet.contains(entry.capability)) {
            toRun.add(entry)
            iterator.remove()
          }
        }
      }
    }

    for (entry in toRun) {
      entry.initFn()
    }
    return record
  }

  fun revoke(): ConsentRecord {
    val hooksSnapshot: List<RevokeEntry>
    val record: ConsentRecord
    synchronized(lock) {
      record = ConsentRecord(
        policyVersion = requiredPolicyVersion,
        status = ConsentStatus.REVOKED,
        decidedAt = nowProvider(),
        allowedCapabilities = emptySet(),
      )
      storage.write(record)
      hooksSnapshot = revokeHooks.toList()
    }

    for (hook in hooksSnapshot) {
      hook.teardownFn()
    }
    return record
  }

  fun deferUntilGranted(capability: GuardedCapability, initFn: () -> Unit): () -> Unit {
    val runImmediately: Boolean
    var entryId = 0L
    synchronized(lock) {
      if (isGranted(capability)) {
        runImmediately = true
      } else {
        runImmediately = false
        entryId = nextEntryId++
        deferredQueue.add(DeferredEntry(entryId, capability, initFn))
      }
    }

    if (runImmediately) {
      initFn()
      return {}
    }

    return {
      synchronized(lock) {
        deferredQueue.removeAll { it.id == entryId }
      }
    }
  }

  fun onRevoke(teardownFn: () -> Unit): () -> Unit {
    val entryId: Long
    synchronized(lock) {
      entryId = nextEntryId++
      revokeHooks.add(RevokeEntry(entryId, teardownFn))
    }

    return {
      synchronized(lock) {
        revokeHooks.removeAll { it.id == entryId }
      }
    }
  }
}
