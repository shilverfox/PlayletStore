export type BackgroundTaskKind =
  | 'analytics_flush'
  | 'payment_receipt_recovery'
  | 'config_prefetch'
  | 'i18n_prefetch'
  | 'custom';

export interface BackgroundTaskConstraints {
  requiresNetwork?: boolean;
  requiresCharging?: boolean;
  minIntervalSec?: number;
  timeoutMs?: number;
}

export interface BackgroundTaskRunContext {
  taskId: string;
  userId: string | null;
  sessionEpoch: number;
  signal: AbortSignal;
}

export interface BackgroundTaskDefinition {
  taskId: string;
  kind: BackgroundTaskKind;
  requiresPrivacyConsent?: boolean;
  userScoped?: boolean;
  constraints?: BackgroundTaskConstraints;
  run: (ctx: BackgroundTaskRunContext) => Promise<void>;
}

export type BackgroundTaskRunStatus =
  | 'completed'
  | 'skipped'
  | 'aborted'
  | 'timed_out'
  | 'failed';

export type BackgroundTaskErrorCode =
  | 'E_CONSENT_REQUIRED'
  | 'E_BG_TASK_NOT_FOUND'
  | 'E_BG_TASK_ALREADY_RUNNING'
  | 'E_BG_TASK_TIMEOUT'
  | 'E_BG_SESSION_CHANGED'
  | 'E_BG_TASK_FAILED';

export interface BackgroundTaskRunResult {
  taskId: string;
  status: BackgroundTaskRunStatus;
  durationMs: number;
  sessionEpoch: number;
  errorCode?: BackgroundTaskErrorCode;
  message?: string;
}

export interface BackgroundTaskSchedulerOptions {
  initialConsentGranted?: boolean;
  initialUserId?: string | null;
  initialSessionEpoch?: number;
  defaultTimeoutMs?: number;
  maxHistoryEntries?: number;
  nowFn?: () => number;
}
