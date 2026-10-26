import type { HostSite } from '../foundation/host-site';
import { validateHostSite } from '../foundation/host-site.ts';

export type ProductionHostConfiguration = Readonly<{
  site: HostSite;
  runtimeIds: Readonly<Record<'android' | 'ios', string>>;
}>;

/** Build-owned input; never populated from launch props, QR, or remote JSON. */
export function validateProductionHostConfiguration(
  input: ProductionHostConfiguration,
  platform: 'android' | 'ios',
) {
  validateHostSite(input.site);
  if (input.site.environment === 'development')
    throw new Error('production-host-environment');
  const origin = new URL(input.site.baseUrl);
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash
  )
    throw new Error('production-host-endpoint');
  const runtimeId = input.runtimeIds[platform];
  if (!new RegExp('^' + platform + ':sha256:[a-f0-9]{64}$').test(runtimeId))
    throw new Error('production-host-runtime');
  return runtimeId;
}
