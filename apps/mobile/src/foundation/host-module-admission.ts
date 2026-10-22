import type { SessionFence } from '../../../../packages/foundation-session/src/fenced-v2.ts';
import type { HostServices } from './HostContext';

import { canonicalJson } from '../../../../packages/foundation-module-runtime/src/index.ts';
import { validatePublicSessionV2 } from '../../../../packages/foundation-session/src/fenced-v2.ts';
import { hostSessionIdentityKey } from './host-session';

export type HostModuleAdmission = Readonly<{
  captureFence(): SessionFence | undefined;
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
      captureFence: () => {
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
  const initial = session.resources(),
    initialState = validatePublicSessionV2(session.snapshot().session);
  const network = initial.network,
    query = initial.query,
    signal = initial.signal;
  const initialFence = initialState.fence;
  let revision = initialFence.revision;
  const checkpointFence = (): SessionFence => {
    if (
      host.profile !== profile ||
      !host.sessionRequired ||
      host.session !== session ||
      host.sessionIdentityKey !== identityKey
    )
      reject('host-module-session-stale');
    const snapshot = session.snapshot(),
      state = validatePublicSessionV2(snapshot.session);
    const resource = session.resources();
    const live = record(resource);
    if (
      snapshot.status !== 'ready' ||
      state.cleanupPending ||
      !['anonymous', 'authenticated'].includes(state.phase) ||
      state.fence.generation < 1 ||
      state.fence.revision < revision ||
      (state.expiresAt !== null && state.expiresAt <= Date.now()) ||
      snapshot.identityKey !== identityKey ||
      resource.identityKey !== identityKey ||
      hostSessionIdentityKey(resource.identity) !== identityKey ||
      resource.identity.appId !== host.appInfo.appId ||
      resource.identity.installation !== state.fence.installation ||
      resource.identity.environment !== state.fence.environment ||
      resource.identity.generation !== state.fence.generation ||
      resource.identity.accountId !== state.accountId ||
      resource.signal.aborted ||
      resource.signal !== signal ||
      resource.query !== query ||
      resource.network !== network ||
      typeof live.captureFence !== 'function' ||
      typeof record(live.query).getQueryCache !== 'function' ||
      typeof record(live.network).request !== 'function' ||
      ['bootId', 'realmId', 'installation', 'environment', 'generation'].some(
        (key) =>
          state.fence[key as keyof SessionFence] !==
          initialFence[key as keyof SessionFence],
      )
    )
      reject('host-module-session-stale');
    const captured = resource.captureFence();
    // Refresh can change revision. Compare with the latest coordinated public
    // fence, never the revision captured when this consumer was first admitted.
    const latest = session.snapshot();
    const latestState = validatePublicSessionV2(latest.session);
    if (
      latest.status !== 'ready' ||
      latest.identityKey !== identityKey ||
      canonicalJson(captured) !== canonicalJson(state.fence) ||
      canonicalJson(captured) !== canonicalJson(latestState.fence) ||
      canonicalJson(state) !== canonicalJson(latestState)
    )
      reject('host-module-fence-stale');
    revision = state.fence.revision;
    return Object.freeze({ ...captured });
  };
  checkpointFence();
  return Object.freeze({
    captureFence: checkpointFence,
    checkpoint: () => {
      checkpointFence();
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
          checkpointFence();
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
