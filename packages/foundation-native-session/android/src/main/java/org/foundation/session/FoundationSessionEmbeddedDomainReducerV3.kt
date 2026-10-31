package org.foundation.session

import org.json.JSONArray
import org.json.JSONObject

/**
 * Pure fixed commands over Session-owned Debug/Network heads. Native Session supplies/revalidates
 * context under Boot -> Session and commits through its WAL. No command grants an IO lease or
 * accepts a replacement head/payload.
 */
internal object FoundationSessionEmbeddedDomainReducerV3 {
  private const val MAX = 9007199254740991L

  private fun reject(code: String = "E_INVALID_REQUEST"): Nothing =
      throw FoundationSessionLifecyclePolicyV3.Rejected(code)

  private fun requireNative(value: Boolean, code: String = "E_INVALID_REQUEST") {
    if (!value) reject(code)
  }

  private fun exact(value: JSONObject, vararg keys: String) {
    requireNative(value.keys().asSequence().toSet() == keys.toSet())
  }

  private fun copy(value: JSONObject) = JSONObject(value.toString())

  private fun same(a: JSONObject, b: JSONObject) =
      FoundationDebugIdentityRegistry.canonical(a) == FoundationDebugIdentityRegistry.canonical(b)

  private fun uint(value: Any, minimum: Long = 0): Long {
    requireNative(value is Number)
    val n =
        try {
          java.math.BigDecimal(value.toString())
        } catch (_: Exception) {
          reject()
        }
    requireNative(
        n.stripTrailingZeros().scale() <= 0 &&
            n >= java.math.BigDecimal.valueOf(minimum) &&
            n <= java.math.BigDecimal.valueOf(MAX))
    return n.longValueExact()
  }

  private fun identifier(value: String) {
    requireNative(value.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")))
  }

  fun apply(head: JSONObject, command: JSONObject, context: JSONObject): JSONObject {
    val contextKeys =
        setOf(
            "kind",
            "identity",
            "fence",
            "ticket",
            "producerClosedThrough",
            "enrollment",
            "retainedPins")
    requireNative(
        context.keys().asSequence().toSet() in setOf(contextKeys, contextKeys + "admittedAt"))
    if (context.has("admittedAt")) uint(context.get("admittedAt"))
    val scopeKind = context.getString("kind")
    requireNative(
        scopeKind in setOf("enrollment", "current", "candidate", "cleanup", "observation"))
    val identity = context.getJSONObject("identity")
    val fence = context.getJSONObject("fence")
    val generation = uint(identity.get("generation"))
    val currentGeneration = uint(fence.get("generation"))
    val closed = uint(context.get("producerClosedThrough"), -1)
    val domain = head.getString("domain")
    requireNative(domain in setOf("debug", "network"))
    requireNative(
        identity.getString("appId") == head.getString("appId") &&
            identity.getString("installation") == head.getString("installation"))
    requireNative(
        identity.getString("installation") == fence.getString("installation") &&
            identity.getString("environment") == fence.getString("environment"))
    requireNative(
        if (scopeKind == "cleanup") generation < currentGeneration
        else generation == currentGeneration)
    if (scopeKind in setOf("candidate", "cleanup")) identifier(context.getString("ticket"))
    else requireNative(context.isNull("ticket"))
    val enrollment = context.optJSONObject("enrollment")
    val pins = context.getJSONArray("retainedPins")
    requireNative(pins.length() <= 512)
    val before = copy(head)
    val result = copy(head)
    val environment = identity.getString("environment")
    val environments = result.getJSONObject("environments")
    fun assertScope(vararg allowed: String) =
        requireNative(scopeKind in allowed, "E_RESOURCE_AUTHORITY_KIND")
    fun coverage(): JSONObject {
      val value = environments.optJSONObject(environment) ?: reject("E_DOMAIN_NOT_ENROLLED")
      requireNative(
          enrollment != null &&
              enrollment.getString("coverageId") == value.getString("coverageId") &&
              enrollment.getString("environment") == environment &&
              enrollment.getLong("startGeneration") == value.getLong("startGeneration"),
          "E_DOMAIN_NOT_ENROLLED")
      return value
    }
    fun row(): JSONObject? {
      var found: JSONObject? = null
      for (kind in listOf("live", "legacy")) {
        val rows = result.getJSONArray(kind)
        for (i in 0 until rows.length()) if (same(
            rows.getJSONObject(i).getJSONObject("identity"), identity)) {
          requireNative(found == null)
          found = rows.getJSONObject(i)
        }
      }
      return found
    }
    fun preparedRow(): JSONObject {
      val c = coverage()
      requireNative(
          generation >= c.getLong("startGeneration") &&
              generation > c.getLong("retiredThrough") &&
              generation > closed,
          "E_RESOURCE_RETIRED")
      val old = row()
      if (old != null) {
        requireNative(old.getString("status") == "prepared", "E_RESOURCE_RETIRED")
        return old
      }
      val rows = result.getJSONArray("live")
      requireNative(rows.length() < 256, "E_IDENTITY_METADATA_CAPACITY")
      val payload =
          if (domain == "network") JSONObject() else JSONObject().put("sessions", JSONArray())
      val next =
          JSONObject()
              .put("identity", copy(identity))
              .put("status", "prepared")
              .put("payload", payload)
      rows.put(next)
      return next
    }
    when (command.getString("kind")) {
      "enroll" -> {
        exact(command, "kind", "coverageId")
        assertScope("enrollment")
        val coverageId = command.getString("coverageId")
        identifier(coverageId)
        val old = environments.optJSONObject(environment)
        if (old != null)
            requireNative(old.getString("coverageId") == coverageId, "E_CANDIDATE_MISMATCH")
        else {
          requireNative(enrollment == null, "E_DOMAIN_NOT_ENROLLED")
          environments.keys().forEach {
            requireNative(environments.getJSONObject(it).getString("coverageId") != coverageId)
          }
          environments.put(
              environment,
              JSONObject()
                  .put("coverageId", coverageId)
                  .put("startGeneration", generation)
                  .put("retiredThrough", generation - 1))
        }
      }
      "admit" -> {
        exact(command, "kind")
        assertScope("candidate")
        val c = coverage()
        requireNative(
            generation >= c.getLong("startGeneration") &&
                generation > c.getLong("retiredThrough") &&
                generation > closed,
            "E_RESOURCE_RETIRED")
        row()?.let { requireNative(it.getString("status") == "prepared", "E_RESOURCE_RETIRED") }
        // Candidate binds metadata only, and cannot create a producer row.
        if (domain == "debug") FoundationSessionDebugCommandsV3.admit(result, context)
      }
      "register" -> {
        exact(command, "kind")
        assertScope("current")
        preparedRow()
      }
      "retire" -> {
        exact(command, "kind")
        assertScope("cleanup")
        requireNative(generation <= closed, "E_CLEANUP_REQUIRED")
        val old = row()
        if (old != null && old.getString("status") == "prepared") old.put("status", "retiring")
      }
      "finish" -> {
        exact(command, "kind")
        assertScope("cleanup")
        requireNative(generation <= closed, "E_CLEANUP_REQUIRED")
        val old = row()
        if (old != null && old.getString("status") != "completed") {
          requireNative(old.getString("status") == "retiring", "E_CLEANUP_REQUIRED")
          if (domain == "debug")
              requireNative(
                  FoundationSessionDebugCommandsV3.canFinish(result, old), "E_CLEANUP_REQUIRED")
          old.put("status", "completed")
        }
      }
      "compact" -> {
        exact(command, "kind", "retiredThrough")
        assertScope("observation")
        val c = coverage()
        val floor = uint(command.get("retiredThrough"), -1)
        requireNative(
            floor >= c.getLong("retiredThrough") && floor < currentGeneration && floor <= closed,
            "E_RESOURCE_RETIRED")
        for (kind in listOf("live", "legacy")) {
          val rows = result.getJSONArray(kind)
          val kept = JSONArray()
          for (i in 0 until rows.length()) {
            val old = rows.getJSONObject(i)
            val id = old.getJSONObject("identity")
            val eligible =
                id.getString("environment") == environment && id.getLong("generation") <= floor
            if (eligible) {
              requireNative(old.getString("status") == "completed", "E_CLEANUP_REQUIRED")
              val pinned = (0 until pins.length()).any { same(pins.getJSONObject(it), id) }
              requireNative(!pinned, "E_RESOURCE_PINNED")
            } else kept.put(old)
          }
          result.put(kind, kept)
        }
        c.put("retiredThrough", floor)
      }
      else -> {
        requireNative(domain == "debug" && command.getString("kind").startsWith("debug-"))
        val target =
            if (command.getString("kind") in
                setOf("debug-session", "debug-handoff", "debug-consume-handoff")) {
              assertScope("current")
              preparedRow()
            } else row() ?: reject("E_DEBUG_OWNER")
        if (scopeKind == "current") {
          val c = coverage()
          requireNative(
              generation >= c.getLong("startGeneration") &&
                  generation > c.getLong("retiredThrough") &&
                  generation > closed,
              "E_RESOURCE_RETIRED")
        } else assertScope("cleanup")
        FoundationSessionDebugCommandsV3.apply(result, command, context, target)
      }
    }
    if (!same(before, result)) {
      val revision = uint(before.get("revision"))
      requireNative(revision < MAX, "E_IDENTITY_METADATA_CAPACITY")
      result.put("revision", revision + 1)
    }
    return result
  }
}
