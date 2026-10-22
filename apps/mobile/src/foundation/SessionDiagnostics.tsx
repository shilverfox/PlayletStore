import type { NativeBootBinding } from '../../../../packages/foundation-boot/src/index.ts';
import type {
  PublicSessionV2,
  SessionV2Request,
} from '../../../../packages/foundation-session/src/fenced-v2.ts';

import { useEffect, useState } from 'react';
import { NativeModules, Platform, Text } from 'react-native';
import { z } from 'zod';

import { createNativeBoot } from '../../../../packages/foundation-boot/src/index.ts';
import {
  CLEANUP_DOMAINS,
  validatePublicSessionV2,
} from '../../../../packages/foundation-session/src/fenced-v2.ts';

const REPORT = 'staging/session-diagnostic-report.json';
const SECRET_TTL = 60_000;
const COLD_WINDOW = 5000;
const STATE_LIMIT = 40;
const ACCESS = 'SYNTHETIC-NATIVE-LEDGER-ONLY-ACCESS';
const REFRESH = 'SYNTHETIC-NATIVE-LEDGER-ONLY-REFRESH';
const receiptSchema = z
  .object({
    code: z.enum([
      'OK',
      'STALE_FENCE',
      'STORAGE_UNAVAILABLE',
      'CLEANUP_REQUIRED',
      'EXPIRED',
      'CANCELLED',
    ]),
    operationId: z.string(),
    state: z.unknown().transform(validatePublicSessionV2),
    status: z.enum(['pending', 'committed', 'rejected']),
    ticket: z.string().nullable(),
  })
  .strict();
const responseSchema = z
  .object({
    cleanupPrevious: z.unknown().transform(validatePublicSessionV2).optional(),
    receipt: receiptSchema,
    restoreCandidate: z.unknown().optional(),
  })
  .strict();
const candidateSchema = z
  .object({
    accountId: z.string(),
    credentials: z
      .object({
        accessToken: z.string(),
        expiresAt: z.number(),
        refreshToken: z.string().optional(),
      })
      .strict(),
  })
  .strict();
const capabilitiesSchema = z
  .object({
    atomicFence: z.literal(true),
    operationReceipts: z.literal(true),
    protocolVersion: z.literal(2),
    secureTombstone: z.literal(true),
  })
  .strict();
type Binding = {
  attach(input: unknown): Promise<unknown>;
  execute(input: unknown): Promise<unknown>;
  getCapabilities(input: unknown): Promise<unknown>;
  inspect(input: unknown): Promise<unknown>;
};
function nullValue(): null {
  // eslint-disable-next-line unicorn/no-null -- v2 requires explicit JSON null for anonymous credentials.
  return null;
}

/** Synthetic operator protocol probe. ACK here does NOT claim real host resource cleanup. */
export default function SessionDiagnostics() {
  const [status, setStatus] = useState('pending');
  useEffect(() => {
    let alive = true,
      completed = false,
      permitted = false;
    let serial = 0;
    let phase = 'initializing';
    let writer = Promise.resolve();
    let current: PublicSessionV2 | undefined;
    const rows: Record<string, boolean> = {};
    const publicStates: PublicSessionV2[] = [];
    const run = `session-diagnostic-${Date.now()}`;
    const native = NativeModules.FoundationSession as Binding;
    const debug = NativeModules.FoundationDebug as {
      getCapabilities(): Promise<{ internalHost: boolean }>;
    };
    const files = NativeModules.FoundationFiles as {
      writeTextAtomic(path: string, value: string): Promise<void>;
    };
    const controller = new AbortController();
    let initialPhase: string | undefined;
    const persist = () => {
      if (!alive || !permitted) return;
      const report = JSON.stringify({
        completed,
        diagnosticPhase: phase,
        initialPhase,
        nativeProtocolOnly: true,
        observedAt: Date.now(),
        operatorACK: true,
        platform: Platform.OS,
        publicStates: [...publicStates],
        receiptCapacityStressTested: false,
        rows: { ...rows },
        schemaVersion: 1,
      });
      writer = writer
        .then(() => files.writeTextAtomic(REPORT, report))
        .catch(() => {
          if (alive) setStatus('report-write-failed');
        });
      setStatus(
        `${phase} · ${Object.values(rows).filter(Boolean).length}/${Object.keys(rows).length}`,
      );
    };
    const check = (name: string, value: boolean) => {
      rows[name] = value;
      persist();
    };
    const guard = () => {
      if (controller.signal.aborted) throw new Error('disposed');
    };
    const save = (state: PublicSessionV2) => {
      current = state;
      publicStates.push(state);
      if (publicStates.length > STATE_LIMIT) publicStates.shift();
      persist();
    };
    const state = () => {
      guard();
      if (!current) throw new Error('not-attached');
      return current;
    };
    const identity = () => `${run}-${++serial}`;
    const execute = async (request: SessionV2Request) => {
      guard();
      const value = responseSchema.parse(await native.execute(request));
      guard();
      if (value.receipt.operationId !== request.operationId)
        throw new Error('receipt-operation');
      save(value.receipt.state);
      return value;
    };
    const rejects = async (work: () => Promise<unknown>) => {
      try {
        await work();
        return false;
      } catch {
        return true;
      }
    };
    const committed = (reply: z.infer<typeof responseSchema>) => {
      if (reply.receipt.status !== 'committed' || reply.receipt.code !== 'OK')
        throw new Error('operation-rejected');
    };
    const begin = async (intent: 'logout' | 'restore' | 'switch') => {
      const reply = await execute({
        fence: state().fence,
        intent,
        kind: 'begin',
        nextEnvironment: 'development',
        operationId: identity(),
        protocolVersion: 2,
      });
      committed(reply);
      return reply;
    };
    const ticket = (reply: z.infer<typeof responseSchema>) => {
      if (!reply.receipt.ticket) throw new Error('missing-ticket');
      return reply.receipt.ticket;
    };
    const operatorACK = async (value: string) => {
      const reply = await execute({
        completed: CLEANUP_DOMAINS,
        fence: state().fence,
        kind: 'acknowledgeCleanup',
        operationId: identity(),
        protocolVersion: 2,
        ticket: value,
      });
      committed(reply);
    };
    const candidateMatches = (raw: unknown) => {
      const parsed = candidateSchema.safeParse(raw);
      return (
        parsed.success &&
        parsed.data.accountId === 'synthetic-diagnostic' &&
        parsed.data.credentials.accessToken === ACCESS &&
        parsed.data.credentials.refreshToken === REFRESH
      );
    };
    const probe = async () => {
      const capabilities = await debug.getCapabilities();
      permitted = capabilities.internalHost;
      if (!permitted) return;
      guard();
      capabilitiesSchema.parse(
        await native.getCapabilities({ protocolVersion: 2 }),
      );
      check('capabilitiesStrict', true);
      const boot = await createNativeBoot(
        NativeModules.FoundationBoot as NativeBootBinding,
      ).attach();
      guard();
      save(
        validatePublicSessionV2(
          await native.attach({
            bootId: boot.bootId,
            environment: 'development',
            protocolVersion: 2,
          }),
        ),
      );
      initialPhase = state().phase;
      check('attachBootMatches', state().fence.bootId === boot.bootId);
      check(
        'unknownOperationRejected',
        await rejects(() =>
          native.inspect({
            bootId: boot.bootId,
            environment: 'development',
            operationId: `${run}-unknown`,
            protocolVersion: 2,
          }),
        ),
      );
      check(
        'invalidProtocolRejected',
        await rejects(() => native.getCapabilities({ protocolVersion: 3 })),
      );
      check(
        'invalidEnvironmentRejected',
        await rejects(() =>
          native.execute({
            fence: state().fence,
            intent: 'restore',
            kind: 'begin',
            nextEnvironment: 'arbitrary-environment',
            operationId: identity(),
            protocolVersion: 2,
          }),
        ),
      );
      const original = state();
      const first = {
        fence: original.fence,
        intent: 'restore' as const,
        kind: 'begin' as const,
        nextEnvironment: 'development',
        operationId: identity(),
        protocolVersion: 2 as const,
      };
      const second = { ...first, operationId: identity() };
      const results = await Promise.all([
        native.execute(first),
        native.execute(second),
      ]);
      guard();
      const replies = results.map((raw) => responseSchema.parse(raw));
      const winner = replies.find(
        (reply) => reply.receipt.status === 'committed',
      );
      const loser = replies.find(
        (reply) => reply.receipt.code === 'STALE_FENCE',
      );
      if (!winner) throw new Error('no-winner');
      save(winner.receipt.state);
      check(
        'sameFenceOneWinner',
        replies.filter((reply) => reply.receipt.status === 'committed')
          .length === 1 && !!loser,
      );
      check(
        'beginDurableTombstone',
        state().phase === 'transitioning' &&
          state().accountId === nullValue() &&
          state().expiresAt === nullValue() &&
          state().cleanupPending,
      );
      check('cleanupPreviousPresent', winner.cleanupPrevious !== undefined);
      if (original.phase === 'authenticated')
        check(
          'coldCandidateSynthetic',
          candidateMatches(winner.restoreCandidate),
        );
      const winningRequest =
        winner.receipt.operationId === first.operationId ? first : second;
      const repeated = responseSchema.parse(
        await native.execute(winningRequest),
      );
      check(
        'beginReplayNoCandidate',
        repeated.restoreCandidate === undefined &&
          JSON.stringify(repeated.receipt) === JSON.stringify(winner.receipt),
      );
      const inspected = receiptSchema.parse(
        await native.inspect({
          bootId: boot.bootId,
          environment: 'development',
          operationId: winningRequest.operationId,
          protocolVersion: 2,
        }),
      );
      check(
        'inspectDirectReceipt',
        inspected.operationId === winningRequest.operationId &&
          JSON.stringify(inspected) === JSON.stringify(winner.receipt),
      );
      check(
        'receiptHasNoSecrets',
        !JSON.stringify(inspected).includes(ACCESS) &&
          !JSON.stringify(inspected).includes(REFRESH),
      );
      const value = ticket(winner);
      const credentials = {
        accessToken: ACCESS,
        expiresAt: Date.now() + SECRET_TTL,
        refreshToken: REFRESH,
      };
      const denied = await execute({
        accountId: 'synthetic-diagnostic',
        credentials,
        fence: state().fence,
        kind: 'commit',
        operationId: identity(),
        protocolVersion: 2,
        ticket: value,
      });
      check(
        'commitBeforeACKRejected',
        denied.receipt.status === 'rejected' &&
          denied.receipt.code === 'CLEANUP_REQUIRED',
      );
      check(
        'invalidIntegerRejected',
        await rejects(() =>
          native.execute({
            ...first,
            fence: { ...state().fence, generation: 1.5 },
            operationId: identity(),
          }),
        ),
      );
      check(
        'booleanIntegerRejected',
        await rejects(() =>
          native.execute({
            ...first,
            fence: { ...state().fence, generation: true },
            operationId: identity(),
          }),
        ),
      );
      await operatorACK(value);
      const authenticated = await execute({
        accountId: 'synthetic-diagnostic',
        credentials,
        fence: state().fence,
        kind: 'commit',
        operationId: identity(),
        protocolVersion: 2,
        ticket: value,
      });
      committed(authenticated);
      check(
        'operatorCommitAuthenticated',
        state().phase === 'authenticated' &&
          state().accountId === 'synthetic-diagnostic',
      );
      phase = 'synthetic-authenticated-cold-window';
      persist();
      await writer;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, COLD_WINDOW);
        function done() {
          clearTimeout(timer);
          controller.signal.removeEventListener('abort', done);
          resolve();
        }
        controller.signal.addEventListener('abort', done, { once: true });
      });
      guard();
      const restore = await begin('restore');
      check(
        'directRestoreCandidateOnce',
        candidateMatches(restore.restoreCandidate),
      );
      const logout = await begin('logout');
      check(
        'logoutTombstoneBeforeACK',
        state().phase === 'transitioning' &&
          state().accountId === nullValue() &&
          state().cleanupPending,
      );
      await operatorACK(ticket(logout));
      committed(
        await execute({
          accountId: nullValue(),
          credentials: nullValue(),
          fence: state().fence,
          kind: 'commit',
          operationId: identity(),
          protocolVersion: 2,
          ticket: ticket(logout),
        }),
      );
      check('logoutAnonymous', state().phase === 'anonymous');
      const stale = await execute({
        ...first,
        intent: 'switch',
        operationId: identity(),
      });
      check('oldFenceRejected', stale.receipt.code === 'STALE_FENCE');
      const failed = await begin('switch');
      committed(
        await execute({
          fence: state().fence,
          kind: 'fail',
          operationId: identity(),
          protocolVersion: 2,
          reason: 'cleanup',
          ticket: ticket(failed),
        }),
      );
      check(
        'failureBlockedNoPublicCredential',
        state().phase === 'blocked' &&
          state().accountId === nullValue() &&
          state().expiresAt === nullValue(),
      );
      const afterFailure = await begin('restore');
      check(
        'blockedHasNoRestoreCandidate',
        afterFailure.restoreCandidate === undefined ||
          afterFailure.restoreCandidate === nullValue(),
      );
      committed(
        await execute({
          fence: state().fence,
          kind: 'fail',
          operationId: identity(),
          protocolVersion: 2,
          reason: 'cleanup',
          ticket: ticket(afterFailure),
        }),
      );
      check('probeCompleted', true);
      phase = 'finished-blocked';
    };
    void probe()
      .catch(() => {
        rows.probeCompleted = false;
        phase = 'failed';
      })
      .finally(() => {
        completed = true;
        persist();
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, []);
  return <Text>Session native protocol only: {status}</Text>;
}
