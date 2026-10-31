import { NativeModules, Platform, Text, View } from 'react-native';
import { useEffect, useMemo, useState } from 'react';
import {
  readNativeRuntimeCompatibility,
  type NativeRuntimeCompatibility,
} from '@foundation/app-info';
import BootHostRuntime from '../foundation/BootHostRuntime';
import { HostSiteProvider } from '../foundation/HostSiteContext';
import { useHostServices } from '../foundation/HostContext';
import UpgradeBoundary from '../foundation/UpgradeBoundary';
import { productionHostConfiguration } from './host-config';
import { validateProductionHostConfiguration } from './host-configuration';
import type { NativeReleaseConfiguration } from '../foundation/release-host-preparation';
import { createReleaseHostPreparation } from '../foundation/release-host-preparation';
import ModuleReleaseBoundary from '../foundation/ModuleReleaseBoundary';

function ProductionContent({
  release,
}: {
  readonly release?: NativeReleaseConfiguration;
}) {
  const prepare = useMemo(
    () =>
      release?.enabled ? createReleaseHostPreparation(release) : undefined,
    [release],
  );
  return prepare ? (
    <ModuleReleaseBoundary prepare={prepare}>
      <ReadyHost />
    </ModuleReleaseBoundary>
  ) : (
    <ReadyHost />
  );
}

function ReadyHost() {
  const host = useHostServices();
  return (
    <View>
      <Text>Application ready</Text>
      <Text>{host.appInfo.appId}</Text>
    </View>
  );
}

/** Production receives no native launch-prop switches or internal lab routes. */
export default function ProductionApp() {
  const config = productionHostConfiguration;
  const [installed, setInstalled] = useState<NativeRuntimeCompatibility>();
  const [identityError, setIdentityError] = useState(false);
  useEffect(() => {
    let active = true;
    if (!config || (Platform.OS !== 'android' && Platform.OS !== 'ios')) return;
    void readNativeRuntimeCompatibility(
      NativeModules.FoundationAppInfo,
      Platform.OS,
    ).then(
      (value) => {
        if (active) setInstalled(value);
      },
      () => {
        if (active) setIdentityError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [config]);
  if (!config || (Platform.OS !== 'android' && Platform.OS !== 'ios'))
    return <Text accessibilityRole="alert">Host configuration required</Text>;
  if (identityError)
    return <Text accessibilityRole="alert">Host identity unavailable</Text>;
  if (!installed) return <Text>Initializing application</Text>;
  let runtimeId: string;
  try {
    runtimeId = validateProductionHostConfiguration(
      config,
      Platform.OS,
      installed,
    );
  } catch {
    return <Text accessibilityRole="alert">Host configuration rejected</Text>;
  }
  return (
    <HostSiteProvider profile="business" site={config.site}>
      <BootHostRuntime runtimeId={runtimeId}>
        <UpgradeBoundary>
          <ProductionContent release={config.release} />
        </UpgradeBoundary>
      </BootHostRuntime>
    </HostSiteProvider>
  );
}
