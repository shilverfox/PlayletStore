package org.foundation.session

import android.content.Context
import org.foundation.http.NativeHttpSessionService
import org.json.JSONObject

/** Fixed Session authorization service consumed by NativeHTTP. No store/key access escapes. */
class FoundationSessionHttpService(context: Context) : NativeHttpSessionService {
    private val context = context.applicationContext
    override fun <T> withFence(identity: Map<String, Any?>, fence: Map<String, Any?>,
        authentication: String, work: (String?) -> T): T =
        FoundationSessionNetwork.withFence(context, identity, fence, authentication, work)
    override fun <T> retireIdentity(identity: Map<String, Any?>, work: () -> T): T =
        FoundationSessionNetwork.retire(context, identity, work)
}

/** Native Debug lifecycle operations retain the ledger's existing gates and validation. */
object FoundationSessionDebugGateway {
    fun operate(context: Context, method: String, raw: JSONObject): JSONObject =
        FoundationSessionDebugIdentity.operate(context, method, raw)
    fun <T> withCleanupPlan(context: Context, raw: JSONObject, work: (JSONObject) -> T): T =
        FoundationSessionDebugIdentity.withCleanupPlan(context, raw, work)
    fun cleanupPlan(context: Context, raw: JSONObject): JSONObject =
        FoundationSessionDebugIdentity.cleanupPlan(context, raw)
}

/** Metadata validation used by the host's ModuleStorage inventory and filesystem policy. */
object SessionDebugPolicy {
    fun canonical(value: Any?): String = FoundationDebugIdentityRegistry.canonical(value)
    fun namespace(session: JSONObject): String = FoundationDebugIdentityRegistry.namespace(session)
    fun records(registry: JSONObject): List<JSONObject> = FoundationDebugIdentityRegistry.records(registry)
    fun sessions(record: JSONObject): List<JSONObject> = FoundationDebugIdentityRegistry.sessions(record)
    fun repair(value: JSONObject, session: JSONObject) = FoundationDebugIdentityRegistry.repair(value, session)
    fun validate(raw: Any?) = FoundationDebugIdentityRegistry.validate(raw)
}

/** Native noBackup-directory checkpoint for the existing inbox filesystem owners.
 * It can only inspect Context's OS-selected base, never a caller-selected directory. */
class SessionTrustedOsBase(context: Context) {
    private val delegate = FoundationCandidateTrustedOsBaseV1(context)
    val path: java.io.File get() = delegate.path
    class Identity internal constructor(internal val value: FoundationCandidateTrustedOsBaseV1.Identity) {
        val dev: Long get() = value.dev
        val ino: Long get() = value.ino
        val uid: Int get() = value.uid
        val gid: Int get() = value.gid
        val mode: Int get() = value.mode
    }
    fun capture(): Identity = Identity(delegate.capture())
    fun check(expected: Identity) = delegate.check(expected.value)
}
