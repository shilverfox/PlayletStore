/* Session/native protocols encode anonymous account and credentials as explicit null. */
/* eslint-disable unicorn/no-null */
import type { NativeBootBinding } from '../../../../packages/foundation-boot/src/index.ts';
import type {
  ImageBinding,
  ImageRequest,
} from '../../../../packages/foundation-image/src/controlled.ts';
import type { ImageSessionIdentity } from '../../../../packages/foundation-image/src/identity-cleanup.ts';
import type {
  NativeSessionV2,
  PublicSessionV2,
  SessionReceipt,
  SessionV2Request,
} from '../../../../packages/foundation-session/src/fenced-v2.ts';

import { useEffect, useRef, useState } from 'react';
import { NativeModules, Platform, Text, View } from 'react-native';
import { z } from 'zod';

import { createNativeBoot } from '../../../../packages/foundation-boot/src/index.ts';
import { ModuleScope } from '../../../../packages/foundation-core/src/index.ts';
import { FoundationImageTokenView } from '../../../../packages/foundation-image/src/FoundationImage';
import {
  type ImageIdentityCheckpoint,
  validateImageIdentityCheckpoint,
  validateImageIdentityColdStart,
} from '../../../../packages/foundation-image/src/identity-diagnostic.ts';
import {
  createNativeImageIdentityService,
  createScopedNativeImageLoader,
} from '../../../../packages/foundation-image/src/native';
import {
  CLEANUP_DOMAINS,
  validatePublicSessionV2,
} from '../../../../packages/foundation-session/src/fenced-v2.ts';
import { useHostServices } from './HostContext';

const SIDE = 64,
  TTL = 600_000,
  VIEW_TIMEOUT = 5000;
const ACCOUNT_A = 'image-identity-fixture-a',
  ACCOUNT_B = 'image-identity-fixture-b';
const REPORT = 'staging/image-identity-diagnostic-report.json';
const CHECKPOINT = 'staging/image-identity-checkpoint.json';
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
    state: z.unknown(),
    status: z.enum(['pending', 'committed', 'rejected']),
    ticket: z.string().nullable(),
  })
  .strict();
const replySchema = z
  .object({
    cleanupPrevious: z.unknown().optional(),
    receipt: receiptSchema,
    restoreCandidate: z.unknown().optional(),
  })
  .strict();
const validSchema = z.object({ valid: z.boolean() }).strict();
const imageRequest = (account: 'a' | 'b', cacheOnly = false): ImageRequest => ({
  cachePolicy: cacheOnly ? 'cache-only' : 'default',
  height: SIDE,
  privacy: 'private',
  source: {
    authorizationIdentity: `synthetic-image-auth-${account}`,
    headers: { Authorization: `Bearer fixture-image-${account}` },
    kind: 'remote',
    uri: `http://localhost:9428/private.png?account=${account}&variant=identity-v2`,
  },
  width: SIDE,
});
/** Mounted exclusively by Root's image-identity internal diagnostic route. */
export default function ImageIdentityDiagnostics() {
  const { appInfo } = useHostServices();
  const [binding, setBinding] = useState<ImageBinding>(),
    [phase, setPhase] = useState('starting'),
    [rows, setRows] = useState<Record<string, boolean>>({});
  const layout = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController(),
      run = `image-identity-${Date.now()}`,
      scope = new ModuleScope({
        moduleId: 'image-identity-diagnostic',
        sessionId: run,
      });
    const session = NativeModules.FoundationSession as NativeSessionV2;
    const debug = NativeModules.FoundationDebug as {
      getCapabilities(): Promise<{ internalHost: boolean }>;
    };
    const files = NativeModules.FoundationFiles as {
      readText(path: string): Promise<null | string>;
      writeTextAtomic(path: string, value: string): Promise<void>;
    };
    const imageNative = NativeModules.FoundationImage as {
      inspectToken(input: ImageBinding): Promise<unknown>;
    };
    let loader: ReturnType<typeof createScopedNativeImageLoader> | undefined,
      service: ReturnType<typeof createNativeImageIdentityService>;
    const checks: Record<string, boolean> = {},
      generations: number[] = [],
      leases: string[] = [];
    let activeTicket: string | undefined,
      attachedSession: PublicSessionV2 | undefined,
      checkpoint: ImageIdentityCheckpoint | undefined,
      cleanupPreviousSession: PublicSessionV2 | undefined,
      completed = false,
      current: PublicSessionV2 | undefined,
      diagnosticPhase = 'starting',
      errorCode: string | undefined,
      permitted = false,
      sequence = 0,
      writer = Promise.resolve();
    const imageLoader = () => {
      if (!loader) throw new Error('missing-image-loader');
      return loader;
    };
    const guard = () => {
      if (controller.signal.aborted) throw new Error('cancelled');
    };
    const persist = () => {
      if (!permitted || controller.signal.aborted) return writer;
      const body = JSON.stringify({
        attachedSession,
        checkpoint,
        cleanupPreviousSession,
        completed,
        diagnosticPhase,
        errorCode,
        finalSession: completed ? current : undefined,
        generations,
        nativeImageOnly: true,
        observedAt: Date.now(),
        operatorAcknowledgementsOnly: true,
        platform: Platform.OS,
        productionFiveDomainCleanup: false,
        rows: checks,
        run,
        syntheticAuthentication: true,
      });
      writer = writer.then(() => files.writeTextAtomic(REPORT, body));
      return writer;
    };
    const check = (name: string, passed: boolean) => {
      checks[name] = passed;
      setRows({ ...checks });
      if (!passed) throw new Error('probe-failed');
    };
    const state = () => {
      if (!current) throw new Error('missing-state');
      return current;
    };
    const execute = async (request: SessionV2Request) => {
      guard();
      const parsed = replySchema.parse(await session.execute(request));
      guard();
      const receipt: SessionReceipt = {
        ...parsed.receipt,
        state: validatePublicSessionV2(parsed.receipt.state),
      };
      current = receipt.state;
      if (receipt.status !== 'committed' || receipt.code !== 'OK')
        throw new Error('session-rejected');
      return {
        previous:
          parsed.cleanupPrevious === undefined
            ? undefined
            : validatePublicSessionV2(parsed.cleanupPrevious),
        receipt,
      };
    };
    const operation = () => `${run}-${++sequence}`;
    const identity = (
      value: PublicSessionV2,
      accountId = value.accountId,
    ): ImageSessionIdentity => {
      if (!accountId || value.fence.environment !== 'development')
        throw new Error('identity-state');
      return {
        accountId,
        appId: appInfo.appId,
        environment: 'development',
        generation: value.fence.generation,
        installation: value.fence.installation,
      };
    };
    const begin = async (intent: 'logout' | 'switch') => {
      const result = await execute({
        fence: state().fence,
        intent,
        kind: 'begin',
        nextEnvironment: 'development',
        operationId: operation(),
        protocolVersion: 2,
      });
      if (!result.receipt.ticket) throw new Error('missing-ticket');
      activeTicket = result.receipt.ticket;
      if (
        result.previous?.accountId &&
        ![ACCOUNT_A, ACCOUNT_B].includes(result.previous.accountId)
      )
        throw new Error('foreign-identity');
      generations.push(state().fence.generation);
      return result.previous;
    };
    const commit = async (accountId: null | string) => {
      if (!activeTicket) throw new Error('missing-ticket');
      // Operator ACK is intentionally diagnostic-only; other domains are NOT tested here.
      await execute({
        completed: CLEANUP_DOMAINS,
        fence: state().fence,
        kind: 'acknowledgeCleanup',
        operationId: operation(),
        protocolVersion: 2,
        ticket: activeTicket,
      });
      await execute({
        accountId,
        credentials: accountId
          ? {
              accessToken: 'synthetic-image-session-access',
              expiresAt: Date.now() + TTL,
              refreshToken: 'synthetic-image-session-refresh',
            }
          : null,
        fence: state().fence,
        kind: 'commit',
        operationId: operation(),
        protocolVersion: 2,
        ticket: activeTicket,
      });
      activeTicket = undefined;
    };
    const load = async (account: 'a' | 'b', cacheOnly = false) => {
      const token = await imageLoader().load(imageRequest(account, cacheOnly), scope)
        .promise;
      guard();
      leases.push(token.token);
      return token;
    };
    const mount = async (value: ImageBinding) => {
      await new Promise<void>((resolve, reject) => {
        const finish = () => {
          clearTimeout(timer);
          controller.signal.removeEventListener('abort', cancel);
          layout.current = undefined;
          resolve();
        };
        const cancel = () => {
          clearTimeout(timer);
          layout.current = undefined;
          reject(new Error('cancelled'));
        };
        const timer = setTimeout(() => {
          controller.signal.removeEventListener('abort', cancel);
          layout.current = undefined;
          reject(new Error('view-timeout'));
        }, VIEW_TIMEOUT);
        layout.current = finish;
        controller.signal.addEventListener('abort', cancel, { once: true });
        setBinding(value);
      });
      guard();
    };
    const probe = async () => {
      const debugCapabilities = await debug.getCapabilities();
      permitted = debugCapabilities.internalHost;
      guard();
      if (!permitted) {
        setPhase('disabled');
        return;
      }
      loader = createScopedNativeImageLoader(scope.identity);
      service = createNativeImageIdentityService();
      const boot = await createNativeBoot(
        NativeModules.FoundationBoot as NativeBootBinding,
      ).attach();
      guard();
      current = validatePublicSessionV2(
        await session.attach({
          bootId: boot.bootId,
          environment: 'development',
          protocolVersion: 2,
        }),
      );
      guard();
      attachedSession = state();
      if (
        state().cleanupPending ||
        (state().accountId !== null && state().accountId !== ACCOUNT_A)
      )
        throw new Error('foreign-or-incomplete-session');
      if (state().accountId === null) {
        await begin('switch');
        const first = identity(state(), ACCOUNT_A);
        await service.prepareIdentity(first, controller.signal);
        await commit(ACCOUNT_A);
        await imageLoader().selectIdentity(first);
        const token = await load('a');
        await mount(token.binding);
        check(
          'initialPrivateLoaded',
          validSchema.parse(await imageNative.inspectToken(token.binding))
            .valid,
        );
        checkpoint = validateImageIdentityCheckpoint({
          appId: appInfo.appId,
          observedAt: Date.now(),
          platform: Platform.OS,
          protocolVersion: 1,
          run,
          session: state(),
        });
        await files.writeTextAtomic(CHECKPOINT, JSON.stringify(checkpoint));
        diagnosticPhase = 'armed';
        setPhase(diagnosticPhase);
        await persist();
        return;
      }
      const saved = await files.readText(CHECKPOINT);
      if (!saved) throw new Error('missing-image-checkpoint');
      checkpoint = validateImageIdentityCheckpoint(JSON.parse(saved));
      validateImageIdentityColdStart(checkpoint, state(), appInfo.appId, Platform.OS);
      check('initialPrivateLoaded', true); // Validated armed checkpoint is paired with Root's actual armed report.
      check('coldAuthenticatedFixture', state().phase === 'authenticated');
      check('coldBootChanged', state().fence.bootId !== checkpoint.session.fence.bootId);
      check('checkpointMatchesNativeIdentity', true);
      const old = identity(state());
      await imageLoader().selectIdentity(old);
      const cached = await load('a', true);
      check('coldPrivateDisk', cached.cache === 'disk');
      await mount(cached.binding);
      const previous = await begin('switch');
      cleanupPreviousSession = previous;
      check(
        'cleanupPreviousExact',
        previous?.accountId === old.accountId &&
          previous.fence.installation === old.installation &&
          previous.fence.environment === old.environment &&
          previous.fence.generation === old.generation,
      );
      await service.cleanupIdentity(old, controller.signal);
      check(
        'oldTokenInvalidAfterMainACK',
        !validSchema.parse(await imageNative.inspectToken(cached.binding))
          .valid,
      );
      const second = identity(state(), ACCOUNT_B);
      await service.prepareIdentity(second, controller.signal);
      await commit(ACCOUNT_B);
      await imageLoader().selectIdentity(second);
      const bCache = await imageLoader().query(imageRequest('b'));
      check('bStartsWithoutOldACache', bCache.cache === 'none');
      const b = await load('b');
      await mount(b.binding);
      await service.cleanupIdentity(old, controller.signal);
      check(
        'oldCleanupPreservesB',
        validSchema.parse(await imageNative.inspectToken(b.binding)).valid,
      );
      await begin('switch');
      await service.cleanupIdentity(second, controller.signal);
      const fresh = identity(state(), ACCOUNT_A);
      check('newGenerationFromSession', fresh.generation > old.generation);
      await service.prepareIdentity(fresh, controller.signal);
      await commit(ACCOUNT_A);
      await imageLoader().selectIdentity(fresh);
      const newACache = await imageLoader().query(imageRequest('a'));
      check('newAStartsWithoutRetiredCache', newACache.cache === 'none');
      const a = await load('a');
      await mount(a.binding);
      await service.cleanupIdentity(old, controller.signal);
      check(
        'oldCleanupPreservesNewA',
        validSchema.parse(await imageNative.inspectToken(a.binding)).valid,
      );
      await service.cleanupIdentity(second, controller.signal);
      check('bCleanupPreservesNewA', validSchema.parse(await imageNative.inspectToken(a.binding)).valid);
      let refused = false;
      try {
        await imageLoader().selectIdentity(old);
      } catch {
        refused = true;
      }
      check('lateOldSelectionRejected', refused);
      let prepareRefused = false;
      try {
        await service.prepareIdentity(old, controller.signal);
      } catch {
        prepareRefused = true;
      }
      check('retiredPrepareRejected', prepareRefused);
      await imageLoader().selectIdentity(fresh);
      await begin('logout');
      await service.cleanupIdentity(fresh, controller.signal);
      await commit(null);
      check(
        'finalAnonymous',
        state().phase === 'anonymous' && state().accountId === null,
      );
      check(
        'finalTokenInvalid',
        !validSchema.parse(await imageNative.inspectToken(a.binding)).valid,
      );
      completed = true;
      diagnosticPhase = 'completed';
      setPhase(diagnosticPhase);
      await persist();
    };
    void probe().catch(async (error: unknown) => {
      const message = error instanceof Error ? error.message : '';
      errorCode = /^[A-Z][A-Z_]{0,79}$/.test(message) ||
        ['foreign-or-incomplete-session', 'image-cold-continuity-required', 'missing-image-checkpoint', 'probe-failed', 'session-rejected', 'view-timeout'].includes(message)
        ? message : 'image-diagnostic-failed';
      if (controller.signal.aborted) return;
      checks.probeCompleted = false;
      completed = true;
      diagnosticPhase = 'failed';
      setPhase(diagnosticPhase);
      setRows({ ...checks });
      if (activeTicket && current)
        try {
          await execute({
            fence: current.fence,
            kind: 'fail',
            operationId: operation(),
            protocolVersion: 2,
            reason: 'cleanup',
            ticket: activeTicket,
          });
        } catch {
          /* Keep blocked; never clear session state to pass a probe. */
        }
      await persist().catch(() => {
        setPhase('report-write-failed');
      });
    });
    return () => {
      controller.abort();
      void scope.dispose();
      if (loader)
        for (const token of leases) void loader.release(token).catch(() => {});
    };
  }, [appInfo.appId]);
  return (
    <View>
      <Text>图片身份诊断 · {phase}</Text>
      <Text>仅内部 synthetic/operator ACK，非生产五域清理</Text>
      {binding ? (
        <FoundationImageTokenView
          accessibilityLabel="image-identity-old-token"
          binding={binding}
          key={binding.token}
          onLayout={() => layout.current?.()}
          resizeMode="contain"
          style={{ backgroundColor: '#ddd', height: SIDE, width: SIDE }}
        />
      ) : null}
      {Object.entries(rows).map(([name, passed]) => (
        <Text key={name}>
          {passed ? '通过' : '失败'} · {name}
        </Text>
      ))}
    </View>
  );
}
