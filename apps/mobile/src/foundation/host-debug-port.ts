import type { DebugIdentityHandoff } from './host-session-identity';
import type { DebugControllerOptions } from '@foundation/debug/controller';
import type { RepairRegistration } from '@foundation/module-runtime/repair-transactions';

import { DebugSessionController } from '@foundation/debug/controller';

export type DebugOwner = Readonly<{ moduleId: string; sessionId: string }>;
export type DebugRequest = {
  headers: Record<string, string>;
  method: string;
  requestId: string;
  url: string;
};
/** Only physical debug work and revocable ownership; no persistent Session promises. */
export type HostDebugPort = {
  beforeCreateRepair(): (
    namespace: string,
    registration: RepairRegistration,
  ) => Promise<void>;
  beforeCreateStage(): (namespace: string, stage: string) => Promise<void>;
  bindOwner(owner: DebugOwner): void;
  clearHandoff(
    owner: DebugOwner,
    handoff: DebugIdentityHandoff,
    signal: AbortSignal,
  ): Promise<void>;
  consumeHandoff(
    owner: DebugOwner,
    signal: AbortSignal,
  ): Promise<DebugIdentityHandoff | undefined>;
  createController(
    options: Omit<DebugControllerOptions, 'identityOwnership'>,
  ): DebugSessionController;
  dispose(): Promise<void>;
  download(
    input: {
      destinationHandle: string;
      expectedSize: number;
      signal: AbortSignal;
      url: string;
    },
    session: { moduleId: string; sessionId: string },
    lock: string,
  ): Promise<void>;
  evaluate(input: Record<string, unknown>): boolean;
  file<T>(operation: string, input: Record<string, unknown>): Promise<T>;
  prepareIdentity(signal: AbortSignal): Promise<void>;
  registerHandoff(
    owner: DebugOwner,
    handoff: DebugIdentityHandoff,
    signal: AbortSignal,
  ): Promise<void>;
  request(
    input: DebugRequest,
    signal: AbortSignal,
  ): Promise<{
    bodyText: string;
    headers: Record<string, string>;
    status: number;
  }>;
};
export type PortableDebugBinding = {
  cancelLite(requestId: string): Promise<void>;
  commandLite(
    operation: string,
    input: Record<string, unknown>,
  ): Promise<unknown>;
  downloadLite(input: Record<string, unknown>): Promise<unknown>;
  evaluateLite(input: Record<string, unknown>): boolean;
  fileLite(input: Record<string, unknown>): Promise<unknown>;
  requestLite(input: Record<string, unknown>): Promise<unknown>;
};
let portableDebugSequence = 0;
/** Native owns whitelist, trusted origins, installed manifest and physical cancellation. */
export function createLiteHostDebugPort(
  resources: { capture(): unknown; signal: AbortSignal },
  native: PortableDebugBinding,
): HostDebugPort {
  const physical = new Set<Promise<unknown>>();
  const track = <T>(promise: Promise<T>): Promise<T> => {
    physical.add(promise);
    void promise.then(
      () => physical.delete(promise),
      () => physical.delete(promise),
    );
    return promise;
  };
  const jobs = new Map<string, { cancel(): void; settled: Promise<unknown> }>();
  const current = () => ({ ticket: resources.capture() });
  const command = async (
    operation: string,
    input: Record<string, unknown> = {},
  ) => {
    if (resources.signal.aborted) throw new Error('debug-owner-ended');
    return native.commandLite(operation, { ...current(), ...input });
  };
  const cancellable = async <T>(
    signal: AbortSignal,
    work: (id: string) => Promise<T>,
  ) => {
    const id = `debug-${Date.now()}-${++portableDebugSequence}`;
    const cancel = () => {
      void native.cancelLite(id);
    };
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) {
      signal.removeEventListener('abort', cancel);
      throw new Error('debug-entry-cancelled');
    }
    const settled = work(id);
    jobs.set(id, { cancel, settled });
    try {
      const result = await settled;
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- signal can abort while awaiting work(id).
      if (signal.aborted) throw new Error('debug-entry-cancelled');
      return result;
    } finally {
      jobs.delete(id);
      signal.removeEventListener('abort', cancel);
    }
  };
  const registerRepair = async (
    namespace: string,
    registration: RepairRegistration,
  ) => {
    await command('repair', { namespace, ...registration });
  };
  const registerStage = async (namespace: string, stage: string) => {
    await command('stage', { namespace, stage });
  };
  return {
    beforeCreateRepair: () => registerRepair,
    beforeCreateStage: () => registerStage,
    bindOwner: () => {},
    clearHandoff: async (owner, handoff) => {
      await command('handoff-clear', { owner, ...handoff });
    },
    consumeHandoff: async (owner) =>
      (await command('handoff-consume', { owner })) as
        | DebugIdentityHandoff
        | undefined,
    createController: (options) =>
      new DebugSessionController({
        ...options,
        identityOwnership: {
          beforeExecute: async (session, namespace) => {
            await command('executing', {
              debugSessionId: session.sessionId,
              moduleId: session.moduleId,
              namespace,
            });
          },
          beforeInstall: async (session, namespace) => {
            await command('register', {
              debugSessionId: session.sessionId,
              moduleId: session.moduleId,
              namespace,
              owner: options.owner.identity,
            });
          },
          beforeResolve: async () => {
            await command('prepare');
          },
        },
      }),
    dispose: async () => {
      const pending = [...jobs.values()];
      for (const job of pending) job.cancel();
      await Promise.allSettled([
        ...pending.map((job) => job.settled),
        ...physical,
      ]);
      if (!resources.signal.aborted) await command('drain');
    },
    async download(input, session, lock) {
      const match =
        /^(staging\/modules-debug-v2-[\dA-Za-z][\w.-]*)\/(.+)$/.exec(
          input.destinationHandle,
        );
      if (!match) throw new Error('debug-transfer-owner');
      await cancellable(input.signal, (requestId) =>
        native.downloadLite({
          ...current(),
          debugSessionId: session.sessionId,
          expectedSize: input.expectedSize,
          moduleId: session.moduleId,
          moduleLockToken: lock,
          namespace: `debug/${session.sessionId}/${session.moduleId}`,
          relativePath: match[2],
          requestId,
          stage: match[1],
          url: input.url,
        }),
      );
    },
    evaluate: (input) => native.evaluateLite({ ...current(), ...input }),
    file: (operation, input) =>
      track(native.fileLite({ ...current(), operation, ...input })) as never,
    prepareIdentity: async () => {
      await command('prepare');
    },
    registerHandoff: async (owner, handoff) => {
      await command('handoff-register', { owner, ...handoff });
    },
    request: (input, signal) =>
      cancellable(signal, (requestId) =>
        native.requestLite({ ...current(), ...input, requestId }),
      ) as never,
  };
}
