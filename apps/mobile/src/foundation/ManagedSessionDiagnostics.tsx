import { useEffect, useState } from 'react';
import { NativeModules, Platform, Text } from 'react-native';

import { useHostServices } from './HostContext';
import { createManagedSessionObserver } from './managed-session-observer';

/** Explicit internal-tools observer. The formal Host remains the sole producer. */
export default function ManagedSessionDiagnostics() {
  const host = useHostServices();
  const [observation, setObservation] = useState<{
    host: typeof host;
    path?: string;
    phase: string;
  }>();
  useEffect(() => {
    let alive = true;
    const isAlive = () => alive;
    let observer:
      | Awaited<ReturnType<typeof createManagedSessionObserver>>
      | undefined;
    const run = async () => {
      if (host.profile !== 'internal-tools')
        throw new Error('managed-observation-internal-only');
      const capabilities = await (
        NativeModules.FoundationDebug as {
          getCapabilities(): Promise<{ internalHost: boolean }>;
        }
      ).getCapabilities();
      if (!isAlive()) return;
      observer = await createManagedSessionObserver({
        digest: (text) =>
          (
            NativeModules.FoundationSecurity as {
              sha256(value: string): Promise<string>;
            }
          ).sha256(text),
        host,
        internalNativeHost: capabilities.internalHost,
        onStatus: (result) => {
          if (isAlive())
            setObservation({ host, path: result.path, phase: result.phase });
        },
        platform: Platform.OS === 'android' ? 'android' : 'ios',
        write: (path, value) =>
          (
            NativeModules.FoundationFiles as {
              writeTextAtomic(path: string, text: string): Promise<void>;
            }
          ).writeTextAtomic(path, value),
      });
      if (!isAlive()) await observer.dispose();
    };
    void run().catch(() => {
      if (isAlive()) setObservation({ host, phase: 'blocked' });
    });
    return () => {
      alive = false;
      void observer?.dispose().catch(() => {});
    };
  }, [host]);
  const phase = observation?.host === host ? observation.phase : 'pending';
  return (
    <Text>
      Managed session: {phase} · readonly historical snapshot
      {observation?.host === host && observation.path
        ? ' · ' + observation.path
        : ''}
    </Text>
  );
}
