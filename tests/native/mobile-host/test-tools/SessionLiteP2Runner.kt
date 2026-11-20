package org.foundation.session.lite

import java.io.File
import java.io.IOException
import java.nio.channels.FileChannel
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.util.concurrent.*
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.spec.SecretKeySpec
import okhttp3.OkHttpClient
import org.foundation.http.lite.*
import org.foundation.session.lite.image.*
import org.foundation.storage.lite.*

private val key = SecretKeySpec(ByteArray(32) { it.toByte() }, "AES")

private fun sync(dir: File) {
  FileChannel.open(dir.toPath(), StandardOpenOption.READ).use { it.force(true) }
}

private fun ns(id: LiteIdentity) =
  MessageDigest.getInstance("SHA-256")
    .digest(
      listOf(id.installation, id.environment, id.generation.toString())
        .joinToString("\n")
        .toByteArray()
    )
    .joinToString("") { "%02x".format(it.toInt() and 255) }

private fun requireThat(v: Boolean) {
  check(v)
}

private fun rejects(work: () -> Unit) {
  var rejected = false
  try {
    work()
  } catch (_: Exception) {
    rejected = true
  }
  check(rejected)
}

private class Fixture(
  val root: File,
  val origin: String = "http://127.0.0.1:1",
  client: OkHttpClient = OkHttpClient(),
  extraDomains: List<LiteCleanupDomain> = emptyList(),
) {
  lateinit var owner: LiteOwner
  lateinit var authority: LiteIdentityAuthority
  val storage = LiteStorageDomain(File(root, "storage"), ::sync) { key }
  val network =
    LiteNetworkDomain(File(root, "network"), origin, { it.host == "127.0.0.1" }, client, ::sync)
  var thread: String? = null
  var cleanupCalls = 0
  var failWrite = false
  val runtime =
    LiteRuntime(
      {
        thread = Thread.currentThread().name
        val domains =
          listOf(
            object : LiteCleanupDomain {
              override val name = "authority"

              override fun cleanup(targetIdentity: LiteIdentity) = authority.revokeAndDrain()
            },
            object : LiteCleanupDomain {
              override val name = "network"

              override fun cleanup(targetIdentity: LiteIdentity) {
                network.cleanup(ns(targetIdentity))
                cleanupCalls++
              }
            },
            object : LiteCleanupDomain {
              override val name = "storage"

              override fun cleanup(targetIdentity: LiteIdentity) {
                storage.cleanup(ns(targetIdentity))
                cleanupCalls++
              }
            },
          )
        val store =
          LiteStore(
            File(root, "session"),
            "test",
            LiteKeySource { key },
            LiteDirectorySync { sync(it) },
            LiteCut {
              if (it == "half-temp" && failWrite) throw IOException("fault")
            },
          )
        owner =
          LiteOwner(
            store,
            "development",
            domains + extraDomains,
            LiteCut {
              if (System.getenv("LITE_P2_CUT") == it) {
                println("CUT:" + it)
                System.out.flush()
                while (true) Thread.sleep(1000)
              }
            },
          )
        authority = LiteIdentityAuthority(owner)
        owner
      },
      LiteAuthenticationProvider { request, complete ->
        check(!Thread.currentThread().name.endsWith("-IO"))
        complete(
          LiteAuthenticationResult(
            request.accountIdHint ?: "account",
            LiteCredentials("access", "refresh"),
            9000000000000,
          )
        )
        complete(null) // duplicate callback must not commit twice
      },
    )

  fun open() {
    check(runtime.open().get(10, TimeUnit.SECONDS).status == LiteStatus.READY)
  }

  fun capture(): LiteCapture = runtime.submit { owner.capture(owner.createRealm()) }.get()

  fun login(hint: String = "account") {
    runtime.authenticate(capture(), "login", hint).get()
  }

  fun access(c: LiteCapture) =
    object : LiteStorageAccess {
      override val namespace = ns(c.identity)

      override fun <T> withCurrent(work: () -> T) = authority.withCurrent(c, work)
    }

  fun scope(c: LiteCapture): LiteHttpScope {
    val bearer = authority.credentials(c).accessToken
    return LiteHttpScope(
      ns(c.identity),
      bearer,
      { authority.assertCurrent(c) },
      { authority.enter(c, it) },
    )
  }

  fun logout() {
    check(runtime.submit { owner.logout() }.get(10, TimeUnit.SECONDS).status == LiteStatus.READY)
  }
}

fun main(args: Array<String>) {
  val mode = args[0]
  val root = File(args[1])
  root.mkdirs()
  when (mode) {
    "image" -> {
      val png =
        java.io
          .ByteArrayOutputStream()
          .also {
            javax.imageio.ImageIO.write(
              java.awt.image.BufferedImage(2, 2, java.awt.image.BufferedImage.TYPE_INT_RGB),
              "png",
              it,
            )
          }
          .toByteArray()
      val started = CountDownLatch(1)
      val server =
        com.sun.net.httpserver.HttpServer.create(java.net.InetSocketAddress("127.0.0.1", 0), 0)
      val executor = Executors.newCachedThreadPool()
      server.executor = executor
      val calls = AtomicInteger()
      server.createContext("/") { exchange ->
        calls.incrementAndGet()
        try {
          exchange.sendResponseHeaders(200, 0)
          if (exchange.requestURI.path == "/slow") {
            exchange.responseBody.write(png.take(8).toByteArray())
            exchange.responseBody.flush()
            started.countDown()
            Thread.sleep(15000)
          } else exchange.responseBody.write(png)
        } catch (_: Exception) {} finally {
          exchange.close()
        }
      }
      server.start()
      val origin = "http://127.0.0.1:" + server.address.port
      val imageKey = SecretKeySpec(ByteArray(32) { (it + 47).toByte() }, "AES")
      val image =
        LiteImageDomain(
          File(root, "image"),
          { imageKey },
          ::sync,
          { _, url, _ ->
            val call = OkHttpClient().newCall(okhttp3.Request.Builder().url(url).build())
            val result = CompletableFuture<ByteArray>()
            val drained = CompletableFuture<Unit>()
            Thread {
              try {
                call.execute().use { response -> result.complete(response.body!!.bytes()) }
              } catch (e: Throwable) {
                result.completeExceptionally(e)
              } finally {
                drained.complete(Unit)
              }
            }
              .apply {
                isDaemon = true
                start()
              }
            object : ImageFlight {
              override val bytes = result
              override val drained = drained

              override fun cancel() {
                call.cancel()
              }
            }
          },
          { bytes -> check(javax.imageio.ImageIO.read(bytes.inputStream()) != null) },
        )
      val f = Fixture(root, extraDomains = listOf(image))
      try {
        f.open()
        f.login()
        var c = f.capture()
        var port = f.authority.forRealm(c.realm)
        val privateImage = image.load(port, origin + "/private", false).get(5, TimeUnit.SECONDS)
        check(privateImage.bytes().contentEquals(png))
        privateImage.close()
        val cached = image.load(port, origin + "/private", false).get(5, TimeUnit.SECONDS)
        check(calls.get() == 1)
        val privateFile = File(root, "image/" + image.namespace(c.identity)).listFiles()!!.single()
        check(!privateFile.readBytes().contentEquals(png))
        val sealed = privateFile.readBytes()
        val wrong = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")
        wrong.init(
          javax.crypto.Cipher.DECRYPT_MODE,
          key,
          javax.crypto.spec.GCMParameterSpec(128, sealed.copyOfRange(1, 13)),
        )
        wrong.updateAAD(
          ("foundation.image.lite.v1\n" + image.namespace(c.identity) + "\n" + privateFile.name)
            .toByteArray()
        )
        rejects { wrong.doFinal(sealed.copyOfRange(13, sealed.size)) }

        val publicImage = image.load(port, origin + "/public", true).get(5, TimeUnit.SECONDS)
        check(publicImage.bytes().contentEquals(png))
        publicImage.close()
        f.runtime
          .submit {
            f.authority.revokeAndDrain()
            f.owner.createRealm()
          }
          .get()
        rejects { cached.bytes() }
        c = f.capture()
        port = f.authority.forRealm(c.realm)
        val same = image.load(port, origin + "/private", false).get(5, TimeUnit.SECONDS)
        check(calls.get() == 2)
        same.close()
        val oldIdentity = c.identity
        val slow = image.load(port, origin + "/slow", false)
        check(started.await(5, TimeUnit.SECONDS))
        f.logout()
        rejects { slow.get() }
        check(!File(root, "image/" + image.namespace(oldIdentity)).exists())
        check(File(root, "image/public").listFiles()!!.size == 1)
        c = f.capture()
        port = f.authority.forRealm(c.realm)
        val fresh = image.load(port, origin + "/private", false).get(5, TimeUnit.SECONDS)
        fresh.close()
        image.cleanup(c.identity)
        image.cleanup(c.identity)
        check(File(root, "image/" + image.namespace(c.identity)).listFiles()!!.size == 1)
      } finally {
        image.close()
        server.stop(0)
        executor.shutdownNow()
      }
    }
    "scoped" -> {
      val f = Fixture(root)
      f.open()
      f.login()
      val c = f.capture()
      val access = f.access(c)
      check(f.storage.readDocument(access, "module").version == 0L)
      val wins = AtomicInteger()
      val threads =
        (0 until 12).map {
          Thread {
            if (f.storage.compareAndSet(access, "module", 0, "{\"value\":1}"))
              wins.incrementAndGet()
          }
        }
      threads.forEach { it.start() }
      threads.forEach { it.join() }
      check(wins.get() == 1)
      check(f.storage.readDocument(access, "module").version == 1L)
      rejects { f.storage.set(access, "scope_module", "bypass") }
      f.storage.set(access, "file", "authenticated stream")
      val stream = f.storage.openRead(access, "file") { cancel -> f.authority.enter(c, cancel) }
      check(stream.read() >= 0)
      f.logout()
      rejects { stream.read() }
      rejects { f.storage.compareAndSet(access, "module", 1, "old") }
      val next = f.capture()
      check(f.storage.readDocument(f.access(next), "module").version == 0L)
      check(f.storage.compareAndSet(f.access(next), "module", 0, "new"))
      rejects { f.storage.compareAndSet(access, "module", 1, "late") }
      f.storage.cleanup(ns(next.identity))
      f.storage.cleanup(ns(next.identity))
      check(f.storage.readDocument(f.access(next), "module").data == "new")
    }
    "port" -> {
      var cleanups = 0
      val store = LiteStore(File(root, "port"), "org.foundation.test", { key }, ::sync)
      val owner =
        LiteOwner(
          store,
          "development",
          listOf(
            object : LiteCleanupDomain {
              override val name = "seed"

              override fun cleanup(targetIdentity: LiteIdentity) {}
            }
          ),
        )
      val authority = LiteIdentityAuthority(owner)
      authority.register(
        object : LiteCleanupDomain {
          override val name = "registered"

          override fun cleanup(targetIdentity: LiteIdentity) {
            cleanups++
          }
        }
      )
      check(owner.open().status == LiteStatus.READY && cleanups == 1)
      rejects {
        authority.register(
          object : LiteCleanupDomain {
            override val name = "late"

            override fun cleanup(targetIdentity: LiteIdentity) {}
          }
        )
      }
      val port = authority.forRealm(owner.createRealm())
      val ticket = port.capture()
      check(port.withCurrent(ticket) { 42 } == 42)
      owner.createRealm()
      rejects { port.assertCurrent(ticket) }
      rejects { port.capture() }
    }
    "authority" -> {
      val f = Fixture(root)
      f.open()
      f.login()
      val c = f.capture()
      check(f.authority.credentials(c).accessToken == "access")
      check(f.authority.withCurrent(c) { 42 } == 42)
      val canceled = CountDownLatch(1)
      val close = CountDownLatch(1)
      val lease = f.authority.enter(c) { canceled.countDown() }
      val worker = Thread {
        check(close.await(5, TimeUnit.SECONDS))
        lease.close()
      }
      worker.start()
      val draining = f.runtime.submit { f.authority.revokeAndDrain() }
      check(canceled.await(5, TimeUnit.SECONDS))
      check(!draining.isDone)
      rejects { f.authority.assertCurrent(c) }
      rejects { f.authority.credentials(c) }
      close.countDown()
      draining.get(5, TimeUnit.SECONDS)
      worker.join()
      rejects { f.authority.withCurrent(c) { true } }
    }
    "refresh" -> {
      val f = Fixture(root)
      f.open()
      f.login()
      val c = f.capture()
      val before = f.owner.snapshot()
      f.failWrite = true
      rejects {
        f.runtime.submit { f.owner.refresh(c, LiteCredentials("new", "new"), 9000000000000) }.get()
      }
      check(f.owner.snapshot() == before && f.owner.snapshot().status == LiteStatus.READY)
      check(f.authority.credentials(c).accessToken == "access")
      f.failWrite = false
      f.runtime.submit { f.owner.refresh(c, LiteCredentials("new", "new"), 9000000000000) }.get()
      check(f.authority.credentials(c).accessToken == "new")
    }
    "runtime" -> {
      val constructed = AtomicInteger()
      val gate = CountDownLatch(1)
      val f = Fixture(root)
      val main = Thread.currentThread().name
      val running =
        f.runtime.submit {
          constructed.incrementAndGet()
          check(gate.await(5, TimeUnit.SECONDS))
        }
      val pending = f.runtime.open()
      check(!pending.isDone)
      gate.countDown()
      running.get()
      f.open()
      check(f.thread != main && f.thread!!.endsWith("-IO"))
      f.login()
      check(f.owner.snapshot().identity!!.generation == 1L)
      val old = f.capture()
      f.runtime.submit { f.owner.createRealm() }.get()
      rejects { f.authority.credentials(old) }
      check(f.cleanupCalls == 4) // first start plus one identity change, not reload
    }
    "authentication" -> {
      val f = Fixture(root)
      f.open()
      val none = LiteRuntime({ f.owner }, null)
      none.open().get()
      rejects { none.authenticate(f.capture(), "login").get() }
      val delivered = CountDownLatch(1)
      val complete =
        java.util.concurrent.atomic.AtomicReference<((LiteAuthenticationResult?) -> Unit)>()
      val pending =
        LiteRuntime(
          { f.owner },
          LiteAuthenticationProvider { _, callback ->
            complete.set(callback)
            delivered.countDown()
          },
        )
      pending.open().get()
      val c = f.capture()
      val result = pending.authenticate(c, "login", "late")
      check(delivered.await(5, TimeUnit.SECONDS))
      f.logout()
      complete.get()(
        LiteAuthenticationResult("late", LiteCredentials("secret", "secret"), 9000000000000)
      )
      rejects { result.get(5, TimeUnit.SECONDS) }
      check(f.owner.snapshot().accountId == null && f.owner.snapshot().identity!!.generation == 1L)
    }
    "domains" -> {
      val latch = CountDownLatch(1)
      val cancelLatch = CountDownLatch(1)
      val client =
        OkHttpClient.Builder()
          .addNetworkInterceptor { chain ->
            val response = chain.proceed(chain.request())
            if (chain.request().url.encodedPath == "/slow") latch.countDown()
            if (chain.request().url.encodedPath == "/cancel") cancelLatch.countDown()
            response
          }
          .build()
      val f = Fixture(root, args[2], client)
      f.open()
      f.login()
      var c = f.capture()
      f.storage.set(f.access(c), "private", "sensitive-value")
      check(f.storage.get(f.access(c), "private") == "sensitive-value")
      val lockFile = File(root, "storage/.domain.lock")
      val lockIdentity =
        java.nio.file.Files.readAttributes(
            lockFile.toPath(),
            java.nio.file.attribute.BasicFileAttributes::class.java,
          )
          .fileKey()
      check(
        !File(root, "storage/" + ns(c.identity) + "/private")
          .readBytes()
          .toString(Charsets.UTF_8)
          .contains("sensitive-value")
      )
      val reply = f.network.execute(f.scope(c), args[2] + "/text").get(5, TimeUnit.SECONDS)
      check(reply.body == "Bearer access")
      rejects { f.network.execute(f.scope(c), "http://example.com/text").get() }
      val download = f.network.execute(f.scope(c), args[2] + "/download", download = true).get()
      check(download.handle != null && download.bytes > 0)
      val downloaded=File(root,"network/"+ns(c.identity)+"/"+download.handle)
      check(download.sha256 == java.security.MessageDigest.getInstance("SHA-256").digest(downloaded.readBytes()).joinToString("") { "%02x".format(it.toInt() and 255) })
      val cancelled = f.network.execute(f.scope(c), args[2] + "/cancel", download = true)
      check(cancelLatch.await(5, TimeUnit.SECONDS))
      check(cancelled.cancel(true))
      cancelled.drained.get(5, TimeUnit.SECONDS)
      check(f.owner.isCurrent(c)) // per-request cancel does not revoke the realm
      val transfer = f.network.execute(f.scope(c), args[2] + "/slow", download = true)
      check(latch.await(5, TimeUnit.SECONDS))
      val old = c
      f.logout() // waits for canceled transfer to release its real lease
      rejects { transfer.get() }
      rejects { f.authority.assertCurrent(old) }
      check(!File(root, "storage/" + ns(old.identity)).exists())
      check(!File(root, "network/" + ns(old.identity)).exists())
      f.login("second")
      c = f.capture()
      check(f.storage.get(f.access(c), "private") == null)
      check(f.storage.readDocument(f.access(c), "module").version == 0L)
      f.storage.set(f.access(c), "private", "second-value")
      f.runtime.submit { f.owner.switchEnvironment("staging") }.get()
      check(!File(root, "storage/" + ns(c.identity)).exists())
      c = f.capture()
      f.storage.set(f.access(c), "new", "keep")
      f.storage.cleanup(ns(c.identity))
      f.storage.cleanup(ns(c.identity))
      check(f.storage.get(f.access(c), "new") == "keep")
      check(
        java.nio.file.Files.readAttributes(
            lockFile.toPath(),
            java.nio.file.attribute.BasicFileAttributes::class.java,
          )
          .fileKey() == lockIdentity
      )
      java.io.RandomAccessFile(lockFile, "rw").use { file ->
        file.channel.tryLock().use { check(it != null) }
      }
      f.network.cleanup(ns(c.identity))
      f.network.cleanup(ns(c.identity))
    }
    "seed" -> {
      val f = Fixture(root)
      f.open()
      f.login()
      val c = f.capture()
      f.storage.set(f.access(c), "private", "old-user")
      check(f.storage.compareAndSet(f.access(c), "module", 0, "old-document"))
    }
    "change" -> {
      val f = Fixture(root)
      f.open()
      f.logout()
    }
    "verify" -> {
      val f = Fixture(root)
      f.open()
      check(f.owner.snapshot().accountId == null && f.owner.snapshot().identity!!.generation == 2L)
      check(f.cleanupCalls == 2)
      val c = f.capture()
      check(f.storage.get(f.access(c), "private") == null)
      check(f.storage.readDocument(f.access(c), "module").version == 0L)
    }
  }
  println("PASS:" + mode)
}
