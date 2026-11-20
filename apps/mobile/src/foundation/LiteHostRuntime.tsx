import type { NativeLiteControlBinding } from './host-control-network-lite';
import type { PortableDebugBinding } from './host-debug-port';
import type { HostProfile } from './host-site';
import type { PortableImageBinding } from './portable-image';
import type { NativeAppInfoBinding } from '@foundation/app-info';
import type { NativeBootBinding } from '@foundation/boot';
import type { NativeLifecycleBinding } from '@foundation/lifecycle';
import type { NativePermissions } from '@foundation/permissions';
import type { NativeSessionLite } from '@foundation/session/lite';
import type { ReactNode } from 'react';
import type { NativeModule } from 'react-native';

import { ScriptManager } from '@callstack/repack/client';
import {
  createAppInfoProvider,
  readNativeRuntimeCompatibility,
} from '@foundation/app-info';
import { createNativeBoot } from '@foundation/boot';
import { ConnectivityObserver } from '@foundation/connectivity';
import { LifecycleCoordinator } from '@foundation/lifecycle';
import { PermissionProvider } from '@foundation/permissions';
import { LiteCoordinator } from '@foundation/session/lite';
import { QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  NativeEventEmitter,
  NativeModules,
  Platform,
  Text,
  View,
} from 'react-native';

import {
  assertCompiledHostAcceptance,
  type CompiledHostAcceptance,
} from './host-acceptance';
import { createHostControlRuntime } from './host-control-runtime';
import { createLiteHostSession } from './host-session-lite';
import { HostContext, type HostServices } from './HostContext';
import HostQueryProvider from './HostQueryProvider';
import { useHostSite } from './HostSiteContext';
import {
  createLiteReleaseIOFactory,
  type NativeReleaseLiteBinding,
} from './release-native-io-lite';

type ControlRuntimeInputs = Parameters<typeof createHostControlRuntime>[0];
type NativeHostModules = {
  FoundationAppInfo: NativeAppInfoBinding;
  FoundationAppStore: ControlRuntimeInputs['appStore'];
  FoundationBoot: NativeBootBinding;
  FoundationConnectivity: ConstructorParameters<
    typeof ConnectivityObserver
  >[0] &
    NativeModule;
  FoundationDebug: {
    getCapabilities(): Promise<{ internalHost?: boolean }>;
  } & PortableDebugBinding;
  FoundationFiles: ControlRuntimeInputs['files'] &
    Pick<
      Required<NativeSessionLite>,
      'compareAndSetScoped' | 'readScoped' | 'storageGet' | 'storageSet'
    >;
  FoundationImage?: PortableImageBinding;
  FoundationLifecycle: NativeLifecycleBinding & NativeModule;
  FoundationNetwork: {
    cancel(input: { realm: unknown; requestId: string }): Promise<boolean>;
    request: NativeSessionLite['networkRequest'];
  } & ControlRuntimeInputs['network'];
  FoundationPermissions: NativePermissions;
  FoundationReleaseLite: NativeReleaseLiteBinding;
  FoundationSecurity: ControlRuntimeInputs['security'];
  FoundationSessionLite: NativeSessionLiteRaw;
};
type NativeSessionLiteRaw = {
  controlRequest: NativeLiteControlBinding['controlRequest'];
  networkOrigin: unknown;
} & NativeModule &
  Omit<
    NativeSessionLite,
    | 'cancelNetworkRequest'
    | 'compareAndSetScoped'
    | 'networkRequest'
    | 'readScoped'
    | 'storageGet'
    | 'storageSet'
    | 'subscribe'
  >;

const DEFAULT_CAPABILITIES = Object.freeze([
  'files.v1',
  'network.v1',
  'security.v1',
  'app-info.v1',
  'lifecycle.v1',
  'connectivity.v1',
]);
/** Internal Lite host mounts the same navigation under real native providers. */
export default function LiteHostRuntime({
  acceptance = undefined,
  children,
  profile: selectedProfile = undefined,
  runtimeCapabilities = DEFAULT_CAPABILITIES,
  runtimeId,
}: {
  readonly acceptance?: CompiledHostAcceptance;
  readonly children: ReactNode;
  readonly profile?: HostProfile;
  readonly runtimeCapabilities?: readonly string[];
  readonly runtimeId: string;
}) {
  const { profile: contextProfile, site } = useHostSite();
  const profile = selectedProfile ?? contextProfile;
  const [services, setServices] = useState<HostServices>();
  const [status, setStatus] = useState('initializing · session-lite');
  useEffect(() => {
    let alive = true;
    const isAlive = () => alive;
    const lifetime = new AbortController();
    let session: ReturnType<typeof createLiteHostSession> | undefined;
    let coordinator: LiteCoordinator | undefined;
    let controls:
      | Awaited<ReturnType<typeof createHostControlRuntime>>
      | undefined;
    let connectivity: ConnectivityObserver | undefined;
    let lifecycle: LifecycleCoordinator | undefined;
    let permissions: PermissionProvider | undefined;
    let remove: (() => void) | undefined;
    let bindSequence = 0,
      controlKey: string | undefined,
      controlOwner: AbortController | undefined;
    const modules = NativeModules as unknown as NativeHostModules;
    const raw = modules.FoundationSessionLite;
    const emitter = new NativeEventEmitter(raw);
    const native: NativeSessionLite = {
      cancelNetworkRequest: (input) => modules.FoundationNetwork.cancel(input),
      closeRealm: (input) => raw.closeRealm(input),
      compareAndSetScoped: (input) =>
        modules.FoundationFiles.compareAndSetScoped(input),
      createRealm: () => raw.createRealm(),
      getCapabilities: () => raw.getCapabilities(),
      getSnapshot: () => raw.getSnapshot(),
      login: (input) => raw.login(input),
      logout: (input) => raw.logout(input),
      networkRequest: (input) => modules.FoundationNetwork.request(input),
      open: (input) => raw.open(input),
      readScoped: (input) => modules.FoundationFiles.readScoped(input),
      refresh: (input) => raw.refresh(input),
      storageGet: (input) => modules.FoundationFiles.storageGet(input),
      storageSet: (input) => modules.FoundationFiles.storageSet(input),
      subscribe(listener) {
        const sub = emitter.addListener(
          'FoundationSessionLiteChanged',
          listener,
        );
        return () => {
          sub.remove();
        };
      },
      switchEnvironment: (input) => raw.switchEnvironment(input),
    };
    void (async () => {
      const capability = await modules.FoundationDebug.getCapabilities();
      if (!capability.internalHost)
        throw new Error('host-profile-not-internal');
      if (profile === 'business' && !site)
        throw new Error('host-site-unconfigured');
      const boot = createNativeBoot(modules.FoundationBoot);
      const attachSnapshot = await boot.attach();
      if (attachSnapshot.recoveryRequired)
        throw new Error('lite-boot-recovery-required');
      const installed = await readNativeRuntimeCompatibility(
        modules.FoundationAppInfo,
        Platform.OS === 'android' ? 'android' : 'ios',
      );
      const info = await createAppInfoProvider(modules.FoundationAppInfo, {
        capabilities: [...runtimeCapabilities],
        runtimeId: installed.runtimeId || runtimeId,
      }).getInfo();
      if (acceptance)
        assertCompiledHostAcceptance(acceptance, {
          appInfo: info.appInfo,
          internalHost: true,
          platform: Platform.OS,
          profile,
          site,
        });
      lifecycle = new LifecycleCoordinator(
        modules.FoundationLifecycle,
        new NativeEventEmitter(modules.FoundationLifecycle),
      );
      connectivity = new ConnectivityObserver(
        modules.FoundationConnectivity,
        new NativeEventEmitter(modules.FoundationConnectivity),
      );
      permissions = new PermissionProvider(modules.FoundationPermissions);
      await Promise.all([
        lifecycle.start(),
        connectivity.start(),
        permissions.getStatus(),
      ]);
      coordinator = await LiteCoordinator.open(
        native,
        site?.environment ?? 'development',
      );
      if (!isAlive()) {
        await coordinator.dispose();
        return;
      }
      const nativeOrigin = new URL(String(raw.networkOrigin));
      if (
        nativeOrigin.protocol !== 'https:' ||
        nativeOrigin.username ||
        nativeOrigin.password ||
        nativeOrigin.pathname !== '/' ||
        nativeOrigin.search ||
        nativeOrigin.hash
      )
        throw new Error('lite-native-origin-configuration');
      if (site && new URL(site.baseUrl).origin !== nativeOrigin.origin)
        throw new Error('lite-native-origin-configuration-mismatch');
      session = createLiteHostSession(
        coordinator,
        new QueryClient({
          defaultOptions: {
            mutations: { retry: false },
            queries: { retry: false },
          },
        }),
        site?.baseUrl ?? nativeOrigin.toString(),
        modules.FoundationDebug,
        {
          cancelNetworkRequest: (input: {
            realm: unknown;
            requestId: string;
          }) => modules.FoundationNetwork.cancel(input),
          controlRequest: (input) => raw.controlRequest(input),
        },
        modules.FoundationImage,
      );
      const bind = async () => {
        if (
          !isAlive() ||
          !session ||
          !lifecycle ||
          !connectivity ||
          !permissions
        )
          return;
        const snapshot = session.snapshot();
        if (snapshot.status !== 'ready') {
          ++bindSequence;
          controlOwner?.abort();
          controlKey = undefined;
          const previous = controls;
          controls = undefined;
          void previous?.dispose();
          setServices(undefined);
          setStatus('blocked · session-lite');
          return;
        }
        const resources = session.resources(),
          ticket = resources.capture();
        const key = JSON.stringify([
          snapshot.identityKey,
          ticket.realm.processNonce,
          ticket.realm.realmId,
        ]);
        if (controlKey === key && controlOwner && !controlOwner.signal.aborted)
          return;
        const sequence = ++bindSequence;
        controlKey = key;
        controlOwner?.abort();
        const owner = new AbortController();
        controlOwner = owner;
        const cancel = () => {
          owner.abort();
        };
        resources.signal.addEventListener('abort', cancel, { once: true });
        lifetime.signal.addEventListener('abort', cancel, { once: true });
        owner.signal.addEventListener(
          'abort',
          () => {
            resources.signal.removeEventListener('abort', cancel);
            lifetime.signal.removeEventListener('abort', cancel);
          },
          { once: true },
        );
        setServices(undefined);
        const previous = controls;
        controls = undefined;
        await previous?.dispose();
        const selected = await createHostControlRuntime({
          acceptance,
          ...info,
          appStore: modules.FoundationAppStore,
          controlNetwork: session.controlNetwork,
          files: modules.FoundationFiles,
          generation: resources.identity.generation,
          internalHost: true,
          network: modules.FoundationNetwork,
          profile,
          security: modules.FoundationSecurity,
          signal: owner.signal,
          site,
        });
        if (!isAlive() || owner.signal.aborted || sequence !== bindSequence) {
          await selected.dispose();
          return;
        }
        resources.assertCurrent(ticket);
        controls = selected;
        setServices({
          ...info,
          ...selected,
          connectivity,
          lifecycle,
          moduleAcceptance: acceptance,
          permissions,
          profile,
          releaseIO: createLiteReleaseIOFactory(
            modules.FoundationReleaseLite,
            ScriptManager.shared,
          ),
          session,
          sessionIdentityKey: snapshot.identityKey,
          sessionRequired: true,
        });
        setStatus('ready · session-lite');
      };
      await bind();
      remove = session.subscribe(() => {
        void bind().catch(() => {
          if (isAlive()) {
            setServices(undefined);
            setStatus('blocked · identity services unavailable');
          }
        });
      });
      await boot.markHostReady();
      if (isAlive()) {
        setStatus('ready · session-lite');
        // eslint-disable-next-line no-console -- Session Lite diagnostic readiness marker for host probes.
        console.info(
          'FoundationSessionLite JS_READY protocol=4 navigation=business',
        );
      }
    })().catch((error: unknown) => {
      if (isAlive()) {
        setServices(undefined);
        setStatus(
          'blocked · session-lite · ' +
            (error instanceof Error ? error.message : 'native-provider'),
        );
      }
    });
    return () => {
      alive = false;
      lifetime.abort();
      controlOwner?.abort();
      remove?.();
      void controls?.dispose();
      lifecycle?.dispose();
      connectivity?.dispose();
      permissions?.dispose();
      void session?.dispose();
      if (!session) void coordinator?.dispose();
    };
  }, [site, profile, runtimeId, runtimeCapabilities, acceptance]);
  return (
    <View style={{ flex: 1 }}>
      <Text>{status}</Text>
      {services ? (
        <HostContext.Provider value={services}>
          <HostQueryProvider session={services.session}>
            {children}
          </HostQueryProvider>
        </HostContext.Provider>
      ) : undefined}
    </View>
  );
}
