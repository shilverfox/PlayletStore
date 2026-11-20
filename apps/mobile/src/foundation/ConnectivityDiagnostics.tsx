import type { NativeConfigFiles } from '@foundation/config/native-storage';
import type { Connectivity, Observation } from '@foundation/connectivity';

import { useEffect, useState } from 'react';
import { NativeModules, Platform, Text } from 'react-native';

import { useHostServices } from './HostContext';

const REPORT = 'staging/connectivity-diagnostic-report.json';
const HISTORY_LIMIT = 128;
/** Observes real OS provider state; connection is not a server reachability claim. */
export default function ConnectivityDiagnostics() {
  const host = useHostServices();
  const [status, setStatus] = useState('initializing');
  useEffect(() => {
    let alive = true;
    let writer = Promise.resolve();
    const history: { observedAt: number; state: Connectivity }[] = [];
    const files = NativeModules.FoundationFiles as NativeConfigFiles;
    const remove = host.connectivity.subscribe((observation: Observation) => {
      if (!alive) return;
      if (observation.kind === 'state') {
        history.push({ observedAt: Date.now(), state: observation.state });
        if (history.length > HISTORY_LIMIT) history.shift();
        const state = observation.state;
        setStatus(
          `${state.connection} · ${state.type} · OS validation:${state.validated} · sequence:${state.sequence}`,
        );
      } else setStatus(`closed · ${observation.reason}`);
      const document = JSON.stringify({
        completed: observation.kind === 'state',
        history: [...history],
        observation,
        observedAt: Date.now(),
        platform: Platform.OS,
        schemaVersion: 1,
        serverReachabilityClaim: false,
      });
      writer = writer
        .then(() => files.writeTextAtomic(REPORT, document))
        .catch(() => {
          if (alive) setStatus('report-write-failed');
        });
    });
    return () => {
      alive = false;
      remove();
    };
  }, [host]);
  return <Text>OS network: {status}</Text>;
}
