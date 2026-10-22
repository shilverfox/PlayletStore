import type { NativeAppInfoBinding } from '../../../../packages/foundation-app-info/src/index.ts';
import type { LifecycleObservation } from '../../../../packages/foundation-lifecycle/src/index.ts';
import type { NativeNetworkBinding } from '../../../../packages/foundation-native-network/src/index.ts';
import type {
  Json,
  NativeStorageBinding,
  Schema,
} from '../../../../packages/foundation-storage/src/index.ts';

import { useEffect, useRef, useState } from 'react';
import { NativeModules, Platform, Pressable, Text, View } from 'react-native';
import { z } from 'zod';

import { createAppInfoProvider } from '../../../../packages/foundation-app-info/src/index.ts';
import { ScopedStorage } from '../../../../packages/foundation-storage/src/index.ts';
import { useHostServices } from './HostContext';

const EVENT_LIMIT = 100;
const IMAGE_SIDE = 64;
const CANCEL_DELAY = 100;
const REQUEST_LIMIT = 4096;
const SUCCESS_STATUS = 200;
const REPORT = 'staging/host-diagnostic-report.json';
const ACCOUNT_SCHEMA = z.object({
  accountId: z.string().nullable(),
  appId: z.string(),
  environment: z.string(),
  generation: z.number().int().nonnegative(),
});
const TOKEN_SCHEMA = z.object({
  height: z.number().positive(),
  token: z.string().min(1),
  width: z.number().positive(),
});
const CODE_SCHEMA = z.object({
  code: z.string().regex(/^[A-Za-z][\w-]{0,63}$/),
});
const SECRET_FREE_DATA = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean()]),
);
type Data = Record<string, Json>;
const STORE_SCHEMA: Schema<Data> = {
  dataClassification: 'non-sensitive',
  validate: (value) => SECRET_FREE_DATA.parse(value),
  version: 1,
};
type ImageNative = {
  cancel(input: {
    moduleId: string;
    requestId: string;
    sessionId: string;
  }): Promise<boolean>;
  getAccount(): Promise<unknown>;
  load(input: Record<string, unknown>): Promise<unknown>;
  release(input: {
    moduleId: string;
    sessionId: string;
    token: string;
  }): Promise<unknown>;
};
type Outcome = { code: string; ok: boolean };
export default function HostDiagnostics() {
  const host = useHostServices();
  const [status, setStatus] = useState('pending');
  const prepare = useRef<() => void>(() => {});
  useEffect(() => {
    let alive = true;
    const isAlive = () => alive;
    let permitted = false;
    let completed = false;
    let writer = Promise.resolve();
    let reportFailure = false;
    let serial = 0;
    const run = `host-${Date.now()}`;
    const rows: Record<string, boolean> = {};
    const codes: Record<string, string> = {};
    const counts: Partial<Record<string, number>> = {};
    const events: LifecycleObservation[] = [];
    const cleanup = new Set<() => void>();
    const files = NativeModules.FoundationFiles as NativeStorageBinding;
    const security = NativeModules.FoundationSecurity as {
      sha256(value: string): Promise<string>;
    };
    const nativeInfo = NativeModules.FoundationAppInfo as NativeAppInfoBinding;
    const network = NativeModules.FoundationNetwork as NativeNetworkBinding;
    const image = NativeModules.FoundationImage as ImageNative;
    const debug = NativeModules.FoundationDebug as {
      getCapabilities(): Promise<{ internalHost: boolean }>;
    };
    const stores: ScopedStorage<Data>[] = [];
    let installationDigest = '';
    const persist = () => {
      if (!permitted || !alive) return;
      const report = JSON.stringify({
        appInfo: host.appInfo,
        codes: { ...codes },
        completed,
        counts: { ...counts },
        events: [...events],
        installationDigest,
        observedAt: Date.now(),
        passed: completed && Object.values(rows).every(Boolean),
        platform: Platform.OS,
        rows: { ...rows },
        schemaVersion: 1,
      });
      writer = writer
        .then(() => files.writeTextAtomic(REPORT, report))
        .catch(() => {
          reportFailure = true;
          if (alive) setStatus('report-write-failed');
        });
      if (!reportFailure)
        setStatus(
          `${completed ? 'completed' : 'running'} · ${Object.values(rows).filter(Boolean).length}/${Object.keys(rows).length}`,
        );
    };
    const check = (name: string, passed: boolean, code = 'CHECK_FAILED') => {
      rows[name] = passed;
      if (!passed) codes[name] = code;
      persist();
    };
    const unsubscribe = host.lifecycle.subscribe((event) => {
      events.push(event);
      if (events.length > EVENT_LIMIT) events.shift();
      persist();
    });
    const newScope = (name: string) => {
      if (!alive) throw new Error('disposed');
      const resource = host.lifecycle.createScope({
        moduleId: `host-${name}`,
        sessionId: `${run}-${++serial}`,
      });
      cleanup.add(resource.dispose);
      return resource;
    };
    type Resource = ReturnType<typeof newScope>;
    const networkTask = (
      resource: Resource,
      route: 'hold' | 'slow',
      policy?: { background?: boolean; hidden?: boolean; lowMemory?: boolean },
    ) => {
      const owner = resource.scope.identity;
      const requestId = `${run}-network-${++serial}`;
      let terminal = false;
      const task = network.request({
        ...owner,
        headers: {},
        maxResponseBytes: REQUEST_LIMIT,
        method: 'GET',
        protocolVersion: 1,
        requestId,
        taskId: requestId,
        url: `http://localhost:9200/${route}`,
      });
      const cancel = () => {
        if (terminal) return;
        if (route === 'hold') {
          const cause = host.lifecycle.current?.event ?? 'unknown';
          counts[`osReleaseCause_${cause}`] =
            (counts[`osReleaseCause_${cause}`] ?? 0) + 1;
        }
        counts[`${route}ReleaseRequested`] =
          (counts[`${route}ReleaseRequested`] ?? 0) + 1;
        void network
          .cancel({ ...owner, requestId })
          .then((accepted) => {
            counts[`${route}NativeCancelAccepted`] =
              (counts[`${route}NativeCancelAccepted`] ?? 0) + Number(accepted);
            persist();
          })
          .catch((error: unknown) => {
            codes.nativeCancel = errorCode(error);
            persist();
          });
      };
      const release = resource.register(cancel, policy);
      return outcome(
        task
          .then((response) => {
            if (
              response.status !== SUCCESS_STATUS ||
              response.requestId !== requestId
            )
              throw new Error('native-response');
          })
          .finally(() => {
            terminal = true;
            release();
            counts[`${route}Terminal`] = (counts[`${route}Terminal`] ?? 0) + 1;
            persist();
          }),
      );
    };
    const runIsolation = async (hidden: boolean) => {
      const account = ACCOUNT_SCHEMA.parse(await image.getAccount());
      const first = newScope(hidden ? 'hidden-a' : 'scope-a');
      const second = newScope(hidden ? 'hidden-b' : 'scope-b');
      const imageTask = (resource: Resource) => {
        const owner = resource.scope.identity;
        const requestId = `${run}-image-${++serial}`;
        let terminal = false;
        const task = image.load({
          ...owner,
          ...account,
          accountGeneration: account.generation,
          cachePolicy: 'refresh',
          height: IMAGE_SIDE,
          privacy: 'public',
          protocolVersion: 1,
          requestId,
          source: {
            kind: 'remote',
            uri: `http://localhost:9428/public.png?delayMs=600&probe=${requestId}`,
          },
          width: IMAGE_SIDE,
        });
        const release = resource.register(
          () => {
            if (!terminal)
              void image
                .cancel({ ...owner, requestId })
                .catch((error: unknown) => {
                  codes.imageCancel = errorCode(error);
                  persist();
                });
          },
          { hidden: true },
        );
        return outcome(
          task
            .then(async (raw) => {
              const token = TOKEN_SCHEMA.parse(raw);
              await image.release({ ...owner, token: token.token });
            })
            .finally(() => {
              terminal = true;
              release();
            }),
        );
      };
      const aNetwork = networkTask(first, 'slow', { hidden: true });
      const bNetwork = networkTask(second, 'slow', { hidden: true });
      const aImage = imageTask(first),
        bImage = imageTask(second);
      await delay(CANCEL_DELAY);
      if (hidden) first.setVisible(false);
      else first.dispose();
      const [firstNetwork, secondNetwork, firstImage, secondImage] =
        await Promise.all([aNetwork, bNetwork, aImage, bImage]);
      const prefix = hidden ? 'hidden' : 'scope';
      check(
        `${prefix}NativeNetworkCancelledA`,
        !firstNetwork.ok && firstNetwork.code === 'E_CANCELLED',
        firstNetwork.code,
      );
      check(
        `${prefix}NativeImageCancelledA`,
        !firstImage.ok && firstImage.code === 'E_IMAGE_CANCELLED',
        firstImage.code,
      );
      check(
        `${prefix}NativeNetworkSurvivesB`,
        secondNetwork.ok,
        secondNetwork.code,
      );
      check(`${prefix}NativeImageSurvivesB`, secondImage.ok, secondImage.code);
      first.dispose();
      second.dispose();
    };
    const storeOptions = (accountId: string, moduleId: string) => ({
      binding: files,
      digest: (value: string) => security.sha256(value),
      id: () => `${run}-${++serial}`,
      schema: STORE_SCHEMA,
      scope: {
        accountId,
        appId: host.appInfo.appId,
        environment: 'development' as const,
        moduleId,
      },
    });
    const open = async (accountId: string, moduleId: string) => {
      if (!alive) throw new Error('disposed');
      const store = await ScopedStorage.open(storeOptions(accountId, moduleId));
      if (!isAlive()) {
        store.dispose();
        throw new Error('disposed');
      }
      stores.push(store);
      return store;
    };
    const storageProbe = async () => {
      const seed = await open('host-diagnostics-seed', 'counter');
      const previous = (await seed.get('count')) ?? 0;
      if (
        typeof previous !== 'number' ||
        !Number.isSafeInteger(previous) ||
        previous < 0
      )
        throw new Error('seed-invalid');
      counts.previousBootSeed = previous;
      await seed.set('count', previous + 1);
      check('nativeSeedPersisted', (await seed.get('count')) === previous + 1);
      const accountId = `${run}-account-a`;
      const first = await open(accountId, 'module-a'),
        second = await open(accountId, 'module-b');
      const other = await open(`${run}-account-b`, 'module-a');
      await first.set('sameKey', 'a');
      await second.set('sameKey', 'b');
      await other.set('sameKey', 'other');
      check(
        'moduleStorageIsolation',
        (await first.get('sameKey')) === 'a' &&
          (await second.get('sameKey')) === 'b',
      );
      const competitor = await open(accountId, 'module-a');
      const snapshot = await first.snapshot();
      const races = await Promise.all([
        first.compareAndSwap(snapshot.revision, { sameKey: 'winner-one' }),
        competitor.compareAndSwap(snapshot.revision, { sameKey: 'winner-two' }),
      ]);
      check('nativeCASOneWinner', races.filter(Boolean).length === 1);
      const before = await first.get('sameKey');
      const migrated = await ScopedStorage.open({
        ...storeOptions(accountId, 'module-a'),
        schema: {
          ...STORE_SCHEMA,
          migrations: { 1: (data) => ({ ...data, migrated: true }) },
          version: 2,
        },
      });
      stores.push(migrated);
      check('atomicMigration', (await migrated.get('migrated')) === true);
      const old = await outcome(
        ScopedStorage.open(storeOptions(accountId, 'module-a')),
      );
      check(
        'oldSchemaRejected',
        !old.ok && old.code === 'newer-schema',
        old.code,
      );
      const restored = await ScopedStorage.open({
        ...storeOptions(accountId, 'module-a'),
        restoreBackupOnOpen: true,
      });
      stores.push(restored);
      check(
        'backupRestored',
        (await restored.get('sameKey')) === before &&
          (await restored.get('migrated')) === undefined,
      );
      await restored.clearAccount();
      await restored.resumeAccountCleanup();
      const stale = await outcome(second.set('sameKey', 'late'));
      check(
        'oldAccountScopeRejected',
        !stale.ok && stale.code === 'stale-account',
        stale.code,
      );
      const fresh = await open(accountId, 'module-a');
      await fresh.set('sameKey', 'fresh');
      await ScopedStorage.resumeAccountCleanup(
        storeOptions(accountId, 'module-a'),
      );
      check(
        'resumePreservesNewEpoch',
        (await fresh.get('sameKey')) === 'fresh',
      );
      check('otherAccountPreserved', (await other.get('sameKey')) === 'other');
    };
    const prepareLifecycle = () => {
      if (!alive || !permitted) return;
      const resource = newScope('os-lifecycle');
      counts.osResourcesPrepared = (counts.osResourcesPrepared ?? 0) + 1;
      void networkTask(resource, 'hold', {
        background: true,
        hidden: true,
        lowMemory: true,
      }).then((result) => {
        counts.osResourcesTerminal = (counts.osResourcesTerminal ?? 0) + 1;
        codes.osLastTerminal = result.code;
        if ((counts.holdReleaseRequested ?? 0) > 0)
          check(
            'osLifecycleNativeCancellation',
            !result.ok && result.code === 'E_CANCELLED',
            result.code,
          );
        resource.dispose();
        persist();
      });
      persist();
    };
    prepare.current = prepareLifecycle;
    const probe = async () => {
      const capabilities = await debug.getCapabilities();
      permitted = capabilities.internalHost;
      if (!alive) return;
      if (!permitted) {
        setStatus('internal-host-required');
        return;
      }
      installationDigest = await security.sha256(host.installationId);
      const provider = createAppInfoProvider(nativeInfo, {
        capabilities: host.appInfo.capabilities,
        runtimeId: host.appInfo.runtimeId,
      });
      const information = await provider.getInfo();
      check(
        'nativeAppInfoMatches',
        information.appInfo.appId === host.appInfo.appId &&
          information.appInfo.platform === Platform.OS &&
          information.appInfo.buildId === host.appInfo.buildId,
      );
      check(
        'installationIdStableInProcess',
        information.installationId === host.installationId,
      );
      const storageResult = await outcome(storageProbe());
      check('storageProbeCompleted', storageResult.ok, storageResult.code);
      if (!isAlive()) return;
      const scopeResult = await outcome(runIsolation(false));
      check('scopeProbeCompleted', scopeResult.ok, scopeResult.code);
      if (!isAlive()) return;
      const hiddenResult = await outcome(runIsolation(true));
      check('hiddenProbeCompleted', hiddenResult.ok, hiddenResult.code);
      prepareLifecycle();
    };
    void probe()
      .catch((error: unknown) => {
        check('probeComplete', false, errorCode(error));
      })
      .finally(() => {
        completed = true;
        persist();
      });
    return () => {
      alive = false;
      prepare.current = () => {};
      unsubscribe();
      for (const dispose of cleanup) dispose();
      for (const store of stores) store.dispose();
    };
  }, [host]);
  return (
    <View>
      <Text>Host diagnostics: {status}</Text>
      <Pressable
        onPress={() => {
          prepare.current();
        }}
      >
        <Text>准备 OS 生命周期</Text>
      </Pressable>
    </View>
  );
}
function delay(milliseconds: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}
function errorCode(error: unknown): string {
  const parsed = CODE_SCHEMA.safeParse(error);
  return parsed.success ? parsed.data.code : 'PROBE_FAILED';
}

async function outcome(task: Promise<unknown>): Promise<Outcome> {
  try {
    await task;
    return { code: 'OK', ok: true };
  } catch (error) {
    return { code: errorCode(error), ok: false };
  }
}
