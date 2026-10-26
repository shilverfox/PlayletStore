package org.example.moduleport
import android.content.Context
import java.nio.file.Files
import java.nio.file.Path
import java.io.RandomAccessFile
import java.nio.channels.OverlappingFileLockException

fun main(args: Array<String>) {
  val temp = Files.createTempDirectory("foundation-module-port-")
  fun blocked(work: () -> Unit) { check(runCatching(work).isFailure) { "Unsafe fixture unexpectedly accepted" } }
  fun directory(parent: Path, name: String) = parent.resolve(name).also { Files.createDirectory(it) }
  try {
    val native = directory(temp, "native")
    val files = directory(native, "files")
    val secure = directory(native, "no_backup")
    val alias = temp.resolve("os-alias"); Files.createSymbolicLink(alias, native)
    val context = Context(alias.resolve("files").toFile(), alias.resolve("no_backup").toFile())
    val port = FoundationModuleStoragePort()
    val scenario = args[0]
    when (scenario) {
      "os-alias" -> {
        check(context.filesDir.canonicalFile != context.filesDir.absoluteFile)
        check(port.withExclusiveLock(context) { port.validateEmptyLegacyInventory(context); "real" } == "real")
        check(Files.isRegularFile(files.resolve("foundation/locks/foundation-modules.lock")))
      }
      "root-symlink", "locks-symlink", "inventory-symlink", "secure-symlink", "base-final-symlink" -> {
        val outside = directory(temp, "outside")
        when (scenario) {
          "root-symlink" -> Files.createSymbolicLink(files.resolve("foundation"), outside)
          "locks-symlink" -> Files.createSymbolicLink(directory(files, "foundation").resolve("locks"), outside)
          "inventory-symlink" -> Files.createSymbolicLink(directory(files, "foundation").resolve("staging"), outside)
          "secure-symlink" -> Files.createSymbolicLink(secure.resolve("foundation-secure"), outside)
          else -> { Files.move(files, native.resolve("original-files")); Files.createSymbolicLink(files, outside) }
        }
        var entered = false
        blocked { port.withExclusiveLock(context) { port.validateEmptyLegacyInventory(context); entered = true } }
        check(!entered)
        check(Files.list(outside).use { it.count() } == 0L) { "Symlink target mutated" }
      }
      "root-replaced", "locks-replaced", "base-replaced", "alias-retargeted", "lock-replaced" -> {
        blocked { port.withExclusiveLock(context) {
          when (scenario) {
            "root-replaced" -> { Files.move(files.resolve("foundation"), files.resolve("old-foundation")); directory(files, "foundation") }
            "locks-replaced" -> { Files.move(files.resolve("foundation/locks"), files.resolve("old-locks")); directory(files.resolve("foundation"), "locks") }
            "base-replaced" -> { Files.move(files, native.resolve("old-files")); directory(native, "files") }
            "alias-retargeted" -> { val alternate = directory(temp, "alternate"); directory(alternate, "files"); directory(alternate, "no_backup"); Files.delete(alias); Files.createSymbolicLink(alias, alternate) }
            else -> { val lock = files.resolve("foundation/locks/foundation-modules.lock"); Files.move(lock, lock.resolveSibling("old.lock")); Files.writeString(lock, "replacement") }
          }
          "Must not publish success"
        } }
      }
      "nonempty-inventory", "inventory-file" -> {
        val root = directory(files, "foundation")
        if (scenario == "inventory-file") Files.writeString(root.resolve("staging"), "retained")
        else Files.writeString(directory(root, "staging").resolve("retained"), "retained")
        blocked { port.withExclusiveLock(context) { port.validateEmptyLegacyInventory(context) } }
        check(Files.readString(if (scenario == "inventory-file") root.resolve("staging") else root.resolve("staging/retained")) == "retained")
      }
      "real-lock-and-release" -> {
        val failure = IllegalStateException("original work failure")
        val caught = runCatching { port.withExclusiveLock(context) {
          RandomAccessFile(files.resolve("foundation/locks/foundation-modules.lock").toFile(), "rw").use { opened ->
            check(runCatching { opened.channel.tryLock() }.exceptionOrNull() is OverlappingFileLockException)
          }
          throw failure
        } }.exceptionOrNull()
        check(caught === failure)
        check(port.withExclusiveLock(context) { "released" } == "released")
      }
      else -> error("Unknown fixture scenario")
    }
    println("PASS actual generated Kotlin ModuleStorage adapter: $scenario; host POSIX metadata/FD + real JVM FileChannel lock, no Android OS claim")
  } finally { temp.toFile().deleteRecursively() }
}
