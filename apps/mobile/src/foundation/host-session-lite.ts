import type { PortableDebugBinding } from './host-debug-port.ts';
import type {
  PortableHostResources,
  PortableHostSession,
} from './host-session-port';
import type { PortableImageBinding } from './portable-image';
import type { LiteCoordinator } from '@foundation/session/lite';
import type { QueryClient } from '@tanstack/react-query';

import { NetworkClient } from '@foundation/network';

import {
  createLiteControlNetwork,
  type NativeLiteControlBinding,
} from './host-control-network-lite.ts';
import { createLiteHostDebugPort } from './host-debug-port.ts';
import { createPortableHostImagePort } from './host-image-port.ts';

/** App boundary adapts transport shape, never manufactures Source3 authority. */
export function createLiteHostSession(
  coordinator: LiteCoordinator,
  query: QueryClient,
  baseUrl: string,
  debug: PortableDebugBinding,
  control?: NativeLiteControlBinding,
  image?: PortableImageBinding,
): PortableHostSession {
  let active: PortableHostResources | undefined;
  const resources = () => {
    const ticket = coordinator.capture();
    if (active) {
      try {
        active.assertCurrent(ticket);
        return active;
      } catch {
        active = undefined;
      }
    }
    const source = coordinator.resources(query);
    const network = new NetworkClient({
      auth: {
        capture: () => {
          source.assertCurrent(ticket);
          return {
            generation: ticket.identity.generation,
            nativeSession: true,
            scopeId: source.identityKey,
            signal: source.signal,
          };
        },
        isCurrent: () => {
          try {
            source.assertCurrent(ticket);
            return true;
          } catch {
            return false;
          }
        },
        refresh: async () => {
          source.assertCurrent(ticket);
          await coordinator.refresh();
          source.assertCurrent(ticket);
          return {
            generation: ticket.identity.generation,
            nativeSession: true,
            scopeId: source.identityKey,
            signal: source.signal,
          };
        },
      },
      context: () => ({
        baseUrl,
        environmentId: ticket.identity.environment,
        moduleId: 'host-resources',
        sessionId: ticket.realm.realmId,
      }),
      transport: async (input, signal) => {
        const response = await source.request(
          {
            method: input.method,
            url: input.url,
            ...(input.body === undefined ? {} : { body: input.body }),
            authenticated: input.nativeSession === true,
            headers: input.headers,
          },
          signal,
        );
        return {
          bodyText: response.body ?? '',
          headers: response.headers ?? {},
          status: response.status,
        };
      },
    });
    source.signal.addEventListener(
      'abort',
      () => {
        network.dispose();
        void query.cancelQueries();
        query.clear();
      },
      { once: true },
    );
    const value: PortableHostResources = {
      ...source,
      ...(image ? { image: createPortableHostImagePort(image) } : {}),
      request: (input, signal) => network.request(input, { signal }).promise,
      async transfer(input) {
        const response = await source.transfer(input);
        if (
          !response.handle ||
          !response.sha256 ||
          !/^[\da-f]{64}$/.test(response.sha256)
        )
          throw new Error('host-transfer-integrity-port-required');
        if (response.bytes !== input.expectedSize)
          throw new Error('host-transfer-size');
        return {
          handle: response.handle,
          requestId: 'lite-' + ticket.realm.realmId,
          sha256: response.sha256,
          size: response.bytes,
        };
      },
    };
    active = Object.assign(value, {
      debug: createLiteHostDebugPort(value, debug),
    });
    return active;
  };
  // useSyncExternalStore requires a stable snapshot while nothing changed.
  let cachedSource: ReturnType<LiteCoordinator['snapshot']> | undefined;
  let cachedView: ReturnType<typeof view> | undefined;
  const view = (
    snapshot: ReturnType<LiteCoordinator['snapshot']>,
    status: 'cleaning' | ReturnType<LiteCoordinator['snapshot']>['status'],
  ) =>
    Object.freeze({
      ...snapshot,
      identityKey: JSON.stringify([
        snapshot.installation,
        snapshot.environment,
        snapshot.generation,
      ]),
      status,
    });
  return {
    controlNetwork: control
      ? createLiteControlNetwork(resources, control)
      : undefined,
    dispose: async () => {
      await query.cancelQueries();
      query.clear();
      await coordinator.dispose();
    },
    logout: () => coordinator.logout(),
    refresh: () => coordinator.refresh(),
    resources,
    snapshot() {
      const snapshot = coordinator.snapshot();
      let status: ReturnType<typeof view>['status'] = snapshot.status;
      if (status === 'ready') {
        try {
          coordinator.capture();
        } catch {
          status = 'cleaning';
        }
      }
      if (
        cachedView === undefined ||
        cachedSource !== snapshot ||
        cachedView.status !== status
      ) {
        cachedSource = snapshot;
        cachedView = view(snapshot, status);
      }
      return cachedView;
    },
    subscribe: (listener) => coordinator.subscribe(listener),
  };
}
