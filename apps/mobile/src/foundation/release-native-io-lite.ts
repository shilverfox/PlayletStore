import type { PortableReleaseIOFactory } from './release-native-io-v3';
import type {
  ReleaseFileArgsV3,
  ReleaseFileOperationV3,
  ReleaseFileValueV3,
  ReleaseSignedArtifactV3,
} from '@foundation/native-session/release-v3';
import type { NetworkTransport, TransportResponse } from '@foundation/network';
import type { ReleaseDownloaderFactory } from '@foundation/release-runtime/native-installer';
import type {
  ReleaseNativeIO,
  ReleaseNativeScriptManager,
} from '@foundation/release-runtime/native-io-v3';
import type { IdentityTicket } from '@foundation/session/lite';

import { getNativeScriptRegistry } from '@foundation/module-runtime/native-script-router';

export type NativeReleaseLiteBinding = {
  acquireLock(
    input: { name: string; timeoutMs: number } & Current,
  ): Promise<string>;
  cancelTask(input: {
    runtimeToken: string;
    taskId: string;
  }): Promise<'settled'>;
  close(input: { runtimeToken: string }): Promise<'closed'>;
  download(
    input: {
      download: {
        artifact: ReleaseSignedArtifactV3;
        filePath: string;
        grant: { headers: Readonly<{ Authorization: string }>; url: string };
        moduleLockToken: string;
        stage: string;
        taskId: string;
      };
    } & Current,
  ): Promise<{ sha256: string; size: number }>;
  evaluate(
    input: {
      script: {
        artifactId: string;
        launch: {
          generation: number;
          launchId: string;
          releaseId: string;
          scopeKey: string;
        };
        moduleId: string;
        moduleLockToken: null | string;
        relativePath: string;
      };
    } & Current,
  ): boolean;
  file<O extends ReleaseFileOperationV3>(
    input: {
      file: {
        args: ReleaseFileArgsV3<O>;
        moduleLockToken: null | string;
        operation: O;
      };
    } & Current,
  ): Promise<ReleaseFileValueV3<O>>;
  open(input: { ticket: IdentityTicket }): Promise<string>;
  releaseLock(input: {
    lockToken: string;
    runtimeToken: string;
  }): Promise<unknown>;
  request(
    input: {
      request: {
        body: null | string;
        headers: Readonly<Record<string, string>>;
        method: string;
        taskId: string;
        timeoutMs: number;
        url: string;
      };
    } & Current,
  ): Promise<TransportResponse>;
};
type Current = Readonly<{ runtimeToken: string; ticket: IdentityTicket }>;
const DEFAULT_CONTROL_TIMEOUT_MS = 15_000;
const MAX_CONTROL_TIMEOUT_MS = 60_000;
const MAX_LOCK_SCOPE_CHARS = 60;
let instance = 0;

/** Only real native IO: the APK-owned policy verifies signatures/inventory/URL,
 * actual bytes use managed OS locks, evaluation uses the unchanged Boot gate. */
export function createLiteReleaseIOFactory(
  native: NativeReleaseLiteBinding,
  scriptManager: ReleaseNativeScriptManager,
): PortableReleaseIOFactory {
  return async (options) => {
    const binding = native as Partial<NativeReleaseLiteBinding> | undefined;
    for (const name of [
      'open',
      'close',
      'acquireLock',
      'releaseLock',
      'file',
      'request',
      'download',
      'cancelTask',
      'evaluate',
    ] as const)
      if (typeof binding?.[name] !== 'function')
        throw new Error('release-native-lite-required');
    const timeoutMs = options.controlTimeoutMs ?? DEFAULT_CONTROL_TIMEOUT_MS;
    if (
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > MAX_CONTROL_TIMEOUT_MS
    )
      throw new Error('release-control-timeout');
    const runtimeToken = await native.open({ ticket: options.ticket });
    if (!/^rel-lite:[\da-f-]{36}$/i.test(runtimeToken))
      throw new Error('release-native-runtime-rejected');
    const current: Current = { runtimeToken, ticket: options.ticket };
    const registry = getNativeScriptRegistry(scriptManager);
    const owner = {};
    const held = new Map<string, string>();
    const tokens = new Map<string, string>();
    const tag = `release-${Date.now()}-${++instance}`;
    let closed = false,
      sequence = 0;
    let disposal: Promise<void> | undefined;
    const pending = new Set<Promise<unknown>>();
    const check = () => {
      if (closed || options.signal.aborted)
        throw new Error('release-native-closed');
    };
    const track = <T>(promise: Promise<T>) => {
      pending.add(promise);
      void promise.finally(() => pending.delete(promise)).catch(() => {});
      return promise;
    };
    const close = () => {
      disposal ??= (async () => {
        closed = true;
        registry.releaseOwner(owner);
        const closeResult: string = await native.close({ runtimeToken });
        if (closeResult !== 'closed')
          throw new Error('release-native-drain-incomplete');
        await Promise.allSettled(pending);
      })();
      return disposal;
    };
    const abort = () => {
      void close().catch(() => {});
    };
    options.signal.addEventListener('abort', abort, { once: true });
    const dispose = async () => {
      options.signal.removeEventListener('abort', abort);
      await close();
    };
    const file = async <O extends ReleaseFileOperationV3>(
      operation: O,
      arguments_: ReleaseFileArgsV3<O>,
    ) => {
      check();
      const path = 'path' in arguments_ ? arguments_.path : arguments_.source;
      const name = path.startsWith('pointers/release-combos/')
        ? `rc-${options.scopeKey.slice(0, MAX_LOCK_SCOPE_CHARS)}`
        : 'foundation-modules';
      const value = await track(
        native.file({
          ...current,
          file: {
            args: arguments_,
            // eslint-disable-next-line unicorn/no-null -- Native file bridge expects null when no module lock is held.
            moduleLockToken: held.get(name) ?? null,
            operation,
          },
        }),
      );
      check();
      return value;
    };
    const files: ReleaseNativeIO['files'] = {
      async acquireModuleLock(name, timeoutMs) {
        check();
        const token = await track(
          native.acquireLock({ ...current, name, timeoutMs }),
        );
        try {
          check();
          if (!token || held.has(name) || tokens.has(token))
            throw new Error('release-lock-owner');
          held.set(name, token);
          tokens.set(token, name);
          return token;
        } catch (error) {
          await native.releaseLock({ lockToken: token, runtimeToken });
          throw error;
        }
      },
      fileUrl: (path) => file('fileUrl', { path }),
      inspectFile: (path) => file('inspectFile', { path }),
      listChildren: async (path) => [...(await file('listChildren', { path }))],
      mkdir: async (path) => {
        await file('mkdir', { path });
      },
      moveDirectory: async (source, target) => {
        await file('moveDirectory', { source, target });
      },
      readText: (path) => file('readText', { path }),
      async releaseModuleLock(lockToken) {
        const name = tokens.get(lockToken);
        if (!name || held.get(name) !== lockToken)
          throw new Error('release-lock-owner');
        await native.releaseLock({ lockToken, runtimeToken });
        held.delete(name);
        tokens.delete(lockToken);
      },
      removeTree: async (path) => {
        await file('removeTree', { path });
      },
      writeTextAtomic: async (path, text) => {
        await file('writeTextAtomic', { path, text });
      },
    };
    const cancellable = async <T>(
      taskId: string,
      signals: readonly AbortSignal[],
      perform: () => Promise<T>,
    ) => {
      check();
      let cancellation: Promise<unknown> | undefined;
      const cancel = () => {
        cancellation ??= native.cancelTask({ runtimeToken, taskId });
        void cancellation.catch(() => {});
      };
      for (const signal of signals)
        signal.addEventListener('abort', cancel, { once: true });
      let drainStatus: unknown;
      let result: T;
      try {
        if (signals.some((signal) => signal.aborted))
          throw new Error('release-transfer-cancelled');
        result = await track(perform());
        check();
        if (signals.some((signal) => signal.aborted))
          throw new Error('release-transfer-cancelled');
      } finally {
        for (const signal of signals)
          signal.removeEventListener('abort', cancel);
        if (cancellation) drainStatus = await cancellation;
      }
      if (cancellation && drainStatus !== 'settled')
        throw new Error('release-native-drain-incomplete');
      return result;
    };
    const send: ReleaseNativeIO['network'] = Object.assign(
      async (request: Parameters<NetworkTransport>[0], signal: AbortSignal) => {
        if (request.nativeSession)
          throw new Error('release-session-token-forbidden');
        const taskId = `${tag}-control-${++sequence}`;
        return cancellable(taskId, [signal], () =>
          native.request({
            ...current,
            request: {
              // eslint-disable-next-line unicorn/no-null -- Native request bridge expects null when body is absent.
              body: request.body ?? null,
              headers: request.headers,
              method: request.method,
              taskId,
              timeoutMs,
              url: request.url,
            },
          }),
        );
      },
      { dispose },
    );
    const createDownloader: ReleaseDownloaderFactory = (context) => {
      const taskId = `${tag}-download-${++sequence}`;
      let flight: Promise<void> | undefined;
      let disposed = false;
      return {
        async dispose() {
          disposed = true;
          const cancelStatus: string = await native.cancelTask({
            runtimeToken,
            taskId,
          });
          if (cancelStatus !== 'settled')
            throw new Error('release-native-drain-incomplete');
          if (flight) await flight.catch(() => {});
        },
        download(input) {
          if (flight || disposed) throw new Error('release-transfer-reused');
          flight = (async () => {
            check();
            const match =
              /^staging\/(modules-release-v3-[\dA-Za-z][\w.-]*)\/(.+)$/.exec(
                input.destinationHandle,
              );
            const lease = held.get('foundation-modules');
            if (
              !lease ||
              match?.[2] !== context.file.path ||
              input.url !== context.grant.url ||
              input.expectedSize !== context.file.size
            )
              throw new Error('release-transfer-owner');
            const value = await cancellable(
              taskId,
              [input.signal, context.signal],
              () =>
                native.download({
                  ...current,
                  download: {
                    artifact: context.signedArtifact,
                    filePath: context.file.path,
                    grant: context.grant,
                    moduleLockToken: lease,
                    stage: `staging/${match[1]}`,
                    taskId,
                  },
                }),
            );
            if (
              // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- disposed can become true while awaiting cancellable.
              disposed ||
              value.size !== context.file.size ||
              value.sha256 !== context.file.sha256
            )
              throw new Error('release-transfer-inventory');
          })();
          return flight;
        },
      };
    };
    try {
      check();
      return {
        // Release IO contract 3 is retained; it is not the Session protocol.
        createDownloader,
        executionFiles(launch, context) {
          return {
            async fileUrl(path) {
              check();
              context.checkpoint();
              const match =
                /^installed\/release\/([\dA-Za-z][\w.-]*)\/([\da-f]{64})\/(.+)$/.exec(
                  path,
                );
              if (!match) throw new Error('release-script-namespace');
              const [, moduleId, hash, relativePath] = match;
              if (!moduleId || !hash || !relativePath)
                throw new Error('release-script-namespace');
              const url = await files.fileUrl(path);
              check();
              context.checkpoint();
              registry.set(url, {
                owner,
                run() {
                  check();
                  context.checkpoint();
                  if (context.signal.aborted)
                    throw new Error('release-execution-cancelled');
                  return native.evaluate({
                    ...current,
                    script: {
                      artifactId: `sha256:${hash}`,
                      launch: {
                        generation: launch.ticket.generation,
                        launchId: launch.ticket.id,
                        releaseId: launch.ticket.releaseId,
                        scopeKey: options.scopeKey,
                      },
                      moduleId,
                      // eslint-disable-next-line unicorn/no-null -- Native evaluate bridge expects null when no module lock is held.
                      moduleLockToken: held.get('foundation-modules') ?? null,
                      relativePath,
                    },
                  });
                },
              });
              return url;
            },
            async readText(path) {
              check();
              context.checkpoint();
              return files.readText(path);
            },
          };
        },
        files,
        network: send,
        protocolVersion: 3,
        stageId: () => `release-v3-${tag}-${++sequence}`,
      };
    } catch (error) {
      await dispose();
      throw error;
    }
  };
}
