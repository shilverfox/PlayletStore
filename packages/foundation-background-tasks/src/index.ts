export type {
  BackgroundTaskConstraints,
  BackgroundTaskDefinition,
  BackgroundTaskErrorCode,
  BackgroundTaskKind,
  BackgroundTaskRunContext,
  BackgroundTaskRunResult,
  BackgroundTaskRunStatus,
  BackgroundTaskSchedulerOptions,
} from './types.ts';

export {
  BackgroundTaskScheduler,
  DEFAULT_BACKGROUND_TASK_TIMEOUT_MS,
  DEFAULT_MAX_HISTORY_ENTRIES,
} from './scheduler.ts';
