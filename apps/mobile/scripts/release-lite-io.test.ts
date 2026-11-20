import test from 'node:test';
import assert from 'node:assert/strict';
import type { IdentityTicket } from '@foundation/session/lite';
import type { NativeReleaseLiteBinding } from '../src/foundation/release-native-io-lite.ts';
import { createLiteReleaseIOFactory } from '../src/foundation/release-native-io-lite.ts';
import { createPortableReleaseIO } from '../src/foundation/release-native-io.ts';

const ticket: IdentityTicket = {
  identity: {
    installation: 'installation',
    environment: 'development',
    generation: 4,
  },
  realm: { processNonce: 'native-process', realmId: 'js-realm' },
};
const sha = 'a'.repeat(64),
  scopeKey = 'b'.repeat(64);
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
async function fixture() {
  const calls: { name: string; input: unknown }[] = [];
  let hook:
    | ((input: {
        script: { locator: { url: string } };
        loadScript(): Promise<unknown>;
      }) => Promise<boolean>)
    | undefined;
  const native: NativeReleaseLiteBinding = {
    async open(input) {
      calls.push({ name: 'open', input });
      return 'rel-lite:11111111-1111-4111-8111-111111111111';
    },
    async close(input) {
      calls.push({ name: 'close', input });
      return 'closed';
    },
    async acquireLock(input) {
      calls.push({ name: 'acquireLock', input });
      return 'actual-lock';
    },
    async releaseLock(input) {
      calls.push({ name: 'releaseLock', input });
    },
    async file(input) {
      calls.push({ name: 'file', input });
      return (
        input.file.operation === 'fileUrl'
          ? 'file:///foundation/installed/release/sample/entry.js'
          : null
      ) as never;
    },
    async request(input) {
      calls.push({ name: 'request', input });
      return { status: 200, headers: {}, bodyText: '{}' };
    },
    async download(input) {
      calls.push({ name: 'download', input });
      return { size: 3, sha256: sha };
    },
    async cancelTask(input) {
      calls.push({ name: 'cancelTask', input });
      return 'settled';
    },
    evaluate(input) {
      calls.push({ name: 'evaluate', input });
      return true;
    },
  };
  const abort = new AbortController();
  const factory = createLiteReleaseIOFactory(native, {
    hooks: {
      load(value) {
        hook = value;
      },
    },
  });
  const io = await factory({
    ticket,
    signal: abort.signal,
    digest: async () => scopeKey,
    scopeKey,
    origin: 'https://release.example',
    internalHost: false,
  });
  const context = {
    moduleId: 'sample',
    artifactId: 'sha256:' + sha,
    signedArtifact: {
      manifest: {
        schemaVersion: 1,
        moduleId: 'sample',
        moduleVersion: '1.0.0',
        buildId: 'build',
        sdkVersionRange: '^1',
        routes: ['App'],
        dependencies: {},
        entry: 'entry.js',
        artifactId: 'sha256:' + sha,
        platform: 'android',
        engineId: 'hermes',
        bundleFormat: 'repack-federation-js',
        runtimeId: 'runtime',
        basePackageFingerprint: 'c'.repeat(64),
        runtimeScope: 'build-inputs',
        files: [{ path: 'entry.js', size: 3, sha256: sha }],
      },
      signature: {
        algorithm: 'ecdsa-p256-sha256',
        keyId: 'key',
        value: 'signature',
      },
    },
    file: { path: 'entry.js', size: 3, sha256: sha },
    grant: {
      url: 'https://release.example/v1/blobs/sample?path=entry.js',
      headers: { Authorization: 'Bearer grant' },
    },
    signal: abort.signal,
  } as const;
  return {
    io,
    native,
    factory,
    calls,
    abort,
    context,
    hook: () => {
      assert.ok(hook);
      return hook;
    },
  };
}

test('Lite Release forwards the real portable ticket, signed inventory and managed lock to native without Session fences', async () => {
  const f = await fixture();
  try {
    const lock = await f.io.files.acquireModuleLock('foundation-modules', 1000);
    await f.io.files.writeTextAtomic(
      'staging/modules-release-v3-test/signed-artifact.json',
      JSON.stringify(f.context.signedArtifact),
    );
    const downloader = await f.io.createDownloader(f.context);
    await downloader.download({
      url: f.context.grant.url,
      destinationHandle: 'staging/modules-release-v3-test/entry.js',
      expectedSize: 3,
      signal: f.abort.signal,
    });
    const operation = f.calls.find((call) => call.name === 'download')!;
    assert.deepEqual(operation.input, {
      runtimeToken: 'rel-lite:11111111-1111-4111-8111-111111111111',
      ticket,
      download: {
        taskId: (operation.input as any).download.taskId,
        stage: 'staging/modules-release-v3-test',
        moduleLockToken: lock,
        artifact: f.context.signedArtifact,
        filePath: 'entry.js',
        grant: f.context.grant,
      },
    });
    for (const call of f.calls.filter((call) =>
      ['file', 'download', 'acquireLock'].includes(call.name),
    )) {
      assert.deepEqual((call.input as any).ticket, ticket);
      assert.equal('current' in (call.input as object), false);
    }
    await downloader.dispose();
    await f.io.files.releaseModuleLock(lock);
  } finally {
    await f.io.network.dispose();
  }
});

test('Lite Release checks native download size and SHA against the unchanged signed inventory', async () => {
  const f = await fixture();
  try {
    await f.io.files.acquireModuleLock('foundation-modules', 1000);
    for (const value of [
      { size: 2, sha256: sha },
      { size: 3, sha256: 'd'.repeat(64) },
    ]) {
      f.native.download = async () => value;
      const downloader = await f.io.createDownloader(f.context);
      await assert.rejects(
        () =>
          downloader.download({
            url: f.context.grant.url,
            destinationHandle: 'staging/modules-release-v3-test/entry.js',
            expectedSize: 3,
            signal: f.abort.signal,
          }),
        /release-transfer-inventory/,
      );
      await downloader.dispose();
    }
  } finally {
    await f.io.network.dispose();
  }
});

test('Lite Release cancel waits for native settlement and the actual flight before downloader disposal completes', async () => {
  const f = await fixture();
  try {
    await f.io.files.acquireModuleLock('foundation-modules', 1000);
    const transfer = deferred<{ size: number; sha256: string }>(),
      drained = deferred<'settled'>();
    f.native.download = () => transfer.promise;
    f.native.cancelTask = () => drained.promise;
    const downloader = await f.io.createDownloader(f.context);
    const flight = downloader.download({
      url: f.context.grant.url,
      destinationHandle: 'staging/modules-release-v3-test/entry.js',
      expectedSize: 3,
      signal: f.abort.signal,
    });
    let disposed = false;
    const disposal = downloader.dispose().then(() => {
      disposed = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(disposed, false);
    drained.resolve('settled');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(disposed, false);
    transfer.reject(Error('cancelled'));
    await assert.rejects(() => flight, /cancelled/);
    await disposal;
    assert.equal(disposed, true);
  } finally {
    await f.io.network.dispose();
  }
});

test('Lite Release script hook invokes the real native evaluator with exact Boot launch and ticket', async () => {
  const f = await fixture();
  try {
    const launch = {
      ticket: { releaseId: 'r-' + sha, id: 'launch', generation: 7 },
    } as any;
    const execution = f.io.executionFiles(launch, {
      signal: f.abort.signal,
      checkpoint() {},
    });
    const url = await execution.fileUrl(
      'installed/release/sample/' + sha + '/entry.js',
    );
    const accepted = await f.hook()({
      script: { locator: { url } },
      async loadScript() {
        throw Error('raw evaluator forbidden');
      },
    });
    assert.equal(accepted, true);
    const call = f.calls.find((call) => call.name === 'evaluate')!;
    assert.deepEqual(call.input, {
      runtimeToken: 'rel-lite:11111111-1111-4111-8111-111111111111',
      ticket,
      script: {
        moduleLockToken: null,
        moduleId: 'sample',
        artifactId: 'sha256:' + sha,
        relativePath: 'entry.js',
        launch: {
          scopeKey,
          releaseId: launch.ticket.releaseId,
          launchId: 'launch',
          generation: 7,
        },
      },
    });
  } finally {
    await f.io.network.dispose();
  }
});

test('portable Release rejects a stale completion while negative release/disposal still reaches real IO', async () => {
  const f = await fixture();
  let current = true;
  const capture = () => {
    if (!current) throw Error('stale-ticket');
    return ticket;
  };
  const io = await createPortableReleaseIO({
    resources: {
      capture,
      assertCurrent(value) {
        assert.equal(value, ticket);
        capture();
      },
      signal: f.abort.signal,
    },
    factory: async () => f.io,
    signal: f.abort.signal,
    scopeKey,
    origin: 'https://release.example',
    digest: async () => scopeKey,
    internalHost: false,
  });
  const read = deferred<null>();
  f.native.file = () => read.promise as never;
  const pending = io.files.readText('pointers/release/sample/current.json');
  current = false;
  read.resolve(null);
  await assert.rejects(() => pending, /stale-ticket/);
  await io.network.dispose();
  assert.equal(f.calls.filter((call) => call.name === 'close').length, 1);
});

test('Lite Release refuses missing native methods, native Session bearer and an unconfirmed drain', async () => {
  const f = await fixture();
  try {
    await assert.rejects(
      () =>
        f.io.network(
          {
            requestId: 'r',
            method: 'GET',
            url: 'https://release.example',
            headers: {},
            nativeSession: true,
          },
          f.abort.signal,
        ),
      /release-session-token-forbidden/,
    );
    const partial = {
      ...f.native,
      evaluate: undefined,
    } as unknown as NativeReleaseLiteBinding;
    await assert.rejects(
      () =>
        createLiteReleaseIOFactory(partial, { hooks: { load() {} } })({
          ticket,
          signal: f.abort.signal,
          scopeKey,
          origin: 'https://release.example',
          internalHost: false,
          digest: async () => scopeKey,
        }),
      /release-native-lite-required/,
    );
    f.native.close = async () => 'unsettled' as 'closed';
    await assert.rejects(
      () => f.io.network.dispose(),
      /release-native-drain-incomplete/,
    );
  } finally {
    await f.io.network.dispose().catch(() => {});
  }
});
