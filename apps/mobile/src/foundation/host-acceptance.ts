import type { AppInfo } from '../../../../packages/foundation-environment/src/index.ts';
import type { HostCompatibility } from '../../../../packages/foundation-module-runtime/src/index.ts';
import type { HostProfile } from './host-site';

import { canonical } from '../../../../packages/foundation-config/src/schema.ts';
import { validateHostAcceptance } from '../../../../packages/foundation-module-runtime/src/host-acceptance.ts';
import { validateHostModuleDeclarations } from '../../../../packages/foundation-module-runtime/src/host-declarations.ts';
import declarations from '../../host-modules.json';
import compiledInput from '../../module-host-acceptance.json';

declare const __FOUNDATION_ACCEPTANCE_BASELINE__:
  | Readonly<{
      host: HostCompatibility;
      platform: 'android' | 'ios';
    }>
  | undefined;
const configuration = validateHostAcceptance(
  compiledInput,
  validateHostModuleDeclarations(declarations),
);
// A normal/default test or entry has no bundler-defined constant.
const baseline = (() => {
  try {
    return __FOUNDATION_ACCEPTANCE_BASELINE__;
  } catch {
    return undefined;
  }
})();
function resolveCompiled() {
  if (!configuration) return undefined;
  if (
    !baseline ||
    !['android', 'ios'].includes(baseline.platform) ||
    !new RegExp('^' + baseline.platform + ':sha256:[a-f0-9]{64}$').test(
      baseline.host.runtimeId,
    ) ||
    !/^[\da-f]{64}$/.test(baseline.host.basePackageFingerprint) ||
    baseline.host.platform !== baseline.platform ||
    baseline.host.bundleFormat !== 'repack-federation-js'
  )
    throw new Error('host-acceptance-build-unavailable');
  const host: HostCompatibility = Object.freeze({
    ...baseline.host,
    modules: Object.freeze({ ...baseline.host.modules }),
    sdkCapabilities: Object.freeze([...baseline.host.sdkCapabilities]),
  }) as unknown as HostCompatibility;
  return Object.freeze({ ...configuration, host, platform: baseline.platform });
}
/** No setter: only the literal compiled policy and build-derived baseline enter this slot. */
const compiled = baseline ? resolveCompiled() : undefined;
export type CompiledHostAcceptance = NonNullable<typeof compiled>;
export function acceptanceControlConfiguration(value: CompiledHostAcceptance) {
  if (value !== compiled) throw new Error('host-acceptance-context-rejected');
  return Object.freeze({
    enabled: true,
    scope: value.scope,
    ...value.configuration,
    provisionUrl: value.configuration.provisionOrigin + '/provision',
    runtimeIds: Object.freeze({
      android:
        value.platform === 'android' ? value.host.runtimeId : 'unavailable',
      ios: value.platform === 'ios' ? value.host.runtimeId : 'unavailable',
    }),
  });
}
export function acceptanceReleaseConfiguration(value: CompiledHostAcceptance) {
  if (value !== compiled) throw new Error('host-acceptance-context-rejected');
  return Object.freeze({
    artifactPublicKeys: value.release.artifactPublicKeys,
    enabled: true,
    expectedIdentities: value.expectedIdentities,
    hosts: Object.freeze({ [value.platform]: value.host }) as Readonly<
      Record<'android' | 'ios', HostCompatibility>
    >,
    origin: value.release.origin,
    provisionUrl: value.release.provisionOrigin + '/provision',
    releasePublicKeys: value.release.releasePublicKeys,
    scope: value.scope,
  });
}
export function assertAcceptanceConfigOrigin(
  value: CompiledHostAcceptance,
  origin: string,
) {
  if (value !== compiled || origin !== value.configuration.origin)
    throw new Error('host-config-origin-rejected');
}
export function assertAcceptanceConfiguration(
  value: CompiledHostAcceptance,
  input: unknown,
) {
  if (
    value !== compiled ||
    canonical(input) !== canonical(acceptanceControlConfiguration(value))
  )
    throw new Error('host-acceptance-scope-rejected');
}
export function assertAcceptanceProvisionUrl(
  value: CompiledHostAcceptance,
  url: string,
) {
  if (
    value !== compiled ||
    url !== value.configuration.provisionOrigin + '/provision'
  )
    throw new Error('host-config-credential-provider-required');
}
export function assertCompiledHostAcceptance(
  value: CompiledHostAcceptance,
  context: {
    appInfo?: AppInfo;
    internalHost: boolean;
    platform: string;
    profile: HostProfile;
    site?: unknown;
  },
) {
  if (
    !compiled ||
    value !== compiled ||
    context.profile !== 'diagnostic-services' ||
    !context.internalHost ||
    context.platform !== compiled.platform ||
    context.site !== undefined
  )
    throw new Error('host-acceptance-context-rejected');
  if (
    context.appInfo &&
    (context.appInfo.appId !==
      compiled.platforms[compiled.platform].binaryAppId ||
      context.appInfo.platform !== compiled.platform ||
      context.appInfo.runtimeId !== compiled.host.runtimeId)
  )
    throw new Error('host-acceptance-scope-rejected');
  return compiled;
}

export function getCompiledHostAcceptance():
  | CompiledHostAcceptance
  | undefined {
  if (configuration && !baseline)
    throw new Error('host-acceptance-build-unavailable');
  return compiled;
}
