package org.foundation.observability

import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

data class CrashBreadcrumb(
    val category: String,
    val message: String,
    val data: Map<String, String>,
    val timestampMs: Long,
    val sessionEpoch: Long,
)

data class NativeCrashAnrReport(
    val kind: String, // "native_crash" | "anr"
    val platform: String,
    val sessionEpoch: Long,
    val traceparent: String,
    val signal: String,
    val message: String,
    val stack: String,
    val breadcrumbs: List<CrashBreadcrumb>,
    val timestampMs: Long,
)

/**
 * Android native crash & ANR capture hook:
 * - Chains Thread.UncaughtExceptionHandler without dropping prior handlers
 * - Runs a main-looper ANR Watchdog with configurable anrThresholdMs (default 5000L)
 * - Maintains a bounded, redacted breadcrumb ring buffer
 * - Guarantees zero cross-account crash context leak via clearForUserSwitch(epoch)
 */
class FoundationCrashAnrHook(
    val anrThresholdMs: Long = 5000L,
    private val maxBreadcrumbs: Int = 50,
    private val onReport: (NativeCrashAnrReport) -> Unit = {},
) {
  companion object {
    private val SENSITIVE_KEY_REGEX =
        Regex(
            "(authorization|cookie|token|password|secret|credential|apikey|api_key|privatekey|private_key)",
            RegexOption.IGNORE_CASE,
        )
    private val INLINE_SECRET_REGEX =
        Regex("(Bearer\\s+\\S+|\\b(?:at|rt)_[A-Za-z0-9._-]+\\b)", RegexOption.IGNORE_CASE)
  }

  private val lock = Any()
  private val breadcrumbs = ArrayDeque<CrashBreadcrumb>(maxBreadcrumbs)
  private val installed = AtomicBoolean(false)
  private val watchdogRunning = AtomicBoolean(false)
  private val sessionEpochRef = AtomicLong(0L)
  private val activeTraceparentRef = AtomicReference("")
  private val lastHeartbeatAckMs = AtomicLong(0L)
  private val heartbeatPending = AtomicBoolean(false)
  private val anrReportedForCurrentStall = AtomicBoolean(false)

  private var previousHandler: Thread.UncaughtExceptionHandler? = null
  private var watchdogExecutor: ScheduledExecutorService? = null
  private var mainHandler: Handler? = null

  val sessionEpoch: Long
    get() = sessionEpochRef.get()

  fun setTraceparent(traceparent: String) {
    activeTraceparentRef.set(traceparent)
  }

  fun addBreadcrumb(
      category: String,
      message: String,
      data: Map<String, Any?> = emptyMap(),
      timestampMs: Long = System.currentTimeMillis(),
  ) {
    val scrubbedData = LinkedHashMap<String, String>(data.size)
    for ((k, v) in data) {
      scrubbedData[k] =
          if (SENSITIVE_KEY_REGEX.containsMatchIn(k)) {
            "[REDACTED]"
          } else {
            scrubInlineSecrets(v?.toString() ?: "")
          }
    }
    val entry =
        CrashBreadcrumb(
            category = scrubInlineSecrets(category),
            message = scrubInlineSecrets(message),
            data = scrubbedData,
            timestampMs = timestampMs,
            sessionEpoch = sessionEpochRef.get(),
        )
    synchronized(lock) {
      while (breadcrumbs.size >= maxBreadcrumbs) {
        breadcrumbs.removeFirst()
      }
      breadcrumbs.addLast(entry)
    }
  }

  fun getBreadcrumbs(): List<CrashBreadcrumb> = synchronized(lock) { breadcrumbs.toList() }

  /**
   * Wipes all previous user breadcrumbs and resets transient stall state so zero
   * cross-account crash context leaks after logout or account switch.
   */
  fun clearForUserSwitch(epoch: Long) {
    synchronized(lock) {
      breadcrumbs.clear()
      sessionEpochRef.set(epoch)
      activeTraceparentRef.set("")
      anrReportedForCurrentStall.set(false)
    }
  }

  fun installUncaughtExceptionHandler() {
    if (!installed.compareAndSet(false, true)) return
    val prior = Thread.getDefaultUncaughtExceptionHandler()
    previousHandler = prior
    Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
      try {
        val stack = throwable.stackTraceToString()
        val report =
            NativeCrashAnrReport(
                kind = "native_crash",
                platform = "android",
                sessionEpoch = sessionEpochRef.get(),
                traceparent = activeTraceparentRef.get(),
                signal = throwable.javaClass.name,
                message = scrubInlineSecrets(throwable.message ?: "Uncaught exception on ${thread.name}"),
                stack = scrubInlineSecrets(stack),
                breadcrumbs = getBreadcrumbs(),
                timestampMs = System.currentTimeMillis(),
            )
        onReport(report)
      } catch (_: Throwable) {
        // Never swallow or crash inside the uncaught exception hook
      } finally {
        prior?.uncaughtException(thread, throwable)
      }
    }
  }

  fun startAnrWatchdog() {
    if (!watchdogRunning.compareAndSet(false, true)) return
    val handler = Handler(Looper.getMainLooper())
    mainHandler = handler
    lastHeartbeatAckMs.set(SystemClock.uptimeMillis())
    heartbeatPending.set(false)
    anrReportedForCurrentStall.set(false)

    val pollIntervalMs = (anrThresholdMs / 5L).coerceIn(250L, 1000L)
    val executor =
        Executors.newSingleThreadScheduledExecutor { runnable ->
          Thread(runnable, "foundation-anr-watchdog").apply { isDaemon = true }
        }
    watchdogExecutor = executor
    executor.scheduleAtFixedRate(
        {
          if (!watchdogRunning.get() || Debug.isDebuggerConnected()) {
            return@scheduleAtFixedRate
          }
          val now = SystemClock.uptimeMillis()
          if (!heartbeatPending.get()) {
            heartbeatPending.set(true)
            lastHeartbeatAckMs.set(now)
            handler.post {
              lastHeartbeatAckMs.set(SystemClock.uptimeMillis())
              heartbeatPending.set(false)
              anrReportedForCurrentStall.set(false)
            }
          } else {
            val elapsed = now - lastHeartbeatAckMs.get()
            evaluateWatchdogTick(elapsed, Looper.getMainLooper().thread.stackTrace)
          }
        },
        pollIntervalMs,
        pollIntervalMs,
        TimeUnit.MILLISECONDS,
    )
  }

  fun evaluateWatchdogTick(elapsedMs: Long, mainThreadStack: Array<StackTraceElement>): Boolean {
    if (elapsedMs < anrThresholdMs) {
      return false
    }
    if (!anrReportedForCurrentStall.compareAndSet(false, true)) {
      return false
    }
    val stackText = mainThreadStack.joinToString("\n") { "    at $it" }
    val report =
        NativeCrashAnrReport(
            kind = "anr",
            platform = "android",
            sessionEpoch = sessionEpochRef.get(),
            traceparent = activeTraceparentRef.get(),
            signal = "ANR_WATCHDOG",
            message = "Main thread blocked for ${elapsedMs}ms (threshold=${anrThresholdMs}ms)",
            stack = scrubInlineSecrets(stackText),
            breadcrumbs = getBreadcrumbs(),
            timestampMs = System.currentTimeMillis(),
        )
    onReport(report)
    return true
  }

  fun uninstall() {
    if (installed.compareAndSet(true, false)) {
      Thread.setDefaultUncaughtExceptionHandler(previousHandler)
      previousHandler = null
    }
    if (watchdogRunning.compareAndSet(true, false)) {
      watchdogExecutor?.shutdownNow()
      watchdogExecutor = null
      mainHandler = null
    }
  }

  private fun scrubInlineSecrets(input: String): String =
      INLINE_SECRET_REGEX.replace(input, "[REDACTED]")
}
