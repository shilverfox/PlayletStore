import type { OtlpExportLogsServiceRequest } from './otel-sink';
import type { NetworkTransport, TransportRequest } from '@foundation/network';
import type { Batch, Context, Storage } from '@foundation/observability';

import { NetworkError } from '@foundation/network';
import { DiagnosticError, Observability } from '@foundation/observability';
import { describe, expect, jest, test } from '@jest/globals';

import { createKyNetworkTransport } from '@/services/foundation-ky';

import { createOtlpLogsSink } from './otel-sink';

const HTTP_OK = 200;
const HTTP_SERVICE_UNAVAILABLE = 503;

const SEVERITY_DEBUG = 5;
const SEVERITY_INFO = 9;
const SEVERITY_WARN = 13;
const SEVERITY_ERROR = 17;
const SEVERITY_CRITICAL = 21;

const BASE_TIME_MS = 1_763_610_337_123;
const SAMPLE_DURATION_MS = 42;
const SAMPLE_RATIO = 0.75;
const SAMPLE_LINE = 12;
const SAMPLE_COLUMN = 8;
const SHA256_HEX_LENGTH = 64;

const BASE_CONTEXT: Context = {
  appId: 'com.playlet.mobile',
  buildId: 'build-42',
  hostVersion: '1.2.3',
  releaseId: 'release-9',
  runtimeId: 'runtime-1',
};

function createInMemoryStorage(): {
  snapshot: () => string | undefined;
} & Storage {
  let raw: string | undefined;
  return {
    read() {
      // eslint-disable-next-line unicorn/no-null -- Storage contract returns null when empty.
      return Promise.resolve(raw ?? null);
    },
    snapshot() {
      return raw;
    },
    writeAtomic(value: string) {
      raw = value;
      return Promise.resolve();
    },
  };
}

function createJsonResponse(
  body: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response {
  return Response.json(body, {
    headers,
    status,
  });
}

function expectDiagnosticCode(action: () => unknown, code: string): void {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(DiagnosticError);
  expect((caught as DiagnosticError).code).toBe(code);
}

describe('createOtlpLogsSink', () => {
  test('serializes Batch into OTLP/HTTP JSON ExportLogsServiceRequest v1 with severities, nanos, diagnostics, and [REDACTED] values', async () => {
    const capturedRequests: TransportRequest[] = [];
    const transport: NetworkTransport = (request) => {
      capturedRequests.push(request);
      return Promise.resolve({
        bodyText: '{}',
        headers: { 'x-otlp-ack': 'batch-1' },
        status: HTTP_OK,
      });
    };

    const sink = createOtlpLogsSink({
      endpoint: 'https://otel.playlet.example/v1/logs',
      headers: {
        'X-Otlp-Tenant': 'tenant-mobile',
      },
      transport,
    });

    const batch: Batch = {
      entries: [
        {
          ...BASE_CONTEXT,
          data: {
            duration: SAMPLE_DURATION_MS,
            nested: { accessToken: '[REDACTED]', flags: [true, SAMPLE_RATIO] },
            url: '[REDACTED]',
          },
          diagnostic: {
            kind: 'performance',
            metric: 'startup.ttfb',
            unit: 'ms',
            value: SAMPLE_DURATION_MS,
          },
          event: 'network.request.completed',
          id: 'entry-1',
          level: 'debug',
          moduleId: 'player',
          requestId: 'req-1',
          sessionId: 'sess-1',
          time: BASE_TIME_MS,
        },
        {
          ...BASE_CONTEXT,
          data: undefined,
          event: 'session.established',
          id: 'entry-2',
          level: 'info',
          time: BASE_TIME_MS + 1,
        },
        {
          ...BASE_CONTEXT,
          data: undefined,
          event: 'cache.pressure',
          id: 'entry-3',
          level: 'warn',
          time: BASE_TIME_MS + 2,
        },
        {
          ...BASE_CONTEXT,
          data: undefined,
          diagnostic: {
            buildId: 'build-42',
            errorCode: 'E_BUNDLE',
            frames: [
              {
                assetId: 'main.jsbundle',
                bundleSha256: 'a'.repeat(SHA256_HEX_LENGTH),
                column: SAMPLE_COLUMN,
                line: SAMPLE_LINE,
              },
            ],
            kind: 'js-crash',
            moduleId: 'player',
            platform: 'ios',
          },
          event: 'module.render.failed',
          id: 'entry-4',
          level: 'error',
          moduleId: 'player',
          time: BASE_TIME_MS + 3,
        },
        {
          ...BASE_CONTEXT,
          data: undefined,
          event: 'host.boot.panic',
          id: 'entry-5',
          level: 'critical',
          time: BASE_TIME_MS + 4,
        },
      ],
      id: 'batch-1',
      schemaVersion: 1,
    };

    const controller = new AbortController();
    const result = await sink.send(batch, controller.signal);

    expect(result).toEqual({ ack: 'batch-1' });
    expect(capturedRequests).toHaveLength(1);

    const request = capturedRequests[0];
    expect(request.method).toBe('POST');
    expect(request.url).toBe('https://otel.playlet.example/v1/logs');
    expect(request.nativeSession).toBeUndefined();
    expect(request.headers).toEqual({
      'content-type': 'application/json',
      'x-foundation-batch-id': 'batch-1',
      'x-otlp-tenant': 'tenant-mobile',
    });

    const parsed = JSON.parse(
      request.body ?? '{}',
    ) as OtlpExportLogsServiceRequest;
    const [resourceLog] = parsed.resourceLogs;
    expect(resourceLog.resource.attributes).toEqual([
      { key: 'service.name', value: { stringValue: 'com.playlet.mobile' } },
      { key: 'service.version', value: { stringValue: '1.2.3' } },
      { key: 'foundation.runtime.id', value: { stringValue: 'runtime-1' } },
      { key: 'foundation.release.id', value: { stringValue: 'release-9' } },
      { key: 'foundation.build.id', value: { stringValue: 'build-42' } },
      { key: 'foundation.batch.id', value: { stringValue: 'batch-1' } },
    ]);

    const [scopeLog] = resourceLog.scopeLogs;
    expect(scopeLog.scope).toEqual({
      name: '@foundation/observability',
      version: '1',
    });

    expect(scopeLog.logRecords).toHaveLength(5);
    expect(
      scopeLog.logRecords.map((record) => ({
        body: record.body.stringValue,
        severityNumber: record.severityNumber,
        severityText: record.severityText,
      })),
    ).toEqual([
      {
        body: 'network.request.completed',
        severityNumber: SEVERITY_DEBUG,
        severityText: 'DEBUG',
      },
      {
        body: 'session.established',
        severityNumber: SEVERITY_INFO,
        severityText: 'INFO',
      },
      {
        body: 'cache.pressure',
        severityNumber: SEVERITY_WARN,
        severityText: 'WARN',
      },
      {
        body: 'module.render.failed',
        severityNumber: SEVERITY_ERROR,
        severityText: 'ERROR',
      },
      {
        body: 'host.boot.panic',
        severityNumber: SEVERITY_CRITICAL,
        severityText: 'CRITICAL',
      },
    ]);

    expect(scopeLog.logRecords[0]?.timeUnixNano).toBe('1763610337123000000');
    expect(scopeLog.logRecords[0]?.attributes).toEqual([
      { key: 'foundation.entry.id', value: { stringValue: 'entry-1' } },
      { key: 'foundation.module.id', value: { stringValue: 'player' } },
      { key: 'foundation.session.id', value: { stringValue: 'sess-1' } },
      { key: 'foundation.request.id', value: { stringValue: 'req-1' } },
      {
        key: 'foundation.data',
        value: {
          kvlistValue: {
            values: [
              { key: 'duration', value: { intValue: '42' } },
              {
                key: 'nested',
                value: {
                  kvlistValue: {
                    values: [
                      {
                        key: 'accessToken',
                        value: { stringValue: '[REDACTED]' },
                      },
                      {
                        key: 'flags',
                        value: {
                          arrayValue: {
                            values: [
                              { boolValue: true },
                              { doubleValue: SAMPLE_RATIO },
                            ],
                          },
                        },
                      },
                    ],
                  },
                },
              },
              { key: 'url', value: { stringValue: '[REDACTED]' } },
            ],
          },
        },
      },
      {
        key: 'foundation.diagnostic.kind',
        value: { stringValue: 'performance' },
      },
      {
        key: 'foundation.diagnostic',
        value: {
          kvlistValue: {
            values: [
              { key: 'kind', value: { stringValue: 'performance' } },
              { key: 'metric', value: { stringValue: 'startup.ttfb' } },
              { key: 'unit', value: { stringValue: 'ms' } },
              { key: 'value', value: { intValue: '42' } },
            ],
          },
        },
      },
    ]);

    expect(
      scopeLog.logRecords[3]?.attributes.some(
        (attribute) =>
          attribute.key === 'foundation.diagnostic.kind' &&
          'stringValue' in attribute.value &&
          attribute.value.stringValue === 'js-crash',
      ),
    ).toBe(true);
  });

  test('enforces HTTPS-only defaults and rejects credentials, queries, fragments, and non-http schemes', async () => {
    const transport: NetworkTransport = jest.fn(() =>
      Promise.resolve({
        bodyText: '{}',
        headers: {},
        status: HTTP_OK,
      }),
    );

    const invalidEndpoints = [
      '',
      'not-a-url',
      'http://collector.local/v1/logs',
      'ftp://otel.playlet.example/v1/logs',
      'https://user:pass@otel.playlet.example/v1/logs',
      'https://user@otel.playlet.example/v1/logs',
      'https://otel.playlet.example/v1/logs?token=secret',
      'https://otel.playlet.example/v1/logs?',
      'https://otel.playlet.example/v1/logs#frag',
      'https://otel.playlet.example/v1/logs#',
    ];

    for (const endpoint of invalidEndpoints) {
      expectDiagnosticCode(
        () => createOtlpLogsSink({ endpoint, transport }),
        'invalid-otlp-endpoint',
      );
    }

    const insecureSink = createOtlpLogsSink({
      allowInsecureHttp: true,
      endpoint: 'http://127.0.0.1:4318/v1/logs',
      serviceName: 'local-collector-pilot',
      transport,
    });

    const batch: Batch = {
      entries: [],
      id: 'batch-local',
      schemaVersion: 1,
    };
    const ack = await insecureSink.send(batch, new AbortController().signal);
    expect(ack).toEqual({ ack: 'batch-local' });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test('rejects forbidden prototype header keys and nativeSession markers', async () => {
    const mockFetch = jest.fn<typeof fetch>(() =>
      Promise.resolve(createJsonResponse({}, HTTP_OK)),
    );
    const kyTransport = createKyNetworkTransport({ fetch: mockFetch });

    const pollutedHeaders = JSON.parse(
      '{"__proto__":{"polluted":"yes"}}',
    ) as Readonly<Record<string, string>>;

    expectDiagnosticCode(
      () =>
        createOtlpLogsSink({
          endpoint: 'https://otel.playlet.example/v1/logs',
          headers: pollutedHeaders,
          transport: kyTransport,
        }),
      'invalid-otlp-headers',
    );

    for (const badHeaders of [
      { constructor: 'bad' },
      { prototype: 'bad' },
      { nativeSession: 'true' },
      { authorization: 'nativeSession' },
      { authorization: 'Bearer native-session-marker' },
    ] as Readonly<Record<string, string>>[]) {
      expectDiagnosticCode(
        () =>
          createOtlpLogsSink({
            endpoint: 'https://otel.playlet.example/v1/logs',
            headers: badHeaders,
            transport: kyTransport,
          }),
        'invalid-otlp-headers',
      );
    }

    await expect(
      kyTransport(
        {
          headers: {},
          method: 'POST',
          nativeSession: true,
          requestId: 'req-native',
          url: 'https://otel.playlet.example/v1/logs',
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'auth', name: 'NetworkError' });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('throws DiagnosticError on non-2xx HTTP status and transport failures', async () => {
    const batch: Batch = {
      entries: [
        {
          ...BASE_CONTEXT,
          data: undefined,
          event: 'boot.ready',
          id: 'entry-1',
          level: 'info',
          time: BASE_TIME_MS,
        },
      ],
      id: 'batch-fail',
      schemaVersion: 1,
    };

    const rejectedSink = createOtlpLogsSink({
      endpoint: 'https://otel.playlet.example/v1/logs',
      transport: () =>
        Promise.resolve({
          bodyText: '{"error":"unavailable"}',
          headers: {},
          status: HTTP_SERVICE_UNAVAILABLE,
        }),
    });

    await expect(
      rejectedSink.send(batch, new AbortController().signal),
    ).rejects.toMatchObject({
      code: 'otlp-http-rejected',
      name: 'DiagnosticError',
    });

    const partialRejectSink = createOtlpLogsSink({
      endpoint: 'https://otel.playlet.example/v1/logs',
      transport: () =>
        Promise.resolve({
          bodyText: JSON.stringify({
            partialSuccess: { rejectedLogRecords: 1 },
          }),
          headers: {},
          status: HTTP_OK,
        }),
    });

    await expect(
      partialRejectSink.send(batch, new AbortController().signal),
    ).rejects.toMatchObject({
      code: 'otlp-http-rejected',
      name: 'DiagnosticError',
    });

    const brokenTransportSink = createOtlpLogsSink({
      endpoint: 'https://otel.playlet.example/v1/logs',
      transport: () => Promise.reject(new NetworkError('connection', 'otlp:1')),
    });

    await expect(
      brokenTransportSink.send(batch, new AbortController().signal),
    ).rejects.toMatchObject({
      code: 'otlp-transport-failed',
      name: 'DiagnosticError',
    });
  });

  test('propagates AbortSignal cancellation as DiagnosticError("cancelled")', async () => {
    const batch: Batch = {
      entries: [],
      id: 'batch-abort',
      schemaVersion: 1,
    };

    const transportSpy = jest.fn<NetworkTransport>(
      (_request, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              reject(new NetworkError('cancelled', 'otlp:aborted'));
            },
            { once: true },
          );
        }),
    );

    const sink = createOtlpLogsSink({
      endpoint: 'https://otel.playlet.example/v1/logs',
      transport: transportSpy,
    });

    const preAborted = new AbortController();
    preAborted.abort();

    await expect(sink.send(batch, preAborted.signal)).rejects.toMatchObject({
      code: 'cancelled',
      name: 'DiagnosticError',
    });
    expect(transportSpy).not.toHaveBeenCalled();

    const inFlight = new AbortController();
    const pending = sink.send(batch, inFlight.signal);
    inFlight.abort();

    await expect(pending).rejects.toMatchObject({
      code: 'cancelled',
      name: 'DiagnosticError',
    });
    expect(transportSpy).toHaveBeenCalledTimes(1);
  });

  test('integrates end-to-end with Observability, Storage, and createKyNetworkTransport: retains on 503 and deletes only after 200 ACK', async () => {
    const storage = createInMemoryStorage();
    let collectorStatus = HTTP_SERVICE_UNAVAILABLE;
    let ackOverride: string | undefined;
    const sentBodies: string[] = [];

    const mockFetch = jest.fn<typeof fetch>(async (input, init) => {
      const bodyText =
        input instanceof Request
          ? await input.clone().text()
          : typeof init?.body === 'string'
            ? init.body
            : '';
      sentBodies.push(bodyText);
      const headers: Record<string, string> = {};
      if (ackOverride !== undefined) {
        headers['x-otlp-ack'] = ackOverride;
      }
      return createJsonResponse({}, collectorStatus, headers);
    });

    const transport = createKyNetworkTransport({ fetch: mockFetch });
    const sink = createOtlpLogsSink({
      endpoint: 'https://otel.playlet.example/v1/logs',
      headers: { 'x-otlp-tenant': 'pilot' },
      transport,
    });

    let idSequence = 0;
    const client = await Observability.create({
      context: BASE_CONTEXT,
      id: () => `id-${++idSequence}`,
      now: () => BASE_TIME_MS,
      sink,
      storage,
    });

    const accepted = await client.record({
      data: {
        durationMs: SAMPLE_DURATION_MS,
        headers: { authorization: 'Bearer super-secret-token' },
        nested: { accessToken: 'top-secret-value' },
        url: 'https://user:pass@api.example/private?token=secret',
      },
      event: 'network.request.failed',
      level: 'error',
      moduleId: 'checkout',
      requestId: 'req-99',
      sessionId: 'sess-77',
    });

    expect(accepted).toEqual({ evicted: 0, status: 'accepted' });
    expect(client.snapshot().events).toBe(1);

    // 1) Collector returns 503 -> outbox retains batch and storage keeps entry.
    expect(await client.flush()).toBe('retained');
    expect(client.snapshot().events).toBe(1);
    const retainedState = JSON.parse(storage.snapshot() ?? '{}') as {
      batch: { id: string } | null;
      entries: unknown[];
    };
    expect(retainedState.entries).toHaveLength(1);
    expect(retainedState.batch?.id).toBeTruthy();

    // 2) Collector returns 200 with mismatched x-otlp-ack -> outbox still retains batch!
    collectorStatus = HTTP_OK;
    ackOverride = 'wrong-ack-id';
    expect(await client.flush()).toBe('retained');
    expect(client.snapshot().events).toBe(1);

    // 3) Collector returns 200 with standard empty OTLP response {} -> acks and removes entries from storage.
    ackOverride = undefined;
    expect(await client.flush()).toBe('acked');
    expect(client.snapshot().events).toBe(0);
    expect(client.snapshot().pendingBatch).toBeNull();

    const clearedState = JSON.parse(storage.snapshot() ?? '{}') as {
      batch: unknown;
      entries: unknown[];
    };
    expect(clearedState.entries).toHaveLength(0);
    expect(clearedState.batch).toBeNull();

    // Verify all transmitted OTLP JSON payloads are redacted and never leak secrets.
    expect(sentBodies.length).toBeGreaterThanOrEqual(3);
    for (const body of sentBodies) {
      expect(body).not.toContain('super-secret-token');
      expect(body).not.toContain('top-secret-value');
      expect(body).not.toContain('private');
      expect(body).toContain('[REDACTED]');
    }
  });
});
