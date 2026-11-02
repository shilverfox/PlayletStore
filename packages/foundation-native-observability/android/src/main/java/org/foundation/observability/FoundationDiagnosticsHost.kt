package org.foundation.observability

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/** Trusted native host configuration. This is deliberately not exposed to JavaScript. */
data class DiagnosticsConfiguration(
    val enabled: Boolean = false,
    val context: DiagnosticContext,
    val arch: String,
    val watchdogThresholdMs: Long = 5000,
    val nativeImages: List<NativeDiagnosticImage> = emptyList(),
)

object FoundationDiagnosticsHost {
  private var session: DiagnosticSession? = null
  private var unavailable = "not-configured"
  private var trustedBase: java.io.File? = null
  private val processStartedAt =
      System.currentTimeMillis() -
          (SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime())

  @JvmStatic
  @Synchronized
  fun configure(context: Context, config: DiagnosticsConfiguration) {
    dispose()
    trustedBase = context.applicationContext.noBackupFilesDir
    unavailable = if (config.enabled) "initializing" else "disabled"
    if (!config.enabled) return
    require(config.arch in architectures && config.watchdogThresholdMs in 500..60000)
    require(
        config.nativeImages.size <= 64 &&
            config.nativeImages.map { it.nativeBuildId.lowercase() }.toSet().size ==
                config.nativeImages.size)
    val runtimeArch =
        Build.SUPPORTED_ABIS.firstOrNull {
              (it.contains("64")) == Process.is64Bit()
            }
            ?.let {
              when {
                it == "arm64-v8a" -> "arm64"
                it.startsWith("armeabi") -> "arm"
                it == "x86_64" -> "x86_64"
                it == "x86" -> "x86"
                else -> "unsupported"
              }
            }
    require(config.arch == runtimeArch) { "diagnostics-process-arch-mismatch" }
    val application = context.applicationContext
    val manager = application.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    // One private queue is owned by the main app process. Never read other app/process records.
    val own = manager.runningAppProcesses?.firstOrNull { it.pid == Process.myPid() }?.processName
    require(own == application.packageName) { "diagnostics-main-process-required" }
    val store = DiagnosticsFileStore(application.noBackupFilesDir)
    try {
      val queue = DiagnosticsQueue(store)
      queue.begin(
          ProcessAssociation(
              config.context,
              Process.myPid(),
              processStartedAt,
              config.arch,
              nativeImages = config.nativeImages.toList()))
      val next =
          DiagnosticSession(
              application, config.copy(nativeImages = config.nativeImages.toList()), queue, store)
      try {
        next.start()
      } catch (e: Throwable) {
        next.close()
        throw e
      }
      session = next
      unavailable = ""
    } catch (e: Throwable) {
      store.close()
      unavailable = "storage-unavailable"
      throw e
    }
  }

  @JvmStatic
  @Synchronized
  fun dispose() {
    session?.close()
    session = null
    unavailable = "disabled"
  }

  @JvmStatic
  @Synchronized
  fun getStatus(): String {
    val current = session
    return diagnosticsStatus(
        Build.VERSION.SDK_INT,
        current != null,
        current?.javaInstalled() ?: false,
        unavailable,
        current?.queue?.rejectedCount() ?: 0)
  }

  @JvmStatic
  @Synchronized
  fun readPending(limit: Int): String {
    require(limit in 1..32)
    return session?.queue?.pending(limit) ?: "{\"protocolVersion\":1,\"reports\":[]}"
  }

  @JvmStatic
  @Synchronized
  fun acknowledge(id: String): String {
    require(identifier(id))
    return JSONObject()
        .put("protocolVersion", 1)
        .put("acknowledged", session?.queue?.acknowledge(id) ?: false)
        .toString()
  }

  @JvmStatic
  @Synchronized
  fun clear(): String {
    val active = session
    val count =
        if (active != null) {
          val removed = active.queue.clear(System.currentTimeMillis())
          active.resetWatchdog()
          removed
        } else {
          // Explicit clear remains available after opt-out, using only the last trusted host
          // sandbox.
          val base = trustedBase
          if (base != null &&
              java.io.File(base, "foundation-native-diagnostics/queue.json").exists()) {
            DiagnosticsFileStore(base).use {
              DiagnosticsQueue(it).clear(System.currentTimeMillis())
            }
          } else 0
        }
    return JSONObject().put("protocolVersion", 1).put("cleared", count).toString()
  }
}

private class DiagnosticSession(
    private val context: Context,
    private val config: DiagnosticsConfiguration,
    val queue: DiagnosticsQueue,
    private val store: DiagnosticsFileStore,
) {
  @Volatile private var active = true
  private val main = Handler(Looper.getMainLooper())
  private val watchdog = HeartbeatWatchdog(config.watchdogThresholdMs)
  private val executor: ScheduledExecutorService =
      Executors.newSingleThreadScheduledExecutor { task ->
        Thread(task, "foundation-diagnostics").apply { isDaemon = true }
      }
  private var previous: Thread.UncaughtExceptionHandler? = null
  private var installed: PreservingExceptionHandler? = null

  fun start() {
    previous = Thread.getDefaultUncaughtExceptionHandler()
    previous?.let { original ->
      installed =
          PreservingExceptionHandler(original) { failure ->
            if (active) {
              val epoch = queue.epoch()
              val d =
                  diagnostic(
                          config.context,
                          "native-crash",
                          "android-java-exception",
                          System.currentTimeMillis())
                      .put("managedFrames", managedFrames(failure.stackTrace))
                      .put("framesUnavailable", "managed-only")
              val type = failure.javaClass.name
              if (type.length in 1..200 && classPattern.matches(type)) d.put("exceptionType", type)
              if (active) queue.append(config.context, d, epoch)
            }
          }
      Thread.setDefaultUncaughtExceptionHandler(installed)
    }
    executor.scheduleWithFixedDelay(
        {
          try {
            if (active && !Debug.isDebuggerConnected())
                watchdog.tick(
                    SystemClock.elapsedRealtime(),
                    queue.epoch(),
                    { token -> main.post { if (active) watchdog.heartbeat(token) } },
                    { epoch, duration ->
                      val d =
                          diagnostic(
                                  config.context,
                                  "app-hang",
                                  "android-ui-watchdog",
                                  System.currentTimeMillis())
                              .put(
                                  "managedFrames",
                                  managedFrames(Looper.getMainLooper().thread.stackTrace))
                              .put("framesUnavailable", "managed-only")
                              .put("durationMs", duration)
                      if (active) queue.append(config.context, d, epoch)
                    })
            else watchdog.reset()
          } catch (_: Throwable) {
            /* bounded collection must not terminate the app */
          }
        },
        0,
        250,
        TimeUnit.MILLISECONDS)
    if (Build.VERSION.SDK_INT >= 30)
        executor.execute {
          try {
            collectExitInfo(queue.epoch())
          } catch (_: Throwable) {
            /* no raw OS traces logged */
          }
        }
  }

  fun javaInstalled() =
      installed != null && Thread.getDefaultUncaughtExceptionHandler() === installed

  fun resetWatchdog() = watchdog.reset()

  @android.annotation.TargetApi(30)
  private fun collectExitInfo(epoch: Long) {
    val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    val events = manager.getHistoricalProcessExitReasons(context.packageName, 0, 32)
    for (event in events.asReversed()) {
      if (!active || epoch != queue.epoch()) return
      if (event.processName != context.packageName ||
          event.realUid != Process.myUid() ||
          event.reason !in
              setOf(ApplicationExitInfo.REASON_CRASH_NATIVE, ApplicationExitInfo.REASON_ANR))
          continue
      val association = queue.associate(event.pid, event.timestamp)
      if (association == null) {
        queue.reject(epoch)
        continue
      }
      val d =
          diagnostic(
              association.context,
              if (event.reason == ApplicationExitInfo.REASON_ANR) "anr" else "native-crash",
              "android-exit-info",
              event.timestamp,
              exitReportId(event.pid, event.timestamp, event.reason, association.context))
      var frames = JSONArray()
      if (Build.VERSION.SDK_INT >= 31 && event.reason == ApplicationExitInfo.REASON_CRASH_NATIVE) {
        try {
          event.traceInputStream?.use { stream ->
            val raw = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (true) {
              val count = stream.read(buffer)
              if (count < 0) break
              require(raw.size() + count <= AndroidTombstone.MAX_TRACE)
              raw.write(buffer, 0, count)
            }
            frames =
                AndroidTombstone.frames(
                    raw.toByteArray(),
                    event.pid,
                    Process.myUid(),
                    association.arch,
                    association.nativeImages)
          }
        } catch (_: Exception) {
          /* absent, malformed or oversized OS trace has no stack */
        }
      }
      d.put("frames", frames)
      if (frames.length() == 0) d.put("framesUnavailable", "os-no-stack")
      if (active) queue.append(association.context, d, epoch)
    }
  }

  fun close() {
    active = false
    watchdog.reset()
    executor.shutdownNow()
    // Leave handlers installed later by the application untouched.
    if (Thread.getDefaultUncaughtExceptionHandler() === installed && installed != null)
        Thread.setDefaultUncaughtExceptionHandler(previous)
    // Any task already inside the queue finishes before the writer lock is released.
    synchronized(queue) {
      queue.closeWrites()
      store.close()
    }
  }
}
