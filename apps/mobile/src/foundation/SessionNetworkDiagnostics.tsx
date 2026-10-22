/* Explicit native session protocol encodes anonymous credentials/account as null. */
/* eslint-disable unicorn/no-null */
import type { NativeBootBinding } from '../../../../packages/foundation-boot/src/index.ts';
import type { NativeNetworkBinding } from '../../../../packages/foundation-native-network/src/index.ts';
import type {
  NativeSessionV2,
  PublicSessionV2,
  SessionV2Request,
} from '../../../../packages/foundation-session/src/fenced-v2.ts';
import type { HostSessionIdentity } from './host-session';
import type {
  FencedNativeNetworkRequest,
  NativeFencedNetworkBinding,
} from './host-session-network';

import { useEffect, useState } from 'react';
import { NativeModules, Platform, Text } from 'react-native';
import { z } from 'zod';

import { createNativeBoot } from '../../../../packages/foundation-boot/src/index.ts';
import {
  CLEANUP_DOMAINS,
  validatePublicSessionV2,
} from '../../../../packages/foundation-session/src/fenced-v2.ts';
import { useHostServices } from './HostContext';

const REPORT = 'staging/session-network-diagnostic-report.json';
const HTTP_OK = 200;
const POLL_MS = 100,
  POLLS = 40,
  TTL_MS = 120_000;
const resultSchema = z
  .object({
    bodyText: z.string(),
    headers: z.record(z.string(), z.string()),
    requestId: z.string(),
    status: z.number().int(),
  })
  .strict();
const replySchema = z
  .object({
    cleanupPrevious: z.unknown().optional(),
    receipt: z
      .object({
        code: z.string(),
        operationId: z.string(),
        state: z.unknown(),
        status: z.string(),
        ticket: z.string().nullable(),
      })
      .strict(),
    restoreCandidate: z.unknown().optional(),
  })
  .strict();
const capabilitySchema = z
  .object({
    credentialInjection: z.literal('native'),
    durableIdentityRetirement: z.literal(true),
    nativeRequestFence: z.literal(true),
    protocolVersion: z.literal(2),
  })
  .strict();
const retiredSchema = z
  .object({
    identity: z.unknown(),
    protocolVersion: z.literal(2),
    status: z.literal('retired'),
  })
  .strict();
const identityKey = (identity: HostSessionIdentity) =>
  JSON.stringify([
    identity.installation,
    identity.appId,
    identity.environment,
    identity.accountId,
    identity.generation,
  ]);
const wait = () => new Promise<void>((resolve) => setTimeout(resolve, POLL_MS));

/** Internal synthetic authentication probe. Only native network retirement is truly ACKed here. */
export default function SessionNetworkDiagnostics() {
  const { appInfo } = useHostServices();
  const [status, setStatus] = useState('starting');
  useEffect(() => {
    let alive = true,
      completed = false,
      current: PublicSessionV2 | undefined,
      permitted = false,
      phase = 'starting',
      serial = 0,
      ticket: string | undefined;
    const rows: Record<string, boolean> = {},
      run = `session-network-${Date.now()}`,
      states: PublicSessionV2[] = [];
    let writer = Promise.resolve();
    const network =
      NativeModules.FoundationNetwork as NativeFencedNetworkBinding &
        NativeNetworkBinding;
    const session = NativeModules.FoundationSession as NativeSessionV2;
    const files = NativeModules.FoundationFiles as {
      writeTextAtomic(path: string, value: string): Promise<void>;
    };
    const guard = () => {
      if (!alive) throw new Error('diagnostic-cancelled');
    };
    const persist = (errorCode?: string) => {
      if (!permitted || !alive) return writer;
      const report = JSON.stringify({
        completed,
        diagnosticPhase: phase,
        errorCode,
        jsBearerSent: false,
        nativeRequestFence: true,
        observedAt: Date.now(),
        operatorACK: true,
        platform: Platform.OS,
        productionFiveDomainCleanup: false,
        publicStates: states,
        rows,
        run,
        syntheticAuthentication: true,
      });
      writer = writer.then(() => files.writeTextAtomic(REPORT, report));
      return writer;
    };
    const check = (name: string, passed: boolean) => {
      guard();
      rows[name] = passed;
      if (!passed) throw new Error('probe-failed');
    };
    const state = () => {
      if (!current) throw new Error('missing-session');
      return current;
    };
    const identity = (s: PublicSessionV2): HostSessionIdentity => ({
      accountId: s.accountId,
      appId: appInfo.appId,
      environment: 'development',
      generation: s.fence.generation,
      installation: s.fence.installation,
    });
    const execute = async (request: SessionV2Request) => {
      guard();
      const reply = replySchema.parse(await session.execute(request));
      guard();
      current = validatePublicSessionV2(reply.receipt.state);
      states.push(current);
      if (reply.receipt.status !== 'committed' || reply.receipt.code !== 'OK')
        throw new Error('session-rejected');
      return reply;
    };
    const operation = () => `${run}-${++serial}`;
    const begin = async (intent: 'logout' | 'switch') => {
      const previous = state();
      const reply = await execute({
        fence: previous.fence,
        intent,
        kind: 'begin',
        nextEnvironment: 'development',
        operationId: operation(),
        protocolVersion: 2,
      });
      ticket = reply.receipt.ticket ?? undefined;
      if (!ticket) throw new Error('missing-ticket');
      if (
        !reply.cleanupPrevious ||
        JSON.stringify(validatePublicSessionV2(reply.cleanupPrevious)) !==
          JSON.stringify(previous)
      )
        throw new Error('wrong-cleanup-previous');
      return previous;
    };
    const retire = async (target: HostSessionIdentity) => {
      const receipt = retiredSchema.parse(
        await network.retireIdentity({ identity: target, protocolVersion: 2 }),
      );
      guard();
      if (
        identityKey(receipt.identity as HostSessionIdentity) !==
        identityKey(target)
      )
        throw new Error('wrong-retirement-receipt');
    };
    const commit = async (account: 'a' | 'b' | null, access?: string) => {
      if (!ticket) throw new Error('missing-ticket');
      // Other domains are explicit operator ACKs, never presented as production cleanup.
      await execute({
        completed: CLEANUP_DOMAINS,
        fence: state().fence,
        kind: 'acknowledgeCleanup',
        operationId: operation(),
        protocolVersion: 2,
        ticket,
      });
      await execute({
        accountId: account ? `session-network-fixture-${account}` : null,
        credentials: account
          ? {
              accessToken: z.string().min(1).parse(access),
              expiresAt: Date.now() + TTL_MS,
              refreshToken: 'synthetic-session-network-refresh',
            }
          : null,
        fence: state().fence,
        kind: 'commit',
        operationId: operation(),
        protocolVersion: 2,
        ticket,
      });
      ticket = undefined;
    };
    const request = (
      snapshot: PublicSessionV2,
      authentication: 'native-session' | 'none',
      extra: { headers?: Record<string, string>; hold?: boolean } = {},
    ) => {
      const requestId = operation();
      const input: FencedNativeNetworkRequest = {
        authentication,
        fence: snapshot.fence,
        headers: extra.headers ?? {},
        identity: identity(snapshot),
        maxResponseBytes: 4096,
        method: 'GET',
        moduleId: 'session-network-probe',
        protocolVersion: 2,
        requestId,
        sessionId: run,
        taskId: requestId,
        url: `http://localhost:9200/session-auth?run=${run}${extra.hold ? '&hold=1' : ''}`,
      };
      return network
        .requestFenced(input)
        .then((reply) => resultSchema.parse(reply));
    };
    const rejects = async (job: Promise<unknown>) => {
      try {
        await job;
        return false;
      } catch {
        return true;
      }
    };
    const requestAccount = async (
      snapshot: PublicSessionV2,
      expected: string,
    ) => {
      const reply = await request(
        snapshot,
        expected === 'anonymous' ? 'none' : 'native-session',
      );
      const body = z
        .object({ account: z.string(), fixtureMatch: z.boolean() })
        .strict()
        .parse(JSON.parse(reply.bodyText));
      return (
        reply.status === HTTP_OK &&
        body.fixtureMatch &&
        body.account === expected
      );
    };
    const stats = async () => {
      const id = operation();
      const response = await network.request({
        headers: {},
        maxResponseBytes: 4096,
        method: 'GET',
        moduleId: 'session-network-stats',
        protocolVersion: 1,
        requestId: id,
        sessionId: run,
        taskId: id,
        url: `http://localhost:9200/session-network-stats?run=${run}`,
      });
      return z
        .object({ heldStarted: z.number().int().nonnegative() })
        .strict()
        .parse(JSON.parse(response.bodyText));
    };
    const probe = async () => {
      const capabilities = await (
        NativeModules.FoundationDebug as {
          getCapabilities(): Promise<{ internalHost: boolean }>;
        }
      ).getCapabilities();
      permitted = capabilities.internalHost;
      if (!permitted) {
        if (alive) setStatus('disabled');
        return;
      }
      capabilitySchema.parse(
        await network.getCapabilities({ protocolVersion: 2 }),
      );
      check('nativeCapabilities', true);
      const boot = await createNativeBoot(
        NativeModules.FoundationBoot as NativeBootBinding,
      ).attach();
      current = validatePublicSessionV2(
        await session.attach({
          bootId: boot.bootId,
          environment: 'development',
          protocolVersion: 2,
        }),
      );
      states.push(current);
      if (current.cleanupPending || current.accountId !== null)
        throw new Error('fresh-anonymous-required');
      check('anonymousExactFence', await requestAccount(state(), 'anonymous'));
      check(
        'anonymousCannotInjectCredentials',
        await rejects(request(state(), 'native-session')),
      );
      const anonymous = await begin('switch');
      await retire(identity(anonymous));
      check('anonymousRetirement', true);
      await commit('a', 'synthetic-session-network-a');
      const a = state();
      check('nativeCredentialsA', await requestAccount(a, 'a'));
      check(
        'jsAuthorizationRejected',
        await rejects(
          request(a, 'native-session', {
            headers: { authorization: 'Bearer forbidden-js-token' },
          }),
        ),
      );
      const refreshing = await execute({
        fence: state().fence,
        kind: 'beginRefresh',
        operationId: operation(),
        protocolVersion: 2,
      });
      if (!refreshing.receipt.ticket) throw new Error('missing-refresh-ticket');
      await execute({
        credentials: {
          accessToken: 'synthetic-session-network-a2',
          expiresAt: Date.now() + TTL_MS,
          refreshToken: 'synthetic-session-network-refresh',
        },
        fence: state().fence,
        kind: 'commitRefresh',
        operationId: operation(),
        protocolVersion: 2,
        ticket: refreshing.receipt.ticket,
      });
      check('oldRevisionRejected', await rejects(request(a, 'native-session')));
      const refreshed = state();
      check(
        'nativeRefreshedCredentials',
        await requestAccount(refreshed, 'a2'),
      );
      const held = request(refreshed, 'native-session', { hold: true }).then(
        () => false,
        () => true,
      );
      let started = false;
      for (let attempt = 0; attempt < POLLS; attempt++) {
        const observed = await stats();
        if (observed.heldStarted > 0) {
          started = true;
          break;
        }
        await wait();
        guard();
      }
      check('physicalHeldRequestStarted', started);
      const previous = await begin('switch');
      await retire(identity(previous));
      check('retirementCancelsOrFencesHeldResult', await held);
      check(
        'oldGenerationRejected',
        await rejects(request(refreshed, 'native-session')),
      );
      await commit('b', 'synthetic-session-network-b');
      const b = state();
      check('nativeCredentialsB', await requestAccount(b, 'b'));
      await retire(identity(previous));
      await retire(identity(anonymous));
      check('oldRetirementPreservesB', await requestAccount(b, 'b'));
      const logoutPrevious = await begin('logout');
      await retire(identity(logoutPrevious));
      await commit(null);
      check(
        'logoutPreventsOldNativeAuth',
        await rejects(request(b, 'native-session')),
      );
      check(
        'finalAnonymousExactFence',
        await requestAccount(state(), 'anonymous'),
      );
      completed = true;
      phase = 'completed';
      if (alive) setStatus(phase);
      await persist();
    };
    void probe().catch(async (error: unknown) => {
      if (!alive) return;
      rows.probeCompleted = false;
      completed = true;
      phase = 'failed';
      setStatus(phase);
      const code =
        error instanceof Error && /^[A-Za-z][\w-]{0,79}$/.test(error.message)
          ? error.message
          : 'native-network-probe-failed';
      await persist(code).catch(() => {});
    });
    return () => {
      alive = false;
      void network
        .cancelScope({ moduleId: 'session-network-probe', sessionId: run })
        .catch(() => {});
      void network
        .cancelScope({ moduleId: 'session-network-stats', sessionId: run })
        .catch(() => {});
    };
  }, [appInfo.appId]);
  return <Text>Native session network: {status}</Text>;
}
