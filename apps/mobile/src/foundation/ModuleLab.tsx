import type { CancellationProbeMode } from './release-cancellation-probe';
import type { HealthProbeMode } from './release-health-probe';

import { ErrorBoundary } from 'react-error-boundary';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import BootHost from './BootHost';
import ConfigDiagnostics from './ConfigDiagnostics';
import ConnectivityDiagnostics from './ConnectivityDiagnostics';
import CoreDiagnostics from './CoreDiagnostics';
import DebugHost from './DebugHost';
import FileDiagnostics from './FileDiagnostics';
import FoundationUIEntry from './FoundationUIEntry';
import { useHostServices } from './HostContext';
import HostDiagnostics from './HostDiagnostics';
import { useHostSite } from './HostSiteContext';
import ImageDiagnostics from './ImageDiagnostics';
import ImageIdentityDiagnostics from './ImageIdentityDiagnostics';
import InstallationDiagnostics from './InstallationDiagnostics';
import IntegrityDiagnostics from './IntegrityDiagnostics';
import ManagedSessionDiagnostics from './ManagedSessionDiagnostics';
import NativeNetworkDiagnostics from './NativeNetworkDiagnostics';
import NetworkDiagnostics from './NetworkDiagnostics';
import ObservabilityDiagnostics from './ObservabilityDiagnostics';
import PermissionsDiagnostics from './PermissionsDiagnostics';
import ReleaseHost from './ReleaseHost';
import ScopedImageDiagnostics from './ScopedImageDiagnostics';
import SessionDiagnostics from './SessionDiagnostics';
import SessionNetworkDiagnostics from './SessionNetworkDiagnostics';
import StaticModuleHost from './StaticModuleHost';
import TransferDiagnostics from './TransferDiagnostics';
import UpgradeBoundary from './UpgradeBoundary';
import UpgradeDiagnostics from './UpgradeDiagnostics';

export default function ModuleLab({
  configRecoveryRequested = false,
  diagnostic = 'all',
  permissionsRequestOnStart = false,
  releaseCancellationProbe = undefined,
  releaseHealthProbe = undefined,
  sessionDiagnosticRequested = false,
}: {
  readonly configRecoveryRequested?: boolean;
  readonly diagnostic?:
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
  const { profile } = useHostSite();
  const producer =
    diagnostic === 'session-network' ||
    diagnostic === 'image-identity' ||
    (diagnostic === 'core' && sessionDiagnosticRequested);
  if (
    (producer && profile !== 'diagnostic-producer') ||
    (!producer && diagnostic !== 'all' && profile !== 'diagnostic-services') ||
    (diagnostic === 'all' && profile === 'diagnostic-producer')
  )
    return (
      <Text accessibilityRole="alert">
        Blocked · diagnostic profile mismatch
      </Text>
    );
  if (diagnostic !== 'all')
    return (
      <SafeAreaView style={{ backgroundColor: '#fff', flex: 1 }}>
        <ScrollView contentContainerStyle={{ gap: 12, padding: 16 }}>
          <Text>Foundation diagnostic: {diagnostic}</Text>
          <BootHost pollConfiguration={false}>
            {diagnostic === 'session-network' ? (
              <SessionNetworkDiagnostics />
            ) : diagnostic === 'upgrade' ? (
              <>
                <UpgradeDiagnostics />
                <UpgradeBoundary>
                  <ReleaseHost>
                    <View />
                  </ReleaseHost>
                </UpgradeBoundary>
                <ConfigDiagnostics />
                <HostDiagnostics />
              </>
            ) : diagnostic === 'permissions' ? (
              <>
                <PermissionsDiagnostics
                  requestOnStart={permissionsRequestOnStart}
                />
                <HostDiagnostics />
              </>
            ) : diagnostic === 'release' ? (
              <>
                <UpgradeBoundary>
                  <ReleaseHost
                    cancellationProbe={releaseCancellationProbe}
                    healthProbe={releaseHealthProbe}
                  >
                    <View />
                  </ReleaseHost>
                </UpgradeBoundary>
                <ConfigDiagnostics />
              </>
            ) : diagnostic === 'core' && sessionDiagnosticRequested ? (
              <SessionDiagnostics />
            ) : diagnostic === 'core' ? (
              <>
                <ConnectivityDiagnostics />
                <HostDiagnostics />
                <PermissionsDiagnostics />
                <ConfigDiagnostics
                  recoveryRequested={configRecoveryRequested}
                />
              </>
            ) : diagnostic === 'image-identity' ? (
              <ImageIdentityDiagnostics />
            ) : diagnostic === 'transfer' ? (
              <TransferDiagnostics />
            ) : (
              <>
                <ImageDiagnostics />
                <ScopedImageDiagnostics />
              </>
            )}
          </BootHost>
        </ScrollView>
      </SafeAreaView>
    );
  return (
    <SafeAreaView style={{ backgroundColor: '#fff', flex: 1 }}>
      <ScrollView contentContainerStyle={{ gap: 12, padding: 16 }}>
        <Text style={{ fontSize: 26, fontWeight: '700' }}>
          Foundation Module Lab
        </Text>
        <Text>React Native 0.84 · Re.Pack 5.4.2</Text>
        <Text>Independent modules, shared host runtime</Text>
        <BootHost>
          <HostModuleEntries />
          {profile === 'diagnostic-services' ? (
            <RawDiagnosticSuite />
          ) : undefined}
        </BootHost>

        {profile === 'business' ? undefined : (
          <Text>Internal foundation host · {profile}</Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Managed hosts mount only consumers of the current session, never mutation probes. */
function HostModuleEntries() {
  const host = useHostServices();
  return (
    <>
      <FoundationUIEntry />
      {host.profile === 'internal-tools' ? <ImageDiagnostics /> : undefined}
      {host.profile === 'internal-tools' ? (
        <ManagedSessionDiagnostics />
      ) : undefined}
      <UpgradeBoundary>
        <DebugHost>
          <ReleaseHost>
            {host.profile === 'diagnostic-services' ? (
              <InstallationDiagnostics />
            ) : undefined}
            {host.profile === 'business' ? (
              <Text>Signed release required</Text>
            ) : (
              <View style={{ gap: 12 }}>
                <ErrorBoundary
                  fallback={
                    <Text accessibilityRole="alert">
                      Module unavailable. Check the module server and restart
                      the app.
                    </Text>
                  }
                >
                  <StaticModuleHost />
                </ErrorBoundary>
              </View>
            )}
          </ReleaseHost>
        </DebugHost>
      </UpgradeBoundary>
    </>
  );
}
function RawDiagnosticSuite() {
  return (
    <>
      <ConnectivityDiagnostics />
      <PermissionsDiagnostics />
      <ConfigDiagnostics />
      <HostDiagnostics />
      <CoreDiagnostics />
      <NetworkDiagnostics />
      <NativeNetworkDiagnostics />
      <TransferDiagnostics />
      <FileDiagnostics />
      <ImageDiagnostics />
      <ScopedImageDiagnostics />
      <ObservabilityDiagnostics />
      <IntegrityDiagnostics />
    </>
  );
}
