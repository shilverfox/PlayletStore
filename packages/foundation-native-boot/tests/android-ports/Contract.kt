package org.foundation.boot

import android.content.Context
import org.json.JSONObject
import java.util.concurrent.CountDownLatch

private fun rejects(work: () -> Unit) {
  try { work() } catch (_: IllegalStateException) { return }
  error("required rejection missing")
}

fun main(args: Array<String>) {
  val context = Context()
  var checks = 0
  var binaries = 0
  var snapshots = 0
  val snapshot = JSONObject()
  val configuration = BootHostConfiguration(
    preflight = { actual -> check(actual === context); checks++ },
    binaryIdentity = { actual -> check(actual === context); binaries++; "host:1:2" },
    snapshotObserver = { actual -> check(actual === snapshot); snapshots++ },
  )
  when (args.single()) {
    "missing-preflight", "missing-binary", "missing-snapshot" -> {
      rejects {
        when (args.single()) {
          "missing-preflight" -> FoundationBootHost.preflight(context)
          "missing-binary" -> FoundationBootHost.binaryIdentity(context)
          else -> FoundationBootHost.snapshotChanged(snapshot)
        }
      }
      rejects { FoundationBootHost.configure(configuration) }
      check(checks == 0 && binaries == 0 && snapshots == 0)
    }
    "same-object-and-original-host-callbacks" -> {
      FoundationBootHost.configure(configuration)
      FoundationBootHost.configure(configuration)
      rejects { FoundationBootHost.configure(BootHostConfiguration({ error("wrong policy") }, { "wrong" })) }
      repeat(3) { FoundationBootHost.preflight(context) }
      check(FoundationBootHost.binaryIdentity(context) == "host:1:2")
      FoundationBootHost.snapshotChanged(snapshot)
      check(checks == 3 && binaries == 1 && snapshots == 1)
      FoundationBootHost.configure(configuration)
    }
    "concurrent-replacement-does-not-change-inflight-policy" -> {
      val entered = CountDownLatch(1)
      val replaced = CountDownLatch(1)
      val errors = java.util.concurrent.atomic.AtomicReference<Throwable?>()
      val actual = BootHostConfiguration(
        preflight = { entered.countDown(); replaced.await(); checks++ },
        binaryIdentity = { "original" },
      )
      FoundationBootHost.configure(actual)
      val thread = Thread {
        try {
          entered.await()
          rejects { FoundationBootHost.configure(configuration) }
        } catch (error: Throwable) { errors.set(error) }
        finally { replaced.countDown() }
      }
      thread.start()
      FoundationBootHost.preflight(context)
      thread.join()
      errors.get()?.let { throw it }
      check(checks == 1 && FoundationBootHost.binaryIdentity(context) == "original")
    }
    else -> error("unknown scenario")
  }
  println("PASS " + args.single())
}
