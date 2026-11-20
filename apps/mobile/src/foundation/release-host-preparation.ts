import type {
  PrepareReleaseHost,
  ReleaseRemoteComponent,
} from './ModuleReleaseBoundary';
import type {
  ReleaseNativeFiles,
  ReleaseNativeIO,
} from './release-native-io-v3';
import type { NativeAppInfoBinding } from '@foundation/app-info';
import type { NativeBootBinding } from '@foundation/boot';
import type { HostCompatibility } from '@foundation/module-runtime';
import type {
  NativeDownloadBinding,
  NativeNetworkBinding,
} from '@foundation/native-network';
import type { Scope } from '@foundation/release-runtime';
import type {
  ReleaseHostControllerOptions,
  ReleaseHostObservers,
} from '@foundation/release-runtime/host-controller';
import type {
  NativeIntegrityBinding,
  NativeReleaseRealmBinding,
  NativeSecurityBinding,
} from '@foundation/security';

import { ScriptManager } from '@callstack/repack/client';
import { readNativeRuntimeCompatibility } from '@foundation/app-info';
import { createNativeBoot } from '@foundation/boot';
import { canonicalJson } from '@foundation/module-runtime';
import { validateHostModuleDeclarations } from '@foundation/module-runtime/host-declarations';
import { NativeModuleStorage } from '@foundation/module-runtime/native-storage';
import { RepackLocalRuntime } from '@foundation/module-runtime/repack-local';
import {
  createNativeDownloader,
  createNativeNetworkTransport,
} from '@foundation/native-network';
import {
  createNativeDigest,
  createNativeFileInspector,
  createNativeIntegrity,
  createNativeSignatureVerifier,
  createSecureStore,
} from '@foundation/security';
import {
  loadRemote,
  registerPlugins,
  registerRemotes,
} from '@module-federation/enhanced/runtime';
import { NativeModules, Platform } from 'react-native';

import declarationInput from '../../host-modules.json';
import { createHostModuleAdmission } from './host-module-admission';
import { createPortableReleaseIO } from './release-native-io';
const declarations = validateHostModuleDeclarations(declarationInput);
const HTTP_OK = 200;

export type InternalReleasePreparation = Readonly<{
  /** Only the explicit internal Source2 compatibility branch consumes this. */
  allowHttp?: boolean;
  legacyHost?: HostCompatibility;
  observers?(context: {
    boot: ReturnType<typeof createNativeBoot>;
    files: ReleaseNativeFiles;
    internalHost: boolean;
    platform: 'android' | 'ios';
    scopeKey: string;
    signal: AbortSignal;
  }): ReleaseHostObservers;
  validate?(context: {
    internalHost: boolean;
    platform: 'android' | 'ios';
  }): void;
}>;
export type NativeReleaseConfiguration = Readonly<{
  artifactPublicKeys: Readonly<Record<string, string>>;
  enabled: boolean;
  expectedIdentities: Readonly<Record<string, string>>;
  origin: string;
  releasePublicKeys: Readonly<Record<string, string>>;
  scope: Scope;
  /** Consumer-owned real control-plane credentials; never a Session bearer. */
  credentials(
    signal: AbortSignal,
    get: (url: string, signal: AbortSignal) => Promise<unknown>,
  ): Promise<{ expiresAt: number; token: string }>;
}>;

/** Build-owned production adapter. Neither launch props nor remote manifests
 * select keys, runtime identity, resource protocol or native implementations. */
export function createReleaseHostPreparation(
  configuration: NativeReleaseConfiguration,
  internal?: InternalReleasePreparation,
): PrepareReleaseHost {
  // Keep executable credentials separate from the immutable serializable policy.
  const { credentials, ...input } = configuration;
  const compiled = structuredClone(input);
  return async (
    host,
    signal,
  ): Promise<ReleaseHostControllerOptions<ReleaseRemoteComponent>> => {
    if (Platform.OS !== 'android' && Platform.OS !== 'ios')
      throw new Error('release-platform-unavailable');
    const platform = Platform.OS;
    const capability = await (
      NativeModules.FoundationDebug as {
        getCapabilities(): Promise<{ internalHost: boolean }>;
      }
    ).getCapabilities();
    if (typeof capability.internalHost !== 'boolean')
      throw new Error('release-native-capability');
    const internalHost = capability.internalHost;
    if (internal && !internalHost)
      throw new Error('release-internal-adapter-rejected');
    internal?.validate?.({ internalHost, platform });
    const admission = createHostModuleAdmission(host, {
      internalNativeHost: internalHost,
      kind: 'release',
    });
    const guard = () => {
      if (signal.aborted) throw new Error('release-initialization-cancelled');
      admission.checkpoint();
    };
    guard();
    if (!host.configuration) throw new Error('release-configuration-required');
    if (host.upgradeRequired && !host.upgrade)
      throw new Error('release-upgrade-policy-required');
    const hostConfiguration = host.configuration;
    const hostUpgrade = host.upgrade;
    const security =
      NativeModules.FoundationSecurity as NativeIntegrityBinding &
        NativeReleaseRealmBinding &
        NativeSecurityBinding;
    const digest = createNativeDigest(security);
    const scopeKey = await digest(canonicalJson(compiled.scope));
    guard();
    const resource = host.session?.resources();
    let compatibility: HostCompatibility;
    let io: ReleaseNativeIO;
    if (resource) {
      if (resource.identity.environment !== compiled.scope.environment)
        throw new Error('release-environment-mismatch');
      const installed = await readNativeRuntimeCompatibility(
        NativeModules.FoundationAppInfo as NativeAppInfoBinding,
        platform,
      );
      guard();
      const osApi =
        platform === 'android' ? Number(host.appInfo.apiVersion) : undefined;
      if (
        osApi !== undefined &&
        (!/^[1-9]\d*$/.test(host.appInfo.apiVersion) ||
          !Number.isSafeInteger(osApi))
      )
        throw new Error('release-native-api-unavailable');
      compatibility = {
        basePackageFingerprint: installed.basePackageFingerprint,
        bundleFormat:
          installed.bundleFormat as HostCompatibility['bundleFormat'],
        engineId: installed.engineId,
        modules: {},
        platform: installed.platform,
        runtimeId: installed.runtimeId,
        runtimeScope: installed.runtimeScope,
        sdkCapabilities: [...host.appInfo.capabilities],
        sdkVersion: '1.0.0',
        ...(osApi === undefined ? {} : { osApi }),
      };
      if (!host.releaseIO) throw new Error('release-native-backend-required');
      io = await createPortableReleaseIO({
        digest,
        factory: host.releaseIO,
        internalHost,
        origin: compiled.origin,
        resources: resource,
        scopeKey,
        signal,
      });
    } else {
      if (!internalHost || !internal?.legacyHost)
        throw new Error('release-native-v3-required');
      compatibility = internal.legacyHost;
      const nativeFiles = NativeModules.FoundationFiles as ReleaseNativeFiles;
      const inspector = createNativeFileInspector(security);
      const files: ReleaseNativeFiles = {
        acquireModuleLock: (name, timeout) =>
          nativeFiles.acquireModuleLock(name, timeout),
        fileUrl: (path) => nativeFiles.fileUrl(path),
        inspectFile: (path) => inspector.inspectFile(path),
        listChildren: (path) => nativeFiles.listChildren(path),
        mkdir: (path) => nativeFiles.mkdir(path),
        moveDirectory: (source, target) =>
          nativeFiles.moveDirectory(source, target),
        readText: (path) => nativeFiles.readText(path),
        releaseModuleLock: (token) => nativeFiles.releaseModuleLock(token),
        removeTree: (path) => nativeFiles.removeTree(path),
        writeTextAtomic: (path, text) =>
          nativeFiles.writeTextAtomic(path, text),
      };
      let count = 0;
      const sessionId = `release-host-${Date.now()}`;
      io = {
        createDownloader: ({ grant }) =>
          createNativeDownloader(
            NativeModules.FoundationNetwork as NativeDownloadBinding,
            {
              headers: () => grant.headers,
              owner: () => ({ moduleId: 'release-host', sessionId }),
            },
          ),
        executionFiles: (_launch, context) => ({
          async fileUrl(path) {
            context.checkpoint();
            return files.fileUrl(path);
          },
          async readText(path) {
            context.checkpoint();
            return files.readText(path);
          },
        }),
        files,
        network: createNativeNetworkTransport(
          NativeModules.FoundationNetwork as NativeNetworkBinding,
          {
            maxResponseBytes: 1_048_576,
            owner: () => ({ moduleId: 'release-host', sessionId }),
          },
        ),
        protocolVersion: 2,
        stageId: () => `release-stage-${Date.now()}-${++count}`,
      };
    }
    // Keep physical IO registered even if later preparation or validation fails.
    const closeIO = io.network.dispose.bind(io.network);
    const owner = resource
      ? resource.ownDisposable({ dispose: closeIO })
      : { dispose: closeIO };
    const transport = Object.assign(
      (...requestArguments: Parameters<typeof io.network>) =>
        io.network(...requestArguments),
      { dispose: () => owner.dispose() },
    );
    try {
      guard();
      const boot = createNativeBoot(
        NativeModules.FoundationBoot as NativeBootBinding,
      );
      const storage = new NativeModuleStorage(io.files, io.stageId);
      let installationId = host.installationId;
      if (io.protocolVersion === 2) {
        // Preserve the existing diagnostic outbox namespace across refactoring.
        const secure = createSecureStore(security, 'release-host');
        const identityKey = `installation-${await digest(canonicalJson({ appId: compiled.scope.appId, environment: compiled.scope.environment }))}`;
        installationId = (await secure.read(identityKey)) ?? '';
        if (!installationId && compiled.scope.appId === 'foundation-diagnostic')
          installationId = (await secure.read('installation-id')) ?? '';
        installationId ||= `anonymous-${await digest(canonicalJson({ appId: compiled.scope.appId, environment: compiled.scope.environment, installationId: host.installationId }))}`;
        await secure.write(identityKey, installationId);
      }
      guard();
      let sequence = 0;
      const id = () => `release-launch-${Date.now()}-${++sequence}`;
      const get = async (url: string, requestSignal: AbortSignal) => {
        guard();
        const response = await transport(
          { headers: {}, method: 'GET', requestId: id(), url },
          requestSignal,
        );
        guard();
        if (response.status !== HTTP_OK)
          throw new Error('release-credential-http');
        return JSON.parse(response.bodyText) as unknown;
      };
      return {
        configuration: {
          declarations,
          enabled: compiled.enabled,
          expectedIdentities: compiled.expectedIdentities,
          host: compatibility,
          origin: compiled.origin,
          scope: compiled.scope,
          ...(internal?.allowHttp ? { allowHttp: true } : {}),
        },
        ports: {
          admission,
          configuration: {
            isModuleEnabled: (moduleId) =>
              hostConfiguration.client.isModuleEnabled(moduleId),
            policy: hostConfiguration.policy,
            refresh: () => hostConfiguration.refresh(),
            scope: () => hostConfiguration.client.snapshot().scope,
          },
          internalHost,
          protocolVersion: io.protocolVersion,
          ...(hostUpgrade
            ? {
                upgrade: {
                  canEnterModules: () => hostUpgrade.client.canEnterModules(),
                  subscribe: (listener) =>
                    hostUpgrade.client.subscribe(listener),
                },
              }
            : {}),
          artifactVerifier: createNativeSignatureVerifier(
            security,
            compiled.artifactPublicKeys,
          ),
          boot,
          comboFiles: io.files,
          createDownloader: io.createDownloader,
          credentials: (requestSignal) => credentials(requestSignal, get),
          digest,
          id,
          installationId,
          integrity: createNativeIntegrity(security, scopeKey),
          moduleStorage: storage,
          network: transport,
          releaseVerifier: createNativeSignatureVerifier(
            security,
            compiled.releasePublicKeys,
          ),
          ...(io.protocolVersion === 3
            ? { failureCommit: boot.failureAuthority(scopeKey) }
            : {}),
          claimFreshRealm: async () => {
            guard();
            if (
              Object.keys(declarations.modules).some((key) =>
                Boolean((globalThis as Record<string, unknown>)[key]),
              )
            )
              throw new Error('release-remote-already-executed');
            return security.claimReleaseRealm();
          },
          forLaunch(launch, context) {
            context.checkpoint();
            const local = new RepackLocalRuntime({
              federation: { registerPlugins, registerRemotes },
              files: io.executionFiles(launch, context),
              hasExecutedRemote: (moduleId) =>
                Boolean((globalThis as Record<string, unknown>)[moduleId]),
              scriptManager: ScriptManager.shared,
            });
            return {
              async bind(manifest, handle) {
                context.checkpoint();
                await local.bind(manifest, handle);
                context.checkpoint();
              },
              async load(specifier) {
                context.checkpoint();
                const result = await loadRemote<{
                  default: ReleaseRemoteComponent;
                  foundationModuleIdentity: string;
                }>(specifier);
                context.checkpoint();
                return result;
              },
            };
          },
        },
        ...(internal?.observers
          ? {
              observers: internal.observers({
                boot,
                files: io.files,
                internalHost,
                platform,
                scopeKey,
                signal,
              }),
            }
          : {}),
      };
    } catch (error) {
      await owner.dispose();
      throw error;
    }
  };
}
