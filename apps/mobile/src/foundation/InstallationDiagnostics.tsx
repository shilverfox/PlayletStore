import type {
  EntryPermit,
  MountLease,
} from '../../../../packages/foundation-module-policy/src/index.ts';
import type { HostCompatibility } from '../../../../packages/foundation-module-runtime/src/index.ts';
import type { NativeModuleFileBinding } from '../../../../packages/foundation-module-runtime/src/native-storage.ts';
import type { NativeDebugBinding } from '../../../../packages/foundation-native-debug/src/index.ts';
import type { NativeDownloadBinding } from '../../../../packages/foundation-native-network/src/download.ts';
import type { NativeSecurityBinding } from '../../../../packages/foundation-security/src/index.ts';
import type { ComponentType } from 'react';

import { ScriptManager } from '@callstack/repack/client';
import {
  loadRemote,
  registerPlugins,
  registerRemotes,
} from '@module-federation/enhanced/runtime';
import { useEffect, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { NativeModules, Platform, Text, View } from 'react-native';
import { z } from 'zod';

import {
  canonicalJson,
  ModuleInstaller,
  moduleNamespace,
} from '../../../../packages/foundation-module-runtime/src/index.ts';
import { NativeModuleStorage } from '../../../../packages/foundation-module-runtime/src/native-storage.ts';
import { createPortableManifestValidator } from '../../../../packages/foundation-module-runtime/src/portable-validator.ts';
import { RepackLocalRuntime } from '../../../../packages/foundation-module-runtime/src/repack-local.ts';
import { createNativeDownloader } from '../../../../packages/foundation-native-network/src/download.ts';
import {
  createNativeDigest,
  createNativeFileInspector,
  createNativeSignatureVerifier,
  createSecureStore,
} from '../../../../packages/foundation-security/src/index.ts';
import { useHostServices } from './HostContext';
import fixture from './installationFixture.json';
import PolicyRemoteFrame from './PolicyRemoteFrame';

type RemoteProps = { onFoundationReady?: (identity: string) => void };
type RemoteView = {
  Component: ComponentType<RemoteProps>;
  handleInvalidated: () => void;
  handleReady: (identity: string) => void;
  lease: MountLease;
};
type Selection = NonNullable<
  Awaited<ReturnType<ModuleInstaller['beginLaunch']>>
>;
const FINGERPRINT_LENGTH = 16;
const HTTP_OK = 200;
const ARTIFACT_TEXT_LIMIT = 524_288;
const envelopeSchema = z
  .object({
    manifest: z.record(z.string(), z.unknown()),
    signature: z
      .object({
        algorithm: z.literal('ecdsa-p256-sha256'),
        keyId: z.string().min(1),
        value: z.string().min(1),
      })
      .strict(),
  })
  .strict();

export default function InstallationDiagnostics() {
  const hostServices = useHostServices();
  const gate = hostServices.configuration?.policy;
  const [installStatus, setInstallStatus] = useState('loading');
  const [secureStatus, setSecureStatus] = useState('loading');
  const [signatureStatus, setSignatureStatus] = useState('loading');
  const [remoteView, setRemoteView] = useState<RemoteView>();
  useEffect(() => {
    let active = true,
      healthStarted = false,
      healthWriteIssued = false,
      reserving = false,
      stageSequence = 0,
      stopped = false;
    let lease: MountLease | undefined, permit: EntryPermit | undefined;
    let installer: ModuleInstaller | undefined,
      namespace: string | undefined,
      selection: Selection | undefined;
    let downloads: ReturnType<typeof createNativeDownloader> | undefined;
    const controller = new AbortController();
    const sessionId = `installation-${Date.now()}`;
    const checkOwner = () => {
      if (!active || controller.signal.aborted)
        throw new Error('diagnostic-cancelled');
    };
    const deferLaunch = async (chosen: Selection) => {
      if (!installer || !namespace) return;
      await installer.cancelLaunch(
        namespace,
        chosen.artifactId,
        chosen.launchGeneration,
      );
    };
    const invalidate = () => {
      if (stopped) return;
      stopped = true;
      controller.abort();
      if (active) {
        setRemoteView(undefined);
        setInstallStatus('blocked · fresh-realm-required');
      }
      void downloads?.dispose();
      if (selection && !healthWriteIssued)
        void deferLaunch(selection).catch(() => {
          if (active)
            setInstallStatus(
              'blocked · launch-cancellation-unconfirmed · fresh-realm-required',
            );
        });
      if (gate && permit) {
        try {
          gate.cancel(permit);
        } catch {
          /* Already terminal. */
        }
      }
      if (gate && lease) {
        try {
          gate.release(lease);
        } catch {
          /* Already terminal. */
        }
      }
    };
    const checkLease = () => {
      checkOwner();
      if (!gate || !lease) throw new Error('policy-unavailable');
      // eslint-disable-next-line testing-library/render-result-naming-convention -- SDK policy boolean, not a Testing Library render result.
      const canRender = gate.canRender(lease);
      const current = gate.leaseSnapshot(lease);
      if (
        !canRender ||
        (current.phase !== 'reserved' && current.phase !== 'running')
      )
        throw new Error('policy-invalidated');
      return current;
    };
    const unsubscribe = gate?.subscribe(() => {
      try {
        if (lease) checkLease();
        else if (permit && !reserving) gate.checkpoint(permit);
      } catch {
        invalidate();
      }
    });
    const run = async () => {
      const capabilities = await (
        NativeModules.FoundationDebug as Pick<
          NativeDebugBinding,
          'getCapabilities'
        >
      ).getCapabilities();
      checkOwner();
      if (!capabilities.internalHost) {
        setInstallStatus('disabled · internal-host-required');
        setSecureStatus('disabled');
        setSignatureStatus('disabled');
        return;
      }
      if (
        hostServices.profile !== 'diagnostic-services' ||
        hostServices.sessionRequired ||
        hostServices.session !== undefined
      )
        throw new Error('diagnostic-profile-required');
      const security =
        NativeModules.FoundationSecurity as NativeSecurityBinding;
      const files = NativeModules.FoundationFiles as {
        fileUrl(handle: string): Promise<string>;
      } & Omit<NativeModuleFileBinding, 'inspectFile'>;
      const secure = createSecureStore(security, 'diagnostics');
      try {
        await secure.write('probe', 'native-secret-probe');
        checkOwner();
        if ((await secure.read('probe')) !== 'native-secret-probe')
          throw new Error('secure-probe-failed');
        checkOwner();
        await secure.delete('probe');
        checkOwner();
        if ((await secure.read('probe')) !== null)
          throw new Error('secure-probe-failed');
        checkOwner();
        setSecureStatus('ok');
      } catch {
        if (active) setSecureStatus('secure-probe-failed');
        throw new Error('diagnostic-probe-failed');
      }
      if (!gate) {
        setInstallStatus('blocked · policy-unavailable');
        return;
      }
      permit = gate.begin(['demo_a'], {
        generation: gate.generation,
        kind: 'static',
        signal: controller.signal,
      });
      const admission = permit;
      const step = <T,>(work: (signal: AbortSignal) => Promise<T> | T) =>
        gate.run(admission, async (signal) => {
          checkOwner();
          const result = await work(signal);
          checkOwner();
          return result;
        });
      const configuration =
        Platform.OS === 'android' ? fixture.android : fixture.ios;
      const verifier = createNativeSignatureVerifier(security, {
        'diagnostic-only': configuration.publicKey,
      });
      const digest = createNativeDigest(security);
      const keyDigest = await step(() => digest(configuration.publicKey));
      const debugNamespaceId = `host-diagnostic-${keyDigest.slice(0, FINGERPRINT_LENGTH)}`;
      const validate = createPortableManifestValidator(digest);
      const host = configuration.host as HostCompatibility;
      const ownedDownloads = createNativeDownloader(
        NativeModules.FoundationNetwork as NativeDownloadBinding,
        {
          owner: () => ({
            moduleId: 'host-installation-diagnostics',
            sessionId,
          }),
        },
      );
      downloads = ownedDownloads;
      const ownedStorage = new NativeModuleStorage(
        {
          acquireModuleLock: (name, timeoutMs) =>
            files.acquireModuleLock(name, timeoutMs),
          inspectFile: createNativeFileInspector(security).inspectFile,
          listChildren: (path) => files.listChildren(path),
          mkdir: (path) => files.mkdir(path),
          moveDirectory: (source, destination) =>
            files.moveDirectory(source, destination),
          readText: (path) => files.readText(path),
          releaseModuleLock: (token) => files.releaseModuleLock(token),
          removeTree: (path) => files.removeTree(path),
          writeTextAtomic: (path, text) => files.writeTextAtomic(path, text),
        },
        () => `${sessionId}-${++stageSequence}`,
      );
      const ownedInstaller = new ModuleInstaller({
        downloader: ownedDownloads,
        host,
        storage: ownedStorage,
        validate,
        verifier,
      });
      installer = ownedInstaller;
      const ownedNamespace = moduleNamespace('demo_a', debugNamespaceId);
      namespace = ownedNamespace;
      const beginLaunch = async () => {
        const chosen = await ownedInstaller.beginLaunch(ownedNamespace);
        if (chosen) selection = chosen;
        if (controller.signal.aborted || !active) {
          if (chosen) await deferLaunch(chosen);
          throw new Error('diagnostic-cancelled');
        }
        return chosen;
      };
      const cached = await step(beginLaunch);
      const artifact = cached
        ? await step(async () =>
            ownedStorage.readManifest(
              await ownedStorage.installedHandle(
                ownedNamespace,
                cached.artifactId,
              ),
            ),
          )
        : await step(async (signal) => {
            const response = await fetch(configuration.envelopeUrl, { signal });
            if (response.status !== HTTP_OK)
              throw new Error('artifact-unavailable');
            const text = await response.text();
            if (text.length > ARTIFACT_TEXT_LIMIT)
              throw new Error('artifact-too-large');
            const raw: unknown = JSON.parse(text);
            const envelope = envelopeSchema.parse(raw);
            const manifest = await validate(envelope.manifest as unknown, host);
            return { manifest, signature: envelope.signature };
          });
      const validManifest = await step(() => validate(artifact.manifest, host));
      if (
        await step(() =>
          verifier.verify({
            payload: `${canonicalJson(validManifest)}x`,
            signature: artifact.signature,
          }),
        )
      )
        throw new Error('tamper-check-failed');
      setSignatureStatus('tamper-rejected');
      let launch = cached;
      if (!launch) {
        await step((signal) =>
          ownedInstaller.install(artifact, configuration.baseUrl, {
            debugSessionId: debugNamespaceId,
            signal,
          }),
        );
        launch = await step(beginLaunch);
      }
      if (launch?.artifactId !== artifact.manifest.artifactId)
        throw new Error('local-validation-failed');
      const chosen = launch;
      const localRuntime = new RepackLocalRuntime({
        federation: { registerPlugins, registerRemotes },
        files: {
          fileUrl: (path) => files.fileUrl(path),
          readText: (path) => files.readText(path),
        },
        hasExecutedRemote: (moduleId) =>
          Boolean((globalThis as Record<string, unknown>)[moduleId]),
        scriptManager: ScriptManager.shared,
      });
      const installedHandle = await step(() =>
        ownedStorage.installedHandle(ownedNamespace, chosen.artifactId),
      );
      await step(() => localRuntime.bind(chosen.manifest, installedHandle));
      const remote = await step(() =>
        loadRemote<{
          default: ComponentType<RemoteProps>;
          foundationModuleIdentity: string;
        }>('demo_a/App'),
      );
      if (remote?.foundationModuleIdentity !== 'demo_a:v1')
        throw new Error('module-identity-rejected');
      gate.checkpoint(admission);
      checkOwner();
      reserving = true;
      const reserved = gate.reserveMount(admission);
      lease = reserved;
      reserving = false;
      checkLease();
      setInstallStatus('installed · awaiting-real-module-ready');
      setRemoteView({
        Component: remote.default,
        handleInvalidated: invalidate,
        handleReady: (identity) => {
          if (healthStarted || identity !== remote.foundationModuleIdentity)
            return;
          try {
            checkLease();
            gate.confirmMounted(reserved);
            checkLease();
          } catch {
            invalidate();
            return;
          }
          healthStarted = true;
          void (async () => {
            checkLease();
            const pointer = await ownedStorage.readPointer(ownedNamespace);
            checkLease();
            if (
              pointer?.launching !== chosen.artifactId ||
              pointer.generation !== chosen.launchGeneration
            )
              throw new Error('stale-health');
            healthWriteIssued = true;
            await ownedInstaller.markHealthy(
              ownedNamespace,
              chosen.artifactId,
              chosen.launchGeneration,
            );
            checkLease();
            setInstallStatus(
              `local-executed · healthy · ${cached ? 'cached' : 'downloaded'}`,
            );
          })().catch(() => {
            invalidate();
            if (active)
              setInstallStatus(
                'blocked · health-confirmation-unconfirmed · fresh-realm-required',
              );
          });
        },
        lease: reserved,
      });
    };
    void run().catch(() => {
      invalidate();
    });
    return () => {
      active = false;
      unsubscribe?.();
      invalidate();
    };
  }, [gate, hostServices]);
  return (
    <View>
      <Text>
        Install: {installStatus} · secure: {secureStatus} · signature:{' '}
        {signatureStatus}
      </Text>
      <ErrorBoundary
        fallback={
          <Text accessibilityRole="alert">Local module render failed</Text>
        }
        onError={() => remoteView?.handleInvalidated()}
      >
        {remoteView && gate ? (
          <PolicyRemoteFrame
            Component={remoteView.Component}
            gate={gate}
            lease={remoteView.lease}
            onFoundationReady={remoteView.handleReady}
            onInvalidated={remoteView.handleInvalidated}
          />
        ) : undefined}
      </ErrorBoundary>
    </View>
  );
}
