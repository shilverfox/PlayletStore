import type { Snapshot } from '../../../../packages/foundation-config/src/index.ts';
import type { NativeConfigFiles } from '../../../../packages/foundation-config/src/native-storage.ts';

import { useEffect, useRef, useState } from 'react';
import { NativeModules, Platform, Pressable, Text, View } from 'react-native';
import { z } from 'zod';

import fixture from './configFixture.json';
import { useHostServices } from './HostContext';

const REFRESH_MS = 3000;
const MAX_REFRESHES = 120;
const REPORT = 'staging/config-diagnostic-report.json';
const codeSchema = z.object({
  code: z.string().regex(/^[A-Za-z][\w-]{0,63}$/),
});
export default function ConfigDiagnostics({
  recoveryRequested = false,
}: {
  readonly recoveryRequested?: boolean;
}) {
  const host = useHostServices();
  const [status, setStatus] = useState('disabled');
  const [canRecover, setCanRecover] = useState(false);
  const recovery = useRef<() => void>(() => {});
  useEffect(() => {
    if (!fixture.enabled) return;
    let alive = true;
    const isAlive = () => alive;
    let completed = false;
    let permitted = false;
    let attempts = 0;
    let recovering = false;
    const isRecovering = () => recovering;
    let recoveryCompleted = false;
    let recoveryAttempts = 0;
    let refreshing: Promise<void> = Promise.resolve();
    const configuration = host.configuration;
    const client = configuration?.client;
    let remove: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let writer = Promise.resolve();
    let initial: Snapshot['status'] | undefined;
    const controller = new AbortController();
    const isAborted = () => controller.signal.aborted;
    const rows: Record<string, boolean> = {};
    const codes: Record<string, string> = {};
    const files = NativeModules.FoundationFiles as NativeConfigFiles;
    const report = () => {
      if (!alive || !permitted) return;
      const snapshot = client?.snapshot();
      const document = JSON.stringify({
        attempts,
        cacheInitial: initial ?? 'unavailable',
        codes: { ...codes },
        completed,
        observedAt: Date.now(),
        platform: Platform.OS,
        producerOnly: true,
        recoveryAttempts,
        recoveryCompleted,
        rows: { ...rows },
        scopeKey: client?.scopeKey ?? 'unavailable',
        snapshot: snapshot && client
          ? {
              aEnabled: client.isModuleEnabled('demo_a'),
              bEnabled: client.isModuleEnabled('demo_b'),
              expiresAt: snapshot.expiresAt,
              recoveryEnabled: client.isModuleEnabled('host-recovery'),
              revision: snapshot.revision,
              status: snapshot.status,
            }
          : undefined,
      });
      writer = writer
        .then(() => files.writeTextAtomic(REPORT, document))
        .catch(() => {
          if (alive) setStatus('report-write-failed');
        });
      setStatus(
        `${snapshot?.status ?? 'initializing'} · revision ${snapshot?.revision ?? 0} · ${attempts}/${MAX_REFRESHES}`,
      );
    };
    const recordError = (name: string, error: unknown) => {
      const parsed = codeSchema.safeParse(error);
      codes[name] = parsed.success
        ? parsed.data.code
        : 'CONFIG_DIAGNOSTIC_FAILED';
    };
    const refresh = async () => {
      if (!alive || !configuration || recovering || attempts >= MAX_REFRESHES) return;
      attempts++;
      try {
        await configuration.refresh();
        delete codes.refresh;
      } catch (error) {
        recordError('refresh', error);
      } finally {
        completed = true;
        if (isAlive()) {
          report();
          if (!isRecovering() && attempts < MAX_REFRESHES)
            timer = setTimeout(() => {
              refreshing = refresh();
            }, REFRESH_MS);
        }
      }
    };
    const recoverTrusted = async () => {
      if (!alive || !permitted || !configuration || recovering) return;
      recovering = true;
      recoveryCompleted = false;
      recoveryAttempts++;
      clearTimeout(timer);
      setCanRecover(false);
      try {
        await refreshing;
        clearTimeout(timer);
        if (isAborted() || !isAlive()) return;
        await configuration.recoverTrusted();
        rows.recoverTrusted = true;
        delete codes.recovery;
      } catch (error) {
        rows.recoverTrusted = false;
        recordError('recovery', error);
      } finally {
        recovering = false;
        recoveryCompleted = true;
        if (isAlive()) {
          setCanRecover(true);
          report();
          if (!recoveryRequested && attempts < MAX_REFRESHES)
            timer = setTimeout(() => {
              refreshing = refresh();
            }, REFRESH_MS);
        }
      }
    };
    recovery.current = () => {
      void recoverTrusted();
    };
    const start = async () => {
      const capabilities = await (
        NativeModules.FoundationDebug as {
          getCapabilities(): Promise<{ internalHost: boolean }>;
        }
      ).getCapabilities();
      permitted = capabilities.internalHost;
      if (!permitted || controller.signal.aborted || !isAlive()) return;
      if (!configuration || !client) throw new Error('host-config-unavailable');
      setCanRecover(true);
      rows.initialized = true;
      initial = configuration.initialStatus;
      rows.nativeCacheReadable = initial !== 'storage-error';
      remove = client.subscribe((snapshot) => {
        rows.nativeCacheReadable = snapshot.status !== 'storage-error';
        rows.protectedRecoveryEnabled =
          client.isModuleEnabled('host-recovery');
        rows.latestPolicyAccepted =
          snapshot.status === 'fresh' || snapshot.status === 'cached';
        report();
      });
      report();
      refreshing = refresh();
      await refreshing;
      // Only an explicit native internal-host CLI request initiates this operation.
      // A normal startup or refresh never repairs an untrusted cache automatically.
      if (recoveryRequested && isAlive()) await recoverTrusted();
    };
    void start().catch((error: unknown) => {
      completed = true;
      rows.initialized = false;
      recordError('initialization', error);
      report();
    });
    return () => {
      alive = false;
      recovery.current = () => {};
      clearTimeout(timer);
      controller.abort();
      remove?.();
    };
  }, [host, recoveryRequested]);
  return (
    <View>
      <Text>Config diagnostics (policy only): {status}</Text>
      <Pressable
        accessibilityRole="button"
        disabled={!canRecover}
        onPress={() => {
          recovery.current();
        }}
      >
        <Text>在线验证并恢复配置</Text>
      </Pressable>
    </View>
  );
}
