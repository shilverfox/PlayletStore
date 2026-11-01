package org.foundation.files

import android.content.Context
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID
import org.foundation.storage.FoundationCommitAndroidFiles
import org.foundation.storage.FoundationFileTransactions
import org.json.JSONArray
import org.json.JSONObject

private object DebugPhysicalMetadataV3 {
  fun records(v: JSONObject): List<JSONObject> {
    val a = v.getJSONArray("records")
    check(a.length() <= 256)
    return (0 until a.length()).map { a.getJSONObject(it) }
  }

  fun sessions(v: JSONObject): List<JSONObject> {
    val a = v.getJSONArray("sessions")
    check(a.length() <= 64)
    return (0 until a.length()).map { a.getJSONObject(it) }
  }

  fun namespace(v: JSONObject): String {
    val sid = v.getString("debugSessionId")
    val mid = v.getString("moduleId")
    val ns = v.getString("namespace")
    check(
        listOf(sid, mid).all { it.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]*")) } &&
            ns == "debug/$sid/$mid" &&
            ns.length <= 256) {
          "E_DEBUG_MODULE_PATH"
        }
    return ns
  }

  fun repair(v: JSONObject, s: JSONObject) {
    check(v.keys().asSequence().toSet() == setOf("journal", "stage", "target", "quarantine"))
    val j = v.getString("journal")
    check(
        j.matches(Regex("journals/debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*\\.json")) &&
            v.getString("quarantine") ==
                "quarantine/" + j.removePrefix("journals/").removeSuffix(".json"))
    val stages = s.getJSONArray("stages")
    check((0 until stages.length()).any { stages.getString(it) == v.getString("stage") })
    check(
        v.getString("target")
            .matches(Regex(Regex.escape("installed/" + namespace(s) + "/") + "[a-f0-9]{64}")))
  }

  fun validate(v: Any?) {
    check(v is JSONObject && v.getInt("schemaVersion") == 2)
    for (r in records(v)) {
      check(r.getString("status") in setOf("prepared", "retiring", "completed"))
      for (s in sessions(r)) {
        namespace(s)
        val a = s.getJSONArray("stages")
        check(a.length() <= 256)
        for (i in 0 until a.length()) check(
            a.getString(i).matches(Regex("staging/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*")))
        val q = s.getJSONArray("repairs")
        check(q.length() <= 256)
        for (i in 0 until q.length()) repair(q.getJSONObject(i), s)
      }
    }
  }
}

/** Production filesystem policy; paths and sync adapter are native-owned. */
private class DebugPhysicalPathsV3(
    private val rootFile: File,
    private val secureFile: File,
    private val isSymbolicLink: (File) -> Boolean,
    private val syncDirectory: (File) -> Unit
) {
  private fun reject(): Nothing = throw IllegalStateException("E_DEBUG_MIGRATION_REQUIRED")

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
    DebugPhysicalMetadataV3.validate(registry)
    val rows =
        DebugPhysicalMetadataV3.records(registry).filter { it.getString("status") != "completed" }
    val sessions = rows.flatMap { DebugPhysicalMetadataV3.sessions(it) }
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
      if (!file.deleteRecursively()) throw IllegalStateException("E_DEBUG_IDENTITY_UNAVAILABLE")
    } else if (!file.isFile || !file.delete())
        throw IllegalStateException("E_DEBUG_IDENTITY_UNAVAILABLE")
    val parent = file.parentFile
    if (parent?.isDirectory == true) {
      syncDirectory(parent)
    }
  }

  fun cleanup(record: JSONObject) {
    if (record.getString("status") == "completed") return
    for (s in DebugPhysicalMetadataV3.sessions(record)) {
      val namespace = DebugPhysicalMetadataV3.namespace(s)
      for (prefix in listOf("installed", "pointers")) remove("$prefix/$namespace")
      val stages = s.getJSONArray("stages")
      for (i in 0 until stages.length()) remove(stages.getString(i))
      val repairs = s.getJSONArray("repairs")
      for (i in 0 until repairs.length()) {
        val r = repairs.getJSONObject(i)
        DebugPhysicalMetadataV3.repair(r, s)
        remove(r.getString("quarantine"))
        remove(r.getString("journal"))
      }
    }
  }

  fun verifyAbsent(record: JSONObject) {
    for (s in DebugPhysicalMetadataV3.sessions(record)) {
      val namespace = DebugPhysicalMetadataV3.namespace(s)
      val paths = mutableListOf("installed/$namespace", "pointers/$namespace")
      val stages = s.getJSONArray("stages")
      for (i in 0 until stages.length()) paths.add(stages.getString(i))
      val repairs = s.getJSONArray("repairs")
      for (i in 0 until repairs.length()) {
        val r = repairs.getJSONObject(i)
        DebugPhysicalMetadataV3.repair(r, s)
        for (k in listOf("stage", "target", "quarantine", "journal")) paths.add(r.getString(k))
      }
      for (path in paths) if (target(path).exists())
          throw IllegalStateException("E_DEBUG_CLEANUP_PENDING")
    }
  }
}

/**
 * Reusable physical ModuleStorage port. Its caller must first validate native Debug Scope and
 * registered roots; no React method exposes this class.
 */
class FoundationDebugModuleStoreV3(context: Context) {
  private val context = context.applicationContext
  private val paths =
      DebugPhysicalPathsV3(
          File(this.context.filesDir, "foundation"),
          File(this.context.noBackupFilesDir, "foundation-secure"),
          FoundationCommitAndroidFiles::isSymbolicLink,
          ::sync)

  private fun sync(directory: File) {
    val fd = Os.open(directory.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
    try {
      require(OsConstants.S_ISDIR(Os.fstat(fd).st_mode)) { "E_MODULE_LOCK" }
      Os.fsync(fd)
    } finally {
      Os.close(fd)
    }
  }

  fun readScriptBytes(path: String): ByteArray {
    val file = paths.target(path)
    val fd =
        Os.open(
            file.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_CLOEXEC, 0)
    try {
      val before = Os.fstat(fd)
      check(
          OsConstants.S_ISREG(before.st_mode) &&
              before.st_uid == android.os.Process.myUid() &&
              before.st_nlink == 1L &&
              before.st_size in 1..67108864L) {
            "E_DEBUG_SCRIPT_FORMAT"
          }
      val out = java.io.ByteArrayOutputStream()
      val buffer = ByteArray(65536)
      while (true) {
        val n = Os.read(fd, buffer, 0, buffer.size)
        if (n <= 0) break
        check(out.size() + n <= 67108864) { "E_DEBUG_SCRIPT_FORMAT" }
        out.write(buffer, 0, n)
      }
      val after = Os.fstat(fd)
      check(
          before.st_dev == after.st_dev &&
              before.st_ino == after.st_ino &&
              before.st_size == after.st_size &&
              before.st_mtime == after.st_mtime &&
              before.st_ctime == after.st_ctime &&
              out.size().toLong() == before.st_size) {
            "E_DEBUG_SCRIPT_CHANGED"
          }
      return out.toByteArray()
    } finally {
      Os.close(fd)
    }
  }

  fun validateInventory(registry: JSONObject) = paths.assertOwned(registry)

  fun cleanupAndVerify(registry: JSONObject, record: JSONObject) {
    validateInventory(registry)
    paths.cleanup(record)
    paths.verifyAbsent(record)
  }

  fun <T> withModuleAccess(token: String?, work: (() -> Unit) -> T): T =
      withNamedAccess(token, "foundation-modules", work)

  fun <T> withNamedAccess(token: String?, expectedName: String, work: (() -> Unit) -> T): T {
    check(expectedName == "foundation-modules" || expectedName.matches(Regex("rc-[a-f0-9]{60}"))) {
      "E_MODULE_LOCK_OWNER"
    }
    if (token != null)
        return FoundationModuleLockLeaseV3.withExistingNamedLock(context, token, expectedName, work)
    val file = paths.target("locks/$expectedName.lock")
    file.parentFile?.mkdirs()
    paths.target("locks/$expectedName.lock")
    return java.io.RandomAccessFile(file, "rw").use { opened ->
      val until = android.os.SystemClock.elapsedRealtime() + 3000
      var held: java.nio.channels.FileLock? = null
      while (held == null) {
        held =
            try {
              opened.channel.tryLock()
            } catch (_: java.nio.channels.OverlappingFileLockException) {
              null
            }
        if (held == null) {
          check(android.os.SystemClock.elapsedRealtime() < until) { "E_MODULE_LOCK_BUSY" }
          Thread.sleep(10)
        }
      }
      held.use { lock ->
        val thread = Thread.currentThread()
        var active = true
        val assertHeld = {
          check(Thread.currentThread() === thread && active && lock != null && lock.isValid) {
            "E_MODULE_LOCK_REVOKED"
          }
          val a = Os.fstat(opened.fd)
          val b = Os.lstat(file.path)
          check(
              a.st_dev == b.st_dev &&
                  a.st_ino == b.st_ino &&
                  OsConstants.S_ISREG(b.st_mode) &&
                  b.st_nlink == 1L) {
                "E_MODULE_LOCK_REPLACED"
              }
          Unit
        }
        try {
          assertHeld()
          work(assertHeld)
        } finally {
          active = false
        }
      }
    }
  }

  private fun inspect(file: File): JSONObject {
    check(file.isFile && file.length() <= 536870912L) { "E_DEBUG_FILE_SIZE" }
    val digest = MessageDigest.getInstance("SHA-256")
    var size = 0L
    FileInputStream(file).use { stream ->
      val before = Os.fstat(stream.fd)
      val buffer = ByteArray(65536)
      while (true) {
        val n = stream.read(buffer)
        if (n < 0) break
        size += n
        check(size <= 536870912L)
        digest.update(buffer, 0, n)
      }
      val after = Os.fstat(stream.fd)
      val current = Os.lstat(file.path)
      check(
          before.st_dev == after.st_dev &&
              before.st_ino == after.st_ino &&
              before.st_size == after.st_size &&
              current.st_dev == after.st_dev &&
              current.st_ino == after.st_ino &&
              size == after.st_size) {
            "E_DEBUG_FILE_CHANGED"
          }
    }
    return JSONObject()
        .put("size", size)
        .put("sha256", digest.digest().joinToString("") { "%02x".format(it) })
  }

  fun fileOperation(operation: String, input: JSONObject, beforePublish: () -> Unit = {}): Any? {
    val path = if (input.has("path")) input.getString("path") else ""
    return when (operation) {
      "listChildren" -> {
        val directory = paths.target(path)
        if (!directory.exists()) JSONArray()
        else {
          check(directory.isDirectory)
          val children = directory.listFiles() ?: error("E_DEBUG_FILE_IO")
          check(children.size <= 10000)
          JSONArray(
              children.map { child ->
                paths.target("$path/${child.name}")
                JSONObject().put("name", child.name).put("isDirectory", child.isDirectory)
              })
        }
      }
      "mkdir",
      "mkdirExclusive" -> {
        val file = paths.target(path)
        beforePublish()
        if (operation == "mkdirExclusive") {
          file.parentFile?.mkdirs()
          paths.target(path)
          Os.mkdir(file.path, 448)
        }
        check(file.isDirectory || file.mkdirs()) { "E_DEBUG_FILE_IO" }
        paths.target(path)
        sync(file.parentFile!!)
        null
      }
      "readText" -> {
        val file = paths.target(path)
        if (!file.exists()) null
        else {
          check(file.isFile && file.length() <= 1048576)
          val bytes =
              FileInputStream(file).use { stream ->
                check(Os.fstat(stream.fd).st_size <= 1048576)
                stream.readBytes()
              }
          check(bytes.size <= 1048576)
          val decoder =
              Charsets.UTF_8.newDecoder()
                  .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
                  .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT)
          decoder.decode(java.nio.ByteBuffer.wrap(bytes)).toString()
        }
      }
      "fileUrl" -> {
        val file = paths.target(path)
        check(file.isFile)
        android.net.Uri.fromFile(file).toString()
      }
      "inspectFile" -> inspect(paths.target(path))
      "writeTextAtomic" -> {
        val to = paths.target(path)
        val bytes = input.getString("text").toByteArray(Charsets.UTF_8)
        check(bytes.size <= 1048576)
        to.parentFile?.mkdirs()
        paths.target(path)
        val temp = paths.target(path + ".debug3-" + UUID.randomUUID())
        try {
          val fd =
              Os.open(
                  temp.path,
                  OsConstants.O_WRONLY or
                      OsConstants.O_CREAT or
                      OsConstants.O_EXCL or
                      OsConstants.O_NOFOLLOW or
                      OsConstants.O_CLOEXEC,
                  384)
          try {
            FileOutputStream(fd).use {
              it.write(bytes)
              it.fd.sync()
            }
          } finally {
            // FileOutputStream(FileDescriptor) borrows this Os.open descriptor.
            if (fd.valid()) Os.close(fd)
          }
          paths.target(path)
          beforePublish()
          Os.rename(temp.path, to.path)
          sync(to.parentFile!!)
        } finally {
          if (temp.exists()) temp.delete()
        }
        null
      }
      "moveDirectory" -> {
        val from = paths.target(input.getString("source"))
        val to = paths.target(input.getString("target"))
        check(from.isDirectory && !to.exists())
        to.parentFile?.mkdirs()
        paths.target(input.getString("target"))
        beforePublish()
        check(from.renameTo(to))
        sync(from.parentFile!!)
        if (from.parentFile != to.parentFile) sync(to.parentFile!!)
        null
      }
      "removeTree" -> {
        val file = paths.target(path)
        if (file.exists()) {
          if (file.isDirectory)
              file.walkTopDown().forEach {
                paths.target(
                    it.relativeTo(File(context.filesDir, "foundation")).invariantSeparatorsPath)
              }
          beforePublish()
          check(if (file.isDirectory) file.deleteRecursively() else file.isFile && file.delete())
          sync(file.parentFile!!)
        }
        null
      }
      else -> error("E_INVALID_REQUEST")
    }
  }

  fun <T> copyIntoStage(
      stage: String,
      relative: String,
      input: InputStream,
      size: Long,
      hash: String,
      assertHeld: () -> Unit,
      publish: (() -> Unit) -> T
  ): T {
    check(size in 0..536870912L && hash.matches(Regex("[a-f0-9]{64}")))
    val directory = paths.target(stage)
    check(directory.isDirectory)
    val target = paths.target("$stage/$relative")
    check(!target.exists())
    target.parentFile?.mkdirs()
    paths.target("$stage/$relative")
    val temp = paths.target("$stage/incoming-debug3-" + UUID.randomUUID())
    var published = false
    var moved = false
    var committed = false
    val thread = Thread.currentThread()
    var active = true
    var targetIdentity: Pair<Long, Long>? = null
    val digest = MessageDigest.getInstance("SHA-256")
    try {
      val fd =
          Os.open(
              temp.path,
              OsConstants.O_WRONLY or
                  OsConstants.O_CREAT or
                  OsConstants.O_EXCL or
                  OsConstants.O_NOFOLLOW or
                  OsConstants.O_CLOEXEC,
              384)
      var count = 0L
      try {
        FileOutputStream(fd).use { out ->
          val snapshot = Os.fstat(out.fd)
          targetIdentity = snapshot.st_dev to snapshot.st_ino
          val buffer = ByteArray(65536)
          while (true) {
            assertHeld()
            val n = input.read(buffer)
            if (n < 0) break
            count += n
            check(count <= size) { "E_DEBUG_TRANSFER_SIZE" }
            out.write(buffer, 0, n)
            digest.update(buffer, 0, n)
          }
          check(count == size && digest.digest().joinToString("") { "%02x".format(it) } == hash) {
            "E_DEBUG_TRANSFER_HASH"
          }
          out.fd.sync()
        }
      } finally {
        // Keep the actual borrowed FD lifetime bounded on success and all failures.
        if (fd.valid()) Os.close(fd)
      }
      val commit = {
        check(Thread.currentThread() === thread && active && !committed) { "E_DEBUG_STAGE_PUBLISH" }
        assertHeld()
        paths.target("$stage/$relative")
        check(!target.exists())
        FoundationFileTransactions.moveNoReplace(temp.path, target.path)
        moved = true
        val publishedIdentity = Os.lstat(target.path)
        check(
            OsConstants.S_ISREG(publishedIdentity.st_mode) &&
                publishedIdentity.st_uid == android.os.Process.myUid() &&
                publishedIdentity.st_nlink == 1L &&
                targetIdentity == (publishedIdentity.st_dev to publishedIdentity.st_ino)) {
              "E_DEBUG_STAGE_CHANGED"
            }
        committed = true
        sync(target.parentFile!!)
        if (temp.parentFile != target.parentFile) sync(temp.parentFile!!)
        assertHeld()
      }
      val result = publish(commit)
      check(committed) { "E_DEBUG_STAGE_UNPUBLISHED" }
      published = true
      return result
    } finally {
      active = false
      if (!published && moved && target.exists()) {
        check(!FoundationCommitAndroidFiles.isSymbolicLink(target)) { "E_DEBUG_STAGE_CHANGED" }
        val current = Os.lstat(target.path)
        check(targetIdentity == (current.st_dev to current.st_ino)) { "E_DEBUG_STAGE_CHANGED" }
        check(target.delete())
        sync(target.parentFile!!)
      }
      if (!published && moved && temp.parentFile != target.parentFile) sync(temp.parentFile!!)
      if (temp.exists()) {
        check(temp.delete())
        sync(temp.parentFile!!)
      }
    }
  }
}
