import { ScrollView, StatusBar, Text } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import BootHost from './BootHost';
import { getCompiledHostAcceptance } from './host-acceptance';
import { HostSiteProvider } from './HostSiteContext';
import ReleaseHost from './ReleaseHost';
/** Explicit internal entry. Native capability and signed release/policy checks remain mandatory. */
export default function ModuleAcceptanceRoot() {
  const acceptance = getCompiledHostAcceptance();
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <SafeAreaView style={{ backgroundColor: '#ffffff', flex: 1 }}>
        <ScrollView contentContainerStyle={{ gap: 16, padding: 24 }}>
          <Text style={{ color: '#111827', fontSize: 24, fontWeight: '600' }}>
            Module acceptance
          </Text>
          {acceptance ? (
            <HostSiteProvider profile="diagnostic-services">
              <BootHost acceptance={acceptance} profile="diagnostic-services">
                <ReleaseHost acceptance={acceptance}>
                  <Text style={{ color: '#111827' }}>
                    Module acceptance: inactive
                  </Text>
                </ReleaseHost>
              </BootHost>
            </HostSiteProvider>
          ) : (
            <Text style={{ color: '#111827' }}>
              Module acceptance: disabled
            </Text>
          )}
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
