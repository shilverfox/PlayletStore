import { useEffect, useState } from 'react';
import {
  NativeEventEmitter,
  NativeModules,
  Platform,
  Text,
} from 'react-native';

import {
  createNativeDownloader,
  createNativeUploader,
  type DownloadProgress,
  type NativeDownloadBinding,
  type NativeUploadBinding,
  type TransferProgress,
} from '@foundation/native-network';
const BASE = 'http://localhost:9700';
const FILE_SIZE = 8_388_608;
const RESPONSE_LIMIT = 2048;
const MIN_PROGRESS = 2;
const HASH_LENGTH = 64;
const REDIRECT_STATUS = 302;
const CANCEL_TIMEOUT = 3000;
const LATE_EVENT_WINDOW = 350;
type Binding = {
  addListener(name: string): void;
  cancelScope(owner: { moduleId: string; sessionId: string }): Promise<number>;
  removeListeners(count: number): void;
} & NativeDownloadBinding &
  NativeUploadBinding;
type Files = {
  listChildren(path: string): Promise<{ name: string }[]>;
  mkdir(path: string): Promise<void>;
  removeTree(path: string): Promise<void>;
  writeTextAtomic(path: string, text: string): Promise<void>;
};
export default function TransferDiagnostics() {
  const [status, setStatus] = useState('pending');
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const binding = NativeModules.FoundationNetwork as Binding,
      files = NativeModules.FoundationFiles as Files,
      security = NativeModules.FoundationSecurity as {
        inspectFile(path: string): Promise<{ sha256: string; size: number }>;
      };
    const debug = NativeModules.FoundationDebug as {
      getCapabilities(): Promise<{ internalHost: boolean }>;
    };
    const run = `transfer-${Date.now()}`;
    const owner = { moduleId: 'host-transfer-diagnostics', sessionId: run };
    const stage = `staging/${run}`;
    const emitter = new NativeEventEmitter(binding);
    const rawEvents: TransferProgress[] = [];
    const terminal = new Set<string>();
    let late = 0;
    const observation = emitter.addListener(
      'FoundationNetworkProgress',
      (event: TransferProgress) => {
        if (
          event.moduleId !== owner.moduleId ||
          event.sessionId !== owner.sessionId
        )
          return;
        if (terminal.has(event.requestId)) late++;
        rawEvents.push(event);
      },
    );
    const subscribe = (function_: (event: TransferProgress) => void) => {
      const s = emitter.addListener('FoundationNetworkProgress', function_);
      return () => {
        s.remove();
      };
    };
    const down = createNativeDownloader(binding, {
      owner: () => owner,
      subscribeProgress: (function_) =>
        subscribe((event) => {
          if (event.direction === 'download')
            function_(event as DownloadProgress);
        }),
    });
    const up = createNativeUploader(binding, {
      maxResponseBytes: RESPONSE_LIMIT,
      owner: () => owner,
      subscribeProgress: subscribe,
    });
    const url = (route: string) =>
      `${BASE}${route}${route.includes('?') ? '&' : '?'}run=${run}`;
    const rows: Record<string, boolean> = {};
    let failureCode: string | undefined;
    const check = (ok: unknown, message: string) => {
      rows[message] = Boolean(ok);
      if (!ok) throw new Error(message);
    };
    const json = async (route: string) => {
      const response = await fetch(url(route), { signal: controller.signal });
      check(response.ok, 'service-response');
      const value: unknown = await response.json();
      return value;
    };
    let sequence = 0;
    let phase = 'setup';
    const wait = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          controller.signal.removeEventListener('abort', abort);
          resolve();
        }, ms);
        const abort = () => {
          clearTimeout(timer);
          reject(new Error('cancelled'));
        };
        controller.signal.addEventListener('abort', abort, { once: true });
        if (controller.signal.aborted) abort();
      });
    let negativeSequence = 0;
    const failed = async (job: Promise<unknown>) => {
      const name = `expected-rejection-${++negativeSequence}`;
      try {
        await job;
      } catch {
        rows[name] = true;
        return;
      }
      rows[name] = false;
      throw new Error('expected-rejection');
    };
    const probe = async () => {
      const caps = await debug.getCapabilities();
      check(caps.internalHost, 'internal-host-required');
      await files.mkdir(stage);
      phase = 'metadata';
      const meta = metadata(await json('/meta'));
      const size = FILE_SIZE;
      const digest = meta.digest;
      check(typeof digest === 'string', 'metadata');
      phase = 'download';
      const download = await down.downloadWithResult({
        destinationHandle: `${stage}/source.bin`,
        expectedSize: size,
        signal: controller.signal,
        url: url('/download/slow'),
      });
      terminal.add(download.requestId);
      check(download.sha256 === digest, 'download-hash');
      const inspected = await security.inspectFile(`${stage}/source.bin`);
      check(
        inspected.sha256 === digest && inspected.size === size,
        'native-inspection',
      );
      check(
        rawEvents.filter((event) => event.requestId === download.requestId)
          .length >= MIN_PROGRESS,
        'download-progress',
      );
      const input = {
        expectedSha256: digest,
        expectedSize: size,
        signal: controller.signal,
        sourceHandle: `${stage}/source.bin`,
      };
      phase = 'raw';
      const raw = await up.upload({
        ...input,
        body: { contentType: 'application/octet-stream', kind: 'raw' },
        url: url('/upload/slow'),
      });
      terminal.add(raw.requestId);
      const rawReceipt = receipt(JSON.parse(raw.bodyText) as unknown);
      check(
        rawReceipt.size === size && rawReceipt.sha256 === digest,
        'raw-receipt',
      );
      check(
        rawEvents.filter((event) => event.requestId === raw.requestId).length >=
          MIN_PROGRESS,
        'upload-progress',
      );
      phase = 'multipart';
      const multipart = await up.upload({
        ...input,
        body: {
          contentType: 'application/octet-stream',
          fieldName: 'file',
          fields: { caption: 'foundation-transfer' },
          fileName: 'source.bin',
          kind: 'multipart',
        },
        url: url('/upload/multipart'),
      });
      terminal.add(multipart.requestId);
      const multipartReceipt = receipt(
        JSON.parse(multipart.bodyText) as unknown,
      );
      check(
        multipartReceipt.multipart &&
          multipartReceipt.size === size &&
          multipartReceipt.sha256 === digest &&
          multipartReceipt.fields.caption === 'foundation-transfer' &&
          multipartReceipt.fileName === 'source.bin',
        'multipart-receipt',
      );
      phase = 'negative';
      const before = counts(await json('/counts'));
      await failed(
        up.upload({
          ...input,
          body: { contentType: 'application/octet-stream', kind: 'raw' },
          expectedSha256: '0'.repeat(HASH_LENGTH),
          url: url('/upload/raw'),
        }),
      );
      await failed(
        up.upload({
          ...input,
          body: { contentType: 'application/octet-stream', kind: 'raw' },
          expectedSize: size - 1,
          url: url('/upload/raw'),
        }),
      );
      const after = counts(await json('/counts'));
      check(
        (before['/upload/raw'] ?? 0) === (after['/upload/raw'] ?? 0),
        'mismatch-reached-http',
      );
      const redirect = await up.upload({
        ...input,
        body: { contentType: 'application/octet-stream', kind: 'raw' },
        url: url('/upload/redirect'),
      });
      terminal.add(redirect.requestId);
      check(redirect.status === REDIRECT_STATUS, 'redirect-status');
      check(
        !counts(await json('/counts'))['/redirect-target'],
        'redirect-followed',
      );
      await failed(
        up.upload({
          ...input,
          body: { contentType: 'application/octet-stream', kind: 'raw' },
          url: url('/upload/large'),
        }),
      );
      await failed(
        down.download({
          destinationHandle: `${stage}/broken.bin`,
          expectedSize: size,
          signal: controller.signal,
          url: url('/download/broken'),
        }),
      );
      for (const direction of ['download', 'upload'] as const) {
        const cancel = new AbortController();
        const relay = cancel.abort.bind(cancel);
        controller.signal.addEventListener('abort', relay, { once: true });
        let settled = 0;
        let taskId: string | undefined;
        const sub = emitter.addListener(
          'FoundationNetworkProgress',
          (event: TransferProgress) => {
            if (
              event.moduleId === owner.moduleId &&
              event.sessionId === owner.sessionId &&
              event.direction === direction &&
              event.transferredBytes > 0 &&
              !terminal.has(event.requestId)
            ) {
              taskId = event.requestId;
              cancel.abort();
            }
          },
        );
        const timer = setTimeout(() => {
          cancel.abort();
        }, CANCEL_TIMEOUT);
        try {
          const job =
            direction === 'download'
              ? down.download({
                  destinationHandle: `${stage}/cancel-${++sequence}.bin`,
                  expectedSize: size,
                  signal: cancel.signal,
                  url: url('/download/slow'),
                })
              : up.upload({
                  ...input,
                  body: {
                    contentType: 'application/octet-stream',
                    kind: 'raw',
                  },
                  signal: cancel.signal,
                  url: url('/upload/slow'),
                });
          await failed(
            job.then(
              (value) => {
                settled++;
                return value;
              },
              (error: unknown) => {
                settled++;
                throw error;
              },
            ),
          );
          check(settled === 1 && taskId, 'cancel-terminal');
          if (taskId) terminal.add(taskId);
        } finally {
          clearTimeout(timer);
          sub.remove();
          controller.signal.removeEventListener('abort', relay);
        }
      }
      phase = 'tls';
      if (meta.tlsEnabled) {
        let tls = false;
        try {
          await down.download({
            destinationHandle: `${stage}/tls.bin`,
            expectedSize: size,
            signal: controller.signal,
            url: 'https://localhost:9701/download',
          });
        } catch (error) {
          tls =
            typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            error.code === 'tls';
        }
        check(tls, 'tls-classification');
      }
      await wait(LATE_EVENT_WINDOW);
      check(late === 0, 'late-progress');
      const children = await files.listChildren(stage);
      check(
        children.length === 1 && children[0].name === 'source.bin',
        'partial-cleanup',
      );
      await files.removeTree(stage);
      if (alive)
        setStatus(
          `verified: raw multipart digest cancel redirect bounds progress · TLS ${meta.tlsEnabled ? 'verified' : 'not-configured'} · snapshot cleanup not observable`,
        );
    };
    void probe()
      .catch((error: unknown) => {
        failureCode =
          error instanceof Error && /^[a-z-]+$/.test(error.message)
            ? error.message
            : 'native-or-service';
        if (alive)
          setStatus(
            `failed(${phase}): ${error instanceof Error && /^[a-z-]+$/.test(error.message) ? error.message : 'native-or-service'}`,
          );
      })
      .finally(async () => {
        observation.remove();
        try {
          await files.writeTextAtomic(
            'staging/transfer-diagnostic-report.json',
            JSON.stringify({
              completed: true,
              completedAt: Date.now(),
              errorCode: failureCode,
              passed: failureCode === undefined,
              phase,
              platform: Platform.OS,
              rows,
              schemaVersion: 1,
            }),
          );
        } catch {
          if (alive) setStatus('failed: diagnostic-report-write');
        }
        await Promise.allSettled([up.dispose(), down.dispose()]);
        try {
          await files.removeTree(stage);
        } catch {
          /* unmount/native invalidation */
        }
      });
    return () => {
      alive = false;
      controller.abort();
      observation.remove();
      void Promise.allSettled([
        up.dispose(),
        down.dispose(),
        binding.cancelScope(owner),
      ]);
    };
  }, []);
  return <Text testID="transfer-diagnostics">Transfer: {status}</Text>;
}
function counts(value: unknown) {
  const data = record(record(value).requests);
  const result: Record<string, number> = {};
  for (const [key, count] of Object.entries(data)) {
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
      throw new Error('invalid-counts');
    result[key] = count;
  }
  return result;
}
function metadata(value: unknown) {
  const data = record(value);
  const hashes = record(data.hashes);
  const digest = hashes[String(FILE_SIZE)];
  if (
    typeof digest !== 'string' ||
    !/^[\da-f]{64}$/.test(digest) ||
    typeof data.tlsEnabled !== 'boolean'
  )
    throw new Error('invalid-metadata');
  return { digest, tlsEnabled: data.tlsEnabled };
}
function receipt(value: unknown) {
  const data = record(value);
  if (
    typeof data.size !== 'number' ||
    typeof data.sha256 !== 'string' ||
    typeof data.multipart !== 'boolean'
  )
    throw new Error('invalid-receipt');
  return {
    fields: record(data.fields),
    fileName: data.fileName,
    multipart: data.multipart,
    sha256: data.sha256,
    size: data.size,
  };
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('invalid-fixture');
  return value as Record<string, unknown>;
}
