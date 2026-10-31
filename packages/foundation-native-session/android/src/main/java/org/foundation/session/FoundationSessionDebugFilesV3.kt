package org.foundation.session

import org.json.JSONArray
import org.json.JSONObject

/**
 * Scope-owned module file paths. No caller-supplied root, export directory, whole head or legacy
 * path grant enters a native filesystem operation.
 */
internal object FoundationSessionDebugFilesV3 {
  private fun need(ok: Boolean) {
    check(ok) { "E_DEBUG_MODULE_FILE_OWNER" }
  }

  fun request(raw: JSONObject): JSONObject {
    val op = raw.getString("operation")
    val base = setOf("protocolVersion", "identity", "fence", "moduleLockToken", "operation")
    val extra =
        when (op) {
          "moveDirectory" -> setOf("source", "target")
          "writeTextAtomic" -> setOf("path", "text")
          "listChildren",
          "mkdir",
          "readText",
          "removeTree",
          "inspectFile",
          "fileUrl" -> setOf("path")
          else -> error("E_INVALID_REQUEST")
        }
    need(
        raw.keys().asSequence().toSet() == base + extra &&
            raw.get("protocolVersion") is Number &&
            raw.getDouble("protocolVersion") == 3.0)
    if (!raw.isNull("moduleLockToken"))
        need(raw.getString("moduleLockToken").matches(Regex("[0-9a-fA-F-]{36}")))
    for (k in listOf("path", "source", "target")) if (raw.has(k)) portable(raw.getString(k))
    if (op == "writeTextAtomic")
        need(raw.getString("text").toByteArray(Charsets.UTF_8).size <= 1048576)
    return JSONObject(raw.toString())
  }

  fun portable(path: String) {
    need(
        path.length in 1..4096 &&
            path.split('/').all {
              it.length in 1..255 &&
                  it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]*")) &&
                  it != "." &&
                  it != ".."
            })
  }

  fun sessions(head: JSONObject, identity: JSONObject, realm: String): List<JSONObject> {
    val rows = head.getJSONArray("live")
    val found =
        (0 until rows.length())
            .map { rows.getJSONObject(it) }
            .singleOrNull {
              it.getString("status") == "prepared" &&
                  FoundationDebugIdentityRegistry.canonical(it.getJSONObject("identity")) ==
                      FoundationDebugIdentityRegistry.canonical(identity)
            } ?: return emptyList()
    val a = found.getJSONObject("payload").getJSONArray("sessions")
    return (0 until a.length())
        .map { a.getJSONObject(it) }
        .filter {
          it.getString("creatorRealmId") == realm &&
              (it.isNull("executionRealmId") || it.getString("executionRealmId") == realm)
        }
  }

  private fun roots(session: JSONObject): List<String> {
    val namespace = FoundationDebugIdentityRegistry.namespace(session)
    val roots = mutableListOf("installed/$namespace", "pointers/$namespace")
    val stages = session.getJSONArray("stages")
    for (i in 0 until stages.length()) roots.add(stages.getString(i))
    val repairs = session.getJSONArray("repairs")
    for (i in 0 until repairs.length()) {
      val r = repairs.getJSONObject(i)
      FoundationDebugIdentityRegistry.repair(r, session)
      roots.add(r.getString("journal"))
      roots.add(r.getString("quarantine"))
    }
    return roots
  }

  fun owns(session: JSONObject, path: String, ancestor: Boolean = false): Boolean =
      roots(session).any {
        path == it || path.startsWith("$it/") || (ancestor && it.startsWith("$path/"))
      }

  fun authorize(sessions: List<JSONObject>, request: JSONObject): Set<String> {
    val op = request.getString("operation")
    val paths =
        if (op == "moveDirectory") listOf(request.getString("source"), request.getString("target"))
        else listOf(request.getString("path"))
    if (op == "listChildren" &&
        paths.single() in
            setOf(
                "journals",
                "staging",
                "installed",
                "installed/debug",
                "pointers",
                "pointers/debug"))
        return sessions.map { it.getJSONObject("owner").getString("moduleId") }.toSet()
    val owners = paths.map { path ->
      sessions.filter { owns(it, path, op == "listChildren") }.also { need(it.isNotEmpty()) }
    }
    if (op == "moveDirectory") {
      val source = paths[0]
      val target = paths[1]
      need(
          sessions.any { s ->
            val stages = s.getJSONArray("stages")
            val stage = (0 until stages.length()).any { stages.getString(it) == source }
            val installed = "installed/" + FoundationDebugIdentityRegistry.namespace(s) + "/"
            val first =
                stage &&
                    target.startsWith(installed) &&
                    target.removePrefix(installed).matches(Regex("[a-f0-9]{64}"))
            val r = s.getJSONArray("repairs")
            val repair =
                (0 until r.length())
                    .map { r.getJSONObject(it) }
                    .any {
                      (source == it.getString("target") && target == it.getString("quarantine")) ||
                          (source == it.getString("quarantine") &&
                              target == it.getString("target")) ||
                          (source == it.getString("stage") && target == it.getString("target"))
                    }
            first || repair
          })
    }
    return owners.flatten().map { it.getJSONObject("owner").getString("moduleId") }.toSet()
  }

  fun filterChildren(sessions: List<JSONObject>, path: String, raw: JSONArray): JSONArray {
    need(raw.length() <= 10000)
    val kept = JSONArray()
    for (i in 0 until raw.length()) {
      val e = raw.getJSONObject(i)
      need(e.keys().asSequence().toSet() == setOf("name", "isDirectory"))
      val name = e.getString("name")
      portable(name)
      need(!name.contains('/'))
      if (sessions.any { owns(it, "$path/$name", true) }) kept.put(e)
    }
    return kept
  }
}
