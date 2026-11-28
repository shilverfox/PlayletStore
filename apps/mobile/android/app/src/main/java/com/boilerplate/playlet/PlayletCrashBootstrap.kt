package com.boilerplate.playlet

import android.app.Application
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Lightweight PlayletStore Android host crash & ANR bootstrapper.
 *
 * - Idempotently chains [Thread.UncaughtExceptionHandler] without dropping prior handlers.
 * - Runs a daemon main-looper ANR watchdog (default threshold: 5000ms) that skips when a debugger
 *   is attached.
 * - Redacts inline bearer / access / refresh tokens before emitting diagnostic logs.
 */
object PlayletCrashBootstrap {
  private const val TAG = "PlayletCrashBootstrap"
  private const val DEFAULT_ANR_THRESHOLD_MS = 5000L

  private val INLINE_SECRET_REGEX =
      Regex("(Bearer\\s+\\S+|\\b(?:at|rt)_[A-Za-z0-9._-]+\\b)", RegexOption.IGNORE_CASE)

  private val installed = AtomicBoolean(false)
  private val watchdogRunning = AtomicBoolean(false)
  private val lastHeartbeatAckMs = AtomicLong(0L)
  private val heartbeatPending = AtomicBoolean(false)
  private val anrReportedForCurrentStall = AtomicBoolean(false)

  @Volatile private var previousHandler: Thread.UncaughtExceptionHandler? = null
  @Volatile private var watchdogExecutor: ScheduledExecutorService? = null

  fun install(application: Application, anrThresholdMs: Long = DEFAULT_ANR_THRESHOLD_MS) {
    if (!installed.compareAndSet(false, true)) {
      return
    }
    val processLabel = application.packageName ?: "com.boilerplate"
    installUncaughtExceptionHandler(processLabel)
    startAnrWatchdog(processLabel, anrThresholdMs.coerceAtLeast(1000L))
  }

  fun isInstalled(): Boolean = installed.get()

  fun uninstall() {
    if (installed.compareAndSet(true, false)) {
      Thread.setDefaultUncaughtExceptionHandler(previousHandler)
      previousHandler = null
    }
    if (watchdogRunning.compareAndSet(true, false)) {
      watchdogExecutor?.shutdownNow()
      watchdogExecutor = null
    }
    heartbeatPending.set(false)
    anrReportedForCurrentStall.set(false)
  }

  private fun installUncaughtExceptionHandler(processLabel: String) {
    val prior = Thread.getDefaultUncaughtExceptionHandler()
    previousHandler = prior
    Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
      try {
        val safeMessage = scrubInlineSecrets(throwable.message ?: "uncaught_exception")
        Log.e(
            TAG,
            "native_crash pkg=$processLabel thread=${thread.name} type=${throwable.javaClass.name} msg=$safeMessage",
        )
      } catch (_: Throwable) {
        // Never swallow or crash inside the uncaught exception hook.
      } finally {
        prior?.uncaughtException(thread, throwable)
      }
    }
  }

  private fun startAnrWatchdog(processLabel: String, anrThresholdMs: Long) {
    if (!watchdogRunning.compareAndSet(false, true)) {
      return
    }
    val mainHandler = Handler(Looper.getMainLooper())
    lastHeartbeatAckMs.set(SystemClock.uptimeMillis())
    heartbeatPending.set(false)
    anrReportedForCurrentStall.set(false)

    val pollIntervalMs = (anrThresholdMs / 5L).coerceIn(250L, 1000L)
    val executor =
        Executors.newSingleThreadScheduledExecutor { runnable ->
          Thread(runnable, "playlet-anr-watchdog").apply { isDaemon = true }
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
            mainHandler.post {
              lastHeartbeatAckMs.set(SystemClock.uptimeMillis())
              heartbeatPending.set(false)
              anrReportedForCurrentStall.set(false)
            }
          } else {
            val elapsed = now - lastHeartbeatAckMs.get()
            if (elapsed >= anrThresholdMs && anrReportedForCurrentStall.compareAndSet(false, true)) {
              Log.e(
                  TAG,
                  "anr pkg=$processLabel blockedMs=$elapsed thresholdMs=$anrThresholdMs",
              )
            }
          }
        },
        pollIntervalMs,
        pollIntervalMs,
        TimeUnit.MILLISECONDS,
    )
  }

  private fun scrubInlineSecrets(input: String): String =
      INLINE_SECRET_REGEX.replace(input, "[REDACTED]")
}
