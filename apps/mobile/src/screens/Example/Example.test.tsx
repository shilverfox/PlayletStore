import type {
  PortableHostResources,
  PortableHostSession,
} from '@/foundation/host-session-port';
import type { HostServices } from '@/foundation/HostContext';
import type { AppInfo } from '@foundation/environment';
import type { IdentityTicket, LiteIdentity } from '@foundation/session/lite';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';
import { createMMKV, MMKV } from 'react-native-mmkv';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SupportedLanguages } from '@/hooks/language/schema';
import { ThemeProvider } from '@/theme';
import i18n from '@/translations';

import { HostContext } from '@/foundation/HostContext';

import Example from './Example';

const HTTP_OK = 200;
const noopUnsubscribe = () => {};

function createMockHostServices(queryClient: QueryClient): HostServices {
  const controller = new AbortController();
  const identity: LiteIdentity = Object.freeze({
    environment: 'development',
    generation: 1,
    installation: 'install-example',
  });
  const ticket: IdentityTicket = Object.freeze({
    identity,
    realm: Object.freeze({
      processNonce: 'boot-example',
      realmId: 'realm-example-1',
    }),
  });
  const identityKey = '["install-example","development",1]';

  const resources: PortableHostResources = {
    assertCurrent(currentTicket) {
      if (
        controller.signal.aborted ||
        currentTicket.identity.generation !== identity.generation
      ) {
        throw new Error('session-lite-stale');
      }
    },
    capture() {
      return ticket;
    },
    identity,
    identityKey,
    openStorage: () => Promise.reject(new Error('unused-in-test')),
    ownDisposable: (resource) => ({
      dispose: async () => {
        await resource.dispose();
      },
    }),
    query: queryClient,
    request: (input) =>
      Promise.resolve({
        attempts: 1,
        data: { id: 1, name: `mock-${input.path}` },
        headers: {},
        requestId: 'example-req-1',
        status: HTTP_OK,
      }),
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
      accountId: 'example-account',
      environment: identity.environment,
      expiresAt: 0,
      generation: identity.generation,
      identityKey,
      installation: identity.installation,
      status: 'ready',
    }),
    subscribe: () => noopUnsubscribe,
  };

  return {
    appInfo: {} as AppInfo,
    connectivity: {} as HostServices['connectivity'],
    installationId: identity.installation,
    lifecycle: {} as HostServices['lifecycle'],
    permissions: {} as HostServices['permissions'],
    profile: 'development' as HostServices['profile'],
    session,
    sessionIdentityKey: identityKey,
    sessionRequired: true,
    upgradeRequired: false,
  };
}

describe('Example screen should render correctly', () => {
  let storage: MMKV;
  const queryClient = new QueryClient({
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
  const hostServices = createMockHostServices(queryClient);

  beforeAll(() => {
    storage = createMMKV();
  });

  test('the user change the language', () => {
    const component = (
      <SafeAreaProvider>
        <ThemeProvider storage={storage}>
          <I18nextProvider i18n={i18n}>
            <HostContext.Provider value={hostServices}>
              <QueryClientProvider client={queryClient}>
                <Example />
              </QueryClientProvider>
            </HostContext.Provider>
          </I18nextProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    );

    render(component);

    expect(i18n.language).toBe(SupportedLanguages.FR_FR);

    const button = screen.getByTestId('change-language-button');
    expect(button).toBeDefined();
    fireEvent.press(button);

    expect(i18n.language).toBe(SupportedLanguages.EN_EN);
  });

  test('the user change the theme', () => {
    const component = (
      <SafeAreaProvider>
        <ThemeProvider storage={storage}>
          <I18nextProvider i18n={i18n}>
            <HostContext.Provider value={hostServices}>
              <QueryClientProvider client={queryClient}>
                <Example />
              </QueryClientProvider>
            </HostContext.Provider>
          </I18nextProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    );

    render(component);

    expect(storage.getString('theme')).toBe('default');

    const button = screen.getByTestId('change-theme-button');
    expect(button).toBeDefined();
    fireEvent.press(button);

    expect(storage.getString('theme')).toBe('dark');
  });
});
