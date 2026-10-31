import { createNativeHostSession } from './host-session-platform-runtime.ts';
import { type HostProfile, type HostSite, validateHostSite } from './host-site';

type SessionOptions = Parameters<typeof createNativeHostSession>[0];
/** No secure control-plane writer may run before this required bootstrap. */
export async function bootstrapHostSession(options: {
  appId: string;
  bootId: string;
  createSession?: typeof createNativeHostSession;
  internalHost: boolean;
  native: SessionOptions['native'];
  operationId(): string;
  profile: HostProfile;
  signal: AbortSignal;
  site?: HostSite;
}) {
  if (options.signal.aborted) throw new Error('host-session-cancelled');
  if (options.profile !== 'business' && !options.internalHost)
    throw new Error('host-profile-not-internal');
  if (
    (options.profile === 'diagnostic-producer' ||
      options.profile === 'diagnostic-services') &&
    options.site
  )
    throw new Error('host-diagnostic-business-site-conflict');
  if (
    options.profile === 'diagnostic-producer' ||
    options.profile === 'diagnostic-services'
  )
    return { session: undefined, sessionRequired: false };
  if (options.site) validateHostSite(options.site);
  else if (options.profile === 'business')
    throw new Error('host-site-unconfigured');
  const environment = options.site?.environment ?? 'development';
  const unsupported = (): Promise<never> =>
    Promise.reject(new Error('host-session-auth-provider-required'));
  const session = await (options.createSession ?? createNativeHostSession)({
    appId: options.appId,
    authProvider: options.site?.authProvider ?? {
      refresh: unsupported,
      validate: unsupported,
    },
    baseUrl: options.site?.baseUrl ?? 'http://127.0.0.1:9200/',
    beforeRestore: options.site
      ? undefined
      : (state) => {
          if (
            options.native.session?.resourceProtocol === 3 &&
            options.native.session?.authenticationMode === 'anonymous-only'
          ) {
            if (
              state.accountId !== null ||
              state.expiresAt !== null ||
              state.phase === 'authenticated'
            )
              throw new Error('host-session-auth-provider-required');
            // The real native guest policy additionally checks retained
            // cleanup/candidate credentials before admitting any producer.
            return;
          }
          if (
            state.phase !== 'anonymous' ||
            state.accountId !== null ||
            state.cleanupPending
          )
            throw new Error('host-session-auth-provider-required');
        },
    bootId: options.bootId,
    environment,
    internalHost: options.internalHost,
    native: options.native,
    operationId: () => options.operationId(),
    signal: options.signal,
  });
  return { session, sessionRequired: true };
}
