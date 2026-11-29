package org.foundation.backgroundtasks

import android.content.Context
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.PeriodicWorkRequest
import androidx.work.WorkManager
import androidx.work.Worker
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Constraint specification mirroring @foundation/background-tasks TS constraints.
 */
data class BackgroundTaskConstraints(
  val requiresNetwork: Boolean = true,
  val requiresCharging: Boolean = false,
  val minIntervalSec: Long = 0L,
  val timeoutMs: Long = FoundationBackgroundScheduler.DEFAULT_TIMEOUT_MS,
)

/**
 * Android WorkManager adapter for @foundation/background-tasks:
 * - Enforces privacy consent gate before enqueuing consent-gated tasks (E_CONSENT_REQUIRED)
 * - Maps network/charging/interval constraints onto WorkManager Constraints & unique work policies
 * - Atomically cancels all user-scoped WorkManager tasks on session epoch change via cancelUserScopedOnSessionChange(epoch)
 */
class FoundationBackgroundScheduler(
  private val context: Context,
  private val workManager: WorkManager = WorkManager.getInstance(context),
) {
  companion object {
    const val TAG_USER_SCOPED: String = "foundation_bg_user_scoped"
    const val TAG_GLOBAL_SCOPED: String = "foundation_bg_global"
    const val KEY_TASK_ID: String = "task_id"
    const val KEY_SESSION_EPOCH: String = "session_epoch"
    const val KEY_TIMEOUT_MS: String = "timeout_ms"
    const val ERROR_CONSENT_REQUIRED: String = "E_CONSENT_REQUIRED"
    const val ERROR_SESSION_CHANGED: String = "E_BG_SESSION_CHANGED"
    const val DEFAULT_TIMEOUT_MS: Long = 25_000L
    private const val MIN_PERIODIC_INTERVAL_SEC: Long = 900L
  }

  private val consentGranted = AtomicBoolean(false)
  private val sessionEpoch = AtomicLong(0L)

  fun setConsentGranted(granted: Boolean) {
    consentGranted.set(granted)
  }

  fun isConsentGranted(): Boolean = consentGranted.get()

  fun currentSessionEpoch(): Long = sessionEpoch.get()

  fun buildConstraints(constraints: BackgroundTaskConstraints): Constraints {
    return Constraints.Builder()
      .setRequiredNetworkType(
        if (constraints.requiresNetwork) NetworkType.CONNECTED else NetworkType.NOT_REQUIRED,
      )
      .setRequiresCharging(constraints.requiresCharging)
      .build()
  }

  /**
   * Enqueues a unique background work request. Returns false when blocked by the privacy consent gate.
   */
  fun scheduleTask(
    taskId: String,
    workerClass: Class<out Worker>,
    requiresPrivacyConsent: Boolean = false,
    userScoped: Boolean = false,
    constraints: BackgroundTaskConstraints = BackgroundTaskConstraints(),
  ): Boolean {
    require(taskId.isNotBlank()) { "taskId must not be blank" }
    if (requiresPrivacyConsent && !consentGranted.get()) {
      return false
    }

    val epoch = sessionEpoch.get()
    val workConstraints = buildConstraints(constraints)
    val inputData = Data.Builder()
      .putString(KEY_TASK_ID, taskId)
      .putLong(KEY_SESSION_EPOCH, epoch)
      .putLong(KEY_TIMEOUT_MS, constraints.timeoutMs.coerceAtLeast(1L))
      .build()
    val scopeTag = if (userScoped) TAG_USER_SCOPED else TAG_GLOBAL_SCOPED

    if (constraints.minIntervalSec >= MIN_PERIODIC_INTERVAL_SEC) {
      val request = PeriodicWorkRequest.Builder(
        workerClass,
        constraints.minIntervalSec,
        TimeUnit.SECONDS,
      )
        .setConstraints(workConstraints)
        .setInputData(inputData)
        .addTag(scopeTag)
        .addTag("epoch_$epoch")
        .build()
      workManager.enqueueUniquePeriodicWork(
        taskId,
        ExistingPeriodicWorkPolicy.KEEP,
        request,
      )
    } else {
      val request = OneTimeWorkRequest.Builder(workerClass)
        .setConstraints(workConstraints)
        .setInputData(inputData)
        .addTag(scopeTag)
        .addTag("epoch_$epoch")
        .build()
      workManager.enqueueUniqueWork(
        taskId,
        ExistingWorkPolicy.KEEP,
        request,
      )
    }

    return true
  }

  fun cancelTask(taskId: String) {
    workManager.cancelUniqueWork(taskId)
  }

  /**
   * Atomically updates the active session epoch and cancels all user-scoped WorkManager work
   * so stale-user receipt recovery or analytics flush cannot complete across account switches.
   */
  fun cancelUserScopedOnSessionChange(epoch: Long) {
    sessionEpoch.set(epoch)
    workManager.cancelAllWorkByTag(TAG_USER_SCOPED)
  }
}
