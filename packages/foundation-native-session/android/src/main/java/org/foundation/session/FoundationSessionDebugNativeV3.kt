package org.foundation.session

import android.content.Context
import org.json.JSONObject

/** Thin RN hosts delegate here; no copied Debug algorithms or V2 cleanup adapter. */
object FoundationSessionDebugNativeV3 {
  private fun owner(context: Context): FoundationSessionDebugDomainV3 {
    check(FoundationSessionDebugGateway.usesV3(context)) { "E_DEBUG_V3_REQUIRED" }
    return FoundationSessionHost.domainOwner(context, "debug") as? FoundationSessionDebugDomainV3
        ?: error("E_DEBUG_OWNER_CONFIGURATION")
  }

  fun lifecycle(context: Context, operation: String, request: JSONObject): JSONObject {
    val selected =
        if (operation == "capabilities") {
          // Discovery precedes the first native attach/enrollment. Only compiled
          // configuration and the real frozen owner are capabilities, never IO authority.
          check(FoundationSessionHost.configuration().candidateKeyProviderEnabled) {
            "E_DEBUG_V3_REQUIRED"
          }
          FoundationSessionHost.domainOwner(context, "debug") as? FoundationSessionDebugDomainV3
              ?: error("E_DEBUG_OWNER_CONFIGURATION")
        } else owner(context)
    return selected.lifecycle(operation, request)
  }

  private fun caller(context: Context, request: JSONObject): () -> Unit {
    val module =
        (context as? com.facebook.react.bridge.ReactApplicationContext)?.getNativeModule(
            FoundationSessionModule::class.java) ?: error("E_DEBUG_CALLER_REALM")
    val fence =
        org.foundation.storage.FoundationResourceJsonV3.fence(request.getJSONObject("fence"))
    return { module.checkDebugCallerFenceV3(fence) }
  }

  fun moduleFile(context: Context, request: JSONObject): Any? {
    val check = caller(context, request)
    check()
    return owner(context).moduleFile(request, check)
  }

  fun receiveTransfer(context: Context, request: JSONObject): JSONObject {
    val check = caller(context, request)
    check()
    return owner(context).receiveTransfer(request, check)
  }

  fun <T> executeScript(
      context: Context,
      request: JSONObject,
      prepare: (String, () -> Unit) -> (() -> T)
  ): T {
    val check = caller(context, request)
    check()
    // Typed execution performs its first full Current gate before module IO or prepare.
    // This only selects an already initialized native object, never authority.
    check(FoundationSessionHost.configuration().candidateKeyProviderEnabled) {
      "E_DEBUG_V3_REQUIRED"
    }
    val existing =
        FoundationSessionHost.existingDomainOwner(context, "debug")
            as? FoundationSessionDebugDomainV3 ?: error("E_DEBUG_OWNER_CONFIGURATION")
    return existing.executeScript(request, check, prepare)
  }
}
