import type { NativeBootBinding } from '../../../../packages/foundation-boot/src/index.ts';
import type { MountLease } from '../../../../packages/foundation-module-policy/src/index.ts';
import type { HostCompatibility } from '../../../../packages/foundation-module-runtime/src/index.ts';
import type { NativeModuleFileBinding } from '../../../../packages/foundation-module-runtime/src/native-storage.ts';
import type { NativeDebugBinding } from '../../../../packages/foundation-native-debug/src/index.ts';
import type { NativeDownloadBinding } from '../../../../packages/foundation-native-network/src/download.ts';
import type { NativeNetworkBinding } from '../../../../packages/foundation-native-network/src/index.ts';
import type {
  NativeIntegrityBinding,
  NativeSecurityBinding,
} from '../../../../packages/foundation-security/src/index.ts';
import type { ComponentType, ReactNode } from 'react';

import { ScriptManager } from '@callstack/repack/client';
import {
  loadRemote,
  registerPlugins,
  registerRemotes,
} from '@module-federation/enhanced/runtime';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { NativeModules, Platform, Text, View } from 'react-native';

import { createNativeBoot } from '../../../../packages/foundation-boot/src/index.ts';
import { canonicalJson } from '../../../../packages/foundation-module-runtime/src/index.ts';
import { NativeModuleStorage } from '../../../../packages/foundation-module-runtime/src/native-storage.ts';
import { createPortableManifestValidator } from '../../../../packages/foundation-module-runtime/src/portable-validator.ts';
import { RepackLocalRuntime } from '../../../../packages/foundation-module-runtime/src/repack-local.ts';
import { createNativeNetworkTransport } from '../../../../packages/foundation-native-network/src/index.ts';
import { validateHealthReportAck } from '../../../../packages/foundation-release-runtime/src/health-outbox.ts';
import {
  createReleaseValidator,
  ReleaseRuntime,
} from '../../../../packages/foundation-release-runtime/src/index.ts';
import { createNativeReleaseInstaller } from '../../../../packages/foundation-release-runtime/src/native-installer.ts';
import { NativeComboStorage } from '../../../../packages/foundation-release-runtime/src/native-storage.ts';
import {
  createNativeDigest,
  createNativeFileInspector,
  createNativeIntegrity,
  createNativeSignatureVerifier,
  createSecureStore,
} from '../../../../packages/foundation-security/src/index.ts';
import {
  acceptanceReleaseConfiguration,
  assertCompiledHostAcceptance,
  type CompiledHostAcceptance,
} from './host-acceptance';
import { createHostModuleAdmission } from './host-module-admission';
import {
  assertCompiledReleaseArtifact,
  assertCompiledReleaseModuleSet,
  compiledHostModuleIds,
  selectCompiledReleaseModules,
} from './host-module-registry';
import { useHostServices } from './HostContext';
import PolicyRemoteFrame from './PolicyRemoteFrame';
import {
  type CancellationProbeMode,
  createReleaseCancellationProbe,
} from './release-cancellation-probe';
import {
  createReleaseHealthProbe,
  type HealthProbeMode,
} from './release-health-probe';
import defaultFixture from './releaseFixture.json';

type RemoteProps = { onFoundationReady?: (identity: string) => void };
type RemoteView = {
  Component: ComponentType<RemoteProps>;
  handleReady: (identity: string) => void;
  id: string;
};
const MAX_JSON_BYTES = 1_048_576;
const HTTP_SUCCESS_MIN = 200;
const HTTP_SUCCESS_MAX = 300;
const MODULE_HEALTH_TIMEOUT_MS = 15_000;
const HEALTH_REPORT_BUDGET_MS = 8000;
const HEALTH_REPORT_ACK_STATUS = 200;
const HEALTH_REPORT_RETRY_MS = 30_000;
function sortedModuleIds(ids: readonly string[]) {
  const result = [...ids];
  result.sort();
  return result;
}
/** Internal acceptance host. Production must inject its own compiled policy and credential provider. */
export default function ReleaseHost({
  acceptance = undefined,
  cancellationProbe = undefined,
  children,
  healthProbe = undefined,
}: {
  readonly acceptance?: CompiledHostAcceptance;
  readonly cancellationProbe?: CancellationProbeMode;
  readonly children: ReactNode;
  readonly healthProbe?: HealthProbeMode;
}) {
  const hostServices = useHostServices();
  const fixture = useMemo(
    () =>
      acceptance ? acceptanceReleaseConfiguration(acceptance) : defaultFixture,
    [acceptance],
  );
  const currentHost = useRef(hostServices);
  const admissionReference = useRef<{
    admission: ReturnType<typeof createHostModuleAdmission>;
    host: typeof hostServices;
  }>(undefined);
  useLayoutEffect(() => {
    currentHost.current = hostServices;
  }, [hostServices]);
  const configurationService = hostServices.configuration;
  const [normal, setNormal] = useState(false);
  const [status, setStatus] = useState('initializing');
  const [views, setViews] = useState<RemoteView[]>([]);
  const [lease, setLease] = useState<MountLease>();
  const [invalidate, setInvalidate] = useState<() => void>();
  const [failure, setFailure] = useState<() => void>();
  useEffect(() => {
    let alive = true,
      sequence = 0;
    const isAlive = () => alive && currentHost.current === hostServices;
    const signal = new AbortController();
    const isCancelled = () => !isAlive() || signal.signal.aborted;
    const sessionId = `release-host-${Date.now()}`;
    const owner = () => ({ moduleId: 'release-host', sessionId });
    const native = NativeModules.FoundationSecurity as {
      claimReleaseRealm: () => Promise<string>;
    } & NativeIntegrityBinding &
      NativeSecurityBinding;
    const files = NativeModules.FoundationFiles as {
      fileUrl: (path: string) => Promise<string>;
    } & NativeModuleFileBinding;
    const network = createNativeNetworkTransport(
      NativeModules.FoundationNetwork as NativeNetworkBinding,
      { maxResponseBytes: MAX_JSON_BYTES, owner },
    );
    const gate = hostServices.configuration?.policy;
    let admission: ReturnType<typeof createHostModuleAdmission> | undefined;
    let removeAdmission: (() => void) | undefined;
    const checkAdmission = () => {
      if (!isAlive() || signal.signal.aborted)
        throw new Error('host-session-module-cancelled');
      admission?.checkpoint();
    };
    let removePolicy: (() => void) | undefined;
    let removeUpgrade: (() => void) | undefined;
    let stopForUpgrade: (() => void) | undefined;
    const upgradeDenied = () =>
      hostServices.upgradeRequired &&
      !hostServices.upgrade?.client.canEnterModules();
    let releaseLease: MountLease | undefined;
    let disposeInstaller: (() => Promise<void>) | undefined;
    let healthTimer: ReturnType<typeof setTimeout> | undefined;
    let reportTimer: ReturnType<typeof setTimeout> | undefined;
    const publish = (value: string) => {
      if (isAlive()) setStatus(value);
    };
    const json = async (
      url: string,
      method: string,
      body?: unknown,
      token?: string,
      requestSignal: AbortSignal = signal.signal,
      exactStatus?: number,
    ) => {
      checkAdmission();
      const response = await network(
        {
          body: body === undefined ? undefined : JSON.stringify(body),
          headers: {
            ...(body === undefined
              ? {}
              : { 'Content-Type': 'application/json' }),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          method,
          requestId: `${sessionId}-${++sequence}`,
          url,
        },
        requestSignal,
      );
      checkAdmission();
      if (
        response.status < HTTP_SUCCESS_MIN ||
        response.status >= HTTP_SUCCESS_MAX ||
        (exactStatus !== undefined && response.status !== exactStatus)
      )
        throw new Error('release-request-rejected');
      return JSON.parse(response.bodyText) as unknown;
    };
    const run = async () => {
      const capabilities = await (
        NativeModules.FoundationDebug as NativeDebugBinding
      ).getCapabilities();
      if (acceptance && hostServices.moduleAcceptance !== acceptance)
        throw new Error('host-acceptance-context-rejected');
      if (acceptance)
        assertCompiledHostAcceptance(acceptance, {
          appInfo: hostServices.appInfo,
          internalHost: capabilities.internalHost,
          platform: Platform.OS,
          profile: hostServices.profile,
        });
      if (!fixture.enabled || !capabilities.internalHost) {
        if (isAlive()) {
          setStatus('disabled');
          setNormal(true);
        }
        return;
      }
      admission = createHostModuleAdmission(hostServices, {
        internalNativeHost: capabilities.internalHost,
        kind: 'release',
      });
      admissionReference.current = { admission, host: hostServices };
      removeAdmission = admission.subscribe(() => {
        setViews([]);
        if (stopForUpgrade) stopForUpgrade();
        else signal.abort();
        publish('blocked · session identity changed · fresh-realm-required');
      });
      checkAdmission();
      if (upgradeDenied()) throw new Error('host-upgrade-required');
      if (hostServices.upgrade)
        removeUpgrade = hostServices.upgrade.client.subscribe(() => {
          if (!upgradeDenied()) return;
          if (stopForUpgrade) stopForUpgrade();
          else signal.abort();
        });
      const scope = { ...fixture.scope, environment: 'development' as const };
      const configuration = hostServices.configuration;
      if (!configuration || !gate) throw new Error('module-policy-unavailable');
      const configScope = configuration.client.snapshot().scope;
      if (
        configScope.appId !== scope.appId ||
        configScope.environment !== scope.environment ||
        configScope.channel !== scope.channel
      )
        throw new Error('module-policy-scope-mismatch');
      if (
        acceptance &&
        (configScope.platform !== acceptance.platform ||
          configScope.runtimeId !== acceptance.host.runtimeId ||
          configScope.audienceId !== acceptance.configuration.audienceId)
      )
        throw new Error('module-policy-scope-mismatch');
      try {
        await configuration.refresh();
      } catch {
        /* A valid signed cached policy may remain available. */
      }
      checkAdmission();
      const selectedModules = selectCompiledReleaseModules(
        fixture.expectedIdentities,
      );
      const expectedModules = [...selectedModules.moduleIds];
      if (
        expectedModules.some((id) => !configuration.client.isModuleEnabled(id))
      )
        throw new Error('module-policy-disabled');

      const host = (
        Platform.OS === 'android' ? fixture.hosts.android : fixture.hosts.ios
      ) as HostCompatibility;
      const digest = createNativeDigest(native);
      const integrity = createNativeIntegrity(
        native,
        await digest(canonicalJson(scope)),
      );
      const comboStorage = await NativeComboStorage.create(files, {
        digest,
        integrity,
        scope,
      });
      const storage = new NativeModuleStorage(
        {
          ...files,
          acquireModuleLock: (name, timeout) =>
            files.acquireModuleLock(name, timeout),
          inspectFile: createNativeFileInspector(native).inspectFile,
          listChildren: (path) => files.listChildren(path),
          mkdir: (path) => files.mkdir(path),
          moveDirectory: (a, b) => files.moveDirectory(a, b),
          readText: (path) => files.readText(path),
          releaseModuleLock: (token) => files.releaseModuleLock(token),
          removeTree: (path) => files.removeTree(path),
          writeTextAtomic: (path, value) => files.writeTextAtomic(path, value),
        },
        () => `release-stage-${Date.now()}-${++sequence}`,
      );
      const verifier = createNativeSignatureVerifier(
        native,
        fixture.artifactPublicKeys,
      );
      const validate = createPortableManifestValidator(digest);
      const nativeBoot = createNativeBoot(
        NativeModules.FoundationBoot as NativeBootBinding,
      );
      const bootState = await nativeBoot.attach();
      if (bootState.recoveryRequired)
        throw new Error('native-recovery-required');
      const validator = createReleaseValidator({
        allowHttp: true,
        artifactVerifier: verifier,
        digest,
        host,
        releaseVerifier: createNativeSignatureVerifier(
          native,
          fixture.releasePublicKeys,
        ),
        scope,
        trustedOrigins: [fixture.origin],
        validateManifest: validate,
      });
      const hooks = createNativeReleaseInstaller({
        host,
        nativeDownloadBinding:
          NativeModules.FoundationNetwork as NativeDownloadBinding,
        owner,
        storage,
        validate,
        verifier,
      });
      disposeInstaller = () => hooks.dispose();
      const cancellationScope = await digest(canonicalJson(scope));
      const authority = nativeBoot.policyAuthority(cancellationScope);
      const probe = cancellationProbe
        ? createReleaseCancellationProbe({
            authority,
            internalHost: capabilities.internalHost,
            mode: cancellationProbe,
            platform: Platform.OS,
            signal: signal.signal,
            write: (path, value) => files.writeTextAtomic(path, value),
          })
        : undefined;
      if (cancellationProbe && healthProbe)
        throw new Error('diagnostic-probe-conflict');
      const healthAuthority = nativeBoot.healthAuthority(cancellationScope);
      const healthTransactionProbe = healthProbe
        ? createReleaseHealthProbe({
            authority: healthAuthority,
            internalHost: capabilities.internalHost,
            mode: healthProbe,
            platform: Platform.OS,
            signal: signal.signal,
            write: (path, value) => files.writeTextAtomic(path, value),
          })
        : undefined;
      checkAdmission();
      const secure = createSecureStore(native, 'release-host');
      const identityKey = `installation-${await digest(canonicalJson({ appId: scope.appId, environment: scope.environment }))}`;
      let installationId = await secure.read(identityKey);
      if (!installationId && scope.appId === 'foundation-diagnostic')
        installationId = await secure.read('installation-id');
      installationId ??= `anonymous-${await digest(canonicalJson({ appId: scope.appId, environment: scope.environment, installationId: hostServices.installationId }))}`;
      await secure.write(identityKey, installationId);
      let reportingSignal: AbortSignal = signal.signal;
      const runtime = new ReleaseRuntime({
        healthCommit: healthTransactionProbe?.authority ?? healthAuthority,
        healthReporting: {
          installationId,
          scope,
          send: async (report) => {
            if (
              report.installationId !== installationId ||
              canonicalJson(report.scope) !== canonicalJson(scope)
            )
              throw new Error('health-report-identity-mismatch');
            // Each attempt obtains a fresh control-plane credential. It is never
            // persisted in the sealed queue or reused as a business session token.
            const provision = (await json(
              fixture.provisionUrl,
              'GET',
              undefined,
              undefined,
              reportingSignal,
            )) as { expiresAt: number; token: string };
            if (
              !/^[\w-]{32,256}$/.test(provision.token) ||
              !Number.isSafeInteger(provision.expiresAt) ||
              provision.expiresAt <= Date.now()
            )
              throw new Error('health-report-credential-rejected');
            const ack = await json(
              `${fixture.origin}/v1/apps/${scope.appId}/environments/${scope.environment}/health`,
              'POST',
              {
                channel: scope.channel,
                generation: report.event.generation,
                installationId,
                launchId: report.event.launchId,
                outcome: 'healthy',
                platform: report.event.platform,
                releaseId: report.event.releaseId,
              },
              provision.token,
              reportingSignal,
              HEALTH_REPORT_ACK_STATUS,
            );
            validateHealthReportAck(ack);
            return ack;
          },
        },
        id: () => `launch-${Date.now()}-${++sequence}`,
        integrity,
        policyCancellation: probe?.authority ?? authority,
        storage: comboStorage,
        validator: {
          ...validator,
          verifyCached: async (combo) => {
            const nativeState = await nativeBoot.attach();
            if (
              nativeState.recoveryRequired ||
              nativeState.blockedReleaseIds.includes(combo.releaseId)
            )
              throw new Error('native-release-blocked');
            return validator.verifyCached(combo);
          },
        },
        verifyHistoricalHealth: async (combo) => {
          if (combo.platform !== host.platform)
            throw new Error('health-history-platform');
          const variants: Partial<typeof combo.spec.variants> =
            combo.spec.variants;
          const previousHost = variants[host.platform]?.host;
          if (previousHost?.runtimeId !== combo.runtimeId)
            throw new Error('health-history-runtime');
          const historicalValidator = createReleaseValidator({
            allowHttp: true,
            artifactVerifier: verifier,
            digest,
            host: previousHost,
            releaseVerifier: createNativeSignatureVerifier(
              native,
              fixture.releasePublicKeys,
            ),
            scope,
            trustedOrigins: [fixture.origin],
            validateManifest: validate,
          });
          await historicalValidator.verifyCached(combo);
          const historicalInstaller = createNativeReleaseInstaller({
            host: {
              ...previousHost,
              modules: Object.fromEntries(
                combo.artifacts.map((a) => [
                  a.manifest.moduleId,
                  a.manifest.moduleVersion,
                ]),
              ),
            },
            nativeDownloadBinding:
              NativeModules.FoundationNetwork as NativeDownloadBinding,
            owner,
            storage,
            validate,
            verifier,
          });
          try {
            for (const artifact of combo.artifacts)
              await historicalInstaller.verifyInstalled(artifact);
          } finally {
            await historicalInstaller.dispose();
          }
        },
        ...hooks,
        claimFreshRealm: async () => {
          checkAdmission();
          if (
            compiledHostModuleIds.some((id) =>
              Boolean((globalThis as Record<string, unknown>)[id]),
            )
          )
            throw new Error('remote-already-executed');
          const realm = await native.claimReleaseRealm();
          let duplicateRejected = false;
          try {
            await native.claimReleaseRealm();
          } catch {
            duplicateRejected = true;
          }
          if (!duplicateRejected) throw new Error('native-realm-guard-missing');
          return realm;
        },
      });
      let reportingFlight:
        | ReturnType<typeof runtime.flushHealthReports>
        | undefined;
      const flushReports = () => {
        reportingFlight ??= (async () => {
          const reportAbort = new AbortController();
          const abort = () => {
            reportAbort.abort();
          };
          signal.signal.addEventListener('abort', abort, { once: true });
          if (signal.signal.aborted) abort();
          reportingSignal = reportAbort.signal;
          const timeout = setTimeout(abort, HEALTH_REPORT_BUDGET_MS);
          try {
            return await runtime.flushHealthReports();
          } finally {
            clearTimeout(timeout);
            signal.signal.removeEventListener('abort', abort);
          }
        })().finally(() => {
          reportingFlight = undefined;
        });
        return reportingFlight;
      };
      const retryReports = () => {
        if (!isAlive() || signal.signal.aborted || reportTimer) return;
        reportTimer = setTimeout(() => {
          reportTimer = undefined;
          void flushReports().then(
            (result) => {
              if (result.pending > 0) retryReports();
            },
            () => {
              retryReports();
            },
          );
        }, HEALTH_REPORT_RETRY_MS);
      };
      await runtime.reconcileHealthCommitNow();
      const recoveryProof = await nativeBoot
        .policyAuthority(cancellationScope)
        .read();
      const recoveryState = await runtime.snapshot();
      if (
        recoveryProof?.status === 'pending' ||
        recoveryState.policyCancellation
      )
        await runtime.reconcilePolicyCancellationNow();
      try {
        const reporting = await flushReports();
        if (reporting.pending > 0) retryReports();
      } catch {
        // Offline reporting retains sealed facts and cannot fail local health.
        retryReports();
      }
      let token: string | undefined;
      try {
        const provision = (await json(fixture.provisionUrl, 'GET')) as {
          expiresAt: number;
          token: string;
        };
        if (
          !/^[\w-]{32,256}$/.test(provision.token) ||
          !Number.isSafeInteger(provision.expiresAt) ||
          provision.expiresAt <= Date.now()
        )
          throw new Error('provision-rejected');
        token = provision.token;
        const snapshot = await runtime.snapshot();
        const decision = await json(
          `${fixture.origin}/v1/apps/${scope.appId}/environments/${scope.environment}/resolve`,
          'POST',
          {
            channel: scope.channel,
            host,
            installationId,
            minimumGeneration: snapshot.maxGeneration,
          },
          token,
        );
        publish('preparing-complete-combo');
        await runtime.prepare(decision, signal.signal);
      } catch {
        publish('checking-local-combo');
      }
      checkAdmission();
      const permit = gate.begin(expectedModules, {
        generation: gate.generation,
        kind: 'release',
        signal: signal.signal,
      });
      const launch = await runtime.beginLaunch();
      if (!launch) throw new Error('no-valid-combo');
      // A late ticket still needs a native scoped cancellation proof. Establish
      // its accounting journal before the cancellation branch; never execute it
      // or call shared cancelLaunch without the native proof.
      const healthDeadline = Date.now() + MODULE_HEALTH_TIMEOUT_MS;
      const monotonicDeadline = performance.now() + MODULE_HEALTH_TIMEOUT_MS;
      const expired = () =>
        Date.now() >= healthDeadline || performance.now() >= monotonicDeadline;
      await nativeBoot.beginReleaseScoped(launch.ticket, cancellationScope);
      if (isCancelled()) {
        await nativeBoot.cancelRelease(launch.ticket);
        await runtime.cancelLaunch(launch.ticket);
        gate.cancel(permit);
        return;
      }
      if (probe) {
        gate.checkpoint(permit);
        await nativeBoot.cancelRelease(launch.ticket);
        await probe.afterNativeCancel(launch.ticket);
        await runtime.cancelLaunch(launch.ticket);
        await probe.finish();
        gate.cancel(permit);
        publish(
          'policy-deferred · diagnostic-cancel-completed · fresh-realm-required',
        );
        return;
      }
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
      let terminal = false;
      let policyStopped = false;
      const publishHealth = (value: string) => {
        if (!policyStopped) publish(value);
      };
      let reserving = false;
      const stopPolicy = () => {
        if (policyStopped) return;
        policyStopped = true;
        if (isAlive()) setViews([]);
        signal.abort();
        clearTimeout(healthTimer);
        // A consumed healthy/failed ticket cannot be cancelled. Its in-flight ACK retains its own outcome.
        if (terminal) {
          publish('policy-stopped · fresh-realm-required');
          return;
        }
        terminal = true;
        void nativeBoot
          .cancelRelease(launch.ticket)
          .then(() => runtime.cancelLaunch(launch.ticket))
          .then(() => {
            publish('policy-deferred · durable-cancel · fresh-realm-required');
          })
          .catch(() => {
            publish('policy-stopped · cancellation-recovery-required');
          });
      };
      const isAllowed = () => {
        try {
          checkAdmission();
          if (releaseLease) {
            // eslint-disable-next-line testing-library/render-result-naming-convention -- SDK eligibility is a boolean, not a testing-library render result.
            const renderable = gate.canRender(releaseLease);
            const phase = gate.leaseSnapshot(releaseLease).phase;
            return renderable && (phase === 'reserved' || phase === 'running');
          }
          gate.checkpoint(permit);
          return true;
        } catch {
          return false;
        }
      };
      const isPolicyDenied = () => {
        const currentPolicy = gate.snapshot();
        return (
          upgradeDenied() ||
          signal.signal.aborted ||
          currentPolicy.closed ||
          currentPolicy.reason === 'scope-mismatch' ||
          currentPolicy.reason === 'policy-regression' ||
          expectedModules.some((id) =>
            currentPolicy.disabledModules.includes(id),
          )
        );
      };
      stopForUpgrade = stopPolicy;
      removePolicy = gate.subscribe(() => {
        if (!reserving && isPolicyDenied()) stopPolicy();
      });
      if (isPolicyDenied()) {
        stopPolicy();
        return;
      }
      if (isAlive()) setInvalidate(() => stopPolicy);
      const failed = () => {
        if (terminal) return;
        if (isPolicyDenied()) {
          stopPolicy();
          return;
        }
        terminal = true;
        clearTimeout(healthTimer);
        void runtime
          .markFailed(launch.ticket)
          .then(
            async () => {
              await nativeBoot.markRelease(launch.ticket, false);
              publish('failed · fresh-reload-required');
            },
            () => {
              publish('failed · persistence-error');
            },
          )
          .catch(() => {
            publish('failed · native-ledger-error');
          });
      };
      healthTimer = setTimeout(
        failed,
        Math.max(0, healthDeadline - Date.now()),
      );
      if (isAlive()) setFailure(() => failed);
      try {
        checkAdmission();
        gate.checkpoint(permit);
        if (
          sortedModuleIds(launch.ticket.moduleIds).join('|') !==
          expectedModules.join('|')
        )
          throw new Error('module-set-mismatch');
        if (expired()) throw new Error('module-health-timeout');
        assertCompiledReleaseModuleSet(
          selectedModules,
          launch.combo.artifacts.map((artifact) => artifact.manifest.moduleId),
        );
        for (const artifact of launch.combo.artifacts)
          assertCompiledReleaseArtifact(selectedModules, artifact.manifest);
        for (const artifact of launch.combo.artifacts) {
          const handle = await storage.installedHandle(
            `release/${artifact.manifest.moduleId}`,
            artifact.manifest.artifactId,
          );
          checkAdmission();
          if (expired()) throw new Error('module-health-timeout');
          await gate.run(permit, async () => {
            await local.bind(artifact.manifest, handle);
          });
          if (expired()) throw new Error('module-health-timeout');
        }
        const ready = new Set<string>();
        const selected: RemoteView[] = [];
        for (const artifact of launch.combo.artifacts) {
          const id = artifact.manifest.moduleId;
          const expected = selectedModules.identities[id];
          checkAdmission();
          const remote = await gate.run(permit, async () =>
            loadRemote<{
              default: ComponentType<RemoteProps>;
              foundationModuleIdentity: string;
            }>(`${id}/App`),
          );
          checkAdmission();
          if (expired()) throw new Error('module-health-timeout');
          if (!expected || remote?.foundationModuleIdentity !== expected)
            throw new Error('module-identity-rejected');
          // The timer changes terminal while loadRemote is awaited.
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
          if (terminal) throw new Error('module-health-timeout');
          selected.push({
            Component: remote.default,
            handleReady: (identity) => {
              if (!isAlive() || terminal) return;
              if (upgradeDenied() || !isAllowed()) {
                stopPolicy();
                return;
              }
              if (expired()) {
                failed();
                return;
              }
              if (identity !== expected) return;
              ready.add(id);
              if (ready.size !== launch.ticket.moduleIds.length) return;
              if (expired()) {
                failed();
                return;
              }
              if (!releaseLease) return;
              try {
                gate.confirmMounted(releaseLease);
              } catch {
                stopPolicy();
                return;
              }
              if (policyStopped || upgradeDenied() || !isAllowed()) {
                stopPolicy();
                return;
              }
              terminal = true;
              clearTimeout(healthTimer);
              void runtime
                .markHealthy(launch.ticket, [...ready])
                .then(
                  async () => {
                    await healthTransactionProbe?.finish();
                    // Native readiness was durably accepted before the deadline, then both
                    // ledgers completed the health journal. A delayed ACK is no longer a crash.
                    publishHealth(
                      `healthy · modules:${ready.size} · generation:${launch.ticket.generation} · local-combo`,
                    );
                    try {
                      const reporting = await flushReports();
                      if (reporting.pending > 0 || reporting.deferred) {
                        retryReports();
                        publishHealth(
                          `healthy · modules:${ready.size} · report:pending`,
                        );
                      } else {
                        publishHealth(
                          `healthy · modules:${ready.size} · generation:${launch.ticket.generation} · report:acknowledged`,
                        );
                      }
                    } catch {
                      retryReports();
                      publishHealth(
                        `healthy · modules:${ready.size} · ${token ? '' : 'offline · '}report:pending`,
                      );
                    }
                  },
                  () => {
                    publishHealth('health-commit-recovery-required');
                  },
                )
                .catch(() => {
                  publishHealth(
                    'failed · shared-healthy · native-ack-unconfirmed',
                  );
                });
            },
            id,
          });
        }
        if (expired()) throw new Error('module-health-timeout');
        reserving = true;
        try {
          releaseLease = gate.reserveMount(permit);
        } finally {
          reserving = false;
        }
        if (!isAllowed()) {
          stopPolicy();
          return;
        }
        if (isAlive()) {
          setLease(releaseLease);
          publish('rendering-complete-combo');
          setViews(selected);
        }
      } catch {
        if (isPolicyDenied()) stopPolicy();
        else failed();
      }
    };
    void run().catch(() => {
      publish('blocked · no-module-executed');
    });
    return () => {
      alive = false;
      stopForUpgrade?.();
      clearTimeout(healthTimer);
      clearTimeout(reportTimer);
      signal.abort();
      removePolicy?.();
      removeUpgrade?.();
      removeAdmission?.();
      if (admissionReference.current?.host === hostServices)
        admissionReference.current = undefined;
      if (releaseLease && gate) {
        try {
          gate.release(releaseLease);
        } catch {
          /* Already closed. */
        }
      }
      void disposeInstaller?.();
      void network.dispose();
    };
  }, [acceptance, cancellationProbe, fixture, healthProbe, hostServices]);
  let admitted = false;
  try {
    if (admissionReference.current?.host === hostServices) {
      admissionReference.current.admission.checkpoint();
      admitted = true;
    }
  } catch {
    /* Retired remote frames cannot survive a new identity render. */
  }
  return (
    <View style={{ gap: 12 }}>
      <Text>Release combo: {status}</Text>
      <ErrorBoundary
        fallback={
          <Text accessibilityRole="alert">Release combo rendering failed</Text>
        }
        onError={() => {
          failure?.();
        }}
      >
        {admitted && lease && configurationService
          ? views.map((view) => (
              <PolicyRemoteFrame
                Component={view.Component}
                gate={configurationService.policy}
                key={view.id}
                lease={lease}
                onFoundationReady={view.handleReady}
                onInvalidated={() => {
                  invalidate?.();
                }}
              />
            ))
          : undefined}
      </ErrorBoundary>
      {normal ? children : undefined}
    </View>
  );
}
