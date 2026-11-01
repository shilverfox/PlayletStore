import type {
  DebugControllerOptions,
  DebugSessionController,
} from '@foundation/debug/controller';
import type { RepairRegistration } from '@foundation/module-runtime/repair-transactions';
import type { SessionFence } from '@foundation/session/fenced-v2';
import type {
  HostSessionDebugProvider,
  HostSessionIdentity,
} from './host-session.ts';

import { z } from 'zod';

import { DebugControllerError } from '@foundation/debug/errors';
import { SessionV2Error } from '@foundation/session/fenced-v2';
import { hostSessionIdentityKey } from './host-session.ts';

export type DebugIdentityHandoff = {
  debugSessionId: string;
  digest: string;
  expiresAt: number;
  link: string;
  moduleId: string;
  namespace: string;
};
type Current = {
  fence: SessionFence;
  identity: HostSessionIdentity;
  protocolVersion: 2;
};
type DebugOwner = { moduleId: string; sessionId: string };
type OwnedSession = {
  debugSessionId: string;
  moduleId: string;
  namespace: string;
} & Current;
/** Every mutation uses Boot→Session lock and an installation-bound encrypted
 * registry. First bootstrap must prove no legacy debug files/handoff exist.
 * Missing/corrupt metadata is migration-required; never bootstrap over it. */
export type NativeDebugIdentityBinding = {
  clearIdentityHandoff(
    input: { digest: string; owner: DebugOwner } & OwnedSession,
  ): Promise<unknown>;
  consumeIdentityHandoff(
    input: { owner: DebugOwner } & Current,
  ): Promise<unknown>;
  getIdentityCapabilities(input: { protocolVersion: 2 }): Promise<unknown>;
  markIdentityExecuting(input: OwnedSession): Promise<unknown>;
  prepareIdentity(input: Current): Promise<unknown>;
  registerIdentityHandoff(
    input: {
      digest: string;
      expiresAt: number;
      link: string;
      owner: DebugOwner;
    } & OwnedSession,
  ): Promise<unknown>;
  registerIdentityRepair(
    input: OwnedSession & RepairRegistration,
  ): Promise<unknown>;
  registerIdentitySession(
    input: { owner: { moduleId: string; sessionId: string } } & OwnedSession,
  ): Promise<unknown>;
  registerIdentityStage(
    input: { stage: string } & OwnedSession,
  ): Promise<unknown>;
  /** Persist retirement before cancelling reachable exact identity's native owners. */
  beginIdentityCleanup(input: {
    identity: HostSessionIdentity;
    protocolVersion: 2;
  }): Promise<unknown>;
  /** Under module-store lock remove only registered exact namespace/stages, then
   * finalize in session registry. Executed current realm => restart-required. */
  completeIdentityCleanup(input: {
    identity: HostSessionIdentity;
    protocolVersion: 2;
  }): Promise<unknown>;
};
const MAX_ID_LENGTH = 256;
const MAX_LINK_LENGTH = 16_384;
const MAX_CONTROLLERS = 64;
const DEFAULT_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 60_000;
const id = z.string().min(1).max(MAX_ID_LENGTH);
const identitySchema = z
  .object({
    accountId: id.nullable(),
    appId: id,
    environment: z.enum(['development', 'staging', 'production']),
    generation: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    installation: id,
  })
  .strict();
const capabilitySchema = z
  .object({
    durableIdentityCleanup: z.literal(true),
    legacyInventory: z.literal(true),
    protocolVersion: z.literal(2),
    sessionFence: z.literal(true),
  })
  .strict();
const receiptSchema = z
  .object({
    identity: identitySchema,
    protocolVersion: z.literal(2),
    status: z.enum([
      'prepared',
      'registered',
      'executing',
      'pending',
      'completed',
      'restart-required',
      'cleared',
    ]),
  })
  .strict();
const sessionReceiptSchema = receiptSchema
  .extend({ debugSessionId: id, namespace: id })
  .strict();
const stageReceiptSchema = sessionReceiptSchema.extend({ stage: id }).strict();
const repairReceiptSchema = sessionReceiptSchema
  .extend({ journal: id, quarantine: id, stage: id, target: id })
  .strict();
const handoffSchema = z
  .object({
    debugSessionId: id,
    digest: z.string().regex(/^[\da-f]{64}$/),
    expiresAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    link: z.string().min(1).max(MAX_LINK_LENGTH),
    moduleId: id,
    namespace: id,
  })
  .strict();
const consumeReceiptSchema = z
  .object({
    handoff: handoffSchema.nullable(),
    identity: identitySchema,
    protocolVersion: z.literal(2),
    status: z.enum(['consumed', 'empty']),
  })
  .strict();
export type DebugControllerFactory = (
  options: DebugControllerOptions,
) => DebugSessionController;
export type DurableHostSessionDebugOptions = {
  appId: string;
  environment: HostSessionIdentity['environment'];
  timeoutMs?: number;
  controllerFactory?: DebugControllerFactory;
};
export async function createDurableHostSessionDebugProvider(
  binding: NativeDebugIdentityBinding,
  options: DurableHostSessionDebugOptions,
) {
  const candidate = binding as Partial<NativeDebugIdentityBinding> | undefined;
  if (
    !candidate ||
    [
      'getIdentityCapabilities',
      'clearIdentityHandoff',
      'prepareIdentity',
      'registerIdentitySession',
      'registerIdentityStage',
      'registerIdentityRepair',
      'registerIdentityHandoff',
      'consumeIdentityHandoff',
      'markIdentityExecuting',
      'beginIdentityCleanup',
      'completeIdentityCleanup',
    ].some(
      (method) =>
        typeof candidate[method as keyof NativeDebugIdentityBinding] !==
        'function',
    )
  )
    throw new Error('host-session-debug-unsupported');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > MAX_TIMEOUT_MS
  )
    throw new Error('host-session-debug-timeout');
  capabilitySchema.parse(
    await bounded(
      binding.getIdentityCapabilities({ protocolVersion: 2 }),
      timeoutMs,
    ),
  );
  const controllers = new Map<string, Set<DebugSessionController>>();
  type IdentityWork = {
    jobs: Set<Promise<unknown>>;
    retiring: boolean;
    uncertain: boolean;
    closing: Map<
      DebugSessionController,
      {
        promise: Promise<void>;
        status: 'pending' | 'fulfilled' | 'rejected';
      }
    >;
    retirement?: Promise<void>;
    retirementNative?: boolean;
  };
  const workByIdentity = new Map<string, IdentityWork>();
  function workFor(identity: HostSessionIdentity) {
    const key = hostSessionIdentityKey(identity);
    let work = workByIdentity.get(key);
    if (!work) {
      work = {
        jobs: new Set(),
        retiring: false,
        uncertain: false,
        closing: new Map(),
      };
      workByIdentity.set(key, work);
    }
    return work;
  }
  function producer(work: IdentityWork) {
    if (work.retiring || work.uncertain)
      throw new Error('host-session-debug-retiring');
  }
  function track<T>(
    work: IdentityWork,
    job: () => Promise<T>,
    positive = false,
  ) {
    if (positive) producer(work);
    // Register before dispatch, including synchronous bridge throws. Retiring
    // identities cannot start a positive job queued in an earlier microtask.
    const raw = Promise.resolve().then(() => {
      if (positive) producer(work);
      return job();
    });
    work.jobs.add(raw);
    void raw.then(
      () => work.jobs.delete(raw),
      () => work.jobs.delete(raw),
    );
    return raw;
  }
  async function mutate<T>(
    work: IdentityWork,
    job: (receive: <V>(pending: Promise<V>) => Promise<V>) => Promise<T>,
    signal?: AbortSignal,
    positive = true,
  ): Promise<T> {
    if (signal) check(signal);
    const raw = track(
      work,
      async () => {
        let replied = false;
        const receive = async <V>(pending: Promise<V>): Promise<V> => {
          // A native rejection never enters receipt validation. Only a resolved
          // reply followed by local validation failure has an unproven outcome.
          const value = await pending;
          replied = true;
          return value;
        };
        try {
          return await job(receive);
        } catch (error) {
          if (replied) work.uncertain = true;
          throw error;
        }
      },
      positive,
    );
    try {
      const result = await bounded(
        raw,
        timeoutMs,
        () => {
          work.uncertain = true;
        },
        signal,
      );
      if (signal) check(signal);
      if (positive) producer(work);
      return result;
    } catch (error) {
      if (signal?.aborted) work.uncertain = true;
      throw error;
    }
  }
  async function drain(work: IdentityWork) {
    // Close callbacks may dispatch more native work while unwinding. Retain all
    // originals and reach a fixed point instead of trusting a pending snapshot.
    while (work.jobs.size) await Promise.allSettled([...work.jobs]);
  }
  function closeControllers(
    identity: HostSessionIdentity,
    work: IdentityWork,
    retrySettledFailure = false,
  ) {
    for (const controller of controllers.get(
      hostSessionIdentityKey(identity),
    ) ?? []) {
      const prior = work.closing.get(controller);
      if (prior && !(retrySettledFailure && prior.status === 'rejected'))
        continue;
      const record = {
        promise: track(work, () => controller.close()),
        status: 'pending' as 'pending' | 'fulfilled' | 'rejected',
      };
      work.closing.set(controller, record);
      void record.promise.then(
        () => {
          record.status = 'fulfilled';
        },
        () => {
          record.status = 'rejected';
        },
      );
    }
  }
  async function retire(
    identity: HostSessionIdentity,
    signal: AbortSignal,
    native: boolean,
  ) {
    check(signal);
    const key = hostSessionIdentityKey(identity),
      work = workFor(identity);
    work.retiring = true;
    if (native && work.retirement && !work.retirementNative) {
      // A local-only V3 drain is not a native retirement receipt. Join its real
      // completion, then perform the requested exact native cleanup separately.
      await bounded(
        work.retirement,
        timeoutMs,
        () => {
          work.uncertain = true;
          closeControllers(identity, work);
        },
        signal,
      );
      return retire(identity, signal, true);
    }
    if (!work.retirement) {
      work.retirementNative = native;
      const raw = (async () => {
        const begin = native
          ? track(work, async () => {
              validate(
                await binding.beginIdentityCleanup({
                  identity,
                  protocolVersion: 2,
                }),
                identity,
                'pending',
              );
            })
          : undefined;
        const beginResult = begin ? await Promise.allSettled([begin]) : [];
        // Confirmed native retirement precedes cancellation on the normal path.
        // An observer timeout/abort below still cancels captured controllers
        // without pretending that an uncertain begin was acknowledged.
        closeControllers(identity, work, true);
        await drain(work);
        const local = await Promise.allSettled(
          [...work.closing.values()].map((record) => record.promise),
        );
        if (beginResult[0]?.status === 'rejected') throw beginResult[0].reason;
        check(signal);
        if (local.some((result) => result.status === 'rejected'))
          throw new Error('host-session-debug-cleanup-incomplete');
        if (native) {
          const result = await track(work, async () => {
            const receipt = receiptSchema.parse(
              await binding.completeIdentityCleanup({
                identity,
                protocolVersion: 2,
              }),
            );
            if (hostSessionIdentityKey(receipt.identity) !== key)
              throw new Error('host-session-debug-receipt');
            return receipt;
          });
          check(signal);
          if (result.status === 'restart-required')
            throw new SessionV2Error('restart-required');
          if (result.status !== 'completed')
            throw new Error('host-session-debug-cleanup-incomplete');
        }
        check(signal);
        controllers.delete(key);
        // Captured factories retain their retiring work object. New identities
        // get independent ownership; completed history need not grow forever.
        if (workByIdentity.get(key) === work) workByIdentity.delete(key);
      })();
      work.retirement = raw;
      void raw.then(
        () => {
          if (work.retirement === raw) work.retirement = undefined;
        },
        () => {
          if (work.retirement === raw) work.retirement = undefined;
        },
      );
    }
    await bounded(
      work.retirement,
      timeoutMs,
      () => {
        work.uncertain = true;
        closeControllers(identity, work);
      },
      signal,
    );
    check(signal);
  }
  const parseIdentity = (target: HostSessionIdentity) => {
    const stable = identitySchema.parse(target);
    if (
      stable.appId !== options.appId ||
      stable.environment !== options.environment
    )
      throw new Error('host-session-debug-scope');
    return stable;
  };
  const current = (
    identity: HostSessionIdentity,
    fence: SessionFence,
  ): Current => {
    const stable = parseIdentity(identity);
    if (
      fence.installation !== stable.installation ||
      fence.environment !== stable.environment ||
      fence.generation !== stable.generation
    )
      throw new Error('host-session-debug-stale');
    return { fence: { ...fence }, identity: stable, protocolVersion: 2 };
  };
  const validate = (
    raw: unknown,
    identity: HostSessionIdentity,
    status: z.infer<typeof receiptSchema>['status'],
  ) => {
    const result = receiptSchema.parse(raw);
    if (
      hostSessionIdentityKey(result.identity) !==
        hostSessionIdentityKey(identity) ||
      result.status !== status
    )
      throw new Error('host-session-debug-receipt');
    return result;
  };
  const validateSession = (
    raw: unknown,
    input: OwnedSession,
    status: 'cleared' | 'executing' | 'registered',
  ) => {
    const result = sessionReceiptSchema.parse(raw);
    if (
      hostSessionIdentityKey(result.identity) !==
        hostSessionIdentityKey(input.identity) ||
      result.status !== status ||
      result.namespace !== input.namespace ||
      result.debugSessionId !== input.debugSessionId
    )
      throw new Error('host-session-debug-receipt');
  };
  const prepareIdentity: HostSessionDebugProvider['prepareIdentity'] = async (
    identity,
    fence,
    signal,
  ) => {
    check(signal);
    const input = current(identity, fence);
    await mutate(
      workFor(input.identity),
      async (receive) => {
        validate(
          await receive(binding.prepareIdentity(input)),
          input.identity,
          'prepared',
        );
      },
      signal,
    );
    check(signal);
  };
  const provider: HostSessionDebugProvider = {
    capabilities: { durableIdentityCleanup: 1 },
    async closeIdentity(target, signal) {
      await retire(parseIdentity(target), signal, true);
    },
    prepareIdentity,
  };
  return {
    ...provider,
    /** V3 owns native retirement separately. Drain only this host's captured JS controllers. */
    async settleControllers(target: HostSessionIdentity, signal: AbortSignal) {
      await retire(parseIdentity(target), signal, false);
    },
    /** Persist the repair journal/quarantine mapping before either is created.
     * The stage has already been bound before download. Native validates all paths. */
    beforeCreateRepair(
      identity: HostSessionIdentity,
      captureFence: () => SessionFence,
    ) {
      const stable = parseIdentity(identity),
        work = workFor(stable);
      return async (namespace: string, registration: RepairRegistration) => {
        const match = /^debug\/([\dA-Za-z][\w.-]*)\/([\dA-Za-z][\w.-]*)$/.exec(
          namespace,
        );
        if (!match) throw new Error('host-session-debug-repair');
        const input = {
          ...current(stable, captureFence()),
          debugSessionId: match[1],
          moduleId: match[2],
          namespace,
          ...registration,
        };
        await mutate(work, async (receive) => {
          const receipt = repairReceiptSchema.parse(
            await receive(binding.registerIdentityRepair(input)),
          );
          for (const key of [
            'journal',
            'stage',
            'target',
            'quarantine',
          ] as const)
            if (receipt[key] !== registration[key])
              throw new Error('host-session-debug-repair-receipt');
          validateSession(
            {
              debugSessionId: receipt.debugSessionId,
              identity: receipt.identity,
              namespace: receipt.namespace,
              protocolVersion: receipt.protocolVersion,
              status: receipt.status,
            },
            input,
            'registered',
          );
        });
      };
    },
    /** Before reload: persist only an exact identity/session's validated link.
     * Digest is computed by the caller's native Security.sha256, rechecked natively. */
    async registerHandoff(
      identity: HostSessionIdentity,
      captureFence: () => SessionFence,
      owner: DebugOwner,
      handoff: DebugIdentityHandoff,
      signal: AbortSignal,
    ) {
      check(signal);
      const stable = parseIdentity(identity),
        value = handoffSchema.parse(handoff);
      if (
        value.namespace !== `debug/${value.debugSessionId}/${value.moduleId}` ||
        !value.link.startsWith('foundation-debug://session?url=') ||
        value.expiresAt <= Date.now()
      )
        throw new Error('host-session-debug-handoff');
      const input = {
        ...current(stable, captureFence()),
        ...value,
        owner: { ...owner },
      };
      await mutate(
        workFor(stable),
        async (receive) => {
          validateSession(
            await receive(binding.registerIdentityHandoff(input)),
            input,
            'registered',
          );
        },
        signal,
      );
      check(signal);
    },
    /** Explicit exit or confirmed reload rejection only. Native verifies current
     * fence and exact saved owner+digest; ordinary unmount/reload must retain it. */
    async clearHandoff(
      identity: HostSessionIdentity,
      captureFence: () => SessionFence,
      owner: DebugOwner,
      handoff: Pick<
        DebugIdentityHandoff,
        'debugSessionId' | 'digest' | 'moduleId' | 'namespace'
      >,
      signal: AbortSignal,
    ): Promise<void> {
      check(signal);
      const fence = { ...captureFence() },
        stable = parseIdentity(identity);
      if (
        fence.installation !== stable.installation ||
        fence.environment !== stable.environment
      )
        throw new Error('host-session-debug-stale');
      const { debugSessionId, digest, moduleId, namespace } = handoff;
      const selected = handoffSchema
        .pick({
          debugSessionId: true,
          digest: true,
          moduleId: true,
          namespace: true,
        })
        .parse({ debugSessionId, digest, moduleId, namespace });
      if (namespace !== `debug/${debugSessionId}/${moduleId}`)
        throw new Error('host-session-debug-handoff');
      const input = {
        fence,
        identity: stable,
        owner: { ...owner },
        protocolVersion: 2 as const,
        ...selected,
      };
      await mutate(
        workFor(stable),
        async (receive) => {
          validateSession(
            await receive(binding.clearIdentityHandoff(input)),
            input,
            'cleared',
          );
        },
        signal,
        false,
      );
      check(signal);
    },
    /** After validated restore commits: native consumes escrow atomically once and
     * binds its namespace to this realm/owner. A crash after consume requires rescan. */
    async consumeHandoff(
      identity: HostSessionIdentity,
      captureFence: () => SessionFence,
      owner: DebugOwner,
      signal: AbortSignal,
    ): Promise<DebugIdentityHandoff | null> {
      check(signal);
      const input = {
        ...current(identity, captureFence()),
        owner: { ...owner },
      };
      return mutate(
        workFor(input.identity),
        async (receive) => {
          const receipt = consumeReceiptSchema.parse(
            await receive(binding.consumeIdentityHandoff(input)),
          );
          if (
            hostSessionIdentityKey(receipt.identity) !==
              hostSessionIdentityKey(input.identity) ||
            (receipt.status === 'empty') !== (receipt.handoff === null)
          )
            throw new Error('host-session-debug-handoff-receipt');
          check(signal);
          if (
            receipt.handoff &&
            (receipt.handoff.namespace !==
              `debug/${receipt.handoff.debugSessionId}/${receipt.handoff.moduleId}` ||
              !receipt.handoff.link.startsWith(
                'foundation-debug://session?url=',
              ) ||
              receipt.handoff.expiresAt <= Date.now())
          )
            throw new Error('host-session-debug-handoff-receipt');
          return receipt.handoff;
        },
        signal,
      );
    },
    /** Use with NativeModuleStorage's beforeCreateStage. The stage is registered
     * durably BEFORE mkdir or download. The native registry verifies session owner. */
    beforeCreateStage(
      identity: HostSessionIdentity,
      captureFence: () => SessionFence,
    ) {
      const stable = parseIdentity(identity),
        work = workFor(stable);
      return async (namespace: string, stage: string) => {
        const match = /^debug\/([\dA-Za-z][\w.-]*)\/([\dA-Za-z][\w.-]*)$/.exec(
          namespace,
        );
        if (
          !match ||
          !/^staging\/modules-debug-v2-[\dA-Za-z][\w.-]*$/.test(stage)
        )
          throw new Error('host-session-debug-stage');
        const input = {
          ...current(stable, captureFence()),
          debugSessionId: match[1],
          moduleId: match[2],
          namespace,
          stage,
        };
        await mutate(work, async (receive) => {
          const receipt = stageReceiptSchema.parse(
            await receive(binding.registerIdentityStage(input)),
          );
          if (receipt.stage !== stage)
            throw new Error('host-session-debug-stage-receipt');
          validateSession(
            {
              debugSessionId: receipt.debugSessionId,
              identity: receipt.identity,
              namespace: receipt.namespace,
              protocolVersion: receipt.protocolVersion,
              status: receipt.status,
            },
            input,
            'registered',
          );
        });
      };
    },
    createController(
      identity: HostSessionIdentity,
      captureFence: () => SessionFence,
      controllerOptions: Omit<DebugControllerOptions, 'identityOwnership'>,
    ) {
      if (!options.controllerFactory)
        throw new Error('host-session-debug-controller-unavailable');
      const stable = parseIdentity(identity),
        key = hostSessionIdentityKey(stable),
        work = workFor(stable);
      producer(work);
      if (
        [...controllers.values()].reduce(
          (count, values) => count + values.size,
          0,
        ) >= MAX_CONTROLLERS
      )
        throw new Error('host-session-debug-controller-capacity');
      const controller = options.controllerFactory({
        ...controllerOptions,
        identityOwnership: {
          async beforeExecute(session, namespace, signal) {
            check(signal);
            const input = {
              ...current(stable, captureFence()),
              debugSessionId: session.sessionId,
              moduleId: session.moduleId,
              namespace,
            };
            let receipt: unknown;
            try {
              await mutate(
                work,
                async (receive) => {
                  receipt = await receive(binding.markIdentityExecuting(input));
                  validateSession(receipt, input, 'executing');
                },
                signal,
              );
            } catch (error) {
              if (
                error &&
                typeof error === 'object' &&
                'code' in error &&
                error.code === 'E_RESTART_REQUIRED'
              )
                throw new DebugControllerError('reload-required');
              throw error instanceof Error
                ? error
                : new Error('host-session-debug-execution-rejected');
            }
            validateSession(receipt, input, 'executing');
            check(signal);
          },
          async beforeInstall(session, namespace, signal) {
            check(signal);
            const input = {
              ...current(stable, captureFence()),
              debugSessionId: session.sessionId,
              moduleId: session.moduleId,
              namespace,
              owner: controllerOptions.owner.identity,
            };
            await mutate(
              work,
              async (receive) => {
                validateSession(
                  await receive(binding.registerIdentitySession(input)),
                  input,
                  'registered',
                );
              },
              signal,
            );
            check(signal);
          },
          beforeResolve: (signal) => {
            producer(work);
            return prepareIdentity(stable, captureFence(), signal);
          },
        },
      });
      const owned = controllers.get(key) ?? new Set<DebugSessionController>();
      owned.add(controller);
      controllers.set(key, owned);
      return controller;
    },
  };
}
async function bounded<T>(
  pending: Promise<T>,
  timeoutMs: number,
  onObserverFailure?: () => void,
  signal?: AbortSignal,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        abort = () => {
          onObserverFailure?.();
          reject(new DebugControllerError('cancelled'));
        };
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) {
          abort();
          return;
        }
        timer = setTimeout(() => {
          onObserverFailure?.();
          reject(new Error('host-session-debug-timeout'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
  }
}
function check(signal: AbortSignal) {
  if (signal.aborted) throw new DebugControllerError('cancelled');
}
