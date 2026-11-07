import type { NativeBootBinding } from '@foundation/boot';
import type { HostCompatibility } from '@foundation/module-runtime';
import type {
  NativeDownloadBinding,
  NativeNetworkBinding,
} from '@foundation/native-network';
import type {
  NativeIntegrityBinding,
  NativeReleaseRealmBinding,
  NativeSecurityBinding,
} from '@foundation/security';
import type {
  ReleaseHostObservers,
  ReleaseHostControllerOptions,
} from '@foundation/release-runtime/host-controller';
import type {
  ReleaseNativeIO,
  ReleaseNativeFiles,
} from './release-native-io-v3';
import type {
  PrepareReleaseHost,
  ReleaseRemoteComponent,
} from './ModuleReleaseBoundary';
import type { Scope } from '@foundation/release-runtime';

import { NativeModules, Platform } from 'react-native';
import { ScriptManager } from '@callstack/repack/client';
import {
  loadRemote,
  registerPlugins,
  registerRemotes,
} from '@module-federation/enhanced/runtime';
import { readNativeRuntimeCompatibility } from '@foundation/app-info';
import { createNativeBoot } from '@foundation/boot';
import { canonicalJson } from '@foundation/module-runtime';
import { NativeModuleStorage } from '@foundation/module-runtime/native-storage';
import { RepackLocalRuntime } from '@foundation/module-runtime/repack-local';
import { validateHostModuleDeclarations } from '@foundation/module-runtime/host-declarations';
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
import { createHostModuleAdmission } from './host-module-admission';
import { createReleaseNativeIOV3 } from './release-native-io-v3';
import declarationInput from '../../host-modules.json';
const declarations = validateHostModuleDeclarations(declarationInput);

export type NativeReleaseConfiguration = Readonly<{
  enabled: boolean;
  scope: Scope;
  origin: string;
  artifactPublicKeys: Readonly<Record<string, string>>;
  releasePublicKeys: Readonly<Record<string, string>>;
  expectedIdentities: Readonly<Record<string, string>>;
  /** Consumer-owned real control-plane credentials; never a Session bearer. */
  credentials(
    signal: AbortSignal,
    get: (url: string, signal: AbortSignal) => Promise<unknown>,
  ): Promise<{ token: string; expiresAt: number }>;
}>;
export type InternalReleasePreparation = Readonly<{
  /** Only the explicit internal Source2 compatibility branch consumes this. */
  legacyHost?: HostCompatibility;
  allowHttp?: boolean;
  validate?(context: {
    internalHost: boolean;
    platform: 'android' | 'ios';
  }): void;
  observers?(context: {
    internalHost: boolean;
    platform: 'android' | 'ios';
    signal: AbortSignal;
    files: ReleaseNativeFiles;
    boot: ReturnType<typeof createNativeBoot>;
    scopeKey: string;
  }): ReleaseHostObservers;
}>;

/** Build-owned production adapter. Neither launch props nor remote manifests
 * select keys, runtime identity, resource protocol or native implementations. */
export function createReleaseHostPreparation(
  configuration: NativeReleaseConfiguration,
  internal?: InternalReleasePreparation,
): PrepareReleaseHost {
  // Keep executable credentials separate from the immutable serializable policy.
  const { credentials, ...input } = configuration;
  const compiled = JSON.parse(JSON.stringify(input)) as typeof input;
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
    const security =
      NativeModules.FoundationSecurity as NativeIntegrityBinding &
        NativeSecurityBinding &
        NativeReleaseRealmBinding;
    const digest = createNativeDigest(security);
    const scopeKey = await digest(canonicalJson(compiled.scope));
    guard();
    const resource = host.session?.legacyResources();
    let compatibility: HostCompatibility;
    let io: ReleaseNativeIO;
    if (resource?.resourceProtocol === 3) {
      if (resource.identity.environment !== compiled.scope.environment)
        throw new Error('release-environment-mismatch');
      const installed = await readNativeRuntimeCompatibility(
        NativeModules.FoundationAppInfo,
        platform,
      );
      guard();
      const osApi =
        platform === 'android' ? Number(host.appInfo.apiVersion) : undefined;
      if (
        osApi !== undefined &&
        (!/^[1-9][0-9]*$/.test(host.appInfo.apiVersion) ||
          !Number.isSafeInteger(osApi))
      )
        throw new Error('release-native-api-unavailable');
      compatibility = {
        platform: installed.platform,
        engineId: installed.engineId,
        bundleFormat:
          installed.bundleFormat as HostCompatibility['bundleFormat'],
        runtimeId: installed.runtimeId,
        runtimeScope: installed.runtimeScope,
        basePackageFingerprint: installed.basePackageFingerprint,
        sdkVersion: '1.0.0',
        sdkCapabilities: [...host.appInfo.capabilities],
        modules: {},
        ...(osApi === undefined ? {} : { osApi }),
      };
      io = await createReleaseNativeIOV3({
        resources: resource,
        digest,
        scopeKey,
        origin: compiled.origin,
        internalHost,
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
        releaseModuleLock: (token) => nativeFiles.releaseModuleLock(token),
        listChildren: (path) => nativeFiles.listChildren(path),
        mkdir: (path) => nativeFiles.mkdir(path),
        removeTree: (path) => nativeFiles.removeTree(path),
        moveDirectory: (source, target) =>
          nativeFiles.moveDirectory(source, target),
        readText: (path) => nativeFiles.readText(path),
        writeTextAtomic: (path, text) =>
          nativeFiles.writeTextAtomic(path, text),
        inspectFile: (path) => inspector.inspectFile(path),
        fileUrl: (path) => nativeFiles.fileUrl(path),
      };
      let count = 0;
      const sessionId = `release-host-${Date.now()}`;
      io = {
        protocolVersion: 2,
        files,
        network: createNativeNetworkTransport(
          NativeModules.FoundationNetwork as NativeNetworkBinding,
          {
            owner: () => ({ moduleId: 'release-host', sessionId }),
            maxResponseBytes: 1_048_576,
          },
        ),
        createDownloader: ({ grant }) =>
          createNativeDownloader(
            NativeModules.FoundationNetwork as NativeDownloadBinding,
            {
              owner: () => ({ moduleId: 'release-host', sessionId }),
              headers: () => grant.headers,
            },
          ),
        stageId: () => `release-stage-${Date.now()}-${++count}`,
        executionFiles: (_launch, context) => ({
          async readText(path) {
            context.checkpoint();
            return files.readText(path);
          },
          async fileUrl(path) {
            context.checkpoint();
            return files.fileUrl(path);
          },
        }),
      };
    }
    // Keep physical IO registered even if later preparation or validation fails.
    const closeIO = io.network.dispose.bind(io.network);
    const owner =
      resource?.resourceProtocol === 3
        ? resource.ownDisposable({ dispose: closeIO })
        : { dispose: closeIO };
    const transport = Object.assign(
      (...args: Parameters<typeof io.network>) => io.network(...args),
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
          { url, method: 'GET', headers: {}, requestId: id() },
          requestSignal,
        );
        guard();
        if (response.status !== 200) throw new Error('release-credential-http');
        return JSON.parse(response.bodyText) as unknown;
      };
      return {
        configuration: {
          enabled: compiled.enabled,
          scope: compiled.scope,
          origin: compiled.origin,
          host: compatibility,
          declarations,
          expectedIdentities: compiled.expectedIdentities,
          ...(internal?.allowHttp ? { allowHttp: true } : {}),
        },
        ports: {
          protocolVersion: io.protocolVersion,
          internalHost,
          admission,
          configuration: {
            scope: () => host.configuration!.client.snapshot().scope,
            refresh: () => host.configuration!.refresh(),
            isModuleEnabled: (moduleId) =>
              host.configuration!.client.isModuleEnabled(moduleId),
            policy: host.configuration.policy,
          },
          ...(host.upgrade
            ? {
                upgrade: {
                  canEnterModules: () => host.upgrade!.client.canEnterModules(),
                  subscribe: (listener) =>
                    host.upgrade!.client.subscribe(listener),
                },
              }
            : {}),
          network: transport,
          credentials: (requestSignal) => credentials(requestSignal, get),
          installationId,
          id,
          digest,
          integrity: createNativeIntegrity(security, scopeKey),
          artifactVerifier: createNativeSignatureVerifier(
            security,
            compiled.artifactPublicKeys,
          ),
          releaseVerifier: createNativeSignatureVerifier(
            security,
            compiled.releasePublicKeys,
          ),
          moduleStorage: storage,
          comboFiles: io.files,
          createDownloader: io.createDownloader,
          boot,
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
              scriptManager: ScriptManager.shared,
              files: io.executionFiles(launch, context),
              hasExecutedRemote: (moduleId) =>
                Boolean((globalThis as Record<string, unknown>)[moduleId]),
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
                internalHost,
                platform,
                signal,
                files: io.files,
                boot,
                scopeKey,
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
