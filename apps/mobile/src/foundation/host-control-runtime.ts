import type { NativeAppStoreBinding } from '@foundation/app-upgrade/native';
import type { NativeConfigFiles } from '@foundation/config/native-storage';
import type { AppInfo } from '@foundation/environment';
import type { NativeNetworkBinding } from '@foundation/native-network';
import type {
  NativeIntegrityBinding,
  NativeSecurityBinding,
} from '@foundation/security';
import type { HostProfile, HostSite } from './host-site';
import type { HostControlNetwork } from './host-control-network';

import {
  acceptanceControlConfiguration,
  assertAcceptanceProvisionUrl,
  assertCompiledHostAcceptance,
  type CompiledHostAcceptance,
} from './host-acceptance';
import {
  createNativeHostConfiguration,
  type HostConfiguration,
} from './host-configuration';
import { createNativeHostUpgrade, type HostUpgrade } from './host-upgrade';

export async function createHostControlRuntime(options: {
  acceptance?: CompiledHostAcceptance;
  appInfo: AppInfo;
  appStore?: NativeAppStoreBinding;
  files: NativeConfigFiles;
  generation: number;
  installationId: string;
  internalHost: boolean;
  network: NativeNetworkBinding;
  controlNetwork?: HostControlNetwork;
  profile: HostProfile;
  security: NativeIntegrityBinding & NativeSecurityBinding;
  signal: AbortSignal;
  site?: HostSite;
  diagnosticConfiguration?: HostSite['configuration'];
  diagnosticUpgrade?: HostSite['upgrade'];
}) {
  let configuration: HostConfiguration | undefined,
    upgrade: HostUpgrade | undefined;
  let configurationError: string | undefined, upgradeError: string | undefined;
  const interrupted = () => options.signal.aborted;
  if (interrupted()) throw new Error('host-controls-cancelled');
  const diagnostic =
    options.profile === 'diagnostic-services' ||
    (options.profile === 'internal-tools' && !options.site);
  if (diagnostic && !options.internalHost)
    throw new Error('host-profile-not-internal');
  if (options.acceptance)
    assertCompiledHostAcceptance(options.acceptance, {
      appInfo: options.appInfo,
      internalHost: options.internalHost,
      platform: options.appInfo.platform,
      profile: options.profile,
      site: options.site,
    });
  const acceptance = options.acceptance;
  const config =
    (acceptance
      ? {
          configuration: acceptanceControlConfiguration(acceptance),
          credentials: async (
            signal: AbortSignal,
            get: (url: string, signal: AbortSignal) => Promise<unknown>,
          ) => {
            const url = acceptance.configuration.provisionOrigin + '/provision';
            assertAcceptanceProvisionUrl(acceptance, url);
            return get(url, signal);
          },
        }
      : options.site?.configuration) ??
    (diagnostic ? options.diagnosticConfiguration : undefined);
  const update =
    options.site?.upgrade ??
    (diagnostic ? options.diagnosticUpgrade : undefined);
  const platform = options.appInfo.platform;
  if (platform !== 'android' && platform !== 'ios')
    throw new Error('host-controls-platform-unsupported');
  const dispose = async () => {
    await Promise.allSettled([configuration?.dispose(), upgrade?.dispose()]);
  };
  try {
    if (
      config?.configuration.enabled &&
      options.profile !== 'diagnostic-producer'
    ) {
      try {
        configuration = await createNativeHostConfiguration({
          ...options,
          ...config,
          acceptance: options.acceptance,
          platform,
          runtimeId: options.appInfo.runtimeId,
        });
      } catch {
        configurationError = 'initialization-failed';
      }
    } else configurationError = 'not-configured';
    if (interrupted()) throw new Error('host-controls-cancelled');
    if (
      update?.configuration.enabled &&
      options.profile !== 'diagnostic-producer'
    ) {
      try {
        upgrade = await createNativeHostUpgrade({
          ...options,
          ...update,
          platform,
        });
      } catch {
        upgradeError = 'initialization-failed';
      }
    }
    if (interrupted()) throw new Error('host-controls-cancelled');
    return {
      configuration,
      configurationError,
      dispose,
      upgrade,
      upgradeError,
      upgradeRequired:
        options.profile !== 'diagnostic-producer' &&
        !!update?.configuration.enabled,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}
