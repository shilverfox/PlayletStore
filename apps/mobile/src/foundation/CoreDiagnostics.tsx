import { useEffect, useState } from 'react';
import { AppState, Platform, Text } from 'react-native';

import {
  initialize,
  ModuleScope,
} from '../../../../packages/foundation-core/src/index.ts';
import { FoundationClient } from '../../../../packages/foundation-sdk/src/index.ts';

export default function CoreDiagnostics() {
  const [status, setStatus] = useState('initializing');
  const [lifecycle, setLifecycle] = useState(AppState.currentState);
  useEffect(() => {
    const scope = new ModuleScope({
      moduleId: 'host-diagnostics',
      sessionId: `host-${Date.now()}`,
    });
    const client = new FoundationClient(scope, [
      { name: 'diagnostics.platform', protocolVersions: [1] },
    ]);
    const subscription = AppState.addEventListener('change', setLifecycle);
    scope.add(() => {
      subscription.remove();
    });
    void initialize(
      [
        {
          id: 'session',
          required: true,
          run: () => {
            if (scope.signal.aborted) throw new Error('Session closed');
          },
          timeoutMs: 1000,
        },
        {
          dependencies: ['session'],
          id: 'capability-call',
          required: true,
          run: async () => {
            await client.call(
              'diagnostics.platform',
              {},
              () => Promise.resolve(Platform.OS),
              { timeoutMs: 500 },
            );
          },
          timeoutMs: 1000,
        },
      ],
      scope,
    )
      .then((result) => {
        if (!scope.signal.aborted) setStatus(result.status);
      })
      .catch(() => {
        if (!scope.signal.aborted) setStatus('blocked');
      });
    return () => {
      scope.dispose();
    };
  }, []);
  return (
    <Text>
      SDK core: {status} · lifecycle: {lifecycle}
    </Text>
  );
}
