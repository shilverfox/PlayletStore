package org.foundation.session

import org.foundation.boot.FoundationBootLedger

import android.content.Context
import org.json.JSONObject
import java.io.File

/**
 * Exact Debug metadata shares the Session encrypted ledger and Boot→Session gate. Module filesystem
 * work is deliberately outside that gate.
 */
internal object FoundationSessionDebugIdentity {
  private class BootstrapRequired : IllegalStateException()

  private fun requireDebug(ok: Boolean, code: String = "E_INVALID_REQUEST") {
    if (!ok) throw DebugIdentityException(code)
  }

  private fun <T> locked(
      context: Context,
      identity: JSONObject,
      rawFence: JSONObject? = null,
      work: (FoundationSessionStore, JSONObject) -> T
  ): T {
    val boot = FoundationBootLedger.snapshot(context).getString("bootId")
    if (rawFence != null) requireDebug(rawFence.getString("bootId") == boot, "E_STALE_FENCE")
    val store = FoundationSessionStore(context)
    return FoundationBootLedger.withSessionGate(context, boot) {
      store.locked {
        requireDebug(
            File(context.noBackupFilesDir, "foundation-session-v2/state.enc").isFile,
            "E_DEBUG_IDENTITY_UNAVAILABLE")
        val value = store.read(boot, "debug-registry", identity.getString("environment"))
        val state = value.getJSONObject("state")
        val f = state.getJSONObject("fence")
        requireDebug(
            f.getString("bootId") == boot &&
                identity.getString("appId") == context.packageName &&
                identity.getString("installation") == f.getString("installation") &&
                identity.getString("environment") == f.getString("environment"),
            "E_STALE_FENCE")
        work(store, value)
      }
    }
  }

  private fun bootstrap(context: Context, target: JSONObject) {
    // Do not wait for module lock while Session is held. A registered producer can
    // hold module lock while entering Session, so this order is essential.
    FoundationSessionHost.configuration().moduleStorage.withExclusiveLock(context) {
      FoundationSessionHost.configuration().moduleStorage.validateEmptyLegacyInventory(context)
      locked(context, target) { store, value ->
        if (value.isNull("debugRegistry")) {
          value.put("debugRegistry", FoundationDebugIdentityRegistry.newRegistry())
          store.writeDebug(value)
        }
      }
    }
  }

  fun operate(context: Context, method: String, raw: JSONObject): JSONObject {
    val request = FoundationDebugIdentityRegistry.request(method, raw)
    val target = request.getJSONObject("identity")
    if (method in setOf("register", "stage", "repair", "executing", "handoff", "consume", "clear"))
        requireDebug(FoundationSessionHost.configuration().internalHost, "E_NOT_INTERNAL")
    fun perform(): JSONObject =
        locked(context, target, request.optJSONObject("fence")) { store, value ->
          if (value.isNull("debugRegistry")) {
            if (method == "prepare") throw BootstrapRequired()
            if (method == "begin" &&
                target.isNull("accountId") &&
                target.getLong("generation") == 0L) {
              val previous = value.optJSONObject("pending")?.optJSONObject("cleanupPrevious")
              requireDebug(
                  previous != null &&
                      FoundationDebugIdentityRegistry.matchesPublic(
                          target, previous, context.packageName),
                  "E_DEBUG_MIGRATION_REQUIRED")
              throw BootstrapRequired()
            }
            throw DebugIdentityException("E_DEBUG_MIGRATION_REQUIRED")
          }
          val registry = value.getJSONObject("debugRegistry")
          val state = value.getJSONObject("state")
          val pending = value.optJSONObject("pending")
          val before = FoundationDebugIdentityRegistry.canonical(registry)
          val now = System.currentTimeMillis()
          var status = "registered"
          var handoff: JSONObject? = null
          when (method) {
            "prepare" -> {
              FoundationDebugIdentityRegistry.prepare(
                  registry,
                  target,
                  request.getJSONObject("fence"),
                  state,
                  pending,
                  context.packageName,
                  now)
              status = "prepared"
            }
            "register" ->
                FoundationDebugIdentityRegistry.register(
                    registry, request, state, context.packageName, now)
            "stage" ->
                FoundationDebugIdentityRegistry.registerStage(
                    registry, request, state, context.packageName, now)
            "repair" ->
                FoundationDebugIdentityRegistry.registerRepair(
                    registry, request, state, context.packageName, now)
            "executing" -> {
              FoundationDebugIdentityRegistry.executing(
                  registry, request, state, context.packageName, now)
              status = "executing"
            }
            "handoff" ->
                FoundationDebugIdentityRegistry.registerHandoff(
                    registry, request, state, context.packageName, now)
            "clear" -> {
              FoundationDebugIdentityRegistry.clearHandoff(
                  registry, request, state, context.packageName, now)
              status = "cleared"
            }
            "consume" -> {
              handoff =
                  FoundationDebugIdentityRegistry.consume(
                      registry, request, state, context.packageName, now)
              status = if (handoff == null) "empty" else "consumed"
            }
            "begin" -> {
              FoundationDebugIdentityRegistry.begin(
                  registry,
                  target,
                  state,
                  pending?.optJSONObject("cleanupPrevious"),
                  context.packageName)
              status = "pending"
            }
            "complete" -> {
              status =
                  FoundationDebugIdentityRegistry.complete(
                      registry, target, state.getJSONObject("fence").getString("realmId"))
            }
          }
          if (before != FoundationDebugIdentityRegistry.canonical(registry)) store.writeDebug(value)
          val receipt =
              JSONObject()
                  .put("protocolVersion", 2)
                  .put("identity", FoundationDebugIdentityRegistry.identity(target))
                  .put("status", status)
          if (method in setOf("register", "stage", "repair", "executing", "handoff", "clear")) {
            receipt
                .put("debugSessionId", request.get("debugSessionId"))
                .put("namespace", request.get("namespace"))
          }
          if (method == "stage") receipt.put("stage", request.get("stage"))
          if (method == "repair")
              for (k in listOf("journal", "stage", "target", "quarantine")) receipt.put(
                  k, request.get(k))
          if (method == "consume") receipt.put("handoff", handoff ?: JSONObject.NULL)
          receipt
        }
    return try {
      perform()
    } catch (_: BootstrapRequired) {
      bootstrap(context, target)
      perform()
    }
  }

  fun <T> withCleanupPlan(context: Context, raw: JSONObject, work: (JSONObject) -> T): T {
    val request = FoundationDebugIdentityRegistry.request("complete", raw)
    return locked(context, request.getJSONObject("identity")) { _, value ->
      requireDebug(!value.isNull("debugRegistry"), "E_DEBUG_MIGRATION_REQUIRED")
      val registry = value.getJSONObject("debugRegistry")
      work(FoundationDebugIdentityRegistry.plan(registry, request.getJSONObject("identity")))
    }
  }

  fun cleanupPlan(context: Context, raw: JSONObject): JSONObject {
    val request = FoundationDebugIdentityRegistry.request("complete", raw)
    return locked(context, request.getJSONObject("identity")) { _, value ->
      requireDebug(!value.isNull("debugRegistry"), "E_DEBUG_MIGRATION_REQUIRED")
      val registry = value.getJSONObject("debugRegistry")
      JSONObject()
          .put(
              "record",
              FoundationDebugIdentityRegistry.plan(registry, request.getJSONObject("identity")))
          .put("registry", JSONObject(registry.toString()))
    }
  }
}
