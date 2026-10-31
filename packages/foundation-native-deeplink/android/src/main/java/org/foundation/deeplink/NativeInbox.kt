package org.foundation.deeplink

import android.app.Application

/** Initial disk receipt only. It is not a current-head or Session authority. */
data class BootstrapReceipt internal constructor(
    val appId: String,
    val inboxInstallation: String,
    val platform: String,
)

/** Immutable metadata observed under the existing native read lock. */
data class ExistingSnapshot internal constructor(val version: Long, val frameHash: String)

/** Metadata from an operation after its existing native close boundary. */
data class ClosedObservation internal constructor(
    val status: String,
    val version: Long,
    val frameHash: String,
)

/** Native-only owner adapter. Construction performs no initialization or recovery.
 * Methods preserve the existing errors and lock/close boundaries; callers invoke
 * each lifecycle step explicitly. No paths, keys, leases or write candidates escape.
 */
class NativeInbox private constructor(private val application: Application) {
    fun initializeOrResume(): BootstrapReceipt {
        val scope = FoundationDeepLinkInboxBootstrapV1.forNativeContext(application)
            .initializeOrResume().initialScope()
        return BootstrapReceipt(scope.appId, scope.inboxInstallation, scope.platform)
    }

    /** Existing-only genesis head step; does not call initializeOrResume. */
    fun seedInitialHeadOrResume() {
        FoundationDeepLinkInboxHeadBootstrapV1.forNativeContext(application).seedInitialOrResume()
    }

    fun loadExisting(): ExistingSnapshot {
        val observation = FoundationDeepLinkInboxExistingLoaderV1.forNativeContext(application).loadExisting()
        return ExistingSnapshot(observation.version, observation.frameHash)
    }

    fun recoverExistingV1(): ClosedObservation {
        val observation = FoundationDeepLinkInboxJournalV1.forNativeContext(application).recoverExisting()
        return ClosedObservation(observation.status, observation.version, observation.frameHash)
    }

    fun migrateExistingV2(): ClosedObservation {
        val observation = FoundationDeepLinkInboxStoreJournalV2.forNativeContext(application).migrateExisting()
        return ClosedObservation(observation.status, observation.version, observation.frameHash)
    }

    fun recoverExistingV2(): ClosedObservation {
        val observation = FoundationDeepLinkInboxStoreJournalV2.forNativeContext(application).recoverExisting()
        return ClosedObservation(observation.status, observation.version, observation.frameHash)
    }

    companion object {
        @JvmStatic
        fun forApplication(application: Application): NativeInbox = NativeInbox(application)
    }
}
