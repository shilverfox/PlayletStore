import type {
  NativeNetworkBinding,
  NativeNetworkRequest,
  NetworkOwner,
} from '../../../../packages/foundation-native-network/src/index.ts';
import type { SessionFence } from '../../../../packages/foundation-session/src/fenced-v2.ts';
import type {
  HostSessionIdentity,
  HostSessionNetworkProvider,
} from './host-session.ts';

import { z } from 'zod';

import { createNativeNetworkTransport } from '../../../../packages/foundation-native-network/src/index.ts';
import { NetworkClient } from '../../../../packages/foundation-network/src/index.ts';
import { hostSessionIdentityKey } from './host-session.ts';

/** Native must check this exact public fence and identity while holding the same
 * session lock at dispatch AND result publication. 'native-session' credentials
 * come only from native secure session storage. Authorization in JS headers is
 * forbidden. 'none' still requires a live exact fence and a nonretired identity. */
export type FencedNativeNetworkRequest = {
  authentication: 'native-session' | 'none';
  fence: SessionFence;
  identity: HostSessionIdentity;
  protocolVersion: 2;
} & Omit<NativeNetworkRequest, 'protocolVersion'>;
export type NativeFencedNetworkBinding = {
  getCapabilities(input: { protocolVersion: 2 }): Promise<unknown>;
  requestFenced(input: FencedNativeNetworkRequest): Promise<unknown>;
  /** Under the session lock: persist exact retired identity before cancellation;
   * block all future dispatch/publication, cancel matching owners, then receipt.
   * Replays are idempotent. Retiring an old identity cannot retire a newer one. */
  retireIdentity(input: {
    identity: HostSessionIdentity;
    protocolVersion: 2;
  }): Promise<unknown>;
} & Pick<NativeNetworkBinding, 'cancel' | 'cancelScope'>;
const MAX_ID_LENGTH = 256;
const HTTP_MIN_STATUS = 100;
const HTTP_MAX_STATUS = 599;
const MAX_TIMEOUT_MS = 60_000;
const identifier = z
  .string()
  .min(1)
  .max(MAX_ID_LENGTH)
  // eslint-disable-next-line no-control-regex -- Native owner/identity protocol forbids C0/DEL characters.
  .refine((value) => !/[\u0000-\u001F\u007F]/.test(value));
const environment = z.enum(['development', 'staging', 'production']);
const generation = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const identitySchema = z
  .object({
    accountId: identifier.nullable(),
    appId: identifier,
    environment,
    generation,
    installation: identifier,
  })
  .strict();
const fenceSchema = z
  .object({
    bootId: identifier,
    environment,
    generation,
    installation: identifier,
    realmId: identifier,
    revision: generation,
  })
  .strict();
const capabilitySchema = z
  .object({
    credentialInjection: z.literal('native'),
    durableIdentityRetirement: z.literal(true),
    nativeRequestFence: z.literal(true),
    protocolVersion: z.literal(2),
  })
  .strict();
const responseSchema = z
  .object({
    bodyText: z.string(),
    headers: z.record(z.string(), z.string()),
    requestId: identifier,
    status: z.number().int().min(HTTP_MIN_STATUS).max(HTTP_MAX_STATUS),
  })
  .strict();
const retirementSchema = z
  .object({
    identity: identitySchema,
    protocolVersion: z.literal(2),
    status: z.literal('retired'),
  })
  .strict();
const DEFAULT_TIMEOUT_MS = 5000;
export type FencedNativeNetworkOptions = {
  appId: string;
  baseUrl: string;
  environment: HostSessionIdentity['environment'];
  /** Hash only public identity metadata, never a token. Result must be SHA-256 hex. */
  allowInsecureHttp?: boolean;
  digest(value: string): Promise<string>;
  maxResponseBytes?: number;
  timeoutMs?: number;
};
export async function createFencedNativeSessionNetworkProvider(
  binding: NativeFencedNetworkBinding,
  options: FencedNativeNetworkOptions,
): Promise<HostSessionNetworkProvider> {
  const candidate = binding as Partial<NativeFencedNetworkBinding> | undefined;
  if (
    !candidate ||
    typeof candidate.getCapabilities !== 'function' ||
    typeof candidate.requestFenced !== 'function' ||
    typeof candidate.retireIdentity !== 'function' ||
    typeof candidate.cancel !== 'function' ||
    typeof candidate.cancelScope !== 'function'
  )
    throw new Error('host-session-native-network-unsupported');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > MAX_TIMEOUT_MS
  )
    throw new Error('host-session-native-network-timeout');
  capabilitySchema.parse(
    await bounded(binding.getCapabilities({ protocolVersion: 2 }), timeoutMs),
  );
  const origin = new URL(options.baseUrl);
  if (
    origin.username ||
    origin.password ||
    origin.hash ||
    (origin.protocol !== 'https:' &&
      !(options.allowInsecureHttp && origin.protocol === 'http:'))
  )
    throw new Error('host-session-native-network-origin');
  const parseIdentity = (value: HostSessionIdentity) => {
    const identity = identitySchema.parse(value);
    if (
      identity.appId !== options.appId ||
      identity.environment !== options.environment
    )
      throw new Error('host-session-native-network-scope');
    return identity;
  };
  return {
    capabilities: { durableIdentityRetirement: 1, nativeRequestFence: 1 },
    async create(input) {
      const identity = parseIdentity(input.identity);
      checkSignal(input.signal);
      const hash = await options.digest(hostSessionIdentityKey(identity));
      if (!/^[\da-f]{64}$/.test(hash))
        throw new Error('host-session-native-network-digest');
      const owner: NetworkOwner = {
        moduleId: 'host-session',
        sessionId: `identity-v2:${hash}`,
      };
      const cancellationTasks = new Set<Promise<unknown>>();
      const trackCancellation = <T>(pending: Promise<T>) => {
        cancellationTasks.add(pending);
        const remove = () => {
          cancellationTasks.delete(pending);
        };
        void pending.then(remove, remove);
        return pending;
      };
      const facade: NativeNetworkBinding = {
        cancel: (payload) => trackCancellation(binding.cancel(payload)),
        cancelScope: (payload) =>
          trackCancellation(binding.cancelScope(payload)),
        async request(raw) {
          const withMarker = raw as {
            nativeSession?: true;
          } & NativeNetworkRequest;
          const { nativeSession, ...request } = withMarker;
          if (
            Object.keys(request.headers).some(
              (key) => key.toLowerCase() === 'authorization',
            )
          )
            throw new Error(
              'host-session-native-network-authorization-forbidden',
            );
          const fence = fenceSchema.parse(input.captureFence());
          if (
            fence.installation !== identity.installation ||
            fence.environment !== identity.environment ||
            fence.generation !== identity.generation ||
            input.signal.aborted
          )
            throw new Error('host-session-native-network-stale');
          const reply = responseSchema.parse(
            await binding.requestFenced({
              ...request,
              authentication: nativeSession ? 'native-session' : 'none',
              fence,
              identity,
              protocolVersion: 2,
            }),
          );
          const deliveryFence = fenceSchema.parse(input.captureFence());
          if (
            Object.entries(fence).some(
              ([key, value]) =>
                deliveryFence[key as keyof SessionFence] !== value,
            )
          )
            throw new Error('host-session-native-network-stale-delivery');
          if (reply.requestId !== request.requestId)
            throw new Error('host-session-native-network-response');
          return reply;
        },
      };
      const transport = createNativeNetworkTransport(facade, {
        allowNativeSession: true,
        maxResponseBytes: options.maxResponseBytes,
        owner: () => owner,
      });
      const client = new NetworkClient({
        allowInsecureHttp: options.allowInsecureHttp,
        auth: input.auth,
        context: () => ({
          baseUrl: options.baseUrl,
          environmentId: identity.environment,
          ...owner,
        }),
        timeoutMs,
        transport,
      });
      let disposeFlight: Promise<void> | undefined;
      const dispose = (): Promise<void> => {
        disposeFlight ??= (async () => {
          input.signal.removeEventListener('abort', stop);
          client.dispose();
          await transport.dispose();
          // client.dispose/abort may have ended the JS task before transport's
          // active map is read. Await those already issued native cancellations too.
          await Promise.allSettled(cancellationTasks);
        })();
        return disposeFlight;
      };
      const stop = () => {
        void dispose().catch(() => {});
      };
      input.signal.addEventListener('abort', stop, { once: true });
      if (isAborted(input.signal)) stop();
      return { client, dispose };
    },
    async retireIdentity(target, signal) {
      checkSignal(signal);
      const identity = parseIdentity(target);
      const receipt = retirementSchema.parse(
        await bounded(
          binding.retireIdentity({ identity, protocolVersion: 2 }),
          timeoutMs,
        ),
      );
      if (
        hostSessionIdentityKey(receipt.identity) !==
        hostSessionIdentityKey(identity)
      )
        throw new Error('host-session-native-network-retirement-mismatch');
      checkSignal(signal);
    },
  };
}
async function bounded<T>(pending: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('host-session-native-network-timeout'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function checkSignal(signal: AbortSignal) {
  if (signal.aborted) throw new Error('host-session-native-network-cancelled');
}
function isAborted(signal: AbortSignal) {
  return signal.aborted;
}
