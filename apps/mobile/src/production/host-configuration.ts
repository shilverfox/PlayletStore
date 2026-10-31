import type { HostSite } from '../foundation/host-site';
import type { NativeRuntimeCompatibility } from '@foundation/app-info';
import { validateHostSite } from '../foundation/host-site.ts';
import type { NativeReleaseConfiguration } from '../foundation/release-host-preparation';

export type ProductionHostConfiguration = Readonly<{
  site: HostSite;
  /** Optional pin; the installed binary remains the source of the actual identity. */
  runtimeIds?: Readonly<Record<'android' | 'ios', string>>;
  release?: NativeReleaseConfiguration;
}>;

/** Build-owned input; never populated from launch props, QR, or remote JSON. */
export function validateProductionHostConfiguration(
  input: ProductionHostConfiguration,
  platform: 'android' | 'ios',
  installed?: NativeRuntimeCompatibility,
) {
  validateHostSite(input.site);
  if (input.site.environment === 'development')
    throw new Error('production-host-environment');
  if (input.release?.enabled) {
    const release = input.release;
    const origin = new URL(release.origin);
    if (
      release.scope.environment !== input.site.environment ||
      origin.protocol !== 'https:' ||
      origin.origin !== release.origin ||
      origin.username ||
      origin.password ||
      typeof release.credentials !== 'function' ||
      !Object.keys(release.artifactPublicKeys).length ||
      !Object.keys(release.releasePublicKeys).length ||
      (installed && installed.bundleFormat !== 'repack-federation-js')
    )
      throw new Error('production-release-configuration');
  }
  const origin = new URL(input.site.baseUrl);
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash
  )
    throw new Error('production-host-endpoint');
  if (
    installed &&
    (installed.platform !== platform ||
      installed.profile !== 'production' ||
      installed.runtimeScope !== 'build-inputs')
  )
    throw new Error('production-host-runtime');
  const pinned = input.runtimeIds?.[platform];
  if (installed && pinned !== undefined && pinned !== installed.runtimeId)
    throw new Error('production-host-runtime');
  const runtimeId = installed?.runtimeId ?? pinned;
  if (typeof runtimeId !== 'string') throw new Error('production-host-runtime');
  if (
    runtimeId.length !== platform.length + 72 ||
    !new RegExp('^' + platform + ':sha256:[a-f0-9]{64}$').test(runtimeId)
  )
    throw new Error('production-host-runtime');
  return runtimeId;
}
