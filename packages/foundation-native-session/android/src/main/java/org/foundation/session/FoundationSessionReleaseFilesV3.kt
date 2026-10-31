package org.foundation.session

import java.security.MessageDigest
import org.foundation.files.FoundationDebugModuleStoreV3
import org.foundation.storage.FoundationResourceJsonV3
import org.json.JSONArray
import org.json.JSONObject

/** Exact native path admission over the existing physical ModuleStorage implementation. */
internal class FoundationSessionReleaseFilesV3(
    private val runtime: FoundationSessionReleaseRuntimeV3
) {
  private val host
    get() = FoundationSessionReleaseHostV3.required()

  private val physical
    get() = FoundationDebugModuleStoreV3(host.context)

  private val portable = "[A-Za-z0-9][A-Za-z0-9._-]{0,255}"
  private val stage = Regex("staging/modules-release-v3-$portable")
  private val stageFile = Regex("staging/modules-release-v3-$portable/.+")
  private val installed = Regex("installed/release/$portable/[a-f0-9]{64}(?:/.+)?")
  private val pointer = Regex("pointers/release/$portable(?:/[A-Za-z0-9_.-]+)?")
  private val journal = Regex("journals/release-v3-$portable\\.json")
  private val quarantine = Regex("quarantine/release-v3-$portable")

  private fun path(raw: String): String {
    check(
        raw.length <= 2048 &&
            raw.split('/').all {
              it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]{0,255}")) && it != "." && it != ".."
            }) {
          "E_RELEASE_PATH"
        }
    check(
        stage.matches(raw) ||
            stageFile.matches(raw) ||
            installed.matches(raw) ||
            pointer.matches(raw) ||
            journal.matches(raw) ||
            quarantine.matches(raw) ||
            raw.matches(Regex("pointers/release-combos/[a-f0-9]{64}\\.json"))) {
          "E_RELEASE_PATH"
        }
    return raw
  }

  private fun roots(p: String) =
      p.matches(Regex("installed/release/$portable")) ||
          p in
              setOf(
                  "installed/release",
                  "pointers/release",
                  "pointers/release-combos",
                  "staging",
                  "journals",
                  "quarantine")

  private fun lockName(p: String) =
      if (p.startsWith("pointers/release-combos/"))
          "rc-" + p.substringAfterLast('/').removeSuffix(".json").take(60)
      else "foundation-modules"

  private fun exact(v: JSONObject, fields: Set<String>) = FoundationResourceJsonV3.exact(v, fields)

  private fun validateInstalled(source: String) {
    val envelope =
        physical.fileOperation("readText", JSONObject().put("path", "$source/signed-artifact.json"))
            as? String ?: error("E_RELEASE_MANIFEST")
    val signed =
        FoundationResourceJsonV3.parse(envelope.toByteArray(Charsets.UTF_8)) as? JSONObject
            ?: error("E_RELEASE_MANIFEST")
    val manifest = host.policy.verifySignedArtifact(signed)
    val files = manifest.getJSONArray("files")
    val expected = mutableSetOf("signed-artifact.json")
    for (i in 0 until files.length()) expected.add(files.getJSONObject(i).getString("path"))
    val remaining = expected.toMutableSet()
    val directories = java.util.ArrayDeque<String>()
    directories.add("")
    var count = 0
    while (directories.isNotEmpty()) {
      val directory = directories.removeFirst()
      val children =
          physical.fileOperation(
              "listChildren",
              JSONObject().put("path", if (directory.isEmpty()) source else "$source/$directory"))
              as JSONArray
      for (i in 0 until children.length()) {
        check(++count <= 16384) { "E_RELEASE_INVENTORY" }
        val child = children.getJSONObject(i)
        val name =
            if (directory.isEmpty()) child.getString("name")
            else directory + "/" + child.getString("name")
        if (child.getBoolean("isDirectory")) {
          check(expected.any { it.startsWith("$name/") }) { "E_RELEASE_INVENTORY" }
          directories.add(name)
        } else check(remaining.remove(name)) { "E_RELEASE_INVENTORY" }
      }
    }
    check(remaining.isEmpty()) { "E_RELEASE_INVENTORY" }
    for (i in 0 until files.length()) {
      val f = files.getJSONObject(i)
      val actual =
          physical.fileOperation(
              "inspectFile", JSONObject().put("path", source + "/" + f.getString("path")))
              as JSONObject
      check(
          actual.getLong("size") == FoundationResourceJsonV3.uint(f.get("size")) &&
              actual.getString("sha256") == f.getString("sha256")) {
            "E_RELEASE_INVENTORY"
          }
    }
  }

  fun file(input: JSONObject): JSONObject {
    exact(
        input,
        setOf("protocolVersion", "runtimeToken", "current", "moduleLockToken", "operation", "args"))
    check(FoundationResourceJsonV3.uint(input.get("protocolVersion")) == 3L) { "E_INVALID_REQUEST" }
    val current = ReleaseCurrentV3.parse(input.getJSONObject("current"))
    val op = input.getString("operation")
    val args = input.getJSONObject("args")
    exact(
        args,
        if (op == "moveDirectory") setOf("source", "target")
        else if (op == "writeTextAtomic") setOf("path", "text") else setOf("path"))
    check(
        op in
            setOf(
                "listChildren",
                "mkdir",
                "readText",
                "removeTree",
                "inspectFile",
                "fileUrl",
                "writeTextAtomic",
                "moveDirectory")) {
          "E_INVALID_REQUEST"
        }
    val p =
        if (op == "moveDirectory") path(args.getString("source"))
        else args.getString("path").also { if (op != "listChildren" || !roots(it)) path(it) }
    val token = if (input.isNull("moduleLockToken")) null else input.getString("moduleLockToken")
    val target = if (op == "moveDirectory") path(args.getString("target")) else p
    check(lockName(p) == lockName(target)) { "E_MODULE_LOCK_OWNER" }
    if (op == "moveDirectory")
        check(
            (stage.matches(p) && installed.matches(target)) ||
                (installed.matches(p) && quarantine.matches(target)) ||
                (quarantine.matches(p) && installed.matches(target))) {
              "E_RELEASE_PATH"
            }
    if (op == "mkdir")
        check(stage.matches(p) || p.matches(Regex("pointers/release/$portable"))) {
          "E_RELEASE_PATH"
        }
    if (op == "writeTextAtomic") {
      check(!installed.matches(p)) { "E_RELEASE_IMMUTABLE" }
      val text = args.getString("text")
      check(text.toByteArray(Charsets.UTF_8).size <= 1048576) { "E_INVALID_REQUEST" }
      if (p.endsWith("/signed-artifact.json"))
          host.policy.verifySignedArtifact(
              FoundationResourceJsonV3.parse(text.toByteArray(Charsets.UTF_8)) as JSONObject)
    }
    if (op == "fileUrl") check(installed.matches(p) && p.split('/').size >= 5) { "E_RELEASE_PATH" }
    return runtime.enter(input.getString("runtimeToken"), current).use { work ->
      physical.withNamedAccess(token, lockName(p)) { held ->
        held()
        work.checkpoint()
        runtime.fresh(current) {}
        if (op == "moveDirectory" && stage.matches(p)) {
          validateInstalled(p)
          val text =
              physical.fileOperation(
                  "readText", JSONObject().put("path", "$p/signed-artifact.json")) as String
          val m =
              host.policy.verifySignedArtifact(
                  FoundationResourceJsonV3.parse(text.toByteArray(Charsets.UTF_8)) as JSONObject)
          check(
              target ==
                  "installed/release/" +
                      m.getString("moduleId") +
                      "/" +
                      m.getString("artifactId").removePrefix("sha256:")) {
                "E_RELEASE_INVENTORY"
              }
        }
        val value =
            physical.fileOperation(
                if (op == "mkdir" && stage.matches(p)) "mkdirExclusive" else op, args) {
                  held()
                  work.checkpoint()
                  runtime.fresh(current) {}
                }
        work.checkpoint()
        val filtered =
            if (op == "listChildren" && roots(p)) {
              val rows = value as JSONArray
              JSONArray(
                  (0 until rows.length())
                      .map { rows.getJSONObject(it) }
                      .filter {
                        val candidate = "$p/" + it.getString("name")
                        if (p == "installed/release" || p == "pointers/release") true
                        else runCatching { path(candidate) }.isSuccess
                      })
            } else value
        JSONObject().put("protocolVersion", 3).put("value", filtered ?: JSONObject.NULL)
      }
    }
  }

  fun receive(input: JSONObject): JSONObject {
    exact(
        input,
        setOf(
            "protocolVersion",
            "runtimeToken",
            "current",
            "moduleLockToken",
            "stage",
            "artifact",
            "filePath",
            "transferHandle"))
    check(FoundationResourceJsonV3.uint(input.get("protocolVersion")) == 3L) { "E_INVALID_REQUEST" }
    val current = ReleaseCurrentV3.parse(input.getJSONObject("current"))
    val staging = path(input.getString("stage"))
    check(stage.matches(staging)) { "E_RELEASE_PATH" }
    val manifest = host.policy.verifySignedArtifact(input.getJSONObject("artifact"))
    val filePath = input.getString("filePath")
    val files = manifest.getJSONArray("files")
    val file =
        (0 until files.length())
            .map { files.getJSONObject(it) }
            .singleOrNull { it.getString("path") == filePath } ?: error("E_RELEASE_INVENTORY")
    val token = input.getString("moduleLockToken")
    check(token.isNotEmpty()) { "E_MODULE_LOCK_TOKEN" }
    return runtime.enter(input.getString("runtimeToken"), current).use { work ->
      host.network.withTransferRead(
          current.identity, current.fence, "host-release", input.getString("transferHandle")) {
              stream,
              info ->
            check(info.size == file.getLong("size") && info.sha256 == file.getString("sha256")) {
              "E_RELEASE_INVENTORY"
            }
            physical.withModuleAccess(token) { held ->
              physical.copyIntoStage(staging, filePath, stream, info.size, info.sha256, held) {
                  commit ->
                info.checkpoint()
                work.checkpoint()
                runtime.fresh(current) {
                  held()
                  info.withLivePublication { work.withLivePublication { commit() } }
                }
                JSONObject()
                    .put("protocolVersion", 3)
                    .put("size", info.size)
                    .put("sha256", info.sha256)
              }
            }
          }
    }
  }
}
