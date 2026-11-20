package org.foundation.session.lite

import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.crypto.spec.SecretKeySpec

private fun rejected(work: () -> Unit) {
  var rejected = false
  try { work() } catch (_: Exception) { rejected = true }
  check(rejected) { "Expected stale/closed operation rejection" }
}

fun main(args: Array<String>) {
  val root = File(args[1])
  val store = LiteStore(File(root, "session"), "org.foundation.release.test", {
    SecretKeySpec(ByteArray(32) { 7 }, "AES")
  }, { directory ->
    java.nio.channels.FileChannel.open(directory.toPath(), java.nio.file.StandardOpenOption.READ).use { it.force(true) }
  })
  lateinit var authority: LiteIdentityAuthority
  val owner = LiteOwner(store, "development", listOf(object : LiteCleanupDomain {
    override val name = "authority"
    override fun cleanup(targetIdentity: LiteIdentity) { authority.revokeAndDrain() }
  }))
  authority = LiteIdentityAuthority(owner)
  owner.open()
  val realm = owner.createRealm()
  val port = authority.forRealm(realm)
  val ticket = port.capture()
  val flights = LiteReleaseFlights()
  when (args[0]) {
    "drain" -> {
      val started = CountDownLatch(1)
      val cancelled = CountDownLatch(1)
      val release = CountDownLatch(1)
      val workers = Executors.newFixedThreadPool(2)
      try {
        val task = workers.submit {
          flights.enter(port, ticket) { cancelled.countDown() }.use { flight ->
            flight.checkpoint(); started.countDown(); check(release.await(5, TimeUnit.SECONDS))
            rejected { flight.checkpoint() }
          }
        }
        check(started.await(5, TimeUnit.SECONDS))
        val close = workers.submit { flights.close() }
        check(cancelled.await(5, TimeUnit.SECONDS)); check(!close.isDone)
        release.countDown(); task.get(5, TimeUnit.SECONDS); close.get(5, TimeUnit.SECONDS)
        flights.close()
        rejected { flights.enter(port, ticket) {} }
      } finally { release.countDown(); workers.shutdownNow() }
    }
    "realm" -> {
      val writes = store.writes
      val flight = flights.enter(port, ticket) {}
      owner.createRealm()
      rejected { flight.checkpoint() }
      rejected { flights.enter(port, ticket) {} }
      check(store.writes == writes)
      flight.close(); flights.close()
      val fresh = authority.forRealm(owner.createRealm())
      LiteReleaseFlights().enter(fresh, fresh.capture()) {}.use { it.checkpoint() }
    }
    "identity" -> {
      val active = flights.enter(port, ticket) {}
      val closed = CountDownLatch(1)
      val worker = Thread {
        Thread.sleep(20); rejected { active.checkpoint() }; active.close(); closed.countDown()
      }
      worker.start()
      val previous = ticket.identity
      owner.logout()
      check(closed.await(5, TimeUnit.SECONDS)); worker.join()
      rejected { port.assertCurrent(ticket) }
      val next = authority.forRealm(owner.createRealm())
      val capture = next.capture()
      check(capture.identity.generation == previous.generation + 1)
      flights.close(); flights.close()
      val newFlights = LiteReleaseFlights()
      newFlights.enter(next, capture) {}.use { it.checkpoint() }
      // Retiring old work cannot revoke or erase a new-generation owner.
      flights.close()
      next.assertCurrent(capture)
      newFlights.close()
    }
    else -> error("Unknown mode")
  }
  println("PASS " + args[0])
}
