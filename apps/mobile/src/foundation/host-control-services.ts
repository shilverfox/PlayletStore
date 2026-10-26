import { createHostControlRuntime } from './host-control-runtime';
import configFixture from './configFixture.json';
import upgradeFixture from './upgradeFixture.json';

/** Internal defaults are deliberately outside the production dependency graph. */
export async function createHostControlServices(
  options: Omit<
    Parameters<typeof createHostControlRuntime>[0],
    'diagnosticConfiguration' | 'diagnosticUpgrade'
  >,
) {
  return createHostControlRuntime({
    ...options,
    diagnosticConfiguration: {
      configuration: configFixture,
      credentials: async (signal, get) => {
        if (configFixture.provisionUrl !== 'http://127.0.0.1:9801/provision')
          throw new Error('host-config-credential-provider-required');
        return get(configFixture.provisionUrl, signal);
      },
    },
    diagnosticUpgrade: {
      configuration: upgradeFixture,
      credentials: async (signal, get) => {
        if (upgradeFixture.provisionUrl !== 'http://127.0.0.1:9901/provision')
          throw new Error('host-upgrade-credential-provider-required');
        return get(upgradeFixture.provisionUrl, signal);
      },
    },
  });
}
