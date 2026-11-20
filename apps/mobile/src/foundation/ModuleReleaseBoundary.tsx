import type { HostServices } from './HostContext';
import type {
  ReleaseHostController,
  ReleaseHostControllerOptions,
  ReleaseHostSnapshot,
} from '@foundation/release-runtime/host-controller';
import type { ComponentType, ReactNode } from 'react';

import { createReleaseHostController } from '@foundation/release-runtime/host-controller';
import { useEffect, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { Text, View } from 'react-native';

import { useHostServices } from './HostContext';
import PolicyRemoteFrame from './PolicyRemoteFrame';

export type PrepareReleaseHost = (
  host: HostServices,
  signal: AbortSignal,
) => Promise<ReleaseHostControllerOptions<ReleaseRemoteComponent>>;
export type ReleaseRemoteComponent = ComponentType<ReleaseRemoteProps>;
export type ReleaseRemoteProps = {
  onFoundationReady?: (identity: string) => void;
};

type Consumer = {
  controller: ReleaseHostController<ReleaseRemoteComponent>;
  options: ReleaseHostControllerOptions<ReleaseRemoteComponent>;
  snapshot: ReleaseHostSnapshot<ReleaseRemoteComponent>;
};

/** Thin renderer. All release transactions live in the public controller.
 * Its owning identity also owns pending preparation and physical disposal. */
export default function ModuleReleaseBoundary({
  children,
  diagnostics = false,
  prepare,
}: {
  readonly children: ReactNode;
  readonly diagnostics?: boolean;
  readonly prepare: PrepareReleaseHost;
}) {
  const host = useHostServices();
  const [consumer, setConsumer] = useState<Consumer>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    let alive = true;
    let controller: Consumer['controller'] | undefined;
    let remove: (() => void) | undefined;
    let prepared: Consumer['options'] | undefined;
    let disposal: Promise<void> | undefined;
    // Install a pending lifetime before any asynchronous port factory can run.
    let releasePreparation!: () => void;
    const preparationSettled = new Promise<void>((resolve) => {
      releasePreparation = resolve;
    });
    const dispose = () => {
      disposal ??= (async () => {
        abort.abort();
        await preparationSettled;
        if (controller) await controller.dispose();
        else if (prepared) await prepared.ports.network.dispose();
      })();
      return disposal;
    };
    let owned: { dispose(): Promise<void> } | undefined;
    try {
      const resources = host.session?.resources();
      if (resources) owned = resources.ownDisposable({ dispose });
    } catch {
      alive = false;
      setConsumer(undefined);
      setFailed(true);
      releasePreparation();
      return;
    }
    setConsumer(undefined);
    setFailed(false);
    void (async () => {
      const isAlive = () => alive && !abort.signal.aborted;
      try {
        prepared = await prepare(host, abort.signal);
        if (abort.signal.aborted) return;
        controller = createReleaseHostController(prepared);
        const activeController = controller;
        const options = prepared;
        const publish = (snapshot: Consumer['snapshot']) => {
          if (isAlive())
            setConsumer({ controller: activeController, options, snapshot });
        };
        remove = controller.subscribe(publish);
        publish(controller.snapshot());
        // start owns its pending IO; don't make construction await a remote load.
        void controller.start().catch(() => {
          if (isAlive()) setFailed(true);
        });
      } catch {
        if (isAlive()) setFailed(true);
        // A constructed port must be physically drained even if validation fails.
        void dispose().catch(() => {});
      } finally {
        releasePreparation();
      }
    })();
    return () => {
      alive = false;
      remove?.();
      void (owned?.dispose() ?? dispose()).catch(() => {
        // An owned V3 failure remains registered and cannot certify retirement.
      });
    };
  }, [host, prepare]);

  if (consumer?.snapshot.status === 'disabled') return children;
  const state = consumer?.snapshot;
  const lease = state?.lease;
  if (
    consumer &&
    lease &&
    state.views.length > 0 &&
    consumer.controller.canRender()
  ) {
    const current = consumer;
    const invalidate = () => {
      void current.controller.dispose().catch(() => {});
    };
    return (
      <View>
        {diagnostics ? <Text>{state.message}</Text> : undefined}
        {state.views.map(({ Component, handleReady, moduleId }) => (
          <ErrorBoundary
            fallback={<Text accessibilityRole="alert">Module unavailable</Text>}
            key={moduleId}
            onError={(error) => {
              void current.controller.fail(error).catch(() => {});
            }}
          >
            <PolicyRemoteFrame
              Component={Component}
              gate={current.options.ports.configuration.policy}
              lease={lease}
              onFoundationReady={(identity) => {
                void handleReady(identity).catch(() => {});
              }}
              onInvalidated={invalidate}
            />
          </ErrorBoundary>
        ))}
      </View>
    );
  }
  if (
    failed ||
    state?.status === 'failed' ||
    state?.status === 'blocked' ||
    state?.status === 'disposed'
  )
    return (
      <Text accessibilityRole="alert">
        {diagnostics
          ? (state?.message ?? 'release-initialization-failed')
          : 'Modules unavailable'}
      </Text>
    );
  return (
    <Text>
      {diagnostics
        ? (state?.message ?? 'release-initializing')
        : 'Preparing modules'}
    </Text>
  );
}
