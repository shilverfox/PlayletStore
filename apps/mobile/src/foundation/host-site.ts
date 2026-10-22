import type { SessionAuthProvider } from '../../../../packages/foundation-session/src/restoration.ts';
import type { createNativeHostConfiguration } from './host-configuration';
import type { HostSessionOptions } from './host-session';
import type { createNativeHostUpgrade } from './host-upgrade';

export type HostProfile =
  | 'business'
  | 'diagnostic-producer'
  | 'diagnostic-services'
  | 'internal-tools';
type ConfigOptions = Parameters<typeof createNativeHostConfiguration>[0];
type UpgradeOptions = Parameters<typeof createNativeHostUpgrade>[0];
/** Trusted compiled/JS injection. Native launch props cannot provide executable auth. */
export type HostSite = Readonly<{
  authProvider: SessionAuthProvider;
  baseUrl: string;
  configuration?: Pick<ConfigOptions, 'configuration' | 'credentials'>;
  environment: HostSessionOptions['environment'];
  upgrade?: Pick<UpgradeOptions, 'configuration' | 'credentials'>;
}>;
export function deriveHostProfile(input: {
  diagnostic: unknown;
  internalNativeHost: unknown;
  requestedProfile?: unknown;
  sessionDiagnostic: unknown;
  siteConfigured?: boolean;
}): HostProfile {
  if (input.siteConfigured) return 'business';
  if (input.internalNativeHost !== true) return 'business';
  const producer =
    input.diagnostic === 'session-network' ||
    input.diagnostic === 'image-identity' ||
    (input.diagnostic === 'core' && input.sessionDiagnostic === true);
  if (input.requestedProfile !== undefined) {
    if (
      (input.requestedProfile === 'diagnostic-producer' && !producer) ||
      (input.requestedProfile === 'diagnostic-services' && producer) ||
      (input.requestedProfile === 'internal-tools' &&
        input.diagnostic !== undefined &&
        input.diagnostic !== 'all')
    )
      return 'business';
    if (
      typeof input.requestedProfile === 'string' &&
      [
        'business',
        'diagnostic-producer',
        'diagnostic-services',
        'internal-tools',
      ].includes(input.requestedProfile)
    )
      return input.requestedProfile as HostProfile;
    return 'business';
  }
  if (producer) return 'diagnostic-producer';
  if (
    typeof input.diagnostic === 'string' &&
    [
      'core',
      'images',
      'permissions',
      'release',
      'transfer',
      'upgrade',
    ].includes(input.diagnostic)
  )
    return 'diagnostic-services';
  return input.diagnostic === undefined || input.diagnostic === 'all'
    ? 'internal-tools'
    : 'business';
}
export function validateHostSite(value: unknown): asserts value is HostSite {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('host-site-unconfigured');
  const site = value as Partial<HostSite>;
  if (
    typeof site.environment !== 'string' ||
    !['development', 'production', 'staging'].includes(site.environment) ||
    typeof site.baseUrl !== 'string' ||
    typeof site.authProvider?.validate !== 'function' ||
    typeof site.authProvider.refresh !== 'function'
  )
    throw new Error('host-site-unconfigured');
  for (const control of [site.configuration, site.upgrade]) {
    if (
      control &&
      (typeof control.credentials !== 'function' ||
        control.configuration.scope.environment !== site.environment)
    )
      throw new Error('host-site-control-plane-scope');
  }
}
