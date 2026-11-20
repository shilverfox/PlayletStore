import type { ReactNode } from 'react';
import type { Scope } from '@foundation/release-runtime';
import type { HostCompatibility } from '@foundation/module-runtime';
import type { CompiledHostAcceptance } from './host-acceptance';
import type { CancellationProbeMode } from './release-cancellation-probe';
import type { HealthProbeMode } from './release-health-probe';

import { useMemo } from 'react';
import { NativeModules, Platform } from 'react-native';
import {
  acceptanceReleaseConfiguration,
  assertCompiledHostAcceptance,
} from './host-acceptance';
import { useHostServices } from './HostContext';
import ModuleReleaseBoundary from './ModuleReleaseBoundary';
import { createReleaseHostPreparation } from './release-host-preparation';
import { createReleaseCancellationProbe } from './release-cancellation-probe';
import { createReleaseHealthProbe } from './release-health-probe';
import defaultFixture from './releaseFixture.json';

/** Internal compatibility wrapper. Production imports the shared renderer and
 * native adapter directly; fixtures and process-kill probes stay in this entry. */
export default function ReleaseHost({
  acceptance,
  cancellationProbe,
  children,
  healthProbe,
}: {
  readonly acceptance?: CompiledHostAcceptance;
  readonly cancellationProbe?: CancellationProbeMode;
  readonly children: ReactNode;
  readonly healthProbe?: HealthProbeMode;
}) {
  const host = useHostServices();
  const fixture = useMemo(
    () =>
      acceptance ? acceptanceReleaseConfiguration(acceptance) : defaultFixture,
    [acceptance],
  );
  const prepare = useMemo(
    () =>
      createReleaseHostPreparation(
        {
          enabled: fixture.enabled,
          scope: fixture.scope as Scope,
          origin: fixture.origin,
          artifactPublicKeys: fixture.artifactPublicKeys,
          releasePublicKeys: fixture.releasePublicKeys,
          expectedIdentities: fixture.expectedIdentities,
          credentials: async (signal, get) => {
            const result = await get(fixture.provisionUrl, signal);
            if (!result || typeof result !== 'object' || Array.isArray(result))
              throw new Error('release-provision-rejected');
            const { token, expiresAt } = result as {
              token?: unknown;
              expiresAt?: unknown;
            };
            if (
              typeof token !== 'string' ||
              !/^[\w-]{32,256}$/.test(token) ||
              !Number.isSafeInteger(expiresAt) ||
              (expiresAt as number) <= Date.now()
            )
              throw new Error('release-provision-rejected');
            return { token, expiresAt: expiresAt as number };
          },
        },
        {
          allowHttp: true,
          legacyHost: (Platform.OS === 'android'
            ? fixture.hosts.android
            : fixture.hosts.ios) as HostCompatibility,
          validate({ internalHost, platform }) {
            if (cancellationProbe && healthProbe)
              throw new Error('diagnostic-probe-conflict');
            if (acceptance) {
              if (host.moduleAcceptance !== acceptance)
                throw new Error('host-acceptance-context-rejected');
              assertCompiledHostAcceptance(acceptance, {
                appInfo: host.appInfo,
                internalHost,
                platform,
                profile: host.profile,
              });
            }
          },
          observers({ internalHost, platform, signal, boot, scopeKey }) {
            // Fixed internal reports live outside signed release storage.
            // The release portal continues to reject these unrelated paths.
            const write = (path: string, text: string) => {
              if (signal.aborted)
                return Promise.reject(new Error('release-probe-cancelled'));
              return (
                NativeModules.FoundationFiles as {
                  writeTextAtomic(path: string, text: string): Promise<void>;
                }
              ).writeTextAtomic(path, text);
            };
            const cancellation = cancellationProbe
              ? createReleaseCancellationProbe({
                  authority: boot.policyAuthority(scopeKey),
                  internalHost,
                  mode: cancellationProbe,
                  platform,
                  signal,
                  write,
                })
              : undefined;
            const health = healthProbe
              ? createReleaseHealthProbe({
                  authority: boot.healthAuthority(scopeKey),
                  internalHost,
                  mode: healthProbe,
                  platform,
                  signal,
                  write,
                })
              : undefined;
            return {
              ...(cancellation
                ? {
                    cancelImmediatelyAfterBegin: true,
                    wrapCancellationAuthority: () => cancellation.authority,
                    afterNativeCancel: cancellation.afterNativeCancel,
                    afterCancelled: () => cancellation.finish(),
                  }
                : {}),
              ...(health
                ? {
                    wrapHealthAuthority: () => health.authority,
                    afterHealthCommitted: () => health.finish(),
                  }
                : {}),
            };
          },
        },
      ),
    [fixture, acceptance, cancellationProbe, healthProbe, host],
  );
  if (!fixture.enabled) return children;
  return (
    <ModuleReleaseBoundary prepare={prepare} diagnostics>
      {children}
    </ModuleReleaseBoundary>
  );
}
