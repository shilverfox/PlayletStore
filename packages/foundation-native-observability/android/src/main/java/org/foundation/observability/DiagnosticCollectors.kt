package org.foundation.observability

/** Failure in diagnostic persistence must never swallow the application's original handler. */
internal class PreservingExceptionHandler(
    private val previous: Thread.UncaughtExceptionHandler,
    private val collect: (Throwable) -> Unit,
) : Thread.UncaughtExceptionHandler {
  override fun uncaughtException(thread: Thread, failure: Throwable) {
    try {
      collect(failure)
    } catch (_: Throwable) {
      /* no raw exception logging */
    } finally {
      previous.uncaughtException(thread, failure)
    }
  }
}

/** A UI heartbeat is an app-hang observation, never an OS-confirmed ANR. */
internal class HeartbeatWatchdog(private val thresholdMs: Long) {
  init {
    require(thresholdMs in 500..60000)
  }

  private var token = 0L
  private var startedAt = 0L
  private var epoch = 0L
  private var waiting = false
  private var reported = false

  @Synchronized
  fun reset() {
    token++
    waiting = false
    reported = false
  }

  @Synchronized
  fun tick(now: Long, currentEpoch: Long, post: (Long) -> Unit, report: (Long, Long) -> Unit) {
    if (!waiting) {
      waiting = true
      reported = false
      startedAt = now
      epoch = currentEpoch
      post(++token)
    } else if (!reported && now - startedAt >= thresholdMs) {
      reported = true
      report(epoch, (now - startedAt).coerceIn(0, 86400000))
    }
  }

  @Synchronized
  fun heartbeat(value: Long) {
    if (token == value) {
      waiting = false
      reported = false
    }
  }
}
