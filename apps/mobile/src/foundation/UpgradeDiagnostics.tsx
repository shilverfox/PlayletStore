import { useEffect, useState } from 'react';
import { NativeModules, Platform, Pressable, Text, View } from 'react-native';

import { UpgradeGuide } from '../../../../packages/foundation-app-upgrade/src/UpgradeGuide';
import { useHostServices } from './HostContext';

export default function UpgradeDiagnostics() {
  const host = useHostServices();
  const [status, setStatus] = useState('not-configured');
  const [recovery, setRecovery] = useState(false);
  useEffect(() => {
    const upgrade = host.upgrade;
    if (!upgrade) return;
    let alive = true;
    let writer = Promise.resolve();
    let admitted = 0;
    let denied = 0;
    const files = NativeModules.FoundationFiles as {
      writeTextAtomic(path: string, text: string): Promise<void>;
    };
    const persist = () => {
      if (!alive) return;
      const snapshot = upgrade.client.snapshot();
      setStatus(
        `${snapshot.phase} · revision:${snapshot.revision} · action:${snapshot.action}`,
      );
      const report = JSON.stringify({
        actualBinaryBuild: host.appInfo.buildId,
        actualBinaryVersion: host.appInfo.hostVersion,
        completed: true,
        dispatchedWork: admitted,
        installedUpgradeClaim: false,
        observedAt: Date.now(),
        platform: Platform.OS,
        rejectedEntries: denied,
        schemaVersion: 1,
        snapshot,
      });
      writer = writer
        .then(() =>
          files.writeTextAtomic(
            'staging/upgrade-diagnostic-report.json',
            report,
          ),
        )
        .catch(() => {
          if (alive) setStatus('report-write-failed');
        });
    };
    const remove = upgrade.client.subscribe(persist);
    // This counter is an admission probe, not a downloaded/executed bundle.
    void upgrade.client
      .runModuleEntry(() => {
        admitted++;
        return Promise.resolve();
      })
      .catch(() => {
        denied++;
      })
      .finally(persist);
    persist();
    return () => {
      alive = false;
      remove();
    };
  }, [host]);
  return (
    <View style={{ gap: 12 }}>
      <Text>Host upgrade: {status}</Text>
      {host.upgrade ? (
        <UpgradeGuide
          client={host.upgrade.client}
          onRecovery={() => {
            setRecovery(true);
          }}
        />
      ) : undefined}
      {recovery ? (
        <Text>已进入本地恢复区域；受管模块未因此放行。</Text>
      ) : undefined}
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          void host.upgrade?.client.recoverTrusted().catch(() => {});
        }}
      >
        <Text>在线验证并恢复升级策略</Text>
      </Pressable>
    </View>
  );
}
