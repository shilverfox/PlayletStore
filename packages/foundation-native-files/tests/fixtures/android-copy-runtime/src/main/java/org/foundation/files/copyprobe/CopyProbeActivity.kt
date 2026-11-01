package org.foundation.files.copyprobe

import android.app.Activity
import android.os.Bundle
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.widget.TextView
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import org.foundation.files.FoundationDebugModuleStoreV3
import org.foundation.storage.FoundationFileTransactions
import org.json.JSONArray
import org.json.JSONObject

/** Real untrusted Android process/OS/files/JNI; publish callbacks model Session admission only. */
class CopyProbeActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val label = TextView(this).apply { text = "Native copy probe running" }
    setContentView(label)
    val runId = intent.getStringExtra("runId") ?: return
    require(runId.matches(Regex("[0-9a-f-]{36}")))
    Thread {
      val cases = JSONArray()
      val bytes = "fixed-public-copy-fixture".toByteArray()
      val hash =
          MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
      val store = FoundationDebugModuleStoreV3(this)
      fun stage(name: String): Pair<String, File> {
        val path = "staging/modules-debug-v2-$runId-$name"
        val directory = File(filesDir, "foundation/$path")
        check(!directory.exists() && directory.mkdirs())
        return path to directory
      }
      fun noIncoming(directory: File) =
          directory.walkTopDown().none { it.name.startsWith("incoming-debug3-") }
      fun run(name: String, work: () -> JSONObject = { JSONObject() }) {
        val entry = JSONObject().put("name", name)
        try {
          entry.put("facts", work()).put("passed", true)
        } catch (failure: Exception) {
          entry.put("passed", false).put("errorClass", failure.javaClass.simpleName)
          if (failure is ErrnoException) entry.put("errno", failure.errno)
          entry.put(
              "frames",
              JSONArray(
                  failure.stackTrace.take(8).map {
                    "${it.className}.${it.methodName}:${it.lineNumber}"
                  }))
        }
        cases.put(entry)
      }
      run("untrusted-process-hardlink-denied") {
        val (_, directory) = stage("hardlink")
        val source = File(directory, "source").apply { writeBytes(bytes) }
        val target = File(directory, "target")
        var denied: ErrnoException? = null
        try {
          Os.link(source.path, target.path)
        } catch (error: ErrnoException) {
          denied = error
        }
        check(denied?.errno == OsConstants.EACCES)
        check(!target.exists() && source.readBytes().contentEquals(bytes))
        JSONObject().put("errno", denied!!.errno)
      }
      run("jni-no-replace-preserves-existing-target-and-source") {
        val (_, directory) = stage("existing-jni")
        val source = File(directory, "source").apply { writeBytes(bytes) }
        val target = File(directory, "target").apply { writeText("original") }
        val inode = Os.lstat(target.path).st_ino
        var denied = false
        try {
          FoundationFileTransactions.moveNoReplace(source.path, target.path)
        } catch (_: IOException) {
          denied = true
        }
        check(denied && target.readText() == "original" && Os.lstat(target.path).st_ino == inode)
        check(source.readBytes().contentEquals(bytes))
        JSONObject().put("destinationUnchanged", true).put("sourceRetained", true)
      }
      run("actual-copy-publishes-same-inode-in-nested-directory") {
        val (relative, directory) = stage("publish")
        val target = File(directory, "nested/_chunk.js")
        var commits = 0
        var temporaryInode = 0L
        store.withModuleAccess(null) { held ->
          store.copyIntoStage(
              relative,
              "nested/_chunk.js",
              ByteArrayInputStream(bytes),
              bytes.size.toLong(),
              hash,
              held) { commit ->
                held()
                val temp =
                    checkNotNull(directory.listFiles()).single {
                      it.name.startsWith("incoming-debug3-")
                    }
                temporaryInode = Os.lstat(temp.path).st_ino
                commit()
                commits++
                check(!temp.exists() && target.exists())
              }
        }
        val actual = Os.lstat(target.path)
        check(commits == 1 && actual.st_ino == temporaryInode && actual.st_nlink == 1L)
        check(target.readBytes().contentEquals(bytes) && noIncoming(directory))
        JSONObject()
            .put("commits", commits)
            .put("sameInode", true)
            .put("singleLink", true)
            .put("sha256", hash)
            .put("temporaryRemoved", true)
      }
      run("copy-existing-target-is-not-overwritten") {
        val (relative, directory) = stage("existing-copy")
        val target = File(directory, "target.js").apply { writeText("original") }
        val inode = Os.lstat(target.path).st_ino
        var denied = false
        var publishes = 0
        try {
          store.withModuleAccess(null) { held ->
            store.copyIntoStage(
                relative,
                "target.js",
                ByteArrayInputStream(bytes),
                bytes.size.toLong(),
                hash,
                held) { commit ->
                  publishes++
                  commit()
                }
          }
        } catch (_: IllegalStateException) {
          denied = true
        }
        check(
            denied &&
                publishes == 0 &&
                target.readText() == "original" &&
                Os.lstat(target.path).st_ino == inode &&
                noIncoming(directory))
        JSONObject().put("destinationUnchanged", true).put("noPublish", true)
      }
      run("callback-failure-after-commit-rolls-back-only-published-inode") {
        val (relative, directory) = stage("rollback")
        val target = File(directory, "nested/target.js")
        var denied = false
        var commits = 0
        try {
          store.withModuleAccess(null) { held ->
            store.copyIntoStage(
                relative,
                "nested/target.js",
                ByteArrayInputStream(bytes),
                bytes.size.toLong(),
                hash,
                held) { commit ->
                  commit()
                  commits++
                  check(target.readBytes().contentEquals(bytes))
                  error("FIXTURE_AFTER_COMMIT")
                }
          }
        } catch (error: IllegalStateException) {
          denied = error.message == "FIXTURE_AFTER_COMMIT"
        }
        check(denied && commits == 1 && !target.exists() && noIncoming(directory))
        JSONObject().put("ownTargetRemoved", true).put("temporaryRemoved", true)
      }
      run("bad-hash-never-reaches-publish") {
        val (relative, directory) = stage("hash")
        var publishes = 0
        var denied = false
        try {
          store.withModuleAccess(null) { held ->
            store.copyIntoStage(
                relative,
                "target.js",
                ByteArrayInputStream(bytes),
                bytes.size.toLong(),
                "0".repeat(64),
                held) { commit ->
                  publishes++
                  commit()
                }
          }
        } catch (error: IllegalStateException) {
          denied = error.message == "E_DEBUG_TRANSFER_HASH"
        }
        check(
            denied &&
                publishes == 0 &&
                !File(directory, "target.js").exists() &&
                noIncoming(directory))
        JSONObject().put("noPublish", true).put("temporaryRemoved", true)
      }
      run("omitted-commit-never-claims-published") {
        val (relative, directory) = stage("no-commit")
        var denied = false
        try {
          store.withModuleAccess(null) { held ->
            store.copyIntoStage(
                relative,
                "target.js",
                ByteArrayInputStream(bytes),
                bytes.size.toLong(),
                hash,
                held) { _ ->
                  Unit
                }
          }
        } catch (error: IllegalStateException) {
          denied = error.message == "E_DEBUG_STAGE_UNPUBLISHED"
        }
        check(denied && !File(directory, "target.js").exists() && noIncoming(directory))
        JSONObject().put("noTarget", true).put("temporaryRemoved", true)
      }
      val context = File("/proc/self/attr/current").readText().trim().trimEnd('\u0000')
      val passed =
          (0 until cases.length()).all { cases.getJSONObject(it).getBoolean("passed") } &&
              context.contains(":untrusted_app")
      val result =
          JSONObject()
              .put("runId", runId)
              .put("package", packageName)
              .put("uid", Os.getuid())
              .put("selinuxContext", context)
              .put("passed", passed)
              .put("cases", cases)
              .put("fullSessionIntegration", false)
              .put("net3Integration", false)
              .put("currentAdmission", "Explicit compiled callback fixture, not Session authority")
      File(filesDir, "copy-runtime-$runId.json").writeText(result.toString(2))
      runOnUiThread { label.text = "Native copy probe " + if (passed) "PASS" else "FAILED" }
    }
        .start()
  }
}
