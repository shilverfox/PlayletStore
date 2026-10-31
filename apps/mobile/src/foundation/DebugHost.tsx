import type { DebugControllerOptions } from '@foundation/debug/controller';
import type { DebugSession } from '@foundation/debug';
import type { EntryPermit, MountLease } from '@foundation/module-policy';
import type { HostCompatibility } from '@foundation/module-runtime';
import type { NativeModuleFileBinding } from '@foundation/module-runtime/native-storage';
import type { NativeDebugBinding } from '@foundation/native-debug';
import type { NativeDownloadBinding } from '@foundation/native-network';
import type { NativeNetworkBinding } from '@foundation/native-network';
import type { NativeSecurityBinding } from '@foundation/security';
import type { DebugIdentityHandoff } from './host-session-debug';
import type { ComponentType, ReactNode } from 'react';

import { ScriptManager } from '@callstack/repack/client';
import {
  loadRemote,
  registerPlugins,
  registerRemotes,
} from '@module-federation/enhanced/runtime';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import {
  Linking,
  NativeModules,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';

import { readNativeRuntimeCompatibility } from '@foundation/app-info';
import { ModuleScope } from '@foundation/core';
import {
  DebugControllerError,
  DebugSessionController,
} from '@foundation/debug/controller';
import { parseDebugLink, validateDebugSession } from '@foundation/debug';
import { ModuleInstaller } from '@foundation/module-runtime';
import { NativeModuleStorage } from '@foundation/module-runtime/native-storage';
import { createPortableManifestValidator } from '@foundation/module-runtime/portable-validator';
import { RepackLocalRuntime } from '@foundation/module-runtime/repack-local';
import { createNativeDebug } from '@foundation/native-debug';
import { NativeDebugError } from '@foundation/native-debug';
import { createNativeDownloader } from '@foundation/native-network';
import {
  createFencedNativeSessionNetworkProviderV3,
  type NativeNetworkBindingV3,
  type NetworkRuntimeV3,
} from '@foundation/native-network/v3';
import { createNativeNetworkTransport } from '@foundation/native-network';
import {
  createNativeDigest,
  createNativeFileInspector,
  createNativeSignatureVerifier,
  createSecureStore,
} from '@foundation/security';
import { SessionV2Error } from '@foundation/session/fenced-v2';
import { createHostModuleAdmission } from './host-module-admission';
import { useHostServices } from './HostContext';
import fixture from './installationFixture.json';
import NativeDebugDiagnostics from './NativeDebugDiagnostics';
import PolicyRemoteFrame from './PolicyRemoteFrame';

type Entry = {
  abort: AbortController;
  healthStarted: boolean;
  healthWriteIssued: boolean;
  lease?: MountLease;
  namespace?: string;
  permit: EntryPermit;
  reserving: boolean;
  session?: DebugSession;
  stopped: boolean;
  ticket?: Selection;
};
type RemoteProps = { onFoundationReady?: (identity: string) => void };
type RemoteView = {
  admission: ReturnType<typeof createHostModuleAdmission>;
  Component: ComponentType<RemoteProps>;
  handleInvalidated: () => void;
  handleReady: (identity: string) => void;
  host: ReturnType<typeof useHostServices>;
  identityKey?: string;
  lease: MountLease;
};
type Selection = NonNullable<
  Awaited<ReturnType<ModuleInstaller['beginLaunch']>>
>;
const MAX_JSON_BYTES = 1_048_576;
const LOCK_SCOPE_CHARS = 60;
const PENDING_LOCK_MS = 10_000;
const HTTP_SUCCESS_MIN = 200;
const HTTP_SUCCESS_MAX = 300;
// Public SDK contract version supported by this compiled host; unrelated to App version.
const HOST_SDK_VERSION = '1.0.0';
const SESSION_ORIGINS = ['http://localhost:9300', 'http://127.0.0.1:9300'];
const ARTIFACT_ORIGINS = [
  'http://localhost:9200',
  'http://127.0.0.1:9200',
  'http://localhost:9100',
  'http://127.0.0.1:9100',
];
function debugFailureStatus(error: unknown) {
  return error instanceof DebugControllerError &&
    error.code === 'reload-required'
    ? 'blocked · restart-required · fresh-realm-required'
    : 'session-rejected';
}
// One public Re.Pack load hook per JS realm. Entries are removed with their
// actual host lifetime; unmanaged scripts retain Re.Pack's normal loader.
const nativeDebugScriptLoads = new Map<
  string,
  { owner: object; run: () => boolean }
>();
let nativeDebugLoadHookInstalled = false;
function installNativeDebugLoadHook() {
  if (nativeDebugLoadHookInstalled) return;
  ScriptManager.shared.hooks.load(async ({ script, loadScript }) => {
    const owned = nativeDebugScriptLoads.get(script.locator.url);
    if (owned) {
      if (owned.run() !== true) throw new Error('debug-native-script-rejected');
      return true;
    }
    let path: string;
    try {
      path = decodeURIComponent(
        new URL(script.locator.url).pathname,
      ).toLowerCase();
    } catch {
      path = '';
    }
    if (
      script.locator.url.startsWith('file:') &&
      path.includes('/foundation/installed/debug/')
    )
      throw new Error('debug-native-script-unregistered');
    await loadScript();
    return true;
  });
  nativeDebugLoadHookInstalled = true;
}
let debugHostSequence = 0;
const noSessionUnsubscribe = () => {};
const noSessionSubscribe = () => noSessionUnsubscribe;
const noSessionSnapshot = () => undefined;
/** Internal host. Every debug entry shares the compiled host policy authority. */
export default function DebugHost({
  children,
}: {
  readonly children: ReactNode;
}) {
  const hostServices = useHostServices();
  const liveHost = useRef(hostServices);
  useLayoutEffect(() => {
    liveHost.current = hostServices;
  }, [hostServices]);
  const gate = hostServices.configuration?.policy;
  const managedSession = hostServices.session;
  const sessionSnapshot = useSyncExternalStore(
    managedSession
      ? managedSession.subscribe.bind(managedSession)
      : noSessionSubscribe,
    managedSession?.snapshot ?? noSessionSnapshot,
  );
  const managed = hostServices.sessionRequired;
  const legacy = hostServices.profile === 'diagnostic-services' && !managed;
  const [handoffPending, setHandoffPending] = useState(false);
  const [normal, setNormal] = useState(false);
  const [status, setStatus] = useState('initializing');
  const [link, setLink] = useState('');
  const [remoteView, setRemoteView] = useState<RemoteView>();
  const [enabled, setEnabled] = useState(false);
  const actions = useRef<{
    close: () => Promise<void>;
    open: (value: string) => Promise<void>;
    scan: () => Promise<void>;
  }>(undefined);
  useEffect(() => {
    setRemoteView(undefined);
    setEnabled(false);
    setNormal(false);
    setHandoffPending(false);
    if (hostServices.profile === 'diagnostic-producer') {
      setStatus('disabled · diagnostic-producer');
      setNormal(true);
      return;
    }
    if (
      !legacy &&
      (!managed || !managedSession || sessionSnapshot?.status !== 'ready')
    ) {
      setStatus('blocked · host-session-required');
      return;
    }
    let resources:
      | ReturnType<NonNullable<typeof managedSession>['resources']>
      | undefined;
    try {
      resources = managed ? managedSession?.resources() : undefined;
    } catch {
      setStatus('blocked · host-session-unavailable');
      return;
    }
    const runtime = managed ? managedSession?.debugRuntime : undefined;
    if (managed && (!resources || !runtime)) {
      setStatus('blocked · debug-runtime-unavailable');
      return;
    }
    let admission: ReturnType<typeof createHostModuleAdmission> | undefined;
    let removeAdmission: (() => void) | undefined;
    let pendingHandoff: DebugIdentityHandoff | undefined;
    let pendingForeground: string | undefined,
      startupReady = false;
    let alive = true,
      leaving = false,
      normalRuntime = false,
      opening = false,
      policyClosing = false,
      sequence = 0;
    let controller: DebugSessionController | undefined,
      executing: Entry | undefined;
    const entries = new Set<Entry>();
    const pendingMutations = new Set<Promise<void>>();
    let mutationFailed = false;
    const trackMutation = (pending: Promise<void>) => {
      pendingMutations.add(pending);
      void pending.then(
        () => {
          pendingMutations.delete(pending);
        },
        () => {
          mutationFailed = true;
          pendingMutations.delete(pending);
        },
      );
      return pending;
    };
    const isAlive = () => alive && !resources?.signal.aborted;
    const owner = new ModuleScope({
      moduleId: 'debug-host',
      sessionId: `host-${Date.now()}-${++debugHostSequence}`,
    });
    const ownerEnded = () => owner.signal.aborted;
    const debug = createNativeDebug(
      NativeModules.FoundationDebug as NativeDebugBinding,
      owner,
    );
    const security = NativeModules.FoundationSecurity as NativeSecurityBinding;
    const nativeFiles = NativeModules.FoundationFiles as {
      clearDebugNamespace: (namespace: string) => Promise<void>;
      fileUrl: (path: string) => Promise<string>;
    } & NativeModuleFileBinding;
    const secure = legacy
      ? createSecureStore(security, 'debug-host')
      : undefined;
    const pendingKey = `${gate?.scopeKey ?? 'unavailable'}-pending-link`;
    const digestKey = `${gate?.scopeKey ?? 'unavailable'}-last-link-digest`;
    const digest = createNativeDigest(security);
    let activeModuleLock: string | undefined;
    const networkRuntimes = new Map<string, Promise<NetworkRuntimeV3>>();
    const networkV3 = async (url: string) => {
      if (resources?.resourceProtocol !== 3)
        throw new Error('debug-v3-required');
      const currentResources = resources;
      const origin = new URL(url).origin;
      if (![...SESSION_ORIGINS, ...ARTIFACT_ORIGINS].includes(origin))
        throw new Error('untrusted-origin');
      let pending = networkRuntimes.get(origin);
      if (!pending) {
        pending = createFencedNativeSessionNetworkProviderV3(
          NativeModules.FoundationNetwork as NativeNetworkBindingV3,
          {
            appId: currentResources.identity.appId,
            environment: currentResources.identity.environment,
            baseUrl: origin,
            moduleId: owner.identity.moduleId,
            sessionId: owner.identity.sessionId,
            digest,
            allowInsecureHttp: true,
            maxResponseBytes: MAX_JSON_BYTES,
          },
        ).then((provider) => currentResources.ownNetwork(provider));
        networkRuntimes.set(origin, pending);
      }
      const value = await pending;
      if (!isAlive() || ownerEnded()) {
        await value.dispose();
        throw new Error('debug-owner-ended');
      }
      return value;
    };
    const scriptLoadOwner = {};
    const nativeDebug3 = NativeModules.FoundationDebug as {
      evaluateScriptV3(input: Record<string, unknown>): boolean;
      moduleFileV3(input: Record<string, unknown>): Promise<unknown>;
      receiveTransferV3(input: Record<string, unknown>): Promise<unknown>;
    };
    const moduleFile = <T,>(
      operation: string,
      input: Record<string, unknown>,
    ): Promise<T> => {
      if (resources?.resourceProtocol !== 3)
        return Promise.reject(new Error('debug-v3-required'));
      const current = resources.captureCurrent();
      return nativeDebug3.moduleFileV3({
        protocolVersion: 3,
        identity: current.identity,
        fence: current.fence,
        moduleLockToken: activeModuleLock ?? null,
        operation,
        ...input,
      }) as Promise<T>;
    };
    const files = {
      acquireModuleLock: async (name: string, timeout: number) => {
        if (activeModuleLock) throw new Error('debug-module-lock-reentry');
        const token = await nativeFiles.acquireModuleLock(name, timeout);
        activeModuleLock = token;
        return token;
      },
      releaseModuleLock: async (token: string) => {
        if (activeModuleLock !== token)
          throw new Error('debug-module-lock-owner');
        try {
          await nativeFiles.releaseModuleLock(token);
        } finally {
          activeModuleLock = undefined;
        }
      },
      clearDebugNamespace: (namespace: string) =>
        nativeFiles.clearDebugNamespace(namespace),
      inspectFile: (path: string) =>
        resources?.resourceProtocol === 3
          ? moduleFile<{ size: number; sha256: string }>('inspectFile', {
              path,
            })
          : createNativeFileInspector(security).inspectFile(path),
      listChildren: (path: string) =>
        resources?.resourceProtocol === 3
          ? moduleFile<{ name: string; isDirectory: boolean }[]>(
              'listChildren',
              { path },
            )
          : nativeFiles.listChildren(path),
      mkdir: (path: string) =>
        resources?.resourceProtocol === 3
          ? moduleFile<void>('mkdir', { path })
          : nativeFiles.mkdir(path),
      moveDirectory: (source: string, target: string) =>
        resources?.resourceProtocol === 3
          ? moduleFile<void>('moveDirectory', { source, target })
          : nativeFiles.moveDirectory(source, target),
      readText: (path: string) =>
        resources?.resourceProtocol === 3
          ? moduleFile<string | null>('readText', { path })
          : nativeFiles.readText(path),
      writeTextAtomic: (path: string, text: string) =>
        resources?.resourceProtocol === 3
          ? moduleFile<void>('writeTextAtomic', { path, text })
          : nativeFiles.writeTextAtomic(path, text),
      removeTree: (path: string) =>
        resources?.resourceProtocol === 3
          ? moduleFile<void>('removeTree', { path })
          : nativeFiles.removeTree(path),
      fileUrl: async (path: string) => {
        if (resources?.resourceProtocol !== 3) return nativeFiles.fileUrl(path);
        const url = await moduleFile<string>('fileUrl', { path });
        const match =
          /^installed\/(debug\/([A-Za-z0-9][A-Za-z0-9._-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*))\/([a-f0-9]{64})\/(.+)$/.exec(
            path,
          );
        if (!match) throw new Error('debug-script-namespace');
        const candidates = [...entries].filter(
          (entry) =>
            !entry.stopped &&
            entry.namespace === match[1] &&
            entry.session?.sessionId === match[2] &&
            entry.session.moduleId === match[3],
        );
        const entry = candidates.length === 1 ? candidates[0] : undefined;
        if (!entry) throw new Error('debug-script-owner');
        check(entry);
        const currentResources = resources;
        installNativeDebugLoadHook();
        nativeDebugScriptLoads.set(url, {
          owner: scriptLoadOwner,
          run: () => {
            check(entry);
            const current = currentResources.captureCurrent();
            const accepted = nativeDebug3.evaluateScriptV3({
              protocolVersion: 3,
              identity: current.identity,
              fence: current.fence,
              namespace: match[1],
              debugSessionId: match[2],
              moduleId: match[3],
              artifactId: `sha256:${match[4]}`,
              relativePath: match[5],
            });
            check(entry);
            return accepted;
          },
        });
        return url;
      },
    };
    const oldDownloads =
      resources?.resourceProtocol === 3
        ? undefined
        : createNativeDownloader(
            NativeModules.FoundationNetwork as NativeDownloadBinding,
            { owner: () => owner.identity },
          );
    const downloads = {
      async download(input: {
        url: string;
        destinationHandle: string;
        expectedSize: number;
        signal: AbortSignal;
      }) {
        if (!oldDownloads) {
          const session = executing?.session;
          const match =
            /^(staging\/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*)\/(.+)$/.exec(
              input.destinationHandle,
            );
          if (
            resources?.resourceProtocol !== 3 ||
            !session ||
            !match ||
            !activeModuleLock
          )
            throw new Error('debug-transfer-owner');
          const value = await networkV3(input.url);
          const transfer = await value.downloader.downloadWithResult({
            url: input.url,
            expectedSize: input.expectedSize,
            signal: input.signal,
            authentication: 'none',
          });
          try {
            if (input.signal.aborted) throw new Error('debug-entry-cancelled');
            const current = resources.captureCurrent();
            const received = (await nativeDebug3.receiveTransferV3({
              protocolVersion: 3,
              identity: current.identity,
              fence: current.fence,
              debugSessionId: session.sessionId,
              moduleId: session.moduleId,
              namespace: `debug/${session.sessionId}/${session.moduleId}`,
              stage: match[1],
              relativePath: match[2],
              transferHandle: transfer.handle,
              moduleLockToken: activeModuleLock,
            })) as {
              protocolVersion?: number;
              path?: string;
              size?: number;
              sha256?: string;
            };
            if (
              received.protocolVersion !== 3 ||
              received.path !== input.destinationHandle ||
              received.size !== transfer.size ||
              received.sha256 !== transfer.sha256
            )
              throw new Error('debug-transfer-reply');
          } finally {
            await value.releaseTransfer(transfer.handle);
          }
        } else await oldDownloads.download(input);
      },
      async dispose() {
        await oldDownloads?.dispose();
        await Promise.all(
          [...networkRuntimes.values()].map(async (pending) => {
            try {
              await (await pending).dispose();
            } catch {
              /* The failed admission has no live runtime. */
            }
          }),
        );
      },
    };
    const oldTransport =
      resources?.resourceProtocol === 3
        ? undefined
        : createNativeNetworkTransport(
            NativeModules.FoundationNetwork as NativeNetworkBinding,
            { maxResponseBytes: MAX_JSON_BYTES, owner: () => owner.identity },
          );
    const transport = Object.assign(
      async (
        request: {
          url: string;
          method: string;
          headers: Record<string, string>;
          requestId: string;
        },
        signal: AbortSignal,
      ) => {
        if (oldTransport) return oldTransport(request, signal);
        const value = await networkV3(request.url);
        const response = await value.client.request<string>(
          {
            path: request.url,
            method: request.method,
            headers: request.headers,
            responseType: 'text',
            auth: false,
          },
          { signal },
        ).promise;
        return {
          status: response.status,
          headers: response.headers,
          bodyText: response.data,
        };
      },
      {
        dispose: async () => {
          await oldTransport?.dispose();
        },
      },
    );
    const configuration =
      Platform.OS === 'android' ? fixture.android : fixture.ios;
    const host = {
      appId: hostServices.appInfo.appId,
      enabled: false,
      platform: Platform.OS,
      runtimeId:
        resources?.resourceProtocol === 3 ? '' : configuration.host.runtimeId,
      sdkVersion:
        resources?.resourceProtocol === 3
          ? HOST_SDK_VERSION
          : configuration.host.sdkVersion,
    };
    const storage = new NativeModuleStorage(
      {
        acquireModuleLock: (name, timeout) =>
          files.acquireModuleLock(name, timeout),
        inspectFile: (path) => files.inspectFile(path),
        listChildren: (path) => files.listChildren(path),
        mkdir: (path) => files.mkdir(path),
        moveDirectory: (source, target) => files.moveDirectory(source, target),
        readText: (path) => files.readText(path),
        releaseModuleLock: (token) => files.releaseModuleLock(token),
        removeTree: (path) => files.removeTree(path),
        writeTextAtomic: (path, value) => files.writeTextAtomic(path, value),
      },
      () => `${managed ? 'debug-v2' : 'debug'}-${Date.now()}-${++sequence}`,
      resources && runtime
        ? {
            beforeCreateRepair: runtime.beforeCreateRepair(
              resources.identity,
              resources.captureFence,
            ),
            beforeCreateStage: runtime.beforeCreateStage(
              resources.identity,
              resources.captureFence,
            ),
          }
        : {},
    );
    let installer: ModuleInstaller;
    const initializeInstaller = async () => {
      let compatibility: HostCompatibility;
      if (resources?.resourceProtocol === 3) {
        if (Platform.OS !== 'android' && Platform.OS !== 'ios')
          throw new Error('debug-platform-unsupported');
        const descriptor = await readNativeRuntimeCompatibility(
          NativeModules.FoundationAppInfo,
          Platform.OS,
        );
        const api = hostServices.appInfo.apiVersion;
        if (Platform.OS === 'android' && !/^[1-9][0-9]*$/.test(api))
          throw new Error('debug-native-api-unavailable');
        const osApi = Platform.OS === 'android' ? Number(api) : undefined;
        if (osApi !== undefined && !Number.isSafeInteger(osApi))
          throw new Error('debug-native-api-unavailable');
        compatibility = {
          platform: descriptor.platform,
          engineId: descriptor.engineId,
          bundleFormat:
            descriptor.bundleFormat as HostCompatibility['bundleFormat'],
          runtimeId: descriptor.runtimeId,
          runtimeScope: descriptor.runtimeScope,
          basePackageFingerprint: descriptor.basePackageFingerprint,
          sdkVersion: HOST_SDK_VERSION,
          sdkCapabilities: [...hostServices.appInfo.capabilities],
          // This host declares no preloaded remote module dependencies.
          modules: {},
          ...(osApi === undefined ? {} : { osApi }),
        };
      } else {
        // Source2 diagnostic hosts retain their explicitly fixed fixture identity.
        compatibility = configuration.host as HostCompatibility;
      }
      if (!isAlive() || ownerEnded()) return false;
      host.runtimeId = compatibility.runtimeId;
      installer = new ModuleInstaller({
        downloader: downloads,
        host: compatibility,
        storage,
        validate: createPortableManifestValidator(digest),
        verifier: createNativeSignatureVerifier(security, {
          'diagnostic-only': configuration.publicKey,
        }),
      });
      return true;
    };
    const local = new RepackLocalRuntime({
      federation: { registerPlugins, registerRemotes },
      files: {
        fileUrl: (path) => files.fileUrl(path),
        readText: (path) => files.readText(path),
      },
      hasExecutedRemote: (id) =>
        Boolean((globalThis as Record<string, unknown>)[id]),
      scriptManager: ScriptManager.shared,
    });
    const check = (entry: Entry) => {
      if (!admission) throw new Error('host-module-admission-unavailable');
      admission.checkpoint();
      if (liveHost.current !== hostServices)
        throw new Error('host-context-stale');
      resources?.captureFence();
      if (
        !isAlive() ||
        leaving ||
        entry.stopped ||
        entry.abort.signal.aborted ||
        owner.signal.aborted ||
        !gate
      )
        throw new Error('debug-entry-cancelled');
      if (entry.lease) {
        // eslint-disable-next-line testing-library/render-result-naming-convention -- SDK policy boolean, not a Testing Library render result.
        const canRender = gate.canRender(entry.lease);
        const snapshot = gate.leaseSnapshot(entry.lease);
        if (
          !canRender ||
          (snapshot.phase !== 'reserved' && snapshot.phase !== 'running')
        )
          throw new Error('policy-invalidated');
      } else if (!entry.reserving) gate.checkpoint(entry.permit);
      if (entry.session && entry.session.expiresAt <= Date.now())
        throw new Error('debug-session-expired');
    };
    const stopEntry = (entry: Entry) => {
      if (entry.stopped) return;
      entry.stopped = true;
      entries.delete(entry);
      entry.abort.abort();
      if (entry.ticket && entry.namespace && !entry.healthWriteIssued) {
        const cancellation = installer
          .cancelLaunch(
            entry.namespace,
            entry.ticket.artifactId,
            entry.ticket.launchGeneration,
          )
          .catch(() => {
            if (isAlive())
              setStatus(
                'blocked · launch-cancellation-unconfirmed · fresh-realm-required',
              );
          });
        void trackMutation(cancellation);
      }
      if (gate) {
        try {
          gate.cancel(entry.permit);
        } catch {
          /* Already consumed. */
        }
        if (entry.lease) {
          try {
            gate.release(entry.lease);
          } catch {
            /* Already released. */
          }
        }
      }
    };
    const clearPendingHandoff = async () => {
      if (!pendingHandoff || !resources || !runtime) return;
      await runtime.clearHandoff(
        resources.identity,
        resources.captureFence,
        owner.identity,
        pendingHandoff,
        resources.signal,
      );
      pendingHandoff = undefined;
      if (isAlive()) setHandoffPending(false);
    };
    const reload = async () => {
      // HostSession cleanup must observe restart-required; native accepted reload is not a fresh realm ACK.
      if (managed) throw new SessionV2Error('restart-required');
      if (leaving || !isAlive()) return;
      await secure?.delete(pendingKey);
      if (!isAlive() || ownerEnded()) throw new Error('debug-owner-ended');
      leaving = true;
      await debug.reload(); // Keep owner alive until the native reload operation settles.
    };
    const invalidate = () => {
      if (policyClosing || !isAlive()) return;
      policyClosing = true;
      setRemoteView(undefined);
      setStatus('blocked · policy-invalidated · fresh-realm-required');
      for (const entry of entries) stopEntry(entry);
      void downloads.dispose();
      void transport.dispose();
      void (async () => {
        await secure?.delete(pendingKey);
        await controller?.close(); // Controller closes its session before requesting fresh reload.
      })().catch(() => {
        if (isAlive())
          setStatus('blocked · cleanup-unconfirmed · fresh-realm-required');
      });
    };
    const unsubscribe = gate?.subscribe(() => {
      if (policyClosing) return;
      const snapshot = gate.snapshot();
      if (
        snapshot.closed ||
        snapshot.disabledModules.includes('demo_a') ||
        snapshot.reason === 'scope-mismatch' ||
        snapshot.reason === 'policy-regression'
      ) {
        if (entries.size > 0) invalidate();
        return;
      }
      for (const entry of entries) {
        try {
          check(entry);
        } catch {
          if (entry.lease || entry.ticket) {
            invalidate();
            break;
          }
          // A failed request/timeout revokes its permit too. That is not a new
          // remote policy: reject this attempt and retain retry capability.
          stopEntry(entry);
          if (isAlive()) setStatus('session-rejected');
        }
      }
    });
    const step = <T,>(
      entry: Entry,
      work: (signal: AbortSignal) => Promise<T> | T,
      external?: AbortSignal,
    ) => {
      if (!gate) return Promise.reject(new Error('policy-unavailable'));
      check(entry);
      const abort = () => {
        entry.abort.abort();
      };
      external?.addEventListener('abort', abort, { once: true });
      if (external?.aborted) abort();
      return gate
        .run(entry.permit, async (signal) => {
          check(entry);
          const result = await work(signal);
          check(entry);
          return result;
        })
        .finally(() => external?.removeEventListener('abort', abort));
    };
    const rawJson = async (url: string, signal: AbortSignal) => {
      const response = await transport(
        {
          headers: {},
          method: 'GET',
          requestId: `debug-json-${++sequence}`,
          url,
        },
        signal,
      );
      if (
        response.status < HTTP_SUCCESS_MIN ||
        response.status >= HTTP_SUCCESS_MAX
      )
        throw new Error('session-http-rejected');
      return { url, value: JSON.parse(response.bodyText) as unknown };
    };
    const validateLink = async (entry: Entry, value: string) => {
      const url = await step(entry, () =>
        parseDebugLink(value, { enabled: host.enabled }),
      );
      if (!SESSION_ORIGINS.includes(new URL(url).origin))
        throw new Error('untrusted-origin');
      const fetched = await step(entry, (signal) => rawJson(url, signal));
      if (fetched.url !== url) throw new Error('redirect-rejected');
      const session = await step(entry, () =>
        validateDebugSession(fetched.value, host),
      );
      if (session.moduleId !== 'demo_a')
        throw new Error('debug-module-not-configured');
      entry.session = session;
      check(entry);
      return session;
    };
    const reloadInto = async (entry: Entry, value: string) => {
      check(entry);
      if (!gate) throw new Error('policy-unavailable');
      const fingerprint = await step(entry, () => digest(value));
      if (resources && runtime) {
        const session = entry.session;
        if (!session) throw new Error('debug-entry-missing');
        const handoff: DebugIdentityHandoff = {
          debugSessionId: session.sessionId,
          digest: fingerprint,
          expiresAt: session.expiresAt,
          link: value,
          moduleId: session.moduleId,
          namespace: `debug/${session.sessionId}/${session.moduleId}`,
        };
        // Keep the exact pending object until a strict clear receipt or the actual next realm consumes it.
        pendingHandoff = handoff;
        setHandoffPending(true);
        await step(entry, () =>
          runtime.registerHandoff(
            resources.identity,
            resources.captureFence,
            owner.identity,
            handoff,
            resources.signal,
          ),
        );
        try {
          await step(entry, () => debug.reload());
          leaving = true;
          setStatus('reload-accepted · awaiting-fresh-realm');
        } catch (error) {
          if (
            error instanceof NativeDebugError &&
            error.code !== 'E_CANCELLED'
          ) {
            try {
              await clearPendingHandoff();
            } catch {
              setStatus('blocked · handoff-clear-unconfirmed · retry-exit');
              throw new Error('handoff-clear-unconfirmed');
            }
          }
          throw error;
        }
        return;
      }
      if (!secure) throw new Error('debug-session-unavailable');
      await step(entry, async () => {
        const token = await files.acquireModuleLock(
          `dbg-${gate.scopeKey.slice(0, LOCK_SCOPE_CHARS)}`,
          PENDING_LOCK_MS,
        );
        let wrote = false;
        try {
          check(entry);
          await secure.write(pendingKey, value);
          wrote = true;
          check(entry);
          await secure.write(digestKey, fingerprint);
          check(entry);
        } finally {
          try {
            // Keep the OS lock through late secure IO and cleanup, so an old
            // completion cannot overwrite/delete a newer writer in this scope.
            if (
              wrote &&
              (entry.stopped || entry.abort.signal.aborted || !isAlive())
            )
              await secure.delete(pendingKey);
          } finally {
            await files.releaseModuleLock(token);
          }
        }
      });
      check(entry);
      // Entry gate is checked immediately before native reload; keep its permit
      // until the operation settles. Never dispose the owner before reload.
      await step(entry, async () => {
        await debug.reload();
      });
      leaving = true;
    };
    const createController = () => {
      const options: DebugControllerOptions = {
        allowHttp: true,
        artifactBaseUrl: (session, manifest) => {
          if (session.moduleId !== 'demo_a' || manifest.moduleId !== 'demo_a')
            throw new Error('debug-module-not-configured');
          if (!executing) throw new Error('debug-entry-missing');
          check(executing);
          return configuration.baseUrl;
        },
        cleanup: async (namespace) => {
          if (isAlive()) setRemoteView(undefined);
          for (const entry of entries)
            if (entry.namespace === namespace) stopEntry(entry);
          await Promise.all(pendingMutations);
          if (mutationFailed) throw new Error('debug-mutation-unconfirmed');
          if (legacy)
            await storage.withExclusiveLock(() =>
              files.clearDebugNamespace(namespace),
            );
        },
        execute: async ({ namespace, session, signal }) => {
          const entry = executing;
          if (!entry || entry.session?.sessionId !== session.sessionId)
            throw new Error('debug-entry-mismatch');
          entry.namespace = namespace;
          check(entry);
          if (isAlive()) setStatus('executing');
          const selected = await step(
            entry,
            async () => {
              const result = await installer.beginLaunch(namespace);
              if (result) entry.ticket = result;
              if (
                entry.stopped ||
                entry.abort.signal.aborted ||
                !isAlive() ||
                signal.aborted
              ) {
                if (result)
                  await installer.cancelLaunch(
                    namespace,
                    result.artifactId,
                    result.launchGeneration,
                  );
                throw new Error('debug-entry-cancelled');
              }
              return result;
            },
            signal,
          );
          if (!selected) throw new Error('no-debug-launch');
          const handle = await step(
            entry,
            () => storage.installedHandle(namespace, selected.artifactId),
            signal,
          );
          await step(
            entry,
            () => local.bind(selected.manifest, handle),
            signal,
          );
          const remote = await step(
            entry,
            () =>
              loadRemote<{
                default: ComponentType<RemoteProps>;
                foundationModuleIdentity: string;
              }>('demo_a/App'),
            signal,
          );
          if (remote?.foundationModuleIdentity !== 'demo_a:v1' || !gate)
            throw new Error('module-identity-rejected');
          check(entry);
          entry.reserving = true;
          const lease = gate.reserveMount(entry.permit);
          entry.lease = lease;
          entry.reserving = false;
          check(entry);
          const remoteAdmission = admission;
          if (!remoteAdmission)
            throw new Error('host-module-admission-unavailable');
          await new Promise<void>((resolve, reject) => {
            const abort = () => {
              if (isAlive()) setRemoteView(undefined);
              finish(false);
            };
            signal.addEventListener('abort', abort, { once: true });
            entry.abort.signal.addEventListener('abort', abort, { once: true });
            const finish = (success: boolean) => {
              signal.removeEventListener('abort', abort);
              entry.abort.signal.removeEventListener('abort', abort);
              if (success) resolve();
              else reject(new Error('debug-health-unconfirmed'));
            };
            if (signal.aborted || entry.abort.signal.aborted) {
              finish(false);
              return;
            }
            setRemoteView({
              admission: remoteAdmission,
              Component: remote.default,
              handleInvalidated: invalidate,
              handleReady: (identity) => {
                if (
                  entry.healthStarted ||
                  identity !== remote.foundationModuleIdentity
                )
                  return;
                try {
                  check(entry);
                  gate.confirmMounted(lease);
                  check(entry);
                } catch {
                  invalidate();
                  finish(false);
                  return;
                }
                entry.healthStarted = true;
                void (async () => {
                  check(entry);
                  entry.healthWriteIssued = true;
                  await trackMutation(
                    installer.markHealthy(
                      namespace,
                      selected.artifactId,
                      selected.launchGeneration,
                    ),
                  );
                  check(entry);
                })().then(
                  () => {
                    finish(true);
                  },
                  () => {
                    invalidate();
                    finish(false);
                  },
                );
              },
              host: hostServices,
              identityKey: resources?.identityKey,
              lease,
            });
          });
        },
        fetchJson: (url, signal) => {
          if (!executing) throw new Error('debug-entry-missing');
          return step(executing, (joined) => rawJson(url, joined), signal);
        },
        host,
        install: (artifact, base, options) => {
          const entry = executing;
          if (!entry || entry.session?.sessionId !== options.debugSessionId)
            throw new Error('debug-entry-mismatch');
          check(entry);
          if (isAlive()) setStatus('installing');
          return step(
            entry,
            async (signal) => {
              const namespace = await installer.install(artifact, base, {
                ...options,
                signal,
              });
              entry.namespace = namespace;
              if (entry.stopped || entry.abort.signal.aborted || !isAlive()) {
                if (legacy)
                  await storage.withExclusiveLock(() =>
                    files.clearDebugNamespace(namespace),
                  );
                throw new Error('debug-entry-cancelled');
              }
              return namespace;
            },
            options.signal,
          );
        },
        owner,
        reload,
        trustedArtifactOrigins: ARTIFACT_ORIGINS,
        trustedSessionOrigins: SESSION_ORIGINS,
      };
      return resources && runtime
        ? runtime.createController(
            resources.identity,
            resources.captureFence,
            options,
          )
        : new DebugSessionController(options);
    };
    const open = async (value: string, expected?: DebugIdentityHandoff) => {
      if (!host.enabled || !gate || policyClosing || leaving || !isAlive())
        throw new Error('debug-entry-unavailable');
      if (opening) throw new Error('debug-entry-busy');
      if (pendingHandoff)
        throw new Error('handoff-pending · explicit-exit-required');
      const abort = new AbortController();
      const entry: Entry = {
        abort,
        healthStarted: false,
        healthWriteIssued: false,
        permit: gate.begin(['demo_a'], {
          generation: gate.generation,
          kind: 'debug',
          signal: abort.signal,
        }),
        reserving: false,
        stopped: false,
      };
      entries.add(entry);
      opening = true;
      const previous = executing;
      try {
        if (resources && runtime)
          await runtime.prepareIdentity(
            resources.identity,
            resources.captureFence(),
            resources.signal,
          );
        const validated = await validateLink(entry, value);
        if (
          expected &&
          (validated.sessionId !== expected.debugSessionId ||
            validated.moduleId !== expected.moduleId ||
            validated.expiresAt !== expected.expiresAt)
        )
          throw new Error('handoff-session-mismatch');
        executing = entry;
        if (
          normalRuntime ||
          Boolean((globalThis as Record<string, unknown>).demo_a)
        ) {
          if (controller?.snapshot().status === 'active') {
            try {
              await controller.open(value);
              check(entry);
              if (isAlive()) setStatus('active');
              return;
            } catch {
              check(entry);
              await reloadInto(entry, value);
              return;
            }
          }
          await reloadInto(entry, value);
          return;
        }
        controller ??= createController();
        if (isAlive()) setStatus('resolving');
        await controller.open(value);
        check(entry);
        if (isAlive()) setStatus('active');
      } finally {
        opening = false;
        if (!entry.lease) {
          stopEntry(entry);
          if (executing === entry) executing = previous;
        }
      }
    };
    actions.current = {
      close: async () => {
        for (const entry of entries) stopEntry(entry);
        if (isAlive()) setRemoteView(undefined);
        if (managed) {
          // Explicit exit revokes only this exact pending handoff, never tombstones the account.
          await clearPendingHandoff();
          await controller?.close().catch(() => {});
          if (!isAlive() || ownerEnded()) throw new Error('debug-owner-ended');
          await debug.reload();
          leaving = true;
          if (isAlive())
            setStatus('exit-reload-accepted · awaiting-fresh-realm');
        } else {
          await controller?.close();
          if (isAlive()) setStatus('closed · fresh-realm-required');
        }
      },
      open,
      scan: async () => {
        await open(await debug.scan({ signal: resources?.signal }));
      },
    };
    const subscription = Linking.addEventListener('url', (event) => {
      if (managed && !startupReady) {
        pendingForeground = event.url;
        setLink(event.url);
        return;
      }
      void open(event.url).catch((error: unknown) => {
        if (isAlive() && !policyClosing) setStatus(debugFailureStatus(error));
      });
    });
    const start = async () => {
      if (!(await initializeInstaller())) return;
      const capabilities = await debug.capabilities();
      if (!isAlive() || ownerEnded()) return;
      admission = createHostModuleAdmission(hostServices, {
        internalNativeHost: capabilities.internalHost,
        kind: 'debug',
      });
      removeAdmission = admission.subscribe(() => {
        invalidate();
        endIdentity();
      });
      host.enabled = capabilities.internalHost;
      setEnabled(host.enabled);
      if (!host.enabled) {
        normalRuntime = true;
        setNormal(true);
        setStatus('disabled');
        return;
      }
      if (!gate) {
        normalRuntime = true;
        setNormal(true);
        setStatus('blocked · policy-unavailable');
        return;
      }
      if (resources && runtime) {
        const handoff = await runtime.consumeHandoff(
          resources.identity,
          resources.captureFence,
          owner.identity,
          resources.signal,
        );
        if (!isAlive() || ownerEnded()) return;
        if (handoff) {
          setLink(handoff.link);
          await open(handoff.link, handoff);
          startupReady = true;
          if (pendingForeground) setLink(pendingForeground);
          return;
        }
        const initial = await Linking.getInitialURL();
        if (!isAlive() || ownerEnded()) return;
        startupReady = true;
        if (pendingForeground) {
          const next = pendingForeground;
          pendingForeground = undefined;
          await open(next);
          return;
        }
        normalRuntime = true;
        setNormal(true);
        // OS initialURL has no delivery token. Retain it visibly, never auto-loop after RN reload.
        if (initial?.startsWith('foundation-debug://')) {
          setLink(initial);
          setStatus('initial-link-ready · confirm-open');
        } else setStatus('idle');
        return;
      }
      if (!secure) throw new Error('debug-session-unavailable');
      let selected = await secure.read(pendingKey);
      const initial = await Linking.getInitialURL();
      if (
        !selected &&
        initial &&
        (await digest(initial)) !== (await secure.read(digestKey))
      )
        selected = initial;
      if (!isAlive() || ownerEnded()) return;
      startupReady = true;
      if (selected) await open(selected);
      else {
        normalRuntime = true;
        setNormal(true);
        setStatus('idle');
      }
    };
    void start().catch(async (error: unknown) => {
      await secure?.delete(pendingKey).catch(() => {});
      await controller?.close('failed').catch(() => {
        if (isAlive()) setStatus('blocked · fresh-realm-required');
      });
      if (isAlive() && !policyClosing) {
        setStatus(debugFailureStatus(error));
        if (!leaving && !managed) {
          normalRuntime = true;
          setNormal(true);
        }
      }
    });
    const endIdentity = () => {
      for (const entry of entries) stopEntry(entry);
      setRemoteView(undefined);
      owner.dispose();
      void Promise.allSettled([
        downloads.dispose(),
        transport.dispose(),
        controller?.close(),
      ]);
    };
    resources?.signal.addEventListener('abort', endIdentity, { once: true });
    if (resources?.signal.aborted) endIdentity();
    return () => {
      for (const [url, entry] of nativeDebugScriptLoads)
        if (entry.owner === scriptLoadOwner) nativeDebugScriptLoads.delete(url);
      resources?.signal.removeEventListener('abort', endIdentity);
      removeAdmission?.();
      alive = false;
      leaving = true;
      subscription.remove();
      unsubscribe?.();
      for (const entry of entries) stopEntry(entry);
      owner.dispose();
      void downloads.dispose();
      void transport.dispose();
      void controller?.close().catch(() => {});
      actions.current = undefined;
    };
  }, [
    gate,
    hostServices,
    hostServices.appInfo.appId,
    hostServices.profile,
    legacy,
    managed,
    managedSession,
    sessionSnapshot?.identityKey,
    sessionSnapshot?.status,
  ]);
  const handleLink = async (value: string) => {
    if (!actions.current) throw new Error('debug-not-ready');
    await actions.current.open(value);
  };
  const handlePaste = () => {
    const value = link;
    setLink('');
    void handleLink(value).catch((error: unknown) => {
      setStatus(debugFailureStatus(error));
    });
  };
  const handleExit = () => {
    void actions.current?.close().catch(() => {
      setStatus('exit-failed · fresh-realm-required');
    });
  };
  if (hostServices.profile === 'diagnostic-producer') return children;
  let remoteCurrent =
    remoteView?.host === hostServices &&
    (!managed ||
      (sessionSnapshot?.status === 'ready' &&
        remoteView.identityKey === sessionSnapshot.identityKey));
  if (remoteCurrent && remoteView) {
    try {
      remoteView.admission.checkpoint();
    } catch {
      remoteCurrent = false;
    }
  }
  return (
    <View style={{ gap: 12 }}>
      {legacy ? <NativeDebugDiagnostics onLink={handleLink} /> : undefined}
      <Text>
        Debug session:{' '}
        {handoffPending
          ? 'pending handoff · exit to confirm cancellation'
          : status}
      </Text>
      {enabled ? (
        <View style={{ gap: 8 }}>
          {managed ? (
            <Pressable
              accessibilityRole="button"
              disabled={handoffPending}
              onPress={() => {
                void actions.current?.scan().catch(() => {
                  setStatus('session-rejected');
                });
              }}
            >
              <Text>Scan module QR</Text>
            </Pressable>
          ) : undefined}
          <TextInput
            accessibilityLabel="Debug module link"
            onChangeText={setLink}
            placeholder="Paste foundation-debug link"
            value={link}
          />
          <Pressable
            accessibilityRole="button"
            disabled={handoffPending}
            onPress={handlePaste}
          >
            <Text>Open module link</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={handleExit}>
            <Text>Exit module debug</Text>
          </Pressable>
        </View>
      ) : undefined}
      <ErrorBoundary
        fallback={
          <Text accessibilityRole="alert">Debug module rendering failed</Text>
        }
        onError={() => remoteView?.handleInvalidated()}
      >
        {remoteView && gate && remoteCurrent ? (
          <PolicyRemoteFrame
            Component={remoteView.Component}
            gate={gate}
            lease={remoteView.lease}
            onFoundationReady={remoteView.handleReady}
            onInvalidated={remoteView.handleInvalidated}
          />
        ) : undefined}
      </ErrorBoundary>
      {normal ? children : undefined}
    </View>
  );
}
