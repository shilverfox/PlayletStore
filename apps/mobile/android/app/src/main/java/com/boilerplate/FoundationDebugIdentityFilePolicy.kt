package com.boilerplate

import org.foundation.session.DebugIdentityException
import org.foundation.session.SessionDebugPolicy as FoundationDebugIdentityRegistry

import org.json.JSONObject
import java.io.File

/** Production filesystem policy; paths and sync adapter are native-owned. */
internal class FoundationDebugIdentityFilePolicy(
    private val rootFile: File,
    private val secureFile: File,
    private val isSymbolicLink: (File) -> Boolean,
    private val syncDirectory: (File) -> Unit
) {
  private fun reject(): Nothing = throw DebugIdentityException("E_DEBUG_MIGRATION_REQUIRED")

  private fun root(): File {
    val root = rootFile
    if (isSymbolicLink(root) || (!root.isDirectory && !root.mkdirs())) reject()
    return root
  }

  fun target(path: String): File {
    if (path.isEmpty() ||
        !path.split('/').all {
          it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]*")) && it != "." && it != ".."
        })
        reject()
    val root = root()
    var file = root
    for (part in path.split('/')) {
      file = File(file, part)
      if (isSymbolicLink(file)) reject()
    }
    if (!file.canonicalPath.startsWith(root.canonicalPath + File.separator)) reject()
    return file
  }

  private fun children(path: String): List<File> {
    val file = target(path)
    if (!file.exists()) return emptyList()
    if (!file.isDirectory) reject()
    val all = file.listFiles()?.toList() ?: reject()
    if (all.size > 10000) reject()
    for (child in all) target("$path/${child.name}")
    return all
  }

  private fun journals(): List<Pair<String, JSONObject>> =
      children("journals").map { file ->
        if (!file.isFile || file.length() > 8192 || !file.name.endsWith(".json")) reject()
        val value =
            try {
              JSONObject(file.readText(Charsets.UTF_8))
            } catch (_: Exception) {
              reject()
            }
        if (value.keys().asSequence().toSet() !=
            setOf("schemaVersion", "stage", "target", "quarantine", "phase") ||
            value.get("schemaVersion") !is Number ||
            value.getDouble("schemaVersion") != 1.0 ||
            value.optString("phase") !in setOf("prepared", "isolated", "committed"))
            reject()
        for (k in listOf("stage", "target", "quarantine")) target(value.getString(k))
        if (!file.name.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]*\\.json")) ||
            !value
                .getString("stage")
                .matches(Regex("staging/modules-[A-Za-z0-9][A-Za-z0-9._-]*")) ||
            !value
                .getString("target")
                .matches(Regex("installed/[A-Za-z0-9_][A-Za-z0-9._/-]*/[a-f0-9]{64}")) ||
            value.getString("quarantine") != "quarantine/" + file.name.removeSuffix(".json"))
            reject()
        "journals/${file.name}" to value
      }

  fun legacyEmpty() {
    if (children("installed/debug").isNotEmpty() ||
        children("pointers/debug").isNotEmpty() ||
        children("staging").any { it.name.startsWith("modules-debug-") } ||
        children("quarantine").any { it.name.startsWith("debug-") })
        reject()
    if (journals().any { (_, v) ->
      v.getString("stage").startsWith("staging/modules-debug-") ||
          v.getString("target").startsWith("installed/debug/") ||
          v.getString("quarantine").startsWith("quarantine/debug-")
    })
        reject()
    // Legacy Android secure filenames hash namespace/key. Unknown ciphertext cannot
    // honestly be classified as a non-Debug handoff. No destructive migration here.
    val secure = secureFile
    if (isSymbolicLink(secure) ||
        (secure.exists() && (!secure.isDirectory || secure.listFiles()?.isNotEmpty() != false)))
        reject()
  }

  fun assertOwned(registry: JSONObject) {
    FoundationDebugIdentityRegistry.validate(registry)
    val rows =
        FoundationDebugIdentityRegistry.records(registry).filter {
          it.getString("status") != "completed"
        }
    val sessions = rows.flatMap { FoundationDebugIdentityRegistry.sessions(it) }
    val namespaces = sessions.map { it.getString("namespace") }.toSet()
    val stages =
        sessions
            .flatMap { s ->
              val a = s.getJSONArray("stages")
              (0 until a.length()).map { a.getString(it) }
            }
            .toSet()
    val repairs = sessions.flatMap { s ->
      val a = s.getJSONArray("repairs")
      (0 until a.length()).map { a.getJSONObject(it) }
    }
    for (prefix in listOf("installed", "pointers")) for (sid in children("$prefix/debug")) {
      if (!sid.isDirectory) reject()
      for (mid in children("$prefix/debug/${sid.name}")) {
        if (!mid.isDirectory || "debug/${sid.name}/${mid.name}" !in namespaces) reject()
        mid.walkTopDown().forEach { target(it.relativeTo(root()).invariantSeparatorsPath) }
      }
    }
    for (file in children("staging")) if (file.name.startsWith("modules-debug-") &&
        "staging/${file.name}" !in stages)
        reject()
    for (file in children("quarantine")) if (file.name.startsWith("debug-") &&
        repairs.none { it.getString("quarantine") == "quarantine/${file.name}" })
        reject()
    for ((path, v) in journals()) if (v.getString("stage").startsWith("staging/modules-debug-") ||
        v.getString("target").startsWith("installed/debug/") ||
        v.getString("quarantine").startsWith("quarantine/debug-")) {
      if (repairs.none { r ->
        r.getString("journal") == path &&
            listOf("stage", "target", "quarantine").all { r.getString(it) == v.getString(it) }
      })
          reject()
    }
  }

  private fun remove(path: String) {
    val file = target(path)
    if (!file.exists()) return
    if (file.isDirectory) {
      file.walkTopDown().forEach { target(it.relativeTo(root()).invariantSeparatorsPath) }
      if (!file.deleteRecursively()) throw DebugIdentityException("E_DEBUG_IDENTITY_UNAVAILABLE")
    } else if (!file.isFile || !file.delete())
        throw DebugIdentityException("E_DEBUG_IDENTITY_UNAVAILABLE")
    val parent = file.parentFile
    if (parent?.isDirectory == true) {
      syncDirectory(parent)
    }
  }

  fun cleanup(record: JSONObject) {
    if (record.getString("status") == "completed") return
    for (s in FoundationDebugIdentityRegistry.sessions(record)) {
      val namespace = FoundationDebugIdentityRegistry.namespace(s)
      for (prefix in listOf("installed", "pointers")) remove("$prefix/$namespace")
      val stages = s.getJSONArray("stages")
      for (i in 0 until stages.length()) remove(stages.getString(i))
      val repairs = s.getJSONArray("repairs")
      for (i in 0 until repairs.length()) {
        val r = repairs.getJSONObject(i)
        FoundationDebugIdentityRegistry.repair(r, s)
        remove(r.getString("quarantine"))
        remove(r.getString("journal"))
      }
    }
  }

  fun verifyAbsent(record: JSONObject) {
    for (s in FoundationDebugIdentityRegistry.sessions(record)) {
      val namespace = FoundationDebugIdentityRegistry.namespace(s)
      val paths = mutableListOf("installed/$namespace", "pointers/$namespace")
      val stages = s.getJSONArray("stages")
      for (i in 0 until stages.length()) paths.add(stages.getString(i))
      val repairs = s.getJSONArray("repairs")
      for (i in 0 until repairs.length()) {
        val r = repairs.getJSONObject(i)
        FoundationDebugIdentityRegistry.repair(r, s)
        for (k in listOf("stage", "target", "quarantine", "journal")) paths.add(r.getString(k))
      }
      for (path in paths) if (target(path).exists())
          throw DebugIdentityException("E_DEBUG_CLEANUP_PENDING")
    }
  }
}
