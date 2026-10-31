import type { InitializationResult } from '@foundation/core';

const TASKS = [
  'native-contracts',
  'application-info',
  'application-lifecycle',
  'application-connectivity',
  'application-permissions',
  'native-health-check',
  'host-session',
] as const;
const CODES = new Set([
  'unsupported',
  'native-unavailable',
  'invalid-native-info',
  'timeout',
  'cancelled',
  'disposed',
  'authentication-failed',
  'cleanup-failed',
  'restore-required',
  'restart-required',
  'outcome-unknown',
  'invalid-protocol',
  'unavailable',
  'recovery-required',
  'invalid-native-state',
  'E_UNSUPPORTED',
  'E_APP_INFO',
  'E_BOOT_UNAVAILABLE',
  'E_SESSION',
  'E_STALE_FENCE',
  'E_STORAGE',
  'E_NOT_INITIALIZED',
  'E_NATIVE',
  'E_CANDIDATE_KEY_PROVIDER_BLOCKED',
]);
export type BootstrapFailureDiagnostic = Readonly<{
  phase: 'initialization-failed';
  tasks: readonly Readonly<{
    taskId: (typeof TASKS)[number];
    status: 'failed' | 'skipped';
    code: string;
  }>[];
}>;
/** Only fixed task identities and public error codes; no messages, causes,
 * request DTOs, paths, tokens, installation IDs or user state are serialized. */
export function bootstrapFailureDiagnostic(
  result: InitializationResult,
): BootstrapFailureDiagnostic {
  const tasks = TASKS.flatMap((taskId) => {
    const entry = result.tasks[taskId];
    if (!entry || entry.status === 'succeeded') return [];
    const raw =
      entry.error && typeof entry.error === 'object'
        ? (entry.error as { code?: unknown }).code
        : undefined;
    const code =
      typeof raw === 'string' && CODES.has(raw) ? raw : 'unavailable';
    return [Object.freeze({ taskId, status: entry.status, code })];
  });
  return Object.freeze({
    phase: 'initialization-failed',
    tasks: Object.freeze(tasks),
  });
}
