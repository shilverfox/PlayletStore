import type {
  PortableHostResources,
  PortableHostSession,
} from '@/foundation/host-session-port';
import type { HostServices } from '@/foundation/HostContext';
import type { AppInfo } from '@foundation/environment';
import type { NetworkRequest, NetworkResponse } from '@foundation/network';
import type { IdentityTicket, LiteIdentity } from '@foundation/session/lite';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { HostContext } from '@/foundation/HostContext';
import { createBusinessKyClient } from '@/services/foundation-ky';

import { UserServices } from './userService';
import { useUser } from './useUser';

const HTTP_OK = 200;
const noopUnsubscribe = () => {};

type MockSessionHarness = Readonly<{
  requests: readonly { input: NetworkRequest; signal?: AbortSignal }[];
  resources: PortableHostResources;
  revokeSession: () => void;
  session: PortableHostSession;
}>;

function createMockHostServices(options: {
  queryClient: QueryClient;
  session?: PortableHostSession;
  sessionIdentityKey?: string;
}): HostServices {
  return {
    appInfo: {} as AppInfo,
    connectivity: {} as HostServices['connectivity'],
    installationId: 'install-test-1',
    lifecycle: {} as HostServices['lifecycle'],
    permissions: {} as HostServices['permissions'],
    profile: 'development' as HostServices['profile'],
    session: options.session,
    sessionIdentityKey: options.sessionIdentityKey,
    sessionRequired: true,
    upgradeRequired: false,
  };
}

function createMockSessionHarness(options: {
  accountId: string;
  generation: number;
  onRequest: (
    input: NetworkRequest,
    signal?: AbortSignal,
  ) => Promise<NetworkResponse<unknown>>;
  queryClient: QueryClient;
}): MockSessionHarness {
  const controller = new AbortController();
  const requests: { input: NetworkRequest; signal?: AbortSignal }[] = [];
  let currentGeneration = options.generation;

  const identity: LiteIdentity = Object.freeze({
    environment: 'development',
    generation: currentGeneration,
    installation: 'install-test-1',
  });

  const identityKey = JSON.stringify([
    identity.installation,
    identity.environment,
    options.accountId,
    options.generation,
  ]);

  const makeTicket = (): IdentityTicket =>
    Object.freeze({
      identity: Object.freeze({
        ...identity,
        generation: currentGeneration,
      }),
      realm: Object.freeze({
        processNonce: 'boot-test',
        realmId: `realm-${options.accountId}-${currentGeneration}`,
      }),
    });

  const resources: PortableHostResources = {
    assertCurrent(ticket) {
      if (
        controller.signal.aborted ||
        ticket.identity.generation !== currentGeneration
      ) {
        throw new Error('session-lite-stale');
      }
    },
    capture() {
      if (controller.signal.aborted) {
        throw new Error('session-lite-stale');
      }
      return makeTicket();
    },
    identity,
    identityKey,
    openStorage: () => Promise.reject(new Error('unused-in-test')),
    ownDisposable: (resource) => ({
      dispose: async () => {
        await resource.dispose();
      },
    }),
    query: options.queryClient,
    request(input, signal) {
      requests.push({ input, signal });
      return options.onRequest(input, signal);
    },
    resourceProtocol: 'lite-1',
    signal: controller.signal,
    transfer: () => Promise.reject(new Error('unused-in-test')),
  };

  const session: PortableHostSession = {
    dispose: () => Promise.resolve(),
    logout: () => Promise.resolve(),
    refresh: () => Promise.resolve(),
    resources: () => resources,
    snapshot: () => ({
      accountId: options.accountId,
      environment: identity.environment,
      expiresAt: 0,
      generation: currentGeneration,
      identityKey,
      installation: identity.installation,
      status: 'ready',
    }),
    subscribe: () => noopUnsubscribe,
  };

  return {
    requests,
    resources,
    revokeSession: () => {
      currentGeneration += 1;
      controller.abort();
    },
    session,
  };
}

function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      mutations: {
        gcTime: Infinity,
      },
      queries: {
        gcTime: Infinity,
        retry: false,
      },
    },
  });
}

function UserProbe({
  client,
  userId,
}: Readonly<{
  client?: ReturnType<typeof createBusinessKyClient>;
  userId: number;
}>) {
  const { useFetchOneQuery } = useUser(client ? { client } : undefined);
  const query = useFetchOneQuery(userId);

  if (query.isError) {
    return <Text testID="user-error">{query.error.message}</Text>;
  }
  if (query.isSuccess) {
    return (
      <Text testID="user-success">{`${query.data.id}:${query.data.name}`}</Text>
    );
  }
  return <Text testID="user-loading">loading</Text>;
}

describe('useUser', () => {
  test('routes fetchOne through HostContext session.resources().request and validates with userSchema', async () => {
    const queryClient = createTestQueryClient();
    const harness = createMockSessionHarness({
      accountId: 'account-a',
      generation: 1,
      onRequest: (input) =>
        Promise.resolve({
          attempts: 1,
          data: { id: 1, name: `Alice (${input.path})` },
          headers: { 'content-type': 'application/json' },
          requestId: 'req-1',
          status: HTTP_OK,
        }),
      queryClient,
    });
    const hostServices = createMockHostServices({
      queryClient,
      session: harness.session,
      sessionIdentityKey: 'realm-account-a-1',
    });

    render(
      <HostContext.Provider value={hostServices}>
        <QueryClientProvider client={queryClient}>
          <UserProbe userId={1} />
        </QueryClientProvider>
      </HostContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('user-success')).toHaveTextContent(
        '1:Alice (users/1)',
      );
    });

    expect(harness.requests).toHaveLength(1);
    expect(harness.requests[0]?.input).toMatchObject({
      method: 'GET',
      path: 'users/1',
      responseType: 'json',
    });
  });

  test('validates payload against userSchema and rejects malformed payloads', async () => {
    const queryClient = createTestQueryClient();
    const harness = createMockSessionHarness({
      accountId: 'account-a',
      generation: 1,
      onRequest: () =>
        Promise.resolve({
          attempts: 1,
          data: { id: 1 },
          headers: {},
          requestId: 'req-invalid',
          status: HTTP_OK,
        }),
      queryClient,
    });
    const hostServices = createMockHostServices({
      queryClient,
      session: harness.session,
      sessionIdentityKey: 'realm-account-a-1',
    });

    render(
      <HostContext.Provider value={hostServices}>
        <QueryClientProvider client={queryClient}>
          <UserProbe userId={1} />
        </QueryClientProvider>
      </HostContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('user-error')).toBeDefined();
    });
    expect(harness.requests).toHaveLength(1);
  });

  test('fails closed with host-session-required and triggers 0 requests when HostContext has no session', async () => {
    const queryClient = createTestQueryClient();
    const hostServices = createMockHostServices({
      queryClient,
      session: undefined,
      sessionIdentityKey: undefined,
    });

    render(
      <HostContext.Provider value={hostServices}>
        <QueryClientProvider client={queryClient}>
          <UserProbe userId={1} />
        </QueryClientProvider>
      </HostContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('user-error')).toHaveTextContent(
        'host-session-required',
      );
    });
  });

  test('fails closed with host-session-required when HostContext is absent and no client option is provided', async () => {
    const queryClient = createTestQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <UserProbe userId={1} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('user-error')).toHaveTextContent(
        'host-session-required',
      );
    });
  });

  test('accepts an explicit BusinessKyClient option outside HostContext', async () => {
    const queryClient = createTestQueryClient();
    const harness = createMockSessionHarness({
      accountId: 'explicit-account',
      generation: 1,
      onRequest: () =>
        Promise.resolve({
          attempts: 1,
          data: { id: 2, name: 'ExplicitClientUser' },
          headers: {},
          requestId: 'req-explicit',
          status: HTTP_OK,
        }),
      queryClient,
    });
    const explicitClient = createBusinessKyClient(harness.resources);

    render(
      <QueryClientProvider client={queryClient}>
        <UserProbe client={explicitClient} userId={2} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('user-success')).toHaveTextContent(
        '2:ExplicitClientUser',
      );
    });
    expect(harness.requests).toHaveLength(1);
  });

  test('isolates query cache, cancels stale queries, and rebinds client when sessionIdentityKey/session switches', async () => {
    const queryClient = createTestQueryClient();
    let pendingSignalFromAccountA: AbortSignal | undefined;

    const harnessA = createMockSessionHarness({
      accountId: 'account-a',
      generation: 1,
      onRequest: (_input, signal) =>
        new Promise((resolve) => {
          pendingSignalFromAccountA = signal;
          setTimeout(() => {
            resolve({
              attempts: 1,
              data: { id: 1, name: 'Alice' },
              headers: {},
              requestId: 'req-a-1',
              status: HTTP_OK,
            });
          }, 0);
        }),
      queryClient,
    });

    const harnessB = createMockSessionHarness({
      accountId: 'account-b',
      generation: 2,
      onRequest: () =>
        Promise.resolve({
          attempts: 1,
          data: { id: 1, name: 'Bob' },
          headers: {},
          requestId: 'req-b-1',
          status: HTTP_OK,
        }),
      queryClient,
    });

    const hostA = createMockHostServices({
      queryClient,
      session: harnessA.session,
      sessionIdentityKey: 'realm-account-a',
    });
    const hostB = createMockHostServices({
      queryClient,
      session: harnessB.session,
      sessionIdentityKey: 'realm-account-b',
    });

    const { rerender } = render(
      <HostContext.Provider value={hostA}>
        <QueryClientProvider client={queryClient}>
          <UserProbe userId={1} />
        </QueryClientProvider>
      </HostContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('user-success')).toHaveTextContent('1:Alice');
    });
    expect(harnessA.requests).toHaveLength(1);
    expect(harnessB.requests).toHaveLength(0);

    // Switch to account B: must not serve Alice from cache and must route via harnessB
    rerender(
      <HostContext.Provider value={hostB}>
        <QueryClientProvider client={queryClient}>
          <UserProbe userId={1} />
        </QueryClientProvider>
      </HostContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('user-success')).toHaveTextContent('1:Bob');
    });
    expect(harnessB.requests).toHaveLength(1);

    // Trigger an in-flight request in a fresh realm C and switch to realm D before completion
    let capturedSignalC: AbortSignal | undefined;
    const harnessC = createMockSessionHarness({
      accountId: 'account-c',
      generation: 3,
      onRequest: (_input, signal) =>
        new Promise((_resolve, reject) => {
          capturedSignalC = signal;
          signal?.addEventListener(
            'abort',
            () => {
              reject(new Error('aborted'));
            },
            { once: true },
          );
        }),
      queryClient,
    });
    const harnessD = createMockSessionHarness({
      accountId: 'account-d',
      generation: 4,
      onRequest: () =>
        Promise.resolve({
          attempts: 1,
          data: { id: 3, name: 'Dana' },
          headers: {},
          requestId: 'req-d-3',
          status: HTTP_OK,
        }),
      queryClient,
    });

    rerender(
      <HostContext.Provider
        value={createMockHostServices({
          queryClient,
          session: harnessC.session,
          sessionIdentityKey: 'realm-account-c',
        })}
      >
        <QueryClientProvider client={queryClient}>
          <UserProbe userId={3} />
        </QueryClientProvider>
      </HostContext.Provider>,
    );

    await waitFor(() => {
      expect(harnessC.requests).toHaveLength(1);
    });
    expect(capturedSignalC?.aborted).toBe(false);
    expect(pendingSignalFromAccountA).toBeDefined();

    rerender(
      <HostContext.Provider
        value={createMockHostServices({
          queryClient,
          session: harnessD.session,
          sessionIdentityKey: 'realm-account-d',
        })}
      >
        <QueryClientProvider client={queryClient}>
          <UserProbe userId={3} />
        </QueryClientProvider>
      </HostContext.Provider>,
    );

    await waitFor(() => {
      expect(capturedSignalC?.aborted).toBe(true);
      expect(screen.getByTestId('user-success')).toHaveTextContent('3:Dana');
    });
    expect(harnessD.requests).toHaveLength(1);
  });

  test('UserServices.fetchOne fails closed with host-session-required when called without a BusinessKyClient', async () => {
    await expect(UserServices.fetchOne(1)).rejects.toThrow(
      'host-session-required',
    );
  });
});
