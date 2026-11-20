import type { NetworkTransport, TransportRequest } from '@foundation/network';
import type { Batch, Entry, Level, Sink } from '@foundation/observability';

import { NetworkError } from '@foundation/network';
import { DiagnosticError } from '@foundation/observability';

export type OtlpAnyValue =
  | { arrayValue: { values: OtlpAnyValue[] } }
  | { boolValue: boolean }
  | { doubleValue: number }
  | { intValue: string }
  | { kvlistValue: { values: OtlpKeyValue[] } }
  | { stringValue: string }
  | Record<string, never>;

export type OtlpExportLogsServiceRequest = Readonly<{
  resourceLogs: readonly [
    Readonly<{
      resource: Readonly<{
        attributes: readonly OtlpKeyValue[];
      }>;
      scopeLogs: readonly [
        Readonly<{
          logRecords: readonly OtlpLogRecord[];
          scope: Readonly<{
            name: '@foundation/observability';
            version: '1';
          }>;
        }>,
      ];
    }>,
  ];
}>;

export type OtlpKeyValue = Readonly<{
  key: string;
  value: OtlpAnyValue;
}>;

export type OtlpLogRecord = Readonly<{
  attributes: readonly OtlpKeyValue[];
  body: Readonly<{ stringValue: string }>;
  severityNumber: number;
  severityText: string;
  timeUnixNano: string;
}>;

export type OtlpLogsSinkOptions = Readonly<{
  allowInsecureHttp?: boolean;
  endpoint: string;
  headers?: Readonly<Record<string, string>>;
  serviceName?: string;
  transport: NetworkTransport;
}>;

const DEFAULT_SERVICE_NAME = 'foundation-mobile';
const HTTP_OK_MIN = 200;
const HTTP_OK_MAX_EXCLUSIVE = 300;
const MAX_ATTRIBUTE_DEPTH = 16;
const NANOS_PER_MILLISECOND_BIGINT = 1_000_000n;
const NANOS_PER_MILLISECOND_NUMBER = 1_000_000;

const SEVERITY_DEBUG = 5;
const SEVERITY_INFO = 9;
const SEVERITY_WARN = 13;
const SEVERITY_ERROR = 17;
const SEVERITY_CRITICAL = 21;

const FORBIDDEN_HEADER_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);
const HEADER_NAME_PATTERN = /^[\w!#$%&'*+.^`|~-]+$/;
const NATIVE_SESSION_MARKER_PATTERN = /native[_-]?session/i;

const LEVEL_TO_OTLP_SEVERITY: Record<
  Level,
  Readonly<{ severityNumber: number; severityText: string }>
> = {
  critical: { severityNumber: SEVERITY_CRITICAL, severityText: 'CRITICAL' },
  debug: { severityNumber: SEVERITY_DEBUG, severityText: 'DEBUG' },
  error: { severityNumber: SEVERITY_ERROR, severityText: 'ERROR' },
  info: { severityNumber: SEVERITY_INFO, severityText: 'INFO' },
  warn: { severityNumber: SEVERITY_WARN, severityText: 'WARN' },
};

let requestSequence = 0;

/**
 * Creates an OpenTelemetry OTLP/HTTP JSON (`ExportLogsServiceRequest` v1) sink
 * compatible with `@foundation/observability` outbox ACK-before-delete semantics
 * and `@foundation/network` `NetworkTransport` implementations.
 */
export function createOtlpLogsSink(options: OtlpLogsSinkOptions): Sink {
  if (
    Object.hasOwn(options, 'nativeSession') &&
    (options as Record<string, unknown>).nativeSession !== undefined
  ) {
    throw new DiagnosticError('invalid-otlp-headers');
  }

  const endpoint = validateOtlpEndpoint(
    options.endpoint,
    options.allowInsecureHttp === true,
  );
  const collectorHeaders = validateCollectorHeaders(options.headers);

  return {
    async send(batch: Batch, signal: AbortSignal): Promise<{ ack: string }> {
      const isAborted = (): boolean => signal.aborted;
      if (isAborted()) {
        throw new DiagnosticError('cancelled');
      }

      const payload = buildOtlpLogsRequest(batch, options.serviceName);
      const request: TransportRequest = {
        body: JSON.stringify(payload),
        headers: {
          ...collectorHeaders,
          'content-type': 'application/json',
          'x-foundation-batch-id': batch.id,
        },
        method: 'POST',
        requestId: `otlp:${++requestSequence}:${batch.id}`,
        url: endpoint,
      };

      let response: Awaited<ReturnType<NetworkTransport>>;
      try {
        response = await options.transport(request, signal);
      } catch (error) {
        if (isAborted() || isAbortLikeError(error)) {
          throw new DiagnosticError('cancelled');
        }
        if (error instanceof DiagnosticError) {
          throw error;
        }
        throw new DiagnosticError('otlp-transport-failed');
      }

      if (isAborted()) {
        throw new DiagnosticError('cancelled');
      }

      if (
        !Number.isInteger(response.status) ||
        response.status < HTTP_OK_MIN ||
        response.status >= HTTP_OK_MAX_EXCLUSIVE
      ) {
        throw new DiagnosticError('otlp-http-rejected');
      }

      return {
        ack: resolveOtlpAck(response.headers, response.bodyText, batch.id),
      };
    },
  };
}

function buildOtlpLogsRequest(
  batch: Batch,
  serviceNameOverride?: string,
): OtlpExportLogsServiceRequest {
  const firstEntry: Entry | undefined = batch.entries.at(0);
  const serviceName =
    serviceNameOverride ?? firstEntry?.appId ?? DEFAULT_SERVICE_NAME;

  const resourceAttributes: OtlpKeyValue[] = [
    { key: 'service.name', value: { stringValue: serviceName } },
  ];
  if (firstEntry) {
    resourceAttributes.push(
      {
        key: 'service.version',
        value: { stringValue: firstEntry.hostVersion },
      },
      {
        key: 'foundation.runtime.id',
        value: { stringValue: firstEntry.runtimeId },
      },
      {
        key: 'foundation.release.id',
        value: { stringValue: firstEntry.releaseId },
      },
      {
        key: 'foundation.build.id',
        value: { stringValue: firstEntry.buildId },
      },
    );
  }
  resourceAttributes.push({
    key: 'foundation.batch.id',
    value: { stringValue: batch.id },
  });

  return {
    resourceLogs: [
      {
        resource: {
          attributes: resourceAttributes,
        },
        scopeLogs: [
          {
            logRecords: batch.entries.map((entry) =>
              mapEntryToLogRecord(entry),
            ),
            scope: {
              name: '@foundation/observability',
              version: '1',
            },
          },
        ],
      },
    ],
  };
}

function formatUnixNano(timeMs: number): string {
  if (Number.isSafeInteger(timeMs) && timeMs >= 0) {
    return (BigInt(timeMs) * NANOS_PER_MILLISECOND_BIGINT).toString();
  }
  if (Number.isFinite(timeMs) && timeMs >= 0) {
    return String(Math.trunc(timeMs * NANOS_PER_MILLISECOND_NUMBER));
  }
  throw new DiagnosticError('invalid-otlp-payload');
}

function hasControlCharacters(value: string): boolean {
  return (
    value.includes('\r') || value.includes('\n') || value.includes('\u0000')
  );
}

function isAbortLikeError(error: unknown): boolean {
  if (error instanceof NetworkError && error.code === 'cancelled') {
    return true;
  }
  return error instanceof Error && error.name === 'AbortError';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function lookupHeaderCaseInsensitive(
  headers: Readonly<Record<string, string>>,
  targetName: string,
): string | undefined {
  const lowerTarget = targetName.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lowerTarget && typeof value === 'string') {
      return value;
    }
  }
  return undefined;
}

function mapEntryToLogRecord(entry: Entry): OtlpLogRecord {
  const severity = LEVEL_TO_OTLP_SEVERITY[entry.level];
  const attributes: OtlpKeyValue[] = [
    { key: 'foundation.entry.id', value: { stringValue: entry.id } },
  ];

  if (entry.moduleId !== undefined) {
    attributes.push({
      key: 'foundation.module.id',
      value: { stringValue: entry.moduleId },
    });
  }
  if (entry.sessionId !== undefined) {
    attributes.push({
      key: 'foundation.session.id',
      value: { stringValue: entry.sessionId },
    });
  }
  if (entry.requestId !== undefined) {
    attributes.push({
      key: 'foundation.request.id',
      value: { stringValue: entry.requestId },
    });
  }
  if (entry.data !== undefined && entry.data !== null) {
    attributes.push({
      key: 'foundation.data',
      value: toOtlpAnyValue(entry.data),
    });
  }
  if (entry.diagnostic !== undefined) {
    attributes.push(
      {
        key: 'foundation.diagnostic.kind',
        value: { stringValue: entry.diagnostic.kind },
      },
      {
        key: 'foundation.diagnostic',
        value: toOtlpAnyValue(entry.diagnostic),
      },
    );
  }

  return {
    attributes,
    body: { stringValue: entry.event },
    severityNumber: severity.severityNumber,
    severityText: severity.severityText,
    timeUnixNano: formatUnixNano(entry.time),
  };
}

function resolveOtlpAck(
  headers: Readonly<Record<string, string>>,
  bodyText: string,
  fallbackBatchId: string,
): string {
  const headerAck = lookupHeaderCaseInsensitive(headers, 'x-otlp-ack');
  if (headerAck !== undefined && headerAck.length > 0) {
    return headerAck;
  }

  const trimmedBody = bodyText.trim();
  if (trimmedBody.length > 0) {
    try {
      const parsed: unknown = JSON.parse(trimmedBody);
      if (isPlainRecord(parsed)) {
        if (typeof parsed.ack === 'string' && parsed.ack.length > 0) {
          return parsed.ack;
        }
        if (
          isPlainRecord(parsed.partialSuccess) &&
          Number(parsed.partialSuccess.rejectedLogRecords ?? 0) > 0
        ) {
          throw new DiagnosticError('otlp-http-rejected');
        }
      }
    } catch (error) {
      if (error instanceof DiagnosticError) {
        throw error;
      }
      // Non-JSON 2xx collector body still counts as HTTP 2xx acknowledgement.
    }
  }

  return fallbackBatchId;
}

function toOtlpAnyValue(
  input: unknown,
  ancestors = new Set<object>(),
  depth = 0,
): OtlpAnyValue {
  if (depth > MAX_ATTRIBUTE_DEPTH) {
    throw new DiagnosticError('invalid-otlp-payload');
  }
  if (input === undefined || input === null) {
    return {};
  }
  if (typeof input === 'string') {
    return { stringValue: input };
  }
  if (typeof input === 'boolean') {
    return { boolValue: input };
  }
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new DiagnosticError('invalid-otlp-payload');
    }
    return Number.isSafeInteger(input)
      ? { intValue: String(input) }
      : { doubleValue: input };
  }
  if (typeof input !== 'object') {
    throw new DiagnosticError('invalid-otlp-payload');
  }
  if (ancestors.has(input)) {
    throw new DiagnosticError('invalid-otlp-payload');
  }

  ancestors.add(input);
  try {
    if (Array.isArray(input)) {
      const values = input.map((item) =>
        toOtlpAnyValue(item, ancestors, depth + 1),
      );
      return { arrayValue: { values } };
    }
    if (!isPlainRecord(input)) {
      throw new DiagnosticError('invalid-otlp-payload');
    }

    const values: OtlpKeyValue[] = [];
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined) {
        values.push({
          key,
          value: toOtlpAnyValue(value, ancestors, depth + 1),
        });
      }
    }
    return { kvlistValue: { values } };
  } finally {
    ancestors.delete(input);
  }
}

function validateCollectorHeaders(
  headers?: Readonly<Record<string, string>>,
): Record<string, string> {
  if (headers === undefined) {
    return {};
  }
  if (!isPlainRecord(headers)) {
    throw new DiagnosticError('invalid-otlp-headers');
  }

  const normalized: Record<string, string> = {};
  for (const rawKey of Reflect.ownKeys(headers)) {
    if (typeof rawKey !== 'string') {
      throw new DiagnosticError('invalid-otlp-headers');
    }
    const lowerKey = rawKey.toLowerCase();
    if (
      FORBIDDEN_HEADER_KEYS.has(lowerKey) ||
      !HEADER_NAME_PATTERN.test(rawKey)
    ) {
      throw new DiagnosticError('invalid-otlp-headers');
    }

    const descriptor = Object.getOwnPropertyDescriptor(headers, rawKey);
    if (!descriptor || !('value' in descriptor)) {
      throw new DiagnosticError('invalid-otlp-headers');
    }
    const value: unknown = descriptor.value;
    if (typeof value !== 'string' || hasControlCharacters(value)) {
      throw new DiagnosticError('invalid-otlp-headers');
    }
    if (Object.hasOwn(normalized, lowerKey)) {
      throw new DiagnosticError('invalid-otlp-headers');
    }
    if (lowerKey === 'nativesession' || lowerKey === 'native-session') {
      throw new DiagnosticError('invalid-otlp-headers');
    }
    if (
      lowerKey === 'authorization' &&
      NATIVE_SESSION_MARKER_PATTERN.test(value)
    ) {
      throw new DiagnosticError('invalid-otlp-headers');
    }

    Object.defineProperty(normalized, lowerKey, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    });
  }

  return normalized;
}

function validateOtlpEndpoint(
  endpoint: string,
  allowInsecureHttp: boolean,
): string {
  if (endpoint.trim().length === 0 || hasControlCharacters(endpoint)) {
    throw new DiagnosticError('invalid-otlp-endpoint');
  }

  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new DiagnosticError('invalid-otlp-endpoint');
  }

  const protocolAllowed =
    parsed.protocol === 'https:' ||
    (allowInsecureHttp && parsed.protocol === 'http:');
  if (!protocolAllowed) {
    throw new DiagnosticError('invalid-otlp-endpoint');
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new DiagnosticError('invalid-otlp-endpoint');
  }

  if (
    parsed.search !== '' ||
    parsed.hash !== '' ||
    endpoint.includes('?') ||
    endpoint.includes('#')
  ) {
    throw new DiagnosticError('invalid-otlp-endpoint');
  }

  return parsed.href;
}
