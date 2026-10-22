import type {
  EntryPermit,
  MountLease,
} from '../../../../packages/foundation-module-policy/src/index.ts';
import type { HostModuleAdmission } from './host-module-admission';
import type { HostServices } from './HostContext';
import type { ComponentType } from 'react';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NativeModules, Text } from 'react-native';

import { createHostModuleAdmission } from './host-module-admission';
import { useHostServices } from './HostContext';
import PolicyRemoteFrame from './PolicyRemoteFrame';

type RemoteProps = { onFoundationReady?: (identity: string) => void };
type Selection = { Component: ComponentType<RemoteProps>; lease: MountLease };
/** Compiled internal demo entry; formal distribution uses signed ReleaseHost. */
export default function StaticModuleHost() {
  const host = useHostServices();
  const currentHost = useRef(host);
  useLayoutEffect(() => {
    currentHost.current = host;
  }, [host]);
  const configuration = host.configuration;
  const [selection, setSelection] = useState<Selection>();
  const [status, setStatus] = useState('initializing');
  const admissionReference = useRef<{
    admission: HostModuleAdmission;
    host: HostServices;
  }>(undefined);
  const actions = useRef<{
    invalidate: () => void;
    ready: (identity: string) => void;
  }>({ invalidate: () => {}, ready: () => {} });
  useEffect(() => {
    let alive = true;
    const isAlive = () => alive && currentHost.current === host;
    let stopped = false;
    let ready = false;
    let reserving = false;
    let permit: EntryPermit | undefined;
    let lease: MountLease | undefined;
    let remove: (() => void) | undefined;
    let removeSession: (() => void) | undefined;
    const controller = new AbortController();
    const gate = configuration?.policy;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      controller.abort();
      if (isAlive()) {
        setSelection(undefined);
        setStatus('policy-stopped · fresh-realm-required');
      }
    };
    const eligible = () => {
      if (!gate) return false;
      try {
        if (admissionReference.current?.host !== host) return false;
        admissionReference.current.admission.checkpoint();
        if (lease) {
          // eslint-disable-next-line testing-library/render-result-naming-convention -- SDK eligibility is a boolean, not a testing-library render result.
          const renderable = gate.canRender(lease);
          const phase = gate.leaseSnapshot(lease).phase;
          return renderable && (phase === 'reserved' || phase === 'running');
        }
        if (permit) gate.checkpoint(permit);
        return Boolean(permit);
      } catch {
        return false;
      }
    };
    const run = async () => {
      const capabilities = await (
        NativeModules.FoundationDebug as {
          getCapabilities(): Promise<{ internalHost: boolean }>;
        }
      ).getCapabilities();
      if (!isAlive()) return;
      const admission = createHostModuleAdmission(host, {
        internalNativeHost: capabilities.internalHost,
        kind: 'static',
      });
      admissionReference.current = { admission, host };
      removeSession = admission.subscribe(stop);
      admission.checkpoint();
      if (!configuration || !gate) throw new Error('module-policy-unavailable');
      try {
        await configuration.refresh();
      } catch {
        /* Signed cached policy can still admit the entry. */
      }
      if (!isAlive()) return;
      admission.checkpoint();
      permit = gate.begin(['demo_b'], {
        generation: gate.generation,
        kind: 'static',
        signal: controller.signal,
      });
      remove = gate.subscribe(() => {
        if (!reserving && !eligible()) stop();
      });
      const remote = await gate.run(permit, async () => {
        admission.checkpoint();
        return import('demo_b/App');
      });
      if (!isAlive() || !eligible()) return;
      reserving = true;
      try {
        lease = gate.reserveMount(permit);
      } finally {
        reserving = false;
      }
      if (!eligible()) {
        stop();
        return;
      }
      if (isAlive()) {
        setSelection({ Component: remote.default, lease });
        setStatus('rendering');
      }
    };
    void run().catch(() => {
      if (alive && !stopped)
        setStatus('blocked · module-policy-or-load-unavailable');
    });
    // The selected frame receives a handler tied to this exact lifetime below.
    actions.current.ready = (identity) => {
      if (!isAlive() || ready || identity !== 'demo_b:v1' || !lease || !gate)
        return;
      if (!eligible()) {
        stop();
        return;
      }
      try {
        gate.confirmMounted(lease);
      } catch {
        stop();
        return;
      }
      if (stopped || !eligible()) {
        stop();
        return;
      }
      ready = true;
      setStatus('mounted · policy-controlled · internal-static-demo');
    };
    actions.current.invalidate = stop;
    return () => {
      alive = false;
      controller.abort();
      remove?.();
      removeSession?.();
      if (admissionReference.current?.host === host)
        admissionReference.current = undefined;
      if (gate && lease) {
        try {
          gate.release(lease);
        } catch {
          /* Owner already closed. */
        }
      } else if (gate && permit) {
        try {
          gate.cancel(permit);
        } catch {
          /* Already revoked. */
        }
      }
    };
  }, [configuration, host]);
  let admitted = false;
  try {
    if (admissionReference.current?.host === host) {
      admissionReference.current.admission.checkpoint();
      admitted = true;
    }
  } catch {
    /* A previously selected remote cannot render after identity retirement. */
  }
  return admitted && configuration && selection ? (
    <PolicyRemoteFrame
      Component={selection.Component}
      gate={configuration.policy}
      lease={selection.lease}
      onFoundationReady={(identity) => {
        actions.current.ready(identity);
      }}
      onInvalidated={() => {
        actions.current.invalidate();
      }}
    />
  ) : (
    <Text>Module B: {status}</Text>
  );
}
