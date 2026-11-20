import type { User } from './schema';
import type { BusinessKyClient } from '@/services/foundation-ky';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useContext, useEffect, useMemo, useRef } from 'react';

import { HostContext } from '@/foundation/HostContext';
import { createBusinessKyClient } from '@/services/foundation-ky';

import { createUserServices } from './userService';

const enum UserQueryKey {
  fetchOne = 'fetchOneUser',
}

export type UseUserOptions = Readonly<{
  client?: BusinessKyClient;
}>;

const NO_SESSION_ERROR = 'host-session-required';

/**
 * Provides user domain query hooks strictly bound to `HostContext` Session resources
 * (or an explicitly injected `BusinessKyClient`). Fails closed when no session is active.
 */
export const useUser = (options?: UseUserOptions) => {
  const queryClient = useQueryClient();
  const host = useContext(HostContext);
  const explicitClient = options?.client;
  const session = host?.session;
  const sessionIdentityKey = host?.sessionIdentityKey;

  const resolved = useMemo((): Readonly<{
    client?: BusinessKyClient;
    error?: Error;
    scopeKey: string;
  }> => {
    if (explicitClient) {
      return {
        client: explicitClient,
        scopeKey: sessionIdentityKey ?? 'explicit-client',
      };
    }
    if (!session) {
      return {
        error: new Error(NO_SESSION_ERROR),
        scopeKey: 'no-session',
      };
    }
    try {
      const resources = session.resources();
      return {
        client: createBusinessKyClient(resources),
        scopeKey: sessionIdentityKey ?? resources.identityKey,
      };
    } catch (error: unknown) {
      return {
        error: error instanceof Error ? error : new Error(NO_SESSION_ERROR),
        scopeKey: sessionIdentityKey ?? 'stale-session',
      };
    }
  }, [explicitClient, session, sessionIdentityKey]);

  const userServices = useMemo(
    () => (resolved.client ? createUserServices(resolved.client) : undefined),
    [resolved.client],
  );

  const previousScopeReference = useRef(resolved.scopeKey);
  useEffect(() => {
    const previousScope = previousScopeReference.current;
    if (previousScope !== resolved.scopeKey) {
      previousScopeReference.current = resolved.scopeKey;
      void queryClient.cancelQueries({
        queryKey: [UserQueryKey.fetchOne, previousScope],
      });
    }
  }, [queryClient, resolved.scopeKey]);

  const useFetchOneQuery = (currentId: User['id']) =>
    useQuery({
      enabled: currentId >= 0,
      queryFn: async ({ signal }) => {
        if (!userServices) {
          throw resolved.error ?? new Error(NO_SESSION_ERROR);
        }
        return userServices.fetchOne(currentId, { signal });
      },
      queryKey: [UserQueryKey.fetchOne, resolved.scopeKey, currentId],
    });

  const invalidateQuery = (queryKeys: UserQueryKey[]) =>
    queryClient.invalidateQueries({
      queryKey: queryKeys,
    });

  return {
    invalidateQuery,
    useFetchOneQuery,
  };
};
