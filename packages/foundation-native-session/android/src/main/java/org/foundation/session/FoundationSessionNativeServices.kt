package org.foundation.session

import android.content.Context
import org.foundation.http.NativeHttpSessionService
import org.foundation.http.NativeHttpSessionServiceV3
import org.foundation.storage.*
import org.json.JSONObject
import okhttp3.HttpUrl.Companion.toHttpUrl

/** Fixed Session authorization service consumed by NativeHTTP. No store/key access escapes. */
class FoundationSessionHttpService
@JvmOverloads
constructor(context: Context, authority: FoundationSessionResourceAuthorityV3? = null) :
    NativeHttpSessionService,
    NativeHttpSessionServiceV3,
    org.foundation.http.NativeHttpReleaseProviderV3 {
  private val resources = authority ?: FoundationSessionResourceAuthorityV3(context)

  private fun releaseRuntime(caller: com.facebook.react.bridge.ReactApplicationContext) =
      caller.getNativeModule(FoundationSessionModule::class.java)?.releaseRuntimeV3
          ?: error("E_RELEASE_CALLER_REALM")

  override fun checkReleaseRuntime(
      caller: com.facebook.react.bridge.ReactApplicationContext,
      token: String
  ) = releaseRuntime(caller).checkToken(token)

  override fun acquireReleaseControl(
      caller: com.facebook.react.bridge.ReactApplicationContext,
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      sessionId: String
  ): org.foundation.http.NativeReleaseWorkV3 {
    val runtime = releaseRuntime(caller)
    val current = ReleaseCurrentV3(identity, fence)
    return runtime.enter(runtime.tokenForSession(sessionId, current), current)
  }

  override fun prepareReleaseDownload(
      caller: com.facebook.react.bridge.ReactApplicationContext,
      input: JSONObject
  ): org.foundation.http.NativeReleaseDownloadV3 {
    FoundationResourceJsonV3.exact(
        input,
        setOf(
            "protocolVersion",
            "runtimeToken",
            "current",
            "requestId",
            "taskId",
            "artifact",
            "filePath",
            "grant"))
    check(FoundationResourceJsonV3.uint(input.get("protocolVersion")) == 3L) { "E_INVALID_REQUEST" }
    val current = ReleaseCurrentV3.parse(input.getJSONObject("current"))
    val grant = input.getJSONObject("grant")
    FoundationResourceJsonV3.exact(grant, setOf("url", "headers"))
    val headers = grant.getJSONObject("headers")
    FoundationResourceJsonV3.exact(headers, setOf("Authorization"))
    val authorization = headers.getString("Authorization")
    check(
        authorization.length in 8..8192 &&
            authorization.startsWith("Bearer ") &&
            !authorization.any { it == '\r' || it == '\n' || it == '\u0000' }) {
          "E_RELEASE_GRANT"
        }
    val host = FoundationSessionReleaseHostV3.required()
    val url = grant.getString("url").toHttpUrl()
    val file =
        host.policy.authorizeReleaseDownload(
            input.getJSONObject("artifact"),
            input.getString("filePath"),
            url,
            current.identity.environment)
    val work = releaseRuntime(caller).enter(input.getString("runtimeToken"), current)
    return org.foundation.http.NativeReleaseDownloadV3(
        current.identity,
        current.fence,
        work.sessionId,
        url.toString(),
        authorization,
        FoundationResourceJsonV3.uint(file.get("size")),
        file.getString("sha256"),
        work)
  }

  override fun inspectNetworkHead(installation: String): String? =
      resources.inspectNetworkHead(installation)

  override fun <T> withCurrentNetwork(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      moduleId: String,
      authentication: String,
      work: (ResourceSessionScopeV3, String?) -> T
  ): T = resources.withCurrentNetwork(identity, fence, moduleId, authentication, work)

  override fun <T> withObservation(fence: ResourceFenceV3, work: (ResourceSessionScopeV3) -> T): T =
      resources.withObservation(fence, work)

  override fun <T> withEnrollment(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      work: (ResourceSessionScopeV3) -> T
  ): T = resources.withEnrollment(identity, fence, work)

  override fun <T> withCurrent(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      work: (ResourceSessionScopeV3) -> T
  ): T = resources.withCurrent(identity, fence, work)

  override fun <T> withCandidate(
      identity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      transitionTicket: String,
      work: (ResourceSessionScopeV3) -> T
  ): T = resources.withCandidate(identity, currentFence, transitionTicket, work)

  override fun <T> withCleanup(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String,
      work: (ResourceSessionScopeV3) -> T
  ): T = resources.withCleanup(previousIdentity, currentFence, cleanupTicket, work)

  private val context = context.applicationContext

  override fun <T> withFence(
      identity: Map<String, Any?>,
      fence: Map<String, Any?>,
      authentication: String,
      work: (String?) -> T
  ): T = FoundationSessionNetwork.withFence(context, identity, fence, authentication, work)

  override fun <T> retireIdentity(identity: Map<String, Any?>, work: () -> T): T =
      FoundationSessionNetwork.retire(context, identity, work)
}

/** Native Debug lifecycle operations retain the ledger's existing gates and validation. */
object FoundationSessionDebugGateway {
  /** Native authenticated discriminator, no migration or business mutation. */
  fun usesV3(context: Context): Boolean {
    val boot = org.foundation.boot.FoundationBootLedger.snapshot(context).getString("bootId")
    val store = FoundationSessionStore(context)
    return org.foundation.boot.FoundationBootLedger.withSessionGate(context, boot) {
      store.locked { store.usesSchema3ReadOnly() }
    }
  }

  private fun domain(context: Context): FoundationSessionDebugDomainV3 =
      FoundationSessionHost.domainOwner(context, "debug") as? FoundationSessionDebugDomainV3
          ?: error("E_DEBUG_V3_UNAVAILABLE")

  fun admitHostTask(
      context: Context,
      moduleId: String,
      sessionId: String,
      cancelAndDrain: () -> Unit
  ): FoundationSessionDebugTaskV3? {
    if (!usesV3(context)) {
      check(!FoundationSessionHost.configuration().candidateKeyProviderEnabled) {
        "E_LIFECYCLE_NOT_READY"
      }
      return null
    }
    val caller =
        (context as? com.facebook.react.bridge.ReactApplicationContext)?.getNativeModule(
            FoundationSessionModule::class.java) ?: error("E_DEBUG_CALLER_REALM")
    val task = domain(context).admitHostTask(moduleId, sessionId, cancelAndDrain)
    try {
      caller.checkDebugCallerFenceV3(task.fence)
      return task
    } catch (error: Exception) {
      task.cancel()
      throw error
    }
  }

  fun operate(context: Context, method: String, raw: JSONObject): JSONObject =
      if (usesV3(context)) domain(context).operate(method, raw)
      else FoundationSessionDebugIdentity.operate(context, method, raw)

  fun <T> withCleanupPlan(context: Context, raw: JSONObject, work: (JSONObject) -> T): T =
      if (usesV3(context)) domain(context).withCleanupPlan(raw, work)
      else FoundationSessionDebugIdentity.withCleanupPlan(context, raw, work)

  fun cleanupPlan(context: Context, raw: JSONObject): JSONObject =
      if (usesV3(context)) domain(context).cleanupPlan(raw)
      else FoundationSessionDebugIdentity.cleanupPlan(context, raw)
}

/** Metadata validation used by the host's ModuleStorage inventory and filesystem policy. */
object SessionDebugPolicy {
  fun canonical(value: Any?): String = FoundationDebugIdentityRegistry.canonical(value)

  fun namespace(session: JSONObject): String = FoundationDebugIdentityRegistry.namespace(session)

  fun records(registry: JSONObject): List<JSONObject> =
      FoundationDebugIdentityRegistry.records(registry)

  fun sessions(record: JSONObject): List<JSONObject> =
      FoundationDebugIdentityRegistry.sessions(record)

  fun repair(value: JSONObject, session: JSONObject) =
      FoundationDebugIdentityRegistry.repair(value, session)

  fun validate(raw: Any?) = FoundationDebugIdentityRegistry.validate(raw)
}

/**
 * Native noBackup-directory checkpoint for the existing inbox filesystem owners. It can only
 * inspect Context's OS-selected base, never a caller-selected directory.
 */
class SessionTrustedOsBase(context: Context) {
  private val delegate = FoundationCandidateTrustedOsBaseV1(context)
  val path: java.io.File
    get() = delegate.path

  class Identity
  internal constructor(internal val value: FoundationCandidateTrustedOsBaseV1.Identity) {
    val dev: Long
      get() = value.dev

    val ino: Long
      get() = value.ino

    val uid: Int
      get() = value.uid

    val gid: Int
      get() = value.gid

    val mode: Int
      get() = value.mode
  }

  fun capture(): Identity = Identity(delegate.capture())

  fun check(expected: Identity) = delegate.check(expected.value)
}
