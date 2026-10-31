package org.foundation.appinfo

import com.facebook.react.bridge.*
import java.io.File
import java.io.RandomAccessFile
import java.nio.file.Files
import java.util.TimeZone

private fun call(
    module: FoundationAppInfoModule,
    input: ReadableMap = ReadableMap(mapOf("protocolVersion" to 1))
): TestPromise =
    TestPromise().also {
      module.getInfo(input, it)
      check(it.settlements == 1)
    }

private fun info(module: FoundationAppInfoModule): Map<String, Any?> {
  val p = call(module)
  check(p.code == null) { "Unexpected ${p.code}" }
  return (p.value as WritableMap).data
}

private fun denied(
    module: FoundationAppInfoModule,
    code: String = "E_APP_INFO",
    input: ReadableMap = ReadableMap(mapOf("protocolVersion" to 1))
) {
  val p = call(module, input)
  check(p.code == code)
  check(
      p.message ==
          if (code == "E_UNSUPPORTED") "App info protocol unsupported"
          else "Native app info unavailable")
}

fun main(args: Array<String>) {
  val mode = args[0]
  val base = File(args[1]).apply { mkdirs() }
  val context = ReactApplicationContext(base)
  val module = FoundationAppInfoModule(context)
  val root = File(context.noBackupFilesDir, "foundation-app-info")
  TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
  fun id() = info(module)["installationId"] as String
  when (mode) {
    "output" -> {
      val r = info(module)
      check(module.getName() == "FoundationAppInfo")
      check(
          r.keys ==
              setOf(
                  "schemaVersion",
                  "appId",
                  "hostVersion",
                  "buildId",
                  "platform",
                  "systemVersion",
                  "apiVersion",
                  "language",
                  "timeZone",
                  "installationId",
                  "screen"))
      check(r["schemaVersion"] == 1)
      check(r["appId"] == context.packageName)
      check(r["hostVersion"] == "2.3.4")
      check(r["buildId"] == "7000000000")
      check(r["platform"] == "android")
      check(r["systemVersion"] == "modeled-android")
      check(r["apiVersion"] == "34")
      check(r["language"] == "zh-Hans-CN")
      check(r["timeZone"] == "UTC")
      check(r["screen"] == mapOf("width" to 540.0, "height" to 960.0, "scale" to 2.0))
    }
    "legacy-build-id" -> {
      android.os.Build.VERSION.SDK_INT = 27
      check(info(module)["buildId"] == "7")
    }
    "create-persist" -> {
      val first = id()
      check(first.matches(Regex("[a-f0-9]{32}")))
      check(File(root, "installation.id").readText(Charsets.US_ASCII) == first)
      check(File(root, "identity.lock").isFile)
      check(root.listFiles()!!.map { it.name }.toSet() == setOf("installation.id", "identity.lock"))
      check(!File(context.filesDir, "foundation-app-info").exists())
      check(id() == first)
      check(info(FoundationAppInfoModule(ReactApplicationContext(base)))["installationId"] == first)
      check(android.system.Os.renames == 1)
      check(android.system.Os.syncs == 1)
    }
    "existing" -> {
      root.mkdirs()
      val expected = "ab".repeat(16)
      File(root, "installation.id").writeText(expected, Charsets.US_ASCII)
      check(id() == expected)
      check(android.system.Os.renames == 0)
      check(android.system.Os.syncs == 0)
    }
    "protocol" -> {
      for (raw in
          listOf(
              emptyMap(),
              mapOf("protocolVersion" to 2),
              mapOf("protocolVersion" to "1"),
              mapOf("protocolVersion" to null),
              mapOf("protocolVersion" to 1, "extra" to true),
              mapOf("protocolVersion" to Double.NaN))) denied(
          module, "E_UNSUPPORTED", ReadableMap(raw))
      check(!root.exists())
    }
    "input-exception" -> {
      denied(
          module,
          input =
              object : ReadableMap(emptyMap()) {
                override fun toHashMap(): HashMap<String, Any?> =
                    throw IllegalStateException("modeled bridge access")
              })
      check(!root.exists())
    }
    "metadata-errors" -> {
      context.packageManager.fail = true
      denied(module)
      context.packageManager.fail = false
      for (version in listOf<String?>(null, "", " ")) {
        context.packageManager.info.versionName = version
        denied(module)
      }
      check(!root.exists())
    }
    "invalid-id" -> {
      root.mkdirs()
      for (value in
          listOf(
              "a".repeat(31),
              "a".repeat(33),
              "A".repeat(32),
              "g".repeat(32),
              "\u0000".repeat(32),
              "a".repeat(31) + "\n")) {
        val file = File(root, "installation.id")
        file.writeText(value, Charsets.US_ASCII)
        val before = file.readBytes()
        denied(module)
        check(file.readBytes().contentEquals(before))
        check(android.system.Os.renames == 0)
      }
    }
    "id-fifo" -> {
      root.mkdirs()
      val fifo = File(root, "installation.id")
      check(ProcessBuilder("/usr/bin/mkfifo", fifo.path).start().waitFor() == 0)
      val start = System.nanoTime()
      denied(module)
      check((System.nanoTime() - start) / 1000000 < 1000)
      check(!fifo.isFile)
    }
    "id-directory" -> {
      root.mkdirs()
      File(root, "installation.id").mkdir()
      denied(module)
    }
    "symlink-root" -> {
      val other = File(base, "other").apply { mkdirs() }
      Files.createSymbolicLink(root.toPath(), other.toPath())
      denied(module)
      check(other.listFiles()!!.isEmpty())
    }
    "symlink-lock" -> {
      root.mkdirs()
      val other = File(base, "outside").apply { writeText("safe") }
      Files.createSymbolicLink(File(root, "identity.lock").toPath(), other.toPath())
      denied(module)
      check(other.readText() == "safe")
      check(!File(root, "installation.id").exists())
    }
    "symlink-id" -> {
      root.mkdirs()
      val other = File(base, "outside").apply { writeText("ab".repeat(16)) }
      Files.createSymbolicLink(File(root, "installation.id").toPath(), other.toPath())
      denied(module)
      check(other.readText() == "ab".repeat(16))
    }
    "root-file" -> {
      root.writeText("not-directory")
      denied(module)
      check(root.readText() == "not-directory")
    }
    "rename-error" -> {
      android.system.Os.failRename = true
      denied(module)
      check(!File(root, "installation.id").exists())
      check(root.listFiles()!!.none { it.name.endsWith(".part") })
      android.system.Os.failRename = false
      check(id().matches(Regex("[a-f0-9]{32}")))
    }
    "sync-error" -> {
      android.system.Os.failSync = true
      denied(module)
      val committed = File(root, "installation.id").readText()
      check(committed.matches(Regex("[a-f0-9]{32}")))
      check(root.listFiles()!!.none { it.name.endsWith(".part") })
      android.system.Os.failSync = false
      check(id() == committed)
      check(android.system.Os.renames == 1)
    }
    "lock-timeout" -> {
      root.mkdirs()
      RandomAccessFile(File(root, "identity.lock"), "rw").use { file ->
        file.channel.lock().use {
          val start = System.nanoTime()
          denied(module)
          val elapsed = (System.nanoTime() - start) / 1000000
          check(elapsed >= 2900 && elapsed < 6000) { "Deadline $elapsed" }
          check(!File(root, "installation.id").exists())
        }
      }
      check(id().matches(Regex("[a-f0-9]{32}")))
    }
    "cross-process" -> {
      root.mkdirs()
      val children =
          (1..6).map {
            ProcessBuilder(
                    File(System.getProperty("java.home"), "bin/java").path,
                    "-cp",
                    System.getProperty("java.class.path"),
                    "org.foundation.appinfo.AndroidAppInfoContractKt",
                    "child-id",
                    base.path)
                .redirectErrorStream(true)
                .start()
          }
      val ids = children.map { p ->
        val text = p.inputStream.bufferedReader().readText().trim()
        check(p.waitFor() == 0) { text }
        check(text.matches(Regex("[a-f0-9]{32}"))) { text }
        text
      }
      check(ids.toSet().size == 1)
      check(id() == ids[0])
      check(root.listFiles()!!.none { it.name.endsWith(".part") })
    }
    "child-id" -> {
      println(id())
      return
    }
    "package" -> {
      val pkg = FoundationAppInfoPackage()
      val modules = pkg.createNativeModules(context)
      check(modules.size == 1)
      check(pkg.createViewManagers(context).isEmpty())
      check(info(modules[0] as FoundationAppInfoModule)["installationId"] == id())
    }
    "runtime-descriptor",
    "runtime-missing",
    "runtime-protocol",
    "runtime-invalid" -> {
      val descriptor =
          org.json
              .JSONObject()
              .put("schemaVersion", 1)
              .put("platform", "android")
              .put("engineId", "hermes")
              .put("bundleFormat", "repack-federation-js")
              .put("runtimeId", "android:sha256:" + "a".repeat(64))
              .put("basePackageFingerprint", "b".repeat(64))
              .put("profile", "production")
              .put("runtimeScope", "build-inputs")
      val file = File(context.assets.directory, "native-runtime-compatibility.json")
      fun runtime(input: ReadableMap = ReadableMap(mapOf("protocolVersion" to 1))) =
          TestPromise().also {
            module.getRuntimeCompatibility(input, it)
            check(it.settlements == 1)
            check(!root.exists()) { "Runtime reader minted installation identity" }
          }
      when (mode) {
        "runtime-descriptor" -> {
          file.writeText(descriptor.toString())
          val p = runtime()
          check(p.code == null)
          check((p.value as WritableMap).data == descriptor.toMap())
          check(file.readText() == descriptor.toString())
        }
        "runtime-missing" -> {
          check(runtime().code == "E_RUNTIME_IDENTITY_UNAVAILABLE")
          check(!file.exists())
        }
        "runtime-protocol" -> {
          for (raw in
              listOf(
                  emptyMap(),
                  mapOf("protocolVersion" to true),
                  mapOf("protocolVersion" to 2),
                  mapOf("protocolVersion" to 1, "extra" to 1))) check(
              runtime(ReadableMap(raw)).code == "E_UNSUPPORTED")
        }
        "runtime-invalid" -> {
          for ((key, value) in
              listOf(
                  "schemaVersion" to true,
                  "platform" to "ios",
                  "runtimeId" to ("android:sha256:" + "a".repeat(64) + "\n"),
                  "basePackageFingerprint" to "b".repeat(63),
                  "engineId" to "bad\nengine",
                  "bundleFormat" to "",
                  "profile" to "debug",
                  "runtimeScope" to "abi",
                  "extra" to true)) {
            val bad = org.json.JSONObject(descriptor.toString()).put(key, value).toString()
            file.writeText(bad)
            check(runtime().code == "E_RUNTIME_IDENTITY_UNAVAILABLE") { key }
            check(file.readText() == bad)
          }
          for (bad in
              listOf(
                  descriptor
                      .toString()
                      .replace("\"schemaVersion\":1", "\"schemaVersion\":1,\"schemaVersion\":1"),
                  "x".repeat(16385),
                  "[]")) {
            file.writeText(bad)
            check(runtime().code == "E_RUNTIME_IDENTITY_UNAVAILABLE")
            check(file.readText() == bad)
          }
        }
      }
    }
    else -> error(mode)
  }
  println("PASS $mode")
}
