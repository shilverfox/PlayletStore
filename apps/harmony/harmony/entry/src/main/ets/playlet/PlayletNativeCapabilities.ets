import errorManager from '@ohos.app.ability.errorManager';

export interface PlayletCrashEvent {
  readonly kind: 'js_exception' | 'harmony_freeze';
  readonly signal: string;
  readonly message: string;
  readonly stack: string;
  readonly timestampMs: number;
}

export type PlayletCrashReportHandler = (event: PlayletCrashEvent) => void;

export const REGISTERED_NATIVE_SURFACES: ReadonlyArray<string> = [
  'FoundationVideoSurface',
  'FoundationWebViewComponent',
];

const INLINE_SECRET_PATTERN = /(Bearer\s+\S+|\b(?:at|rt)_[A-Za-z0-9._-]+\b)/gi;

let installedObserverId: number = -1;
let activeReportHandler: PlayletCrashReportHandler | null = null;

function scrubInlineSecrets(input: string): string {
  return input.replace(INLINE_SECRET_PATTERN, '[REDACTED]');
}

/**
 * Returns a copy of the registered HarmonyOS PlayletStore native surface names.
 */
export function getRegisteredNativeSurfaces(): string[] {
  return REGISTERED_NATIVE_SURFACES.slice();
}

/**
 * Idempotently installs the HarmonyOS crash/freeze hook via @ohos.app.ability.errorManager.
 * Returns true if installed (or already installed), false if the runtime does not expose errorManager.
 */
export function installPlayletCrashHook(
  onReport?: PlayletCrashReportHandler
): boolean {
  if (onReport !== undefined) {
    activeReportHandler = onReport;
  }
  if (installedObserverId >= 0) {
    return true;
  }
  if (typeof errorManager === 'undefined' || errorManager === null) {
    return false;
  }
  const observer: errorManager.ErrorObserver = {
    onUnhandledException: (errMsg: string): void => {
      const event: PlayletCrashEvent = {
        kind: 'js_exception',
        signal: 'ARKTS_UNHANDLED_EXCEPTION',
        message: scrubInlineSecrets(errMsg ?? ''),
        stack: '',
        timestampMs: Date.now(),
      };
      if (activeReportHandler !== null) {
        activeReportHandler(event);
      }
    },
    onException: (errObject: Error): void => {
      const event: PlayletCrashEvent = {
        kind: 'js_exception',
        signal: errObject?.name || 'ARKTS_EXCEPTION',
        message: scrubInlineSecrets(errObject?.message ?? ''),
        stack: scrubInlineSecrets(errObject?.stack ?? ''),
        timestampMs: Date.now(),
      };
      if (activeReportHandler !== null) {
        activeReportHandler(event);
      }
    },
  };
  installedObserverId = errorManager.on('error', observer);
  return installedObserverId >= 0;
}

export function isPlayletCrashHookInstalled(): boolean {
  return installedObserverId >= 0;
}

export function uninstallPlayletCrashHook(): void {
  if (installedObserverId >= 0 && typeof errorManager !== 'undefined' && errorManager !== null) {
    errorManager.off('error', installedObserverId);
  }
  installedObserverId = -1;
  activeReportHandler = null;
}
