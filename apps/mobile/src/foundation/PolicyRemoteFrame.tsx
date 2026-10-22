import type {
  ModulePolicyGate,
  MountLease,
} from '../../../../packages/foundation-module-policy/src/index.ts';
import type { ComponentType } from 'react';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import { Text } from 'react-native';

type InvalidationReason = 'fresh-realm-required' | 'policy-invalidated';
type Properties = Readonly<{
  Component: ComponentType<RemoteProps>;
  gate: ModulePolicyGate;
  lease: MountLease;
  onFoundationReady: (identity: string) => void;
  onInvalidated: (reason: InvalidationReason) => void;
}>;
type RemoteProps = { onFoundationReady?: (identity: string) => void };
function eligibility(gate: ModulePolicyGate, lease: MountLease) {
  try {
    // eslint-disable-next-line testing-library/render-result-naming-convention -- SDK policy boolean, not a Testing Library render result.
    const canRender = gate.canRender(lease);
    const snapshot = gate.leaseSnapshot(lease);
    const allowed =
      canRender &&
      (snapshot.phase === 'reserved' || snapshot.phase === 'running');
    return {
      allowed,
      reason:
        snapshot.phase === 'restart-required'
          ? ('fresh-realm-required' as const)
          : ('policy-invalidated' as const),
    };
  } catch {
    return { allowed: false, reason: 'policy-invalidated' as const };
  }
}
/** Actual render guard. Mount/health confirmation belongs to the parent owner. */
export default function PolicyRemoteFrame({
  Component,
  gate,
  lease,
  onFoundationReady,
  onInvalidated,
}: Properties) {
  useSyncExternalStore(gate.subscribe, gate.snapshot);
  const notified = useRef(new WeakMap<ModulePolicyGate, WeakSet<MountLease>>());
  const mounted = useRef(true);
  const callbacks = useRef({ gate, lease, onFoundationReady, onInvalidated });
  useLayoutEffect(() => {
    callbacks.current = { gate, lease, onFoundationReady, onInvalidated };
  }, [gate, lease, onFoundationReady, onInvalidated]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const current = eligibility(gate, lease);
  const invalidate = useCallback(
    (reason: InvalidationReason) => {
      let handled = notified.current.get(gate);
      if (handled?.has(lease)) return;
      if (!handled) {
        handled = new WeakSet<MountLease>();
        notified.current.set(gate, handled);
      }
      handled.add(lease);
      callbacks.current.onInvalidated(reason);
    },
    [gate, lease],
  );
  useEffect(() => {
    if (!current.allowed) invalidate(current.reason);
  });
  const ready = useCallback(
    (identity: string) => {
      if (
        !mounted.current ||
        callbacks.current.gate !== gate ||
        callbacks.current.lease !== lease
      )
        return;
      const latest = eligibility(gate, lease);
      if (!latest.allowed) {
        invalidate(latest.reason);
        return;
      }
      callbacks.current.onFoundationReady(identity);
    },
    [gate, lease, invalidate],
  );
  return current.allowed ? (
    <Component onFoundationReady={ready} />
  ) : (
    <Text accessibilityRole="alert">
      Module blocked · {current.reason} · restart in a fresh runtime
    </Text>
  );
}
