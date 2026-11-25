import type { CancellationProbeMode } from '@/foundation/release-cancellation-probe';
import type { HealthProbeMode } from '@/foundation/release-health-probe';

import { NavigationContainer } from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Paths } from '@/navigation/paths';
import type { RootStackParamList } from '@/navigation/types';
import { useTheme } from '@/theme';

import BootHost from '@/foundation/BootHost';
import FoundationUIScreen from '@/foundation/FoundationUIScreen';
import { useHostSite } from '@/foundation/HostSiteContext';
import ModuleLab from '@/foundation/ModuleLab';
import PlayletStoreApp from '@/playlet-store/PlayletStoreApp';

function PlayletStartupScreen() {
  return (
    <BootHost>
      <PlayletStoreApp />
    </BootHost>
  );
}

const Stack = createStackNavigator<RootStackParamList>();

function ApplicationNavigator({
  configRecoveryRequested = false,
  diagnostic,
  permissionsRequestOnStart = false,
  releaseCancellationProbe = undefined,
  releaseHealthProbe = undefined,
  sessionDiagnosticRequested = false,
}: {
  readonly configRecoveryRequested?: boolean;
  readonly diagnostic:
    | 'all'
    | 'core'
    | 'image-identity'
    | 'images'
    | 'permissions'
    | 'release'
    | 'session-network'
    | 'transfer'
    | 'upgrade';
  readonly permissionsRequestOnStart?: boolean;
  readonly releaseCancellationProbe?: CancellationProbeMode;
  readonly releaseHealthProbe?: HealthProbeMode;
  readonly sessionDiagnosticRequested?: boolean;
}) {
  const { navigationTheme } = useTheme();
  const { profile } = useHostSite();

  return (
    <SafeAreaProvider>
      <NavigationContainer theme={navigationTheme}>
        {diagnostic === 'all' ? (
          <Stack.Navigator screenOptions={{ headerShown: false }}>
            <Stack.Screen
              component={PlayletStartupScreen}
              name={Paths.Startup}
            />
            {['diagnostic-services', 'internal-tools'].includes(profile) ? (
              <Stack.Screen
                component={FoundationUIScreen}
                name={Paths.FoundationUI}
              />
            ) : undefined}
          </Stack.Navigator>
        ) : (
          <ModuleLab
            configRecoveryRequested={configRecoveryRequested}
            diagnostic={diagnostic}
            permissionsRequestOnStart={permissionsRequestOnStart}
            releaseCancellationProbe={releaseCancellationProbe}
            releaseHealthProbe={releaseHealthProbe}
            sessionDiagnosticRequested={sessionDiagnosticRequested}
          />
        )}
      </NavigationContainer>
    </SafeAreaProvider>
  );
}

export default ApplicationNavigator;
