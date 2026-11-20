import type { Sink } from '@foundation/observability';
import type { NativeDiagnosticsFiles } from '@foundation/observability/native-storage';

import { ModuleScope } from '@foundation/core';
import { DiagnosticError } from '@foundation/observability';
import { createNativeObservability } from '@foundation/observability/native-storage';
import { useEffect, useState } from 'react';
import { NativeModules, Platform, Text } from 'react-native';

import { createKyNetworkTransport } from '@/services/foundation-ky';

import fixture from './installationFixture.json';
import { createOtlpLogsSink } from './otel-sink';

export type ObservabilityDiagnosticsProps = Readonly<{
  allowInsecureHttp?: boolean;
  otlpEndpoint?: string;
  sink?: Sink;
}>;

/** Exercises native persistence and redaction. This probe does not represent a production upload. */
export default function ObservabilityDiagnostics({
  allowInsecureHttp = false,
  otlpEndpoint = undefined,
  sink = undefined,
}: ObservabilityDiagnosticsProps = {}) {
  const [status, setStatus] = useState('initializing');
  useEffect(() => {
    let active = true,
      sequence = 0;
    const publish = (value: string) => {
      if (active) setStatus(value);
    };
    const owner = new ModuleScope({
      moduleId: 'observability-lab',
      sessionId: `probe-${Date.now()}`,
    });
    let dispose: (() => Promise<void>) | undefined;
    const run = async () => {
      const hasExplicitSink = sink !== undefined || otlpEndpoint !== undefined;
      const resolvedSink: Sink =
        sink ??
        (otlpEndpoint === undefined
          ? {
              send: () => Promise.reject(new DiagnosticError('offline-probe')),
            }
          : createOtlpLogsSink({
              allowInsecureHttp,
              endpoint: otlpEndpoint,
              transport: createKyNetworkTransport(),
            }));
      const configuration =
        Platform.OS === 'android' ? fixture.android : fixture.ios;
      const service = await createNativeObservability({
        binding: NativeModules.FoundationFiles as NativeDiagnosticsFiles,
        context: {
          appId:
            Platform.OS === 'android'
              ? 'com.boilerplate'
              : 'org.reactjs.native.example.Boilerplate',
          buildId: 'diagnostic-only',
          hostVersion: '0.0.1',
          releaseId: 'internal',
          runtimeId: configuration.host.runtimeId,
        },
        id: () => `diagnostic-${Date.now()}-${++sequence}`,
        owner,
        sink: resolvedSink,
        storageOptions: {
          namespace: 'host-probe',
          onDisposeError: () => {
            publish('cleanup-failed');
          },
        },
      });
      dispose = service.dispose;
      if (!active) {
        await dispose();
        return;
      }
      const previous = service.client.snapshot().events;
      const recorded = await service.client.record({
        data: {
          durationMs: 1,
          token: 'test-only-sensitive-value',
          url: 'https://example.invalid/?token=test-only',
        },
        event: 'host.boot',
        level: 'info',
        moduleId: owner.identity.moduleId,
        sessionId: owner.identity.sessionId,
      });
      if (recorded.status !== 'accepted')
        throw new DiagnosticError('record-rejected');
      const record = service.client.diagnostics(1)[0];
      const data = record.data as { token: string; url: string };
      if (data.token !== '[REDACTED]' || data.url !== '[REDACTED]')
        throw new DiagnosticError('redaction-failed');
      const persisted = JSON.parse(
        (await service.storage.read()) ?? 'null',
      ) as { entries?: unknown[] } | null;
      if (persisted?.entries?.length !== service.client.snapshot().events)
        throw new DiagnosticError('persistence-failed');
      const upload = await service.client.flush();
      if (hasExplicitSink) {
        const outcome = upload === 'acked' ? 'flushed' : 'retained';
        publish(
          `persisted · previous:${previous} · queued:${service.client.snapshot().events} · redacted · otlp:${outcome}`,
        );
      } else {
        if (upload !== 'retained')
          throw new DiagnosticError('offline-retention-failed');
        publish(
          `persisted · previous:${previous} · queued:${service.client.snapshot().events} · redacted · offline probe:retained`,
        );
      }
    };
    void run().catch(() => {
      if (active) setStatus('failed');
    });
    return () => {
      active = false;
      owner.dispose();
      void dispose?.().catch(() => {});
    };
  }, [allowInsecureHttp, otlpEndpoint, sink]);
  return <Text>Diagnostics: {status}</Text>;
}
