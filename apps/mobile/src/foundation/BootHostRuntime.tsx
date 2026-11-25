import type { NativeHostSession } from './host-session-platform-runtime';
import type { HostProfile } from './host-site';
import type { NativeAppInfoBinding } from '@foundation/app-info';
import type { NativeAppStoreBinding } from '@foundation/app-upgrade/native';
import type { NativeBootBinding } from '@foundation/boot';
import type { NativeConfigFiles } from '@foundation/config/native-storage';
import type { NativeLifecycleBinding } from '@foundation/lifecycle';
import type { NativeModuleFileBinding } from '@foundation/module-runtime/native-storage';
import type { NativeNetworkBinding } from '@foundation/native-network';
import type { NativePermissions } from '@foundation/permissions';
import type {
  NativeIntegrityBinding,
  NativeSecurityBinding,
} from '@foundation/security';
import type { ReactNode } from 'react';
import type { NativeModule } from 'react-native';

import { ScriptManager } from '@callstack/repack/client';
import {
  createAppInfoProvider,
  readNativeRuntimeCompatibility,
} from '@foundation/app-info';
import { createNativeBoot } from '@foundation/boot';
import { ConnectivityObserver } from '@foundation/connectivity';
import { initialize, ModuleScope } from '@foundation/core';
import { LifecycleCoordinator } from '@foundation/lifecycle';
import { PermissionProvider } from '@foundation/permissions';
import { useEffect, useState } from 'react';
import {
  NativeEventEmitter,
  NativeModules,
  Platform,
  Text,
  View,
} from 'react-native';

import {
  bootstrapFailureDiagnostic,
  type BootstrapFailureDiagnostic,
} from './bootstrap-diagnostics';
import {
  assertCompiledHostAcceptance,
  type CompiledHostAcceptance,
} from './host-acceptance';
import { createHostControlRuntime } from './host-control-runtime';
import { bootstrapHostSession } from './host-session-bootstrap-runtime';
import { hostNativeStartupPolicy } from './host-session-platform-runtime';
import { HostContext, type HostServices } from './HostContext';
import HostQueryProvider from './HostQueryProvider';
import { useHostSite } from './HostSiteContext';
import { initializationLifetime } from './initialization-lifetime';
import LiteHostRuntime from './LiteHostRuntime';

const BASE_CAPABILITIES = Object.freeze([
  'files.v1',
  'network.v1',
  'security.v1',
  'app-info.v1',
  'lifecycle.v1',
  'connectivity.v1',
]);
const CONFIG_POLL_MS = 60_000;
const IDENTITY_CONTROLS_TIMEOUT_MS = 25_000;
type NativeSessionProviders = Parameters<
  typeof bootstrapHostSession
>[0]['native'];
type ReleaseBindings = NonNullable<NativeSessionProviders['releaseBindings']>;
const publicErrors = new Set([
  'host-acceptance-context-rejected',
  'host-acceptance-scope-rejected',
  'host-diagnostic-business-site-conflict',
  'host-profile-not-internal',
  'host-session-auth-provider-required',
  'host-session-native-auth-provider-required',
  'host-site-unconfigured',
]);
/** Native Session + Debug registry admission precedes every opaque secure writer.
 * A raw diagnostic profile is explicit and never claims a formal business session. */
function LegacyBootHost({
  acceptance = undefined,
  bootstrapSession = bootstrapHostSession,
  children,
  createControls = createHostControlRuntime,
  onBootstrapFailure = undefined,
  pollConfiguration = true,
  profile: selectedProfile = undefined,
  runtimeCapabilities = BASE_CAPABILITIES,
  runtimeId,
}: {
  readonly acceptance?: CompiledHostAcceptance;
  readonly bootstrapSession?: typeof bootstrapHostSession;
  readonly children: ReactNode;
  readonly createControls?: typeof createHostControlRuntime;
  readonly onBootstrapFailure?: (
    diagnostic: BootstrapFailureDiagnostic,
  ) => void;
  readonly pollConfiguration?: boolean;
  readonly profile?: HostProfile;
  readonly runtimeCapabilities?: readonly string[];
  readonly runtimeId: string;
}) {
  const siteContext = useHostSite();
  const profile = selectedProfile ?? siteContext.profile,
    site = siteContext.site;
  const [status, setStatus] = useState('initializing');
  const [services, setServices] = useState<HostServices>();
  useEffect(() => {
    let alive = true,
      internalHost = false,
      sequence = 0,
      serial = 0;
    const scope = new ModuleScope({
      moduleId: 'host-bootstrap',
      sessionId: `bootstrap-${Date.now()}`,
    });
    let session: NativeHostSession | undefined,
      sessionRequired = true;
    let removeIdentity: (() => void) | undefined,
      removeSession: (() => void) | undefined;
    let boundIdentity: string | undefined,
      identityScope: ModuleScope | undefined;
    let controls:
      | Awaited<ReturnType<typeof createHostControlRuntime>>
      | undefined;
    let disposal: Promise<unknown> = Promise.resolve();
    let configTimer: ReturnType<typeof setTimeout> | undefined,
      upgradeTimer: ReturnType<typeof setTimeout> | undefined;
    let connectivity: ConnectivityObserver | undefined,
      lifecycle: LifecycleCoordinator | undefined,
      permissions: PermissionProvider | undefined;
    let information:
      | Awaited<ReturnType<ReturnType<typeof createAppInfoProvider>['getInfo']>>
      | undefined;
    const deactivate = () => {
      ++serial;
      boundIdentity = undefined;
      removeIdentity?.();
      removeIdentity = undefined;
      identityScope?.dispose();
      identityScope = undefined;
      clearTimeout(configTimer);
      clearTimeout(upgradeTimer);
      const previous = controls;
      controls = undefined;
      disposal = Promise.allSettled([disposal, previous?.dispose()]);
      if (alive) setServices(undefined);
    };
    const bindIdentity = async () => {
      if (
        !information ||
        !lifecycle ||
        !connectivity ||
        !permissions ||
        scope.signal.aborted
      )
        return;
      const snapshot = session?.snapshot();
      const hostInformation = information;
      if (session && snapshot?.status !== 'ready') {
        deactivate();
        if (alive) setStatus('blocked · session not ready');
        return;
      }
      const resources = session?.resources();
      const identityKey = resources?.identityKey ?? 'non-business-' + profile;
      if (
        boundIdentity === identityKey &&
        identityScope &&
        !identityScope.signal.aborted
      )
        return;
      deactivate();
      const operation = serial;
      boundIdentity = identityKey;
      const lifetime = new ModuleScope({
        moduleId: 'host-identity',
        sessionId: identityKey,
      });
      identityScope = lifetime;
      const interrupted = () =>
        operation !== serial || lifetime.signal.aborted || scope.signal.aborted;
      const abort = () => {
        deactivate();
        if (alive) setStatus('blocked · session identity changed');
      };
      resources?.signal.addEventListener('abort', abort, { once: true });
      const removeScope = scope.add(() => lifetime.dispose());
      removeIdentity = () => {
        resources?.signal.removeEventListener('abort', abort);
        removeScope();
      };
      if (resources?.signal.aborted) {
        abort();
        return;
      }
      if (alive)
        setStatus('initializing · ' + profile + ' · identity services');
      await disposal;
      if (interrupted()) return;
      let selected: Awaited<ReturnType<typeof createHostControlRuntime>>;
      try {
        selected = await lifetime.run(
          (taskSignal) =>
            createControls({
              acceptance,
              ...hostInformation,
              appStore: NativeModules.FoundationAppStore as
                | NativeAppStoreBinding
                | undefined,
              controlNetwork:
                session && 'controlNetwork' in session
                  ? session.controlNetwork
                  : undefined,
              files: NativeModules.FoundationFiles as NativeConfigFiles,
              generation: resources?.identity.generation ?? 0,
              internalHost,
              network: NativeModules.FoundationNetwork as NativeNetworkBinding,
              profile,
              security:
                NativeModules.FoundationSecurity as NativeIntegrityBinding &
                  NativeSecurityBinding,
              signal: initializationLifetime(lifetime, taskSignal),
              site,
            }),
          { timeoutMs: IDENTITY_CONTROLS_TIMEOUT_MS },
        );
      } catch (error) {
        if (interrupted()) return;
        throw error;
      }
      if (interrupted() || !alive) {
        await selected.dispose();
        return;
      }
      controls = selected;
      setServices({
        ...information,
        connectivity,
        lifecycle,
        permissions,
        ...selected,
        moduleAcceptance: acceptance,
        profile,
        releaseIO: session?.releaseIO,
        session,
        sessionIdentityKey: snapshot?.identityKey,
        sessionRequired,
      });
      setStatus(
        'ready · ' +
          profile +
          (session
            ? ' · session:' +
              (snapshot?.accountId ? 'authenticated' : 'anonymous')
            : ' · no business session'),
      );
      const poll = async (kind: 'config' | 'upgrade') => {
        try {
          await (kind === 'config'
            ? selected.configuration?.refresh()
            : selected.upgrade?.client.refresh());
        } catch {
          /* Signed cached/closed policy remains authoritative. */
        }
        if (lifetime.signal.aborted || operation !== serial) return;
        const timer = setTimeout(() => {
          void poll(kind);
        }, CONFIG_POLL_MS);
        if (kind === 'config') configTimer = timer;
        else upgradeTimer = timer;
      };
      if (pollConfiguration && selected.configuration) void poll('config');
      if (pollConfiguration && selected.upgrade) void poll('upgrade');
    };
    const run = async () => {
      // Source3 app-info/Boot preflight can recover the same protected native
      // state before Session attach. It needs the bounded startup budget too.
      const startupPolicy = hostNativeStartupPolicy(
        NativeModules.FoundationSession as
          | { resourceProtocol?: unknown }
          | undefined,
      );
      const protectedStartupBudget = startupPolicy.startupTimeoutMs;
      const boot = createNativeBoot(
        NativeModules.FoundationBoot as NativeBootBinding,
      );
      const snapshot = await boot.attach();
      if (snapshot.recoveryRequired)
        throw new Error('native-recovery-required');
      const result = await initialize(
        [
          {
            id: 'native-contracts',
            required: true,
            run: () => {
              const files = NativeModules.FoundationFiles as
                | NativeModuleFileBinding
                | undefined;
              const security = NativeModules.FoundationSecurity as
                | (NativeIntegrityBinding & NativeSecurityBinding)
                | undefined;
              if (
                [
                  typeof files?.acquireModuleLock,
                  typeof security?.seal,
                  typeof (
                    NativeModules.FoundationNetwork as
                      | NativeNetworkBinding
                      | undefined
                  )?.request,
                  typeof (
                    NativeModules.FoundationAppInfo as
                      | NativeAppInfoBinding
                      | undefined
                  )?.getInfo,
                  typeof (
                    NativeModules.FoundationLifecycle as
                      | NativeLifecycleBinding
                      | undefined
                  )?.getSnapshot,
                  typeof (
                    NativeModules.FoundationPermissions as
                      | NativePermissions
                      | undefined
                  )?.getStatus,
                ].some((value) => value !== 'function')
              )
                throw new Error('required-provider-missing');
            },
            timeoutMs: 2000,
          },
          {
            dependencies: ['native-contracts'],
            id: 'application-info',
            required: true,
            run: async () => {
              const capability = await (
                NativeModules.FoundationDebug as {
                  getCapabilities(): Promise<{ internalHost: boolean }>;
                }
              ).getCapabilities();
              internalHost = capability.internalHost;
              const installed = startupPolicy.installedRuntime
                ? await readNativeRuntimeCompatibility(
                    NativeModules.FoundationAppInfo as NativeAppInfoBinding,
                    Platform.OS === 'android' ? 'android' : 'ios',
                  )
                : undefined;
              if (acceptance)
                assertCompiledHostAcceptance(acceptance, {
                  internalHost,
                  platform: Platform.OS,
                  profile,
                  site,
                });
              information = await createAppInfoProvider(
                NativeModules.FoundationAppInfo as NativeAppInfoBinding,
                {
                  capabilities: [...runtimeCapabilities],
                  runtimeId:
                    installed?.runtimeId ??
                    (acceptance ? acceptance.host.runtimeId : runtimeId),
                },
              ).getInfo();
              if (acceptance)
                assertCompiledHostAcceptance(acceptance, {
                  appInfo: information.appInfo,
                  internalHost,
                  platform: Platform.OS,
                  profile,
                  site,
                });
              if (profile !== 'business' && !internalHost)
                throw new Error('host-profile-not-internal');
            },
            timeoutMs: protectedStartupBudget,
          },
          {
            dependencies: ['native-contracts'],
            id: 'application-lifecycle',
            required: true,
            run: async () => {
              lifecycle = new LifecycleCoordinator(
                NativeModules.FoundationLifecycle as NativeLifecycleBinding,
                new NativeEventEmitter(
                  NativeModules.FoundationLifecycle as NativeModule,
                ),
              );
              await lifecycle.start();
            },
            timeoutMs: 2000,
          },
          {
            dependencies: ['native-contracts'],
            id: 'application-connectivity',
            required: true,
            run: async () => {
              const native = NativeModules.FoundationConnectivity as {
                getSnapshot(input: { protocolVersion: 1 }): Promise<unknown>;
              } & NativeModule;
              connectivity = new ConnectivityObserver(
                native,
                new NativeEventEmitter(native),
              );
              await connectivity.start();
            },
            timeoutMs: 2000,
          },
          {
            dependencies: ['native-contracts'],
            id: 'application-permissions',
            required: true,
            run: async () => {
              permissions = new PermissionProvider(
                NativeModules.FoundationPermissions as NativePermissions,
              );
              await permissions.getStatus();
            },
            timeoutMs: 2000,
          },
          {
            dependencies: [
              'application-info',
              'application-lifecycle',
              'application-connectivity',
              'application-permissions',
            ],
            id: 'native-health-check',
            required: true,
            run: async () => {
              const current = await boot.attach();
              if (current.recoveryRequired)
                throw new Error('native-recovery-required');
              await boot.markHostReady();
            },
            timeoutMs: protectedStartupBudget,
          },
          {
            dependencies: ['native-health-check'],
            id: 'host-session',
            required: true,
            run: async (taskSignal) => {
              if (!information) throw new Error('application-info-unavailable');
              const selected = await bootstrapSession({
                appId: information.appInfo.appId,
                bootId: snapshot.bootId,
                internalHost,
                native: {
                  debug:
                    NativeModules.FoundationDebug as NativeSessionProviders['debug'],
                  files:
                    NativeModules.FoundationFiles as NativeSessionProviders['files'],
                  images:
                    NativeModules.FoundationImage as NativeSessionProviders['images'],
                  network:
                    NativeModules.FoundationNetwork as NativeSessionProviders['network'],
                  releaseBindings: {
                    locks:
                      NativeModules.FoundationFiles as ReleaseBindings['locks'],
                    native:
                      NativeModules.FoundationSession as ReleaseBindings['native'],
                    network:
                      NativeModules.FoundationNetwork as ReleaseBindings['network'],
                    scriptManager: ScriptManager.shared,
                  },
                  security:
                    NativeModules.FoundationSecurity as NativeSessionProviders['security'],
                  session:
                    NativeModules.FoundationSession as NativeSessionProviders['session'],
                },
                operationId: () => `host-session-${Date.now()}-${++sequence}`,
                profile,
                signal: initializationLifetime(scope, taskSignal),
                site,
              });
              if (scope.signal.aborted || taskSignal.aborted) {
                await selected.session?.dispose();
                return;
              }
              session = selected.session;
              sessionRequired = selected.sessionRequired;
            },
            timeoutMs: startupPolicy.sessionTimeoutMs,
          },
        ],
        scope,
      );
      if (result.status === 'blocked') {
        try {
          onBootstrapFailure?.(bootstrapFailureDiagnostic(result));
        } catch {
          // Observation cannot change the required initialization outcome.
        }
        const failure =
          (acceptance ? result.tasks['application-info'].error : undefined) ??
          result.tasks['host-session'].error;
        if (failure instanceof Error && publicErrors.has(failure.message))
          throw failure;
        throw new Error('required-bootstrap-failed');
      }
      if (scope.signal.aborted) return;
      removeSession = session?.subscribe(() => {
        void bindIdentity().catch(() => {
          deactivate();
          if (alive) setStatus('blocked · identity services unavailable');
        });
      });
      await bindIdentity();
    };
    void run().catch((error: unknown) => {
      deactivate();
      scope.dispose();
      lifecycle?.dispose();
      connectivity?.dispose();
      permissions?.dispose();
      void session?.dispose().catch(() => {});
      if (alive)
        setStatus(
          'blocked · ' +
            (error instanceof Error && publicErrors.has(error.message)
              ? error.message
              : 'native/session recovery required'),
        );
    });
    return () => {
      alive = false;
      removeSession?.();
      deactivate();
      scope.dispose();
      lifecycle?.dispose();
      connectivity?.dispose();
      permissions?.dispose();
      void session?.dispose().catch(() => {});
    };
  }, [
    acceptance,
    pollConfiguration,
    profile,
    site,
    runtimeId,
    onBootstrapFailure,
    runtimeCapabilities,
    createControls,
    bootstrapSession,
  ]);
  return (
    <View style={{ flex: 1 }}>
      {services ? (
        <HostContext.Provider value={services}>
          <HostQueryProvider
            key={services.sessionIdentityKey ?? services.profile}
            session={services.session}
          >
            {children}
          </HostQueryProvider>
        </HostContext.Provider>
      ) : (
        <View style={{ gap: 12, padding: 16 }}>
          <Text>Native boot: {status}</Text>
        </View>
      )}
    </View>
  );
}

/** Internal compiled native selection; the entire legacy hook tree is unchanged when off. */
export default function BootHost(props: Parameters<typeof LegacyBootHost>[0]) {
  return (
    NativeModules.FoundationSessionLite as { enabled?: boolean } | undefined
  )?.enabled === true ? (
    <LiteHostRuntime {...props} />
  ) : (
    <LegacyBootHost {...props} />
  );
}
