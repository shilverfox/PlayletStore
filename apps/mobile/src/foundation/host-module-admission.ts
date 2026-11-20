import type { HostServices } from './HostContext';
import type { IdentityTicket } from '@foundation/session/lite';

import { canonicalJson } from '@foundation/module-runtime';

export type HostModuleAdmission = Readonly<{
  captureTicket(): IdentityTicket | undefined;
  checkpoint(): void;
  identityKey?: string;
  mode: 'diagnostic-services' | 'managed';
  signal?: AbortSignal;
  subscribe(onInvalidated: () => void): () => void;
}>;
export type HostModuleKind = 'debug' | 'release' | 'static';
function detachDiagnosticSubscription() {
  /* Explicit diagnostic profile has no Session producer. */
}
function diagnosticSubscription() {
  return detachDiagnosticSubscription;
}
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function reject(code: string): never {
  throw new Error(code);
}
/** A JS admission check, not a replacement for native request/publication fences.
 * Capture this once for a consumer lifetime and checkpoint at every async boundary. */
export function createHostModuleAdmission(
  host: HostServices,
  options: {
    internalNativeHost: boolean;
    kind: HostModuleKind;
  },
): HostModuleAdmission {
  const context = record(host);
  if (
    typeof context.profile !== 'string' ||
    typeof context.sessionRequired !== 'boolean' ||
    typeof record(options).internalNativeHost !== 'boolean' ||
    !['debug', 'release', 'static'].includes(options.kind)
  )
    reject('host-module-profile-invalid');
  const profile = host.profile;
  if (profile === 'diagnostic-services') {
    const checkpoint = () => {
      if (
        !options.internalNativeHost ||
        host.profile !== 'diagnostic-services' ||
        host.sessionRequired ||
        host.session !== undefined ||
        host.sessionIdentityKey !== undefined
      )
        reject('host-module-diagnostic-admission-denied');
    };
    checkpoint();
    return Object.freeze({
      captureTicket: () => {
        checkpoint();
        return undefined;
      },
      checkpoint,
      mode: 'diagnostic-services',
      // A diagnostic profile has no Session producer. Its owning Host effect and
      // policy gate provide lifecycle invalidation; it never claims a Session fence.
      subscribe: diagnosticSubscription,
    });
  }
  if (profile !== 'business' && profile !== 'internal-tools')
    reject('host-module-profile-invalid');
  if (profile === 'internal-tools' && !options.internalNativeHost)
    reject('host-module-internal-only');
  if (profile === 'business' && options.kind === 'static')
    reject('host-static-distribution-forbidden');
  if (
    !host.sessionRequired ||
    typeof host.sessionIdentityKey !== 'string' ||
    !host.sessionIdentityKey
  )
    reject('host-module-session-required');
  const identityKey = host.sessionIdentityKey,
    session = host.session;
  if (
    !session ||
    ['snapshot', 'resources', 'subscribe'].some(
      (method) => typeof record(session)[method] !== 'function',
    )
  )
    reject('host-module-session-required');
  const initial = session.resources();
  const query = initial.query,
    signal = initial.signal;
  const initialTicket = initial.capture();
  const initialAccountId = session.snapshot().accountId;
  const checkpointTicket = (): IdentityTicket => {
    if (
      host.profile !== profile ||
      !host.sessionRequired ||
      host.session !== session ||
      host.sessionIdentityKey !== identityKey
    )
      reject('host-module-session-stale');
    const resource = session.resources(),
      snapshot = session.snapshot();
    const identityKeys = Object.keys(resource.identity);
    if (
      identityKeys.length !== 3 ||
      !identityKeys.includes('environment') ||
      !identityKeys.includes('generation') ||
      !identityKeys.includes('installation') ||
      snapshot.status !== 'ready' ||
      snapshot.accountId !== initialAccountId ||
      snapshot.identityKey !== identityKey ||
      resource.identityKey !== identityKey ||
      resource.signal.aborted ||
      resource.signal !== signal ||
      resource.query !== query ||
      snapshot.installation !== resource.identity.installation ||
      snapshot.environment !== resource.identity.environment ||
      snapshot.generation !== resource.identity.generation ||
      (snapshot.expiresAt !== null && snapshot.expiresAt <= Date.now()) ||
      (profile === 'business' && snapshot.accountId === null) ||
      typeof record(resource.query).getQueryCache !== 'function' ||
      typeof resource.request !== 'function'
    )
      reject('host-module-session-stale');
    try {
      resource.assertCurrent(initialTicket);
    } catch {
      reject('host-module-fence-stale');
    }
    const captured = resource.capture();
    if (canonicalJson(captured) !== canonicalJson(initialTicket))
      reject('host-module-fence-stale');
    const latest = session.snapshot();
    if (canonicalJson(latest) !== canonicalJson(snapshot))
      reject('host-module-fence-stale');
    return captured;
  };
  checkpointTicket();
  return Object.freeze({
    captureTicket: checkpointTicket,
    checkpoint: () => {
      checkpointTicket();
    },
    identityKey,
    mode: 'managed',
    signal,
    subscribe(onInvalidated) {
      let stopped = false;
      const invalidate = () => {
        if (stopped) return;
        stopped = true;
        try {
          onInvalidated();
        } catch {
          /* Observer errors cannot restore admission. */
        }
      };
      const inspect = () => {
        try {
          checkpointTicket();
        } catch {
          invalidate();
        }
      };
      const remove = session.subscribe(inspect);
      signal.addEventListener('abort', invalidate, { once: true });
      inspect();
      return () => {
        stopped = true;
        signal.removeEventListener('abort', invalidate);
        remove();
      };
    },
  });
}
