import type { NativeModuleFileBinding } from '@foundation/module-runtime/native-storage';
import type { NativeDebugBinding } from '@foundation/native-debug';

import { useEffect, useRef, useState } from 'react';
import { NativeModules, Pressable, Text, View } from 'react-native';

import { ModuleScope } from '@foundation/core';
import { createNativeDebug } from '@foundation/native-debug';

type Props = { readonly onLink?: (link: string) => Promise<void> };
const LOCK_TIMEOUT = 3000;
const CONTENDER_TIMEOUT = 100;
const BOOT_FILE = 'pointers/host-diagnostics/boot.json';
export default function NativeDebugDiagnostics({ onLink = undefined }: Props) {
  const [status, setStatus] = useState('loading');
  const [boot, setBoot] = useState('loading');
  const [lockStatus, setLockStatus] = useState('loading');
  const [enabled, setEnabled] = useState(false);
  const [scanAvailable, setScanAvailable] = useState(false);
  const debugReference =
    useRef<ReturnType<typeof createNativeDebug>>(undefined);
  useEffect(() => {
    let active = true;
    const owner = new ModuleScope({
      moduleId: 'native-debug-lab',
      sessionId: `boot-${Date.now()}`,
    });
    const debug = createNativeDebug(
      NativeModules.FoundationDebug as NativeDebugBinding,
      owner,
    );
    debugReference.current = debug;
    const files = NativeModules.FoundationFiles as NativeModuleFileBinding;
    const run = async () => {
      const capabilities = await debug.capabilities();
      if (active) {
        setEnabled(capabilities.internalHost);
        setScanAvailable(capabilities.scan);
        setStatus(
          `internal:${capabilities.internalHost} · camera:${capabilities.scan} · reload:${capabilities.reload}`,
        );
      }
      const token = await files.acquireModuleLock(
        'foundation-boot',
        LOCK_TIMEOUT,
      );
      try {
        const text = await files.readText(BOOT_FILE);
        const old =
          text === null ? 0 : (JSON.parse(text) as { count: number }).count;
        if (!Number.isSafeInteger(old) || old < 0)
          throw new Error('Invalid boot ledger');
        await files.writeTextAtomic(
          BOOT_FILE,
          JSON.stringify({ count: old + 1 }),
        );
        if (active) setBoot(String(old + 1));
        let blocked = false;
        try {
          const unexpected = await files.acquireModuleLock(
            'foundation-boot',
            CONTENDER_TIMEOUT,
          );
          await files.releaseModuleLock(unexpected);
        } catch {
          blocked = true;
        }
        if (!blocked) throw new Error('Concurrent lock was not excluded');
      } finally {
        await files.releaseModuleLock(token);
      }
      const after = await files.acquireModuleLock(
        'foundation-boot',
        LOCK_TIMEOUT,
      );
      await files.releaseModuleLock(after);
      if (active) setLockStatus('exclusive · released');
    };
    void run().catch(() => {
      if (active) setStatus('diagnostic-failed');
    });
    return () => {
      active = false;
      owner.dispose();
      debugReference.current = undefined;
    };
  }, []);
  const handleReload = () => {
    void debugReference.current
      ?.reload()
      .then(() => {
        setStatus('reload-accepted');
      })
      .catch(() => {
        setStatus('reload-rejected');
      });
  };
  const handleScan = () => {
    void debugReference.current
      ?.scan()
      .then(async (link) => {
        if (onLink) await onLink(link);
        setStatus('scan-delivered');
      })
      .catch((error: unknown) => {
        setStatus(error instanceof Error ? error.message : 'scan-failed');
      });
  };
  return (
    <View style={{ gap: 8 }}>
      <Text>
        Native debug: {status} · JS boot: {boot} · OS lock: {lockStatus}
      </Text>
      <View style={{ flexDirection: 'row', gap: 16 }}>
        <Pressable
          accessibilityRole="button"
          disabled={!enabled || !scanAvailable || !onLink}
          onPress={handleScan}
        >
          <Text>Scan module QR</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!enabled}
          onPress={handleReload}
        >
          <Text>Reload RN</Text>
        </Pressable>
      </View>
    </View>
  );
}
