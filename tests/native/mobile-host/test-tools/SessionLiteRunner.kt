package org.foundation.session.lite

import java.io.File
import java.io.IOException
import java.nio.channels.FileChannel
import java.nio.file.StandardOpenOption
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.spec.SecretKeySpec

private val key = SecretKeySpec(ByteArray(32) { (it + 1).toByte() }, "AES")
private val sync = LiteDirectorySync {
  FileChannel.open(it.toPath(), StandardOpenOption.READ).use { c -> c.force(true) }
}

private fun requireThat(v: Boolean, message: String = "assertion") {
  check(v) { message }
}

private inline fun <reified T : Throwable> rejects(work: () -> Unit) {
  try {
    work()
  } catch (e: Throwable) {
    requireThat(e is T, "expected " + T::class.java.name + " got " + e.javaClass.name)
    return
  }
  error("expected rejection " + T::class.java.name)
}

private fun cut(phase: String) {
  if (System.getenv("LITE_CUT") == phase) {
    println("CUT:" + phase)
    System.out.flush()
    // Parent sends SIGKILL, not halt(137) or an exception.
    while (true) Thread.sleep(1000)
  }
}

private fun store(
  root: File,
  source: LiteKeySource = LiteKeySource { key },
  hook: LiteCut = LiteCut { cut(it) },
) = LiteStore(File(root, "foundation-session-lite"), "org.foundation.lite.test", source, sync, hook)

private fun domains(root: File): List<LiteCleanupDomain> =
  listOf("storage", "debug", "image", "network").map { name ->
    object : LiteCleanupDomain {
      override val name = name

      override fun cleanup(targetIdentity: LiteIdentity) {
        File(root, "cleanup.log")
          .appendText(
            name + ":" + targetIdentity.installation + ":" + targetIdentity.generation + "\n"
          )
        cut("during-cleanup:" + name)
        val resources = File(root, "resources/" + name)
        resources.listFiles()?.forEach {
          if (it.name != targetIdentity.generation.toString()) it.deleteRecursively()
        }
      }
    }
  }

private fun owner(root: File, s: LiteStore = store(root)) =
  LiteOwner(s, "production", domains(root), LiteCut { cut(it) })

private val creds = LiteCredentials("access-secret", "refresh-secret")

private fun login(o: LiteOwner, account: String = "account"): LiteSnapshot =
  o.login(o.capture(o.createRealm()), account, creds, 9000000000000)

private fun ready(o: LiteOwner) {
  requireThat(o.open().status == LiteStatus.READY, o.snapshot().toString())
}

private fun output(vararg values: Pair<String, Any?>) {
  println(LiteJson.encode(linkedMapOf(*values)))
}

private fun roundtrip(root: File) {
  val s = store(root)
  val o = owner(root, s)
  ready(o)
  requireThat(o.snapshot().identity!!.generation == 0L)
  requireThat(o.snapshot().accountId == null && s.writes == 2L)
  val count = s.writes
  repeat(10000) { o.snapshot() }
  repeat(100) { o.createRealm() }
  requireThat(s.writes == count && s.decryptions == 0L)
  val r = o.createRealm()
  val capture = o.capture(r)
  val after = login(o)
  requireThat(after.identity!!.generation == 1L)
  rejects<LiteStale> { o.login(capture, "late", creds, 9000000000000) }
  val refresh = o.capture(o.createRealm())
  val g = o.snapshot().identity!!.generation
  o.refresh(refresh, LiteCredentials("updated", "new-refresh"), 9000000000001)
  requireThat(o.snapshot().identity!!.generation == g)
  login(o)
  requireThat(o.snapshot().identity!!.generation == 2L, "same account login")
  val loadedStore = store(root)
  val loaded = owner(root, loadedStore)
  ready(loaded)
  requireThat(loaded.snapshot().accountId == "account")
  repeat(10) { loaded.open() }
  requireThat(loadedStore.decryptions == 1L && loadedStore.writes == 0L)
  requireThat(!loaded.snapshot().toString().contains("updated"))
  val current = loaded.createRealm()
  loaded.createRealm()
  rejects<LiteStale> { loaded.capture(current) }
  loaded.switchEnvironment("staging")
  requireThat(loaded.snapshot().accountId == null && loaded.snapshot().identity!!.generation == 3L)
  val id = loaded.snapshot().identity!!.installation
  loaded.installationReset()
  requireThat(
    loaded.snapshot().identity!!.installation != id && loaded.snapshot().identity!!.generation == 4L
  )
  loaded.logout()
  requireThat(loaded.snapshot().identity!!.generation == 5L)
  output("ok" to "roundtrip", "decryptions" to loadedStore.decryptions)
}

private fun codec() {
  val state =
    LiteFormat.fresh("production").copy(accountId = "a", credentials = creds, expiresAt = 500)
  rejects<LiteCorrupt> { LiteFormat.plain(state.copy(accountId = "x" + 0xd800.toChar())) }
  val bytes = LiteFormat.seal(state, "app", key)
  requireThat(LiteFormat.open(bytes, "app", key) == state)
  requireThat(!bytes.contentEquals(LiteFormat.seal(state, "app", key)), "random nonce")
  rejects<LiteCorrupt> { LiteFormat.open(bytes, "other-app", key) }
  rejects<LiteCorrupt> { LiteFormat.open(bytes, "app", SecretKeySpec(ByteArray(32), "AES")) }
  val raw = LiteJson.parse(bytes)
  for (field in listOf("nonce", "tag", "ciphertext")) {
    val b = LiteBase64.decode(raw[field] as String)
    b[0] = (b[0].toInt() xor 1).toByte()
    val altered = raw + mapOf(field to LiteBase64.encodeToString(b))
    rejects<LiteCorrupt> { LiteFormat.open(LiteJson.encode(altered).toByteArray(), "app", key) }
  }
  val differentInstallation =
    (raw["installation"] as String).let { (if (it[0] == 'a') "b" else "a") + it.substring(1) }
  rejects<LiteCorrupt> {
    LiteFormat.open(
      LiteJson.encode(raw + mapOf("installation" to differentInstallation)).toByteArray(),
      "app",
      key,
    )
  }
  for (altered in listOf(raw + mapOf("format" to 99), raw + mapOf("extra" to 1))) {
    rejects<LiteCorrupt> { LiteFormat.open(LiteJson.encode(altered).toByteArray(), "app", key) }
  }
  rejects<LiteCorrupt> {
    LiteFormat.open(
      String(bytes).replace("\"format\":1", "\"format\":1,\"format\":1").toByteArray(),
      "app",
      key,
    )
  }
  val plain = String(LiteFormat.plain(state))
  val cases =
    listOf(
      plain.replace("\"schema\":4", "\"schema\":99"),
      plain.replace("\"schema\":4", "\"schema\":4,\"schema\":4"),
      plain.replace("\"schema\":4", "\"schema\":4,\"sch\\u0065ma\":4"),
      plain.replace("\"generation\":0", "\"generation\":NaN"),
      plain.replace("\"generation\":0", "\"generation\":1e999"),
      plain.replace("\"generation\":0", "\"generation\":-1"),
      plain.replace("\"generation\":0", "\"generation\":9007199254740992"),
      plain.replace("\"schema\":4", "\"extra\":null,\"schema\":4"),
      plain.replace("\"accountId\":\"a\"", "\"accountId\":null"),
      plain.replace("\"expiresAt\":500", "\"expiresAt\":null"),
      plain.replace("\"access-secret\"", "\"" + "x".repeat(16385) + "\""),
      plain.replace("\"accountId\":\"a\"", "\"accountId\":\"\\ud800\""),
      plain + "x",
    )
  for (s in cases) rejects<LiteCorrupt> { LiteFormat.decodePlain(s.toByteArray()) }
  rejects<LiteCorrupt> { LiteJson.parse(ByteArray(262145)) }
  rejects<LiteCorrupt> { LiteFormat.decodePlain(ByteArray(131073)) }
  rejects<LiteCorrupt> { LiteJson.parse(byteArrayOf(0xc3.toByte(), 0x28)) }
  output("ok" to "codec", "negativeCases" to (cases.size + 9))
}

private fun first(root: File) {
  File(root, "legacy.enc").writeText("forged V2 not JSON")
  val legacy = File(root, "foundation-session-lite/legacy-v3.enc")
  legacy.parentFile.mkdirs()
  legacy.writeText("{not valid legacy data")

  val o = owner(root)
  ready(o)
  requireThat(o.snapshot().identity!!.generation == 0L && o.snapshot().accountId == null)
  requireThat(File(root, "legacy.enc").readText() == "forged V2 not JSON")
  requireThat(legacy.readText() == "{not valid legacy data")
  requireThat(File(root, "cleanup.log").readLines().size == 4)
  val state = store(root).load()!!
  requireThat(state.pendingCleanup == null)
  output("ok" to "first")
}

private fun blocked(root: File) {
  val o = owner(root)
  ready(o)
  login(o)
  val formal = File(root, "foundation-session-lite/state.enc")
  val before = formal.readBytes()
  val temp = File(formal.parentFile, "state.enc.00000000-0000-0000-0000-000000000000.tmp")
  temp.writeText("leave alone while locked")
  var unavailable = true
  val s =
    store(
      root,
      LiteKeySource {
        if (unavailable) throw LiteUnavailable()
        key
      },
    )
  val b = owner(root, s)
  requireThat(b.open().status == LiteStatus.BLOCKED)
  requireThat(formal.readBytes().contentEquals(before) && temp.exists())
  unavailable = false
  ready(b)
  requireThat(b.snapshot().accountId == "account" && !temp.exists())
  formal.writeText("bad authentication data")
  val wrong = owner(root, store(root, LiteKeySource { SecretKeySpec(ByteArray(32) { 99 }, "AES") }))
  ready(wrong)
  requireThat(wrong.snapshot().accountId == null)
  val ioRoot = File(root, "io-error")
  ioRoot.mkdirs()
  File(ioRoot, "foundation-session-lite").writeText("directory was replaced")
  val ioOwner = owner(ioRoot)
  requireThat(ioOwner.open().status == LiteStatus.BLOCKED)
  requireThat(File(ioRoot, "foundation-session-lite").readText() == "directory was replaced")
  val c = owner(root)
  ready(c)
  requireThat(
    c.snapshot().accountId == null &&
      c.snapshot().identity!!.installation != o.snapshot().identity!!.installation
  )
  requireThat(File(root, "cleanup.log").readLines().size == 16)
  output("ok" to "blocked")
}

private fun failures(root: File) {
  val o = owner(root)
  ready(o)
  login(o)
  val old = File(root, "foundation-session-lite/state.enc").readBytes()
  val s = store(root, hook = LiteCut { if (it == "half-temp") throw IOException("injected IO") })
  val failing = owner(root, s)
  ready(failing)
  val result = login(failing, "new")
  requireThat(result.status == LiteStatus.BLOCKED)
  requireThat(File(root, "foundation-session-lite/state.enc").readBytes().contentEquals(old))
  requireThat(s.directory.listFiles()!!.none { it.name.endsWith(".tmp") })
  ready(failing)
  requireThat(failing.snapshot().accountId == "account")
  var unknown = true
  val uncertain =
    owner(
      root,
      store(
        root,
        hook =
          LiteCut {
            if (it == "rename" && unknown) {
              unknown = false
              throw IOException("unknown durable")
            }
          },
      ),
    )
  ready(uncertain)
  requireThat(login(uncertain, "new").status == LiteStatus.BLOCKED)
  requireThat(uncertain.snapshot().accountId == null)
  ready(uncertain)
  requireThat(uncertain.snapshot().accountId == "new")
  var syncFault = true
  val syncStore =
    LiteStore(
      File(root, "foundation-session-lite"),
      "org.foundation.lite.test",
      LiteKeySource { key },
      LiteDirectorySync {
        if (syncFault) throw IOException("directory fsync")
        sync.sync(it)
      },
    )
  val syncOwner = owner(root, syncStore)
  ready(syncOwner)
  val captured = syncOwner.capture(syncOwner.createRealm())
  requireThat(syncOwner.refresh(captured, creds, 9000000000000).status == LiteStatus.BLOCKED)
  requireThat(
    syncOwner.open().status == LiteStatus.BLOCKED,
    "unconfirmed directory fsync must not reopen admission",
  )
  syncFault = false
  ready(syncOwner)
  val domains =
    listOf(
      object : LiteCleanupDomain {
        override val name = "fail"

        override fun cleanup(targetIdentity: LiteIdentity) {
          throw IOException("cleanup failure")
        }
      }
    )
  val cleanup = LiteOwner(store(root), "production", domains)
  ready(cleanup)
  requireThat(cleanup.logout().status == LiteStatus.BLOCKED)
  requireThat(store(root).load()!!.pendingCleanup != null)
  ready(owner(root))
  output("ok" to "failures")
}

private fun concurrency(root: File) {
  val active = AtomicInteger()
  val maximum = AtomicInteger()
  val domains =
    listOf(
      object : LiteCleanupDomain {
        override val name = "serial"

        override fun cleanup(targetIdentity: LiteIdentity) {
          val n = active.incrementAndGet()
          maximum.updateAndGet { maxOf(it, n) }
          Thread.sleep(2)
          active.decrementAndGet()
        }
      }
    )
  val o = LiteOwner(store(root), "production", domains)
  ready(o)
  val failures = java.util.Collections.synchronizedList(mutableListOf<Throwable>())
  val threads =
    (1..8).map { worker ->
      Thread {
        try {
          repeat(5) {
            if (worker % 2 == 0) o.logout()
            else {
              var committed = false
              repeat(1000) {
                if (!committed)
                  try {
                    login(o, "account-" + worker)
                    committed = true
                  } catch (_: LiteStale) {}
              }
              requireThat(committed, "login starved")
            }
          }
        } catch (e: Throwable) {
          failures.add(e)
        }
      }
    }
  threads.forEach { it.start() }
  threads.forEach { it.join() }
  requireThat(failures.isEmpty() && maximum.get() == 1)
  requireThat(o.snapshot().identity!!.generation == 40L)
  val disk = store(root).load()!!
  requireThat(disk.identity == o.snapshot().identity && disk.accountId == o.snapshot().accountId)
  val captured = o.capture(o.createRealm())
  val network = CountDownLatch(1)
  val go = CountDownLatch(1)
  val t = Thread {
    try {
      network.countDown()
      requireThat(go.await(2, TimeUnit.SECONDS))
      rejects<LiteStale> { o.login(captured, "late", creds, 500) }
    } catch (e: Throwable) {
      failures.add(e)
    }
  }
  t.start()
  requireThat(network.await(2, TimeUnit.SECONDS))
  o.logout()
  go.countDown()
  t.join()
  requireThat(failures.isEmpty(), "async auth result was not rejected")
  output("ok" to "concurrency", "generation" to o.snapshot().identity!!.generation)
}

private fun verify(root: File) {
  // Snapshot remains non-business while any pending cleanup is executing.
  val seen = mutableListOf<LiteStatus>()
  lateinit var o: LiteOwner
  val ds =
    domains(root).map { d ->
      object : LiteCleanupDomain {
        override val name = d.name

        override fun cleanup(targetIdentity: LiteIdentity) {
          seen.add(o.snapshot().status)
          d.cleanup(targetIdentity)
        }
      }
    }
  o = LiteOwner(store(root), "production", ds)
  ready(o)
  requireThat(seen.all { it == LiteStatus.CLEANING })
  requireThat(File(root, "foundation-session-lite").listFiles()!!.none { it.name.endsWith(".tmp") })
  val s = store(root).load()!!
  requireThat(s.pendingCleanup == null)
  output(
    "ok" to "verify",
    "generation" to s.identity.generation,
    "account" to s.accountId,
    "cleanupCalls" to seen.size,
    "tokenVersion" to if (s.credentials?.accessToken == "changed") "new" else "old",
  )
}

private fun perf(root: File) {
  val start = System.nanoTime()
  val s = store(root)
  val o = owner(root, s)
  ready(o)
  val cold = (System.nanoTime() - start) / 1000000.0
  val readsStart = System.nanoTime()
  repeat(10000) { o.snapshot() }
  val reads = (System.nanoTime() - readsStart) / 1000000.0
  val capture = o.capture(o.createRealm())
  val large = LiteCredentials("界".repeat(16384), "界".repeat(16384))
  val writesStart = System.nanoTime()
  repeat(10) { o.refresh(capture, large, 9000000000000 + it) }
  val writes = (System.nanoTime() - writesStart) / 1000000.0
  val total = (System.nanoTime() - start) / 1000000.0
  println("PERF " + listOf(cold, reads, writes, total).joinToString(","))
  requireThat(s.decryptions == 1L && s.writes == 10L)
  requireThat(
    cold <= 150 && reads <= 100 && writes <= 1000 && total <= 1500,
    "performance threshold exceeded",
  )
}

fun main(args: Array<String>) {
  val mode = args[0]
  val root = File(args.getOrElse(1) { "" })
  if (mode != "codec") root.mkdirs()
  when (mode) {
    "codec" -> codec()
    "roundtrip" -> roundtrip(root)
    "first" -> first(root)
    "blocked" -> blocked(root)
    "failures" -> failures(root)
    "concurrency" -> concurrency(root)
    "verify" -> verify(root)
    "seed" -> {
      val o = owner(root)
      ready(o)
      login(o)
      output("ok" to "seed")
    }
    "write" -> {
      val s = store(root)
      val state = s.load()!!
      s.write(state.copy(credentials = LiteCredentials("changed", "refresh-secret")))
      output("ok" to "write")
    }
    "identity" -> {
      val o = owner(root)
      ready(o)
      o.logout()
      output("ok" to "identity")
    }
    "seed-perf" -> {
      val o = owner(root)
      ready(o)
      o.login(
        o.capture(o.createRealm()),
        "account",
        LiteCredentials("界".repeat(16384), "界".repeat(16384)),
        9000000000000,
      )
      val plain = LiteFormat.plain(store(root).load()!!)
      requireThat(plain.size in 98000..131072)
      output("ok" to "seed-perf", "plainBytes" to plain.size)
    }
    "perf" -> perf(root)
    else -> error("unknown mode")
  }
}
