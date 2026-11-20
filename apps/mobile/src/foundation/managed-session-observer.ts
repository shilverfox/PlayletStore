import type { PortableHostSnapshot } from './host-session-port';
import type { HostServices } from './HostContext';

import { canonicalJson } from '@foundation/module-runtime';

import { createHostModuleAdmission } from './host-module-admission';

const SNAPSHOT_LIMIT = 64;
const globalSequence = globalThis as {
  __foundationManagedObservationSequence?: number;
} & typeof globalThis;
export type ManagedSessionObservation = Readonly<{
  boundaries: {
    nativeCAS: false;
    nativeSessionMutation: false;
    readonly: true;
    uniqueSnapshot: true;
  };
  checks: { id: string; passed: boolean }[];
  completed: boolean;
  observedAt: number;
  observerScope: { processNonce: string; realmId: string };
  phase: 'blocked' | 'completed';
  platform: 'android' | 'ios';
  profile: 'internal-tools';
  protocol: 'managed-session-readonly-v1';
  resources: {
    identityMatches: boolean;
    live: boolean;
    networkBound: boolean;
    queryBound: boolean;
    ticketCurrent: boolean;
  };
  schemaVersion: 1;
  sequence: number;
  snapshot: null | PortableHostSnapshot;
}>;
function nextSequence() {
  const previous = globalSequence.__foundationManagedObservationSequence ?? 0;
  if (
    !Number.isSafeInteger(previous) ||
    previous < 0 ||
    previous >= Number.MAX_SAFE_INTEGER
  )
    throw new Error('managed-observation-sequence-invalid');
  return (globalSequence.__foundationManagedObservationSequence = previous + 1);
}
/** Immutable historical observations, not a mutable 'latest' pointer or native CAS.
 * No attach/begin/auth/Query/Image/storage mutation is performed. */
export async function createManagedSessionObserver(options: {
  digest(text: string): Promise<string>;
  host: HostServices;
  internalNativeHost: boolean;
  onStatus?: (value: {
    path: string;
    phase: 'blocked' | 'completed';
    sequence: number;
  }) => void;
  platform: 'android' | 'ios';
  write(path: string, value: string): Promise<void>;
}) {
  const { host, internalNativeHost, onStatus, platform } = options;
  if (host.profile !== 'internal-tools' || !internalNativeHost)
    throw new Error('managed-observation-internal-only');
  const admission = createHostModuleAdmission(host, {
    internalNativeHost,
    kind: 'debug',
  });
  const initialFence = admission.captureTicket();
  if (admission.mode !== 'managed' || !initialFence || !host.session)
    throw new Error('managed-observation-session-required');
  const session = host.session;
  const observerScope = {
    processNonce: initialFence.realm.processNonce,
    realmId: initialFence.realm.realmId,
  };
  const domain = await options.digest(canonicalJson(observerScope));
  if (!/^[\da-f]{64}$/.test(domain))
    throw new Error('managed-observation-domain-invalid');
  let active = true,
    count = 0,
    fingerprint: string | undefined,
    newest = 0;
  let tail: Promise<void> = Promise.resolve();
  const capture = () => {
    let admitted = false;
    try {
      admission.checkpoint();
      admitted = active;
    } catch {
      /* Invalid facts remain observable without authorizing IO. */
    }
    // eslint-disable-next-line unicorn/no-null -- The public JSON report explicitly records an unavailable snapshot.
    let snapshot: ManagedSessionObservation['snapshot'] = null;
    try {
      const source = session.snapshot();
      if (
        typeof source.identityKey === 'string' &&
        ['blocked', 'disposed', 'ready', 'restoring', 'transitioning'].includes(
          source.status,
        )
      )
        snapshot = {
          accountId: source.accountId,
          environment: source.environment,
          expiresAt: source.expiresAt,
          generation: source.generation,
          identityKey: source.identityKey,
          installation: source.installation,
          status: source.status,
        };
    } catch {
      /* Never serialize provider errors or unknown/private fields. */
    }
    const resources = {
      identityMatches: false,
      live: false,
      networkBound: false,
      queryBound: false,
      ticketCurrent: false,
    };
    if (admitted) {
      const resource = session.resources();
      resources.live = !resource.signal.aborted;
      resources.queryBound = typeof resource.query.getQueryCache === 'function';
      resources.networkBound = typeof resource.request === 'function';
      resources.identityMatches =
        resource.identityKey === host.sessionIdentityKey;
      resources.ticketCurrent =
        canonicalJson(admission.captureTicket()) ===
        canonicalJson(initialFence);
    }
    const completed =
      admitted &&
      snapshot?.status === 'ready' &&
      Object.values(resources).every(Boolean);
    return {
      checks: [
        { id: 'native-internal-tools', passed: true },
        { id: 'observer-active', passed: active },
        { id: 'managed-admission-current', passed: admitted },
        { id: 'public-snapshot-ready', passed: snapshot?.status === 'ready' },
        ...Object.entries(resources).map(([id, passed]) => ({ id, passed })),
      ],
      completed,
      phase: completed ? ('completed' as const) : ('blocked' as const),
      resources,
      snapshot,
    };
  };
  const observe = () => {
    const captured = capture(),
      key = canonicalJson(captured);
    if (key === fingerprint) return;
    if (count >= SNAPSHOT_LIMIT) {
      if (active) onStatus?.({ path: '', phase: 'blocked', sequence: newest });
      return;
    }
    count++;
    fingerprint = key;
    const observedAt = Date.now(),
      sequence = nextSequence();
    newest = sequence;
    tail = tail
      .catch(() => {})
      .then(async () => {
        let selected = captured;
        if (selected.completed) {
          try {
            admission.checkpoint();
            if (!active) selected = capture();
          } catch {
            selected = capture();
          }
        }
        const report: ManagedSessionObservation = {
          observedAt: selected === captured ? observedAt : Date.now(),
          protocol: 'managed-session-readonly-v1',
          schemaVersion: 1,
          sequence,
          ...selected,
          boundaries: {
            nativeCAS: false,
            nativeSessionMutation: false,
            readonly: true,
            uniqueSnapshot: true,
          },
          observerScope,
          platform,
          profile: 'internal-tools',
        };
        const path =
          'staging/managed-session-' +
          domain +
          '-' +
          String(sequence) +
          '.json';
        await options.write(path, canonicalJson(report));
        if (selected.completed) {
          try {
            admission.checkpoint();
          } catch {
            observe();
          }
        }
        if (active && sequence === newest)
          onStatus?.({ path, phase: report.phase, sequence });
      });
    void tail.catch(() => {
      if (active && sequence === newest)
        onStatus?.({ path: '', phase: 'blocked', sequence });
    });
  };
  const removeSession = session.subscribe(observe);
  const removeAdmission = admission.subscribe(observe);
  observe();
  return {
    dispose: async () => {
      if (!active) return tail;
      active = false;
      removeSession();
      removeAdmission();
      observe();
      await tail;
    },
    settled: () => tail,
  };
}
