import type { Batch, Sink } from '@foundation/observability';
import type { NativeDiagnosticsFiles } from '@foundation/observability/native-storage';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { render, screen, waitFor } from '@testing-library/react-native';
import { NativeModules } from 'react-native';

import * as foundationKy from '@/services/foundation-ky';

import ObservabilityDiagnostics from './ObservabilityDiagnostics';

const HTTP_OK = 200;
const HTTP_SERVICE_UNAVAILABLE = 503;

function createInMemoryNativeFiles(): {
  binding: NativeDiagnosticsFiles;
  snapshot: () => ReadonlyMap<string, string>;
} {
  const files = new Map<string, string>();
  let lockSequence = 0;

  return {
    binding: {
      acquireModuleLock: (name: string) =>
        Promise.resolve(`lock:${name}:${++lockSequence}`),
      readText: (path: string) =>
        // eslint-disable-next-line unicorn/no-null -- NativeDiagnosticsFiles.readText returns null when absent.
        Promise.resolve(files.get(path) ?? null),
      releaseModuleLock: () => Promise.resolve(),
      writeTextAtomic: (path: string, text: string) => {
        files.set(path, text);
        return Promise.resolve();
      },
    },
    snapshot: () => files,
  };
}

describe('ObservabilityDiagnostics', () => {
  let originalFoundationFiles: unknown;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFoundationFiles = NativeModules.FoundationFiles;
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    NativeModules.FoundationFiles = originalFoundationFiles;
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('preserves zero-arg offline probe retention behavior when neither sink nor otlpEndpoint is provided', async () => {
    const { binding } = createInMemoryNativeFiles();
    NativeModules.FoundationFiles = binding;

    render(<ObservabilityDiagnostics />);

    await waitFor(() => {
      expect(
        screen.getByText(
          /^Diagnostics: persisted · previous:0 · queued:1 · redacted · offline probe:retained$/,
        ),
      ).toBeTruthy();
    });
  });

  it('flushes via createOtlpLogsSink and createKyNetworkTransport when otlpEndpoint is provided and ACKs', async () => {
    const { binding, snapshot } = createInMemoryNativeFiles();
    NativeModules.FoundationFiles = binding;

    const fetchMock = jest.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json({}, { status: HTTP_OK })),
    );
    globalThis.fetch = fetchMock;
    const kySpy = jest.spyOn(foundationKy, 'createKyNetworkTransport');

    render(
      <ObservabilityDiagnostics otlpEndpoint="https://otel.example.com/v1/logs" />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          /^Diagnostics: persisted · previous:0 · queued:0 · redacted · otlp:flushed$/,
        ),
      ).toBeTruthy();
    });

    expect(kySpy).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [requestInput] = fetchMock.mock.calls[0] ?? [];
    const requestUrl =
      requestInput instanceof Request ? requestInput.url : String(requestInput);
    expect(requestUrl).toBe('https://otel.example.com/v1/logs');

    const persistedRaw = snapshot().get(
      'pointers/observability/host-probe.json',
    );
    expect(persistedRaw).toBeDefined();
    const persisted = JSON.parse(persistedRaw ?? '{}') as {
      entries?: unknown[];
    };
    expect(persisted.entries).toHaveLength(0);
  });

  it('reports otlp:retained when otlpEndpoint flush fails with 503', async () => {
    const { binding } = createInMemoryNativeFiles();
    NativeModules.FoundationFiles = binding;

    globalThis.fetch = jest.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json({}, { status: HTTP_SERVICE_UNAVAILABLE })),
    );

    render(
      <ObservabilityDiagnostics otlpEndpoint="https://otel.example.com/v1/logs" />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          /^Diagnostics: persisted · previous:0 · queued:1 · redacted · otlp:retained$/,
        ),
      ).toBeTruthy();
    });
  });

  it('rejects insecure HTTP otlpEndpoint unless allowInsecureHttp is true', async () => {
    const { binding } = createInMemoryNativeFiles();
    NativeModules.FoundationFiles = binding;

    const { unmount } = render(
      <ObservabilityDiagnostics otlpEndpoint="http://127.0.0.1:4318/v1/logs" />,
    );

    await waitFor(() => {
      expect(screen.getByText('Diagnostics: failed')).toBeTruthy();
    });
    unmount();

    const freshFiles = createInMemoryNativeFiles();
    NativeModules.FoundationFiles = freshFiles.binding;
    globalThis.fetch = jest.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json({}, { status: HTTP_OK })),
    );

    render(
      <ObservabilityDiagnostics
        allowInsecureHttp
        otlpEndpoint="http://127.0.0.1:4318/v1/logs"
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          /^Diagnostics: persisted · previous:0 · queued:0 · redacted · otlp:flushed$/,
        ),
      ).toBeTruthy();
    });
  });

  it('uses an explicitly provided sink prop in preference to otlpEndpoint', async () => {
    const { binding } = createInMemoryNativeFiles();
    NativeModules.FoundationFiles = binding;

    const sendMock = jest.fn<Sink['send']>((batch: Batch) =>
      Promise.resolve({ ack: batch.id }),
    );
    const customSink: Sink = { send: sendMock };
    const kySpy = jest.spyOn(foundationKy, 'createKyNetworkTransport');

    render(
      <ObservabilityDiagnostics
        otlpEndpoint="https://otel.example.com/v1/logs"
        sink={customSink}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          /^Diagnostics: persisted · previous:0 · queued:0 · redacted · otlp:flushed$/,
        ),
      ).toBeTruthy();
    });

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(kySpy).not.toHaveBeenCalled();
  });
});
