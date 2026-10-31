// Real JS adapter with explicit native IO ports; not an OS/crypto/evaluation proof.
let mockHook;
jest.mock('@callstack/repack/client', () => ({
  ScriptManager: {
    shared: {
      hooks: {
        load: jest.fn((fn) => {
          mockHook = fn;
        }),
      },
    },
  },
}));
jest.mock('react-native', () => ({
  NativeModules: {
    FoundationSession: {},
    FoundationNetwork: {},
    FoundationFiles: {},
  },
}));
jest.mock('@foundation/native-network/v3', () => ({
  createFencedNativeSessionNetworkProviderV3: jest.fn(
    async (_binding, options) => ({ options }),
  ),
}));
const { NativeModules } = require('react-native');
const {
  createReleaseNativeIOV3,
} = require('../src/foundation/release-native-io-v3');
const {
  createFencedNativeSessionNetworkProviderV3,
} = require('@foundation/native-network/v3');
const runtimeToken = 'rel3:11111111-1111-4111-8111-111111111111';
const sessionId = '22222222-2222-4222-8222-222222222222';
const hash = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const scopeKey = 'c'.repeat(64);
const identity = {
  installation: 'installation',
  appId: 'org.example.native',
  environment: 'production',
  accountId: null,
  generation: 1,
};
const fence = {
  installation: 'installation',
  bootId: 'boot',
  realmId: 'realm',
  environment: 'production',
  generation: 1,
  revision: 1,
};
const current = { protocolVersion: 3, identity, fence };
const artifact = {
  manifest: {
    schemaVersion: 1,
    moduleId: 'sample',
    artifactId: 'sha256:' + 'a'.repeat(64),
    platform: 'android',
    engineId: 'hermes',
    bundleFormat: 'repack-federation-js',
    runtimeId: 'android:sha256:' + 'b'.repeat(64),
    basePackageFingerprint: 'd'.repeat(64),
    runtimeScope: 'build-inputs',
    files: [{ path: 'entry.js', size: 3, sha256: hash }],
  },
  signature: {
    algorithm: 'ecdsa-p256-sha256',
    keyId: 'native-port-model',
    value: 'opaque-port-input',
  },
};
let io, abort, resources, request, disposeNetwork;
function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
beforeEach(() => {
  jest.clearAllMocks();
  io = undefined;
  abort = new AbortController();
  request = jest.fn(() => ({
    promise: Promise.resolve({ status: 200, headers: {}, data: '{}' }),
  }));
  disposeNetwork = jest.fn(async () => {});
  resources = {
    identity,
    signal: abort.signal,
    captureCurrent: jest.fn(() => {
      if (abort.signal.aborted) throw Error('retired');
      return current;
    }),
    ownNetwork: jest.fn(async () => ({
      client: { request },
      dispose: disposeNetwork,
    })),
  };
  Object.assign(NativeModules.FoundationSession, {
    openReleaseRuntimeV3: jest.fn(async () => ({
      protocolVersion: 3,
      runtimeToken,
      sessionId,
    })),
    closeReleaseRuntimeV3: jest.fn(async () => ({
      protocolVersion: 3,
      runtimeToken,
      status: 'closed',
    })),
    releaseModuleFileV3: jest.fn(async ({ operation, args }) => ({
      protocolVersion: 3,
      value: operation === 'fileUrl' ? 'file:///foundation/' + args.path : null,
    })),
    receiveReleaseTransferV3: jest.fn(async () => ({
      protocolVersion: 3,
      size: 3,
      sha256: hash,
    })),
    evaluateReleaseScriptV3: jest.fn(() => true),
  });
  Object.assign(NativeModules.FoundationNetwork, {
    downloadReleaseV3: jest.fn(async ({ requestId }) => ({
      requestId,
      handle: 'net3:owned',
      size: 3,
      sha256: hash,
    })),
    cancelAndDrainReleaseTaskV3: jest.fn(async ({ taskId }) => ({
      protocolVersion: 3,
      taskId,
      status: 'settled',
    })),
  });
  Object.assign(NativeModules.FoundationFiles, {
    acquireModuleLock: jest.fn(async (name) => 'lock:' + name),
    releaseModuleLock: jest.fn(async () => {}),
  });
});
afterEach(async () => {
  if (io) await io.network.dispose().catch(() => {});
});
async function open() {
  return (io = await createReleaseNativeIOV3({
    resources,
    digest: async () => 'a'.repeat(64),
    scopeKey,
    origin: 'https://release.example.test',
    internalHost: false,
    signal: abort.signal,
  }));
}

test('files carry current and the real borrowed module/rc token; negative release survives retirement', async () => {
  await open();
  const token = await io.files.acquireModuleLock('foundation-modules', 1000);
  await io.files.writeTextAtomic(
    'staging/modules-release-v3-task/signed-artifact.json',
    '{}',
  );
  expect(
    NativeModules.FoundationSession.releaseModuleFileV3,
  ).toHaveBeenLastCalledWith(
    expect.objectContaining({
      current,
      runtimeToken,
      moduleLockToken: token,
      operation: 'writeTextAtomic',
    }),
  );
  const name = 'rc-' + scopeKey.slice(0, 60);
  const rc = await io.files.acquireModuleLock(name, 1000);
  await io.files.readText('pointers/release-combos/' + scopeKey + '.json');
  expect(
    NativeModules.FoundationSession.releaseModuleFileV3,
  ).toHaveBeenLastCalledWith(expect.objectContaining({ moduleLockToken: rc }));
  abort.abort();
  await io.files.releaseModuleLock(token);
  await io.files.releaseModuleLock(rc);
  expect(NativeModules.FoundationFiles.releaseModuleLock).toHaveBeenCalledTimes(
    2,
  );
  await expect(
    io.files.readText('installed/release/sample/file'),
  ).rejects.toThrow(/closed|retired/);
});

test('signed download receives only its signed path and waits actual per-task drain after completion', async () => {
  await open();
  const token = await io.files.acquireModuleLock('foundation-modules', 1000);
  const drain = deferred();
  NativeModules.FoundationNetwork.cancelAndDrainReleaseTaskV3.mockImplementation(
    async ({ taskId }) => {
      await drain.promise;
      return { protocolVersion: 3, taskId, status: 'settled' };
    },
  );
  const grant = {
    url: 'https://release.example.test/v1/blobs/logical/sha256:artifact?path=entry.js',
    headers: { Authorization: 'Bearer external' },
  };
  const downloader = io.createDownloader({
    moduleId: 'sample',
    artifactId: artifact.manifest.artifactId,
    signedArtifact: artifact,
    file: artifact.manifest.files[0],
    grant,
    signal: abort.signal,
  });
  await downloader.download({
    url: grant.url,
    destinationHandle: 'staging/modules-release-v3-task/entry.js',
    expectedSize: 3,
    signal: abort.signal,
  });
  expect(
    NativeModules.FoundationNetwork.downloadReleaseV3,
  ).toHaveBeenCalledWith(
    expect.objectContaining({
      artifact,
      grant,
      current,
      runtimeToken,
      filePath: 'entry.js',
    }),
  );
  expect(
    NativeModules.FoundationSession.receiveReleaseTransferV3,
  ).toHaveBeenCalledWith(
    expect.objectContaining({
      moduleLockToken: token,
      stage: 'staging/modules-release-v3-task',
      artifact,
      filePath: 'entry.js',
      transferHandle: 'net3:owned',
    }),
  );
  let settled = false;
  const disposal = downloader.dispose().then(() => {
    settled = true;
  });
  await Promise.resolve();
  expect(settled).toBe(false);
  drain.resolve();
  await disposal;
  expect(settled).toBe(true);
  await io.files.releaseModuleLock(token);
});

test('whole runtime disposal waits actual native close and does not trust a logical network ACK', async () => {
  await open();
  await io.network(
    {
      url: 'https://release.example.test/v1/apps/logical/environments/production/resolve',
      method: 'POST',
      headers: {},
      requestId: 'request',
    },
    abort.signal,
  );
  const done = deferred();
  NativeModules.FoundationSession.closeReleaseRuntimeV3.mockImplementation(
    async () => {
      await done.promise;
      return { protocolVersion: 3, runtimeToken, status: 'closed' };
    },
  );
  let settled = false;
  const close = io.network.dispose().then(() => {
    settled = true;
  });
  await Promise.resolve();
  expect(disposeNetwork).toHaveBeenCalledTimes(1);
  expect(settled).toBe(false);
  done.resolve();
  await close;
  expect(settled).toBe(true);
  await expect(
    io.network(
      {
        url: 'https://release.example.test/other',
        method: 'GET',
        headers: {},
        requestId: 'later',
      },
      abort.signal,
    ),
  ).rejects.toThrow(/closed/);
});

test('control transport uses native runtime session, per-origin clients and relative routes', async () => {
  await open();
  await io.network(
    {
      url: 'https://provision.example.test/provision',
      method: 'GET',
      headers: {},
      requestId: 'credential',
    },
    abort.signal,
  );
  expect(createFencedNativeSessionNetworkProviderV3).toHaveBeenCalledWith(
    NativeModules.FoundationNetwork,
    expect.objectContaining({
      baseUrl: 'https://provision.example.test/',
      sessionId,
      moduleId: 'host-release',
      credentialMode: 'host-control',
    }),
  );
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      path: '/provision',
      auth: false,
      retry: { maxRetries: 0, baseDelayMs: 1 },
    }),
    expect.anything(),
  );
  await expect(
    io.network(
      {
        url: 'https://release.example.test/',
        method: 'GET',
        headers: {},
        requestId: 'bad',
        nativeSession: { token: 'forbidden' },
      },
      abort.signal,
    ),
  ).rejects.toThrow(/session-token-forbidden/);
});

test('Repack local execution dispatches the actual native launch tuple and refuses unregistered or retired files', async () => {
  await open();
  const launch = {
    ticket: { id: 'launch', releaseId: 'r-' + 'a'.repeat(64), generation: 1 },
  };
  const context = {
    signal: abort.signal,
    checkpoint: () => {
      if (abort.signal.aborted) throw Error('retired');
    },
  };
  const files = io.executionFiles(launch, context);
  const url = await files.fileUrl(
    'installed/release/sample/' + 'a'.repeat(64) + '/entry.js',
  );
  const fallback = jest.fn();
  await mockHook({ script: { locator: { url } }, loadScript: fallback });
  expect(fallback).not.toHaveBeenCalled();
  expect(
    NativeModules.FoundationSession.evaluateReleaseScriptV3,
  ).toHaveBeenCalledWith(
    expect.objectContaining({
      current,
      runtimeToken,
      namespace: 'release/sample',
      moduleId: 'sample',
      artifactId: artifact.manifest.artifactId,
      relativePath: 'entry.js',
      launch: {
        scopeKey,
        releaseId: launch.ticket.releaseId,
        launchId: 'launch',
        generation: 1,
        bootId: 'boot',
      },
    }),
  );
  await expect(
    mockHook({
      script: {
        locator: {
          url: 'file:///foundation/installed/release/unregistered/entry.js',
        },
      },
      loadScript: fallback,
    }),
  ).rejects.toThrow(/E_NATIVE_SCRIPT_UNREGISTERED/);
  abort.abort();
  await expect(
    mockHook({ script: { locator: { url } }, loadScript: fallback }),
  ).rejects.toThrow(/retired/);
  expect(
    NativeModules.FoundationSession.evaluateReleaseScriptV3,
  ).toHaveBeenCalledTimes(1);
});

test('a foreign close receipt cannot report physical settlement', async () => {
  await open();
  NativeModules.FoundationSession.closeReleaseRuntimeV3.mockResolvedValue({
    protocolVersion: 3,
    runtimeToken: 'another',
    status: 'closed',
  });
  await expect(io.network.dispose()).rejects.toThrow(/drain-incomplete/);
});
