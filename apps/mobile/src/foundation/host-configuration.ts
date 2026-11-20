import type { CompiledHostAcceptance } from './host-acceptance';
import type { HostControlNetwork } from './host-control-network';
import type { NativeConfigFiles } from '@foundation/config/native-storage';
import type { NativeConfigStore } from '@foundation/config/native-storage';
import type { NativeNetworkBinding } from '@foundation/native-network';
import type {
  NativeIntegrityBinding,
  NativeSecurityBinding,
} from '@foundation/security';

import { createConfigClient } from '@foundation/config';
import { declaration as validateDeclaration } from '@foundation/config/schema';
import { createModulePolicyGate } from '@foundation/module-policy';
import { createNativeNetworkTransport } from '@foundation/native-network';
import { createNativeSignatureVerifier } from '@foundation/security';
import { z } from 'zod';

import { selectControlRuntimeId } from './control-runtime-identity';
import {
  assertAcceptanceConfigOrigin,
  assertAcceptanceConfiguration,
  assertAcceptanceProvisionUrl,
} from './host-acceptance';
import { createHostCredentialCache } from './host-credential-cache';
import { createNativePolicyPersistence } from './native-policy-store';

const TOKEN_LIMIT = 16_384;
const HTTP_OK = 200;
const RESPONSE_LIMIT = 131_072;
const MAX_QUEUED_OPERATIONS = 8;
const provisionSchema = z
  .object({
    audienceId: z.string(),
    expiresAt: z.number().int().positive(),
    token: z
      .string()
      .min(1)
      .max(TOKEN_LIMIT)
      .regex(/^[\u0021-\u007E]+$/),
  })
  .strict();

export type HostConfiguration = Awaited<
  ReturnType<typeof createNativeHostConfiguration>
>;
export type HostConfigurationInput = Readonly<{
  audienceId: string;
  declaration: unknown;
  enabled: boolean;
  origin: string;
  publicKeys: Readonly<Record<string, string>>;
  /** Legacy Source2 selection. Source3 always uses the installed descriptor. */
  runtimeIds?: Readonly<Record<'android' | 'ios', string>>;
  scope: { appId: string; channel: string; environment: string };
}>;
/** One host client owns configuration IO; pages only observe/use this service. */
export async function createNativeHostConfiguration(options: {
  acceptance?: CompiledHostAcceptance;
  configuration: HostConfigurationInput;
  controlNetwork?: HostControlNetwork;
  credentials: (
    signal: AbortSignal,
    get: (url: string, signal: AbortSignal) => Promise<unknown>,
  ) => Promise<unknown>;
  files: NativeConfigFiles;
  generation?: number;
  installationId: string;
  internalHost: boolean;
  network: NativeNetworkBinding;
  platform: 'android' | 'ios';
  runtimeId: string;
  security: NativeIntegrityBinding & NativeSecurityBinding;
  signal: AbortSignal;
}) {
  const {
    acceptance,
    configuration,
    controlNetwork,
    files,
    generation,
    installationId,
    internalHost,
    platform,
    runtimeId,
    security,
    signal,
  } = options;
  if (!configuration.enabled) throw new Error('host-config-not-configured');
  const selectedRuntimeId = selectControlRuntimeId({
    installedRuntime: controlNetwork?.installedRuntime,
    platform,
    runtimeId,
    runtimeIds: configuration.runtimeIds,
  });
  if (acceptance) {
    if (!internalHost) throw new Error('host-config-origin-rejected');
    assertAcceptanceConfiguration(acceptance, configuration);
    assertAcceptanceConfigOrigin(acceptance, configuration.origin);
  }
  const origin = new URL(configuration.origin);
  if (
    origin.origin !== configuration.origin ||
    origin.username ||
    origin.password ||
    (origin.protocol !== 'https:' &&
      !(
        internalHost &&
        (configuration.origin === 'http://127.0.0.1:9800' ||
          acceptance !== undefined)
      ))
  )
    throw new Error('host-config-origin-rejected');
  let sequence = 0;
  const owner = {
    moduleId: 'host-configuration',
    sessionId: `configuration-${Date.now()}`,
  };
  const network =
    controlNetwork?.create('host-configuration', RESPONSE_LIMIT) ??
    createNativeNetworkTransport(options.network, {
      maxResponseBytes: RESPONSE_LIMIT,
      owner: () => owner,
    });
  const get = async (
    url: string,
    requestSignal: AbortSignal,
    token?: string,
  ): Promise<unknown> => {
    if (acceptance) {
      if (token === undefined) assertAcceptanceProvisionUrl(acceptance, url);
      else if (new URL(url).origin !== configuration.origin)
        throw new Error('host-config-origin-rejected');
    }
    const response = await network(
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        method: 'GET',
        requestId: `${owner.sessionId}-${++sequence}`,
        url,
      },
      requestSignal,
    );
    if (response.status !== HTTP_OK) throw new Error('config-http-rejected');
    return JSON.parse(response.bodyText) as unknown;
  };
  const credentials = createHostCredentialCache({
    audienceId: configuration.audienceId,
    load: async (requestSignal) =>
      provisionSchema.parse(
        await options.credentials(requestSignal, (url, credentialSignal) =>
          get(url, credentialSignal),
        ),
      ),
    scopeError: 'provision-scope',
  });
  const isAborted = () => signal.aborted;
  let clientToDispose:
    | Awaited<ReturnType<typeof createConfigClient>>
    | undefined;
  let storeToDispose: NativeConfigStore | undefined;
  try {
    const { digest, integrity, store } = createNativePolicyPersistence(
      files,
      security,
      installationId,
      'configuration',
    );
    storeToDispose = store;
    const client = await createConfigClient({
      declaration: validateDeclaration(configuration.declaration),
      digest,
      integrity,
      scope: {
        ...configuration.scope,
        audienceId: configuration.audienceId,
        environment: z
          .enum(['development', 'staging', 'production'])
          .parse(configuration.scope.environment),
        platform,
        runtimeId: selectedRuntimeId,
      },
      signal: signal,
      store,
      transport: async ({ signal }) => {
        const token = await credentials.get(signal);
        const scope = configuration.scope;
        const route = `/v1/apps/${encodeURIComponent(scope.appId)}/environments/${encodeURIComponent(scope.environment)}/channels/${encodeURIComponent(scope.channel)}/configs/current?platform=${platform}&runtimeId=${encodeURIComponent(selectedRuntimeId)}`;
        return get(`${configuration.origin}${route}`, signal, token);
      },
      trustedKeyIds: Object.keys(configuration.publicKeys),
      verifier: createNativeSignatureVerifier(
        security,
        configuration.publicKeys,
      ),
    });

    clientToDispose = client;
    if (isAborted()) {
      client.dispose();
      throw new Error('host-config-cancelled');
    }
    const policy = await createModulePolicyGate({
      declaration: validateDeclaration(configuration.declaration),
      digest,
      generation: generation ?? 0,
      scope: client.snapshot().scope,
      signal,
      source: client,
    });
    const initialStatus = client.snapshot().status;
    let disposed = false;
    let tail: Promise<unknown> = Promise.resolve();
    let queued = 0;
    const serialize = <T>(work: () => Promise<T>): Promise<T> => {
      if (disposed || signal.aborted)
        return Promise.reject(new Error('host-config-disposed'));
      if (queued >= MAX_QUEUED_OPERATIONS)
        return Promise.reject(new Error('host-config-busy'));
      queued++;
      const result = tail.then(() => {
        if (disposed || signal.aborted) throw new Error('host-config-disposed');
        return work();
      });
      tail = result
        .catch(() => {})
        .finally(() => {
          queued--;
        });
      return result;
    };
    const dispose = async () => {
      if (disposed) return;
      disposed = true;
      signal.removeEventListener('abort', abort);
      credentials.dispose();
      policy.dispose();
      client.dispose();
      await Promise.allSettled([network.dispose(), store.dispose()]);
    };
    const abort = () => {
      void dispose();
    };
    signal.addEventListener('abort', abort, { once: true });
    if (isAborted()) {
      await dispose();
      throw new Error('host-config-cancelled');
    }
    return Object.freeze({
      client,
      dispose,
      initialStatus,
      policy,
      recoverTrusted: () => serialize(() => client.recoverTrusted({ signal })),
      refresh: () => serialize(() => client.refresh({ signal })),
    });
  } catch (error) {
    credentials.dispose();
    clientToDispose?.dispose();
    await Promise.allSettled([network.dispose(), storeToDispose?.dispose()]);
    throw error;
  }
}
