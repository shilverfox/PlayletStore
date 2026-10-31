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
    validate(
      await bounded(binding.prepareIdentity(input), timeoutMs),
      input.identity,
      'prepared',
    );
    check(signal);
  };
  const provider: HostSessionDebugProvider = {
    capabilities: { durableIdentityCleanup: 1 },
    async closeIdentity(target, signal) {
      check(signal);
      const identity = parseIdentity(target),
        input = { identity, protocolVersion: 2 as const };
      let beginFailure: unknown;
      try {
        validate(
          await bounded(binding.beginIdentityCleanup(input), timeoutMs),
          identity,
          'pending',
        );
      } catch (error) {
        beginFailure = error;
      }
      const owned = controllers.get(hostSessionIdentityKey(identity));
      const results = await Promise.allSettled(
        [...(owned ?? [])].map((controller) =>
          bounded(controller.close(), timeoutMs),
        ),
      );
      // A native timeout may have persisted retirement before its observer failed.
      // Still cancel this realm's actual captured controllers, but no uncertain
      // begin result may become an ACK or invoke unproven namespace cleanup.
      if (beginFailure)
        throw beginFailure instanceof Error
          ? beginFailure
          : new Error('host-session-debug-begin-unknown');
      check(signal);
      // Complete native cleanup even when local cleanup/reload failed, but never
      // turn that local failure or an aborted observer into a session ACK.
      const result = receiptSchema.parse(
        await bounded(binding.completeIdentityCleanup(input), timeoutMs),
      );
      if (
        hostSessionIdentityKey(result.identity) !==
        hostSessionIdentityKey(identity)
      )
        throw new Error('host-session-debug-receipt');
      check(signal);
      if (result.status === 'restart-required')
        throw new SessionV2Error('restart-required');
      if (
        result.status !== 'completed' ||
        results.some((value) => value.status === 'rejected')
      )
        throw new Error('host-session-debug-cleanup-incomplete');
      controllers.delete(hostSessionIdentityKey(identity));
    },
    prepareIdentity,
  };
  return {
    ...provider,
    /** V3 owns native retirement separately. Drain only this host's captured JS controllers. */
    async settleControllers(target: HostSessionIdentity, signal: AbortSignal) {
      check(signal);
      const identity = parseIdentity(target);
      const key = hostSessionIdentityKey(identity);
      const captured = [...(controllers.get(key) ?? [])];
      const results = await Promise.allSettled(
        captured.map((controller) => bounded(controller.close(), timeoutMs)),
      );
      check(signal);
      if (results.some((result) => result.status === 'rejected'))
        throw new Error('host-session-debug-cleanup-incomplete');
      controllers.delete(key);
    },
    /** Persist the repair journal/quarantine mapping before either is created.
     * The stage has already been bound before download. Native validates all paths. */
    beforeCreateRepair(
      identity: HostSessionIdentity,
      captureFence: () => SessionFence,
    ) {
      const stable = parseIdentity(identity);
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
        const receipt = repairReceiptSchema.parse(
          await bounded(binding.registerIdentityRepair(input), timeoutMs),
        );
        for (const key of ['journal', 'stage', 'target', 'quarantine'] as const)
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
      validateSession(
        await bounded(binding.registerIdentityHandoff(input), timeoutMs),
        input,
        'registered',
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
      validateSession(
        await bounded(binding.clearIdentityHandoff(input), timeoutMs),
        input,
        'cleared',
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
      const receipt = consumeReceiptSchema.parse(
        await bounded(binding.consumeIdentityHandoff(input), timeoutMs),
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
          !receipt.handoff.link.startsWith('foundation-debug://session?url=') ||
          receipt.handoff.expiresAt <= Date.now())
      )
        throw new Error('host-session-debug-handoff-receipt');
      return receipt.handoff;
    },
    /** Use with NativeModuleStorage's beforeCreateStage. The stage is registered
     * durably BEFORE mkdir or download. The native registry verifies session owner. */
    beforeCreateStage(
      identity: HostSessionIdentity,
      captureFence: () => SessionFence,
    ) {
      const stable = parseIdentity(identity);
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
        const receipt = stageReceiptSchema.parse(
          await bounded(binding.registerIdentityStage(input), timeoutMs),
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
        key = hostSessionIdentityKey(stable);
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
              receipt = await bounded(
                binding.markIdentityExecuting(input),
                timeoutMs,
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
            validateSession(
              await bounded(binding.registerIdentitySession(input), timeoutMs),
              input,
              'registered',
            );
            check(signal);
          },
          beforeResolve: (signal) =>
            prepareIdentity(stable, captureFence(), signal),
        },
      });
      const owned = controllers.get(key) ?? new Set<DebugSessionController>();
      owned.add(controller);
      controllers.set(key, owned);
      return controller;
    },
  };
}
async function bounded<T>(pending: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('host-session-debug-timeout'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function check(signal: AbortSignal) {
  if (signal.aborted) throw new DebugControllerError('cancelled');
}
