import type {
  PortableHostResources,
  PortableHostSession,
  PortableHostSnapshot,
} from './host-session-port';
import type { HostServices } from './HostContext';
import type { ConnectivityObserver } from '@foundation/connectivity';
import type { AppInfo } from '@foundation/environment';
import type { LifecycleCoordinator } from '@foundation/lifecycle';
import type { NetworkRequest, NetworkResponse } from '@foundation/network';
import type { PermissionProvider } from '@foundation/permissions';
import type { IdentityTicket, LiteIdentity } from '@foundation/session/lite';
import type { QueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { describe, expect, jest, test } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { createElement } from 'react';

import { createBusinessHost, useBusinessHost } from './business-host';
import { HostContext } from './HostContext';

const HTTP_OK = 200;
const HEX_SHA256_LENGTH = 64;
const GENERATION_INITIAL = 1;
const GENERATION_NEXT = 2;

type MockSessionHarness = Readonly<{
  requests: { input: NetworkRequest; signal?: AbortSignal }[];
  resources: PortableHostResources;
  revokeSession: () => void;
  session: PortableHostSession;
  setSnapshot: (next: Partial<PortableHostSnapshot>) => void;
}>;

function createMockHostServices(options?: {
  platform?: AppInfo['platform'];
  session?: PortableHostSession;
  sessionIdentityKey?: string;
}): HostServices {
  const appInfo = {
    appId: 'com.playletstore.mobile',
    buildId: '100',
    capabilities: ['network.v1'],
    hostVersion: '1.0.0',
    platform: options?.platform ?? 'ios',
    runtimeId: 'ios:sha256:' + 'a'.repeat(HEX_SHA256_LENGTH),
    systemVersion: '18.0',
  } as unknown as AppInfo;

  return {
    appInfo,
    connectivity: {} as ConnectivityObserver,
    installationId: 'install-1',
    lifecycle: {} as LifecycleCoordinator,
    permissions: {} as PermissionProvider,
    profile: 'business',
    session: options?.session,
    sessionIdentityKey: options?.sessionIdentityKey,
    sessionRequired: true,
    upgradeRequired: false,
  };
}

function createMockSessionHarness(options?: {
  accountId?: null | string;
  onRequest?: (
    input: NetworkRequest,
    signal?: AbortSignal,
  ) => Promise<NetworkResponse<unknown>>;
  status?: string;
}): MockSessionHarness {
  const controller = new AbortController();
  const listeners = new Set<() => void>();
  const requests: { input: NetworkRequest; signal?: AbortSignal }[] = [];
  let currentGeneration = GENERATION_INITIAL;

  let snapshotState: PortableHostSnapshot = Object.freeze({
    accountId: options?.accountId === undefined ? 'acct-42' : options.accountId,
    environment: 'production',
    expiresAt: 9_999_999_999,
    generation: currentGeneration,
    identityKey: '["install-1","production",1]',
    installation: 'install-1',
    status: options?.status ?? 'ready',
  });

  const identity: LiteIdentity = Object.freeze({
    environment: 'production',
    generation: currentGeneration,
    installation: 'install-1',
  });

  const makeTicket = (): IdentityTicket =>
    Object.freeze({
      identity: Object.freeze({
        ...identity,
        generation: currentGeneration,
      }),
      realm: Object.freeze({
        processNonce: 'boot-1',
        realmId: `realm-${currentGeneration}`,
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
    identityKey: '["install-1","production",1]',
    openStorage() {
      return Promise.reject(new Error('unused-in-test'));
    },
    ownDisposable(resource) {
      return {
        dispose: async () => {
          await resource.dispose();
        },
      };
    },
    query: {} as QueryClient,
    async request(input, signal) {
      requests.push({ input, signal });
      if (options?.onRequest) {
        return options.onRequest(input, signal);
      }
      return {
        attempts: 1,
        data: { method: input.method ?? 'GET', ok: true, path: input.path },
        headers: { 'x-mock': '1' },
        requestId: 'network:1:1',
        status: HTTP_OK,
      };
    },
    resourceProtocol: 'lite-1',
    signal: controller.signal,
    transfer() {
      return Promise.reject(new Error('unused-in-test'));
    },
  };

  const session: PortableHostSession = {
    dispose: () => Promise.resolve(),
    logout: () => Promise.resolve(),
    refresh: () => Promise.resolve(),
    resources: () => resources,
    snapshot: () => snapshotState,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    requests,
    resources,
    revokeSession() {
      currentGeneration += 1;
      controller.abort();
    },
    session,
    setSnapshot(next) {
      snapshotState = Object.freeze({
        ...snapshotState,
        ...next,
      });
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

describe('createBusinessHost', () => {
  test('exposes android and ios platforms, repack-federation bundler, and secret-free identity', () => {
    const harness = createMockSessionHarness();

    const iosHost = createBusinessHost(
      createMockHostServices({ platform: 'ios', session: harness.session }),
    );
    expect(iosHost.platform).toBe('ios');
    expect(iosHost.bundler).toBe('repack-federation');
    expect(iosHost.identity).toEqual({
      authenticated: true,
      environment: 'production',
      generation: GENERATION_INITIAL,
      identityKey: '["install-1","production",1]',
    });
    expect(Object.keys(iosHost.identity)).toHaveLength(4);
    expect(Object.keys(iosHost.identity)).toEqual(
      expect.arrayContaining([
        'authenticated',
        'environment',
        'generation',
        'identityKey',
      ]),
    );
    expect('accountId' in iosHost.identity).toBe(false);
    expect('installation' in iosHost.identity).toBe(false);
    expect('expiresAt' in iosHost.identity).toBe(false);

    const androidHost = createBusinessHost(
      createMockHostServices({ platform: 'android', session: harness.session }),
    );
    expect(androidHost.platform).toBe('android');
    expect(androidHost.bundler).toBe('repack-federation');
    expect(androidHost.appInfo.platform).toBe('android');
    expect(androidHost.lifecycle).toBeDefined();
    expect(androidHost.permissions).toBeDefined();
    expect(androidHost.connectivity).toBeDefined();
  });

  test('marks identity unauthenticated when accountId is null or status is not ready', () => {
    // eslint-disable-next-line unicorn/no-null -- Session snapshot represents anonymous state with null accountId.
    const anonymous = createMockSessionHarness({ accountId: null });
    const anonymousHost = createBusinessHost(
      createMockHostServices({ session: anonymous.session }),
    );
    expect(anonymousHost.identity.authenticated).toBe(false);
    expect(anonymousHost.identity.generation).toBe(GENERATION_INITIAL);

    const blocked = createMockSessionHarness({ status: 'blocked' });
    const blockedHost = createBusinessHost(
      createMockHostServices({ session: blocked.session }),
    );
    expect(blockedHost.identity.authenticated).toBe(false);
  });

  test('routes api requests through session.resources().request and propagates realm revocation', async () => {
    const harness = createMockSessionHarness();
    const businessHost = createBusinessHost(
      createMockHostServices({ session: harness.session }),
      {
        apiOptions: {
          headers: { 'X-Client': 'playlet-mobile' },
          prefixPath: '/api/v1',
        },
      },
    );

    const getResult = await businessHost.api
      .get('/dramas', { query: { page: 1 } })
      .json<{ method: string; ok: boolean; path: string }>();
    expect(getResult).toEqual({
      method: 'GET',
      ok: true,
      path: '/api/v1/dramas',
    });
    expect(harness.requests).toHaveLength(1);
    expect(harness.requests[0]?.input).toMatchObject({
      headers: { 'X-Client': 'playlet-mobile' },
      method: 'GET',
      path: '/api/v1/dramas',
      query: { page: 1 },
      responseType: 'json',
    });

    const extended = businessHost.api.extend({ prefixPath: '/api/v2' });
    const postResponse = await extended
      .post('/bookmarks', { json: { dramaId: 'd-1' } })
      .networkResponse();
    expect(postResponse.status).toBe(HTTP_OK);
    expect(harness.requests[1]?.input).toMatchObject({
      json: { dramaId: 'd-1' },
      method: 'POST',
      path: '/api/v2/bookmarks',
    });

    const textPayload = await businessHost.api.get('/health').text();
    expect(textPayload).toContain('/api/v1/health');

    harness.revokeSession();
    await expect(businessHost.api.get('/dramas').json()).rejects.toThrow(
      'session-lite-stale',
    );
  });

  test('delegates loadModule to host-configured loader and rejects invalid or unknown modules', async () => {
    const harness = createMockSessionHarness();
    const loadSpy = jest.fn((moduleId: string) =>
      Promise.resolve({
        exports: { screen: `Component:${moduleId}` },
        identity: `${moduleId}:v1`,
        moduleId,
      }),
    );

    const businessHost = createBusinessHost(
      createMockHostServices({ session: harness.session }),
      { loadModule: loadSpy },
    );

    const loaded = await businessHost.loadModule('playlet/DramaPlayer');
    expect(loadSpy).toHaveBeenCalledWith('playlet/DramaPlayer');
    expect(loaded).toEqual({
      exports: { screen: 'Component:playlet/DramaPlayer' },
      identity: 'playlet/DramaPlayer:v1',
      moduleId: 'playlet/DramaPlayer',
    });

    await expect(businessHost.loadModule('../secret')).rejects.toThrow(
      'host-module-unknown:../secret',
    );

    const unconfiguredHost = createBusinessHost(
      createMockHostServices({ session: harness.session }),
    );
    await expect(unconfiguredHost.loadModule('playlet/Home')).rejects.toThrow(
      'host-module-unknown:playlet/Home',
    );
  });

  test('fails closed with host-session-required when session is missing', async () => {
    const loadSpy = jest.fn((moduleId: string) =>
      Promise.resolve({
        exports: {},
        moduleId,
      }),
    );
    const businessHost = createBusinessHost(
      createMockHostServices({
        session: undefined,
        sessionIdentityKey: 'pending-key',
      }),
      { loadModule: loadSpy },
    );

    expect(businessHost.identity).toEqual({
      authenticated: false,
      environment: '',
      // eslint-disable-next-line unicorn/no-null -- BusinessIdentity exposes null generation when session is missing.
      generation: null,
      identityKey: 'pending-key',
    });

    await expect(businessHost.api.get('/dramas')).rejects.toThrow(
      'host-session-required',
    );
    await expect(businessHost.api.post('/dramas').json()).rejects.toThrow(
      'host-session-required',
    );
    await expect(businessHost.api.get('/dramas').text()).rejects.toThrow(
      'host-session-required',
    );
    await expect(
      businessHost.api.extend({ prefixPath: '/v2' }).delete('/dramas/1'),
    ).rejects.toThrow('host-session-required');
    await expect(businessHost.loadModule('playlet/Home')).rejects.toThrow(
      'host-session-required',
    );
    expect(loadSpy).not.toHaveBeenCalled();
  });

  test('fails closed with host-session-disposed when session is disposed', async () => {
    const harness = createMockSessionHarness({ status: 'disposed' });
    const businessHost = createBusinessHost(
      createMockHostServices({ session: harness.session }),
      {
        modules: {
          'playlet/Home': () => ({ ready: true }),
        },
      },
    );

    await expect(businessHost.api.get('/dramas').json()).rejects.toThrow(
      'host-session-disposed',
    );
    await expect(businessHost.loadModule('playlet/Home')).rejects.toThrow(
      'host-session-disposed',
    );
  });
});

describe('useBusinessHost', () => {
  test('reads HostContext and updates identity on session transitions', () => {
    const harness = createMockSessionHarness();
    const hostServices = createMockHostServices({
      platform: 'android',
      session: harness.session,
    });

    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(HostContext.Provider, { value: hostServices }, children);

    const { result } = renderHook(() => useBusinessHost(), { wrapper });

    expect(result.current.platform).toBe('android');
    expect(result.current.bundler).toBe('repack-federation');
    expect(result.current.identity.authenticated).toBe(true);
    expect(result.current.identity.generation).toBe(GENERATION_INITIAL);

    act(() => {
      harness.setSnapshot({
        // eslint-disable-next-line unicorn/no-null -- Simulating logout transition to anonymous accountId null.
        accountId: null,
        generation: GENERATION_NEXT,
      });
    });

    expect(result.current.identity.authenticated).toBe(false);
    expect(result.current.identity.generation).toBe(GENERATION_NEXT);
  });
});
