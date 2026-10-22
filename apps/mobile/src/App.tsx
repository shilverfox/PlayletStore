import 'react-native-gesture-handler';

import type { HostSite } from './foundation/host-site';

import { QueryClient } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { createMMKV } from 'react-native-mmkv';

import ApplicationNavigator from '@/navigation/Application';
import { ThemeProvider } from '@/theme';
import '@/translations';

import { deriveHostProfile } from './foundation/host-site';
import { configuredHostSite } from './foundation/host-site-config';
import { HostSiteProvider } from './foundation/HostSiteContext';
import {
  type CancellationProbeMode,
  cancellationProbeModes,
} from './foundation/release-cancellation-probe';
import {
  type HealthProbeMode,
  healthProbeModes,
} from './foundation/release-health-probe';

/** Compatibility for TestAppWrapper only. App business queries use Session's own client. */
export const queryClient = new QueryClient({
  defaultOptions: {
    mutations: {
      retry: false,
    },
    queries: {
      retry: false,
    },
  },
});

export const storage = createMMKV();

function App({
  foundationConfigRecoveryRequest = undefined,
  foundationDiagnostic = undefined,
  foundationHostProfile = undefined,
  foundationInternalNativeHost = undefined,
  foundationPermissionsRequest = undefined,
  foundationReleaseCancellationProbe = undefined,
  foundationReleaseHealthProbe = undefined,
  foundationSessionDiagnosticRequest = undefined,
  hostSite = configuredHostSite,
}: {
  readonly foundationConfigRecoveryRequest?: unknown;
  readonly foundationDiagnostic?: unknown;
  readonly foundationHostProfile?: unknown;
  readonly foundationInternalNativeHost?: unknown;
  readonly foundationPermissionsRequest?: unknown;
  readonly foundationReleaseCancellationProbe?: unknown;
  readonly foundationReleaseHealthProbe?: unknown;
  readonly foundationSessionDiagnosticRequest?: unknown;
  readonly hostSite?: HostSite;
}) {
  const profile = deriveHostProfile({
    diagnostic: foundationDiagnostic,
    internalNativeHost: foundationInternalNativeHost,
    requestedProfile: foundationHostProfile,
    sessionDiagnostic: foundationSessionDiagnosticRequest,
    siteConfigured: hostSite !== undefined,
  });
  const diagnostic =
    profile !== 'business' &&
    foundationInternalNativeHost === true &&
    (foundationDiagnostic === 'core' ||
      foundationDiagnostic === 'transfer' ||
      foundationDiagnostic === 'images' ||
      foundationDiagnostic === 'image-identity' ||
      foundationDiagnostic === 'session-network' ||
      foundationDiagnostic === 'permissions' ||
      foundationDiagnostic === 'release' ||
      foundationDiagnostic === 'upgrade')
      ? foundationDiagnostic
      : 'all';
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <HostSiteProvider profile={profile} site={hostSite}>
        <ThemeProvider storage={storage}>
          <ApplicationNavigator
            configRecoveryRequested={
              foundationInternalNativeHost === true &&
              foundationConfigRecoveryRequest === true
            }
            diagnostic={diagnostic}
            permissionsRequestOnStart={
              foundationInternalNativeHost === true &&
              foundationPermissionsRequest === true
            }
            releaseCancellationProbe={
              foundationInternalNativeHost === true &&
              cancellationProbeModes.includes(
                foundationReleaseCancellationProbe as CancellationProbeMode,
              )
                ? (foundationReleaseCancellationProbe as CancellationProbeMode)
                : undefined
            }
            releaseHealthProbe={
              foundationInternalNativeHost === true &&
              healthProbeModes.includes(
                foundationReleaseHealthProbe as HealthProbeMode,
              )
                ? (foundationReleaseHealthProbe as HealthProbeMode)
                : undefined
            }
            sessionDiagnosticRequested={
              foundationInternalNativeHost === true &&
              foundationSessionDiagnosticRequest === true
            }
          />
        </ThemeProvider>
      </HostSiteProvider>
    </GestureHandlerRootView>
  );
}

export default App;
