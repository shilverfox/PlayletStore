import type {
  DebugControllerFactory,
  NativeDebugIdentityBinding,
} from './host-session-identity.ts';
import type { NativeFencedNetworkBinding } from './host-session-network.ts';
import type { HostSessionOptions } from './host-session.ts';
import type { NativeNetworkBindingV3 } from '@foundation/native-network/v3';
import type { NativeStorageBinding } from '@foundation/scoped-storage';
import type { NativeStorageBindingV3 } from '@foundation/scoped-storage/v3';
import type {
  NativeDomainLifecycleV3,
  NativeSessionLifecycleV3,
  NativeSessionV2,
} from '@foundation/session/fenced-v2';
import type { SessionAuthProvider } from '@foundation/session/restoration';

import { createFencedNativeSessionNetworkProviderV3 } from '@foundation/native-network/v3';
import { createHostSessionV3 } from '@foundation/session/host-v3';
import { QueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { createHostControlNetwork } from './host-control-network.ts';
import { createV3HostDebugPort } from './host-debug-v3.ts';
import {
  createPortableHostImagePort,
  type HostImagePort,
} from './host-image-port.ts';
import { createV3HostImagePort } from './host-image-v3.ts';
import { narrowV2Resources, narrowV3Resources } from './host-resources-v3.ts';
import { createDurableHostSessionDebugProvider } from './host-session-identity.ts';
import { createFencedNativeSessionNetworkProvider } from './host-session-network.ts';
import { createHostSession } from './host-session.ts';
import {
  createV3ReleaseIOFactory,
  type ReleaseV3Bindings,
} from './release-v3-adapter.ts';

const EMPTY_ANCHOR = z.object({}).strict();

/** Site supplies authentication and a trusted endpoint. Every cleanup provider is
 * real native v2; missing capabilities reject rather than installing a no-op. */
export type { PortableHostSession as NativeHostSession } from './host-session-port';
export type NativeHostSessionOptions = {
  appId: string;
  authProvider: SessionAuthProvider;
  baseUrl: string;
  beforeRestore?: HostSessionOptions['beforeRestore'];
  bootId: string;
  controllerFactory?: DebugControllerFactory;
  environment: HostSessionOptions['environment'];
  internalHost: boolean;
  native: {
    debug: NativeDebugIdentityBinding;
    files: NativeStorageBinding;
    images: HostSessionOptions['images'];
    network: NativeFencedNetworkBinding;
    releaseBindings?: ReleaseV3Bindings;
    security: { sha256(value: string): Promise<string> };
    session: NativeSessionV2;
  };
  operationId(): string;
  signal: AbortSignal;
};
export async function createLegacyNativeHostSession(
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
        controllerFactory: options.controllerFactory,
        environment: options.environment,
      },
    );
    check();
    const network = await createFencedNativeSessionNetworkProviderV3(
      options.native.network as unknown as NativeNetworkBindingV3,
      {
        allowInsecureHttp: loopback,
        appId: options.appId,
        baseUrl: options.baseUrl,
        digest,
        environment: options.environment,
        moduleId: 'host-session',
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
      authProvider: options.authProvider,
      bootId: options.bootId,
      environment: options.environment,
      native: options.native.session as NativeSessionLifecycleV3 &
        NativeSessionV2,
      operationId: () => options.operationId(),
      signal: options.signal,
      ...(options.beforeRestore
        ? { beforeRestore: options.beforeRestore }
        : {}),
      createQuery: () =>
        new QueryClient({
          defaultOptions: {
            mutations: { retry: false },
            queries: { retry: false },
          },
        }),
      digest,
      domains: {
        debug: required(options.native.debug),
        image: required(options.native.images),
        network: required(options.native.network),
        storage: required(options.native.files),
      },
      network,
      settleDebug: (identity, signal) =>
        debug.settleControllers(identity, signal),
      storage: files,
    });
    let portable:
      | ({
          debug: ReturnType<typeof createV3HostDebugPort>;
          image: HostImagePort;
        } & ReturnType<typeof narrowV3Resources<QueryClient>>)
      | undefined;
    return {
      ...session,
      controlNetwork: createHostControlNetwork({
        binding: options.native.network as unknown as NativeNetworkBindingV3,
        digest,
        internalHost: options.internalHost,
        resources: () => session.resources(),
      }),
      debugRuntime: debug,
      legacyResources: () => session.resources(), // removed in P3c
      releaseIO: options.native.releaseBindings
        ? createV3ReleaseIOFactory(
            () => session.resources(),
            options.native.releaseBindings,
          )
        : undefined,
      resources: () => {
        const source = session.resources();
        if (portable?.signal === source.signal) return portable;
        return (portable = Object.assign(narrowV3Resources(source), {
          debug: createV3HostDebugPort(source, debug, {
            debug: options.native.debug as never,
            network: options.native.network as never,
            security: options.native.security as never,
          }),
          image:
            'portableImage' in options.native.images &&
            options.native.images.portableImage === 1
              ? createPortableHostImagePort(options.native.images as never)
              : createV3HostImagePort(source, options.native.images as never),
        }));
      },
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
      controllerFactory: options.controllerFactory,
      environment: options.environment,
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
  let portableV2: ReturnType<typeof narrowV2Resources<QueryClient>> | undefined;
  // One provider instance owns both controller registration and cleanup barriers.
  return {
    ...session,
    debugRuntime: debug,
    legacyResources: () => session.resources(), // removed in P3c
    resources: () => {
      const source = session.resources();
      if (portableV2?.signal === source.signal) return portableV2;
      return (portableV2 = narrowV2Resources(source));
    },
  };
}

const V3_STARTUP_TIMEOUT_MS = 60_000;
const V2_STARTUP_TIMEOUT_MS = 2000;
const V3_SESSION_TIMEOUT_MS = 180_000;
const V2_SESSION_TIMEOUT_MS = 35_000;

/** removed in P3c: project an existing native coordinator into the narrow host contract. */
export async function createNativeHostSession(
  options: NativeHostSessionOptions,
) {
  const source = await createLegacyNativeHostSession(options);
  // useSyncExternalStore requires a stable snapshot while nothing changed.
  let cachedSource: ReturnType<typeof source.snapshot> | undefined;
  let cachedView: ReturnType<typeof project> | undefined;
  const project = (value: ReturnType<typeof source.snapshot>) =>
    Object.freeze({
      accountId: value.session.accountId,
      environment: options.environment,
      expiresAt: value.session.expiresAt,
      generation: value.session.fence.generation,
      identityKey: value.identityKey,
      installation: value.session.fence.installation,
      status: value.status,
    });
  return {
    controlNetwork:
      'controlNetwork' in source ? source.controlNetwork : undefined,
    dispose: source.dispose,
    logout: () => source.logout(),
    refresh: () => source.refresh(),
    releaseIO: 'releaseIO' in source ? source.releaseIO : undefined,
    resources: () => source.resources(),
    snapshot() {
      const value = source.snapshot();
      if (cachedView === undefined || cachedSource !== value) {
        cachedSource = value;
        cachedView = project(value);
      }
      return cachedView;
    },
    subscribe: (listener: () => void) => source.subscribe(listener),
  };
}

/** Discovery stays at the native boundary, outside business components. */
export function hostNativeStartupPolicy(
  native: { resourceProtocol?: unknown } | undefined,
) {
  const durable = native?.resourceProtocol === 3;
  return {
    installedRuntime: durable,
    sessionTimeoutMs: durable ? V3_SESSION_TIMEOUT_MS : V2_SESSION_TIMEOUT_MS,
    startupTimeoutMs: durable ? V3_STARTUP_TIMEOUT_MS : V2_STARTUP_TIMEOUT_MS,
  };
}
