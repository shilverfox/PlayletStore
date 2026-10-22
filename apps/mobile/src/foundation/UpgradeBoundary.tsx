import type { ReactNode } from 'react';

import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';

import { UpgradeGuide } from '../../../../packages/foundation-app-upgrade/src/UpgradeGuide';
import { useHostServices } from './HostContext';

const CLOSED = Object.freeze({ canMount: false, restartRequired: false });
const closedSnapshot = () => CLOSED;
const ignore = () => {};
const subscribeClosed = () => ignore;
/** Recovery UI is outside this boundary. No business effect mounts before compatibility admission. */
export default function UpgradeBoundary({
  children,
}: {
  readonly children: ReactNode;
}) {
  const host = useHostServices();
  const upgrade = host.upgrade;
  const state = useSyncExternalStore(
    upgrade?.admission.subscribe ?? subscribeClosed,
    upgrade?.admission.snapshot ?? closedSnapshot,
    closedSnapshot,
  );
  const [localClosed, setLocalClosed] = useState(false);
  const allowed =
    !host.upgradeRequired || Boolean(upgrade && state.canMount && !localClosed);
  useLayoutEffect(() => {
    if (allowed && upgrade) {
      try {
        upgrade.admission.markEntered();
      } catch {
        // Close synchronously before paint if admission changes during commit.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setLocalClosed(true);
      }
    }
  }, [allowed, upgrade]);
  return (
    <View style={{ gap: 12 }}>
      {upgrade ? (
        <UpgradeGuide
          client={upgrade.client}
          onRecovery={() => {
            setLocalClosed(true);
          }}
        />
      ) : host.upgradeRequired ? (
        <Text>升级策略无法验证。内置恢复入口仍可用。</Text>
      ) : undefined}
      {state.restartRequired || localClosed ? (
        <Text>请重新启动应用，或使用下方内置恢复入口。</Text>
      ) : undefined}
      {allowed ? children : undefined}
    </View>
  );
}
