package __IDENTITY__

import android.content.Context
import org.foundation.http.FoundationNetworkModule
import org.foundation.http.FoundationNetworkLifecycleOwnerV3
import org.foundation.session.FoundationSessionDebugDomainV3
import org.foundation.session.FoundationSessionResourceAuthorityV3
import org.foundation.session.SessionDebugPolicy
import org.json.JSONObject

/** Thin physical ports. No host-owned registry, recovery or file algorithms. */
internal class FoundationDebugPhysicalRuntime(
    context: Context,
    private val network: FoundationNetworkLifecycleOwnerV3,
) : FoundationSessionDebugDomainV3.PhysicalRuntime {
  private val files = org.foundation.files.FoundationDebugModuleStoreV3(context)

  override fun <T> withModuleAccess(token: String?, work: (() -> Unit) -> T): T =
      files.withModuleAccess(token, work)

  override fun fileOperation(operation: String, input: JSONObject): Any? =
      files.fileOperation(operation, input)

  override fun <T> withModuleLock(work: () -> T): T =
      files.withModuleAccess(null) { held ->
        held()
        val result = work()
        held()
        result
      }

  override fun validateInventory(registry: JSONObject) = files.validateInventory(registry)

  override fun cleanupAndVerify(registry: JSONObject, record: JSONObject) =
      files.cleanupAndVerify(registry, record)

  override fun captureCancellation(record: JSONObject): () -> Unit {
    val owners =
        SessionDebugPolicy.sessions(record)
            .map { it.getJSONObject("owner") }
            .distinctBy { SessionDebugPolicy.canonical(it) }
            .map {
              mapOf(
                  "moduleId" to it.getString("moduleId"), "sessionId" to it.getString("sessionId"))
            }
    return FoundationNetworkModule.captureDebugOwnersNative(owners)
  }

  override fun <T> withTransferRead(
      identity: org.foundation.storage.ResourceIdentityV3,
      fence: org.foundation.storage.ResourceFenceV3,
      moduleId: String,
      handle: String,
      work: (java.io.InputStream, Long, String) -> T,
  ): T =
      network.withTransferRead(identity, fence, moduleId, handle) { input, info ->
        work(input, info.size, info.sha256)
      }

  override fun <T> copyIntoStage(
      stage: String,
      relativePath: String,
      input: java.io.InputStream,
      size: Long,
      sha256: String,
      assertHeld: () -> Unit,
      publish: (() -> Unit) -> T,
  ): T = files.copyIntoStage(stage, relativePath, input, size, sha256, assertHeld, publish)

  companion object {
    fun configureGuard(context: Context) {
      org.foundation.files.FoundationDebugModuleFilesGuardV3.configure(context.packageName) {
        org.foundation.session.FoundationSessionDebugGateway.usesV3(context.applicationContext)
      }
    }

    fun owner(
        context: Context,
        authority: FoundationSessionResourceAuthorityV3,
        network: FoundationNetworkLifecycleOwnerV3
    ) =
        FoundationSessionDebugDomainV3(
            context, authority, FoundationDebugPhysicalRuntime(context, network))
  }
}
