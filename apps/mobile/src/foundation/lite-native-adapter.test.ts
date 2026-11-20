import type {
  NativeSessionLiteCore,
  NativeSessionLiteFilesFallback,
  NativeSessionLiteNetworkFallback,
  NativeSessionLiteRaw,
} from './lite-native-adapter';
import type {
  IdentityTicket,
  LiteNetworkResult,
  Realm,
} from '@foundation/session/lite';

import { describe, expect, jest, test } from '@jest/globals';

import {
  composeNativeSessionLite,
  resolveLiteControlBinding,
  resolveLiteNetworkOrigin,
} from './lite-native-adapter';

const HTTP_OK = 200;
const MAX_RESPONSE_BYTES = 4096;
const RESPONSE_BYTES = 11;

const TEST_REALM: Realm = Object.freeze({
  processNonce: 'boot-nonce-1',
  realmId: 'realm-1',
});

const TEST_TICKET: IdentityTicket = Object.freeze({
  identity: Object.freeze({
    environment: 'development',
    generation: 1,
    installation: 'install-1',
  }),
  realm: TEST_REALM,
});

const OK_NETWORK_RESULT: LiteNetworkResult = Object.freeze({
  body: '{"ok":true}',
  bytes: RESPONSE_BYTES,
  // eslint-disable-next-line unicorn/no-null -- NativeSessionLite protocol uses null when no download handle is returned.
  handle: null,
  headers: { 'content-type': 'application/json' },
  status: HTTP_OK,
});

function createCoreStub(): NativeSessionLiteCore {
  return {
    closeRealm: jest.fn(() => Promise.resolve(true)),
    createRealm: jest.fn(() => Promise.resolve(TEST_REALM)),
    getCapabilities: jest.fn(() => Promise.resolve({ protocol: 4 })),
    getSnapshot: jest.fn(() => Promise.resolve({ status: 'ready' })),
    login: jest.fn(() => Promise.resolve({ status: 'ready' })),
    logout: jest.fn(() => Promise.resolve({ status: 'ready' })),
    open: jest.fn(() => Promise.resolve({ status: 'ready' })),
    refresh: jest.fn(() => Promise.resolve({ status: 'ready' })),
    switchEnvironment: jest.fn(() => Promise.resolve({ status: 'ready' })),
  };
}

function createUnifiedRawStub(): NativeSessionLiteRaw {
  return {
    ...createCoreStub(),
    cancelNetworkRequest: jest.fn(() => Promise.resolve(true)),
    compareAndSetScoped: jest.fn(() => Promise.resolve(true)),
    networkOrigin: 'https://api.playletstore.example',
    networkRequest: jest.fn(() => Promise.resolve(OK_NETWORK_RESULT)),
    readScoped: jest.fn(() => Promise.resolve({ data: '{"v":1}', version: 1 })),
    storageGet: jest.fn(() => Promise.resolve('unified-value')),
    storageSet: jest.fn(() => Promise.resolve(true)),
  };
}

describe('composeNativeSessionLite', () => {
  test('uses unified Protocol 4 methods directly on raw without FoundationFiles or FoundationNetwork fallbacks', async () => {
    const raw = createUnifiedRawStub();
    const unsubscribe = jest.fn();
    const subscribe = jest.fn((_listener: (snapshot: unknown) => void) => {
      void _listener;
      return unsubscribe;
    });

    const composed = composeNativeSessionLite({
      raw,
      subscribe,
    });

    await expect(
      composed.storageGet({ key: 'token', realm: TEST_REALM }),
    ).resolves.toBe('unified-value');
    await expect(
      composed.storageSet({ key: 'token', realm: TEST_REALM, value: 'next' }),
    ).resolves.toBe(true);
    await expect(
      composed.readScoped?.({ moduleId: 'feed', realm: TEST_REALM }),
    ).resolves.toEqual({ data: '{"v":1}', version: 1 });
    await expect(
      composed.compareAndSetScoped?.({
        data: '{"v":2}',
        moduleId: 'feed',
        realm: TEST_REALM,
        version: 1,
      }),
    ).resolves.toBe(true);
    await expect(
      composed.networkRequest({
        authenticated: true,
        // eslint-disable-next-line unicorn/no-null -- NativeSessionLite protocol uses null for empty request body.
        body: null,
        download: false,
        method: 'GET',
        realm: TEST_REALM,
        requestId: 'req-1',
        url: 'https://api.playletstore.example/users/1',
      }),
    ).resolves.toEqual(OK_NETWORK_RESULT);
    await expect(
      composed.cancelNetworkRequest?.({
        realm: TEST_REALM,
        requestId: 'req-1',
      }),
    ).resolves.toBe(true);

    const listener = jest.fn();
    const dispose = composed.subscribe?.(listener);
    expect(subscribe).toHaveBeenCalledWith(listener);
    dispose?.();
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    expect(raw.storageGet).toHaveBeenCalledTimes(1);
    expect(raw.storageSet).toHaveBeenCalledTimes(1);
    expect(raw.readScoped).toHaveBeenCalledTimes(1);
    expect(raw.compareAndSetScoped).toHaveBeenCalledTimes(1);
    expect(raw.networkRequest).toHaveBeenCalledTimes(1);
    expect(raw.cancelNetworkRequest).toHaveBeenCalledTimes(1);
  });

  test('delegates storage and network methods to Android split FoundationFiles and FoundationNetwork fallbacks', async () => {
    const raw: NativeSessionLiteRaw = {
      ...createCoreStub(),
      networkOrigin: 'https://api.playletstore.example',
    };
    const files: Required<NativeSessionLiteFilesFallback> = {
      compareAndSetScoped: jest.fn(() => Promise.resolve(true)),
      readScoped: jest.fn(() =>
        Promise.resolve({ data: '{"split":true}', version: 2 }),
      ),
      storageGet: jest.fn(() => Promise.resolve('split-value')),
      storageSet: jest.fn(() => Promise.resolve(true)),
    };
    const network: Required<NativeSessionLiteNetworkFallback> = {
      cancel: jest.fn(() => Promise.resolve(true)),
      request: jest.fn(() => Promise.resolve(OK_NETWORK_RESULT)),
    };

    const composed = composeNativeSessionLite({
      files,
      network,
      raw,
    });

    await expect(
      composed.storageGet({ key: 'k', realm: TEST_REALM }),
    ).resolves.toBe('split-value');
    await expect(
      composed.storageSet({ key: 'k', realm: TEST_REALM, value: 'v' }),
    ).resolves.toBe(true);
    await expect(
      composed.readScoped?.({ moduleId: 'catalog', realm: TEST_REALM }),
    ).resolves.toEqual({ data: '{"split":true}', version: 2 });
    await expect(
      composed.compareAndSetScoped?.({
        data: '{"split":false}',
        moduleId: 'catalog',
        realm: TEST_REALM,
        version: 2,
      }),
    ).resolves.toBe(true);
    await expect(
      composed.networkRequest({
        authenticated: false,
        // eslint-disable-next-line unicorn/no-null -- NativeSessionLite protocol uses null for empty request body.
        body: null,
        download: false,
        method: 'GET',
        realm: TEST_REALM,
        requestId: 'req-split',
        url: 'https://api.playletstore.example/public',
      }),
    ).resolves.toEqual(OK_NETWORK_RESULT);
    await expect(
      composed.cancelNetworkRequest?.({
        realm: TEST_REALM,
        requestId: 'req-split',
      }),
    ).resolves.toBe(true);

    expect(files.storageGet).toHaveBeenCalledTimes(1);
    expect(files.storageSet).toHaveBeenCalledTimes(1);
    expect(files.readScoped).toHaveBeenCalledTimes(1);
    expect(files.compareAndSetScoped).toHaveBeenCalledTimes(1);
    expect(network.request).toHaveBeenCalledTimes(1);
    expect(network.cancel).toHaveBeenCalledTimes(1);
  });

  test('fails closed with lite-native-binding-missing:<method> when a required method is absent from both raw and fallbacks', () => {
    const withoutStorage = createUnifiedRawStub();
    delete withoutStorage.storageGet;

    expect(() => composeNativeSessionLite({ raw: withoutStorage })).toThrow(
      'lite-native-binding-missing:storageGet',
    );

    const withoutNetwork = createUnifiedRawStub();
    delete withoutNetwork.networkRequest;

    expect(() => composeNativeSessionLite({ raw: withoutNetwork })).toThrow(
      'lite-native-binding-missing:networkRequest',
    );

    const withoutCancel = createUnifiedRawStub();
    delete withoutCancel.cancelNetworkRequest;

    expect(() => composeNativeSessionLite({ raw: withoutCancel })).toThrow(
      'lite-native-binding-missing:cancelNetworkRequest',
    );

    const withoutCore = createUnifiedRawStub();
    delete withoutCore.open;

    expect(() => composeNativeSessionLite({ raw: withoutCore })).toThrow(
      'lite-native-binding-missing:open',
    );

    expect(() => composeNativeSessionLite({ raw: undefined })).toThrow(
      'lite-native-binding-missing:',
    );
  });
});

describe('resolveLiteNetworkOrigin', () => {
  test('accepts strict HTTPS origin and optional same-origin siteBaseUrl', () => {
    expect(
      resolveLiteNetworkOrigin('https://api.playletstore.example'),
    ).toEqual({
      baseUrl: 'https://api.playletstore.example/',
      nativeOrigin: 'https://api.playletstore.example/',
    });

    expect(
      resolveLiteNetworkOrigin(
        'https://api.playletstore.example:8443/',
        'https://api.playletstore.example:8443/v1/',
      ),
    ).toEqual({
      baseUrl: 'https://api.playletstore.example:8443/v1/',
      nativeOrigin: 'https://api.playletstore.example:8443/',
    });
  });

  test('rejects insecure HTTP, path, query, hash, userinfo, and malformed nativeOrigin', () => {
    const invalidOrigins: readonly unknown[] = [
      'http://api.playletstore.example',
      'https://api.playletstore.example/v1',
      'https://api.playletstore.example/?debug=1',
      'https://api.playletstore.example/?',
      'https://api.playletstore.example/#section',
      'https://api.playletstore.example/#',
      'https://user:pass@api.playletstore.example',
      'https://user@api.playletstore.example',
      'not-a-url',
      '',
      undefined,
    ];

    for (const invalidOrigin of invalidOrigins) {
      expect(() => resolveLiteNetworkOrigin(invalidOrigin)).toThrow(
        'lite-native-origin-configuration',
      );
    }
  });

  test('rejects siteBaseUrl whose origin mismatches nativeOrigin', () => {
    expect(() =>
      resolveLiteNetworkOrigin(
        'https://api.playletstore.example',
        'https://other.playletstore.example/v1',
      ),
    ).toThrow('lite-native-origin-configuration-mismatch');

    expect(() =>
      resolveLiteNetworkOrigin(
        'https://api.playletstore.example',
        'https://api.playletstore.example:9443/v1',
      ),
    ).toThrow('lite-native-origin-configuration-mismatch');

    expect(() =>
      resolveLiteNetworkOrigin(
        'https://api.playletstore.example',
        'not-a-valid-site-url',
      ),
    ).toThrow('lite-native-origin-configuration-mismatch');
  });
});

describe('resolveLiteControlBinding', () => {
  test('returns undefined when controlRequest is absent on unified Protocol 4 host', () => {
    const raw = createUnifiedRawStub();

    expect(resolveLiteControlBinding(raw)).toBeUndefined();
    expect(resolveLiteControlBinding(undefined)).toBeUndefined();
  });

  test('returns NativeLiteControlBinding using raw.cancelNetworkRequest when present', async () => {
    const controlRequest = jest.fn(() =>
      Promise.resolve({ bodyText: '{}', headers: {}, status: HTTP_OK }),
    );
    const raw: NativeSessionLiteRaw = {
      ...createUnifiedRawStub(),
      controlRequest,
    };

    const binding = resolveLiteControlBinding(raw);
    expect(binding).toBeDefined();

    await binding?.controlRequest({
      // eslint-disable-next-line unicorn/no-null -- Native controlRequest protocol uses null for empty body.
      body: null,
      headers: {},
      maxResponseBytes: MAX_RESPONSE_BYTES,
      method: 'GET',
      moduleId: 'host-configuration',
      requestId: 'ctrl-1',
      ticket: TEST_TICKET,
      url: 'https://config.playletstore.example/v1',
    });
    await binding?.cancelNetworkRequest({
      realm: TEST_REALM,
      requestId: 'ctrl-1',
    });

    expect(controlRequest).toHaveBeenCalledTimes(1);
    expect(raw.cancelNetworkRequest).toHaveBeenCalledTimes(1);
  });

  test('falls back to FoundationNetwork.cancel on Android split layout and fails closed if cancel is absent', async () => {
    const controlRequest = jest.fn(() =>
      Promise.resolve({ bodyText: '{}', headers: {}, status: HTTP_OK }),
    );
    const raw: NativeSessionLiteRaw = {
      ...createCoreStub(),
      controlRequest,
    };
    const cancel = jest.fn((_input: { realm: Realm; requestId: string }) => {
      void _input;
      return Promise.resolve(true);
    });

    const binding = resolveLiteControlBinding(raw, { cancel });
    expect(binding).toBeDefined();

    await binding?.cancelNetworkRequest({
      realm: TEST_REALM,
      requestId: 'ctrl-android',
    });
    expect(cancel).toHaveBeenCalledWith({
      realm: TEST_REALM,
      requestId: 'ctrl-android',
    });

    expect(() => resolveLiteControlBinding(raw)).toThrow(
      'lite-native-binding-missing:cancelNetworkRequest',
    );
  });
});
