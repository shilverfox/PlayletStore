import { narrowV3Resources } from './host-resources-v3.ts';
import type {
  NativeSessionV2,
  NativeSessionLifecycleV3,
  NativeDomainLifecycleV3,
} from '@foundation/session/fenced-v2';
import type { NativeNetworkBindingV3 } from '@foundation/native-network/v3';
import type { NativeStorageBindingV3 } from '@foundation/scoped-storage/v3';
import type { SessionAuthProvider } from '@foundation/session/restoration';
import type { NativeStorageBinding } from '@foundation/scoped-storage';
import type {
  DebugControllerFactory,
  NativeDebugIdentityBinding,
} from './host-session-identity.ts';
import type { NativeFencedNetworkBinding } from './host-session-network.ts';
import type { HostSessionOptions } from './host-session.ts';

import { z } from 'zod';
import { QueryClient } from '@tanstack/react-query';
import { createHostSessionV3 } from '@foundation/session/host-v3';
import { createFencedNativeSessionNetworkProviderV3 } from '@foundation/native-network/v3';

import { createDurableHostSessionDebugProvider } from './host-session-identity.ts';
import { createFencedNativeSessionNetworkProvider } from './host-session-network.ts';
import { createHostSession } from './host-session.ts';
import { createHostControlNetwork } from './host-control-network.ts';

const EMPTY_ANCHOR = z.object({}).strict();

/** Site supplies authentication and a trusted endpoint. Every cleanup provider is
 * real native v2; missing capabilities reject rather than installing a no-op. */
export type NativeHostSession = Awaited<
  ReturnType<typeof createNativeHostSession>
>;
export type NativeHostSessionOptions = {
  controllerFactory?: DebugControllerFactory;
  appId: string;
  authProvider: SessionAuthProvider;
  baseUrl: string;
  beforeRestore?: HostSessionOptions['beforeRestore'];
  bootId: string;
  environment: HostSessionOptions['environment'];
  internalHost: boolean;
  native: {
    debug: NativeDebugIdentityBinding;
    files: NativeStorageBinding;
    images: HostSessionOptions['images'];
    network: NativeFencedNetworkBinding;
    security: { sha256(value: string): Promise<string> };
    session: NativeSessionV2;
  };
  operationId(): string;
  signal: AbortSignal;
};
export async function createNativeHostSession(
  options: NativeHostSessionOptions,
) {
  const origin = new URL(options.baseUrl);
  const loopback =
    origin.protocol === 'http:' &&
    options.internalHost &&
    ['[::1]', '127.0.0.1', 'localhost'].includes(origin.hostname);
  if (
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    !origin.pathname.endsWith('/') ||
    (origin.protocol !== 'https:' && !loopback)
  )
    throw new Error('host-session-endpoint-rejected');
  const check = () => {
    if (options.signal.aborted) throw new Error('host-session-cancelled');
  };
  check();
  const digest = (value: string) => options.native.security.sha256(value);
  // The installed binary selects its resource protocol before attach. Older
  // SDKs have no constant and retain their documented V2 behavior.
  // A V3 error never retries V2 against an already migrated native ledger.
  const resourceProtocol = (
    options.native.session as { resourceProtocol?: unknown }
  ).resourceProtocol;
  if (
    resourceProtocol !== undefined &&
    resourceProtocol !== 2 &&
    resourceProtocol !== 3
  )
    throw new Error('host-session-resource-protocol');
  if (resourceProtocol === 3) {
    const debug = await createDurableHostSessionDebugProvider(
      options.native.debug,
      {
        appId: options.appId,
        environment: options.environment,
        controllerFactory: options.controllerFactory,
      },
    );
    check();
    const network = await createFencedNativeSessionNetworkProviderV3(
      options.native.network as unknown as NativeNetworkBindingV3,
      {
        appId: options.appId,
        environment: options.environment,
        baseUrl: options.baseUrl,
        moduleId: 'host-session',
        allowInsecureHttp: loopback,
        digest,
      },
    );
    check();
    const required = (value: object): NativeDomainLifecycleV3 => {
      for (const name of [
        'getLifecycleCapabilitiesV3',
        'admitIdentityV3',
        'beginIdentityCleanupV3',
        'completeIdentityCleanupV3',
        'inspectRetiredIdentityV3',
        'compactIdentityMetadataV3',
      ]) {
        if (typeof (value as Record<string, unknown>)[name] !== 'function')
          throw new Error('host-session-domain-v3-required');
      }
      return value as NativeDomainLifecycleV3;
    };
    const files = options.native.files as unknown as NativeStorageBindingV3;
    for (const name of [
      'openStorageLeaseV3',
      'readStorageV3',
      'writeStorageAtomicV3',
      'inspectStorageWriteV3',
    ] as const) {
      if (typeof files[name] !== 'function')
        throw new Error('host-session-storage-v3-required');
    }
    const session = await createHostSessionV3({
      appId: options.appId,
      native: options.native.session as NativeSessionV2 &
        NativeSessionLifecycleV3,
      authProvider: options.authProvider,
      bootId: options.bootId,
      environment: options.environment,
      operationId: () => options.operationId(),
      signal: options.signal,
      ...(options.beforeRestore
        ? { beforeRestore: options.beforeRestore }
        : {}),
      digest,
      storage: files,
      network,
      domains: {
        debug: required(options.native.debug),
        image: required(options.native.images),
        storage: required(options.native.files),
        network: required(options.native.network),
      },
      createQuery: () =>
        new QueryClient({
          defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
          },
        }),
      settleDebug: (identity, signal) =>
        debug.settleControllers(identity, signal),
    });
    return {
      ...session,
      legacyResources: () => session.resources(), // removed in P3c
      resources: () => narrowV3Resources(session.resources()),
      debugRuntime: debug,
      controlNetwork: createHostControlNetwork({
        binding: options.native.network as unknown as NativeNetworkBindingV3,
        resources: () => session.resources(),
        digest,
        internalHost: options.internalHost,
      }),
    };
  }
  const network = await createFencedNativeSessionNetworkProvider(
    options.native.network,
    {
      allowInsecureHttp: loopback,
      appId: options.appId,
      baseUrl: options.baseUrl,
      digest,
      environment: options.environment,
    },
  );
  check();
  const debug = await createDurableHostSessionDebugProvider(
    options.native.debug,
    {
      appId: options.appId,
      environment: options.environment,
      controllerFactory: options.controllerFactory,
    },
  );
  const session = await createHostSession({
    appId: options.appId,
    authProvider: options.authProvider,
    beforeRestore: options.beforeRestore,
    bootId: options.bootId,
    debug,
    environment: options.environment,
    images: options.native.images,
    native: options.native.session,
    network,
    operationId: () => options.operationId(),
    signal: options.signal,
    storage: (identity) => ({
      binding: options.native.files,
      digest,
      id: () => options.operationId(),
      schema: {
        dataClassification: 'non-sensitive',
        validate: (value) => EMPTY_ANCHOR.parse(value),
        version: 1,
      },
      // This scope holds only an empty anchor. Account metadata maps every
      // module scope, so cleanup still retires the complete old account epoch.
      scope: {
        accountId: identity.accountId,
        appId: options.appId,
        environment: options.environment,
        moduleId: 'host-session-anchor',
      },
    }),
  });
  // One provider instance owns both controller registration and cleanup barriers.
  return {
    ...session,
    debugRuntime: debug,
    legacyResources: () => session.resources(), // removed in P3c
    resources: (): ReturnType<typeof narrowV3Resources<QueryClient>> => {
      throw new Error('portable-host-requires-v3-or-lite');
    },
  };
}
