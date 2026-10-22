/** Two 60s Host polls of headroom; signed policy expiry remains authoritative. */
export const HOST_CREDENTIAL_RENEW_BEFORE_MS = 120_000;

type HostCredential = Readonly<{
  audienceId: string;
  expiresAt: number;
  token: string;
}>;

/** One bounded provisioning attempt per request, including credentials with a
 * lifetime shorter than the renewal margin. Provider/schema validation stays at
 * the site boundary. An unsuccessful renewal never extends signed policy TTL. */
export function createHostCredentialCache(options: {
  audienceId: string;
  load: (signal: AbortSignal) => Promise<HostCredential>;
  scopeError: string;
}) {
  let credential: HostCredential | undefined;
  let disposed = false;
  const check = (signal: AbortSignal) => {
    if (disposed || signal.aborted)
      throw new Error('host-credential-cancelled');
  };
  return Object.freeze({
    dispose: () => {
      disposed = true;
      credential = undefined;
    },
    async get(signal: AbortSignal): Promise<string> {
      check(signal);
      if (
        !credential ||
        credential.expiresAt - Date.now() <= HOST_CREDENTIAL_RENEW_BEFORE_MS
      ) {
        const next = await options.load(signal);
        check(signal);
        if (
          next.audienceId !== options.audienceId ||
          !Number.isSafeInteger(next.expiresAt) ||
          next.expiresAt <= Date.now()
        )
          throw new Error(options.scopeError);
        credential = Object.freeze({ ...next });
      }
      check(signal);
      if (credential.expiresAt <= Date.now())
        throw new Error(options.scopeError);
      return credential.token;
    },
  });
}
