import type { NativeConfigFiles } from '../../../../packages/foundation-config/src/native-storage.ts';
import type { NativeDebugBinding } from '../../../../packages/foundation-native-debug/src/index.ts';
import type {
  Owner,
  PermissionStatus,
} from '../../../../packages/foundation-permissions/src/index.ts';

import { useEffect, useState } from 'react';
import { NativeModules, Platform, Pressable, Text, View } from 'react-native';

import { useHostServices } from './HostContext';

const REPORT = 'staging/permissions-diagnostic-report.json';
const TIMEOUT_MS = 4000;
const HISTORY_LIMIT = 64;
/** Explicit internal diagnostic; mounting observes permission without displaying an OS prompt. */
export default function PermissionsDiagnostics({
  requestOnStart = false,
}: {
  readonly requestOnStart?: boolean;
}) {
  const host = useHostServices();
  const [status, setStatus] = useState('initializing');
  const [actions, setActions] = useState<{
    cancel: () => void;
    read: () => void;
    request: () => void;
    settings: () => void;
  }>();
  useEffect(() => {
    let alive = true;
    let internalHost = false;
    let active: Owner | undefined;
    let sequence = 0;
    let writer = Promise.resolve();
    const sessionId = `permissions-${Date.now()}`;
    const history: unknown[] = [];
    const files = NativeModules.FoundationFiles as NativeConfigFiles;
    const code = (error: unknown) =>
      error instanceof Error && /^E_[A-Z_]+$/.test(error.message)
        ? error.message
        : 'E_NATIVE';
    const persist = (
      operation: string,
      state?: Readonly<PermissionStatus>,
      error?: string,
    ) => {
      if (!alive) return;
      history.push({
        errorCode: error,
        observedAt: Date.now(),
        operation,
        state,
      });
      if (history.length > HISTORY_LIMIT) history.shift();
      setStatus(
        error ??
          `${state?.status ?? 'opened'} · canRequest:${state?.canRequest ?? false}`,
      );
      const report = JSON.stringify({
        completed: true,
        errorCode: error,
        history: [...history],
        internalHost,
        observedAt: Date.now(),
        permissionRequestSettled: operation === 'request' && !error,
        platform: Platform.OS,
        rows: [{ name: `actual-${operation}`, passed: !error }],
        schemaVersion: 1,
        settingsOpenedDoesNotMeanGranted: true,
        state,
        systemDialogShownClaim: false,
      });
      writer = writer
        .then(() => files.writeTextAtomic(REPORT, report))
        .catch(() => {
          if (alive) setStatus('report-write-failed');
        });
    };
    const run = async (operation: 'read' | 'request' | 'settings') => {
      if (!alive || active) return;
      if (operation !== 'read' && !internalHost) {
        persist(operation, undefined, 'E_NOT_INTERNAL');
        return;
      }
      const owner = {
        moduleId: 'permissions-diagnostic',
        requestId: `${sessionId}-${++sequence}`,
        sessionId,
      };
      active = owner;
      setStatus(`${operation} · pending`);
      try {
        if (operation === 'settings') {
          await host.permissions.openSettings(owner);
          persist(operation);
        } else {
          const state =
            operation === 'request'
              ? await host.permissions.request({
                  ...owner,
                  permission: 'camera',
                  protocolVersion: 1,
                  scene: 'qr-scan',
                })
              : await host.permissions.getStatus(owner);
          persist(operation, state);
        }
      } catch (error) {
        persist(operation, undefined, code(error));
      } finally {
        if (active === owner) active = undefined;
      }
    };
    const cancel = () => {
      if (active) void host.permissions.cancel(active).catch(() => {});
    };
    setActions({
      cancel,
      read: () => {
        void run('read');
      },
      request: () => {
        void run('request');
      },
      settings: () => {
        void run('settings');
      },
    });
    const initialize = async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const capabilities = await Promise.race([
          (
            NativeModules.FoundationDebug as NativeDebugBinding
          ).getCapabilities(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reject(new Error('E_TIMEOUT'));
            }, TIMEOUT_MS);
          }),
        ]);
        if (!alive) return;
        internalHost = capabilities.internalHost;
        await run(requestOnStart ? 'request' : 'read');
      } catch (error) {
        persist('read', undefined, code(error));
      } finally {
        clearTimeout(timer);
      }
    };
    void initialize();
    return () => {
      alive = false;
      cancel();
    };
  }, [host, requestOnStart]);
  return (
    <View style={{ gap: 8 }}>
      <Text>Camera permission: {status}</Text>
      <Pressable accessibilityRole="button" onPress={actions?.read}>
        <Text>读取当前相机权限</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={actions?.request}>
        <Text>申请扫码相机权限</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={actions?.cancel}>
        <Text>取消当前权限操作</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={actions?.settings}>
        <Text>打开应用权限设置</Text>
      </Pressable>
    </View>
  );
}
