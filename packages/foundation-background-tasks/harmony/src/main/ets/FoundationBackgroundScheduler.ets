import { workScheduler } from '@kit.BackgroundTasksKit';

export interface BackgroundTaskConstraints {
  requiresNetwork?: boolean;
  requiresCharging?: boolean;
  minIntervalSec?: number;
  timeoutMs?: number;
}

interface ScheduledWorkEntry {
  taskId: string;
  workInfo: workScheduler.WorkInfo;
  userScoped: boolean;
  sessionEpoch: number;
}

const MIN_REPEAT_CYCLE_MS = 20 * 60 * 1000;

/**
 * HarmonyOS @kit.BackgroundTasksKit workScheduler adapter for @foundation/background-tasks:
 * - Enforces privacy consent gate (E_CONSENT_REQUIRED) and single-flight task tracking
 * - Maps network/charging/interval constraints onto workScheduler.WorkInfo
 * - Atomically stops all user-scoped deferred works on session epoch change via
 *   cancelUserScopedOnSessionChange(epoch)
 */
export class FoundationBackgroundScheduler {
  static readonly ERROR_CONSENT_REQUIRED: string = 'E_CONSENT_REQUIRED';
  static readonly ERROR_ALREADY_RUNNING: string = 'E_BG_TASK_ALREADY_RUNNING';
  static readonly ERROR_SESSION_CHANGED: string = 'E_BG_SESSION_CHANGED';
  static readonly DEFAULT_TIMEOUT_MS: number = 25000;

  private consentGranted: boolean = false;
  private sessionEpoch: number = 0;
  private nextWorkId: number = 1000;
  private activeWorks: Map<string, ScheduledWorkEntry> = new Map<string, ScheduledWorkEntry>();

  setConsentGranted(granted: boolean): void {
    this.consentGranted = granted;
  }

  isConsentGranted(): boolean {
    return this.consentGranted;
  }

  currentSessionEpoch(): number {
    return this.sessionEpoch;
  }

  scheduleTask(
    taskId: string,
    bundleName: string,
    abilityName: string,
    requiresPrivacyConsent: boolean = false,
    userScoped: boolean = false,
    constraints?: BackgroundTaskConstraints,
  ): boolean {
    const trimmed = taskId.trim();
    if (trimmed.length === 0) {
      throw new Error('taskId must not be empty');
    }
    if (requiresPrivacyConsent && !this.consentGranted) {
      return false;
    }
    if (this.activeWorks.has(trimmed)) {
      return false;
    }

    const workId = this.nextWorkId++;
    const requiresNetwork = constraints?.requiresNetwork ?? true;
    const requiresCharging = constraints?.requiresCharging ?? false;
    const minIntervalSec = constraints?.minIntervalSec ?? 0;

    const workInfo: workScheduler.WorkInfo = {
      workId,
      bundleName,
      abilityName,
      networkType: requiresNetwork
        ? workScheduler.NetworkType.NETWORK_TYPE_ANY
        : undefined,
      isCharging: requiresCharging,
      repeatCycleTime:
        minIntervalSec > 0
          ? Math.max(minIntervalSec * 1000, MIN_REPEAT_CYCLE_MS)
          : undefined,
      isRepeat: minIntervalSec > 0,
      parameters: {
        taskId: trimmed,
        sessionEpoch: this.sessionEpoch,
        timeoutMs: constraints?.timeoutMs ?? FoundationBackgroundScheduler.DEFAULT_TIMEOUT_MS,
      },
    };

    workScheduler.startWork(workInfo);
    this.activeWorks.set(trimmed, {
      taskId: trimmed,
      workInfo,
      userScoped,
      sessionEpoch: this.sessionEpoch,
    });
    return true;
  }

  cancelTask(taskId: string): boolean {
    const entry = this.activeWorks.get(taskId);
    if (!entry) {
      return false;
    }
    workScheduler.stopWork(entry.workInfo, false);
    this.activeWorks.delete(taskId);
    return true;
  }

  /**
   * Atomically updates the active session epoch and stops all user-scoped deferred works
   * while preserving global non-user-scoped prefetch tasks.
   */
  cancelUserScopedOnSessionChange(epoch: number): number {
    this.sessionEpoch = epoch;
    let cancelled = 0;
    const toRemove: string[] = [];

    this.activeWorks.forEach((entry: ScheduledWorkEntry, taskId: string) => {
      if (entry.userScoped) {
        workScheduler.stopWork(entry.workInfo, false);
        toRemove.push(taskId);
        cancelled += 1;
      }
    });

    for (const taskId of toRemove) {
      this.activeWorks.delete(taskId);
    }
    return cancelled;
  }
}
