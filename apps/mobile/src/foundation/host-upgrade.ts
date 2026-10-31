import type { NativeAppStoreBinding } from '@foundation/app-upgrade/native';
import type { NativeConfigFiles } from '@foundation/config/native-storage';
import type { AppInfo } from '@foundation/environment';
import type { NativeNetworkBinding } from '@foundation/native-network';
import type {
  NativeIntegrityBinding,
  NativeSecurityBinding,
} from '@foundation/security';
import type fixture from './upgradeFixture.json';
import type { HostControlNetwork } from './host-control-network';

import { z } from 'zod';

import { createAppUpgradeClient } from '@foundation/app-upgrade';
import { createNativeAppStoreOpener } from '@foundation/app-upgrade/native';
import { catalog as parseCatalog } from '@foundation/app-upgrade/schema';
import { createUpgradeTransport } from '@foundation/app-upgrade/transport';
import { createNativeNetworkTransport } from '@foundation/native-network';
import { createNativeSignatureVerifier } from '@foundation/security';
import { createHostCredentialCache } from './host-credential-cache';
import { createNativePolicyPersistence } from './native-policy-store';
import { createUpgradeAdmission } from './upgrade-admission';
import { selectControlRuntimeId } from './control-runtime-identity';

const RESPONSE_LIMIT = 131_072;
const HTTP_OK = 200;
const credentialSchema = z
  .object({
    audienceId: z.string(),
    expiresAt: z.number().int().positive(),
    token: z.string().regex(/^[\w.~-]{32,256}$/),
  })
  .strict();
export type HostUpgrade = Awaited<ReturnType<typeof createNativeHostUpgrade>>;

/** Binary upgrade policy uses independent enrollment, floor, MAC and client identity domains. */
export async function createNativeHostUpgrade(options: {
  appInfo: AppInfo;
  appStore?: NativeAppStoreBinding;
  configuration: Omit<typeof fixture, 'runtimeIds'> & {
    runtimeIds?: Readonly<Record<'android' | 'ios', string>>;
  };
  credentials: (
    signal: AbortSignal,
    get: (url: string, signal: AbortSignal) => Promise<unknown>,
  ) => Promise<unknown>;
  files: NativeConfigFiles;
  installationId: string;
  internalHost: boolean;
  network: NativeNetworkBinding;
  controlNetwork?: HostControlNetwork;
  platform: 'android' | 'ios';
  security: NativeIntegrityBinding & NativeSecurityBinding;
  signal: AbortSignal;
}) {
  const configuration = options.configuration;
  const isAborted = () => options.signal.aborted;
  if (!configuration.enabled) throw new Error('host-upgrade-not-configured');
  selectControlRuntimeId({
    platform: options.platform,
    runtimeId: options.appInfo.runtimeId,
    resourceProtocol: options.controlNetwork?.resourceProtocol,
    runtimeIds: configuration.runtimeIds,
  });
  if (isAborted()) throw new Error('host-upgrade-cancelled');
  const catalog = parseCatalog(configuration.catalog);
  const binaryIds = new Set(
    catalog.targets
      .filter(
        (target) =>
          target.appId === configuration.scope.appId &&
          target.environment === configuration.scope.environment &&
          target.channel === configuration.scope.channel &&
          target.platform === options.platform,
      )
      .map((target) => target.binaryAppId),
  );
  if (binaryIds.size !== 1) throw new Error('host-upgrade-binary-scope');
  const [expectedHostAppId] = binaryIds;
  const { digest, integrity, store } = createNativePolicyPersistence(
    options.files,
    options.security,
    options.installationId,
    'app-upgrade',
  );
  let serial = 0;
  const owner = {
    moduleId: 'host-upgrade',
    sessionId: `upgrade-${Date.now()}`,
  };
  const network =
    options.controlNetwork?.create('host-upgrade', RESPONSE_LIMIT) ??
    createNativeNetworkTransport(options.network, {
      maxResponseBytes: RESPONSE_LIMIT,
      owner: () => owner,
    });
  const get = async (
    url: string,
    signal: AbortSignal,
    headers: Readonly<Record<string, string>> = {},
  ) => {
    const response = await network(
      {
        headers,
        method: 'GET',
        requestId: `${owner.sessionId}-${++serial}`,
        url,
      },
      signal,
    );
    if (response.status !== HTTP_OK) throw new Error('upgrade-http-rejected');
    return JSON.parse(response.bodyText) as unknown;
  };
  const credentials = createHostCredentialCache({
    audienceId: configuration.audienceId,
    load: async (signal) =>
      credentialSchema.parse(await options.credentials(signal, get)),
    scopeError: 'upgrade-credential-scope',
  });
  let client: Awaited<ReturnType<typeof createAppUpgradeClient>> | undefined;
  let admission: ReturnType<typeof createUpgradeAdmission> | undefined;
  let disposed = false;
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    options.signal.removeEventListener('abort', abort);
    credentials.dispose();
    admission?.dispose();
    client?.dispose();
    await Promise.allSettled([network.dispose(), store.dispose()]);
  };
  const abort = () => {
    void dispose();
  };
  try {
    const transport = createUpgradeTransport({
      allowLoopbackHttp:
        options.internalHost &&
        configuration.origin === 'http://127.0.0.1:9900',
      credentialProvider: (_, signal) => credentials.get(signal),
      endpoint: configuration.origin,
      request: async ({ headers, signal, uri }) => ({
        body: await get(uri, signal, headers),
        status: HTTP_OK,
      }),
    });
    client = await createAppUpgradeClient({
      catalog,
      digest,
      expectedHostAppId,
      host: options.appInfo,
      integrity,
      openAppStore: createNativeAppStoreOpener(options.appStore, catalog),
      scope: {
        ...configuration.scope,
        audienceId: configuration.audienceId,
        environment: z
          .enum(['development', 'staging', 'production'])
          .parse(configuration.scope.environment),
        platform: options.platform,
        runtimeId: options.appInfo.runtimeId,
      },
      signal: options.signal,
      store,
      transport,
      trustedKeyIds: Object.keys(configuration.publicKeys),
      verifier: createNativeSignatureVerifier(
        options.security,
        configuration.publicKeys,
      ),
    });
    if (isAborted()) throw new Error('host-upgrade-cancelled');
    options.signal.addEventListener('abort', abort, { once: true });
    if (isAborted()) throw new Error('host-upgrade-cancelled');
    try {
      await client.refresh();
    } catch {
      /* The client retains valid signed cached or closed policy. */
    }
    if (isAborted()) throw new Error('host-upgrade-cancelled');
    admission = createUpgradeAdmission(client);
    return Object.freeze({ admission, client, dispose });
  } catch (error) {
    await dispose();
    throw error;
  }
}
