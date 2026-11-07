import type { NativeHostSession } from './host-session-platform-runtime';
import type { ReactNode } from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

/** Production uses exactly the active Session resource. Diagnostics have an
 * isolated, explicitly non-business cache which is cleared on unmount. */
export default function HostQueryProvider({
  children,
  session = undefined,
}: {
  readonly children: ReactNode;
  readonly session?: NativeHostSession;
}) {
  const diagnosticQuery = useMemo(
    () =>
      new QueryClient({
        defaultOptions: {
          mutations: { retry: false },
          queries: { retry: false },
        },
      }),
    [],
  );
  useEffect(
    () => () => {
      void diagnosticQuery.cancelQueries();
      diagnosticQuery.clear();
    },
    [diagnosticQuery],
  );
  const resource =
    session?.resourceProtocol === 2
      ? session.legacyResources()
      : session?.resources();
  return (
    <QueryClientProvider client={resource?.query ?? diagnosticQuery}>
      {children}
    </QueryClientProvider>
  );
}
