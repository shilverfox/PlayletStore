import type { NativeSessionV2 } from '@foundation/session/fenced-v2';
import type { SessionAuthProvider } from '@foundation/session/restoration';
import type { NativeStorageBinding } from '@foundation/scoped-storage';
import type {
  DebugControllerFactory,
  NativeDebugIdentityBinding,
} from './host-session-identity.ts';
import type { NativeFencedNetworkBinding } from './host-session-network.ts';
import type { HostSessionOptions } from './host-session.ts';

import { z } from 'zod';

import { createDurableHostSessionDebugProvider } from './host-session-identity.ts';
import { createFencedNativeSessionNetworkProvider } from './host-session-network.ts';
import { createHostSession } from './host-session.ts';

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
  return { ...session, debugRuntime: debug };
}
