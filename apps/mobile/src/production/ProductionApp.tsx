import { Platform, Text, View } from 'react-native';
import BootHostRuntime from '../foundation/BootHostRuntime';
import { HostSiteProvider } from '../foundation/HostSiteContext';
import { useHostServices } from '../foundation/HostContext';
import UpgradeBoundary from '../foundation/UpgradeBoundary';
import { productionHostConfiguration } from './host-config';
import { validateProductionHostConfiguration } from './host-configuration';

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
  if (!config || (Platform.OS !== 'android' && Platform.OS !== 'ios'))
    return <Text accessibilityRole="alert">Host configuration required</Text>;
  let runtimeId: string;
  try {
    runtimeId = validateProductionHostConfiguration(config, Platform.OS);
  } catch {
    return <Text accessibilityRole="alert">Host configuration rejected</Text>;
  }
  return (
    <HostSiteProvider profile="business" site={config.site}>
      <BootHostRuntime runtimeId={runtimeId}>
        <UpgradeBoundary>
          <ReadyHost />
        </UpgradeBoundary>
      </BootHostRuntime>
    </HostSiteProvider>
  );
}
