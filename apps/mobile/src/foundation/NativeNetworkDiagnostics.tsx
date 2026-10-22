import type { NativeNetworkBinding } from '../../../../packages/foundation-native-network/src/index.ts';

import { useEffect, useState } from 'react';
import { NativeModules, Text } from 'react-native';

import { createNativeNetworkTransport } from '../../../../packages/foundation-native-network/src/index.ts';
import {
  createNetworkClient,
  NetworkError,
} from '../../../../packages/foundation-network/src/index.ts';
const TIMEOUT_MS = 200;
const REQUEST_MS = 3000;
export default function NativeNetworkDiagnostics() {
  const [status, setStatus] = useState('loading');
  const [timeoutStatus, setTimeoutStatus] = useState('loading');
  const [redirect, setRedirect] = useState('loading');
  const [limit, setLimit] = useState('loading');
  useEffect(() => {
    let active = true;
    const disposables: (() => void)[] = [];
    const owner = {
      moduleId: 'host-native-diagnostics',
      sessionId: `native-${Date.now()}`,
    };
    const binding: unknown = NativeModules.FoundationNetwork;
    try {
      const transport = createNativeNetworkTransport(
        binding as NativeNetworkBinding,
        { maxResponseBytes: 64, owner: () => owner },
      );
      const client = createNetworkClient({
        allowInsecureHttp: true,
        context: () => ({
          baseUrl: 'http://localhost:9200',
          environmentId: 'development',
          ...owner,
        }),
        transport,
      });
      void client
        .request<{ status: string }>({ auth: false, path: '/health' })
        .promise.then((response) => {
          if (active)
            setStatus(response.data.status === 'ok' ? 'ok' : 'invalid');
        })
        .catch(() => {
          if (active) setStatus('unavailable');
        });
      const probe = (
        path: string,
        timeoutMs: number,
        update: (value: string) => void,
      ) => {
        void client
          .request({ auth: false, path }, { timeoutMs })
          .promise.then(() => {
            if (active) update('unexpected-success');
          })
          .catch((error: unknown) => {
            if (active)
              update(
                error instanceof NetworkError
                  ? `${error.code}${error.status ? `:${error.status}` : ''}`
                  : 'unexpected-error',
              );
          });
      };
      probe('/slow', TIMEOUT_MS, setTimeoutStatus);
      probe('/redirect', REQUEST_MS, setRedirect);
      probe('/large', REQUEST_MS, setLimit);
      disposables.push(() => {
        client.dispose();
        void transport.dispose();
      });
    } catch {
      void Promise.resolve().then(() => {
        if (active) setStatus('binding-unavailable');
      });
    }
    return () => {
      active = false;
      for (const dispose of disposables) dispose();
    };
  }, []);
  return (
    <Text>
      Native network: {status} · timeout: {timeoutStatus} · redirect: {redirect}{' '}
      · limit: {limit}
    </Text>
  );
}
