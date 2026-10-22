import type {
  ImageAccount,
  ImageBinding,
  ImageRequest,
  ScopedImageLoader,
} from '../../../../packages/foundation-image/src/controlled.ts';
import type { ResourceScope } from '../../../../packages/foundation-image/src/index.ts';
import type { NativeModuleFileBinding } from '../../../../packages/foundation-module-runtime/src/native-storage.ts';
import type { NativeDebugBinding } from '../../../../packages/foundation-native-debug/src/index.ts';

import { useEffect, useRef, useState } from 'react';
import {
  NativeModules,
  Platform,
  Pressable,
  Text,
  View,
} from 'react-native';
import { z } from 'zod';

import {
  FoundationImage,
  FoundationImageTokenView as TokenView,
} from '../../../../packages/foundation-image/src/FoundationImage.tsx';
import { createScopedNativeImageLoader } from '../../../../packages/foundation-image/src/native.ts';

const CYCLES = 24,
  LARGE_SIDE = 2048,
  MAX_IDLE_POLLS = 12,
  MEMORY_BUDGET = 33_554_432,
  PROBE_SETTLE_MS = 80,
  SIDE = 64;
const asyncMap = z.custom<
  (input?: Record<string, unknown>) => Promise<unknown>
>((value: unknown) => typeof value === 'function');
const nativeSchema = z.object({
  getAccount: asyncMap,
  inspectCaches: asyncMap,
  inspectToken: asyncMap,
  protocolVersion: z.literal(1),
});
const networkSchema = z.object({ cancelScope: asyncMap, download: asyncMap });
const securitySchema = z.object({
  inspectFile: z.custom<(handle: string) => Promise<unknown>>(
    (value: unknown) => typeof value === 'function',
  ),
});
const accountSchema = z.object({
  accountId: z.string().nullable(),
  appId: z.string(),
  environment: z.string(),
  generation: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});
const cacheSchema = z.object({
  active: z.number().int().nonnegative(),
  grants: z.number().int().nonnegative(),
  leasedBytes: z.number().int().nonnegative(),
  memoryBytes: z.number().int().nonnegative(),
  memoryEntries: z.number().int().nonnegative(),
  privateBytes: z.number().int().nonnegative(),
  privateFiles: z.number().int().nonnegative(),
  publicBytes: z.number().int().nonnegative(),
  publicFiles: z.number().int().nonnegative(),
});
const digestSchema = z.object({
  sha256: z.string().regex(/^[\da-f]{64}$/),
  size: z.number().int().nonnegative(),
});
const manifestSchema = z.object({ public: digestSchema });

const BASE = 'http://localhost:9428';
const APP = 'playletstore-image-fixture',
  ENV = 'internal-diagnostic';

type Preview = { name: string; request: ImageRequest };
type Row = { detail: string; name: string; passed: boolean | undefined };
const privateRequest = (
  account: 'a' | 'b',
  query = 'variant=one',
  policy: ImageRequest['cachePolicy'] = 'default',
): ImageRequest => ({
  cachePolicy: policy,
  height: SIDE,
  privacy: 'private',
  source: {
    authorizationIdentity: `synthetic-image-auth-${account}`,
    headers: { Authorization: `Bearer fixture-image-${account}` },
    kind: 'remote',
    uri: `${BASE}/private.png?account=${account}&${query}`,
  },
  width: SIDE,
});
const publicRequest: ImageRequest = {
  height: SIDE,
  privacy: 'public',
  source: { kind: 'remote', uri: `${BASE}/public.png` },
  width: SIDE,
};
const errorCode = (error: unknown) =>
  error && typeof error === 'object' && 'code' in error
    ? String(error.code)
    : error instanceof Error && /^E_IMAGE_[A-Z_]+$/.test(error.message)
      ? error.message
      : 'E_IMAGE_PROBE';
/** Internal fixture only. Host production sessions must supply their own account scope and generation. */
export default function ScopedImageDiagnostics() {
  const [ready, setReady] = useState<
      | {
          loader: ScopedImageLoader;
          old: ImageBinding;
          previews: Preview[];
          scope: ResourceScope;
        }
      | undefined
    >(undefined),
    [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(true),
    [retry, setRetry] = useState(0),
    [states, setStates] = useState<Record<string, string>>({});
  const restartProbe = useRef<(() => Promise<void>) | undefined>(undefined);
  const reportWrites = useRef(Promise.resolve());
  useEffect(() => {
    const files = NativeModules.FoundationFiles as NativeModuleFileBinding;
    const report = JSON.stringify({ completed: !busy, observedAt: Date.now(), platform: Platform.OS, previews: states, rows, schemaVersion: 1 });
    reportWrites.current = reportWrites.current.then(async () => {
      await files.writeTextAtomic('staging/image-diagnostic-report.json', report);
    }).catch(() => { /* Diagnostic evidence failure never substitutes a successful probe. */ });
  }, [busy, rows, states]);
  useEffect(() => {
    let alive = true;
    const controller = new AbortController(),
      releases = new Set<() => void>();
    const scope: ResourceScope = {
      add: (release) => {
        releases.add(release);
        return () => {
          releases.delete(release);
        };
      },
      signal: controller.signal,
    };
    const owner = {
      moduleId: 'host-scoped-image-diagnostics',
      sessionId: `image-${Date.now()}-${retry}`,
    };
    const rawNative: unknown = NativeModules.FoundationImage;
    const rawNetwork: unknown = NativeModules.FoundationNetwork;
    const rawSecurity: unknown = NativeModules.FoundationSecurity;
    let native: z.infer<typeof nativeSchema>;
    let cancelNetwork = () => {};
    let loader: ScopedImageLoader;
    const tokens = new Set<string>();
    const record = (
      name: string,
      detail: string,
      passed: boolean | undefined,
    ) => {
      if (alive) setRows((value) => [...value, { detail, name, passed }]);
    };
    const assert = (ok: unknown, name: string) => {
      if (!ok) throw new Error(name);
    };
    const take = async (request: ImageRequest) => {
      const result = await loader.load(request, scope).promise;
      tokens.add(result.token);
      return result;
    };
    const drop = async (token: string) => {
      tokens.delete(token);
      await loader.release(token);
    };
    const rejected = async (job: Promise<unknown>) => {
      try {
        await job;
        return 'accepted';
      } catch (error) {
        return errorCode(error);
      }
    };
    const account = async (id: 'a' | 'b', same = false) => {
      const active = accountSchema.parse(await native.getAccount());
      const target: ImageAccount = {
        accountId: `${APP}/${ENV}/${id}`,
        appId: APP,
        environment: ENV,
        generation:
          same &&
          active.appId === APP &&
          active.environment === ENV &&
          active.accountId === `${APP}/${ENV}/${id}`
            ? active.generation
            : active.generation + 1,
      };
      await loader.setAccount(target);
    };
    const cacheOnlyRestart = async (first: boolean) => {
      await account('b', true);
      try {
        const result = await take(
          privateRequest('b', 'variant=one', 'cache-only'),
        );
        record(
          first ? '冷启动私有仅缓存' : '当前私有仅缓存',
          `${result.cache} · ${result.width}×${result.height}`,
          first
            ? result.cache === 'disk'
            : result.cache === 'disk' || result.cache === 'memory',
        );
        await drop(result.token);
      } catch (error) {
        record(
          first ? '冷启动私有仅缓存' : '当前私有仅缓存',
          `${errorCode(error)}（首次无缓存正常；暖缓存后杀进程重试）`,
          undefined,
        );
      }
    };
    const run = async () => {
      const capabilities = await (NativeModules.FoundationDebug as NativeDebugBinding).getCapabilities();
      if (!capabilities.internalHost) {
        record('内部宿主门禁', 'disabled', undefined);
        return;
      }
      native = nativeSchema.parse(rawNative);
      const network = networkSchema.parse(rawNetwork),
        security = securitySchema.parse(rawSecurity);
      cancelNetwork = () => {
        void network.cancelScope(owner);
      };
      loader = createScopedNativeImageLoader(owner);
      restartProbe.current = () => cacheOnlyRestart(false);
      await cacheOnlyRestart(true); // Before any network image fetch: proves disk origin after an actual process restart.
      await account('a');
      const pub = await take(publicRequest);
      record(
        '公开 producer',
        `${pub.cache} · ${pub.width}×${pub.height} · ${pub.durationMs}ms`,
        pub.width <= SIDE && pub.height <= SIDE,
      );
      const asset: ImageRequest = {
        height: SIDE,
        privacy: 'public',
        source: {
          kind: 'asset',
          name: Platform.OS === 'android' ? 'splash_icon' : 'SplashIcon',
        },
        width: SIDE,
      };
      const assetToken = await take(asset);
      record(
        '打包资源 producer',
        `${assetToken.cache} · ${assetToken.width}×${assetToken.height}`,
        assetToken.width > 0 && assetToken.height > 0,
      );
      const metaResponse = await fetch(`${BASE}/fixtures`, {
        signal: controller.signal,
      });
      assert(metaResponse.ok, 'fixture-manifest');
      const rawManifest: unknown = await metaResponse.json();
      const metadata = manifestSchema.parse(rawManifest).public;
      const handle = `staging/${owner.sessionId}/public.png`,
        requestId = `${owner.sessionId}-download`;
      const rawDownload = await network.download({
        protocolVersion: 1,
        ...owner,
        destinationHandle: handle,
        expectedSize: metadata.size,
        headers: {},
        maxBytes: 1_048_576,
        requestId,
        taskId: requestId,
        url: `${BASE}/public.png`,
      });
      const downloaded = z
        .object({ sha256: digestSchema.shape.sha256 })
        .parse(rawDownload);
      const inspected = digestSchema.parse(await security.inspectFile(handle));
      assert(
        downloaded.sha256 === metadata.sha256 &&
          inspected.sha256 === metadata.sha256 &&
          inspected.size === metadata.size,
        'staging-integrity',
      );
      const file: ImageRequest = {
        height: SIDE,
        privacy: 'public',
        source: { handle, kind: 'file' },
        width: SIDE,
      };
      const fileToken = await take(file);
      record(
        '受控 file producer',
        `${fileToken.cache} · staging SHA/size 已核对`,
        fileToken.width > 0,
      );
      const old = await take(privateRequest('a'));
      const late = loader.load(
        privateRequest('a', 'variant=two&delayMs=2000'),
        scope,
      );
      const lateResult = rejected(late.promise);
      await account('b');
      const lateCode = await lateResult,
        oldValidity = z
          .object({ valid: z.boolean() })
          .parse(await native.inspectToken(old.binding));
      const retainedPublic = await loader.query(publicRequest);
      record(
        'A→B 旧 token / 晚到',
        `valid=${oldValidity.valid} · late=${lateCode}`,
        !oldValidity.valid && lateCode === 'E_IMAGE_CANCELLED',
      );
      record(
        '切换保留公开缓存',
        retainedPublic.cache,
        retainedPublic.cache !== 'none',
      );
      const before = cacheSchema.parse(await native.inspectCaches());
      const memory = await take(
        privateRequest('b', 'variant=two', 'memory-only'),
      );
      await drop(memory.token);
      const after = cacheSchema.parse(await native.inspectCaches());
      record(
        'memory-only 实际盘目录',
        `files ${before.privateFiles}→${after.privateFiles} · bytes ${before.privateBytes}→${after.privateBytes}`,
        before.privateFiles === after.privateFiles &&
          before.privateBytes === after.privateBytes,
      );
      const noStoreBefore = cacheSchema.parse(await native.inspectCaches());
      const noStoreRequest = privateRequest('b');
      noStoreRequest.source = {
        ...privateRequest('b').source,
        kind: 'remote',
        uri: `${BASE}/private-no-store.png?account=b&variant=one`,
      };
      const noStoreToken = await take(noStoreRequest);
      const noStoreDuring = cacheSchema.parse(await native.inspectCaches());
      await drop(noStoreToken.token);
      const noStoreCached = await loader.query(noStoreRequest);
      record(
        '响应 no-store',
        `files ${noStoreBefore.privateFiles}→${noStoreDuring.privateFiles} · bytes ${noStoreBefore.privateBytes}→${noStoreDuring.privateBytes} · query=${noStoreCached.cache}`,
        noStoreBefore.privateFiles === noStoreDuring.privateFiles &&
          noStoreBefore.privateBytes === noStoreDuring.privateBytes &&
          noStoreCached.cache === 'none',
      );
      const defaultB = await take(privateRequest('b'));
      await drop(defaultB.token);
      await loader.clearAccount();
      const cleared = await loader.query(privateRequest('b'));
      const clearedCode = await rejected(
        loader.load(privateRequest('b', 'variant=one', 'cache-only'), scope)
          .promise,
      );
      record(
        'B clear / cache-only',
        `${cleared.cache} · ${clearedCode}`,
        cleared.cache === 'none' && clearedCode === 'E_IMAGE_CACHE_MISS',
      );
      const cancelTask = loader.preload(
        privateRequest('b', 'variant=two&delayMs=2000'),
        scope,
      );
      const cancelResult = rejected(cancelTask.promise);
      cancelTask.cancel();
      const cancelCode = await cancelResult;
      record('预加载取消', cancelCode, cancelCode === 'E_IMAGE_CANCELLED');
      for (const path of ['missing', 'corrupt', 'oversized.png']) {
        const code = await rejected(
          loader.load(
            {
              ...publicRequest,
              source: { kind: 'remote', uri: `${BASE}/${path}` },
            },
            scope,
          ).promise,
        );
        record(`拒绝 ${path}`, code, code !== 'accepted');
      }
      const parallel = [];
      for (let index = 0; index < 4; index++) {
        const task = loader.load(
          privateRequest('b', `variant=two&delayMs=2000&parallel=${index}`),
          scope,
        );
        parallel.push({ outcome: rejected(task.promise), task });
      }
      await new Promise<void>((resolve) => {
        setTimeout(resolve, PROBE_SETTLE_MS);
      });
      const saturated = cacheSchema.parse(await native.inspectCaches());
      const fifth = await rejected(
        loader.load(
          privateRequest('b', 'variant=two&delayMs=2000&parallel=fifth'),
          scope,
        ).promise,
      );
      for (const job of parallel) job.task.cancel();
      const cancelled = await Promise.all(parallel.map((job) => job.outcome));
      for (let attempt = 0; attempt < MAX_IDLE_POLLS; attempt++) {
        const pending = cacheSchema.parse(await native.inspectCaches());
        if (pending.active === 0) break;
        await new Promise<void>((resolve) => {
          setTimeout(resolve, PROBE_SETTLE_MS);
        });
      }
      assert(
        cacheSchema.parse(await native.inspectCaches()).active === 0,
        'native-cancellation-not-drained',
      );
      record(
        '原生并发/取消',
        `active=${saturated.active} · fifth=${fifth} · cancelled=${cancelled.join(',')}`,
        saturated.active === 4 &&
          fifth === 'E_IMAGE_BUSY' &&
          cancelled.every((code) => code === 'E_IMAGE_CANCELLED'),
      );
      const warmed = await take(privateRequest('b'));
      record(
        'B 重启缓存种子',
        `${warmed.cache} · ${warmed.width}×${warmed.height}（保留至 TTL；下一进程先测 cache-only）`,
        warmed.cache === 'network',
      );
      await drop(warmed.token);
      const repeated = [];
      for (let index = 0; index < 4; index++)
        repeated.push(
          await take({
            ...publicRequest,
            cachePolicy: 'refresh',
            height: LARGE_SIDE,
            source: {
              kind: 'remote',
              uri: `${BASE}/decoded-large.png?identity=refresh`,
            },
            width: LARGE_SIDE,
          }),
        );
      const refreshBudget = cacheSchema.parse(await native.inspectCaches());
      let validRefresh = 0;
      for (const token of repeated) {
        const status = z
          .object({ valid: z.boolean() })
          .parse(await native.inspectToken(token.binding));
        if (status.valid) validRefresh++;
      }
      record(
        '同 key 4MP refresh 旧租约',
        `valid=${validRefresh}/4 · leased=${refreshBudget.leasedBytes} · memory=${refreshBudget.memoryBytes}`,
        validRefresh === 1 &&
          refreshBudget.leasedBytes <= MEMORY_BUDGET &&
          refreshBudget.memoryBytes <= MEMORY_BUDGET,
      );
      for (const token of repeated) await drop(token.token);
      const pinned = [];
      for (let index = 0; index < 4; index++)
        pinned.push(
          await take({
            ...publicRequest,
            height: LARGE_SIDE,
            source: {
              kind: 'remote',
              uri: `${BASE}/decoded-large.png?identity=${index}`,
            },
            width: LARGE_SIDE,
          }),
        );
      const pinBudget = cacheSchema.parse(await native.inspectCaches());
      let validPins = 0;
      for (const token of pinned) {
        const status = z
          .object({ valid: z.boolean() })
          .parse(await native.inspectToken(token.binding));
        if (status.valid) validPins++;
      }
      record(
        '4×4MP token 内存预算',
        `valid=${validPins}/4 · leased=${pinBudget.leasedBytes} · cache=${pinBudget.memoryBytes} · grants=${pinBudget.grants}`,
        pinBudget.leasedBytes <= MEMORY_BUDGET &&
          pinBudget.memoryBytes <= MEMORY_BUDGET &&
          validPins <= 2,
      );
      for (const token of pinned) await drop(token.token);
      const times: number[] = [];
      for (let index = 0; index < CYCLES; index++) {
        const result = await take({
          ...publicRequest,
          height: CYCLES + index,
          width: CYCLES + index,
        });
        times.push(result.durationMs);
        await drop(result.token);
      }
      const limits = cacheSchema.parse(await native.inspectCaches());
      record(
        '24 尺寸循环边界',
        `memory=${limits.memoryBytes} · entries=${limits.memoryEntries} · max=${Math.max(...times)}ms`,
        limits.memoryBytes <= MEMORY_BUDGET && limits.active === 0,
      );
      if (alive)
        setReady({
          loader,
          old: old.binding,
          previews: [
            { name: 'public 蓝', request: publicRequest },
            { name: 'asset', request: asset },
            { name: 'file 蓝', request: file },
            { name: 'private B 橙', request: privateRequest('b') },
            {
              name: 'memory-only 紫',
              request: privateRequest('b', 'variant=two', 'memory-only'),
            },
            {
              name: '404 / 有界重试',
              request: {
                ...publicRequest,
                source: { kind: 'remote', uri: `${BASE}/missing` },
              },
            },
          ],
          scope,
        });
    };
    void run()
      .catch((error: unknown) => {
        record('诊断中止', errorCode(error), false);
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    return () => {
      alive = false;
      controller.abort();
      for (const release of releases) release();
      for (const token of tokens) void loader.release(token);
      cancelNetwork();
      restartProbe.current = undefined;
    };
  }, [retry]);
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 18, fontWeight: '700' }}>
        受控原生图片 · fixture 9428
      </Text>
      <Text>
        内部假账户，实际 producer 返回 + tokenView；loaded
        是解码完成，显示以双端截图确认。
      </Text>
      {ready ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {ready.previews.map((preview) => (
            <View key={preview.name} style={{ gap: 4, width: 100 }}>
              <FoundationImage
                accessibilityLabel={`native-image-${preview.name}`}
                borderRadius={12}
                cachePolicy={preview.request.cachePolicy}
                height={64}
                loader={ready.loader}
                maxRetries={2}
                onState={(state) => {
                  setStates((value) =>
                    value[preview.name] === state
                      ? value
                      : { ...value, [preview.name]: state },
                  );
                }}
                placeholder={<Text>loading</Text>}
                privacy={preview.request.privacy}
                resizeMode="contain"
                scope={ready.scope}
                source={preview.request.source}
                width={64}
              />
              <Text>
                {preview.name}: {states[preview.name] ?? 'idle'}
              </Text>
            </View>
          ))}
          <View>
            <TokenView
              accessibilityLabel="invalidated-account-A-image"
              binding={ready.old}
              resizeMode="contain"
              style={{ backgroundColor: '#ddd', height: SIDE, width: SIDE }}
            />
            <Text>A 已失效：应灰底</Text>
          </View>
        </View>
      ) : undefined}
      {rows.map((row, index) => (
        <Text accessibilityLabel={`image-check-${index}`} key={row.name}>
          {row.passed === undefined ? '观察' : row.passed ? '通过' : '失败'} ·{' '}
          {row.name}: {row.detail}
        </Text>
      ))}
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => {
          setReady(undefined);
          setRows([]);
          setStates({});
          setBusy(true);
          setRetry((value) => value + 1);
        }}
      >
        <Text>{busy ? '运行中…' : '重新完整诊断'}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={busy || !ready}
        onPress={() => {
          void restartProbe.current?.();
        }}
      >
        <Text>读取当前 B，仅缓存（杀进程后自动先验 disk）</Text>
      </Pressable>
    </View>
  );
}
