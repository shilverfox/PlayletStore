import { useEffect, useState } from 'react';
import { Text } from 'react-native';

import { validateEnvironmentConfig } from '../../../../packages/foundation-environment/src/index.ts';
import {
  createFetchTransport,
  createNetworkClient,
  NetworkError,
} from '../../../../packages/foundation-network/src/index.ts';

const config = validateEnvironmentConfig(
  {
    endpoints: { diagnostic: 'http://localhost:9200' },
    environmentId: 'development',
  },
  {
    allowed: { development: { diagnostic: 'http://localhost:9200' } },
    mode: 'internal',
    releaseEnvironmentId: 'production',
  },
);
export default function NetworkDiagnostics() {
  const [status, setStatus] = useState('loading');
  const [timeoutProbe, setTimeoutProbe] = useState('loading');
  useEffect(() => {
    let active = true;
    const sessionId = `network-${Date.now()}`;
    const client = createNetworkClient({
      allowInsecureHttp: true,
      context: () => ({
        baseUrl: config.endpoints.diagnostic,
        environmentId: config.environmentId,
        moduleId: 'host-diagnostics',
        sessionId,
      }),
      transport: createFetchTransport(),
    });
    const task = client.request<{ service: string; status: string }>(
      { auth: false, path: '/health' },
      { timeoutMs: 3000 },
    );
    void task.promise
      .then((result) => {
        if (active)
          setStatus(
            result.data.service === 'foundation-diagnostic' &&
              result.data.status === 'ok'
              ? 'ok'
              : 'invalid-response',
          );
      })
      .catch(() => {
        if (active) setStatus('unavailable');
      });
    const probe = client.request(
      { auth: false, path: '/slow' },
      { timeoutMs: 200 },
    );
    void probe.promise
      .then(() => {
        if (active) setTimeoutProbe('unexpected-success');
      })
      .catch((error: unknown) => {
        if (active)
          setTimeoutProbe(
            error instanceof NetworkError ? error.code : 'unexpected-error',
          );
      });
    return () => {
      active = false;
      client.dispose();
    };
  }, []);
  return (
    <Text>
      Network: {status} · timeout probe: {timeoutProbe} · environment:{' '}
      {config.environmentId}
    </Text>
  );
}
