import type { HostImagePort } from './host-image-port';
import type { ImageBinding } from '@foundation/image';
import type {
  HostQueryClientV3,
  HostResourcesV3,
} from '@foundation/session/host-v3';
export type NativeV3ImageBinding = {
  cancel(input: {
    moduleId: string;
    requestId: string;
    sessionId: string;
  }): Promise<unknown>;
  getLifecycleCapabilitiesV3(input: { protocolVersion: 3 }): Promise<unknown>;
  load(input: Record<string, unknown>): Promise<{ token: string }>;
  release(input: {
    moduleId: string;
    sessionId: string;
    token: string;
  }): Promise<unknown>;
};
/** removed in P3c. Uses the real retained iOS image producer and token view. */
export function createV3HostImagePort<Q extends HostQueryClientV3>(
  source: HostResourcesV3<Q>,
  native: NativeV3ImageBinding,
): HostImagePort {
  const cancelled = new Set<string>();
  const bindings = new Map<string, ImageBinding>();
  const requests = new Map<string, { moduleId: string; sessionId: string }>();
  return {
    bindingFor(token) {
      const value = bindings.get(token);
      if (!value) throw new Error('image-token-owner-missing');
      return value;
    },
    cancelPortable: async (requestId) => {
      cancelled.add(requestId);
      const owner = requests.get(requestId);
      if (owner) {
        requests.delete(requestId);
        return native.cancel({ ...owner, requestId });
      }
    },
    async loadPortable(input) {
      const current = source.captureCurrent();
      if (
        source.signal.aborted ||
        input.ticket.identity.installation !== current.identity.installation ||
        input.ticket.identity.environment !== current.identity.environment ||
        input.ticket.identity.generation !== current.identity.generation ||
        input.ticket.realm.processNonce !== current.fence.bootId ||
        input.ticket.realm.realmId !== current.fence.realmId
      )
        throw new Error('image-owner-ended');
      if (!input.public)
        throw new Error('image-native-private-provider-required');
      const caps = await native.getLifecycleCapabilitiesV3({
        protocolVersion: 3,
      });
      if (
        !caps ||
        typeof caps !== 'object' ||
        !('protocolVersion' in caps) ||
        caps.protocolVersion !== 3 ||
        !('domain' in caps) ||
        caps.domain !== 'image' ||
        !('coverageRetirement' in caps) ||
        caps.coverageRetirement !== 1 ||
        !('recoverableCommit' in caps) ||
        caps.recoverableCommit !== 1 ||
        !('nativeProducerGate' in caps) ||
        caps.nativeProducerGate !== true
      )
        throw new Error('image-native-producer-required');
      const owner = {
        moduleId: input.moduleId,
        sessionId: input.ticket.realm.realmId,
      };
      requests.set(input.requestId, owner);
      if (cancelled.has(input.requestId)) throw new Error('E_IMAGE_CANCELLED');
      const value = await native.load({
        current,
        protocolVersion: 3,
        ...owner,
        cachePolicy: 'default',
        height: 48,
        privacy: 'public',
        requestId: input.requestId,
        source: { kind: 'remote', uri: input.uri },
        width: 48,
      });
      try {
        source.captureCurrent();
        if (cancelled.has(input.requestId))
          throw new Error('E_IMAGE_CANCELLED');
      } catch (error) {
        await native.release({ ...owner, token: value.token });
        throw error;
      }
      bindings.set(value.token, {
        ...owner,
        accountGeneration: current.identity.generation,
        accountId: current.identity.accountId,
        appId: current.identity.appId,
        environment: current.identity.environment,
        token: value.token,
      });
      return { token: value.token };
    },
    portableImage: 1,
    presentation: 'controlled',
    releasePortable: async (token) => {
      const binding = bindings.get(token);
      bindings.delete(token);
      if (binding)
        return native.release({
          moduleId: binding.moduleId,
          sessionId: binding.sessionId,
          token,
        });
    },
  };
}
