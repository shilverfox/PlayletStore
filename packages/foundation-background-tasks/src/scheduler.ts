import type {
  BackgroundTaskDefinition,
  BackgroundTaskRunContext,
  BackgroundTaskRunResult,
  BackgroundTaskSchedulerOptions,
} from './types.ts';

export const DEFAULT_BACKGROUND_TASK_TIMEOUT_MS = 25_000;
export const DEFAULT_MAX_HISTORY_ENTRIES = 100;

type AbortReason = 'timeout' | 'session_changed';

interface InFlightEntry {
  controller: AbortController;
  definition: BackgroundTaskDefinition;
  sessionEpoch: number;
  abortReason: AbortReason | null;
}

export class BackgroundTaskScheduler {
  private readonly definitions = new Map<string, BackgroundTaskDefinition>();
  private readonly inFlight = new Map<string, InFlightEntry>();
  private readonly history: BackgroundTaskRunResult[] = [];

  private readonly defaultTimeoutMs: number;
  private readonly maxHistoryEntries: number;
  private readonly nowFn: () => number;

  private consentGranted: boolean;
  private userId: string | null;
  private sessionEpoch: number;

  constructor(options: BackgroundTaskSchedulerOptions = {}) {
    this.consentGranted = options.initialConsentGranted ?? false;
    this.userId = options.initialUserId ?? null;
    this.sessionEpoch = options.initialSessionEpoch ?? 0;
    this.defaultTimeoutMs =
      options.defaultTimeoutMs !== undefined && options.defaultTimeoutMs > 0
        ? options.defaultTimeoutMs
        : DEFAULT_BACKGROUND_TASK_TIMEOUT_MS;
    this.maxHistoryEntries =
      options.maxHistoryEntries !== undefined && options.maxHistoryEntries > 0
        ? options.maxHistoryEntries
        : DEFAULT_MAX_HISTORY_ENTRIES;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  register(definition: BackgroundTaskDefinition): void {
    const taskId = definition.taskId.trim();
    if (taskId.length === 0) {
      throw new Error('BackgroundTaskDefinition.taskId must be a non-empty string');
    }
    this.definitions.set(taskId, {
      ...definition,
      taskId,
    });
  }

  unregister(taskId: string): boolean {
    return this.definitions.delete(taskId);
  }

  listRegistered(): BackgroundTaskDefinition[] {
    return Array.from(this.definitions.values());
  }

  setConsentGranted(granted: boolean): void {
    this.consentGranted = granted;
  }

  isConsentGranted(): boolean {
    return this.consentGranted;
  }

  getSession(): { userId: string | null; sessionEpoch: number } {
    return {
      userId: this.userId,
      sessionEpoch: this.sessionEpoch,
    };
  }

  getHistory(): BackgroundTaskRunResult[] {
    return [...this.history];
  }

  getInFlightTaskIds(): string[] {
    return Array.from(this.inFlight.keys());
  }

  onSessionChanged(nextUserId: string | null, nextEpoch: number): number {
    this.userId = nextUserId;
    this.sessionEpoch = nextEpoch;

    let abortedCount = 0;
    for (const entry of this.inFlight.values()) {
      if (entry.definition.userScoped === true && !entry.controller.signal.aborted) {
        entry.abortReason = 'session_changed';
        entry.controller.abort(new Error('E_BG_SESSION_CHANGED'));
        abortedCount += 1;
      }
    }
    return abortedCount;
  }

  async executeTask(taskId: string): Promise<BackgroundTaskRunResult> {
    const startMs = this.nowFn();
    const startEpoch = this.sessionEpoch;
    const startUserId = this.userId;

    const definition = this.definitions.get(taskId);
    if (definition === undefined) {
      return this.recordResult({
        taskId,
        status: 'failed',
        durationMs: Math.max(0, this.nowFn() - startMs),
        sessionEpoch: startEpoch,
        errorCode: 'E_BG_TASK_NOT_FOUND',
        message: `Background task "${taskId}" is not registered`,
      });
    }

    if (definition.requiresPrivacyConsent === true && !this.consentGranted) {
      return this.recordResult({
        taskId,
        status: 'skipped',
        durationMs: Math.max(0, this.nowFn() - startMs),
        sessionEpoch: startEpoch,
        errorCode: 'E_CONSENT_REQUIRED',
        message: `Background task "${taskId}" skipped: privacy consent not granted`,
      });
    }

    if (this.inFlight.has(taskId)) {
      return this.recordResult({
        taskId,
        status: 'skipped',
        durationMs: Math.max(0, this.nowFn() - startMs),
        sessionEpoch: startEpoch,
        errorCode: 'E_BG_TASK_ALREADY_RUNNING',
        message: `Background task "${taskId}" is already running`,
      });
    }

    const controller = new AbortController();
    const entry: InFlightEntry = {
      controller,
      definition,
      sessionEpoch: startEpoch,
      abortReason: null,
    };
    this.inFlight.set(taskId, entry);

    const configuredTimeout = definition.constraints?.timeoutMs;
    const timeoutMs =
      configuredTimeout !== undefined && configuredTimeout > 0
        ? configuredTimeout
        : this.defaultTimeoutMs;

    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let onAbortListener: (() => void) | null = null;

    try {
      const ctx: BackgroundTaskRunContext = {
        taskId,
        userId: startUserId,
        sessionEpoch: startEpoch,
        signal: controller.signal,
      };

      const abortPromise = new Promise<'aborted'>((resolve) => {
        if (controller.signal.aborted) {
          resolve('aborted');
          return;
        }
        onAbortListener = () => {
          resolve('aborted');
        };
        controller.signal.addEventListener('abort', onAbortListener, { once: true });
      });

      timeoutHandle = setTimeout(() => {
        if (!controller.signal.aborted) {
          entry.abortReason = 'timeout';
          controller.abort(new Error('E_BG_TASK_TIMEOUT'));
        }
      }, timeoutMs);

      let runPromise: Promise<void>;
      try {
        runPromise = Promise.resolve(definition.run(ctx));
      } catch (syncError) {
        runPromise = Promise.reject(syncError);
      }

      // Suppress late unhandled rejections if abort/timeout settles the race first.
      void runPromise.catch(() => undefined);

      const outcome = await Promise.race([
        runPromise.then(
          () => ({ kind: 'resolved' as const }),
          (error: unknown) => ({ kind: 'rejected' as const, error }),
        ),
        abortPromise.then(() => ({ kind: 'aborted' as const })),
      ]);

      const durationMs = Math.max(0, this.nowFn() - startMs);

      if (
        entry.abortReason === 'session_changed' ||
        (definition.userScoped === true && this.sessionEpoch !== startEpoch)
      ) {
        return this.recordResult({
          taskId,
          status: 'aborted',
          durationMs,
          sessionEpoch: startEpoch,
          errorCode: 'E_BG_SESSION_CHANGED',
          message: `Background task "${taskId}" aborted due to session epoch change`,
        });
      }

      if (entry.abortReason === 'timeout') {
        return this.recordResult({
          taskId,
          status: 'timed_out',
          durationMs,
          sessionEpoch: startEpoch,
          errorCode: 'E_BG_TASK_TIMEOUT',
          message: `Background task "${taskId}" exceeded timeout budget of ${timeoutMs}ms`,
        });
      }

      if (outcome.kind === 'aborted') {
        return this.recordResult({
          taskId,
          status: 'aborted',
          durationMs,
          sessionEpoch: startEpoch,
          errorCode: 'E_BG_TASK_FAILED',
          message: `Background task "${taskId}" was aborted`,
        });
      }

      if (outcome.kind === 'rejected') {
        const errMessage =
          outcome.error instanceof Error
            ? outcome.error.message
            : String(outcome.error);
        return this.recordResult({
          taskId,
          status: 'failed',
          durationMs,
          sessionEpoch: startEpoch,
          errorCode: 'E_BG_TASK_FAILED',
          message: errMessage,
        });
      }

      return this.recordResult({
        taskId,
        status: 'completed',
        durationMs,
        sessionEpoch: startEpoch,
      });
    } finally {
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
      }
      if (onAbortListener !== null) {
        controller.signal.removeEventListener('abort', onAbortListener);
      }
      this.inFlight.delete(taskId);
    }
  }

  private recordResult(result: BackgroundTaskRunResult): BackgroundTaskRunResult {
    if (this.history.length >= this.maxHistoryEntries) {
      this.history.shift();
    }
    this.history.push(result);
    return result;
  }
}
